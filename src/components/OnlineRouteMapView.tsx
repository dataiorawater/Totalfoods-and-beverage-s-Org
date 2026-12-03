import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  APIProvider,
  Map as GoogleMap,
  AdvancedMarker,
  InfoWindow,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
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
  Clock,
  Route as RouteIcon,
  Eye,
  EyeOff,
  Save,
  Search,
  RefreshCw,
} from 'lucide-react';
import { PlannedTruckTrip, OnlineGroupedOrder } from '../utils/onlineOrderCsv';

// ============================================================================
// CONSTANTS & TYPES
// ============================================================================
const BUILD_MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
const MAPS_ATTRIBUTION_ID = 'gmp_mcp_codeassist_v1_aistudio';
const DEPOT_STORAGE_KEY = 'iora_online_depot_config_v1';
const GEOCODE_CACHE_STORAGE_KEY = 'iora_online_geocode_cache_v1';
const ROUTE_ORDER_STORAGE_KEY = 'iora_online_route_order_v1';
// Strictly under Google Maps Platform 30-day ToS cache limit (14 days)
const CLIENT_GEOCODE_TTL_MS = 14 * 24 * 60 * 60 * 1000;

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
  name: 'คลังสินค้าหลัก (ยังไม่ได้ระบุที่อยู่จริง)',
  address: 'กรุงเทพมหานคร ประเทศไทย',
  lat: 13.7563,
  lng: 100.5018,
  isConfigured: false,
};

interface CachedGeocodeEntry {
  lat: number;
  lng: number;
  formattedAddress: string;
  approximate: boolean;
  cachedAt: number;
}

interface DeliveryStop {
  stopKey: string;
  addressQuery: string;
  displayAddress: string;
  postalCode: string;
  district: string;
  province: string;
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
  encodedPolylines: string[];
  legs: Array<{ distanceMeters: number; durationSeconds: number }>;
  optimizedApplied?: boolean;
}

interface OnlineRouteMapViewProps {
  planDate: string;
  truckTrips: PlannedTruckTrip[];
  initialSelectedTripId?: string | null;
  onClearInitialSelection?: () => void;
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

// ============================================================================
// HELPERS
// ============================================================================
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
    const now = Date.now();
    const cleaned: Record<string, CachedGeocodeEntry> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, any>)) {
      if (
        v &&
        typeof v.lat === 'number' &&
        typeof v.lng === 'number' &&
        typeof v.cachedAt === 'number' &&
        now - v.cachedAt < CLIENT_GEOCODE_TTL_MS
      ) {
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
    const trimmed =
      entries.length > 800
        ? Object.fromEntries(entries.sort((a, b) => b[1].cachedAt - a[1].cachedAt).slice(0, 800))
        : cache;
    localStorage.setItem(GEOCODE_CACHE_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore storage quota errors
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

function buildAddressQueryForOrder(ord: OnlineGroupedOrder): string {
  const cleanAddr = (ord.address || '').replace(/\*+/g, '').replace(/\s+/g, ' ').trim();
  const parts = [cleanAddr, ord.city, ord.postalCode, 'Thailand']
    .map((s) => (s || '').trim())
    .filter(Boolean);
  if (ord.isMasked || cleanAddr.length < 6) {
    const approxParts = [ord.city, ord.postalCode, 'Thailand']
      .map((s) => (s || '').trim())
      .filter(Boolean);
    return approxParts.join(' ');
  }
  return parts.join(' ');
}

function buildStopsForTrip(trip: PlannedTruckTrip): DeliveryStop[] {
  const groupedByKey: Record<string, DeliveryStop> = {};
  const orderedKeys: string[] = [];

  for (const ord of trip.orders) {
    if (ord.deliveryStatus === 'cancelled' || ord.deliveryStatus === 'deferred') continue;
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
        district: ord.city || '',
        province: '',
        recipientNames: ord.recipientName ? [ord.recipientName] : [],
        phones: ord.phone ? [ord.phone] : [],
        orders: [ord],
        totalPacks: ord.totalPacks,
        hasMasked: ord.isMasked,
        hasUrgentSla: ord.sla?.priority === 'critical' || Boolean(ord.sla?.isOverdue),
        hasCarryover: ord.deliveryStatus === 'carryover',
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
      if (ord.deliveryStatus === 'carryover') existing.hasCarryover = true;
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
 * Fallback Google Encoded Polyline decoder (used if geometry library is still loading)
 */
function decodePolylineFallback(encoded: string): Array<{ lat: number; lng: number }> {
  const points: Array<{ lat: number; lng: number }> = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let b: number;
    let shift = 0;
    let result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    const dlat = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lat += dlat;

    shift = 0;
    result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    const dlng = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lng += dlng;

    points.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }
  return points;
}

/**
 * Generates Google Maps Mobile/Web Directions URLs chunked to <= 9 waypoints per segment
 * (Google Maps mobile navigation limit) with the final segment returning to the depot.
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
      title: coords.length <= MAX_WAYPOINTS_PER_LINK ? 'เปิดนำทางทั้งรอบ (ไป–กลับคลัง)' : `ช่วงที่ ${segNum} (${rangeLabel})`,
      stopRange: rangeLabel,
      url: url.toString(),
    });

    startIdx = endIdx;
    segNum += 1;
  }

  return segments;
}

// ============================================================================
// MAP OVERLAY CHILD COMPONENT (Polylines + Auto-Fit Viewport)
// ============================================================================
interface MapOverlaysProps {
  depot: DepotConfig;
  polylines: Array<{ id: string; color: string; encodedList: string[]; dashed?: boolean }>;
  allVisiblePoints: Array<{ lat: number; lng: number }>;
  focusPoint: { lat: number; lng: number; nonce: number } | null;
}

const MapPolylinesAndBounds: React.FC<MapOverlaysProps> = ({
  depot,
  polylines,
  allVisiblePoints,
  focusPoint,
}) => {
  const map = useMap();
  const geometryLib = useMapsLibrary('geometry');
  const renderedPolylinesRef = useRef<google.maps.Polyline[]>([]);
  const lastBoundsSigRef = useRef<string>('');

  // Render encoded polylines cleanly with full cleanup
  useEffect(() => {
    renderedPolylinesRef.current.forEach((p) => p.setMap(null));
    renderedPolylinesRef.current = [];

    if (!map || typeof google === 'undefined' || !google.maps) return;

    const created: google.maps.Polyline[] = [];
    for (const item of polylines) {
      for (const encoded of item.encodedList) {
        if (!encoded) continue;
        const path =
          geometryLib?.encoding?.decodePath
            ? geometryLib.encoding.decodePath(encoded)
            : decodePolylineFallback(encoded);
        if (!path || path.length === 0) continue;

        const poly = new google.maps.Polyline({
          path,
          geodesic: true,
          strokeColor: item.color,
          strokeOpacity: item.dashed ? 0.55 : 0.88,
          strokeWeight: item.dashed ? 3 : 4.5,
          zIndex: item.dashed ? 1 : 5,
          map,
        });
        created.push(poly);
      }
    }

    renderedPolylinesRef.current = created;
    return () => {
      renderedPolylinesRef.current.forEach((p) => p.setMap(null));
      renderedPolylinesRef.current = [];
    };
  }, [map, geometryLib, polylines]);

  // Fit bounds when visible points change meaningfully
  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps) return;
    const pts = [{ lat: depot.lat, lng: depot.lng }, ...allVisiblePoints];
    const sig = pts.map((p) => `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`).join('|');
    if (sig === lastBoundsSigRef.current) return;
    lastBoundsSigRef.current = sig;

    if (pts.length <= 1) {
      map.panTo({ lat: depot.lat, lng: depot.lng });
      map.setZoom(12);
      return;
    }

    const bounds = new google.maps.LatLngBounds();
    for (const p of pts) {
      bounds.extend(p);
    }
    map.fitBounds(bounds, { top: 48, right: 48, bottom: 48, left: 48 });
  }, [map, depot.lat, depot.lng, allVisiblePoints]);

  // Pan to focused stop when user clicks an item in the sidebar
  useEffect(() => {
    if (!map || !focusPoint) return;
    map.panTo({ lat: focusPoint.lat, lng: focusPoint.lng });
    const currentZoom = map.getZoom() || 11;
    if (currentZoom < 14) {
      map.setZoom(14);
    }
  }, [map, focusPoint]);

  return null;
};

// ============================================================================
// MAIN ROUTE MAP VIEW COMPONENT
// ============================================================================
export const OnlineRouteMapView: React.FC<OnlineRouteMapViewProps> = ({
  planDate,
  truckTrips,
  initialSelectedTripId,
  onClearInitialSelection,
}) => {
  // Resolve Google Maps browser API key from Vite env OR runtime server /api/maps/config fallback
  const [mapsApiKey, setMapsApiKey] = useState<string>(BUILD_MAPS_API_KEY);
  const [isLoadingMapsKey, setIsLoadingMapsKey] = useState<boolean>(() => !BUILD_MAPS_API_KEY);

  useEffect(() => {
    if (BUILD_MAPS_API_KEY) {
      setMapsApiKey(BUILD_MAPS_API_KEY);
      setIsLoadingMapsKey(false);
      return;
    }
    let cancelled = false;
    setIsLoadingMapsKey(true);
    fetch('/api/maps/config')
      .then((res) => res.json())
      .then((data) => {
        if (cancelled) return;
        const runtimeKey = String(data?.apiKey || '').trim();
        if (runtimeKey) setMapsApiKey(runtimeKey);
      })
      .catch(() => {
        // ignore network error; fallback UI will show if still empty
      })
      .finally(() => {
        if (!cancelled) setIsLoadingMapsKey(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const [mapMode, setMapMode] = useState<'single' | 'all'>(() =>
    initialSelectedTripId ? 'single' : truckTrips.length > 0 ? 'single' : 'all'
  );
  const [selectedTripId, setSelectedTripId] = useState<string>(() => {
    if (initialSelectedTripId && truckTrips.some((t) => t.tripId === initialSelectedTripId)) {
      return initialSelectedTripId;
    }
    return truckTrips[0]?.tripId || '';
  });
  const [hiddenAllTripIds, setHiddenAllTripIds] = useState<string[]>([]);

  // Depot configuration (editable in web UI)
  const [depot, setDepot] = useState<DepotConfig>(loadDepotConfig);
  const [isEditingDepot, setIsEditingDepot] = useState<boolean>(() => !loadDepotConfig().isConfigured);
  const [depotDraftName, setDepotDraftName] = useState<string>(() => loadDepotConfig().name);
  const [depotDraftAddress, setDepotDraftAddress] = useState<string>(() => loadDepotConfig().address);
  const [depotDraftLatLng, setDepotDraftLatLng] = useState<string>(
    () => `${loadDepotConfig().lat.toFixed(6)}, ${loadDepotConfig().lng.toFixed(6)}`
  );
  const [isGeocodingDepot, setIsGeocodingDepot] = useState(false);
  const [depotStatusMsg, setDepotStatusMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Geocode cache (keyed by addressQuery) & custom stop ordering (keyed by `${planDate}::${tripId}`)
  const [geocodeCache, setGeocodeCache] = useState<Record<string, CachedGeocodeEntry>>(loadGeocodeCache);
  const [savedOrdersByTrip, setSavedOrdersByTrip] = useState<Record<string, string[]>>(loadSavedRouteOrders);
  const [geocodingProgress, setGeocodingProgress] = useState<{ active: boolean; done: number; total: number }>({
    active: false,
    done: 0,
    total: 0,
  });

  // Computed Routes API v2 data keyed by `${tripId}::${stopSignature}`
  const [routesByTripId, setRoutesByTripId] = useState<Record<string, ComputedRouteData>>({});
  const [computingTripIds, setComputingTripIds] = useState<Record<string, boolean>>({});
  const [optimizingTripId, setOptimizingTripId] = useState<string | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);

  // Interactive selection / InfoWindow state
  const [activeStopKey, setActiveStopKey] = useState<string | null>(null);
  const [activeDepotInfo, setActiveDepotInfo] = useState(false);
  const [focusPoint, setFocusPoint] = useState<{ lat: number; lng: number; nonce: number } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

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

  // Assign deterministic colors per truck trip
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

  // Build ordered delivery stops for every trip (respecting saved optimized/manual order)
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

  // Trigger geocoding for visible trips' uncached stops
  const geocodeInFlightRef = useRef<Record<string, boolean>>({});
  const triggerQuotaEvent = useCallback(() => {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  }, []);

  useEffect(() => {
    const uncachedItems: Array<{ key: string; address: string; postalCode?: string }> = [];
    const seenKeys: Record<string, boolean> = {};

    for (const trip of visibleTrips) {
      const stops = stopsByTripId[trip.tripId] || [];
      for (const stop of stops) {
        const cacheKey = stop.addressQuery;
        if (!cacheKey || seenKeys[cacheKey]) continue;
        if (geocodeCache[cacheKey] || geocodeInFlightRef.current[cacheKey]) continue;
        seenKeys[cacheKey] = true;
        uncachedItems.push({
          key: cacheKey,
          address: stop.addressQuery,
          postalCode: stop.postalCode,
        });
      }
    }

    if (uncachedItems.length === 0) return;

    let cancelled = false;
    uncachedItems.forEach((it) => {
      geocodeInFlightRef.current[it.key] = true;
    });
    setGeocodingProgress({ active: true, done: 0, total: uncachedItems.length });

    (async () => {
      try {
        const mergedUpdates: Record<string, CachedGeocodeEntry> = {};
        const BATCH_SIZE = 20;
        let doneCount = 0;

        for (let i = 0; i < uncachedItems.length; i += BATCH_SIZE) {
          if (cancelled) break;
          const batch = uncachedItems.slice(i, i + BATCH_SIZE);
          const res = await fetch('/api/maps/geocode', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ addresses: batch }),
          });
          const data = await res.json().catch(() => ({}));
          if (res.status === 429 || data?.quotaExceeded) {
            triggerQuotaEvent();
            setRouteError('โควตา Google Maps เต็มชั่วคราว ไม่สามารถแปลงพิกัดที่อยู่เพิ่มได้');
            break;
          }
          if (data?.results && typeof data.results === 'object') {
            const now = Date.now();
            for (const [key, val] of Object.entries(data.results as Record<string, any>)) {
              if (val?.found && typeof val.lat === 'number' && typeof val.lng === 'number') {
                mergedUpdates[key] = {
                  lat: val.lat,
                  lng: val.lng,
                  formattedAddress: String(val.formattedAddress || key),
                  approximate: Boolean(val.approximate),
                  cachedAt: now,
                };
              }
            }
          }
          doneCount += batch.length;
          if (!cancelled) {
            setGeocodingProgress({ active: true, done: doneCount, total: uncachedItems.length });
          }
        }

        if (!cancelled && Object.keys(mergedUpdates).length > 0) {
          setGeocodeCache((prev) => {
            const next = { ...prev, ...mergedUpdates };
            saveGeocodeCache(next);
            return next;
          });
        }
      } catch (err) {
        console.error('Geocode batch error:', err);
      } finally {
        uncachedItems.forEach((it) => {
          delete geocodeInFlightRef.current[it.key];
        });
        if (!cancelled) {
          setGeocodingProgress({ active: false, done: 0, total: 0 });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [visibleTrips, stopsByTripId, geocodeCache, triggerQuotaEvent]);

  // Compute round-trip route via Routes API v2 for a given trip
  const computeRouteForTrip = useCallback(
    async (tripId: string, optimize: boolean) => {
      const stops = stopsByTripId[tripId] || [];
      const geocodedStops = stops
        .map((stop) => ({ stop, geo: geocodeCache[stop.addressQuery] }))
        .filter((x): x is { stop: DeliveryStop; geo: CachedGeocodeEntry } => Boolean(x.geo));

      if (geocodedStops.length === 0) return;

      setRouteError(null);
      if (optimize) {
        setOptimizingTripId(tripId);
      } else {
        setComputingTripIds((prev) => ({ ...prev, [tripId]: true }));
      }

      try {
        const res = await fetch('/api/maps/compute-route', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            origin: { lat: depot.lat, lng: depot.lng },
            destination: { lat: depot.lat, lng: depot.lng }, // Round-trip back to depot
            intermediates: geocodedStops.map((g) => ({ lat: g.geo.lat, lng: g.geo.lng })),
            optimizeWaypointOrder: optimize,
          }),
        });

        const data = await res.json().catch(() => ({}));
        if (res.status === 429 || data?.quotaExceeded) {
          triggerQuotaEvent();
          setRouteError('โควตาการคำนวณเส้นทาง Google Maps เต็มชั่วคราว');
          return;
        }
        if (!res.ok || !data?.success) {
          setRouteError(data?.error || 'ไม่สามารถคำนวณเส้นทางถนนสำหรับคันนี้ได้');
          return;
        }

        // If optimizeWaypointOrder succeeded, apply the returned optimized stop order
        if (
          optimize &&
          Array.isArray(data.optimizedIntermediateWaypointIndex) &&
          data.optimizedIntermediateWaypointIndex.length === geocodedStops.length
        ) {
          const reorderedGeocodedKeys = data.optimizedIntermediateWaypointIndex
            .map((origIdx: number) => geocodedStops[origIdx]?.stop.stopKey)
            .filter(Boolean) as string[];
          const ungeocodedKeys = stops
            .filter((s) => !geocodeCache[s.addressQuery])
            .map((s) => s.stopKey);
          const finalOrder = [...reorderedGeocodedKeys, ...ungeocodedKeys];
          const savedKey = `${planDate}::${tripId}`;
          setSavedOrdersByTrip((prev) => {
            const next = { ...prev, [savedKey]: finalOrder };
            saveRouteOrders(next);
            return next;
          });
        }

        setRoutesByTripId((prev) => ({
          ...prev,
          [tripId]: {
            distanceMeters: Number(data.distanceMeters || 0),
            durationSeconds: Number(data.durationSeconds || 0),
            encodedPolylines: Array.isArray(data.encodedPolylines) ? data.encodedPolylines : [],
            legs: Array.isArray(data.legs) ? data.legs : [],
            optimizedApplied: optimize,
          },
        }));
      } catch (err: any) {
        console.error('Compute route error:', err);
        setRouteError(err?.message || 'เกิดข้อผิดพลาดในการเชื่อมต่อระบบคำนวณเส้นทาง');
      } finally {
        if (optimize) {
          setOptimizingTripId(null);
        } else {
          setComputingTripIds((prev) => ({ ...prev, [tripId]: false }));
        }
      }
    },
    [stopsByTripId, geocodeCache, depot.lat, depot.lng, planDate, triggerQuotaEvent]
  );

  // Auto-compute route for the active truck in Single Mode whenever stops or depot change (and stops are geocoded)
  const lastAutoRouteSigRef = useRef<string>('');
  useEffect(() => {
    if (mapMode !== 'single' || !activeTrip) return;
    const stops = stopsByTripId[activeTrip.tripId] || [];
    const geocoded = stops.filter((s) => Boolean(geocodeCache[s.addressQuery]));
    if (geocoded.length === 0) return;

    const sig = `${activeTrip.tripId}|${depot.lat.toFixed(5)},${depot.lng.toFixed(5)}|${geocoded
      .map((s) => `${s.stopKey}:${geocodeCache[s.addressQuery].lat.toFixed(4)},${geocodeCache[s.addressQuery].lng.toFixed(4)}`)
      .join(';')}`;

    if (sig === lastAutoRouteSigRef.current) return;
    lastAutoRouteSigRef.current = sig;
    computeRouteForTrip(activeTrip.tripId, false);
  }, [mapMode, activeTrip, stopsByTripId, geocodeCache, depot.lat, depot.lng, computeRouteForTrip]);

  // Manual stop reordering (move up / move down / reset)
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

  // Depot editor handlers (supports address geocoding OR direct "lat, lng" input)
  const handleGeocodeAndSaveDepot = async () => {
    setDepotStatusMsg(null);
    const trimmedCoords = depotDraftLatLng.trim();
    const coordMatch = trimmedCoords.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
    const addrChanged = depotDraftAddress.trim() !== depot.address.trim();

    // If user typed a new address, geocode the address first
    if (depotDraftAddress.trim() && (addrChanged || !coordMatch)) {
      setIsGeocodingDepot(true);
      try {
        const res = await fetch('/api/maps/geocode', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            addresses: [{ key: 'depot', address: `${depotDraftAddress.trim()} Thailand` }],
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.status === 429 || data?.quotaExceeded) {
          triggerQuotaEvent();
          setDepotStatusMsg({ type: 'err', text: 'โควตา Google Maps เต็มชั่วคราว กรุณากรอกพิกัด ละติจูด, ลองจิจูด แทน' });
          return;
        }
        const hit = data?.results?.depot;
        if (hit?.found && typeof hit.lat === 'number' && typeof hit.lng === 'number') {
          const updated: DepotConfig = {
            name: depotDraftName.trim() || 'คลังสินค้าหลัก',
            address: hit.formattedAddress || depotDraftAddress.trim(),
            lat: hit.lat,
            lng: hit.lng,
            isConfigured: true,
          };
          setDepot(updated);
          setDepotDraftAddress(updated.address);
          setDepotDraftLatLng(`${updated.lat.toFixed(6)}, ${updated.lng.toFixed(6)}`);
          localStorage.setItem(DEPOT_STORAGE_KEY, JSON.stringify(updated));
          setRoutesByTripId({});
          lastAutoRouteSigRef.current = '';
          setDepotStatusMsg({ type: 'ok', text: 'บันทึกพิกัดคลังสินค้าเรียบร้อยแล้ว' });
          setIsEditingDepot(false);
          return;
        }
        setDepotStatusMsg({
          type: 'err',
          text: 'ค้นหาที่อยู่ไม่พบ ลองใส่ชื่อสถานที่ให้ชัดเจนขึ้น หรือวางพิกัด Lat, Lng จาก Google Maps',
        });
        return;
      } catch {
        setDepotStatusMsg({ type: 'err', text: 'ไม่สามารถเชื่อมต่อระบบค้นหาพิกัดได้' });
        return;
      } finally {
        setIsGeocodingDepot(false);
      }
    }

    // Otherwise save directly from lat, lng coordinates
    if (coordMatch) {
      const lat = parseFloat(coordMatch[1]);
      const lng = parseFloat(coordMatch[2]);
      if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
        const updated: DepotConfig = {
          name: depotDraftName.trim() || 'คลังสินค้าหลัก',
          address: depotDraftAddress.trim() || `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
          lat,
          lng,
          isConfigured: true,
        };
        setDepot(updated);
        localStorage.setItem(DEPOT_STORAGE_KEY, JSON.stringify(updated));
        setRoutesByTripId({});
        lastAutoRouteSigRef.current = '';
        setDepotStatusMsg({ type: 'ok', text: 'บันทึกพิกัดคลังสินค้าเรียบร้อยแล้ว' });
        setIsEditingDepot(false);
        return;
      }
    }

    setDepotStatusMsg({
      type: 'err',
      text: 'กรุณาระบุที่อยู่คลังสินค้า หรือพิกัดรูปแบบ 13.7563, 100.5018',
    });
  };

  // Compute all visible routes in "all" mode on user demand
  const handleComputeAllVisibleRoutes = async () => {
    for (const trip of visibleTrips) {
      await computeRouteForTrip(trip.tripId, false);
    }
  };

  // Build polylines & marker points for the GoogleMap canvas
  const mapPolylines = useMemo(() => {
    return visibleTrips
      .map((trip) => {
        const computed = routesByTripId[trip.tripId];
        if (!computed || computed.encodedPolylines.length === 0) return null;
        return {
          id: trip.tripId,
          color: tripColorById[trip.tripId] || '#2563EB',
          encodedList: computed.encodedPolylines,
        };
      })
      .filter(Boolean) as Array<{ id: string; color: string; encodedList: string[] }>;
  }, [visibleTrips, routesByTripId, tripColorById]);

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

  const allVisiblePoints = useMemo(
    () => visibleMarkerItems.map((m) => ({ lat: m.geo.lat, lng: m.geo.lng })),
    [visibleMarkerItems]
  );

  // Active single-truck stops + navigation links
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
          `${idx + 1}. ${s.recipientNames[0] || 'ลูกค้า'} (${s.totalPacks} แพ็ค) — ${s.displayAddress}${s.hasMasked ? ' [พิกัดคร่าวๆ]' : ''}`
      ),
      '',
      'ลิงก์เปิดนำทาง Google Maps:',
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

  if (isLoadingMapsKey) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center space-y-2">
        <Loader2 className="w-7 h-7 text-blue-600 animate-spin mx-auto" />
        <p className="text-xs font-semibold text-slate-600">กำลังเชื่อมต่อ Google Maps...</p>
      </div>
    );
  }

  if (!mapsApiKey) {
    return (
      <div className="bg-white rounded-2xl border border-amber-200 p-6 text-center space-y-2">
        <AlertTriangle className="w-8 h-8 text-amber-500 mx-auto" />
        <h3 className="text-sm font-bold text-slate-900">ยังไม่ได้เปิดใช้งาน Google Maps API Key</h3>
        <p className="text-xs text-slate-600">
          กรุณาตรวจสอบค่า <code className="px-1.5 py-0.5 bg-slate-100 rounded">VITE_GOOGLE_MAPS_API_KEY</code> ในการตั้งค่าระบบแล้วรีโหลดหน้าเว็บ
        </p>
      </div>
    );
  }

  const activeMarkerForInfo = activeStopKey
    ? visibleMarkerItems.find((m) => m.markerKey === activeStopKey) || null
    : null;

  return (
    <div className="space-y-4">
      {/* =====================================================================
          1. TOP CONTROL BAR: Mode Toggle, Depot Location Bar, & Truck Selector
         ===================================================================== */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* View mode toggle: Single Truck vs All Trucks */}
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
                }}
                aria-label="เลือกรถที่ต้องการดูเส้นทาง"
                className="px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-800 focus:outline-none focus:border-blue-500 cursor-pointer"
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
              <button
                type="button"
                onClick={handleComputeAllVisibleRoutes}
                disabled={Object.values(computingTripIds).some(Boolean)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {Object.values(computingTripIds).some(Boolean) ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RouteIcon className="w-3.5 h-3.5" />
                )}
                <span>ลากเส้นถนนทุกคัน ({visibleTrips.length})</span>
              </button>
            )}
          </div>

          {/* Depot Summary + Edit Button */}
          <div className="flex items-center gap-2.5 flex-wrap">
            <div className="flex items-center gap-2 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5">
              <Warehouse className="w-3.5 h-3.5 text-slate-700 shrink-0" />
              <span className="font-bold text-slate-800 truncate max-w-[180px]">{depot.name}</span>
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
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <Warehouse className="w-4 h-4 text-blue-600" />
                <span>กำหนดจุดเริ่มต้น–จุดกลับรถ (คลังสินค้า / โรงงาน)</span>
              </div>
              <span className="text-[11px] text-slate-500">
                รถทุกคันจะคำนวณเส้นทางออกจากจุดนี้และวนกลับมาที่จุดนี้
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
                  placeholder="เช่น ซอยบางนา-ตราด 23 บางนา กรุงเทพ 10260"
                  className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  หรือวางพิกัด Lat, Lng จาก Google Maps
                </label>
                <input
                  type="text"
                  value={depotDraftLatLng}
                  onChange={(e) => setDepotDraftLatLng(e.target.value)}
                  placeholder="13.756300, 100.501800"
                  className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-xl font-mono tabular-nums focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[11px]">
                {depotStatusMsg && (
                  <span className={depotStatusMsg.type === 'ok' ? 'text-emerald-700 font-bold' : 'text-rose-700 font-bold'}>
                    {depotStatusMsg.text}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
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
                      <span className="text-blue-700 tabular-nums">· {formatDistanceKm(tripRoute.distanceMeters)}</span>
                    )}
                    {isHidden ? <EyeOff className="w-3 h-3 text-slate-400" /> : <Eye className="w-3 h-3 text-slate-400" />}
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

      {/* Progress / Error Status Strips */}
      {geocodingProgress.active && (
        <div className="bg-blue-50 border border-blue-200 rounded-xl px-4 py-2.5 flex items-center gap-2.5 text-xs text-blue-800 font-medium">
          <Loader2 className="w-4 h-4 animate-spin text-blue-600 shrink-0" />
          <span>
            กำลังแปลงที่อยู่ลูกค้าเป็นพิกัดบนแผนที่ ({geocodingProgress.done} / {geocodingProgress.total} จุด)...
            พิกัดที่แปลงแล้วจะถูกจำไว้เพื่อประหยัดโควตาในครั้งถัดไป
          </span>
        </div>
      )}

      {routeError && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-amber-900">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>{routeError}</span>
          </div>
          <button
            type="button"
            onClick={() => setRouteError(null)}
            className="text-amber-700 hover:text-amber-950 font-bold text-[11px] cursor-pointer"
          >
            ปิด
          </button>
        </div>
      )}

      {/* =====================================================================
          2. MAIN SPLIT WORKSPACE: INTERACTIVE MAP + STOP SEQUENCE SIDEBAR
         ===================================================================== */}
      <div
        className={`grid grid-cols-1 gap-4 ${
          mapMode === 'single' ? 'xl:grid-cols-[minmax(0,1fr)_410px]' : ''
        }`}
      >
        {/* LEFT: Google Map Canvas (explicit CSS height prevents CF2 collapse) */}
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
                  <div className="text-[11px] text-slate-500">
                    วนกลับคลังสินค้า · {activeTripStops.length} จุดส่ง ({activeTrip.orders.length} ออเดอร์ · {activeTrip.totalPacks} แพ็ค)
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

          <div className="w-full h-[520px] lg:h-[620px] relative">
            <APIProvider
              apiKey={mapsApiKey}
              language="th"
              region="TH"
              libraries={['marker', 'geometry']}
            >
              <GoogleMap
                mapId="DEMO_MAP_ID"
                internalUsageAttributionIds={[MAPS_ATTRIBUTION_ID]}
                defaultCenter={{ lat: depot.lat, lng: depot.lng }}
                defaultZoom={11}
                gestureHandling="greedy"
                mapTypeControl={false}
                streetViewControl={false}
                fullscreenControl={true}
                className="w-full h-full"
                onClick={() => {
                  setActiveStopKey(null);
                  setActiveDepotInfo(false);
                }}
              >
                <MapPolylinesAndBounds
                  depot={depot}
                  polylines={mapPolylines}
                  allVisiblePoints={allVisiblePoints}
                  focusPoint={focusPoint}
                />

                {/* Depot Warehouse Marker (Start & Return Point) */}
                <AdvancedMarker
                  position={{ lat: depot.lat, lng: depot.lng }}
                  zIndex={1000}
                  title={`คลังสินค้า: ${depot.name}`}
                  onClick={() => {
                    setActiveStopKey(null);
                    setActiveDepotInfo(true);
                  }}
                >
                  <div className="flex flex-col items-center -translate-y-1">
                    <div className="px-2.5 py-1 rounded-lg bg-slate-900 text-white text-[11px] font-bold shadow-md border-2 border-white flex items-center gap-1 whitespace-nowrap">
                      <Warehouse className="w-3 h-3 text-amber-400" />
                      <span>คลัง (เริ่ม/กลับ)</span>
                    </div>
                    <div className="w-2.5 h-2.5 bg-slate-900 rotate-45 -mt-1.5 border-r border-b border-white" />
                  </div>
                </AdvancedMarker>

                {activeDepotInfo && (
                  <InfoWindow
                    position={{ lat: depot.lat, lng: depot.lng }}
                    pixelOffset={[0, -34]}
                    onCloseClick={() => setActiveDepotInfo(false)}
                  >
                    <div className="text-xs text-slate-800 max-w-[240px] space-y-1 p-0.5">
                      <div className="font-bold text-slate-900 flex items-center gap-1.5">
                        <Warehouse className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                        <span>{depot.name}</span>
                      </div>
                      <p className="text-[11px] text-slate-600 leading-snug">{depot.address}</p>
                      <p className="text-[10px] text-slate-400 font-mono tabular-nums">
                        {depot.lat.toFixed(6)}, {depot.lng.toFixed(6)}
                      </p>
                    </div>
                  </InfoWindow>
                )}

                {/* Numbered Delivery Stop Markers */}
                {visibleMarkerItems.map((item) => {
                  const isSelected = activeStopKey === item.markerKey;
                  const isApprox = item.stop.hasMasked || item.geo.approximate;
                  return (
                    <AdvancedMarker
                      key={item.markerKey}
                      position={{ lat: item.geo.lat, lng: item.geo.lng }}
                      zIndex={isSelected ? 900 : 100 + item.stopNumber}
                      title={`จุดที่ ${item.stopNumber}: ${item.stop.recipientNames[0] || item.stop.postalCode}`}
                      onClick={() => {
                        setActiveDepotInfo(false);
                        setActiveStopKey(item.markerKey);
                      }}
                    >
                      <div
                        className={`flex items-center justify-center rounded-full text-white font-bold shadow-md transition-transform cursor-pointer tabular-nums ${
                          isSelected ? 'w-8 h-8 text-xs scale-115 ring-4 ring-white' : 'w-7 h-7 text-[11px]'
                        } ${isApprox ? 'border-2 border-dashed border-amber-300' : 'border-2 border-white'}`}
                        style={{ backgroundColor: item.color }}
                      >
                        {item.stopNumber}
                      </div>
                    </AdvancedMarker>
                  );
                })}

                {/* InfoWindow for Active Stop */}
                {activeMarkerForInfo && (
                  <InfoWindow
                    position={{ lat: activeMarkerForInfo.geo.lat, lng: activeMarkerForInfo.geo.lng }}
                    pixelOffset={[0, -18]}
                    onCloseClick={() => setActiveStopKey(null)}
                  >
                    <div className="text-xs text-slate-800 max-w-[270px] space-y-1.5 p-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-900">
                          จุดที่ {activeMarkerForInfo.stopNumber} · {getTripShortLabel(activeMarkerForInfo.trip)}
                        </span>
                        <span className="text-[11px] font-bold text-blue-700 tabular-nums shrink-0">
                          {activeMarkerForInfo.stop.totalPacks} แพ็ค
                        </span>
                      </div>
                      <div className="font-semibold text-slate-800">
                        {activeMarkerForInfo.stop.recipientNames.join(', ') || 'ไม่ระบุชื่อผู้รับ'}
                      </div>
                      <p className="text-[11px] text-slate-600 leading-snug">
                        {activeMarkerForInfo.stop.displayAddress}
                      </p>
                      <div className="text-[11px] text-slate-500">
                        ออเดอร์:{' '}
                        {activeMarkerForInfo.stop.orders.map((o) => o.orderNumber).join(', ')}
                      </div>
                      {(activeMarkerForInfo.stop.hasMasked || activeMarkerForInfo.geo.approximate) && (
                        <div className="text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-2 py-1">
                          พิกัดคร่าวๆ ระดับเขต/รหัสไปรษณีย์ (ยังไม่ปลดบัง **** หรือหาบ้านเลขที่ไม่พบ)
                        </div>
                      )}
                      {activeMarkerForInfo.stop.hasUrgentSla && (
                        <div className="text-[11px] font-bold text-rose-700">
                          ! มีออเดอร์ด่วน / ใกล้ครบกำหนด SLA
                        </div>
                      )}
                    </div>
                  </InfoWindow>
                )}
              </GoogleMap>
            </APIProvider>
          </div>
        </div>

        {/* RIGHT: Stop Sequence & Driver Navigation Sidebar (Single Truck Mode) */}
        {mapMode === 'single' && activeTrip && (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs flex flex-col max-h-[680px]">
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
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {optimizingTripId === activeTrip.tripId ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  <span>จัดลำดับเส้นทางอัตโนมัติ</span>
                </button>
                <button
                  type="button"
                  onClick={() => computeRouteForTrip(activeTrip.tripId, false)}
                  disabled={Boolean(computingTripIds[activeTrip.tripId])}
                  className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  title="คำนวณระยะทางและเวลาใหม่ตามลำดับปัจจุบัน"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${computingTripIds[activeTrip.tripId] ? 'animate-spin' : ''}`} />
                  <span>คำนวณใหม่</span>
                </button>
              </div>

              {activeTripStops.length > 25 && (
                <p className="text-[11px] text-amber-700">
                  * คันนี้มีเกิน 25 จุด ระบบจะแบ่งคำนวณเส้นทางต่อเนื่องให้ครบทุกจุด (การเรียงอัตโนมัติรองรับสูงสุด 25 จุดต่อคัน)
                </p>
              )}
            </div>

            {/* Scrollable Stop List */}
            <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
              {/* Origin: Depot */}
              <div
                onClick={() => {
                  setActiveStopKey(null);
                  setActiveDepotInfo(true);
                  setFocusPoint({ lat: depot.lat, lng: depot.lng, nonce: Date.now() });
                }}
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

                return (
                  <div
                    key={stop.stopKey}
                    onClick={() => {
                      if (geo) {
                        setActiveDepotInfo(false);
                        setActiveStopKey(markerKey);
                        setFocusPoint({ lat: geo.lat, lng: geo.lng, nonce: Date.now() });
                      }
                    }}
                    className={`px-3.5 py-2.5 transition-colors cursor-pointer ${
                      isSelected ? 'bg-blue-50/80' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      {/* Stop Sequence Number */}
                      <div
                        className={`w-6 h-6 rounded-full text-white text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5 tabular-nums ${
                          !geo ? 'bg-slate-300' : ''
                        }`}
                        style={geo ? { backgroundColor: tripColorById[activeTrip.tripId] || '#2563EB' } : undefined}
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
                              · จากจุดก่อน {formatDistanceKm(leg.distanceMeters)} ({formatDurationThai(leg.durationSeconds)})
                            </span>
                          )}
                          {stop.hasUrgentSla && (
                            <span className="text-rose-700 font-bold">· SLA ด่วน</span>
                          )}
                          {stop.hasCarryover && (
                            <span className="text-indigo-700 font-bold">· ยกยอด</span>
                          )}
                          {isApprox && (
                            <span className="text-amber-700 font-semibold">· พิกัดคร่าวๆ</span>
                          )}
                          {!geo && !geocodingProgress.active && (
                            <span className="text-rose-600 font-semibold">· หาพิกัดไม่พบ</span>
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
                onClick={() => {
                  setActiveStopKey(null);
                  setActiveDepotInfo(true);
                  setFocusPoint({ lat: depot.lat, lng: depot.lng, nonce: Date.now() });
                }}
                className="px-3.5 py-2.5 bg-slate-50/80 hover:bg-slate-100/70 cursor-pointer flex items-center gap-2.5"
              >
                <div className="w-6 h-6 rounded-lg bg-emerald-700 text-white flex items-center justify-center shrink-0">
                  <Warehouse className="w-3.5 h-3.5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-bold text-slate-900 truncate">จุดจบ: กลับ{depot.name}</div>
                  {activeTripRoute?.legs && activeTripRoute.legs.length > activeTripStops.length ? (
                    <div className="text-[11px] text-emerald-700 font-semibold tabular-nums">
                      ขากลับคลัง {formatDistanceKm(activeTripRoute.legs[activeTripRoute.legs.length - 1].distanceMeters)} (
                      {formatDurationThai(activeTripRoute.legs[activeTripRoute.legs.length - 1].durationSeconds)})
                    </div>
                  ) : (
                    <div className="text-[11px] text-slate-500">คำนวณเส้นทางวนกลับคลังสินค้า</div>
                  )}
                </div>
              </div>
            </div>

            {/* Driver Navigation Links Footer */}
            <div className="p-3.5 border-t border-slate-200 bg-slate-50/70 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-slate-700 flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-blue-600" />
                  <span>ส่งเส้นทางนำทางให้คนขับ</span>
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
                  รอแปลงพิกัดจุดส่งเพื่อสร้างลิงก์นำทาง Google Maps
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
