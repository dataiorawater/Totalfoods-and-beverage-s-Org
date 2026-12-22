import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Calendar,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Crosshair,
  ExternalLink,
  FileText,
  Layers,
  ListOrdered,
  Loader2,
  Map as MapIcon,
  MapPin,
  Maximize2,
  Navigation,
  Phone,
  RefreshCw,
  Route as RouteIcon,
  Sparkles,
  UserCheck,
  X,
} from 'lucide-react';
import {
  FleetVehicle,
  OnlineDeliveryPodRecord,
  OnlineDeliveryPodStatus,
  Order,
  OrderStatus,
  Product,
  RoleDefinition,
  SheetsConfig,
  StaffUser,
} from '../types';
import {
  fetchOnlineAddressPinsFromSheet,
  fetchAllDeliveryPlansFromSheet,
  fetchOnlineDeliveryPodsFromSheet,
  fetchOnlineTaxInvoicesFromSheet,
  loadLocalOnlineDeliveryPods,
  mergeOnlineDeliveryPods,
  resolveDomainSpreadsheetId,
  saveLocalOnlineDeliveryPods,
  updateOnlinePlanRowsInSheet,
  upsertOnlineAddressPinsToSheet,
} from '../services/googleSheets';
import { hasPermission } from '../services/permissions';
import {
  applyDeliveryPlanRealtimeDelta,
  applyPodRealtimeDelta,
  isSupabaseOnlineOpsPrimaryActive,
  subscribeOnlineOpsRealtime,
} from '../services/onlineOpsSupabaseService';
import {
  OnlineDeliveryStatus,
  OnlineGroupedOrder,
  OnlineOrderRawRow,
  groupOnlineOrdersByPostalCode,
  isSavedTruckPlanRow,
  isSalesMotocycleOrderNumber,
  loadSkuPackRules,
} from '../utils/onlineOrderCsv';
import {
  ShopeeTaxInvoiceRecord,
  loadLocalShopeeTaxInvoices,
  mergeShopeeTaxInvoices,
  normalizeShopeeOrderNumber,
} from '../utils/shopeeTaxInvoice';
import {
  computeOsrmRouteDirect,
  geocodeThaiAddressDirect,
  haversineMeters,
} from '../utils/freeMapsCore';
import { toTelHref } from '../utils/phoneUtils';
import {
  buildDriverProductSkuLookup,
  resolveDriverProductDisplayInfo,
} from '../utils/driverProductMatch';
import { DriverPodModal } from './DriverPodModal';
import {
  parseUrgentCancelMeta,
  stampDriverAckUrgentCancelSellerNote,
} from '../utils/urgentCancelUtils';
import {
  DriverReturnToWarehouseBanner,
  DriverUrgentCancelAlertModal,
} from './DriverUrgentCancelOverlay';
import {
  formatDistanceKm as formatSharedDistanceKm,
  formatDurationThai,
  getTodayBangkokIso,
  loadMapTileStyle,
  normalizeMatchToken,
} from '../utils/commonHelpers';

interface DriverDeliveryMapViewProps {
  currentUser: StaffUser;
  roleList: RoleDefinition[];
  fleetVehicles: FleetVehicle[];
  products?: Product[];
  orders?: Order[];
  sheetsConfig: SheetsConfig;
  sheetsConnected: boolean;
  onSalesOrderStatusSynced?: (orderNumber: string, newStatus: OrderStatus) => void;
  onShowToast?: (type: 'success' | 'error' | 'info', title: string, message?: string) => void;
}

type MapTileStyle = 'carto_light' | 'osm' | 'satellite';
type MapStopFilter = 'pending' | 'all';

interface CachedGeocodeEntry {
  lat: number;
  lng: number;
  formattedAddress: string;
  approximate: boolean;
  manualPin?: boolean;
  updatedAt: number;
}

interface DepotPoint {
  name: string;
  lat: number;
  lng: number;
}

const GEOCODE_CACHE_STORAGE_KEY = 'iora_online_osm_geocode_cache_v3';
const DRIVER_MAP_SEQ_STORAGE_KEY = 'iora_driver_map_seq_v1';
const DRIVER_TILE_STYLE_KEY = 'iora_driver_map_tile_style_v2';
const DEPOT_PIN_SHEET_KEY = '__DEPOT_PIN__';

const DEFAULT_DEPOT: DepotPoint = {
  name: 'คลังสินค้า โทเทิล ฟู้ดส์ฯ',
  lat: 13.6319965,
  lng: 100.6026683,
};

const TILE_LAYERS: Record<
  MapTileStyle,
  { label: string; shortLabel: string; url: string; attribution: string; maxZoom: number }
> = {
  carto_light: {
    label: 'แผนที่โทนสว่าง',
    shortLabel: 'สว่าง',
    url: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
    attribution: '&copy; OpenStreetMap &copy; CARTO',
    maxZoom: 19,
  },
  osm: {
    label: 'แผนที่ถนน (OSM)',
    shortLabel: 'ถนน',
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; OpenStreetMap',
    maxZoom: 19,
  },
  satellite: {
    label: 'ภาพถ่ายดาวเทียม',
    shortLabel: 'ดาวเทียม',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: '&copy; Esri World Imagery',
    maxZoom: 19,
  },
};

function formatThaiShortDate(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split('-').map(Number);
  const months = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  return `${d} ${months[(m - 1) % 12]} ${y + 543}`;
}

/**
 * Matches OnlineRouteMapView's exact query builder so shared OnlineAddressPins
 * hit 100% instantly without re-geocoding on mobile.
 */
function buildAddressQueryForOrder(ord: OnlineGroupedOrder): string {
  const cleanAddr = (ord.address || '').replace(/\*+/g, '').replace(/\s+/g, ' ').trim();
  const city = (ord.city || '').trim();
  const zip = (ord.postalCode || '').trim();

  if (ord.isMasked || cleanAddr.length < 6) {
    return [city, zip].filter(Boolean).join(' ');
  }

  const parts: string[] = [cleanAddr];
  if (city && !cleanAddr.includes(city)) parts.push(city);
  if (zip && !cleanAddr.includes(zip)) parts.push(zip);
  return parts.join(' ');
}

function loadGeocodeCache(): Record<string, CachedGeocodeEntry> {
  try {
    const raw = localStorage.getItem(GEOCODE_CACHE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveGeocodeCache(cache: Record<string, CachedGeocodeEntry>) {
  try {
    const entries = Object.entries(cache);
    const trimmed =
      entries.length > 900
        ? Object.fromEntries(
            entries.sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0)).slice(0, 900)
          )
        : cache;
    localStorage.setItem(GEOCODE_CACHE_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore quota errors
  }
}

function loadSavedSequences(): Record<string, string[]> {
  try {
    const raw = localStorage.getItem(DRIVER_MAP_SEQ_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveSequences(seqMap: Record<string, string[]>) {
  try {
    localStorage.setItem(DRIVER_MAP_SEQ_STORAGE_KEY, JSON.stringify(seqMap));
  } catch {
    // ignore
  }
}

const formatDistanceKm = (meters: number): string =>
  formatSharedDistanceKm(meters, { showMetersUnderKm: true });

function buildGoogleMapsBatchLinks(
  origin: { lat: number; lng: number } | null,
  stops: Array<{ lat: number; lng: number; seq: number }>
): Array<{ title: string; rangeLabel: string; url: string }> {
  if (stops.length === 0) return [];
  const MAX_PER_LINK = 9;
  const segments: Array<{ title: string; rangeLabel: string; url: string }> = [];
  let startIdx = 0;
  let segNum = 1;

  while (startIdx < stops.length) {
    const chunk = stops.slice(startIdx, startIdx + MAX_PER_LINK);
    const dest = chunk[chunk.length - 1];
    const waypoints = chunk.slice(0, -1);

    const url = new URL('https://www.google.com/maps/dir/');
    url.searchParams.set('api', '1');
    if (startIdx === 0 && origin) {
      url.searchParams.set('origin', `${origin.lat.toFixed(6)},${origin.lng.toFixed(6)}`);
    } else if (startIdx > 0) {
      const prevStop = stops[startIdx - 1];
      url.searchParams.set('origin', `${prevStop.lat.toFixed(6)},${prevStop.lng.toFixed(6)}`);
    }
    url.searchParams.set('destination', `${dest.lat.toFixed(6)},${dest.lng.toFixed(6)}`);
    if (waypoints.length > 0) {
      url.searchParams.set(
        'waypoints',
        waypoints.map((w) => `${w.lat.toFixed(6)},${w.lng.toFixed(6)}`).join('|')
      );
    }
    url.searchParams.set('travelmode', 'driving');

    const firstSeq = chunk[0].seq;
    const lastSeq = dest.seq;
    const rangeLabel = firstSeq === lastSeq ? `จุดที่ ${firstSeq}` : `จุดที่ ${firstSeq}–${lastSeq}`;
    segments.push({
      title:
        stops.length <= MAX_PER_LINK
          ? `นำทางทั้งหมด (${rangeLabel})`
          : `ชุดที่ ${segNum} (${rangeLabel})`,
      rangeLabel,
      url: url.toString(),
    });

    startIdx += MAX_PER_LINK;
    segNum++;
  }

  return segments;
}

function getStopStatusStyle(status: OnlineDeliveryStatus) {
  switch (status) {
    case 'completed':
      return {
        label: 'จัดส่งสำเร็จ',
        color: '#059669',
        dotClass: 'bg-emerald-500',
        textClass: 'text-emerald-700',
      };
    case 'deferred':
      return {
        label: 'เลื่อนส่ง',
        color: '#D97706',
        dotClass: 'bg-amber-500',
        textClass: 'text-amber-700',
      };
    case 'cancelled':
      return {
        label: 'ยกเลิก / ตีกลับ',
        color: '#E11D48',
        dotClass: 'bg-rose-500',
        textClass: 'text-rose-700',
      };
    default:
      return {
        label: 'รอจัดส่ง',
        color: '#2563EB',
        dotClass: 'bg-blue-600',
        textClass: 'text-blue-700',
      };
  }
}

export const DriverDeliveryMapView: React.FC<DriverDeliveryMapViewProps> = ({
  currentUser,
  roleList,
  fleetVehicles,
  products = [],
  orders = [],
  sheetsConfig,
  sheetsConnected,
  onSalesOrderStatusSynced,
  onShowToast,
}) => {
  const productSkuLookup = useMemo(() => buildDriverProductSkuLookup(products), [products]);
  const resolveProductName = useCallback(
    (sku?: string, fallbackProductName?: string) =>
      resolveDriverProductDisplayInfo(sku, fallbackProductName, productSkuLookup),
    [productSkuLookup]
  );

  const canViewAllDrivers = useMemo(
    () => hasPermission(currentUser, 'driver_jobs:view_all', roleList),
    [currentUser, roleList]
  );
  const canSubmitPod = useMemo(
    () => hasPermission(currentUser, 'driver_jobs:submit', roleList),
    [currentUser, roleList]
  );

  // Core data state
  const [selectedDate, setSelectedDate] = useState<string>(getTodayBangkokIso);
  const [allPlanRows, setAllPlanRows] = useState<OnlineOrderRawRow[]>([]);
  const [podRecords, setPodRecords] = useState<OnlineDeliveryPodRecord[]>(() =>
    loadLocalOnlineDeliveryPods()
  );
  const [taxInvoiceMap, setTaxInvoiceMap] = useState<Map<string, ShopeeTaxInvoiceRecord>>(() => {
    const map = new Map<string, ShopeeTaxInvoiceRecord>();
    loadLocalShopeeTaxInvoices().forEach((rec) => {
      const k = normalizeShopeeOrderNumber(rec.orderNumber);
      if (k) map.set(k, rec);
    });
    return map;
  });

  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Map controls state
  const [adminDriverFilter, setAdminDriverFilter] = useState<string>('__all__');
  const [stopFilter, setStopFilter] = useState<MapStopFilter>('pending');
  const [tileStyle, setTileStyle] = useState<MapTileStyle>(() =>
    loadMapTileStyle(DRIVER_TILE_STYLE_KEY)
  );
  const [depot, setDepot] = useState<DepotPoint>(DEFAULT_DEPOT);
  const [geocodeCache, setGeocodeCache] = useState<Record<string, CachedGeocodeEntry>>(loadGeocodeCache);
  const [sheetsPinsLoaded, setSheetsPinsLoaded] = useState<boolean>(!sheetsConnected);
  const [geocodingProgress, setGeocodingProgress] = useState<{
    active: boolean;
    done: number;
    total: number;
  }>({ active: false, done: 0, total: 0 });

  // Custom sequence & OSRM route state
  const [savedSequences, setSavedSequences] = useState<Record<string, string[]>>(loadSavedSequences);
  const [routePolyline, setRoutePolyline] = useState<Array<[number, number]>>([]);
  const [routeMeta, setRouteMeta] = useState<{
    distanceMeters: number;
    durationSeconds: number;
    isFallback: boolean;
  } | null>(null);
  const [isOptimizing, setIsOptimizing] = useState<boolean>(false);

  // Live Driver GPS
  const [driverGps, setDriverGps] = useState<{ lat: number; lng: number; accuracy?: number } | null>(
    null
  );
  const [isLocatingGps, setIsLocatingGps] = useState<boolean>(false);

  // Selection, Mobile Bottom Sheet, Modals
  const [activeOrderKey, setActiveOrderKey] = useState<string | null>(null);
  const [isStopCardVisible, setIsStopCardVisible] = useState<boolean>(true);
  const [isSequenceDrawerOpen, setIsSequenceDrawerOpen] = useState<boolean>(false);
  const [podModalOrder, setPodModalOrder] = useState<OnlineGroupedOrder | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  // Leaflet imperative refs
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const overlayLayerRef = useRef<L.LayerGroup | null>(null);
  const geocodeInFlightRef = useRef<Record<string, boolean>>({});
  const failedGeocodeKeysRef = useRef<Record<string, boolean>>({});
  type PendingSheetPin = {
    addressKey: string;
    lat: number;
    lng: number;
    formattedAddress: string;
    approximate: boolean;
  };
  const pendingSheetPinsRef = useRef<Map<string, PendingSheetPin>>(
    new Map<string, PendingSheetPin>()
  );
  const sheetSyncTimerRef = useRef<number | null>(null);
  const isMountedRef = useRef<boolean>(true);
  const lastFittedSigRef = useRef<string>('');

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (sheetSyncTimerRef.current) window.clearTimeout(sheetSyncTimerRef.current);
    };
  }, []);

  // Driver identity matching (same strict isolation rules as DriverOnlineDeliveryView)
  const driverIdentity = useMemo(() => {
    const nameTok = normalizeMatchToken(currentUser.name);
    const usernameTok = normalizeMatchToken(currentUser.username);
    const matchedVehicles = fleetVehicles.filter((v) => {
      const vDriver = normalizeMatchToken(v.driverName);
      if (!vDriver) return false;
      return (
        (nameTok && (vDriver === nameTok || vDriver.includes(nameTok) || nameTok.includes(vDriver))) ||
        (usernameTok && (vDriver === usernameTok || vDriver.includes(usernameTok)))
      );
    });
    const tokens = new Set<string>();
    if (nameTok) tokens.add(nameTok);
    if (usernameTok) tokens.add(usernameTok);
    matchedVehicles.forEach((v) => {
      if (v.plateNumber) tokens.add(normalizeMatchToken(v.plateNumber));
      if (v.driverName) tokens.add(normalizeMatchToken(v.driverName));
    });
    return {
      tokens: Array.from(tokens),
      primaryPlate: matchedVehicles[0]?.plateNumber || '',
    };
  }, [currentUser.name, currentUser.username, fleetVehicles]);

  const matchesCurrentDriver = useCallback(
    (assignedDriverRaw?: string): boolean => {
      const assigned = normalizeMatchToken(assignedDriverRaw);
      if (!assigned) return false;
      for (const tok of driverIdentity.tokens) {
        if (!tok) continue;
        if (assigned === tok) return true;
        if (tok.length >= 3 && (assigned.includes(tok) || tok.includes(assigned))) return true;
      }
      return false;
    },
    [driverIdentity.tokens]
  );

  const onlineOpsSpreadsheetId = useMemo(
    () => resolveDomainSpreadsheetId(sheetsConfig, 'onlineOps'),
    [sheetsConfig]
  );

  const pinsLoadedRef = useRef<boolean>(false);
  const [supabaseRealtimeActive, setSupabaseRealtimeActive] = useState<boolean>(false);
  const pendingRealtimeRefreshRef = useRef<boolean>(false);
  const pendingPinsRefreshRef = useRef<boolean>(false);

  // Load plan, PODs, tax invoices, AND shared OnlineAddressPins (2A)
  const loadAllData = useCallback(
    async (silent = false, options?: { includePins?: boolean }) => {
      const useSupabase = await isSupabaseOnlineOpsPrimaryActive();
      if (useSupabase) setSupabaseRealtimeActive(true);
      if (!onlineOpsSpreadsheetId && !useSupabase) {
        setLoadError('ยังไม่ได้เชื่อมต่อฐานข้อมูลจัดส่งออนไลน์');
        setSheetsPinsLoaded(true);
        return;
      }
      if (!silent) setIsLoading(true);
      setLoadError(null);
      try {
        const shouldFetchPins = !silent || !pinsLoadedRef.current || Boolean(options?.includePins);
        const [planRows, remotePods, remoteTax, sheetPins] = await Promise.all([
          fetchAllDeliveryPlansFromSheet(onlineOpsSpreadsheetId),
          fetchOnlineDeliveryPodsFromSheet(onlineOpsSpreadsheetId).catch(() => []),
          fetchOnlineTaxInvoicesFromSheet(onlineOpsSpreadsheetId).catch(() => []),
          shouldFetchPins
            ? fetchOnlineAddressPinsFromSheet(onlineOpsSpreadsheetId).catch(() => [])
            : Promise.resolve([]),
        ]);

        if (!isMountedRef.current) return;
        if (shouldFetchPins) {
          pinsLoadedRef.current = true;
        }

        setAllPlanRows(planRows);

        const mergedPods = mergeOnlineDeliveryPods(remotePods, loadLocalOnlineDeliveryPods());
        setPodRecords(mergedPods);
        saveLocalOnlineDeliveryPods(mergedPods);

        if (remoteTax.length > 0) {
          setTaxInvoiceMap((prev) => {
            const merged = mergeShopeeTaxInvoices(Array.from(prev.values()), remoteTax);
            const next = new Map<string, ShopeeTaxInvoiceRecord>();
            merged.forEach((r) => {
              const k = normalizeShopeeOrderNumber(r.orderNumber);
              if (k) next.set(k, r);
            });
            return next;
          });
        }

        // Hydrate shared OnlineAddressPins into geocodeCache BEFORE background geocoding
        if (sheetPins.length > 0) {
          const now = Date.now();
          const sheetUpdates: Record<string, CachedGeocodeEntry> = {};
          for (const pin of sheetPins) {
            if (pin.addressKey === DEPOT_PIN_SHEET_KEY) {
              if (Number.isFinite(pin.lat) && Number.isFinite(pin.lng)) {
                setDepot({
                  name: pin.formattedAddress || DEFAULT_DEPOT.name,
                  lat: pin.lat,
                  lng: pin.lng,
                });
              }
              continue;
            }
            if (pin.addressKey && Number.isFinite(pin.lat) && Number.isFinite(pin.lng)) {
              sheetUpdates[pin.addressKey] = {
                lat: pin.lat,
                lng: pin.lng,
                formattedAddress: pin.formattedAddress || pin.addressKey,
                approximate: Boolean(pin.approximate),
                manualPin: Boolean(pin.manualPin),
                updatedAt: now,
              };
            }
          }
          if (Object.keys(sheetUpdates).length > 0) {
            setGeocodeCache((prev) => {
              const merged = { ...prev, ...sheetUpdates };
              saveGeocodeCache(merged);
              return merged;
            });
          }
        }
        setSheetsPinsLoaded(true);

        // Auto-select latest date that has saved truck-plan stops if today is empty
        const todayIso = getTodayBangkokIso();
        const savedPlanRowsOnly = planRows.filter((r) => isSavedTruckPlanRow(r));
        setSelectedDate((prevDate) => {
          if (savedPlanRowsOnly.some((r) => r.planDate === prevDate)) return prevDate;
          const driverScoped = canViewAllDrivers
            ? savedPlanRowsOnly
            : savedPlanRowsOnly.filter((r) => matchesCurrentDriver(r.assignedDriver));
          const dates = Array.from(
            new Set(driverScoped.map((r) => r.planDate).filter((d): d is string => Boolean(d)))
          ).sort((a, b) => b.localeCompare(a));
          if (dates.includes(todayIso)) return todayIso;
          return dates[0] || prevDate;
        });
      } catch (err: any) {
        if (isMountedRef.current) {
          setLoadError(err?.message || 'โหลดข้อมูลแผนที่จัดส่งไม่สำเร็จ');
          setSheetsPinsLoaded(true);
        }
      } finally {
        if (!silent && isMountedRef.current) setIsLoading(false);
      }
    },
    [onlineOpsSpreadsheetId, canViewAllDrivers, matchesCurrentDriver]
  );

  useEffect(() => {
    loadAllData(false);
  }, [loadAllData]);

  // Smart Auto-Sync: when Supabase Realtime is active, rely on row-level Realtime delta patches (zero periodic full-table polling;
  // only reconcile on tab return if >30 min stale). Keep 12s fallback polling strictly for Google Sheets mode.
  const lastAutoSyncTsRef = useRef<number>(Date.now());
  useEffect(() => {
    if (!onlineOpsSpreadsheetId && !supabaseRealtimeActive) return;

    if (supabaseRealtimeActive) {
      const STALE_RECONCILE_GAP_MS = 30 * 60_000;
      const onVisibilityChange = () => {
        if (document.visibilityState !== 'visible') return;
        const now = Date.now();
        if (now - lastAutoSyncTsRef.current >= STALE_RECONCILE_GAP_MS) {
          lastAutoSyncTsRef.current = now;
          void loadAllData(true, { includePins: false });
        }
      };
      document.addEventListener('visibilitychange', onVisibilityChange);
      return () => {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      };
    }

    const pollIntervalMs = 12_000;
    const pollMinGapMs = 10_000;
    const focusMinGapMs = 4_000;

    const triggerSilentSync = (minGapMs = focusMinGapMs, forceNow = false) => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (!forceNow && now - lastAutoSyncTsRef.current < minGapMs) return;
      const includePins = pendingPinsRefreshRef.current;
      pendingRealtimeRefreshRef.current = false;
      pendingPinsRefreshRef.current = false;
      lastAutoSyncTsRef.current = now;
      void loadAllData(true, { includePins });
    };

    const intervalId = window.setInterval(() => triggerSilentSync(pollMinGapMs), pollIntervalMs);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        triggerSilentSync(focusMinGapMs, pendingRealtimeRefreshRef.current);
      }
    };
    const onWindowFocus = () => {
      triggerSilentSync(focusMinGapMs, pendingRealtimeRefreshRef.current);
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('focus', onWindowFocus);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('focus', onWindowFocus);
    };
  }, [onlineOpsSpreadsheetId, supabaseRealtimeActive, loadAllData]);

  // Realtime cross-device delta updates from Supabase (plan, POD, address pins, tax invoices) — zero full-table refetch!
  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | null = null;
    let planFlushTimer: number | null = null;
    const pendingPlanDeltas: Array<{
      table: 'online_delivery_plan' | 'sales_delivery_plan';
      type: 'INSERT' | 'UPDATE' | 'DELETE';
      record?: OnlineOrderRawRow;
      deletedId?: number;
    }> = [];

    const flushPlanDeltas = () => {
      planFlushTimer = null;
      if (!active || pendingPlanDeltas.length === 0) return;
      const batch = pendingPlanDeltas.splice(0, pendingPlanDeltas.length);
      lastAutoSyncTsRef.current = Date.now();
      setAllPlanRows((prev) => {
        let next = prev;
        for (const item of batch) {
          next = applyDeliveryPlanRealtimeDelta(
            next,
            item.table,
            item.type,
            item.record,
            item.deletedId
          );
        }
        return next;
      });
    };

    void isSupabaseOnlineOpsPrimaryActive().then((isPrimary) => {
      if (!active || !isPrimary) return;
      setSupabaseRealtimeActive(true);
      unsubscribe = subscribeOnlineOpsRealtime({
        onDeliveryPlanEvent: (table, type, record, deletedId) => {
          if (!active) return;
          pendingPlanDeltas.push({ table, type, record, deletedId });
          if (planFlushTimer === null) {
            planFlushTimer = window.setTimeout(flushPlanDeltas, 200);
          }
        },
        onPodEvent: (type, record, deletedId) => {
          if (!active) return;
          lastAutoSyncTsRef.current = Date.now();
          setPodRecords((prev) => {
            const next = applyPodRealtimeDelta(prev, type, record, deletedId);
            saveLocalOnlineDeliveryPods(next);
            return next;
          });
        },
        onTaxInvoiceEvent: (type, record, deletedOrder) => {
          if (!active) return;
          setTaxInvoiceMap((prev) => {
            const next = new Map(prev);
            if (type === 'DELETE' && deletedOrder) {
              next.delete(normalizeShopeeOrderNumber(deletedOrder));
              return next;
            }
            if (record && record.orderNumber) {
              const key = normalizeShopeeOrderNumber(record.orderNumber);
              if (key) next.set(key, record);
            }
            return next;
          });
        },
        onAddressPinEvent: (type, pin, deletedKey) => {
          if (!active) return;
          if (type === 'DELETE' && deletedKey) {
            setGeocodeCache((prev) => {
              if (!prev[deletedKey]) return prev;
              const next = { ...prev };
              delete next[deletedKey];
              saveGeocodeCache(next);
              return next;
            });
            return;
          }
          if (!pin || !pin.addressKey || !Number.isFinite(pin.lat) || !Number.isFinite(pin.lng)) return;
          if (pin.addressKey === DEPOT_PIN_SHEET_KEY) {
            setDepot({
              name: pin.formattedAddress || DEFAULT_DEPOT.name,
              lat: pin.lat,
              lng: pin.lng,
            });
            return;
          }
          setGeocodeCache((prev) => {
            const next = {
              ...prev,
              [pin.addressKey]: {
                lat: pin.lat,
                lng: pin.lng,
                formattedAddress: pin.formattedAddress || pin.addressKey,
                approximate: Boolean(pin.approximate),
                manualPin: Boolean(pin.manualPin),
                updatedAt: Date.now(),
              },
            };
            saveGeocodeCache(next);
            return next;
          });
        },
      });
    });

    return () => {
      active = false;
      if (planFlushTimer !== null) window.clearTimeout(planFlushTimer);
      if (unsubscribe) unsubscribe();
    };
  }, []);

  // Capture driver live GPS once gently on mount (non-blocking)
  const locateDriverGps = useCallback(
    (panToDriver = false) => {
      if (typeof navigator === 'undefined' || !navigator.geolocation) {
        if (panToDriver) onShowToast?.('info', 'อุปกรณ์ไม่รองรับ GPS');
        return;
      }
      setIsLocatingGps(true);
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (!isMountedRef.current) return;
          const next = {
            lat: Number(pos.coords.latitude.toFixed(6)),
            lng: Number(pos.coords.longitude.toFixed(6)),
            accuracy: Math.round(pos.coords.accuracy || 0),
          };
          setDriverGps(next);
          setIsLocatingGps(false);
          if (panToDriver && mapInstanceRef.current) {
            mapInstanceRef.current.flyTo([next.lat, next.lng], 15, { duration: 0.6 });
          }
        },
        () => {
          if (!isMountedRef.current) return;
          setIsLocatingGps(false);
          if (panToDriver) {
            onShowToast?.(
              'info',
              'ไม่สามารถดึงตำแหน่ง GPS ได้',
              'กรุณาเปิดสิทธิ์ตำแหน่ง (Location) ในเบราว์เซอร์มือถือ'
            );
          }
        },
        { enableHighAccuracy: true, timeout: 9000, maximumAge: 25000 }
      );
    },
    [onShowToast]
  );

  useEffect(() => {
    locateDriverGps(false);
  }, [locateDriverGps]);

  // Scoped rows & driver switcher options (ONLY saved truck plan rows)
  const dateRows = useMemo(
    () =>
      allPlanRows.filter(
        (r) => r.planDate === selectedDate && isSavedTruckPlanRow(r)
      ),
    [allPlanRows, selectedDate]
  );

  const dateDriverOptions = useMemo(() => {
    const map = new Map<string, number>();
    const seen = new Set<string>();
    for (const r of dateRows) {
      const drv = String(r.assignedDriver || '').trim();
      if (!drv) continue;
      const key = `${drv}::${String(r.orderNumber || '').toUpperCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      map.set(drv, (map.get(drv) || 0) + 1);
    }
    return Array.from(map.entries())
      .map(([name, stopCount]) => ({ name, stopCount }))
      .sort((a, b) => a.name.localeCompare(b.name, 'th'));
  }, [dateRows]);

  // Default admin filter to first driver on that date so route sequence makes sense immediately
  useEffect(() => {
    if (!canViewAllDrivers) return;
    if (
      adminDriverFilter !== '__all__' &&
      !dateDriverOptions.some((d) => d.name === adminDriverFilter)
    ) {
      setAdminDriverFilter(dateDriverOptions[0]?.name || '__all__');
    } else if (adminDriverFilter === '__all__' && dateDriverOptions.length === 1) {
      setAdminDriverFilter(dateDriverOptions[0].name);
    }
  }, [canViewAllDrivers, dateDriverOptions, adminDriverFilter]);

  const scopedDateRows = useMemo(() => {
    if (!canViewAllDrivers) {
      return dateRows.filter((r) => matchesCurrentDriver(r.assignedDriver));
    }
    if (adminDriverFilter === '__all__') {
      return dateRows.filter((r) => Boolean(String(r.assignedDriver || '').trim()));
    }
    return dateRows.filter((r) => String(r.assignedDriver || '').trim() === adminDriverFilter);
  }, [dateRows, canViewAllDrivers, matchesCurrentDriver, adminDriverFilter]);

  // POD map for selectedDate
  const podByOrderKey = useMemo(() => {
    const map = new Map<string, OnlineDeliveryPodRecord>();
    for (const p of podRecords) {
      if (p.planDate && p.planDate !== selectedDate) continue;
      const k = String(p.orderNumber || '').trim().toUpperCase();
      if (k && !map.has(k)) map.set(k, p);
    }
    return map;
  }, [podRecords, selectedDate]);

  const getEffectiveStatus = useCallback(
    (ord: OnlineGroupedOrder): OnlineDeliveryStatus => {
      const pod = podByOrderKey.get(ord.orderNumber.trim().toUpperCase());
      if (pod?.status === 'completed') return 'completed';
      if (ord.deliveryStatus === 'cancelled') return 'cancelled';
      if (pod) return pod.status;
      return ord.deliveryStatus || 'pending';
    },
    [podByOrderKey]
  );

  // Build grouped orders + apply saved custom sequence
  const seqScopeKey = useMemo(() => {
    const scope = canViewAllDrivers ? adminDriverFilter : currentUser.id;
    return `${selectedDate}::${scope}`;
  }, [selectedDate, canViewAllDrivers, adminDriverFilter, currentUser.id]);

  const orderedStops = useMemo(() => {
    const skuRules = loadSkuPackRules();
    const { groupedOrders } = groupOnlineOrdersByPostalCode(scopedDateRows, {
      planDateIso: selectedDate,
      skuRules,
    });

    const baseSorted = [...groupedOrders].sort((a, b) => {
      const zipCmp = (a.postalCode || '').localeCompare(b.postalCode || '');
      if (zipCmp !== 0) return zipCmp;
      const slaCmp = (a.sla?.priorityRank ?? 3) - (b.sla?.priorityRank ?? 3);
      if (slaCmp !== 0) return slaCmp;
      return a.orderNumber.localeCompare(b.orderNumber);
    });

    const customSeq = savedSequences[seqScopeKey];
    if (!Array.isArray(customSeq) || customSeq.length === 0) {
      return baseSorted;
    }

    const byKey = new Map<string, OnlineGroupedOrder>();
    baseSorted.forEach((o) => byKey.set(o.orderGroupKey, o));
    const ordered: OnlineGroupedOrder[] = [];
    const seen = new Set<string>();
    for (const key of customSeq) {
      const hit = byKey.get(key);
      if (hit && !seen.has(key)) {
        ordered.push(hit);
        seen.add(key);
      }
    }
    for (const o of baseSorted) {
      if (!seen.has(o.orderGroupKey)) ordered.push(o);
    }
    return ordered;
  }, [scopedDateRows, selectedDate, savedSequences, seqScopeKey]);

  // Filter stops for display (pending vs all) while preserving stable sequence numbers
  const decoratedStops = useMemo(() => {
    return orderedStops.map((ord, idx) => {
      const status = getEffectiveStatus(ord);
      const addressQuery = buildAddressQueryForOrder(ord);
      const geo = geocodeCache[addressQuery] || null;
      const pod = podByOrderKey.get(ord.orderNumber.trim().toUpperCase());
      const distFromDriverMeters =
        driverGps && geo ? haversineMeters(driverGps, { lat: geo.lat, lng: geo.lng }) : null;
      return {
        order: ord,
        seq: idx + 1,
        status,
        addressQuery,
        geo,
        pod,
        distFromDriverMeters,
      };
    });
  }, [orderedStops, getEffectiveStatus, geocodeCache, podByOrderKey, driverGps]);

  const cancelledStops = useMemo(
    () => decoratedStops.filter((s) => s.status === 'cancelled').map((s) => s.order),
    [decoratedStops]
  );

  const unacknowledgedUrgentCancels = useMemo(
    () =>
      cancelledStops.filter((ord) => {
        const meta = parseUrgentCancelMeta(ord.sellerNote, 'cancelled');
        return meta.needsDriverAlert;
      }),
    [cancelledStops]
  );

  const [isAcknowledgingCancel, setIsAcknowledgingCancel] = useState(false);
  const [manualAckModalOrders, setManualAckModalOrders] = useState<OnlineGroupedOrder[] | null>(
    null
  );

  const shouldAutoShowUrgentModal =
    unacknowledgedUrgentCancels.length > 0 &&
    (!canViewAllDrivers || adminDriverFilter !== '__all__');

  const activeUrgentModalOrders = useMemo(() => {
    if (manualAckModalOrders && manualAckModalOrders.length > 0) {
      return manualAckModalOrders;
    }
    return shouldAutoShowUrgentModal ? unacknowledgedUrgentCancels : [];
  }, [manualAckModalOrders, shouldAutoShowUrgentModal, unacknowledgedUrgentCancels]);

  // Close open POD modal immediately if that order gets urgently cancelled while map is open
  useEffect(() => {
    if (!podModalOrder) return;
    if (cancelledStops.some((c) => c.orderGroupKey === podModalOrder.orderGroupKey)) {
      setPodModalOrder(null);
    }
  }, [podModalOrder, cancelledStops]);

  const handleAcknowledgeUrgentCancels = useCallback(
    async (ordersToAck: OnlineGroupedOrder[]) => {
      if (ordersToAck.length === 0) return;
      const spreadsheetId = onlineOpsSpreadsheetId;
      const ackBy = currentUser.fullName || currentUser.name || currentUser.username || 'คนขับ';
      const ackIso = new Date().toISOString();
      const targetOrderNumbers = new Set(
        ordersToAck.map((o) => String(o.orderNumber || '').trim().toUpperCase())
      );
      const targetGroupKeys = new Set(ordersToAck.map((o) => o.orderGroupKey));

      const matchesTarget = (r: OnlineOrderRawRow) => {
        if (r.planDate !== selectedDate) return false;
        if (r.orderGroupKey && targetGroupKeys.has(r.orderGroupKey)) return true;
        return targetOrderNumbers.has(String(r.orderNumber || '').trim().toUpperCase());
      };

      const rowsToUpdate = allPlanRows.filter(matchesTarget).map((r) => ({
        ...r,
        deliveryStatus: 'cancelled' as OnlineDeliveryStatus,
        sellerNote: stampDriverAckUrgentCancelSellerNote(r.sellerNote, {
          acknowledgedBy: ackBy,
          acknowledgedAt: ackIso,
          routeLabel: r.assignedRoute,
          driverLabel: r.assignedDriver,
        }),
      }));

      setIsAcknowledgingCancel(true);
      try {
        setAllPlanRows((prev) =>
          prev.map((r) => {
            if (!matchesTarget(r)) return r;
            return {
              ...r,
              deliveryStatus: 'cancelled' as OnlineDeliveryStatus,
              sellerNote: stampDriverAckUrgentCancelSellerNote(r.sellerNote, {
                acknowledgedBy: ackBy,
                acknowledgedAt: ackIso,
                routeLabel: r.assignedRoute,
                driverLabel: r.assignedDriver,
              }),
            };
          })
        );

        if (spreadsheetId && rowsToUpdate.length > 0) {
          await updateOnlinePlanRowsInSheet(spreadsheetId, rowsToUpdate);
        }

        setManualAckModalOrders(null);
        onShowToast?.(
          'success',
          'บันทึกการรับทราบยกเลิกด่วนแล้ว',
          `รับทราบ ${ordersToAck.length} ออเดอร์เรียบร้อย กรุณานำสินค้ากลับคืนคลัง`
        );
      } catch (err: any) {
        onShowToast?.(
          'error',
          'บันทึกการรับทราบไม่สำเร็จ',
          err?.message || 'กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองกดใหม่อีกครั้ง'
        );
        void loadAllData(true);
      } finally {
        setIsAcknowledgingCancel(false);
      }
    },
    [
      onlineOpsSpreadsheetId,
      currentUser.fullName,
      currentUser.name,
      currentUser.username,
      selectedDate,
      allPlanRows,
      onShowToast,
      loadAllData,
    ]
  );

  const counts = useMemo(() => {
    let pending = 0;
    let completed = 0;
    let deferred = 0;
    let cancelled = 0;
    let pinned = 0;
    for (const s of decoratedStops) {
      if (s.status === 'cancelled') {
        cancelled++;
        continue;
      }
      if (s.geo) pinned++;
      if (s.status === 'completed') completed++;
      else if (s.status === 'deferred') deferred++;
      else pending++;
    }
    return {
      total: Math.max(0, decoratedStops.length - cancelled),
      pending,
      completed,
      deferred,
      cancelled,
      issue: deferred + cancelled,
      pinned,
    };
  }, [decoratedStops]);

  const visibleStops = useMemo(() => {
    if (stopFilter === 'pending') {
      return decoratedStops.filter((s) => s.status !== 'completed' && s.status !== 'cancelled');
    }
    return decoratedStops.filter((s) => s.status !== 'cancelled');
  }, [decoratedStops, stopFilter]);

  // Keep activeOrderKey pointing at a valid visible stop
  useEffect(() => {
    if (visibleStops.length === 0) {
      setActiveOrderKey(null);
      return;
    }
    if (!activeOrderKey || !visibleStops.some((s) => s.order.orderGroupKey === activeOrderKey)) {
      const firstPending = visibleStops.find(
        (s) => s.status !== 'completed' && s.status !== 'cancelled' && s.status !== 'deferred'
      );
      setActiveOrderKey((firstPending || visibleStops[0]).order.orderGroupKey);
    }
  }, [visibleStops, activeOrderKey]);

  const activeStopIndex = useMemo(
    () => visibleStops.findIndex((s) => s.order.orderGroupKey === activeOrderKey),
    [visibleStops, activeOrderKey]
  );
  const activeStop = activeStopIndex >= 0 ? visibleStops[activeStopIndex] : visibleStops[0] || null;

  // Debounced sync of newly geocoded pins back to central OnlineAddressPins (2A)
  const queueSyncPinToSheet = useCallback(
    (pin: {
      addressKey: string;
      lat: number;
      lng: number;
      formattedAddress: string;
      approximate: boolean;
    }) => {
      if (!sheetsConnected || !onlineOpsSpreadsheetId || !pin.addressKey) return;
      pendingSheetPinsRef.current.set(pin.addressKey, pin);
      if (sheetSyncTimerRef.current) window.clearTimeout(sheetSyncTimerRef.current);
      sheetSyncTimerRef.current = window.setTimeout(async () => {
        const batch: PendingSheetPin[] = Array.from(pendingSheetPinsRef.current.values());
        pendingSheetPinsRef.current.clear();
        if (batch.length === 0 || !onlineOpsSpreadsheetId) return;
        try {
          await upsertOnlineAddressPinsToSheet(onlineOpsSpreadsheetId, batch);
        } catch {
          // non-blocking background sync
        }
      }, 1500);
    },
    [sheetsConnected, onlineOpsSpreadsheetId]
  );

  // Background progressive geocoding ONLY for stops missing from OnlineAddressPins (2A)
  useEffect(() => {
    if (!sheetsPinsLoaded || decoratedStops.length === 0) return;

    const missing: Array<{ key: string; address: string; postalCode: string }> = [];
    const seen = new Set<string>();
    for (const s of decoratedStops) {
      const key = s.addressQuery;
      if (
        !key ||
        seen.has(key) ||
        geocodeCache[key] ||
        geocodeInFlightRef.current[key] ||
        failedGeocodeKeysRef.current[key]
      ) {
        continue;
      }
      seen.add(key);
      missing.push({ key, address: key, postalCode: s.order.postalCode || '' });
    }

    if (missing.length === 0) return;
    missing.forEach((m) => {
      geocodeInFlightRef.current[m.key] = true;
    });

    let cancelled = false;
    setGeocodingProgress({ active: true, done: 0, total: missing.length });

    (async () => {
      let done = 0;
      const BATCH_SIZE = 4;
      for (let i = 0; i < missing.length; i += BATCH_SIZE) {
        if (cancelled || !isMountedRef.current) break;
        const batch = missing.slice(i, i + BATCH_SIZE);
        const updates: Record<string, CachedGeocodeEntry> = {};

        // Layer 1: /api/maps?action=geocode
        let apiResults: Record<string, any> = {};
        try {
          const res = await fetch('/api/maps?action=geocode', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              addresses: batch.map((b) => ({
                key: b.key,
                address: b.address,
                postalCode: b.postalCode,
              })),
            }),
          });
          if (res.ok) {
            const ct = res.headers.get('content-type') || '';
            if (ct.includes('application/json')) {
              const json = await res.json();
              apiResults = json?.results || {};
            }
          }
        } catch {
          apiResults = {};
        }

        // Layer 2: Direct browser CORS fallback (ArcGIS + OSM)
        for (const item of batch) {
          if (cancelled || !isMountedRef.current) break;
          let hit = apiResults[item.key];
          if (!hit || !Number.isFinite(Number(hit.lat)) || !Number.isFinite(Number(hit.lng))) {
            hit = await geocodeThaiAddressDirect(item.address, item.postalCode, {
              isServer: false,
            }).catch(() => null);
          }

          if (hit && Number.isFinite(Number(hit.lat)) && Number.isFinite(Number(hit.lng))) {
            const entry: CachedGeocodeEntry = {
              lat: Number(hit.lat),
              lng: Number(hit.lng),
              formattedAddress: String(hit.formattedAddress || item.address),
              approximate: Boolean(hit.approximate),
              updatedAt: Date.now(),
            };
            updates[item.key] = entry;
            queueSyncPinToSheet({
              addressKey: item.key,
              lat: entry.lat,
              lng: entry.lng,
              formattedAddress: entry.formattedAddress,
              approximate: entry.approximate,
            });
          } else {
            failedGeocodeKeysRef.current[item.key] = true;
          }

          delete geocodeInFlightRef.current[item.key];
          done++;
        }

        if (Object.keys(updates).length > 0 && isMountedRef.current) {
          setGeocodeCache((prev) => {
            const next = { ...prev, ...updates };
            saveGeocodeCache(next);
            return next;
          });
        }
        if (isMountedRef.current) {
          setGeocodingProgress({ active: done < missing.length, done, total: missing.length });
        }
      }

      if (isMountedRef.current) {
        setGeocodingProgress({ active: false, done: missing.length, total: missing.length });
      }
    })();

    return () => {
      cancelled = true;
      missing.forEach((m) => {
        delete geocodeInFlightRef.current[m.key];
      });
    };
  }, [sheetsPinsLoaded, decoratedStops, geocodeCache, queueSyncPinToSheet]);

  const manualOrderScopesRef = useRef<Set<string>>(new Set());
  const autoOptimizedKeyRef = useRef<string>('');
  const isOptimizingRef = useRef<boolean>(false);

  // Nearest-first route optimization (3A) using Driver GPS (or Depot) + OSRM/2-opt
  const optimizeRoute = useCallback(
    async (options?: { silent?: boolean }) => {
      const silent = Boolean(options?.silent);
      const pendingPinned = decoratedStops.filter(
        (s) => s.status !== 'completed' && s.status !== 'cancelled' && Boolean(s.geo)
      );
      if (pendingPinned.length < 2) {
        if (!silent) {
          onShowToast?.(
            'info',
            'ต้องมีจุดรอส่งที่มีพิกัดอย่างน้อย 2 จุด',
            'รอระบบปักหมุดสักครู่แล้วกดจัดลำดับอีกครั้ง'
          );
        }
        return;
      }

      if (isOptimizingRef.current) return;
      isOptimizingRef.current = true;
      setIsOptimizing(true);
      try {
        const origin = driverGps
          ? { lat: driverGps.lat, lng: driverGps.lng }
          : { lat: depot.lat, lng: depot.lng };
        const intermediates = pendingPinned.map((s) => ({ lat: s.geo!.lat, lng: s.geo!.lng }));

        const routeRes = await computeOsrmRouteDirect(
          origin,
          { lat: depot.lat, lng: depot.lng },
          intermediates,
          true,
          { isServer: false }
        );

        if (!isMountedRef.current) return;

        if (
          Array.isArray(routeRes.optimizedIntermediateWaypointIndex) &&
          routeRes.optimizedIntermediateWaypointIndex.length === pendingPinned.length
        ) {
          const reorderedPendingKeys = routeRes.optimizedIntermediateWaypointIndex.map(
            (origIdx) => pendingPinned[origIdx].order.orderGroupKey
          );
          const remainingKeys = decoratedStops
            .map((s) => s.order.orderGroupKey)
            .filter((k) => !reorderedPendingKeys.includes(k));
          const finalSeq = [...reorderedPendingKeys, ...remainingKeys];

          setSavedSequences((prev) => {
            const next = { ...prev, [seqScopeKey]: finalSeq };
            saveSequences(next);
            return next;
          });
          setActiveOrderKey(reorderedPendingKeys[0] || null);
        }

        setRoutePolyline(routeRes.coordinates || []);
        setRouteMeta({
          distanceMeters: routeRes.distanceMeters,
          durationSeconds: routeRes.durationSeconds,
          isFallback: routeRes.isFallbackStraightLine,
        });

        if (!silent) {
          onShowToast?.(
            'success',
            'จัดลำดับเส้นทางใกล้สุดเรียบร้อย',
            `${driverGps ? 'เริ่มจากตำแหน่งปัจจุบันของคุณ' : 'เริ่มจากคลังสินค้า'} · ระยะทางรวมประมาณ ${formatDistanceKm(
              routeRes.distanceMeters
            )} (${formatDurationThai(routeRes.durationSeconds)})`
          );
        }
      } catch {
        if (!silent) {
          onShowToast?.('error', 'จัดลำดับเส้นทางไม่สำเร็จ', 'กรุณาลองใหม่อีกครั้ง');
        }
      } finally {
        isOptimizingRef.current = false;
        if (isMountedRef.current) {
          setIsOptimizing(false);
        }
      }
    },
    [decoratedStops, driverGps, depot.lat, depot.lng, seqScopeKey, onShowToast]
  );

  const handleOptimizeRoute = useCallback(() => {
    manualOrderScopesRef.current.delete(seqScopeKey);
    void optimizeRoute({ silent: false });
  }, [optimizeRoute, seqScopeKey]);

  // Automatically sort nearest-first whenever driver opens the map (or changes date/driver scope)
  // and pins are ready. Respects manual up/down reordering once the driver customizes the sequence.
  const pendingPinnedFingerprint = useMemo(
    () =>
      decoratedStops
        .filter((s) => s.status !== 'completed' && s.status !== 'cancelled' && Boolean(s.geo))
        .map((s) => s.order.orderGroupKey)
        .sort()
        .join('|'),
    [decoratedStops]
  );

  useEffect(() => {
    if (!sheetsPinsLoaded || isLoading || geocodingProgress.active) return;
    if (manualOrderScopesRef.current.has(seqScopeKey)) return;
    if (!pendingPinnedFingerprint) return;

    const pendingPinnedCount = pendingPinnedFingerprint.split('|').filter(Boolean).length;
    if (pendingPinnedCount < 2) return;

    const originTag = driverGps ? 'gps' : 'depot';
    const runKey = `${seqScopeKey}::${originTag}::${pendingPinnedFingerprint}`;
    if (autoOptimizedKeyRef.current === runKey) return;

    // Wait briefly when GPS is actively locating so we sort from real driver location on first open
    const delayMs = isLocatingGps && !driverGps ? 1200 : 120;
    const timer = window.setTimeout(() => {
      if (!isMountedRef.current) return;
      if (manualOrderScopesRef.current.has(seqScopeKey)) return;
      if (autoOptimizedKeyRef.current === runKey) return;
      autoOptimizedKeyRef.current = runKey;
      void optimizeRoute({ silent: true });
    }, delayMs);

    return () => window.clearTimeout(timer);
  }, [
    sheetsPinsLoaded,
    isLoading,
    geocodingProgress.active,
    seqScopeKey,
    pendingPinnedFingerprint,
    driverGps,
    isLocatingGps,
    optimizeRoute,
  ]);

  // Manual reorder up/down inside sequence drawer/rail
  const handleMoveStop = (orderGroupKey: string, direction: 'up' | 'down') => {
    const currentKeys = decoratedStops.map((s) => s.order.orderGroupKey);
    const idx = currentKeys.indexOf(orderGroupKey);
    if (idx === -1) return;
    const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= currentKeys.length) return;
    const nextKeys = [...currentKeys];
    [nextKeys[idx], nextKeys[swapIdx]] = [nextKeys[swapIdx], nextKeys[idx]];
    manualOrderScopesRef.current.add(seqScopeKey);
    setSavedSequences((prev) => {
      const next = { ...prev, [seqScopeKey]: nextKeys };
      saveSequences(next);
      return next;
    });
    // Clear stale OSRM polyline so connecting line immediately reflects new order
    setRoutePolyline([]);
    setRouteMeta(null);
  };

  // Cycle tile styles (CARTO Light -> OSM -> Satellite)
  const handleCycleTileStyle = () => {
    const order: MapTileStyle[] = ['carto_light', 'osm', 'satellite'];
    const next = order[(order.indexOf(tileStyle) + 1) % order.length];
    setTileStyle(next);
    try {
      localStorage.setItem(DRIVER_TILE_STYLE_KEY, next);
    } catch {
      // ignore
    }
  };

  // Fit bounds helper
  const fitMapToStops = useCallback(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    const pts: Array<[number, number]> = [];
    for (const s of visibleStops) {
      if (s.geo) pts.push([s.geo.lat, s.geo.lng]);
    }
    if (driverGps) pts.push([driverGps.lat, driverGps.lng]);
    if (pts.length === 0) {
      map.setView([depot.lat, depot.lng], 12);
      return;
    }
    if (pts.length === 1) {
      map.setView(pts[0], 15);
      return;
    }
    map.fitBounds(L.latLngBounds(pts), { padding: [46, 46], maxZoom: 15 });
  }, [visibleStops, driverGps, depot.lat, depot.lng]);

  // Initialize Leaflet Map once
  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container || mapInstanceRef.current) return;

    const map = L.map(container, {
      center: [DEFAULT_DEPOT.lat, DEFAULT_DEPOT.lng],
      zoom: 12,
      zoomControl: false,
      attributionControl: true,
    });

    const layerGroup = L.layerGroup().addTo(map);
    mapInstanceRef.current = map;
    overlayLayerRef.current = layerGroup;

    const ro = new ResizeObserver(() => {
      map.invalidateSize();
    });
    ro.observe(container);

    return () => {
      ro.disconnect();
      map.remove();
      mapInstanceRef.current = null;
      tileLayerRef.current = null;
      overlayLayerRef.current = null;
    };
  }, []);

  // Update tile layer when tileStyle changes
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }
    const def = TILE_LAYERS[tileStyle];
    tileLayerRef.current = L.tileLayer(def.url, {
      attribution: def.attribution,
      maxZoom: def.maxZoom,
    }).addTo(map);
  }, [tileStyle]);

  // Render numbered pins, route polyline, depot, and live GPS dot
  useEffect(() => {
    const map = mapInstanceRef.current;
    const layer = overlayLayerRef.current;
    if (!map || !layer) return;

    layer.clearLayers();

    // 1. Route Polyline (OSRM computed geometry OR clean dashed sequence line)
    const pendingCoords = decoratedStops
      .filter((s) => s.status !== 'completed' && s.status !== 'cancelled' && Boolean(s.geo))
      .map((s) => [s.geo!.lat, s.geo!.lng] as [number, number]);

    if (routePolyline.length >= 2) {
      L.polyline(routePolyline, {
        color: '#2563EB',
        weight: 4,
        opacity: 0.82,
        lineJoin: 'round',
      }).addTo(layer);
    } else if (pendingCoords.length >= 2) {
      const originPt: [number, number] = driverGps
        ? [driverGps.lat, driverGps.lng]
        : [depot.lat, depot.lng];
      L.polyline([originPt, ...pendingCoords], {
        color: '#2563EB',
        weight: 3,
        opacity: 0.55,
        dashArray: '6 8',
      }).addTo(layer);
    }

    // 2. Company Depot pin
    const depotIcon = L.divIcon({
      className: 'driver-map-depot-icon',
      html: `<div style="width:28px;height:28px;border-radius:10px;background:#0F172A;color:#fff;border:2.5px solid #fff;box-shadow:0 3px 10px rgba(15,23,42,0.35);display:flex;align-items:center;justify-content:center;font-weight:800;font-size:11px;">คลัง</div>`,
      iconSize: [28, 28],
      iconAnchor: [14, 14],
    });
    L.marker([depot.lat, depot.lng], { icon: depotIcon, zIndexOffset: 100 })
      .bindTooltip(depot.name, { direction: 'top', offset: [0, -14] })
      .addTo(layer);

    // 3. Driver Live GPS blue dot
    if (driverGps) {
      if (driverGps.accuracy && driverGps.accuracy > 15 && driverGps.accuracy < 1000) {
        L.circle([driverGps.lat, driverGps.lng], {
          radius: driverGps.accuracy,
          color: '#0EA5E9',
          fillColor: '#0EA5E9',
          fillOpacity: 0.12,
          weight: 1,
        }).addTo(layer);
      }
      const gpsIcon = L.divIcon({
        className: 'driver-map-gps-icon',
        html: `<div style="width:18px;height:18px;border-radius:9999px;background:#0EA5E9;border:3px solid #fff;box-shadow:0 0 0 5px rgba(14,165,233,0.28),0 2px 6px rgba(0,0,0,0.25);"></div>`,
        iconSize: [18, 18],
        iconAnchor: [9, 9],
      });
      L.marker([driverGps.lat, driverGps.lng], { icon: gpsIcon, zIndexOffset: 950 })
        .bindTooltip('ตำแหน่งปัจจุบันของคุณ', { direction: 'top', offset: [0, -10] })
        .addTo(layer);
    }

    // 4. Numbered Stop Markers
    for (const s of visibleStops) {
      if (!s.geo) continue;
      const isSelected = s.order.orderGroupKey === activeOrderKey;
      const st = getStopStatusStyle(s.status);
      const size = isSelected ? 36 : 30;
      const labelHtml =
        s.status === 'completed'
          ? '✓'
          : s.status === 'deferred' || s.status === 'cancelled'
          ? '!'
          : String(s.seq);
      const opacity = s.status === 'completed' && !isSelected ? 0.78 : 1;
      const ring = isSelected ? `0 0 0 5px rgba(37,99,235,0.28),0 4px 12px rgba(15,23,42,0.35)` : `0 2px 8px rgba(15,23,42,0.28)`;

      const icon = L.divIcon({
        className: 'driver-map-stop-icon',
        html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:${st.color};color:#fff;border:2.5px solid #fff;box-shadow:${ring};opacity:${opacity};display:flex;align-items:center;justify-content:center;font-weight:800;font-size:${isSelected ? 14 : 12}px;font-family:ui-sans-serif,system-ui,sans-serif;transition:transform 150ms ease;">${labelHtml}</div>`,
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
      });

      const marker = L.marker([s.geo.lat, s.geo.lng], {
        icon,
        zIndexOffset: isSelected ? 900 : s.status === 'completed' ? 200 : 500,
      });

      marker.on('click', () => {
        setActiveOrderKey(s.order.orderGroupKey);
        setIsStopCardVisible(true);
      });

      marker.addTo(layer);
    }

    // Auto-fit once per date/driver/pin count jump
    const pinnedSig = `${selectedDate}|${adminDriverFilter}|${stopFilter}|${visibleStops
      .filter((s) => s.geo)
      .map((s) => s.order.orderGroupKey)
      .join(',')}`;
    if (pinnedSig !== lastFittedSigRef.current && visibleStops.some((s) => s.geo)) {
      lastFittedSigRef.current = pinnedSig;
      fitMapToStops();
    }
  }, [
    visibleStops,
    decoratedStops,
    activeOrderKey,
    routePolyline,
    depot,
    driverGps,
    selectedDate,
    adminDriverFilter,
    stopFilter,
    fitMapToStops,
  ]);

  // Smoothly pan map when active stop changes via swipe/arrows/list click
  const focusStopOnMap = useCallback(
    (orderGroupKey: string) => {
      setActiveOrderKey(orderGroupKey);
      setIsStopCardVisible(true);
      const target = visibleStops.find((s) => s.order.orderGroupKey === orderGroupKey);
      if (target?.geo && mapInstanceRef.current) {
        const currentZoom = mapInstanceRef.current.getZoom();
        mapInstanceRef.current.flyTo([target.geo.lat, target.geo.lng], Math.max(currentZoom, 14), {
          duration: 0.45,
        });
      }
    },
    [visibleStops]
  );

  // Batch Google Maps Links (<= 9 waypoints per link) for remaining pending pinned stops
  const googleMapsBatches = useMemo(() => {
    const pendingPinned = decoratedStops
      .filter((s) => s.status !== 'completed' && s.status !== 'cancelled' && Boolean(s.geo))
      .map((s) => ({ lat: s.geo!.lat, lng: s.geo!.lng, seq: s.seq }));
    const origin = driverGps
      ? { lat: driverGps.lat, lng: driverGps.lng }
      : { lat: depot.lat, lng: depot.lng };
    return buildGoogleMapsBatchLinks(origin, pendingPinned);
  }, [decoratedStops, driverGps, depot]);

  // Handle POD completion -> update local state + auto-advance to next pending stop!
  const handlePodSubmitted = (savedPod: OnlineDeliveryPodRecord, newStatus: OnlineDeliveryPodStatus) => {
    const targetOrderNum = savedPod.orderNumber.trim().toUpperCase();

    setAllPlanRows((prev) =>
      prev.map((r) =>
        r.planDate === selectedDate &&
        String(r.orderNumber || '').trim().toUpperCase() === targetOrderNum
          ? { ...r, deliveryStatus: newStatus as OnlineDeliveryStatus }
          : r
      )
    );

    setPodRecords((prev) => {
      const next = mergeOnlineDeliveryPods([savedPod], prev);
      saveLocalOnlineDeliveryPods(next);
      return next;
    });

    if (
      isSalesMotocycleOrderNumber(savedPod.orderNumber) ||
      savedPod.platform === 'Sales Motocycle'
    ) {
      const mappedSalesStatus: OrderStatus =
        newStatus === 'completed'
          ? 'completed'
          : newStatus === 'cancelled'
          ? 'cancelled'
          : 'pending';
      onSalesOrderStatusSynced?.(savedPod.orderNumber, mappedSalesStatus);
    }

    setPodModalOrder(null);

    // Advance automatically to next pending stop for smooth one-handed workflow
    const nextPending = decoratedStops.find(
      (s) =>
        s.order.orderNumber.trim().toUpperCase() !== targetOrderNum &&
        s.status !== 'completed' &&
        s.status !== 'cancelled' &&
        s.status !== 'deferred'
    );
    if (nextPending) {
      setActiveOrderKey(nextPending.order.orderGroupKey);
      if (nextPending.geo && mapInstanceRef.current) {
        mapInstanceRef.current.flyTo([nextPending.geo.lat, nextPending.geo.lng], 14, {
          duration: 0.55,
        });
      }
    }
  };

  // Build single-stop Google Maps navigation URL
  const getSingleStopNavHref = (stop: (typeof decoratedStops)[number]): string => {
    if (stop.geo) {
      return `https://www.google.com/maps/dir/?api=1&destination=${stop.geo.lat.toFixed(
        6
      )},${stop.geo.lng.toFixed(6)}&travelmode=driving`;
    }
    const q = encodeURIComponent(stop.addressQuery || stop.order.address || stop.order.postalCode);
    return `https://www.google.com/maps/search/?api=1&query=${q}`;
  };

  const renderSequenceListContent = (isDrawer: boolean) => (
    <div className="flex flex-col h-full">
      {/* Sequence Panel Header */}
      <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <h2 className="text-sm font-extrabold text-slate-900 truncate">
            ลำดับจุดจัดส่ง ({visibleStops.length} จุด)
          </h2>
          <p className="text-[11px] text-slate-500 tabular-nums">
            ปักหมุดแล้ว {counts.pinned}/{counts.total} จุด · เสร็จ {counts.completed}/{counts.total}
            {routeMeta
              ? ` · ~${formatDistanceKm(routeMeta.distanceMeters)} (${formatDurationThai(
                  routeMeta.durationSeconds
                )})`
              : ''}
          </p>
        </div>
        {isDrawer && (
          <button
            type="button"
            onClick={() => setIsSequenceDrawerOpen(false)}
            aria-label="ปิดรายการลำดับ"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Multi-stop Google Maps Batch Links */}
      {googleMapsBatches.length > 0 && (
        <div className="px-4 py-2.5 bg-slate-50/80 border-b border-slate-100 space-y-1.5 shrink-0">
          <p className="text-[11px] font-bold text-slate-600 flex items-center gap-1.5">
            <RouteIcon className="w-3.5 h-3.5 text-blue-600" />
            เปิดนำทางหลายจุดรวดเดียวใน Google Maps
          </p>
          <div className="flex flex-wrap gap-1.5">
            {googleMapsBatches.map((seg) => (
              <a
                key={seg.title}
                href={seg.url}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-xs transition-colors"
              >
                <Navigation className="w-3.5 h-3.5 shrink-0" />
                <span>{seg.title}</span>
                <ExternalLink className="w-3 h-3 opacity-80 shrink-0" />
              </a>
            ))}
          </div>
        </div>
      )}

      {/* Ordered Stop List */}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
        {visibleStops.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            {counts.total === 0
              ? 'ยังไม่มีงานจัดส่งในวันที่เลือก'
              : 'ส่งครบทุกจุดแล้ว! กดสลับเป็น "ทั้งหมด" เพื่อดูรายการที่ส่งเสร็จ'}
          </div>
        ) : (
          visibleStops.map((s) => {
            const isSelected = s.order.orderGroupKey === activeOrderKey;
            const st = getStopStatusStyle(s.status);
            const fullIdx = decoratedStops.findIndex(
              (x) => x.order.orderGroupKey === s.order.orderGroupKey
            );

            return (
              <div
                key={s.order.orderGroupKey}
                className={`px-3.5 py-3 flex items-start gap-2.5 transition-colors ${
                  isSelected ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    focusStopOnMap(s.order.orderGroupKey);
                    if (isDrawer) setIsSequenceDrawerOpen(false);
                  }}
                  className="flex-1 min-w-0 text-left flex items-start gap-2.5 cursor-pointer"
                >
                  <span
                    className="w-7 h-7 rounded-full text-white text-xs font-extrabold flex items-center justify-center shrink-0 mt-0.5 tabular-nums"
                    style={{ backgroundColor: st.color }}
                  >
                    {s.status === 'completed' ? '✓' : s.seq}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                        {s.order.recipientName || 'ไม่ระบุชื่อ'}
                      </p>
                      <span className="text-xs font-extrabold text-slate-800 whitespace-nowrap tabular-nums">
                        {s.order.totalPacks} แพค
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 line-clamp-1 mt-0.5">
                      {s.order.address || s.order.postalCode}
                    </p>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] mt-1 tabular-nums">
                      <span className={`font-semibold ${st.textClass}`}>{st.label}</span>
                      <span className="text-slate-300">·</span>
                      <span className="font-mono text-slate-500">{s.order.postalCode}</span>
                      {!s.geo && (
                        <>
                          <span className="text-slate-300">·</span>
                          <span className="text-amber-700 font-semibold">กำลังหาพิกัด</span>
                        </>
                      )}
                      {s.distFromDriverMeters !== null && (
                        <>
                          <span className="text-slate-300">·</span>
                          <span className="text-blue-700 font-semibold">
                            ห่าง {formatDistanceKm(s.distFromDriverMeters)}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </button>

                {/* Manual Up/Down Sequence Reorder Buttons */}
                <div className="flex flex-col gap-1.5 sm:gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleMoveStop(s.order.orderGroupKey, 'up')}
                    disabled={fullIdx <= 0}
                    aria-label="เลื่อนลำดับขึ้น"
                    className="w-10 h-10 sm:w-8 sm:h-8 rounded-xl sm:rounded-lg border border-slate-200 bg-white hover:bg-slate-100 active:scale-95 disabled:opacity-30 flex items-center justify-center text-slate-600 transition-all cursor-pointer"
                  >
                    <ArrowUp className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleMoveStop(s.order.orderGroupKey, 'down')}
                    disabled={fullIdx === -1 || fullIdx >= decoratedStops.length - 1}
                    aria-label="เลื่อนลำดับลง"
                    className="w-10 h-10 sm:w-8 sm:h-8 rounded-xl sm:rounded-lg border border-slate-200 bg-white hover:bg-slate-100 active:scale-95 disabled:opacity-30 flex items-center justify-center text-slate-600 transition-all cursor-pointer"
                  >
                    <ArrowDown className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );

  const activeTaxRecord = activeStop
    ? taxInvoiceMap.get(normalizeShopeeOrderNumber(activeStop.order.orderNumber))
    : undefined;
  const activeTelHref =
    activeStop?.order.phone && !activeStop.order.phone.includes('*')
      ? toTelHref(activeStop.order.phone)
      : '';

  return (
    <div
      id="driver-delivery-map-root"
      className="w-full h-full min-h-0 flex flex-col gap-2 overflow-hidden"
    >
      {/* Ultra-Compact Top Operational Control Bar */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs px-3 py-2.5 sm:px-4 sm:py-2.5 flex flex-col lg:flex-row lg:items-center justify-between gap-2 shrink-0">
        {/* Row 1 on mobile: Status Summary + Touch-Friendly Quick Actions */}
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl page-header-icon flex items-center justify-center shrink-0">
              <MapIcon className="w-4 h-4" />
            </div>
            <div className="flex flex-col sm:flex-row sm:items-baseline sm:gap-2 min-w-0">
              <h1 className="text-sm sm:text-base font-extrabold text-slate-900 leading-tight whitespace-nowrap">
                แผนที่จัดส่ง
              </h1>
              <span className="text-[11px] sm:text-xs text-slate-500 truncate tabular-nums">
                เหลือ {counts.pending}/{counts.total} จุด
              </span>
            </div>
          </div>

          {/* Mobile-only touch-sized action buttons on Row 1 */}
          <div className="flex lg:hidden items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleOptimizeRoute}
              disabled={isOptimizing || counts.pinned < 2}
              className="h-10 inline-flex items-center justify-center gap-1.5 px-3 rounded-xl bg-slate-900 hover:bg-slate-800 active:scale-[0.97] disabled:opacity-50 text-white text-xs font-bold whitespace-nowrap transition-all cursor-pointer"
            >
              {isOptimizing ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Sparkles className="w-4 h-4 text-amber-300" />
              )}
              <span>เรียงใกล้สุด</span>
            </button>

            <button
              type="button"
              onClick={() => loadAllData(false)}
              disabled={isLoading}
              aria-label="รีเฟรชแผนที่"
              title="รีเฟรชแผนที่"
              className="w-10 h-10 inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white hover:bg-slate-50 active:scale-[0.97] text-slate-700 transition-all cursor-pointer shrink-0"
            >
              <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Row 2 on mobile / Right cluster on desktop: Date + Filter + Driver Switcher + Desktop Actions */}
        <div className="flex items-center gap-1.5 overflow-x-auto lg:overflow-visible shrink-0">
          <label className="relative inline-flex items-center shrink-0">
            <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 lg:left-2 pointer-events-none" />
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              aria-label="เลือกวันที่จัดส่ง"
              className="h-10 lg:h-8 pl-8 lg:pl-7 pr-2 rounded-xl lg:rounded-lg border border-slate-200 bg-slate-50 text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </label>

          {/* Segmented Pending vs All Filter */}
          <div
            role="tablist"
            aria-label="กรองหมุดบนแผนที่"
            className="h-10 lg:h-8 inline-flex items-center bg-slate-100 p-1 lg:p-0.5 rounded-xl lg:rounded-lg gap-0.5 shrink-0"
          >
            <button
              type="button"
              role="tab"
              aria-selected={stopFilter === 'pending'}
              onClick={() => setStopFilter('pending')}
              className={`h-8 lg:h-7 px-2.5 rounded-lg lg:rounded-md text-xs lg:text-[11px] font-bold whitespace-nowrap transition-all cursor-pointer tabular-nums ${
                stopFilter === 'pending'
                  ? 'bg-white text-blue-700 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              ยังไม่ส่ง ({counts.pending + counts.deferred})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={stopFilter === 'all'}
              onClick={() => setStopFilter('all')}
              className={`h-8 lg:h-7 px-2.5 rounded-lg lg:rounded-md text-xs lg:text-[11px] font-bold whitespace-nowrap transition-all cursor-pointer tabular-nums ${
                stopFilter === 'all'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              ทั้งหมด ({counts.total})
            </button>
          </div>

          {canViewAllDrivers && (
            <div className="flex items-center gap-1 min-w-0 flex-1 lg:flex-initial">
              <UserCheck className="w-3.5 h-3.5 text-slate-400 shrink-0 hidden xl:block" />
              <select
                value={adminDriverFilter}
                onChange={(e) => setAdminDriverFilter(e.target.value)}
                aria-label="เลือกสายคนขับ"
                className="h-10 lg:h-8 min-w-[115px] w-full lg:w-44 xl:w-48 px-2.5 lg:px-2 rounded-xl lg:rounded-lg border border-slate-200 bg-white text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 truncate"
              >
                <option value="__all__">
                  ทุกสาย ({dateDriverOptions.reduce((sum, d) => sum + d.stopCount, 0)})
                </option>
                {dateDriverOptions.map((d) => (
                  <option key={d.name} value={d.name}>
                    {d.name} ({d.stopCount})
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Desktop-only compact action buttons */}
          <button
            type="button"
            onClick={handleOptimizeRoute}
            disabled={isOptimizing || counts.pinned < 2}
            className="hidden lg:inline-flex h-8 items-center justify-center gap-1.5 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-bold whitespace-nowrap shrink-0 transition-colors cursor-pointer"
          >
            {isOptimizing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5 text-amber-300" />
            )}
            <span>เรียงใกล้สุด</span>
          </button>

          <button
            type="button"
            onClick={() => loadAllData(false)}
            disabled={isLoading}
            aria-label="รีเฟรชแผนที่"
            title="รีเฟรชแผนที่"
            className="hidden lg:inline-flex h-8 items-center justify-center gap-1 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>รีเฟรช</span>
          </button>
        </div>
      </div>

      {/* Return-to-Warehouse Banner for Urgently Cancelled Orders */}
      <DriverReturnToWarehouseBanner
        compact
        cancelledOrders={cancelledStops}
        onTriggerAcknowledge={(orders) => setManualAckModalOrders(orders)}
      />

      {loadError && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl px-3 py-2 flex items-center gap-2 text-xs text-rose-800 shrink-0">
          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
          <span className="flex-1 truncate">{loadError}</span>
        </div>
      )}

      {/* Zero-Scroll Responsive Stage: Fills 100% of remaining viewport height */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[1fr_360px] gap-2.5 items-stretch overflow-hidden">
        {/* Map Container (isolated stacking context so Leaflet & z-[450] HUD stay strictly below Sidebar & Notifications) */}
        <div className="relative isolate z-0 h-full min-h-0 rounded-2xl overflow-hidden border border-slate-200/80 shadow-xs bg-slate-100">
          <div ref={mapContainerRef} className="w-full h-full z-0" />

          {/* Floating Top-Left Status Strip (Geocoding progress / Route summary / Legend) */}
          <div className="absolute top-2.5 left-2.5 right-14 z-[450] pointer-events-none flex flex-wrap items-center gap-1.5">
            {geocodingProgress.active ? (
              <div className="pointer-events-auto inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/95 backdrop-blur-md border border-slate-200 shadow-sm text-[11px] font-bold text-blue-700 tabular-nums">
                <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                <span>
                  กำลังปักหมุด {geocodingProgress.done}/{geocodingProgress.total}
                </span>
              </div>
            ) : (
              <div className="pointer-events-auto inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-white/95 backdrop-blur-md border border-slate-200 shadow-sm text-[11px] font-semibold text-slate-700 tabular-nums">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-blue-600" />
                  รอส่ง {counts.pending}
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-emerald-600" />
                  เสร็จ {counts.completed}
                </span>
                {counts.issue > 0 && (
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-amber-500" />
                    ปัญหา {counts.issue}
                  </span>
                )}
              </div>
            )}

            {routeMeta && (
              <div className="pointer-events-auto inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900/90 text-white shadow-sm text-[11px] font-bold tabular-nums">
                <RouteIcon className="w-3 h-3 text-sky-300" />
                <span>
                  {formatDistanceKm(routeMeta.distanceMeters)} · {formatDurationThai(routeMeta.durationSeconds)}
                </span>
              </div>
            )}
          </div>

          {/* Floating Right Touch-Friendly Map Controls */}
          <div className="absolute top-2.5 right-2.5 z-[450] flex flex-col gap-2 sm:gap-1.5">
            <button
              type="button"
              onClick={() => locateDriverGps(true)}
              title="ตำแหน่งปัจจุบัน (GPS)"
              aria-label="ตำแหน่งปัจจุบัน (GPS)"
              className="w-11 h-11 sm:w-10 sm:h-10 rounded-xl bg-white/95 backdrop-blur-md border border-slate-200 shadow-md flex items-center justify-center text-sky-600 hover:bg-sky-50 active:scale-95 transition-all cursor-pointer"
            >
              {isLocatingGps ? (
                <Loader2 className="w-4.5 h-4.5 sm:w-4 sm:h-4 animate-spin" />
              ) : (
                <Crosshair className="w-4.5 h-4.5 sm:w-4 sm:h-4" />
              )}
            </button>

            <button
              type="button"
              onClick={fitMapToStops}
              title="ซูมให้เห็นทุกหมุด"
              aria-label="ซูมให้เห็นทุกหมุด"
              className="w-11 h-11 sm:w-10 sm:h-10 rounded-xl bg-white/95 backdrop-blur-md border border-slate-200 shadow-md flex items-center justify-center text-slate-700 hover:bg-slate-50 active:scale-95 transition-all cursor-pointer"
            >
              <Maximize2 className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
            </button>

            <button
              type="button"
              onClick={handleCycleTileStyle}
              title={`สลับแผนที่ (${TILE_LAYERS[tileStyle].label})`}
              aria-label="สลับรูปแบบแผนที่"
              className="w-11 h-11 sm:w-10 sm:h-10 rounded-xl bg-white/95 backdrop-blur-md border border-slate-200 shadow-md flex flex-col items-center justify-center text-slate-700 hover:bg-slate-50 active:scale-95 transition-all cursor-pointer"
            >
              <Layers className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
              <span className="text-[9px] sm:text-[8px] font-bold leading-none mt-0.5">
                {TILE_LAYERS[tileStyle].shortLabel}
              </span>
            </button>

            {/* Mobile-only Sequence Drawer Trigger */}
            <button
              type="button"
              onClick={() => setIsSequenceDrawerOpen(true)}
              title="ดูรายการลำดับทั้งหมด"
              aria-label="ดูรายการลำดับทั้งหมด"
              className="lg:hidden w-11 h-11 rounded-xl bg-blue-600 text-white shadow-md flex flex-col items-center justify-center hover:bg-blue-700 active:scale-95 transition-all cursor-pointer"
            >
              <ListOrdered className="w-4 h-4" />
              <span className="text-[9px] font-extrabold leading-none mt-0.5 tabular-nums">
                {visibleStops.length}
              </span>
            </button>
          </div>

          {/* Floating Bottom Active Stop Card — Compact & Collapsible */}
          {activeStop && isStopCardVisible && (
            <div className="absolute bottom-2.5 left-2.5 right-2.5 z-[450]">
              <div className="bg-white/96 backdrop-blur-md rounded-2xl border border-slate-200/90 shadow-xl p-2.5 sm:p-3 space-y-2 max-w-2xl mx-auto">
                {/* Card Header with Prev/Next Stop Switcher + Close/Hide Button */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-6 h-6 sm:w-7 sm:h-7 rounded-full text-white text-xs font-extrabold flex items-center justify-center shrink-0 tabular-nums"
                      style={{ backgroundColor: getStopStatusStyle(activeStop.status).color }}
                    >
                      {activeStop.status === 'completed' ? '✓' : activeStop.seq}
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-1.5 text-[11px] tabular-nums">
                        <span className="font-extrabold text-slate-900">
                          จุดที่ {activeStop.seq}/{decoratedStops.length}
                        </span>
                        <span className="text-slate-300">·</span>
                        <span className="font-mono font-semibold text-blue-700 truncate">
                          {activeStop.order.orderNumber}
                        </span>
                        <span className="text-slate-300">·</span>
                        <span className={`font-bold ${getStopStatusStyle(activeStop.status).textClass}`}>
                          {getStopStatusStyle(activeStop.status).label}
                        </span>
                      </div>
                      <p className="text-xs sm:text-sm font-extrabold text-slate-900 truncate leading-snug">
                        {activeStop.order.recipientName || 'ไม่ระบุชื่อลูกค้า'}
                      </p>
                    </div>
                  </div>

                  {/* Touch-Sized Prev / Next Stop + Close/Hide Card Buttons */}
                  <div className="flex items-center gap-1.5 sm:gap-1 shrink-0">
                    {visibleStops.length > 1 && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            const prevIdx =
                              (activeStopIndex - 1 + visibleStops.length) % visibleStops.length;
                            focusStopOnMap(visibleStops[prevIdx].order.orderGroupKey);
                          }}
                          aria-label="จุดก่อนหน้า"
                          className="w-10 h-10 sm:w-9 sm:h-9 rounded-xl sm:rounded-lg border border-slate-200 bg-white hover:bg-slate-50 active:scale-95 flex items-center justify-center text-slate-700 transition-all cursor-pointer"
                        >
                          <ChevronLeft className="w-4.5 h-4.5 sm:w-4 sm:h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const nextIdx = (activeStopIndex + 1) % visibleStops.length;
                            focusStopOnMap(visibleStops[nextIdx].order.orderGroupKey);
                          }}
                          aria-label="จุดถัดไป"
                          className="w-10 h-10 sm:w-9 sm:h-9 rounded-xl sm:rounded-lg border border-slate-200 bg-white hover:bg-slate-50 active:scale-95 flex items-center justify-center text-slate-700 transition-all cursor-pointer"
                        >
                          <ChevronRight className="w-4.5 h-4.5 sm:w-4 sm:h-4" />
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => setIsStopCardVisible(false)}
                      title="ซ่อนการ์ดข้อมูลจุดส่ง"
                      aria-label="ซ่อนการ์ดข้อมูลจุดส่ง"
                      className="w-10 h-10 sm:w-9 sm:h-9 rounded-xl sm:rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 active:scale-95 flex items-center justify-center text-slate-500 hover:text-slate-800 transition-all cursor-pointer"
                    >
                      <X className="w-4.5 h-4.5 sm:w-4 sm:h-4" />
                    </button>
                  </div>
                </div>

                {/* Address + Pack Count + Distance + Tax Invoice Shortcut */}
                <div className="flex items-center justify-between gap-2 text-xs text-slate-600">
                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-1 sm:line-clamp-2 leading-snug text-[11px] sm:text-xs">
                      {activeStop.order.address || 'ไม่ระบุที่อยู่'}
                    </p>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] mt-0.5 tabular-nums">
                      <span className="font-extrabold text-slate-900">
                        {activeStop.order.totalPacks} แพค
                      </span>
                      {activeStop.order.items.length > 0 && (
                        <>
                          <span className="text-slate-300">·</span>
                          <span className="text-slate-700 font-semibold truncate max-w-[260px] sm:max-w-[360px]">
                            {activeStop.order.items
                              .map((it) => {
                                const info = resolveProductName(it.sku, it.productName);
                                return `${info.displayName} ×${it.quantity}`;
                              })
                              .join(', ')}
                          </span>
                        </>
                      )}
                      {activeStop.distFromDriverMeters !== null && (
                        <>
                          <span className="text-slate-300">·</span>
                          <span className="font-semibold text-blue-700">
                            ห่าง {formatDistanceKm(activeStop.distFromDriverMeters)}
                          </span>
                        </>
                      )}
                      {!activeStop.geo && (
                        <>
                          <span className="text-slate-300">·</span>
                          <span className="text-amber-700 font-semibold">ยังไม่มีหมุดบนแผนที่</span>
                        </>
                      )}
                    </div>
                  </div>

                  {(activeTaxRecord || activeStop.order.noteFlags?.needsTaxInvoice) && (
                    <div className="h-7 inline-flex items-center gap-1 px-2.5 rounded-lg bg-amber-50 border border-amber-200/80 text-amber-900 text-[11px] font-bold whitespace-nowrap shrink-0 pointer-events-none select-none">
                      <FileText className="w-3 h-3 text-amber-700 shrink-0" />
                      <span>ลูกค้าขอใบกำกับภาษี</span>
                    </div>
                  )}
                </div>

                {/* 3 Thumb-Zone Single-Line Primary CTAs */}
                <div className="flex items-center gap-2 sm:gap-1.5 pt-0.5">
                  <a
                    href={getSingleStopNavHref(activeStop)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="h-11 sm:h-10 inline-flex items-center justify-center gap-1.5 px-3.5 sm:px-3 rounded-xl sm:rounded-lg bg-blue-600 hover:bg-blue-700 active:scale-[0.97] text-white text-sm sm:text-xs font-bold whitespace-nowrap shrink-0 shadow-xs transition-all"
                  >
                    <Navigation className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
                    <span>นำทาง</span>
                  </a>

                  {activeTelHref ? (
                    <a
                      href={activeTelHref}
                      className="h-11 sm:h-10 inline-flex items-center justify-center gap-1.5 px-3.5 sm:px-3 rounded-xl sm:rounded-lg border border-slate-200 bg-white hover:bg-slate-50 active:scale-[0.97] text-slate-800 text-sm sm:text-xs font-bold whitespace-nowrap shrink-0 transition-all"
                    >
                      <Phone className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-emerald-600 shrink-0" />
                      <span>โทร</span>
                    </a>
                  ) : (
                    <span className="h-11 sm:h-10 inline-flex items-center justify-center gap-1 px-3 sm:px-2.5 rounded-xl sm:rounded-lg border border-slate-200/70 bg-slate-100 text-slate-400 text-xs sm:text-[11px] font-semibold whitespace-nowrap shrink-0 select-none">
                      <Phone className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
                      <span>ไม่มีเบอร์</span>
                    </span>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      if (activeStop.status === 'cancelled') {
                        onShowToast?.(
                          'error',
                          'ออเดอร์นี้ถูกยกเลิกด่วนแล้ว',
                          'ห้ามนำส่งจุดนี้ กรุณานำสินค้าคืนคลัง'
                        );
                        return;
                      }
                      setPodModalOrder(activeStop.order);
                    }}
                    disabled={!canSubmitPod || activeStop.status === 'cancelled'}
                    className={`flex-1 h-11 sm:h-10 inline-flex items-center justify-center gap-1.5 px-3.5 sm:px-3 rounded-xl sm:rounded-lg text-white text-sm sm:text-xs font-bold whitespace-nowrap shadow-xs transition-all active:scale-[0.98] cursor-pointer disabled:opacity-50 ${
                      activeStop.status === 'cancelled'
                        ? 'bg-rose-600'
                        : activeStop.status === 'completed'
                        ? 'bg-emerald-600 hover:bg-emerald-700'
                        : 'bg-slate-900 hover:bg-slate-800'
                    }`}
                  >
                    {activeStop.status === 'completed' ? (
                      <CheckCircle2 className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
                    ) : (
                      <Camera className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
                    )}
                    <span>{activeStop.pod ? 'แก้ไขผล' : 'ส่งงาน'}</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Compact Re-open Trigger when Stop Card is Hidden */}
          {activeStop && !isStopCardVisible && (
            <div className="absolute bottom-2.5 left-2.5 right-2.5 z-[450] flex justify-center pointer-events-none">
              <button
                type="button"
                onClick={() => setIsStopCardVisible(true)}
                className="pointer-events-auto h-11 sm:h-10 max-w-full inline-flex items-center gap-2 px-4 sm:px-3.5 rounded-xl bg-white/96 backdrop-blur-md border border-slate-200 shadow-lg hover:bg-slate-50 active:scale-[0.98] transition-all cursor-pointer"
              >
                <span
                  className="w-5 h-5 rounded-full text-white text-[10px] font-extrabold flex items-center justify-center shrink-0 tabular-nums"
                  style={{ backgroundColor: getStopStatusStyle(activeStop.status).color }}
                >
                  {activeStop.status === 'completed' ? '✓' : activeStop.seq}
                </span>
                <span className="text-xs font-bold text-slate-900 truncate max-w-[170px] sm:max-w-[260px]">
                  จุดที่ {activeStop.seq} · {activeStop.order.recipientName || activeStop.order.orderNumber}
                </span>
                <span className="inline-flex items-center gap-0.5 text-xs font-bold text-blue-600 shrink-0">
                  <span>ดูข้อมูล</span>
                  <ChevronUp className="w-3.5 h-3.5" />
                </span>
              </button>
            </div>
          )}

          {/* Empty Overlay when zero stops */}
          {!isLoading && counts.total === 0 && (
            <div className="absolute inset-x-4 bottom-4 z-[450] bg-white/95 backdrop-blur-md rounded-2xl border border-slate-200 shadow-lg p-4 text-center space-y-1 max-w-md mx-auto">
              <MapPin className="w-5 h-5 text-slate-400 mx-auto" />
              <p className="text-xs sm:text-sm font-bold text-slate-900">
                ยังไม่มีจุดจัดส่งสำหรับวันที่ {formatThaiShortDate(selectedDate)}
              </p>
              <p className="text-[11px] sm:text-xs text-slate-500">
                {canViewAllDrivers
                  ? 'เลือกวันอื่นที่มีแผนงานจัดส่งออนไลน์หรือบันทึกแผนในเมนูแผนงานจัดส่ง'
                  : `แสดงเฉพาะจุดจัดส่งที่มอบหมายให้ "${currentUser.name}"${
                      driverIdentity.primaryPlate ? ` (${driverIdentity.primaryPlate})` : ''
                    }`}
              </p>
            </div>
          )}
        </div>

        {/* Desktop Side Sequence Rail — Matches exact remaining viewport height */}
        <aside className="hidden lg:flex flex-col h-full min-h-0 bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
          {renderSequenceListContent(false)}
        </aside>
      </div>

      {/* Mobile Bottom Sheet Sequence Drawer (1A) */}
      {isSequenceDrawerOpen && (
        <div
          className="lg:hidden fixed inset-0 z-[1100] bg-slate-900/50 backdrop-blur-xs flex items-end"
          onClick={() => setIsSequenceDrawerOpen(false)}
        >
          <div
            className="bg-white w-full h-[80vh] rounded-t-3xl shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="pt-2.5 pb-1 flex justify-center shrink-0">
              <div className="w-10 h-1.5 rounded-full bg-slate-300" />
            </div>
            {renderSequenceListContent(true)}
          </div>
        </div>
      )}

      {/* Shared In-Map POD Confirmation Modal (3A) */}
      {podModalOrder && (
        <DriverPodModal
          order={podModalOrder}
          planDate={selectedDate}
          existingPod={podByOrderKey.get(podModalOrder.orderNumber.trim().toUpperCase())}
          needsTaxInvoice={Boolean(
            taxInvoiceMap.get(normalizeShopeeOrderNumber(podModalOrder.orderNumber)) ||
              podModalOrder.noteFlags?.needsTaxInvoice
          )}
          allPlanRows={allPlanRows}
          currentUser={currentUser}
          fleetVehicles={fleetVehicles}
          products={products}
          orders={orders}
          sheetsConfig={sheetsConfig}
          canSubmit={canSubmitPod}
          onClose={() => setPodModalOrder(null)}
          onSubmitted={handlePodSubmitted}
          onShowToast={onShowToast}
          onPreviewPhoto={(src) => setLightboxUrl(src)}
        />
      )}

      {/* Photo Lightbox */}
      {lightboxUrl && (
        <div
          className="fixed inset-0 z-[1300] bg-slate-950/85 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setLightboxUrl(null)}
        >
          <button
            type="button"
            onClick={() => setLightboxUrl(null)}
            aria-label="ปิดภาพขยาย"
            className="fixed top-4 right-4 min-h-[44px] min-w-[44px] rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-6 h-6" />
          </button>
          <img
            src={lightboxUrl}
            alt="หลักฐานการจัดส่ง"
            className="max-w-full max-h-[85vh] rounded-2xl shadow-2xl object-contain"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}

      {/* Full-Screen Urgent Delivery Cancellation Alert Modal */}
      <DriverUrgentCancelAlertModal
        unacknowledgedOrders={activeUrgentModalOrders}
        isAcknowledging={isAcknowledgingCancel}
        onAcknowledge={handleAcknowledgeUrgentCancels}
        driverName={currentUser.fullName || currentUser.name}
      />
    </div>
  );
};
