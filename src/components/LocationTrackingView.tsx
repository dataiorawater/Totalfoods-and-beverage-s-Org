import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Crosshair,
  Database,
  ExternalLink,
  Gauge,
  History,
  Layers,
  Loader2,
  MapPin,
  Navigation,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Route as RouteIcon,
  Search,
  Users,
  X,
} from 'lucide-react';
import { RoleDefinition, StaffUser } from '../types';
import { getRoleDisplayName } from '../services/permissions';
import { getOffsetThailandDateIso, getTodayThailandDateIso } from '../utils/dateUtils';
import { escapeHtml } from '../utils/commonHelpers';
import { StaffLocationReporterState } from '../hooks/useStaffLocationReporter';
import {
  STAFF_LOCATIONS_SETUP_SQL,
  StaffLiveLocation,
  StaffLocationHistoryPoint,
  TRACKED_ROLE_CATEGORIES,
  TRACKED_ROLE_META_MAP,
  TrackedRoleCategory,
  classifyStaffTrackedRole,
  computeRouteDistanceKm,
  fetchAllStaffLiveLocations,
  fetchDailyHistoryStaffSummary,
  fetchStaffDailyRouteHistory,
  isLocationFreshOnline,
  subscribeLiveLocationsMap,
} from '../services/locationTrackingService';

type MapTileStyle = 'osm' | 'carto_light' | 'satellite';
type ViewMode = 'live' | 'history';
type LiveStatusFilter = 'all' | 'online' | 'has_location';

const TILE_STORAGE_KEY = 'iora_staff_tracking_tile_v1';
const DEFAULT_MAP_CENTER: [number, number] = [13.6319965, 100.6026683];

const MAP_TILE_LAYERS: Record<
  MapTileStyle,
  { label: string; url: string; attribution: string; maxZoom: number }
> = {
  osm: {
    label: 'แผนที่ถนน',
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; OpenStreetMap',
    maxZoom: 19,
  },
  carto_light: {
    label: 'โทนสว่าง',
    url: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
    attribution: '&copy; OpenStreetMap &copy; CARTO',
    maxZoom: 19,
  },
  satellite: {
    label: 'ดาวเทียม',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: '&copy; Esri World Imagery',
    maxZoom: 19,
  },
};

interface TrackedStaffRosterItem {
  staffId: string;
  staffName: string;
  staffEmail: string;
  phone?: string;
  roleId: string;
  roleLabel: string;
  roleCategory: TrackedRoleCategory;
  location: StaffLiveLocation | null;
  isOnline: boolean;
}

interface LocationTrackingViewProps {
  staffList: StaffUser[];
  roleList: RoleDefinition[];
  currentUser: StaffUser;
  reporterState?: StaffLocationReporterState;
  onShowToast?: (
    type: 'success' | 'error' | 'warning' | 'info',
    title: string,
    message: string
  ) => void;
}

function getInitials(name: string): string {
  const cleaned = String(name || '').trim();
  if (!cleaned) return 'ST';
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0].charAt(0)}${parts[1].charAt(0)}`.toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

function formatRelativeThaiTime(iso?: string, nowMs: number = Date.now()): string {
  if (!iso) return 'ยังไม่เคยส่งพิกัด';
  const ts = new Date(iso).getTime();
  if (!Number.isFinite(ts)) return '-';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 20) return 'เมื่อสักครู่';
  if (diffSec < 60) return `${diffSec} วินาทีที่แล้ว`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} นาทีที่แล้ว`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} ชม. ที่แล้ว`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay} วันที่แล้ว`;
}

function formatThaiClock(iso?: string): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '-';
  return d.toLocaleTimeString('th-TH', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

function formatSpeedKmh(speedMps?: number | null): string | null {
  if (speedMps == null || !Number.isFinite(speedMps) || speedMps < 0) return null;
  const kmh = speedMps * 3.6;
  return `${kmh < 1 ? 0 : Math.round(kmh)} กม./ชม.`;
}

function shiftIsoDate(dateIso: string, deltaDays: number): string {
  const parts = String(dateIso || '').split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    return getOffsetThailandDateIso(deltaDays);
  }
  const utc = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + deltaDays));
  return utc.toISOString().slice(0, 10);
}

export const LocationTrackingView: React.FC<LocationTrackingViewProps> = ({
  staffList,
  roleList,
  reporterState,
  onShowToast,
}) => {
  const [viewMode, setViewMode] = useState<ViewMode>('live');
  const [selectedCategory, setSelectedCategory] = useState<TrackedRoleCategory | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<LiveStatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedStaffId, setSelectedStaffId] = useState<string | null>(null);
  const [followSelected, setFollowSelected] = useState(false);

  // Tile style
  const [tileStyle, setTileStyle] = useState<MapTileStyle>(() => {
    try {
      const saved = localStorage.getItem(TILE_STORAGE_KEY) as MapTileStyle | null;
      if (saved && MAP_TILE_LAYERS[saved]) return saved;
    } catch {
      // ignore
    }
    return 'carto_light';
  });

  // Live data state
  const [liveByStaffId, setLiveByStaffId] = useState<Record<string, StaffLiveLocation>>({});
  const [presenceOnlineIds, setPresenceOnlineIds] = useState<Set<string>>(() => new Set());
  const [isRealtimeConnected, setIsRealtimeConnected] = useState(false);
  const [isLoadingLive, setIsLoadingLive] = useState(true);
  const [schemaMissing, setSchemaMissing] = useState(false);
  const [showSqlPanel, setShowSqlPanel] = useState(false);
  const [sqlCopied, setSqlCopied] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());

  // Daily route history state
  const [historyDate, setHistoryDate] = useState<string>(() => getTodayThailandDateIso());
  const [historyPoints, setHistoryPoints] = useState<StaffLocationHistoryPoint[]>([]);
  const [historyStaffCounts, setHistoryStaffCounts] = useState<Record<string, number>>({});
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [playbackIndex, setPlaybackIndex] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<1 | 2 | 4>(1);

  // Leaflet refs
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const liveLayerRef = useRef<L.LayerGroup | null>(null);
  const historyLayerRef = useRef<L.LayerGroup | null>(null);
  const playbackMarkerRef = useRef<L.Marker | null>(null);
  const liveMarkersMapRef = useRef<Map<string, L.Marker>>(new Map());
  const didInitialFitRef = useRef(false);

  // Keep relative timestamps fresh every 15s
  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  // Load persisted latest locations from Supabase
  const loadLiveLocations = useCallback(async (silent = false) => {
    if (!silent) setIsLoadingLive(true);
    try {
      const res = await fetchAllStaffLiveLocations();
      setSchemaMissing(res.schemaMissing);
      if (res.locations.length > 0) {
        setLiveByStaffId((prev) => {
          const next = { ...prev };
          for (const loc of res.locations) {
            const existing = next[loc.staffId];
            if (
              !existing ||
              new Date(loc.updatedAt).getTime() >= new Date(existing.updatedAt).getTime()
            ) {
              next[loc.staffId] = loc;
            }
          }
          return next;
        });
      }
    } finally {
      if (!silent) setIsLoadingLive(false);
    }
  }, []);

  useEffect(() => {
    void loadLiveLocations(false);
  }, [loadLiveLocations]);

  // Subscribe to Supabase Realtime live pings + presence + DB changes
  useEffect(() => {
    const unsubscribe = subscribeLiveLocationsMap({
      onLocationUpdate: (loc) => {
        setLiveByStaffId((prev) => {
          const existing = prev[loc.staffId];
          if (
            existing &&
            new Date(existing.updatedAt).getTime() > new Date(loc.updatedAt).getTime()
          ) {
            return prev;
          }
          return { ...prev, [loc.staffId]: loc };
        });
        setNowTick(Date.now());
      },
      onPresenceSync: (onlineIds, presenceLocations) => {
        setPresenceOnlineIds(onlineIds);
        if (presenceLocations.length > 0) {
          setLiveByStaffId((prev) => {
            const next = { ...prev };
            for (const loc of presenceLocations) {
              const existing = next[loc.staffId];
              if (
                !existing ||
                new Date(loc.updatedAt).getTime() >= new Date(existing.updatedAt).getTime()
              ) {
                next[loc.staffId] = existing
                  ? {
                      ...existing,
                      lat: loc.lat,
                      lng: loc.lng,
                      updatedAt: loc.updatedAt,
                      isTracking: true,
                    }
                  : loc;
              }
            }
            return next;
          });
        }
      },
      onStatusChange: (connected) => {
        setIsRealtimeConnected(connected);
      },
    });
    return unsubscribe;
  }, []);

  // Build unified roster of all active staff across the 6 tracked positions
  const fullTrackedRoster = useMemo<TrackedStaffRosterItem[]>(() => {
    const byId = new Map<string, TrackedStaffRosterItem>();

    for (const staff of staffList || []) {
      if (!staff || staff.status === 'inactive') continue;
      const category = classifyStaffTrackedRole(staff, roleList);
      if (!category) continue;

      const loc = liveByStaffId[staff.id] || null;
      const roleLabel =
        getRoleDisplayName(staff.role, roleList) || TRACKED_ROLE_META_MAP[category].label;
      const isOnline = isLocationFreshOnline(
        loc?.updatedAt,
        presenceOnlineIds.has(staff.id),
        nowTick
      );

      byId.set(staff.id, {
        staffId: staff.id,
        staffName: staff.name,
        staffEmail: staff.email || '',
        phone: staff.phone,
        roleId: String(staff.role || ''),
        roleLabel,
        roleCategory: category,
        location: loc,
        isOnline,
      });
    }

    // Include any live location rows whose staffId isn't in local staffList yet
    const liveLocationsList = Object.values(liveByStaffId) as StaffLiveLocation[];
    for (const loc of liveLocationsList) {
      if (byId.has(loc.staffId)) continue;
      byId.set(loc.staffId, {
        staffId: loc.staffId,
        staffName: loc.staffName || 'พนักงาน',
        staffEmail: loc.staffEmail || '',
        roleId: loc.roleId,
        roleLabel: loc.roleLabel || TRACKED_ROLE_META_MAP[loc.roleCategory].label,
        roleCategory: loc.roleCategory,
        location: loc,
        isOnline: isLocationFreshOnline(
          loc.updatedAt,
          presenceOnlineIds.has(loc.staffId),
          nowTick
        ),
      });
    }

    return Array.from(byId.values()).sort((a, b) => {
      if (a.isOnline !== b.isOnline) return a.isOnline ? -1 : 1;
      const hasA = a.location ? 1 : 0;
      const hasB = b.location ? 1 : 0;
      if (hasA !== hasB) return hasB - hasA;
      const timeA = a.location ? new Date(a.location.updatedAt).getTime() : 0;
      const timeB = b.location ? new Date(b.location.updatedAt).getTime() : 0;
      if (timeB !== timeA) return timeB - timeA;
      return a.staffName.localeCompare(b.staffName, 'th');
    });
  }, [staffList, roleList, liveByStaffId, presenceOnlineIds, nowTick]);

  // Role category counts
  const categoryCounts = useMemo(() => {
    const counts: Record<TrackedRoleCategory, number> = {
      sales_preorder: 0,
      sales_motorcycle: 0,
      driver_company: 0,
      helper_company: 0,
      driver_partner: 0,
      driver_cash: 0,
    };
    for (const item of fullTrackedRoster) {
      counts[item.roleCategory] = (counts[item.roleCategory] || 0) + 1;
    }
    return counts;
  }, [fullTrackedRoster]);

  // Filtered roster
  const filteredRoster = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return fullTrackedRoster.filter((item) => {
      if (selectedCategory !== 'all' && item.roleCategory !== selectedCategory) return false;
      if (viewMode === 'live') {
        if (statusFilter === 'online' && !item.isOnline) return false;
        if (statusFilter === 'has_location' && !item.location) return false;
      }
      if (q) {
        const hay = `${item.staffName} ${item.roleLabel} ${item.phone || ''} ${item.staffEmail}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [fullTrackedRoster, selectedCategory, viewMode, statusFilter, searchQuery]);

  const onlineTotalCount = useMemo(
    () => fullTrackedRoster.filter((s) => s.isOnline).length,
    [fullTrackedRoster]
  );
  const locatedTotalCount = useMemo(
    () => fullTrackedRoster.filter((s) => Boolean(s.location)).length,
    [fullTrackedRoster]
  );

  const selectedStaffItem = useMemo(
    () => fullTrackedRoster.find((s) => s.staffId === selectedStaffId) || null,
    [fullTrackedRoster, selectedStaffId]
  );

  // Load daily history summary counts when in history mode or date changes
  useEffect(() => {
    if (viewMode !== 'history') return;
    let active = true;
    void (async () => {
      const res = await fetchDailyHistoryStaffSummary(historyDate);
      if (!active) return;
      if (res.schemaMissing) setSchemaMissing(true);
      setHistoryStaffCounts(res.countsByStaffId);
    })();
    return () => {
      active = false;
    };
  }, [viewMode, historyDate]);

  // Load selected staff's daily route points
  const loadSelectedStaffHistory = useCallback(async () => {
    if (viewMode !== 'history' || !selectedStaffId) {
      setHistoryPoints([]);
      return;
    }
    setIsLoadingHistory(true);
    setIsPlaying(false);
    setPlaybackIndex(0);
    try {
      const res = await fetchStaffDailyRouteHistory({
        staffId: selectedStaffId,
        trackDate: historyDate,
      });
      if (res.schemaMissing) setSchemaMissing(true);
      setHistoryPoints(res.points);
    } finally {
      setIsLoadingHistory(false);
    }
  }, [viewMode, selectedStaffId, historyDate]);

  useEffect(() => {
    void loadSelectedStaffHistory();
  }, [loadSelectedStaffHistory]);

  // Auto-select a staff member when switching to history mode if none selected
  useEffect(() => {
    if (viewMode === 'history' && !selectedStaffId && fullTrackedRoster.length > 0) {
      const withHistory = fullTrackedRoster.find((s) => (historyStaffCounts[s.staffId] || 0) > 0);
      setSelectedStaffId((withHistory || fullTrackedRoster[0]).staffId);
    }
  }, [viewMode, selectedStaffId, fullTrackedRoster, historyStaffCounts]);

  // Route stats in history mode
  const routeStats = useMemo(() => {
    if (historyPoints.length === 0) {
      return { distanceKm: 0, pointCount: 0, startTime: '-', endTime: '-', maxSpeedKmh: 0 };
    }
    const distanceKm = computeRouteDistanceKm(historyPoints);
    let maxSpeedMps = 0;
    for (const pt of historyPoints) {
      if (pt.speed != null && Number.isFinite(pt.speed) && pt.speed > maxSpeedMps) {
        maxSpeedMps = pt.speed;
      }
    }
    return {
      distanceKm,
      pointCount: historyPoints.length,
      startTime: formatThaiClock(historyPoints[0].recordedAt),
      endTime: formatThaiClock(historyPoints[historyPoints.length - 1].recordedAt),
      maxSpeedKmh: Math.round(maxSpeedMps * 3.6),
    };
  }, [historyPoints]);

  // Playback timer
  useEffect(() => {
    if (!isPlaying || viewMode !== 'history' || historyPoints.length < 2) return;
    const intervalMs = Math.max(120, Math.round(650 / playbackSpeed));
    const timer = window.setInterval(() => {
      setPlaybackIndex((prev) => {
        if (prev >= historyPoints.length - 1) {
          setIsPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [isPlaying, viewMode, historyPoints.length, playbackSpeed]);

  // ============================================================================
  // Leaflet Map Initialization & Layer Rendering
  // ============================================================================

  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: DEFAULT_MAP_CENTER,
      zoom: 12,
      zoomControl: false,
    });
    L.control.zoom({ position: 'bottomright' }).addTo(map);

    const tileCfg = MAP_TILE_LAYERS[tileStyle];
    const tileLayer = L.tileLayer(tileCfg.url, {
      attribution: tileCfg.attribution,
      maxZoom: tileCfg.maxZoom,
    }).addTo(map);

    const liveGroup = L.layerGroup().addTo(map);
    const historyGroup = L.layerGroup().addTo(map);

    mapInstanceRef.current = map;
    tileLayerRef.current = tileLayer;
    liveLayerRef.current = liveGroup;
    historyLayerRef.current = historyGroup;

    // Ensure Leaflet measures container properly after layout settles
    const resizeTimer = window.setTimeout(() => {
      map.invalidateSize();
    }, 200);

    return () => {
      window.clearTimeout(resizeTimer);
      map.remove();
      mapInstanceRef.current = null;
      tileLayerRef.current = null;
      liveLayerRef.current = null;
      historyLayerRef.current = null;
      playbackMarkerRef.current = null;
      liveMarkersMapRef.current.clear();
    };
  }, []);

  // Switch tile layer cleanly
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }
    const cfg = MAP_TILE_LAYERS[tileStyle];
    tileLayerRef.current = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxZoom: cfg.maxZoom,
    }).addTo(map);
    try {
      localStorage.setItem(TILE_STORAGE_KEY, tileStyle);
    } catch {
      // ignore
    }
  }, [tileStyle]);

  // Helper to jump from popup into daily history
  const openStaffHistoryRef = useRef<(staffId: string) => void>(() => {});
  openStaffHistoryRef.current = (staffId: string) => {
    setSelectedStaffId(staffId);
    setViewMode('history');
    setHistoryDate(getTodayThailandDateIso());
  };

  // Render Live Markers on Leaflet
  useEffect(() => {
    const map = mapInstanceRef.current;
    const liveGroup = liveLayerRef.current;
    const historyGroup = historyLayerRef.current;
    if (!map || !liveGroup || !historyGroup) return;

    liveGroup.clearLayers();
    liveMarkersMapRef.current.clear();

    if (viewMode !== 'live') {
      return;
    }

    // Clear history layers in live mode
    historyGroup.clearLayers();
    if (playbackMarkerRef.current) {
      map.removeLayer(playbackMarkerRef.current);
      playbackMarkerRef.current = null;
    }

    const locatedItems = filteredRoster.filter((item) => item.location !== null);
    const bounds: L.LatLngExpression[] = [];

    for (const item of locatedItems) {
      const loc = item.location!;
      const meta = TRACKED_ROLE_META_MAP[item.roleCategory];
      const isSelected = item.staffId === selectedStaffId;
      const initials = escapeHtml(getInitials(item.staffName));
      const safeName = escapeHtml(item.staffName);
      const safeRole = escapeHtml(item.roleLabel || meta.label);
      const speedLabel = formatSpeedKmh(loc.speed);
      const relTime = escapeHtml(formatRelativeThaiTime(loc.updatedAt, nowTick));
      const clockTime = escapeHtml(formatThaiClock(loc.updatedAt));

      const iconHtml = `
        <div style="position:relative;display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-85%);">
          <div style="position:relative;width:${isSelected ? 40 : 34}px;height:${isSelected ? 40 : 34}px;border-radius:9999px;background:${meta.color};border:3px solid #ffffff;box-shadow:0 4px 12px rgba(15,23,42,0.32);display:flex;align-items:center;justify-content:center;color:#ffffff;font-weight:700;font-size:${isSelected ? 12 : 11}px;letter-spacing:-0.02em;">
            ${initials}
            ${
              item.isOnline
                ? `<span style="position:absolute;top:-3px;right:-3px;width:11px;height:11px;border-radius:9999px;background:#10B981;border:2px solid #ffffff;"></span>`
                : ''
            }
          </div>
          <div style="margin-top:3px;padding:1px 6px;border-radius:6px;background:rgba(15,23,42,0.86);color:#ffffff;font-size:10px;font-weight:600;white-space:nowrap;max-width:130px;overflow:hidden;text-overflow:ellipsis;box-shadow:0 2px 6px rgba(0,0,0,0.2);">
            ${safeName}
          </div>
        </div>
      `;

      const icon = L.divIcon({
        html: iconHtml,
        className: 'iora-live-staff-marker',
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });

      const marker = L.marker([loc.lat, loc.lng], {
        icon,
        zIndexOffset: isSelected ? 900 : item.isOnline ? 400 : 100,
      });

      const popupEl = document.createElement('div');
      popupEl.style.minWidth = '220px';
      popupEl.innerHTML = `
        <div style="font-family:inherit;color:#0F172A;">
          <div style="display:flex;align-items:center;gap:6px;margin-bottom:2px;">
            <span style="width:9px;height:9px;border-radius:9999px;background:${meta.color};display:inline-block;flex-shrink:0;"></span>
            <strong style="font-size:13px;line-height:1.25;">${safeName}</strong>
          </div>
          <div style="font-size:11px;color:#475569;margin-bottom:6px;">${safeRole}</div>
          <div style="font-size:11px;color:#334155;line-height:1.5;border-top:1px solid #E2E8F0;padding-top:6px;">
            <div><strong>สถานะ:</strong> ${item.isOnline ? '<span style="color:#059669;font-weight:600;">กำลังออนไลน์</span>' : 'พิกัดล่าสุด'} (${relTime})</div>
            <div><strong>เวลาอัปเดต:</strong> ${clockTime} น.</div>
            ${speedLabel ? `<div><strong>ความเร็ว:</strong> ${escapeHtml(speedLabel)}</div>` : ''}
            ${loc.accuracy != null ? `<div><strong>ความแม่นยำ:</strong> ±${Math.round(loc.accuracy)} ม.</div>` : ''}
            <div style="font-family:monospace;font-size:10px;color:#64748B;margin-top:2px;">${loc.lat.toFixed(5)}, ${loc.lng.toFixed(5)}</div>
          </div>
          <div style="display:flex;gap:6px;margin-top:8px;">
            <button data-history-btn="1" style="flex:1;padding:5px 8px;border-radius:7px;background:#2563EB;color:#fff;font-size:11px;font-weight:600;border:none;cursor:pointer;">ดูเส้นทางวันนี้</button>
            <a href="https://www.google.com/maps?q=${loc.lat},${loc.lng}" target="_blank" rel="noopener noreferrer" style="padding:5px 8px;border-radius:7px;background:#F1F5F9;color:#0F172A;font-size:11px;font-weight:600;text-decoration:none;border:1px solid #CBD5E1;">Google Maps</a>
          </div>
        </div>
      `;

      const histBtn = popupEl.querySelector('[data-history-btn="1"]');
      if (histBtn) {
        histBtn.addEventListener('click', () => {
          openStaffHistoryRef.current(item.staffId);
        });
      }

      marker.bindPopup(popupEl, { maxWidth: 280, offset: [0, -28] });
      marker.on('click', () => {
        setSelectedStaffId(item.staffId);
      });

      marker.addTo(liveGroup);
      liveMarkersMapRef.current.set(item.staffId, marker);
      bounds.push([loc.lat, loc.lng]);
    }

    // Auto-fit once on initial load if pins exist
    if (!didInitialFitRef.current && bounds.length > 0) {
      didInitialFitRef.current = true;
      if (bounds.length === 1) {
        map.setView(bounds[0], 15);
      } else {
        map.fitBounds(L.latLngBounds(bounds), { padding: [52, 52], maxZoom: 15 });
      }
    }

    // Follow selected staff smoothly if follow mode enabled
    if (followSelected && selectedStaffId) {
      const target = locatedItems.find((i) => i.staffId === selectedStaffId);
      if (target?.location) {
        map.panTo([target.location.lat, target.location.lng], { animate: true });
      }
    }
  }, [viewMode, filteredRoster, selectedStaffId, followSelected, nowTick]);

  // Render Daily Route History Polyline & Waypoints on Leaflet
  useEffect(() => {
    const map = mapInstanceRef.current;
    const historyGroup = historyLayerRef.current;
    const liveGroup = liveLayerRef.current;
    if (!map || !historyGroup || !liveGroup) return;

    if (viewMode !== 'history') return;

    liveGroup.clearLayers();
    historyGroup.clearLayers();
    if (playbackMarkerRef.current) {
      map.removeLayer(playbackMarkerRef.current);
      playbackMarkerRef.current = null;
    }

    if (historyPoints.length === 0) return;

    const category =
      selectedStaffItem?.roleCategory || historyPoints[0].roleCategory || 'driver_company';
    const routeColor = TRACKED_ROLE_META_MAP[category].color;
    const latLngs: L.LatLngExpression[] = historyPoints.map((pt) => [pt.lat, pt.lng]);

    // Outer halo + inner colored polyline for crisp contrast on any basemap
    L.polyline(latLngs, {
      color: '#ffffff',
      weight: 7,
      opacity: 0.85,
      lineJoin: 'round',
    }).addTo(historyGroup);

    L.polyline(latLngs, {
      color: routeColor,
      weight: 4,
      opacity: 0.95,
      lineJoin: 'round',
    }).addTo(historyGroup);

    // Intermediate clickable dots (sample if > 150 points so map remains ultra smooth)
    const step = Math.max(1, Math.floor(historyPoints.length / 120));
    for (let i = 1; i < historyPoints.length - 1; i += step) {
      const pt = historyPoints[i];
      const speedLabel = formatSpeedKmh(pt.speed);
      const dot = L.circleMarker([pt.lat, pt.lng], {
        radius: 4,
        color: '#ffffff',
        weight: 1.5,
        fillColor: routeColor,
        fillOpacity: 0.9,
      });
      dot.bindPopup(
        `<div style="font-size:11px;color:#0F172A;">
          <strong>จุดที่ ${i + 1} / ${historyPoints.length}</strong><br/>
          เวลา: ${escapeHtml(formatThaiClock(pt.recordedAt))} น.<br/>
          ${speedLabel ? `ความเร็ว: ${escapeHtml(speedLabel)}<br/>` : ''}
          <span style="font-family:monospace;font-size:10px;color:#64748B;">${pt.lat.toFixed(5)}, ${pt.lng.toFixed(5)}</span>
        </div>`
      );
      dot.addTo(historyGroup);
    }

    // Start Marker
    const first = historyPoints[0];
    const startIcon = L.divIcon({
      html: `<div style="transform:translate(-50%,-50%);padding:2px 8px;border-radius:9999px;background:#059669;color:#fff;font-size:10px;font-weight:700;border:2px solid #fff;box-shadow:0 3px 10px rgba(0,0,0,0.28);white-space:nowrap;">เริ่ม ${escapeHtml(formatThaiClock(first.recordedAt).slice(0, 5))}</div>`,
      className: 'iora-route-start-marker',
      iconSize: [0, 0],
    });
    L.marker([first.lat, first.lng], { icon: startIcon, zIndexOffset: 600 })
      .bindPopup(
        `<div style="font-size:11px;"><strong>จุดเริ่มต้นของวัน</strong><br/>เวลา ${escapeHtml(formatThaiClock(first.recordedAt))} น.</div>`
      )
      .addTo(historyGroup);

    // End Marker
    const last = historyPoints[historyPoints.length - 1];
    const endIcon = L.divIcon({
      html: `<div style="transform:translate(-50%,-50%);padding:2px 8px;border-radius:9999px;background:#DC2626;color:#fff;font-size:10px;font-weight:700;border:2px solid #fff;box-shadow:0 3px 10px rgba(0,0,0,0.28);white-space:nowrap;">ล่าสุด ${escapeHtml(formatThaiClock(last.recordedAt).slice(0, 5))}</div>`,
      className: 'iora-route-end-marker',
      iconSize: [0, 0],
    });
    L.marker([last.lat, last.lng], { icon: endIcon, zIndexOffset: 650 })
      .bindPopup(
        `<div style="font-size:11px;"><strong>จุดล่าสุดของวัน</strong><br/>เวลา ${escapeHtml(formatThaiClock(last.recordedAt))} น.</div>`
      )
      .addTo(historyGroup);

    if (latLngs.length === 1) {
      map.setView(latLngs[0], 15);
    } else {
      map.fitBounds(L.latLngBounds(latLngs), { padding: [56, 56], maxZoom: 16 });
    }
  }, [viewMode, historyPoints, selectedStaffItem?.roleCategory]);

  // Update playback scrubber marker
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || viewMode !== 'history' || historyPoints.length === 0) return;

    const idx = Math.min(Math.max(0, playbackIndex), historyPoints.length - 1);
    const pt = historyPoints[idx];
    if (!pt) return;

    const playbackIcon = L.divIcon({
      html: `<div style="transform:translate(-50%,-50%);width:18px;height:18px;border-radius:9999px;background:#0F172A;border:3px solid #FBBF24;box-shadow:0 2px 10px rgba(0,0,0,0.4);"></div>`,
      className: 'iora-playback-marker',
      iconSize: [0, 0],
    });

    if (!playbackMarkerRef.current) {
      playbackMarkerRef.current = L.marker([pt.lat, pt.lng], {
        icon: playbackIcon,
        zIndexOffset: 950,
      }).addTo(map);
    } else {
      playbackMarkerRef.current.setLatLng([pt.lat, pt.lng]);
    }

    if (isPlaying) {
      map.panTo([pt.lat, pt.lng], { animate: true, duration: 0.3 });
    }
  }, [viewMode, historyPoints, playbackIndex, isPlaying]);

  // Actions
  const handleSelectStaffRow = (item: TrackedStaffRosterItem) => {
    setSelectedStaffId(item.staffId);
    if (viewMode === 'live' && item.location && mapInstanceRef.current) {
      mapInstanceRef.current.flyTo([item.location.lat, item.location.lng], 16, {
        duration: 0.65,
      });
      const marker = liveMarkersMapRef.current.get(item.staffId);
      if (marker) {
        window.setTimeout(() => marker.openPopup(), 400);
      }
    }
  };

  const handleFitAllBounds = () => {
    const map = mapInstanceRef.current;
    if (!map) return;
    if (viewMode === 'live') {
      const coords = filteredRoster
        .filter((s) => s.location !== null)
        .map((s) => [s.location!.lat, s.location!.lng] as L.LatLngExpression);
      if (coords.length === 0) {
        map.setView(DEFAULT_MAP_CENTER, 12);
      } else if (coords.length === 1) {
        map.flyTo(coords[0], 15, { duration: 0.5 });
      } else {
        map.fitBounds(L.latLngBounds(coords), { padding: [52, 52], maxZoom: 15 });
      }
    } else if (historyPoints.length > 0) {
      const coords = historyPoints.map((p) => [p.lat, p.lng] as L.LatLngExpression);
      if (coords.length === 1) {
        map.flyTo(coords[0], 15, { duration: 0.5 });
      } else {
        map.fitBounds(L.latLngBounds(coords), { padding: [56, 56], maxZoom: 16 });
      }
    }
  };

  const handleCopySql = async () => {
    try {
      await navigator.clipboard.writeText(STAFF_LOCATIONS_SETUP_SQL);
      setSqlCopied(true);
      onShowToast?.('success', 'คัดลอก SQL แล้ว', 'นำไปวางและกด Run ใน Supabase SQL Editor ได้เลยครับ');
      window.setTimeout(() => setSqlCopied(false), 2500);
    } catch {
      onShowToast?.('error', 'คัดลอกไม่สำเร็จ', 'กรุณาคัดลอกโค้ด SQL จากกล่องด้านล่างด้วยตนเอง');
    }
  };

  const currentPlaybackPoint =
    viewMode === 'history' && historyPoints.length > 0
      ? historyPoints[Math.min(playbackIndex, historyPoints.length - 1)]
      : null;

  return (
    <div className="space-y-4">
      {/* Top Header & Workspace Toolbar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl shadow-xs p-4 sm:p-5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3.5">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl page-header-icon flex items-center justify-center shrink-0">
              <MapPin className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white tracking-tight truncate">
                ติดตามโลเคชั่นพนักงาน
              </h1>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      isRealtimeConnected ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-600'
                    }`}
                  />
                  {isRealtimeConnected ? 'เชื่อมต่อ Realtime แล้ว' : 'กำลังเชื่อม Realtime'}
                </span>
                <span aria-hidden="true">·</span>
                <span>ออนไลน์ {onlineTotalCount} คน</span>
                <span aria-hidden="true">·</span>
                <span>มีพิกัดล่าสุด {locatedTotalCount} คน</span>
                <span aria-hidden="true">·</span>
                <span>กลุ่มเป้าหมายทั้งหมด {fullTrackedRoster.length} คน</span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {/* Mode Switcher */}
            <div className="inline-flex items-center p-1 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700">
              <button
                type="button"
                onClick={() => setViewMode('live')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  viewMode === 'live'
                    ? 'bg-white dark:bg-slate-900 text-[#2563EB] dark:text-blue-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Radio className="w-3.5 h-3.5" />
                ติดตามสด (Realtime)
              </button>
              <button
                type="button"
                onClick={() => setViewMode('history')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  viewMode === 'history'
                    ? 'bg-white dark:bg-slate-900 text-[#2563EB] dark:text-blue-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <History className="w-3.5 h-3.5" />
                เส้นทางย้อนหลังรายวัน
              </button>
            </div>

            <button
              type="button"
              onClick={handleFitAllBounds}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              title="ปรับมุมมองแผนที่ให้เห็นทั้งหมด"
            >
              <Crosshair className="w-3.5 h-3.5" />
              ซูมรวมทั้งหมด
            </button>

            <button
              type="button"
              onClick={() => {
                if (viewMode === 'live') {
                  void loadLiveLocations(false);
                } else {
                  void loadSelectedStaffHistory();
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isLoadingLive || isLoadingHistory ? 'animate-spin' : ''}`}
              />
              รีเฟรช
            </button>
          </div>
        </div>

        {/* Role Category Filter Bar (6 Exact Requested Positions) */}
        <div className="mt-4 pt-3.5 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSelectedCategory('all')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
              selectedCategory === 'all'
                ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white'
                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            ทุกตำแหน่ง ({fullTrackedRoster.length})
          </button>

          {TRACKED_ROLE_CATEGORIES.map((cat) => {
            const active = selectedCategory === cat.id;
            const count = categoryCounts[cat.id] || 0;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSelectedCategory(cat.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                  active
                    ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: cat.color }}
                />
                <span>{cat.label}</span>
                <span className={active ? 'opacity-80' : 'text-slate-400'}>({count})</span>
              </button>
            );
          })}
        </div>

        {/* Self GPS Reporter Bar (shown if logged-in user is in one of the 6 tracked positions) */}
        {reporterState?.isEligibleRole && (
          <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
              <Navigation
                className={`w-3.5 h-3.5 shrink-0 ${
                  reporterState.isSharingActive ? 'text-emerald-600' : 'text-slate-400'
                }`}
              />
              <span>
                อุปกรณ์ของคุณ:{' '}
                <strong className="text-slate-900 dark:text-white">
                  {reporterState.isPausedByUser
                    ? 'พักการแชร์พิกัดชั่วคราว'
                    : reporterState.permissionState === 'denied'
                    ? 'ยังไม่ได้อนุญาต GPS'
                    : reporterState.isSharingActive
                    ? 'กำลังแชร์พิกัดแบบเรียลไทม์'
                    : 'รอรับสัญญาณ GPS'}
                </strong>
                {reporterState.lastPublishedAt && (
                  <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                    {' '}
                    · ล่าสุด {formatThaiClock(reporterState.lastPublishedAt)} น.
                  </span>
                )}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={async () => {
                  const ok = await reporterState.sendPingNow();
                  if (ok) {
                    onShowToast?.('success', 'อัปเดตพิกัดแล้ว', 'ส่งพิกัดปัจจุบันขึ้นแผนที่เรียบร้อย');
                    void loadLiveLocations(true);
                  } else {
                    onShowToast?.(
                      'warning',
                      'ดึงพิกัดไม่สำเร็จ',
                      reporterState.errorMessage || 'กรุณาเปิดสิทธิ์ Location บนอุปกรณ์'
                    );
                  }
                }}
                className="px-2.5 py-1 text-xs font-semibold text-[#2563EB] bg-blue-50 dark:bg-blue-950/50 hover:bg-blue-100 dark:hover:bg-blue-900/50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                ส่งพิกัดตอนนี้
              </button>
              <button
                type="button"
                onClick={reporterState.toggleSharing}
                className="px-2.5 py-1 text-xs font-semibold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {reporterState.isPausedByUser ? 'เปิดแชร์พิกัด' : 'พักชั่วคราว'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Supabase Table Setup Banner (only if staff_live_locations / staff_location_history table not created yet) */}
      {schemaMissing && (
        <div className="bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-2xl p-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <Database className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="text-xs text-amber-900 dark:text-amber-100">
                <p className="font-bold">
                  ยังไม่ได้สร้างตารางเก็บพิกัดและประวัติเส้นทางใน Supabase
                </p>
                <p className="text-amber-800/90 dark:text-amber-200/80 mt-0.5">
                  การติดตามสดขณะเปิดหน้าจอใช้งานได้ทันทีผ่าน Realtime แต่หากต้องการบันทึกพิกัดล่าสุดและเส้นทางย้อนหลังรายวัน กรุณารันสคริปต์ SQL ใน Supabase SQL Editor 1 ครั้ง
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCopySql}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {sqlCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {sqlCopied ? 'คัดลอกแล้ว' : 'คัดลอก SQL'}
              </button>
              <button
                type="button"
                onClick={() => setShowSqlPanel((v) => !v)}
                className="px-3 py-1.5 text-xs font-semibold text-amber-900 dark:text-amber-200 bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 rounded-lg hover:bg-amber-100/60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {showSqlPanel ? 'ซ่อน SQL' : 'ดูสคริปต์ SQL'}
              </button>
            </div>
          </div>

          {showSqlPanel && (
            <pre className="mt-3 p-3 rounded-xl bg-slate-950 text-slate-100 text-[11px] font-mono overflow-x-auto max-h-60 border border-slate-800">
              {STAFF_LOCATIONS_SETUP_SQL}
            </pre>
          )}
        </div>
      )}

      {/* Main Split Workspace: Staff Directory (Left) + Leaflet Map (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* Left Sidebar Panel */}
        <div className="lg:col-span-4 xl:col-span-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl flex flex-col overflow-hidden min-h-[420px] lg:max-h-[calc(100vh-225px)]">
          {/* Search & Status Filters */}
          <div className="p-3.5 border-b border-slate-100 dark:border-slate-800 space-y-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ค้นหาชื่อ, เบอร์โทร, ตำแหน่ง..."
                className="w-full pl-9 pr-8 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB] text-slate-900 dark:text-white"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                  aria-label="ล้างคำค้นหา"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {viewMode === 'live' ? (
              <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
                {(
                  [
                    { id: 'all', label: 'ทั้งหมด' },
                    { id: 'online', label: 'ออนไลน์' },
                    { id: 'has_location', label: 'มีพิกัด' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setStatusFilter(opt.id)}
                    className={`py-1.5 text-[11px] font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                      statusFilter === opt.id
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            ) : (
              <div className="space-y-2">
                <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  เลือกวันที่ดูเส้นทางย้อนหลัง
                </label>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setHistoryDate((d) => shiftIsoDate(d, -1))}
                    className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
                    title="วันก่อนหน้า"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <div className="relative flex-1">
                    <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5 pointer-events-none" />
                    <input
                      type="date"
                      value={historyDate}
                      max={getTodayThailandDateIso()}
                      onChange={(e) => setHistoryDate(e.target.value || getTodayThailandDateIso())}
                      className="w-full pl-8 pr-2 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white tabular-nums"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const next = shiftIsoDate(historyDate, 1);
                      if (next <= getTodayThailandDateIso()) setHistoryDate(next);
                    }}
                    disabled={historyDate >= getTodayThailandDateIso()}
                    className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 disabled:opacity-40 cursor-pointer"
                    title="วันถัดไป"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setHistoryDate(getTodayThailandDateIso())}
                    className="px-2.5 py-1.5 text-[11px] font-semibold text-[#2563EB] bg-blue-50 dark:bg-blue-950/50 rounded-lg hover:bg-blue-100 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    วันนี้
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Staff List */}
          <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
            {isLoadingLive && filteredRoster.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 flex flex-col items-center gap-2">
                <Loader2 className="w-5 h-5 animate-spin text-[#2563EB]" />
                <span>กำลังโหลดข้อมูลตำแหน่งพนักงาน...</span>
              </div>
            ) : filteredRoster.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400 space-y-1.5">
                <Users className="w-7 h-7 mx-auto text-slate-300 dark:text-slate-600" />
                <p className="font-semibold text-slate-700 dark:text-slate-300">
                  ไม่พบพนักงานที่ตรงกับเงื่อนไข
                </p>
                <p className="text-[11px]">
                  ลองล้างคำค้นหาหรือเปลี่ยนตัวกรองตำแหน่งด้านบน
                </p>
              </div>
            ) : (
              filteredRoster.map((item) => {
                const meta = TRACKED_ROLE_META_MAP[item.roleCategory];
                const isSelected = item.staffId === selectedStaffId;
                const speedText = formatSpeedKmh(item.location?.speed);
                const histCount = historyStaffCounts[item.staffId] || 0;

                return (
                  <div
                    key={item.staffId}
                    onClick={() => handleSelectStaffRow(item)}
                    className={`px-3.5 py-3 transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-blue-50/70 dark:bg-blue-950/40'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <div
                          className="w-8 h-8 rounded-full flex items-center justify-center text-[11px] font-bold text-white shrink-0 relative mt-0.5"
                          style={{ backgroundColor: meta.color }}
                        >
                          {getInitials(item.staffName)}
                          {item.isOnline && (
                            <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-slate-900" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                            {item.staffName}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {item.roleLabel}
                          </p>
                          <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] tabular-nums">
                            {viewMode === 'live' ? (
                              <>
                                <span
                                  className={
                                    item.isOnline
                                      ? 'font-semibold text-emerald-700 dark:text-emerald-400'
                                      : item.location
                                      ? 'text-slate-600 dark:text-slate-300'
                                      : 'text-slate-400 dark:text-slate-500'
                                  }
                                >
                                  {item.isOnline
                                    ? 'ออนไลน์'
                                    : formatRelativeThaiTime(item.location?.updatedAt, nowTick)}
                                </span>
                                {item.location && (
                                  <>
                                    <span className="text-slate-300 dark:text-slate-600">·</span>
                                    <span className="text-slate-500 dark:text-slate-400">
                                      {formatThaiClock(item.location.updatedAt).slice(0, 5)} น.
                                    </span>
                                  </>
                                )}
                                {speedText && (
                                  <>
                                    <span className="text-slate-300 dark:text-slate-600">·</span>
                                    <span className="text-slate-600 dark:text-slate-300">
                                      {speedText}
                                    </span>
                                  </>
                                )}
                              </>
                            ) : (
                              <span
                                className={
                                  histCount > 0
                                    ? 'font-semibold text-[#2563EB] dark:text-blue-400'
                                    : 'text-slate-400 dark:text-slate-500'
                                }
                              >
                                {histCount > 0
                                  ? `บันทึกแล้ว ${histCount.toLocaleString()} จุด`
                                  : 'ไม่มีประวัติเส้นทางวันนี้'}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {viewMode === 'live' && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedStaffId(item.staffId);
                            setViewMode('history');
                            setHistoryDate(getTodayThailandDateIso());
                          }}
                          className="px-2 py-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:text-[#2563EB] dark:hover:text-blue-400 hover:bg-white dark:hover:bg-slate-800 border border-slate-200/80 dark:border-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                          title="ดูเส้นทางย้อนหลังรายวัน"
                        >
                          เส้นทาง
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Right Map Viewport & Controls */}
        <div className="lg:col-span-8 xl:col-span-9 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden flex flex-col">
          {/* Map Sub-header Bar */}
          <div className="px-4 py-2.5 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50/60 dark:bg-slate-900">
            <div className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200 min-w-0">
              {viewMode === 'live' ? (
                <>
                  <MapPin className="w-4 h-4 text-[#2563EB] shrink-0" />
                  <span className="font-semibold truncate">
                    {selectedStaffItem
                      ? `${selectedStaffItem.staffName} (${selectedStaffItem.roleLabel})`
                      : `แผนที่ตำแหน่งปัจจุบัน (แสดง ${filteredRoster.filter((s) => s.location).length} หมุด)`}
                  </span>
                </>
              ) : (
                <>
                  <RouteIcon className="w-4 h-4 text-[#2563EB] shrink-0" />
                  <span className="font-semibold truncate">
                    {selectedStaffItem
                      ? `เส้นทางของ ${selectedStaffItem.staffName} · วันที่ ${historyDate}`
                      : `เลือกพนักงานด้านซ้ายเพื่อดูเส้นทางวันที่ ${historyDate}`}
                  </span>
                </>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {viewMode === 'live' && selectedStaffItem?.location && (
                <>
                  <button
                    type="button"
                    onClick={() => setFollowSelected((v) => !v)}
                    className={`px-2.5 py-1 text-[11px] font-semibold rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                      followSelected
                        ? 'bg-[#2563EB] text-white border-[#2563EB]'
                        : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {followSelected ? 'กำลังเกาะติดหมุด' : 'เกาะติดหมุดนี้'}
                  </button>
                  <a
                    href={`https://www.google.com/maps?q=${selectedStaffItem.location.lat},${selectedStaffItem.location.lng}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-100 whitespace-nowrap"
                  >
                    <ExternalLink className="w-3 h-3" />
                    Google Maps
                  </a>
                </>
              )}

              {/* Map Tile Switcher */}
              <div className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                <Layers className="w-3.5 h-3.5 text-slate-400 ml-1.5 mr-0.5 hidden sm:block" />
                {(Object.keys(MAP_TILE_LAYERS) as MapTileStyle[]).map((styleKey) => (
                  <button
                    key={styleKey}
                    type="button"
                    onClick={() => setTileStyle(styleKey)}
                    className={`px-2 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      tileStyle === styleKey
                        ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {MAP_TILE_LAYERS[styleKey].label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Leaflet Canvas */}
          <div className="relative flex-1 min-h-[460px] lg:min-h-[540px]">
            <div ref={mapContainerRef} className="w-full h-full min-h-[460px] lg:min-h-[540px] z-0" />

            {/* Empty / Loading overlay inside map for History Mode */}
            {viewMode === 'history' && isLoadingHistory && (
              <div className="absolute inset-0 z-10 bg-white/60 dark:bg-slate-950/60 backdrop-blur-[1px] flex items-center justify-center">
                <div className="px-4 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-md flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                  <Loader2 className="w-4 h-4 animate-spin text-[#2563EB]" />
                  กำลังโหลดประวัติเส้นทางวันที่ {historyDate}...
                </div>
              </div>
            )}

            {viewMode === 'history' && !isLoadingHistory && historyPoints.length === 0 && (
              <div className="absolute top-4 left-1/2 -translate-x-1/2 z-10 px-4 py-2.5 rounded-xl bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-700 shadow-md text-xs text-slate-700 dark:text-slate-200 text-center max-w-sm">
                <p className="font-bold">ไม่มีข้อมูลเส้นทางในวันที่ {historyDate}</p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  {selectedStaffItem
                    ? `${selectedStaffItem.staffName} ยังไม่มีการบันทึกพิกัดในวันที่เลือก`
                    : 'กรุณาเลือกพนักงานจากรายการด้านซ้าย'}
                </p>
              </div>
            )}
          </div>

          {/* Daily Route History KPI & Playback Scrubber Bar */}
          {viewMode === 'history' && historyPoints.length > 0 && (
            <div className="p-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900 space-y-3">
              {/* Route Metrics Strip (Zero-pill, tabular-nums) */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="inline-flex items-center gap-1 font-semibold text-slate-900 dark:text-white">
                    <RouteIcon className="w-3.5 h-3.5 text-[#2563EB]" />
                    ระยะทางรวม {routeStats.distanceKm.toFixed(2)} กม.
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5 text-slate-400" />
                    {routeStats.startTime.slice(0, 5)} – {routeStats.endTime.slice(0, 5)} น.
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{routeStats.pointCount.toLocaleString()} จุดพิกัด</span>
                  {routeStats.maxSpeedKmh > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1">
                        <Gauge className="w-3.5 h-3.5 text-slate-400" />
                        สูงสุด {routeStats.maxSpeedKmh} กม./ชม.
                      </span>
                    </>
                  )}
                </div>

                {currentPlaybackPoint && (
                  <div className="text-[11px] font-mono text-slate-600 dark:text-slate-300">
                    จุดที่ {playbackIndex + 1}/{historyPoints.length} ·{' '}
                    {formatThaiClock(currentPlaybackPoint.recordedAt)} น.
                    {formatSpeedKmh(currentPlaybackPoint.speed)
                      ? ` · ${formatSpeedKmh(currentPlaybackPoint.speed)}`
                      : ''}
                  </div>
                )}
              </div>

              {/* Playback Controls */}
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    if (playbackIndex >= historyPoints.length - 1) {
                      setPlaybackIndex(0);
                    }
                    setIsPlaying((p) => !p);
                  }}
                  disabled={historyPoints.length < 2}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  {isPlaying ? 'หยุดเล่น' : 'เล่นย้อนหลัง'}
                </button>

                <input
                  type="range"
                  min={0}
                  max={Math.max(0, historyPoints.length - 1)}
                  value={Math.min(playbackIndex, Math.max(0, historyPoints.length - 1))}
                  onChange={(e) => {
                    setIsPlaying(false);
                    setPlaybackIndex(Number(e.target.value));
                  }}
                  className="flex-1 accent-[#2563EB] cursor-pointer"
                />

                <div className="inline-flex items-center gap-1 shrink-0">
                  {([1, 2, 4] as const).map((spd) => (
                    <button
                      key={spd}
                      type="button"
                      onClick={() => setPlaybackSpeed(spd)}
                      className={`px-2 py-1 text-[11px] font-semibold rounded-md border transition-colors cursor-pointer tabular-nums ${
                        playbackSpeed === spd
                          ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white'
                          : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {spd}x
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
