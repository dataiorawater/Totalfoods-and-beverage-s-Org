import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { logAuditEvent } from '../services/auditLogger';
import {
  Camera,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Loader2,
  MapPin,
  Navigation,
  Package,
  Phone,
  RefreshCw,
  Search,
  Share2,
  Trash2,
  Truck,
  Upload,
  UserCheck,
  X,
  XCircle,
  AlertTriangle,
  Calendar,
  Flag,
  Gauge,
} from 'lucide-react';
import {
  Customer,
  DriverDailyExpenseLogRecord,
  FleetVehicle,
  OnlineDeliveryPodRecord,
  OnlineDeliveryPodStatus,
  Order,
  Product,
  RoleDefinition,
  SheetsConfig,
  StaffUser,
} from '../types';
import {
  SALES_DELIVERY_PLAN_TAB_NAME,
  fetchAllDeliveryPlansFromSheet,
  fetchCustomersFromSheet,
  fetchDriverDailyExpenseLogsFromSheet,
  fetchOnlineDeliveryPodsFromSheet,
  fetchOnlineTaxInvoicesFromSheet,
  fetchOrdersFromSheet,
  fetchProductsFromSheet,
  loadLocalDriverDailyExpenseLogs,
  loadLocalOnlineDeliveryPods,
  mergeDriverDailyExpenseLogs,
  mergeOnlineDeliveryPods,
  resolveDomainSpreadsheetId,
  saveDriverDailyExpenseLogToSheet,
  saveLocalDriverDailyExpenseLogs,
  saveLocalOnlineDeliveryPods,
  updateOnlinePlanRowsInSheet,
  upsertOnlineDeliveryPodToSheet,
} from '../services/googleSheets';
import {
  DEFAULT_ONLINE_SPREADSHEET_ID,
  syncDriverPodToCompletedJobsSheet,
} from '../services/onlineDeliverySheet';
import {
  applyDeliveryPlanRealtimeDelta,
  applyPodRealtimeDelta,
  isSupabaseOnlineOpsPrimaryActive,
  subscribeOnlineOpsRealtime,
} from '../services/onlineOpsSupabaseService';
import {
  fetchCustomerLocationsFromSupabase,
  fetchOrdersByOrderNumbersFromSupabase,
  isSupabaseSalesPrimaryActive,
} from '../services/salesSupabaseService';
import {
  DEFAULT_ONLINE_PHOTO_FOLDER_ID,
  getDriveImageDisplayUrl,
  resolveOnlineDeliveryPhotoUrl,
  resolvePaymentProofPhotoUrl,
  uploadOnlineDeliveryPhotoToDrive,
} from '../services/googleDrive';
import {
  DriverPaymentCollectionDraft,
  RecordDriverPodPaymentInput,
  extractSalesOrderPaymentHint,
  recordDriverPodPaymentOutcome,
} from '../services/salesReceivablesService';
import { DriverPaymentCollectionSection } from './DriverPaymentCollectionSection';
import { hasPermission } from '../services/permissions';
import { publishNotificationToSupabase } from '../services/notificationService';
import {
  buildBulkDeferNotificationPayload,
  buildOnlinePodNotificationPayload,
} from '../utils/realtimeNotifications';
import {
  OnlineDeliveryStatus,
  OnlineGroupedOrder,
  OnlineOrderRawRow,
  extractCashOnDeliveryLabel,
  getNextWorkingDayMonSat,
  groupOnlineOrdersByPostalCode,
  isPiggybackSalesRow,
  isSalesMotocycleRow,
  isSavedTruckPlanRow,
  loadSkuPackRules,
  mapOnlineStatusToSalesStatus,
} from '../utils/onlineOrderCsv';
import {
  CARRYOVER_REASON_PRESETS,
  parseCarryoverMeta,
  stampCarryoverSellerNote,
} from '../utils/carryoverUtils';
import {
  ShopeeTaxInvoiceRecord,
  loadLocalShopeeTaxInvoices,
  mergeShopeeTaxInvoices,
  normalizeShopeeOrderNumber,
} from '../utils/shopeeTaxInvoice';
import {
  buildSalesCustomerLocationIndex,
  compressImageFile,
  resolveSalesCustomerNavigationHref,
  reverseGeocodeThaiCoords,
  stampDeliveryPhotoWatermark,
} from '../utils/geoUtils';
import {
  parseUrgentCancelMeta,
  stampDriverAckUrgentCancelSellerNote,
} from '../utils/urgentCancelUtils';
import {
  buildDriverProductSkuLookup,
  resolveDriverProductDisplayInfo,
} from '../utils/driverProductMatch';
import { getTodayBangkokIso, normalizeMatchToken } from '../utils/commonHelpers';
import {
  DriverReturnToWarehouseBanner,
  DriverUrgentCancelAlertModal,
} from './DriverUrgentCancelOverlay';
import {
  DriverDailyMileageModal,
  DriverMileageSubmitPayload,
} from './DriverDailyMileageModal';
import {
  DriverDailyMileageRecord,
  buildDriverDailyExpenseLogId,
  buildMergedExpenseLogWithMileage,
  expenseLogToDailyMileageRecord,
  extractMileageMetaFromExpenseLog,
  getDriverShiftDateIso,
  getLocalDriverDailyMileage,
  isDriverExpenseLogSubmitted,
  parseMileageNumber,
  saveLocalDriverDailyMileage,
  slugifyDriverLogKey,
} from '../utils/driverMileageUtils';
import { toTelHref } from '../utils/phoneUtils';

interface DriverOnlineDeliveryViewProps {
  currentUser: StaffUser;
  roleList: RoleDefinition[];
  fleetVehicles: FleetVehicle[];
  products?: Product[];
  orders?: Order[];
  customers?: Customer[];
  sheetsConfig: SheetsConfig;
  sheetsConnected: boolean;
  onShowToast?: (type: 'success' | 'error' | 'info', title: string, message?: string) => void;
  onSalesOrderStatusSynced?: (orderNumber: string, newStatus: import('../types').OrderStatus) => void;
  onSyncFleetMileage?: (plate: string, mileage?: number) => void;
  onNavigateToOnlineDelivery?: () => void;
  onNavigateToSummary?: () => void;
}

type FilterMode = 'all' | 'pending' | 'completed' | 'issue';
type PhotoSlotKey = 'product' | 'receipt' | 'location';

interface PhotoDraftState {
  product: string; // dataUrl (new) OR remote Drive URL (existing)
  receipt: string;
  location: string;
}

const DEFERRED_QUICK_REASONS = [
  'ติดต่อลูกค้าไม่ได้',
  'ไม่มีผู้รับหน้างาน',
  'ลูกค้าขอเลื่อนวันส่ง',
  'นอกเวลาทำการ / ปิดทำการ',
  'ที่อยู่ไม่ชัดเจน / หาไม่พบ',
];

const CANCELLED_QUICK_REASONS = [
  'ลูกค้าปฏิเสธรับสินค้า',
  'ลูกค้าขอยกเลิกออเดอร์',
  'สินค้าชำรุดระหว่างขนส่ง',
];

function formatThaiShortDate(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split('-').map(Number);
  const months = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  return `${d} ${months[(m - 1) % 12]} ${y + 543}`;
}

function getBangkokDateTimeDisplays(date = new Date()): {
  iso: string;
  dateDisplay: string;
  timeDisplay: string;
} {
  const utc = date.getTime() + date.getTimezoneOffset() * 60000;
  const bkk = new Date(utc + 7 * 3600000);
  const dd = String(bkk.getDate()).padStart(2, '0');
  const mm = String(bkk.getMonth() + 1).padStart(2, '0');
  const yyyy = bkk.getFullYear();
  const hh = String(bkk.getHours()).padStart(2, '0');
  const min = String(bkk.getMinutes()).padStart(2, '0');
  const sec = String(bkk.getSeconds()).padStart(2, '0');
  return {
    iso: date.toISOString(),
    dateDisplay: `${dd}/${mm}/${yyyy}`,
    timeDisplay: `${hh}:${min}:${sec}`,
  };
}

function computeWaterSizeBreakdown(order: OnlineGroupedOrder): {
  qty350ml: number;
  qty600ml: number;
  qty1500ml: number;
  totalPacks: number;
  skuSummary: string;
  itemsSummary: string;
} {
  let qty350ml = 0;
  let qty600ml = 0;
  let qty1500ml = 0;
  const skuSet: string[] = [];
  const itemParts: string[] = [];

  for (const it of order.items) {
    const skuUpper = String(it.sku || '').trim().toUpperCase();
    const nameLower = String(it.productName || '').trim().toLowerCase();
    if (skuUpper && !skuSet.includes(skuUpper)) skuSet.push(skuUpper);
    itemParts.push(
      `${skuUpper || it.productName} ×${it.quantity}${!it.isNonWater && it.totalPacks > 0 ? ` (${it.totalPacks} แพค)` : ''}`
    );

    if (it.isNonWater || it.totalPacks <= 0) continue;

    if (
      skuUpper.startsWith('IORA013') ||
      nameLower.includes('คละ 3') ||
      nameLower.includes('3 ไซส์') ||
      nameLower.includes('คละขนาด')
    ) {
      const third = Math.floor(it.totalPacks / 3);
      const rem = it.totalPacks - third * 3;
      qty350ml += third;
      qty600ml += third + rem;
      qty1500ml += third;
    } else if (skuUpper.startsWith('IORA001') || nameLower.includes('350')) {
      qty350ml += it.totalPacks;
    } else if (skuUpper.startsWith('IORA009') || nameLower.includes('1500') || nameLower.includes('1.5')) {
      qty1500ml += it.totalPacks;
    } else if (skuUpper.startsWith('IORA005') || nameLower.includes('600')) {
      qty600ml += it.totalPacks;
    } else {
      qty600ml += it.totalPacks;
    }
  }

  return {
    qty350ml,
    qty600ml,
    qty1500ml,
    totalPacks: qty350ml + qty600ml + qty1500ml || order.totalPacks,
    skuSummary: skuSet.join(', '),
    itemsSummary: itemParts.join(' | '),
  };
}

function getPodStatusMeta(status: OnlineDeliveryStatus | OnlineDeliveryPodStatus) {
  switch (status) {
    case 'completed':
      return {
        label: 'จัดส่งสำเร็จ',
        textClass: 'text-emerald-700',
        dotClass: 'bg-emerald-500',
        surfaceClass: 'bg-emerald-50/70 border-emerald-200/80',
      };
    case 'deferred':
      return {
        label: 'เลื่อนส่ง',
        textClass: 'text-amber-700',
        dotClass: 'bg-amber-500',
        surfaceClass: 'bg-amber-50/70 border-amber-200/80',
      };
    case 'cancelled':
      return {
        label: 'ยกเลิก / ตีกลับ',
        textClass: 'text-rose-700',
        dotClass: 'bg-rose-500',
        surfaceClass: 'bg-rose-50/70 border-rose-200/80',
      };
    case 'delivering':
      return {
        label: 'กำลังจัดส่ง',
        textClass: 'text-blue-700',
        dotClass: 'bg-blue-500',
        surfaceClass: 'bg-blue-50/60 border-blue-200/80',
      };
    default:
      return {
        label: 'รอจัดส่ง',
        textClass: 'text-slate-600',
        dotClass: 'bg-slate-400',
        surfaceClass: 'bg-white border-slate-200/80',
      };
  }
}

function resolvePreviewImageSrc(rawUrl: string): string {
  if (!rawUrl) return '';
  if (rawUrl.startsWith('data:')) return rawUrl;
  return getDriveImageDisplayUrl(rawUrl, 800) || rawUrl;
}

export const DriverOnlineDeliveryView: React.FC<DriverOnlineDeliveryViewProps> = ({
  currentUser,
  roleList,
  fleetVehicles,
  products = [],
  orders = [],
  customers = [],
  sheetsConfig,
  sheetsConnected,
  onShowToast,
  onSalesOrderStatusSynced,
  onSyncFleetMileage,
  onNavigateToOnlineDelivery,
  onNavigateToSummary,
}) => {
  const canViewAllDrivers = useMemo(
    () => hasPermission(currentUser, 'driver_jobs:view_all', roleList),
    [currentUser, roleList]
  );
  const canSubmitPod = useMemo(
    () => hasPermission(currentUser, 'driver_jobs:submit', roleList),
    [currentUser, roleList]
  );
  const canOpenOnlineDelivery = useMemo(
    () => hasPermission(currentUser, 'online_delivery:view', roleList),
    [currentUser, roleList]
  );

  // Operational shift date (resets daily at 05:00 AM Bangkok time)
  const [currentShiftDate, setCurrentShiftDate] = useState<string>(() => getDriverShiftDateIso());
  const isDriverMileageEnforced = sheetsConfig?.requireDriverDailyMileage !== false;
  const isDriverSubjectToMileage = !canViewAllDrivers && canSubmitPod;
  const driverMileageKey = useMemo(
    () => slugifyDriverLogKey(currentUser.username || currentUser.name || currentUser.id),
    [currentUser.username, currentUser.name, currentUser.id]
  );

  // State
  const [selectedDate, setSelectedDate] = useState<string>(getTodayBangkokIso);
  const [allPlanRows, setAllPlanRows] = useState<OnlineOrderRawRow[]>([]);
  const [hasLoadedPlanOnce, setHasLoadedPlanOnce] = useState<boolean>(false);
  const [podRecords, setPodRecords] = useState<OnlineDeliveryPodRecord[]>(() =>
    loadLocalOnlineDeliveryPods()
  );
  const [expenseLogs, setExpenseLogs] = useState<DriverDailyExpenseLogRecord[]>(() =>
    loadLocalDriverDailyExpenseLogs()
  );
  const [dailyMileage, setDailyMileage] = useState<DriverDailyMileageRecord | null>(() =>
    getLocalDriverDailyMileage(
      getDriverShiftDateIso(),
      slugifyDriverLogKey(currentUser.username || currentUser.name || currentUser.id)
    )
  );
  const [hasHydratedDailyMileage, setHasHydratedDailyMileage] = useState<boolean>(() =>
    Boolean(
      getLocalDriverDailyMileage(
        getDriverShiftDateIso(),
        slugifyDriverLogKey(currentUser.username || currentUser.name || currentUser.id)
      )?.startMileage
    )
  );
  const [manualMileageModalMode, setManualMileageModalMode] = useState<'start' | 'end' | null>(null);
  const [isSubmittingMileage, setIsSubmittingMileage] = useState<boolean>(false);
  const expenseLogsLoadedShiftRef = useRef<string>('');
  const [taxInvoiceMap, setTaxInvoiceMap] = useState<Map<string, ShopeeTaxInvoiceRecord>>(() => {
    const localList = loadLocalShopeeTaxInvoices();
    const map = new Map<string, ShopeeTaxInvoiceRecord>();
    localList.forEach((rec) => {
      const k = normalizeShopeeOrderNumber(rec.orderNumber);
      if (k) map.set(k, rec);
    });
    return map;
  });

  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<string>('');

  // Admin / Dispatcher driver preview selector ('__all__' or exact assignedDriver string)
  const [adminDriverFilter, setAdminDriverFilter] = useState<string>('__all__');
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // POD Modal state
  const [activeOrder, setActiveOrder] = useState<OnlineGroupedOrder | null>(null);
  const [podStatus, setPodStatus] = useState<OnlineDeliveryPodStatus>('completed');
  const [driverNote, setDriverNote] = useState<string>('');
  const [photoDrafts, setPhotoDrafts] = useState<PhotoDraftState>({
    product: '',
    receipt: '',
    location: '',
  });
  const [photoUploadState, setPhotoUploadState] = useState<
    Record<PhotoSlotKey, 'idle' | 'uploading' | 'done'>
  >({
    product: 'idle',
    receipt: 'idle',
    location: 'idle',
  });
  const [gpsCoords, setGpsCoords] = useState<{ lat: number; lng: number; accuracy?: number } | null>(null);
  const [gpsLocationName, setGpsLocationName] = useState<string>('');
  const gpsCoordsRef = useRef<{ lat: number; lng: number; accuracy?: number } | null>(null);
  const gpsLocationNameRef = useRef<string>('');
  const rawPhotoDraftsRef = useRef<PhotoDraftState>({ product: '', receipt: '', location: '' });
  const [isCapturingGps, setIsCapturingGps] = useState<boolean>(false);
  const [gpsError, setGpsError] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [submitStepLabel, setSubmitStepLabel] = useState<string>('');
  const [copiedTextFlag, setCopiedTextFlag] = useState<string | null>(null);
  const [paymentDraft, setPaymentDraft] = useState<DriverPaymentCollectionDraft>({
    choice: '',
    method: 'cash',
    collectedAmountInput: '',
    proofPhotoUrl: '',
    unpaidReason: '',
    note: '',
  });
  const [paymentProofUploadState, setPaymentProofUploadState] = useState<
    'idle' | 'uploading' | 'done' | 'error'
  >('idle');
  const rawPaymentProofPhotoRef = useRef<string>('');

  const [fetchedSalesCustomers, setFetchedSalesCustomers] = useState<Customer[]>([]);
  const [fetchedSalesOrders, setFetchedSalesOrders] = useState<Order[]>([]);
  const [salesLocationRefreshTick, setSalesLocationRefreshTick] = useState<number>(0);
  const salesCustomersLoadedRef = useRef<boolean>(false);
  const loadedSalesOrderNumbersRef = useRef<Set<string>>(new Set());

  const effectiveCustomers = useMemo(
    () => (customers.length > 0 ? customers : fetchedSalesCustomers),
    [customers, fetchedSalesCustomers]
  );

  const effectiveOrders = useMemo(() => {
    if (orders.length === 0) return fetchedSalesOrders;
    if (fetchedSalesOrders.length === 0) return orders;
    const merged = new Map<string, Order>();
    for (const o of fetchedSalesOrders) {
      const k = String(o.orderNumber || '').trim().toUpperCase();
      if (k) merged.set(k, o);
    }
    for (const o of orders) {
      const k = String(o.orderNumber || '').trim().toUpperCase();
      if (k) merged.set(k, o);
    }
    return Array.from(merged.values());
  }, [orders, fetchedSalesOrders]);

  const salesCustomerLocationIndex = useMemo(
    () => buildSalesCustomerLocationIndex(effectiveCustomers),
    [effectiveCustomers]
  );

  const salesOrderByNumberMap = useMemo(() => {
    const map = new Map<string, Order>();
    for (const o of effectiveOrders) {
      const key = String(o.orderNumber || '').trim().toUpperCase();
      if (key) map.set(key, o);
    }
    return map;
  }, [effectiveOrders]);

  const activeOrderPaymentHint = useMemo(
    () => (activeOrder ? extractSalesOrderPaymentHint(activeOrder, effectiveOrders) : null),
    [activeOrder, effectiveOrders]
  );

  // Instant-save background sync queue (optimistic UI + parallel cloud sync + safe retry)
  interface BackgroundPodSyncJob {
    orderKey: string;
    orderNumber: string;
    recipientName: string;
    planDate: string;
    podStatus: OnlineDeliveryPodStatus;
    statusLabel: string;
    driverName: string;
    photoDrafts: PhotoDraftState;
    basePod: OnlineDeliveryPodRecord;
    updatedPlanRows: OnlineOrderRawRow[];
    paymentSync?: RecordDriverPodPaymentInput;
    status: 'syncing' | 'error';
    errorMessage?: string;
  }
  const [bgSyncJobs, setBgSyncJobs] = useState<BackgroundPodSyncJob[]>([]);
  const bgSyncJobsRef = useRef<BackgroundPodSyncJob[]>([]);
  const commitBgSyncJobs = useCallback(
    (updater: (prev: BackgroundPodSyncJob[]) => BackgroundPodSyncJob[]) => {
      const next = updater(bgSyncJobsRef.current);
      bgSyncJobsRef.current = next;
      setBgSyncJobs(next);
    },
    []
  );

  // Photo lightbox modal & catalog products from Total_DB_Main -> Products
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [sheetProducts, setSheetProducts] = useState<Product[]>(products);
  useEffect(() => {
    if (products.length > 0) {
      setSheetProducts(products);
    }
  }, [products]);

  const effectiveProducts = sheetProducts.length > 0 ? sheetProducts : products;
  const productSkuLookup = useMemo(
    () => buildDriverProductSkuLookup(effectiveProducts),
    [effectiveProducts]
  );
  const resolveProductName = useCallback(
    (sku?: string, fallbackProductName?: string) =>
      resolveDriverProductDisplayInfo(sku, fallbackProductName, productSkuLookup),
    [productSkuLookup]
  );

  const cameraInputRefs = useRef<Record<PhotoSlotKey, HTMLInputElement | null>>({
    product: null,
    receipt: null,
    location: null,
  });
  const galleryInputRefs = useRef<Record<PhotoSlotKey, HTMLInputElement | null>>({
    product: null,
    receipt: null,
    location: null,
  });

  // Identity tokens for strict driver isolation (2A)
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
      const plate = normalizeMatchToken(v.plateNumber);
      const drv = normalizeMatchToken(v.driverName);
      if (plate) tokens.add(plate);
      if (drv) tokens.add(drv);
    });

    const primaryVehicle = matchedVehicles[0];
    return {
      tokens: Array.from(tokens),
      primaryPlate: primaryVehicle?.plateNumber || '',
      primaryPhone: primaryVehicle?.driverPhone || '',
    };
  }, [currentUser.name, currentUser.username, fleetVehicles]);

  const matchesCurrentDriver = useCallback(
    (assignedDriverRaw?: string): boolean => {
      const assigned = normalizeMatchToken(assignedDriverRaw);
      if (!assigned) return false;
      for (const tok of driverIdentity.tokens) {
        if (!tok) continue;
        if (assigned === tok) return true;
        if (tok.length >= 3 && assigned.length >= 3 && (assigned.includes(tok) || tok.includes(assigned))) {
          return true;
        }
      }
      return false;
    },
    [driverIdentity.tokens]
  );

  const onlineOpsSpreadsheetId = useMemo(
    () => resolveDomainSpreadsheetId(sheetsConfig, 'onlineOps'),
    [sheetsConfig]
  );
  const coreSpreadsheetId = useMemo(
    () => resolveDomainSpreadsheetId(sheetsConfig, 'core'),
    [sheetsConfig]
  );
  const salesSpreadsheetId = useMemo(
    () => resolveDomainSpreadsheetId(sheetsConfig, 'sales'),
    [sheetsConfig]
  );

  // Extract unique parent order numbers for Pre-Order & Motocycle rows in the current plan
  const salesParentOrderNumbers = useMemo(() => {
    const keys = new Set<string>();
    for (const row of allPlanRows) {
      if (!isPiggybackSalesRow(row)) continue;
      const clean = String(row.orderNumber || '').trim().toUpperCase();
      if (!clean) continue;
      keys.add(clean.replace(/-D\d+$/i, '').trim());
    }
    return Array.from(keys).sort();
  }, [allPlanRows]);

  // Background lightweight loader for Driver accounts where App.tsx does not pre-load sales tables
  useEffect(() => {
    if (salesParentOrderNumbers.length === 0) return;

    const needCustomers = customers.length === 0 && !salesCustomersLoadedRef.current;
    const missingOrderNumbers = salesParentOrderNumbers.filter(
      (ordNo) =>
        !salesOrderByNumberMap.has(ordNo) && !loadedSalesOrderNumbersRef.current.has(ordNo)
    );
    if (!needCustomers && missingOrderNumbers.length === 0) return;

    let cancelled = false;
    let committedCustomers = false;
    let committedOrders = false;
    if (needCustomers) salesCustomersLoadedRef.current = true;
    missingOrderNumbers.forEach((n) => loadedSalesOrderNumbersRef.current.add(n));

    void (async () => {
      try {
        const useSupabaseSales = await isSupabaseSalesPrimaryActive();
        const tasks: Promise<void>[] = [];

        if (needCustomers) {
          tasks.push(
            (async () => {
              try {
                const list = useSupabaseSales
                  ? await fetchCustomerLocationsFromSupabase()
                  : salesSpreadsheetId
                  ? await fetchCustomersFromSheet(salesSpreadsheetId)
                  : [];
                if (!cancelled) {
                  committedCustomers = true;
                  if (list.length > 0) {
                    setFetchedSalesCustomers(list);
                  }
                }
              } catch {
                salesCustomersLoadedRef.current = false;
              }
            })()
          );
        }

        if (missingOrderNumbers.length > 0) {
          tasks.push(
            (async () => {
              try {
                const list = useSupabaseSales
                  ? await fetchOrdersByOrderNumbersFromSupabase(missingOrderNumbers)
                  : salesSpreadsheetId
                  ? await fetchOrdersFromSheet(sheetsConfig)
                  : [];
                if (!cancelled) {
                  committedOrders = true;
                  if (list.length > 0) {
                    setFetchedSalesOrders((prev) => {
                      const map = new Map<string, Order>();
                      for (const o of prev) {
                        const k = String(o.orderNumber || '').trim().toUpperCase();
                        if (k) map.set(k, o);
                      }
                      for (const o of list) {
                        const k = String(o.orderNumber || '').trim().toUpperCase();
                        if (k) map.set(k, o);
                      }
                      return Array.from(map.values());
                    });
                  }
                }
              } catch {
                missingOrderNumbers.forEach((n) => loadedSalesOrderNumbersRef.current.delete(n));
              }
            })()
          );
        }

        await Promise.all(tasks);
      } catch {
        if (needCustomers) salesCustomersLoadedRef.current = false;
        missingOrderNumbers.forEach((n) => loadedSalesOrderNumbersRef.current.delete(n));
      }
    })();

    return () => {
      cancelled = true;
      if (needCustomers && !committedCustomers) {
        salesCustomersLoadedRef.current = false;
      }
      if (missingOrderNumbers.length > 0 && !committedOrders) {
        missingOrderNumbers.forEach((n) => loadedSalesOrderNumbersRef.current.delete(n));
      }
    };
  }, [
    salesParentOrderNumbers,
    customers.length,
    salesOrderByNumberMap,
    salesSpreadsheetId,
    sheetsConfig,
    salesLocationRefreshTick,
  ]);

  const productsLoadedRef = useRef<boolean>(false);
  const [supabaseRealtimeActive, setSupabaseRealtimeActive] = useState<boolean>(false);
  const pendingRealtimeRefreshRef = useRef<boolean>(false);

  // Load plan + PODs + tax invoices + catalog Products from Total_DB_Main
  const loadData = useCallback(
    async (silent = false) => {
      if (!silent) {
        salesCustomersLoadedRef.current = false;
        loadedSalesOrderNumbersRef.current.clear();
        setSalesLocationRefreshTick((t) => t + 1);
      }
      const useSupabase = await isSupabaseOnlineOpsPrimaryActive();
      if (useSupabase) setSupabaseRealtimeActive(true);
      if (!onlineOpsSpreadsheetId && !useSupabase) {
        setLoadError('ยังไม่ได้เชื่อมต่อฐานข้อมูลจัดส่งออนไลน์ กรุณาติดต่อผู้ดูแลระบบ');
        return;
      }
      if (!silent) setIsLoading(true);
      setLoadError(null);
      try {
        const shouldFetchProducts = Boolean(coreSpreadsheetId) && (!silent || !productsLoadedRef.current);
        const shouldFetchExpenseLogs = !silent || expenseLogsLoadedShiftRef.current !== currentShiftDate;
        const [planRows, remotePodsResult, remoteTax, remoteProducts, remoteExpenseLogs] = await Promise.all([
          fetchAllDeliveryPlansFromSheet(onlineOpsSpreadsheetId),
          fetchOnlineDeliveryPodsFromSheet(onlineOpsSpreadsheetId, { throwOnError: true }).catch(
            () => null
          ),
          fetchOnlineTaxInvoicesFromSheet(onlineOpsSpreadsheetId).catch(() => []),
          shouldFetchProducts
            ? fetchProductsFromSheet(coreSpreadsheetId).catch(() => [])
            : Promise.resolve([]),
          shouldFetchExpenseLogs
            ? fetchDriverDailyExpenseLogsFromSheet(onlineOpsSpreadsheetId, { throwOnError: true }).catch(
                () => null
              )
            : Promise.resolve(null),
        ]);

        // Protect optimistic rows for orders currently syncing in background from being reverted by auto-poll
        const activeSyncByOrder = new Map<string, BackgroundPodSyncJob>();
        for (const job of bgSyncJobsRef.current) {
          activeSyncByOrder.set(job.orderKey, job);
        }
        if (activeSyncByOrder.size === 0) {
          setAllPlanRows(planRows);
        } else {
          setAllPlanRows(
            planRows.map((row) => {
              const key = String(row.orderNumber || '').trim().toUpperCase();
              const job = activeSyncByOrder.get(key);
              if (!job || row.planDate !== job.planDate) return row;
              const optimisticMatch = job.updatedPlanRows.find(
                (ur) =>
                  (row.sheetsRowIndex && ur.sheetsRowIndex === row.sheetsRowIndex) ||
                  (ur.sku === row.sku &&
                    ur.productName === row.productName &&
                    ur.quantity === row.quantity)
              );
              if (optimisticMatch) return optimisticMatch;
              return job.updatedPlanRows[0]
                ? {
                    ...row,
                    planDate: job.updatedPlanRows[0].planDate,
                    deliveryStatus: job.updatedPlanRows[0].deliveryStatus,
                    assignedRoute: job.updatedPlanRows[0].assignedRoute,
                    assignedDriver: job.updatedPlanRows[0].assignedDriver,
                    sellerNote: job.updatedPlanRows[0].sellerNote,
                  }
                : row;
            })
          );
        }
        setHasLoadedPlanOnce(true);

        if (Array.isArray(remoteProducts) && remoteProducts.length > 0) {
          productsLoadedRef.current = true;
          setSheetProducts(remoteProducts);
        }

        if (remoteExpenseLogs !== null) {
          const mergedExpenses = mergeDriverDailyExpenseLogs(
            remoteExpenseLogs,
            loadLocalDriverDailyExpenseLogs()
          );
          setExpenseLogs(mergedExpenses);
          saveLocalDriverDailyExpenseLogs(mergedExpenses);
          expenseLogsLoadedShiftRef.current = currentShiftDate;
        }
        if (shouldFetchExpenseLogs) {
          setHasHydratedDailyMileage(true);
        }

        const mergedPods = mergeOnlineDeliveryPods(
          remotePodsResult ?? [],
          loadLocalOnlineDeliveryPods(),
          { remoteAuthoritative: remotePodsResult !== null }
        );
        setPodRecords(mergedPods);
        saveLocalOnlineDeliveryPods(mergedPods);

        if (remoteTax.length > 0) {
          setTaxInvoiceMap((prev) => {
            const mergedList = mergeShopeeTaxInvoices(Array.from(prev.values()), remoteTax);
            const nextMap = new Map<string, ShopeeTaxInvoiceRecord>();
            mergedList.forEach((rec) => {
              const k = normalizeShopeeOrderNumber(rec.orderNumber);
              if (k) nextMap.set(k, rec);
            });
            return nextMap;
          });
        }

        // If selected date has no saved truck-plan rows yet, gently jump to the latest date that has saved rows for this driver
        const todayIso = getTodayBangkokIso();
        const savedPlanRowsOnly = planRows.filter((r) => isSavedTruckPlanRow(r));
        setSelectedDate((prevDate) => {
          const hasRowsForPrev = savedPlanRowsOnly.some((r) => r.planDate === prevDate);
          if (hasRowsForPrev) return prevDate;
          const driverScoped = canViewAllDrivers
            ? savedPlanRowsOnly
            : savedPlanRowsOnly.filter((r) => matchesCurrentDriver(r.assignedDriver));
          const availableDates = Array.from(
            new Set(driverScoped.map((r) => r.planDate).filter((d): d is string => Boolean(d)))
          ).sort((a, b) => b.localeCompare(a));
          if (availableDates.includes(todayIso)) return todayIso;
          return availableDates[0] || prevDate;
        });

        setLastRefreshedAt(
          new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })
        );
      } catch (err: any) {
        setLoadError(err?.message || 'ไม่สามารถโหลดแผนจัดส่งออนไลน์จาก Google Sheets ได้');
        setHasHydratedDailyMileage(true);
      } finally {
        if (!silent) setIsLoading(false);
      }
    },
    [onlineOpsSpreadsheetId, coreSpreadsheetId, canViewAllDrivers, matchesCurrentDriver, currentShiftDate]
  );

  useEffect(() => {
    loadData(false);
  }, [loadData]);

  // Monitor 05:00 AM Bangkok operational day reset (lightweight local clock check, zero network calls until rollover)
  useEffect(() => {
    const checkRollover = () => {
      const nextShiftDate = getDriverShiftDateIso();
      setCurrentShiftDate((prev) => {
        if (prev !== nextShiftDate) {
          expenseLogsLoadedShiftRef.current = '';
          return nextShiftDate;
        }
        return prev;
      });
    };
    const timer = window.setInterval(checkRollover, 60_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') checkRollover();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  // Reconcile current driver's daily mileage record for currentShiftDate from both local cache and cloud expenseLogs
  useEffect(() => {
    const expectedLogId = buildDriverDailyExpenseLogId(
      currentShiftDate,
      currentUser.username || currentUser.name || currentUser.id
    );
    const userNameTok = normalizeMatchToken(currentUser.name);
    const userUsernameTok = normalizeMatchToken(currentUser.username);

    const matchingExpenseLog = expenseLogs.find((rec) => {
      if (rec.logDate !== currentShiftDate) return false;
      if (rec.logId === expectedLogId) return true;
      const recUserTok = normalizeMatchToken(rec.driverUsername);
      const recNameTok = normalizeMatchToken(rec.driverName);
      if (userUsernameTok && recUserTok && recUserTok === userUsernameTok) return true;
      if (userNameTok && recNameTok && recNameTok === userNameTok) return true;
      return false;
    });

    const localRec = getLocalDriverDailyMileage(currentShiftDate, driverMileageKey);
    const remoteRec = matchingExpenseLog
      ? expenseLogToDailyMileageRecord(matchingExpenseLog, driverMileageKey)
      : null;

    if (!localRec && !remoteRec) {
      setDailyMileage(null);
      return;
    }

    const startMileage = remoteRec?.startMileage || localRec?.startMileage || '';
    const startMileagePhoto = remoteRec?.startMileagePhoto || localRec?.startMileagePhoto || '';
    const startRecordedAt = remoteRec?.startRecordedAt || localRec?.startRecordedAt || '';
    const endMileage = remoteRec?.endMileage || localRec?.endMileage || '';
    const endMileagePhoto = remoteRec?.endMileagePhoto || localRec?.endMileagePhoto || '';
    const endRecordedAt = remoteRec?.endRecordedAt || localRec?.endRecordedAt || '';
    const startNum = parseMileageNumber(startMileage);
    const endNum = parseMileageNumber(endMileage);
    const totalDistanceKm =
      startNum > 0 && endNum >= startNum ? Math.round(endNum - startNum) : 0;

    if (!startMileage && !endMileage) {
      setDailyMileage(null);
      return;
    }

    const merged: DriverDailyMileageRecord = {
      shiftDate: currentShiftDate,
      driverKey: driverMileageKey,
      driverUsername: currentUser.username || remoteRec?.driverUsername || localRec?.driverUsername || '',
      driverName: currentUser.name || remoteRec?.driverName || localRec?.driverName || '',
      vehiclePlate:
        remoteRec?.vehiclePlate || localRec?.vehiclePlate || driverIdentity.primaryPlate || '',
      startMileage,
      startMileagePhoto,
      startRecordedAt,
      endMileage,
      endMileagePhoto,
      endRecordedAt,
      totalDistanceKm,
      shiftClosed: Boolean(endMileage),
      updatedAt: remoteRec?.updatedAt || localRec?.updatedAt || new Date().toISOString(),
    };

    setDailyMileage(merged);
    saveLocalDriverDailyMileage(merged);
  }, [
    currentShiftDate,
    driverMileageKey,
    expenseLogs,
    currentUser.id,
    currentUser.name,
    currentUser.username,
    driverIdentity.primaryPlate,
  ]);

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
          void loadData(true);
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

    const triggerSilentSync = (forceMinGapMs = focusMinGapMs, forceNow = false) => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (!forceNow && now - lastAutoSyncTsRef.current < forceMinGapMs) return;
      pendingRealtimeRefreshRef.current = false;
      lastAutoSyncTsRef.current = now;
      void loadData(true);
    };

    const intervalId = window.setInterval(() => triggerSilentSync(pollMinGapMs), pollIntervalMs);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        const hadPending = pendingRealtimeRefreshRef.current;
        triggerSilentSync(focusMinGapMs, hadPending);
      }
    };
    const onWindowFocus = () => {
      const hadPending = pendingRealtimeRefreshRef.current;
      triggerSilentSync(focusMinGapMs, hadPending);
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('focus', onWindowFocus);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('focus', onWindowFocus);
    };
  }, [onlineOpsSpreadsheetId, supabaseRealtimeActive, loadData]);

  // Realtime cross-device delta updates from Supabase (plan, POD, tax invoices, expense logs) — zero full-table refetch!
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
        const activeSyncOrderKeys = new Set(bgSyncJobsRef.current.map((j) => j.orderKey));
        let next = prev;
        for (const item of batch) {
          if (item.record && activeSyncOrderKeys.size > 0) {
            const ordKey = String(item.record.orderNumber || '').trim().toUpperCase();
            if (activeSyncOrderKeys.has(ordKey)) continue;
          }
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
        onDriverExpenseLogEvent: (type, record, deletedId) => {
          if (!active) return;
          if (type === 'DELETE' && deletedId) {
            setExpenseLogs((prev) => {
              const next = prev.filter((item) => item.logId !== deletedId);
              saveLocalDriverDailyExpenseLogs(next);
              return next;
            });
          } else if (record) {
            setExpenseLogs((prev) => {
              const next = mergeDriverDailyExpenseLogs([record], prev);
              saveLocalDriverDailyExpenseLogs(next);
              return next;
            });
          }
        },
      });
    });

    return () => {
      active = false;
      if (planFlushTimer !== null) window.clearTimeout(planFlushTimer);
      if (unsubscribe) unsubscribe();
    };
  }, []);

  // Distinct available dates for quick date picker (ONLY rows from saved truck plans)
  const availablePlanDates = useMemo(() => {
    const dispatchedRows = allPlanRows.filter((r) => isSavedTruckPlanRow(r));
    const scoped = canViewAllDrivers
      ? dispatchedRows
      : dispatchedRows.filter((r) => matchesCurrentDriver(r.assignedDriver));
    const dateCounts = new Map<string, number>();
    for (const r of scoped) {
      if (!r.planDate) continue;
      dateCounts.set(r.planDate, (dateCounts.get(r.planDate) || 0) + 1);
    }
    return Array.from(dateCounts.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .slice(0, 7)
      .map(([date, rowCount]) => ({ date, rowCount }));
  }, [allPlanRows, canViewAllDrivers, matchesCurrentDriver]);

  // Rows for selected date (ONLY rows whose truck plan has been saved/dispatched)
  const dateRows = useMemo(
    () =>
      allPlanRows.filter(
        (r) => r.planDate === selectedDate && isSavedTruckPlanRow(r)
      ),
    [allPlanRows, selectedDate]
  );

  // Distinct drivers present on selected date (for admin switcher)
  const dateDriverOptions = useMemo(() => {
    const map = new Map<string, number>();
    const seenOrders = new Set<string>();
    for (const r of dateRows) {
      const drv = String(r.assignedDriver || '').trim();
      if (!drv) continue;
      const ordKey = `${drv}::${String(r.orderNumber || '').toUpperCase()}`;
      if (seenOrders.has(ordKey)) continue;
      seenOrders.add(ordKey);
      map.set(drv, (map.get(drv) || 0) + 1);
    }
    return Array.from(map.entries())
      .map(([name, stopCount]) => ({ name, stopCount }))
      .sort((a, b) => a.name.localeCompare(b.name, 'th'));
  }, [dateRows]);

  // Scoped rows for current user (strictly locked to own orders unless canViewAllDrivers)
  const scopedDateRows = useMemo(() => {
    if (!canViewAllDrivers) {
      return dateRows.filter((r) => matchesCurrentDriver(r.assignedDriver));
    }
    if (adminDriverFilter === '__all__') {
      return dateRows.filter((r) => Boolean(String(r.assignedDriver || '').trim()));
    }
    return dateRows.filter(
      (r) => String(r.assignedDriver || '').trim() === adminDriverFilter
    );
  }, [dateRows, canViewAllDrivers, matchesCurrentDriver, adminDriverFilter]);

  // Group multi-SKU rows into delivery stops using the same grouping logic as dispatcher plan
  const groupedStops = useMemo(() => {
    const skuRules = loadSkuPackRules();
    const { groupedOrders } = groupOnlineOrdersByPostalCode(scopedDateRows, {
      planDateIso: selectedDate,
      skuRules,
    });
    // Sort by route -> postal code -> SLA priority -> orderNumber
    return [...groupedOrders].sort((a, b) => {
      const routeCmp = (a.assignedRoute || '').localeCompare(b.assignedRoute || '', 'th');
      if (routeCmp !== 0) return routeCmp;
      const zipCmp = (a.postalCode || '').localeCompare(b.postalCode || '');
      if (zipCmp !== 0) return zipCmp;
      const slaCmp = (a.sla?.priorityRank ?? 3) - (b.sla?.priorityRank ?? 3);
      if (slaCmp !== 0) return slaCmp;
      return a.orderNumber.localeCompare(b.orderNumber);
    });
  }, [scopedDateRows, selectedDate]);

  // Map orderNumber -> latest POD for selectedDate
  const podByOrderKey = useMemo(() => {
    const map = new Map<string, OnlineDeliveryPodRecord>();
    for (const p of podRecords) {
      if (p.planDate && p.planDate !== selectedDate) continue;
      const key = String(p.orderNumber || '').trim().toUpperCase();
      if (!key) continue;
      if (!map.has(key)) map.set(key, p);
    }
    return map;
  }, [podRecords, selectedDate]);

  // Effective status for each stop (completed POD wins; else Admin urgent cancel wins; else live active plan wins over older synced deferred POD)
  const getEffectiveStatus = useCallback(
    (ord: OnlineGroupedOrder): OnlineDeliveryStatus => {
      const pod = podByOrderKey.get(ord.orderNumber.trim().toUpperCase());
      if (pod?.status === 'completed') return 'completed';
      if (ord.deliveryStatus === 'cancelled') return 'cancelled';
      if (pod?.status === 'cancelled') return 'cancelled';
      if (
        pod?.status === 'deferred' &&
        pod.sheetsRowIndex &&
        (ord.deliveryStatus === 'pending' ||
          ord.deliveryStatus === 'delivering' ||
          ord.deliveryStatus === 'carryover')
      ) {
        return ord.deliveryStatus;
      }
      if (pod) return pod.status;
      return ord.deliveryStatus || 'pending';
    },
    [podByOrderKey]
  );

  // Urgent cancelled orders assigned to this driver (excluded from active queue, shown in return-to-warehouse tray & alert modal)
  const cancelledStops = useMemo(
    () => groupedStops.filter((ord) => getEffectiveStatus(ord) === 'cancelled'),
    [groupedStops, getEffectiveStatus]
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

  const handleAcknowledgeUrgentCancels = useCallback(
    async (ordersToAck: OnlineGroupedOrder[]) => {
      if (ordersToAck.length === 0) return;
      const spreadsheetId = onlineOpsSpreadsheetId || DEFAULT_ONLINE_SPREADSHEET_ID;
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
        // Optimistic update so modal closes immediately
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
        void loadData(true);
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
      loadData,
    ]
  );

  // Summary metrics (exclude urgently cancelled stops from active totalStops / totalPacks)
  const stats = useMemo(() => {
    let completed = 0;
    let deferred = 0;
    let cancelled = 0;
    let pending = 0;
    let totalPacks = 0;
    let completedPacks = 0;

    for (const ord of groupedStops) {
      const st = getEffectiveStatus(ord);
      if (st === 'cancelled') {
        cancelled++;
        continue;
      }
      totalPacks += ord.totalPacks;
      if (st === 'completed') {
        completed++;
        completedPacks += ord.totalPacks;
      } else if (st === 'deferred') {
        deferred++;
      } else {
        pending++;
      }
    }
    const totalStops = Math.max(0, groupedStops.length - cancelled);
    const progressPct = totalStops > 0 ? Math.round((completed / totalStops) * 100) : 0;
    return {
      totalStops,
      completed,
      deferred,
      cancelled,
      issues: deferred + cancelled,
      pending,
      totalPacks,
      completedPacks,
      progressPct,
    };
  }, [groupedStops, getEffectiveStatus]);

  // 1C: Remaining unfinished stops eligible for end-of-shift bulk defer
  const pendingStops = useMemo(
    () =>
      groupedStops.filter((ord) => {
        const st = getEffectiveStatus(ord);
        return st === 'pending' || st === 'delivering' || st === 'carryover';
      }),
    [groupedStops, getEffectiveStatus]
  );

  const pendingPacksTotal = useMemo(
    () => pendingStops.reduce((sum, ord) => sum + ord.totalPacks, 0),
    [pendingStops]
  );

  const [isBulkDeferOpen, setIsBulkDeferOpen] = useState(false);
  const [bulkDeferReasonPreset, setBulkDeferReasonPreset] = useState<string>(
    CARRYOVER_REASON_PRESETS[0]
  );
  const [bulkDeferCustomNote, setBulkDeferCustomNote] = useState('');
  const [isBulkDeferSubmitting, setIsBulkDeferSubmitting] = useState(false);
  const [bulkDeferProgressText, setBulkDeferProgressText] = useState('');

  // Shift-day delivery completion stats for current driver (used to auto-trigger End Mileage when all stops are resolved)
  const todayShiftStats = useMemo(() => {
    if (!isDriverSubjectToMileage) {
      return { completed: 0, deferred: 0, cancelled: 0, pending: 0, totalStops: 0, totalAllStops: 0 };
    }
    const shiftRows = allPlanRows.filter(
      (r) =>
        r.planDate === currentShiftDate &&
        isSavedTruckPlanRow(r) &&
        matchesCurrentDriver(r.assignedDriver)
    );
    if (shiftRows.length === 0) {
      return { completed: 0, deferred: 0, cancelled: 0, pending: 0, totalStops: 0, totalAllStops: 0 };
    }
    const skuRules = loadSkuPackRules();
    const { groupedOrders } = groupOnlineOrdersByPostalCode(shiftRows, {
      planDateIso: currentShiftDate,
      skuRules,
    });
    const shiftPodsMap = new Map<string, OnlineDeliveryPodRecord>();
    for (const p of podRecords) {
      if (p.planDate && p.planDate !== currentShiftDate) continue;
      const key = String(p.orderNumber || '').trim().toUpperCase();
      if (key && !shiftPodsMap.has(key)) shiftPodsMap.set(key, p);
    }

    let completed = 0;
    let deferred = 0;
    let cancelled = 0;
    let pending = 0;

    for (const ord of groupedOrders) {
      const pod = shiftPodsMap.get(ord.orderNumber.trim().toUpperCase());
      let st: OnlineDeliveryStatus;
      if (pod?.status === 'completed') st = 'completed';
      else if (ord.deliveryStatus === 'cancelled' || pod?.status === 'cancelled') st = 'cancelled';
      else if (
        pod?.status === 'deferred' &&
        pod.sheetsRowIndex &&
        (ord.deliveryStatus === 'pending' ||
          ord.deliveryStatus === 'delivering' ||
          ord.deliveryStatus === 'carryover')
      ) {
        st = ord.deliveryStatus;
      } else if (pod) {
        st = pod.status;
      } else {
        st = ord.deliveryStatus || 'pending';
      }

      if (st === 'completed') completed++;
      else if (st === 'deferred') deferred++;
      else if (st === 'cancelled') cancelled++;
      else pending++;
    }

    const totalAllStops = groupedOrders.length;
    const totalStops = Math.max(0, totalAllStops - cancelled);
    return { completed, deferred, cancelled, pending, totalStops, totalAllStops };
  }, [isDriverSubjectToMileage, allPlanRows, currentShiftDate, matchesCurrentDriver, podRecords]);

  // Admin preview: inspect selected driver's recorded daily mileage for selectedDate
  const adminSelectedDriverMileage = useMemo(() => {
    if (!canViewAllDrivers || adminDriverFilter === '__all__') return null;
    const targetTok = normalizeMatchToken(adminDriverFilter);
    if (!targetTok) return null;
    const matched = expenseLogs.find((rec) => {
      if (rec.logDate !== selectedDate) return false;
      const nameTok = normalizeMatchToken(rec.driverName);
      const userTok = normalizeMatchToken(rec.driverUsername);
      const plateTok = normalizeMatchToken(rec.vehiclePlate);
      return (
        (nameTok && (targetTok.includes(nameTok) || nameTok.includes(targetTok))) ||
        (userTok && (targetTok.includes(userTok) || userTok.includes(targetTok))) ||
        (plateTok && (targetTok.includes(plateTok) || plateTok.includes(targetTok)))
      );
    });
    if (!matched) return null;
    const meta = extractMileageMetaFromExpenseLog(matched);
    if (!meta.startMileage && !meta.endMileage) return null;
    return {
      vehiclePlate: matched.vehiclePlate,
      driverName: matched.driverName,
      startMileage: meta.startMileage,
      endMileage: meta.endMileage,
      startMileagePhoto: meta.startMileagePhoto,
      endMileagePhoto: meta.endMileagePhoto,
      totalDistanceKm: matched.totalDistanceKm || 0,
    };
  }, [canViewAllDrivers, adminDriverFilter, expenseLogs, selectedDate]);

  // Check if current driver (non-admin) has already formally submitted their daily expense log
  const findOwnSubmittedExpenseForDate = useCallback(
    (targetDateIso: string): DriverDailyExpenseLogRecord | null => {
      if (canViewAllDrivers) return null;
      const expectedLogId = buildDriverDailyExpenseLogId(
        targetDateIso,
        currentUser.username || currentUser.name || currentUser.id
      );
      const userNameTok = normalizeMatchToken(currentUser.name);
      const userUsernameTok = normalizeMatchToken(currentUser.username);
      const matched = expenseLogs.find((rec) => {
        if (rec.logDate !== targetDateIso) return false;
        if (!isDriverExpenseLogSubmitted(rec)) return false;
        if (rec.logId.toUpperCase() === expectedLogId.toUpperCase()) return true;
        const recUserTok = normalizeMatchToken(rec.driverUsername);
        const recNameTok = normalizeMatchToken(rec.driverName);
        if (userUsernameTok && recUserTok && recUserTok === userUsernameTok) return true;
        if (userNameTok && recNameTok && recNameTok === userNameTok) return true;
        return false;
      });
      return matched || null;
    },
    [canViewAllDrivers, expenseLogs, currentUser.id, currentUser.name, currentUser.username]
  );

  const submittedExpenseForSelectedDate = useMemo(
    () => findOwnSubmittedExpenseForDate(selectedDate),
    [findOwnSubmittedExpenseForDate, selectedDate]
  );

  const hasSubmittedExpenseForCurrentShift = useMemo(
    () => Boolean(findOwnSubmittedExpenseForDate(currentShiftDate)),
    [findOwnSubmittedExpenseForDate, currentShiftDate]
  );

  // Mandatory auto-popup conditions (Drivers only; controlled by Settings toggle)
  const shouldForceStartMileage =
    isDriverMileageEnforced &&
    isDriverSubjectToMileage &&
    hasHydratedDailyMileage &&
    !dailyMileage?.startMileage &&
    !hasSubmittedExpenseForCurrentShift &&
    activeUrgentModalOrders.length === 0;

  const shouldForceEndMileage =
    isDriverMileageEnforced &&
    isDriverSubjectToMileage &&
    hasHydratedDailyMileage &&
    hasLoadedPlanOnce &&
    Boolean(dailyMileage?.startMileage) &&
    !dailyMileage?.endMileage &&
    !hasSubmittedExpenseForCurrentShift &&
    todayShiftStats.totalAllStops > 0 &&
    todayShiftStats.pending === 0 &&
    !activeOrder &&
    !isBulkDeferOpen &&
    activeUrgentModalOrders.length === 0;

  const activeMileageModalMode: 'start' | 'end' | null = shouldForceStartMileage
    ? 'start'
    : shouldForceEndMileage
    ? 'end'
    : manualMileageModalMode;

  const isActiveMileageModalMandatory =
    (activeMileageModalMode === 'start' && shouldForceStartMileage) ||
    (activeMileageModalMode === 'end' && shouldForceEndMileage);

  // 3-Way Sync Submit Handler (Google Drive photo + Driver Expense Log + Fleet Vehicle currentMileage)
  const handleSubmitDailyMileage = useCallback(
    async (payload: DriverMileageSubmitPayload) => {
      const mode = activeMileageModalMode;
      if (!mode) return;
      setIsSubmittingMileage(true);
      try {
        const nowIso = new Date().toISOString();
        const plate = payload.vehiclePlate || dailyMileage?.vehiclePlate || driverIdentity.primaryPlate || '';

        // 1) Upload odometer photo to Google Drive (fallback to compressed data URL if offline)
        let savedPhotoUrl = payload.photoDataUrl;
        try {
          const uploaded = await uploadOnlineDeliveryPhotoToDrive(payload.photoDataUrl, {
            orderNumber: `ODOMETER_${mode.toUpperCase()}_${plate || 'VEH'}`,
            planDate: currentShiftDate,
            slot: mode === 'start' ? 'odometer_start' : 'odometer_end',
            driverName: currentUser.name || currentUser.username || 'driver',
            customFolderId: sheetsConfig.onlinePhotoFolderId || DEFAULT_ONLINE_PHOTO_FOLDER_ID,
          });
          savedPhotoUrl = uploaded.thumbnailUrl || uploaded.webViewLink || payload.photoDataUrl;
        } catch (uploadErr) {
          console.warn('[DriverDailyMileage] Drive upload failed, keeping local photo fallback:', uploadErr);
        }

        // 2) Build & save daily mileage record locally immediately
        const nextStartMileage =
          mode === 'start' ? payload.mileage : dailyMileage?.startMileage || '';
        const nextStartPhoto =
          mode === 'start' ? savedPhotoUrl : dailyMileage?.startMileagePhoto || '';
        const nextStartAt =
          mode === 'start' ? nowIso : dailyMileage?.startRecordedAt || '';
        const nextEndMileage =
          mode === 'end' ? payload.mileage : dailyMileage?.endMileage || '';
        const nextEndPhoto =
          mode === 'end' ? savedPhotoUrl : dailyMileage?.endMileagePhoto || '';
        const nextEndAt =
          mode === 'end' ? nowIso : dailyMileage?.endRecordedAt || '';

        const startNum = parseMileageNumber(nextStartMileage);
        const endNum = parseMileageNumber(nextEndMileage);
        const totalDistanceKm =
          startNum > 0 && endNum >= startNum ? Math.round(endNum - startNum) : 0;

        const updatedMileage: DriverDailyMileageRecord = {
          shiftDate: currentShiftDate,
          driverKey: driverMileageKey,
          driverUsername: currentUser.username || '',
          driverName: currentUser.name || currentUser.username || 'พนักงานขับรถ',
          vehiclePlate: plate,
          startMileage: nextStartMileage,
          startMileagePhoto: nextStartPhoto,
          startRecordedAt: nextStartAt,
          endMileage: nextEndMileage,
          endMileagePhoto: nextEndPhoto,
          endRecordedAt: nextEndAt,
          totalDistanceKm,
          shiftClosed: Boolean(nextEndMileage),
          updatedAt: nowIso,
        };

        saveLocalDriverDailyMileage(updatedMileage);
        setDailyMileage(updatedMileage);

        // 3) Sync into Driver Daily Expense Log (Supabase / Google Sheets)
        const expectedLogId = buildDriverDailyExpenseLogId(
          currentShiftDate,
          currentUser.username || currentUser.name || currentUser.id
        );
        const userNameTok = normalizeMatchToken(currentUser.name);
        const userUsernameTok = normalizeMatchToken(currentUser.username);
        const existingLocalLogs = mergeDriverDailyExpenseLogs(
          expenseLogs,
          loadLocalDriverDailyExpenseLogs()
        );
        const existingLog =
          existingLocalLogs.find(
            (rec) =>
              rec.logDate === currentShiftDate &&
              (rec.logId === expectedLogId ||
                (userUsernameTok && normalizeMatchToken(rec.driverUsername) === userUsernameTok) ||
                (userNameTok && normalizeMatchToken(rec.driverName) === userNameTok))
          ) || null;

        const mergedExpenseLog = buildMergedExpenseLogWithMileage({
          existingLog,
          mileage: updatedMileage,
          updatedBy: currentUser.name || currentUser.username || 'คนขับ',
        });

        const nextLogs = mergeDriverDailyExpenseLogs([mergedExpenseLog], existingLocalLogs);
        setExpenseLogs(nextLogs);
        saveLocalDriverDailyExpenseLogs(nextLogs);

        if (onlineOpsSpreadsheetId || supabaseRealtimeActive) {
          try {
            await saveDriverDailyExpenseLogToSheet(onlineOpsSpreadsheetId, mergedExpenseLog);
          } catch (syncErr) {
            console.warn('[DriverDailyMileage] Expense log cloud sync warning:', syncErr);
          }
        }

        // 4) Auto-update vehicle's currentMileage in Fleet Management
        if (plate && payload.mileageNum > 0) {
          onSyncFleetMileage?.(plate, payload.mileageNum);
        }

        // 5) Audit trail
        logAuditEvent({
          module: 'driver',
          action: mode === 'start' ? 'CREATE' : 'UPDATE',
          entityType: 'driver_daily_mileage',
          entityId: mergedExpenseLog.logId,
          entityLabel: `${currentUser.name} (${plate || 'ไม่ระบุทะเบียน'})`,
          summary:
            mode === 'start'
              ? `บันทึกเลขไมล์ไป ${payload.mileageNum.toLocaleString()} กม. รอบวันที่ ${currentShiftDate}`
              : `ปิดงานและบันทึกเลขไมล์กลับ ${payload.mileageNum.toLocaleString()} กม. (ระยะทางรวม ${totalDistanceKm.toLocaleString()} กม.) รอบวันที่ ${currentShiftDate}`,
          changes: {
            [mode === 'start' ? 'startMileage' : 'endMileage']: {
              before: mode === 'start' ? dailyMileage?.startMileage || '' : dailyMileage?.endMileage || '',
              after: String(payload.mileageNum),
            },
          },
        });

        setManualMileageModalMode(null);
        onShowToast?.(
          'success',
          mode === 'start'
            ? `บันทึกเลขไมล์ไปเรียบร้อย (${payload.mileageNum.toLocaleString()} กม.)`
            : `ปิดงานและบันทึกเลขไมล์กลับเรียบร้อย (${payload.mileageNum.toLocaleString()} กม.)`,
          mode === 'end' && totalDistanceKm > 0
            ? `ระยะทางวิ่งรวมวันนี้ ${totalDistanceKm.toLocaleString()} กม. · ซิงค์เข้าค่าใช้จ่ายรายวันและข้อมูลรถแล้ว`
            : 'ซิงค์เข้าบันทึกค่าใช้จ่ายรายวันและอัปเดตเลขไมล์รถเรียบร้อย'
        );
      } catch (err: any) {
        onShowToast?.(
          'error',
          'บันทึกเลขไมล์ไม่สำเร็จ',
          err?.message || 'กรุณาตรวจสอบสัญญาณอินเทอร์เน็ตแล้วลองใหม่อีกครั้ง'
        );
      } finally {
        setIsSubmittingMileage(false);
      }
    },
    [
      activeMileageModalMode,
      dailyMileage,
      driverIdentity.primaryPlate,
      currentShiftDate,
      currentUser.id,
      currentUser.name,
      currentUser.username,
      sheetsConfig.onlinePhotoFolderId,
      driverMileageKey,
      expenseLogs,
      onlineOpsSpreadsheetId,
      supabaseRealtimeActive,
      onSyncFleetMileage,
      onShowToast,
    ]
  );

  // Filtered stops (urgently cancelled orders are removed from active 'all' & 'pending' views, still inspectable in 'issue' or Return Banner)
  const filteredStops = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return groupedStops.filter((ord) => {
      const st = getEffectiveStatus(ord);
      if (filterMode === 'all' && st === 'cancelled') return false;
      if (filterMode === 'pending' && st !== 'pending' && st !== 'delivering' && st !== 'carryover') {
        return false;
      }
      if (filterMode === 'completed' && st !== 'completed') return false;
      if (filterMode === 'issue' && st !== 'deferred' && st !== 'cancelled') return false;

      if (q) {
        const hay = [
          ord.orderNumber,
          ord.recipientName,
          ord.phone,
          ord.address,
          ord.city,
          ord.postalCode,
          ord.platform,
          ord.assignedDriver || '',
          ord.assignedRoute || '',
          ...ord.items.map((it) => {
            const resolved = resolveProductName(it.sku, it.productName);
            return `${it.sku} ${resolved.displayName} ${it.productName}`;
          }),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [groupedStops, filterMode, searchQuery, getEffectiveStatus, resolveProductName]);

  const POD_SLOT_LABELS: Record<PhotoSlotKey, string> = {
    receipt: 'รูปใบส่งของ',
    product: 'รูปสินค้า',
    location: 'รูปสถานที่',
  };

  // Re-stamp already captured local preview photos whenever GPS or location name updates
  const restampCapturedPreviews = useCallback(
    async (
      coords: { lat: number; lng: number } | null,
      locName: string,
      orderNumber?: string
    ) => {
      const nowMeta = getBangkokDateTimeDisplays(new Date());
      const slots: PhotoSlotKey[] = ['receipt', 'product', 'location'];
      const updates: Partial<PhotoDraftState> = {};
      await Promise.all(
        slots.map(async (slot) => {
          const raw = rawPhotoDraftsRef.current[slot];
          if (!raw || !raw.startsWith('data:image')) return;
          updates[slot] = await stampDeliveryPhotoWatermark(raw, {
            dateDisplay: nowMeta.dateDisplay,
            timeDisplay: nowMeta.timeDisplay,
            latitude: coords?.lat,
            longitude: coords?.lng,
            locationName: locName,
            orderNumber,
            slotLabel: POD_SLOT_LABELS[slot],
            quality: 0.72,
          });
        })
      );
      if (Object.keys(updates).length > 0) {
        setPhotoDrafts((prev) => ({ ...prev, ...updates }));
      }
    },
    []
  );

  // GPS capture helper (+ non-blocking Thai reverse geocode for photo watermark)
  const captureCurrentGps = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsError('อุปกรณ์นี้ไม่รองรับการดึงพิกัด GPS');
      return;
    }
    setIsCapturingGps(true);
    setGpsError('');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const nextCoords = {
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
          accuracy: Math.round(pos.coords.accuracy || 0),
        };
        gpsCoordsRef.current = nextCoords;
        setGpsCoords(nextCoords);
        setIsCapturingGps(false);
        void restampCapturedPreviews(
          nextCoords,
          gpsLocationNameRef.current,
          activeOrder?.orderNumber
        );
        void reverseGeocodeThaiCoords(nextCoords.lat, nextCoords.lng, 2500).then((label) => {
          if (!label) return;
          gpsLocationNameRef.current = label;
          setGpsLocationName(label);
          void restampCapturedPreviews(nextCoords, label, activeOrder?.orderNumber);
        });
      },
      (err) => {
        setIsCapturingGps(false);
        if (err.code === 1) {
          setGpsError('ไม่ได้อนุญาตสิทธิ์ตำแหน่ง GPS (ยังสามารถบันทึกส่งงานได้ปกติ)');
        } else {
          setGpsError('ดึงพิกัด GPS ไม่สำเร็จ กดลองใหม่อีกครั้งหรือบันทึกต่อได้');
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 }
    );
  }, [activeOrder?.orderNumber, restampCapturedPreviews]);

  // Close open POD modal immediately if the active order gets urgently cancelled in background sync
  useEffect(() => {
    if (!activeOrder) return;
    const isNowCancelled = cancelledStops.some(
      (c) => c.orderGroupKey === activeOrder.orderGroupKey
    );
    if (isNowCancelled) {
      setActiveOrder(null);
    }
  }, [activeOrder, cancelledStops]);

  // Open POD modal for an order (blocked if urgently cancelled)
  const openPodModal = useCallback(
    (ord: OnlineGroupedOrder) => {
      if (getEffectiveStatus(ord) === 'cancelled') {
        onShowToast?.(
          'error',
          'ออเดอร์นี้ถูกยกเลิกด่วนแล้ว',
          'ห้ามนำส่งสินค้าจุดนี้ กรุณานำสินค้าคืนคลัง'
        );
        return;
      }
      const existingPod = podByOrderKey.get(ord.orderNumber.trim().toUpperCase());
      const paymentHint = extractSalesOrderPaymentHint(ord, effectiveOrders);
      rawPhotoDraftsRef.current = { product: '', receipt: '', location: '' };
      rawPaymentProofPhotoRef.current = '';
      gpsLocationNameRef.current = '';
      setGpsLocationName('');
      setActiveOrder(ord);
      setPodStatus(existingPod?.status || 'completed');
      setDriverNote(existingPod?.driverNote || '');
      setPhotoDrafts({
        product: existingPod?.photoProductUrl || '',
        receipt: existingPod?.photoReceiptUrl || '',
        location: existingPod?.photoLocationUrl || '',
      });
      setPhotoUploadState({
        product: existingPod?.photoProductUrl ? 'done' : 'idle',
        receipt: existingPod?.photoReceiptUrl ? 'done' : 'idle',
        location: existingPod?.photoLocationUrl ? 'done' : 'idle',
      });
      setPaymentDraft({
        choice:
          existingPod?.paymentCollectionStatus === 'collected' ||
          existingPod?.paymentCollectionStatus === 'unpaid'
            ? existingPod.paymentCollectionStatus
            : '',
        method: existingPod?.paymentCollectedMethod || paymentHint.defaultMethod,
        collectedAmountInput:
          existingPod?.paymentCollectedAmount !== undefined && existingPod.paymentCollectedAmount > 0
            ? String(existingPod.paymentCollectedAmount)
            : paymentHint.expectedAmount > 0
            ? String(paymentHint.expectedAmount)
            : '',
        proofPhotoUrl: existingPod?.paymentProofPhotoUrl || '',
        unpaidReason: existingPod?.paymentUnpaidReason || '',
        note: '',
      });
      setPaymentProofUploadState(existingPod?.paymentProofPhotoUrl ? 'done' : 'idle');
      if (existingPod?.latitude !== undefined && existingPod?.longitude !== undefined) {
        const existingCoords = { lat: existingPod.latitude, lng: existingPod.longitude };
        gpsCoordsRef.current = existingCoords;
        setGpsCoords(existingCoords);
        setGpsError('');
        void reverseGeocodeThaiCoords(existingCoords.lat, existingCoords.lng, 2500).then((label) => {
          if (label) {
            gpsLocationNameRef.current = label;
            setGpsLocationName(label);
          }
        });
      } else {
        gpsCoordsRef.current = null;
        setGpsCoords(null);
        captureCurrentGps();
      }
      setSubmitStepLabel('');
    },
    [getEffectiveStatus, onShowToast, podByOrderKey, captureCurrentGps, effectiveOrders]
  );

  // Resolve vehicle plate & phone for an order being submitted
  const resolveOrderDriverMeta = useCallback(
    (ord: OnlineGroupedOrder) => {
      const assigned = String(ord.assignedDriver || '').trim();
      const matchedVehicle = fleetVehicles.find((v) => {
        const plate = normalizeMatchToken(v.plateNumber);
        const drv = normalizeMatchToken(v.driverName);
        const target = normalizeMatchToken(assigned);
        return (
          (plate && (target === plate || target.includes(plate))) ||
          (drv && (target === drv || target.includes(drv)))
        );
      });
      const vehiclePlate = matchedVehicle?.plateNumber || driverIdentity.primaryPlate || assigned;
      const driverName = matchedVehicle?.driverName || assigned || currentUser.name;
      const driverPhone = matchedVehicle?.driverPhone || driverIdentity.primaryPhone || '';
      return { vehiclePlate, driverName, driverPhone };
    },
    [fleetVehicles, driverIdentity, currentUser.name]
  );

  // Handle photo file selection: compress cleanly + render instant Timestamp/Location preview
  // Final exact save-time Timestamp + Location watermark is stamped right when the driver presses Save!
  const handleSelectPhoto = async (slot: PhotoSlotKey, file?: File | null) => {
    if (!file) return;
    const targetOrder = activeOrder;
    try {
      const compressedRaw = await compressImageFile(file, 960, 960, 0.76);
      rawPhotoDraftsRef.current[slot] = compressedRaw;

      const nowMeta = getBangkokDateTimeDisplays(new Date());
      const currentCoords = gpsCoordsRef.current;
      const stampedPreview = await stampDeliveryPhotoWatermark(compressedRaw, {
        dateDisplay: nowMeta.dateDisplay,
        timeDisplay: nowMeta.timeDisplay,
        latitude: currentCoords?.lat,
        longitude: currentCoords?.lng,
        locationName: gpsLocationNameRef.current,
        orderNumber: targetOrder?.orderNumber,
        slotLabel: POD_SLOT_LABELS[slot],
        quality: 0.72,
      });

      setPhotoDrafts((prev) => ({ ...prev, [slot]: stampedPreview }));
      setPhotoUploadState((prev) => ({ ...prev, [slot]: 'idle' }));
    } catch {
      onShowToast?.('error', 'อ่านไฟล์รูปไม่สำเร็จ', 'กรุณาลองถ่ายรูปหรือเลือกรูปใหม่อีกครั้ง');
    }
  };

  const handleSelectPaymentProofPhoto = async (file?: File | null) => {
    if (!file) return;
    const targetOrder = activeOrder;
    try {
      const compressedRaw = await compressImageFile(file, 960, 960, 0.78);
      rawPaymentProofPhotoRef.current = compressedRaw;
      const nowMeta = getBangkokDateTimeDisplays(new Date());
      const currentCoords = gpsCoordsRef.current;
      const stampedPreview = await stampDeliveryPhotoWatermark(compressedRaw, {
        dateDisplay: nowMeta.dateDisplay,
        timeDisplay: nowMeta.timeDisplay,
        latitude: currentCoords?.lat,
        longitude: currentCoords?.lng,
        locationName: gpsLocationNameRef.current,
        orderNumber: targetOrder?.orderNumber,
        slotLabel: paymentDraft.method === 'transfer' ? 'หลักฐานโอนเงิน' : 'หลักฐานรับเงินสด',
        quality: 0.74,
      });
      setPaymentDraft((prev) => ({ ...prev, proofPhotoUrl: stampedPreview }));
      setPaymentProofUploadState('idle');
    } catch {
      onShowToast?.('error', 'อ่านไฟล์รูปหลักฐานไม่สำเร็จ', 'กรุณาลองถ่ายรูปหรือเลือกรูปใหม่อีกครั้ง');
    }
  };

  // Background parallel sync worker: resolves photos in parallel -> writes Plan + POD + Completed_Jobs in parallel!
  const executeBackgroundPodSync = useCallback(
    async (job: BackgroundPodSyncJob) => {
      commitBgSyncJobs((prev) => [
        ...prev.filter((j) => j.orderKey !== job.orderKey),
        { ...job, status: 'syncing', errorMessage: undefined },
      ]);

      try {
        // 1. Resolve all captured photos + payment proof photo IN PARALLEL
        const slotKeys: PhotoSlotKey[] = ['product', 'receipt', 'location'];
        const [resolvedList, resolvedPaymentProofUrl] = await Promise.all([
          Promise.all(
            slotKeys.map(async (slot) => {
              const val = job.photoDrafts[slot];
              if (!val || !val.startsWith('data:')) return val || '';
              return await resolveOnlineDeliveryPhotoUrl(val, {
                orderNumber: job.orderNumber,
                planDate: job.planDate,
                slot,
                driverName: job.driverName,
                customFolderId: sheetsConfig?.onlinePhotoFolderId || DEFAULT_ONLINE_PHOTO_FOLDER_ID,
              });
            })
          ),
          job.paymentSync?.collectionStatus === 'collected' &&
          job.paymentSync.proofPhotoUrl &&
          job.paymentSync.proofPhotoUrl.startsWith('data:')
            ? resolvePaymentProofPhotoUrl(job.paymentSync.proofPhotoUrl, {
                orderNumber: job.orderNumber,
                dateIso: job.planDate,
                paymentMethod: job.paymentSync.paymentMethod || 'cash',
                stage: 'driver_pod',
                collectorName: job.driverName,
                customFolderId: sheetsConfig?.paymentProofPhotoFolderId || undefined,
              })
            : Promise.resolve(job.paymentSync?.proofPhotoUrl || ''),
        ]);

        const finalPodPayload: OnlineDeliveryPodRecord = {
          ...job.basePod,
          photoProductUrl: resolvedList[0],
          photoReceiptUrl: resolvedList[1],
          photoLocationUrl: resolvedList[2],
          ...(job.paymentSync
            ? {
                paymentProofPhotoUrl: resolvedPaymentProofUrl || job.basePod.paymentProofPhotoUrl,
              }
            : {}),
        };

        // 2. Write OnlineDeliveryPlan + OnlineDeliveryPOD + Completed_Jobs + Sales Receivables Ledger ALL IN PARALLEL!
        const [savedPod, cjRes, , paymentLedgerRes] = await Promise.all([
          onlineOpsSpreadsheetId
            ? upsertOnlineDeliveryPodToSheet(
                onlineOpsSpreadsheetId,
                {
                  ...finalPodPayload,
                  syncedCompletedJobs: job.podStatus === 'completed',
                },
                { fastPath: true }
              )
            : Promise.resolve(finalPodPayload),
          job.podStatus === 'completed'
            ? syncDriverPodToCompletedJobsSheet(finalPodPayload, {
                spreadsheetId: sheetsConfig?.onlineSpreadsheetId || DEFAULT_ONLINE_SPREADSHEET_ID,
                gasUrl: sheetsConfig?.gasUrl,
              })
            : Promise.resolve<{ success: boolean; error?: string }>({ success: true }),
          onlineOpsSpreadsheetId && job.updatedPlanRows.length > 0
            ? updateOnlinePlanRowsInSheet(onlineOpsSpreadsheetId, job.updatedPlanRows)
            : Promise.resolve(0),
          job.paymentSync
            ? recordDriverPodPaymentOutcome({
                ...job.paymentSync,
                proofPhotoUrl: resolvedPaymentProofUrl || job.paymentSync.proofPhotoUrl || '',
              })
            : Promise.resolve<{ success: boolean; schemaMissing?: boolean; error?: string }>({
                success: true,
              }),
        ]);

        const finalSyncedPod: OnlineDeliveryPodRecord = {
          ...savedPod,
          syncedCompletedJobs: job.podStatus === 'completed' ? Boolean(cjRes?.success) : false,
        };

        setPodRecords((prev) => {
          const next = mergeOnlineDeliveryPods([finalSyncedPod], prev);
          saveLocalOnlineDeliveryPods(next);
          return next;
        });

        void publishNotificationToSupabase(
          buildOnlinePodNotificationPayload(finalSyncedPod, currentUser)
        );

        commitBgSyncJobs((prev) => prev.filter((j) => j.orderKey !== job.orderKey));

        if (job.paymentSync && paymentLedgerRes && !paymentLedgerRes.success) {
          onShowToast?.(
            'info',
            paymentLedgerRes.schemaMissing
              ? 'ยังไม่ได้สร้างตารางยอดค้างชำระใน Supabase'
              : 'บันทึกการเก็บเงินลงฐานข้อมูลไม่สำเร็จ',
            paymentLedgerRes.schemaMissing
              ? 'กรุณาให้แอดมินเปิดเมนู ยอดค้างชำระลูกค้า แล้วคัดลอก SQL ไปรันครั้งเดียวใน Supabase'
              : paymentLedgerRes.error || ''
          );
        } else if (job.podStatus === 'completed' && cjRes && !cjRes.success) {
          onShowToast?.(
            'info',
            `บันทึก ${job.statusLabel} แล้ว (รอซิงก์ Completed_Jobs)`,
            `ออเดอร์ #${job.orderNumber} บันทึกลง OnlineDeliveryPOD แล้ว แต่ซิงก์ Completed_Jobs ไม่สำเร็จ: ${cjRes.error || ''}`
          );
        }
      } catch (err: any) {
        const msg = err?.message || 'เชื่อมต่ออินเทอร์เน็ตไม่สำเร็จ';
        commitBgSyncJobs((prev) =>
          prev.map((j) =>
            j.orderKey === job.orderKey ? { ...j, status: 'error', errorMessage: msg } : j
          )
        );
        onShowToast?.(
          'error',
          `ซิงก์ออเดอร์ #${job.orderNumber} ไม่สำเร็จ`,
          `${msg} — กดปุ่ม "ส่งซ้ำ" ที่แถบด้านบนเพื่อส่งขึ้นระบบอีกครั้ง`
        );
      }
    },
    [
      commitBgSyncJobs,
      onlineOpsSpreadsheetId,
      sheetsConfig?.onlinePhotoFolderId,
      sheetsConfig?.paymentProofPhotoFolderId,
      sheetsConfig?.onlineSpreadsheetId,
      sheetsConfig?.gasUrl,
      onShowToast,
      currentUser,
    ]
  );

  // Instant-Save POD Submit: Stamps exact save-time Date/Time/Location onto captured photos -> Optimistic UI -> Parallel Background Cloud Sync
  const handleSubmitPod = async () => {
    if (!activeOrder || isSubmitting) return;
    if (!canSubmitPod) {
      onShowToast?.('error', 'ไม่มีสิทธิ์บันทึกผลจัดส่ง', 'บัญชีนี้ได้รับสิทธิ์ดูข้อมูลอย่างเดียว');
      return;
    }

    const hasAnyPhoto = Boolean(photoDrafts.receipt || photoDrafts.product || photoDrafts.location);
    if (podStatus === 'completed' && !hasAnyPhoto) {
      onShowToast?.(
        'error',
        'กรุณาถ่ายรูปยืนยันอย่างน้อย 1 รูป',
        'ถ่ายรูปใบส่งของ รูปสินค้า หรือรูปสถานที่ก่อนกดยืนยันจัดส่งสำเร็จ'
      );
      return;
    }
    if ((podStatus === 'deferred' || podStatus === 'cancelled') && !driverNote.trim()) {
      onShowToast?.(
        'error',
        'กรุณาระบุสาเหตุ / หมายเหตุ',
        'เลือกสาเหตุด่วนหรือพิมพ์หมายเหตุเพื่อให้แอดมินและแผนจัดส่งติดตามต่อได้'
      );
      return;
    }

    const paymentHintSnapshot = extractSalesOrderPaymentHint(activeOrder, effectiveOrders);
    const requiresSalesPayment =
      podStatus === 'completed' &&
      paymentHintSnapshot.isSalesOrder &&
      !paymentHintSnapshot.isMultiDropNonCollector;

    let parsedCollectedAmount = 0;
    if (requiresSalesPayment) {
      if (paymentDraft.choice !== 'collected' && paymentDraft.choice !== 'unpaid') {
        onShowToast?.(
          'error',
          'กรุณาระบุสถานะการเก็บเงิน',
          'เลือกว่า "เก็บเงินแล้ว" หรือ "ยังไม่เก็บ (ค้างชำระ)" สำหรับออเดอร์งานเซลล์ก่อนกดส่งงาน'
        );
        return;
      }
      if (paymentDraft.choice === 'collected') {
        const rawNum = Number(String(paymentDraft.collectedAmountInput || '').replace(/,/g, ''));
        if (!Number.isFinite(rawNum) || rawNum <= 0) {
          onShowToast?.(
            'error',
            'กรุณาระบุยอดเงินที่รับจริง',
            'ใส่จำนวนเงินที่เก็บได้จริงจากลูกค้า (ต้องมากกว่า 0 บาท)'
          );
          return;
        }
        parsedCollectedAmount = Math.round(rawNum * 100) / 100;
        if (!paymentDraft.proofPhotoUrl) {
          onShowToast?.(
            'error',
            'กรุณาแนบรูปหลักฐานการเก็บเงิน 1 รูป',
            paymentDraft.method === 'transfer'
              ? 'บังคับแนบรูปสลิปโอนเงิน 1 รูปก่อนบันทึกส่งงาน'
              : 'บังคับแนบรูปหลักฐานรับเงินสด / บิลรับเงิน 1 รูปก่อนบันทึกส่งงาน'
          );
          return;
        }
      }
    }

    const orderSnapshot = activeOrder;
    const statusSnapshot = podStatus;
    const noteSnapshot = driverNote.trim();
    const paymentDraftSnapshot: DriverPaymentCollectionDraft = { ...paymentDraft };
    const { vehiclePlate, driverName, driverPhone } = resolveOrderDriverMeta(orderSnapshot);

    setIsSubmitting(true);
    setSubmitStepLabel('กำลังประทับวันที่ เวลา และโลเคชั่นลงบนรูป...');

    // Capture exact GPS & Thai location name at the moment of saving (bounded timeout so save stays snappy)
    let finalCoords = gpsCoordsRef.current;
    if (!finalCoords && typeof navigator !== 'undefined' && navigator.geolocation) {
      finalCoords = await new Promise<{ lat: number; lng: number; accuracy?: number } | null>((resolve) => {
        navigator.geolocation.getCurrentPosition(
          (pos) =>
            resolve({
              lat: Number(pos.coords.latitude.toFixed(6)),
              lng: Number(pos.coords.longitude.toFixed(6)),
              accuracy: Math.round(pos.coords.accuracy || 0),
            }),
          () => resolve(null),
          { enableHighAccuracy: true, timeout: 2500, maximumAge: 30000 }
        );
      });
      if (finalCoords) {
        gpsCoordsRef.current = finalCoords;
        setGpsCoords(finalCoords);
      }
    }

    let finalLocationName = gpsLocationNameRef.current;
    if (finalCoords && !finalLocationName) {
      finalLocationName = await reverseGeocodeThaiCoords(finalCoords.lat, finalCoords.lng, 1500);
      if (finalLocationName) {
        gpsLocationNameRef.current = finalLocationName;
        setGpsLocationName(finalLocationName);
      }
    }

    const nowMeta = getBangkokDateTimeDisplays(new Date());
    const slotOrder: PhotoSlotKey[] = ['receipt', 'product', 'location'];
    const stampedList = await Promise.all(
      slotOrder.map(async (slot) => {
        const rawLocal = rawPhotoDraftsRef.current[slot];
        if (rawLocal && rawLocal.startsWith('data:image')) {
          return await stampDeliveryPhotoWatermark(rawLocal, {
            dateDisplay: nowMeta.dateDisplay,
            timeDisplay: nowMeta.timeDisplay,
            latitude: finalCoords?.lat,
            longitude: finalCoords?.lng,
            locationName: finalLocationName,
            orderNumber: orderSnapshot.orderNumber,
            slotLabel: POD_SLOT_LABELS[slot],
            quality: 0.72,
          });
        }
        return photoDrafts[slot] || '';
      })
    );

    const photoDraftsSnapshot: PhotoDraftState = {
      receipt: stampedList[0],
      product: stampedList[1],
      location: stampedList[2],
    };

    let stampedPaymentProofPhoto = paymentDraftSnapshot.proofPhotoUrl || '';
    if (
      requiresSalesPayment &&
      paymentDraftSnapshot.choice === 'collected' &&
      rawPaymentProofPhotoRef.current &&
      rawPaymentProofPhotoRef.current.startsWith('data:image')
    ) {
      stampedPaymentProofPhoto = await stampDeliveryPhotoWatermark(rawPaymentProofPhotoRef.current, {
        dateDisplay: nowMeta.dateDisplay,
        timeDisplay: nowMeta.timeDisplay,
        latitude: finalCoords?.lat,
        longitude: finalCoords?.lng,
        locationName: finalLocationName,
        orderNumber: orderSnapshot.orderNumber,
        slotLabel: `${paymentDraftSnapshot.method === 'transfer' ? 'โอนเงิน' : 'เงินสด'} ฿${parsedCollectedAmount.toLocaleString('th-TH')}`,
        quality: 0.74,
      });
    }

    const waterBreakdown = computeWaterSizeBreakdown(orderSnapshot);
    const existingPod = podByOrderKey.get(orderSnapshot.orderNumber.trim().toUpperCase());
    const matchedTax = taxInvoiceMap.get(normalizeShopeeOrderNumber(orderSnapshot.orderNumber));
    const needsTax = Boolean(matchedTax || orderSnapshot.noteFlags?.needsTaxInvoice);

    const statusLabel =
      statusSnapshot === 'completed'
        ? 'จัดส่งสำเร็จ'
        : statusSnapshot === 'cancelled'
        ? 'ยกเลิก'
        : 'เลื่อนส่ง';

    const locationText = finalCoords
      ? `${finalCoords.lat}, ${finalCoords.lng}`
      : existingPod?.locationText || '';

    const customerNoteParts = [
      orderSnapshot.buyerNote,
      orderSnapshot.sellerNote ? `[ร้าน] ${orderSnapshot.sellerNote}` : '',
      needsTax ? '[ขอใบกำกับภาษี]' : '',
    ].filter(Boolean);

    const optimisticPod: OnlineDeliveryPodRecord = {
      id: existingPod?.id || `POD-${selectedDate.replace(/-/g, '')}-${orderSnapshot.orderNumber}`,
      planDate: selectedDate,
      orderNumber: orderSnapshot.orderNumber,
      orderGroupKey: orderSnapshot.orderGroupKey,
      platform: orderSnapshot.platform || 'ออนไลน์',
      recipientName: orderSnapshot.recipientName,
      phone: orderSnapshot.phone,
      address: orderSnapshot.address,
      district: orderSnapshot.city || orderSnapshot.postalCode,
      postalCode: orderSnapshot.postalCode,
      skuSummary: waterBreakdown.skuSummary,
      qty350ml: waterBreakdown.qty350ml,
      qty600ml: waterBreakdown.qty600ml,
      qty1500ml: waterBreakdown.qty1500ml,
      totalPacks: waterBreakdown.totalPacks,
      itemsSummary: waterBreakdown.itemsSummary,
      customerNote: customerNoteParts.join(' | '),
      needsTaxInvoice: needsTax,
      driverId: currentUser.id,
      driverUsername: currentUser.username || '',
      driverName,
      driverPhone,
      vehiclePlate,
      assignedRoute: orderSnapshot.assignedRoute || '',
      status: statusSnapshot,
      statusLabel,
      driverNote: noteSnapshot,
      photoProductUrl: photoDraftsSnapshot.product,
      photoReceiptUrl: photoDraftsSnapshot.receipt,
      photoLocationUrl: photoDraftsSnapshot.location,
      latitude: finalCoords?.lat ?? existingPod?.latitude,
      longitude: finalCoords?.lng ?? existingPod?.longitude,
      locationText,
      deliveredAt: nowMeta.iso,
      deliveredDateDisplay: nowMeta.dateDisplay,
      deliveredTimeDisplay: nowMeta.timeDisplay,
      syncedCompletedJobs: false,
      updatedAt: nowMeta.iso,
      sheetsRowIndex: existingPod?.sheetsRowIndex,
      ...(requiresSalesPayment
        ? {
            paymentCollectionStatus: paymentDraftSnapshot.choice as 'collected' | 'unpaid',
            paymentCollectedMethod:
              paymentDraftSnapshot.choice === 'collected' ? paymentDraftSnapshot.method : undefined,
            paymentCollectedAmount:
              paymentDraftSnapshot.choice === 'collected' ? parsedCollectedAmount : 0,
            paymentExpectedAmount: paymentHintSnapshot.expectedAmount,
            paymentProofPhotoUrl:
              paymentDraftSnapshot.choice === 'collected' ? stampedPaymentProofPhoto : '',
            paymentUnpaidReason:
              paymentDraftSnapshot.choice === 'unpaid'
                ? paymentDraftSnapshot.unpaidReason.trim()
                : '',
          }
        : {}),
    };

    const paymentSyncPayload: RecordDriverPodPaymentInput | undefined =
      requiresSalesPayment && paymentHintSnapshot.salesChannel
        ? {
            orderKey: paymentHintSnapshot.orderKey,
            parentOrderNumber: paymentHintSnapshot.parentOrderNumber,
            salesChannel: paymentHintSnapshot.salesChannel,
            customerName: paymentHintSnapshot.customerName || orderSnapshot.recipientName,
            customerPhone: paymentHintSnapshot.customerPhone || orderSnapshot.phone,
            salespersonId: paymentHintSnapshot.salespersonId,
            salespersonName: paymentHintSnapshot.salespersonName,
            deliveryDate: selectedDate,
            deliveredAt: nowMeta.iso,
            driverId: currentUser.id,
            driverName,
            driverRole: currentUser.role,
            vehiclePlate,
            podId: optimisticPod.id,
            expectedAmount: paymentHintSnapshot.expectedAmount,
            collectionStatus: paymentDraftSnapshot.choice as 'collected' | 'unpaid',
            collectedAmount:
              paymentDraftSnapshot.choice === 'collected' ? parsedCollectedAmount : 0,
            paymentMethod:
              paymentDraftSnapshot.choice === 'collected' ? paymentDraftSnapshot.method : undefined,
            proofPhotoUrl:
              paymentDraftSnapshot.choice === 'collected' ? stampedPaymentProofPhoto : '',
            unpaidReason:
              paymentDraftSnapshot.choice === 'unpaid'
                ? paymentDraftSnapshot.unpaidReason.trim()
                : '',
            note: paymentDraftSnapshot.note.trim() || noteSnapshot,
          }
        : undefined;

    const targetKey = orderSnapshot.orderNumber.trim().toUpperCase();
    const nextWorkingDate = getNextWorkingDayMonSat(selectedDate);
    const nowDisplayStr = new Date().toLocaleString('th-TH');
    const nextDeferRound = Math.max(1, (orderSnapshot.carryoverMeta?.round || 0) + 1);

    const applyPlanUpdate = (r: OnlineOrderRawRow): OnlineOrderRawRow => {
      if (statusSnapshot === 'deferred') {
        return {
          ...r,
          planDate: nextWorkingDate,
          deliveryStatus: 'unassigned' as OnlineDeliveryStatus,
          assignedRoute: '',
          assignedDriver: '',
          sellerNote: stampCarryoverSellerNote(r.sellerNote, {
            fromDateIso: r.planDate || selectedDate,
            fromRoute: r.assignedRoute,
            fromDriver: r.assignedDriver,
            reason: noteSnapshot || 'เลื่อนส่ง',
            deliveryStatus: 'deferred',
          }),
          updatedAt: nowDisplayStr,
        };
      }
      return {
        ...r,
        deliveryStatus: statusSnapshot as OnlineDeliveryStatus,
        updatedAt: nowDisplayStr,
      };
    };

    const matchingPlanRows = allPlanRows
      .filter(
        (r) =>
          r.planDate === selectedDate &&
          String(r.orderNumber || '').trim().toUpperCase() === targetKey
      )
      .map(applyPlanUpdate);

    // 1. Instant Optimistic UI update (<50ms) so driver can immediately move to the next stop!
    setAllPlanRows((prev) =>
      prev.map((r) =>
        r.planDate === selectedDate &&
        String(r.orderNumber || '').trim().toUpperCase() === targetKey
          ? applyPlanUpdate(r)
          : r
      )
    );

    setPodRecords((prev) => {
      const next = mergeOnlineDeliveryPods([optimisticPod], prev);
      saveLocalOnlineDeliveryPods(next);
      return next;
    });

    if (isPiggybackSalesRow(orderSnapshot)) {
      const mappedSalesStatus = mapOnlineStatusToSalesStatus(statusSnapshot);
      onSalesOrderStatusSynced?.(orderSnapshot.orderNumber, mappedSalesStatus);
    }

    rawPhotoDraftsRef.current = { product: '', receipt: '', location: '' };
    rawPaymentProofPhotoRef.current = '';
    setIsSubmitting(false);
    setSubmitStepLabel('');
    setActiveOrder(null);

    if (statusSnapshot === 'completed') {
      const paymentToastSuffix =
        requiresSalesPayment && paymentDraftSnapshot.choice === 'collected'
          ? ` · เก็บเงิน (${paymentDraftSnapshot.method === 'transfer' ? 'โอนเงิน' : 'เงินสด'}) ฿${parsedCollectedAmount.toLocaleString('th-TH')}`
          : requiresSalesPayment && paymentDraftSnapshot.choice === 'unpaid'
          ? ' · บันทึกค้างชำระเข้าเมนูยอดค้างชำระแล้ว'
          : '';
      onShowToast?.(
        'success',
        'บันทึกจัดส่งสำเร็จแล้ว',
        `#${orderSnapshot.orderNumber}${paymentToastSuffix} กำลังซิงก์รูปและข้อมูลขึ้นคลาวด์เบื้องหลัง`
      );
    } else if (statusSnapshot === 'deferred') {
      onShowToast?.(
        'success',
        `เลื่อนส่งรอบที่ ${nextDeferRound} · ส่งกลับ "รอจัดแผน" แล้ว`,
        `ย้ายออเดอร์ #${orderSnapshot.orderNumber} ไปคิวรอจัดแผนวันที่ ${formatThaiShortDate(
          nextWorkingDate
        )}`
      );
    } else {
      onShowToast?.(
        'success',
        `บันทึกสถานะ "${statusLabel}" แล้ว`,
        `กำลังซิงก์ข้อมูลออเดอร์ #${orderSnapshot.orderNumber} ขึ้นระบบเบื้องหลัง`
      );
    }

    logAuditEvent({
      module: 'driver',
      action: 'STATUS_CHANGE',
      entityType: 'driver_pod',
      entityId: orderSnapshot.orderNumber,
      entityLabel: `#${orderSnapshot.orderNumber} · ${orderSnapshot.recipientName || '-'}`,
      summary: `คนขับ (${driverName}) ส่งผลจัดส่ง #${orderSnapshot.orderNumber} สถานะ "${statusLabel}"${
        requiresSalesPayment
          ? paymentDraftSnapshot.choice === 'collected'
            ? ` · เก็บเงินแล้ว (${paymentDraftSnapshot.method === 'transfer' ? 'โอน' : 'เงินสด'} ฿${parsedCollectedAmount.toLocaleString('th-TH')})`
            : ' · ยังไม่เก็บเงิน (ค้างชำระ)'
          : ''
      }${noteSnapshot ? ` · ${noteSnapshot}` : ''}`,
      changes: {
        status: { before: existingPod?.status || 'กำลังจัดส่ง', after: statusLabel },
      },
      source: 'DriverOnlineDeliveryView',
    });

    // 2. Fire parallel background cloud sync (Drive + Plan + POD + Completed_Jobs + Sales Receivables)
    void executeBackgroundPodSync({
      orderKey: targetKey,
      orderNumber: orderSnapshot.orderNumber,
      recipientName: orderSnapshot.recipientName,
      planDate: selectedDate,
      podStatus: statusSnapshot,
      statusLabel,
      driverName,
      photoDrafts: photoDraftsSnapshot,
      basePod: optimisticPod,
      updatedPlanRows: matchingPlanRows,
      paymentSync: paymentSyncPayload,
      status: 'syncing',
    });
  };

  // 1C: End-of-Shift Bulk Defer for all remaining pending stops on selectedDate
  const handleConfirmBulkDefer = async () => {
    if (!canSubmitPod) {
      onShowToast?.('error', 'ไม่มีสิทธิ์ดำเนินการ', 'บัญชีนี้ได้รับสิทธิ์ดูข้อมูลอย่างเดียว');
      return;
    }
    if (pendingStops.length === 0) {
      setIsBulkDeferOpen(false);
      return;
    }

    const effectiveReason = bulkDeferCustomNote.trim() || bulkDeferReasonPreset.trim();
    if (!effectiveReason) {
      onShowToast?.(
        'error',
        'กรุณาเลือกหรือระบุสาเหตุ',
        'ระบุเหตุผลที่ส่งไม่หมดเพื่อให้แอดมินจัดแผนต่อในวันถัดไป'
      );
      return;
    }

    setIsBulkDeferSubmitting(true);
    setBulkDeferProgressText(`กำลังอัปเดตสถานะแผนจัดส่ง ${pendingStops.length} จุด...`);

    try {
      const targetOrderKeys = new Set(
        pendingStops.map((ord) => ord.orderNumber.trim().toUpperCase())
      );
      const nextWorkingDate = getNextWorkingDayMonSat(selectedDate);
      const nowDisplayStr = new Date().toLocaleString('th-TH');

      const applyDeferToPlanRow = (r: OnlineOrderRawRow): OnlineOrderRawRow => ({
        ...r,
        planDate: nextWorkingDate,
        deliveryStatus: 'unassigned' as OnlineDeliveryStatus,
        assignedRoute: '',
        assignedDriver: '',
        sellerNote: stampCarryoverSellerNote(r.sellerNote, {
          fromDateIso: r.planDate || selectedDate,
          fromRoute: r.assignedRoute,
          fromDriver: r.assignedDriver,
          reason: effectiveReason,
          deliveryStatus: 'deferred',
        }),
        updatedAt: nowDisplayStr,
      });

      const matchingPlanRows = allPlanRows
        .filter(
          (r) =>
            r.planDate === selectedDate &&
            targetOrderKeys.has(String(r.orderNumber || '').trim().toUpperCase())
        )
        .map(applyDeferToPlanRow);

      // 1) Batch update OnlineDeliveryPlan in Google Sheets in a single call (moves remaining stops to next working day "รอจัดแผน")
      if (onlineOpsSpreadsheetId && matchingPlanRows.length > 0) {
        await updateOnlinePlanRowsInSheet(onlineOpsSpreadsheetId, matchingPlanRows);
      }

      // 2) Build & save deferred POD audit records (also triggers 3C realtime notification for admin)
      const nowMeta = getBangkokDateTimeDisplays(new Date());
      const builtPods: OnlineDeliveryPodRecord[] = pendingStops.map((ord) => {
        const { vehiclePlate, driverName, driverPhone } = resolveOrderDriverMeta(ord);
        const waterBreakdown = computeWaterSizeBreakdown(ord);
        const existingPod = podByOrderKey.get(ord.orderNumber.trim().toUpperCase());
        const matchedTax = taxInvoiceMap.get(normalizeShopeeOrderNumber(ord.orderNumber));
        const needsTax = Boolean(matchedTax || ord.noteFlags?.needsTaxInvoice);
        const customerNoteParts = [
          ord.buyerNote,
          ord.sellerNote ? `[ร้าน] ${ord.sellerNote}` : '',
          needsTax ? '[ขอใบกำกับภาษี]' : '',
        ].filter(Boolean);

        return {
          id: existingPod?.id || `POD-${selectedDate.replace(/-/g, '')}-${ord.orderNumber}`,
          planDate: selectedDate,
          orderNumber: ord.orderNumber,
          orderGroupKey: ord.orderGroupKey,
          platform: ord.platform || 'ออนไลน์',
          recipientName: ord.recipientName,
          phone: ord.phone,
          address: ord.address,
          district: ord.city || ord.postalCode,
          postalCode: ord.postalCode,
          skuSummary: waterBreakdown.skuSummary,
          qty350ml: waterBreakdown.qty350ml,
          qty600ml: waterBreakdown.qty600ml,
          qty1500ml: waterBreakdown.qty1500ml,
          totalPacks: waterBreakdown.totalPacks,
          itemsSummary: waterBreakdown.itemsSummary,
          customerNote: customerNoteParts.join(' | '),
          needsTaxInvoice: needsTax,
          driverId: currentUser.id,
          driverUsername: currentUser.email || '',
          driverName,
          driverPhone,
          vehiclePlate,
          assignedRoute: ord.assignedRoute || '',
          status: 'deferred',
          statusLabel: 'เลื่อนส่ง',
          driverNote: effectiveReason,
          photoProductUrl: existingPod?.photoProductUrl || '',
          photoReceiptUrl: existingPod?.photoReceiptUrl || '',
          photoLocationUrl: existingPod?.photoLocationUrl || '',
          latitude: existingPod?.latitude,
          longitude: existingPod?.longitude,
          locationText: existingPod?.locationText || '',
          deliveredAt: nowMeta.iso,
          deliveredDateDisplay: nowMeta.dateDisplay,
          deliveredTimeDisplay: nowMeta.timeDisplay,
          syncedCompletedJobs: false,
          updatedAt: nowMeta.iso,
          sheetsRowIndex: existingPod?.sheetsRowIndex,
        };
      });

      const savedPods: OnlineDeliveryPodRecord[] = [];
      if (onlineOpsSpreadsheetId) {
        const CHUNK = 3;
        for (let i = 0; i < builtPods.length; i += CHUNK) {
          const slice = builtPods.slice(i, i + CHUNK);
          setBulkDeferProgressText(
            `กำลังบันทึกงานเลื่อนส่ง ${Math.min(i + slice.length, builtPods.length)}/${
              builtPods.length
            } จุด...`
          );
          const chunkRes = await Promise.all(
            slice.map((pod) =>
              upsertOnlineDeliveryPodToSheet(onlineOpsSpreadsheetId, pod).catch(() => pod)
            )
          );
          savedPods.push(...chunkRes);
        }
      } else {
        savedPods.push(...builtPods);
      }

      // 2b) Keep in-memory Sales Motocycle orders immediately synced for deferred stops (Total_DB_Online is single source of truth)
      const mcPendingStops = pendingStops.filter((ord) => isSalesMotocycleRow(ord));
      for (const ord of mcPendingStops) {
        onSalesOrderStatusSynced?.(ord.orderNumber, 'pending');
      }

      // 3) Update local React & localStorage immediately
      setAllPlanRows((prev) =>
        prev.map((r) =>
          r.planDate === selectedDate &&
          targetOrderKeys.has(String(r.orderNumber || '').trim().toUpperCase())
            ? applyDeferToPlanRow(r)
            : r
        )
      );

      setPodRecords((prev) => {
        const next = mergeOnlineDeliveryPods(prev, savedPods);
        saveLocalOnlineDeliveryPods(next);
        return next;
      });

      if (savedPods.length === 1) {
        void publishNotificationToSupabase(
          buildOnlinePodNotificationPayload(savedPods[0], currentUser)
        );
      } else if (savedPods.length > 1) {
        void publishNotificationToSupabase(
          buildBulkDeferNotificationPayload({
            count: savedPods.length,
            reason: effectiveReason,
            planDate: selectedDate,
            driverName: savedPods[0]?.driverName || currentUser.name || 'คนขับออนไลน์',
            actorId: currentUser.id,
          })
        );
      }

      setIsBulkDeferOpen(false);
      setBulkDeferCustomNote('');
      const maxNextRound = pendingStops.reduce(
        (m, ord) => Math.max(m, (parseCarryoverMeta(ord.sellerNote, ord.deliveryStatus).round || 0) + 1),
        1
      );
      onShowToast?.(
        'success',
        `ปิดรอบวันสำเร็จ · ส่งกลับ "รอจัดแผน" ${pendingStops.length} จุด`,
        `ย้ายงานที่เหลือไปคิว "รอจัดแผน" วันที่ ${formatThaiShortDate(
          nextWorkingDate
        )} (สูงสุดรอบที่ ${maxNextRound} · เหตุผล: ${effectiveReason})`
      );
    } catch (err: any) {
      onShowToast?.(
        'error',
        'บันทึกปิดรอบวันไม่สำเร็จ',
        err?.message || 'กรุณาตรวจสอบสัญญาณอินเทอร์เน็ตแล้วลองใหม่อีกครั้ง'
      );
    } finally {
      setIsBulkDeferSubmitting(false);
      setBulkDeferProgressText('');
    }
  };

  // Free 1-tap Copy Summary for LINE
  const handleCopyDaySummaryForLine = async () => {
    const activeDriverTitle = canViewAllDrivers
      ? adminDriverFilter === '__all__'
        ? 'ทุกสายรถ'
        : adminDriverFilter
      : `${currentUser.name}${driverIdentity.primaryPlate ? ` (${driverIdentity.primaryPlate})` : ''}`;

    const issueOrders = groupedStops.filter((o) => {
      const st = getEffectiveStatus(o);
      return st === 'deferred' || st === 'cancelled';
    });

    const lines = [
      `สรุปงานจัดส่งออนไลน์ วันที่ ${formatThaiShortDate(selectedDate)}`,
      `พนักงานขับรถ: ${activeDriverTitle}`,
      `────────────────────`,
      `ทั้งหมด: ${stats.totalStops} จุด (${stats.totalPacks} แพค)`,
      `ส่งสำเร็จ: ${stats.completed} จุด (${stats.completedPacks} แพค)`,
      `คงเหลือรอส่ง: ${stats.pending} จุด`,
      `เลื่อนส่ง / ยกเลิก: ${stats.issues} จุด`,
    ];

    if (issueOrders.length > 0) {
      lines.push(`────────────────────`, `รายการเลื่อนส่ง/มีปัญหา:`);
      issueOrders.forEach((o, i) => {
        const pod = podByOrderKey.get(o.orderNumber.trim().toUpperCase());
        lines.push(
          `${i + 1}. ${o.orderNumber} (${o.recipientName}) — ${pod?.statusLabel || 'เลื่อนส่ง'}${
            pod?.driverNote ? `: ${pod.driverNote}` : ''
          }`
        );
      });
    }

    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedTextFlag('summary');
      setTimeout(() => setCopiedTextFlag(null), 2200);
      onShowToast?.('success', 'คัดลอกสรุปส่ง LINE แล้ว', 'นำไปวางส่งในกลุ่ม LINE ได้ทันที');
    } catch {
      onShowToast?.('error', 'ไม่สามารถคัดลอกข้อความได้');
    }
  };

  const handleCopySinglePodForLine = async (ord: OnlineGroupedOrder, pod?: OnlineDeliveryPodRecord) => {
    const st = getPodStatusMeta(pod?.status || getEffectiveStatus(ord));
    const lines = [
      `[${st.label}] ออเดอร์ ${ord.orderNumber}`,
      `ลูกค้า: ${ord.recipientName} (${ord.postalCode})`,
      `สินค้า: ${ord.totalPacks} แพค (${ord.items.map((i) => i.sku || i.productName).join(', ')})`,
      pod?.deliveredTimeDisplay ? `เวลา: ${pod.deliveredDateDisplay} ${pod.deliveredTimeDisplay}` : '',
      pod?.driverNote ? `หมายเหตุ: ${pod.driverNote}` : '',
      pod?.photoReceiptUrl ? `1. รูปใบส่งของ: ${pod.photoReceiptUrl}` : '',
      pod?.photoProductUrl ? `2. รูปสินค้า: ${pod.photoProductUrl}` : '',
      pod?.photoLocationUrl ? `3. รูปสถานที่: ${pod.photoLocationUrl}` : '',
    ].filter(Boolean);

    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedTextFlag(ord.orderNumber);
      setTimeout(() => setCopiedTextFlag(null), 2000);
      onShowToast?.('success', 'คัดลอกรายงานจุดส่งแล้ว', 'พร้อมวางส่งเข้ากลุ่ม LINE');
    } catch {
      onShowToast?.('error', 'คัดลอกข้อความไม่สำเร็จ');
    }
  };

  return (
    <div id="driver-online-delivery-root" className="w-full space-y-4 pb-10">
      {/* Top Operational Header Card */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4 sm:p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl page-header-icon flex items-center justify-center shadow-sm shrink-0">
              <Truck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-extrabold text-slate-900 leading-tight truncate">
                งานจัดส่งของฉัน (ออนไลน์)
              </h1>
              <p className="text-xs text-slate-500 mt-0.5 truncate">
                {canViewAllDrivers
                  ? `ผู้ตรวจสอบ: ${currentUser.name}`
                  : `${currentUser.name}${
                      driverIdentity.primaryPlate ? ` · ทะเบียน ${driverIdentity.primaryPlate}` : ''
                    }`}
              </p>
              {lastRefreshedAt && (
                <p className="text-[11px] text-slate-500 mt-0.5 truncate tabular-nums">
                  อัปเดตล่าสุด {lastRefreshedAt}
                  {canViewAllDrivers ? ' · เลือกดูงานรายสายคนขับได้' : ''}
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:flex items-center gap-2 sm:gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleCopyDaySummaryForLine}
              disabled={groupedStops.length === 0}
              className="h-11 sm:h-9 inline-flex items-center justify-center gap-1.5 px-3 rounded-xl sm:rounded-lg border border-slate-200 bg-white hover:bg-slate-50 active:scale-[0.98] disabled:opacity-50 text-slate-700 text-xs font-bold sm:font-semibold whitespace-nowrap shrink-0 transition-all cursor-pointer"
            >
              {copiedTextFlag === 'summary' ? (
                <Check className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-emerald-600" />
              ) : (
                <Share2 className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-slate-500" />
              )}
              <span>{copiedTextFlag === 'summary' ? 'คัดลอกแล้ว' : 'ส่ง LINE'}</span>
            </button>

            {canOpenOnlineDelivery && onNavigateToOnlineDelivery && (
              <button
                type="button"
                onClick={onNavigateToOnlineDelivery}
                className="hidden sm:inline-flex h-9 items-center justify-center gap-1.5 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              >
                <Package className="w-3.5 h-3.5 text-blue-600" />
                <span>ข้อมูลส่ง</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => loadData(false)}
              disabled={isLoading}
              className="h-11 sm:h-9 inline-flex items-center justify-center gap-1.5 px-3.5 rounded-xl sm:rounded-lg bg-blue-600 hover:bg-blue-700 active:scale-[0.98] disabled:opacity-60 text-white text-xs font-bold whitespace-nowrap shrink-0 shadow-xs shadow-blue-600/20 transition-all cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 sm:w-3.5 sm:h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
              <span>รีเฟรช</span>
            </button>
          </div>
        </div>

        {/* Date Selector + Admin Driver Switcher Row */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 pt-2.5 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative inline-flex items-center flex-1 sm:flex-initial">
              <Calendar className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-slate-400 absolute left-3 sm:left-2.5 pointer-events-none" />
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                aria-label="เลือกวันที่จัดส่ง"
                className="w-full sm:w-auto h-11 sm:h-9 pl-9 sm:pl-8 pr-3 sm:pr-2.5 rounded-xl sm:rounded-lg border border-slate-200 bg-slate-50/70 text-sm sm:text-sm font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
            </label>

            {availablePlanDates.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 max-w-full">
                {availablePlanDates.map((d) => {
                  const active = d.date === selectedDate;
                  return (
                    <button
                      key={d.date}
                      type="button"
                      onClick={() => setSelectedDate(d.date)}
                      className={`h-10 sm:h-9 px-3 rounded-xl sm:rounded-lg text-xs font-bold whitespace-nowrap transition-colors active:scale-[0.97] cursor-pointer ${
                        active
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                      }`}
                    >
                      {formatThaiShortDate(d.date)}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {canViewAllDrivers && (
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-xs font-semibold text-slate-500 whitespace-nowrap flex items-center gap-1">
                <UserCheck className="w-3.5 h-3.5 text-slate-400" />
                สายรถ:
              </span>
              <select
                value={adminDriverFilter}
                onChange={(e) => setAdminDriverFilter(e.target.value)}
                aria-label="เลือกดูงานของคนขับ"
                className="h-11 sm:h-9 flex-1 sm:w-60 px-3 sm:px-2.5 rounded-xl sm:rounded-lg border border-slate-200 bg-white text-sm sm:text-sm font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              >
                <option value="__all__">
                  ทุกสายรถ ({dateDriverOptions.reduce((s, d) => s + d.stopCount, 0)} จุด)
                </option>
                {dateDriverOptions.map((d) => (
                  <option key={d.name} value={d.name}>
                    {d.name} ({d.stopCount} จุด)
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </div>

      {/* Compact Progress Status Strip (Summary KPI cards moved to สรุปผลการจัดส่ง menu) */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs px-3.5 py-3 sm:px-5 sm:py-3.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 tabular-nums">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 min-w-0">
            <span className="text-xs sm:text-sm font-bold text-slate-900">
              ความคืบหน้าวันที่ {formatThaiShortDate(selectedDate)}
            </span>
            <span className="text-[11px] sm:text-xs text-slate-500">
              รวม {stats.totalPacks.toLocaleString()} แพค
            </span>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <span className="text-xs sm:text-sm font-extrabold text-blue-700">
              ส่งแล้ว {stats.completed}/{stats.totalStops} จุด ({stats.progressPct}%)
            </span>
            {onNavigateToSummary && (
              <button
                type="button"
                onClick={onNavigateToSummary}
                className="inline-flex items-center gap-0.5 text-[11px] sm:text-xs font-semibold text-slate-600 hover:text-blue-700 whitespace-nowrap transition-colors cursor-pointer"
              >
                <span>สรุปผล</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
          <div
            className="h-full rounded-full bg-emerald-500 transition-all duration-300"
            style={{ width: `${stats.progressPct}%` }}
          />
        </div>

        {/* 1C: Shift-End Bulk Defer Action Row (shown only when driver has remaining pending stops & hasn't submitted daily expense) */}
        {canSubmitPod && pendingStops.length > 0 && !submittedExpenseForSelectedDate && (
          <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-t border-slate-100">
            <span className="text-xs text-slate-500 tabular-nums">
              คงเหลือรอส่ง{' '}
              <strong className="text-slate-800">{pendingStops.length} จุด</strong> (
              {pendingPacksTotal.toLocaleString()} แพค)
            </span>
            <button
              type="button"
              onClick={() => {
                setBulkDeferReasonPreset(CARRYOVER_REASON_PRESETS[0]);
                setBulkDeferCustomNote('');
                setIsBulkDeferOpen(true);
              }}
              className="w-full sm:w-auto min-h-[44px] sm:min-h-[36px] px-3.5 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 active:scale-[0.98] text-amber-900 border border-amber-300 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer whitespace-nowrap shrink-0 tabular-nums"
            >
              <Clock className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
              <span>ปิดรอบ / เลื่อนที่เหลือ ({pendingStops.length})</span>
            </button>
          </div>
        )}
      </div>

      {/* Daily Start/End Mileage Status Strip (Drivers + Admin Single-Driver Preview) */}
      {(isDriverSubjectToMileage || adminSelectedDriverMileage) && (
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs px-3.5 py-3 sm:px-5 sm:py-3.5">
          {isDriverSubjectToMileage ? (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start sm:items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
                  <Gauge className="w-5 h-5" />
                </div>
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                    <span className="font-bold text-slate-900">
                      เลขไมล์รอบวันที่ {formatThaiShortDate(currentShiftDate)}
                    </span>
                    <span className="text-slate-400">·</span>
                    <span className="text-slate-500">
                      {dailyMileage?.vehiclePlate || driverIdentity.primaryPlate || 'ยังไม่ระบุทะเบียน'}
                    </span>
                    <span className="text-slate-400 hidden sm:inline">·</span>
                    <span className="text-[11px] text-slate-400 hidden sm:inline">รีเซ็ต 05:00 น.</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs tabular-nums">
                    <div className="inline-flex items-center gap-1.5">
                      <span className="text-slate-500">ไมล์ไป:</span>
                      <strong className="text-slate-900 font-bold">
                        {dailyMileage?.startMileage
                          ? `${parseMileageNumber(dailyMileage.startMileage).toLocaleString()} กม.`
                          : 'ยังไม่บันทึก'}
                      </strong>
                      {dailyMileage?.startMileagePhoto && (
                        <button
                          type="button"
                          onClick={() => setLightboxUrl(resolvePreviewImageSrc(dailyMileage.startMileagePhoto))}
                          title="ดูรูปหน้าปัดไมล์ไป"
                          className="w-7 h-7 rounded-md overflow-hidden border border-slate-200 hover:border-blue-500 shrink-0 cursor-pointer"
                        >
                          <img
                            src={resolvePreviewImageSrc(dailyMileage.startMileagePhoto)}
                            alt="รูปหน้าปัดไมล์ไป"
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        </button>
                      )}
                    </div>

                    <span className="text-slate-300">·</span>

                    <div className="inline-flex items-center gap-1.5">
                      <span className="text-slate-500">ไมล์กลับ:</span>
                      <strong className="text-slate-900 font-bold">
                        {dailyMileage?.endMileage
                          ? `${parseMileageNumber(dailyMileage.endMileage).toLocaleString()} กม.`
                          : 'รอปิดงาน'}
                      </strong>
                      {dailyMileage?.endMileagePhoto && (
                        <button
                          type="button"
                          onClick={() => setLightboxUrl(resolvePreviewImageSrc(dailyMileage.endMileagePhoto))}
                          title="ดูรูปหน้าปัดไมล์กลับ"
                          className="w-7 h-7 rounded-md overflow-hidden border border-slate-200 hover:border-emerald-500 shrink-0 cursor-pointer"
                        >
                          <img
                            src={resolvePreviewImageSrc(dailyMileage.endMileagePhoto)}
                            alt="รูปหน้าปัดไมล์กลับ"
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        </button>
                      )}
                    </div>

                    {dailyMileage && dailyMileage.totalDistanceKm > 0 && (
                      <>
                        <span className="text-slate-300">·</span>
                        <span className="font-bold text-emerald-700">
                          ระยะทางรวม {dailyMileage.totalDistanceKm.toLocaleString()} กม.
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              <div className="shrink-0">
                {!dailyMileage?.startMileage ? (
                  <button
                    type="button"
                    onClick={() => setManualMileageModalMode('start')}
                    className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-[0.98] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shadow-xs shadow-blue-600/20 transition-all cursor-pointer whitespace-nowrap"
                  >
                    <Gauge className="w-4 h-4 shrink-0" />
                    <span>บันทึกเลขไมล์ไป</span>
                  </button>
                ) : !dailyMileage?.endMileage ? (
                  <button
                    type="button"
                    onClick={() => setManualMileageModalMode('end')}
                    className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shadow-xs shadow-emerald-600/20 transition-all cursor-pointer whitespace-nowrap"
                  >
                    <Flag className="w-4 h-4 shrink-0" />
                    <span>ปิดงาน / ใส่เลขไมล์กลับ</span>
                  </button>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>ปิดงานเรียบร้อยแล้ว</span>
                  </span>
                )}
              </div>
            </div>
          ) : adminSelectedDriverMileage ? (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
              <div className="flex items-center gap-2 text-slate-700">
                <Gauge className="w-4 h-4 text-slate-500 shrink-0" />
                <span className="font-bold text-slate-900">
                  เลขไมล์ {adminSelectedDriverMileage.driverName}
                  {adminSelectedDriverMileage.vehiclePlate
                    ? ` (${adminSelectedDriverMileage.vehiclePlate})`
                    : ''}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="inline-flex items-center gap-1.5">
                  <span className="text-slate-500">ไป:</span>
                  <strong className="text-slate-900">
                    {adminSelectedDriverMileage.startMileage
                      ? `${parseMileageNumber(adminSelectedDriverMileage.startMileage).toLocaleString()} กม.`
                      : '-'}
                  </strong>
                  {adminSelectedDriverMileage.startMileagePhoto && (
                    <button
                      type="button"
                      onClick={() =>
                        setLightboxUrl(resolvePreviewImageSrc(adminSelectedDriverMileage.startMileagePhoto))
                      }
                      className="w-6 h-6 rounded overflow-hidden border border-slate-200 cursor-pointer"
                    >
                      <img
                        src={resolvePreviewImageSrc(adminSelectedDriverMileage.startMileagePhoto)}
                        alt="รูปหน้าปัดไมล์ไป"
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    </button>
                  )}
                </span>
                <span className="text-slate-300">·</span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="text-slate-500">กลับ:</span>
                  <strong className="text-slate-900">
                    {adminSelectedDriverMileage.endMileage
                      ? `${parseMileageNumber(adminSelectedDriverMileage.endMileage).toLocaleString()} กม.`
                      : '-'}
                  </strong>
                  {adminSelectedDriverMileage.endMileagePhoto && (
                    <button
                      type="button"
                      onClick={() =>
                        setLightboxUrl(resolvePreviewImageSrc(adminSelectedDriverMileage.endMileagePhoto))
                      }
                      className="w-6 h-6 rounded overflow-hidden border border-slate-200 cursor-pointer"
                    >
                      <img
                        src={resolvePreviewImageSrc(adminSelectedDriverMileage.endMileagePhoto)}
                        alt="รูปหน้าปัดไมล์กลับ"
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    </button>
                  )}
                </span>
                {adminSelectedDriverMileage.totalDistanceKm > 0 && (
                  <>
                    <span className="text-slate-300">·</span>
                    <strong className="text-emerald-700">
                      รวม {adminSelectedDriverMileage.totalDistanceKm.toLocaleString()} กม.
                    </strong>
                  </>
                )}
              </div>
            </div>
          ) : null}
        </div>
      )}

      {/* Return-to-Warehouse Banner for Urgently Cancelled Orders */}
      <DriverReturnToWarehouseBanner
        cancelledOrders={cancelledStops}
        onTriggerAcknowledge={(orders) => setManualAckModalOrders(orders)}
      />

      {/* Filter Segmented Bar + Search (hidden once driver submits daily expense log for selectedDate) */}
      {!submittedExpenseForSelectedDate && (
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-2.5 sm:p-3 flex flex-col md:flex-row items-stretch md:items-center gap-2.5">
        <div
          role="tablist"
          aria-label="กรองสถานะจุดส่ง"
          className="grid grid-cols-4 sm:inline-flex items-center bg-slate-100 p-1 rounded-xl gap-1 shrink-0"
        >
          {(
            [
              { id: 'all', label: `ทั้งหมด (${stats.totalStops})`, mobileLabel: `ทั้งหมด ${stats.totalStops}` },
              { id: 'pending', label: `รอส่ง (${stats.pending})`, mobileLabel: `รอส่ง ${stats.pending}` },
              { id: 'completed', label: `สำเร็จ (${stats.completed})`, mobileLabel: `สำเร็จ ${stats.completed}` },
              { id: 'issue', label: `ปัญหา (${stats.issues})`, mobileLabel: `ปัญหา ${stats.issues}` },
            ] as Array<{ id: FilterMode; label: string; mobileLabel: string }>
          ).map((tab) => {
            const active = filterMode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setFilterMode(tab.id)}
                className={`h-11 sm:h-9 px-1.5 sm:px-3 rounded-lg text-xs font-bold whitespace-nowrap transition-all active:scale-[0.98] cursor-pointer tabular-nums ${
                  active
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span className="sm:hidden">{tab.mobileLabel}</span>
                <span className="hidden sm:inline">{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-slate-400 absolute left-3.5 sm:left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="ค้นหาเลขออเดอร์ ชื่อลูกค้า เบอร์โทร ที่อยู่ หรือรหัสไปรษณีย์..."
            className="w-full h-11 sm:h-10 pl-10 sm:pl-9 pr-9 rounded-xl border border-slate-200 bg-slate-50/60 text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="ล้างคำค้นหา"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center text-slate-400 hover:text-slate-700 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>
      )}

      {/* Background Sync Failed Recovery Bar (only appears when a background upload/save fails on weak mobile signal) */}
      {bgSyncJobs.some((j) => j.status === 'error') && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-3.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-rose-800">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>
                มีงานซิงก์ขึ้นคลาวด์ไม่สำเร็จ ({bgSyncJobs.filter((j) => j.status === 'error').length}{' '}
                รายการ)
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                bgSyncJobs
                  .filter((j) => j.status === 'error')
                  .forEach((j) => void executeBackgroundPodSync(j));
              }}
              className="min-h-[34px] px-3 py-1 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer whitespace-nowrap"
            >
              ส่งซ้ำทั้งหมด
            </button>
          </div>
          <div className="space-y-1">
            {bgSyncJobs
              .filter((j) => j.status === 'error')
              .map((job) => (
                <div
                  key={job.orderKey}
                  className="flex items-center justify-between gap-2 text-[11px] bg-white border border-rose-100 rounded-xl px-3 py-1.5"
                >
                  <div className="min-w-0">
                    <span className="font-mono font-bold text-slate-900">#{job.orderNumber}</span>{' '}
                    <span className="text-slate-600 truncate">{job.recipientName}</span>
                    {job.errorMessage && (
                      <p className="text-rose-600 truncate">{job.errorMessage}</p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => void executeBackgroundPodSync(job)}
                    className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    ส่งซ้ำ
                  </button>
                </div>
              ))}
          </div>
        </div>
      )}

      {/* Error Banner */}
      {loadError && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 flex items-start gap-3 text-sm text-rose-800">
          <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <p className="font-bold">ไม่สามารถโหลดแผนจัดส่งได้</p>
            <p className="text-xs text-rose-700 mt-0.5">{loadError}</p>
          </div>
          <button
            type="button"
            onClick={() => loadData(false)}
            className="min-h-[40px] px-3 py-1.5 rounded-xl bg-white border border-rose-200 text-xs font-bold text-rose-700 hover:bg-rose-100 cursor-pointer"
          >
            ลองใหม่
          </button>
        </div>
      )}

      {/* Expense Already Submitted State — Hide Orders for Driver */}
      {submittedExpenseForSelectedDate ? (
        <div className="bg-white rounded-2xl border border-emerald-200 p-8 sm:p-10 text-center space-y-3 shadow-xs">
          <div className="w-14 h-14 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center mx-auto">
            <CheckCircle2 className="w-7 h-7" />
          </div>
          <div className="max-w-md mx-auto space-y-1.5">
            <h3 className="text-base sm:text-lg font-extrabold text-slate-900">
              บันทึกค่าใช้จ่ายประจำวันที่ {formatThaiShortDate(selectedDate)} เรียบร้อยแล้ว
            </h3>
            <p className="text-xs sm:text-sm text-slate-500 leading-relaxed">
              ปิดงานประจำวันเรียบร้อยแล้ว ระบบจึงไม่แสดงรายการออเดอร์ของวันที่นี้อีก
            </p>
          </div>
        </div>
      ) : isLoading && groupedStops.length === 0 ? (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-3.5">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="bg-white rounded-2xl border border-slate-200/80 p-4 space-y-3 animate-pulse"
            >
              <div className="flex justify-between">
                <div className="h-4 w-36 bg-slate-200 rounded" />
                <div className="h-4 w-20 bg-slate-200 rounded" />
              </div>
              <div className="h-5 w-48 bg-slate-200 rounded" />
              <div className="h-10 w-full bg-slate-100 rounded-xl" />
              <div className="grid grid-cols-3 gap-2">
                <div className="h-11 bg-slate-100 rounded-xl" />
                <div className="h-11 bg-slate-100 rounded-xl" />
                <div className="h-11 bg-slate-200 rounded-xl" />
              </div>
            </div>
          ))}
        </div>
      ) : filteredStops.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200/80 p-8 sm:p-12 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
            <Truck className="w-6 h-6" />
          </div>
          <div className="max-w-md mx-auto space-y-1">
            <h3 className="text-base font-bold text-slate-900">
              {groupedStops.length === 0
                ? `ยังไม่มีรายการจัดส่งสำหรับวันที่ ${formatThaiShortDate(selectedDate)}`
                : 'ไม่พบรายการที่ตรงกับตัวกรอง'}
            </h3>
            <p className="text-xs sm:text-sm text-slate-500 leading-relaxed">
              {groupedStops.length === 0
                ? !canViewAllDrivers
                  ? `ระบบจะแสดงเฉพาะออเดอร์ที่ผู้จัดแผนมอบหมายให้ชื่อ "${currentUser.name}"${
                      driverIdentity.primaryPlate ? ` หรือทะเบียน "${driverIdentity.primaryPlate}"` : ''
                    } เท่านั้น`
                  : 'ตรวจสอบว่าได้บันทึกแผนงานจัดส่งออนไลน์และจัดรถให้วันดังกล่าวเรียบร้อยแล้ว'
                : 'ลองเปลี่ยนตัวกรองสถานะหรือล้างคำค้นหา'}
            </p>
          </div>
          {!sheetsConnected && (
            <p className="text-xs text-amber-700 font-medium">
              สถานะ: ยังไม่ได้เชื่อมต่อ Google Sheets
            </p>
          )}
        </div>
      ) : (
        /* Order Stop Cards Grid — 1 col mobile, 2 cols wide desktop */
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-3.5">
          {filteredStops.map((ord, idx) => {
            const pod = podByOrderKey.get(ord.orderNumber.trim().toUpperCase());
            const effectiveStatus = getEffectiveStatus(ord);
            const statusMeta = getPodStatusMeta(effectiveStatus);
            const matchedTax = taxInvoiceMap.get(normalizeShopeeOrderNumber(ord.orderNumber));
            const needsTax = Boolean(matchedTax || ord.noteFlags?.needsTaxInvoice);
            const telHref = ord.phone && !ord.phone.includes('*') ? toTelHref(ord.phone) : '';
            const mapsHref = isPiggybackSalesRow(ord)
              ? resolveSalesCustomerNavigationHref(
                  ord,
                  salesCustomerLocationIndex,
                  salesOrderByNumberMap
                )
              : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                  [ord.address, ord.city, ord.postalCode !== 'MASKED' ? ord.postalCode : '']
                    .filter(Boolean)
                    .join(' ')
                )}`;
            const photos = [
              { label: 'ใบส่งของ', url: pod?.photoReceiptUrl || '' },
              { label: 'สินค้า', url: pod?.photoProductUrl || '' },
              { label: 'สถานที่', url: pod?.photoLocationUrl || '' },
            ].filter((p) => Boolean(p.url));

            return (
              <article
                key={ord.orderGroupKey}
                className={`rounded-2xl border shadow-xs p-3.5 sm:p-4 flex flex-col justify-between gap-2.5 sm:gap-3 transition-colors ${statusMeta.surfaceClass}`}
              >
                {/* Top Metadata Row (Zero-Pill Clean Typography) */}
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs tabular-nums">
                        <span className="font-extrabold text-slate-900">จุดที่ {idx + 1}</span>
                        <span className="text-slate-300">·</span>
                        <span className="font-mono font-semibold text-blue-700 break-all">
                          {ord.orderNumber}
                        </span>
                        <span className="text-slate-300">·</span>
                        <span
                          className={
                            isSalesMotocycleRow(ord)
                              ? 'font-extrabold text-cyan-700'
                              : 'font-semibold text-slate-600'
                          }
                        >
                          {ord.platform}
                        </span>
                        {ord.sourceSheetTab === SALES_DELIVERY_PLAN_TAB_NAME && (
                          <>
                            <span className="text-slate-300">·</span>
                            <span className="font-bold text-[#0F766E]">แผนงานเซลล์</span>
                          </>
                        )}
                        {ord.carryoverMeta.isCarryover && (
                          <>
                            <span className="text-slate-300">·</span>
                            <span
                              className={
                                ord.carryoverMeta.isRepeated
                                  ? 'font-bold text-rose-600'
                                  : 'font-bold text-indigo-700'
                              }
                              title={ord.carryoverMeta.detailLabel}
                            >
                              {ord.carryoverMeta.shortBadgeLabel}
                            </span>
                          </>
                        )}
                        {ord.postalCode && ord.postalCode !== 'MASKED' && (
                          <>
                            <span className="text-slate-300">·</span>
                            <span className="font-mono font-semibold text-slate-700">
                              {ord.postalCode}
                            </span>
                          </>
                        )}
                      </div>
                      <h2 className="text-base font-extrabold text-slate-900 mt-1 leading-snug">
                        {ord.recipientName || 'ไม่ระบุชื่อผู้รับ'}
                      </h2>
                      {(() => {
                        const codLabel = extractCashOnDeliveryLabel(ord.buyerNote);
                        if (!codLabel) return null;
                        return (
                          <p className="text-xs font-extrabold text-amber-800 bg-amber-100/90 border border-amber-300 rounded-lg px-2 py-0.5 mt-1 inline-block">
                            💵 {codLabel}
                          </p>
                        );
                      })()}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0 pt-0.5">
                      <span className={`w-2 h-2 rounded-full ${statusMeta.dotClass}`} />
                      <span className={`text-xs font-bold whitespace-nowrap ${statusMeta.textClass}`}>
                        {statusMeta.label}
                      </span>
                    </div>
                  </div>

                  {/* Driver & Route metadata when viewing all drivers */}
                  {canViewAllDrivers && (ord.assignedDriver || ord.assignedRoute) && (
                    <p className="text-xs text-slate-500">
                      สายรถ: <span className="font-semibold text-slate-700">{ord.assignedDriver || '-'}</span>
                      {ord.assignedRoute ? ` · ${ord.assignedRoute}` : ''}
                    </p>
                  )}

                  {/* Address */}
                  <div className="flex items-start gap-2 text-xs sm:text-sm text-slate-700 leading-relaxed">
                    <MapPin className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <p className="break-words">{ord.address || 'ไม่ระบุที่อยู่'}</p>
                      {ord.phone && (
                        <p className="text-xs font-mono text-slate-500 mt-0.5">
                          โทร: {ord.phone}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Items & Real Pack Count */}
                  <div className="rounded-xl bg-white/80 border border-slate-200/70 px-3 py-2.5 space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-500">รายการสินค้า</span>
                      <span className="font-extrabold text-slate-900 tabular-nums">
                        รวม {ord.totalPacks.toLocaleString()} แพค
                      </span>
                    </div>
                    <ul className="space-y-1 text-xs text-slate-700">
                      {ord.items.map((it, itemIdx) => {
                        const prodInfo = resolveProductName(it.sku, it.productName);
                        const itemTooltip =
                          prodInfo.matchedFromCatalog &&
                          prodInfo.rawName &&
                          prodInfo.rawName !== prodInfo.displayName
                            ? `${prodInfo.displayName}\nชื่อต้นฉบับ: ${prodInfo.rawName}`
                            : prodInfo.displayName;
                        return (
                          <li
                            key={`${it.sku}-${itemIdx}`}
                            title={itemTooltip}
                            className="flex items-baseline justify-between gap-2"
                          >
                            <span className="min-w-0 leading-snug">
                              <span className="font-semibold text-slate-900">
                                {prodInfo.displayName}
                              </span>
                              {it.sku && it.sku !== '-' && (
                                <span className="ml-1.5 font-mono text-[11px] font-medium text-slate-400">
                                  ({it.sku})
                                </span>
                              )}
                            </span>
                            <span className="font-bold text-slate-800 whitespace-nowrap tabular-nums shrink-0">
                              ×{it.quantity}
                              {!it.isNonWater && it.totalPacks > 0 ? ` (${it.totalPacks} แพค)` : ''}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  </div>

                  {/* Special Alerts: Tax Invoice, Office Hours, Buyer/Seller Notes */}
                  {(needsTax || ord.noteFlags?.weekdayOfficeHoursOnly || ord.buyerNote || ord.sellerNote) && (
                    <div className="space-y-1.5 pt-0.5">
                      {needsTax && (
                        <div className="flex items-center gap-1.5 rounded-xl bg-amber-50 border border-amber-200/80 px-2.5 py-1.5 pointer-events-none select-none">
                          <FileText className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                          <span className="text-[11px] sm:text-xs font-bold text-amber-900 truncate">
                            ลูกค้าขอใบกำกับภาษี
                          </span>
                        </div>
                      )}

                      {ord.noteFlags?.weekdayOfficeHoursOnly && (
                        <p className="text-xs font-semibold text-indigo-700 flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5 shrink-0" />
                          ส่งเฉพาะวันจันทร์–ศุกร์ / เวลาราชการ
                        </p>
                      )}

                      {(ord.buyerNote || ord.sellerNote) && (
                        <div className="text-xs text-slate-600 space-y-0.5">
                          {ord.buyerNote && (
                            <p>
                              <span className="font-semibold text-slate-700">หมายเหตุลูกค้า:</span>{' '}
                              {ord.buyerNote}
                            </p>
                          )}
                          {ord.sellerNote && (
                            <p>
                              <span className="font-semibold text-slate-700">หมายเหตุร้านค้า:</span>{' '}
                              {ord.sellerNote}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Existing POD Evidence Preview */}
                  {pod && (
                    <div className="rounded-xl bg-white border border-slate-200/80 p-3 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-bold text-slate-800 flex items-center gap-1.5">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                          บันทึกเมื่อ {pod.deliveredDateDisplay} {pod.deliveredTimeDisplay}
                        </span>
                        <div className="flex items-center gap-2">
                          {pod.syncedCompletedJobs && (
                            <span className="text-[11px] font-semibold text-emerald-700">
                              ซิงก์ข้อมูลจัดส่งแล้ว
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => handleCopySinglePodForLine(ord, pod)}
                            className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-700 hover:underline cursor-pointer"
                          >
                            {copiedTextFlag === ord.orderNumber ? (
                              <>
                                <Check className="w-3 h-3 text-emerald-600" />
                                คัดลอกแล้ว
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3" />
                                ส่ง LINE
                              </>
                            )}
                          </button>
                        </div>
                      </div>

                      {pod.driverNote && (
                        <p className="text-xs text-slate-600">
                          <span className="font-semibold text-slate-700">บันทึกคนขับ:</span>{' '}
                          {pod.driverNote}
                        </p>
                      )}

                      {pod.locationText && (
                        <a
                          href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                            pod.locationText
                          )}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] font-mono text-blue-600 hover:underline"
                        >
                          <MapPin className="w-3 h-3" />
                          พิกัด: {pod.locationText}
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}

                      {photos.length > 0 && (
                        <div className="flex items-center gap-2 pt-1 overflow-x-auto">
                          {photos.map((ph) => (
                            <button
                              key={ph.label}
                              type="button"
                              onClick={() => setLightboxUrl(resolvePreviewImageSrc(ph.url))}
                              className="group relative w-16 h-16 rounded-xl overflow-hidden border border-slate-200 bg-slate-100 shrink-0 cursor-pointer"
                            >
                              <img
                                src={resolvePreviewImageSrc(ph.url)}
                                alt={ph.label}
                                className="w-full h-full object-cover"
                                loading="lazy"
                              />
                              <span className="absolute inset-x-0 bottom-0 bg-slate-900/70 text-white text-[10px] font-semibold text-center py-0.5">
                                {ph.label}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  {effectiveStatus === 'cancelled' && (() => {
                    const cancelMeta = parseUrgentCancelMeta(ord.sellerNote, 'cancelled');
                    return (
                      <div className="rounded-lg bg-rose-50/80 border border-rose-200/80 px-2.5 py-2 text-[11px] text-rose-900 space-y-0.5">
                        <div className="font-semibold">
                          เหตุผลยกเลิก: {cancelMeta.reason || 'แอดมินแจ้งยกเลิกด่วน'}
                        </div>
                        {(cancelMeta.cancelledBy || cancelMeta.cancelledTimeLabel) && (
                          <div className="text-rose-800/90 flex flex-wrap items-center gap-x-1.5">
                            {cancelMeta.cancelledBy && (
                              <span>
                                ผู้ส่งเคส: <strong className="text-rose-950">{cancelMeta.cancelledBy}</strong>
                              </span>
                            )}
                            {cancelMeta.cancelledBy && cancelMeta.cancelledTimeLabel && (
                              <span aria-hidden="true">·</span>
                            )}
                            {cancelMeta.cancelledTimeLabel && (
                              <span className="tabular-nums">เวลา {cancelMeta.cancelledTimeLabel} น.</span>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>

                {/* Mobile-Friendly Thumb-Zone Action Bar */}
                <div className="flex items-center gap-2 sm:gap-1.5 pt-2.5 border-t border-slate-200/70">
                  {telHref ? (
                    <a
                      href={telHref}
                      className="h-11 sm:h-10 inline-flex items-center justify-center gap-1.5 px-3.5 sm:px-3 rounded-xl sm:rounded-lg border border-slate-200 bg-white hover:bg-slate-50 active:scale-[0.97] text-slate-800 text-sm sm:text-xs font-bold whitespace-nowrap shrink-0 transition-all"
                    >
                      <Phone className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-emerald-600 shrink-0" />
                      <span>โทร</span>
                    </a>
                  ) : (
                    <span className="h-11 sm:h-10 inline-flex items-center justify-center gap-1 px-3 sm:px-2.5 rounded-xl sm:rounded-lg border border-slate-200/60 bg-slate-100/70 text-slate-400 text-xs sm:text-[11px] font-semibold whitespace-nowrap shrink-0 select-none">
                      <Phone className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
                      <span>ไม่มีเบอร์</span>
                    </span>
                  )}

                  <a
                    href={mapsHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="h-11 sm:h-10 inline-flex items-center justify-center gap-1.5 px-3.5 sm:px-3 rounded-xl sm:rounded-lg border border-slate-200 bg-white hover:bg-slate-50 active:scale-[0.97] text-slate-800 text-sm sm:text-xs font-bold whitespace-nowrap shrink-0 transition-all"
                  >
                    <Navigation className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-blue-600 shrink-0" />
                    <span>นำทาง</span>
                  </a>

                  {effectiveStatus === 'cancelled' ? (
                    <div className="flex-1 h-11 sm:h-10 inline-flex items-center justify-center gap-1.5 px-3 rounded-xl sm:rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold whitespace-nowrap">
                      <XCircle className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
                      <span>ยกเลิกด่วน · ห้ามนำส่ง</span>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => openPodModal(ord)}
                      disabled={!canSubmitPod}
                      className={`flex-1 h-11 sm:h-10 inline-flex items-center justify-center gap-1.5 px-3.5 sm:px-3 rounded-xl sm:rounded-lg text-sm sm:text-xs font-bold whitespace-nowrap transition-all active:scale-[0.98] cursor-pointer disabled:opacity-50 ${
                        effectiveStatus === 'completed'
                          ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                          : effectiveStatus === 'deferred'
                          ? 'bg-amber-600 hover:bg-amber-700 text-white'
                          : 'bg-blue-600 hover:bg-blue-700 text-white shadow-xs shadow-blue-600/20'
                      }`}
                    >
                      <Camera className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
                      <span>{pod ? 'แก้ไขผล' : 'ส่งงาน'}</span>
                      <ChevronRight className="w-3.5 h-3.5 shrink-0 hidden sm:inline" />
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* =====================================================================
          Delivery Confirmation (POD) Bottom Sheet / Modal (3A + 4A)
         ===================================================================== */}
      {activeOrder && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="บันทึกผลการจัดส่ง"
        >
          <div className="bg-white w-full sm:max-w-xl max-h-[92vh] rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden">
            {/* Drag affordance on mobile */}
            <div className="sm:hidden pt-2.5 pb-1 flex justify-center">
              <div className="w-10 h-1.5 rounded-full bg-slate-300" />
            </div>

            {/* Modal Header */}
            <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h2 className="text-base font-extrabold text-slate-900 truncate">
                  บันทึกผลการจัดส่ง (POD)
                </h2>
                <p className="text-xs text-slate-500 truncate mt-0.5">
                  <span className="font-mono font-semibold text-blue-700">
                    {activeOrder.orderNumber}
                  </span>{' '}
                  · {activeOrder.recipientName} ({activeOrder.totalPacks} แพค)
                </p>
              </div>
              <button
                type="button"
                onClick={() => !isSubmitting && setActiveOrder(null)}
                disabled={isSubmitting}
                aria-label="ปิดหน้าต่าง"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
              {/* 1. Status Selector */}
              <div className="space-y-2">
                <label className="text-xs font-bold text-slate-700">สถานะการจัดส่ง</label>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      {
                        value: 'completed' as OnlineDeliveryPodStatus,
                        label: 'จัดส่งสำเร็จ',
                        icon: CheckCircle2,
                        activeClass: 'bg-emerald-600 text-white border-emerald-600 shadow-sm',
                        idleClass: 'bg-white text-slate-700 border-slate-200 hover:bg-emerald-50',
                      },
                      {
                        value: 'deferred' as OnlineDeliveryPodStatus,
                        label: 'เลื่อนส่ง',
                        icon: Clock,
                        activeClass: 'bg-amber-600 text-white border-amber-600 shadow-sm',
                        idleClass: 'bg-white text-slate-700 border-slate-200 hover:bg-amber-50',
                      },
                      {
                        value: 'cancelled' as OnlineDeliveryPodStatus,
                        label: 'ยกเลิก/ตีกลับ',
                        icon: XCircle,
                        activeClass: 'bg-rose-600 text-white border-rose-600 shadow-sm',
                        idleClass: 'bg-white text-slate-700 border-slate-200 hover:bg-rose-50',
                      },
                    ]
                  ).map((opt) => {
                    const Icon = opt.icon;
                    const active = podStatus === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setPodStatus(opt.value)}
                        className={`min-h-[48px] px-2 py-2.5 rounded-xl border text-xs sm:text-sm font-bold flex flex-col sm:flex-row items-center justify-center gap-1.5 transition-all cursor-pointer ${
                          active ? opt.activeClass : opt.idleClass
                        }`}
                      >
                        <Icon className="w-4 h-4 shrink-0" />
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
                {podStatus === 'completed' && (
                  <p className="text-[11px] text-emerald-700">
                    เมื่อบันทึก "จัดส่งสำเร็จ" ระบบจะส่งข้อมูลและรูปถ่ายเข้าเมนู ข้อมูลการจัดส่ง (Completed_Jobs) อัตโนมัติ
                  </p>
                )}
              </div>

              {/* 2. 3 Photo Upload Slots (Matches Completed_Jobs: Product / Receipt / Location) */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-bold text-slate-700">
                    รูปถ่ายยืนยันการจัดส่ง (ประทับวันที่ เวลา และโลเคชั่นอัตโนมัติขณะบันทึก)
                  </label>
                  <span className="text-[11px] text-slate-500">
                    {podStatus === 'completed' ? 'อย่างน้อย 1 รูป' : 'แนบเพิ่มได้'}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {(
                    [
                      {
                        key: 'receipt' as PhotoSlotKey,
                        title: '1. รูปใบส่งของ',
                        hint: 'ใบปะหน้า / ใบกำกับภาษี',
                      },
                      {
                        key: 'product' as PhotoSlotKey,
                        title: '2. รูปสินค้า',
                        hint: 'น้ำดื่มที่จัดส่ง',
                      },
                      {
                        key: 'location' as PhotoSlotKey,
                        title: '3. รูปสถานที่',
                        hint: 'หน้าบ้าน / จุดวางสินค้า',
                      },
                    ]
                  ).map((slot) => {
                    const currentVal = photoDrafts[slot.key];
                    const previewSrc = resolvePreviewImageSrc(currentVal);
                    return (
                      <div
                        key={slot.key}
                        className="rounded-2xl border border-slate-200 bg-slate-50/70 p-2.5 flex flex-col gap-2"
                      >
                        <div className="flex items-center justify-between gap-1">
                          <div>
                            <p className="text-xs font-bold text-slate-800">{slot.title}</p>
                            <p className="text-[10px] text-slate-500">{slot.hint}</p>
                          </div>
                          {currentVal && (
                            <button
                              type="button"
                              onClick={() => {
                                rawPhotoDraftsRef.current[slot.key] = '';
                                setPhotoDrafts((prev) => ({ ...prev, [slot.key]: '' }));
                                setPhotoUploadState((prev) => ({ ...prev, [slot.key]: 'idle' }));
                              }}
                              aria-label={`ลบ${slot.title}`}
                              className="w-8 h-8 rounded-lg flex items-center justify-center text-rose-500 hover:bg-rose-50 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>

                        {previewSrc ? (
                          <button
                            type="button"
                            onClick={() => setLightboxUrl(previewSrc)}
                            className="relative aspect-[4/3] w-full rounded-xl overflow-hidden border border-slate-200 bg-white cursor-pointer"
                          >
                            <img
                              src={previewSrc}
                              alt={slot.title}
                              className="w-full h-full object-cover"
                            />
                            <span
                              className={`absolute bottom-1 right-1 px-2 py-0.5 rounded-md text-white text-[10px] font-semibold inline-flex items-center gap-1 ${
                                photoUploadState[slot.key] === 'uploading'
                                  ? 'bg-blue-600/90'
                                  : !currentVal.startsWith('data:') || photoUploadState[slot.key] === 'done'
                                  ? 'bg-emerald-600/90'
                                  : 'bg-slate-900/75'
                              }`}
                            >
                              {photoUploadState[slot.key] === 'uploading' ? (
                                <>
                                  <Loader2 className="w-2.5 h-2.5 animate-spin" />
                                  กำลังอัปโหลด
                                </>
                              ) : !currentVal.startsWith('data:') || photoUploadState[slot.key] === 'done' ? (
                                'อัปโหลดแล้ว'
                              ) : (
                                'พร้อมส่ง'
                              )}
                            </span>
                          </button>
                        ) : (
                          <div className="aspect-[4/3] w-full rounded-xl border border-dashed border-slate-300 bg-white flex flex-col items-center justify-center gap-1 text-slate-400">
                            <ImageIcon className="w-6 h-6" />
                            <span className="text-[11px]">ยังไม่มีรูป</span>
                          </div>
                        )}

                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() => cameraInputRefs.current[slot.key]?.click()}
                            className="min-h-[40px] inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold cursor-pointer"
                          >
                            <Camera className="w-3.5 h-3.5" />
                            <span>ถ่ายรูป</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => galleryInputRefs.current[slot.key]?.click()}
                            className="min-h-[40px] inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-bold cursor-pointer"
                          >
                            <Upload className="w-3.5 h-3.5" />
                            <span>คลังรูป</span>
                          </button>
                        </div>

                        {/* Hidden file inputs: camera (environment) & gallery */}
                        <input
                          ref={(el) => {
                            cameraInputRefs.current[slot.key] = el;
                          }}
                          type="file"
                          accept="image/*"
                          capture="environment"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            handleSelectPhoto(slot.key, f);
                            e.target.value = '';
                          }}
                        />
                        <input
                          ref={(el) => {
                            galleryInputRefs.current[slot.key] = el;
                          }}
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            handleSelectPhoto(slot.key, f);
                            e.target.value = '';
                          }}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* 3. Auto GPS Coordinates */}
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <MapPin className="w-4 h-4 text-blue-600 shrink-0" />
                    พิกัด GPS จุดจัดส่ง
                  </p>
                  {isCapturingGps ? (
                    <p className="text-xs text-blue-600 mt-0.5 flex items-center gap-1.5">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      กำลังจับพิกัดตำแหน่งปัจจุบัน...
                    </p>
                  ) : gpsCoords ? (
                    <div className="mt-0.5 space-y-0.5">
                      <p className="text-xs font-mono text-emerald-700">
                        {gpsCoords.lat}, {gpsCoords.lng}
                        {gpsCoords.accuracy ? ` (±${gpsCoords.accuracy} ม.)` : ''}
                      </p>
                      {gpsLocationName && (
                        <p className="text-[11px] text-slate-600 line-clamp-1">
                          {gpsLocationName}
                        </p>
                      )}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500 mt-0.5">
                      {gpsError || 'ยังไม่มีพิกัด GPS'}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={captureCurrentGps}
                  disabled={isCapturingGps}
                  className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 shrink-0 cursor-pointer"
                >
                  จับพิกัดใหม่
                </button>
              </div>

              {/* 2B. Sales Payment Collection Section (Pre-Order & Motocycle) */}
              {podStatus === 'completed' && activeOrderPaymentHint?.isSalesOrder && (
                <DriverPaymentCollectionSection
                  hint={activeOrderPaymentHint}
                  draft={paymentDraft}
                  onChangeDraft={setPaymentDraft}
                  onSelectPhotoFile={handleSelectPaymentProofPhoto}
                  onRemovePhoto={() => {
                    rawPaymentProofPhotoRef.current = '';
                    setPaymentDraft((prev) => ({ ...prev, proofPhotoUrl: '' }));
                    setPaymentProofUploadState('idle');
                  }}
                  onPreviewPhoto={(src) => setLightboxUrl(src)}
                  photoUploadState={paymentProofUploadState}
                  disabled={isSubmitting}
                />
              )}

              {/* 4. Driver Note + Quick Preset Buttons for Deferred/Cancelled */}
              <div className="space-y-2">
                <label htmlFor="driver-pod-note" className="text-xs font-bold text-slate-700">
                  หมายเหตุคนขับ{' '}
                  {podStatus !== 'completed' && (
                    <span className="text-rose-600 font-semibold">(จำเป็นเมื่อเลื่อนส่ง/ยกเลิก)</span>
                  )}
                </label>

                {podStatus !== 'completed' && (
                  <div className="flex flex-wrap gap-1.5">
                    {(podStatus === 'deferred'
                      ? DEFERRED_QUICK_REASONS
                      : CANCELLED_QUICK_REASONS
                    ).map((reason) => (
                      <button
                        key={reason}
                        type="button"
                        onClick={() => setDriverNote(reason)}
                        className={`min-h-[36px] px-3 py-1 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                          driverNote === reason
                            ? 'bg-amber-600 text-white border-amber-600'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        {reason}
                      </button>
                    ))}
                  </div>
                )}

                <textarea
                  id="driver-pod-note"
                  rows={3}
                  value={driverNote}
                  onChange={(e) => setDriverNote(e.target.value)}
                  placeholder={
                    podStatus === 'completed'
                      ? 'เช่น ฝาก รปภ. / วางหน้าบ้านตามลูกค้าแจ้ง (ไม่บังคับ)'
                      : 'ระบุรายละเอียดเพิ่มเติม เช่น โทร 3 ครั้งไม่รับสาย / นัดส่งวันพรุ่งนี้...'
                  }
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
              </div>
            </div>

            {/* Sticky Bottom Submit CTA */}
            <div className="px-5 py-3.5 border-t border-slate-100 bg-white shrink-0 space-y-2">
              {isSubmitting && submitStepLabel && (
                <p className="text-xs font-semibold text-blue-700 text-center flex items-center justify-center gap-1.5">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>{submitStepLabel}</span>
                </p>
              )}
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => !isSubmitting && setActiveOrder(null)}
                  disabled={isSubmitting}
                  className="min-h-[48px] px-4 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-sm font-bold cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="button"
                  onClick={handleSubmitPod}
                  disabled={isSubmitting}
                  className={`flex-1 min-h-[48px] px-4 py-2.5 rounded-xl text-white text-sm font-extrabold flex items-center justify-center gap-2 shadow-md transition-all cursor-pointer disabled:opacity-60 ${
                    podStatus === 'completed'
                      ? 'bg-emerald-600 hover:bg-emerald-700 shadow-emerald-600/20'
                      : podStatus === 'deferred'
                      ? 'bg-amber-600 hover:bg-amber-700 shadow-amber-600/20'
                      : 'bg-rose-600 hover:bg-rose-700 shadow-rose-600/20'
                  }`}
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>กำลังบันทึก...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-4 h-4" />
                      <span>
                        {podStatus === 'completed'
                          ? 'ยืนยันจัดส่งสำเร็จ'
                          : podStatus === 'deferred'
                          ? 'บันทึกเลื่อนส่ง'
                          : 'บันทึกยกเลิก / ตีกลับ'}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Photo Lightbox Modal */}
      {lightboxUrl && (
        <div
          className="fixed inset-0 z-[60] bg-slate-950/85 backdrop-blur-xs flex items-center justify-center p-4"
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

      {/* 1C: Driver Shift-End Bulk Defer Modal (Bottom-Sheet on Mobile) */}
      {isBulkDeferOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => !isBulkDeferSubmitting && setIsBulkDeferOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="ปิดรอบวัน เลื่อนส่งงานที่เหลือทั้งหมด"
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md bg-white rounded-t-2xl sm:rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[88dvh]"
          >
            <div className="px-4 py-3.5 border-b border-slate-100 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-bold text-slate-900">
                  ปิดรอบวัน · ส่งงานที่เหลือกลับ &ldquo;รอจัดแผน&rdquo;
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  วันที่ {formatThaiShortDate(selectedDate)} · งานที่ส่งไม่หมดจะถูกส่งกลับเข้าแถบ
                  &ldquo;รอจัดแผน&rdquo; วันที่{' '}
                  <strong className="text-slate-700">
                    {formatThaiShortDate(getNextWorkingDayMonSat(selectedDate))}
                  </strong>{' '}
                  พร้อมบันทึกจำนวนรอบเลื่อนส่งให้อัตโนมัติ
                </p>
              </div>
              <button
                type="button"
                onClick={() => !isBulkDeferSubmitting && setIsBulkDeferOpen(false)}
                aria-label="ปิดหน้าต่าง"
                className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-4 overflow-y-auto">
              <div className="rounded-xl bg-amber-50 border border-amber-200/80 p-3.5 tabular-nums">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-amber-900">
                    งานรอส่งที่จะส่งกลับ &ldquo;รอจัดแผน&rdquo;
                  </span>
                  <span className="text-sm font-extrabold text-amber-950">
                    {pendingStops.length} จุด · {pendingPacksTotal.toLocaleString()} แพค
                  </span>
                </div>
                <p className="text-[11px] text-amber-900/80 mt-1">
                  งานที่จัดส่งสำเร็จแล้ว ({stats.completed} จุด) จะคงสถานะสำเร็จไว้ตามเดิม
                </p>
              </div>

              <div className="space-y-2">
                <label className="text-xs font-bold text-slate-700 block">
                  เลือกสาเหตุที่ส่งไม่หมด
                </label>
                <div className="grid grid-cols-1 gap-1.5">
                  {CARRYOVER_REASON_PRESETS.map((preset) => {
                    const active = bulkDeferReasonPreset === preset && !bulkDeferCustomNote.trim();
                    return (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => {
                          setBulkDeferReasonPreset(preset);
                          setBulkDeferCustomNote('');
                        }}
                        className={`min-h-[42px] px-3.5 rounded-xl text-left text-xs font-semibold flex items-center justify-between transition-colors cursor-pointer ${
                          active
                            ? 'bg-slate-900 text-white'
                            : 'bg-slate-50 text-slate-700 border border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        <span>{preset}</span>
                        {active && <Check className="w-4 h-4 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700 block">
                  หมายเหตุเพิ่มเติม (ถ้ามี)
                </label>
                <textarea
                  rows={2}
                  value={bulkDeferCustomNote}
                  onChange={(e) => setBulkDeferCustomNote(e.target.value)}
                  placeholder="เช่น ฝนตกหนักช่วงเย็น ส่งไม่ทันก่อนร้านปิด..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs sm:text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 resize-none"
                />
              </div>

              {isBulkDeferSubmitting && bulkDeferProgressText && (
                <div className="flex items-center gap-2 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-xl px-3 py-2.5">
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  <span>{bulkDeferProgressText}</span>
                </div>
              )}
            </div>

            <div className="px-4 py-3 bg-slate-50 border-t border-slate-100 flex items-center gap-2">
              <button
                type="button"
                onClick={() => setIsBulkDeferOpen(false)}
                disabled={isBulkDeferSubmitting}
                className="min-h-[44px] px-4 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-100 cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmBulkDefer()}
                disabled={isBulkDeferSubmitting}
                className="flex-1 min-h-[44px] px-4 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-50 tabular-nums"
              >
                {isBulkDeferSubmitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Clock className="w-4 h-4" />
                )}
                <span>ยืนยันเลื่อนส่งที่เหลือ ({pendingStops.length} จุด)</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Full-Screen Urgent Delivery Cancellation Alert Modal */}
      <DriverUrgentCancelAlertModal
        unacknowledgedOrders={activeUrgentModalOrders}
        isAcknowledging={isAcknowledgingCancel}
        onAcknowledge={handleAcknowledgeUrgentCancels}
        driverName={currentUser.fullName || currentUser.name}
      />

      {/* Daily Mandatory Start / End Odometer Mileage Modal */}
      <DriverDailyMileageModal
        isOpen={activeMileageModalMode !== null}
        mode={activeMileageModalMode || 'start'}
        mandatory={isActiveMileageModalMandatory}
        shiftDate={currentShiftDate}
        shiftDateThaiLabel={formatThaiShortDate(currentShiftDate)}
        driverName={currentUser.fullName || currentUser.name || currentUser.username}
        fleetVehicles={fleetVehicles}
        defaultVehiclePlate={dailyMileage?.vehiclePlate || driverIdentity.primaryPlate}
        startMileage={dailyMileage?.startMileage}
        shiftStats={todayShiftStats}
        isSubmitting={isSubmittingMileage}
        onSubmit={handleSubmitDailyMileage}
        onClose={
          isActiveMileageModalMandatory ? undefined : () => setManualMileageModalMode(null)
        }
      />
    </div>
  );
};
