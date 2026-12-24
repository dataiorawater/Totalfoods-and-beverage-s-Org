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
// Live Realtime Broadcast stays responsive for the live map without touching Postgres/PostgREST
const BROADCAST_MIN_INTERVAL_MS = 15_000;
const BROADCAST_MIN_DISTANCE_M = 25;
// Database writes are heavily throttled & skip stationary jitter to slash Supabase Log Ingestion/Egress
const DB_LIVE_MIN_INTERVAL_MS = 300_000; // 5 minutes (Live map still updates every 15s via Broadcast)
const DB_LIVE_MIN_DISTANCE_M = 350; // or moved >= 350 m
const DB_STATIONARY_SKIP_M = 35; // skip DB write if practically stationary (< 35 m) unless heartbeat expires
const DB_HEARTBEAT_MAX_INTERVAL_MS = 900_000; // 15-min stationary heartbeat so staff stays online in DB
const HISTORY_MIN_INTERVAL_MS = 600_000; // 10 minutes
const HISTORY_MIN_DISTANCE_M = 300; // and moved >= 300 m (never insert duplicate stationary points)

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

  const lastBroadcastSentRef = useRef<{ lat: number; lng: number; ts: number } | null>(null);
  const lastDbLiveSentRef = useRef<{ lat: number; lng: number; ts: number } | null>(null);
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
      const prevBroadcast = lastBroadcastSentRef.current;
      const movedFromBroadcast = prevBroadcast
        ? haversineDistanceMeters(prevBroadcast.lat, prevBroadcast.lng, payload.lat, payload.lng)
        : Infinity;

      const shouldSendBroadcast =
        force ||
        !prevBroadcast ||
        now - prevBroadcast.ts >= BROADCAST_MIN_INTERVAL_MS ||
        movedFromBroadcast >= BROADCAST_MIN_DISTANCE_M;

      if (!shouldSendBroadcast) return true;

      lastBroadcastSentRef.current = { lat: payload.lat, lng: payload.lng, ts: now };
      setPermissionState('granted');
      setErrorMessage(null);
      setLastPublishedAt(payload.updatedAt);
      setLastCoords({ lat: payload.lat, lng: payload.lng });

      // 1. Instant Realtime Broadcast + Presence ping (zero Postgres writes/logs)
      void publishRealtimeLocationPing(payload);

      // 2. Throttled persistence to Supabase DB (skip stationary GPS jitter)
      if (!schemaMissingRef.current) {
        const prevDbLive = lastDbLiveSentRef.current;
        const movedFromDbLive = prevDbLive
          ? haversineDistanceMeters(prevDbLive.lat, prevDbLive.lng, payload.lat, payload.lng)
          : Infinity;
        const elapsedDbLive = prevDbLive ? now - prevDbLive.ts : Infinity;

        const shouldPersistLive =
          force ||
          !prevDbLive ||
          movedFromDbLive >= DB_LIVE_MIN_DISTANCE_M ||
          (elapsedDbLive >= DB_LIVE_MIN_INTERVAL_MS && movedFromDbLive >= DB_STATIONARY_SKIP_M) ||
          elapsedDbLive >= DB_HEARTBEAT_MAX_INTERVAL_MS;

        if (shouldPersistLive) {
          lastDbLiveSentRef.current = { lat: payload.lat, lng: payload.lng, ts: now };
          const liveRes = await upsertStaffLiveLocation(payload);
          if (liveRes.schemaMissing) {
            schemaMissingRef.current = true;
            return true;
          }
        }

        const prevHist = lastHistorySentRef.current;
        const movedFromHist = prevHist
          ? haversineDistanceMeters(prevHist.lat, prevHist.lng, payload.lat, payload.lng)
          : Infinity;
        const elapsedHist = prevHist ? now - prevHist.ts : Infinity;

        // Record history point only on manual ping, first point, or when BOTH moved meaningfully (>=300m)
        // AND interval elapsed (or moved far >= 800m to keep route geometry accurate)
        const shouldRecordHistory =
          force ||
          !prevHist ||
          movedFromHist >= 800 ||
          (elapsedHist >= HISTORY_MIN_INTERVAL_MS && movedFromHist >= HISTORY_MIN_DISTANCE_M);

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
