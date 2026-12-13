import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  MapPin,
  Navigation,
  Sparkles,
  ArrowUp,
  ArrowDown,
  RotateCcw,
  Copy,
  Check,
  ExternalLink,
  Warehouse,
  Settings2,
  Layers,
  Truck,
  AlertTriangle,
  Loader2,
  Route as RouteIcon,
  Eye,
  EyeOff,
  Save,
  RefreshCw,
  Move,
  Crosshair,
  Map as MapIcon,
  Cloud,
} from 'lucide-react';
import {
  PlannedTruckTrip,
  OnlineGroupedOrder,
  isPendingMcInboxRow,
  isUnassignedStagingRow,
} from '../utils/onlineOrderCsv';
import { geocodeThaiAddressDirect, computeOsrmRouteDirect } from '../utils/freeMapsCore';
import {
  fetchOnlineAddressPinsFromSheet,
  upsertOnlineAddressPinsToSheet,
  deleteOnlineAddressPinFromSheet,
} from '../services/googleSheets';

// ============================================================================
// CONSTANTS & TYPES (100% Free OpenStreetMap + Leaflet + OSRM, Zero API Key)
// ============================================================================
const DEPOT_STORAGE_KEY = 'iora_online_depot_config_v2';
const GEOCODE_CACHE_STORAGE_KEY = 'iora_online_osm_geocode_cache_v3';
const ROUTE_ORDER_STORAGE_KEY = 'iora_online_route_order_v1';
const TILE_STYLE_STORAGE_KEY = 'iora_online_map_tile_style_v1';

type MapTileStyle = 'osm' | 'carto_light' | 'satellite';

const MAP_TILE_LAYERS: Record<
  MapTileStyle,
  { label: string; url: string; attribution: string; maxZoom: number }
> = {
  osm: {
    label: 'แผนที่ถนน (OSM)',
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    maxZoom: 19,
  },
  carto_light: {
    label: 'แผนที่โทนสว่าง',
    url: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
    attribution: '&copy; OpenStreetMap &copy; CARTO',
    maxZoom: 19,
  },
  satellite: {
    label: 'ภาพถ่ายดาวเทียม',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: '&copy; Esri World Imagery',
    maxZoom: 19,
  },
};

const TRUCK_ROUTE_COLORS = [
  '#2563EB', // Blue
  '#059669', // Emerald
  '#7C3AED', // Violet
  '#EA580C', // Orange
  '#0891B2', // Cyan
  '#DB2777', // Pink
  '#4F46E5', // Indigo
  '#CA8A04', // Amber
  '#0D9488', // Teal
  '#DC2626', // Red
];

export interface DepotConfig {
  name: string;
  address: string;
  lat: number;
  lng: number;
  isConfigured: boolean;
}

const DEFAULT_DEPOT_CONFIG: DepotConfig = {
  name: 'บริษัท โทเทิล ฟู้ดส์ แอนด์ เบฟเวอเรจ จำกัด',
  address: 'ซอยท่านผู้หญิง ต.เทพารักษ์ อ.เมืองสมุทรปราการ จ.สมุทรปราการ 10270',
  lat: 13.6319965,
  lng: 100.6026683,
  isConfigured: true,
};

interface CachedGeocodeEntry {
  lat: number;
  lng: number;
  formattedAddress: string;
  approximate: boolean;
  manualPin?: boolean;
  cachedAt: number;
}

interface DeliveryStop {
  stopKey: string;
  addressQuery: string;
  displayAddress: string;
  postalCode: string;
  city: string;
  recipientNames: string[];
  phones: string[];
  orders: OnlineGroupedOrder[];
  totalPacks: number;
  hasMasked: boolean;
  hasUrgentSla: boolean;
  hasCarryover: boolean;
}

interface ComputedRouteData {
  distanceMeters: number;
  durationSeconds: number;
  coordinates: Array<[number, number]>; // [lat, lng] for Leaflet Polyline
  legs: Array<{ distanceMeters: number; durationSeconds: number }>;
  isFallbackStraightLine?: boolean;
  optimizedApplied?: boolean;
}

const DEPOT_PIN_SHEET_KEY = '__DEPOT_CONFIG__';

interface OnlineRouteMapViewProps {
  planDate: string;
  truckTrips: PlannedTruckTrip[];
  initialSelectedTripId?: string | null;
  onClearInitialSelection?: () => void;
  spreadsheetId?: string;
  sheetsConnected?: boolean;
}

// ============================================================================
// HELPERS
// ============================================================================
function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getTripDisplayTitle(trip: PlannedTruckTrip): string {
  if (trip.matchReason === 'unassigned') {
    return `${trip.tripId} (รอจัดหารถเพิ่ม)`;
  }
  return trip.vehiclePlate ? `${trip.vehiclePlate} · ${trip.tripId}` : trip.tripId;
}

function getTripShortLabel(trip: PlannedTruckTrip): string {
  if (trip.matchReason === 'unassigned') return `รอจัดหารถ #${trip.tripIndex}`;
  return trip.vehiclePlate || trip.tripId;
}

function loadDepotConfig(): DepotConfig {
  try {
    const raw = localStorage.getItem(DEPOT_STORAGE_KEY);
    if (!raw) return DEFAULT_DEPOT_CONFIG;
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed.lat === 'number' &&
      typeof parsed.lng === 'number' &&
      Number.isFinite(parsed.lat) &&
      Number.isFinite(parsed.lng)
    ) {
      return {
        name: String(parsed.name || 'คลังสินค้าหลัก'),
        address: String(parsed.address || ''),
        lat: parsed.lat,
        lng: parsed.lng,
        isConfigured: Boolean(parsed.isConfigured),
      };
    }
  } catch {
    // ignore
  }
  return DEFAULT_DEPOT_CONFIG;
}

function loadGeocodeCache(): Record<string, CachedGeocodeEntry> {
  try {
    const raw = localStorage.getItem(GEOCODE_CACHE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const cleaned: Record<string, CachedGeocodeEntry> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, any>)) {
      if (v && typeof v.lat === 'number' && typeof v.lng === 'number') {
        cleaned[k] = v as CachedGeocodeEntry;
      }
    }
    return cleaned;
  } catch {
    return {};
  }
}

function saveGeocodeCache(cache: Record<string, CachedGeocodeEntry>) {
  try {
    const entries = Object.entries(cache);
    // Always preserve manual pins first when trimming
    const trimmed =
      entries.length > 1500
        ? Object.fromEntries(
            entries
              .sort((a, b) => {
                if (a[1].manualPin && !b[1].manualPin) return -1;
                if (!a[1].manualPin && b[1].manualPin) return 1;
                return (b[1].cachedAt || 0) - (a[1].cachedAt || 0);
              })
              .slice(0, 1500)
          )
        : cache;
    localStorage.setItem(GEOCODE_CACHE_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore
  }
}

function loadSavedRouteOrders(): Record<string, string[]> {
  try {
    const raw = localStorage.getItem(ROUTE_ORDER_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveRouteOrders(ordersMap: Record<string, string[]>) {
  try {
    localStorage.setItem(ROUTE_ORDER_STORAGE_KEY, JSON.stringify(ordersMap));
  } catch {
    // ignore
  }
}

function loadTileStyle(): MapTileStyle {
  try {
    const raw = localStorage.getItem(TILE_STYLE_STORAGE_KEY);
    if (raw === 'osm' || raw === 'carto_light' || raw === 'satellite') return raw;
  } catch {
    // ignore
  }
  return 'osm';
}

function buildAddressQueryForOrder(ord: OnlineGroupedOrder): string {
  const cleanAddr = (ord.address || '').replace(/\*+/g, '').replace(/\s+/g, ' ').trim();
  const city = (ord.city || '').trim();
  const zip = (ord.postalCode || '').trim();

  if (ord.isMasked || cleanAddr.length < 6) {
    return [city, zip].filter(Boolean).join(' ');
  }

  // Only append city/postalCode if not already present inside ord.address
  const parts: string[] = [cleanAddr];
  if (city && !cleanAddr.includes(city)) {
    parts.push(city);
  }
  if (zip && !cleanAddr.includes(zip)) {
    parts.push(zip);
  }
  return parts.join(' ');
}

function buildStopsForTrip(trip: PlannedTruckTrip): DeliveryStop[] {
  const groupedByKey: Record<string, DeliveryStop> = {};
  const orderedKeys: string[] = [];

  for (const ord of trip.orders) {
    if (
      ord.deliveryStatus === 'cancelled' ||
      ord.deliveryStatus === 'deferred' ||
      isUnassignedStagingRow(ord) ||
      isPendingMcInboxRow(ord)
    ) {
      continue;
    }
    const addrNorm = (ord.address || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const stopKey = ord.isMasked
      ? `masked::${ord.orderNumber}`
      : `${ord.postalCode || ''}::${addrNorm || ord.orderNumber}`;

    if (!groupedByKey[stopKey]) {
      orderedKeys.push(stopKey);
      groupedByKey[stopKey] = {
        stopKey,
        addressQuery: buildAddressQueryForOrder(ord),
        displayAddress: ord.address || [ord.city, ord.postalCode].filter(Boolean).join(' '),
        postalCode: ord.postalCode || '',
        city: ord.city || '',
        recipientNames: ord.recipientName ? [ord.recipientName] : [],
        phones: ord.phone ? [ord.phone] : [],
        orders: [ord],
        totalPacks: ord.totalPacks,
        hasMasked: ord.isMasked,
        hasUrgentSla: ord.sla?.priority === 'critical' || Boolean(ord.sla?.isOverdue),
        hasCarryover: Boolean(ord.carryoverMeta?.isCarryover || ord.deliveryStatus === 'carryover'),
      };
    } else {
      const existing = groupedByKey[stopKey];
      existing.orders.push(ord);
      existing.totalPacks += ord.totalPacks;
      if (ord.recipientName && !existing.recipientNames.includes(ord.recipientName)) {
        existing.recipientNames.push(ord.recipientName);
      }
      if (ord.phone && !existing.phones.includes(ord.phone)) {
        existing.phones.push(ord.phone);
      }
      if (ord.isMasked) existing.hasMasked = true;
      if (ord.sla?.priority === 'critical' || ord.sla?.isOverdue) existing.hasUrgentSla = true;
      if (ord.carryoverMeta?.isCarryover || ord.deliveryStatus === 'carryover') existing.hasCarryover = true;
    }
  }

  return orderedKeys.map((k) => groupedByKey[k]);
}

function formatDistanceKm(meters: number): string {
  if (!meters || meters <= 0) return '0.0 กม.';
  return `${(meters / 1000).toFixed(1)} กม.`;
}

function formatDurationThai(seconds: number): string {
  if (!seconds || seconds <= 0) return '0 นาที';
  const totalMins = Math.round(seconds / 60);
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hrs <= 0) return `${mins} นาที`;
  if (mins === 0) return `${hrs} ชม.`;
  return `${hrs} ชม. ${mins} นาที`;
}

/**
 * Generates 100% Free Google Maps Mobile/Web Directions URLs chunked to <= 9 waypoints
 * per link (Google Maps mobile app limit) with the final segment returning to the Depot.
 */
function buildDriverNavigationSegments(
  depot: DepotConfig,
  coords: Array<{ lat: number; lng: number; label: string }>
): Array<{ title: string; stopRange: string; url: string }> {
  if (coords.length === 0) return [];
  const MAX_WAYPOINTS_PER_LINK = 9;
  const segments: Array<{ title: string; stopRange: string; url: string }> = [];
  const depotCoordStr = `${depot.lat.toFixed(6)},${depot.lng.toFixed(6)}`;

  let startIdx = 0;
  let segNum = 1;
  while (startIdx < coords.length) {
    const endIdx = Math.min(startIdx + MAX_WAYPOINTS_PER_LINK, coords.length);
    const slice = coords.slice(startIdx, endIdx);
    const isFirst = startIdx === 0;
    const isLast = endIdx >= coords.length;

    const originStr = isFirst
      ? depotCoordStr
      : `${coords[startIdx - 1].lat.toFixed(6)},${coords[startIdx - 1].lng.toFixed(6)}`;
    const destStr = isLast
      ? depotCoordStr
      : `${slice[slice.length - 1].lat.toFixed(6)},${slice[slice.length - 1].lng.toFixed(6)}`;
    const waypointsSlice = isLast ? slice : slice.slice(0, -1);
    const waypointsStr = waypointsSlice
      .map((c) => `${c.lat.toFixed(6)},${c.lng.toFixed(6)}`)
      .join('|');

    const url = new URL('https://www.google.com/maps/dir/');
    url.searchParams.set('api', '1');
    url.searchParams.set('origin', originStr);
    url.searchParams.set('destination', destStr);
    if (waypointsStr) {
      url.searchParams.set('waypoints', waypointsStr);
    }
    url.searchParams.set('travelmode', 'driving');

    const rangeLabel = isLast
      ? `จุด ${startIdx + 1}–${endIdx} → กลับคลัง`
      : `จุด ${startIdx + 1}–${endIdx}`;

    segments.push({
      title:
        coords.length <= MAX_WAYPOINTS_PER_LINK
          ? 'เปิดนำทาง Google Maps (ไป–กลับคลัง)'
          : `ช่วงที่ ${segNum} (${rangeLabel})`,
      stopRange: rangeLabel,
      url: url.toString(),
    });

    startIdx = endIdx;
    segNum += 1;
  }

  return segments;
}

// ============================================================================
// MAIN ROUTE MAP VIEW COMPONENT (LEAFLET + OSM + OSRM)
// ============================================================================
export const OnlineRouteMapView: React.FC<OnlineRouteMapViewProps> = ({
  planDate,
  truckTrips,
  initialSelectedTripId,
  onClearInitialSelection,
  spreadsheetId,
  sheetsConnected,
}) => {
  const canSyncSheets = Boolean(sheetsConnected && spreadsheetId);

  const [mapMode, setMapMode] = useState<'single' | 'all'>(() =>
    initialSelectedTripId ? 'single' : truckTrips.length > 0 ? 'single' : 'all'
  );
  const [tileStyle, setTileStyle] = useState<MapTileStyle>(loadTileStyle);
  const [selectedTripId, setSelectedTripId] = useState<string>(() => {
    if (initialSelectedTripId && truckTrips.some((t) => t.tripId === initialSelectedTripId)) {
      return initialSelectedTripId;
    }
    return truckTrips[0]?.tripId || '';
  });
  const [hiddenAllTripIds, setHiddenAllTripIds] = useState<string[]>([]);

  // Depot configuration (editable by address search, lat/lng paste, OR dragging the Depot pin!)
  const [depot, setDepot] = useState<DepotConfig>(loadDepotConfig);
  const [isEditingDepot, setIsEditingDepot] = useState<boolean>(() => !loadDepotConfig().isConfigured);
  const [depotDraftName, setDepotDraftName] = useState<string>(() => loadDepotConfig().name);
  const [depotDraftAddress, setDepotDraftAddress] = useState<string>(() => loadDepotConfig().address);
  const [depotDraftLatLng, setDepotDraftLatLng] = useState<string>(
    () => `${loadDepotConfig().lat.toFixed(6)}, ${loadDepotConfig().lng.toFixed(6)}`
  );
  const [isGeocodingDepot, setIsGeocodingDepot] = useState(false);
  const [depotStatusMsg, setDepotStatusMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Geocode cache (including manual dragged pins) & custom stop sequence
  const [geocodeCache, setGeocodeCache] = useState<Record<string, CachedGeocodeEntry>>(loadGeocodeCache);
  const [savedOrdersByTrip, setSavedOrdersByTrip] = useState<Record<string, string[]>>(loadSavedRouteOrders);
  const [geocodingProgress, setGeocodingProgress] = useState<{ active: boolean; done: number; total: number }>({
    active: false,
    done: 0,
    total: 0,
  });

  // Central Google Sheets shared pin sync status
  const [sheetsPinsLoaded, setSheetsPinsLoaded] = useState<boolean>(() => !canSyncSheets);
  const [sheetsSyncState, setSheetsSyncState] = useState<'idle' | 'loading' | 'syncing' | 'synced'>('idle');
  const [sharedPinCount, setSharedPinCount] = useState<number>(0);

  // Computed OSRM route data keyed by tripId
  const [routesByTripId, setRoutesByTripId] = useState<Record<string, ComputedRouteData>>({});
  const [computingTripIds, setComputingTripIds] = useState<Record<string, boolean>>({});
  const [optimizingTripId, setOptimizingTripId] = useState<string | null>(null);
  const [isOptimizingAll, setIsOptimizingAll] = useState<boolean>(false);
  const [routeNotice, setRouteNotice] = useState<{ type: 'info' | 'warn'; text: string } | null>(null);

  // Interactive selection & manual pin-drop mode
  const [activeStopKey, setActiveStopKey] = useState<string | null>(null);
  const [pinningStop, setPinningStop] = useState<{ stop: DeliveryStop; tripId: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Leaflet imperative refs
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const overlayLayerRef = useRef<L.LayerGroup | null>(null);
  const markerInstancesRef = useRef<Record<string, L.Marker>>({});
  const lastBoundsSigRef = useRef<string>('');
  const pinningStopRef = useRef<{ stop: DeliveryStop; tripId: string } | null>(null);
  pinningStopRef.current = pinningStop;

  // Sync external trip selection when user clicks "ดูแผนที่เส้นทาง" on a truck card
  useEffect(() => {
    if (initialSelectedTripId && truckTrips.some((t) => t.tripId === initialSelectedTripId)) {
      setSelectedTripId(initialSelectedTripId);
      setMapMode('single');
      onClearInitialSelection?.();
    } else if (!selectedTripId && truckTrips.length > 0) {
      setSelectedTripId(truckTrips[0].tripId);
    } else if (selectedTripId && !truckTrips.some((t) => t.tripId === selectedTripId) && truckTrips.length > 0) {
      setSelectedTripId(truckTrips[0].tripId);
    }
  }, [initialSelectedTripId, truckTrips, selectedTripId, onClearInitialSelection]);

  // Deterministic colors per truck trip
  const tripColorById = useMemo(() => {
    const mapObj: Record<string, string> = {};
    truckTrips.forEach((t, idx) => {
      mapObj[t.tripId] =
        t.matchReason === 'unassigned'
          ? '#D97706'
          : TRUCK_ROUTE_COLORS[idx % TRUCK_ROUTE_COLORS.length];
    });
    return mapObj;
  }, [truckTrips]);

  // Build ordered delivery stops for each trip
  const stopsByTripId = useMemo(() => {
    const out: Record<string, DeliveryStop[]> = {};
    for (const trip of truckTrips) {
      const baseStops = buildStopsForTrip(trip);
      const savedKey = `${planDate}::${trip.tripId}`;
      const savedSeq = savedOrdersByTrip[savedKey];
      if (Array.isArray(savedSeq) && savedSeq.length > 0) {
        const byKey: Record<string, DeliveryStop> = {};
        for (const s of baseStops) byKey[s.stopKey] = s;
        const ordered: DeliveryStop[] = [];
        const seen: Record<string, boolean> = {};
        for (const k of savedSeq) {
          if (byKey[k] && !seen[k]) {
            ordered.push(byKey[k]);
            seen[k] = true;
          }
        }
        for (const s of baseStops) {
          if (!seen[s.stopKey]) ordered.push(s);
        }
        out[trip.tripId] = ordered;
      } else {
        out[trip.tripId] = baseStops;
      }
    }
    return out;
  }, [truckTrips, planDate, savedOrdersByTrip]);

  const activeTrip = useMemo(
    () => truckTrips.find((t) => t.tripId === selectedTripId) || truckTrips[0] || null,
    [truckTrips, selectedTripId]
  );

  const visibleTrips = useMemo(() => {
    if (mapMode === 'single') {
      return activeTrip ? [activeTrip] : [];
    }
    return truckTrips.filter((t) => !hiddenAllTripIds.includes(t.tripId));
  }, [mapMode, activeTrip, truckTrips, hiddenAllTripIds]);

  // ============================================================================
  // CENTRAL GOOGLE SHEETS PIN SYNC + 2-LAYER RESILIENT GEOCODING
  // Layer 1: /api/maps/geocode (Vercel Serverless / Express)
  // Layer 2: Direct browser CORS fallback (ArcGIS + OSM) if /api/maps/* is unavailable
  // Central DB: Google Sheets "OnlineAddressPins" tab shared across the whole team
  // ============================================================================
  const geocodeInFlightRef = useRef<Record<string, boolean>>({});
  const failedGeocodeKeysRef = useRef<Record<string, boolean>>({});
  const isMountedRef = useRef(true);
  const [geocodeRetryNonce, setGeocodeRetryNonce] = useState(0);

  type PendingSheetPin = {
    addressKey: string;
    lat: number;
    lng: number;
    formattedAddress: string;
    approximate: boolean;
    manualPin?: boolean;
  };
  const pendingSheetPinsRef = useRef<Map<string, PendingSheetPin>>(new Map<string, PendingSheetPin>());
  const sheetSyncTimerRef = useRef<number | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (sheetSyncTimerRef.current) {
        window.clearTimeout(sheetSyncTimerRef.current);
      }
    };
  }, []);

  // Debounced background writer to Google Sheets "OnlineAddressPins"
  const queueSyncPinsToSheet = useCallback(
    (pins: PendingSheetPin[]) => {
      if (!canSyncSheets || !spreadsheetId || pins.length === 0) return;
      for (const p of pins) {
        if (!p.addressKey) continue;
        pendingSheetPinsRef.current.set(p.addressKey, p);
      }
      if (sheetSyncTimerRef.current) {
        window.clearTimeout(sheetSyncTimerRef.current);
      }
      sheetSyncTimerRef.current = window.setTimeout(async () => {
        const batch: PendingSheetPin[] = Array.from(pendingSheetPinsRef.current.values());
        pendingSheetPinsRef.current.clear();
        if (batch.length === 0 || !spreadsheetId) return;
        if (isMountedRef.current) setSheetsSyncState('syncing');
        try {
          const written = await upsertOnlineAddressPinsToSheet(spreadsheetId, batch);
          if (isMountedRef.current) {
            if (written > 0) {
              setSharedPinCount((prev) => prev + written);
            }
            setSheetsSyncState('synced');
          }
        } catch (err) {
          console.warn('Background sync OnlineAddressPins failed:', err);
          if (isMountedRef.current) setSheetsSyncState('idle');
        }
      }, 1200);
    },
    [canSyncSheets, spreadsheetId]
  );

  // Load shared pins from Google Sheets on mount BEFORE firing auto-geocoding
  useEffect(() => {
    if (!canSyncSheets || !spreadsheetId) {
      setSheetsPinsLoaded(true);
      return;
    }

    let settled = false;
    setSheetsSyncState('loading');

    const safetyTimeout = window.setTimeout(() => {
      if (!settled && isMountedRef.current) {
        settled = true;
        setSheetsPinsLoaded(true);
      }
    }, 4500);

    (async () => {
      try {
        const records = await fetchOnlineAddressPinsFromSheet(spreadsheetId);
        if (!isMountedRef.current) return;

        if (records.length > 0) {
          const now = Date.now();
          const sheetUpdates: Record<string, CachedGeocodeEntry> = {};
          let depotPinRecord = null as (typeof records)[number] | null;

          for (const rec of records) {
            if (rec.addressKey === DEPOT_PIN_SHEET_KEY) {
              depotPinRecord = rec;
              continue;
            }
            sheetUpdates[rec.addressKey] = {
              lat: rec.lat,
              lng: rec.lng,
              formattedAddress: rec.formattedAddress,
              approximate: rec.approximate,
              manualPin: rec.manualPin,
              cachedAt: now,
            };
          }

          if (depotPinRecord) {
            const parts = depotPinRecord.formattedAddress.split('||');
            const sharedDepotName = (parts[0] || '').trim() || DEFAULT_DEPOT_CONFIG.name;
            const sharedDepotAddr = (parts[1] || '').trim() || DEFAULT_DEPOT_CONFIG.address;
            const sharedDepot: DepotConfig = {
              name: sharedDepotName,
              address: sharedDepotAddr,
              lat: depotPinRecord.lat,
              lng: depotPinRecord.lng,
              isConfigured: true,
            };
            setDepot(sharedDepot);
            setDepotDraftName(sharedDepot.name);
            setDepotDraftAddress(sharedDepot.address);
            setDepotDraftLatLng(`${sharedDepot.lat.toFixed(6)}, ${sharedDepot.lng.toFixed(6)}`);
            try {
              localStorage.setItem(DEPOT_STORAGE_KEY, JSON.stringify(sharedDepot));
            } catch {
              // ignore
            }
          }

          const customerPinCount = Object.keys(sheetUpdates).length;
          setSharedPinCount(customerPinCount);
          if (customerPinCount > 0) {
            setGeocodeCache((prev) => {
              const merged = { ...prev };
              for (const [k, sheetEntry] of Object.entries(sheetUpdates)) {
                const localEntry = merged[k];
                if (sheetEntry.manualPin || !localEntry?.manualPin) {
                  merged[k] = sheetEntry;
                }
              }
              saveGeocodeCache(merged);
              return merged;
            });
          }
          setSheetsSyncState('synced');
        } else {
          setSheetsSyncState('idle');
        }
      } catch (err) {
        console.warn('Could not load shared pins from Google Sheets:', err);
        if (isMountedRef.current) setSheetsSyncState('idle');
      } finally {
        window.clearTimeout(safetyTimeout);
        if (!settled && isMountedRef.current) {
          settled = true;
          setSheetsPinsLoaded(true);
        }
      }
    })();

    return () => {
      window.clearTimeout(safetyTimeout);
    };
  }, [canSyncSheets, spreadsheetId]);

  const handleRetryGeocode = useCallback((specificKey?: string) => {
    if (specificKey) {
      delete failedGeocodeKeysRef.current[specificKey];
      delete geocodeInFlightRef.current[specificKey];
    } else {
      failedGeocodeKeysRef.current = {};
      geocodeInFlightRef.current = {};
    }
    setGeocodeRetryNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!sheetsPinsLoaded) return;

    const uncachedItems: Array<{ key: string; address: string; postalCode?: string }> = [];
    const seenKeys: Record<string, boolean> = {};

    for (const trip of visibleTrips) {
      const stops = stopsByTripId[trip.tripId] || [];
      for (const stop of stops) {
        const cacheKey = stop.addressQuery;
        if (!cacheKey || seenKeys[cacheKey]) continue;
        if (
          geocodeCache[cacheKey] ||
          geocodeInFlightRef.current[cacheKey] ||
          failedGeocodeKeysRef.current[cacheKey]
        ) {
          continue;
        }
        seenKeys[cacheKey] = true;
        uncachedItems.push({
          key: cacheKey,
          address: stop.addressQuery,
          postalCode: stop.postalCode,
        });
      }
    }

    if (uncachedItems.length === 0) return;

    uncachedItems.forEach((it) => {
      geocodeInFlightRef.current[it.key] = true;
    });
    setGeocodingProgress({ active: true, done: 0, total: uncachedItems.length });

    (async () => {
      try {
        const BATCH_SIZE = 9;
        let doneCount = 0;
        let apiFailedCount = 0;

        for (let i = 0; i < uncachedItems.length; i += BATCH_SIZE) {
          if (!isMountedRef.current) break;
          const batch = uncachedItems.slice(i, i + BATCH_SIZE);
          const batchUpdates: Record<string, CachedGeocodeEntry> = {};
          const now = Date.now();

          // Layer 1: Try backend /api/maps/geocode (Vercel Serverless / Express)
          let usedServerResults = false;
          try {
            const res = await fetch('/api/maps/geocode', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ addresses: batch }),
            });
            if (res.ok) {
              const data = await res.json().catch(() => null);
              if (data?.success && data?.results && typeof data.results === 'object') {
                usedServerResults = true;
                for (const item of batch) {
                  const val = data.results[item.key];
                  if (val?.found && typeof val.lat === 'number' && typeof val.lng === 'number') {
                    batchUpdates[item.key] = {
                      lat: val.lat,
                      lng: val.lng,
                      formattedAddress: String(val.formattedAddress || item.address),
                      approximate: Boolean(val.approximate),
                      cachedAt: now,
                    };
                  } else {
                    failedGeocodeKeysRef.current[item.key] = true;
                  }
                }
              }
            }
          } catch {
            // Fall through to Layer 2 direct browser CORS fallback
          }

          // Layer 2: Automatic Direct Browser CORS Fallback (ArcGIS + OSM) if /api/maps/geocode returned 404/5xx/network error
          if (!usedServerResults) {
            apiFailedCount += 1;
            for (let j = 0; j < batch.length; j += 4) {
              const sub = batch.slice(j, j + 4);
              await Promise.all(
                sub.map(async (item) => {
                  const hit = await geocodeThaiAddressDirect(item.address, item.postalCode, {
                    isServer: false,
                  });
                  if (hit) {
                    batchUpdates[item.key] = {
                      lat: hit.lat,
                      lng: hit.lng,
                      formattedAddress: hit.formattedAddress,
                      approximate: hit.approximate || item.address.includes('****'),
                      cachedAt: now,
                    };
                  } else {
                    failedGeocodeKeysRef.current[item.key] = true;
                  }
                })
              );
            }
          }

          const resolvedKeys = Object.keys(batchUpdates);
          if (isMountedRef.current && resolvedKeys.length > 0) {
            setGeocodeCache((prev) => {
              const next = { ...prev, ...batchUpdates };
              saveGeocodeCache(next);
              return next;
            });

            queueSyncPinsToSheet(
              resolvedKeys.map((k) => ({
                addressKey: k,
                lat: batchUpdates[k].lat,
                lng: batchUpdates[k].lng,
                formattedAddress: batchUpdates[k].formattedAddress,
                approximate: batchUpdates[k].approximate,
                manualPin: false,
              }))
            );
          }

          doneCount += batch.length;
          if (isMountedRef.current) {
            setGeocodingProgress({ active: true, done: doneCount, total: uncachedItems.length });
          }
        }

        if (apiFailedCount > 0 && isMountedRef.current) {
          const anyResolved = uncachedItems.some((it) => !failedGeocodeKeysRef.current[it.key]);
          if (!anyResolved) {
            setRouteNotice({
              type: 'warn',
              text: 'ไม่สามารถเชื่อมต่อทั้งเซิร์ฟเวอร์ API และบริการแผนที่สาธารณะได้ชั่วคราว กรุณาลองกด "คำนวณใหม่" หรือปักหมุดบนแผนที่ด้วยตนเอง',
            });
          }
        }
      } catch (err) {
        console.error('Geocode batch error:', err);
      } finally {
        uncachedItems.forEach((it) => {
          delete geocodeInFlightRef.current[it.key];
        });
        if (isMountedRef.current) {
          setGeocodingProgress({ active: false, done: 0, total: 0 });
        }
      }
    })();
  }, [sheetsPinsLoaded, visibleTrips, stopsByTripId, geocodeCache, geocodeRetryNonce, queueSyncPinsToSheet]);

  // ============================================================================
  // FREE OSRM ROUND-TRIP ROUTING & AUTO-OPTIMIZE TSP (2-LAYER RESILIENT)
  // ============================================================================
  const computeRouteForTrip = useCallback(
    async (tripId: string, optimize: boolean) => {
      const stops = stopsByTripId[tripId] || [];
      const geocodedStops = stops
        .map((stop) => ({ stop, geo: geocodeCache[stop.addressQuery] }))
        .filter((x): x is { stop: DeliveryStop; geo: CachedGeocodeEntry } => Boolean(x.geo));

      if (geocodedStops.length === 0) return;

      const previousDistanceMeters = routesByTripId[tripId]?.distanceMeters || 0;

      setRouteNotice(null);
      if (optimize) {
        setOptimizingTripId(tripId);
      } else {
        setComputingTripIds((prev) => ({ ...prev, [tripId]: true }));
      }

      try {
        const originPt = { lat: depot.lat, lng: depot.lng };
        const destPt = { lat: depot.lat, lng: depot.lng };
        const intermediatePts = geocodedStops.map((g) => ({ lat: g.geo.lat, lng: g.geo.lng }));

        // Layer 1: Try backend /api/maps/compute-route
        let data: any = null;
        try {
          const res = await fetch('/api/maps/compute-route', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              origin: originPt,
              destination: destPt,
              intermediates: intermediatePts,
              optimizeWaypointOrder: optimize,
            }),
          });
          if (res.ok) {
            const parsed = await res.json().catch(() => null);
            if (parsed?.success) {
              data = parsed;
            }
          }
        } catch {
          // Fall through to Layer 2 direct browser OSRM fallback
        }

        // Layer 2: Automatic Direct Browser CORS Fallback (OSRM Distance Matrix + Shortest-Distance TSP)
        if (!data) {
          data = await computeOsrmRouteDirect(originPt, destPt, intermediatePts, optimize, {
            isServer: false,
          });
        }

        if (!data?.success) {
          setRouteNotice({
            type: 'warn',
            text: data?.error || 'ไม่สามารถคำนวณเส้นทางถนนสำหรับคันนี้ได้',
          });
          return;
        }

        const newDistanceMeters = Number(data.distanceMeters || 0);

        if (
          optimize &&
          Array.isArray(data.optimizedIntermediateWaypointIndex) &&
          data.optimizedIntermediateWaypointIndex.length === geocodedStops.length
        ) {
          const reorderedGeocodedStops = data.optimizedIntermediateWaypointIndex
            .map((origIdx: number) => geocodedStops[origIdx])
            .filter(Boolean) as Array<{ stop: DeliveryStop; geo: CachedGeocodeEntry }>;
          const reorderedGeocodedKeys = reorderedGeocodedStops.map((x) => x.stop.stopKey);
          const ungeocodedKeys = stops
            .filter((s) => !geocodeCache[s.addressQuery])
            .map((s) => s.stopKey);
          const finalOrder = [...reorderedGeocodedKeys, ...ungeocodedKeys];
          const savedKey = `${planDate}::${tripId}`;

          // Pre-sync auto-route signature so saving the optimized order does not trigger a duplicate fetch
          lastAutoRouteSigRef.current = `${tripId}|${depot.lat.toFixed(5)},${depot.lng.toFixed(5)}|${reorderedGeocodedStops
            .map((x) => `${x.stop.stopKey}:${x.geo.lat.toFixed(5)},${x.geo.lng.toFixed(5)}`)
            .join(';')}`;

          setSavedOrdersByTrip((prev) => {
            const next = { ...prev, [savedKey]: finalOrder };
            saveRouteOrders(next);
            return next;
          });

          if (!data.isFallbackStraightLine) {
            const savedMeters =
              previousDistanceMeters > 0 ? previousDistanceMeters - newDistanceMeters : 0;
            if (savedMeters >= 100) {
              setRouteNotice({
                type: 'info',
                text: `จัดลำดับเส้นทางสั้นสุดแล้ว · ระยะทางรวมตลอดทริป ${formatDistanceKm(
                  newDistanceMeters
                )} (ประหยัดระยะทาง ${formatDistanceKm(savedMeters)})`,
              });
            } else {
              setRouteNotice({
                type: 'info',
                text: `จัดลำดับเส้นทางสั้นสุดแล้ว · ระยะทางรวมตลอดทริป ${formatDistanceKm(
                  newDistanceMeters
                )}`,
              });
            }
          }
        }

        if (data.isFallbackStraightLine) {
          setRouteNotice({
            type: 'warn',
            text: 'เซิร์ฟเวอร์เส้นทางถนนสาธารณะ (OSRM) ตอบสนองช้าชั่วคราว จึงจัดลำดับระยะทางสั้นสุดและแสดงเส้นทางประมาณการให้ก่อน — กด "คำนวณใหม่" อีกครั้งเพื่อดึงเส้นถนนจริง',
          });
        }

        setRoutesByTripId((prev) => ({
          ...prev,
          [tripId]: {
            distanceMeters: newDistanceMeters,
            durationSeconds: Number(data.durationSeconds || 0),
            coordinates: Array.isArray(data.coordinates) ? data.coordinates : [],
            legs: Array.isArray(data.legs) ? data.legs : [],
            isFallbackStraightLine: Boolean(data.isFallbackStraightLine),
            optimizedApplied: optimize,
          },
        }));
      } catch (err: any) {
        console.error('Compute OSRM route error:', err);
        setRouteNotice({
          type: 'warn',
          text: err?.message || 'เกิดข้อผิดพลาดในการเชื่อมต่อระบบคำนวณเส้นทาง',
        });
      } finally {
        if (optimize) {
          setOptimizingTripId(null);
        } else {
          setComputingTripIds((prev) => ({ ...prev, [tripId]: false }));
        }
      }
    },
    [stopsByTripId, geocodeCache, depot.lat, depot.lng, planDate, routesByTripId]
  );

  // Auto-compute OSRM route for active truck whenever its stops, dragged pins, or Depot change
  const lastAutoRouteSigRef = useRef<string>('');
  useEffect(() => {
    if (mapMode !== 'single' || !activeTrip) return;
    const stops = stopsByTripId[activeTrip.tripId] || [];
    const geocoded = stops.filter((s) => Boolean(geocodeCache[s.addressQuery]));
    if (geocoded.length === 0) return;

    const sig = `${activeTrip.tripId}|${depot.lat.toFixed(5)},${depot.lng.toFixed(5)}|${geocoded
      .map(
        (s) =>
          `${s.stopKey}:${geocodeCache[s.addressQuery].lat.toFixed(5)},${geocodeCache[s.addressQuery].lng.toFixed(5)}`
      )
      .join(';')}`;

    if (sig === lastAutoRouteSigRef.current) return;
    lastAutoRouteSigRef.current = sig;
    computeRouteForTrip(activeTrip.tripId, false);
  }, [mapMode, activeTrip, stopsByTripId, geocodeCache, depot.lat, depot.lng, computeRouteForTrip]);

  // Update a stop's pin manually (from dragging marker OR click-to-pin mode) + sync to central Google Sheets
  const handleManualPinStop = useCallback(
    (stop: DeliveryStop, lat: number, lng: number) => {
      delete failedGeocodeKeysRef.current[stop.addressQuery];
      setGeocodeCache((prev) => {
        const next: Record<string, CachedGeocodeEntry> = {
          ...prev,
          [stop.addressQuery]: {
            lat,
            lng,
            formattedAddress: stop.displayAddress,
            approximate: false,
            manualPin: true,
            cachedAt: Date.now(),
          },
        };
        saveGeocodeCache(next);
        return next;
      });
      queueSyncPinsToSheet([
        {
          addressKey: stop.addressQuery,
          lat,
          lng,
          formattedAddress: stop.displayAddress,
          approximate: false,
          manualPin: true,
        },
      ]);
    },
    [queueSyncPinsToSheet]
  );

  // Reset a manually adjusted stop pin so geocoder looks it up fresh (and remove manual override from central Sheets)
  const handleResetStopPin = useCallback(
    (stop: DeliveryStop) => {
      delete failedGeocodeKeysRef.current[stop.addressQuery];
      setGeocodeCache((prev) => {
        const next = { ...prev };
        delete next[stop.addressQuery];
        saveGeocodeCache(next);
        return next;
      });
      if (canSyncSheets && spreadsheetId) {
        deleteOnlineAddressPinFromSheet(spreadsheetId, stop.addressQuery).catch(() => {});
      }
    },
    [canSyncSheets, spreadsheetId]
  );

  // Update Depot when user drags the Depot pin directly on the map + sync to central Google Sheets
  const handleDragDepotPin = useCallback(
    (lat: number, lng: number) => {
      setDepot((prev) => {
        const updated: DepotConfig = {
          ...prev,
          name: prev.isConfigured ? prev.name : DEFAULT_DEPOT_CONFIG.name,
          lat,
          lng,
          isConfigured: true,
        };
        localStorage.setItem(DEPOT_STORAGE_KEY, JSON.stringify(updated));
        setDepotDraftLatLng(`${lat.toFixed(6)}, ${lng.toFixed(6)}`);
        queueSyncPinsToSheet([
          {
            addressKey: DEPOT_PIN_SHEET_KEY,
            lat: updated.lat,
            lng: updated.lng,
            formattedAddress: `${updated.name}||${updated.address}`,
            approximate: false,
            manualPin: true,
          },
        ]);
        return updated;
      });
      setRoutesByTripId({});
      lastAutoRouteSigRef.current = '';
    },
    [queueSyncPinsToSheet]
  );

  // ============================================================================
  // LEAFLET MAP LIFECYCLE (INIT, TILE LAYER, MARKERS, DRAG, POLYLINES, BOUNDS)
  // ============================================================================
  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [depot.lat, depot.lng],
      zoom: 11,
      zoomControl: true,
      scrollWheelZoom: true,
    });

    const initialTile = MAP_TILE_LAYERS[tileStyle];
    tileLayerRef.current = L.tileLayer(initialTile.url, {
      attribution: initialTile.attribution,
      maxZoom: initialTile.maxZoom,
    }).addTo(map);

    overlayLayerRef.current = L.layerGroup().addTo(map);
    mapInstanceRef.current = map;

    // Support click-to-pin for addresses OSM couldn't auto-locate
    map.on('click', (e: L.LeafletMouseEvent) => {
      const target = pinningStopRef.current;
      if (target) {
        handleManualPinStop(target.stop, e.latlng.lat, e.latlng.lng);
        setPinningStop(null);
      }
    });

    // Ensure proper Leaflet sizing after layout paint
    const resizeTimer = window.setTimeout(() => {
      map.invalidateSize();
    }, 150);

    return () => {
      window.clearTimeout(resizeTimer);
      map.remove();
      mapInstanceRef.current = null;
      tileLayerRef.current = null;
      overlayLayerRef.current = null;
      markerInstancesRef.current = {};
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Switch Leaflet tile layer style (OSM / Carto Light / Esri Satellite)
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
      localStorage.setItem(TILE_STYLE_STORAGE_KEY, tileStyle);
    } catch {
      // ignore
    }
  }, [tileStyle]);

  // Update map cursor in click-to-pin mode
  useEffect(() => {
    const el = mapContainerRef.current;
    if (!el) return;
    el.style.cursor = pinningStop ? 'crosshair' : '';
  }, [pinningStop]);

  // Build visible marker list
  const visibleMarkerItems = useMemo(() => {
    const items: Array<{
      markerKey: string;
      trip: PlannedTruckTrip;
      stop: DeliveryStop;
      stopNumber: number;
      geo: CachedGeocodeEntry;
      color: string;
    }> = [];

    for (const trip of visibleTrips) {
      const stops = stopsByTripId[trip.tripId] || [];
      const color = tripColorById[trip.tripId] || '#2563EB';
      stops.forEach((stop, idx) => {
        const geo = geocodeCache[stop.addressQuery];
        if (!geo) return;
        items.push({
          markerKey: `${trip.tripId}::${stop.stopKey}`,
          trip,
          stop,
          stopNumber: idx + 1,
          geo,
          color,
        });
      });
    }
    return items;
  }, [visibleTrips, stopsByTripId, geocodeCache, tripColorById]);

  // Render Polylines + Draggable Depot & Stop Markers onto Leaflet LayerGroup
  useEffect(() => {
    const map = mapInstanceRef.current;
    const layerGroup = overlayLayerRef.current;
    if (!map || !layerGroup) return;

    layerGroup.clearLayers();
    markerInstancesRef.current = {};

    // 1. Draw OSRM Road Polylines for visible trips
    for (const trip of visibleTrips) {
      const computed = routesByTripId[trip.tripId];
      if (!computed || computed.coordinates.length < 2) continue;
      const color = tripColorById[trip.tripId] || '#2563EB';

      // Subtle white casing underneath for crisp road contrast
      L.polyline(computed.coordinates, {
        color: '#FFFFFF',
        weight: 7,
        opacity: 0.75,
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(layerGroup);

      L.polyline(computed.coordinates, {
        color,
        weight: 4.5,
        opacity: 0.9,
        dashArray: computed.isFallbackStraightLine ? '8 8' : undefined,
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(layerGroup);
    }

    // 2. Draw Draggable Depot Marker (Start & Return Point)
    const depotIcon = L.divIcon({
      className: 'iora-depot-div-icon',
      html: `<div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-100%);">
        <div style="background:#0F172A;color:#FFFFFF;border:2px solid #FFFFFF;border-radius:10px;padding:4px 9px;font-size:11px;font-weight:700;white-space:nowrap;box-shadow:0 4px 12px rgba(15,23,42,0.35);display:flex;align-items:center;gap:5px;">
          <span style="display:inline-block;width:8px;height:8px;border-radius:9999px;background:#FBBF24;"></span>
          <span>คลัง (เริ่ม/กลับ)</span>
        </div>
        <div style="width:10px;height:10px;background:#0F172A;border-right:2px solid #FFFFFF;border-bottom:2px solid #FFFFFF;transform:rotate(45deg);margin-top:-6px;"></div>
      </div>`,
      iconSize: [0, 0],
      iconAnchor: [0, 0],
    });

    const depotMarker = L.marker([depot.lat, depot.lng], {
      icon: depotIcon,
      draggable: true,
      zIndexOffset: 1000,
    }).addTo(layerGroup);

    depotMarker.bindPopup(
      `<div style="font-family:inherit;font-size:12px;line-height:1.45;min-width:190px;">
        <div style="font-weight:700;color:#0F172A;margin-bottom:2px;">คลังสินค้า: ${escapeHtml(depot.name)}</div>
        <div style="font-size:11px;color:#475569;">${escapeHtml(depot.address)}</div>
        <div style="font-size:10px;color:#64748B;margin-top:4px;font-family:monospace;">${depot.lat.toFixed(6)}, ${depot.lng.toFixed(6)}</div>
        <div style="font-size:10px;color:#2563EB;margin-top:4px;font-weight:600;">ลากหมุดนี้เพื่อย้ายตำแหน่งคลังได้ทันที</div>
      </div>`
    );

    depotMarker.on('dragend', () => {
      const pos = depotMarker.getLatLng();
      handleDragDepotPin(pos.lat, pos.lng);
    });
    markerInstancesRef.current['__DEPOT__'] = depotMarker;

    // 3. Draw Numbered Delivery Stop Markers (Draggable in Single Truck Mode!)
    const canDragStops = mapMode === 'single';
    for (const item of visibleMarkerItems) {
      const isSelected = activeStopKey === item.markerKey;
      const isApprox = item.stop.hasMasked || item.geo.approximate;
      const size = isSelected ? 34 : 28;
      const borderStyle = isApprox
        ? '2.5px dashed #FCD34D'
        : item.geo.manualPin
        ? '2.5px solid #34D399'
        : '2.5px solid #FFFFFF';

      const stopIcon = L.divIcon({
        className: 'iora-stop-div-icon',
        html: `<div style="
          width:${size}px;height:${size}px;
          border-radius:9999px;
          background:${item.color};
          color:#FFFFFF;
          border:${borderStyle};
          box-shadow:0 3px 10px rgba(15,23,42,0.32)${isSelected ? ',0 0 0 4px rgba(255,255,255,0.9)' : ''};
          display:flex;align-items:center;justify-content:center;
          font-size:${isSelected ? 12 : 11}px;font-weight:800;
          font-variant-numeric:tabular-nums;
          cursor:${canDragStops ? 'grab' : 'pointer'};
        ">${item.stopNumber}</div>`,
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
      });

      const marker = L.marker([item.geo.lat, item.geo.lng], {
        icon: stopIcon,
        draggable: canDragStops,
        zIndexOffset: isSelected ? 900 : 100 + item.stopNumber,
      }).addTo(layerGroup);

      const orderNums = item.stop.orders.map((o) => o.orderNumber).join(', ');
      const approxNote = isApprox
        ? `<div style="margin-top:5px;padding:4px 6px;border-radius:6px;background:#FFFBEB;border:1px solid #FDE68A;color:#B45309;font-size:10px;font-weight:600;">พิกัดคร่าวๆ — ลากหมุดนี้ไปวางตำแหน่งบ้านจริงได้เลย</div>`
        : item.geo.manualPin
        ? `<div style="margin-top:5px;color:#047857;font-size:10px;font-weight:600;">ปรับพิกัดด้วยตนเองแล้ว (จำค่าไว้ให้)</div>`
        : canDragStops
        ? `<div style="margin-top:5px;color:#2563EB;font-size:10px;font-weight:600;">ลากหมุดเพื่อปรับจุดจอดรถให้แม่นยำขึ้นได้</div>`
        : '';

      const urgentNote = item.stop.hasUrgentSla
        ? `<div style="margin-top:3px;color:#BE123C;font-size:10px;font-weight:700;">! มีออเดอร์ด่วน / ใกล้ครบกำหนด SLA</div>`
        : '';

      marker.bindPopup(
        `<div style="font-family:inherit;font-size:12px;line-height:1.45;min-width:210px;max-width:265px;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:3px;">
            <span style="font-weight:700;color:#0F172A;">จุดที่ ${item.stopNumber} · ${escapeHtml(getTripShortLabel(item.trip))}</span>
            <span style="font-weight:700;color:#1D4ED8;white-space:nowrap;">${item.stop.totalPacks} แพ็ค</span>
          </div>
          <div style="font-weight:600;color:#1E293B;">${escapeHtml(item.stop.recipientNames.join(', ') || 'ไม่ระบุชื่อผู้รับ')}</div>
          <div style="font-size:11px;color:#475569;margin-top:2px;">${escapeHtml(item.stop.displayAddress)}</div>
          <div style="font-size:10px;color:#64748B;margin-top:3px;">ออเดอร์: ${escapeHtml(orderNums)}</div>
          ${urgentNote}
          ${approxNote}
        </div>`
      );

      marker.on('click', () => {
        setActiveStopKey(item.markerKey);
      });

      if (canDragStops) {
        marker.on('dragend', () => {
          const pos = marker.getLatLng();
          handleManualPinStop(item.stop, pos.lat, pos.lng);
        });
      }

      markerInstancesRef.current[item.markerKey] = marker;
    }

    // 4. Auto-fit bounds only when visible trip set or coordinate set changes meaningfully
    const allPts: Array<[number, number]> = [
      [depot.lat, depot.lng],
      ...visibleMarkerItems.map((m) => [m.geo.lat, m.geo.lng] as [number, number]),
    ];
    const boundsSig = `${mapMode}|${visibleTrips.map((t) => t.tripId).join(',')}|${allPts.length}`;
    if (boundsSig !== lastBoundsSigRef.current) {
      lastBoundsSigRef.current = boundsSig;
      if (allPts.length <= 1) {
        map.setView([depot.lat, depot.lng], 12);
      } else {
        const bounds = L.latLngBounds(allPts);
        map.fitBounds(bounds, { padding: [44, 44], maxZoom: 15 });
      }
    }
  }, [
    depot,
    visibleTrips,
    visibleMarkerItems,
    routesByTripId,
    tripColorById,
    activeStopKey,
    mapMode,
    handleDragDepotPin,
    handleManualPinStop,
  ]);

  const focusMapOnMarker = (markerKey: string, lat: number, lng: number) => {
    const map = mapInstanceRef.current;
    if (!map) return;
    map.flyTo([lat, lng], Math.max(map.getZoom(), 15), { duration: 0.45 });
    const marker = markerInstancesRef.current[markerKey];
    if (marker) {
      window.setTimeout(() => marker.openPopup(), 250);
    }
  };

  // Manual stop reordering (Up / Down / Reset)
  const handleMoveStop = (tripId: string, stopIndex: number, direction: -1 | 1) => {
    const stops = stopsByTripId[tripId] || [];
    const targetIdx = stopIndex + direction;
    if (targetIdx < 0 || targetIdx >= stops.length) return;
    const keys = stops.map((s) => s.stopKey);
    const [moved] = keys.splice(stopIndex, 1);
    keys.splice(targetIdx, 0, moved);
    const savedKey = `${planDate}::${tripId}`;
    setSavedOrdersByTrip((prev) => {
      const next = { ...prev, [savedKey]: keys };
      saveRouteOrders(next);
      return next;
    });
  };

  const handleResetStopOrder = (tripId: string) => {
    const savedKey = `${planDate}::${tripId}`;
    setSavedOrdersByTrip((prev) => {
      const next = { ...prev };
      delete next[savedKey];
      saveRouteOrders(next);
      return next;
    });
  };

  // Depot editor: geocode address (Layer 1 API + Layer 2 direct CORS) OR parse pasted lat, lng directly + sync to Sheets
  const handleGeocodeAndSaveDepot = async () => {
    setDepotStatusMsg(null);
    const trimmedCoords = depotDraftLatLng.trim();
    const coordMatch = trimmedCoords.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
    const addrChanged = depotDraftAddress.trim() !== depot.address.trim();

    const saveAndSyncDepot = (updated: DepotConfig, msg: string) => {
      setDepot(updated);
      setDepotDraftAddress(updated.address);
      setDepotDraftLatLng(`${updated.lat.toFixed(6)}, ${updated.lng.toFixed(6)}`);
      localStorage.setItem(DEPOT_STORAGE_KEY, JSON.stringify(updated));
      setRoutesByTripId({});
      lastAutoRouteSigRef.current = '';
      lastBoundsSigRef.current = '';
      queueSyncPinsToSheet([
        {
          addressKey: DEPOT_PIN_SHEET_KEY,
          lat: updated.lat,
          lng: updated.lng,
          formattedAddress: `${updated.name}||${updated.address}`,
          approximate: false,
          manualPin: true,
        },
      ]);
      setDepotStatusMsg({ type: 'ok', text: msg });
      setIsEditingDepot(false);
    };

    if (depotDraftAddress.trim() && (addrChanged || !coordMatch)) {
      setIsGeocodingDepot(true);
      try {
        let hit: { lat: number; lng: number; formattedAddress?: string } | null = null;
        try {
          const res = await fetch('/api/maps/geocode', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              addresses: [{ key: 'depot', address: depotDraftAddress.trim() }],
            }),
          });
          if (res.ok) {
            const data = await res.json().catch(() => ({}));
            const apiHit = data?.results?.depot;
            if (apiHit?.found && typeof apiHit.lat === 'number' && typeof apiHit.lng === 'number') {
              hit = apiHit;
            }
          }
        } catch {
          // fall through to direct CORS fallback
        }

        if (!hit) {
          const directHit = await geocodeThaiAddressDirect(depotDraftAddress.trim(), undefined, {
            isServer: false,
          });
          if (directHit) {
            hit = directHit;
          }
        }

        if (hit) {
          const updated: DepotConfig = {
            name: depotDraftName.trim() || DEFAULT_DEPOT_CONFIG.name,
            address: hit.formattedAddress || depotDraftAddress.trim(),
            lat: hit.lat,
            lng: hit.lng,
            isConfigured: true,
          };
          saveAndSyncDepot(
            updated,
            'บันทึกพิกัดคลังสินค้าเรียบร้อย (ลากหมุดคลังบนแผนที่ปรับละเอียดได้)'
          );
          return;
        }
        setDepotStatusMsg({
          type: 'err',
          text: 'ค้นหาที่อยู่ไม่พบ ลองใส่ชื่อถนน/เขต หรือคัดลอกพิกัด Lat, Lng จาก Google Maps มาวาง (หรือลากหมุดสีดำบนแผนที่ได้เลย)',
        });
        return;
      } catch {
        setDepotStatusMsg({ type: 'err', text: 'ไม่สามารถเชื่อมต่อระบบค้นหาพิกัดได้' });
        return;
      } finally {
        setIsGeocodingDepot(false);
      }
    }

    if (coordMatch) {
      const lat = parseFloat(coordMatch[1]);
      const lng = parseFloat(coordMatch[2]);
      if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
        const updated: DepotConfig = {
          name: depotDraftName.trim() || DEFAULT_DEPOT_CONFIG.name,
          address: depotDraftAddress.trim() || `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
          lat,
          lng,
          isConfigured: true,
        };
        saveAndSyncDepot(updated, 'บันทึกพิกัดคลังสินค้าเรียบร้อยแล้ว');
        return;
      }
    }

    setDepotStatusMsg({
      type: 'err',
      text: 'กรุณาระบุที่อยู่คลังสินค้า หรือพิกัดรูปแบบ 13.631997, 100.602668',
    });
  };

  const handleComputeAllVisibleRoutes = async () => {
    for (const trip of visibleTrips) {
      await computeRouteForTrip(trip.tripId, false);
    }
  };

  const handleOptimizeAllVisibleRoutes = async () => {
    if (isOptimizingAll || visibleTrips.length === 0) return;
    setIsOptimizingAll(true);
    try {
      for (const trip of visibleTrips) {
        const stops = stopsByTripId[trip.tripId] || [];
        const pinnedCount = stops.filter((s) => Boolean(geocodeCache[s.addressQuery])).length;
        if (pinnedCount >= 2) {
          await computeRouteForTrip(trip.tripId, true);
        } else if (pinnedCount === 1) {
          await computeRouteForTrip(trip.tripId, false);
        }
      }
    } finally {
      setIsOptimizingAll(false);
    }
  };

  // Active single-truck stops & Free Google Maps Navigation Deep Links
  const activeTripStops = activeTrip ? stopsByTripId[activeTrip.tripId] || [] : [];
  const activeTripRoute = activeTrip ? routesByTripId[activeTrip.tripId] || null : null;
  const activeNavSegments = useMemo(() => {
    if (!activeTrip) return [];
    const pts = activeTripStops
      .map((s, idx) => {
        const geo = geocodeCache[s.addressQuery];
        if (!geo) return null;
        return { lat: geo.lat, lng: geo.lng, label: `${idx + 1}. ${s.recipientNames[0] || s.postalCode}` };
      })
      .filter(Boolean) as Array<{ lat: number; lng: number; label: string }>;
    return buildDriverNavigationSegments(depot, pts);
  }, [activeTrip, activeTripStops, geocodeCache, depot]);

  const handleCopyDriverMessage = async () => {
    if (!activeTrip || activeNavSegments.length === 0) return;
    const lines: string[] = [
      `แผนเส้นทางจัดส่งวันที่ ${planDate}`,
      `รถ: ${getTripDisplayTitle(activeTrip)} · คนขับ: ${activeTrip.driverName || 'ไม่ระบุ'}`,
      `ต้นทาง/ปลายทางกลับคลัง: ${depot.name}`,
      activeTripRoute
        ? `ระยะทางรวม (ไป-กลับคลัง): ${formatDistanceKm(activeTripRoute.distanceMeters)} · เวลาวิ่งประมาณ ${formatDurationThai(activeTripRoute.durationSeconds)}`
        : '',
      '',
      'ลำดับจุดส่ง:',
      ...activeTripStops.map(
        (s, idx) =>
          `${idx + 1}. ${s.recipientNames[0] || 'ลูกค้า'} (${s.totalPacks} แพ็ค) — ${s.displayAddress}${
            geocodeCache[s.addressQuery]?.approximate ? ' [พิกัดคร่าวๆ]' : ''
          }`
      ),
      '',
      'ลิงก์เปิดนำทางในแอป Google Maps:',
      ...activeNavSegments.map((seg) => `- ${seg.title}: ${seg.url}`),
    ].filter((l) => l !== '');

    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedKey('driver_msg');
      setTimeout(() => setCopiedKey(null), 2200);
    } catch {
      // ignore clipboard errors
    }
  };

  if (truckTrips.length === 0) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center">
        <RouteIcon className="w-9 h-9 text-slate-300 mx-auto mb-3" />
        <h3 className="text-sm font-bold text-slate-800">ยังไม่มีเที่ยวรถสำหรับแสดงบนแผนที่</h3>
        <p className="text-xs text-slate-500 mt-1">
          อัปโหลดไฟล์ออเดอร์หรือเลือกวันที่ที่มีแผนจัดรถก่อน เพื่อดูลำดับการวิ่งงานบนแผนที่
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* =====================================================================
          1. TOP CONTROL BAR: Mode Toggle, Depot Location Bar, & Map Style
         ===================================================================== */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* View Mode Toggle + Truck Selector */}
          <div className="flex items-center gap-2 flex-wrap">
            <div className="inline-flex bg-slate-100 p-1 rounded-xl border border-slate-200/80">
              <button
                type="button"
                onClick={() => setMapMode('single')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  mapMode === 'single'
                    ? 'bg-white text-blue-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Truck className="w-3.5 h-3.5" />
                <span>รายคัน ({truckTrips.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setMapMode('all')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  mapMode === 'all'
                    ? 'bg-white text-blue-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>ภาพรวมทุกคัน</span>
              </button>
            </div>

            {mapMode === 'single' && activeTrip && (
              <select
                value={activeTrip.tripId}
                onChange={(e) => {
                  setSelectedTripId(e.target.value);
                  setActiveStopKey(null);
                  setPinningStop(null);
                }}
                aria-label="เลือกรถที่ต้องการดูเส้นทาง"
                className="px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-800 focus:outline-none focus:border-blue-500 cursor-pointer w-full sm:w-auto max-w-full sm:max-w-[340px]"
              >
                {truckTrips.map((t) => (
                  <option key={t.tripId} value={t.tripId}>
                    {getTripDisplayTitle(t)}
                    {t.driverName ? ` (${t.driverName})` : ''} — {t.orders.length} ออเดอร์ / {t.totalPacks} แพ็ค
                  </option>
                ))}
              </select>
            )}

            {mapMode === 'all' && (
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={handleOptimizeAllVisibleRoutes}
                  disabled={isOptimizingAll || Object.values(computingTripIds).some(Boolean)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  title="จัดลำดับจุดส่งทุกคันให้มีระยะทางวิ่งรวมตลอดทริปสั้นที่สุด"
                >
                  {isOptimizingAll ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  <span>เรียงสั้นสุดทุกคัน ({visibleTrips.length})</span>
                </button>
                <button
                  type="button"
                  onClick={handleComputeAllVisibleRoutes}
                  disabled={isOptimizingAll || Object.values(computingTripIds).some(Boolean)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-700 text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {Object.values(computingTripIds).some(Boolean) ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RouteIcon className="w-3.5 h-3.5" />
                  )}
                  <span>ลากเส้นถนนทุกคัน</span>
                </button>
              </div>
            )}
          </div>

          {/* Depot Summary + Map Tile Style + Edit Depot Button */}
          <div className="flex items-center gap-2 flex-wrap">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700">
              <MapIcon className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              <select
                value={tileStyle}
                onChange={(e) => setTileStyle(e.target.value as MapTileStyle)}
                aria-label="รูปแบบแผนที่"
                className="bg-transparent text-xs font-semibold text-slate-700 focus:outline-none cursor-pointer"
              >
                {(Object.keys(MAP_TILE_LAYERS) as MapTileStyle[]).map((styleKey) => (
                  <option key={styleKey} value={styleKey}>
                    {MAP_TILE_LAYERS[styleKey].label}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-2 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5">
              <Warehouse className="w-3.5 h-3.5 text-slate-700 shrink-0" />
              <span className="font-bold text-slate-800 truncate max-w-[160px]">{depot.name}</span>
              <span className="text-slate-400">·</span>
              <span className="text-[11px] text-slate-500 tabular-nums">
                {depot.lat.toFixed(4)}, {depot.lng.toFixed(4)}
              </span>
              {!depot.isConfigured && (
                <span className="text-[11px] font-bold text-amber-700">· ยังไม่ตั้งค่า</span>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                setDepotDraftName(depot.name);
                setDepotDraftAddress(depot.address);
                setDepotDraftLatLng(`${depot.lat.toFixed(6)}, ${depot.lng.toFixed(6)}`);
                setDepotStatusMsg(null);
                setIsEditingDepot((prev) => !prev);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Settings2 className="w-3.5 h-3.5" />
              <span>{isEditingDepot ? 'ซ่อนตั้งค่าคลัง' : 'ตั้งค่าจุดออกรถ (คลัง)'}</span>
            </button>
          </div>
        </div>

        {/* Collapsible Depot Editor */}
        {isEditingDepot && (
          <div className="pt-3 border-t border-slate-100 bg-slate-50/70 -mx-4 px-4 pb-1 rounded-b-2xl space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <Warehouse className="w-4 h-4 text-blue-600" />
                <span>กำหนดจุดเริ่มต้น–จุดกลับรถ (คลังสินค้า / โรงงาน)</span>
              </div>
              <span className="text-[11px] text-slate-500">
                พิมพ์ที่อยู่ / วางพิกัด Lat, Lng หรือลากหมุดสีดำ &ldquo;คลัง (เริ่ม/กลับ)&rdquo; บนแผนที่ได้โดยตรง
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">ชื่อคลังสินค้า / โรงงาน</label>
                <input
                  type="text"
                  value={depotDraftName}
                  onChange={(e) => setDepotDraftName(e.target.value)}
                  placeholder="เช่น คลังสินค้า IORA บางนา"
                  className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  ที่อยู่คลัง (พิมพ์แล้วกดค้นหาพิกัด)
                </label>
                <input
                  type="text"
                  value={depotDraftAddress}
                  onChange={(e) => setDepotDraftAddress(e.target.value)}
                  placeholder="เช่น บางนา-ตราด บางนา กรุงเทพ 10260"
                  className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  หรือวางพิกัด Lat, Lng (คัดลอกจาก Google Maps)
                </label>
                <input
                  type="text"
                  value={depotDraftLatLng}
                  onChange={(e) => setDepotDraftLatLng(e.target.value)}
                  placeholder="13.631997, 100.602668"
                  className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-xl font-mono tabular-nums focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[11px]">
                {depotStatusMsg && (
                  <span
                    className={
                      depotStatusMsg.type === 'ok' ? 'text-emerald-700 font-bold' : 'text-rose-700 font-bold'
                    }
                  >
                    {depotStatusMsg.text}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setDepot(DEFAULT_DEPOT_CONFIG);
                    setDepotDraftName(DEFAULT_DEPOT_CONFIG.name);
                    setDepotDraftAddress(DEFAULT_DEPOT_CONFIG.address);
                    setDepotDraftLatLng(
                      `${DEFAULT_DEPOT_CONFIG.lat.toFixed(6)}, ${DEFAULT_DEPOT_CONFIG.lng.toFixed(6)}`
                    );
                    try {
                      localStorage.setItem(DEPOT_STORAGE_KEY, JSON.stringify(DEFAULT_DEPOT_CONFIG));
                    } catch {
                      // ignore
                    }
                    setRoutesByTripId({});
                    lastAutoRouteSigRef.current = '';
                    lastBoundsSigRef.current = '';
                    setDepotStatusMsg({
                      type: 'ok',
                      text: `คืนค่าคลังเริ่มต้นเรียบร้อย (${DEFAULT_DEPOT_CONFIG.lat.toFixed(6)}, ${DEFAULT_DEPOT_CONFIG.lng.toFixed(6)})`,
                    });
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>คืนค่าคลังเริ่มต้น</span>
                </button>
                <button
                  type="button"
                  onClick={handleGeocodeAndSaveDepot}
                  disabled={isGeocodingDepot}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isGeocodingDepot ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  <span>ค้นหาพิกัด & บันทึกคลังสินค้า</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* All-Trucks Legend Filter Strip */}
        {mapMode === 'all' && (
          <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-bold text-slate-500">แสดงรถบนแผนที่:</span>
            {truckTrips.map((trip) => {
              const color = tripColorById[trip.tripId] || '#2563EB';
              const isHidden = hiddenAllTripIds.includes(trip.tripId);
              const stopsCount = (stopsByTripId[trip.tripId] || []).length;
              const tripRoute = routesByTripId[trip.tripId];
              return (
                <div
                  key={trip.tripId}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-bold transition-colors ${
                    isHidden
                      ? 'bg-slate-50 border-slate-200 text-slate-400'
                      : 'bg-white border-slate-300 text-slate-800'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() =>
                      setHiddenAllTripIds((prev) =>
                        prev.includes(trip.tripId)
                          ? prev.filter((id) => id !== trip.tripId)
                          : [...prev, trip.tripId]
                      )
                    }
                    className="inline-flex items-center gap-1.5 cursor-pointer"
                    title={isHidden ? 'แสดงคันนี้บนแผนที่' : 'ซ่อนคันนี้ชั่วคราว'}
                  >
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: isHidden ? '#CBD5E1' : color }}
                    />
                    <span>{getTripShortLabel(trip)}</span>
                    <span className="text-slate-400 tabular-nums">({stopsCount} จุด)</span>
                    {tripRoute && !isHidden && (
                      <span className="text-blue-700 tabular-nums">
                        · {formatDistanceKm(tripRoute.distanceMeters)}
                      </span>
                    )}
                    {isHidden ? (
                      <EyeOff className="w-3 h-3 text-slate-400" />
                    ) : (
                      <Eye className="w-3 h-3 text-slate-400" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedTripId(trip.tripId);
                      setMapMode('single');
                    }}
                    className="ml-1 pl-1.5 border-l border-slate-200 text-blue-600 hover:text-blue-800 cursor-pointer"
                    title="เปิดดูลำดับจุดส่งคันนี้"
                  >
                    เจาะลึก
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Click-to-Pin Active Banner */}
      {pinningStop && (
        <div className="bg-indigo-600 text-white rounded-xl px-4 py-2.5 flex items-center justify-between gap-3 text-xs font-bold shadow-sm">
          <div className="flex items-center gap-2">
            <Crosshair className="w-4 h-4 shrink-0" />
            <span>
              โหมดปักหมุดเอง: คลิกตำแหน่งบ้านของ &ldquo;{pinningStop.stop.recipientNames[0] || pinningStop.stop.postalCode}&rdquo; บนแผนที่ได้เลย
            </span>
          </div>
          <button
            type="button"
            onClick={() => setPinningStop(null)}
            className="px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-white text-[11px] font-bold cursor-pointer shrink-0"
          >
            ยกเลิก
          </button>
        </div>
      )}

      {/* Progress / Notice Strips */}
      {geocodingProgress.active && (
        <div className="bg-blue-50 border border-blue-200 rounded-xl px-4 py-2.5 flex items-center gap-2.5 text-xs text-blue-800 font-medium">
          <Loader2 className="w-4 h-4 animate-spin text-blue-600 shrink-0" />
          <span>
            กำลังค้นหาพิกัดที่อยู่บน OpenStreetMap ({geocodingProgress.done} / {geocodingProgress.total} จุด) — ใช้งานฟรีไม่จำกัดโควตาและแคชจำพิกัดไว้ให้อัตโนมัติ
          </span>
        </div>
      )}

      {routeNotice && (
        <div
          className={`rounded-xl px-4 py-2.5 flex items-center justify-between gap-3 text-xs border ${
            routeNotice.type === 'info'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-amber-50 border-amber-200 text-amber-900'
          }`}
        >
          <div className="flex items-center gap-2">
            {routeNotice.type === 'info' ? (
              <Check className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            )}
            <span className="font-medium">{routeNotice.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setRouteNotice(null)}
            className={`font-bold text-[11px] cursor-pointer ${
              routeNotice.type === 'info'
                ? 'text-emerald-700 hover:text-emerald-950'
                : 'text-amber-700 hover:text-amber-950'
            }`}
          >
            ปิด
          </button>
        </div>
      )}

      {/* =====================================================================
          2. MAIN SPLIT WORKSPACE: LEAFLET OSM CANVAS + STOP SEQUENCE SIDEBAR
         ===================================================================== */}
      <div
        className={`grid grid-cols-1 gap-4 ${
          mapMode === 'single' ? 'xl:grid-cols-[minmax(0,1fr)_420px]' : ''
        }`}
      >
        {/* LEFT: Leaflet OpenStreetMap Canvas */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden flex flex-col">
          {/* Map Top KPI Strip */}
          {mapMode === 'single' && activeTrip && (
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className="w-3 h-3 rounded-full shrink-0"
                  style={{ backgroundColor: tripColorById[activeTrip.tripId] || '#2563EB' }}
                />
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-900 truncate">
                    {getTripDisplayTitle(activeTrip)}
                    {activeTrip.driverName ? ` (${activeTrip.driverName})` : ''}
                  </div>
                  <div className="text-[11px] text-slate-500 flex items-center gap-1.5 flex-wrap">
                    <span>
                      วนกลับคลัง · {activeTripStops.length} จุดส่ง ({activeTrip.orders.length} ออเดอร์ · {activeTrip.totalPacks} แพ็ค)
                    </span>
                    <span className="text-slate-300">|</span>
                    <span className="inline-flex items-center gap-1 text-blue-700 font-semibold">
                      <Move className="w-3 h-3" />
                      <span>ลากหมุดบนแผนที่ปรับพิกัดได้ทันที</span>
                    </span>
                    {canSyncSheets && (
                      <>
                        <span className="text-slate-300">|</span>
                        <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                          <Cloud className="w-3 h-3" />
                          <span>
                            {sheetsSyncState === 'loading'
                              ? 'กำลังโหลดพิกัดกลาง...'
                              : sheetsSyncState === 'syncing'
                              ? 'กำลังบันทึกพิกัดกลาง...'
                              : sharedPinCount > 0
                              ? `จำพิกัดกลางแล้ว (${sharedPinCount} จุด)`
                              : 'ซิงก์พิกัดกลาง Google Sheets'}
                          </span>
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-4 text-xs tabular-nums">
                <div>
                  <span className="text-slate-500 block text-[10px]">ระยะทางไป–กลับคลัง</span>
                  <span className="font-bold text-slate-900">
                    {computingTripIds[activeTrip.tripId] || optimizingTripId === activeTrip.tripId
                      ? 'กำลังคำนวณ...'
                      : activeTripRoute
                      ? formatDistanceKm(activeTripRoute.distanceMeters)
                      : '—'}
                  </span>
                </div>
                <div className="h-6 w-px bg-slate-200" />
                <div>
                  <span className="text-slate-500 block text-[10px]">เวลาวิ่งโดยประมาณ</span>
                  <span className="font-bold text-slate-900">
                    {activeTripRoute ? formatDurationThai(activeTripRoute.durationSeconds) : '—'}
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Explicit Height Leaflet Map Container */}
          <div className="w-full h-[520px] lg:h-[620px] relative z-0">
            <div ref={mapContainerRef} className="w-full h-full" />
          </div>
        </div>

        {/* RIGHT: Stop Sequence & Driver Navigation Sidebar (Single Truck Mode) */}
        {mapMode === 'single' && activeTrip && (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs flex flex-col max-h-[690px]">
            {/* Action Toolbar */}
            <div className="p-3.5 border-b border-slate-200 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                  <Navigation className="w-3.5 h-3.5 text-blue-600" />
                  <span>ลำดับการวิ่งงาน ({activeTripStops.length} จุดส่ง)</span>
                </h4>
                <button
                  type="button"
                  onClick={() => handleResetStopOrder(activeTrip.tripId)}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
                  title="กลับไปใช้ลำดับเริ่มต้น"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>รีเซ็ตลำดับ</span>
                </button>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => computeRouteForTrip(activeTrip.tripId, true)}
                  disabled={
                    optimizingTripId === activeTrip.tripId ||
                    activeTripStops.filter((s) => Boolean(geocodeCache[s.addressQuery])).length < 2
                  }
                  title="จัดลำดับจุดส่งทั้งหมดโดยคำนวณระยะทางถนนจริงให้ระยะทางรวมตลอดทริป (ไป–กลับคลัง) สั้นที่สุด"
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {optimizingTripId === activeTrip.tripId ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  <span>เรียงเส้นทางสั้นสุด</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const hasUnresolved = activeTripStops.some((s) => !geocodeCache[s.addressQuery]);
                    if (hasUnresolved) {
                      handleRetryGeocode();
                    }
                    computeRouteForTrip(activeTrip.tripId, false);
                  }}
                  disabled={Boolean(computingTripIds[activeTrip.tripId]) || geocodingProgress.active}
                  className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  title="ค้นหาพิกัดที่ขาดและคำนวณระยะทาง/เวลาใหม่ตามลำดับปัจจุบัน"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${
                      computingTripIds[activeTrip.tripId] || geocodingProgress.active ? 'animate-spin' : ''
                    }`}
                  />
                  <span>คำนวณใหม่</span>
                </button>
              </div>
            </div>

            {/* Scrollable Stop List */}
            <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
              {/* Origin: Depot */}
              <div
                onClick={() => focusMapOnMarker('__DEPOT__', depot.lat, depot.lng)}
                className="px-3.5 py-2.5 bg-slate-50/80 hover:bg-slate-100/70 cursor-pointer flex items-center gap-2.5"
              >
                <div className="w-6 h-6 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
                  <Warehouse className="w-3.5 h-3.5 text-amber-400" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-bold text-slate-900 truncate">จุดเริ่ม: {depot.name}</div>
                  <div className="text-[11px] text-slate-500 truncate">{depot.address}</div>
                </div>
              </div>

              {/* Intermediate Customer Stops */}
              {activeTripStops.map((stop, idx) => {
                const geo = geocodeCache[stop.addressQuery];
                const markerKey = `${activeTrip.tripId}::${stop.stopKey}`;
                const isSelected = activeStopKey === markerKey;
                const leg = activeTripRoute?.legs?.[idx];
                const isApprox = stop.hasMasked || geo?.approximate;
                const isPinningThis = pinningStop?.stop.stopKey === stop.stopKey;

                return (
                  <div
                    key={stop.stopKey}
                    onClick={() => {
                      if (geo) {
                        setActiveStopKey(markerKey);
                        focusMapOnMarker(markerKey, geo.lat, geo.lng);
                      }
                    }}
                    className={`px-3.5 py-2.5 transition-colors cursor-pointer ${
                      isPinningThis
                        ? 'bg-indigo-50 ring-1 ring-inset ring-indigo-300'
                        : isSelected
                        ? 'bg-blue-50/80'
                        : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      {/* Stop Sequence Number */}
                      <div
                        className={`w-6 h-6 rounded-full text-white text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5 tabular-nums ${
                          !geo ? 'bg-slate-300' : ''
                        }`}
                        style={
                          geo
                            ? { backgroundColor: tripColorById[activeTrip.tripId] || '#2563EB' }
                            : undefined
                        }
                      >
                        {idx + 1}
                      </div>

                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-slate-900 truncate">
                            {stop.recipientNames.join(', ') || 'ไม่ระบุชื่อ'}
                          </span>
                          <span className="text-[11px] font-bold text-blue-700 tabular-nums shrink-0">
                            {stop.totalPacks} แพ็ค
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-600 line-clamp-2 leading-snug">
                          {stop.displayAddress}
                        </p>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-slate-500">
                          <span className="tabular-nums">
                            {stop.orders.length > 1
                              ? `${stop.orders.length} ออเดอร์`
                              : stop.orders[0]?.orderNumber}
                          </span>
                          {leg && (
                            <span className="text-slate-600 font-semibold tabular-nums">
                              · จากจุดก่อน {formatDistanceKm(leg.distanceMeters)} (
                              {formatDurationThai(leg.durationSeconds)})
                            </span>
                          )}
                          {stop.hasUrgentSla && (
                            <span className="text-rose-700 font-bold">· SLA ด่วน</span>
                          )}
                          {stop.hasCarryover && (
                            <span className="text-indigo-700 font-bold">· ยกยอด</span>
                          )}
                          {geo?.manualPin && (
                            <span className="text-emerald-700 font-semibold">· ปรับหมุดแล้ว</span>
                          )}
                          {isApprox && !geo?.manualPin && (
                            <span className="text-amber-700 font-semibold">· พิกัดคร่าวๆ (ลากปรับได้)</span>
                          )}
                          {!geo && geocodingProgress.active && (
                            <span className="text-blue-600 font-semibold">· กำลังค้นหาพิกัด...</span>
                          )}
                          {!geo && !geocodingProgress.active && (
                            <span className="text-rose-600 font-semibold">· หาพิกัดไม่พบ</span>
                          )}
                        </div>

                        {/* Quick Pin / Retry Geocode / Reset Pin Actions */}
                        <div
                          className="pt-1 flex items-center gap-2.5 flex-wrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setPinningStop(
                                isPinningThis ? null : { stop, tripId: activeTrip.tripId }
                              )
                            }
                            className={`inline-flex items-center gap-1 text-[10px] font-bold cursor-pointer ${
                              isPinningThis
                                ? 'text-indigo-700 underline'
                                : 'text-blue-600 hover:text-blue-800'
                            }`}
                          >
                            <Crosshair className="w-3 h-3" />
                            <span>{isPinningThis ? 'คลิกบนแผนที่เพื่อวางหมุด...' : geo ? 'คลิกย้ายหมุด' : 'ปักหมุดบนแผนที่'}</span>
                          </button>

                          {!geo && !geocodingProgress.active && (
                            <button
                              type="button"
                              onClick={() => handleRetryGeocode(stop.addressQuery)}
                              className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-500 hover:text-blue-700 cursor-pointer"
                            >
                              <RefreshCw className="w-2.5 h-2.5" />
                              <span>ค้นหาพิกัดอีกครั้ง</span>
                            </button>
                          )}

                          {geo?.manualPin && (
                            <button
                              type="button"
                              onClick={() => handleResetStopPin(stop)}
                              className="text-[10px] font-semibold text-slate-400 hover:text-slate-700 cursor-pointer"
                            >
                              คืนค่าพิกัดเดิม
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Manual Reorder Up/Down Buttons */}
                      <div className="flex flex-col gap-0.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => handleMoveStop(activeTrip.tripId, idx, -1)}
                          className="p-1 rounded hover:bg-slate-200 disabled:opacity-25 text-slate-600 cursor-pointer"
                          title="เลื่อนขึ้น (ส่งก่อน)"
                          aria-label={`เลื่อนจุดที่ ${idx + 1} ขึ้น`}
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === activeTripStops.length - 1}
                          onClick={() => handleMoveStop(activeTrip.tripId, idx, 1)}
                          className="p-1 rounded hover:bg-slate-200 disabled:opacity-25 text-slate-600 cursor-pointer"
                          title="เลื่อนลง (ส่งทีหลัง)"
                          aria-label={`เลื่อนจุดที่ ${idx + 1} ลง`}
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}

              {/* Return Leg to Depot */}
              <div
                onClick={() => focusMapOnMarker('__DEPOT__', depot.lat, depot.lng)}
                className="px-3.5 py-2.5 bg-slate-50/80 hover:bg-slate-100/70 cursor-pointer flex items-center gap-2.5"
              >
                <div className="w-6 h-6 rounded-lg bg-emerald-700 text-white flex items-center justify-center shrink-0">
                  <Warehouse className="w-3.5 h-3.5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-bold text-slate-900 truncate">จุดจบ: กลับ{depot.name}</div>
                  {activeTripRoute?.legs && activeTripRoute.legs.length > activeTripStops.length ? (
                    <div className="text-[11px] text-emerald-700 font-semibold tabular-nums">
                      ขากลับคลัง{' '}
                      {formatDistanceKm(
                        activeTripRoute.legs[activeTripRoute.legs.length - 1].distanceMeters
                      )}{' '}
                      (
                      {formatDurationThai(
                        activeTripRoute.legs[activeTripRoute.legs.length - 1].durationSeconds
                      )}
                      )
                    </div>
                  ) : (
                    <div className="text-[11px] text-slate-500">คำนวณเส้นทางวนกลับคลังสินค้า</div>
                  )}
                </div>
              </div>
            </div>

            {/* Free Google Maps Driver Navigation Links Footer */}
            <div className="p-3.5 border-t border-slate-200 bg-slate-50/70 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-slate-700 flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-blue-600" />
                  <span>ส่งลิงก์นำทาง Google Maps ให้คนขับ</span>
                </span>
                <button
                  type="button"
                  onClick={handleCopyDriverMessage}
                  disabled={activeNavSegments.length === 0}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-40 text-[11px] font-bold text-slate-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {copiedKey === 'driver_msg' ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-600" />
                      <span className="text-emerald-700">คัดลอกแล้ว</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      <span>คัดลอกส่ง LINE</span>
                    </>
                  )}
                </button>
              </div>

              {activeNavSegments.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {activeNavSegments.map((seg, i) => (
                    <a
                      key={i}
                      href={seg.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold transition-colors whitespace-nowrap shrink-0"
                    >
                      <ExternalLink className="w-3 h-3" />
                      <span>{seg.title}</span>
                    </a>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-slate-400">
                  รอแปลงพิกัดจุดส่ง (หรือคลิกปักหมุดเอง) เพื่อสร้างลิงก์นำทาง Google Maps
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
