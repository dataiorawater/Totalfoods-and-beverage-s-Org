import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RoleDefinition, StaffUser } from '../types';
import { getRoleDisplayName } from '../services/permissions';
import { getTodayThailandDateIso } from '../utils/dateUtils';
import {
  StaffLiveLocation,
  TrackedRoleCategory,
  TRACKED_ROLE_META_MAP,
  classifyStaffTrackedRole,
  haversineDistanceMeters,
  insertStaffLocationHistoryPoint,
  publishRealtimeLocationPing,
  startLocationSenderChannel,
  upsertStaffLiveLocation,
} from '../services/locationTrackingService';

const LOCATION_SHARE_PREF_KEY = 'iora_live_gps_sharing_paused_v1';
const LIVE_MIN_INTERVAL_MS = 12_000;
const LIVE_MIN_DISTANCE_M = 20;
const HISTORY_MIN_INTERVAL_MS = 45_000;
const HISTORY_MIN_DISTANCE_M = 50;

export interface StaffLocationReporterState {
  isEligibleRole: boolean;
  roleCategory: TrackedRoleCategory | null;
  isSharingActive: boolean;
  isPausedByUser: boolean;
  permissionState: 'prompt' | 'granted' | 'denied' | 'unsupported';
  lastPublishedAt: string | null;
  lastCoords: { lat: number; lng: number } | null;
  errorMessage: string | null;
  toggleSharing: () => void;
  sendPingNow: () => Promise<boolean>;
}

/**
 * Automatically broadcasts and persists live GPS coordinates & daily route history points
 * for logged-in staff holding any of the 6 tracked field roles.
 */
export function useStaffLocationReporter(
  currentUser: StaffUser | null,
  roleList: RoleDefinition[]
): StaffLocationReporterState {
  const roleCategory = useMemo(
    () => classifyStaffTrackedRole(currentUser, roleList),
    [currentUser, roleList]
  );
  const isEligibleRole = Boolean(currentUser && roleCategory);

  const [isPausedByUser, setIsPausedByUser] = useState<boolean>(() => {
    try {
      return localStorage.getItem(LOCATION_SHARE_PREF_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [permissionState, setPermissionState] = useState<
    'prompt' | 'granted' | 'denied' | 'unsupported'
  >(() =>
    typeof navigator !== 'undefined' && 'geolocation' in navigator ? 'prompt' : 'unsupported'
  );
  const [lastPublishedAt, setLastPublishedAt] = useState<string | null>(null);
  const [lastCoords, setLastCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const lastLiveSentRef = useRef<{ lat: number; lng: number; ts: number } | null>(null);
  const lastHistorySentRef = useRef<{ lat: number; lng: number; ts: number } | null>(null);
  const schemaMissingRef = useRef(false);

  const buildPayload = useCallback(
    (
      coords: GeolocationCoordinates,
      source: StaffLiveLocation['source'] = 'gps'
    ): StaffLiveLocation | null => {
      if (!currentUser || !roleCategory) return null;
      const roleLabel =
        getRoleDisplayName(currentUser.role, roleList) || TRACKED_ROLE_META_MAP[roleCategory].label;
      return {
        staffId: currentUser.id,
        staffName: currentUser.name,
        staffEmail: currentUser.email || '',
        roleId: String(currentUser.role || ''),
        roleLabel,
        roleCategory,
        lat: coords.latitude,
        lng: coords.longitude,
        accuracy: Number.isFinite(coords.accuracy) ? Math.round(coords.accuracy) : null,
        speed: coords.speed != null && Number.isFinite(coords.speed) ? coords.speed : null,
        heading: coords.heading != null && Number.isFinite(coords.heading) ? coords.heading : null,
        source,
        isTracking: true,
        updatedAt: new Date().toISOString(),
      };
    },
    [currentUser, roleCategory, roleList]
  );

  const processPosition = useCallback(
    async (position: GeolocationPosition, force = false) => {
      const payload = buildPayload(position.coords, force ? 'manual' : 'gps');
      if (!payload) return false;

      const now = Date.now();
      const prevLive = lastLiveSentRef.current;
      const movedFromLive = prevLive
        ? haversineDistanceMeters(prevLive.lat, prevLive.lng, payload.lat, payload.lng)
        : Infinity;

      const shouldSendLive =
        force ||
        !prevLive ||
        now - prevLive.ts >= LIVE_MIN_INTERVAL_MS ||
        movedFromLive >= LIVE_MIN_DISTANCE_M;

      if (!shouldSendLive) return true;

      lastLiveSentRef.current = { lat: payload.lat, lng: payload.lng, ts: now };
      setPermissionState('granted');
      setErrorMessage(null);
      setLastPublishedAt(payload.updatedAt);
      setLastCoords({ lat: payload.lat, lng: payload.lng });

      // 1. Instant Realtime Broadcast + Presence ping
      void publishRealtimeLocationPing(payload);

      // 2. Persist latest location & throttled daily route history in Supabase
      if (!schemaMissingRef.current) {
        const liveRes = await upsertStaffLiveLocation(payload);
        if (liveRes.schemaMissing) {
          schemaMissingRef.current = true;
          return true;
        }

        const prevHist = lastHistorySentRef.current;
        const movedFromHist = prevHist
          ? haversineDistanceMeters(prevHist.lat, prevHist.lng, payload.lat, payload.lng)
          : Infinity;
        const shouldRecordHistory =
          force ||
          !prevHist ||
          now - prevHist.ts >= HISTORY_MIN_INTERVAL_MS ||
          movedFromHist >= HISTORY_MIN_DISTANCE_M;

        if (shouldRecordHistory) {
          lastHistorySentRef.current = { lat: payload.lat, lng: payload.lng, ts: now };
          const histRes = await insertStaffLocationHistoryPoint(payload, getTodayThailandDateIso());
          if (histRes.schemaMissing) {
            schemaMissingRef.current = true;
          }
        }
      }

      return true;
    },
    [buildPayload]
  );

  const isSharingActive =
    isEligibleRole && !isPausedByUser && permissionState !== 'unsupported' && permissionState !== 'denied';

  useEffect(() => {
    if (!isEligibleRole || !currentUser || isPausedByUser) return;
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setPermissionState('unsupported');
      return;
    }

    const stopChannel = startLocationSenderChannel(currentUser.id);

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        void processPosition(pos, false);
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setPermissionState('denied');
          setErrorMessage('ไม่ได้รับอนุญาตเข้าถึงตำแหน่ง GPS');
        } else if (err.code === err.POSITION_UNAVAILABLE) {
          setErrorMessage('ไม่พบสัญญาณ GPS ชั่วคราว');
        }
      },
      {
        enableHighAccuracy: true,
        maximumAge: 10_000,
        timeout: 20_000,
      }
    );

    return () => {
      try {
        navigator.geolocation.clearWatch(watchId);
      } catch {
        // ignore
      }
      stopChannel();
    };
  }, [isEligibleRole, currentUser?.id, isPausedByUser, processPosition]);

  const toggleSharing = useCallback(() => {
    setIsPausedByUser((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(LOCATION_SHARE_PREF_KEY, String(next));
      } catch {
        // ignore
      }
      if (!next) {
        setErrorMessage(null);
      }
      return next;
    });
  }, []);

  const sendPingNow = useCallback(async (): Promise<boolean> => {
    if (!isEligibleRole || typeof navigator === 'undefined' || !navigator.geolocation) {
      return false;
    }
    return new Promise<boolean>((resolve) => {
      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          const ok = await processPosition(pos, true);
          resolve(ok);
        },
        (err) => {
          if (err.code === err.PERMISSION_DENIED) {
            setPermissionState('denied');
            setErrorMessage('กรุณาอนุญาตสิทธิ์เข้าถึงตำแหน่ง (Location) ในเบราว์เซอร์');
          } else {
            setErrorMessage('ไม่สามารถดึงพิกัดปัจจุบันได้ กรุณาลองใหม่');
          }
          resolve(false);
        },
        { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 }
      );
    });
  }, [isEligibleRole, processPosition]);

  return {
    isEligibleRole,
    roleCategory,
    isSharingActive,
    isPausedByUser,
    permissionState,
    lastPublishedAt,
    lastCoords,
    errorMessage,
    toggleSharing,
    sendPingNow,
  };
}
