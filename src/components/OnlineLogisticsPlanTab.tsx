import React, {
  Suspense,
  lazy,
  useState,
  useEffect,
  useMemo,
  useRef,
  useCallback,
  useDeferredValue,
} from 'react';
import {
  Upload,
  Search,
  MapPin,
  Phone,
  Download,
  Printer,
  Package,
  Truck,
  AlertTriangle,
  X,
  RotateCcw,
  ExternalLink,
  Layers,
  Check,
  Calendar,
  CloudUpload,
  RefreshCw,
  BookmarkCheck,
  Plus,
  Loader2,
  SlidersHorizontal,
  Split,
  Wand2,
  Ban,
  FileText,
  Clock,
  Trash2,
  ArrowRightCircle,
  History,
  CornerUpLeft,
  Navigation,
  Receipt,
  ChevronDown,
  ChevronUp,
  AlertOctagon,
  BellRing,
  CheckCircle2,
  PackageX,
  Pencil,
  Bike,
  ArrowDownToLine,
  ArrowLeftRight,
  GitBranch,
  Inbox,
  Link2,
  GripVertical,
} from 'lucide-react';
import {
  DeliveryPlanOrderDetailModal,
  OnlineOrderEditPayload,
} from './DeliveryPlanOrderDetailModal';
import { SalesSplitOrderModal } from './SalesSplitOrderModal';
import { SalesPickListPrintModal } from './SalesPickListPrintModal';
import { ShopeeTaxInvoiceModal } from './ShopeeTaxInvoiceModal';
import { hasAnyPermission } from '../services/permissions';
import {
  BigSellerUploadSummary,
  PriorDayUnassignedEntry,
  UnassignedStagingQueueView,
} from './UnassignedStagingQueueView';

const OnlineRouteMapView = lazy(() =>
  import('./OnlineRouteMapView').then((m) => ({ default: m.OnlineRouteMapView }))
);
import { FleetVehicle, Order, Product, Route, StaffUser } from '../types';
import { toTelHref } from '../utils/phoneUtils';
import {
  ShopeeTaxInvoiceRecord,
  loadLocalShopeeTaxInvoices,
  mergeShopeeTaxInvoices,
  normalizeShopeeOrderNumber,
  parseShopeeTaxInvoiceFile,
  saveLocalShopeeTaxInvoices,
} from '../utils/shopeeTaxInvoice';
import {
  DEFAULT_ONLINE_TRUCK_ROUTES,
  DEFAULT_SKU_PACK_RULES,
  DEFAULT_VEHICLE_MAX_PACKS,
  DEFAULT_VEHICLE_MAX_STOPS,
  OnlineDeliveryStatus,
  OnlineGroupedOrder,
  OnlineOrderRawRow,
  OnlinePostalRouteMapping,
  PlannedTruckTrip,
  PostalCodeRouteGroup,
  SALES_DELIVERY_MIN_PAID_PACKS,
  SALES_DELIVERY_ROUNDS,
  SALES_NORMAL_ROUND_BUCKET,
  SALES_TRUCK_SPLIT_THRESHOLD_PACKS,
  SALES_MOTOCYCLE_PLATFORM,
  SALES_PREORDER_PLATFORM,
  SalesDeliveryRoundName,
  SalesRoundSlotGroup,
  SalesRoundVehicleSlot,
  SalesStagingRoundBucket,
  SkuPackRule,
  SlaPriorityLevel,
  TripVehicleMatchReason,
  autoPlanOnlineTruckTrips,
  buildCrossDateOrderSkuKey,
  buildExportOnlinePlanCsv,
  buildOnlineDeliveryPlanRowsFromSalesOrder,
  buildOnlineRowDedupKey,
  buildOrderGroupKey,
  buildSalesRoundSlotGroups,
  buildSalesSlotTripId,
  calculateRowsPaidMainPacks,
  compareRouteNameNatural,
  enrichOnlineOrderRow,
  extractSalesPreferredTimeSlot,
  parseSalesSlotTripId,
  planSalesRoundTrips,
  resolveSalesDeliveryRound,
  suggestSalesRoundForOrder,
  evaluateOrderSla,
  extractOrderNoteFlags,
  findDuplicateOnlinePlanRows,
  getNextWorkingDayMonSat,
  getOnlineStatusLabelThai,
  groupOnlineOrdersByPostalCode,
  isPendingMcInboxRow,
  isPiggybackSalesRow,
  isUnassignedStagingRow,
  isSalesMotocycleOrderNumber,
  isSalesMotocycleRow,
  isSalesPreorderRow,
  loadSkuPackRules,
  mergeSavedAndUploadedOnlineRows,
  parseMultiDropMeta,
  parseOnlineOrdersFromFileBuffer,
  saveSkuPackRules,
  stampMcPulledTag,
  stripMcPulledTag,
} from '../utils/onlineOrderCsv';
import {
  ONLINE_DELIVERY_PLAN_TAB_NAME,
  SALES_DELIVERY_PLAN_TAB_NAME,
  cleanupDuplicateOnlinePlanRowsInSheet,
  fetchOnlineDeliveryPlanFromSheet,
  fetchOnlineDeliveryPodsFromSheet,
  fetchOnlinePostalRoutesFromSheet,
  fetchOnlineTaxInvoicesFromSheet,
  fetchOrdersFromSheet,
  fetchProductsFromSheet,
  fetchSharedSystemConfig,
  rolloverOnlineOrdersToDateInSheet,
  saveOnlineDeliveryPlanBatchToSheet,
  saveOnlinePostalRoutesBatchToSheet,
  saveOnlineTaxInvoicesBatchToSheet,
  saveSharedSystemConfig,
  splitSalesOrderInDeliveryPlanSheet,
  transferOrderBetweenDeliveryPlanSheets,
  updateOnlinePlanRowsInSheet,
} from '../services/googleSheets';
import {
  applyDeliveryPlanRealtimeDelta,
  applyPostalRouteRealtimeDelta,
  applyTaxInvoiceListRealtimeDelta,
  isSupabaseOnlineOpsPrimaryActive,
  subscribeOnlineOpsRealtime,
} from '../services/onlineOpsSupabaseService';
import {
  compactThaiAddress,
  printOnlineDispatchSheetLandscape,
} from '../services/onlineDispatchPrint';
import { CarryoverPullBanner, PriorDayCarryoverGroup } from './CarryoverPullBanner';
import { OnlineRolloverModal } from './OnlineRolloverModal';
import { TotalEmblem } from './TotalLogo';
import { publishNotificationToSupabase } from '../services/notificationService';
import {
  buildOnlinePodNotificationPayload,
  buildShopeeTaxImportNotificationPayload,
} from '../utils/realtimeNotifications';
import {
  isPriorDateWithinWindow,
  isUnfinishedOnlineStatus,
  parseCarryoverMeta,
  replaceManualSellerNote,
  stampCarryoverSellerNote,
  stampDeferredReasonSellerNote,
} from '../utils/carryoverUtils';
import {
  URGENT_CANCEL_REASON_PRESETS,
  parseUrgentCancelMeta,
  stampUrgentCancelSellerNote,
  stripUrgentCancelTag,
} from '../utils/urgentCancelUtils';
import { createCustomerTrackingLink } from '../utils/trackingLink';

interface OnlineLogisticsPlanTabProps {
  routes: Route[];
  staffList: StaffUser[];
  fleetVehicles?: FleetVehicle[];
  products?: Product[];
  salesOrders?: Order[];
  currentUser?: StaffUser;
  spreadsheetId?: string;
  coreSpreadsheetId?: string;
  salesSpreadsheetId?: string;
  publicTrackingBaseUrl?: string;
  onSalesOrderStatusSynced?: (orderNumber: string, newStatus: import('../types').OrderStatus) => void;
  onSalesOrderBillNumberSynced?: (orderNumber: string, billNumber: string) => void;
  sheetsConnected: boolean;
  onShowToast?: (type: 'success' | 'error' | 'info', title: string, message: string) => void;
  planMode?: 'online' | 'sales';
  refreshSignal?: number;
  onCrossTabTransferred?: () => void;
  onSummaryCountsChange?: (counts: {
    unassignedCount: number;
    tripCount: number;
    piggybackCount: number;
  }) => void;
  onEditSalesOrder?: (order: Order) => void;
  onPlanDateChange?: (dateIso: string) => void;
  onSalesOrdersMutated?: () => void;
}

const DEFAULT_TRUCK_ROUTES = DEFAULT_ONLINE_TRUCK_ROUTES;
const DAILY_UNAVAILABLE_VEHICLES_STORAGE_KEY_ONLINE = 'iora_online_unavailable_vehicles_v1';
const DAILY_UNAVAILABLE_VEHICLES_STORAGE_KEY_SALES = 'iora_sales_unavailable_vehicles_v1';
const LOCAL_CARRYOVER_STORAGE_KEY_ONLINE = 'iora_online_local_carryover_rows_v1';
const LOCAL_CARRYOVER_STORAGE_KEY_SALES = 'iora_sales_local_carryover_rows_v1';

function loadLocalCarryoverRows(storageKey: string): OnlineOrderRawRow[] {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveLocalCarryoverRows(rows: OnlineOrderRawRow[], storageKey: string): void {
  try {
    localStorage.setItem(storageKey, JSON.stringify(rows));
  } catch {
    // ignore storage quota errors
  }
}

const ISO_DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseUnavailableVehiclesMap(raw: unknown): Record<string, string[]> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const cleaned: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!ISO_DATE_KEY_RE.test(k) || !Array.isArray(v)) continue;
    cleaned[k] = Array.from(
      new Set(
        v
          .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
          .map((id) => id.trim())
      )
    );
  }
  return cleaned;
}

function pruneUnavailableVehiclesMap(
  map: Record<string, string[]>,
  maxDates = 60
): Record<string, string[]> {
  const keys = Object.keys(map)
    .filter((k) => ISO_DATE_KEY_RE.test(k))
    .sort((a, b) => b.localeCompare(a))
    .slice(0, maxDates);
  const next: Record<string, string[]> = {};
  for (const k of keys) {
    next[k] = map[k];
  }
  return next;
}

function resolveUnavailableVehiclesForDate(
  map: Record<string, string[]>,
  targetDate: string
): {
  ids: string[];
  inheritedFromDate: string | null;
  latestPriorDate: string | null;
} {
  const priorDates = Object.keys(map)
    .filter((k) => ISO_DATE_KEY_RE.test(k) && k < targetDate)
    .sort((a, b) => b.localeCompare(a));
  const latestPriorDate = priorDates.length > 0 ? priorDates[0] : null;

  if (Object.prototype.hasOwnProperty.call(map, targetDate)) {
    return {
      ids: map[targetDate] || [],
      inheritedFromDate: null,
      latestPriorDate,
    };
  }
  if (latestPriorDate) {
    return {
      ids: map[latestPriorDate] || [],
      inheritedFromDate: latestPriorDate,
      latestPriorDate,
    };
  }
  return {
    ids: [],
    inheritedFromDate: null,
    latestPriorDate: null,
  };
}

function loadUnavailableVehiclesByDate(storageKey: string): Record<string, string[]> {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return {};
    return parseUnavailableVehiclesMap(JSON.parse(raw));
  } catch {
    return {};
  }
}

function shallowEqualRecord(
  a: Record<string, string>,
  b: Record<string, string>
): boolean {
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  for (const k of aKeys) {
    if (a[k] !== b[k]) return false;
  }
  return true;
}

function getMatchReasonTextClasses(reason: TripVehicleMatchReason): string {
  switch (reason) {
    case 'postal_match':
      return 'text-[#1D4ED8] font-bold';
    case 'route_primary':
      return 'text-[#16A34A] font-bold';
    case 'route_backup':
      return 'text-[#D97706] font-bold';
    case 'manual':
      return 'text-indigo-700 font-bold';
    case 'unassigned':
      return 'text-[#DC2626] font-bold';
    case 'overflow_free':
    default:
      return 'text-slate-600 font-semibold';
  }
}

function getTodayIsoLocal(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatThaiShortDate(isoDate: string): string {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate || '-';
  const [yStr, mStr, dStr] = isoDate.split('-');
  const thaiMonths = [
    'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
    'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.',
  ];
  const mIdx = Math.max(0, Math.min(11, parseInt(mStr, 10) - 1));
  return `${parseInt(dStr, 10)} ${thaiMonths[mIdx]} ${parseInt(yStr, 10) + 543}`;
}

function getThaiWeekdayLabel(isoDate: string): string {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return '';
  const [y, m, d] = isoDate.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const names = ['วันอาทิตย์', 'วันจันทร์', 'วันอังคาร', 'วันพุธ', 'วันพฤหัสบดี', 'วันศุกร์', 'วันเสาร์'];
  return names[dow] || '';
}

function formatCompactOrderTime(raw?: string): string {
  const s = (raw || '').trim();
  if (!s) return '-';
  const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s]+(\d{2}:\d{2}))?/);
  if (isoMatch) {
    return isoMatch[4] ? `${isoMatch[3]}/${isoMatch[2]} ${isoMatch[4]}` : `${isoMatch[3]}/${isoMatch[2]}`;
  }
  const dmyMatch = s.match(/^(\d{1,2})\/(\d{1,2})\/\d{2,4}(?:\s+(\d{1,2}:\d{2}))?/);
  if (dmyMatch) {
    const dd = dmyMatch[1].padStart(2, '0');
    const mm = dmyMatch[2].padStart(2, '0');
    return dmyMatch[3] ? `${dd}/${mm} ${dmyMatch[3]}` : `${dd}/${mm}`;
  }
  return s.length > 16 ? s.slice(0, 16) : s;
}

function cleanSellerNoteForDisplay(raw?: string): string {
  return stripMcPulledTag(stripUrgentCancelTag(raw))
    .replace(/\[ยกยอด[^\]]*\]/g, '')
    .replace(/\[เลื่อนส่ง[^\]]*\]/g, '')
    .replace(/(?:^|[·/|]\s*)(?:สายรถ|สาย)\s*[^·/|\n]+(?:\s*·\s*คันที่\s*\d+)?/g, '')
    .replace(/(?:^|[·/|]\s*)[^·/|\n]*คันที่\s*\d+/g, '')
    .replace(/^\s*[·/|]\s*/, '')
    .replace(/\s*[·/|]\s*$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function buildCleanOrderDisplayNote(
  ord: Pick<OnlineGroupedOrder, 'buyerNote' | 'sellerNote' | 'carryoverMeta'>
): string {
  const cleanBuyer = String(ord.buyerNote || '')
    .replace(/\[ยกยอด[^\]]*\]/g, '')
    .replace(/\[เลื่อนส่ง[^\]]*\]/g, '')
    .trim();
  const cleanSeller = cleanSellerNoteForDisplay(
    ord.carryoverMeta?.cleanSellerNote ?? ord.sellerNote
  );
  return [cleanBuyer, cleanSeller].filter(Boolean).join(' / ');
}

const QUICK_DELIVERY_NOTE_PRESETS = [
  'โทรก่อนส่ง',
  'ส่งช่วงเช้า',
  'ส่งช่วงบ่าย',
  'ฝากป้อมยามได้',
  'ส่ง จ-ศ เวลาราชการ',
  'เก็บเงินสดหน้างาน',
] as const;

interface ProductSkuLookupIndex {
  exactMap: Map<string, Product>;
  compactMap: Map<string, Product>;
  prefixEntries: Array<{ upperSku: string; product: Product }>;
}

interface ResolvedProductDisplay {
  displayName: string;
  rawName: string;
  matchedFromCatalog: boolean;
  catalogSku?: string;
}

function buildProductSkuLookup(products: Product[]): ProductSkuLookupIndex {
  const exactMap = new Map<string, Product>();
  const compactMap = new Map<string, Product>();
  const prefixEntries: Array<{ upperSku: string; product: Product }> = [];

  for (const prod of products) {
    const rawSku = String(prod.sku || '').trim();
    const rawName = String(prod.name || '').trim();
    if (!rawSku || !rawName) continue;
    const upper = rawSku.toUpperCase();
    if (!exactMap.has(upper)) {
      exactMap.set(upper, prod);
    }
    const compact = upper.replace(/[^A-Z0-9]/g, '');
    if (compact && !compactMap.has(compact)) {
      compactMap.set(compact, prod);
    }
    if (upper.length >= 4) {
      prefixEntries.push({ upperSku: upper, product: prod });
    }
  }

  // Prefer the longest matching catalog SKU prefix
  prefixEntries.sort((a, b) => b.upperSku.length - a.upperSku.length);
  return { exactMap, compactMap, prefixEntries };
}

function resolveProductDisplayInfo(
  sku: string | undefined,
  fallbackProductName: string | undefined,
  lookup: ProductSkuLookupIndex
): ResolvedProductDisplay {
  const rawSku = String(sku || '').trim();
  const rawName = String(fallbackProductName || '').trim();

  if (rawSku && rawSku !== '-') {
    const upper = rawSku.toUpperCase();
    let matched = lookup.exactMap.get(upper);
    if (!matched) {
      const compact = upper.replace(/[^A-Z0-9]/g, '');
      if (compact) matched = lookup.compactMap.get(compact);
    }
    if (!matched) {
      const prefixHit = lookup.prefixEntries.find(
        (entry) =>
          upper.startsWith(entry.upperSku) &&
          /^[^0-9]/.test(upper.slice(entry.upperSku.length))
      );
      if (prefixHit) matched = prefixHit.product;
    }

    if (matched && matched.name.trim()) {
      const isFreebieRow =
        /^\[(?:ของแถม|แถมฟรี)\]/i.test(rawName) || /-FREE(?:-\d+)?$/i.test(upper);
      const baseCatalogName = matched.name.trim();
      return {
        displayName: isFreebieRow ? `[ของแถม] ${baseCatalogName}` : baseCatalogName,
        rawName,
        matchedFromCatalog: true,
        catalogSku: matched.sku.trim(),
      };
    }
  }

  return {
    displayName: rawName || rawSku || '-',
    rawName,
    matchedFromCatalog: false,
  };
}

function buildProductTooltip(info: ResolvedProductDisplay, sku?: string, extra?: string): string {
  const lines: string[] = [];
  const cleanSku = String(sku || '').trim();
  lines.push(cleanSku && cleanSku !== '-' ? `[${cleanSku}] ${info.displayName}` : info.displayName);
  if (info.matchedFromCatalog && info.rawName && info.rawName !== info.displayName) {
    lines.push(`ชื่อในไฟล์ต้นฉบับ: ${info.rawName}`);
  }
  if (extra) {
    lines.push(extra);
  }
  return lines.join('\n');
}

interface AggregatedProductPackItem {
  displayName: string;
  skus: string[];
  rawNames: string[];
  packs: number;
  units: number;
}

function aggregateItemsByProductName(
  entries: Array<{ sku?: string; productName?: string; packs: number; units: number }>,
  lookup: ProductSkuLookupIndex
): AggregatedProductPackItem[] {
  const byName = new Map<string, AggregatedProductPackItem>();

  for (const entry of entries) {
    const resolved = resolveProductDisplayInfo(entry.sku, entry.productName, lookup);
    const displayName = resolved.displayName.trim() || '-';
    const normKey = displayName.replace(/\s+/g, ' ').toLowerCase();
    const cleanSku = String(entry.sku || '').trim();

    const existing = byName.get(normKey);
    if (existing) {
      existing.packs += entry.packs;
      existing.units += entry.units;
      if (cleanSku && cleanSku !== '-' && !existing.skus.includes(cleanSku)) {
        existing.skus.push(cleanSku);
      }
      if (
        resolved.rawName &&
        resolved.rawName !== existing.displayName &&
        !existing.rawNames.includes(resolved.rawName)
      ) {
        existing.rawNames.push(resolved.rawName);
      }
    } else {
      byName.set(normKey, {
        displayName,
        skus: cleanSku && cleanSku !== '-' ? [cleanSku] : [],
        rawNames:
          resolved.rawName && resolved.rawName !== displayName ? [resolved.rawName] : [],
        packs: entry.packs,
        units: entry.units,
      });
    }
  }

  return Array.from(byName.values()).sort(
    (a, b) => b.packs - a.packs || a.displayName.localeCompare(b.displayName, 'th')
  );
}

function buildAggregatedProductTooltip(item: AggregatedProductPackItem): string {
  const lines: string[] = [
    `${item.displayName} · ${item.packs.toLocaleString()} แพค (${item.units} ชุด)`,
  ];
  if (item.skus.length > 0) {
    lines.push(`SKU: ${item.skus.join(', ')}`);
  }
  if (item.rawNames.length > 0) {
    lines.push(`ชื่อเดิมในไฟล์: ${item.rawNames.join(' / ')}`);
  }
  return lines.join('\n');
}

function getDefaultTruckAssignment(postalCode: string): string {
  if (postalCode === 'MASKED') return 'รอตรวจสอบรหัสไปรษณีย์';
  if (['10240', '10250', '10520', '10260'].includes(postalCode)) {
    return DEFAULT_TRUCK_ROUTES[0];
  }
  if (['10210', '10220', '10230', '10510', '10530', '10900'].includes(postalCode)) {
    return DEFAULT_TRUCK_ROUTES[1];
  }
  if (
    ['10100', '10110', '10200', '10300', '10310', '10320', '10330', '10400', '10500', '10800'].includes(
      postalCode
    )
  ) {
    return DEFAULT_TRUCK_ROUTES[2];
  }
  if (['10120', '10140', '10150', '10160', '10170', '10600', '10700'].includes(postalCode)) {
    return DEFAULT_TRUCK_ROUTES[3];
  }
  if (['10130', '10270', '10280', '10290', '10540', '10560'].includes(postalCode)) {
    return DEFAULT_TRUCK_ROUTES[4];
  }
  return `สายรหัส ${postalCode}`;
}

function getStatusSelectClasses(status: OnlineDeliveryStatus): string {
  switch (status) {
    case 'completed':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'delivering':
      return 'bg-blue-50 text-blue-700 border-blue-200';
    case 'cancelled':
      return 'bg-rose-50 text-rose-700 border-rose-200';
    case 'deferred':
      return 'bg-slate-100 text-slate-700 border-slate-300';
    case 'carryover':
      return 'bg-indigo-50 text-indigo-700 border-indigo-200';
    case 'mc_inbox':
      return 'bg-cyan-50 text-cyan-800 border-cyan-200';
    case 'unassigned':
      return 'bg-amber-50 text-amber-800 border-amber-300';
    case 'pending':
    default:
      return 'bg-amber-50 text-amber-700 border-amber-200';
  }
}

function extractMcSalespersonName(sellerNote?: string): string {
  const match = String(sellerNote || '').match(/เซลล์:\s*([^·\[\n]+)/);
  return match?.[1]?.trim() || '';
}

function extractMcPaymentTag(buyerNote?: string): {
  label: string;
  tone: 'amber' | 'emerald' | 'indigo' | 'slate';
} | null {
  const raw = String(buyerNote || '');
  const cashMatch = raw.match(/\[((?:เก็บเงินสดหน้างาน|เงินสด)[^\]]*)\]/);
  if (cashMatch?.[1]) return { label: cashMatch[1].trim(), tone: 'amber' };
  const transferMatch = raw.match(/\[((?:โอนเงินเข้าบัญชี|โอนเงินแล้ว)[^\]]*)\]/);
  if (transferMatch?.[1]) return { label: transferMatch[1].trim(), tone: 'emerald' };
  const creditMatch = raw.match(/\[(เครดิต[^\]]*)\]/);
  if (creditMatch?.[1]) return { label: creditMatch[1].trim(), tone: 'indigo' };
  return null;
}

function getSlaTextClasses(priority: SlaPriorityLevel): string {
  switch (priority) {
    case 'critical':
      return 'text-[#DC2626] font-bold';
    case 'due_soon':
      return 'text-[#D97706] font-bold';
    case 'normal':
      return 'text-[#16A34A] font-semibold';
    default:
      return 'text-slate-400 font-medium';
  }
}

function getCapacityBarStyle(ratio: number): {
  barClass: string;
  textClass: string;
  statusWord: string;
} {
  if (ratio > 1) {
    return {
      barClass: 'bg-[#DC2626]',
      textClass: 'text-[#DC2626] font-bold',
      statusWord: 'เกินลิมิต',
    };
  }
  if (ratio >= 0.85) {
    return {
      barClass: 'bg-[#D97706]',
      textClass: 'text-[#D97706] font-bold',
      statusWord: 'ใกล้เต็ม',
    };
  }
  return {
    barClass: 'bg-[#16A34A]',
    textClass: 'text-[#16A34A] font-semibold',
    statusWord: 'ปกติ',
  };
}

interface PrintableDispatchSheet {
  title: string;
  subtitle: string;
  vehiclePlate?: string;
  driverName?: string;
  maxStops?: number;
  maxPacks?: number;
  stopCount: number;
  totalPacks: number;
  totalUnits: number;
  taxInvoiceCount: number;
  skuSummary: Array<{ sku: string; productName: string; units: number; packs: number }>;
  orders: OnlineGroupedOrder[];
}

export const OnlineLogisticsPlanTab: React.FC<OnlineLogisticsPlanTabProps> = ({
  routes,
  staffList,
  fleetVehicles = [],
  products = [],
  salesOrders = [],
  currentUser,
  spreadsheetId,
  coreSpreadsheetId,
  salesSpreadsheetId,
  publicTrackingBaseUrl,
  onSalesOrderStatusSynced,
  onSalesOrderBillNumberSynced,
  sheetsConnected,
  onShowToast,
  planMode = 'online',
  refreshSignal = 0,
  onCrossTabTransferred,
  onSummaryCountsChange,
  onEditSalesOrder,
  onPlanDateChange,
  onSalesOrdersMutated,
}) => {
  const canEditDeliveryOrders = currentUser
    ? hasAnyPermission(currentUser, ['logistics:edit', 'orders:edit'])
    : true;
  const isSalesPlanMode = planMode === 'sales';
  const activeSheetTabName = isSalesPlanMode
    ? SALES_DELIVERY_PLAN_TAB_NAME
    : ONLINE_DELIVERY_PLAN_TAB_NAME;
  const oppositeSheetTabName = isSalesPlanMode
    ? ONLINE_DELIVERY_PLAN_TAB_NAME
    : SALES_DELIVERY_PLAN_TAB_NAME;
  const unavailableVehiclesStorageKey = isSalesPlanMode
    ? DAILY_UNAVAILABLE_VEHICLES_STORAGE_KEY_SALES
    : DAILY_UNAVAILABLE_VEHICLES_STORAGE_KEY_ONLINE;
  const localCarryoverStorageKey = isSalesPlanMode
    ? LOCAL_CARRYOVER_STORAGE_KEY_SALES
    : LOCAL_CARRYOVER_STORAGE_KEY_ONLINE;

  const fileInputRef = useRef<HTMLInputElement>(null);
  const shopeeTaxFileInputRef = useRef<HTMLInputElement>(null);
  const [copiedTrackingOrderKey, setCopiedTrackingOrderKey] = useState<string | null>(null);
  const [otherSheetOrderNumbers, setOtherSheetOrderNumbers] = useState<Set<string>>(() => new Set());
  const [transferringOrderKey, setTransferringOrderKey] = useState<string | null>(null);

  const handleCopyOrderTrackingLink = useCallback(
    async (ord: OnlineGroupedOrder) => {
      if (!ord?.orderNumber || typeof window === 'undefined') return;
      try {
        const link = await createCustomerTrackingLink({
          orderNumber: ord.orderNumber,
          phone: ord.phone,
          postalCode: ord.postalCode,
          baseUrl: publicTrackingBaseUrl,
        });
        await navigator.clipboard.writeText(link.url);
        setCopiedTrackingOrderKey(ord.orderGroupKey);
        window.setTimeout(() => {
          setCopiedTrackingOrderKey((prev) => (prev === ord.orderGroupKey ? null : prev));
        }, 2000);
        const modeHint = 'ลูกค้าเปิดดูสถานะได้ทันทีด้วยเลขที่คำสั่งซื้อ';
        const domainHint = link.isPrivatePreview
          ? ' (แนะนำตั้งค่าโดเมนสาธารณะในหน้าตั้งค่าก่อนส่งลูกค้า)'
          : '';
        onShowToast?.(
          'success',
          'คัดลอกลิงก์ติดตามพัสดุแล้ว',
          `ออเดอร์ ${ord.orderNumber} · ${modeHint}${domainHint}`
        );
      } catch {
        onShowToast?.('error', 'คัดลอกลิงก์ไม่สำเร็จ', 'เบราว์เซอร์ไม่อนุญาตการเข้าถึงคลิปบอร์ด');
      }
    },
    [publicTrackingBaseUrl, onShowToast]
  );

  // Fresh Sales Preorder orders pulled directly from Total_DB_Sales so งานพ่วง stays 100% up-to-date on load & manual refresh
  const [freshSalesOrders, setFreshSalesOrders] = useState<Order[] | null>(null);
  const effectiveSalesOrders = useMemo(() => {
    const mergedByKey = new Map<string, Order>();
    const propList = Array.isArray(salesOrders) ? salesOrders : [];
    const freshList = Array.isArray(freshSalesOrders) ? freshSalesOrders : [];

    // Seed with App-level orders first, then let fresh Total_DB_Sales orders override/add latest rows
    for (const o of propList) {
      const key = String(o?.orderNumber || o?.id || '').trim().toUpperCase();
      if (key) mergedByKey.set(key, o);
    }
    for (const o of freshList) {
      const key = String(o?.orderNumber || o?.id || '').trim().toUpperCase();
      if (key) mergedByKey.set(key, o);
    }
    return Array.from(mergedByKey.values());
  }, [salesOrders, freshSalesOrders]);

  // Catalog products synced from Google Sheets "Products" tab for concise SKU -> product name display
  const [sheetProducts, setSheetProducts] = useState<Product[]>(products);
  useEffect(() => {
    if (products.length > 0) {
      setSheetProducts(products);
    }
  }, [products]);

  const effectiveProducts = sheetProducts.length > 0 ? sheetProducts : products;
  const productSkuLookup = useMemo(
    () => buildProductSkuLookup(effectiveProducts),
    [effectiveProducts]
  );
  const resolveProductName = useCallback(
    (sku?: string, fallbackProductName?: string) =>
      resolveProductDisplayInfo(sku, fallbackProductName, productSkuLookup),
    [productSkuLookup]
  );
  const aggregateSummaryByProductName = useCallback(
    (entries: Array<{ sku?: string; productName?: string; packs: number; units: number }>) =>
      aggregateItemsByProductName(entries, productSkuLookup),
    [productSkuLookup]
  );
  const aggregateOrderItemsByProductName = useCallback(
    (ord: OnlineGroupedOrder) =>
      aggregateItemsByProductName(
        ord.items
          .filter((it) => !it.isNonWater)
          .map((it) => ({
            sku: it.sku,
            productName: it.productName,
            packs: it.totalPacks,
            units: it.quantity,
          })),
        productSkuLookup
      ),
    [productSkuLookup]
  );

  // Delivery plan date (YYYY-MM-DD) — drives Mon-Sat SLA calculation
  const [selectedPlanDate, setSelectedPlanDate] = useState<string>(getTodayIsoLocal);
  useEffect(() => {
    onPlanDateChange?.(selectedPlanDate);
  }, [selectedPlanDate, onPlanDateChange]);

  // Split-order modal state (for Sales orders exceeding 550 packs)
  const [splitTargetOrder, setSplitTargetOrder] = useState<OnlineGroupedOrder | null>(null);
  const [isSplittingOrder, setIsSplittingOrder] = useState<boolean>(false);
  const [isSalesPickListModalOpen, setIsSalesPickListModalOpen] = useState<boolean>(false);

  // Shopee Tax Invoice records (matched by orderNumber, persisted in OnlineTaxInvoices tab + localStorage)
  const [taxInvoiceRecords, setTaxInvoiceRecords] = useState<ShopeeTaxInvoiceRecord[]>(() =>
    loadLocalShopeeTaxInvoices()
  );
  const [isLoadingShopeeTaxFile, setIsLoadingShopeeTaxFile] = useState<boolean>(false);
  const [shopeeTaxUploadSummary, setShopeeTaxUploadSummary] = useState<{
    fileName: string;
    formatLabel: string;
    totalRows: number;
    totalUniqueOrders: number;
    taxOrdersFound: number;
    matchedInCurrentPlan: number;
    savedForFuture: number;
    syncedToSheets: boolean;
    sheetsAdded?: number;
    sheetsUpdated?: number;
  } | null>(null);
  const [activeTaxInvoiceModal, setActiveTaxInvoiceModal] = useState<{
    order: OnlineGroupedOrder;
    taxRecord: ShopeeTaxInvoiceRecord | null;
  } | null>(null);

  // SKU pack multiplier & non-water exclusion rules
  const [skuRules, setSkuRules] = useState<SkuPackRule[]>(() => loadSkuPackRules());
  const [isSkuModalOpen, setIsSkuModalOpen] = useState<boolean>(false);
  const [newSkuPrefix, setNewSkuPrefix] = useState<string>('');
  const [newSkuPacks, setNewSkuPacks] = useState<number>(10);
  const [newSkuNonWater, setNewSkuNonWater] = useState<boolean>(false);
  const [newSkuLabel, setNewSkuLabel] = useState<string>('');

  // Data stored in Google Sheets + Postal-code route mapping rules
  const [sheetAllRows, setSheetAllRows] = useState<OnlineOrderRawRow[]>([]);
  const [postalMappings, setPostalMappings] = useState<OnlinePostalRouteMapping[]>([]);
  const [isLoadingSheets, setIsLoadingSheets] = useState<boolean>(false);
  const [isSavingToSheets, setIsSavingToSheets] = useState<boolean>(false);
  const [isSyncingInline, setIsSyncingInline] = useState<boolean>(false);
  const [savingTripId, setSavingTripId] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string>('');
  const [isFullPlanHistoryLoaded, setIsFullPlanHistoryLoaded] = useState<boolean>(false);
  const isFullPlanHistoryLoadedRef = useRef<boolean>(false);
  const activeMutationCountRef = useRef<number>(0);
  const mutationEpochRef = useRef<number>(0);

  // Pending uploaded BigSeller file rows (staged preview before saving to Sheets)
  const [pendingRows, setPendingRows] = useState<OnlineOrderRawRow[]>([]);
  const [pendingFileName, setPendingFileName] = useState<string>('');
  const [detectedEncoding, setDetectedEncoding] = useState<string>('');
  const [isLoadingFile, setIsLoadingFile] = useState<boolean>(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState<boolean>(false);

  // Save options for staged upload
  const [skipMaskedOnSave, setSkipMaskedOnSave] = useState<boolean>(true);
  const [skipNonWaterOnSave, setSkipNonWaterOnSave] = useState<boolean>(true);
  const [rememberRoutesOnSave, setRememberRoutesOnSave] = useState<boolean>(true);

  // View & filter state
  const [viewMode, setViewMode] = useState<
    | 'unassigned'
    | 'by_truck'
    | 'mc_inbox'
    | 'cancelled_archive'
    | 'route_map'
    | 'by_postal'
    | 'backlog'
    | 'held_excluded'
    | 'all_rows'
  >(isSalesPlanMode ? 'unassigned' : 'by_truck');
  // Truck-to-truck drag state inside "จัดลงรถแล้ว" (Sales Delivery Plan)
  const [salesDragItem, setSalesDragItem] = useState<{
    source: 'truck_slot';
    orderGroupKey: string;
    orderNumber: string;
    sourceTripId: string;
    sourceRoundName: SalesDeliveryRoundName;
    sourceVehicleId?: string;
    sourceSlotKey: string;
  } | null>(null);
  const [salesDragOverSlotKey, setSalesDragOverSlotKey] = useState<string | null>(null);
  const [mcDateFilter, setMcDateFilter] = useState<'all' | 'selected_date'>('all');
  const [cancelledDateFilter, setCancelledDateFilter] = useState<'all' | 'selected_date'>('all');
  const [selectedMcOrderKeys, setSelectedMcOrderKeys] = useState<Set<string>>(() => new Set());
  const [mcRouteOverrides, setMcRouteOverrides] = useState<Record<string, string>>({});
  const [isPullingMcOrders, setIsPullingMcOrders] = useState<boolean>(false);
  const [isMatchingUnassigned, setIsMatchingUnassigned] = useState<boolean>(false);
  const [lastBigSellerUploadSummary, setLastBigSellerUploadSummary] =
    useState<BigSellerUploadSummary | null>(null);
  const [duplicateUploadAlert, setDuplicateUploadAlert] = useState<{
    fileName: string;
    duplicateOrders: Array<{
      orderNumber: string;
      recipientName: string;
      existingPlanDate: string;
      existingStatus: OnlineDeliveryStatus;
      existingRoute: string;
    }>;
    uploadedNewOrderCount: number;
    uploadedNewRowCount: number;
    updatedUnmaskedCount: number;
  } | null>(null);
  const [duplicateAlertSearch, setDuplicateAlertSearch] = useState<string>('');
  const [sessionHeldUploadRows, setSessionHeldUploadRows] = useState<OnlineOrderRawRow[]>([]);
  const [focusedMapTripId, setFocusedMapTripId] = useState<string | null>(null);

  // Backlog Rollover state (next working day Mon-Sat + local fallback store when Sheets offline)
  const [rolloverTargetDate, setRolloverTargetDate] = useState<string>(() =>
    getNextWorkingDayMonSat(getTodayIsoLocal())
  );
  const [isRollingOver, setIsRollingOver] = useState<boolean>(false);
  const [isCleaningDuplicates, setIsCleaningDuplicates] = useState<boolean>(false);
  const [localCarryoverRows, setLocalCarryoverRows] = useState<OnlineOrderRawRow[]>(() =>
    loadLocalCarryoverRows(localCarryoverStorageKey)
  );

  // Realtime Urgent Delivery Cancellation (Approach A: Google Sheets + Smart Auto-Sync)
  const [urgentCancelModalState, setUrgentCancelModalState] = useState<{
    order: OnlineGroupedOrder;
    trip?: PlannedTruckTrip;
  } | null>(null);
  const [urgentCancelReason, setUrgentCancelReason] = useState<string>(
    URGENT_CANCEL_REASON_PRESETS[0]
  );
  const [urgentCancelCustomReason, setUrgentCancelCustomReason] = useState<string>('');
  const [isSubmittingUrgentCancel, setIsSubmittingUrgentCancel] = useState<boolean>(false);
  const [isCancelledPanelExpanded, setIsCancelledPanelExpanded] = useState<boolean>(true);
  const prevUnackedCancelKeysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    setRolloverTargetDate(getNextWorkingDayMonSat(selectedPlanDate));
  }, [selectedPlanDate]);
  const [selectedPostalCode, setSelectedPostalCode] = useState<string>('ALL');
  const [selectedTripId, setSelectedTripId] = useState<string>('ALL');
  const [expandedTripIds, setExpandedTripIds] = useState<Record<string, boolean>>({});
  const [expandedPostalCodes, setExpandedPostalCodes] = useState<Record<string, boolean>>({});
  const [platformFilter, setPlatformFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [slaFilter, setSlaFilter] = useState<'ALL' | 'critical' | 'due_soon' | 'normal' | 'tax_invoice'>(
    'ALL'
  );
  const [searchTerm, setSearchTerm] = useState<string>('');
  const deferredSearchTerm = useDeferredValue(searchTerm);
  const isLoadingSheetsRef = useRef<boolean>(false);

  const toggleTripExpanded = useCallback((tripId: string) => {
    setExpandedTripIds((prev) => ({ ...prev, [tripId]: !prev[tripId] }));
  }, []);

  const togglePostalExpanded = useCallback((postalCode: string) => {
    setExpandedPostalCodes((prev) => ({ ...prev, [postalCode]: !prev[postalCode] }));
  }, []);

  // Postal -> Base Route & Driver maps
  const [routeAssignments, setRouteAssignments] = useState<Record<string, string>>({});
  const [driverAssignments, setDriverAssignments] = useState<Record<string, string>>({});

  // Daily Trip Planner overrides (per-order trip reassignment, per-trip fleet vehicle; stop/pack limits come strictly from FleetVehicle)
  const [orderTripOverrides, setOrderTripOverrides] = useState<Record<string, string>>({});
  const [tripVehicleOverrides, setTripVehicleOverrides] = useState<Record<string, string>>({});
  // Inline quick-assign picker on vacant sales vehicle slots (key = slotKey)
  const [activeQuickAssignSlotKey, setActiveQuickAssignSlotKey] = useState<string | null>(null);

  // Printable dispatch & warehouse pick-list modal
  const [printSheet, setPrintSheet] = useState<PrintableDispatchSheet | null>(null);

  // Postal Route Mapping Manager modal
  const [isMappingModalOpen, setIsMappingModalOpen] = useState<boolean>(false);
  const [mappingSearch, setMappingSearch] = useState<string>('');
  const [newMapZip, setNewMapZip] = useState<string>('');
  const [newMapRoute, setNewMapRoute] = useState<string>(DEFAULT_TRUCK_ROUTES[0]);
  const [newMapDriver, setNewMapDriver] = useState<string>('');
  const [newMapNotes, setNewMapNotes] = useState<string>('');
  const [isSavingMappingModal, setIsSavingMappingModal] = useState<boolean>(false);

  // Daily Fleet Availability selector (per selectedPlanDate, inherits latest prior day by default, persisted in localStorage + SystemConfig)
  const [unavailableByDate, setUnavailableByDate] = useState<Record<string, string[]>>(() =>
    loadUnavailableVehiclesByDate(unavailableVehiclesStorageKey)
  );
  const locallyEditedVehicleDatesRef = useRef<Set<string>>(new Set());
  const vehicleSyncTimerRef = useRef<number | null>(null);
  const [isFleetAvailabilityOpen, setIsFleetAvailabilityOpen] = useState<boolean>(false);

  useEffect(() => {
    return () => {
      if (vehicleSyncTimerRef.current !== null) {
        window.clearTimeout(vehicleSyncTimerRef.current);
      }
    };
  }, []);

  // 1B: Rollover modal for per-truck or whole-day unfinished orders
  const [rolloverModalState, setRolloverModalState] = useState<{
    title: string;
    subtitle?: string;
    orders: OnlineGroupedOrder[];
  } | null>(null);

  // Custom Note Editor Modal (add/edit manual delivery notes per order)
  const [noteEditorModalState, setNoteEditorModalState] = useState<{
    order: OnlineGroupedOrder;
    draft: string;
  } | null>(null);
  const [isSavingCustomNote, setIsSavingCustomNote] = useState<boolean>(false);

  // Order Detail Inspection Modal (click any order number across Online & Sales delivery plans)
  const [detailModalState, setDetailModalState] = useState<{
    order: OnlineGroupedOrder;
    planDate?: string;
  } | null>(null);

  // 1A + 3C + 4A: Compact UI controls state
  const [isToolsMenuOpen, setIsToolsMenuOpen] = useState<boolean>(false);
  const toolsMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isToolsMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (toolsMenuRef.current && !toolsMenuRef.current.contains(target)) {
        setIsToolsMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsToolsMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isToolsMenuOpen]);

  const [supabaseOnlineOpsActive, setSupabaseOnlineOpsActive] = useState(false);

  useEffect(() => {
    let active = true;
    void isSupabaseOnlineOpsPrimaryActive().then((isPrimary) => {
      if (active) setSupabaseOnlineOpsActive(isPrimary);
    });
    return () => {
      active = false;
    };
  }, []);

  const canUseSheets = Boolean((sheetsConnected && spreadsheetId) || supabaseOnlineOpsActive);

  const activeFleetVehicles = useMemo(
    () => fleetVehicles.filter((v) => v.status !== 'inactive'),
    [fleetVehicles]
  );

  const readyStatusFleetVehicles = useMemo(
    () => fleetVehicles.filter((v) => v.status === 'active'),
    [fleetVehicles]
  );

  const nonReadyFleetVehicles = useMemo(
    () => fleetVehicles.filter((v) => v.status !== 'active'),
    [fleetVehicles]
  );

  const resolvedTodayVehicles = useMemo(
    () => resolveUnavailableVehiclesForDate(unavailableByDate, selectedPlanDate),
    [unavailableByDate, selectedPlanDate]
  );

  const todayUnavailableVehicleIds = resolvedTodayVehicles.ids;
  const vehiclesInheritedFromDate = resolvedTodayVehicles.inheritedFromDate;
  const latestPriorVehicleDate = resolvedTodayVehicles.latestPriorDate;

  const todayUnavailableSet = useMemo(
    () => new Set(todayUnavailableVehicleIds),
    [todayUnavailableVehicleIds]
  );

  const availableTodayCount = useMemo(
    () => readyStatusFleetVehicles.filter((v) => !todayUnavailableSet.has(v.id)).length,
    [readyStatusFleetVehicles, todayUnavailableSet]
  );

  const persistUnavailableMap = (next: Record<string, string[]>, editedDate?: string) => {
    const pruned = pruneUnavailableVehiclesMap(next, 60);
    if (editedDate) {
      locallyEditedVehicleDatesRef.current.add(editedDate);
    }
    setUnavailableByDate(pruned);
    try {
      localStorage.setItem(unavailableVehiclesStorageKey, JSON.stringify(pruned));
    } catch {
      // ignore storage errors
    }
    const configSheetId = coreSpreadsheetId || spreadsheetId;
    if (canUseSheets && configSheetId) {
      if (vehicleSyncTimerRef.current !== null) {
        window.clearTimeout(vehicleSyncTimerRef.current);
      }
      vehicleSyncTimerRef.current = window.setTimeout(() => {
        saveSharedSystemConfig(
          configSheetId,
          isSalesPlanMode
            ? { salesUnavailableVehiclesByDateJson: JSON.stringify(pruned) }
            : { onlineUnavailableVehiclesByDateJson: JSON.stringify(pruned) }
        ).catch(() => {
          // keep localStorage copy silently if cloud sync fails
        });
      }, 600);
    }
  };

  const handleToggleVehicleAvailableToday = (vehicleId: string) => {
    // Start from the effective list (which includes carried-over selections from the prior day)
    const current = todayUnavailableVehicleIds;
    const exists = current.includes(vehicleId);
    const updatedList = exists
      ? current.filter((id) => id !== vehicleId)
      : Array.from(new Set([...current, vehicleId]));
    persistUnavailableMap(
      {
        ...unavailableByDate,
        [selectedPlanDate]: updatedList,
      },
      selectedPlanDate
    );
  };

  const handleSetAllVehiclesAvailableToday = (allAvailable: boolean) => {
    persistUnavailableMap(
      {
        ...unavailableByDate,
        [selectedPlanDate]: allAvailable ? [] : readyStatusFleetVehicles.map((v) => v.id),
      },
      selectedPlanDate
    );
  };

  const handleApplyPriorDayVehicles = () => {
    if (!latestPriorVehicleDate) return;
    const priorList = unavailableByDate[latestPriorVehicleDate] || [];
    persistUnavailableMap(
      {
        ...unavailableByDate,
        [selectedPlanDate]: [...priorList],
      },
      selectedPlanDate
    );
  };

  const postalMappingMap = useMemo(() => {
    const map = new Map<string, OnlinePostalRouteMapping>();
    for (const m of postalMappings) {
      map.set(m.postalCode, m);
    }
    return map;
  }, [postalMappings]);

  const availableRouteOptions = useMemo(() => {
    if (isSalesPlanMode) {
      return [...SALES_DELIVERY_ROUNDS];
    }
    const systemNames = routes
      .map((r) => r.name?.trim())
      .filter((name): name is string => Boolean(name));
    const savedNames = postalMappings
      .map((m) => m.routeName?.trim())
      .filter((name): name is string => Boolean(name));
    return Array.from(new Set([...DEFAULT_TRUCK_ROUTES, ...systemNames, ...savedNames])).sort(
      compareRouteNameNatural
    );
  }, [isSalesPlanMode, routes, postalMappings]);

  const activeDrivers = useMemo(
    () => staffList.filter((u) => u.status !== 'inactive'),
    [staffList]
  );

  // Single source of truth: Sales Preorder and Sales Motocycle orders are stored directly in
  // Total_DB_Online (SalesDeliveryPlan / OnlineDeliveryPlan). Do not synthesize virtual rows
  // from Total_DB_Sales -> Orders to avoid duplicate reads across two databases.
  const virtualSalesPreorderSplit = useMemo(() => {
    const piggybackMap = new Map<string, OnlineOrderRawRow[]>();
    const salesPlanMap = new Map<string, OnlineOrderRawRow[]>();
    return { piggybackMap, salesPlanMap };
  }, []);

  const virtualPreorderInboxRowsByOrderNum = virtualSalesPreorderSplit.piggybackMap;
  const virtualSalesPlanRowsByOrderNum = virtualSalesPreorderSplit.salesPlanMap;

  const virtualSalesPlanRowsFlat = useMemo(
    () => (isSalesPlanMode ? Array.from(virtualSalesPlanRowsByOrderNum.values()).flat() : []),
    [isSalesPlanMode, virtualSalesPlanRowsByOrderNum]
  );

  const savedDatesSummary = useMemo(() => {
    const map = new Map<string, { date: string; orderSet: Set<string>; rowCount: number }>();
    const combinedSaved = canUseSheets ? sheetAllRows : localCarryoverRows;
    const allRowsForDates = isSalesPlanMode
      ? [...combinedSaved, ...virtualSalesPlanRowsFlat]
      : combinedSaved;
    for (const r of allRowsForDates) {
      const d = r.planDate || 'ไม่ระบุวันที่';
      const entry = map.get(d) || { date: d, orderSet: new Set<string>(), rowCount: 0 };
      entry.orderSet.add(r.orderNumber);
      entry.rowCount += 1;
      map.set(d, entry);
    }
    return Array.from(map.values())
      .map((e) => ({ date: e.date, orderCount: e.orderSet.size, rowCount: e.rowCount }))
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [sheetAllRows, localCarryoverRows, canUseSheets, isSalesPlanMode, virtualSalesPlanRowsFlat]);

  const savedRowsForSelectedDate = useMemo(() => {
    const sourceRows = canUseSheets ? sheetAllRows : localCarryoverRows;
    const baseSelected = sourceRows
      .filter((r) => r.planDate === selectedPlanDate)
      .map((r) => enrichOnlineOrderRow(r, skuRules));
    if (!isSalesPlanMode || virtualSalesPlanRowsFlat.length === 0) {
      return baseSelected;
    }
    const virtualForDate = virtualSalesPlanRowsFlat.filter((r) => r.planDate === selectedPlanDate);
    return virtualForDate.length > 0 ? [...baseSelected, ...virtualForDate] : baseSelected;
  }, [
    sheetAllRows,
    localCarryoverRows,
    canUseSheets,
    selectedPlanDate,
    skuRules,
    isSalesPlanMode,
    virtualSalesPlanRowsFlat,
  ]);

  // 1A + 1B: Scan past 7 days before selectedPlanDate for unfinished / deferred water orders,
  // automatically excluding orders that ALREADY exist on selectedPlanDate (or newer),
  // already appear in the staged upload, or are already completed/cancelled!
  const priorDayCarryoverGroups = useMemo<PriorDayCarryoverGroup[]>(() => {
    const sourceRows = canUseSheets ? sheetAllRows : localCarryoverRows;

    const excludedCrossKeys = new Set<string>();
    for (const r of sourceRows) {
      const ck = buildCrossDateOrderSkuKey(
        r.orderNumber,
        r.sku,
        r.productName,
        r.recipientName,
        r.postalCode
      );
      if (
        r.deliveryStatus === 'completed' ||
        r.deliveryStatus === 'cancelled' ||
        (r.planDate && r.planDate >= selectedPlanDate)
      ) {
        excludedCrossKeys.add(ck);
      }
    }
    for (const r of pendingRows) {
      excludedCrossKeys.add(
        buildCrossDateOrderSkuKey(
          r.orderNumber,
          r.sku,
          r.productName,
          r.recipientName,
          r.postalCode
        )
      );
    }

    const byDate = new Map<string, OnlineOrderRawRow[]>();
    for (const r of sourceRows) {
      if (!r.planDate) continue;
      if (!isPriorDateWithinWindow(r.planDate, selectedPlanDate, 14)) continue;
      if (!isUnfinishedOnlineStatus(r.deliveryStatus)) continue;
      if (isPendingMcInboxRow(r)) continue;
      const ck = buildCrossDateOrderSkuKey(
        r.orderNumber,
        r.sku,
        r.productName,
        r.recipientName,
        r.postalCode
      );
      if (excludedCrossKeys.has(ck)) continue;
      const enriched = enrichOnlineOrderRow(r, skuRules);
      if (enriched.isNonWater || (enriched.isMasked && !isPiggybackSalesRow(enriched))) continue;
      const list = byDate.get(r.planDate) || [];
      list.push(enriched);
      byDate.set(r.planDate, list);
    }

    const groups: PriorDayCarryoverGroup[] = [];
    const sortedDates = Array.from(byDate.keys()).sort((a, b) => b.localeCompare(a));
    // Deduplicate across multiple prior days (keep most recent date's unfinished copy only)
    const seenPriorOrderGroupKeys = new Set<string>();

    for (const dateIso of sortedDates) {
      const rowsForDate = byDate.get(dateIso) || [];
      const grouped = groupOnlineOrdersByPostalCode(rowsForDate, {
        planDateIso: dateIso,
        skuRules,
      });
      const unfinishedOrders = [...grouped.deferredOrders, ...grouped.waterOrders].filter((o) => {
        if (!isUnfinishedOnlineStatus(o.deliveryStatus)) return false;
        const gk = o.orderGroupKey || o.orderNumber;
        if (seenPriorOrderGroupKeys.has(gk)) return false;
        seenPriorOrderGroupKeys.add(gk);
        return true;
      });
      if (unfinishedOrders.length === 0) continue;

      let deferredCount = 0;
      let unfinishedActiveCount = 0;
      let totalPacks = 0;
      for (const ord of unfinishedOrders) {
        totalPacks += ord.totalPacks;
        if (ord.deliveryStatus === 'deferred') deferredCount += 1;
        else unfinishedActiveCount += 1;
      }

      groups.push({
        planDate: dateIso,
        orders: unfinishedOrders,
        totalPacks,
        deferredCount,
        unfinishedActiveCount,
      });
    }

    return groups;
  }, [sheetAllRows, localCarryoverRows, pendingRows, canUseSheets, selectedPlanDate, skuRules]);

  // 3B: Live count of same-date & cross-date stale duplicate rows on selectedPlanDate
  const detectedDuplicateRowCount = useMemo(() => {
    const sourceRows = canUseSheets ? sheetAllRows : localCarryoverRows;
    const sameDateDup = findDuplicateOnlinePlanRows(savedRowsForSelectedDate);

    const todayCrossKeys = new Set<string>(
      savedRowsForSelectedDate.map((r) =>
        buildCrossDateOrderSkuKey(
          r.orderNumber,
          r.sku,
          r.productName,
          r.recipientName,
          r.postalCode
        )
      )
    );
    let crossDateStaleCount = 0;
    for (const r of sourceRows) {
      if (
        !r.planDate ||
        !isPriorDateWithinWindow(r.planDate, selectedPlanDate, 7) ||
        !isUnfinishedOnlineStatus(r.deliveryStatus)
      ) {
        continue;
      }
      const ck = buildCrossDateOrderSkuKey(
        r.orderNumber,
        r.sku,
        r.productName,
        r.recipientName,
        r.postalCode
      );
      if (todayCrossKeys.has(ck)) {
        crossDateStaleCount += 1;
      }
    }

    return sameDateDup.duplicateRowsToDelete.length + crossDateStaleCount;
  }, [sheetAllRows, localCarryoverRows, canUseSheets, savedRowsForSelectedDate, selectedPlanDate]);

  const enrichedPendingRows = useMemo(() => {
    return pendingRows.map((r) => enrichOnlineOrderRow(r, skuRules));
  }, [pendingRows, skuRules]);

  const isPreviewingUpload = enrichedPendingRows.length > 0;

  // Live merge: when uploading a new BigSeller file on a date that already has carryover/saved orders,
  // merge them immediately in preview (deduplicated + unmask-upgraded + missing-in-upload flagged)!
  const mergedUploadResult = useMemo(
    () =>
      mergeSavedAndUploadedOnlineRows(
        savedRowsForSelectedDate,
        enrichedPendingRows,
        selectedPlanDate,
        skuRules
      ),
    [savedRowsForSelectedDate, enrichedPendingRows, selectedPlanDate, skuRules]
  );

  const activeRows = useMemo(() => {
    const base = mergedUploadResult.mergedRows;
    const heldForDate = sessionHeldUploadRows.filter((r) => r.planDate === selectedPlanDate);
    if (heldForDate.length === 0) return base;
    const seenOrderSku = new Set<string>(
      base.map(
        (r) =>
          `${String(r.orderNumber || '').trim().toUpperCase()}|${String(r.sku || '').trim().toUpperCase()}`
      )
    );
    const extras = heldForDate.filter((r) => {
      const key = `${String(r.orderNumber || '').trim().toUpperCase()}|${String(r.sku || '').trim().toUpperCase()}`;
      return !seenOrderSku.has(key);
    });
    return extras.length > 0 ? [...base, ...extras] : base;
  }, [mergedUploadResult.mergedRows, sessionHeldUploadRows, selectedPlanDate]);

  // Deduplication, unmask-upgrade & 2A cross-date carryover summary for pending BigSeller upload
  const pendingUploadStats = useMemo(() => {
    if (enrichedPendingRows.length === 0) {
      return {
        total: 0,
        newValid: 0,
        unmaskUpgradeCount: 0,
        autoCarryoverCount: 0,
        skippedCompletedCount: 0,
        newMasked: 0,
        newNonWater: 0,
        duplicateCount: 0,
        willSaveCount: 0,
      };
    }

    const sourceAllRows = canUseSheets ? sheetAllRows : localCarryoverRows;
    const existingKeys = new Set<string>();
    const existingMaskedKeys = new Set<string>();
    const completedCrossKeys = new Set<string>();
    const priorUnfinishedCrossKeys = new Set<string>();

    for (const r of sourceAllRows) {
      const ck = buildCrossDateOrderSkuKey(
        r.orderNumber,
        r.sku,
        r.productName,
        r.recipientName,
        r.postalCode
      );
      if (r.deliveryStatus === 'completed') {
        completedCrossKeys.add(ck);
      } else if (
        r.planDate &&
        isPriorDateWithinWindow(r.planDate, selectedPlanDate, 7) &&
        isUnfinishedOnlineStatus(r.deliveryStatus)
      ) {
        priorUnfinishedCrossKeys.add(ck);
      }
    }

    for (const r of savedRowsForSelectedDate) {
      existingKeys.add(
        buildOnlineRowDedupKey(
          selectedPlanDate,
          r.orderNumber,
          r.sku,
          r.productName,
          r.recipientName,
          r.postalCode
        )
      );
      if (r.isMasked) {
        existingMaskedKeys.add(
          `${String(r.orderNumber).trim().toUpperCase()}|${String(r.sku).trim().toUpperCase()}`
        );
      }
    }

    const seenUploadKeys = new Set<string>();
    let newValid = 0;
    let unmaskUpgradeCount = 0;
    let autoCarryoverCount = 0;
    let skippedCompletedCount = 0;
    let newMasked = 0;
    let newNonWater = 0;
    let duplicateCount = 0;

    for (const r of enrichedPendingRows) {
      if (r.isNonWater) {
        newNonWater++;
        if (skipNonWaterOnSave) continue;
      }
      if (r.isMasked) {
        newMasked++;
        if (skipMaskedOnSave) continue;
      }

      const ck = buildCrossDateOrderSkuKey(
        r.orderNumber,
        r.sku,
        r.productName,
        r.recipientName,
        r.postalCode
      );
      if (completedCrossKeys.has(ck)) {
        skippedCompletedCount++;
        continue;
      }

      if (!r.isMasked) {
        const mKey = `${String(r.orderNumber).trim().toUpperCase()}|${String(r.sku).trim().toUpperCase()}`;
        if (existingMaskedKeys.has(mKey)) {
          unmaskUpgradeCount++;
          existingMaskedKeys.delete(mKey);
          continue;
        }
      }

      const key = buildOnlineRowDedupKey(
        selectedPlanDate,
        r.orderNumber,
        r.sku,
        r.productName,
        r.recipientName,
        r.postalCode
      );
      if (existingKeys.has(key) || seenUploadKeys.has(key)) {
        duplicateCount++;
        continue;
      }
      seenUploadKeys.add(key);

      if (priorUnfinishedCrossKeys.has(ck)) {
        autoCarryoverCount++;
        priorUnfinishedCrossKeys.delete(ck);
      } else {
        newValid++;
      }
    }

    return {
      total: enrichedPendingRows.length,
      newValid,
      unmaskUpgradeCount,
      autoCarryoverCount,
      skippedCompletedCount,
      newMasked,
      newNonWater,
      duplicateCount,
      willSaveCount: newValid + unmaskUpgradeCount + autoCarryoverCount,
    };
  }, [
    enrichedPendingRows,
    savedRowsForSelectedDate,
    sheetAllRows,
    localCarryoverRows,
    canUseSheets,
    selectedPlanDate,
    skipMaskedOnSave,
    skipNonWaterOnSave,
  ]);

  // Map normalized orderNumber -> ShopeeTaxInvoiceRecord for O(1) matching across all views
  const taxInvoiceByOrderMap = useMemo(() => {
    const map = new Map<string, ShopeeTaxInvoiceRecord>();
    for (const rec of taxInvoiceRecords) {
      const key = normalizeShopeeOrderNumber(rec.orderNumber);
      if (key) map.set(key, rec);
    }
    return map;
  }, [taxInvoiceRecords]);

  const getOrderTaxStatus = useCallback(
    (ord: Pick<OnlineGroupedOrder, 'orderNumber' | 'noteFlags'>) => {
      const matchedRecord =
        taxInvoiceByOrderMap.get(normalizeShopeeOrderNumber(ord.orderNumber)) || null;
      const hasNoteRequest = Boolean(ord.noteFlags?.needsTaxInvoice);
      return {
        matchedRecord,
        hasNoteRequest,
        needsTaxInvoice: Boolean(matchedRecord) || hasNoteRequest,
      };
    },
    [taxInvoiceByOrderMap]
  );

  const lastPlanSyncTsRef = useRef<number>(0);
  const pendingRealtimePlanRefreshRef = useRef<boolean>(false);
  const pendingRealtimeOppositeRefreshRef = useRef<boolean>(false);

  // Load OnlineDeliveryPlan (and optionally mappings/tax/products) from Supabase / Google Sheets
  // Supports 'plan_only' and skipOppositeTab to minimize redundant full-table reads
  const loadFromGoogleSheets = useCallback(
    async (
      silent = false,
      mode: 'full' | 'plan_only' = 'full',
      options?: {
        bypassMutationGuard?: boolean;
        skipOppositeTab?: boolean;
        includeAllHistory?: boolean;
      }
    ) => {
      if (!spreadsheetId && !supabaseOnlineOpsActive) return;
      if (isLoadingSheetsRef.current && silent && !options?.bypassMutationGuard) return;
      const useAllHistory = Boolean(options?.includeAllHistory || isFullPlanHistoryLoadedRef.current);
      const planFetchOpts = {
        includeAllHistory: useAllHistory,
        bypassCache: !silent || Boolean(options?.includeAllHistory),
      };
      const startEpoch = mutationEpochRef.current;
      isLoadingSheetsRef.current = true;
      if (!silent) {
        setIsLoadingSheets(true);
        setUploadError(null);
      }
      try {
        if (mode === 'plan_only') {
          const [planRows, oppositePlanRows] = await Promise.all([
            fetchOnlineDeliveryPlanFromSheet(spreadsheetId, activeSheetTabName, planFetchOpts),
            options?.skipOppositeTab
              ? Promise.resolve<OnlineOrderRawRow[] | null>(null)
              : fetchOnlineDeliveryPlanFromSheet(
                  spreadsheetId,
                  oppositeSheetTabName,
                  planFetchOpts
                ).catch(() => []),
          ]);
          // Guard against stale background poll overwriting an in-flight or newer optimistic mutation
          if (
            silent &&
            !options?.bypassMutationGuard &&
            (activeMutationCountRef.current > 0 || mutationEpochRef.current !== startEpoch)
          ) {
            return;
          }
          setSheetAllRows(planRows);
          if (oppositePlanRows !== null) {
            setOtherSheetOrderNumbers(
              new Set(
                oppositePlanRows
                  .map((r) => String(r.orderNumber || '').trim().toUpperCase())
                  .filter(Boolean)
              )
            );
          }
        } else {
          const configSheetId = coreSpreadsheetId || spreadsheetId;
          const [
            planRows,
            oppositePlanRows,
            mappings,
            sheetTaxInvoices,
            fetchedProducts,
            sharedConfig,
          ] = await Promise.all([
            fetchOnlineDeliveryPlanFromSheet(spreadsheetId, activeSheetTabName, planFetchOpts),
            fetchOnlineDeliveryPlanFromSheet(
              spreadsheetId,
              oppositeSheetTabName,
              planFetchOpts
            ).catch(() => []),
            fetchOnlinePostalRoutesFromSheet(spreadsheetId),
            isSalesPlanMode
              ? Promise.resolve<ShopeeTaxInvoiceRecord[]>([])
              : fetchOnlineTaxInvoicesFromSheet(spreadsheetId).catch(() => []),
            products.length === 0
              ? fetchProductsFromSheet(configSheetId).catch(() => [])
              : Promise.resolve<Product[]>([]),
            fetchSharedSystemConfig(configSheetId).catch(() => null),
          ]);
          if (
            silent &&
            !options?.bypassMutationGuard &&
            (activeMutationCountRef.current > 0 || mutationEpochRef.current !== startEpoch)
          ) {
            return;
          }
          setSheetAllRows(planRows);
          setOtherSheetOrderNumbers(
            new Set(
              oppositePlanRows
                .map((r) => String(r.orderNumber || '').trim().toUpperCase())
                .filter(Boolean)
            )
          );
          setPostalMappings(mappings);
          if (fetchedProducts.length > 0) {
            setSheetProducts(fetchedProducts);
          }
          const cloudUnavailableJson = isSalesPlanMode
            ? sharedConfig?.salesUnavailableVehiclesByDateJson
            : sharedConfig?.onlineUnavailableVehiclesByDateJson;
          if (cloudUnavailableJson) {
            try {
              const cloudMap = parseUnavailableVehiclesMap(JSON.parse(cloudUnavailableJson));
              if (Object.keys(cloudMap).length > 0) {
                setUnavailableByDate((prev) => {
                  const merged: Record<string, string[]> = { ...prev };
                  for (const [dateKey, ids] of Object.entries(cloudMap)) {
                    if (!locallyEditedVehicleDatesRef.current.has(dateKey)) {
                      merged[dateKey] = ids;
                    }
                  }
                  const pruned = pruneUnavailableVehiclesMap(merged, 60);
                  try {
                    localStorage.setItem(unavailableVehiclesStorageKey, JSON.stringify(pruned));
                  } catch {
                    // ignore storage errors
                  }
                  return pruned;
                });
              }
            } catch {
              // ignore malformed cloud JSON
            }
          }
          if (!isSalesPlanMode && sheetTaxInvoices.length > 0) {
            setTaxInvoiceRecords((prev) => {
              const merged = mergeShopeeTaxInvoices(prev, sheetTaxInvoices);
              saveLocalShopeeTaxInvoices(merged);
              return merged;
            });
          }
        }
        if (options?.includeAllHistory) {
          isFullPlanHistoryLoadedRef.current = true;
          setIsFullPlanHistoryLoaded(true);
          onShowToast?.(
            'success',
            'โหลดประวัติแผนจัดส่งทั้งหมดแล้ว',
            'ดึงข้อมูลย้อนหลังเกิน 14 วันครบทุกรายการเรียบร้อย'
          );
        }
        lastPlanSyncTsRef.current = Date.now();
        setLastSyncedAt(
          new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })
        );
      } catch (err: any) {
        const msg =
          err?.details ||
          err?.message ||
          (isSalesPlanMode
            ? 'ไม่สามารถดึงข้อมูลแผนจัดส่งงานเซลล์จาก Google Sheets ได้'
            : 'ไม่สามารถดึงข้อมูลแผนจัดส่งออนไลน์จาก Google Sheets ได้');
        if (!silent) {
          setUploadError(msg);
          onShowToast?.('error', 'ดึงข้อมูลไม่สำเร็จ', msg);
        }
      } finally {
        isLoadingSheetsRef.current = false;
        if (!silent) {
          setIsLoadingSheets(false);
        }
      }
    },
    [
      spreadsheetId,
      coreSpreadsheetId,
      salesSpreadsheetId,
      products.length,
      onShowToast,
      activeSheetTabName,
      oppositeSheetTabName,
      isSalesPlanMode,
      unavailableVehiclesStorageKey,
      supabaseOnlineOpsActive,
    ]
  );

  useEffect(() => {
    if (canUseSheets) {
      loadFromGoogleSheets(true, 'full');
    }
  }, [canUseSheets, loadFromGoogleSheets]);

  useEffect(() => {
    if (refreshSignal > 0 && canUseSheets) {
      void loadFromGoogleSheets(true, 'plan_only', { bypassMutationGuard: true });
    }
  }, [refreshSignal, canUseSheets, loadFromGoogleSheets]);

  // Realtime cross-device delta updates from Supabase (delivery plans, postal routes, tax invoices) — zero full-table refetch!
  useEffect(() => {
    if (!supabaseOnlineOpsActive) return;
    let active = true;
    let flushTimer: number | null = null;
    const activeTableName =
      activeSheetTabName === 'SalesDeliveryPlan' ? 'sales_delivery_plan' : 'online_delivery_plan';
    const oppositeTableName =
      oppositeSheetTabName === 'SalesDeliveryPlan' ? 'sales_delivery_plan' : 'online_delivery_plan';

    const pendingActivePlanDeltas: Array<{
      table: 'online_delivery_plan' | 'sales_delivery_plan';
      type: 'INSERT' | 'UPDATE' | 'DELETE';
      record?: OnlineOrderRawRow;
      deletedId?: number;
    }> = [];

    const flushActivePlanDeltas = () => {
      flushTimer = null;
      if (!active || pendingActivePlanDeltas.length === 0) return;
      const batch = pendingActivePlanDeltas.splice(0, pendingActivePlanDeltas.length);
      lastPlanSyncTsRef.current = Date.now();
      setSheetAllRows((prev) => {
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

    const unsubscribe = subscribeOnlineOpsRealtime({
      onDeliveryPlanEvent: (table, type, record, deletedId) => {
        if (!active) return;
        if (table === activeTableName) {
          pendingActivePlanDeltas.push({ table, type, record, deletedId });
          if (flushTimer === null) {
            flushTimer = window.setTimeout(flushActivePlanDeltas, 200);
          }
        } else if (table === oppositeTableName && type !== 'DELETE' && record?.orderNumber) {
          const norm = String(record.orderNumber).trim().toUpperCase();
          if (norm) {
            setOtherSheetOrderNumbers((prev) => {
              if (prev.has(norm)) return prev;
              const next = new Set(prev);
              next.add(norm);
              return next;
            });
          }
        }
      },
      onPostalRouteEvent: (type, record, deletedKey) => {
        if (!active) return;
        setPostalMappings((prev) => applyPostalRouteRealtimeDelta(prev, type, record, deletedKey));
      },
      onTaxInvoiceEvent: (type, record, deletedOrder) => {
        if (!active || isSalesPlanMode) return;
        setTaxInvoiceRecords((prev) => {
          const next = applyTaxInvoiceListRealtimeDelta(prev, type, record, deletedOrder);
          saveLocalShopeeTaxInvoices(next);
          return next;
        });
      },
    });

    return () => {
      active = false;
      if (flushTimer !== null) window.clearTimeout(flushTimer);
      unsubscribe();
    };
  }, [supabaseOnlineOpsActive, activeSheetTabName, oppositeSheetTabName, isSalesPlanMode]);

  // Sync base routeAssignments & driverAssignments whenever activeRows or postalMappings change
  // Shallow-equal check prevents cascading auto-planner re-runs on background polls when nothing changed
  useEffect(() => {
    const nextRoutes: Record<string, string> = {};
    const nextDrivers: Record<string, string> = {};

    for (const r of activeRows) {
      const zip = r.postalCode;
      if (!nextRoutes[zip]) {
        const savedMapping = postalMappingMap.get(zip);
        if (savedMapping?.routeName) {
          nextRoutes[zip] = savedMapping.routeName;
        } else if (r.source === 'sheets' && r.assignedRoute) {
          // Strip " · คันที่ N" suffix if it was previously saved from auto-plan
          nextRoutes[zip] = r.assignedRoute.split(' · คันที่ ')[0];
        } else {
          nextRoutes[zip] = getDefaultTruckAssignment(zip);
        }
      }
      if (nextDrivers[zip] === undefined) {
        const savedMapping = postalMappingMap.get(zip);
        if (savedMapping?.driverName) {
          nextDrivers[zip] = savedMapping.driverName;
        } else if (r.source === 'sheets' && r.assignedDriver) {
          nextDrivers[zip] = r.assignedDriver;
        } else {
          nextDrivers[zip] = '';
        }
      }
    }

    setRouteAssignments((prev) => (shallowEqualRecord(prev, nextRoutes) ? prev : nextRoutes));
    setDriverAssignments((prev) => (shallowEqualRecord(prev, nextDrivers) ? prev : nextDrivers));
  }, [activeRows, postalMappingMap]);

  // Process uploaded BigSeller CSV / Excel ArrayBuffer:
  // Immediately persist valid water rows to Google Sheets (or local storage offline)
  // with status = 'unassigned' ("รอจัดแผน") so they stay cleanly separated from assigned truck trips.
  const processArrayBuffer = async (
    buffer: ArrayBuffer,
    sourceFileName: string,
    sourceType: 'upload' | 'sample' = 'upload'
  ) => {
    setUploadError(null);
    const { rows, formatLabel } = await parseOnlineOrdersFromFileBuffer(
      buffer,
      sourceFileName,
      skuRules
    );

    if (rows.length === 0) {
      setUploadError('ไม่พบข้อมูลออเดอร์ในไฟล์ กรุณาตรวจสอบรูปแบบไฟล์ BigSeller (.xlsx / .csv) อีกครั้ง');
      return;
    }

    const enriched: OnlineOrderRawRow[] = rows.map((r) =>
      enrichOnlineOrderRow(
        {
          ...r,
          planDate: selectedPlanDate,
          assignedRoute: '',
          assignedDriver: '',
          deliveryStatus: 'unassigned',
          source: sourceType,
        },
        skuRules
      )
    );

    // Keep masked / non-water rows in sessionHeldUploadRows so dispatchers can inspect them in "ข้อมูลอื่น / ทั้งหมด"
    const heldRows = enriched.filter((r) => r.isMasked || r.isNonWater);
    const unmaskedOrderSkuKeys = new Set(
      enriched
        .filter((r) => !r.isMasked && !r.isNonWater)
        .map(
          (r) =>
            `${String(r.orderNumber || '').trim().toUpperCase()}|${String(r.sku || '').trim().toUpperCase()}`
        )
    );
    setSessionHeldUploadRows((prev) => {
      const kept = prev.filter((r) => {
        if (r.planDate !== selectedPlanDate) return true;
        const k = `${String(r.orderNumber || '').trim().toUpperCase()}|${String(r.sku || '').trim().toUpperCase()}`;
        return !unmaskedOrderSkuKeys.has(k);
      });
      const existingKeys = new Set(
        kept.map(
          (r) =>
            `${r.planDate || ''}|${String(r.orderNumber || '').trim().toUpperCase()}|${String(r.sku || '').trim().toUpperCase()}`
        )
      );
      const nextToAdd = heldRows.filter((r) => {
        const k = `${r.planDate || ''}|${String(r.orderNumber || '').trim().toUpperCase()}|${String(r.sku || '').trim().toUpperCase()}`;
        if (existingKeys.has(k)) return false;
        existingKeys.add(k);
        return true;
      });
      return [...kept, ...nextToAdd];
    });

    setPendingRows([]);
    setPendingFileName(sourceFileName);
    setDetectedEncoding(formatLabel);
    setSelectedPostalCode('ALL');
    setSelectedTripId('ALL');

    // Helper to scan uploaded rows against ALL previously uploaded orders in the database (collision-safe for E+17 scientific IDs)
    const partitionAgainstExistingDb = (existingDbRows: OnlineOrderRawRow[]) => {
      const existingByGroupKey = new Map<string, OnlineOrderRawRow>();
      const existingMaskedSameDateOrderSku = new Set<string>();

      for (const ex of existingDbRows) {
        const normNum = String(ex.orderNumber || '').trim().toUpperCase();
        const gk = buildOrderGroupKey(ex.orderNumber, ex.recipientName, ex.postalCode);
        if (!gk) continue;
        const prev = existingByGroupKey.get(gk);
        if (!prev || String(ex.planDate || '') >= String(prev.planDate || '')) {
          existingByGroupKey.set(gk, ex);
        }
        if (ex.planDate === selectedPlanDate && ex.isMasked) {
          existingMaskedSameDateOrderSku.add(
            `${normNum}|${String(ex.sku || '').trim().toUpperCase()}`
          );
        }
      }

      const duplicateOrderMap = new Map<
        string,
        {
          orderNumber: string;
          recipientName: string;
          existingPlanDate: string;
          existingStatus: OnlineDeliveryStatus;
          existingRoute: string;
        }
      >();
      const rowsToSave: OnlineOrderRawRow[] = [];
      const newOrderKeySet = new Set<string>();
      const seenUploadLineKeys = new Set<string>();
      let skippedDuplicateRowCount = 0;
      let skippedMaskedCount = 0;
      let skippedNonWaterCount = 0;

      for (const r of enriched) {
        if (r.isNonWater) {
          skippedNonWaterCount++;
          continue;
        }
        if (r.isMasked) {
          skippedMaskedCount++;
          continue;
        }

        const normNum = String(r.orderNumber || '').trim().toUpperCase();
        const gk = buildOrderGroupKey(r.orderNumber, r.recipientName, r.postalCode);
        const osKey = `${normNum}|${String(r.sku || '').trim().toUpperCase()}`;
        const existingMatch = gk ? existingByGroupKey.get(gk) : undefined;
        const isUnmaskUpgrade = Boolean(
          !r.isMasked && existingMaskedSameDateOrderSku.has(osKey)
        );

        if (existingMatch && !isUnmaskUpgrade) {
          skippedDuplicateRowCount++;
          if (gk && !duplicateOrderMap.has(gk)) {
            duplicateOrderMap.set(gk, {
              orderNumber: r.orderNumber || existingMatch.orderNumber,
              recipientName:
                (!r.isMasked && r.recipientName) || existingMatch.recipientName || '-',
              existingPlanDate: existingMatch.planDate || '',
              existingStatus: existingMatch.deliveryStatus || 'pending',
              existingRoute: existingMatch.assignedRoute || '',
            });
          }
          continue;
        }

        // Prevent exact duplicate lines within the same uploaded file
        const lineKey = buildOnlineRowDedupKey(
          selectedPlanDate,
          r.orderNumber,
          r.sku,
          r.productName,
          r.recipientName,
          r.postalCode
        );
        if (seenUploadLineKeys.has(lineKey)) {
          skippedDuplicateRowCount++;
          continue;
        }
        seenUploadLineKeys.add(lineKey);
        if (gk && !isUnmaskUpgrade) {
          newOrderKeySet.add(gk);
        }
        rowsToSave.push(r);
      }

      const duplicateOrders = Array.from(duplicateOrderMap.values()).sort((a, b) =>
        a.orderNumber.localeCompare(b.orderNumber, 'th', { numeric: true })
      );

      return {
        rowsToSave,
        duplicateOrders,
        newOrderCount: newOrderKeySet.size,
        skippedDuplicateRowCount,
        skippedMaskedCount,
        skippedNonWaterCount,
      };
    };

    if (canUseSheets && spreadsheetId) {
      setIsSavingToSheets(true);
      try {
        // Fetch latest rows from Google Sheets right before checking so duplicates across all dates & users are caught accurately
        const latestDbRows = await fetchOnlineDeliveryPlanFromSheet(
          spreadsheetId,
          activeSheetTabName
        );
        const scan = partitionAgainstExistingDb(latestDbRows);

        let saveRes = {
          addedCount: 0,
          updatedUnmaskedCount: 0,
          autoCarriedFromPriorCount: 0,
          skippedDuplicateCount: scan.skippedDuplicateRowCount,
          skippedAlreadyCompletedCount: 0,
          skippedMaskedCount: scan.skippedMaskedCount,
          skippedNonWaterCount: scan.skippedNonWaterCount,
        };

        if (scan.rowsToSave.length > 0) {
          const sheetRes = await saveOnlineDeliveryPlanBatchToSheet(
            spreadsheetId,
            selectedPlanDate,
            scan.rowsToSave,
            {},
            {},
            {
              skipMasked: true,
              skipNonWater: true,
              strictSkipExistingOrderNumbers: true,
              sheetTabName: activeSheetTabName,
            }
          );
          saveRes = {
            ...sheetRes,
            skippedDuplicateCount:
              scan.skippedDuplicateRowCount + sheetRes.skippedDuplicateCount,
            skippedMaskedCount: scan.skippedMaskedCount + sheetRes.skippedMaskedCount,
            skippedNonWaterCount: scan.skippedNonWaterCount + sheetRes.skippedNonWaterCount,
          };
          await loadFromGoogleSheets(true, 'plan_only');
        } else {
          // Keep local state in sync with latest sheet data even when nothing new was uploaded
          setSheetAllRows(latestDbRows);
        }

        setLastBigSellerUploadSummary({
          fileName: sourceFileName,
          formatLabel,
          ...saveRes,
          syncedToSheets: true,
        });
        setViewMode('unassigned');

        if (scan.duplicateOrders.length > 0) {
          setDuplicateAlertSearch('');
          setDuplicateUploadAlert({
            fileName: sourceFileName,
            duplicateOrders: scan.duplicateOrders,
            uploadedNewOrderCount: scan.newOrderCount,
            uploadedNewRowCount: saveRes.addedCount,
            updatedUnmaskedCount: saveRes.updatedUnmaskedCount,
          });
        }

        if (saveRes.addedCount > 0 || saveRes.updatedUnmaskedCount > 0) {
          const summaryParts: string[] = [];
          if (scan.newOrderCount > 0)
            summaryParts.push(`เพิ่มใหม่ ${scan.newOrderCount} ออเดอร์ (${saveRes.addedCount} แถว)`);
          if (saveRes.updatedUnmaskedCount > 0)
            summaryParts.push(`ปลดที่อยู่ ${saveRes.updatedUnmaskedCount} แถว`);
          if (scan.duplicateOrders.length > 0)
            summaryParts.push(`ข้ามซ้ำ ${scan.duplicateOrders.length} ออเดอร์`);

          onShowToast?.(
            'success',
            'บันทึกลงคิว "รอจัดแผน" ทันทีแล้ว',
            `${summaryParts.join(' · ')} (ยังไม่ได้จัดลงรถ — เลือกจับคู่ได้ในแถบรอจัดแผน)`
          );
        } else if (scan.duplicateOrders.length > 0) {
          onShowToast?.(
            'info',
            `พบออเดอร์ซ้ำทั้งหมด ${scan.duplicateOrders.length} ออเดอร์`,
            'ระบบไม่ได้อัปโหลดออเดอร์ที่ซ้ำลงฐานข้อมูล'
          );
        } else {
          onShowToast?.(
            'info',
            'ไม่มีออเดอร์น้ำดื่มใหม่ให้อัปโหลด',
            'ไม่พบรายการน้ำดื่มที่พร้อมเข้าคิวรอจัดแผนในไฟล์นี้'
          );
        }
      } catch (err: any) {
        setUploadError(
          err?.message || 'บันทึกรายการรอจัดแผนลง Google Sheets ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง'
        );
        onShowToast?.(
          'error',
          'บันทึกคิวรอจัดแผนไม่สำเร็จ',
          err?.message || 'กรุณาตรวจสอบการเชื่อมต่อ Google Sheets แล้วอัปโหลดใหม่'
        );
      } finally {
        setIsSavingToSheets(false);
      }
      return;
    }

    // Offline / local fallback: check duplicates against all localCarryoverRows and save only brand-new orders
    const scanLocal = partitionAgainstExistingDb(localCarryoverRows);

    if (scanLocal.rowsToSave.length > 0) {
      const nextLocal = [...localCarryoverRows, ...scanLocal.rowsToSave];
      setLocalCarryoverRows(nextLocal);
      saveLocalCarryoverRows(nextLocal, localCarryoverStorageKey);
    }

    setLastBigSellerUploadSummary({
      fileName: sourceFileName,
      formatLabel,
      addedCount: scanLocal.rowsToSave.length,
      updatedUnmaskedCount: 0,
      autoCarriedFromPriorCount: 0,
      skippedDuplicateCount: scanLocal.skippedDuplicateRowCount,
      skippedAlreadyCompletedCount: 0,
      skippedMaskedCount: scanLocal.skippedMaskedCount,
      skippedNonWaterCount: scanLocal.skippedNonWaterCount,
      syncedToSheets: false,
    });
    setViewMode('unassigned');

    if (scanLocal.duplicateOrders.length > 0) {
      setDuplicateAlertSearch('');
      setDuplicateUploadAlert({
        fileName: sourceFileName,
        duplicateOrders: scanLocal.duplicateOrders,
        uploadedNewOrderCount: scanLocal.newOrderCount,
        uploadedNewRowCount: scanLocal.rowsToSave.length,
        updatedUnmaskedCount: 0,
      });
    }

    if (scanLocal.rowsToSave.length > 0) {
      onShowToast?.(
        'success',
        'นำเข้าคิว "รอจัดแผน" เรียบร้อย (โหมดออฟไลน์)',
        `เพิ่มใหม่ ${scanLocal.newOrderCount} ออเดอร์${
          scanLocal.duplicateOrders.length > 0
            ? ` · ข้ามซ้ำ ${scanLocal.duplicateOrders.length} ออเดอร์`
            : ''
        }`
      );
    } else if (scanLocal.duplicateOrders.length > 0) {
      onShowToast?.(
        'info',
        `พบออเดอร์ซ้ำทั้งหมด ${scanLocal.duplicateOrders.length} ออเดอร์`,
        'ระบบไม่ได้อัปโหลดออเดอร์ที่ซ้ำลงฐานข้อมูล'
      );
    }
  };

  const handleFileChange = async (file?: File | null) => {
    if (!file) return;
    const lowerName = file.name.toLowerCase();
    if (
      !lowerName.endsWith('.csv') &&
      !lowerName.endsWith('.xlsx') &&
      !lowerName.endsWith('.xls')
    ) {
      setUploadError('รองรับเฉพาะไฟล์นามสกุล .xlsx, .xls และ .csv เท่านั้น');
      return;
    }
    setIsLoadingFile(true);
    try {
      const buffer = await file.arrayBuffer();
      await processArrayBuffer(buffer, file.name, 'upload');
    } catch (err: any) {
      setUploadError(err?.message || 'เกิดข้อผิดพลาดระหว่างอ่านไฟล์ Excel / CSV');
    } finally {
      setIsLoadingFile(false);
    }
  };

  // Upload Shopee order file (.csv / .xlsx / .xls) to match tax invoice requests by orderNumber
  const handleShopeeTaxFileChange = async (file?: File | null) => {
    if (!file) return;
    const lowerName = file.name.toLowerCase();
    if (
      !lowerName.endsWith('.csv') &&
      !lowerName.endsWith('.xlsx') &&
      !lowerName.endsWith('.xls')
    ) {
      setUploadError('ไฟล์ใบกำกับภาษี Shopee รองรับเฉพาะนามสกุล .csv, .xlsx และ .xls เท่านั้น');
      return;
    }

    setIsLoadingShopeeTaxFile(true);
    setUploadError(null);
    try {
      const parsed = await parseShopeeTaxInvoiceFile(file);

      if (parsed.records.length === 0) {
        setShopeeTaxUploadSummary({
          fileName: parsed.fileName,
          formatLabel: parsed.formatLabel,
          totalRows: parsed.totalOrderRowsScanned,
          totalUniqueOrders: parsed.totalUniqueOrdersScanned,
          taxOrdersFound: 0,
          matchedInCurrentPlan: 0,
          savedForFuture: 0,
          syncedToSheets: false,
        });
        onShowToast?.(
          'info',
          'ไม่พบรายการขอใบกำกับภาษีในไฟล์นี้',
          `อ่านทั้งหมด ${parsed.totalUniqueOrdersScanned} ออเดอร์ ไม่พบออเดอร์ที่ผู้ซื้อร้องขอใบกำกับภาษี`
        );
        return;
      }

      // Merge into local state & localStorage immediately
      const nextMerged = mergeShopeeTaxInvoices(taxInvoiceRecords, parsed.records);
      setTaxInvoiceRecords(nextMerged);
      saveLocalShopeeTaxInvoices(nextMerged);

      // Compute match count against current active plan rows
      const currentPlanOrderNos = new Set(
        activeRows.map((r) => normalizeShopeeOrderNumber(r.orderNumber)).filter(Boolean)
      );
      let matchedInCurrentPlan = 0;
      for (const rec of parsed.records) {
        if (currentPlanOrderNos.has(normalizeShopeeOrderNumber(rec.orderNumber))) {
          matchedInCurrentPlan++;
        }
      }
      const savedForFuture = Math.max(0, parsed.records.length - matchedInCurrentPlan);

      // Persist to Google Sheets (OnlineTaxInvoices tab) when connected
      let syncedToSheets = false;
      let sheetsAdded = 0;
      let sheetsUpdated = 0;
      if (canUseSheets && spreadsheetId) {
        try {
          const syncRes = await saveOnlineTaxInvoicesBatchToSheet(spreadsheetId, parsed.records);
          syncedToSheets = true;
          sheetsAdded = syncRes.addedCount;
          sheetsUpdated = syncRes.updatedCount;
        } catch (syncErr: any) {
          console.warn('[OnlineTaxInvoices] sync error:', syncErr);
          onShowToast?.(
            'error',
            'บันทึกข้อมูลใบกำกับภาษีลง Sheets ไม่สำเร็จ',
            `จับคู่ในหน้าจอแล้ว ${parsed.records.length} ออเดอร์ แต่ซิงค์ลงชีต OnlineTaxInvoices ไม่สำเร็จ: ${syncErr?.message || 'กรุณาลองใหม่'}`
          );
        }
      }

      setShopeeTaxUploadSummary({
        fileName: parsed.fileName,
        formatLabel: parsed.formatLabel,
        totalRows: parsed.totalOrderRowsScanned,
        totalUniqueOrders: parsed.totalUniqueOrdersScanned,
        taxOrdersFound: parsed.records.length,
        matchedInCurrentPlan,
        savedForFuture,
        syncedToSheets,
        sheetsAdded,
        sheetsUpdated,
      });

      if (parsed.records.length > 0) {
        void publishNotificationToSupabase(
          buildShopeeTaxImportNotificationPayload({
            count: parsed.records.length,
            matchedCount: matchedInCurrentPlan,
            fileName: parsed.fileName,
            actor: currentUser,
          })
        );
      }

      onShowToast?.(
        'success',
        `นำเข้าใบกำกับภาษี Shopee สำเร็จ (${parsed.records.length} ออเดอร์)`,
        matchedInCurrentPlan > 0
          ? `จับคู่กับแผนจัดส่งรอบนี้แล้ว ${matchedInCurrentPlan} ออเดอร์ · เก็บรอจับคู่ออเดอร์ล่วงหน้า ${savedForFuture} ออเดอร์`
          : `บันทึกข้อมูลใบกำกับภาษี ${parsed.records.length} ออเดอร์ไว้ในระบบแล้ว พร้อมจับคู่อัตโนมัติเมื่ออัปโหลดไฟล์ BigSeller`
      );
    } catch (err: any) {
      const msg = err?.message || 'เกิดข้อผิดพลาดระหว่างอ่านไฟล์ใบกำกับภาษี Shopee';
      setUploadError(msg);
      onShowToast?.('error', 'อ่านไฟล์ Shopee ไม่สำเร็จ', msg);
    } finally {
      setIsLoadingShopeeTaxFile(false);
    }
  };

  // Grouping & SLA Evaluation for full active dataset (for KPIs and holding trays)
  const fullGroupedDataset = useMemo(
    () =>
      groupOnlineOrdersByPostalCode(activeRows, {
        planDateIso: selectedPlanDate,
        skuRules,
      }),
    [activeRows, selectedPlanDate, skuRules]
  );

  // O(1) lookup index for raw rows table (replaces O(N^2) .find() & repeated evaluateOrderSla)
  const groupedOrderByNormalizedNumberMap = useMemo(() => {
    const map = new Map<string, OnlineGroupedOrder>();
    for (const ord of fullGroupedDataset.groupedOrders) {
      const norm = normalizeShopeeOrderNumber(ord.orderNumber);
      if (norm && !map.has(norm)) {
        map.set(norm, ord);
      }
    }
    return map;
  }, [fullGroupedDataset.groupedOrders]);

  // Piggyback Sales Inbox Queue (งานพ่วง: Sales Motocycle + Sales Preorder < 400 paid main packs) across ALL dates
  const mcInboxOrdersAllDates = useMemo(() => {
    if (isSalesPlanMode) return [] as Array<{ order: OnlineGroupedOrder; planDate: string }>;
    const sourceRows = canUseSheets ? sheetAllRows : localCarryoverRows;
    const sheetInboxRows = sourceRows
      .filter((r) => isPendingMcInboxRow(r))
      .map((r) => enrichOnlineOrderRow(r, skuRules));
    const virtualPreorderRows = Array.from(virtualPreorderInboxRowsByOrderNum.values()).flat();
    const mcRows = [...sheetInboxRows, ...virtualPreorderRows];
    if (mcRows.length === 0) return [] as Array<{ order: OnlineGroupedOrder; planDate: string }>;

    const byDate = new Map<string, OnlineOrderRawRow[]>();
    for (const r of mcRows) {
      const d = String(r.planDate || selectedPlanDate).trim() || selectedPlanDate;
      const list = byDate.get(d) || [];
      list.push(r);
      byDate.set(d, list);
    }

    const entries: Array<{ order: OnlineGroupedOrder; planDate: string }> = [];
    for (const [planDate, rowsForDate] of byDate.entries()) {
      const grouped = groupOnlineOrdersByPostalCode(rowsForDate, {
        planDateIso: planDate,
        skuRules,
      });
      for (const ord of grouped.mcInboxOrders) {
        entries.push({ order: ord, planDate });
      }
    }

    entries.sort((a, b) => {
      const aMatch = a.planDate === selectedPlanDate ? 0 : 1;
      const bMatch = b.planDate === selectedPlanDate ? 0 : 1;
      if (aMatch !== bMatch) return aMatch - bMatch;
      if (a.planDate !== b.planDate) return a.planDate.localeCompare(b.planDate);
      return b.order.orderNumber.localeCompare(a.order.orderNumber);
    });
    return entries;
  }, [isSalesPlanMode, sheetAllRows, localCarryoverRows, canUseSheets, skuRules, selectedPlanDate, virtualPreorderInboxRowsByOrderNum]);

  const visibleMcInboxEntries = useMemo(() => {
    const q = deferredSearchTerm.trim().toLowerCase();
    return mcInboxOrdersAllDates.filter(({ order, planDate }) => {
      if (mcDateFilter === 'selected_date' && planDate !== selectedPlanDate) return false;
      if (!q) return true;
      return (
        order.orderNumber.toLowerCase().includes(q) ||
        order.recipientName.toLowerCase().includes(q) ||
        order.phone.toLowerCase().includes(q) ||
        order.address.toLowerCase().includes(q) ||
        order.postalCode.toLowerCase().includes(q) ||
        order.platform.toLowerCase().includes(q) ||
        order.sellerNote.toLowerCase().includes(q) ||
        order.buyerNote.toLowerCase().includes(q) ||
        order.items.some(
          (it) =>
            it.productName.toLowerCase().includes(q) || it.sku.toLowerCase().includes(q)
        )
      );
    });
  }, [mcInboxOrdersAllDates, mcDateFilter, selectedPlanDate, deferredSearchTerm]);

  const mcInboxTotalPacks = useMemo(
    () => mcInboxOrdersAllDates.reduce((s, e) => s + e.order.totalPacks, 0),
    [mcInboxOrdersAllDates]
  );

  const mcInboxForSelectedDateCount = useMemo(
    () => mcInboxOrdersAllDates.filter((e) => e.planDate === selectedPlanDate).length,
    [mcInboxOrdersAllDates, selectedPlanDate]
  );

  const pulledMcOrdersForSelectedDate = useMemo(
    () =>
      [...fullGroupedDataset.unassignedOrders, ...fullGroupedDataset.waterOrders].filter((ord) =>
        isPiggybackSalesRow(ord)
      ),
    [fullGroupedDataset.unassignedOrders, fullGroupedDataset.waterOrders]
  );

  // Preserved Cancelled Orders Archive across ALL dates (never deleted — can be restored to "รอจัดแผน" if customer changes mind)
  const allCancelledOrdersArchive = useMemo<
    Array<{ order: OnlineGroupedOrder; planDate: string }>
  >(() => {
    const sourceRows = canUseSheets ? sheetAllRows : localCarryoverRows;
    const byDate = new Map<string, OnlineOrderRawRow[]>();

    const pushCancelledRow = (r: OnlineOrderRawRow) => {
      if (r.deliveryStatus !== 'cancelled') return;
      const dateKey = r.planDate || selectedPlanDate;
      const enriched = enrichOnlineOrderRow(r, skuRules);
      const list = byDate.get(dateKey) || [];
      list.push(enriched);
      byDate.set(dateKey, list);
    };

    for (const r of sourceRows) pushCancelledRow(r);
    for (const r of pendingRows) pushCancelledRow(r);

    const entries: Array<{ order: OnlineGroupedOrder; planDate: string }> = [];
    const seen = new Set<string>();
    const sortedDates = Array.from(byDate.keys()).sort((a, b) => b.localeCompare(a));

    for (const dateIso of sortedDates) {
      const grouped = groupOnlineOrdersByPostalCode(byDate.get(dateIso) || [], {
        planDateIso: dateIso,
        skuRules,
      });
      for (const ord of grouped.cancelledOrders) {
        const dedupKey = `${dateIso}::${ord.orderGroupKey || ord.orderNumber}`;
        if (seen.has(dedupKey)) continue;
        seen.add(dedupKey);
        entries.push({ order: ord, planDate: dateIso });
      }
    }
    return entries;
  }, [sheetAllRows, localCarryoverRows, pendingRows, canUseSheets, selectedPlanDate, skuRules]);

  const visibleCancelledArchiveEntries = useMemo(() => {
    const q = deferredSearchTerm.trim().toLowerCase();
    return allCancelledOrdersArchive.filter(({ order, planDate }) => {
      if (cancelledDateFilter === 'selected_date' && planDate !== selectedPlanDate) return false;
      if (!q) return true;
      return (
        order.orderNumber.toLowerCase().includes(q) ||
        order.recipientName.toLowerCase().includes(q) ||
        order.phone.toLowerCase().includes(q) ||
        order.address.toLowerCase().includes(q) ||
        order.postalCode.toLowerCase().includes(q) ||
        order.sellerNote.toLowerCase().includes(q) ||
        order.assignedDriver.toLowerCase().includes(q) ||
        order.items.some(
          (it) =>
            it.productName.toLowerCase().includes(q) || it.sku.toLowerCase().includes(q)
        )
      );
    });
  }, [allCancelledOrdersArchive, cancelledDateFilter, selectedPlanDate, deferredSearchTerm]);

  const cancelledForSelectedDateCount = useMemo(
    () => allCancelledOrdersArchive.filter((e) => e.planDate === selectedPlanDate).length,
    [allCancelledOrdersArchive, selectedPlanDate]
  );

  // Prior-day unassigned staging orders (within past 14 days, not yet on selectedPlanDate)
  const priorDayUnassignedEntries = useMemo<PriorDayUnassignedEntry[]>(() => {
    const baseSourceRows = canUseSheets ? sheetAllRows : localCarryoverRows;
    const sourceRows = isSalesPlanMode
      ? [...baseSourceRows, ...virtualSalesPlanRowsFlat]
      : baseSourceRows;
    const excludedCrossKeys = new Set<string>();
    for (const r of sourceRows) {
      const ck = buildCrossDateOrderSkuKey(
        r.orderNumber,
        r.sku,
        r.productName,
        r.recipientName,
        r.postalCode
      );
      if (
        r.deliveryStatus === 'completed' ||
        r.deliveryStatus === 'cancelled' ||
        (r.planDate && r.planDate >= selectedPlanDate)
      ) {
        excludedCrossKeys.add(ck);
      }
    }

    const byDate = new Map<string, OnlineOrderRawRow[]>();
    for (const r of sourceRows) {
      if (!r.planDate || !isPriorDateWithinWindow(r.planDate, selectedPlanDate, 14)) continue;
      if (!isUnassignedStagingRow(r)) continue;
      const ck = buildCrossDateOrderSkuKey(
        r.orderNumber,
        r.sku,
        r.productName,
        r.recipientName,
        r.postalCode
      );
      if (excludedCrossKeys.has(ck)) continue;
      const enriched = enrichOnlineOrderRow(r, skuRules);
      if (enriched.isNonWater || (enriched.isMasked && !isPiggybackSalesRow(enriched))) continue;
      const list = byDate.get(r.planDate) || [];
      list.push(enriched);
      byDate.set(r.planDate, list);
    }

    const entries: PriorDayUnassignedEntry[] = [];
    const seenOrderKeys = new Set<string>();
    const sortedDates = Array.from(byDate.keys()).sort((a, b) => b.localeCompare(a));
    for (const dateIso of sortedDates) {
      const rowsForDate = byDate.get(dateIso) || [];
      const grouped = groupOnlineOrdersByPostalCode(rowsForDate, {
        planDateIso: dateIso,
        skuRules,
      });
      for (const ord of grouped.unassignedOrders) {
        const gk = ord.orderGroupKey || ord.orderNumber;
        if (seenOrderKeys.has(gk)) continue;
        seenOrderKeys.add(gk);
        entries.push({ order: ord, planDate: dateIso });
      }
    }
    return entries;
  }, [
    sheetAllRows,
    localCarryoverRows,
    canUseSheets,
    selectedPlanDate,
    skuRules,
    isSalesPlanMode,
    virtualSalesPlanRowsFlat,
  ]);

  // Filtered rows for interactive tables/views (short-circuits to activeRows reference when unfiltered)
  const baseFilteredRows = useMemo(() => {
    const q = deferredSearchTerm.trim().toLowerCase();
    if (platformFilter === 'ALL' && statusFilter === 'ALL' && !q) {
      return activeRows;
    }
    return activeRows.filter((row) => {
      if (platformFilter !== 'ALL' && row.platform !== platformFilter) return false;
      if (statusFilter !== 'ALL') {
        if (statusFilter === 'carryover') {
          if (!parseCarryoverMeta(row.sellerNote, row.deliveryStatus).isCarryover) return false;
        } else if ((row.deliveryStatus || 'pending') !== statusFilter) {
          return false;
        }
      }
      if (q) {
        const matchedTax = taxInvoiceByOrderMap.get(normalizeShopeeOrderNumber(row.orderNumber));
        const hit =
          row.orderNumber.toLowerCase().includes(q) ||
          row.recipientName.toLowerCase().includes(q) ||
          row.phone.toLowerCase().includes(q) ||
          row.address.toLowerCase().includes(q) ||
          row.city.toLowerCase().includes(q) ||
          row.postalCode.toLowerCase().includes(q) ||
          row.sku.toLowerCase().includes(q) ||
          row.productName.toLowerCase().includes(q) ||
          row.buyerNote.toLowerCase().includes(q) ||
          row.sellerNote.toLowerCase().includes(q) ||
          Boolean(row.billNumber?.toLowerCase().includes(q)) ||
          Boolean(matchedTax?.invoiceName.toLowerCase().includes(q)) ||
          Boolean(matchedTax?.taxId.toLowerCase().includes(q)) ||
          Boolean(matchedTax?.sellerNote.toLowerCase().includes(q));
        if (!hit) return false;
      }
      return true;
    });
  }, [activeRows, platformFilter, statusFilter, deferredSearchTerm, taxInvoiceByOrderMap]);

  // Reuses fullGroupedDataset directly when no row-level filter is active (eliminates redundant double grouping!)
  const filteredGrouped = useMemo(() => {
    const grouped =
      baseFilteredRows === activeRows
        ? fullGroupedDataset
        : groupOnlineOrdersByPostalCode(baseFilteredRows, {
            planDateIso: selectedPlanDate,
            skuRules,
          });
    if (slaFilter === 'ALL') return grouped;

    const matchesSlaFilter = (ord: OnlineGroupedOrder) => {
      if (slaFilter === 'tax_invoice') return getOrderTaxStatus(ord).needsTaxInvoice;
      return ord.sla.priority === slaFilter;
    };

    const waterOrders = grouped.waterOrders.filter(matchesSlaFilter);
    const unassignedOrders = grouped.unassignedOrders.filter(matchesSlaFilter);
    const maskedOrders = grouped.maskedOrders.filter(matchesSlaFilter);
    const groupedOrders = grouped.groupedOrders.filter(matchesSlaFilter);
    const postalGroups = grouped.postalGroups
      .map((pg) => {
        const filteredOrders = pg.orders.filter(matchesSlaFilter);
        return {
          ...pg,
          orders: filteredOrders,
          totalQuantity: filteredOrders.reduce((s, o) => s + o.totalQuantity, 0),
          totalPacks: filteredOrders.reduce((s, o) => s + o.totalPacks, 0),
        };
      })
      .filter((pg) => pg.orders.length > 0);

    return {
      ...grouped,
      groupedOrders,
      waterOrders,
      unassignedOrders,
      maskedOrders,
      postalGroups,
    };
  }, [
    baseFilteredRows,
    activeRows,
    fullGroupedDataset,
    selectedPlanDate,
    skuRules,
    slaFilter,
    getOrderTaxStatus,
  ]);

  const getZoneForPostal = useCallback(
    (zip: string) =>
      routeAssignments[zip] || postalMappingMap.get(zip)?.routeName || getDefaultTruckAssignment(zip),
    [routeAssignments, postalMappingMap]
  );

  const getDriverForPostal = useCallback(
    (zip: string) => driverAssignments[zip] || postalMappingMap.get(zip)?.driverName || '',
    [driverAssignments, postalMappingMap]
  );

  // Auto-Planned Truck Trips (Sales Plan = 4 fixed rounds; Online Plan = postal-code route auto-planning)
  const plannedTrips: PlannedTruckTrip[] = useMemo(() => {
    if (isSalesPlanMode) {
      return planSalesRoundTrips({
        waterOrders: filteredGrouped.waterOrders,
        fleetVehicles,
        unavailableVehicleIds: todayUnavailableVehicleIds,
        defaultMaxStops: DEFAULT_VEHICLE_MAX_STOPS,
        defaultMaxPacks: DEFAULT_VEHICLE_MAX_PACKS,
        orderTripOverrides,
        tripVehicleOverrides,
      });
    }
    return autoPlanOnlineTruckTrips({
      waterOrders: filteredGrouped.waterOrders,
      getZoneForPostalCode: getZoneForPostal,
      getDriverForPostalCode: getDriverForPostal,
      fleetVehicles,
      unavailableVehicleIds: todayUnavailableVehicleIds,
      defaultMaxStops: DEFAULT_VEHICLE_MAX_STOPS,
      defaultMaxPacks: DEFAULT_VEHICLE_MAX_PACKS,
      orderTripOverrides,
      tripVehicleOverrides,
    });
  }, [
    isSalesPlanMode,
    filteredGrouped.waterOrders,
    getZoneForPostal,
    getDriverForPostal,
    fleetVehicles,
    todayUnavailableVehicleIds,
    orderTripOverrides,
    tripVehicleOverrides,
  ]);

  // Map orderGroupKey -> planned trip (used when saving auto-planned trip assignments to Google Sheets!)
  const orderToTripMap = useMemo(() => {
    const map = new Map<string, PlannedTruckTrip>();
    for (const trip of plannedTrips) {
      for (const ord of trip.orders) {
        map.set(ord.orderGroupKey, trip);
      }
    }
    return map;
  }, [plannedTrips]);

  // Clean route value to persist to Google Sheets / Driver POD / CSV (Sales plan stores clean round name without ::vehicleId)
  const getPersistableTripRoute = useCallback(
    (trip: PlannedTruckTrip): string =>
      isSalesPlanMode
        ? resolveSalesDeliveryRound(trip.baseZone || trip.tripId) || trip.baseZone || trip.tripId
        : trip.tripId,
    [isSalesPlanMode]
  );

  // User-facing label for a trip (never exposes internal ::vehicleId separator)
  const getDisplayTripTitle = useCallback(
    (trip: PlannedTruckTrip, salesSlot?: SalesRoundVehicleSlot): string => {
      if (!isSalesPlanMode) return trip.tripId;
      const roundName = resolveSalesDeliveryRound(trip.baseZone || trip.tripId) || trip.baseZone || trip.tripId;
      if (salesSlot) {
        if (salesSlot.isOverflow) return `เกินโควตารถวันนี้ (${roundName})`;
        return `เที่ยวที่ ${salesSlot.slotIndex}`;
      }
      return trip.vehiclePlate ? `${roundName} · ${trip.vehiclePlate}` : roundName;
    },
    [isSalesPlanMode]
  );

  // Active daily vehicles available today (status === 'active' and not marked unavailable today)
  const availableSalesVehiclesToday = useMemo(
    () => readyStatusFleetVehicles.filter((v) => !todayUnavailableSet.has(v.id)),
    [readyStatusFleetVehicles, todayUnavailableSet]
  );

  // Grouped 4-Round × Daily Active Vehicle Slots for Sales Delivery Plan (occupied + vacant slots)
  const salesRoundSlotGroups: SalesRoundSlotGroup[] = useMemo(() => {
    if (!isSalesPlanMode) return [];
    return buildSalesRoundSlotGroups({
      plannedTrips,
      fleetVehicles,
      unavailableVehicleIds: todayUnavailableVehicleIds,
    });
  }, [isSalesPlanMode, plannedTrips, fleetVehicles, todayUnavailableVehicleIds]);

  // Fast lookup: per round -> Map<vehicleId, tripId> (for enforcing 1 order per trip per vehicle per round)
  const salesOccupiedVehicleIdsByRound = useMemo(() => {
    const map = new Map<SalesDeliveryRoundName, Map<string, string>>();
    for (const roundName of SALES_DELIVERY_ROUNDS) {
      map.set(roundName, new Map<string, string>());
    }
    if (!isSalesPlanMode) return map;
    for (const trip of plannedTrips) {
      const roundName = resolveSalesDeliveryRound(trip.baseZone || trip.tripId);
      if (!roundName || !trip.vehicleId) continue;
      map.get(roundName)?.set(trip.vehicleId, trip.tripId);
    }
    return map;
  }, [isSalesPlanMode, plannedTrips]);

  // Fast lookup: per round -> remaining vacant vehicle count today
  const salesVacantCountByRound = useMemo(() => {
    const map = new Map<SalesDeliveryRoundName, number>();
    for (const group of salesRoundSlotGroups) {
      map.set(group.roundName, group.vacantCount);
    }
    return map;
  }, [salesRoundSlotGroups]);

  // Per-truck save status against Google Sheets (tracks unsaved pending rows or changed route/driver per truck)
  const tripSaveStatusMap = useMemo(() => {
    const map = new Map<
      string,
      { hasUnsaved: boolean; savedRowCount: number; pendingRowCount: number; changedSavedCount: number }
    >();

    const savedByOrderKey = new Map<string, OnlineOrderRawRow[]>();
    for (const row of savedRowsForSelectedDate) {
      if ((row.isMasked && !isPiggybackSalesRow(row)) || row.isNonWater) continue;
      const gk = row.orderGroupKey || row.orderNumber;
      const list = savedByOrderKey.get(gk) || [];
      list.push(row);
      savedByOrderKey.set(gk, list);
    }

    const pendingByOrderKey = new Map<string, OnlineOrderRawRow[]>();
    for (const row of enrichedPendingRows) {
      if ((row.isMasked && !isPiggybackSalesRow(row)) || row.isNonWater) continue;
      const gk = row.orderGroupKey || row.orderNumber;
      const list = pendingByOrderKey.get(gk) || [];
      list.push(row);
      pendingByOrderKey.set(gk, list);
    }

    for (const trip of plannedTrips) {
      let savedRowCount = 0;
      let pendingRowCount = 0;
      let changedSavedCount = 0;
      const nextRoute = getPersistableTripRoute(trip);
      for (const ord of trip.orders) {
        const savedRows = savedByOrderKey.get(ord.orderGroupKey) || [];
        savedRowCount += savedRows.length;
        for (const r of savedRows) {
          const nextDriver = trip.driverName || trip.vehiclePlate || r.assignedDriver || '';
          const needsDispatchStatus =
            r.deliveryStatus === 'pending' || r.deliveryStatus === 'carryover';
          if (
            r.assignedRoute !== nextRoute ||
            r.assignedDriver !== nextDriver ||
            needsDispatchStatus
          ) {
            changedSavedCount++;
          }
        }
        const pendRows = pendingByOrderKey.get(ord.orderGroupKey) || [];
        pendingRowCount += pendRows.length;
      }

      map.set(trip.tripId, {
        hasUnsaved: pendingRowCount > 0 || changedSavedCount > 0,
        savedRowCount,
        pendingRowCount,
        changedSavedCount,
      });
    }

    return map;
  }, [plannedTrips, savedRowsForSelectedDate, enrichedPendingRows, getPersistableTripRoute]);

  // Top-level KPIs (strictly separated: water ready vs unassigned staging vs deferred backlog vs masked vs non-water)
  const datasetSummary = useMemo(() => {
    const {
      waterOrders,
      unassignedOrders,
      deferredOrders,
      maskedOrders,
      nonWaterOrders,
    } = fullGroupedDataset;
    const totalWaterStops = waterOrders.length;
    const totalWaterPacks = waterOrders.reduce((s, o) => s + o.totalPacks, 0);
    const totalWaterUnits = waterOrders.reduce((s, o) => s + o.totalQuantity, 0);
    const unassignedOrderCount = unassignedOrders.length;
    const unassignedPacks = unassignedOrders.reduce((s, o) => s + o.totalPacks, 0);

    let criticalCount = 0;
    let dueSoonCount = 0;
    let normalCount = 0;
    let taxInvoiceCount = 0;
    let taxInvoiceMatchedCount = 0;
    let taxInvoicePendingFileCount = 0;
    let officeHoursCount = 0;
    let carryoverCount = 0;
    let missingFromUploadCount = 0;

    for (const o of waterOrders) {
      if (o.sla.priority === 'critical') criticalCount++;
      else if (o.sla.priority === 'due_soon') dueSoonCount++;
      else normalCount++;
      const taxStatus = getOrderTaxStatus(o);
      if (taxStatus.needsTaxInvoice) {
        taxInvoiceCount++;
        if (taxStatus.matchedRecord) taxInvoiceMatchedCount++;
        else taxInvoicePendingFileCount++;
      }
      if (o.noteFlags.weekdayOfficeHoursOnly) officeHoursCount++;
      if (o.carryoverMeta.isCarryover) carryoverCount++;
      if (o.missingFromLatestUpload) missingFromUploadCount++;
    }

    const totalPlanTaxMatched = fullGroupedDataset.groupedOrders.filter(
      (o) => Boolean(getOrderTaxStatus(o).matchedRecord)
    ).length;

    const deferredOrderCount = deferredOrders.length;
    const deferredPacks = deferredOrders.reduce((s, o) => s + o.totalPacks, 0);
    const deferredCriticalCount = deferredOrders.filter((o) => o.sla.priority === 'critical').length;
    const unassignedTripCount = plannedTrips.filter((t) => t.matchReason === 'unassigned').length;
    const maskedPacks = maskedOrders.reduce((s, o) => s + o.totalPacks, 0);
    const maskedCritical = maskedOrders.filter((o) => o.sla.priority === 'critical').length;
    const scientificNotationRows = activeRows.filter((r) => r.hasScientificOrderId).length;
    const overloadedTrips = plannedTrips.filter((t) => t.isOverStops || t.isOverPacks).length;

    return {
      totalRows: activeRows.length,
      totalWaterStops,
      totalWaterPacks,
      totalWaterUnits,
      unassignedOrderCount,
      unassignedPacks,
      criticalCount,
      dueSoonCount,
      normalCount,
      taxInvoiceCount,
      taxInvoiceMatchedCount,
      taxInvoicePendingFileCount,
      totalPlanTaxMatched,
      officeHoursCount,
      carryoverCount,
      missingFromUploadCount,
      deferredOrderCount,
      deferredPacks,
      deferredCriticalCount,
      unassignedTripCount,
      maskedOrderCount: maskedOrders.length,
      maskedPacks,
      maskedCritical,
      nonWaterOrderCount: nonWaterOrders.length,
      scientificNotationRows,
      tripCount: plannedTrips.length,
      overloadedTrips,
    };
  }, [fullGroupedDataset, activeRows, plannedTrips, getOrderTaxStatus]);

  useEffect(() => {
    onSummaryCountsChange?.({
      unassignedCount: datasetSummary.unassignedOrderCount + priorDayUnassignedEntries.length,
      tripCount: datasetSummary.tripCount,
      piggybackCount: mcInboxOrdersAllDates.length,
    });
  }, [
    onSummaryCountsChange,
    datasetSummary.unassignedOrderCount,
    datasetSummary.tripCount,
    priorDayUnassignedEntries.length,
    mcInboxOrdersAllDates.length,
  ]);

  // Realtime Urgent Cancellation summary & Driver Acknowledgement tracking for selectedPlanDate
  const urgentCancelledSummary = useMemo(() => {
    const orders = fullGroupedDataset.cancelledOrders;
    let totalPacks = 0;
    let acknowledgedCount = 0;
    const unackedKeys: string[] = [];
    const cancelledBySet = new Set<string>();
    for (const ord of orders) {
      totalPacks += ord.totalPacks || 0;
      const meta = parseUrgentCancelMeta(ord.sellerNote, 'cancelled');
      if (meta.cancelledBy) cancelledBySet.add(meta.cancelledBy);
      if (meta.isAcknowledged) {
        acknowledgedCount++;
      } else {
        unackedKeys.push(ord.orderGroupKey);
      }
    }
    return {
      orders,
      totalPacks,
      acknowledgedCount,
      unackedCount: unackedKeys.length,
      unackedKeys,
      cancelledByNames: Array.from(cancelledBySet),
    };
  }, [fullGroupedDataset.cancelledOrders]);

  // Toast admin when a driver acknowledges a previously unacknowledged urgent cancellation
  useEffect(() => {
    const currentUnacked = new Set(urgentCancelledSummary.unackedKeys);
    const newlyAckedOrders = urgentCancelledSummary.orders.filter((ord) => {
      if (!prevUnackedCancelKeysRef.current.has(ord.orderGroupKey)) return false;
      const meta = parseUrgentCancelMeta(ord.sellerNote, 'cancelled');
      return meta.isAcknowledged;
    });

    if (newlyAckedOrders.length > 0) {
      const first = newlyAckedOrders[0];
      const meta = parseUrgentCancelMeta(first.sellerNote, 'cancelled');
      onShowToast?.(
        'success',
        'คนขับรับทราบการยกเลิกแล้ว',
        newlyAckedOrders.length === 1
          ? `ออเดอร์ #${first.orderNumber} (${meta.acknowledgedBy || first.assignedDriver || 'คนขับ'}) กดรับทราบและเตรียมนำสินค้าคืนคลังแล้ว`
          : `คนขับกดรับทราบการยกเลิกด่วนเพิ่ม ${newlyAckedOrders.length} ออเดอร์แล้ว`
      );
    }

    prevUnackedCancelKeysRef.current = currentUnacked;
  }, [urgentCancelledSummary, onShowToast]);

  // Smart Auto-Sync: when Supabase Realtime is active, rely on row-level Realtime delta patches (zero periodic polling;
  // only reconcile on tab return if >30 min stale). Keep 12s/30s polling strictly for Google Sheets fallback mode.
  useEffect(() => {
    if (!canUseSheets) return;

    if (supabaseOnlineOpsActive) {
      const STALE_RECONCILE_GAP_MS = 30 * 60_000;
      const handleVisibility = () => {
        if (document.visibilityState !== 'visible') return;
        if (
          activeMutationCountRef.current > 0 ||
          isSyncingInline ||
          isSavingToSheets ||
          isSubmittingUrgentCancel ||
          isPullingMcOrders ||
          isMatchingUnassigned ||
          isRollingOver ||
          isCleaningDuplicates ||
          isSavingCustomNote
        ) {
          return;
        }
        if (Date.now() - lastPlanSyncTsRef.current >= STALE_RECONCILE_GAP_MS) {
          void loadFromGoogleSheets(true, 'plan_only', { skipOppositeTab: true });
        }
      };
      document.addEventListener('visibilitychange', handleVisibility);
      return () => {
        document.removeEventListener('visibilitychange', handleVisibility);
      };
    }

    const intervalMs = urgentCancelledSummary.unackedCount > 0 ? 12_000 : 30_000;
    const visibilityMinGapMs = 10_000;

    const triggerPoll = (fromVisibility = false) => {
      if (document.visibilityState !== 'visible') return;
      if (
        activeMutationCountRef.current > 0 ||
        isSyncingInline ||
        isSavingToSheets ||
        isSubmittingUrgentCancel ||
        isPullingMcOrders ||
        isMatchingUnassigned ||
        isRollingOver ||
        isCleaningDuplicates ||
        isSavingCustomNote
      ) {
        return;
      }
      const hadPendingRealtime = pendingRealtimePlanRefreshRef.current;
      if (
        fromVisibility &&
        !hadPendingRealtime &&
        Date.now() - lastPlanSyncTsRef.current < visibilityMinGapMs
      ) {
        return;
      }
      pendingRealtimePlanRefreshRef.current = false;
      pendingRealtimeOppositeRefreshRef.current = false;
      void loadFromGoogleSheets(true, 'plan_only', { skipOppositeTab: false });
    };

    const timer = window.setInterval(() => triggerPoll(false), intervalMs);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        triggerPoll(true);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [
    canUseSheets,
    supabaseOnlineOpsActive,
    urgentCancelledSummary.unackedCount,
    isSyncingInline,
    isSavingToSheets,
    isSubmittingUrgentCancel,
    isPullingMcOrders,
    isMatchingUnassigned,
    isRollingOver,
    isCleaningDuplicates,
    isSavingCustomNote,
    loadFromGoogleSheets,
  ]);

  const platformsList = useMemo(() => {
    const set = new Set<string>();
    activeRows.forEach((r) => set.add(r.platform));
    return Array.from(set).sort();
  }, [activeRows]);

  // Detected SKUs in current active rows (computed only while SKU Rule Settings Modal is open)
  const detectedSkusInDataset = useMemo(() => {
    if (!isSkuModalOpen) return [];
    const map = new Map<
      string,
      { sku: string; productName: string; packsPerUnit: number; isNonWater: boolean; totalUnits: number }
    >();
    for (const r of activeRows) {
      const k = (r.sku || r.productName || 'UNKNOWN').toUpperCase();
      const prev = map.get(k);
      if (prev) {
        prev.totalUnits += r.quantity;
      } else {
        map.set(k, {
          sku: r.sku || '-',
          productName: r.productName,
          packsPerUnit: r.packsPerUnit ?? 1,
          isNonWater: Boolean(r.isNonWater),
          totalUnits: r.quantity,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => b.totalUnits - a.totalUnits);
  }, [isSkuModalOpen, activeRows]);

  // Helper to persist per-order truck/driver reassignments immediately so reload/poll never scatters orders
  const persistTripReassignments = useCallback(
    async (
      assignmentsByGroupKey: Map<string, { assignedRoute?: string; assignedDriver?: string }>,
      options?: { silentError?: boolean }
    ) => {
      if (assignmentsByGroupKey.size === 0) return;
      const nowStr = new Date().toLocaleString('th-TH');
      const applyUpdate = (row: OnlineOrderRawRow): OnlineOrderRawRow => {
        if (row.planDate !== selectedPlanDate) return row;
        if (row.deliveryStatus === 'cancelled' || row.deliveryStatus === 'deferred' || row.deliveryStatus === 'unassigned') {
          return row;
        }
        const gk = row.orderGroupKey || buildOrderGroupKey(row.orderNumber, row.recipientName, row.postalCode);
        const upd = gk ? assignmentsByGroupKey.get(gk) : undefined;
        if (!upd) return row;
        const nextRoute = upd.assignedRoute !== undefined ? upd.assignedRoute : row.assignedRoute;
        const nextDriver = upd.assignedDriver !== undefined ? upd.assignedDriver : row.assignedDriver;
        if (nextRoute === row.assignedRoute && nextDriver === row.assignedDriver) return row;
        return {
          ...row,
          assignedRoute: nextRoute,
          assignedDriver: nextDriver,
          updatedAt: nowStr,
        };
      };

      setPendingRows((prev) => prev.map(applyUpdate));

      if (!canUseSheets || !spreadsheetId) {
        const nextLocal = localCarryoverRows.map(applyUpdate);
        setLocalCarryoverRows(nextLocal);
        saveLocalCarryoverRows(nextLocal, localCarryoverStorageKey);
        return;
      }

      const affectedRows: OnlineOrderRawRow[] = [];
      for (const r of sheetAllRows) {
        const updated = applyUpdate(r);
        if (updated !== r) affectedRows.push(updated);
      }
      if (affectedRows.length === 0) return;

      setSheetAllRows((prev) => prev.map(applyUpdate));
      activeMutationCountRef.current += 1;
      mutationEpochRef.current += 1;
      try {
        await updateOnlinePlanRowsInSheet(spreadsheetId, affectedRows, activeSheetTabName);
        await loadFromGoogleSheets(true, 'plan_only', { bypassMutationGuard: true });
      } catch (err: any) {
        if (!options?.silentError) {
          onShowToast?.('error', 'บันทึกการปรับคันรถไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
        }
        await loadFromGoogleSheets(true, 'plan_only', { bypassMutationGuard: true });
      } finally {
        activeMutationCountRef.current = Math.max(0, activeMutationCountRef.current - 1);
      }
    },
    [
      selectedPlanDate,
      canUseSheets,
      spreadsheetId,
      localCarryoverRows,
      sheetAllRows,
      loadFromGoogleSheets,
      onShowToast,
    ]
  );

  // Batch reserve / move / swap / return-to-pending buckets for unassigned Sales orders in "รอจัดแผน"
  const handleBatchUpdateUnassignedSalesOrderBuckets = useCallback(
    async (
      updates: Array<{ order: OnlineGroupedOrder; targetBucket: SalesStagingRoundBucket }>,
      toastInfo?: { title: string; message: string }
    ) => {
      if (!isSalesPlanMode || updates.length === 0) return;
      const nowStr = new Date().toLocaleString('th-TH');
      const targetByGroupKey = new Map<string, SalesStagingRoundBucket>();
      for (const u of updates) {
        const gk =
          u.order.orderGroupKey ||
          buildOrderGroupKey(
            u.order.orderNumber,
            u.order.recipientName,
            u.order.postalCode
          );
        if (gk) targetByGroupKey.set(gk, u.targetBucket);
      }
      if (targetByGroupKey.size === 0) return;

      const applyUpdate = (row: OnlineOrderRawRow): OnlineOrderRawRow => {
        if (row.planDate !== selectedPlanDate) return row;
        if (!isUnassignedStagingRow(row)) return row;
        const gk =
          row.orderGroupKey ||
          buildOrderGroupKey(row.orderNumber, row.recipientName, row.postalCode);
        const targetBucket = targetByGroupKey.get(gk);
        if (!targetBucket) return row;
        if (row.assignedRoute === targetBucket) return row;
        return {
          ...row,
          assignedRoute: targetBucket,
          updatedAt: nowStr,
        };
      };

      const collectVirtualRowsToMaterialize = (
        existingSourceRows: OnlineOrderRawRow[]
      ): OnlineOrderRawRow[] => {
        const existingKeys = new Set<string>();
        for (const r of existingSourceRows) {
          if (r.planDate !== selectedPlanDate) continue;
          const gk =
            r.orderGroupKey ||
            buildOrderGroupKey(r.orderNumber, r.recipientName, r.postalCode);
          if (gk) existingKeys.add(gk);
        }

        const materialized: OnlineOrderRawRow[] = [];
        for (const u of updates) {
          const gk =
            u.order.orderGroupKey ||
            buildOrderGroupKey(
              u.order.orderNumber,
              u.order.recipientName,
              u.order.postalCode
            );
          if (!gk || existingKeys.has(gk)) continue;
          const normNo = String(u.order.orderNumber || '').trim().toUpperCase();
          const vRows = normNo ? virtualSalesPlanRowsByOrderNum.get(normNo) : undefined;
          if (vRows && vRows.length > 0) {
            for (const vr of vRows) {
              materialized.push({
                ...vr,
                planDate: selectedPlanDate,
                deliveryStatus: 'unassigned' as OnlineDeliveryStatus,
                assignedRoute: u.targetBucket,
                assignedDriver: '',
                sourceSheetTab: activeSheetTabName,
                updatedAt: nowStr,
              });
            }
            existingKeys.add(gk);
          }
        }
        return materialized;
      };

      const defaultTitle = 'อัปเดตรอบจัดส่งเรียบร้อย';
      const defaultMessage =
        updates.length === 1
          ? `ย้ายออเดอร์ #${updates[0].order.orderNumber} → ${updates[0].targetBucket}`
          : `อัปเดตรอบจัดส่ง ${updates.length} ออเดอร์เรียบร้อยแล้ว`;

      if (pendingRows.length > 0) {
        setPendingRows((prev) => prev.map(applyUpdate));
      }

      if (!canUseSheets || !spreadsheetId) {
        const newVirtualRows = collectVirtualRowsToMaterialize(localCarryoverRows);
        const nextLocal = [...localCarryoverRows.map(applyUpdate), ...newVirtualRows];
        setLocalCarryoverRows(nextLocal);
        saveLocalCarryoverRows(nextLocal, localCarryoverStorageKey);
        onShowToast?.('success', toastInfo?.title || defaultTitle, toastInfo?.message || defaultMessage);
        return;
      }

      const affectedRows: OnlineOrderRawRow[] = [];
      for (const r of sheetAllRows) {
        const updated = applyUpdate(r);
        if (updated !== r) affectedRows.push(updated);
      }
      const newVirtualRows = collectVirtualRowsToMaterialize(sheetAllRows);

      if (affectedRows.length === 0 && newVirtualRows.length === 0) {
        onShowToast?.('success', toastInfo?.title || defaultTitle, toastInfo?.message || defaultMessage);
        return;
      }

      setSheetAllRows((prev) => [...prev.map(applyUpdate), ...newVirtualRows]);
      activeMutationCountRef.current += 1;
      mutationEpochRef.current += 1;
      try {
        if (affectedRows.length > 0) {
          await updateOnlinePlanRowsInSheet(spreadsheetId, affectedRows, activeSheetTabName);
        }
        if (newVirtualRows.length > 0) {
          await saveOnlineDeliveryPlanBatchToSheet(
            spreadsheetId,
            selectedPlanDate,
            newVirtualRows,
            {},
            {},
            { skipMasked: false, skipNonWater: false, sheetTabName: activeSheetTabName }
          );
        }
        await loadFromGoogleSheets(true, 'plan_only', { bypassMutationGuard: true });
        onShowToast?.('success', toastInfo?.title || defaultTitle, toastInfo?.message || defaultMessage);
      } catch (err: any) {
        onShowToast?.(
          'error',
          'อัปเดตรอบจัดส่งไม่สำเร็จ',
          err?.message || 'กรุณาลองใหม่อีกครั้ง'
        );
        await loadFromGoogleSheets(true, 'plan_only', { bypassMutationGuard: true });
      } finally {
        activeMutationCountRef.current = Math.max(0, activeMutationCountRef.current - 1);
      }
    },
    [
      isSalesPlanMode,
      selectedPlanDate,
      pendingRows.length,
      canUseSheets,
      spreadsheetId,
      localCarryoverRows,
      localCarryoverStorageKey,
      sheetAllRows,
      virtualSalesPlanRowsByOrderNum,
      activeSheetTabName,
      loadFromGoogleSheets,
      onShowToast,
    ]
  );

  // Real-time 1-click round switch for an unassigned Sales order in the staging queue ("รอจัดแผน")
  const handleSwitchUnassignedSalesOrderRound = useCallback(
    async (order: OnlineGroupedOrder, targetRound: SalesDeliveryRoundName) => {
      await handleBatchUpdateUnassignedSalesOrderBuckets(
        [{ order, targetBucket: targetRound }],
        {
          title: 'สลับรอบจัดส่งเรียบร้อย',
          message: `ย้ายออเดอร์ #${order.orderNumber} → ${targetRound}`,
        }
      );
    },
    [handleBatchUpdateUnassignedSalesOrderBuckets]
  );

  // Auto-Route action: re-matches ONLY unsaved draft orders (Sales = 3 fixed rounds; Online = regular routes & postal codes)
  const handleRunAutoRoute = () => {
    setOrderTripOverrides({});
    setTripVehicleOverrides({});
    setSelectedTripId('ALL');
    setViewMode('by_truck');

    const freshTrips = isSalesPlanMode
      ? planSalesRoundTrips({
          waterOrders: filteredGrouped.waterOrders,
          fleetVehicles,
          unavailableVehicleIds: todayUnavailableVehicleIds,
          defaultMaxStops: DEFAULT_VEHICLE_MAX_STOPS,
          defaultMaxPacks: DEFAULT_VEHICLE_MAX_PACKS,
          ignorePersistedDraftAssignments: true,
        })
      : autoPlanOnlineTruckTrips({
          waterOrders: filteredGrouped.waterOrders,
          getZoneForPostalCode: getZoneForPostal,
          getDriverForPostalCode: getDriverForPostal,
          fleetVehicles,
          unavailableVehicleIds: todayUnavailableVehicleIds,
          defaultMaxStops: DEFAULT_VEHICLE_MAX_STOPS,
          defaultMaxPacks: DEFAULT_VEHICLE_MAX_PACKS,
          ignorePersistedDraftAssignments: true,
        });

    // Lock the newly auto-routed draft assignments so they persist cleanly across reloads
    const draftUpdates = new Map<string, { assignedRoute: string; assignedDriver: string }>();
    for (const trip of freshTrips) {
      const drv = trip.driverName || trip.vehiclePlate || '';
      const persistRoute = getPersistableTripRoute(trip);
      for (const ord of trip.orders) {
        if (ord.deliveryStatus === 'delivering' || ord.deliveryStatus === 'completed') continue;
        draftUpdates.set(ord.orderGroupKey, {
          assignedRoute: persistRoute,
          assignedDriver: drv,
        });
      }
    }
    if (draftUpdates.size > 0) {
      void persistTripReassignments(draftUpdates, { silentError: true });
    }

    if (isSalesPlanMode) {
      onShowToast?.(
        'success',
        'จัดเที่ยวงานเซลล์ 4 รอบเรียบร้อย',
        `จัด ${datasetSummary.totalWaterStops} จุด (${datasetSummary.totalWaterPacks.toLocaleString()} แพค) ลง ${freshTrips.length} เที่ยวเรียบร้อยแล้ว`
      );
      return;
    }

    const matchedRegularCount = freshTrips.filter(
      (t) => t.matchReason === 'postal_match' || t.matchReason === 'route_primary'
    ).length;
    const backupCount = freshTrips.filter((t) => t.matchReason === 'route_backup').length;
    const unassignedCount = freshTrips.filter((t) => t.matchReason === 'unassigned').length;

    const matchDetails: string[] = [];
    if (matchedRegularCount > 0) matchDetails.push(`ตรงสายประจำ ${matchedRegularCount} คัน`);
    if (backupCount > 0) matchDetails.push(`รถเสริม ${backupCount} คัน`);
    if (unassignedCount > 0) matchDetails.push(`รอจัดหารถเพิ่ม ${unassignedCount} คัน`);

    onShowToast?.(
      'success',
      'จัดรถตามสายวิ่งประจำเรียบร้อย',
      `จัด ${datasetSummary.totalWaterStops} จุด (${datasetSummary.totalWaterPacks.toLocaleString()} แพค) ลง ${freshTrips.length} เที่ยว${
        matchDetails.length > 0 ? ` · ${matchDetails.join(' / ')}` : ''
      }`
    );
  };

  // Split an overloaded truck trip automatically into overflow trip/next round (persisted so split stays locked!)
  const handleSplitOverloadedTrip = (trip: PlannedTruckTrip) => {
    const nextOverrides: Record<string, string> = { ...orderTripOverrides };
    const persistMap = new Map<string, { assignedRoute: string; assignedDriver: string }>();

    if (isSalesPlanMode) {
      const currentRound =
        resolveSalesDeliveryRound(trip.baseZone || trip.tripId) || SALES_DELIVERY_ROUNDS[0];
      const currentRoundIdx = SALES_DELIVERY_ROUNDS.indexOf(currentRound);
      if (currentRoundIdx < 0 || currentRoundIdx + 1 >= SALES_DELIVERY_ROUNDS.length) {
        onShowToast?.(
          'info',
          'อยู่ที่รอบสุดท้ายแล้ว',
          'งานรอบที่ 4 (รอบเสริม) เป็นเที่ยวสุดท้ายของแผนจัดส่งงานเซลล์ กรุณาย้ายออเดอร์สลับไปรอบอื่นหรือเพิ่มรถที่วิ่งวันนี้'
        );
        return;
      }

      // Track occupied vehicles per round so we move overflow/extra orders into genuinely vacant vehicle slots
      const occupiedByRound = new Map<SalesDeliveryRoundName, Set<string>>();
      for (const r of SALES_DELIVERY_ROUNDS) {
        occupiedByRound.set(r, new Set(salesOccupiedVehicleIdsByRound.get(r)?.keys() || []));
      }

      const ordersToMove =
        trip.matchReason === 'unassigned' ? trip.orders : trip.orders.slice(1);
      let movedCount = 0;
      let lastTargetRound: SalesDeliveryRoundName | null = null;

      for (const ord of ordersToMove) {
        let assignedTarget: { round: SalesDeliveryRoundName; veh: FleetVehicle } | null = null;
        for (let rIdx = currentRoundIdx + 1; rIdx < SALES_DELIVERY_ROUNDS.length; rIdx++) {
          const candRound = SALES_DELIVERY_ROUNDS[rIdx];
          const occSet = occupiedByRound.get(candRound) || new Set<string>();
          const freeVeh = availableSalesVehiclesToday.find((v) => !occSet.has(v.id));
          if (freeVeh) {
            occSet.add(freeVeh.id);
            occupiedByRound.set(candRound, occSet);
            assignedTarget = { round: candRound, veh: freeVeh };
            break;
          }
        }
        if (!assignedTarget) break;
        const slotId = buildSalesSlotTripId(assignedTarget.round, assignedTarget.veh.id);
        nextOverrides[ord.orderGroupKey] = slotId;
        persistMap.set(ord.orderGroupKey, {
          assignedRoute: assignedTarget.round,
          assignedDriver: assignedTarget.veh.driverName || assignedTarget.veh.plateNumber || '',
        });
        movedCount++;
        lastTargetRound = assignedTarget.round;
      }

      if (movedCount === 0) {
        onShowToast?.(
          'info',
          'ไม่มีรถว่างในรอบถัดไป',
          'รถในรอบถัดไปเต็มครบทุกคันแล้ว (จำกัด 1 ออเดอร์ต่อ 1 เที่ยว) กรุณาเพิ่มรถที่วิ่งวันนี้หรือย้ายไปรอจัดงาน'
        );
        return;
      }

      setOrderTripOverrides(nextOverrides);
      void persistTripReassignments(persistMap);
      onShowToast?.(
        'success',
        'ย้ายออเดอร์ไปรอบถัดไปสำเร็จ',
        `ย้าย ${movedCount} ออเดอร์จาก ${currentRound} ไปยัง ${lastTargetRound || 'รอบถัดไป'} แล้ว`
      );
      return;
    }

    let stopsAcc = 0;
    let packsAcc = 0;
    let splitIdx = trip.tripIndex + 1;

    // Find an unused trip index for this zone
    const existingIds = new Set(plannedTrips.map((t) => t.tripId));
    while (existingIds.has(`${trip.baseZone} · คันที่ ${splitIdx}`)) {
      splitIdx++;
    }

    let overflowTripId = `${trip.baseZone} · คันที่ ${splitIdx}`;
    let overflowStops = 0;
    let overflowPacks = 0;
    let movedCount = 0;

    for (const ord of trip.orders) {
      const fitsPrimary =
        stopsAcc + 1 <= trip.maxStops &&
        (stopsAcc === 0 || packsAcc + ord.totalPacks <= trip.maxPacks);

      if (fitsPrimary) {
        stopsAcc++;
        packsAcc += ord.totalPacks;
      } else {
        if (
          overflowStops > 0 &&
          (overflowStops + 1 > trip.maxStops || overflowPacks + ord.totalPacks > trip.maxPacks)
        ) {
          splitIdx++;
          while (existingIds.has(`${trip.baseZone} · คันที่ ${splitIdx}`)) {
            splitIdx++;
          }
          overflowTripId = `${trip.baseZone} · คันที่ ${splitIdx}`;
          overflowStops = 0;
          overflowPacks = 0;
        }
        nextOverrides[ord.orderGroupKey] = overflowTripId;
        persistMap.set(ord.orderGroupKey, {
          assignedRoute: overflowTripId,
          assignedDriver: '',
        });
        overflowStops++;
        overflowPacks += ord.totalPacks;
        movedCount++;
      }
    }

    setOrderTripOverrides(nextOverrides);
    if (movedCount > 0) {
      void persistTripReassignments(persistMap);
      onShowToast?.(
        'success',
        'แตกคันอัตโนมัติสำเร็จ',
        `ย้าย ${movedCount} จุดที่เกินลิมิตจาก ${trip.tripId} ไปยัง ${overflowTripId} แล้ว`
      );
    }
  };

  // Move a single order to another trip (or create a brand-new trip / send to backlog / return to unassigned staging)
  const handleMoveOrderToTrip = (order: OnlineGroupedOrder, targetTripId: string) => {
    if (!targetTripId) return;
    if (targetTripId === '__RETURN_UNASSIGNED__') {
      void handleReturnOrdersToUnassigned([order], `ออเดอร์ ${order.orderNumber}`);
      return;
    }
    if (targetTripId === '__DEFER_BACKLOG__') {
      void handleDeferOrdersToBacklog([order], `ออเดอร์ ${order.orderNumber}`);
      return;
    }
    if (targetTripId === '__NEW_TRIP__') {
      if (isSalesPlanMode) return;
      const zone = getZoneForPostal(order.postalCode);
      const existingIds = new Set(plannedTrips.map((t) => t.tripId));
      let idx = 1;
      while (existingIds.has(`${zone} · คันที่ ${idx}`)) {
        idx++;
      }
      const freshTripId = `${zone} · คันที่ ${idx}`;
      setOrderTripOverrides((prev) => ({ ...prev, [order.orderGroupKey]: freshTripId }));
      const persistMap = new Map<string, { assignedRoute: string; assignedDriver: string }>();
      persistMap.set(order.orderGroupKey, { assignedRoute: freshTripId, assignedDriver: '' });
      void persistTripReassignments(persistMap);
      onShowToast?.('info', 'สร้างคันใหม่แล้ว', `ย้ายออเดอร์ ${order.orderNumber} ไปยัง ${freshTripId}`);
      return;
    }

    if (isSalesPlanMode) {
      const parsed = parseSalesSlotTripId(targetTripId);
      const targetRound =
        parsed.roundName || resolveSalesDeliveryRound(targetTripId) || SALES_DELIVERY_ROUNDS[0];
      const currentTrip = orderToTripMap.get(order.orderGroupKey);
      const currentRound = currentTrip
        ? resolveSalesDeliveryRound(currentTrip.baseZone || currentTrip.tripId)
        : null;

      if (currentRound === targetRound && (!parsed.vehicleId || parsed.vehicleId === currentTrip?.vehicleId)) {
        return;
      }

      const occMap = salesOccupiedVehicleIdsByRound.get(targetRound) || new Map<string, string>();
      const isOccupiedByOther = (vehId: string) => {
        const ownerTripId = occMap.get(vehId);
        return Boolean(ownerTripId && ownerTripId !== currentTrip?.tripId);
      };

      let targetVeh: FleetVehicle | undefined;
      if (parsed.vehicleId) {
        const cand = fleetVehicles.find((v) => v.id === parsed.vehicleId);
        if (cand && !isOccupiedByOther(cand.id)) {
          targetVeh = cand;
        }
      }
      if (!targetVeh && currentTrip?.vehicleId) {
        const sameVeh = availableSalesVehiclesToday.find(
          (v) => v.id === currentTrip.vehicleId && !isOccupiedByOther(v.id)
        );
        if (sameVeh) targetVeh = sameVeh;
      }
      if (!targetVeh) {
        targetVeh = availableSalesVehiclesToday.find((v) => !isOccupiedByOther(v.id));
      }

      if (!targetVeh && availableSalesVehiclesToday.length > 0) {
        onShowToast?.(
          'error',
          'รอบเป้าหมายรถเต็มแล้ว',
          `${targetRound} ใช้รถครบทุกคันแล้ว (จำกัด 1 ออเดอร์ต่อ 1 เที่ยว) กรุณาเลือกรอบอื่นหรือเพิ่มรถที่วิ่งวันนี้`
        );
        return;
      }

      const slotTripId = targetVeh
        ? buildSalesSlotTripId(targetRound, targetVeh.id)
        : targetRound;
      const targetDriver = targetVeh?.driverName || targetVeh?.plateNumber || '';
      setOrderTripOverrides((prev) => ({ ...prev, [order.orderGroupKey]: slotTripId }));
      const persistMap = new Map<string, { assignedRoute: string; assignedDriver: string }>();
      persistMap.set(order.orderGroupKey, {
        assignedRoute: targetRound,
        assignedDriver: targetDriver,
      });
      void persistTripReassignments(persistMap);
      onShowToast?.(
        'success',
        'ย้ายรอบจัดส่งเรียบร้อย',
        `ย้ายออเดอร์ ${order.orderNumber} → ${targetRound}${
          targetVeh ? ` (${targetVeh.plateNumber})` : ''
        }`
      );
      return;
    }

    const targetTrip = plannedTrips.find((t) => t.tripId === targetTripId);
    const targetDriver = targetTrip?.driverName || targetTrip?.vehiclePlate || '';
    setOrderTripOverrides((prev) => ({ ...prev, [order.orderGroupKey]: targetTripId }));
    const persistMap = new Map<string, { assignedRoute: string; assignedDriver: string }>();
    persistMap.set(order.orderGroupKey, {
      assignedRoute: targetTripId,
      assignedDriver: targetDriver,
    });
    void persistTripReassignments(persistMap);
  };

  // Change assigned FleetVehicle on a trip (persists driver/plate immediately so vehicle stays locked on reload)
  const handleChangeTripVehicle = (tripId: string, vehicleId: string) => {
    const trip = plannedTrips.find((t) => t.tripId === tripId);
    if (!trip || trip.orders.length === 0) {
      setTripVehicleOverrides((prev) => ({ ...prev, [tripId]: vehicleId }));
      return;
    }
    const selectedVeh = fleetVehicles.find((v) => v.id === vehicleId);
    const nextDriver = selectedVeh?.driverName || selectedVeh?.plateNumber || '';

    if (isSalesPlanMode) {
      const roundName =
        resolveSalesDeliveryRound(trip.baseZone || trip.tripId) || SALES_DELIVERY_ROUNDS[0];
      if (vehicleId) {
        const existingOwnerTripId = salesOccupiedVehicleIdsByRound.get(roundName)?.get(vehicleId);
        if (existingOwnerTripId && existingOwnerTripId !== trip.tripId) {
          onShowToast?.(
            'error',
            'รถคันนี้มีงานแล้วในรอบนี้',
            `${selectedVeh?.plateNumber || 'รถที่เลือก'} ถูกใช้งานครบ 1/1 ออเดอร์แล้วใน ${roundName} กรุณาเลือกรถว่างคันอื่น`
          );
          return;
        }
      }
      const nextSlotTripId = vehicleId ? buildSalesSlotTripId(roundName, vehicleId) : roundName;
      setOrderTripOverrides((prev) => {
        const next = { ...prev };
        for (const ord of trip.orders) {
          next[ord.orderGroupKey] = nextSlotTripId;
        }
        return next;
      });
      setTripVehicleOverrides((prev) => {
        const next = { ...prev };
        delete next[tripId];
        if (vehicleId) {
          next[nextSlotTripId] = vehicleId;
        }
        return next;
      });
      const persistMap = new Map<string, { assignedRoute: string; assignedDriver: string }>();
      for (const ord of trip.orders) {
        persistMap.set(ord.orderGroupKey, {
          assignedRoute: roundName,
          assignedDriver: nextDriver,
        });
      }
      void persistTripReassignments(persistMap);
      return;
    }

    setTripVehicleOverrides((prev) => ({ ...prev, [tripId]: vehicleId }));
    const persistMap = new Map<string, { assignedRoute: string; assignedDriver: string }>();
    for (const ord of trip.orders) {
      persistMap.set(ord.orderGroupKey, {
        assignedRoute: tripId,
        assignedDriver: nextDriver,
      });
    }
    void persistTripReassignments(persistMap);
  };

  // ============================================================================
  // SALES DELIVERY PLAN ("จัดลงรถแล้ว"): TRUCK-TO-TRUCK MOVE & SWAP HANDLERS
  // ============================================================================
  const clearSalesDragState = useCallback(() => {
    setSalesDragItem(null);
    setSalesDragOverSlotKey(null);
  }, []);

  const parseSalesDragPayloadFromEvent = (e: React.DragEvent) => {
    if (salesDragItem) return salesDragItem;
    try {
      const raw = e.dataTransfer.getData('application/x-sales-board-drag');
      if (!raw) return null;
      return JSON.parse(raw) as NonNullable<typeof salesDragItem>;
    } catch {
      return null;
    }
  };

  const handleStartSalesDrag = useCallback(
    (
      e: React.DragEvent,
      payload: {
        source: 'truck_slot';
        orderGroupKey: string;
        orderNumber: string;
        sourceTripId: string;
        sourceRoundName: SalesDeliveryRoundName;
        sourceVehicleId?: string;
        sourceSlotKey: string;
      }
    ) => {
      e.dataTransfer.effectAllowed = 'move';
      try {
        e.dataTransfer.setData('application/x-sales-board-drag', JSON.stringify(payload));
        e.dataTransfer.setData('text/plain', payload.orderNumber);
      } catch {
        // Ignore browser-specific dataTransfer restrictions
      }
      setSalesDragItem(payload);
    },
    []
  );

  // Move an assigned Sales truck slot to a specific vacant truck slot (same round or cross-round 1–4)
  const handleMoveSalesTripToVacantSlot = (
    sourceTrip: PlannedTruckTrip,
    targetRound: SalesDeliveryRoundName,
    targetVehicle: FleetVehicle
  ) => {
    if (!isSalesPlanMode || sourceTrip.orders.length === 0) return;
    if (sourceTrip.orders.some((o) => o.deliveryStatus === 'completed')) {
      onShowToast?.(
        'info',
        'รายการนี้ส่งสำเร็จแล้ว',
        'ไม่สามารถลากย้ายออเดอร์ที่ส่งสำเร็จแล้วได้ เพื่อป้องกันข้อมูลจัดส่งและ POD คลาดเคลื่อน'
      );
      return;
    }

    const currentRound = resolveSalesDeliveryRound(sourceTrip.baseZone || sourceTrip.tripId);
    if (currentRound === targetRound && sourceTrip.vehicleId === targetVehicle.id) {
      return;
    }

    const ownerInTargetRound = salesOccupiedVehicleIdsByRound
      .get(targetRound)
      ?.get(targetVehicle.id);
    if (ownerInTargetRound && ownerInTargetRound !== sourceTrip.tripId) {
      onShowToast?.(
        'error',
        'ช่องปลายทางมีงานอยู่แล้ว',
        `${targetVehicle.plateNumber} ถูกใช้งานแล้วใน ${targetRound}`
      );
      return;
    }

    const nextSlotTripId = buildSalesSlotTripId(targetRound, targetVehicle.id);
    const nextDriver = targetVehicle.driverName || targetVehicle.plateNumber || '';
    const maxPacks = targetVehicle.maxPacksPerDay ?? 450;

    setOrderTripOverrides((prev) => {
      const next = { ...prev };
      for (const ord of sourceTrip.orders) {
        next[ord.orderGroupKey] = nextSlotTripId;
      }
      return next;
    });
    setTripVehicleOverrides((prev) => {
      const next = { ...prev };
      delete next[sourceTrip.tripId];
      next[nextSlotTripId] = targetVehicle.id;
      return next;
    });

    const persistMap = new Map<string, { assignedRoute: string; assignedDriver: string }>();
    for (const ord of sourceTrip.orders) {
      persistMap.set(ord.orderGroupKey, {
        assignedRoute: targetRound,
        assignedDriver: nextDriver,
      });
    }
    void persistTripReassignments(persistMap);

    const firstOrd = sourceTrip.orders[0];
    const capacityWarn =
      sourceTrip.totalPacks > maxPacks
        ? ` (เตือน: ${sourceTrip.totalPacks.toLocaleString()} แพค เกินพิกัด ${maxPacks.toLocaleString()} แพค)`
        : '';
    onShowToast?.(
      'success',
      'ย้ายช่องรถเรียบร้อย',
      `ย้าย #${firstOrd.orderNumber} → ${targetRound} (${targetVehicle.plateNumber})${capacityWarn}`
    );
  };

  // Atomically swap two occupied Sales truck slots (across vehicles and/or rounds 1–4)
  const handleSwapTwoSalesTrips = (
    sourceTrip: PlannedTruckTrip,
    targetTrip: PlannedTruckTrip
  ) => {
    if (!isSalesPlanMode || sourceTrip.tripId === targetTrip.tripId) return;
    if (sourceTrip.orders.length === 0 || targetTrip.orders.length === 0) return;

    if (
      sourceTrip.orders.some((o) => o.deliveryStatus === 'completed') ||
      targetTrip.orders.some((o) => o.deliveryStatus === 'completed')
    ) {
      onShowToast?.(
        'info',
        'ไม่สามารถสลับงานที่ส่งสำเร็จแล้วได้',
        'รายการที่สถานะ "ส่งสำเร็จ" ถูกล็อกไว้เพื่อป้องกันข้อมูลการจัดส่งและหลักฐาน POD คลาดเคลื่อน'
      );
      return;
    }

    const sourceRound =
      resolveSalesDeliveryRound(sourceTrip.baseZone || sourceTrip.tripId) ||
      SALES_DELIVERY_ROUNDS[0];
    const targetRound =
      resolveSalesDeliveryRound(targetTrip.baseZone || targetTrip.tripId) ||
      SALES_DELIVERY_ROUNDS[0];

    const sourceVeh = sourceTrip.vehicleId
      ? fleetVehicles.find((v) => v.id === sourceTrip.vehicleId)
      : undefined;
    const targetVeh = targetTrip.vehicleId
      ? fleetVehicles.find((v) => v.id === targetTrip.vehicleId)
      : undefined;

    const nextSlotForSource = targetVeh
      ? buildSalesSlotTripId(targetRound, targetVeh.id)
      : targetRound;
    const nextDriverForSource =
      targetVeh?.driverName ||
      targetVeh?.plateNumber ||
      targetTrip.driverName ||
      targetTrip.vehiclePlate ||
      '';

    const nextSlotForTarget = sourceVeh
      ? buildSalesSlotTripId(sourceRound, sourceVeh.id)
      : sourceRound;
    const nextDriverForTarget =
      sourceVeh?.driverName ||
      sourceVeh?.plateNumber ||
      sourceTrip.driverName ||
      sourceTrip.vehiclePlate ||
      '';

    setOrderTripOverrides((prev) => {
      const next = { ...prev };
      for (const ord of sourceTrip.orders) {
        next[ord.orderGroupKey] = nextSlotForSource;
      }
      for (const ord of targetTrip.orders) {
        next[ord.orderGroupKey] = nextSlotForTarget;
      }
      return next;
    });

    setTripVehicleOverrides((prev) => {
      const next = { ...prev };
      if (targetVeh) next[nextSlotForSource] = targetVeh.id;
      if (sourceVeh) next[nextSlotForTarget] = sourceVeh.id;
      return next;
    });

    const persistMap = new Map<string, { assignedRoute: string; assignedDriver: string }>();
    for (const ord of sourceTrip.orders) {
      persistMap.set(ord.orderGroupKey, {
        assignedRoute: targetRound,
        assignedDriver: nextDriverForSource,
      });
    }
    for (const ord of targetTrip.orders) {
      persistMap.set(ord.orderGroupKey, {
        assignedRoute: sourceRound,
        assignedDriver: nextDriverForTarget,
      });
    }
    void persistTripReassignments(persistMap);

    const srcNum = sourceTrip.orders[0]?.orderNumber || '';
    const dstNum = targetTrip.orders[0]?.orderNumber || '';
    onShowToast?.(
      'success',
      'สลับตำแหน่งเรียบร้อย',
      `สลับ #${srcNum} (${targetRound}${targetVeh ? ` · ${targetVeh.plateNumber}` : ''}) ↔ #${dstNum} (${sourceRound}${sourceVeh ? ` · ${sourceVeh.plateNumber}` : ''})`
    );
  };

  // Drop handler onto any Sales vehicle slot (vacant move OR occupied swap)
  const handleDropOnSalesSlot = (
    e: React.DragEvent,
    targetRound: SalesDeliveryRoundName,
    targetSlot: SalesRoundVehicleSlot
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const payload = parseSalesDragPayloadFromEvent(e);
    clearSalesDragState();
    if (!payload || !isSalesPlanMode || isMatchingUnassigned || isSavingToSheets) return;

    if (payload.source !== 'truck_slot' || !payload.sourceTripId) return;
    const sourceTrip = plannedTrips.find((t) => t.tripId === payload.sourceTripId);
    if (!sourceTrip) return;

    if (targetSlot.isEmpty && targetSlot.vehicle) {
      handleMoveSalesTripToVacantSlot(sourceTrip, targetRound, targetSlot.vehicle);
      return;
    }

    if (!targetSlot.isEmpty && targetSlot.trip) {
      if (payload.sourceTripId === targetSlot.trip.tripId) return;
      handleSwapTwoSalesTrips(sourceTrip, targetSlot.trip);
    }
  };

  // Save a single truck trip (route + driver + any pending uploaded rows on that truck) to Google Sheets
  const handleSaveSingleTripToSheets = async (trip: PlannedTruckTrip) => {
    if (!canUseSheets || !spreadsheetId) {
      onShowToast?.(
        'error',
        'ยังไม่ได้เชื่อมต่อ Google Sheets',
        'กรุณาเชื่อมต่อ Google Sheets ในเมนู "ตั้งค่าระบบ & เชื่อมต่อ" ก่อนบันทึกแผนรถ'
      );
      return;
    }

    const tripOrderGroupKeys = new Set(trip.orders.map((o) => o.orderGroupKey));
    const nextRoute = getPersistableTripRoute(trip);
    const tripDisplayLabel = getDisplayTripTitle(trip);

    // 1. Any staged (pending upload) rows assigned to this truck
    const tripPendingRows = enrichedPendingRows.filter(
      (row) =>
        (!row.isMasked || isPiggybackSalesRow(row)) &&
        !row.isNonWater &&
        tripOrderGroupKeys.has(row.orderGroupKey || row.orderNumber)
    );

    // 2. Any already-saved rows in Google Sheets assigned to this truck whose route/driver changed
    //    OR that are still waiting ('pending' / 'carryover') and need to transition to 'delivering'
    const tripSavedRowsToUpdate: OnlineOrderRawRow[] = [];
    let transitionedToDeliveringCount = 0;
    for (const row of savedRowsForSelectedDate) {
      if ((row.isMasked && !isPiggybackSalesRow(row)) || row.isNonWater) continue;
      if (!tripOrderGroupKeys.has(row.orderGroupKey || row.orderNumber)) continue;
      const nextDriver = trip.driverName || trip.vehiclePlate || row.assignedDriver || '';
      const needsDispatchStatus =
        row.deliveryStatus === 'pending' || row.deliveryStatus === 'carryover';
      if (
        row.assignedRoute !== nextRoute ||
        row.assignedDriver !== nextDriver ||
        needsDispatchStatus
      ) {
        if (needsDispatchStatus) transitionedToDeliveringCount++;
        tripSavedRowsToUpdate.push({
          ...row,
          assignedRoute: nextRoute,
          assignedDriver: nextDriver,
          deliveryStatus: needsDispatchStatus
            ? ('delivering' as OnlineDeliveryStatus)
            : row.deliveryStatus,
        });
      }
    }

    if (tripPendingRows.length === 0 && tripSavedRowsToUpdate.length === 0) {
      onShowToast?.(
        'info',
        'แผนรถคันนี้เป็นปัจจุบันแล้ว',
        `${tripDisplayLabel}${trip.vehiclePlate && !tripDisplayLabel.includes(trip.vehiclePlate) ? ` (${trip.vehiclePlate})` : ''} มีข้อมูลใน Google Sheets ตรงกับหน้าจอแล้ว`
      );
      return;
    }

    setSavingTripId(trip.tripId);
    setIsSyncingInline(true);
    activeMutationCountRef.current += 1;
    mutationEpochRef.current += 1;
    try {
      let savedNewRows = 0;

      if (tripPendingRows.length > 0) {
        const preparedPending = tripPendingRows.map((row) => {
          const shouldSetDelivering =
            !row.deliveryStatus ||
            row.deliveryStatus === 'pending' ||
            row.deliveryStatus === 'carryover';
          if (shouldSetDelivering) transitionedToDeliveringCount++;
          return {
            ...row,
            assignedRoute: nextRoute,
            assignedDriver: trip.driverName || trip.vehiclePlate || driverAssignments[row.postalCode] || '',
            deliveryStatus: shouldSetDelivering
              ? ('delivering' as OnlineDeliveryStatus)
              : row.deliveryStatus,
          };
        });
        const batchRes = await saveOnlineDeliveryPlanBatchToSheet(
          spreadsheetId,
          selectedPlanDate,
          preparedPending,
          routeAssignments,
          driverAssignments,
          { skipMasked: false, skipNonWater: true, sheetTabName: activeSheetTabName }
        );
        savedNewRows =
          batchRes.addedCount + batchRes.updatedUnmaskedCount + batchRes.autoCarriedFromPriorCount;

        const savedPendingIds = new Set(tripPendingRows.map((r) => r.rowId));
        setPendingRows((prev) => prev.filter((r) => !savedPendingIds.has(r.rowId)));
      }

      if (tripSavedRowsToUpdate.length > 0) {
        await updateOnlinePlanRowsInSheet(spreadsheetId, tripSavedRowsToUpdate, activeSheetTabName);
      }

      // Keep in-memory piggyback sales orders (Motocycle & Preorder) immediately synced when dispatched on a truck
      const mcOrders = trip.orders.filter(
        (o) =>
          isPiggybackSalesRow(o) &&
          o.deliveryStatus !== 'completed' &&
          o.deliveryStatus !== 'cancelled' &&
          o.deliveryStatus !== 'deferred'
      );
      for (const mcOrd of mcOrders) {
        onSalesOrderStatusSynced?.(mcOrd.orderNumber, 'delivering');
      }

      await loadFromGoogleSheets(true, 'plan_only', { bypassMutationGuard: true });

      const summaryParts: string[] = [];
      if (savedNewRows > 0) summaryParts.push(`เพิ่มใหม่ ${savedNewRows} แถว`);
      if (tripSavedRowsToUpdate.length > 0) summaryParts.push(`อัปเดต ${tripSavedRowsToUpdate.length} แถว`);
      if (transitionedToDeliveringCount > 0) {
        summaryParts.push('ปรับสถานะเป็น "กำลังจัดส่ง" แล้ว');
      }

      onShowToast?.(
        'success',
        `บันทึกแผนรถ ${tripDisplayLabel} เรียบร้อย`,
        `${trip.vehiclePlate ? `${trip.vehiclePlate}${trip.driverName ? ` (${trip.driverName})` : ''} · ` : ''}${trip.stopCount} จุด (${summaryParts.join(' / ') || 'ซิงค์เรียบร้อย'})`
      );
    } catch (err: any) {
      onShowToast?.('error', `บันทึกแผนรถ ${tripDisplayLabel} ไม่สำเร็จ`, err?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      activeMutationCountRef.current = Math.max(0, activeMutationCountRef.current - 1);
      setSavingTripId(null);
      setIsSyncingInline(false);
    }
  };

  // Save staged BigSeller upload to Google Sheets (applying planned trip assignments + auto-unmasking!)
  const handleSavePendingToSheets = async () => {
    if (!canUseSheets || !spreadsheetId) {
      onShowToast?.(
        'error',
        'ยังไม่ได้เชื่อมต่อ Google Sheets',
        'กรุณาเชื่อมต่อ Google Sheets ในเมนู "ตั้งค่าระบบ & เชื่อมต่อ" ก่อนบันทึกข้อมูล'
      );
      return;
    }
    if (enrichedPendingRows.length === 0) return;

    setIsSavingToSheets(true);
    setUploadError(null);
    activeMutationCountRef.current += 1;
    mutationEpochRef.current += 1;
    try {
      // Attach planned trip route & vehicle driver to each water row before saving (and promote waiting rows on trucks to 'delivering')
      const rowsPrepared = enrichedPendingRows.map((row) => {
        const trip = orderToTripMap.get(row.orderGroupKey || row.orderNumber);
        if (trip) {
          const shouldSetDelivering =
            !row.deliveryStatus ||
            row.deliveryStatus === 'pending' ||
            row.deliveryStatus === 'carryover';
          return {
            ...row,
            assignedRoute: getPersistableTripRoute(trip),
            assignedDriver: trip.driverName || trip.vehiclePlate || driverAssignments[row.postalCode] || '',
            deliveryStatus: shouldSetDelivering
              ? ('delivering' as OnlineDeliveryStatus)
              : row.deliveryStatus,
          };
        }
        return row;
      });

      const result = await saveOnlineDeliveryPlanBatchToSheet(
        spreadsheetId,
        selectedPlanDate,
        rowsPrepared,
        routeAssignments,
        driverAssignments,
        {
          skipMasked: skipMaskedOnSave,
          skipNonWater: skipNonWaterOnSave,
          sheetTabName: activeSheetTabName,
        }
      );

      // Also persist newly auto-routed truck & driver assignments (and promote pending/carryover -> delivering) for existing saved rows on selectedPlanDate
      const existingRowsToRouteUpdate: OnlineOrderRawRow[] = [];
      for (const row of savedRowsForSelectedDate) {
        if ((row.isMasked && !isPiggybackSalesRow(row)) || row.isNonWater || row.deliveryStatus === 'deferred') continue;
        const trip = orderToTripMap.get(row.orderGroupKey || row.orderNumber);
        if (!trip) continue;
        const nextRoute = getPersistableTripRoute(trip);
        const nextDriver = trip.driverName || trip.vehiclePlate || row.assignedDriver || '';
        const needsDispatchStatus =
          row.deliveryStatus === 'pending' || row.deliveryStatus === 'carryover';
        if (
          row.assignedRoute !== nextRoute ||
          row.assignedDriver !== nextDriver ||
          needsDispatchStatus
        ) {
          existingRowsToRouteUpdate.push({
            ...row,
            assignedRoute: nextRoute,
            assignedDriver: nextDriver,
            deliveryStatus: needsDispatchStatus
              ? ('delivering' as OnlineDeliveryStatus)
              : row.deliveryStatus,
          });
        }
      }
      if (existingRowsToRouteUpdate.length > 0) {
        await updateOnlinePlanRowsInSheet(
          spreadsheetId,
          existingRowsToRouteUpdate,
          activeSheetTabName
        );
      }

      // Keep in-memory piggyback sales orders (Motocycle & Preorder) immediately synced when assigned to a truck
      const mcOrderNos = new Set<string>();
      for (const r of [...rowsPrepared, ...existingRowsToRouteUpdate]) {
        if (
          isPiggybackSalesRow(r) &&
          (r.assignedRoute || r.assignedDriver) &&
          r.deliveryStatus !== 'completed' &&
          r.deliveryStatus !== 'cancelled' &&
          r.deliveryStatus !== 'deferred'
        ) {
          mcOrderNos.add(r.orderNumber);
        }
      }
      for (const orderNo of mcOrderNos) {
        onSalesOrderStatusSynced?.(orderNo, 'delivering');
      }

      let savedMappingCount = 0;
      if (rememberRoutesOnSave) {
        const uniqueZips: string[] = Array.from(
          new Set<string>(
            enrichedPendingRows
              .filter((r) => !r.isMasked && !r.isNonWater)
              .map((r) => r.postalCode)
          )
        );
        const mappingPayload = uniqueZips.map((zip) => ({
          postalCode: zip,
          routeName: routeAssignments[zip] || getDefaultTruckAssignment(zip),
          driverName: driverAssignments[zip] || '',
        }));
        savedMappingCount = await saveOnlinePostalRoutesBatchToSheet(spreadsheetId, mappingPayload);
      }

      setPendingRows([]);
      setPendingFileName('');
      setOrderTripOverrides({});
      await loadFromGoogleSheets(true, 'full', { bypassMutationGuard: true });

      const parts: string[] = [];
      if (result.addedCount > 0) parts.push(`เพิ่มใหม่ ${result.addedCount} แถว`);
      if (result.autoCarriedFromPriorCount > 0) {
        parts.push(`เชื่อมยกยอดจากวันก่อน ${result.autoCarriedFromPriorCount} แถว`);
      }
      if (existingRowsToRouteUpdate.length > 0) {
        parts.push(`อัปเดตสายงานยกยอด ${existingRowsToRouteUpdate.length} แถว`);
      }
      if (result.updatedUnmaskedCount > 0) {
        parts.push(`ปลดปกปิดที่อยู่ ${result.updatedUnmaskedCount} แถว`);
      }
      if (result.skippedAlreadyCompletedCount > 0) {
        parts.push(`ข้ามที่ส่งสำเร็จแล้ว ${result.skippedAlreadyCompletedCount} แถว`);
      }
      if (result.skippedDuplicateCount > 0) parts.push(`ข้ามซ้ำ ${result.skippedDuplicateCount} แถว`);
      if (result.skippedMaskedCount > 0) parts.push(`ข้ามปกปิด (****) ${result.skippedMaskedCount} แถว`);
      if (result.skippedNonWaterCount > 0) {
        parts.push(`แยกไม่ใช่น้ำดื่ม ${result.skippedNonWaterCount} แถว`);
      }
      if (savedMappingCount > 0) parts.push(`จำสาย ปณ. ${savedMappingCount} รหัส`);

      onShowToast?.(
        'success',
        `บันทึกลง Google Sheets สำเร็จ (${formatThaiShortDate(selectedPlanDate)})`,
        parts.join(' · ') || 'อัปเดตข้อมูลเรียบร้อย'
      );
    } catch (err: any) {
      const msg = err?.details || err?.message || 'เกิดข้อผิดพลาดขณะบันทึกลง Google Sheets';
      setUploadError(msg);
      onShowToast?.('error', 'บันทึกไม่สำเร็จ', msg);
    } finally {
      activeMutationCountRef.current = Math.max(0, activeMutationCountRef.current - 1);
      setIsSavingToSheets(false);
    }
  };

  // Update postal-code base route assignment
  const handleChangePostalRoute = async (postalCode: string, newRoute: string) => {
    setRouteAssignments((prev) => ({ ...prev, [postalCode]: newRoute }));

    if (isPreviewingUpload) {
      setPendingRows((prev) =>
        prev.map((r) => (r.postalCode === postalCode ? { ...r, assignedRoute: newRoute } : r))
      );
      return;
    }

    if (!canUseSheets || !spreadsheetId) return;

    const affectedRows = savedRowsForSelectedDate
      .filter((r) => r.postalCode === postalCode)
      .map((r) => ({ ...r, assignedRoute: newRoute }));

    setSheetAllRows((prev) =>
      prev.map((r) =>
        r.planDate === selectedPlanDate && r.postalCode === postalCode
          ? { ...r, assignedRoute: newRoute }
          : r
      )
    );

    setIsSyncingInline(true);
    activeMutationCountRef.current += 1;
    mutationEpochRef.current += 1;
    try {
      await Promise.all([
        updateOnlinePlanRowsInSheet(spreadsheetId, affectedRows, activeSheetTabName),
        postalCode !== 'MASKED'
          ? saveOnlinePostalRoutesBatchToSheet(spreadsheetId, [
              {
                postalCode,
                routeName: newRoute,
                driverName: driverAssignments[postalCode] || '',
              },
            ])
          : Promise.resolve(0),
      ]);
      if (postalCode !== 'MASKED') {
        const freshMappings = await fetchOnlinePostalRoutesFromSheet(spreadsheetId);
        setPostalMappings(freshMappings);
      }
      await loadFromGoogleSheets(true, 'plan_only', { bypassMutationGuard: true });
      onShowToast?.(
        'success',
        'อัปเดตสายจัดส่งแล้ว',
        `รหัส ${postalCode} → ${newRoute} (จำค่าไว้สำหรับวันถัดไปแล้ว)`
      );
    } catch (err: any) {
      onShowToast?.('error', 'ซิงค์สายจัดส่งไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
      await loadFromGoogleSheets(true, 'plan_only', { bypassMutationGuard: true });
    } finally {
      activeMutationCountRef.current = Math.max(0, activeMutationCountRef.current - 1);
      setIsSyncingInline(false);
    }
  };

  // Update postal-code driver assignment
  const handleChangePostalDriver = async (postalCode: string, newDriver: string) => {
    setDriverAssignments((prev) => ({ ...prev, [postalCode]: newDriver }));

    if (isPreviewingUpload) {
      setPendingRows((prev) =>
        prev.map((r) => (r.postalCode === postalCode ? { ...r, assignedDriver: newDriver } : r))
      );
      return;
    }

    if (!canUseSheets || !spreadsheetId) return;

    const affectedRows = savedRowsForSelectedDate
      .filter((r) => r.postalCode === postalCode)
      .map((r) => ({ ...r, assignedDriver: newDriver }));

    setSheetAllRows((prev) =>
      prev.map((r) =>
        r.planDate === selectedPlanDate && r.postalCode === postalCode
          ? { ...r, assignedDriver: newDriver }
          : r
      )
    );

    setIsSyncingInline(true);
    activeMutationCountRef.current += 1;
    mutationEpochRef.current += 1;
    try {
      await Promise.all([
        updateOnlinePlanRowsInSheet(spreadsheetId, affectedRows, activeSheetTabName),
        postalCode !== 'MASKED'
          ? saveOnlinePostalRoutesBatchToSheet(spreadsheetId, [
              {
                postalCode,
                routeName: routeAssignments[postalCode] || getDefaultTruckAssignment(postalCode),
                driverName: newDriver,
              },
            ])
          : Promise.resolve(0),
      ]);
      if (postalCode !== 'MASKED') {
        const freshMappings = await fetchOnlinePostalRoutesFromSheet(spreadsheetId);
        setPostalMappings(freshMappings);
      }
      await loadFromGoogleSheets(true, 'plan_only', { bypassMutationGuard: true });
      onShowToast?.(
        'success',
        'อัปเดตคนขับประจำรหัสแล้ว',
        `รหัส ${postalCode}: ${newDriver || 'ไม่ระบุคนขับ'}`
      );
    } catch (err: any) {
      onShowToast?.('error', 'ซิงค์ชื่อคนขับไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
      await loadFromGoogleSheets(true, 'plan_only', { bypassMutationGuard: true });
    } finally {
      activeMutationCountRef.current = Math.max(0, activeMutationCountRef.current - 1);
      setIsSyncingInline(false);
    }
  };

  // O(1) Set-based matcher factory (avoids O(N*M) nested loops and redundant enrichOnlineOrderRow calls)
  const createOrdersRowMatcher = useCallback(
    (orders: OnlineGroupedOrder[]) => {
      const rowIndexSet = new Set<number>();
      const groupKeySet = new Set<string>();
      const nonSciOrderNumberSet = new Set<string>();
      for (const ord of orders) {
        if (Array.isArray(ord.sheetsRowIndices)) {
          for (const idx of ord.sheetsRowIndices) {
            if (typeof idx === 'number' && idx >= 2) rowIndexSet.add(idx);
          }
        }
        if (ord.orderGroupKey) groupKeySet.add(ord.orderGroupKey);
        if (!ord.hasScientificOrderId && ord.orderNumber) {
          nonSciOrderNumberSet.add(ord.orderNumber);
        }
      }
      return (rawRow: OnlineOrderRawRow): boolean => {
        if (typeof rawRow.sheetsRowIndex === 'number' && rowIndexSet.has(rawRow.sheetsRowIndex)) {
          return true;
        }
        if (rawRow.orderGroupKey && groupKeySet.has(rawRow.orderGroupKey)) return true;
        if (rawRow.orderNumber && nonSciOrderNumberSet.has(rawRow.orderNumber)) return true;
        if (rawRow.orderGroupKey) return false;
        const enriched = enrichOnlineOrderRow(rawRow, skuRules);
        const rowKey = enriched.orderGroupKey || enriched.orderNumber;
        return (
          groupKeySet.has(rowKey) ||
          Boolean(enriched.orderNumber && nonSciOrderNumberSet.has(enriched.orderNumber))
        );
      };
    },
    [skuRules]
  );

  // Open Order Detail modal for any grouped order (with optional explicit planDate)
  const openOrderDetailModal = useCallback((ord: OnlineGroupedOrder, explicitPlanDate?: string) => {
    setDetailModalState({ order: ord, planDate: explicitPlanDate });
  }, []);

  // Keep the open Order Detail modal live-synced if notes/status/route are edited
  const resolvedDetailModalOrder = useMemo(() => {
    if (!detailModalState) return null;
    const targetKey = detailModalState.order.orderGroupKey;
    return (
      fullGroupedDataset.groupedOrders.find((o) => o.orderGroupKey === targetKey) ||
      mcInboxOrdersAllDates.find((e) => e.order.orderGroupKey === targetKey)?.order ||
      detailModalState.order
    );
  }, [detailModalState, fullGroupedDataset.groupedOrders, mcInboxOrdersAllDates]);

  const resolvedDetailSalesOrder = useMemo(() => {
    if (!resolvedDetailModalOrder) return null;
    const normNo = normalizeShopeeOrderNumber(resolvedDetailModalOrder.orderNumber);
    if (!normNo) return null;
    return (
      effectiveSalesOrders.find((o) => normalizeShopeeOrderNumber(o.orderNumber) === normNo) || null
    );
  }, [resolvedDetailModalOrder, effectiveSalesOrders]);

  // Save inline edits made inside DeliveryPlanOrderDetailModal (for Online / non-sales orders)
  const handleSaveEditedOnlineOrder = useCallback(
    async (
      order: OnlineGroupedOrder,
      payload: OnlineOrderEditPayload
    ): Promise<boolean> => {
      const matchOrderRow = createOrdersRowMatcher([order]);
      const cleanCustomNote = payload.customSellerNote
        .replace(/\r?\n+/g, ' ')
        .replace(/\s{2,}/g, ' ')
        .trim();
      const cleanBuyerNote = payload.buyerNote
        .replace(/\r?\n+/g, ' ')
        .replace(/\s{2,}/g, ' ')
        .trim();
      const cleanPostal = payload.postalCode.replace(/\D/g, '').slice(0, 5);
      const hasValidPostal = /^\d{5}$/.test(cleanPostal);

      const isOrderInMcInbox = isPendingMcInboxRow(order);
      const matchedMcEntry = isOrderInMcInbox
        ? mcInboxOrdersAllDates.find((e) => e.order.orderGroupKey === order.orderGroupKey)
        : undefined;
      const sourcePlanDate =
        detailModalState?.planDate || matchedMcEntry?.planDate || selectedPlanDate;
      const nextPlanDate = payload.planDate || sourcePlanDate;

      const applyEditsToRowList = (
        rows: OnlineOrderRawRow[],
        filterByDate: boolean
      ): { nextRows: OnlineOrderRawRow[]; mutatedRows: OnlineOrderRawRow[] } => {
        const mutatedRows: OnlineOrderRawRow[] = [];
        let matchedIdx = 0;

        const nextRows = rows.map((r) => {
          if (filterByDate && r.planDate && r.planDate !== sourcePlanDate) return r;
          if (!matchOrderRow(r)) return r;

          // Match this raw row to the corresponding edited item draft
          const bySheetIdx =
            typeof r.sheetsRowIndex === 'number'
              ? payload.items.find((it) => it.sheetsRowIndex === r.sheetsRowIndex)
              : undefined;
          const bySku =
            !bySheetIdx && r.sku
              ? payload.items.find(
                  (it) =>
                    it.sku &&
                    it.sku.trim().toUpperCase() === String(r.sku).trim().toUpperCase()
                )
              : undefined;
          const matchedItem = bySheetIdx || bySku || payload.items[matchedIdx];
          matchedIdx += 1;

          const nextQty = matchedItem
            ? Math.max(1, Number(matchedItem.quantity) || 1)
            : r.quantity;
          const nextIsNonWater = matchedItem ? matchedItem.isNonWater : Boolean(r.isNonWater);
          const nextPacksPerUnit = nextIsNonWater
            ? 0
            : matchedItem
            ? Math.max(1, Number(matchedItem.packsPerUnit) || 1)
            : r.packsPerUnit || 1;
          const nextTotalPacks = nextIsNonWater ? 0 : nextQty * nextPacksPerUnit;
          const nextPostalCode = hasValidPostal
            ? cleanPostal
            : r.isMasked
            ? 'MASKED'
            : '';

          const updatedRow: OnlineOrderRawRow = {
            ...r,
            planDate: nextPlanDate,
            recipientName: payload.recipientName,
            phone: payload.phone,
            rawPhone: payload.phone,
            address: payload.address,
            city: payload.city,
            postalCode: nextPostalCode,
            rawPostalCode: hasValidPostal ? cleanPostal : r.rawPostalCode,
            isMasked: !hasValidPostal,
            buyerNote: cleanBuyerNote,
            sellerNote: replaceManualSellerNote(r.sellerNote, cleanCustomNote),
            ...(payload.billNumber !== undefined
              ? { billNumber: payload.billNumber.trim() }
              : {}),
            quantity: nextQty,
            packsPerUnit: nextPacksPerUnit,
            totalPacks: nextTotalPacks,
            orderGroupKey: buildOrderGroupKey(
              r.orderNumber,
              payload.recipientName,
              nextPostalCode
            ),
          };
          mutatedRows.push(updatedRow);
          return updatedRow;
        });

        return { nextRows, mutatedRows };
      };

      if (pendingRows.length > 0) {
        const { nextRows } = applyEditsToRowList(pendingRows, false);
        setPendingRows(nextRows);
      }

      if (!canUseSheets) {
        const { nextRows } = applyEditsToRowList(localCarryoverRows, true);
        setLocalCarryoverRows(nextRows);
        saveLocalCarryoverRows(nextRows, localCarryoverStorageKey);
        setDetailModalState((prev) =>
          prev
            ? {
                ...prev,
                planDate: nextPlanDate,
              }
            : null
        );
        onShowToast?.(
          'success',
          'บันทึกการแก้ไขออเดอร์แล้ว',
          `อัปเดตออเดอร์ ${order.orderNumber} เรียบร้อยแล้ว`
        );
        return true;
      }

      const { nextRows: nextSheetRows, mutatedRows } = applyEditsToRowList(sheetAllRows, true);

      if (mutatedRows.length > 0 && spreadsheetId) {
        setSheetAllRows(nextSheetRows);
        setIsSyncingInline(true);
        activeMutationCountRef.current += 1;
        mutationEpochRef.current += 1;
        try {
          await updateOnlinePlanRowsInSheet(spreadsheetId, mutatedRows, activeSheetTabName);
          await loadFromGoogleSheets(true, 'plan_only', { bypassMutationGuard: true });
        } catch (err: any) {
          onShowToast?.(
            'error',
            'บันทึกการแก้ไขลง Sheets ไม่สำเร็จ',
            err?.message || 'กรุณาลองใหม่อีกครั้ง'
          );
          await loadFromGoogleSheets(true, 'plan_only', { bypassMutationGuard: true });
          return false;
        } finally {
          activeMutationCountRef.current = Math.max(0, activeMutationCountRef.current - 1);
          setIsSyncingInline(false);
        }
      }

      setDetailModalState((prev) =>
        prev
          ? {
              ...prev,
              planDate: nextPlanDate,
            }
          : null
      );
      if (payload.billNumber !== undefined) {
        onSalesOrderBillNumberSynced?.(order.orderNumber, payload.billNumber.trim());
      }
      onShowToast?.(
        'success',
        'บันทึกการแก้ไขออเดอร์สำเร็จ',
        `อัปเดตข้อมูลออเดอร์ ${order.orderNumber} ลง Google Sheets เรียบร้อยแล้ว`
      );
      return true;
    },
    [
      detailModalState?.planDate,
      mcInboxOrdersAllDates,
      selectedPlanDate,
      pendingRows,
      canUseSheets,
      localCarryoverRows,
      localCarryoverStorageKey,
      sheetAllRows,
      spreadsheetId,
      activeSheetTabName,
      loadFromGoogleSheets,
      onSalesOrderBillNumberSynced,
      onShowToast,
    ]
  );

  // Quick-save bill number (หมายเลขบิล) from DeliveryPlanOrderDetailModal for Sales / Piggyback orders
  const handleSaveDeliveryOrderBillNumber = useCallback(
    async (order: OnlineGroupedOrder, rawBillNumber: string): Promise<boolean> => {
      const cleanBill = String(rawBillNumber || '').trim();
      const targetOrderNorm = String(order.orderNumber || '').trim().toUpperCase();
      if (!targetOrderNorm) return false;
      const nowStr = new Date().toLocaleString('th-TH');

      const applyBillUpdate = (row: OnlineOrderRawRow): OnlineOrderRawRow => {
        if (String(row.orderNumber || '').trim().toUpperCase() !== targetOrderNorm) return row;
        if (String(row.billNumber || '').trim() === cleanBill) return row;
        return {
          ...row,
          billNumber: cleanBill,
          updatedAt: nowStr,
        };
      };

      setPendingRows((prev) => prev.map(applyBillUpdate));

      if (!canUseSheets || !spreadsheetId) {
        const nextLocal = localCarryoverRows.map(applyBillUpdate);
        setLocalCarryoverRows(nextLocal);
        saveLocalCarryoverRows(nextLocal, localCarryoverStorageKey);
        onSalesOrderBillNumberSynced?.(order.orderNumber, cleanBill);
        onShowToast?.(
          'success',
          'บันทึกหมายเลขบิลเรียบร้อย',
          cleanBill
            ? `ออเดอร์ #${order.orderNumber} → บิล ${cleanBill}`
            : `ล้างหมายเลขบิลของออเดอร์ #${order.orderNumber} แล้ว`
        );
        return true;
      }

      const mutatedRows: OnlineOrderRawRow[] = [];
      const nextSheetRows = sheetAllRows.map((r) => {
        const updated = applyBillUpdate(r);
        if (updated !== r) mutatedRows.push(updated);
        return updated;
      });

      if (mutatedRows.length > 0) {
        setSheetAllRows(nextSheetRows);
        setIsSyncingInline(true);
        activeMutationCountRef.current += 1;
        mutationEpochRef.current += 1;
        try {
          await updateOnlinePlanRowsInSheet(spreadsheetId, mutatedRows, activeSheetTabName);
          await loadFromGoogleSheets(true, 'plan_only', { bypassMutationGuard: true });
        } catch (err: any) {
          onShowToast?.(
            'error',
            'บันทึกหมายเลขบิลลง Sheets ไม่สำเร็จ',
            err?.message || 'กรุณาลองใหม่อีกครั้ง'
          );
          await loadFromGoogleSheets(true, 'plan_only', { bypassMutationGuard: true });
          return false;
        } finally {
          activeMutationCountRef.current = Math.max(0, activeMutationCountRef.current - 1);
          setIsSyncingInline(false);
        }
      }

      onSalesOrderBillNumberSynced?.(order.orderNumber, cleanBill);
      onShowToast?.(
        'success',
        'บันทึกหมายเลขบิลเรียบร้อย',
        cleanBill
          ? `บันทึกบิล ${cleanBill} สำหรับออเดอร์ #${order.orderNumber} ลงฐานข้อมูลแล้ว`
          : `ล้างหมายเลขบิลของออเดอร์ #${order.orderNumber} แล้ว`
      );
      return true;
    },
    [
      canUseSheets,
      spreadsheetId,
      localCarryoverRows,
      localCarryoverStorageKey,
      sheetAllRows,
      activeSheetTabName,
      loadFromGoogleSheets,
      onSalesOrderBillNumberSynced,
      onShowToast,
    ]
  );

  // Split a large Sales Delivery Plan order (> 550 packs) into 2, 3, or N separate truck orders
  const handleConfirmSplitSalesOrder = useCallback(
    async (
      splitRows: OnlineOrderRawRow[],
      summary: {
        originalOrderNumber: string;
        truckCount: number;
        partOrderNumbers: string[];
        totalPacks: number;
      }
    ) => {
      if (!splitRows.length) return;
      const origNorm = String(summary.originalOrderNumber || '').trim().toUpperCase();
      const nowStr = new Date().toLocaleString('th-TH');
      const stampedRows = splitRows.map((r) => ({
        ...r,
        planDate: r.planDate || selectedPlanDate,
        updatedAt: nowStr,
      }));

      setIsSplittingOrder(true);
      try {
        setOrderTripOverrides((prev) => {
          const next = { ...prev };
          for (const k of Object.keys(next)) {
            if (k.toUpperCase() === origNorm || k.toUpperCase().startsWith(`${origNorm}::`)) {
              delete next[k];
            }
          }
          return next;
        });

        setPendingRows((prev) =>
          prev.filter((r) => String(r.orderNumber || '').trim().toUpperCase() !== origNorm)
        );

        if (!canUseSheets || !spreadsheetId) {
          const nextLocal = [
            ...localCarryoverRows.filter(
              (r) => String(r.orderNumber || '').trim().toUpperCase() !== origNorm
            ),
            ...stampedRows,
          ];
          setLocalCarryoverRows(nextLocal);
          saveLocalCarryoverRows(nextLocal, localCarryoverStorageKey);
          setSplitTargetOrder(null);
          setViewMode('unassigned');
          onSalesOrdersMutated?.();
          onShowToast?.(
            'success',
            `แตกออเดอร์ #${summary.originalOrderNumber} เป็น ${summary.truckCount} คันแล้ว`,
            `สร้างออเดอร์ย่อย ${summary.partOrderNumbers.join(', ')} (${summary.totalPacks.toLocaleString()} แพค) เรียบร้อยแล้ว`
          );
          return;
        }

        setSheetAllRows((prev) => [
          ...prev.filter(
            (r) =>
              !(
                String(r.orderNumber || '').trim().toUpperCase() === origNorm &&
                (!r.planDate || r.planDate === selectedPlanDate)
              )
          ),
          ...stampedRows,
        ]);

        activeMutationCountRef.current += 1;
        mutationEpochRef.current += 1;
        try {
          await splitSalesOrderInDeliveryPlanSheet(
            spreadsheetId,
            summary.originalOrderNumber,
            stampedRows,
            {
              planDate: selectedPlanDate,
              tabName: activeSheetTabName,
            }
          );
          await loadFromGoogleSheets(true, 'plan_only', { bypassMutationGuard: true });
          setSplitTargetOrder(null);
          setViewMode('unassigned');
          onSalesOrdersMutated?.();
          onShowToast?.(
            'success',
            `แตกออเดอร์ #${summary.originalOrderNumber} เป็น ${summary.truckCount} คันเรียบร้อย`,
            `บันทึกออเดอร์ย่อย ${summary.partOrderNumbers.join(', ')} ลงแผนจัดส่งงานเซลล์แล้ว สามารถจัดลงรถแต่ละคันหรือคนละรอบได้ทันที`
          );
        } catch (err: any) {
          onShowToast?.(
            'error',
            'แตกออเดอร์ไม่สำเร็จ',
            err?.message || 'ไม่สามารถบันทึกข้อมูลลง Google Sheets ได้ กรุณาลองใหม่อีกครั้ง'
          );
          await loadFromGoogleSheets(true, 'plan_only', { bypassMutationGuard: true });
        } finally {
          activeMutationCountRef.current = Math.max(0, activeMutationCountRef.current - 1);
        }
      } finally {
        setIsSplittingOrder(false);
      }
    },
    [
      selectedPlanDate,
      canUseSheets,
      spreadsheetId,
      activeSheetTabName,
      localCarryoverRows,
      localCarryoverStorageKey,
      loadFromGoogleSheets,
      onSalesOrdersMutated,
      onShowToast,
    ]
  );

  // Open custom note editor modal for an order
  const openNoteEditorModal = useCallback((ord: OnlineGroupedOrder) => {
    const initialNote = cleanSellerNoteForDisplay(
      ord.carryoverMeta?.cleanSellerNote ?? ord.sellerNote
    );
    setNoteEditorModalState({ order: ord, draft: initialNote });
  }, []);

  // Save custom note for an order into pendingRows / localStorage / Google Sheets & live print preview
  const handleSaveOrderCustomNote = async () => {
    if (!noteEditorModalState || isSavingCustomNote) return;
    const { order, draft } = noteEditorModalState;
    const cleanDraft = draft.replace(/\r?\n+/g, ' ').replace(/\s{2,}/g, ' ').trim();
    const matchOrderRow = createOrdersRowMatcher([order]);

    const applyCustomNoteToRow = (r: OnlineOrderRawRow): OnlineOrderRawRow => ({
      ...r,
      sellerNote: replaceManualSellerNote(r.sellerNote, cleanDraft),
    });

    if (pendingRows.length > 0) {
      setPendingRows((prev) =>
        prev.map((r) => (matchOrderRow(r) ? applyCustomNoteToRow(r) : r))
      );
    }

    // Keep open Dispatch Sheet Preview (Modal 3) synchronized immediately
    setPrintSheet((prev) => {
      if (!prev) return prev;
      let changed = false;
      const nextOrders = prev.orders.map((o) => {
        if (o.orderGroupKey !== order.orderGroupKey) return o;
        changed = true;
        const nextSellerNote = replaceManualSellerNote(o.sellerNote, cleanDraft);
        return {
          ...o,
          sellerNote: nextSellerNote,
          carryoverMeta: parseCarryoverMeta(nextSellerNote, o.deliveryStatus),
          noteFlags: extractOrderNoteFlags(o.buyerNote, nextSellerNote),
        };
      });
      return changed ? { ...prev, orders: nextOrders } : prev;
    });

    const isOrderInMcInbox = isPendingMcInboxRow(order);
    const matchedMcEntry = isOrderInMcInbox
      ? mcInboxOrdersAllDates.find((e) => e.order.orderGroupKey === order.orderGroupKey)
      : undefined;
    const targetPlanDate = matchedMcEntry?.planDate || selectedPlanDate;

    if (!canUseSheets) {
      const nextLocal = localCarryoverRows.map((r) =>
        r.planDate === targetPlanDate && matchOrderRow(r) ? applyCustomNoteToRow(r) : r
      );
      setLocalCarryoverRows(nextLocal);
      saveLocalCarryoverRows(nextLocal, localCarryoverStorageKey);
      setNoteEditorModalState(null);
      onShowToast?.(
        'success',
        cleanDraft ? 'บันทึกหมายเหตุแล้ว' : 'ล้างหมายเหตุเพิ่มเติมแล้ว',
        `ออเดอร์ ${order.orderNumber}${cleanDraft ? `: ${cleanDraft}` : ''}`
      );
      return;
    }

    const affectedSavedRows = (
      isOrderInMcInbox
        ? sheetAllRows.filter((r) => r.planDate === targetPlanDate)
        : savedRowsForSelectedDate
    )
      .filter(matchOrderRow)
      .map(applyCustomNoteToRow);

    if (affectedSavedRows.length > 0 && spreadsheetId) {
      setSheetAllRows((prev) =>
        prev.map((r) =>
          r.planDate === targetPlanDate && matchOrderRow(r) ? applyCustomNoteToRow(r) : r
        )
      );
      setIsSavingCustomNote(true);
      setIsSyncingInline(true);
      activeMutationCountRef.current += 1;
      mutationEpochRef.current += 1;
      try {
        await updateOnlinePlanRowsInSheet(spreadsheetId, affectedSavedRows, activeSheetTabName);
        await loadFromGoogleSheets(true, 'plan_only', { bypassMutationGuard: true });
      } catch (err: any) {
        onShowToast?.(
          'error',
          'บันทึกหมายเหตุลง Sheets ไม่สำเร็จ',
          err?.message || 'กรุณาลองใหม่อีกครั้ง'
        );
        await loadFromGoogleSheets(true, 'plan_only', { bypassMutationGuard: true });
        return;
      } finally {
        activeMutationCountRef.current = Math.max(0, activeMutationCountRef.current - 1);
        setIsSavingCustomNote(false);
        setIsSyncingInline(false);
      }
    }

    setNoteEditorModalState(null);
    onShowToast?.(
      'success',
      cleanDraft ? 'บันทึกหมายเหตุแล้ว' : 'ล้างหมายเหตุเพิ่มเติมแล้ว',
      `ออเดอร์ ${order.orderNumber}${cleanDraft ? `: ${cleanDraft}` : ''}`
    );
  };

  // Send 1 or more orders (or an entire unassigned/overflow trip) into Backlog (deferred)
  const handleDeferOrdersToBacklog = async (
    orders: OnlineGroupedOrder[],
    contextLabel?: string,
    reason?: string
  ) => {
    const eligible = orders.filter(
      (o) => o.deliveryStatus !== 'completed' && o.deliveryStatus !== 'cancelled'
    );
    if (eligible.length === 0) return;
    const matchOrderRow = createOrdersRowMatcher(eligible);

    const canDeferRow = (r: OnlineOrderRawRow) =>
      r.deliveryStatus !== 'completed' && r.deliveryStatus !== 'cancelled';

    const applyDeferToRow = (r: OnlineOrderRawRow): OnlineOrderRawRow => ({
      ...r,
      deliveryStatus: 'deferred' as OnlineDeliveryStatus,
      assignedRoute: '',
      assignedDriver: '',
      sellerNote: reason ? stampDeferredReasonSellerNote(r.sellerNote, reason) : r.sellerNote,
    });

    // Remove manual trip overrides for deferred orders
    setOrderTripOverrides((prev) => {
      const next = { ...prev };
      for (const ord of eligible) {
        delete next[ord.orderGroupKey];
      }
      return next;
    });

    // Update staged upload rows if present
    if (pendingRows.length > 0) {
      setPendingRows((prev) =>
        prev.map((r) => (matchOrderRow(r) && canDeferRow(r) ? applyDeferToRow(r) : r))
      );
    }

    // Update local carryover rows if Sheets is not connected
    if (!canUseSheets) {
      const nextLocal = localCarryoverRows.map((r) =>
        r.planDate === selectedPlanDate && matchOrderRow(r) && canDeferRow(r)
          ? applyDeferToRow(r)
          : r
      );
      setLocalCarryoverRows(nextLocal);
      saveLocalCarryoverRows(nextLocal, localCarryoverStorageKey);
      onShowToast?.(
        'info',
        'ส่งเข้างานค้างเรียบร้อย',
        `${contextLabel || `${eligible.length} ออเดอร์`} ถูกย้ายไปแท็บ "งานค้าง / เลื่อนส่ง" เพื่อรอยกยอดไปวันถัดไปแล้ว`
      );
      return;
    }

    // Update saved Google Sheets rows belonging to these orders on selectedPlanDate
    const affectedSavedRows = savedRowsForSelectedDate
      .filter((r) => matchOrderRow(r) && canDeferRow(r))
      .map(applyDeferToRow);

    if (affectedSavedRows.length > 0 && spreadsheetId) {
      setSheetAllRows((prev) =>
        prev.map((r) =>
          r.planDate === selectedPlanDate && matchOrderRow(r) && canDeferRow(r)
            ? applyDeferToRow(r)
            : r
        )
      );
      setIsSyncingInline(true);
      activeMutationCountRef.current += 1;
      mutationEpochRef.current += 1;
      try {
        await updateOnlinePlanRowsInSheet(spreadsheetId, affectedSavedRows, activeSheetTabName);
        await loadFromGoogleSheets(true, 'plan_only', { bypassMutationGuard: true });
      } catch (err: any) {
        onShowToast?.('error', 'อัปเดตงานค้างลง Sheets ไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
        await loadFromGoogleSheets(true, 'plan_only', { bypassMutationGuard: true });
        return;
      } finally {
        activeMutationCountRef.current = Math.max(0, activeMutationCountRef.current - 1);
        setIsSyncingInline(false);
      }
    }

    onShowToast?.(
      'success',
      'ส่งเข้างานค้างเรียบร้อย',
      `${contextLabel || `${eligible.length} ออเดอร์`} ถูกย้ายไปแท็บ "งานค้าง / เลื่อนส่ง" แล้ว`
    );
  };

  // Pull deferred order(s) back into today's active delivery routing
  const handleRestoreOrdersFromBacklog = async (orders: OnlineGroupedOrder[]) => {
    if (orders.length === 0) return;
    const matchOrderRow = createOrdersRowMatcher(orders);

    const applyRestoreFromBacklog = (r: OnlineOrderRawRow): OnlineOrderRawRow => ({
      ...r,
      deliveryStatus: 'pending' as OnlineDeliveryStatus,
      // Ensure Piggyback Sales orders retain [ดึงเข้าแผนแล้ว] tag so they never bounce back to งานพ่วง
      sellerNote: isPiggybackSalesRow(r) ? stampMcPulledTag(r.sellerNote) : r.sellerNote,
    });

    if (pendingRows.length > 0) {
      setPendingRows((prev) =>
        prev.map((r) =>
          r.deliveryStatus === 'deferred' && matchOrderRow(r) ? applyRestoreFromBacklog(r) : r
        )
      );
    }

    if (!canUseSheets) {
      const nextLocal = localCarryoverRows.map((r) =>
        r.planDate === selectedPlanDate && r.deliveryStatus === 'deferred' && matchOrderRow(r)
          ? applyRestoreFromBacklog(r)
          : r
      );
      setLocalCarryoverRows(nextLocal);
      saveLocalCarryoverRows(nextLocal, localCarryoverStorageKey);
      onShowToast?.(
        'info',
        'ดึงกลับเข้าแผนวันนี้แล้ว',
        `คืน ${orders.length} ออเดอร์กลับเข้าคิวจัดรถวันที่ ${formatThaiShortDate(selectedPlanDate)}`
      );
      return;
    }

    const affectedSavedRows = savedRowsForSelectedDate
      .filter((r) => r.deliveryStatus === 'deferred' && matchOrderRow(r))
      .map(applyRestoreFromBacklog);

    if (affectedSavedRows.length > 0 && spreadsheetId) {
      setSheetAllRows((prev) =>
        prev.map((r) =>
          r.planDate === selectedPlanDate && r.deliveryStatus === 'deferred' && matchOrderRow(r)
            ? applyRestoreFromBacklog(r)
            : r
        )
      );
      setIsSyncingInline(true);
      activeMutationCountRef.current += 1;
      mutationEpochRef.current += 1;
      try {
        await updateOnlinePlanRowsInSheet(spreadsheetId, affectedSavedRows, activeSheetTabName);
        await loadFromGoogleSheets(true, 'plan_only', { bypassMutationGuard: true });
      } catch (err: any) {
        onShowToast?.('error', 'ดึงกลับไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
        await loadFromGoogleSheets(true, 'plan_only', { bypassMutationGuard: true });
        return;
      } finally {
        activeMutationCountRef.current = Math.max(0, activeMutationCountRef.current - 1);
        setIsSyncingInline(false);
      }
    }

    onShowToast?.(
      'success',
      'ดึงกลับเข้าแผนวันนี้แล้ว',
      `คืน ${orders.length} ออเดอร์กลับเข้าคิวจัดรถวันที่ ${formatThaiShortDate(selectedPlanDate)}`
    );
  };

  // Pull Piggyback Sales inbox order(s) (Motocycle + Preorder) into today's "รอจัดแผน" staging queue
  const handlePullMcOrdersToPlan = async (orders: OnlineGroupedOrder[]) => {
    if (orders.length === 0) return;

    const targetGroupKeys = new Set<string>();
    const targetOrderNums = new Set<string>();
    for (const ord of orders) {
      const gk = ord.orderGroupKey || buildOrderGroupKey(ord.orderNumber, ord.recipientName, ord.postalCode);
      if (gk) targetGroupKeys.add(gk);
      const normNum = String(ord.orderNumber || '').trim().toUpperCase();
      if (normNum) targetOrderNums.add(normNum);
    }
    if (targetGroupKeys.size === 0) return;

    const matchesTargetRow = (row: OnlineOrderRawRow): boolean => {
      const gk = row.orderGroupKey || buildOrderGroupKey(row.orderNumber, row.recipientName, row.postalCode);
      return Boolean(gk && targetGroupKeys.has(gk));
    };

    const totalPacks = orders.reduce((s, o) => s + o.totalPacks, 0);
    const applyRowPull = (row: OnlineOrderRawRow): OnlineOrderRawRow => {
      if (!isPendingMcInboxRow(row)) return row;
      if (!matchesTargetRow(row)) return row;
      return {
        ...row,
        planDate: selectedPlanDate,
        deliveryStatus: 'unassigned' as OnlineDeliveryStatus,
        assignedRoute: '',
        assignedDriver: '',
        sellerNote: stampMcPulledTag(row.sellerNote),
        updatedAt: new Date().toLocaleString('th-TH'),
      };
    };

    const pulledKeys = new Set(orders.map((o) => o.orderGroupKey));

    // Virtual Preorder rows that have not been written to OnlineDeliveryPlan yet
    const newVirtualRowsToInsert: OnlineOrderRawRow[] = [];
    for (const normNum of targetOrderNums) {
      const vRows = virtualPreorderInboxRowsByOrderNum.get(normNum);
      if (vRows && vRows.length > 0) {
        vRows.forEach((row) => {
          newVirtualRowsToInsert.push({
            ...row,
            planDate: selectedPlanDate,
            deliveryStatus: 'unassigned' as OnlineDeliveryStatus,
            assignedRoute: '',
            assignedDriver: '',
            sellerNote: stampMcPulledTag(row.sellerNote),
            updatedAt: new Date().toLocaleString('th-TH'),
          });
        });
      }
    }

    if (!canUseSheets) {
      const nextLocal = [...localCarryoverRows.map(applyRowPull), ...newVirtualRowsToInsert];
      setLocalCarryoverRows(nextLocal);
      saveLocalCarryoverRows(nextLocal, localCarryoverStorageKey);
      setSelectedMcOrderKeys((prev) => {
        const next = new Set(prev);
        pulledKeys.forEach((k) => next.delete(k));
        return next;
      });
      setMcRouteOverrides((prev) => {
        const next = { ...prev };
        pulledKeys.forEach((k) => delete next[k]);
        return next;
      });
      onShowToast?.(
        'success',
        'ดึงเข้า "รอจัดแผน" เรียบร้อย',
        `นำงานพ่วง ${orders.length} ออเดอร์ (${totalPacks.toLocaleString()} แพค) เข้าคิว "รอจัดแผน" วันที่ ${formatThaiShortDate(selectedPlanDate)}`
      );
      return;
    }

    const affectedRows = sheetAllRows
      .filter((r) => isPendingMcInboxRow(r) && matchesTargetRow(r))
      .map(applyRowPull);

    if (affectedRows.length === 0 && newVirtualRowsToInsert.length === 0) return;

    setSheetAllRows((prev) => [...prev.map(applyRowPull), ...newVirtualRowsToInsert]);
    setIsPullingMcOrders(true);
    activeMutationCountRef.current += 1;
    mutationEpochRef.current += 1;
    try {
      if (spreadsheetId) {
        if (affectedRows.length > 0) {
          await updateOnlinePlanRowsInSheet(spreadsheetId, affectedRows, activeSheetTabName);
        }
        if (newVirtualRowsToInsert.length > 0) {
          await saveOnlineDeliveryPlanBatchToSheet(
            spreadsheetId,
            selectedPlanDate,
            newVirtualRowsToInsert,
            {},
            {},
            { skipMasked: false, skipNonWater: false, sheetTabName: activeSheetTabName }
          );
        }
        await loadFromGoogleSheets(true, 'plan_only', { bypassMutationGuard: true });
      }
      setSelectedMcOrderKeys((prev) => {
        const next = new Set(prev);
        pulledKeys.forEach((k) => next.delete(k));
        return next;
      });
      setMcRouteOverrides((prev) => {
        const next = { ...prev };
        pulledKeys.forEach((k) => delete next[k]);
        return next;
      });
      onShowToast?.(
        'success',
        'ดึงเข้า "รอจัดแผน" เรียบร้อย',
        `นำงานพ่วง ${orders.length} ออเดอร์ (${totalPacks.toLocaleString()} แพค) เข้าคิว "รอจัดแผน" วันที่ ${formatThaiShortDate(selectedPlanDate)} แล้ว`
      );
    } catch (err: any) {
      onShowToast?.(
        'error',
        'ดึงเข้า "รอจัดแผน" ไม่สำเร็จ',
        err?.message || 'กรุณาลองใหม่อีกครั้ง'
      );
      await loadFromGoogleSheets(true, 'plan_only', { bypassMutationGuard: true });
    } finally {
      activeMutationCountRef.current = Math.max(0, activeMutationCountRef.current - 1);
      setIsPullingMcOrders(false);
    }
  };

  // Return a pulled (not yet delivered/completed) Piggyback Sales order back to the "งานพ่วง" queue tab
  const handleReturnMcOrderToInbox = async (order: OnlineGroupedOrder) => {
    if (order.deliveryStatus === 'completed' || order.deliveryStatus === 'cancelled') return;
    const targetGroupKey =
      order.orderGroupKey || buildOrderGroupKey(order.orderNumber, order.recipientName, order.postalCode);
    if (!targetGroupKey) return;

    const isEligibleReturnRow = (row: OnlineOrderRawRow): boolean => {
      if (row.planDate !== selectedPlanDate) return false;
      if (row.deliveryStatus === 'completed' || row.deliveryStatus === 'cancelled') return false;
      const gk = row.orderGroupKey || buildOrderGroupKey(row.orderNumber, row.recipientName, row.postalCode);
      return gk === targetGroupKey;
    };

    const applyReturn = (row: OnlineOrderRawRow): OnlineOrderRawRow => {
      if (!isEligibleReturnRow(row)) return row;
      return {
        ...row,
        deliveryStatus: 'mc_inbox' as OnlineDeliveryStatus,
        assignedRoute: '',
        assignedDriver: '',
        sellerNote: stripMcPulledTag(row.sellerNote),
        updatedAt: new Date().toLocaleString('th-TH'),
      };
    };

    setOrderTripOverrides((prev) => {
      if (!prev[order.orderGroupKey]) return prev;
      const next = { ...prev };
      delete next[order.orderGroupKey];
      return next;
    });

    if (!canUseSheets) {
      const nextLocal = localCarryoverRows.map(applyReturn);
      setLocalCarryoverRows(nextLocal);
      saveLocalCarryoverRows(nextLocal, localCarryoverStorageKey);
      onSalesOrderStatusSynced?.(order.orderNumber, 'pending');
      onShowToast?.(
        'info',
        'ส่งกลับแถบงานพ่วงแล้ว',
        `ย้ายออเดอร์ ${order.orderNumber} กลับไปพักในแถบงานพ่วง`
      );
      return;
    }

    const affectedRows = savedRowsForSelectedDate
      .filter(isEligibleReturnRow)
      .map(applyReturn);

    if (affectedRows.length === 0) return;

    setSheetAllRows((prev) => prev.map(applyReturn));
    setIsPullingMcOrders(true);
    activeMutationCountRef.current += 1;
    mutationEpochRef.current += 1;
    try {
      if (spreadsheetId) {
        await updateOnlinePlanRowsInSheet(spreadsheetId, affectedRows, activeSheetTabName);
        await loadFromGoogleSheets(true, 'plan_only', { bypassMutationGuard: true });
      }
      onSalesOrderStatusSynced?.(order.orderNumber, 'pending');
      onShowToast?.(
        'info',
        'ส่งกลับแถบงานพ่วงแล้ว',
        `ย้ายออเดอร์ ${order.orderNumber} กลับไปพักในแถบงานพ่วงเรียบร้อย`
      );
    } catch (err: any) {
      onShowToast?.(
        'error',
        'ส่งกลับไม่สำเร็จ',
        err?.message || 'กรุณาลองใหม่อีกครั้ง'
      );
      await loadFromGoogleSheets(true, 'plan_only', { bypassMutationGuard: true });
    } finally {
      activeMutationCountRef.current = Math.max(0, activeMutationCountRef.current - 1);
      setIsPullingMcOrders(false);
    }
  };

  // Match staged BigSeller ("รอจัดแผน") orders into today's truck routes (All / By Zone / Multi-Select)
  const handleMatchUnassignedOrdersToTrucks = async (
    orders: OnlineGroupedOrder[],
    options?: { overrideTargetRoute?: string; overrideVehicleId?: string; label?: string }
  ) => {
    if (orders.length === 0) return;

    // Non-blocking warning: in Sales Delivery Plan, notify when an order exceeds 550 packs (supports 10-wheeler / trailer without forced splitting)
    if (isSalesPlanMode) {
      const over550Orders = orders.filter(
        (ord) => ord.totalPacks > SALES_TRUCK_SPLIT_THRESHOLD_PACKS
      );
      if (over550Orders.length > 0) {
        const firstOver = over550Orders[0];
        const recommendedTrucks = Math.ceil(
          firstOver.totalPacks / SALES_TRUCK_SPLIT_THRESHOLD_PACKS
        );
        onShowToast?.(
          'info',
          `แจ้งเตือนยอดเกิน ${SALES_TRUCK_SPLIT_THRESHOLD_PACKS} แพค (จัดลงรถได้ปกติ)`,
          over550Orders.length === 1
            ? `ออเดอร์ #${firstOver.orderNumber} มียอด ${firstOver.totalPacks.toLocaleString()} แพค (เกิน ${SALES_TRUCK_SPLIT_THRESHOLD_PACKS} แพค) — จัดลงรถได้ปกติหากเป็นรถสิบล้อ/เทรลเลอร์ หรือกด "แตกรถ" เพื่อแบ่ง ${recommendedTrucks} คัน`
            : `พบออเดอร์เกิน ${SALES_TRUCK_SPLIT_THRESHOLD_PACKS} แพค จำนวน ${over550Orders.length} รายการ (${over550Orders
                .slice(0, 3)
                .map((o) => `#${o.orderNumber}`)
                .join(', ')}${over550Orders.length > 3 ? '...' : ''}) — จัดลงรถได้ปกติหากเป็นรถใหญ่ (สิบล้อ/เทรลเลอร์)`
        );
      }
    }

    const overrideTarget = (options?.overrideTargetRoute || '').trim();
    const overrideVehicleId = (options?.overrideVehicleId || '').trim();
    const selectedVehicle = overrideVehicleId
      ? fleetVehicles.find((v) => v.id === overrideVehicleId)
      : undefined;

    const targetTripByOverride = overrideTarget
      ? plannedTrips.find((t) => t.tripId === overrideTarget)
      : undefined;

    const normalizeZoneStr = (s: string) =>
      String(s || '')
        .trim()
        .toLowerCase()
        .replace(/\s+/g, ' ');

    // Resolve target trip when dispatcher explicitly selected a FleetVehicle or Sales Round
    let resolvedVehicleTripId = '';
    const resolvedSalesTargetRound = isSalesPlanMode
      ? resolveSalesDeliveryRound(overrideTarget)
      : null;

    if (isSalesPlanMode) {
      if (selectedVehicle) {
        resolvedVehicleTripId =
          resolvedSalesTargetRound || suggestSalesRoundForOrder(orders[0]);
      }
    } else if (selectedVehicle) {
      const primaryZone = getZoneForPostal(orders[0].postalCode);
      const normPrimaryZone = normalizeZoneStr(primaryZone);
      const existingSameZoneTrip = plannedTrips.find(
        (t) => t.vehicleId === selectedVehicle.id && normalizeZoneStr(t.baseZone) === normPrimaryZone
      );
      const existingAnyTrip =
        existingSameZoneTrip || plannedTrips.find((t) => t.vehicleId === selectedVehicle.id);

      if (existingAnyTrip) {
        resolvedVehicleTripId = existingAnyTrip.tripId;
      } else {
        const existingTripIds = new Set(plannedTrips.map((t) => t.tripId));
        let idx = 1;
        while (
          existingTripIds.has(`${primaryZone} · คันที่ ${idx}`) ||
          (tripVehicleOverrides[`${primaryZone} · คันที่ ${idx}`] &&
            tripVehicleOverrides[`${primaryZone} · คันที่ ${idx}`] !== selectedVehicle.id)
        ) {
          idx++;
        }
        resolvedVehicleTripId = `${primaryZone} · คันที่ ${idx}`;
      }
    }

    const assignByGroupKey = new Map<
      string,
      { route: string; driver: string; nextStatus: OnlineDeliveryStatus; tripOverride?: string }
    >();
    let effectiveMatchedOrders: OnlineGroupedOrder[] = orders;
    let skippedFullCount = 0;

    if (isSalesPlanMode) {
      // Strictly enforce 1 order per 1 trip per vehicle in each round, while allowing unlimited cross-round vehicle reuse
      const occupiedByRound = new Map<SalesDeliveryRoundName, Set<string>>();
      for (const r of SALES_DELIVERY_ROUNDS) {
        occupiedByRound.set(r, new Set(salesOccupiedVehicleIdsByRound.get(r)?.keys() || []));
      }

      const matchedSalesOrders: OnlineGroupedOrder[] = [];
      const skippedSalesOrders: OnlineGroupedOrder[] = [];

      for (const ord of orders) {
        const gk =
          ord.orderGroupKey || buildOrderGroupKey(ord.orderNumber, ord.recipientName, ord.postalCode);
        if (!gk) continue;

        const chosenRound: SalesDeliveryRoundName =
          resolvedSalesTargetRound || suggestSalesRoundForOrder(ord);
        const occSet = occupiedByRound.get(chosenRound) || new Set<string>();

        let chosenVeh: FleetVehicle | undefined;
        if (selectedVehicle && !occSet.has(selectedVehicle.id)) {
          chosenVeh = selectedVehicle;
        } else if (selectedVehicle && orders.length === 1) {
          onShowToast?.(
            'error',
            'รถคันนี้มีงานแล้วในรอบนี้',
            `${selectedVehicle.plateNumber} ถูกใช้งานครบ 1/1 ออเดอร์แล้วใน ${chosenRound} กรุณาเลือกรถว่างคันอื่น`
          );
          return;
        } else {
          chosenVeh = availableSalesVehiclesToday.find((v) => !occSet.has(v.id));
        }

        if (!chosenVeh) {
          skippedSalesOrders.push(ord);
          continue;
        }

        occSet.add(chosenVeh.id);
        occupiedByRound.set(chosenRound, occSet);
        const slotTripId = buildSalesSlotTripId(chosenRound, chosenVeh.id);

        assignByGroupKey.set(gk, {
          route: chosenRound,
          driver: chosenVeh.driverName || chosenVeh.plateNumber || '',
          nextStatus: ord.carryoverMeta.isCarryover ? 'carryover' : 'pending',
          tripOverride: slotTripId,
        });
        matchedSalesOrders.push(ord);
      }

      if (matchedSalesOrders.length === 0) {
        onShowToast?.(
          'error',
          availableSalesVehiclesToday.length === 0
            ? 'ยังไม่ได้เลือกรถที่เข้าวิ่งงานวันนี้'
            : 'รถในรอบเป้าหมายเต็มครบทุกคันแล้ว',
          availableSalesVehiclesToday.length === 0
            ? 'กรุณากดตั้งค่ารถเข้าวิ่งงานประจำวันก่อนจัดออเดอร์ลงเที่ยว'
            : 'จำกัด 1 ออเดอร์ต่อ 1 เที่ยวในแต่ละรอบ กรุณาย้ายไปรอบอื่นหรือเพิ่มรถที่เข้าวิ่งวันนี้'
        );
        return;
      }

      effectiveMatchedOrders = matchedSalesOrders;
      skippedFullCount = skippedSalesOrders.length;
    } else {
      // Simulate combined auto-plan so newly matched online orders respect live stop/pack limits of today's trucks
      const nextOverridesForSim: Record<string, string> = { ...orderTripOverrides };
      const nextTripVehicleOverridesForSim: Record<string, string> = { ...tripVehicleOverrides };

      if (selectedVehicle && resolvedVehicleTripId) {
        nextTripVehicleOverridesForSim[resolvedVehicleTripId] = selectedVehicle.id;
        for (const ord of orders) {
          nextOverridesForSim[ord.orderGroupKey] = resolvedVehicleTripId;
        }
      } else if (overrideTarget && targetTripByOverride) {
        for (const ord of orders) {
          nextOverridesForSim[ord.orderGroupKey] = targetTripByOverride.tripId;
        }
      }

      const simulatedTrips = autoPlanOnlineTruckTrips({
        waterOrders: [...fullGroupedDataset.waterOrders, ...orders],
        getZoneForPostalCode: (zip) => {
          if (!selectedVehicle && overrideTarget && !targetTripByOverride) {
            const isInBatch = orders.some((o) => o.postalCode === zip);
            if (isInBatch) return overrideTarget;
          }
          return getZoneForPostal(zip);
        },
        getDriverForPostalCode: getDriverForPostal,
        fleetVehicles,
        unavailableVehicleIds: todayUnavailableVehicleIds,
        defaultMaxStops: DEFAULT_VEHICLE_MAX_STOPS,
        defaultMaxPacks: DEFAULT_VEHICLE_MAX_PACKS,
        orderTripOverrides: nextOverridesForSim,
        tripVehicleOverrides: nextTripVehicleOverridesForSim,
      });

      const simTripByOrderKey = new Map<string, PlannedTruckTrip>();
      for (const trip of simulatedTrips) {
        for (const o of trip.orders) {
          simTripByOrderKey.set(o.orderGroupKey, trip);
        }
      }

      for (const ord of orders) {
        const gk =
          ord.orderGroupKey || buildOrderGroupKey(ord.orderNumber, ord.recipientName, ord.postalCode);
        if (!gk) continue;

        const simTrip = simTripByOrderKey.get(ord.orderGroupKey);
        let resolvedRoute = '';
        let resolvedDriver = '';
        let tripOverride: string | undefined;

        if (selectedVehicle && resolvedVehicleTripId) {
          resolvedRoute = resolvedVehicleTripId;
          resolvedDriver = selectedVehicle.driverName || selectedVehicle.plateNumber || '';
          tripOverride = resolvedVehicleTripId;
        } else if (targetTripByOverride) {
          resolvedRoute = targetTripByOverride.tripId;
          resolvedDriver = targetTripByOverride.driverName || targetTripByOverride.vehiclePlate || '';
          tripOverride = targetTripByOverride.tripId;
        } else if (overrideTarget) {
          resolvedRoute =
            simTrip?.tripId ||
            (overrideTarget.includes(' · คันที่ ') ? overrideTarget : `${overrideTarget} · คันที่ 1`);
          const matchedMapping = postalMappings.find(
            (m) => m.routeName === overrideTarget && m.driverName
          );
          resolvedDriver = simTrip?.driverName || simTrip?.vehiclePlate || matchedMapping?.driverName || '';
          tripOverride = resolvedRoute;
        } else {
          const fallbackZone = getZoneForPostal(ord.postalCode);
          resolvedRoute =
            simTrip?.tripId ||
            (fallbackZone.includes(' · คันที่ ') ? fallbackZone : `${fallbackZone} · คันที่ 1`);
          resolvedDriver =
            simTrip?.driverName || simTrip?.vehiclePlate || getDriverForPostal(ord.postalCode) || '';
          tripOverride = resolvedRoute;
        }

        assignByGroupKey.set(gk, {
          route: resolvedRoute,
          driver: resolvedDriver,
          nextStatus: ord.carryoverMeta.isCarryover ? 'carryover' : 'pending',
          tripOverride,
        });
      }
    }

    const nowStr = new Date().toLocaleString('th-TH');
    const applyMatchToRow = (row: OnlineOrderRawRow): OnlineOrderRawRow => {
      if (row.planDate !== selectedPlanDate || !isUnassignedStagingRow(row)) return row;
      const gk = row.orderGroupKey || buildOrderGroupKey(row.orderNumber, row.recipientName, row.postalCode);
      const assign = gk ? assignByGroupKey.get(gk) : undefined;
      if (!assign) return row;
      return {
        ...row,
        deliveryStatus: assign.nextStatus,
        assignedRoute: assign.route,
        assignedDriver: assign.driver,
        sellerNote: isPiggybackSalesRow(row) ? stampMcPulledTag(row.sellerNote) : row.sellerNote,
        updatedAt: nowStr,
      };
    };

    const totalPacks = effectiveMatchedOrders.reduce((s, o) => s + o.totalPacks, 0);
    const remainingAfter = Math.max(
      0,
      fullGroupedDataset.unassignedOrders.length - effectiveMatchedOrders.length
    );
    const selectedVehicleDesc = selectedVehicle
      ? ` ลงรถ ${selectedVehicle.plateNumber}${
          selectedVehicle.driverName ? ` (${selectedVehicle.driverName})` : ''
        }`
      : '';
    const skippedSuffix =
      skippedFullCount > 0
        ? ` (รถในรอบเต็มแล้ว เหลือ ${skippedFullCount} ออเดอร์ในคิวรอจัดแผน)`
        : '';

    if (!isSalesPlanMode && selectedVehicle && resolvedVehicleTripId) {
      setTripVehicleOverrides((prev) => ({
        ...prev,
        [resolvedVehicleTripId]: selectedVehicle.id,
      }));
    }

    // Lock EVERY matched order to its resolved tripId immediately so it can never be re-shuffled
    setOrderTripOverrides((prev) => {
      const next = { ...prev };
      for (const ord of effectiveMatchedOrders) {
        const gk = ord.orderGroupKey || buildOrderGroupKey(ord.orderNumber, ord.recipientName, ord.postalCode);
        const assign = gk ? assignByGroupKey.get(gk) : undefined;
        if (assign?.tripOverride) {
          next[ord.orderGroupKey] = assign.tripOverride;
        }
      }
      return next;
    });

    setActiveQuickAssignSlotKey(null);

    // Virtual Sales Preorder rows (>= 400 paid main packs) not yet persisted to SalesDeliveryPlan
    const newVirtualMatchedRows: OnlineOrderRawRow[] = [];
    if (isSalesPlanMode) {
      for (const ord of effectiveMatchedOrders) {
        const normNo = String(ord.orderNumber || '').trim().toUpperCase();
        const vRows = normNo ? virtualSalesPlanRowsByOrderNum.get(normNo) : undefined;
        if (!vRows || vRows.length === 0) continue;
        const gk =
          ord.orderGroupKey || buildOrderGroupKey(ord.orderNumber, ord.recipientName, ord.postalCode);
        const assign = gk ? assignByGroupKey.get(gk) : undefined;
        if (!assign) continue;
        for (const vr of vRows) {
          newVirtualMatchedRows.push({
            ...vr,
            planDate: selectedPlanDate,
            deliveryStatus: assign.nextStatus,
            assignedRoute: assign.route,
            assignedDriver: assign.driver,
            sellerNote: isPiggybackSalesRow(vr) ? stampMcPulledTag(vr.sellerNote) : vr.sellerNote,
            sourceSheetTab: activeSheetTabName,
            updatedAt: nowStr,
          });
        }
      }
    }

    if (!canUseSheets) {
      const nextLocal = [...localCarryoverRows.map(applyMatchToRow), ...newVirtualMatchedRows];
      setLocalCarryoverRows(nextLocal);
      saveLocalCarryoverRows(nextLocal, localCarryoverStorageKey);
      if (remainingAfter === 0) setViewMode('by_truck');
      onShowToast?.(
        'success',
        'จับคู่ลงรถเรียบร้อย',
        `ย้าย ${
          skippedFullCount > 0
            ? `${effectiveMatchedOrders.length} ออเดอร์`
            : options?.label || `${effectiveMatchedOrders.length} ออเดอร์`
        } (${totalPacks.toLocaleString()} แพค)${selectedVehicleDesc} เข้าแถบ "จัดลงรถแล้ว"${skippedSuffix}`
      );
      return;
    }

    const affectedRows = sheetAllRows
      .filter((r) => {
        if (r.planDate !== selectedPlanDate || !isUnassignedStagingRow(r)) return false;
        const gk = r.orderGroupKey || buildOrderGroupKey(r.orderNumber, r.recipientName, r.postalCode);
        return Boolean(gk && assignByGroupKey.has(gk));
      })
      .map(applyMatchToRow);

    if (affectedRows.length === 0 && newVirtualMatchedRows.length === 0) return;

    setSheetAllRows((prev) => [...prev.map(applyMatchToRow), ...newVirtualMatchedRows]);
    setIsMatchingUnassigned(true);
    activeMutationCountRef.current += 1;
    mutationEpochRef.current += 1;
    try {
      if (spreadsheetId) {
        if (affectedRows.length > 0) {
          await updateOnlinePlanRowsInSheet(spreadsheetId, affectedRows, activeSheetTabName);
        }
        if (newVirtualMatchedRows.length > 0) {
          await saveOnlineDeliveryPlanBatchToSheet(
            spreadsheetId,
            selectedPlanDate,
            newVirtualMatchedRows,
            {},
            {},
            { skipMasked: false, skipNonWater: false, sheetTabName: activeSheetTabName }
          );
        }
        await loadFromGoogleSheets(true, 'plan_only', { bypassMutationGuard: true });
        onSalesOrdersMutated?.();
      }
      if (remainingAfter === 0) {
        setViewMode('by_truck');
      }
      onShowToast?.(
        'success',
        'จับคู่ลงรถและบันทึกเรียบร้อย',
        `ย้าย ${
          skippedFullCount > 0
            ? `${effectiveMatchedOrders.length} ออเดอร์`
            : options?.label || `${effectiveMatchedOrders.length} ออเดอร์`
        } (${totalPacks.toLocaleString()} แพค)${selectedVehicleDesc} เข้าแถบ "จัดลงรถแล้ว" แล้ว${skippedSuffix}`
      );
    } catch (err: any) {
      onShowToast?.(
        'error',
        'จับคู่ลงรถไม่สำเร็จ',
        err?.message || 'กรุณาลองใหม่อีกครั้ง'
      );
      await loadFromGoogleSheets(true, 'plan_only', { bypassMutationGuard: true });
    } finally {
      activeMutationCountRef.current = Math.max(0, activeMutationCountRef.current - 1);
      setIsMatchingUnassigned(false);
    }
  };

  // Bidirectional manual transfer: Online Piggyback ("งานพ่วง") -> Sales Delivery Plan ("แผนจัดส่งงานเซลล์")
  const handleTransferOrderToSalesPlan = async (
    order: OnlineGroupedOrder,
    sourcePlanDate?: string
  ) => {
    if (!order?.orderNumber || transferringOrderKey) return;
    const normNo = String(order.orderNumber || '').trim().toUpperCase();
    const targetPlanDate = sourcePlanDate || selectedPlanDate;

    const existingRows = (canUseSheets ? sheetAllRows : localCarryoverRows).filter(
      (r) => String(r.orderNumber || '').trim().toUpperCase() === normNo
    );
    const virtualRows = virtualPreorderInboxRowsByOrderNum.get(normNo) || [];
    const rowsToTransfer = existingRows.length > 0 ? existingRows : virtualRows;
    if (rowsToTransfer.length === 0) return;

    setTransferringOrderKey(order.orderGroupKey);
    activeMutationCountRef.current += 1;
    mutationEpochRef.current += 1;
    try {
      if (canUseSheets && spreadsheetId) {
        await transferOrderBetweenDeliveryPlanSheets(
          spreadsheetId,
          order.orderNumber,
          rowsToTransfer,
          'to_sales_plan',
          { targetPlanDate }
        );
        await loadFromGoogleSheets(true, 'plan_only', { bypassMutationGuard: true });
      } else {
        const nextLocalOnline = localCarryoverRows.filter(
          (r) => String(r.orderNumber || '').trim().toUpperCase() !== normNo
        );
        setLocalCarryoverRows(nextLocalOnline);
        saveLocalCarryoverRows(nextLocalOnline, localCarryoverStorageKey);
        const existingLocalSales = loadLocalCarryoverRows(LOCAL_CARRYOVER_STORAGE_KEY_SALES);
        const movedSales = rowsToTransfer.map((r) => ({
          ...r,
          planDate: targetPlanDate,
          deliveryStatus: 'unassigned' as OnlineDeliveryStatus,
          assignedRoute: '',
          assignedDriver: '',
          sourceSheetTab: SALES_DELIVERY_PLAN_TAB_NAME,
          updatedAt: new Date().toLocaleString('th-TH'),
        }));
        saveLocalCarryoverRows(
          [
            ...existingLocalSales.filter(
              (r) => String(r.orderNumber || '').trim().toUpperCase() !== normNo
            ),
            ...movedSales,
          ],
          LOCAL_CARRYOVER_STORAGE_KEY_SALES
        );
      }

      setSelectedMcOrderKeys((prev) => {
        if (!prev.has(order.orderGroupKey)) return prev;
        const next = new Set(prev);
        next.delete(order.orderGroupKey);
        return next;
      });
      onCrossTabTransferred?.();
      onShowToast?.(
        'success',
        'ย้ายเข้าแผนจัดส่งงานเซลล์แล้ว',
        `ออเดอร์ ${order.orderNumber} (${order.totalPacks.toLocaleString()} แพค) ถูกส่งไปรอจัดแผนในแท็บ "แผนจัดส่งงานเซลล์" แล้ว`
      );
    } catch (err: any) {
      onShowToast?.(
        'error',
        'ย้ายไปแผนจัดส่งงานเซลล์ไม่สำเร็จ',
        err?.message || 'กรุณาลองใหม่อีกครั้ง'
      );
    } finally {
      activeMutationCountRef.current = Math.max(0, activeMutationCountRef.current - 1);
      setTransferringOrderKey(null);
    }
  };

  // Bidirectional manual transfer: Sales Delivery Plan ("แผนจัดส่งงานเซลล์") -> Online Unassigned Staging Queue ("รอจัดงาน / รอจัดแผน")
  const handleTransferOrderToPiggyback = async (order: OnlineGroupedOrder) => {
    if (!order?.orderNumber || transferringOrderKey) return;
    if (order.deliveryStatus === 'completed' || order.deliveryStatus === 'cancelled') return;
    const normNo = String(order.orderNumber || '').trim().toUpperCase();

    const existingRows = (canUseSheets ? sheetAllRows : localCarryoverRows).filter(
      (r) => String(r.orderNumber || '').trim().toUpperCase() === normNo
    );
    const virtualRows = virtualSalesPlanRowsByOrderNum.get(normNo) || [];
    const rowsToTransfer = existingRows.length > 0 ? existingRows : virtualRows;
    if (rowsToTransfer.length === 0) return;

    const targetPlanDate =
      String(rowsToTransfer.find((r) => String(r.planDate || '').trim())?.planDate || '').trim() ||
      selectedPlanDate;

    setTransferringOrderKey(order.orderGroupKey);
    activeMutationCountRef.current += 1;
    mutationEpochRef.current += 1;
    try {
      if (canUseSheets && spreadsheetId) {
        await transferOrderBetweenDeliveryPlanSheets(
          spreadsheetId,
          order.orderNumber,
          rowsToTransfer,
          'to_online_piggyback',
          { targetPlanDate }
        );
        await loadFromGoogleSheets(true, 'plan_only', { bypassMutationGuard: true });
      } else {
        const nextLocalSales = localCarryoverRows.filter(
          (r) => String(r.orderNumber || '').trim().toUpperCase() !== normNo
        );
        setLocalCarryoverRows(nextLocalSales);
        saveLocalCarryoverRows(nextLocalSales, localCarryoverStorageKey);
        const existingLocalOnline = loadLocalCarryoverRows(LOCAL_CARRYOVER_STORAGE_KEY_ONLINE);
        const movedOnline = rowsToTransfer.map((r) => ({
          ...r,
          planDate: targetPlanDate,
          deliveryStatus: 'unassigned' as OnlineDeliveryStatus,
          assignedRoute: '',
          assignedDriver: '',
          sellerNote: stampMcPulledTag(r.sellerNote),
          sourceSheetTab: ONLINE_DELIVERY_PLAN_TAB_NAME,
          updatedAt: new Date().toLocaleString('th-TH'),
        }));
        saveLocalCarryoverRows(
          [
            ...existingLocalOnline.filter(
              (r) => String(r.orderNumber || '').trim().toUpperCase() !== normNo
            ),
            ...movedOnline,
          ],
          LOCAL_CARRYOVER_STORAGE_KEY_ONLINE
        );
      }

      setOrderTripOverrides((prev) => {
        if (!prev[order.orderGroupKey]) return prev;
        const next = { ...prev };
        delete next[order.orderGroupKey];
        return next;
      });
      onSalesOrderStatusSynced?.(order.orderNumber, 'pending');
      onCrossTabTransferred?.();
      onShowToast?.(
        'info',
        'ย้ายไปรอจัดงานแล้ว',
        `ออเดอร์ ${order.orderNumber} (${order.totalPacks.toLocaleString()} แพค) ถูกย้ายไปคิวรอจัดงาน (รอจัดแผน) ของแผนจัดส่งออนไลน์เรียบร้อย`
      );
    } catch (err: any) {
      onShowToast?.(
        'error',
        'ย้ายไปรอจัดงานไม่สำเร็จ',
        err?.message || 'กรุณาลองใหม่อีกครั้ง'
      );
    } finally {
      activeMutationCountRef.current = Math.max(0, activeMutationCountRef.current - 1);
      setTransferringOrderKey(null);
    }
  };

  // Pull prior-day unassigned BigSeller staging orders into today's staging queue OR match them directly to today's trucks
  const handlePullPriorDayUnassigned = async (
    entries: PriorDayUnassignedEntry[],
    mode: 'to_staging' | 'match_trucks'
  ) => {
    if (entries.length === 0) return;

    const targetGroupKeys = new Set<string>();
    const sourceDateByGroupKey = new Map<string, string>();
    const orderByGroupKey = new Map<string, OnlineGroupedOrder>();
    for (const e of entries) {
      const gk =
        e.order.orderGroupKey ||
        buildOrderGroupKey(e.order.orderNumber, e.order.recipientName, e.order.postalCode);
      if (!gk) continue;
      targetGroupKeys.add(gk);
      sourceDateByGroupKey.set(gk, e.planDate);
      orderByGroupKey.set(gk, e.order);
    }
    if (targetGroupKeys.size === 0) return;

    let simTripByOrderKey = new Map<string, PlannedTruckTrip>();
    if (mode === 'match_trucks') {
      const simulatedTrips = isSalesPlanMode
        ? planSalesRoundTrips({
            waterOrders: [...fullGroupedDataset.waterOrders, ...entries.map((e) => e.order)],
            fleetVehicles,
            unavailableVehicleIds: todayUnavailableVehicleIds,
            defaultMaxStops: DEFAULT_VEHICLE_MAX_STOPS,
            defaultMaxPacks: DEFAULT_VEHICLE_MAX_PACKS,
            orderTripOverrides,
            tripVehicleOverrides,
          })
        : autoPlanOnlineTruckTrips({
            waterOrders: [...fullGroupedDataset.waterOrders, ...entries.map((e) => e.order)],
            getZoneForPostalCode: getZoneForPostal,
            getDriverForPostalCode: getDriverForPostal,
            fleetVehicles,
            unavailableVehicleIds: todayUnavailableVehicleIds,
            defaultMaxStops: DEFAULT_VEHICLE_MAX_STOPS,
            defaultMaxPacks: DEFAULT_VEHICLE_MAX_PACKS,
            orderTripOverrides,
            tripVehicleOverrides,
          });
      for (const trip of simulatedTrips) {
        for (const o of trip.orders) {
          simTripByOrderKey.set(o.orderGroupKey, trip);
        }
      }
    }

    const nowStr = new Date().toLocaleString('th-TH');
    const applyPull = (row: OnlineOrderRawRow): OnlineOrderRawRow => {
      const gk = row.orderGroupKey || buildOrderGroupKey(row.orderNumber, row.recipientName, row.postalCode);
      if (!gk || !targetGroupKeys.has(gk)) return row;
      const expectedDate = sourceDateByGroupKey.get(gk);
      if (row.planDate !== expectedDate || !isUnassignedStagingRow(row)) return row;

      if (mode === 'to_staging') {
        return {
          ...row,
          planDate: selectedPlanDate,
          deliveryStatus: 'unassigned' as OnlineDeliveryStatus,
          assignedRoute: '',
          assignedDriver: '',
          updatedAt: nowStr,
        };
      }

      const ord = orderByGroupKey.get(gk);
      const simTrip = ord ? simTripByOrderKey.get(ord.orderGroupKey) : undefined;
      return {
        ...row,
        planDate: selectedPlanDate,
        deliveryStatus: 'pending' as OnlineDeliveryStatus,
        assignedRoute:
          (simTrip ? getPersistableTripRoute(simTrip) : '') ||
          (isSalesPlanMode
            ? ord
              ? suggestSalesRoundForOrder(ord)
              : SALES_DELIVERY_ROUNDS[0]
            : getZoneForPostal(row.postalCode)),
        assignedDriver:
          simTrip?.driverName || simTrip?.vehiclePlate || (isSalesPlanMode ? '' : getDriverForPostal(row.postalCode)) || '',
        sellerNote: isPiggybackSalesRow(row) ? stampMcPulledTag(row.sellerNote) : row.sellerNote,
        updatedAt: nowStr,
      };
    };

    const totalPacks = entries.reduce((s, e) => s + e.order.totalPacks, 0);

    const newVirtualPulledRows: OnlineOrderRawRow[] = [];
    if (isSalesPlanMode) {
      for (const e of entries) {
        const normNo = String(e.order.orderNumber || '').trim().toUpperCase();
        const vRows = normNo ? virtualSalesPlanRowsByOrderNum.get(normNo) : undefined;
        if (!vRows || vRows.length === 0) continue;
        for (const vr of vRows) {
          newVirtualPulledRows.push({
            ...applyPull(vr),
            sourceSheetTab: activeSheetTabName,
          });
        }
      }
    }

    if (!canUseSheets) {
      const nextLocal = [...localCarryoverRows.map(applyPull), ...newVirtualPulledRows];
      setLocalCarryoverRows(nextLocal);
      saveLocalCarryoverRows(nextLocal, localCarryoverStorageKey);
      if (mode === 'match_trucks') setViewMode('by_truck');
      onShowToast?.(
        'success',
        mode === 'to_staging' ? 'ดึงเข้าคิวรอจัดแผนวันนี้แล้ว' : 'จับคู่ลงรถวันนี้เรียบร้อย',
        `${entries.length} ออเดอร์ (${totalPacks.toLocaleString()} แพค)`
      );
      return;
    }

    const affectedRows = sheetAllRows
      .filter((r) => {
        const gk = r.orderGroupKey || buildOrderGroupKey(r.orderNumber, r.recipientName, r.postalCode);
        return (
          Boolean(gk) &&
          targetGroupKeys.has(gk) &&
          r.planDate === sourceDateByGroupKey.get(gk) &&
          isUnassignedStagingRow(r)
        );
      })
      .map(applyPull);

    if (affectedRows.length === 0 && newVirtualPulledRows.length === 0) return;

    setSheetAllRows((prev) => [...prev.map(applyPull), ...newVirtualPulledRows]);
    setIsMatchingUnassigned(true);
    activeMutationCountRef.current += 1;
    mutationEpochRef.current += 1;
    try {
      if (spreadsheetId) {
        if (affectedRows.length > 0) {
          await updateOnlinePlanRowsInSheet(spreadsheetId, affectedRows, activeSheetTabName);
        }
        if (newVirtualPulledRows.length > 0) {
          await saveOnlineDeliveryPlanBatchToSheet(
            spreadsheetId,
            selectedPlanDate,
            newVirtualPulledRows,
            {},
            {},
            { skipMasked: false, skipNonWater: false, sheetTabName: activeSheetTabName }
          );
        }
        await loadFromGoogleSheets(true, 'plan_only', { bypassMutationGuard: true });
      }
      if (mode === 'match_trucks') setViewMode('by_truck');
      onShowToast?.(
        'success',
        mode === 'to_staging' ? 'ดึงเข้าคิวรอจัดแผนวันนี้แล้ว' : 'จับคู่ลงรถวันนี้เรียบร้อย',
        `${entries.length} ออเดอร์ (${totalPacks.toLocaleString()} แพค) วันที่ ${formatThaiShortDate(selectedPlanDate)}`
      );
    } catch (err: any) {
      onShowToast?.(
        'error',
        'ดึงรายการรอจัดแผนจากวันก่อนไม่สำเร็จ',
        err?.message || 'กรุณาลองใหม่อีกครั้ง'
      );
      await loadFromGoogleSheets(true, 'plan_only', { bypassMutationGuard: true });
    } finally {
      activeMutationCountRef.current = Math.max(0, activeMutationCountRef.current - 1);
      setIsMatchingUnassigned(false);
    }
  };

  // Return assigned unfinished orders (both BigSeller online and Piggyback Sales: pending / carryover / delivering) back to the "รอจัดแผน" staging tab
  const handleReturnOrdersToUnassigned = async (
    orders: OnlineGroupedOrder[],
    label?: string
  ) => {
    const isReturnableStatus = (st?: OnlineDeliveryStatus) =>
      st === 'pending' || st === 'carryover' || st === 'delivering';

    const eligible = orders.filter((o) => isReturnableStatus(o.deliveryStatus));
    if (eligible.length === 0) {
      onShowToast?.(
        'info',
        'ไม่สามารถย้ายกลับรอจัดแผนได้',
        'ย้ายกลับได้เฉพาะออเดอร์ที่ยังไม่จัดส่งสำเร็จ เลื่อนส่ง หรือยกเลิก'
      );
      return;
    }

    const targetKeys = new Set(
      eligible
        .map(
          (o) =>
            o.orderGroupKey || buildOrderGroupKey(o.orderNumber, o.recipientName, o.postalCode)
        )
        .filter(Boolean)
    );
    const nowStr = new Date().toLocaleString('th-TH');

    const matchesTargetReturnRow = (row: OnlineOrderRawRow): boolean => {
      if (row.planDate !== selectedPlanDate) return false;
      if (!isReturnableStatus(row.deliveryStatus)) return false;
      const gk = row.orderGroupKey || buildOrderGroupKey(row.orderNumber, row.recipientName, row.postalCode);
      return Boolean(gk && targetKeys.has(gk));
    };

    const applyReturn = (row: OnlineOrderRawRow): OnlineOrderRawRow => {
      if (!matchesTargetReturnRow(row)) return row;
      return {
        ...row,
        deliveryStatus: 'unassigned' as OnlineDeliveryStatus,
        assignedRoute: '',
        assignedDriver: '',
        sellerNote: isPiggybackSalesRow(row) ? stampMcPulledTag(row.sellerNote) : row.sellerNote,
        updatedAt: nowStr,
      };
    };

    const syncReturnedMcOrders = () => {
      eligible.forEach((o) => {
        if (isPiggybackSalesRow(o)) {
          onSalesOrderStatusSynced?.(o.orderNumber, 'pending');
        }
      });
    };

    setOrderTripOverrides((prev) => {
      const next = { ...prev };
      targetKeys.forEach((k) => delete next[k]);
      return next;
    });

    if (pendingRows.length > 0) {
      setPendingRows((prev) =>
        prev.map((row) => {
          const gk = row.orderGroupKey || buildOrderGroupKey(row.orderNumber, row.recipientName, row.postalCode);
          if (!gk || !targetKeys.has(gk) || !isReturnableStatus(row.deliveryStatus)) return row;
          return {
            ...row,
            deliveryStatus: 'unassigned' as OnlineDeliveryStatus,
            assignedRoute: '',
            assignedDriver: '',
            updatedAt: nowStr,
          };
        })
      );
    }

    if (!canUseSheets) {
      const nextLocal = localCarryoverRows.map(applyReturn);
      setLocalCarryoverRows(nextLocal);
      saveLocalCarryoverRows(nextLocal, localCarryoverStorageKey);
      syncReturnedMcOrders();
      onShowToast?.(
        'info',
        'ย้ายกลับแถบ "รอจัดแผน" แล้ว',
        `ย้าย ${label || `${eligible.length} ออเดอร์`} กลับไปพักในคิวรอจัดแผนเรียบร้อย`
      );
      return;
    }

    const affectedRows = savedRowsForSelectedDate
      .filter(matchesTargetReturnRow)
      .map(applyReturn);

    if (affectedRows.length === 0) return;

    setSheetAllRows((prev) => prev.map(applyReturn));
    syncReturnedMcOrders();
    setIsMatchingUnassigned(true);
    activeMutationCountRef.current += 1;
    mutationEpochRef.current += 1;
    try {
      if (spreadsheetId) {
        await updateOnlinePlanRowsInSheet(spreadsheetId, affectedRows, activeSheetTabName);
        await loadFromGoogleSheets(true, 'plan_only', { bypassMutationGuard: true });
      }
      onShowToast?.(
        'info',
        'ย้ายกลับแถบ "รอจัดแผน" แล้ว',
        `ย้าย ${label || `${eligible.length} ออเดอร์`} กลับไปพักในคิวรอจัดแผนเรียบร้อย`
      );
    } catch (err: any) {
      onShowToast?.(
        'error',
        'ย้ายกลับรอจัดแผนไม่สำเร็จ',
        err?.message || 'กรุณาลองใหม่อีกครั้ง'
      );
      await loadFromGoogleSheets(true, 'plan_only', { bypassMutationGuard: true });
    } finally {
      activeMutationCountRef.current = Math.max(0, activeMutationCountRef.current - 1);
      setIsMatchingUnassigned(false);
    }
  };

  // Rollover deferred/unfinished orders to next working day (Mon-Sat) in Google Sheets or local storage (2A + 3A)
  const handleRolloverBacklogToDate = async (
    orders: OnlineGroupedOrder[],
    targetDate: string,
    reason?: string
  ) => {
    if (orders.length === 0 || !targetDate) return;
    if (targetDate === selectedPlanDate) {
      onShowToast?.(
        'error',
        'กรุณาเลือกวันส่งรอบถัดไป',
        'วันที่ปลายทางต้องไม่ซ้ำกับรอบวันที่กำลังดูอยู่'
      );
      return;
    }

    const matchOrderRow = createOrdersRowMatcher(orders);
    const matchingRows = activeRows.filter(matchOrderRow);
    if (matchingRows.length === 0) return;

    setIsRollingOver(true);
    activeMutationCountRef.current += 1;
    mutationEpochRef.current += 1;
    try {
      if (canUseSheets && spreadsheetId) {
        const res = await rolloverOnlineOrdersToDateInSheet(spreadsheetId, targetDate, matchingRows, {
          reason,
          sheetTabName: activeSheetTabName,
        });
        // Remove any staged pending rows that just got rolled over to targetDate
        if (pendingRows.length > 0) {
          setPendingRows((prev) => prev.filter((r) => !matchOrderRow(r)));
        }
        await loadFromGoogleSheets(true, 'plan_only', { bypassMutationGuard: true });
        const totalMoved = res.movedExistingCount + res.appendedNewCount;
        const detailParts: string[] = [];
        if (totalMoved > 0) detailParts.push(`ย้ายไป ${totalMoved} แถว`);
        if (res.mergedDuplicateCount > 0) {
          detailParts.push(`รวมเข้ากับรายการที่มีอยู่แล้ว ${res.mergedDuplicateCount} แถว (ไม่สร้างซ้ำ)`);
        }
        if (res.deletedDuplicateCount > 0) {
          detailParts.push(`ล้างแถวซ้ำเดิม ${res.deletedDuplicateCount} แถว`);
        }
        onShowToast?.(
          'success',
          `ยกยอดเข้า "รอจัดแผน" วันที่ ${formatThaiShortDate(targetDate)} สำเร็จ`,
          detailParts.length > 0
            ? `${detailParts.join(' · ')} (วัน${getThaiWeekdayLabel(targetDate)}) — พร้อมบันทึกจำนวนรอบเลื่อนส่งแล้ว`
            : `ย้ายงานค้าง ${orders.length} ออเดอร์เข้าแถบ "รอจัดแผน" วันที่ ${formatThaiShortDate(targetDate)} เรียบร้อย`
        );
      } else {
        // Offline / sample CSV local persistence so rollover still works end-to-end
        const existingTargetKeys = new Set<string>(
          localCarryoverRows
            .filter((r) => r.planDate === targetDate)
            .map((r) =>
              buildOnlineRowDedupKey(
                targetDate,
                r.orderNumber,
                r.sku,
                r.productName,
                r.recipientName,
                r.postalCode
              )
            )
        );
        const retainedLocal = localCarryoverRows.filter(
          (r) => !(r.planDate === selectedPlanDate && matchOrderRow(r))
        );
        const movedLocal: OnlineOrderRawRow[] = [];
        for (const r of matchingRows) {
          const dedupKey = buildOnlineRowDedupKey(
            targetDate,
            r.orderNumber,
            r.sku,
            r.productName,
            r.recipientName,
            r.postalCode
          );
          if (existingTargetKeys.has(dedupKey)) continue;
          existingTargetKeys.add(dedupKey);
          movedLocal.push({
            ...r,
            planDate: targetDate,
            assignedRoute: '',
            assignedDriver: '',
            deliveryStatus: 'unassigned',
            sellerNote: stampCarryoverSellerNote(r.sellerNote, {
              fromDateIso: r.planDate || selectedPlanDate,
              fromRoute: r.assignedRoute,
              fromDriver: r.assignedDriver,
              reason,
              deliveryStatus: r.deliveryStatus,
            }),
            source: 'local_carryover',
          });
        }
        const nextLocal = [...retainedLocal, ...movedLocal];
        setLocalCarryoverRows(nextLocal);
        saveLocalCarryoverRows(nextLocal, localCarryoverStorageKey);
        if (pendingRows.length > 0) {
          setPendingRows((prev) => prev.filter((r) => !matchOrderRow(r)));
        }
        onShowToast?.(
          'success',
          `ยกยอดเข้า "รอจัดแผน" วันที่ ${formatThaiShortDate(targetDate)} แล้ว`,
          `ย้ายงานค้าง ${orders.length} ออเดอร์ไปไว้ในแถบ "รอจัดแผน" วันที่ ${formatThaiShortDate(
            targetDate
          )} พร้อมบันทึกจำนวนรอบเลื่อนส่งและจัดลำดับความสำคัญก่อนงานใหม่แล้ว`
        );
      }
    } catch (err: any) {
      onShowToast?.(
        'error',
        'ยกยอดงานค้างไม่สำเร็จ',
        err?.message || 'เกิดข้อผิดพลาดขณะย้ายวันจัดส่ง'
      );
    } finally {
      activeMutationCountRef.current = Math.max(0, activeMutationCountRef.current - 1);
      setIsRollingOver(false);
    }
  };

  // 1A: Pull unfinished / deferred orders from prior days directly into selectedPlanDate
  const handlePullPriorDayOrders = async (
    items: Array<{ planDate: string; order: OnlineGroupedOrder }>,
    reason?: string
  ) => {
    if (items.length === 0) return;

    const sourceRows = canUseSheets ? sheetAllRows : localCarryoverRows;
    const byDateOrders = new Map<string, OnlineGroupedOrder[]>();
    for (const item of items) {
      const list = byDateOrders.get(item.planDate) || [];
      list.push(item.order);
      byDateOrders.set(item.planDate, list);
    }

    const matcherByDate = new Map<string, (r: OnlineOrderRawRow) => boolean>();
    byDateOrders.forEach((orderList, dateKey) => {
      matcherByDate.set(dateKey, createOrdersRowMatcher(orderList));
    });

    const matchingRows = sourceRows.filter((r) => {
      if (!r.planDate) return false;
      const matcher = matcherByDate.get(r.planDate);
      return matcher ? matcher(r) : false;
    });

    if (matchingRows.length === 0) return;

    setIsRollingOver(true);
    activeMutationCountRef.current += 1;
    mutationEpochRef.current += 1;
    try {
      if (canUseSheets && spreadsheetId) {
        await rolloverOnlineOrdersToDateInSheet(spreadsheetId, selectedPlanDate, matchingRows, {
          reason,
          sheetTabName: activeSheetTabName,
        });
        await loadFromGoogleSheets(true, 'plan_only', { bypassMutationGuard: true });
      } else {
        const movedRowSet = new Set(matchingRows);
        const existingTargetKeys = new Set<string>(
          localCarryoverRows
            .filter((r) => r.planDate === selectedPlanDate)
            .map((r) =>
              buildOnlineRowDedupKey(
                selectedPlanDate,
                r.orderNumber,
                r.sku,
                r.productName,
                r.recipientName,
                r.postalCode
              )
            )
        );
        const retained = localCarryoverRows.filter((r) => !movedRowSet.has(r));
        const moved: OnlineOrderRawRow[] = [];
        for (const r of matchingRows) {
          const dedupKey = buildOnlineRowDedupKey(
            selectedPlanDate,
            r.orderNumber,
            r.sku,
            r.productName,
            r.recipientName,
            r.postalCode
          );
          if (existingTargetKeys.has(dedupKey)) continue;
          existingTargetKeys.add(dedupKey);
          moved.push({
            ...r,
            planDate: selectedPlanDate,
            assignedRoute: '',
            assignedDriver: '',
            deliveryStatus: 'unassigned',
            sellerNote: stampCarryoverSellerNote(r.sellerNote, {
              fromDateIso: r.planDate,
              fromRoute: r.assignedRoute,
              fromDriver: r.assignedDriver,
              reason,
              deliveryStatus: r.deliveryStatus,
            }),
            source: 'local_carryover',
          });
        }
        const nextLocal = [...retained, ...moved];
        setLocalCarryoverRows(nextLocal);
        saveLocalCarryoverRows(nextLocal, localCarryoverStorageKey);
      }

      setViewMode('unassigned');
      onShowToast?.(
        'success',
        `ดึงงานค้าง ${items.length} จุดเข้าแถบ "รอจัดแผน" แล้ว`,
        `นำออเดอร์ส่งไม่หมดจากวันก่อนหน้าเข้าคิว "รอจัดแผน" วันที่ ${formatThaiShortDate(
          selectedPlanDate
        )} พร้อมนับรอบเลื่อนส่งและบันทึกเหตุผลแล้ว`
      );
    } catch (err: any) {
      onShowToast?.(
        'error',
        'ดึงงานค้างไม่สำเร็จ',
        err?.message || 'เกิดข้อผิดพลาดขณะดึงงานค้างจากวันก่อนหน้า'
      );
    } finally {
      activeMutationCountRef.current = Math.max(0, activeMutationCountRef.current - 1);
      setIsRollingOver(false);
    }
  };

  // 3B: Scan and clean up duplicate order rows on selectedPlanDate (same-date & stale cross-date)
  const handleCleanupDuplicateRows = async () => {
    if (isCleaningDuplicates) return;
    setIsCleaningDuplicates(true);
    activeMutationCountRef.current += 1;
    mutationEpochRef.current += 1;
    try {
      if (canUseSheets && spreadsheetId) {
        const res = await cleanupDuplicateOnlinePlanRowsInSheet(
          spreadsheetId,
          selectedPlanDate,
          activeSheetTabName
        );
        await loadFromGoogleSheets(true, 'plan_only', { bypassMutationGuard: true });
        if (res.deletedCount === 0) {
          onShowToast?.(
            'info',
            'ไม่พบออเดอร์ซ้ำในรอบวันนี้',
            `ข้อมูลแผนจัดส่งวันที่ ${formatThaiShortDate(selectedPlanDate)} สะอาดและไม่มีแถวซ้ำแล้ว`
          );
        } else {
          const detailParts: string[] = [`ลบแถวซ้ำ ${res.deletedCount} แถว`];
          if (res.crossDateCleanedCount > 0) {
            detailParts.push(`เคลียร์แถวค้างเก่าข้ามวัน ${res.crossDateCleanedCount} แถว`);
          }
          if (res.updatedKeeperCount > 0) {
            detailParts.push(`รวมข้อมูลสำคัญไว้ในแถวหลัก ${res.updatedKeeperCount} แถว`);
          }
          onShowToast?.('success', 'ล้างออเดอร์ซ้ำเรียบร้อยแล้ว', detailParts.join(' · '));
        }
      } else {
        const seenKeys = new Set<string>();
        let removedCount = 0;
        const cleanedLocal: OnlineOrderRawRow[] = [];
        for (const r of localCarryoverRows) {
          const key = buildOnlineRowDedupKey(
            r.planDate || '',
            r.orderNumber,
            r.sku,
            r.productName,
            r.recipientName,
            r.postalCode
          );
          if (seenKeys.has(key)) {
            removedCount += 1;
            continue;
          }
          seenKeys.add(key);
          cleanedLocal.push(r);
        }
        setLocalCarryoverRows(cleanedLocal);
        saveLocalCarryoverRows(cleanedLocal, localCarryoverStorageKey);
        onShowToast?.(
          removedCount > 0 ? 'success' : 'info',
          removedCount > 0 ? `ล้างออเดอร์ซ้ำออก ${removedCount} แถวแล้ว` : 'ไม่พบออเดอร์ซ้ำ',
          removedCount > 0
            ? 'ข้อมูลในรอบวันที่เลือกไม่มีรายการซ้ำแล้ว'
            : `ข้อมูลวันที่ ${formatThaiShortDate(selectedPlanDate)} ไม่มีรายการซ้ำ`
        );
      }
    } catch (err: any) {
      onShowToast?.(
        'error',
        'ล้างออเดอร์ซ้ำไม่สำเร็จ',
        err?.message || 'เกิดข้อผิดพลาดขณะตรวจสอบและลบแถวซ้ำ'
      );
    } finally {
      activeMutationCountRef.current = Math.max(0, activeMutationCountRef.current - 1);
      setIsCleaningDuplicates(false);
    }
  };

  // Update delivery status for an order (uses collision-safe orderGroupKey; works across merged saved + uploaded rows)
  const handleUpdateOrderDeliveryStatus = async (
    order: OnlineGroupedOrder,
    newStatus: OnlineDeliveryStatus,
    trip?: PlannedTruckTrip
  ) => {
    // Intercept 'cancelled' -> open Urgent Cancel confirmation modal (verifies POD & notifies driver)
    if (newStatus === 'cancelled') {
      const resolvedTrip =
        trip ||
        plannedTrips.find((t) =>
          t.orders.some((o) => o.orderGroupKey === order.orderGroupKey)
        );
      setUrgentCancelReason(URGENT_CANCEL_REASON_PRESETS[0]);
      setUrgentCancelCustomReason('');
      setUrgentCancelModalState({ order, trip: resolvedTrip });
      return;
    }

    // Intercept 'deferred' -> move to next Mon-Sat working day's "รอจัดแผน" queue with incremented round note
    if (newStatus === 'deferred') {
      const nextWorkDate = getNextWorkingDayMonSat(selectedPlanDate);
      await handleRolloverBacklogToDate([order], nextWorkDate, 'เลื่อนส่งจากแผนจัดรถ');
      return;
    }

    const matchRow = createOrdersRowMatcher([order]);

    if (pendingRows.length > 0) {
      setPendingRows((prev) =>
        prev.map((r) => (matchRow(r) ? { ...r, deliveryStatus: newStatus } : r))
      );
    }

    if (!canUseSheets) {
      const nextLocal = localCarryoverRows.map((r) =>
        r.planDate === selectedPlanDate && matchRow(r) ? { ...r, deliveryStatus: newStatus } : r
      );
      setLocalCarryoverRows(nextLocal);
      saveLocalCarryoverRows(nextLocal, localCarryoverStorageKey);
      return;
    }

    const affectedRows = savedRowsForSelectedDate
      .filter(matchRow)
      .map((r) => ({ ...r, deliveryStatus: newStatus }));

    if (affectedRows.length === 0 || !spreadsheetId) return;

    setSheetAllRows((prev) =>
      prev.map((r) =>
        r.planDate === selectedPlanDate && matchRow(r)
          ? { ...r, deliveryStatus: newStatus }
          : r
      )
    );

    setIsSyncingInline(true);
    activeMutationCountRef.current += 1;
    mutationEpochRef.current += 1;
    try {
      await updateOnlinePlanRowsInSheet(spreadsheetId, affectedRows, activeSheetTabName);
      if (isPiggybackSalesRow(order)) {
        const mappedSalesStatus =
          newStatus === 'completed'
            ? 'completed'
            : newStatus === 'delivering'
            ? 'delivering'
            : 'pending';
        onSalesOrderStatusSynced?.(order.orderNumber, mappedSalesStatus);
      }
      if (newStatus === 'completed') {
        void publishNotificationToSupabase(
          buildOnlinePodNotificationPayload(
            {
              id: `plan-${order.orderNumber}`,
              planDate: selectedPlanDate,
              orderNumber: order.orderNumber,
              platform: order.platform,
              recipientName: order.recipientName,
              totalPacks: order.totalPacks,
              assignedRoute: order.assignedRoute || '',
              driverName: order.assignedDriver || currentUser?.name || 'แอดมินจัดส่ง',
              status: 'completed',
              statusLabel: 'จัดส่งสำเร็จ',
              deliveredAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            },
            currentUser
          )
        );
      }
      await loadFromGoogleSheets(true, 'plan_only', { bypassMutationGuard: true });
      onShowToast?.(
        'success',
        'อัปเดตสถานะจัดส่งแล้ว',
        `ออเดอร์ ${order.orderNumber} → ${getOnlineStatusLabelThai(newStatus)}`
      );
    } catch (err: any) {
      onShowToast?.('error', 'อัปเดตสถานะไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
      await loadFromGoogleSheets(true, 'plan_only', { bypassMutationGuard: true });
    } finally {
      activeMutationCountRef.current = Math.max(0, activeMutationCountRef.current - 1);
      setIsSyncingInline(false);
    }
  };

  // Confirm Urgent Delivery Cancellation (verifies POD race condition, preserves assignedRoute/Driver for driver alert, removes from active plan)
  const handleConfirmUrgentCancel = async () => {
    if (!urgentCancelModalState) return;
    const { order, trip } = urgentCancelModalState;
    const finalReason =
      urgentCancelCustomReason.trim() || urgentCancelReason || 'ลูกค้าขอยกเลิกด่วน';
    const cancelledBy =
      currentUser?.name?.trim() ||
      (currentUser as any)?.fullName?.trim() ||
      currentUser?.email?.trim() ||
      'แอดมิน';
    const fallbackRoute =
      (trip ? getPersistableTripRoute(trip) : '') || trip?.baseRoute || order.assignedRoute || '';
    const fallbackDriver =
      trip?.driverName || trip?.vehiclePlate || order.assignedDriver || '';
    const nowIso = new Date().toISOString();
    const matchRow = createOrdersRowMatcher([order]);

    setIsSubmittingUrgentCancel(true);
    activeMutationCountRef.current += 1;
    mutationEpochRef.current += 1;
    try {
      // 1. Race-condition guard: verify latest Google Sheets Plan + POD before cancelling
      if (canUseSheets && spreadsheetId) {
        const [latestPlanRows, latestPods] = await Promise.all([
          fetchOnlineDeliveryPlanFromSheet(spreadsheetId, activeSheetTabName),
          fetchOnlineDeliveryPodsFromSheet(spreadsheetId).catch(() => []),
        ]);

        const alreadyCompletedInPlan = latestPlanRows.some(
          (r) => r.planDate === selectedPlanDate && matchRow(r) && r.deliveryStatus === 'completed'
        );
        const alreadyCompletedInPod = latestPods.some(
          (p) =>
            p.planDate === selectedPlanDate &&
            p.status === 'completed' &&
            ((p.orderGroupKey && p.orderGroupKey === order.orderGroupKey) ||
              p.orderNumber === order.orderNumber)
        );

        if (alreadyCompletedInPlan || alreadyCompletedInPod) {
          setSheetAllRows(latestPlanRows);
          setUrgentCancelModalState(null);
          onShowToast?.(
            'error',
            'ไม่สามารถยกเลิกได้ — จัดส่งสำเร็จไปแล้ว',
            `ออเดอร์ #${order.orderNumber} คนขับได้บันทึกส่งมอบสินค้า (POD) เสร็จสมบูรณ์แล้ว`
          );
          return;
        }

        const latestMatchingSavedRows = latestPlanRows
          .filter((r) => r.planDate === selectedPlanDate && matchRow(r))
          .map((r) => {
            const effectiveRoute = r.assignedRoute || fallbackRoute;
            const effectiveDriver = r.assignedDriver || fallbackDriver;
            return {
              ...r,
              assignedRoute: effectiveRoute,
              assignedDriver: effectiveDriver,
              deliveryStatus: 'cancelled' as OnlineDeliveryStatus,
              sellerNote: stampUrgentCancelSellerNote(r.sellerNote, {
                cancelledAt: nowIso,
                cancelledBy,
                reason: finalReason,
                routeLabel: effectiveRoute,
                driverLabel: effectiveDriver,
              }),
            };
          });

        if (latestMatchingSavedRows.length > 0) {
          await updateOnlinePlanRowsInSheet(
            spreadsheetId,
            latestMatchingSavedRows,
            activeSheetTabName
          );
          await loadFromGoogleSheets(true, 'plan_only', { bypassMutationGuard: true });
        }
      } else {
        const nextLocal = localCarryoverRows.map((r) => {
          if (r.planDate !== selectedPlanDate || !matchRow(r)) return r;
          const effectiveRoute = r.assignedRoute || fallbackRoute;
          const effectiveDriver = r.assignedDriver || fallbackDriver;
          return {
            ...r,
            assignedRoute: effectiveRoute,
            assignedDriver: effectiveDriver,
            deliveryStatus: 'cancelled' as OnlineDeliveryStatus,
            sellerNote: stampUrgentCancelSellerNote(r.sellerNote, {
              cancelledAt: nowIso,
              cancelledBy,
              reason: finalReason,
              routeLabel: effectiveRoute,
              driverLabel: effectiveDriver,
            }),
          };
        });
        setLocalCarryoverRows(nextLocal);
        saveLocalCarryoverRows(nextLocal, localCarryoverStorageKey);
      }

      if (pendingRows.length > 0) {
        setPendingRows((prev) =>
          prev.map((r) => {
            if (!matchRow(r)) return r;
            const effectiveRoute = r.assignedRoute || fallbackRoute;
            const effectiveDriver = r.assignedDriver || fallbackDriver;
            return {
              ...r,
              assignedRoute: effectiveRoute,
              assignedDriver: effectiveDriver,
              deliveryStatus: 'cancelled' as OnlineDeliveryStatus,
              sellerNote: stampUrgentCancelSellerNote(r.sellerNote, {
                cancelledAt: nowIso,
                cancelledBy,
                reason: finalReason,
                routeLabel: effectiveRoute,
                driverLabel: effectiveDriver,
              }),
            };
          })
        );
      }

      // Keep in-memory piggyback sales orders (Motocycle & Preorder) immediately synced on urgent cancellation
      if (isPiggybackSalesRow(order)) {
        onSalesOrderStatusSynced?.(order.orderNumber, 'cancelled');
      }

      setOrderTripOverrides((prev) => {
        if (!prev[order.orderGroupKey]) return prev;
        const next = { ...prev };
        delete next[order.orderGroupKey];
        return next;
      });

      setUrgentCancelModalState(null);
      setIsCancelledPanelExpanded(true);
      onShowToast?.(
        'success',
        'บันทึกยกเลิกด่วนแล้ว',
        fallbackDriver
          ? `นำออเดอร์ #${order.orderNumber} ออกจากแผนและส่งแจ้งเตือนไปยัง ${fallbackDriver} แล้ว`
          : `นำออเดอร์ #${order.orderNumber} ออกจากแผนจัดส่งเรียบร้อยแล้ว`
      );
    } catch (err: any) {
      onShowToast?.(
        'error',
        'บันทึกยกเลิกด่วนไม่สำเร็จ',
        err?.message || 'กรุณาตรวจสอบการเชื่อมต่อแล้วลองใหม่อีกครั้ง'
      );
    } finally {
      activeMutationCountRef.current = Math.max(0, activeMutationCountRef.current - 1);
      setIsSubmittingUrgentCancel(false);
    }
  };

  // Restore a preserved cancelled order (from today or any past date) back into today's "รอจัดแผน" queue
  const handleRestoreCancelledOrder = async (
    order: OnlineGroupedOrder,
    sourcePlanDate?: string
  ) => {
    const effectiveSourceDate = sourcePlanDate || selectedPlanDate;
    const restoredStatus: OnlineDeliveryStatus = 'unassigned';
    const matchRow = createOrdersRowMatcher([order]);
    const nowStr = new Date().toLocaleString('th-TH');

    const applyRestore = (r: OnlineOrderRawRow): OnlineOrderRawRow => {
      const cleanedNote = stripUrgentCancelTag(r.sellerNote);
      return {
        ...r,
        planDate: selectedPlanDate,
        deliveryStatus: restoredStatus,
        assignedRoute: '',
        assignedDriver: '',
        sellerNote: isPiggybackSalesRow(r) ? stampMcPulledTag(cleanedNote) : cleanedNote,
        updatedAt: nowStr,
      };
    };

    if (pendingRows.length > 0) {
      setPendingRows((prev) =>
        prev.map((r) =>
          r.deliveryStatus === 'cancelled' && matchRow(r) ? applyRestore(r) : r
        )
      );
    }

    if (!canUseSheets || !spreadsheetId) {
      const nextLocal = localCarryoverRows.map((r) =>
        r.planDate === effectiveSourceDate && r.deliveryStatus === 'cancelled' && matchRow(r)
          ? applyRestore(r)
          : r
      );
      setLocalCarryoverRows(nextLocal);
      saveLocalCarryoverRows(nextLocal, localCarryoverStorageKey);
      if (isPiggybackSalesRow(order)) {
        onSalesOrderStatusSynced?.(order.orderNumber, 'pending');
      }
      onShowToast?.(
        'success',
        'กู้คืนออเดอร์เข้า "รอจัดแผน" แล้ว',
        `ออเดอร์ #${order.orderNumber} กลับเข้าคิว "รอจัดแผน" วันที่ ${formatThaiShortDate(selectedPlanDate)} เรียบร้อย`
      );
      return;
    }

    const affectedRows = sheetAllRows
      .filter(
        (r) =>
          r.planDate === effectiveSourceDate &&
          r.deliveryStatus === 'cancelled' &&
          matchRow(r)
      )
      .map(applyRestore);

    if (affectedRows.length === 0) return;

    setSheetAllRows((prev) =>
      prev.map((r) =>
        r.planDate === effectiveSourceDate && r.deliveryStatus === 'cancelled' && matchRow(r)
          ? applyRestore(r)
          : r
      )
    );

    setIsSyncingInline(true);
    activeMutationCountRef.current += 1;
    mutationEpochRef.current += 1;
    try {
      await updateOnlinePlanRowsInSheet(spreadsheetId, affectedRows, activeSheetTabName);
      if (isPiggybackSalesRow(order)) {
        onSalesOrderStatusSynced?.(order.orderNumber, 'pending');
      }
      await loadFromGoogleSheets(true, 'plan_only', { bypassMutationGuard: true });
      onShowToast?.(
        'success',
        'กู้คืนออเดอร์เข้า "รอจัดแผน" แล้ว',
        `ออเดอร์ #${order.orderNumber} กลับเข้าคิว "รอจัดแผน" วันที่ ${formatThaiShortDate(selectedPlanDate)} เรียบร้อย`
      );
    } catch (err: any) {
      onShowToast?.('error', 'กู้คืนออเดอร์ไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
      await loadFromGoogleSheets(true, 'plan_only', { bypassMutationGuard: true });
    } finally {
      activeMutationCountRef.current = Math.max(0, activeMutationCountRef.current - 1);
      setIsSyncingInline(false);
    }
  };

  // Postal Route Mapping Modal submit
  const handleAddOrUpdateMappingRule = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanZip = newMapZip.replace(/\D/g, '').slice(0, 5);
    if (cleanZip.length !== 5) {
      onShowToast?.('error', 'รหัสไปรษณีย์ไม่ถูกต้อง', 'กรุณาระบุรหัสไปรษณีย์ตัวเลข 5 หลัก');
      return;
    }
    if (!newMapRoute.trim()) {
      onShowToast?.('error', 'กรุณาระบุสายรถจัดส่ง', 'โปรดเลือกหรือพิมพ์ชื่อสายรถจัดส่ง');
      return;
    }
    if (!canUseSheets || !spreadsheetId) {
      onShowToast?.('error', 'ยังไม่ได้เชื่อมต่อ Google Sheets', 'กรุณาเชื่อมต่อ Google Sheets ก่อน');
      return;
    }

    setIsSavingMappingModal(true);
    try {
      await saveOnlinePostalRoutesBatchToSheet(spreadsheetId, [
        {
          postalCode: cleanZip,
          routeName: newMapRoute.trim(),
          driverName: newMapDriver.trim(),
          notes: newMapNotes.trim(),
        },
      ]);
      const fresh = await fetchOnlinePostalRoutesFromSheet(spreadsheetId);
      setPostalMappings(fresh);
      setNewMapZip('');
      setNewMapNotes('');
      onShowToast?.('success', 'บันทึกสายรหัสไปรษณีย์แล้ว', `รหัส ${cleanZip} → ${newMapRoute.trim()}`);
    } catch (err: any) {
      onShowToast?.('error', 'บันทึกไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      setIsSavingMappingModal(false);
    }
  };

  // SKU Pack Multiplier Rule handlers
  const handleAddSkuRule = (e: React.FormEvent) => {
    e.preventDefault();
    const prefix = newSkuPrefix.trim().toUpperCase();
    if (!prefix) {
      onShowToast?.('error', 'กรุณาระบุรหัส SKU', 'เช่น IORA005, IORA013 หรือ SUNFOOD');
      return;
    }
    const nextRule: SkuPackRule = {
      skuPrefix: prefix,
      packsPerUnit: newSkuNonWater ? 0 : Math.max(1, Number(newSkuPacks) || 1),
      isNonWater: newSkuNonWater,
      label:
        newSkuLabel.trim() ||
        (newSkuNonWater ? 'สินค้าไม่ใช่น้ำดื่ม (แยกจัดส่ง)' : `×${Math.max(1, Number(newSkuPacks) || 1)} แพค/ชุด`),
    };
    const next = [
      ...skuRules.filter((r) => r.skuPrefix.toUpperCase() !== prefix),
      nextRule,
    ];
    setSkuRules(next);
    saveSkuPackRules(next);
    setNewSkuPrefix('');
    setNewSkuLabel('');
    setNewSkuPacks(10);
    setNewSkuNonWater(false);
    onShowToast?.('success', 'บันทึกกฎตัวคูณแพคแล้ว', `${prefix}: ${nextRule.label}`);
  };

  const handleDeleteSkuRule = (prefix: string) => {
    const next = skuRules.filter((r) => r.skuPrefix !== prefix);
    setSkuRules(next);
    saveSkuPackRules(next);
  };

  const handleResetSkuRules = () => {
    setSkuRules([...DEFAULT_SKU_PACK_RULES]);
    saveSkuPackRules([...DEFAULT_SKU_PACK_RULES]);
    onShowToast?.('info', 'รีเซ็ตค่าเริ่มต้นแล้ว', 'กลับมาใช้ค่าตัวคูณแพคมาตรฐาน IORA / SUNFOOD');
  };

  // Print helper for Planned Truck Trip
  const openPrintForTrip = (trip: PlannedTruckTrip) => {
    const tripTaxCount = trip.orders.filter((o) => getOrderTaxStatus(o).needsTaxInvoice).length;
    setPrintSheet({
      title: `ใบเบิกสินค้าขึ้นรถ & ใบจัดส่ง — ${getDisplayTripTitle(trip)}`,
      subtitle: `รหัสไปรษณีย์: ${trip.postalCodes.join(', ')}${
        trip.districts.length > 0 ? ` (${trip.districts.slice(0, 5).join(', ')})` : ''
      }`,
      vehiclePlate: trip.vehiclePlate,
      driverName: trip.driverName,
      maxStops: trip.maxStops,
      maxPacks: trip.maxPacks,
      stopCount: trip.stopCount,
      totalPacks: trip.totalPacks,
      totalUnits: trip.totalUnits,
      taxInvoiceCount: tripTaxCount,
      skuSummary: trip.skuSummary,
      orders: trip.orders,
    });
  };

  // Print helper for Postal Code Group
  const openPrintForPostalGroup = (group: PostalCodeRouteGroup) => {
    const groupTaxCount = group.orders.filter((o) => getOrderTaxStatus(o).needsTaxInvoice).length;
    setPrintSheet({
      title: `ใบจัดส่งออนไลน์ — สายรหัส ${group.isMasked ? '****' : group.postalCode}`,
      subtitle: `${getZoneForPostal(group.postalCode)}${
        group.districts.length > 0 ? ` (${group.districts.join(', ')})` : ''
      }`,
      driverName: getDriverForPostal(group.postalCode),
      stopCount: group.orders.length,
      totalPacks: group.totalPacks,
      totalUnits: group.totalQuantity,
      taxInvoiceCount: groupTaxCount,
      skuSummary: group.skuSummary.map((s) => ({
        sku: s.sku,
        productName: s.productName,
        units: s.quantity,
        packs: s.packs,
      })),
      orders: group.orders,
    });
  };

  const handlePrintDispatchSheet = useCallback(async () => {
    if (!printSheet) return;
    try {
      const aggregatedSummary = aggregateSummaryByProductName(printSheet.skuSummary);
      await printOnlineDispatchSheetLandscape({
        title: printSheet.title,
        planDateLabel: formatThaiShortDate(selectedPlanDate),
        subtitle: printSheet.subtitle,
        vehiclePlate: printSheet.vehiclePlate,
        driverName: printSheet.driverName,
        preparerName: currentUser?.name?.trim() || undefined,
        stopCount: printSheet.stopCount,
        maxStops: printSheet.maxStops,
        totalPacks: printSheet.totalPacks,
        maxPacks: printSheet.maxPacks,
        totalUnits: printSheet.totalUnits,
        taxInvoiceCount: printSheet.taxInvoiceCount,
        productSummary: aggregatedSummary.map((p) => ({
          displayName: p.displayName,
          skus: p.skus,
          units: p.units,
          packs: p.packs,
        })),
        orders: printSheet.orders.map((ord) => {
          const { matchedRecord, hasNoteRequest } = getOrderTaxStatus(ord);
          let taxInvoiceSummary = '';
          if (matchedRecord) {
            const parts = [
              `[ใบกำกับ] ${matchedRecord.invoiceName || '-'}`,
              matchedRecord.taxId ? `(${matchedRecord.taxId})` : '',
            ].filter(Boolean);
            taxInvoiceSummary = parts.join(' ');
          } else if (hasNoteRequest) {
            taxInvoiceSummary = '[ใบกำกับ]';
          }

          const districtLabel =
            ord.city && !/^\*+$/.test(ord.city) ? ord.city.split('/')[0].trim() : '';
          const combinedNote = buildCleanOrderDisplayNote(ord);
          const consolidatedProducts = aggregateOrderItemsByProductName(ord);

          return {
            postalCode: ord.postalCode,
            orderNumber: ord.orderNumber,
            platform: ord.platform,
            slaShortLabel: ord.sla.shortLabel,
            slaPriority: ord.sla.priority,
            compactOrderTime: formatCompactOrderTime(ord.orderTime),
            carryoverLabel: ord.carryoverMeta.isCarryover
              ? `ยกยอดครั้งที่ ${Math.max(1, ord.carryoverMeta.round)}`
              : undefined,
            carryoverRepeated: ord.carryoverMeta.isRepeated,
            recipientName: ord.recipientName || '-',
            phone: ord.phone || '-',
            districtLabel,
            address: ord.address || '-',
            taxInvoiceSummary: taxInvoiceSummary || undefined,
            weekdayOfficeHoursOnly: ord.noteFlags.weekdayOfficeHoursOnly,
            combinedNote: combinedNote || undefined,
            items: consolidatedProducts.map((p) => ({
              displayName: p.displayName,
              skus: p.skus,
              quantity: p.units,
              totalPacks: p.packs,
            })),
            totalPacks: ord.totalPacks,
            totalQuantity: ord.totalQuantity,
            isCompleted: ord.deliveryStatus === 'completed',
          };
        }),
      });
    } catch (err: any) {
      onShowToast?.(
        'error',
        'ไม่สามารถเปิดหน้าต่างพิมพ์ได้',
        err?.message || 'กรุณาลองกดพิมพ์อีกครั้ง'
      );
    }
  }, [
    printSheet,
    selectedPlanDate,
    currentUser?.name,
    aggregateSummaryByProductName,
    aggregateOrderItemsByProductName,
    getOrderTaxStatus,
    onShowToast,
  ]);

  // Reusable clickable tax invoice trigger across all views (compact, single-line)
  const renderOrderTaxInvoiceBadge = (ord: OnlineGroupedOrder) => {
    const { matchedRecord, hasNoteRequest } = getOrderTaxStatus(ord);
    if (matchedRecord) {
      return (
        <button
          type="button"
          onClick={() => setActiveTaxInvoiceModal({ order: ord, taxRecord: matchedRecord })}
          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-blue-50 hover:bg-blue-100 text-[#1D4ED8] border border-blue-200/80 text-[10px] font-bold transition-colors cursor-pointer whitespace-nowrap"
          title={`คลิกดูข้อมูลออกใบกำกับภาษี: ${matchedRecord.invoiceName || '-'} (${matchedRecord.taxId || '-'})`}
        >
          <Receipt className="w-2.5 h-2.5 shrink-0" />
          <span>ใบกำกับภาษี</span>
        </button>
      );
    }
    if (hasNoteRequest) {
      return (
        <button
          type="button"
          onClick={() => setActiveTaxInvoiceModal({ order: ord, taxRecord: null })}
          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200/80 text-[10px] font-semibold transition-colors cursor-pointer whitespace-nowrap"
          title="พบคำขอในหมายเหตุ แต่ยังไม่ได้จับคู่กับไฟล์ Shopee — คลิกเพื่อดูหมายเหตุหรืออัปโหลดไฟล์ Shopee"
        >
          <FileText className="w-2.5 h-2.5 shrink-0" />
          <span>ใบกำกับภาษี (รอไฟล์)</span>
        </button>
      );
    }
    return null;
  };

  const visiblePostalGroups = useMemo(() => {
    const nonMasked = filteredGrouped.postalGroups.filter((g) => !g.isMasked);
    if (selectedPostalCode === 'ALL') return nonMasked;
    return nonMasked.filter((g) => g.postalCode === selectedPostalCode);
  }, [filteredGrouped.postalGroups, selectedPostalCode]);

  const visibleTrips = useMemo(() => {
    if (selectedTripId === 'ALL') return plannedTrips;
    if (isSalesPlanMode) {
      return plannedTrips.filter(
        (t) =>
          resolveSalesDeliveryRound(t.baseZone || t.tripId) === selectedTripId ||
          t.tripId === selectedTripId
      );
    }
    return plannedTrips.filter((t) => t.tripId === selectedTripId);
  }, [plannedTrips, selectedTripId, isSalesPlanMode]);

  const visibleRawRows = useMemo(() => {
    if (selectedPostalCode === 'ALL') return baseFilteredRows;
    return baseFilteredRows.filter((r) => r.postalCode === selectedPostalCode);
  }, [baseFilteredRows, selectedPostalCode]);

  const filteredMappingsModal = useMemo(() => {
    if (!isMappingModalOpen) return [];
    const q = mappingSearch.trim().toLowerCase();
    return postalMappings
      .filter(
        (m) =>
          !q ||
          m.postalCode.includes(q) ||
          m.routeName.toLowerCase().includes(q) ||
          m.driverName.toLowerCase().includes(q) ||
          m.notes.toLowerCase().includes(q)
      )
      .sort((a, b) => {
        const routeCmp = compareRouteNameNatural(a.routeName, b.routeName);
        if (routeCmp !== 0) return routeCmp;
        return a.postalCode.localeCompare(b.postalCode, 'th', { numeric: true });
      });
  }, [isMappingModalOpen, postalMappings, mappingSearch]);

  const handleExportCsv = () => {
    if (activeRows.length === 0) return;
    const rowsWithTrips = activeRows.map((row) => {
      const trip = orderToTripMap.get(row.orderGroupKey || row.orderNumber);
      if (trip) {
        return {
          ...row,
          assignedRoute: getPersistableTripRoute(trip),
          assignedDriver: trip.driverName || trip.vehiclePlate || row.assignedDriver || '',
        };
      }
      return row;
    });
    const csvContent = buildExportOnlinePlanCsv(rowsWithTrips, routeAssignments, driverAssignments, {
      planDateIso: selectedPlanDate,
      skuRules,
    });
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `online-delivery-plan-${selectedPlanDate}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-2.5">
      {/* 1. Compact Header Card: Title + Date Picker + Primary Actions + Tools Dropdown */}
      <div
        onDragOver={(e) => {
          if (salesDragItem || !e.dataTransfer.types.includes('Files')) return;
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          if (salesDragItem || !e.dataTransfer.types.includes('Files')) return;
          e.preventDefault();
          setIsDragging(false);
          const dropped = e.dataTransfer.files?.[0];
          if (dropped) handleFileChange(dropped);
        }}
        className={`bg-white rounded-xl border transition-colors px-3 py-2 sm:px-3.5 sm:py-2.5 space-y-2.5 ${
          isDragging ? 'border-blue-500 bg-blue-50/40' : 'border-slate-200'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
          className="hidden"
          onChange={(e) => {
            handleFileChange(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <input
          ref={shopeeTaxFileInputRef}
          type="file"
          accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
          className="hidden"
          onChange={(e) => {
            void handleShopeeTaxFileChange(e.target.files?.[0]);
            e.target.value = '';
          }}
        />

        {/* Compact Single-Row Header Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-lg page-header-icon flex items-center justify-center shrink-0">
              <Truck className="w-4 h-4" />
            </div>
            <div className="flex items-baseline gap-1.5 min-w-0 flex-wrap">
              <h2 className="text-sm font-bold text-slate-900 tracking-tight whitespace-nowrap">
                {isSalesPlanMode ? 'แผนจัดส่งงานเซลล์ (≥ 400 แพค)' : 'แผนจัดส่งออนไลน์'}
              </h2>
              <span className="text-[11px] text-slate-400 whitespace-nowrap hidden sm:inline">
                {canUseSheets ? `· ${activeSheetTabName}` : '· ออฟไลน์'}
                {lastSyncedAt ? ` ${lastSyncedAt}` : ''}
              </span>
              {isSyncingInline && (
                <span className="text-[11px] font-medium text-blue-600 inline-flex items-center gap-1 whitespace-nowrap">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  <span>ซิงค์...</span>
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {/* Delivery Plan Date Picker + Inline Saved-Date Switcher */}
            <div className="inline-flex items-center gap-1 px-2 h-8 rounded-lg bg-slate-50 border border-slate-200">
              <Calendar
                className={`w-3.5 h-3.5 shrink-0 ${
                  isSalesPlanMode ? 'text-[#0F766E]' : 'text-blue-600'
                }`}
              />
              <input
                type="date"
                aria-label="รอบวันส่ง"
                value={selectedPlanDate}
                onChange={(e) => {
                  const nextDate = e.target.value || getTodayIsoLocal();
                  setSelectedPlanDate(nextDate);
                  setPendingRows((prev) => prev.map((r) => ({ ...r, planDate: nextDate })));
                  setSelectedPostalCode('ALL');
                  setSelectedTripId('ALL');
                }}
                className="bg-transparent text-[11px] font-bold text-slate-900 focus:outline-none cursor-pointer tabular-nums"
              />
              {savedDatesSummary.length > 0 && (
                <>
                  <span className="text-slate-300">|</span>
                  <select
                    aria-label="เลือกรอบวันที่บันทึกไว้"
                    value={
                      savedDatesSummary.some((d) => d.date === selectedPlanDate)
                        ? selectedPlanDate
                        : ''
                    }
                    onChange={(e) => {
                      const nextDate = e.target.value;
                      if (!nextDate) return;
                      setSelectedPlanDate(nextDate);
                      setSelectedPostalCode('ALL');
                      setSelectedTripId('ALL');
                      setOrderTripOverrides({});
                    }}
                    className="bg-transparent text-[11px] font-semibold text-slate-600 focus:outline-none cursor-pointer max-w-[104px] tabular-nums"
                  >
                    <option value="">รอบอื่น ({savedDatesSummary.length})</option>
                    {savedDatesSummary.slice(0, 14).map((d) => (
                      <option key={d.date} value={d.date}>
                        {formatThaiShortDate(d.date)} ({d.orderCount})
                      </option>
                    ))}
                  </select>
                </>
              )}
            </div>

            {!isSalesPlanMode && (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={isLoadingFile || isSavingToSheets}
                className="h-8 inline-flex items-center gap-1 px-2.5 rounded-lg bg-[#1D4ED8] hover:bg-blue-700 text-white text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                title="อัปโหลดไฟล์คำสั่งซื้อจาก BigSeller (.xlsx / .csv)"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>BigSeller</span>
              </button>
            )}

            {!isSalesPlanMode && (
              <button
                type="button"
                onClick={() => shopeeTaxFileInputRef.current?.click()}
                disabled={isLoadingShopeeTaxFile}
                className="h-8 inline-flex items-center gap-1 px-2.5 rounded-lg bg-orange-50 hover:bg-orange-100 text-orange-800 border border-orange-200 text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 tabular-nums"
                title="อัปโหลดไฟล์คำสั่งซื้อจาก Shopee (.csv / .xlsx) เพื่อจับคู่ข้อมูลขอใบกำกับภาษี"
              >
                {isLoadingShopeeTaxFile ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-orange-600" />
                ) : (
                  <Receipt className="w-3.5 h-3.5 text-orange-600" />
                )}
                <span>
                  ใบกำกับภาษี
                  {datasetSummary.totalPlanTaxMatched > 0
                    ? ` (${datasetSummary.totalPlanTaxMatched})`
                    : taxInvoiceRecords.length > 0
                    ? ` (${taxInvoiceRecords.length})`
                    : ''}
                </span>
              </button>
            )}

            {datasetSummary.totalWaterStops > 0 && (
              <button
                type="button"
                onClick={handleRunAutoRoute}
                className="h-8 inline-flex items-center gap-1 px-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                title={
                  isSalesPlanMode
                    ? 'จัดเรียงออเดอร์งานเซลล์ลงเที่ยวรถ 4 รอบอัตโนมัติ'
                    : 'จัดเรียงงานยกยอดและ SLA จับคู่รถประจำสาย และแตกคันอัตโนมัติ'
                }
              >
                <Wand2 className="w-3.5 h-3.5" />
                <span>{isSalesPlanMode ? 'จัดเที่ยว 4 รอบ' : 'จัดรถอัตโนมัติ'}</span>
              </button>
            )}

            {fleetVehicles.length > 0 && (
              <button
                type="button"
                onClick={() => setIsFleetAvailabilityOpen((prev) => !prev)}
                className={`h-8 inline-flex items-center gap-1 px-2 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                  isFleetAvailabilityOpen
                    ? isSalesPlanMode
                      ? 'bg-teal-50 text-[#0F766E] border-teal-300'
                      : 'bg-blue-50 text-[#1D4ED8] border-blue-300'
                    : availableTodayCount < readyStatusFleetVehicles.length
                    ? 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100/70'
                    : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-200'
                }`}
                title={
                  isSalesPlanMode
                    ? 'ติ๊กเลือกรถที่พร้อมออกวิ่งสำหรับแผนจัดส่งงานเซลล์ (แยกตั้งค่าจากรถออนไลน์)'
                    : 'ติ๊กเลือกรถที่พร้อมออกวิ่งสำหรับแผนจัดส่งออนไลน์ (แยกตั้งค่าจากรถงานเซลล์)'
                }
              >
                <Truck
                  className={`w-3.5 h-3.5 ${
                    isSalesPlanMode ? 'text-[#0F766E]' : 'text-[#1D4ED8]'
                  }`}
                />
                <span>
                  {isSalesPlanMode ? 'รถงานเซลล์' : 'รถออนไลน์'} ({availableTodayCount}/
                  {readyStatusFleetVehicles.length})
                </span>
              </button>
            )}

            {isSalesPlanMode && (
              <button
                id="btn-sales-print-picklist"
                type="button"
                onClick={() => setIsSalesPickListModalOpen(true)}
                title="รวมออเดอร์เป็นใบ Pick List เลือกพิมพ์ได้ครั้งละมากกว่า 1 รอบ (รอบ 1–4) พร้อมไฮไลท์น้ำฮาวาย"
                className="h-8 inline-flex items-center gap-1.5 px-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums"
              >
                <Printer className="w-3.5 h-3.5 shrink-0" />
                <span>พิมพ์แผนจัดส่ง</span>
              </button>
            )}

            {canUseSheets && !isFullPlanHistoryLoaded && (
              <button
                type="button"
                onClick={() =>
                  void loadFromGoogleSheets(false, 'plan_only', {
                    includeAllHistory: true,
                    bypassMutationGuard: true,
                  })
                }
                disabled={isLoadingSheets}
                className="h-8 inline-flex items-center gap-1 px-2.5 rounded-lg bg-slate-50 hover:bg-blue-50 text-[#12376A] border border-slate-200 hover:border-blue-200 text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                title="กำลังแสดงข้อมูล 14 วันล่าสุด (โหมดประหยัดโควต้า) — กดเพื่อโหลดประวัติทั้งหมด"
              >
                <History className="w-3.5 h-3.5 text-[#1D5297]" />
                <span>โหลดประวัติทั้งหมด</span>
              </button>
            )}

            {canUseSheets && (
              <button
                type="button"
                onClick={() => loadFromGoogleSheets(false)}
                disabled={isLoadingSheets}
                className="w-8 h-8 inline-flex items-center justify-center rounded-lg bg-white hover:bg-slate-50 text-slate-600 border border-slate-200 transition-colors cursor-pointer disabled:opacity-50 shrink-0"
                title="ดึงข้อมูลล่าสุดจากฐานข้อมูล"
                aria-label="รีเฟรชข้อมูล"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${isLoadingSheets ? 'animate-spin text-blue-600' : ''}`}
                />
              </button>
            )}

            {/* Secondary Settings & Export Dropdown */}
            <div ref={toolsMenuRef} className="relative shrink-0">
              <button
                type="button"
                onClick={() => setIsToolsMenuOpen((prev) => !prev)}
                aria-expanded={isToolsMenuOpen}
                className={`h-8 inline-flex items-center gap-1 px-2 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  isToolsMenuOpen
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-200'
                }`}
                title="ตั้งค่าตัวคูณ SKU, สาย ปณ. และส่งออกข้อมูล"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>เครื่องมือ</span>
                {detectedDuplicateRowCount > 0 && (
                  <span
                    className={`px-1 py-0.5 rounded text-[10px] font-bold tabular-nums ${
                      isToolsMenuOpen ? 'bg-rose-500 text-white' : 'bg-rose-100 text-rose-700'
                    }`}
                  >
                    ซ้ำ {detectedDuplicateRowCount}
                  </span>
                )}
                <ChevronDown className="w-3 h-3 opacity-70" />
              </button>

              {isToolsMenuOpen && (
                <div className="absolute right-0 top-full mt-1.5 w-60 bg-white rounded-xl border border-slate-200 shadow-lg shadow-slate-900/10 py-1.5 z-30">
                  <button
                    type="button"
                    onClick={() => {
                      setIsToolsMenuOpen(false);
                      setIsSkuModalOpen(true);
                    }}
                    className="w-full px-3.5 py-2 text-left text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-2">
                      <SlidersHorizontal className="w-3.5 h-3.5 text-blue-600" />
                      <span>ตัวคูณแพค SKU</span>
                    </span>
                    <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                      {skuRules.length}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setIsToolsMenuOpen(false);
                      setIsMappingModalOpen(true);
                    }}
                    className="w-full px-3.5 py-2 text-left text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-2">
                      <BookmarkCheck className="w-3.5 h-3.5 text-blue-600" />
                      <span>ตั้งค่าสาย ปณ.</span>
                    </span>
                    <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                      {postalMappings.length}
                    </span>
                  </button>

                  <div className="my-1 border-t border-slate-100" />

                  <button
                    type="button"
                    onClick={() => {
                      setIsToolsMenuOpen(false);
                      void handleCleanupDuplicateRows();
                    }}
                    disabled={isCleaningDuplicates}
                    className={`w-full px-3.5 py-2 text-left text-xs font-semibold flex items-center justify-between gap-2 cursor-pointer disabled:opacity-50 ${
                      detectedDuplicateRowCount > 0
                        ? 'text-rose-700 hover:bg-rose-50'
                        : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2">
                      {isCleaningDuplicates ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-rose-600" />
                      ) : (
                        <Trash2
                          className={`w-3.5 h-3.5 ${
                            detectedDuplicateRowCount > 0 ? 'text-rose-600' : 'text-slate-500'
                          }`}
                        />
                      )}
                      <span>ตรวจและล้างออเดอร์ซ้ำ</span>
                    </span>
                    {detectedDuplicateRowCount > 0 && (
                      <span className="text-[11px] font-mono font-bold text-rose-700 tabular-nums">
                        {detectedDuplicateRowCount}
                      </span>
                    )}
                  </button>

                  {activeRows.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsToolsMenuOpen(false);
                        handleExportCsv();
                      }}
                      className="w-full px-3.5 py-2 text-left text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5 text-slate-500" />
                      <span>ส่งออก CSV แผนวันนี้</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Daily Fleet Availability Picker Panel (per selectedPlanDate) */}
        {isFleetAvailabilityOpen && fleetVehicles.length > 0 && (
          <div className="pt-3 border-t border-slate-200 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <div className="text-xs font-bold text-slate-900 flex items-center flex-wrap gap-x-2 gap-y-0.5">
                  <span>
                    เลือกรถที่ออกวิ่งรอบวันที่ {formatThaiShortDate(selectedPlanDate)} (
                    {isSalesPlanMode ? 'แผนงานเซลล์' : 'แผนออนไลน์'}) · พร้อมวิ่ง{' '}
                    <span
                      className={`font-mono tabular-nums ${
                        isSalesPlanMode ? 'text-[#0F766E]' : 'text-[#1D4ED8]'
                      }`}
                    >
                      {availableTodayCount}/{readyStatusFleetVehicles.length}
                    </span>{' '}
                    คัน
                  </span>
                  {vehiclesInheritedFromDate && (
                    <span className="text-[11px] font-medium text-blue-700">
                      (ยกค่าเริ่มต้นจากวันที่ {formatThaiShortDate(vehiclesInheritedFromDate)})
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  การตั้งค่ารถชุดนี้แยกอิสระระหว่าง &ldquo;รถออนไลน์&rdquo; และ &ldquo;รถงานเซลล์&rdquo; —
                  เอาเครื่องหมายถูกออกหากคนขับลาหยุดหรือรถติดงานอื่น ระบบจะยกบันทึกวันก่อนมาเป็นค่าเริ่มต้นให้อัตโนมัติ
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                {!vehiclesInheritedFromDate && latestPriorVehicleDate && (
                  <button
                    type="button"
                    onClick={handleApplyPriorDayVehicles}
                    className="px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-[#1D4ED8] text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                    title={`ดึงรายการรถที่บันทึกไว้ของวันที่ ${formatThaiShortDate(latestPriorVehicleDate)}`}
                  >
                    ใช้ค่าจากวันก่อน
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleSetAllVehiclesAvailableToday(true)}
                  className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                >
                  เลือกทุกคัน
                </button>
                <button
                  type="button"
                  onClick={() => handleSetAllVehiclesAvailableToday(false)}
                  className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                >
                  ไม่เลือกทั้งหมด
                </button>
                <button
                  type="button"
                  onClick={() => setIsFleetAvailabilityOpen(false)}
                  className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                  aria-label="ปิดหน้าต่างเลือกรถวันนี้"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {readyStatusFleetVehicles.length === 0 ? (
              <div className="text-xs text-slate-500 py-2">
                ไม่พบรถที่สถานะ &ldquo;พร้อมใช้งาน&rdquo; ในเมนูจัดการรถ
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
                {readyStatusFleetVehicles.map((v) => {
                  const isChecked = !todayUnavailableSet.has(v.id);
                  const hasRoutes = v.assignedRoutes && v.assignedRoutes.length > 0;
                  const hasZips = v.assignedPostalCodes && v.assignedPostalCodes.length > 0;
                  return (
                    <label
                      key={v.id}
                      className={`flex items-start gap-2.5 p-2.5 rounded-xl border transition-colors cursor-pointer select-none ${
                        isChecked
                          ? 'bg-white border-slate-200 hover:border-blue-300'
                          : 'bg-slate-50 border-slate-200/70 opacity-60'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => handleToggleVehicleAvailableToday(v.id)}
                        className="mt-0.5 w-4 h-4 rounded border-slate-300 text-[#1D4ED8] focus:ring-blue-500 shrink-0"
                      />
                      <div className="min-w-0 flex-1 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-slate-900 truncate">
                            {v.plateNumber}
                            {v.driverName ? ` · ${v.driverName}` : ''}
                          </span>
                          <span
                            className={`text-[11px] whitespace-nowrap shrink-0 ${
                              v.routeRole === 'backup'
                                ? 'font-bold text-amber-700'
                                : 'font-semibold text-[#1D4ED8]'
                            }`}
                          >
                            {v.routeRole === 'backup' ? 'รถเสริม' : 'ประจำสาย'}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                          {hasRoutes
                            ? v.assignedRoutes!.join(', ')
                            : 'ยังไม่กำหนดสายประจำ (รับงานทั่วไป)'}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 mt-0.5 tabular-nums flex items-center gap-1.5 flex-wrap">
                          <span>
                            ลิมิต {v.maxStopsPerDay ?? 45} จุด / {v.maxPacksPerDay ?? 450} แพค
                          </span>
                          {hasZips && (
                            <span className="text-[#1D4ED8]">
                              · ปณ. {v.assignedPostalCodes!.join(', ')}
                            </span>
                          )}
                        </div>
                      </div>
                    </label>
                  );
                })}
              </div>
            )}

            {nonReadyFleetVehicles.length > 0 && (
              <div className="text-[11px] text-slate-500 pt-1 border-t border-slate-100">
                ข้ามอัตโนมัติ (กำลังซ่อม / พักใช้งาน {nonReadyFleetVehicles.length} คัน):{' '}
                {nonReadyFleetVehicles
                  .map(
                    (v) =>
                      `${v.plateNumber}${
                        v.status === 'maintenance' ? ' (กำลังซ่อม)' : ' (พักใช้งาน)'
                      }`
                  )
                  .join(' · ')}
              </div>
            )}
          </div>
        )}

        {/* Shopee Tax Invoice Upload & Match Summary Banner */}
        {!isSalesPlanMode && shopeeTaxUploadSummary && (
          <div className="rounded-xl border border-orange-200 bg-orange-50/70 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-orange-100 text-orange-700 flex items-center justify-center shrink-0 mt-0.5">
                <Receipt className="w-4 h-4" />
              </div>
              <div className="min-w-0 text-xs space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-bold text-slate-900">
                    อัปโหลดไฟล์ใบกำกับภาษี Shopee แล้ว
                  </span>
                  <span className="font-mono text-[11px] text-slate-600 truncate max-w-xs">
                    {shopeeTaxUploadSummary.fileName} · {shopeeTaxUploadSummary.formatLabel}
                  </span>
                  {shopeeTaxUploadSummary.syncedToSheets && (
                    <span className="text-[11px] font-semibold text-emerald-700">
                      · บันทึกลงชีต OnlineTaxInvoices แล้ว
                    </span>
                  )}
                </div>
                <div className="text-slate-700 flex items-center gap-x-2.5 gap-y-0.5 flex-wrap tabular-nums">
                  <span>
                    อ่านทั้งหมด{' '}
                    <strong className="font-mono">{shopeeTaxUploadSummary.totalUniqueOrders}</strong>{' '}
                    ออเดอร์ ({shopeeTaxUploadSummary.totalRows} แถว)
                  </span>
                  <span>
                    · พบขอใบกำกับภาษี{' '}
                    <strong className="font-mono text-orange-700">
                      {shopeeTaxUploadSummary.taxOrdersFound}
                    </strong>{' '}
                    ออเดอร์
                  </span>
                  <span>
                    · จับคู่ในรอบวันนี้{' '}
                    <strong className="font-mono text-[#1D4ED8]">
                      {shopeeTaxUploadSummary.matchedInCurrentPlan}
                    </strong>{' '}
                    ออเดอร์
                  </span>
                  {shopeeTaxUploadSummary.savedForFuture > 0 && (
                    <span className="text-slate-600">
                      · เก็บรอจับคู่ล่วงหน้า{' '}
                      <strong className="font-mono">{shopeeTaxUploadSummary.savedForFuture}</strong>{' '}
                      ออเดอร์
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {shopeeTaxUploadSummary.matchedInCurrentPlan > 0 && (
                <button
                  type="button"
                  onClick={() => setSlaFilter(slaFilter === 'tax_invoice' ? 'ALL' : 'tax_invoice')}
                  className="px-3 py-1.5 rounded-lg bg-[#1D4ED8] hover:bg-blue-700 text-white text-xs font-bold cursor-pointer whitespace-nowrap"
                >
                  {slaFilter === 'tax_invoice' ? 'แสดงทั้งหมด' : 'กรองเฉพาะขอใบกำกับภาษี'}
                </button>
              )}
              <button
                type="button"
                onClick={() => setShopeeTaxUploadSummary(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-orange-100/70 cursor-pointer"
                aria-label="ปิดแถบสรุปใบกำกับภาษี"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Saved Dates Quick Switcher moved inline into the Date Picker bar above (1A) */}

        {/* Pending Upload Review & Save to Google Sheets Bar */}
        {isPreviewingUpload && (
          <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-3.5 sm:p-4 space-y-3">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-950">
                    <CloudUpload className="w-4 h-4 text-[#1D4ED8] shrink-0" />
                    <span>
                      ไฟล์พร้อมบันทึกลง Google Sheets รอบวันที่ {formatThaiShortDate(selectedPlanDate)}
                    </span>
                  </span>
                  <span className="text-[11px] font-mono text-slate-600 truncate max-w-xs">
                    {pendingFileName} · {detectedEncoding}
                  </span>
                </div>
                <div className="text-xs text-slate-700 flex items-center gap-x-2.5 gap-y-1 flex-wrap tabular-nums">
                  <span>
                    พร้อมบันทึก:{' '}
                    <strong className="font-mono text-[#1D4ED8]">{pendingUploadStats.willSaveCount}</strong>{' '}
                    แถว
                  </span>
                  {mergedUploadResult.existingCarryoverRowCount > 0 && (
                    <span className="text-indigo-700 font-semibold">
                      · รวมงานยกยอดเดิม{' '}
                      <strong className="font-mono">
                        {mergedUploadResult.existingCarryoverRowCount}
                      </strong>{' '}
                      แถวแล้ว
                    </span>
                  )}
                  {pendingUploadStats.unmaskUpgradeCount > 0 && (
                    <span className="text-emerald-700 font-semibold">
                      · อัปเดตปลดปกปิด (**** → มีที่อยู่แล้ว){' '}
                      <strong className="font-mono">{pendingUploadStats.unmaskUpgradeCount}</strong> แถว
                    </span>
                  )}
                  {pendingUploadStats.autoCarryoverCount > 0 && (
                    <span className="text-indigo-700 font-semibold">
                      · เชื่อมงานค้างวันก่อนอัตโนมัติ{' '}
                      <strong className="font-mono">{pendingUploadStats.autoCarryoverCount}</strong> แถว
                    </span>
                  )}
                  {pendingUploadStats.skippedCompletedCount > 0 && (
                    <span className="text-emerald-700 font-semibold">
                      · ข้ามที่ส่งสำเร็จแล้ว{' '}
                      <strong className="font-mono">{pendingUploadStats.skippedCompletedCount}</strong> แถว
                    </span>
                  )}
                  {pendingUploadStats.duplicateCount > 0 && (
                    <span className="text-slate-500">
                      · ตัดซ้ำอัตโนมัติ <strong className="font-mono">{pendingUploadStats.duplicateCount}</strong>
                    </span>
                  )}
                  {pendingUploadStats.newMasked > 0 && (
                    <span className="text-amber-700">
                      · รอเปิดที่อยู่ (****){' '}
                      <strong className="font-mono">{pendingUploadStats.newMasked}</strong> แถว
                    </span>
                  )}
                  {pendingUploadStats.newNonWater > 0 && (
                    <span className="text-slate-600">
                      · ไม่ใช่น้ำดื่ม{' '}
                      <strong className="font-mono">{pendingUploadStats.newNonWater}</strong> แถว
                    </span>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 flex-wrap shrink-0">
                <button
                  type="button"
                  onClick={handleSavePendingToSheets}
                  disabled={
                    isSavingToSheets || !canUseSheets || pendingUploadStats.willSaveCount === 0
                  }
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#1D4ED8] hover:bg-blue-700 text-white text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  {isSavingToSheets ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>กำลังบันทึก...</span>
                    </>
                  ) : (
                    <>
                      <CloudUpload className="w-4 h-4" />
                      <span>บันทึกลง Google Sheets ({pendingUploadStats.willSaveCount} แถว)</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPendingRows([]);
                    setPendingFileName('');
                    setSelectedPostalCode('ALL');
                    setSelectedTripId('ALL');
                    setOrderTripOverrides({});
                  }}
                  disabled={isSavingToSheets}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-white hover:bg-rose-50 text-slate-600 hover:text-rose-700 border border-slate-200 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>ยกเลิกไฟล์นี้</span>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-2 border-t border-blue-200/70 text-xs text-slate-700">
              <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={skipMaskedOnSave}
                  onChange={(e) => setSkipMaskedOnSave(e.target.checked)}
                  className="w-3.5 h-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                <span>ข้ามรายการปกปิดที่อยู่ (****) รออัปโหลดใหม่เมื่อเปิดที่อยู่</span>
              </label>

              <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={skipNonWaterOnSave}
                  onChange={(e) => setSkipNonWaterOnSave(e.target.checked)}
                  className="w-3.5 h-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                <span>แยกสินค้าไม่ใช่น้ำดื่มออก (เช่น SUNFOOD)</span>
              </label>

              <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={rememberRoutesOnSave}
                  onChange={(e) => setRememberRoutesOnSave(e.target.checked)}
                  className="w-3.5 h-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                <span>จำการจับคู่รหัสไปรษณีย์ → สายรถ สำหรับวันถัดไป</span>
              </label>
            </div>
          </div>
        )}

        {/* Missing-In-Latest-Upload Alert Banner for Carryover/Saved Orders */}
        {isPreviewingUpload && mergedUploadResult.missingFromUploadOrderCount > 0 && (
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" />
            <div className="leading-relaxed">
              <span className="font-bold">
                พบออเดอร์ยกยอด/บันทึกไว้ล่วงหน้าจำนวน{' '}
                <span className="font-mono tabular-nums">
                  {mergedUploadResult.missingFromUploadOrderCount}
                </span>{' '}
                รายการ ที่ไม่ปรากฏในไฟล์ BigSeller วันนี้
              </span>{' '}
              (ลูกค้าอาจยกเลิกคำสั่งซื้อหรือจัดส่งไปแล้ว) — ระบบติดป้าย{' '}
              <strong className="text-[#D97706]">&ldquo;ไม่พบในไฟล์วันนี้ (เช็กสถานะ)&rdquo;</strong>{' '}
              ไว้ให้ตรวจสอบก่อนปล่อยรถ สามารถเปลี่ยนสถานะเป็น &ldquo;ยกเลิก&rdquo; ได้ทันทีในตารางด้านล่าง
            </div>
          </div>
        )}

        {/* Scientific Notation Warning Banner (shown only when real E+ corruption is detected) */}
        {datasetSummary.scientificNotationRows > 0 && (
          <div className="p-3 rounded-xl bg-amber-50/80 border border-amber-200 text-xs text-amber-900 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div className="leading-relaxed">
              <span className="font-bold">
                พบเลขออเดอร์แบบตัวเลขย่อ (E+) จำนวน {datasetSummary.scientificNotationRows} แถว
              </span>{' '}
              (มักเกิดจากการเปิดเซฟ CSV ผ่าน Excel ในออเดอร์ Lazada / TikTok / LINE) —
              ระบบป้องกันการรวมผิดลูกค้าด้วยคีย์ผสม <em>เลขออเดอร์ + ชื่อผู้รับ + รหัสไปรษณีย์</em>{' '}
              ให้แล้ว แนะนำให้ Export จาก BigSeller เป็นไฟล์ <strong>.xlsx</strong> โดยตรงเพื่อให้เลขคำสั่งซื้อและเบอร์โทรครบทุกหลัก
            </div>
          </div>
        )}

        {uploadError && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{uploadError}</span>
          </div>
        )}
      </div>

      {/* 1A: Prior-Day Unfinished & Deferred Orders Auto-Detection Banner */}
      <CarryoverPullBanner
        selectedPlanDate={selectedPlanDate}
        priorDateGroups={priorDayCarryoverGroups}
        isPulling={isRollingOver}
        formatThaiShortDate={formatThaiShortDate}
        onPullOrders={handlePullPriorDayOrders}
      />

      {/* Empty State when no data on selected date, no staged upload, no prior-day unassigned, no MC inbox, and no preserved cancelled orders */}
      {activeRows.length === 0 &&
      mcInboxOrdersAllDates.length === 0 &&
      priorDayUnassignedEntries.length === 0 &&
      allCancelledOrdersArchive.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-8 sm:p-12 text-center space-y-4">
          <div
            className={`w-12 h-12 rounded-2xl flex items-center justify-center mx-auto ${
              isSalesPlanMode ? 'bg-teal-50 text-[#0F766E]' : 'bg-slate-100 text-slate-500'
            }`}
          >
            {isSalesPlanMode ? <Truck className="w-6 h-6" /> : <Upload className="w-6 h-6" />}
          </div>
          <div className="max-w-lg mx-auto space-y-1.5">
            <h3 className="text-base font-bold text-slate-900">
              {isSalesPlanMode
                ? `ยังไม่มีออเดอร์งานเซลล์ (≥ 400 แพค) สำหรับวันที่ ${formatThaiShortDate(selectedPlanDate)}`
                : `ยังไม่มีข้อมูลแผนจัดส่งออนไลน์สำหรับวันที่ ${formatThaiShortDate(selectedPlanDate)}`}
            </h3>
            <p className="text-xs text-slate-500 leading-relaxed">
              {isSalesPlanMode
                ? 'ออเดอร์ที่พนักงานขายทีม Preorder และ Motocycle คีย์เข้ามา (สถานะรอดำเนินการ / ยืนยันแล้ว) ที่มีจำนวนสินค้าหลักตั้งแต่ 400 แพคขึ้นไป จะวิ่งเข้าคิวรอจัดแผนโดยอัตโนมัติ (ออเดอร์ที่น้อยกว่า 400 แพคจะไปอยู่ที่แถบงานพ่วงของแผนออนไลน์)'
                : 'อัปโหลดไฟล์ที่ Export จาก BigSeller (.xlsx หรือ .csv) ระบบจะแปลงหน่วยแพคจริงจาก SKU, แยกสินค้าไม่ใช่น้ำดื่มและออเดอร์ปิดบังที่อยู่ (****), คำนวณลำดับความด่วน SLA 3–7 วันทำการ (จ.–ส.), และจัดสายรถตามลิมิต 45 จุด / 450 แพคให้อัตโนมัติ'}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            {isSalesPlanMode ? (
              canUseSheets && (
                <button
                  type="button"
                  onClick={() => void loadFromGoogleSheets(false)}
                  disabled={isLoadingSheets}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#0F766E] hover:bg-teal-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-4 h-4 ${isLoadingSheets ? 'animate-spin' : ''}`} />
                  <span>ดึงออเดอร์งานเซลล์ล่าสุด</span>
                </button>
              )
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isLoadingFile}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#1D4ED8] hover:bg-blue-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  <Upload className="w-4 h-4" />
                  <span>เลือกไฟล์ BigSeller (.xlsx / .csv)</span>
                </button>
              </>
            )}
          </div>
        </div>
      ) : (
        <>
          {/* 2A: Compact 1-Line Summary Strip */}
          <div className="bg-white rounded-xl border border-slate-200 px-3 py-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] tabular-nums">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="inline-flex items-baseline gap-1.5">
                <span className="text-slate-500">จัดลงรถแล้ว</span>
                <strong className="text-sm font-mono font-bold text-slate-900">
                  {datasetSummary.totalWaterStops}
                </strong>
                <span className="text-slate-500">จุด</span>
                <span className="text-slate-300">·</span>
                <strong className="text-sm font-mono font-bold text-[#1D4ED8]">
                  {datasetSummary.totalWaterPacks.toLocaleString()}
                </strong>
                <span className="text-slate-500">แพค</span>
              </span>

              <span className="text-slate-200 hidden sm:inline">|</span>

              <span className="inline-flex items-baseline gap-1.5">
                <span className="text-slate-500">รถ</span>
                <strong className="text-sm font-mono font-bold text-slate-900">
                  {datasetSummary.tripCount}
                </strong>
                <span className="text-slate-500">คัน</span>
                {datasetSummary.overloadedTrips > 0 && (
                  <span className="font-bold text-[#DC2626]">
                    (เกินลิมิต {datasetSummary.overloadedTrips})
                  </span>
                )}
              </span>

              {(datasetSummary.unassignedOrderCount > 0 || priorDayUnassignedEntries.length > 0) && (
                <>
                  <span className="text-slate-200 hidden sm:inline">|</span>
                  <button
                    type="button"
                    onClick={() => setViewMode('unassigned')}
                    className="inline-flex items-baseline gap-1 text-amber-700 font-bold hover:underline cursor-pointer whitespace-nowrap"
                    title="เปิดแถบรอจัดแผนเพื่อจับคู่ออเดอร์ BigSeller ลงรถ"
                  >
                    <span>รอจัดแผน</span>
                    <strong className="font-mono text-sm">
                      {datasetSummary.unassignedOrderCount}
                    </strong>
                    {datasetSummary.unassignedPacks > 0 && (
                      <span className="font-mono font-semibold">
                        ({datasetSummary.unassignedPacks.toLocaleString()} แพค)
                      </span>
                    )}
                  </button>
                </>
              )}

              <span className="text-slate-200 hidden sm:inline">|</span>

              <button
                type="button"
                onClick={() => setSlaFilter(slaFilter === 'critical' ? 'ALL' : 'critical')}
                className={`cursor-pointer transition-colors whitespace-nowrap ${
                  slaFilter === 'critical'
                    ? 'text-[#DC2626] font-extrabold underline underline-offset-4'
                    : datasetSummary.criticalCount > 0
                    ? 'text-[#DC2626] font-bold hover:underline'
                    : 'text-slate-400 font-medium'
                }`}
                title="คลิกเพื่อกรองเฉพาะออเดอร์ด่วนวิกฤต (5–7+ วันทำการ)"
              >
                ด่วน SLA {datasetSummary.criticalCount}
              </button>

              {datasetSummary.dueSoonCount > 0 && (
                <button
                  type="button"
                  onClick={() => setSlaFilter(slaFilter === 'due_soon' ? 'ALL' : 'due_soon')}
                  className={`cursor-pointer transition-colors whitespace-nowrap ${
                    slaFilter === 'due_soon'
                      ? 'text-[#D97706] font-extrabold underline underline-offset-4'
                      : 'text-[#D97706] font-semibold hover:underline'
                  }`}
                  title="คลิกเพื่อกรองเฉพาะออเดอร์ควรออกวันนี้ (3–4 วันทำการ)"
                >
                  ควรออก {datasetSummary.dueSoonCount}
                </button>
              )}

              {datasetSummary.carryoverCount > 0 && (
                <span className="text-indigo-700 font-semibold whitespace-nowrap">
                  ยกยอด {datasetSummary.carryoverCount}
                </span>
              )}

              {datasetSummary.taxInvoiceCount > 0 && (
                <button
                  type="button"
                  onClick={() => setSlaFilter(slaFilter === 'tax_invoice' ? 'ALL' : 'tax_invoice')}
                  className={`cursor-pointer transition-colors whitespace-nowrap ${
                    slaFilter === 'tax_invoice'
                      ? 'text-blue-700 font-extrabold underline underline-offset-4'
                      : 'text-blue-700 font-semibold hover:underline'
                  }`}
                  title="คลิกเพื่อกรองเฉพาะออเดอร์ขอใบกำกับภาษี"
                >
                  ใบกำกับภาษี {datasetSummary.taxInvoiceCount}
                </button>
              )}

              {!isSalesPlanMode && mcInboxOrdersAllDates.length > 0 && (
                <button
                  type="button"
                  onClick={() => setViewMode('mc_inbox')}
                  className="text-cyan-700 font-bold hover:underline cursor-pointer whitespace-nowrap"
                >
                  งานพ่วง {mcInboxOrdersAllDates.length}
                </button>
              )}

              {datasetSummary.maskedOrderCount > 0 && (
                <button
                  type="button"
                  onClick={() => setViewMode('held_excluded')}
                  className="text-amber-600 font-semibold hover:underline cursor-pointer whitespace-nowrap"
                >
                  รอเปิดที่อยู่ {datasetSummary.maskedOrderCount}
                </button>
              )}

              {urgentCancelledSummary.orders.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setIsCancelledPanelExpanded((prev) => !prev)}
                  className="text-rose-700 font-bold hover:underline cursor-pointer whitespace-nowrap"
                >
                  ยกเลิกวันนี้ {urgentCancelledSummary.orders.length}
                  {urgentCancelledSummary.unackedCount > 0
                    ? ` (รอรถรับทราบ ${urgentCancelledSummary.unackedCount})`
                    : ' (รับทราบครบ)'}
                </button>
              ) : allCancelledOrdersArchive.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setViewMode('cancelled_archive')}
                  className="text-rose-700 font-semibold hover:underline cursor-pointer whitespace-nowrap"
                >
                  คลังยกเลิก {allCancelledOrdersArchive.length}
                </button>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {slaFilter !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => setSlaFilter('ALL')}
                  className="inline-flex items-center gap-1 h-8 px-2 rounded-lg text-[11px] font-bold text-blue-700 hover:bg-blue-50 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <span>
                    กำลังกรอง:{' '}
                    {slaFilter === 'critical'
                      ? 'ด่วน SLA'
                      : slaFilter === 'due_soon'
                      ? 'ควรออกวันนี้'
                      : slaFilter === 'tax_invoice'
                      ? 'ขอใบกำกับภาษี'
                      : 'ปกติ'}
                  </span>
                  <X className="w-3.5 h-3.5" />
                </button>
              )}

              {(() => {
                // Use unfiltered fullGroupedDataset so active search/status/platform/SLA filters
                // and masked (****) orders are NEVER accidentally dropped on end-of-day rollover!
                const seenKeys = new Set<string>();
                const allUnfinishedToday: OnlineGroupedOrder[] = [];
                const pushIfUnfinished = (ord: OnlineGroupedOrder) => {
                  if (!isUnfinishedOnlineStatus(ord.deliveryStatus)) return;
                  const k = ord.orderGroupKey || ord.orderNumber;
                  if (seenKeys.has(k)) return;
                  seenKeys.add(k);
                  allUnfinishedToday.push(ord);
                };

                fullGroupedDataset.waterOrders.forEach(pushIfUnfinished);
                fullGroupedDataset.deferredOrders.forEach(pushIfUnfinished);
                fullGroupedDataset.maskedOrders.forEach(pushIfUnfinished);

                const maskedUnfinishedCount = fullGroupedDataset.maskedOrders.filter((o) =>
                  isUnfinishedOnlineStatus(o.deliveryStatus)
                ).length;

                if (allUnfinishedToday.length === 0) return null;
                return (
                  <button
                    type="button"
                    onClick={() =>
                      setRolloverModalState({
                        title: `ปิดรอบวันที่ ${formatThaiShortDate(selectedPlanDate)} · ยกยอดงานที่ส่งไม่หมด`,
                        subtitle: `รวมออเดอร์ที่ยังจัดส่งไม่สำเร็จ งานค้าง${
                          maskedUnfinishedCount > 0
                            ? ` และรอเปิดที่อยู่ (${maskedUnfinishedCount} จุด)`
                            : ''
                        } ทั้งหมดในวันที่ ${formatThaiShortDate(selectedPlanDate)} (ไม่ถูกตัดตามตัวกรองหน้าจอ)`,
                        orders: allUnfinishedToday,
                      })
                    }
                    disabled={isRollingOver || isSyncingInline}
                    className="inline-flex items-center justify-center gap-1.5 h-8 px-2.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 tabular-nums"
                    title="ปิดรอบวัน · ยกยอดออเดอร์ที่ยังจัดส่งไม่สำเร็จทั้งหมดของวันนี้ (รวมงานค้างและรอเปิดที่อยู่) ไปจัดแผนวันถัดไป"
                  >
                    <ArrowRightCircle className="w-3.5 h-3.5" />
                    <span>ปิดรอบวัน ({allUnfinishedToday.length})</span>
                  </button>
                );
              })()}
            </div>
          </div>

          {/* Realtime Urgent Cancellation & Driver Acknowledgement Tracker Panel */}
          {urgentCancelledSummary.orders.length > 0 && (
            <div className="bg-white rounded-2xl border border-rose-200 shadow-xs overflow-hidden">
              <div className="px-4 py-3 bg-rose-50/90 border-b border-rose-200/80 flex flex-wrap items-center justify-between gap-2.5">
                <button
                  type="button"
                  onClick={() => setIsCancelledPanelExpanded((prev) => !prev)}
                  className="flex items-center gap-2.5 text-left cursor-pointer min-w-0"
                >
                  <div className="w-8 h-8 rounded-lg bg-rose-600 text-white flex items-center justify-center shrink-0">
                    <AlertOctagon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-xs sm:text-sm font-bold text-rose-950">
                        รายการยกเลิกด่วน · นำออกจากแผนแล้ว ({urgentCancelledSummary.orders.length}{' '}
                        ออเดอร์ · คืนคลัง{' '}
                        <span className="tabular-nums">
                          {urgentCancelledSummary.totalPacks.toLocaleString()}
                        </span>{' '}
                        แพค)
                      </h3>
                      {urgentCancelledSummary.unackedCount > 0 ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-100 border border-amber-300 text-amber-900 text-[11px] font-bold">
                          <BellRing className="w-3 h-3" />
                          รอคนขับรับทราบ {urgentCancelledSummary.unackedCount} รายการ
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-100 border border-emerald-300 text-emerald-800 text-[11px] font-bold">
                          <CheckCircle2 className="w-3 h-3" />
                          คนขับรับทราบครบแล้ว
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-rose-800/80 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span>
                        {urgentCancelledSummary.unackedCount > 0
                          ? 'ระบบซิงค์สถานะการกดรับทราบจากรถอัตโนมัติทุก 12 วินาที'
                          : 'คนขับทุกคันรับทราบแล้ว และรายการถูกตัดออกจากใบเบิกและแผนที่จัดส่งเรียบร้อย'}
                      </span>
                      {urgentCancelledSummary.cancelledByNames.length > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-semibold text-rose-950">
                            ผู้ส่งเคสยกเลิก: {urgentCancelledSummary.cancelledByNames.join(', ')}
                          </span>
                        </>
                      )}
                    </p>
                  </div>
                </button>

                <div className="flex items-center gap-1.5 shrink-0">
                  {canUseSheets && (
                    <button
                      type="button"
                      onClick={() => void loadFromGoogleSheets(false, 'plan_only')}
                      disabled={isLoadingSheets}
                      className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-white hover:bg-rose-100/60 border border-rose-200 text-rose-800 text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${isLoadingSheets ? 'animate-spin' : ''}`}
                      />
                      <span>เช็กสถานะล่าสุด</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setIsCancelledPanelExpanded((prev) => !prev)}
                    className="p-1.5 rounded-lg text-rose-700 hover:bg-rose-100 cursor-pointer"
                    aria-label={isCancelledPanelExpanded ? 'ซ่อนรายการยกเลิกด่วน' : 'แสดงรายการยกเลิกด่วน'}
                  >
                    {isCancelledPanelExpanded ? (
                      <ChevronUp className="w-4 h-4" />
                    ) : (
                      <ChevronDown className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              {isCancelledPanelExpanded && (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                        <th className="py-2 pl-4 pr-2 whitespace-nowrap">เลขออเดอร์</th>
                        <th className="py-2 px-2 whitespace-nowrap">ผู้รับ / เบอร์โทร</th>
                        <th className="py-2 px-2 whitespace-nowrap">รถ / คนขับที่แจ้งเตือน</th>
                        <th className="py-2 px-2 text-right whitespace-nowrap">คืนคลัง</th>
                        <th className="py-2 px-2">เหตุผลยกเลิก / ผู้ส่งเคส</th>
                        <th className="py-2 px-2 whitespace-nowrap">สถานะคนขับรับทราบ</th>
                        <th className="py-2 pl-2 pr-4 text-right whitespace-nowrap">จัดการ</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {urgentCancelledSummary.orders.map((ord) => {
                        const meta = parseUrgentCancelMeta(ord.sellerNote, 'cancelled');
                        return (
                          <tr key={ord.orderGroupKey} className="hover:bg-rose-50/30">
                            <td className="py-2 pl-4 pr-2 whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => openOrderDetailModal(ord)}
                                title="คลิกเพื่อดูรายละเอียดออเดอร์"
                                className="font-mono font-bold text-[#1D4ED8] hover:text-blue-800 hover:underline underline-offset-2 cursor-pointer text-left"
                              >
                                #{ord.orderNumber}
                              </button>
                            </td>
                            <td className="py-2 px-2">
                              <div className="font-semibold text-slate-800 truncate max-w-[180px]">
                                {ord.recipientName || '-'}
                              </div>
                              {ord.phone && (
                                <div className="text-[11px] font-mono text-slate-500">
                                  {ord.phone}
                                </div>
                              )}
                            </td>
                            <td className="py-2 px-2 whitespace-nowrap">
                              <div className="font-semibold text-slate-800">
                                {meta.driverLabel || ord.assignedDriver || 'ยังไม่ระบุคนขับ'}
                              </div>
                              {(meta.routeLabel || ord.assignedRoute) && (
                                <div className="text-[11px] text-slate-500">
                                  {meta.routeLabel || ord.assignedRoute}
                                </div>
                              )}
                            </td>
                            <td className="py-2 px-2 text-right font-bold text-rose-700 tabular-nums whitespace-nowrap">
                              {ord.totalPacks} แพค
                            </td>
                            <td className="py-2 px-2">
                              <div className="text-slate-800 font-medium">
                                {meta.reason || 'ยกเลิกการจัดส่ง'}
                              </div>
                              <div className="text-[11px] text-slate-500 tabular-nums flex flex-wrap items-center gap-x-1.5 gap-y-0.5 mt-0.5">
                                {meta.cancelledBy && (
                                  <span className="font-semibold text-slate-700">
                                    แอดมิน: {meta.cancelledBy}
                                  </span>
                                )}
                                {meta.cancelledBy && meta.cancelledTimeLabel && (
                                  <span aria-hidden="true">·</span>
                                )}
                                {meta.cancelledTimeLabel && (
                                  <span>เวลา {meta.cancelledTimeLabel} น.</span>
                                )}
                              </div>
                            </td>
                            <td className="py-2 px-2 whitespace-nowrap">
                              {meta.isAcknowledged ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold">
                                  <CheckCircle2 className="w-3 h-3" />
                                  รับทราบแล้ว
                                  {meta.acknowledgedTimeLabel
                                    ? ` ${meta.acknowledgedTimeLabel}`
                                    : ''}
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-bold">
                                  <Clock className="w-3 h-3" />
                                  รอคนขับกดรับทราบ
                                </span>
                              )}
                            </td>
                            <td className="py-2 pl-2 pr-4 text-right whitespace-nowrap">
                              <button
                                type="button"
                                disabled={isSyncingInline}
                                onClick={() => void handleRestoreCancelledOrder(ord, selectedPlanDate)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white hover:bg-blue-50 border border-slate-200 hover:border-blue-300 text-[#1D4ED8] text-[11px] font-bold cursor-pointer disabled:opacity-50"
                                title="กู้คืนออเดอร์นี้กลับเข้าแถบ รอจัดแผน"
                              >
                                <RotateCcw className="w-3 h-3" />
                                <span>กู้คืนเข้า &ldquo;รอจัดแผน&rdquo;</span>
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* 3A + 3C: Compact Workflow Tab Bar + Search & Status Filter */}
          <div className="bg-white rounded-xl border border-slate-200 px-2.5 py-2">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
              {/* Main Workflow Tabs (route_map and backlog removed as requested; preserved cancelled_archive added) */}
              <div className="flex items-center gap-0.5 p-0.5 bg-slate-100 rounded-lg overflow-x-auto no-scrollbar">
                <button
                  id="tab-logistics-unassigned"
                  type="button"
                  onClick={() => setViewMode('unassigned')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                    viewMode === 'unassigned'
                      ? 'bg-white text-amber-800 shadow-2xs'
                      : datasetSummary.unassignedOrderCount > 0 ||
                        priorDayUnassignedEntries.length > 0
                      ? 'text-amber-800 hover:text-amber-950'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Inbox className="w-3.5 h-3.5" />
                  <span>
                    รอจัดแผน ({datasetSummary.unassignedOrderCount}
                    {priorDayUnassignedEntries.length > 0
                      ? `+${priorDayUnassignedEntries.length}`
                      : ''}
                    )
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('by_truck')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                    viewMode === 'by_truck'
                      ? 'bg-white text-[#1D4ED8] shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>
                    {isSalesPlanMode
                      ? `จัดลงรถแล้ว (${plannedTrips.length} เที่ยว)`
                      : `จัดลงรถแล้ว (${plannedTrips.length} คัน)`}
                  </span>
                </button>
                {!isSalesPlanMode && (
                  <button
                    id="tab-logistics-mc-inbox"
                    type="button"
                    onClick={() => {
                      setViewMode('mc_inbox');
                      if (canUseSheets && !isPullingMcOrders) {
                        void loadFromGoogleSheets(true, 'plan_only');
                      }
                    }}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                      viewMode === 'mc_inbox'
                        ? 'bg-white text-cyan-700 shadow-2xs'
                        : mcInboxOrdersAllDates.length > 0
                        ? 'text-cyan-800 hover:text-cyan-950'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Bike className="w-3.5 h-3.5" />
                    <span>งานพ่วง ({mcInboxOrdersAllDates.length})</span>
                  </button>
                )}
                <button
                  id="tab-logistics-cancelled-archive"
                  type="button"
                  onClick={() => setViewMode('cancelled_archive')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                    viewMode === 'cancelled_archive'
                      ? 'bg-white text-rose-700 shadow-2xs'
                      : allCancelledOrdersArchive.length > 0
                      ? 'text-rose-700 hover:text-rose-900'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <AlertOctagon className="w-3.5 h-3.5" />
                  <span>ยกเลิก ({allCancelledOrdersArchive.length})</span>
                </button>
              </div>

              {/* Search + Status Filter */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-1.5">
                <div className="relative flex-1 sm:w-56">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder="ค้นหาออเดอร์, ผู้รับ, เบอร์, ปณ..."
                    className="w-full h-8 pl-8 pr-7 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                  {searchTerm && (
                    <button
                      type="button"
                      onClick={() => setSearchTerm('')}
                      aria-label="ล้างคำค้นหา"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {!isPreviewingUpload &&
                  viewMode !== 'unassigned' &&
                  viewMode !== 'mc_inbox' &&
                  viewMode !== 'cancelled_archive' && (
                    <select
                      value={statusFilter}
                      onChange={(e) => setStatusFilter(e.target.value)}
                      aria-label="กรองตามสถานะการจัดส่ง"
                      className="h-8 px-2 text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:border-blue-500 cursor-pointer"
                    >
                      <option value="ALL">ทุกสถานะ</option>
                      <option value="unassigned">รอจัดแผน</option>
                      <option value="pending">รอจัดส่ง</option>
                      <option value="carryover">ยกยอดจากวันก่อน</option>
                      <option value="delivering">กำลังจัดส่ง</option>
                      <option value="completed">จัดส่งสำเร็จ</option>
                      <option value="cancelled">ยกเลิก</option>
                    </select>
                  )}
              </div>
            </div>
          </div>

          {/* ========================================================================
              4A-0. VIEW MODE: UNASSIGNED STAGING QUEUE (รอจัดแผน)
             ======================================================================== */}
          {viewMode === 'unassigned' && (
            <UnassignedStagingQueueView
              selectedPlanDate={selectedPlanDate}
              formatThaiShortDate={formatThaiShortDate}
              unassignedOrders={filteredGrouped.unassignedOrders}
              totalUnassignedCount={fullGroupedDataset.unassignedOrders.length}
              priorDayUnassignedEntries={priorDayUnassignedEntries}
              plannedTrips={plannedTrips}
              fleetVehicles={fleetVehicles}
              todayUnavailableVehicleIds={todayUnavailableVehicleIds}
              availableRouteOptions={availableRouteOptions}
              getZoneForPostal={getZoneForPostal}
              isMatching={isMatchingUnassigned || isSavingToSheets}
              canUseSheets={canUseSheets}
              lastUploadSummary={isSalesPlanMode ? null : lastBigSellerUploadSummary}
              onDismissUploadSummary={() => setLastBigSellerUploadSummary(null)}
              onTriggerBigSellerUpload={() => fileInputRef.current?.click()}
              onSwitchToTruckTab={() => setViewMode('by_truck')}
              onSwitchToHeldExcludedTab={() => setViewMode('held_excluded')}
              onMatchOrdersToTrucks={handleMatchUnassignedOrdersToTrucks}
              onPullPriorDayUnassigned={handlePullPriorDayUnassigned}
              planMode={planMode}
              onTransferOrderToPiggyback={isSalesPlanMode ? handleTransferOrderToPiggyback : undefined}
              onSwitchSalesOrderRound={isSalesPlanMode ? handleSwitchUnassignedSalesOrderRound : undefined}
              onBatchUpdateSalesOrderBuckets={
                isSalesPlanMode ? handleBatchUpdateUnassignedSalesOrderBuckets : undefined
              }
              onSplitSalesOrder={isSalesPlanMode ? (ord) => setSplitTargetOrder(ord) : undefined}
              isTransferringOrderKey={transferringOrderKey}
              onOpenOrderDetail={(ord) => openOrderDetailModal(ord, selectedPlanDate)}
              resolveProductDisplay={(ord) => {
                const consolidatedProducts = aggregateOrderItemsByProductName(ord);
                const hasMultiple = consolidatedProducts.length > 1;
                return {
                  inlineLabel:
                    consolidatedProducts.length > 0
                      ? consolidatedProducts
                          .map((prod) =>
                            hasMultiple
                              ? `${prod.displayName} (${prod.packs})`
                              : prod.displayName
                          )
                          .join(' + ')
                      : '-',
                  tooltip: consolidatedProducts
                    .map((prod) => buildAggregatedProductTooltip(prod))
                    .join('\n'),
                };
              }}
              renderOrderTaxBadge={renderOrderTaxInvoiceBadge}
            />
          )}

          {/* ========================================================================
              4A. VIEW MODE 1 (DEFAULT): AUTO-ROUTED TRUCK TRIPS & DUAL CAPACITY LIMITS
             ======================================================================== */}
          {viewMode === 'by_truck' && (
            <div className="space-y-4">
              {/* Compact reminder bar when there are still orders waiting in "รอจัดแผน" */}
              {datasetSummary.unassignedOrderCount > 0 && (
                <div className="bg-amber-50/70 rounded-2xl border border-amber-200 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
                  <div className="flex items-center gap-2 text-amber-950">
                    <Inbox className="w-4 h-4 text-amber-700 shrink-0" />
                    <span>
                      {isSalesPlanMode
                        ? 'ยังมีออเดอร์งานเซลล์พักอยู่ในคิวรอจัดแผน '
                        : 'ยังมีออเดอร์ BigSeller พักอยู่ในคิวรอจัดแผน '}
                      <strong className="font-mono font-bold">
                        {datasetSummary.unassignedOrderCount}
                      </strong>{' '}
                      ออเดอร์ (
                      <strong className="font-mono font-bold">
                        {datasetSummary.unassignedPacks.toLocaleString()}
                      </strong>{' '}
                      แพค) — ยังไม่ถูกนำมารวมในคันรถด้านล่าง
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setViewMode('unassigned')}
                    className="h-7 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    เปิดแถบรอจัดแผนเพื่อจับคู่ลงรถ
                  </button>
                </div>
              )}

              {/* Full-Width Truck / Sales 4-Round Filter Bar */}
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedTripId('ALL')}
                  className={`h-8 px-2.5 rounded-lg text-xs font-bold border transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                    selectedTripId === 'ALL'
                      ? isSalesPlanMode
                        ? 'bg-[#0F766E] text-white border-[#0F766E]'
                        : 'bg-[#1D4ED8] text-white border-[#1D4ED8]'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {isSalesPlanMode
                    ? availableSalesVehiclesToday.length > 0
                      ? `ทุกรอบ (${plannedTrips.length}/${availableSalesVehiclesToday.length * SALES_DELIVERY_ROUNDS.length} เที่ยว)`
                      : `ทุกรอบ (${plannedTrips.length} เที่ยว)`
                    : `ทุกคัน (${plannedTrips.length})`}
                </button>
                {isSalesPlanMode
                  ? salesRoundSlotGroups.map((group) => {
                      const isOver = group.overflowCount > 0;
                      const isSelected = selectedTripId === group.roundName;
                      return (
                        <button
                          key={group.roundName}
                          type="button"
                          onClick={() => setSelectedTripId(group.roundName)}
                          title={`${group.roundName} · ใช้รถ ${group.occupiedCount}/${group.dailyVehicleQuota} คัน · ว่าง ${group.vacantCount} คัน · ${group.totalPacks.toLocaleString()} แพค`}
                          className={`h-8 px-2.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                            isSelected
                              ? 'bg-[#0F766E] text-white border-[#0F766E]'
                              : isOver
                              ? 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100/70'
                              : group.occupiedCount === 0
                              ? 'bg-slate-50 text-slate-500 border-slate-200 hover:bg-slate-100 hover:text-slate-700'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          {group.roundName} ({group.occupiedCount}/{group.dailyVehicleQuota})
                        </button>
                      );
                    })
                  : plannedTrips.map((trip) => {
                      const isOver = trip.isOverStops || trip.isOverPacks;
                      const isSelected = selectedTripId === trip.tripId;
                      const shortTripName = trip.tripId.replace(/\s*\([^)]*\)/g, '').trim();
                      return (
                        <button
                          key={trip.tripId}
                          type="button"
                          onClick={() => {
                            setSelectedTripId(trip.tripId);
                            setExpandedTripIds((prev) => ({ ...prev, [trip.tripId]: true }));
                          }}
                          title={`${trip.tripId} · ${trip.stopCount}/${trip.maxStops} จุด · ${trip.totalPacks}/${trip.maxPacks} แพค`}
                          className={`h-8 px-2.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                            isSelected
                              ? 'bg-[#1D4ED8] text-white border-[#1D4ED8]'
                              : isOver
                              ? 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100/70'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          {shortTripName} ({trip.stopCount})
                        </button>
                      );
                    })}
                {isSalesPlanMode && (
                  <div className="ml-auto flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setIsSalesPickListModalOpen(true)}
                      title="เลือกหลายรอบจัดส่งเพื่อพิมพ์ใบ Pick List รวมในชุดเดียว"
                      className="h-8 px-2.5 rounded-lg text-xs font-bold bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5 text-slate-700" />
                      <span>พิมพ์ใบ Pick List (เลือกรอบ)</span>
                    </button>
                  </div>
                )}
              </div>

              {(() => {
                const renderTripCard = (
                  trip: PlannedTruckTrip,
                  salesSlot?: SalesRoundVehicleSlot
                ) => {
                  const stopBar = getCapacityBarStyle(trip.stopsRatio);
                  const packBar = getCapacityBarStyle(trip.packsRatio);
                  const isOver = trip.isOverStops || trip.isOverPacks;
                  const stopPct = Math.round(trip.stopsRatio * 100);
                  const packPct = Math.round(trip.packsRatio * 100);
                  const tripTaxInvoiceCount = trip.orders.filter(
                    (o) => getOrderTaxStatus(o).needsTaxInvoice
                  ).length;
                  const isTripExpanded = Boolean(expandedTripIds[trip.tripId]);
                  const tripDisplayTitle = getDisplayTripTitle(trip, salesSlot);
                  const tripFullLabel = getDisplayTripTitle(trip);
                  const tripSalesRound = isSalesPlanMode
                    ? resolveSalesDeliveryRound(trip.baseZone || trip.tripId) ||
                      SALES_DELIVERY_ROUNDS[0]
                    : null;
                  const firstSalesTimeSlot =
                    isSalesPlanMode && trip.orders.length > 0
                      ? extractSalesPreferredTimeSlot(trip.orders[0])
                      : null;
                  const occupiedInTripRound = tripSalesRound
                    ? salesOccupiedVehicleIdsByRound.get(tripSalesRound)
                    : undefined;

                    const tripActiveOrders = trip.orders.filter(
                      (o) => o.deliveryStatus !== 'completed' && o.deliveryStatus !== 'cancelled'
                    );
                    let tripOverdueCount = 0;
                    let tripNearOverdueCount = 0;
                    let tripDueSoonCount = 0;
                    let tripMaxElapsed = 0;
                    for (const ord of tripActiveOrders) {
                      if (
                        typeof ord.sla.businessDaysElapsed === 'number' &&
                        ord.sla.businessDaysElapsed > tripMaxElapsed
                      ) {
                        tripMaxElapsed = ord.sla.businessDaysElapsed;
                      }
                      if (ord.sla.isOverdue) {
                        tripOverdueCount++;
                      } else if (ord.sla.priority === 'critical') {
                        tripNearOverdueCount++;
                      } else if (ord.sla.priority === 'due_soon') {
                        tripDueSoonCount++;
                      }
                    }
                    const hasTripUrgentSla = tripOverdueCount > 0 || tripNearOverdueCount > 0;
                    const hasTripDueSoonOnly = !hasTripUrgentSla && tripDueSoonCount > 0;
                    const tripUrgentSlaParts: string[] = [];
                    if (tripOverdueCount > 0) {
                      tripUrgentSlaParts.push(
                        `เกินกำหนดส่งแล้ว ${tripOverdueCount} ออเดอร์ (>7 วันทำการ)`
                      );
                    }
                    if (tripNearOverdueCount > 0) {
                      tripUrgentSlaParts.push(
                        `ใกล้เกินกำหนดส่ง/ด่วนวิกฤต ${tripNearOverdueCount} ออเดอร์ (สูงสุด ${tripMaxElapsed}/7 วันทำการ)`
                      );
                    }

                    const tripCardBorderClass =
                      isOver || hasTripUrgentSla
                        ? 'border-rose-300'
                        : hasTripDueSoonOnly
                        ? 'border-amber-300'
                        : 'border-slate-200';

                    return (
                      <div
                        key={trip.tripId}
                        className={`bg-white rounded-2xl border overflow-hidden transition-colors ${tripCardBorderClass}`}
                      >
                        {/* Prominent SLA Alert Strip on Matched Truck Card */}
                        {hasTripUrgentSla && (
                          <div className="px-4 py-2 bg-rose-50 border-b border-rose-200 flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
                            <div className="flex items-center gap-2 text-rose-900 min-w-0 flex-wrap">
                              <AlertTriangle className="w-4 h-4 text-[#DC2626] shrink-0" />
                              <span className="font-bold text-[#DC2626]">
                                แจ้งเตือน SLA เร่งด่วน: {tripUrgentSlaParts.join(' · ')}
                              </span>
                              {tripDueSoonCount > 0 && (
                                <span className="text-rose-700 font-medium">
                                  · ควรออกวันนี้เพิ่มอีก {tripDueSoonCount} ออเดอร์
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-2.5 shrink-0">
                              <span className="text-[11px] font-semibold text-rose-700 hidden sm:inline">
                                ควรจัดส่งก่อนในรอบนี้
                              </span>
                              {!isTripExpanded && (
                                <button
                                  type="button"
                                  onClick={() => toggleTripExpanded(trip.tripId)}
                                  className="text-[11px] font-bold text-[#DC2626] hover:underline cursor-pointer whitespace-nowrap"
                                >
                                  ดูรายการด่วน
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                        {hasTripDueSoonOnly && (
                          <div className="px-4 py-2 bg-amber-50/80 border-b border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
                            <div className="flex items-center gap-2 text-amber-950 min-w-0 flex-wrap">
                              <Clock className="w-4 h-4 text-[#D97706] shrink-0" />
                              <span className="font-bold text-amber-900">
                                แจ้งเตือน SLA ใกล้ถึงกำหนดส่ง: มี {tripDueSoonCount} ออเดอร์ควรออกจัดส่งวันนี้ (3–4 วันทำการ)
                              </span>
                            </div>
                            {!isTripExpanded && (
                              <button
                                type="button"
                                onClick={() => toggleTripExpanded(trip.tripId)}
                                className="text-[11px] font-bold text-amber-800 hover:underline cursor-pointer whitespace-nowrap shrink-0"
                              >
                                ดูรายการ
                              </button>
                            )}
                          </div>
                        )}

                        {/* Truck Card Header */}
                        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 space-y-2.5">
                          {/* Row 1: Truck Identity + SLA & Postal Summary */}
                          <button
                            type="button"
                            onClick={() => toggleTripExpanded(trip.tripId)}
                            className="w-full flex items-start gap-2.5 min-w-0 text-left group cursor-pointer"
                            aria-expanded={isTripExpanded}
                          >
                            <div
                              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                                isOver || hasTripUrgentSla || salesSlot?.isOverflow
                                  ? 'bg-rose-600 text-white'
                                  : isSalesPlanMode
                                  ? 'bg-[#0F766E] text-white'
                                  : 'bg-[#1D4ED8] text-white'
                              }`}
                            >
                              <Truck className="w-4 h-4" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-x-2 gap-y-0.5 flex-wrap">
                                <h3 className="text-sm font-bold text-slate-900 group-hover:text-[#1D4ED8] transition-colors">
                                  {tripDisplayTitle}
                                </h3>
                                <span
                                  className={`text-xs ${getMatchReasonTextClasses(trip.matchReason)}`}
                                >
                                  · {trip.matchLabel}
                                </span>
                                {trip.vehiclePlate && (
                                  <span className="text-xs font-semibold text-slate-700">
                                    · {trip.vehiclePlate}
                                    {trip.driverName ? ` (${trip.driverName})` : ''}
                                  </span>
                                )}
                                {firstSalesTimeSlot && (
                                  <span className="text-xs font-semibold text-teal-700">
                                    · เวลานัด: {firstSalesTimeSlot.timeSlotLabel}
                                  </span>
                                )}
                                {tripOverdueCount > 0 && (
                                  <span className="text-xs font-bold text-[#DC2626] tabular-nums">
                                    · เกินกำหนด {tripOverdueCount}
                                  </span>
                                )}
                                {tripNearOverdueCount > 0 && (
                                  <span className="text-xs font-bold text-[#DC2626] tabular-nums">
                                    · ด่วนวิกฤต {tripNearOverdueCount}
                                  </span>
                                )}
                                {tripDueSoonCount > 0 && (
                                  <span className="text-xs font-bold text-[#D97706] tabular-nums">
                                    · ควรออกวันนี้ {tripDueSoonCount}
                                  </span>
                                )}
                                {tripTaxInvoiceCount > 0 && (
                                  <span className="text-xs font-semibold text-blue-700 tabular-nums">
                                    · ใบกำกับภาษี {tripTaxInvoiceCount}
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                {isSalesPlanMode && trip.orders[0] && (
                                  <span className="font-semibold text-slate-700 inline-flex items-center gap-1">
                                    <span
                                      role="button"
                                      tabIndex={0}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        openOrderDetailModal(trip.orders[0], selectedPlanDate);
                                      }}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter' || e.key === ' ') {
                                          e.preventDefault();
                                          e.stopPropagation();
                                          openOrderDetailModal(trip.orders[0], selectedPlanDate);
                                        }
                                      }}
                                      title="คลิกเพื่อดูรายละเอียดออเดอร์"
                                      className="font-mono font-bold text-[#0F766E] hover:text-teal-800 hover:underline underline-offset-2 cursor-pointer"
                                    >
                                      #{trip.orders[0].orderNumber}
                                    </span>
                                    <span>· {trip.orders[0].recipientName || '-'}</span>
                                  </span>
                                )}
                                {trip.postalCodes.length > 0 && (
                                  <span>
                                    {isSalesPlanMode && trip.orders[0] ? '· ' : ''}ปณ.:{' '}
                                    <strong className="font-mono text-slate-700">
                                      {trip.postalCodes.join(', ')}
                                    </strong>
                                  </span>
                                )}
                                {trip.districts.length > 0 && (
                                  <span>· {trip.districts.slice(0, 5).join(', ')}</span>
                                )}
                              </div>
                            </div>
                          </button>

                          {/* Row 2: Compact Single-Line Per-Trip Action Toolbar (No Wrapping Overflow) */}
                          <div className="flex items-center justify-between gap-1.5 pt-2 border-t border-slate-200/70 overflow-x-auto">
                            <select
                              value={trip.vehicleId}
                              onChange={(e) => handleChangeTripVehicle(trip.tripId, e.target.value)}
                              aria-label="เลือกรถจัดส่ง"
                              className="h-7 px-2 text-[11px] font-semibold bg-white border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:border-blue-500 w-[180px] sm:w-[215px] shrink-0 cursor-pointer"
                            >
                              <option value="">
                                {isSalesPlanMode
                                  ? 'เลือกรถในรอบนี้ (1 ออเดอร์/เที่ยว)'
                                  : 'เลือกรถ (ค่าเริ่มต้น 45/450)'}
                              </option>
                              {activeFleetVehicles.map((v) => {
                                const roleTag =
                                  !isSalesPlanMode && v.routeRole === 'backup'
                                    ? '[เสริม]'
                                    : !isSalesPlanMode && v.assignedRoutes && v.assignedRoutes.length > 0
                                    ? `[${v.assignedRoutes[0].split('(')[0].trim()}]`
                                    : '';
                                const ownerInSameRound = occupiedInTripRound?.get(v.id);
                                const isOccupiedInRound = Boolean(
                                  isSalesPlanMode &&
                                    ownerInSameRound &&
                                    ownerInSameRound !== trip.tripId
                                );
                                const availTag = isOccupiedInRound
                                  ? ' (เต็ม 1/1 ในรอบนี้)'
                                  : v.status === 'maintenance'
                                  ? ' (ซ่อม)'
                                  : todayUnavailableSet.has(v.id)
                                  ? ' (หยุด)'
                                  : '';
                                return (
                                  <option key={v.id} value={v.id} disabled={isOccupiedInRound}>
                                    {v.plateNumber}
                                    {v.driverName ? ` · ${v.driverName}` : ''}
                                    {roleTag ? ` ${roleTag}` : ''}{' '}
                                    {isSalesPlanMode
                                      ? `(${v.maxPacksPerDay ?? 450} แพค)`
                                      : `(${v.maxStopsPerDay ?? 45}/${v.maxPacksPerDay ?? 450})`}
                                    {availTag}
                                  </option>
                                );
                              })}
                            </select>

                            <div className="flex items-center gap-1 shrink-0 flex-nowrap">
                              {isOver && (!isSalesPlanMode || trip.tripIndex < SALES_DELIVERY_ROUNDS.length) && (
                                <button
                                  type="button"
                                  onClick={() => handleSplitOverloadedTrip(trip)}
                                  className="h-7 inline-flex items-center gap-1 px-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                                >
                                  <Split className="w-3 h-3" />
                                  <span>{isSalesPlanMode ? 'ย้ายรอบถัดไป' : 'แตกคัน'}</span>
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() => {
                                  setFocusedMapTripId(trip.tripId);
                                  setViewMode('route_map');
                                }}
                                className="h-7 inline-flex items-center gap-1 px-2 rounded-lg bg-white hover:bg-emerald-50 text-slate-700 hover:text-emerald-700 border border-slate-200 text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                                title="เปิดดูแผนที่ลำดับการวิ่งงานของคันนี้"
                              >
                                <Navigation className="w-3 h-3" />
                                <span>แผนที่</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => openPrintForTrip(trip)}
                                className="h-7 inline-flex items-center gap-1 px-2 rounded-lg bg-white hover:bg-blue-50 text-slate-700 hover:text-blue-700 border border-slate-200 text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                                title="พิมพ์ใบเบิกสินค้าและใบจัดส่ง"
                              >
                                <Printer className="w-3 h-3" />
                                <span>ใบเบิก</span>
                              </button>

                              {/* Per-Trip Direct Actions: Return to Staging, Postpone Whole Truck & Save Single Truck Plan */}
                              {(() => {
                                const tripUnfinished = trip.orders.filter((o) =>
                                  isUnfinishedOnlineStatus(o.deliveryStatus)
                                );
                                const tripReturnableOrders = trip.orders.filter(
                                  (o) =>
                                    o.deliveryStatus === 'pending' ||
                                    o.deliveryStatus === 'carryover' ||
                                    o.deliveryStatus === 'delivering'
                                );
                                const tripCompleted = trip.orders.length - tripUnfinished.length;
                                const saveStatus = tripSaveStatusMap.get(trip.tripId);
                                const isSavingThisTrip = savingTripId === trip.tripId;
                                const isAlreadySynced = Boolean(
                                  canUseSheets &&
                                    saveStatus &&
                                    !saveStatus.hasUnsaved &&
                                    saveStatus.savedRowCount > 0
                                );

                                return (
                                  <>
                                    {tripReturnableOrders.length > 0 && (
                                      <button
                                        type="button"
                                        disabled={isSyncingInline || isMatchingUnassigned}
                                        onClick={() =>
                                          void handleReturnOrdersToUnassigned(
                                            tripReturnableOrders,
                                            `${tripFullLabel} (${tripReturnableOrders.length} ออเดอร์)`
                                          )
                                        }
                                        className="h-7 inline-flex items-center gap-1 px-2 rounded-lg bg-white hover:bg-amber-50 text-slate-700 hover:text-amber-800 border border-slate-200 hover:border-amber-300 text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 tabular-nums"
                                        title={`ถอดออเดอร์ที่ยังไม่ส่งสำเร็จ (${tripReturnableOrders.length} จุด) กลับไปพักในแถบรอจัดแผน`}
                                      >
                                        <CornerUpLeft className="w-3 h-3" />
                                        <span>คืนรอจัดแผน ({tripReturnableOrders.length})</span>
                                      </button>
                                    )}

                                    {tripUnfinished.length > 0 && (
                                      <button
                                        type="button"
                                        disabled={isSyncingInline || isRollingOver}
                                        onClick={() =>
                                          setRolloverModalState({
                                            title: `ยกยอดงานที่ส่งไม่หมด · ${tripFullLabel}`,
                                            subtitle:
                                              tripCompleted > 0
                                                ? `คันนี้ส่งสำเร็จแล้ว ${tripCompleted} จุด · คงเหลือยังไม่สำเร็จ ${tripUnfinished.length} จุด`
                                                : `${
                                                    trip.driverName
                                                      ? `คนขับ: ${trip.driverName} · `
                                                      : ''
                                                  }ยกยอด ${tripUnfinished.length} จุดที่ยังไม่สำเร็จไปจัดแผนใหม่`,
                                            orders: tripUnfinished,
                                          })
                                        }
                                        className="h-7 inline-flex items-center gap-1 px-2 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 tabular-nums"
                                        title={
                                          tripCompleted > 0
                                            ? `เลื่อนเฉพาะ ${tripUnfinished.length} จุดที่ยังไม่สำเร็จไปวันถัดไป`
                                            : `เลื่อนงานทั้งคัน (${tripUnfinished.length} จุด) ไปจัดแผนวันถัดไป`
                                        }
                                      >
                                        <ArrowRightCircle className="w-3 h-3 text-amber-700" />
                                        <span>
                                          {tripCompleted > 0
                                            ? `เลื่อนค้าง (${tripUnfinished.length})`
                                            : 'เลื่อนทั้งคัน'}
                                        </span>
                                      </button>
                                    )}

                                    <button
                                      type="button"
                                      onClick={() => void handleSaveSingleTripToSheets(trip)}
                                      disabled={
                                        isSyncingInline ||
                                        isSavingToSheets ||
                                        isRollingOver ||
                                        Boolean(savingTripId)
                                      }
                                      className={`h-7 inline-flex items-center gap-1 px-2.5 rounded-lg text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 ${
                                        isAlreadySynced
                                          ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200'
                                          : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                                      }`}
                                      title={
                                        !canUseSheets
                                          ? 'กรุณาเชื่อมต่อ Google Sheets ก่อนบันทึกแผนรถ'
                                          : isAlreadySynced
                                          ? `แผนรถ ${tripFullLabel} บันทึกลง Google Sheets และปรับสถานะเป็นกำลังจัดส่งแล้ว`
                                          : `บันทึกแผนรถเฉพาะคัน ${tripFullLabel} ลง Google Sheets และเปลี่ยนสถานะออเดอร์ที่รอส่งเป็น "กำลังจัดส่ง"`
                                      }
                                    >
                                      {isSavingThisTrip ? (
                                        <Loader2 className="w-3 h-3 animate-spin" />
                                      ) : isAlreadySynced ? (
                                        <Check className="w-3 h-3" />
                                      ) : (
                                        <CloudUpload className="w-3 h-3" />
                                      )}
                                      <span>
                                        {isSavingThisTrip
                                          ? 'กำลังบันทึก...'
                                          : isAlreadySynced
                                          ? 'บันทึกแล้ว'
                                          : 'บันทึกแผนรถ'}
                                      </span>
                                    </button>
                                  </>
                                );
                              })()}
                            </div>
                          </div>

                          {/* Compact Dual Capacity Progress Bars (Limits strictly from FleetVehicle / ข้อมูลรถ) */}
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-0.5 tabular-nums">
                            <div className="space-y-1">
                              <div className="flex items-center justify-between text-[11px]">
                                <span
                                  className="text-slate-500 font-medium"
                                  title="จำนวนจุดส่งสูงสุดอ้างอิงจากการตั้งค่าในเมนูข้อมูลรถ"
                                >
                                  จุดส่ง
                                </span>
                                <span className={stopBar.textClass}>
                                  <span className="font-mono font-bold">
                                    {trip.stopCount}/{trip.maxStops}
                                  </span>{' '}
                                  ({stopPct}%)
                                </span>
                              </div>
                              <div className="h-1.5 w-full bg-slate-200/80 rounded-full overflow-hidden">
                                <div
                                  className={`h-full rounded-full transition-all ${stopBar.barClass}`}
                                  style={{ width: `${Math.min(100, stopPct)}%` }}
                                />
                              </div>
                            </div>

                            <div className="space-y-1">
                              <div className="flex items-center justify-between text-[11px]">
                                <span className="text-slate-500 font-medium">จำนวนแพค</span>
                                <span className={packBar.textClass}>
                                  <span className="font-mono font-bold">
                                    {trip.totalPacks.toLocaleString()}/
                                    {trip.maxPacks.toLocaleString()}
                                  </span>{' '}
                                  ({packPct}%)
                                </span>
                              </div>
                              <div className="h-1.5 w-full bg-slate-200/80 rounded-full overflow-hidden">
                                <div
                                  className={`h-full rounded-full transition-all ${packBar.barClass}`}
                                  style={{ width: `${Math.min(100, packPct)}%` }}
                                />
                              </div>
                            </div>
                          </div>
                        </div>

                        {/* Warehouse Load Summary (Aggregated by Product Name) + Expand/Collapse Orders Toggle */}
                        <div
                          className={`px-4 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs tabular-nums ${
                            isTripExpanded ? 'border-b border-slate-100' : ''
                          }`}
                        >
                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0">
                            <span className="font-semibold text-slate-700 inline-flex items-center gap-1.5 shrink-0">
                              <Package className="w-3.5 h-3.5 text-slate-400" />
                              <span>ยอดเบิก:</span>
                            </span>
                            {aggregateSummaryByProductName(trip.skuSummary).map((prod, pIdx) => (
                              <span
                                key={prod.displayName}
                                title={buildAggregatedProductTooltip(prod)}
                                className="inline-flex items-baseline gap-1 text-slate-600 max-w-[260px]"
                              >
                                {pIdx > 0 && (
                                  <span className="text-slate-300 mr-1" aria-hidden="true">
                                    ·
                                  </span>
                                )}
                                <span className="text-[11px] font-medium text-slate-800 truncate">
                                  {prod.displayName}
                                </span>
                                <strong className="font-mono text-[#1D4ED8] shrink-0">
                                  {prod.packs.toLocaleString()} แพค
                                </strong>
                                <span className="text-[10px] text-slate-400 shrink-0">
                                  ({prod.units})
                                </span>
                              </span>
                            ))}
                          </div>

                          <button
                            type="button"
                            onClick={() => toggleTripExpanded(trip.tripId)}
                            aria-expanded={isTripExpanded}
                            className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                              isTripExpanded
                                ? 'bg-slate-100 hover:bg-slate-200/80 text-slate-700 border-slate-200'
                                : 'bg-blue-50 hover:bg-blue-100 text-[#1D4ED8] border-blue-200'
                            }`}
                          >
                            {isTripExpanded ? (
                              <>
                                <ChevronUp className="w-3.5 h-3.5" />
                                <span>ซ่อนรายละเอียดออเดอร์</span>
                              </>
                            ) : (
                              <>
                                <ChevronDown className="w-3.5 h-3.5" />
                                <span>ดูรายละเอียดออเดอร์ ({trip.stopCount} จุด)</span>
                              </>
                            )}
                          </button>
                        </div>

                        {/* Orders Table inside Truck (Fixed-Width Viewport Fit — No Horizontal Overflow) */}
                        {isTripExpanded && (
                        <div className="w-full overflow-x-auto">
                          <table className="w-full min-w-[780px] lg:min-w-0 table-fixed text-left border-collapse">
                            <colgroup>
                              <col className="w-[28px]" />
                              <col className="w-[14%]" />
                              <col className="w-[15%]" />
                              <col />
                              <col className="w-[14%]" />
                              <col className="w-[42px]" />
                              <col className="w-[12%]" />
                              <col className="w-[198px]" />
                            </colgroup>
                            <thead>
                              <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500 bg-slate-50/50">
                                <th className="py-1.5 pl-2 pr-1 text-center">#</th>
                                <th className="py-1.5 px-1.5 whitespace-nowrap">เลขออเดอร์</th>
                                <th className="py-1.5 px-1.5 whitespace-nowrap">ผู้รับ / โทร</th>
                                <th className="py-1.5 px-1.5 whitespace-nowrap">ที่อยู่จัดส่ง</th>
                                <th className="py-1.5 px-1.5 whitespace-nowrap">ชื่อสินค้า</th>
                                <th className="py-1.5 px-1 text-right whitespace-nowrap">แพค</th>
                                <th className="py-1.5 px-1.5 whitespace-nowrap">หมายเหตุ / Tax</th>
                                <th className="py-1.5 pl-1 pr-2.5 text-right whitespace-nowrap">สถานะ / ย้ายคัน</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 text-[11px]">
                              {trip.orders.map((ord, idx) => {
                                const telHref = toTelHref(ord.phone);
                                const mapsQuery =
                                  !ord.isMasked && ord.address
                                    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                                        `${ord.address} ${ord.postalCode}`
                                      )}`
                                    : '';
                                const combinedNote = buildCleanOrderDisplayNote(ord);
                                const districtLabel =
                                  ord.city && !/^\*+$/.test(ord.city)
                                    ? ord.city.split('/')[0].trim()
                                    : '';
                                const compactAddress = compactThaiAddress(
                                  ord.address,
                                  districtLabel,
                                  ord.postalCode
                                );
                                const consolidatedProducts = aggregateOrderItemsByProductName(ord);
                                const hasMultipleProducts = consolidatedProducts.length > 1;
                                const inlineProductLabel =
                                  consolidatedProducts.length > 0
                                    ? consolidatedProducts
                                        .map((prod) =>
                                          hasMultipleProducts
                                            ? `${prod.displayName} (${prod.packs})`
                                            : prod.displayName
                                        )
                                        .join(' + ')
                                    : '-';
                                const productTooltip = consolidatedProducts
                                  .map((prod) => buildAggregatedProductTooltip(prod))
                                  .join('\n');
                                const isCompleted = ord.deliveryStatus === 'completed';
                                const dropdownStatusValue: OnlineDeliveryStatus =
                                  ord.deliveryStatus === 'delivering' ||
                                  ord.deliveryStatus === 'deferred' ||
                                  ord.deliveryStatus === 'cancelled'
                                    ? ord.deliveryStatus
                                    : 'pending';
                                const hasAnyNoteOrTax =
                                  getOrderTaxStatus(ord).needsTaxInvoice ||
                                  ord.noteFlags.weekdayOfficeHoursOnly ||
                                  Boolean(combinedNote);
                                const hasOrderMetaFlags =
                                  isPiggybackSalesRow(ord) ||
                                  ord.sla.priority === 'critical' ||
                                  ord.sla.priority === 'due_soon' ||
                                  ord.carryoverMeta.isCarryover ||
                                  ord.missingFromLatestUpload ||
                                  ord.hasScientificOrderId;
                                const isUrgentSlaRow =
                                  !isCompleted &&
                                  (ord.sla.isOverdue || ord.sla.priority === 'critical');
                                const isDueSoonSlaRow =
                                  !isCompleted &&
                                  !isUrgentSlaRow &&
                                  ord.sla.priority === 'due_soon';
                                const orderMetaTooltip = [
                                  `ออเดอร์: ${ord.orderNumber}`,
                                  `ปณ.: ${ord.postalCode} · ${ord.platform}`,
                                  `SLA: ${ord.sla.detailLabel}`,
                                  ord.orderTime ? `สั่งซื้อ: ${ord.orderTime}` : '',
                                  ord.carryoverMeta.isCarryover
                                    ? ord.carryoverMeta.detailLabel || ord.carryoverMeta.shortBadgeLabel
                                    : '',
                                ]
                                  .filter(Boolean)
                                  .join('\n');

                                return (
                                  <tr
                                    key={ord.orderGroupKey}
                                    className={`align-middle transition-colors ${
                                      isCompleted
                                        ? 'bg-emerald-50/35 hover:bg-emerald-50/60'
                                        : isUrgentSlaRow
                                        ? 'bg-rose-50/40 hover:bg-rose-50/70'
                                        : isDueSoonSlaRow
                                        ? 'bg-amber-50/35 hover:bg-amber-50/60'
                                        : 'hover:bg-slate-50/70'
                                    }`}
                                  >
                                    <td className="py-1.5 pl-2 pr-1 text-center font-mono tabular-nums text-[10px] text-slate-400">
                                      {idx + 1}
                                    </td>
                                    {/* 1. เลขออเดอร์ */}
                                    <td
                                      className="py-1.5 px-1.5 overflow-hidden tabular-nums"
                                      title={orderMetaTooltip}
                                    >
                                      <button
                                        type="button"
                                        onClick={() => openOrderDetailModal(ord, selectedPlanDate)}
                                        title={`คลิกเพื่อดูรายละเอียดออเดอร์ ${ord.orderNumber}`}
                                        className={`font-mono font-semibold hover:underline underline-offset-2 truncate leading-tight text-left max-w-full block cursor-pointer ${
                                          isSalesPlanMode
                                            ? 'text-[#0F766E] hover:text-teal-800'
                                            : 'text-[#1D4ED8] hover:text-blue-800'
                                        }`}
                                      >
                                        {ord.orderNumber}
                                      </button>
                                      {hasOrderMetaFlags && (
                                        <div className="flex items-center gap-1 mt-0.5 leading-none truncate">
                                          {isSalesMotocycleRow(ord) && (
                                            <span
                                              className="text-[9.5px] font-extrabold text-cyan-700 shrink-0"
                                              title="งานพ่วง · พนักงานขาย (Motocycle)"
                                            >
                                              MC
                                            </span>
                                          )}
                                          {isSalesPreorderRow(ord) && (
                                            <span
                                              className="text-[9.5px] font-extrabold text-indigo-700 shrink-0"
                                              title="งานพ่วง · พนักงานขาย (Pre-Order)"
                                            >
                                              PO
                                            </span>
                                          )}
                                          {!isCompleted && ord.sla.priority === 'critical' && (
                                            <span
                                              className="text-[10px] font-bold text-[#DC2626] truncate"
                                              title={ord.sla.detailLabel}
                                            >
                                              {ord.sla.shortLabel}
                                            </span>
                                          )}
                                          {!isCompleted && ord.sla.priority === 'due_soon' && (
                                            <span
                                              className="text-[10px] font-bold text-[#D97706] truncate"
                                              title={ord.sla.detailLabel}
                                            >
                                              {ord.sla.shortLabel}
                                            </span>
                                          )}
                                          {ord.carryoverMeta.isCarryover && (
                                            <span
                                              className={`text-[10px] font-bold truncate ${
                                                ord.carryoverMeta.isRepeated
                                                  ? 'text-[#DC2626]'
                                                  : 'text-indigo-700'
                                              }`}
                                            >
                                              {ord.carryoverMeta.shortBadgeLabel}
                                            </span>
                                          )}
                                          {ord.missingFromLatestUpload && (
                                            <span
                                              className="text-[10px] font-bold text-[#D97706] shrink-0"
                                              title="ออเดอร์นี้ไม่ปรากฏในไฟล์ BigSeller ที่อัปโหลดล่าสุด"
                                            >
                                              เช็ก
                                            </span>
                                          )}
                                          {ord.hasScientificOrderId && (
                                            <span
                                              className="text-[10px] font-semibold text-amber-700 shrink-0"
                                              title="เลขออเดอร์ถูกย่อจาก CSV Excel — แนะนำ Export .xlsx"
                                            >
                                              E+
                                            </span>
                                          )}
                                        </div>
                                      )}
                                    </td>
                                    {/* 2. ผู้รับ + เบอร์โทร (Stacked Compact) */}
                                    <td className="py-1.5 px-1.5 overflow-hidden tabular-nums">
                                      <div
                                        className="font-semibold text-slate-900 truncate leading-tight"
                                        title={ord.recipientName || '-'}
                                      >
                                        {ord.recipientName || '-'}
                                      </div>
                                      <div className="mt-0.5 leading-tight truncate">
                                        {ord.phone &&
                                        !/^\*+$/.test(ord.phone) &&
                                        !/e\+/i.test(ord.phone) ? (
                                          <a
                                            href={telHref}
                                            className="inline-flex items-center gap-0.5 font-mono text-[10px] text-blue-700 hover:underline max-w-full truncate"
                                          >
                                            <Phone className="w-2.5 h-2.5 shrink-0" />
                                            <span className="truncate">{ord.phone}</span>
                                          </a>
                                        ) : (
                                          <span className="font-mono text-[10px] text-amber-700">
                                            {ord.phone || '-'}
                                          </span>
                                        )}
                                      </div>
                                    </td>
                                    {/* 3. ที่อยู่จัดส่ง */}
                                    <td className="py-1.5 px-1.5 overflow-hidden">
                                      <div className="flex items-center gap-1 min-w-0">
                                        <span
                                          className="text-slate-700 truncate flex-1 min-w-0"
                                          title={ord.address || compactAddress}
                                        >
                                          {compactAddress}
                                        </span>
                                        {mapsQuery && (
                                          <a
                                            href={mapsQuery}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            title="เปิดที่อยู่ใน Google Maps"
                                            aria-label={`เปิดแผนที่ ${ord.orderNumber}`}
                                            className="text-blue-600 hover:text-blue-800 shrink-0"
                                          >
                                            <ExternalLink className="w-3 h-3" />
                                          </a>
                                        )}
                                      </div>
                                    </td>
                                    {/* 4. ชื่อสินค้า */}
                                    <td className="py-1.5 px-1.5 overflow-hidden">
                                      <div
                                        className="text-slate-800 font-medium truncate"
                                        title={productTooltip}
                                      >
                                        {inlineProductLabel}
                                      </div>
                                    </td>
                                    {/* 5. จำนวนแพค */}
                                    <td
                                      className="py-1.5 px-1 text-right font-mono tabular-nums whitespace-nowrap"
                                      title={`${ord.totalPacks} แพค (${ord.totalQuantity} ชุด)`}
                                    >
                                      <span className="font-bold text-[#1D4ED8]">
                                        {ord.totalPacks}
                                      </span>
                                    </td>
                                    {/* 6. หมายเหตุ และใบกำกับภาษี */}
                                    <td className="py-1.5 px-1.5 overflow-hidden">
                                      <div className="flex items-center justify-between gap-1 min-w-0 group/note">
                                        {hasAnyNoteOrTax ? (
                                          <div className="flex items-center gap-1 text-[10px] min-w-0 flex-1 overflow-hidden">
                                            {renderOrderTaxInvoiceBadge(ord)}
                                            {ord.noteFlags.weekdayOfficeHoursOnly && (
                                              <span
                                                className="font-semibold text-[#D97706] whitespace-nowrap shrink-0"
                                                title="ส่งจันทร์–ศุกร์ เวลาราชการเท่านั้น"
                                              >
                                                [จ-ศ]
                                              </span>
                                            )}
                                            {combinedNote && (
                                              <button
                                                type="button"
                                                onClick={() => openNoteEditorModal(ord)}
                                                className="text-left text-amber-800 hover:text-amber-950 hover:underline truncate min-w-0 cursor-pointer"
                                                title={`${combinedNote}\n(คลิกเพื่อแก้ไขหมายเหตุ)`}
                                              >
                                                {combinedNote}
                                              </button>
                                            )}
                                          </div>
                                        ) : (
                                          <button
                                            type="button"
                                            onClick={() => openNoteEditorModal(ord)}
                                            className="inline-flex items-center gap-0.5 text-[10px] text-slate-400 hover:text-[#1D4ED8] transition-colors cursor-pointer truncate"
                                            title="เพิ่มหมายเหตุเพิ่มเติมสำหรับออเดอร์นี้"
                                          >
                                            <Plus className="w-2.5 h-2.5 shrink-0" />
                                            <span className="truncate">หมายเหตุ</span>
                                          </button>
                                        )}
                                        {hasAnyNoteOrTax && (
                                          <button
                                            type="button"
                                            onClick={() => openNoteEditorModal(ord)}
                                            className="p-0.5 rounded text-slate-400 hover:text-[#1D4ED8] hover:bg-blue-50 transition-colors shrink-0 cursor-pointer"
                                            title="เพิ่ม / แก้ไขหมายเหตุ"
                                            aria-label={`แก้ไขหมายเหตุ ${ord.orderNumber}`}
                                          >
                                            <Pencil className="w-2.5 h-2.5" />
                                          </button>
                                        )}
                                      </div>
                                    </td>
                                    {/* 7. สถานะ / ย้ายคัน (No Completed Checkbox; 4 Status Options Only) */}
                                    <td className="py-1.5 pl-1 pr-2.5 text-right whitespace-nowrap">
                                      <div className="flex items-center justify-end gap-1">
                                        {isCompleted ? (
                                          <span
                                            className="inline-flex items-center justify-center w-[72px] h-6 text-[10px] font-bold text-[#16A34A] whitespace-nowrap"
                                            title="พนักงานขับรถบันทึกจัดส่งสำเร็จแล้ว"
                                          >
                                            จัดส่งสำเร็จ
                                          </span>
                                        ) : (
                                          <select
                                            value={dropdownStatusValue}
                                            onChange={(e) => {
                                              const nextVal = e.target.value as OnlineDeliveryStatus;
                                              const resolvedStatus =
                                                nextVal === 'pending' && ord.carryoverMeta.isCarryover
                                                  ? 'carryover'
                                                  : nextVal;
                                              void handleUpdateOrderDeliveryStatus(
                                                ord,
                                                resolvedStatus,
                                                trip
                                              );
                                            }}
                                            aria-label={`สถานะจัดส่ง ${ord.orderNumber}`}
                                            className={`w-[72px] h-6 px-1 rounded text-[10px] font-bold border cursor-pointer focus:outline-none ${getStatusSelectClasses(
                                              dropdownStatusValue
                                            )}`}
                                          >
                                            <option value="pending">รอจัดส่ง</option>
                                            <option value="delivering">กำลังส่ง</option>
                                            <option value="deferred">เลื่อนส่ง</option>
                                            <option value="cancelled">ยกเลิก</option>
                                          </select>
                                        )}
                                        <select
                                          value={
                                            isSalesPlanMode
                                              ? tripSalesRound || SALES_DELIVERY_ROUNDS[0]
                                              : trip.tripId
                                          }
                                          onChange={(e) => handleMoveOrderToTrip(ord, e.target.value)}
                                          aria-label={
                                            isSalesPlanMode
                                              ? `ย้ายรอบจัดส่ง ${ord.orderNumber}`
                                              : `ย้ายคัน ${ord.orderNumber}`
                                          }
                                          className={`${
                                            isSalesPlanMode ? 'w-[155px]' : 'w-[82px]'
                                          } h-6 px-1 text-[10px] bg-slate-50 border border-slate-200 rounded text-slate-600 focus:outline-none focus:border-blue-500 cursor-pointer`}
                                        >
                                          {isSalesPlanMode ? (
                                            SALES_DELIVERY_ROUNDS.map((roundName) => {
                                              const vacant =
                                                salesVacantCountByRound.get(roundName) ?? 0;
                                              const quota = availableSalesVehiclesToday.length;
                                              const isCurrentRound = roundName === tripSalesRound;
                                              const isFullTarget =
                                                !isCurrentRound && quota > 0 && vacant === 0;
                                              return (
                                                <option
                                                  key={roundName}
                                                  value={roundName}
                                                  disabled={isFullTarget}
                                                >
                                                  {roundName}
                                                  {quota > 0
                                                    ? isFullTarget
                                                      ? ' (เต็ม)'
                                                      : ` (ว่าง ${vacant}/${quota})`
                                                    : ''}
                                                </option>
                                              );
                                            })
                                          ) : (
                                            <>
                                              {plannedTrips.map((t) => (
                                                <option key={t.tripId} value={t.tripId}>
                                                  {t.tripId}
                                                </option>
                                              ))}
                                              <option value="__NEW_TRIP__">+ แยกคันใหม่</option>
                                            </>
                                          )}
                                          {(ord.deliveryStatus === 'pending' ||
                                            ord.deliveryStatus === 'carryover' ||
                                            ord.deliveryStatus === 'delivering') && (
                                            <option value="__RETURN_UNASSIGNED__">
                                              ↩ ย้ายกลับรอจัดแผน
                                            </option>
                                          )}
                                        </select>
                                        {(ord.deliveryStatus === 'pending' ||
                                          ord.deliveryStatus === 'carryover' ||
                                          ord.deliveryStatus === 'delivering') && (
                                          <button
                                            type="button"
                                            disabled={isSyncingInline || isMatchingUnassigned}
                                            onClick={() =>
                                              void handleReturnOrdersToUnassigned(
                                                [ord],
                                                `ออเดอร์ ${ord.orderNumber}`
                                              )
                                            }
                                            title="ย้ายไปพักในรอจัดแผน"
                                            aria-label={`ย้ายออเดอร์ ${ord.orderNumber} ไปพักในรอจัดแผน`}
                                            className="w-5 h-6 rounded border border-slate-200 bg-white hover:bg-amber-50 hover:border-amber-300 text-slate-500 hover:text-amber-700 inline-flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50 shrink-0"
                                          >
                                            <CornerUpLeft className="w-3 h-3" />
                                          </button>
                                        )}
                                        {isSalesPlanMode &&
                                          (ord.deliveryStatus === 'pending' ||
                                            ord.deliveryStatus === 'carryover' ||
                                            ord.deliveryStatus === 'delivering') && (
                                            <button
                                              type="button"
                                              disabled={
                                                isSyncingInline ||
                                                isMatchingUnassigned ||
                                                transferringOrderKey !== null
                                              }
                                              onClick={() => void handleTransferOrderToPiggyback(ord)}
                                              title="ย้ายไปรอจัดงาน (แผนจัดส่งออนไลน์)"
                                              aria-label={`ย้ายออเดอร์ ${ord.orderNumber} ไปรอจัดงาน`}
                                              className="w-5 h-6 rounded border border-slate-200 bg-white hover:bg-cyan-50 hover:border-cyan-300 text-slate-500 hover:text-cyan-700 inline-flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50 shrink-0"
                                            >
                                              {transferringOrderKey === ord.orderGroupKey ? (
                                                <Loader2 className="w-3 h-3 animate-spin" />
                                              ) : (
                                                <ArrowLeftRight className="w-3 h-3" />
                                              )}
                                            </button>
                                          )}
                                        <button
                                          type="button"
                                          onClick={() => void handleCopyOrderTrackingLink(ord)}
                                          title="คัดลอกลิงก์ติดตามพัสดุ 1-Click สำหรับลูกค้า"
                                          aria-label={`คัดลอกลิงก์ติดตาม ${ord.orderNumber}`}
                                          className={`w-5 h-6 rounded border inline-flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
                                            copiedTrackingOrderKey === ord.orderGroupKey
                                              ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                                              : 'border-slate-200 bg-white hover:bg-blue-50 hover:border-blue-300 text-slate-500 hover:text-blue-700'
                                          }`}
                                        >
                                          {copiedTrackingOrderKey === ord.orderGroupKey ? (
                                            <Check className="w-3 h-3" />
                                          ) : (
                                            <Link2 className="w-3 h-3" />
                                          )}
                                        </button>
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                        )}
                      </div>
                    );
                  };

                if (isSalesPlanMode) {
                  const visibleRoundGroups =
                    selectedTripId === 'ALL'
                      ? salesRoundSlotGroups
                      : salesRoundSlotGroups.filter((g) => g.roundName === selectedTripId);

                  if (availableSalesVehiclesToday.length === 0 && plannedTrips.length === 0) {
                    return (
                      <div className="bg-white rounded-2xl border border-slate-200 p-8 sm:p-10 text-center space-y-3">
                        <div className="text-sm font-bold text-slate-800">
                          ยังไม่ได้เลือกรถที่เข้าวิ่งงานเซลล์ในวันที่ {formatThaiShortDate(selectedPlanDate)}
                        </div>
                        <p className="text-xs text-slate-500 max-w-md mx-auto">
                          จำนวนช่องตารางในแต่ละรอบ (รอบ 1–4) จะแสดงตามจำนวนรถที่เข้าวิ่งงานในวันนี้ โดยจำกัด 1 ออเดอร์ต่อ 1 ช่อง และรถ 1 คันสามารถวิ่งซ้ำข้ามรอบได้ไม่จำกัด
                        </p>
                        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => setIsFleetAvailabilityOpen(true)}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0F766E] hover:bg-teal-800 text-white text-xs font-bold cursor-pointer"
                          >
                            <Truck className="w-4 h-4" />
                            <span>เลือกรถเข้าวิ่งงานวันนี้</span>
                          </button>
                          {datasetSummary.unassignedOrderCount > 0 && (
                            <button
                              type="button"
                              onClick={() => setViewMode('unassigned')}
                              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer"
                            >
                              <Inbox className="w-4 h-4" />
                              <span>
                                เปิดแถบรอจัดแผน ({datasetSummary.unassignedOrderCount} ออเดอร์)
                              </span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  }

                  const waitingPool = fullGroupedDataset.unassignedOrders;

                  return (
                    <div className="space-y-4">
                      {visibleRoundGroups.map((group) => {
                        const sortedWaitingForRound =
                          waitingPool.length > 0
                            ? [...waitingPool].sort((a, b) => {
                                const aInfo = extractSalesPreferredTimeSlot(a);
                                const bInfo = extractSalesPreferredTimeSlot(b);
                                const aScore =
                                  aInfo.bucket === group.roundName
                                    ? 0
                                    : aInfo.bucket === SALES_NORMAL_ROUND_BUCKET
                                    ? 1
                                    : 2;
                                const bScore =
                                  bInfo.bucket === group.roundName
                                    ? 0
                                    : bInfo.bucket === SALES_NORMAL_ROUND_BUCKET
                                    ? 1
                                    : 2;
                                if (aScore !== bScore) return aScore - bScore;
                                return b.totalPacks - a.totalPacks;
                              })
                            : [];

                        const activeVacantSlot = group.slots.find(
                          (s) => s.isEmpty && s.vehicle && s.slotKey === activeQuickAssignSlotKey
                        );
                        const roundOccupiedVehMap =
                          salesOccupiedVehicleIdsByRound.get(group.roundName) ||
                          new Map<string, string>();

                        return (
                          <section
                            key={group.roundName}
                            className="bg-white rounded-2xl border border-slate-200 overflow-hidden"
                          >
                            {/* Round Header */}
                            <div className="px-4 py-3 bg-slate-50/80 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 tabular-nums">
                              <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
                                <span className="w-6 h-6 rounded-md bg-[#0F766E] text-white text-xs font-bold inline-flex items-center justify-center shrink-0">
                                  {group.roundIndex}
                                </span>
                                <h3 className="text-sm font-bold text-slate-900">
                                  {group.roundName}
                                </h3>
                                <span className="text-xs font-semibold text-slate-600">
                                  · จัดลงแล้ว{' '}
                                  <strong className="font-mono text-slate-900">
                                    {group.occupiedCount}/{group.dailyVehicleQuota}
                                  </strong>{' '}
                                  ช่อง
                                </span>
                                <span
                                  className={`text-xs font-semibold ${
                                    group.vacantCount > 0 ? 'text-teal-700' : 'text-slate-500'
                                  }`}
                                >
                                  · ช่องว่าง {group.vacantCount} ช่อง
                                </span>
                                <span className="text-xs text-slate-600">
                                  · {group.totalPacks.toLocaleString()} แพค
                                </span>
                                {group.overflowCount > 0 && (
                                  <span className="text-xs font-bold text-[#DC2626]">
                                    · เกินโควตารถวันนี้ {group.overflowCount} งาน
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <span className="text-[11px] text-slate-500 hidden sm:inline">
                                  ลากการ์ดลงกรอบรถ / สลับตำแหน่ง หรือกดปุ่มรอบ 1–4 ได้ทันที
                                </span>
                                {group.dailyVehicleQuota === 0 && (
                                  <button
                                    type="button"
                                    onClick={() => setIsFleetAvailabilityOpen(true)}
                                    className="h-7 px-2.5 rounded-lg bg-white hover:bg-teal-50 border border-slate-200 hover:border-teal-300 text-teal-800 text-[11px] font-bold cursor-pointer whitespace-nowrap"
                                  >
                                    ตั้งค่ารถวิ่งวันนี้
                                  </button>
                                )}
                              </div>
                            </div>

                            {/* Round Slot Grid: N Daily Vehicle Slots (Occupied Order Cards + Empty Dashed Slots) */}
                            <div className="p-3 sm:p-4 space-y-3">
                              {group.slots.length === 0 ? (
                                <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/40 px-4 py-5 text-center text-xs text-slate-500">
                                  ยังไม่มีรถเข้าวิ่งงานวันนี้ในรอบนี้ — กดปุ่ม &ldquo;ตั้งค่ารถวิ่งวันนี้&rdquo; เพื่อกำหนดจำนวนช่องตารางของรอบนี้
                                </div>
                              ) : (
                                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-2.5">
                                  {group.slots.map((slot) => {
                                    if (!slot.isEmpty && slot.trip) {
                                      const trip = slot.trip;
                                      const ord = trip.orders[0];
                                      if (!ord) return null;

                                      const pref = extractSalesPreferredTimeSlot(ord);
                                      const saveStatus = tripSaveStatusMap.get(trip.tripId);
                                      const isSavingThisTrip = savingTripId === trip.tripId;
                                      const isAlreadySynced = Boolean(
                                        canUseSheets &&
                                          saveStatus &&
                                          !saveStatus.hasUnsaved &&
                                          saveStatus.savedRowCount > 0
                                      );
                                      const tripReturnableOrders = trip.orders.filter(
                                        (o) =>
                                          o.deliveryStatus === 'pending' ||
                                          o.deliveryStatus === 'carryover' ||
                                          o.deliveryStatus === 'delivering'
                                      );
                                      const isCompleted = ord.deliveryStatus === 'completed';
                                      const isDelivering = ord.deliveryStatus === 'delivering';
                                      const isCarryover = ord.deliveryStatus === 'carryover';
                                      const hasCompletedInTrip = trip.orders.some(
                                        (o) => o.deliveryStatus === 'completed'
                                      );
                                      const canDragThisTrip =
                                        !hasCompletedInTrip &&
                                        !isSyncingInline &&
                                        !isMatchingUnassigned &&
                                        !isSavingToSheets;
                                      const isDraggingThisSlot =
                                        salesDragItem?.source === 'truck_slot' &&
                                        salesDragItem.sourceTripId === trip.tripId;
                                      const isDropHoverOccupied =
                                        Boolean(salesDragItem) &&
                                        salesDragOverSlotKey === slot.slotKey &&
                                        !isDraggingThisSlot;

                                      const statusLabel = isCompleted
                                        ? 'ส่งสำเร็จ'
                                        : isDelivering
                                        ? 'กำลังส่ง'
                                        : isCarryover
                                        ? 'ยกยอด'
                                        : 'จัดลงรถแล้ว';
                                      const statusStyle = isCompleted
                                        ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
                                        : isDelivering
                                        ? 'text-indigo-700 bg-indigo-50 border-indigo-200'
                                        : isCarryover
                                        ? 'text-amber-700 bg-amber-50 border-amber-200'
                                        : 'text-teal-800 bg-teal-50 border-teal-200';

                                      const isOverLimit = trip.isOverPacks || slot.isOverflow;

                                      return (
                                        <div
                                          key={slot.slotKey}
                                          draggable={canDragThisTrip}
                                          onDragStart={(e) => {
                                            if (!canDragThisTrip) {
                                              e.preventDefault();
                                              return;
                                            }
                                            handleStartSalesDrag(e, {
                                              source: 'truck_slot',
                                              orderGroupKey: ord.orderGroupKey,
                                              orderNumber: ord.orderNumber,
                                              sourceTripId: trip.tripId,
                                              sourceRoundName: group.roundName,
                                              sourceVehicleId: trip.vehicleId,
                                              sourceSlotKey: slot.slotKey,
                                            });
                                          }}
                                          onDragEnd={clearSalesDragState}
                                          onDragOver={(e) => {
                                            if (!salesDragItem || isDraggingThisSlot) return;
                                            e.preventDefault();
                                            e.dataTransfer.dropEffect = hasCompletedInTrip
                                              ? 'none'
                                              : 'move';
                                            if (salesDragOverSlotKey !== slot.slotKey) {
                                              setSalesDragOverSlotKey(slot.slotKey);
                                            }
                                          }}
                                          onDragLeave={(e) => {
                                            if (
                                              !e.currentTarget.contains(
                                                e.relatedTarget as Node | null
                                              ) &&
                                              salesDragOverSlotKey === slot.slotKey
                                            ) {
                                              setSalesDragOverSlotKey(null);
                                            }
                                          }}
                                          onDrop={(e) =>
                                            handleDropOnSalesSlot(e, group.roundName, slot)
                                          }
                                          className={`rounded-xl border p-3 flex flex-col justify-between gap-2.5 transition-all bg-white tabular-nums ${
                                            isDraggingThisSlot
                                              ? 'opacity-45 scale-[0.98] border-[#1D5297] ring-1 ring-blue-200'
                                              : isDropHoverOccupied
                                              ? hasCompletedInTrip
                                                ? 'border-rose-400 bg-rose-50/40 ring-2 ring-rose-200'
                                                : 'border-[#1D5297] bg-blue-50/35 ring-2 ring-blue-300/70'
                                              : isOverLimit
                                              ? 'border-rose-300 ring-1 ring-rose-100'
                                              : isCompleted
                                              ? 'border-emerald-200 bg-emerald-50/20'
                                              : 'border-slate-200 hover:border-[#1D5297]/60'
                                          } ${
                                            canDragThisTrip
                                              ? 'cursor-grab active:cursor-grabbing'
                                              : ''
                                          }`}
                                        >
                                          {/* Dynamic Drag-Over Swap / Lock Banner */}
                                          {isDropHoverOccupied && (
                                            <div
                                              className={`-mx-1 -mt-1 px-2 py-1 rounded-lg text-[10px] font-bold flex items-center justify-center gap-1 text-center ${
                                                hasCompletedInTrip
                                                  ? 'bg-rose-600 text-white'
                                                  : 'bg-[#1D5297] text-white'
                                              }`}
                                            >
                                              <ArrowLeftRight className="w-3 h-3 shrink-0" />
                                              <span className="truncate">
                                                {hasCompletedInTrip
                                                  ? 'ล็อกอยู่ · งานนี้ส่งสำเร็จแล้ว'
                                                  : `สลับตำแหน่งกับ #${ord.orderNumber}`}
                                              </span>
                                            </div>
                                          )}

                                          {/* Top: Slot Index + Status */}
                                          <div className="space-y-1.5 min-w-0">
                                            <div className="flex items-center justify-between gap-1.5">
                                              <span
                                                className={`inline-flex items-center gap-1 text-[11px] font-bold truncate ${
                                                  slot.isOverflow
                                                    ? 'text-rose-700'
                                                    : 'text-slate-500'
                                                }`}
                                              >
                                                {canDragThisTrip && (
                                                  <GripVertical
                                                    className="w-3 h-3 text-slate-400 shrink-0"
                                                    aria-hidden="true"
                                                  />
                                                )}
                                                <span className="truncate">
                                                  {slot.isOverflow
                                                    ? `เกินโควต้า #${slot.slotIndex}`
                                                    : `ช่องที่ ${slot.slotIndex}`}
                                                </span>
                                              </span>
                                              <span
                                                className={`px-1.5 py-0.5 rounded-md border text-[10px] font-bold whitespace-nowrap shrink-0 ${statusStyle}`}
                                              >
                                                {statusLabel}
                                              </span>
                                            </div>

                                            {/* Order Number (Clickable for Detail/Edit) + Packs */}
                                            <div className="flex items-baseline justify-between gap-2">
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  openOrderDetailModal(ord, selectedPlanDate)
                                                }
                                                title="คลิกเพื่อดูรายละเอียดและแก้ไขออเดอร์"
                                                className="font-mono text-xs font-extrabold text-[#0F766E] hover:text-teal-900 hover:underline underline-offset-2 cursor-pointer text-left truncate"
                                              >
                                                #{ord.orderNumber}
                                              </button>
                                              <span
                                                className={`font-mono text-xs font-extrabold whitespace-nowrap shrink-0 ${
                                                  trip.isOverPacks
                                                    ? 'text-[#DC2626]'
                                                    : 'text-[#1D4ED8]'
                                                }`}
                                              >
                                                {trip.totalPacks.toLocaleString()} แพค
                                              </span>
                                            </div>

                                            {trip.orders.length > 1 && (
                                              <div className="flex flex-wrap gap-1 pt-0.5">
                                                {trip.orders.slice(1).map((extraOrd) => (
                                                  <button
                                                    key={extraOrd.orderGroupKey}
                                                    type="button"
                                                    onClick={() =>
                                                      openOrderDetailModal(
                                                        extraOrd,
                                                        selectedPlanDate
                                                      )
                                                    }
                                                    className="font-mono text-[10px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded cursor-pointer hover:underline"
                                                  >
                                                    +#{extraOrd.orderNumber}
                                                  </button>
                                                ))}
                                              </div>
                                            )}

                                            {/* Customer + Address + Preferred Time */}
                                            <div className="text-xs font-semibold text-slate-900 truncate">
                                              {ord.recipientName || '-'}
                                            </div>
                                            <div
                                              className="text-[11px] text-slate-500 truncate"
                                              title={ord.address || ''}
                                            >
                                              {ord.address || '-'}
                                              {ord.postalCode ? ` (${ord.postalCode})` : ''}
                                            </div>
                                            <div className="flex items-center justify-between gap-1 text-[10px] text-slate-500">
                                              <span className="inline-flex items-center gap-1 truncate">
                                                <Clock className="w-3 h-3 text-slate-400 shrink-0" />
                                                <span className="truncate">
                                                  {pref.timeSlotLabel}
                                                </span>
                                              </span>
                                              {renderOrderTaxInvoiceBadge(ord)}
                                            </div>
                                            <div className="flex items-center gap-1 flex-wrap pt-0.5">
                                              {(() => {
                                                const md = parseMultiDropMeta(ord.sellerNote);
                                                if (!md) return null;
                                                const isCollector =
                                                  md.paymentCollectionMode === 'split' ||
                                                  md.stopNumber === md.lumpSumStopNumber;
                                                return (
                                                  <span
                                                    title={`ออเดอร์ส่งหลายจุด บิลแม่ ${md.parentOrderNumber} (จุด ${md.stopNumber}/${md.totalStops})`}
                                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-violet-50 border border-violet-200 text-[10px] font-bold text-violet-800 max-w-full truncate"
                                                  >
                                                    <MapPin className="w-2.5 h-2.5 text-violet-600 shrink-0" />
                                                    <span className="truncate">
                                                      จุด {md.stopNumber}/{md.totalStops} ·{' '}
                                                      {md.paymentCollectionMode === 'lump_sum'
                                                        ? isCollector
                                                          ? 'เก็บรวมจุดนี้'
                                                          : `฿0 (เก็บจุด ${md.lumpSumStopNumber})`
                                                        : 'แยกเก็บ'}
                                                    </span>
                                                  </span>
                                                );
                                              })()}
                                              {ord.billNumber ? (
                                                <span
                                                  title={`หมายเลขบิล: ${ord.billNumber}`}
                                                  className="inline-flex items-center px-1.5 py-0.5 rounded bg-teal-50 border border-teal-200 font-mono text-[10px] font-bold text-teal-800 truncate max-w-full"
                                                >
                                                  บิล: {ord.billNumber}
                                                </span>
                                              ) : (
                                                <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-[10px] font-semibold text-amber-800">
                                                  รอเปิดบิล
                                                </span>
                                              )}
                                            </div>
                                          </div>

                                          {/* Middle: Truck Selector + Real-time 1-Click Round Switcher */}
                                          <div className="space-y-2 pt-2 border-t border-slate-100">
                                            {/* Vehicle Dropdown */}
                                            <div className="flex items-center gap-1.5">
                                              <Truck className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                                              <select
                                                value={trip.vehicleId || ''}
                                                disabled={isCompleted || isSyncingInline}
                                                onChange={(e) =>
                                                  handleChangeTripVehicle(
                                                    trip.tripId,
                                                    e.target.value
                                                  )
                                                }
                                                aria-label="เลือกรถจัดส่งในช่องนี้"
                                                className="h-7 flex-1 min-w-0 px-1.5 text-[11px] font-semibold bg-slate-50 border border-slate-200 rounded-md text-slate-800 focus:outline-none focus:border-teal-600 cursor-pointer disabled:opacity-60"
                                              >
                                                <option value="">-- ยังไม่ระบุรถ --</option>
                                                {fleetVehicles.map((v) => {
                                                  const occTripId = roundOccupiedVehMap.get(v.id);
                                                  const isOccupiedByOther = Boolean(
                                                    occTripId && occTripId !== trip.tripId
                                                  );
                                                  const isOffToday =
                                                    todayUnavailableVehicleIds.includes(v.id);
                                                  return (
                                                    <option
                                                      key={v.id}
                                                      value={v.id}
                                                      disabled={isOccupiedByOther}
                                                    >
                                                      {v.plateNumber}
                                                      {v.driverName ? ` (${v.driverName})` : ''}
                                                      {isOccupiedByOther
                                                        ? ' [ใช้งานแล้วในรอบนี้]'
                                                        : isOffToday
                                                        ? ' [หยุดวันนี้]'
                                                        : ''}
                                                    </option>
                                                  );
                                                })}
                                              </select>
                                            </div>

                                            {/* Real-Time 1-Click Round Switcher (รอบ 1 | รอบ 2 | รอบ 3 | รอบ 4) */}
                                            <div>
                                              <div className="flex items-center justify-between text-[10px] font-semibold text-slate-500 mb-1">
                                                <span className="inline-flex items-center gap-1">
                                                  <ArrowLeftRight className="w-2.5 h-2.5 text-teal-700" />
                                                  สลับรอบส่ง
                                                </span>
                                                <span className="text-slate-400">
                                                  {trip.vehiclePlate || 'รอรถ'}
                                                </span>
                                              </div>
                                              <div className="grid grid-cols-4 gap-1">
                                                {SALES_DELIVERY_ROUNDS.map((rName, rIdx) => {
                                                  const isCurrentRound =
                                                    rName === group.roundName;
                                                  const targetVacant =
                                                    salesVacantCountByRound.get(rName) ?? 0;
                                                  const isTargetFull =
                                                    !isCurrentRound &&
                                                    availableSalesVehiclesToday.length > 0 &&
                                                    targetVacant <= 0;
                                                  return (
                                                    <button
                                                      key={rName}
                                                      type="button"
                                                      disabled={
                                                        isCurrentRound ||
                                                        isTargetFull ||
                                                        isCompleted ||
                                                        isSyncingInline ||
                                                        isSavingToSheets
                                                      }
                                                      onClick={() =>
                                                        handleMoveOrderToTrip(ord, rName)
                                                      }
                                                      title={
                                                        isCurrentRound
                                                          ? `อยู่ใน${rName}แล้ว`
                                                          : isTargetFull
                                                          ? `${rName} เต็มครบทุกช่องแล้ว`
                                                          : `สลับออเดอร์ #${ord.orderNumber} ไป ${rName} (ว่าง ${targetVacant} ช่อง)`
                                                      }
                                                      className={`h-7 rounded-md text-[11px] font-bold border transition-colors whitespace-nowrap ${
                                                        isCurrentRound
                                                          ? 'bg-[#0F766E] text-white border-[#0F766E] cursor-default'
                                                          : isTargetFull || isCompleted
                                                          ? 'bg-slate-50 text-slate-300 border-slate-200 cursor-not-allowed'
                                                          : 'bg-white hover:bg-teal-50 text-slate-700 hover:text-teal-800 border-slate-200 hover:border-teal-400 cursor-pointer'
                                                      }`}
                                                    >
                                                      รอบ {rIdx + 1}
                                                    </button>
                                                  );
                                                })}
                                              </div>
                                            </div>

                                            {/* Compact Card Actions */}
                                            <div className="flex items-center justify-between gap-1 pt-1 border-t border-slate-100">
                                              <div className="flex items-center gap-1">
                                                <button
                                                  type="button"
                                                  onClick={() => openPrintForTrip(trip)}
                                                  title="พิมพ์ใบเบิก/ใบจัดส่ง"
                                                  className="h-6 px-1.5 rounded-md bg-slate-50 hover:bg-blue-50 text-slate-600 hover:text-blue-700 border border-slate-200 text-[10px] font-semibold inline-flex items-center gap-0.5 cursor-pointer"
                                                >
                                                  <Printer className="w-3 h-3" />
                                                  <span>ใบเบิก</span>
                                                </button>
                                              </div>
                                              <div className="flex items-center gap-1">
                                                {!isCompleted &&
                                                  ord.totalPacks > SALES_TRUCK_SPLIT_THRESHOLD_PACKS && (
                                                    <button
                                                      type="button"
                                                      disabled={isSyncingInline || isSavingToSheets}
                                                      onClick={() => setSplitTargetOrder(ord)}
                                                      title={`แตกออเดอร์ #${ord.orderNumber} (${ord.totalPacks.toLocaleString()} แพค) เป็นหลายคัน`}
                                                      className="h-6 px-1.5 rounded-md bg-amber-500 hover:bg-amber-600 text-white text-[10px] font-bold inline-flex items-center gap-0.5 cursor-pointer disabled:opacity-50"
                                                    >
                                                      <GitBranch className="w-3 h-3" />
                                                      <span>แตกรถ</span>
                                                    </button>
                                                  )}
                                                {tripReturnableOrders.length > 0 && (
                                                  <button
                                                    type="button"
                                                    disabled={
                                                      isSyncingInline || isMatchingUnassigned
                                                    }
                                                    onClick={() =>
                                                      void handleReturnOrdersToUnassigned(
                                                        tripReturnableOrders,
                                                        `ออเดอร์ #${ord.orderNumber}`
                                                      )
                                                    }
                                                    title="ถอดออเดอร์กลับไปแถบรอจัดแผน"
                                                    className="h-6 px-1.5 rounded-md bg-white hover:bg-amber-50 text-slate-600 hover:text-amber-800 border border-slate-200 hover:border-amber-300 text-[10px] font-semibold inline-flex items-center gap-0.5 cursor-pointer disabled:opacity-50"
                                                  >
                                                    <CornerUpLeft className="w-3 h-3" />
                                                    <span>คืน</span>
                                                  </button>
                                                )}
                                                <button
                                                  type="button"
                                                  disabled={
                                                    isSyncingInline ||
                                                    isSavingToSheets ||
                                                    isRollingOver ||
                                                    Boolean(savingTripId)
                                                  }
                                                  onClick={() =>
                                                    void handleSaveSingleTripToSheets(trip)
                                                  }
                                                  title={
                                                    isAlreadySynced
                                                      ? 'ซิงก์กับ Google Sheets แล้ว (กดเพื่อบันทึกซ้ำ)'
                                                      : 'บันทึกเที่ยวนี้ลง Google Sheets'
                                                  }
                                                  className={`h-6 px-2 rounded-md text-[10px] font-bold inline-flex items-center gap-0.5 cursor-pointer disabled:opacity-50 ${
                                                    isAlreadySynced
                                                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100'
                                                      : 'bg-emerald-600 text-white hover:bg-emerald-700'
                                                  }`}
                                                >
                                                  {isSavingThisTrip ? (
                                                    <Loader2 className="w-3 h-3 animate-spin" />
                                                  ) : isAlreadySynced ? (
                                                    <CheckCircle2 className="w-3 h-3" />
                                                  ) : (
                                                    <CloudUpload className="w-3 h-3" />
                                                  )}
                                                  <span>{isAlreadySynced ? 'แล้ว' : 'บันทึก'}</span>
                                                </button>
                                              </div>
                                            </div>
                                          </div>
                                        </div>
                                      );
                                    }

                                    if (!slot.vehicle) return null;
                                    const isQuickPickerOpen =
                                      activeQuickAssignSlotKey === slot.slotKey;
                                    const isVacantDropHover =
                                      Boolean(salesDragItem) &&
                                      salesDragOverSlotKey === slot.slotKey;

                                    return (
                                      <div
                                        key={slot.slotKey}
                                        onDragOver={(e) => {
                                          if (!salesDragItem) return;
                                          e.preventDefault();
                                          e.dataTransfer.dropEffect = 'move';
                                          if (salesDragOverSlotKey !== slot.slotKey) {
                                            setSalesDragOverSlotKey(slot.slotKey);
                                          }
                                        }}
                                        onDragLeave={(e) => {
                                          if (
                                            !e.currentTarget.contains(
                                              e.relatedTarget as Node | null
                                            ) &&
                                            salesDragOverSlotKey === slot.slotKey
                                          ) {
                                            setSalesDragOverSlotKey(null);
                                          }
                                        }}
                                        onDrop={(e) =>
                                          handleDropOnSalesSlot(e, group.roundName, slot)
                                        }
                                        className={`rounded-xl border-2 border-dashed p-3 flex flex-col justify-between gap-2.5 min-h-[218px] transition-all tabular-nums ${
                                          isVacantDropHover
                                            ? 'border-[#12376A] bg-blue-50/75 ring-2 ring-[#1D5297]/30 scale-[1.01]'
                                            : isQuickPickerOpen
                                            ? 'border-[#0F766E] bg-teal-50/50 ring-1 ring-teal-200'
                                            : salesDragItem
                                            ? 'border-teal-400/70 bg-teal-50/20'
                                            : 'border-slate-300 bg-slate-50/50 hover:border-teal-300 hover:bg-teal-50/20'
                                        }`}
                                      >
                                        <div className="flex items-center justify-between gap-1.5">
                                          <span className="text-[11px] font-bold text-slate-600">
                                            ช่องที่ {slot.slotIndex}
                                          </span>
                                          <span
                                            className={`px-1.5 py-0.5 rounded-md border text-[10px] font-semibold ${
                                              isVacantDropHover
                                                ? 'bg-[#12376A] text-white border-[#12376A]'
                                                : 'bg-white border-slate-200 text-teal-700'
                                            }`}
                                          >
                                            {isVacantDropHover
                                              ? 'ปล่อยเพื่อวางงาน'
                                              : 'ว่าง (0/1 งาน)'}
                                          </span>
                                        </div>

                                        <div className="flex flex-col items-center text-center gap-1 py-2">
                                          <div
                                            className={`w-9 h-9 rounded-xl border flex items-center justify-center transition-colors ${
                                              isVacantDropHover
                                                ? 'bg-[#12376A] border-[#12376A] text-white'
                                                : 'bg-white border-slate-200 text-slate-400'
                                            }`}
                                          >
                                            <Truck className="w-4 h-4" />
                                          </div>
                                          <div className="text-xs font-bold text-slate-800 truncate max-w-full">
                                            {slot.vehicle.plateNumber}
                                          </div>
                                          {slot.vehicle.driverName && (
                                            <div className="text-[11px] text-slate-500 truncate max-w-full">
                                              {slot.vehicle.driverName}
                                            </div>
                                          )}
                                          <div className="text-[10px] text-slate-400">
                                            รองรับสูงสุด{' '}
                                            {(slot.vehicle.maxPacksPerDay ?? 450).toLocaleString()}{' '}
                                            แพค
                                          </div>
                                        </div>

                                        <div>
                                          {isVacantDropHover && salesDragItem ? (
                                            <div className="h-8 px-2 rounded-lg bg-[#12376A] text-white text-[11px] font-bold flex items-center justify-center truncate">
                                              วาง #{salesDragItem.orderNumber} ลง{group.roundName}
                                            </div>
                                          ) : waitingPool.length > 0 ? (
                                            <button
                                              type="button"
                                              disabled={isMatchingUnassigned || isSavingToSheets}
                                              onClick={() =>
                                                setActiveQuickAssignSlotKey(
                                                  isQuickPickerOpen ? null : slot.slotKey
                                                )
                                              }
                                              className={`w-full h-8 px-2.5 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 inline-flex items-center justify-center gap-1 ${
                                                isQuickPickerOpen
                                                  ? 'bg-slate-900 text-white border-slate-900'
                                                  : 'bg-white hover:bg-teal-50 text-teal-800 border-teal-300'
                                              }`}
                                            >
                                              {isQuickPickerOpen ? (
                                                <>
                                                  <X className="w-3.5 h-3.5" />
                                                  <span>ปิดรายการเลือก</span>
                                                </>
                                              ) : (
                                                <>
                                                  <Plus className="w-3.5 h-3.5" />
                                                  <span>จัดออเดอร์ลงช่องนี้</span>
                                                </>
                                              )}
                                            </button>
                                          ) : (
                                            <div className="h-8 rounded-lg bg-slate-100/70 text-[11px] text-slate-400 font-medium flex items-center justify-center">
                                              {salesDragItem
                                                ? 'ลากมาวางที่นี่เพื่อย้ายรถ'
                                                : 'ช่องว่างพร้อมรับงาน'}
                                            </div>
                                          )}
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}

                              {/* Full-Width Inline Quick-Assign Picker Panel for the Selected Vacant Slot in this Round */}
                              {activeVacantSlot &&
                                activeVacantSlot.vehicle &&
                                sortedWaitingForRound.length > 0 && (
                                  <div className="rounded-xl border border-teal-300 bg-teal-50/40 p-3 space-y-2">
                                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                      <span className="text-slate-700">
                                        เลือก <strong className="text-slate-900">1 ออเดอร์</strong>{' '}
                                        จากคิวรอจัดแผนลง{' '}
                                        <strong className="text-teal-800">
                                          {group.roundName} · ช่องที่ {activeVacantSlot.slotIndex} (
                                          {activeVacantSlot.vehicle.plateNumber}
                                          {activeVacantSlot.vehicle.driverName
                                            ? ` · ${activeVacantSlot.vehicle.driverName}`
                                            : ''}
                                          )
                                        </strong>
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => setActiveQuickAssignSlotKey(null)}
                                        className="h-6 px-2 rounded-md bg-white hover:bg-slate-100 border border-slate-200 text-[11px] font-semibold text-slate-600 inline-flex items-center gap-1 cursor-pointer"
                                      >
                                        <X className="w-3 h-3" />
                                        <span>ปิด</span>
                                      </button>
                                    </div>
                                    <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                                      {sortedWaitingForRound.map((ord) => {
                                        const pref = extractSalesPreferredTimeSlot(ord);
                                        const isExactRoundMatch = pref.bucket === group.roundName;
                                        const isOver550Packs =
                                          ord.totalPacks > SALES_TRUCK_SPLIT_THRESHOLD_PACKS;
                                        const recommendedTrucks = Math.ceil(
                                          ord.totalPacks / SALES_TRUCK_SPLIT_THRESHOLD_PACKS
                                        );
                                        return (
                                          <div
                                            key={ord.orderGroupKey}
                                            className={`px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums ${
                                              isOver550Packs
                                                ? 'bg-amber-50/50 hover:bg-amber-50/80'
                                                : 'hover:bg-teal-50/40'
                                            }`}
                                          >
                                            <div className="min-w-0 flex-1 space-y-0.5">
                                              <div className="flex items-center gap-x-2 gap-y-0.5 flex-wrap">
                                                <button
                                                  type="button"
                                                  onClick={() =>
                                                    openOrderDetailModal(ord, selectedPlanDate)
                                                  }
                                                  title="คลิกเพื่อดูรายละเอียดออเดอร์"
                                                  className="font-mono font-bold text-[#0F766E] hover:text-teal-800 hover:underline underline-offset-2 cursor-pointer text-left"
                                                >
                                                  #{ord.orderNumber}
                                                </button>
                                                <span className="font-semibold text-slate-800 truncate max-w-[200px]">
                                                  {ord.recipientName || '-'}
                                                </span>
                                                <span
                                                  className={`font-mono font-bold ${
                                                    isOver550Packs
                                                      ? 'text-amber-700'
                                                      : 'text-[#1D4ED8]'
                                                  }`}
                                                >
                                                  {ord.totalPacks.toLocaleString()} แพค
                                                </span>
                                                {isOver550Packs && (
                                                  <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-bold">
                                                    เตือน: เกิน {SALES_TRUCK_SPLIT_THRESHOLD_PACKS} แพค (รถสิบล้อ/เทรลเลอร์จัดได้)
                                                  </span>
                                                )}
                                                <span
                                                  className={`text-[11px] font-semibold ${
                                                    isExactRoundMatch
                                                      ? 'text-teal-700'
                                                      : pref.bucket === SALES_NORMAL_ROUND_BUCKET
                                                      ? 'text-slate-600'
                                                      : 'text-amber-700'
                                                  }`}
                                                >
                                                  · {pref.timeSlotLabel}
                                                </span>
                                              </div>
                                              {ord.address && (
                                                <div className="text-[11px] text-slate-500 truncate max-w-xl">
                                                  {ord.address}
                                                </div>
                                              )}
                                            </div>
                                            <div className="flex items-center gap-1.5 shrink-0">
                                              {isOver550Packs && (
                                                <button
                                                  type="button"
                                                  disabled={isMatchingUnassigned || isSavingToSheets}
                                                  onClick={() => {
                                                    setActiveQuickAssignSlotKey(null);
                                                    setSplitTargetOrder(ord);
                                                  }}
                                                  title={`แตกรถออกเป็น ${recommendedTrucks} คัน (ไม่บังคับ)`}
                                                  className="min-h-[32px] px-2.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 text-[11px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
                                                >
                                                  <GitBranch className="w-3.5 h-3.5" />
                                                  <span>แตกรถ ({recommendedTrucks})</span>
                                                </button>
                                              )}
                                              <button
                                                type="button"
                                                disabled={isMatchingUnassigned || isSavingToSheets}
                                                onClick={() => {
                                                  setActiveQuickAssignSlotKey(null);
                                                  void handleMatchUnassignedOrdersToTrucks([ord], {
                                                    overrideTargetRoute: group.roundName,
                                                    overrideVehicleId: activeVacantSlot.vehicle!.id,
                                                    label: `ออเดอร์ ${ord.orderNumber}`,
                                                  });
                                                }}
                                                className="min-h-[32px] px-3 rounded-lg bg-[#0F766E] hover:bg-teal-800 text-white text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
                                              >
                                                เลือกใส่ช่องนี้
                                              </button>
                                            </div>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  </div>
                                )}
                            </div>
                          </section>
                        );
                      })}
                    </div>
                  );
                }

                // Online Delivery Plan Mode (Preserved Exactly)
                if (visibleTrips.length === 0) {
                  return (
                    <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center space-y-3">
                      <div className="text-sm font-bold text-slate-800">
                        ยังไม่มีออเดอร์ที่จัดลงรถแล้วตามเงื่อนไขที่กรอง
                      </div>
                      <p className="text-xs text-slate-500">
                        อัปโหลดไฟล์ BigSeller แล้วกดจับคู่ลงรถจากแถบ &ldquo;รอจัดแผน&rdquo; หรือดึงออเดอร์จากแถบงานพ่วง
                      </p>
                      <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                        {datasetSummary.unassignedOrderCount > 0 && (
                          <button
                            type="button"
                            onClick={() => setViewMode('unassigned')}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer"
                          >
                            <Inbox className="w-4 h-4" />
                            <span>
                              เปิดแถบรอจัดแผน ({datasetSummary.unassignedOrderCount} ออเดอร์รอจับคู่)
                            </span>
                          </button>
                        )}
                        {mcInboxOrdersAllDates.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setViewMode('mc_inbox')}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-700 text-white text-xs font-bold cursor-pointer"
                          >
                            <Bike className="w-4 h-4" />
                            <span>
                              เปิดแถบงานพ่วง ({mcInboxOrdersAllDates.length} ออเดอร์รอดึง)
                            </span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                }

                return (
                  <div className="space-y-4">
                    {visibleTrips.map((trip) => renderTripCard(trip))}
                  </div>
                );
              })()}
            </div>
          )}

          {/* ========================================================================
              4A-2. VIEW MODE: INTERACTIVE TRUCK ROUTE SEQUENCE MAP (GOOGLE MAPS)
             ======================================================================== */}
          {viewMode === 'route_map' && (
            <Suspense
              fallback={
                <div className="bg-white rounded-2xl border border-slate-200 p-12 flex flex-col items-center justify-center gap-2 text-slate-500 text-xs">
                  <Loader2 className="w-6 h-6 animate-spin text-[#1D4ED8]" />
                  <span>กำลังโหลดแผนที่เส้นทาง...</span>
                </div>
              }
            >
              <OnlineRouteMapView
                planDate={selectedPlanDate}
                truckTrips={plannedTrips}
                initialSelectedTripId={focusedMapTripId}
                onClearInitialSelection={() => setFocusedMapTripId(null)}
                spreadsheetId={spreadsheetId}
                sheetsConnected={canUseSheets}
              />
            </Suspense>
          )}

          {/* 3C: Compact Inline Sub-View Switcher for Secondary Views */}
          {(viewMode === 'held_excluded' ||
            viewMode === 'by_postal' ||
            viewMode === 'all_rows') && (
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              <button
                type="button"
                onClick={() => setViewMode('held_excluded')}
                className={`h-8 px-3 rounded-lg text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                  viewMode === 'held_excluded'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                รอเปิดที่อยู่ / ไม่ใช่น้ำดื่ม (
                {datasetSummary.maskedOrderCount + datasetSummary.nonWaterOrderCount})
              </button>
              <button
                type="button"
                onClick={() => setViewMode('by_postal')}
                className={`h-8 px-3 rounded-lg text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                  viewMode === 'by_postal'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                แยกตาม ปณ. ({filteredGrouped.postalGroups.filter((g) => !g.isMasked).length})
              </button>
              <button
                type="button"
                onClick={() => setViewMode('all_rows')}
                className={`h-8 px-3 rounded-lg text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                  viewMode === 'all_rows'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                ตารางทั้งหมด ({baseFilteredRows.length})
              </button>
            </div>
          )}

          {/* ========================================================================
              4B. VIEW MODE 2: GROUPED BY POSTAL CODE
             ======================================================================== */}
          {viewMode === 'by_postal' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
              {/* Left Directory: Postal Codes */}
              <div className="lg:col-span-4 xl:col-span-3 bg-white rounded-2xl border border-slate-200 overflow-hidden lg:sticky lg:top-20">
                <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-800">รายการรหัสไปรษณีย์</span>
                  <span className="text-[11px] font-mono tabular-nums text-slate-500">
                    {filteredGrouped.postalGroups.filter((g) => !g.isMasked).length} รหัส
                  </span>
                </div>

                <div className="max-h-[540px] overflow-y-auto divide-y divide-slate-100">
                  <button
                    type="button"
                    onClick={() => setSelectedPostalCode('ALL')}
                    className={`w-full px-4 py-2.5 text-left flex items-center justify-between transition-colors cursor-pointer ${
                      selectedPostalCode === 'ALL'
                        ? 'bg-blue-50/90 text-[#1D4ED8] font-bold'
                        : 'hover:bg-slate-50 text-slate-700'
                    }`}
                  >
                    <span className="text-xs">แสดงทุกรหัสไปรษณีย์</span>
                    <span className="text-xs font-mono tabular-nums font-bold">
                      {filteredGrouped.waterOrders.length} จุด
                    </span>
                  </button>

                  {filteredGrouped.postalGroups
                    .filter((g) => !g.isMasked)
                    .map((group) => {
                      const isSelected = selectedPostalCode === group.postalCode;
                      const assignedRoute = getZoneForPostal(group.postalCode);

                      return (
                        <button
                          key={group.postalCode}
                          type="button"
                          onClick={() => {
                            setSelectedPostalCode(group.postalCode);
                            setExpandedPostalCodes((prev) => ({
                              ...prev,
                              [group.postalCode]: true,
                            }));
                          }}
                          className={`w-full px-4 py-2.5 text-left transition-colors cursor-pointer ${
                            isSelected ? 'bg-blue-50/90' : 'hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span
                                className={`text-sm font-bold font-mono tabular-nums ${
                                  isSelected ? 'text-[#1D4ED8]' : 'text-slate-900'
                                }`}
                              >
                                {group.postalCode}
                              </span>
                              {group.districts.length > 0 && (
                                <span className="text-[11px] text-slate-500 truncate">
                                  {group.districts.slice(0, 2).join(', ')}
                                </span>
                              )}
                            </div>
                            <span className="text-xs font-bold font-mono tabular-nums text-slate-800 shrink-0">
                              {group.orders.length} จุด
                            </span>
                          </div>
                          <div className="mt-0.5 flex items-center justify-between gap-2 text-[11px] text-slate-500 tabular-nums">
                            <span className="truncate">{assignedRoute}</span>
                            <span className="font-mono font-semibold text-[#1D4ED8] shrink-0">
                              {group.totalPacks} แพค
                            </span>
                          </div>
                        </button>
                      );
                    })}
                </div>
              </div>

              {/* Right Content: Postal Code Route Cards */}
              <div className="lg:col-span-8 xl:col-span-9 space-y-4">
                {visiblePostalGroups.map((group) => {
                  const assignedRoute = getZoneForPostal(group.postalCode);
                  const assignedDriver = getDriverForPostal(group.postalCode);
                  const isPostalExpanded = Boolean(expandedPostalCodes[group.postalCode]);

                  return (
                    <div
                      key={group.postalCode}
                      className="bg-white rounded-2xl border border-slate-200 overflow-hidden"
                    >
                      <div className="px-4 py-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
                        <button
                          type="button"
                          onClick={() => togglePostalExpanded(group.postalCode)}
                          aria-expanded={isPostalExpanded}
                          className="flex items-start gap-3 min-w-0 text-left group cursor-pointer"
                        >
                          <div className="px-2.5 py-1.5 rounded-xl font-mono font-extrabold text-sm tabular-nums shrink-0 bg-[#1D4ED8] text-white">
                            {group.postalCode}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap tabular-nums">
                              <h3 className="text-sm font-bold text-slate-900 group-hover:text-[#1D4ED8] transition-colors">
                                {group.districts.length > 0
                                  ? group.districts.join(' · ')
                                  : group.suggestedZone}
                              </h3>
                              <span className="text-xs font-mono font-bold text-[#1D4ED8]">
                                {group.orders.length} จุด · {group.totalPacks.toLocaleString()} แพค
                              </span>
                              {group.criticalCount > 0 && (
                                <span className="text-xs font-bold text-[#DC2626]">
                                  · ด่วนวิกฤต {group.criticalCount}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-2 flex-wrap">
                              <span>{group.suggestedZone}</span>
                              <span>·</span>
                              <span>
                                {(Object.entries(group.platforms) as [string, number][])
                                  .map(([pf, c]) => `${pf} ${c}`)
                                  .join(', ')}
                              </span>
                            </div>
                          </div>
                        </button>

                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            value={assignedRoute}
                            onChange={(e) =>
                              handleChangePostalRoute(group.postalCode, e.target.value)
                            }
                            aria-label="เลือกสายรถจัดส่ง"
                            className="px-2.5 py-1.5 text-xs font-semibold bg-white border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:border-blue-500 max-w-[230px] cursor-pointer"
                          >
                            {!availableRouteOptions.includes(assignedRoute) && (
                              <option value={assignedRoute}>{assignedRoute}</option>
                            )}
                            {availableRouteOptions.map((rt) => (
                              <option key={rt} value={rt}>
                                {rt}
                              </option>
                            ))}
                            <option value={`สายรหัส ${group.postalCode}`}>
                              แยกเดี่ยว: สายรหัส {group.postalCode}
                            </option>
                          </select>

                          <select
                            value={assignedDriver}
                            onChange={(e) =>
                              handleChangePostalDriver(group.postalCode, e.target.value)
                            }
                            aria-label="เลือกพนักงานขับรถ"
                            className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:border-blue-500 cursor-pointer"
                          >
                            <option value="">ระบุคนขับ...</option>
                            {activeDrivers.map((d) => (
                              <option key={d.id} value={d.name}>
                                {d.name}
                              </option>
                            ))}
                          </select>

                          <button
                            type="button"
                            onClick={() => openPrintForPostalGroup(group)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white hover:bg-blue-50 text-slate-700 hover:text-blue-700 border border-slate-200 text-xs font-semibold transition-colors cursor-pointer"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            <span>ใบจัดส่งสายนี้</span>
                          </button>
                        </div>
                      </div>

                      <div
                        className={`px-4 py-2 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs tabular-nums ${
                          isPostalExpanded ? 'border-b border-slate-100' : ''
                        }`}
                      >
                        <div className="flex items-start gap-2 min-w-0">
                          <Package className="w-3.5 h-3.5 text-slate-400 mt-0.5 shrink-0" />
                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-slate-600">
                            <span className="font-semibold text-slate-700">สรุปสินค้า:</span>
                            {aggregateSummaryByProductName(
                              group.skuSummary.map((item) => ({
                                sku: item.sku,
                                productName: item.productName,
                                packs: item.packs,
                                units: item.quantity,
                              }))
                            ).map((prod, pIdx) => (
                              <span
                                key={prod.displayName}
                                title={buildAggregatedProductTooltip(prod)}
                                className="inline-flex items-baseline gap-1 max-w-[260px]"
                              >
                                {pIdx > 0 && (
                                  <span className="text-slate-300 mr-1" aria-hidden="true">
                                    ·
                                  </span>
                                )}
                                <span className="text-[11px] font-medium text-slate-800 truncate">
                                  {prod.displayName}
                                </span>
                                <span className="font-bold text-[#1D4ED8] font-mono shrink-0">
                                  {prod.packs} แพค
                                </span>
                                <span className="text-[10px] text-slate-400 shrink-0">
                                  ({prod.units})
                                </span>
                              </span>
                            ))}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => togglePostalExpanded(group.postalCode)}
                          aria-expanded={isPostalExpanded}
                          className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                            isPostalExpanded
                              ? 'bg-slate-100 hover:bg-slate-200/80 text-slate-700 border-slate-200'
                              : 'bg-blue-50 hover:bg-blue-100 text-[#1D4ED8] border-blue-200'
                          }`}
                        >
                          {isPostalExpanded ? (
                            <>
                              <ChevronUp className="w-3.5 h-3.5" />
                              <span>ซ่อนรายละเอียดออเดอร์</span>
                            </>
                          ) : (
                            <>
                              <ChevronDown className="w-3.5 h-3.5" />
                              <span>ดูรายละเอียดออเดอร์ ({group.orders.length} จุด)</span>
                            </>
                          )}
                        </button>
                      </div>

                      {isPostalExpanded && (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse">
                          <thead>
                            <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500 bg-slate-50/50">
                              <th className="py-1.5 pl-2.5 pr-1 w-7 text-center">#</th>
                              <th className="py-1.5 px-1.5 whitespace-nowrap">เลขออเดอร์</th>
                              <th className="py-1.5 px-1.5 min-w-[96px] whitespace-nowrap">ผู้รับ</th>
                              <th className="py-1.5 px-1.5 whitespace-nowrap">เบอร์โทร</th>
                              <th className="py-1.5 px-1.5 min-w-[200px]">ที่อยู่จัดส่ง</th>
                              <th className="py-1.5 px-1.5 min-w-[140px]">ชื่อสินค้า</th>
                              <th className="py-1.5 px-1.5 w-[52px] text-right whitespace-nowrap">แพค</th>
                              <th className="py-1.5 px-1.5 min-w-[125px]">หมายเหตุ / ใบกำกับภาษี</th>
                              <th className="py-1.5 px-1.5 w-[104px] text-right whitespace-nowrap">สถานะ</th>
                              <th className="py-1.5 pl-1 pr-2.5 w-[52px] text-center whitespace-nowrap">สำเร็จ</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 text-[11px]">
                            {group.orders.map((ord, idx) => {
                              const combinedNote = buildCleanOrderDisplayNote(ord);
                              const districtLabel =
                                ord.city && !/^\*+$/.test(ord.city)
                                  ? ord.city.split('/')[0].trim()
                                  : '';
                              const compactAddress = compactThaiAddress(
                                ord.address,
                                districtLabel,
                                ord.postalCode
                              );
                              const consolidatedProducts = aggregateOrderItemsByProductName(ord);
                              const hasMultipleProducts = consolidatedProducts.length > 1;
                              const inlineProductLabel =
                                consolidatedProducts.length > 0
                                  ? consolidatedProducts
                                      .map((prod) =>
                                        hasMultipleProducts
                                          ? `${prod.displayName} (${prod.packs})`
                                          : prod.displayName
                                      )
                                      .join(' + ')
                                  : '-';
                              const productTooltip = consolidatedProducts
                                .map((prod) => buildAggregatedProductTooltip(prod))
                                .join('\n');
                              const isCompleted = ord.deliveryStatus === 'completed';
                              const hasAnyNoteOrTax =
                                getOrderTaxStatus(ord).needsTaxInvoice ||
                                ord.noteFlags.weekdayOfficeHoursOnly ||
                                Boolean(combinedNote);

                              return (
                              <tr
                                key={ord.orderGroupKey}
                                className={`align-middle transition-colors ${
                                  isCompleted
                                    ? 'bg-emerald-50/35 hover:bg-emerald-50/60'
                                    : 'hover:bg-slate-50/70'
                                }`}
                              >
                                <td className="py-1 pl-2.5 pr-1 text-center font-mono tabular-nums text-[10px] text-slate-400">
                                  {idx + 1}
                                </td>
                                <td
                                  className="py-1 px-1.5 whitespace-nowrap tabular-nums"
                                  title={`${ord.orderNumber} · ${ord.platform} · ${ord.sla.detailLabel}${ord.orderTime ? ` · สั่ง ${ord.orderTime}` : ''}`}
                                >
                                  <div className="inline-flex items-center gap-1 leading-none">
                                    <button
                                      type="button"
                                      onClick={() => openOrderDetailModal(ord, selectedPlanDate)}
                                      title="คลิกเพื่อดูรายละเอียดออเดอร์"
                                      className={`font-mono font-semibold hover:underline underline-offset-2 cursor-pointer text-left ${
                                        isSalesPlanMode
                                          ? 'text-[#0F766E] hover:text-teal-800'
                                          : 'text-[#1D4ED8] hover:text-blue-800'
                                      }`}
                                    >
                                      {ord.orderNumber}
                                    </button>
                                    {isSalesMotocycleRow(ord) && (
                                      <span
                                        className="text-[9.5px] font-extrabold text-cyan-700 bg-cyan-50 border border-cyan-200 px-1 rounded"
                                        title="งานพ่วง · พนักงานขาย (Motocycle)"
                                      >
                                        MC
                                      </span>
                                    )}
                                    {isSalesPreorderRow(ord) && (
                                      <span
                                        className="text-[9.5px] font-extrabold text-indigo-700 bg-indigo-50 border border-indigo-200 px-1 rounded"
                                        title="งานพ่วง · พนักงานขาย (Pre-Order)"
                                      >
                                        PO
                                      </span>
                                    )}
                                    {ord.sla.priority === 'critical' && (
                                      <span className="text-[10px] font-bold text-[#DC2626]">
                                        ด่วน
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td className="py-1 px-1.5 max-w-[125px]">
                                  <div
                                    className="font-semibold text-slate-900 truncate"
                                    title={ord.recipientName || '-'}
                                  >
                                    {ord.recipientName || '-'}
                                  </div>
                                </td>
                                <td className="py-1 px-1.5 whitespace-nowrap tabular-nums">
                                  {ord.phone && !/^\*+$/.test(ord.phone) && !/e\+/i.test(ord.phone) ? (
                                    <a
                                      href={toTelHref(ord.phone)}
                                      className="inline-flex items-center gap-0.5 font-mono text-blue-700 hover:underline whitespace-nowrap"
                                    >
                                      <Phone className="w-2.5 h-2.5 shrink-0" />
                                      <span>{ord.phone}</span>
                                    </a>
                                  ) : (
                                    <span className="font-mono text-slate-400 whitespace-nowrap">
                                      {ord.phone || '-'}
                                    </span>
                                  )}
                                </td>
                                <td className="py-1 px-1.5 min-w-[200px] max-w-[300px]">
                                  <div
                                    className="text-slate-700 truncate"
                                    title={ord.address || compactAddress}
                                  >
                                    {compactAddress}
                                  </div>
                                </td>
                                <td className="py-1 px-1.5 min-w-[140px] max-w-[200px]">
                                  <div
                                    className="text-slate-800 font-medium truncate"
                                    title={productTooltip}
                                  >
                                    {inlineProductLabel}
                                  </div>
                                </td>
                                <td
                                  className="py-1 px-1.5 text-right font-mono tabular-nums whitespace-nowrap"
                                  title={`${ord.totalPacks} แพค (${ord.totalQuantity} ชุด)`}
                                >
                                  <span className="font-bold text-[#1D4ED8]">{ord.totalPacks}</span>
                                </td>
                                <td className="py-1 px-1.5 min-w-[135px] max-w-[205px]">
                                  <div className="flex items-center justify-between gap-1 min-w-0">
                                    {hasAnyNoteOrTax ? (
                                      <div className="flex items-center gap-1 text-[10px] min-w-0 flex-1">
                                        {getOrderTaxStatus(ord).needsTaxInvoice &&
                                          renderOrderTaxInvoiceBadge(ord)}
                                        {ord.noteFlags.weekdayOfficeHoursOnly && (
                                          <span className="font-semibold text-[#D97706] whitespace-nowrap shrink-0">
                                            [จ-ศ]
                                          </span>
                                        )}
                                        {combinedNote && (
                                          <button
                                            type="button"
                                            onClick={() => openNoteEditorModal(ord)}
                                            className="text-left text-amber-800 hover:text-amber-950 hover:underline truncate min-w-0 cursor-pointer"
                                            title={`${combinedNote}\n(คลิกเพื่อแก้ไขหมายเหตุ)`}
                                          >
                                            {combinedNote}
                                          </button>
                                        )}
                                      </div>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => openNoteEditorModal(ord)}
                                        className="inline-flex items-center gap-0.5 text-[10px] text-slate-400 hover:text-[#1D4ED8] transition-colors cursor-pointer whitespace-nowrap"
                                        title="เพิ่มหมายเหตุเพิ่มเติมสำหรับออเดอร์นี้"
                                      >
                                        <Plus className="w-2.5 h-2.5 shrink-0" />
                                        <span>เพิ่มหมายเหตุ</span>
                                      </button>
                                    )}
                                    {hasAnyNoteOrTax && (
                                      <button
                                        type="button"
                                        onClick={() => openNoteEditorModal(ord)}
                                        className="p-0.5 rounded text-slate-400 hover:text-[#1D4ED8] hover:bg-blue-50 transition-colors shrink-0 cursor-pointer"
                                        title="เพิ่ม / แก้ไขหมายเหตุ"
                                        aria-label={`แก้ไขหมายเหตุ ${ord.orderNumber}`}
                                      >
                                        <Pencil className="w-2.5 h-2.5" />
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => void handleCopyOrderTrackingLink(ord)}
                                      title="คัดลอกลิงก์ติดตามพัสดุ 1-Click สำหรับลูกค้า"
                                      aria-label={`คัดลอกลิงก์ติดตาม ${ord.orderNumber}`}
                                      className={`p-0.5 rounded transition-colors shrink-0 cursor-pointer ${
                                        copiedTrackingOrderKey === ord.orderGroupKey
                                          ? 'text-emerald-700 bg-emerald-50'
                                          : 'text-slate-400 hover:text-[#1D4ED8] hover:bg-blue-50'
                                      }`}
                                    >
                                      {copiedTrackingOrderKey === ord.orderGroupKey ? (
                                        <Check className="w-2.5 h-2.5" />
                                      ) : (
                                        <Link2 className="w-2.5 h-2.5" />
                                      )}
                                    </button>
                                  </div>
                                </td>
                                <td className="py-1 px-1.5 text-right whitespace-nowrap">
                                  <select
                                    value={ord.deliveryStatus}
                                    onChange={(e) =>
                                      handleUpdateOrderDeliveryStatus(
                                        ord,
                                        e.target.value as OnlineDeliveryStatus
                                      )
                                    }
                                    className={`w-[92px] h-6 px-1 rounded text-[10px] font-bold border cursor-pointer focus:outline-none ${getStatusSelectClasses(
                                      ord.deliveryStatus
                                    )}`}
                                  >
                                    <option value="pending">รอจัดส่ง</option>
                                    <option value="carryover">ยกยอด</option>
                                    <option value="delivering">กำลังส่ง</option>
                                    <option value="completed">สำเร็จ</option>
                                    <option value="deferred">งานค้าง</option>
                                    <option value="cancelled">ยกเลิก</option>
                                  </select>
                                </td>
                                <td className="py-1 pl-1 pr-2.5 text-center align-middle">
                                  <button
                                    type="button"
                                    role="checkbox"
                                    aria-checked={isCompleted}
                                    aria-label={`ติ๊กจัดส่งสำเร็จ ${ord.orderNumber}`}
                                    disabled={isSyncingInline}
                                    onClick={() =>
                                      void handleUpdateOrderDeliveryStatus(
                                        ord,
                                        isCompleted
                                          ? ord.carryoverMeta.isCarryover
                                            ? 'carryover'
                                            : 'pending'
                                          : 'completed'
                                      )
                                    }
                                    title={
                                      isCompleted
                                        ? 'จัดส่งสำเร็จแล้ว (คลิกเพื่อยกเลิกติ๊ก)'
                                        : 'คลิกเพื่อติ๊กจัดส่งสำเร็จ'
                                    }
                                    className={`w-5 h-5 rounded border inline-flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50 ${
                                      isCompleted
                                        ? 'bg-[#16A34A] border-[#16A34A] text-white'
                                        : 'bg-white border-slate-300 hover:border-[#16A34A] text-transparent'
                                    }`}
                                  >
                                    <Check className="w-3 h-3 stroke-[3]" />
                                  </button>
                                </td>
                              </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* ========================================================================
              4B-1B. VIEW MODE: PIGGYBACK SALES INBOX (งานพ่วง: มอเตอร์ไซค์ + Preorder)
             ======================================================================== */}
          {viewMode === 'mc_inbox' && (
            <div className="space-y-4">
              {/* Pending Queue Card */}
              <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
                <div className="px-4 py-3.5 border-b border-slate-200 bg-cyan-50/40 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Bike className="w-4 h-4 text-cyan-700 shrink-0" />
                      <h3 className="text-sm font-bold text-slate-900">
                        งานพ่วง — รอดึงเข้า &ldquo;รอจัดแผน&rdquo; ({mcInboxOrdersAllDates.length} ออเดอร์ ·{' '}
                        {mcInboxTotalPacks.toLocaleString()} แพค)
                      </h3>
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      รวมออเดอร์จากเซลล์มอเตอร์ไซค์และเซลล์ Preorder ที่รอจัดส่ง — กดปุ่ม{' '}
                      <strong>&ldquo;ดึงเข้า &apos;รอจัดแผน&apos;&rdquo;</strong> เพื่อนำเข้าคิวรอจัดแผนวันที่{' '}
                      <strong className="text-[#1D4ED8]">{formatThaiShortDate(selectedPlanDate)}</strong>{' '}
                      สำหรับตรวจสอบและจับคู่ลงรถ
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {mcInboxOrdersAllDates.length > 0 && (
                      <div className="inline-flex items-center p-0.5 rounded-xl bg-white border border-slate-200 text-[11px] font-semibold">
                        <button
                          type="button"
                          onClick={() => setMcDateFilter('all')}
                          className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                            mcDateFilter === 'all'
                              ? 'bg-slate-900 text-white'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          ทุกวัน ({mcInboxOrdersAllDates.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setMcDateFilter('selected_date')}
                          className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                            mcDateFilter === 'selected_date'
                              ? 'bg-slate-900 text-white'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          ตรงวันที่แผน ({mcInboxForSelectedDateCount})
                        </button>
                      </div>
                    )}

                    {canUseSheets && (
                      <button
                        type="button"
                        disabled={isLoadingSheets || isPullingMcOrders}
                        onClick={() => void loadFromGoogleSheets(false, 'plan_only')}
                        className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                        title="โหลดออเดอร์งานพ่วงล่าสุดจาก Google Sheets"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${isLoadingSheets ? 'animate-spin text-[#1D4ED8]' : ''}`}
                        />
                        <span>รีเฟรช</span>
                      </button>
                    )}

                    {(() => {
                      const selectedVisibleOrders = visibleMcInboxEntries
                        .map((e) => e.order)
                        .filter((o) => selectedMcOrderKeys.has(o.orderGroupKey));
                      if (selectedVisibleOrders.length > 0) {
                        return (
                          <button
                            type="button"
                            disabled={isPullingMcOrders}
                            onClick={() => void handlePullMcOrdersToPlan(selectedVisibleOrders)}
                            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-cyan-600 hover:bg-cyan-700 text-white text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                          >
                            {isPullingMcOrders ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <ArrowDownToLine className="w-3.5 h-3.5" />
                            )}
                            <span>ดึงที่เลือกเข้า &ldquo;รอจัดแผน&rdquo; ({selectedVisibleOrders.length})</span>
                          </button>
                        );
                      }
                      return null;
                    })()}

                    {visibleMcInboxEntries.length > 0 && (
                      <button
                        id="btn-pull-all-mc-to-plan"
                        type="button"
                        disabled={isPullingMcOrders}
                        onClick={() =>
                          void handlePullMcOrdersToPlan(visibleMcInboxEntries.map((e) => e.order))
                        }
                        className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#1D4ED8] hover:bg-blue-700 text-white text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        {isPullingMcOrders ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <ArrowDownToLine className="w-3.5 h-3.5" />
                        )}
                        <span>
                          ดึงทั้งหมดเข้า &ldquo;รอจัดแผน&rdquo; ({visibleMcInboxEntries.length})
                        </span>
                      </button>
                    )}
                  </div>
                </div>

                {visibleMcInboxEntries.length === 0 ? (
                  <div className="p-10 text-center space-y-2.5">
                    <div className="w-11 h-11 rounded-2xl bg-cyan-50 text-cyan-600 flex items-center justify-center mx-auto">
                      <Bike className="w-5 h-5" />
                    </div>
                    <div className="text-sm font-bold text-slate-800">
                      {mcInboxOrdersAllDates.length === 0
                        ? 'ยังไม่มีออเดอร์งานพ่วงรอดึงเข้า "รอจัดแผน"'
                        : 'ไม่พบออเดอร์ตามเงื่อนไขที่กรอง'}
                    </div>
                    <p className="text-xs text-slate-500 max-w-md mx-auto">
                      {mcInboxOrdersAllDates.length === 0
                        ? 'เมื่อพนักงานขายหน่วยรถจักรยานยนต์ (Motocycle) หรือเซลล์ Preorder คีย์ออเดอร์ใหม่เข้ามา รายการจะปรากฏในแถบนี้เพื่อให้กดดึงเข้า "รอจัดแผน" ได้ทันที'
                        : 'ลองเปลี่ยนตัวกรองเป็น "ทุกวัน" หรือล้างคำค้นหา'}
                    </p>
                    {datasetSummary.unassignedOrderCount > 0 && mcInboxOrdersAllDates.length === 0 && (
                      <div className="pt-1">
                        <button
                          type="button"
                          onClick={() => setViewMode('unassigned')}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
                        >
                          <Inbox className="w-3.5 h-3.5" />
                          <span>ไปแถบรอจัดแผน ({datasetSummary.unassignedOrderCount})</span>
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500 bg-slate-50/70">
                          <th className="py-2.5 pl-3.5 pr-1.5 w-8 text-center">
                            <input
                              type="checkbox"
                              aria-label="เลือกออเดอร์เซลล์มอเตอร์ไซค์ทั้งหมด"
                              checked={
                                visibleMcInboxEntries.length > 0 &&
                                visibleMcInboxEntries.every((e) =>
                                  selectedMcOrderKeys.has(e.order.orderGroupKey)
                                )
                              }
                              onChange={(e) => {
                                const checked = e.target.checked;
                                setSelectedMcOrderKeys((prev) => {
                                  const next = new Set(prev);
                                  visibleMcInboxEntries.forEach((entry) => {
                                    if (checked) next.add(entry.order.orderGroupKey);
                                    else next.delete(entry.order.orderGroupKey);
                                  });
                                  return next;
                                });
                              }}
                              className="w-3.5 h-3.5 rounded border-slate-300 text-[#1D4ED8] cursor-pointer"
                            />
                          </th>
                          <th className="py-2.5 px-1.5 w-8 text-center">#</th>
                          <th className="py-2.5 px-2 whitespace-nowrap">วันขอส่ง / ปณ.</th>
                          <th className="py-2.5 px-2 w-[175px] whitespace-nowrap">ออเดอร์ / เซลล์</th>
                          <th className="py-2.5 px-2">ลูกค้า / ที่อยู่ / หมายเหตุ</th>
                          <th className="py-2.5 px-2 min-w-[200px]">สินค้า</th>
                          <th className="py-2.5 px-2 w-[68px] text-right whitespace-nowrap">แพค</th>
                          <th className="py-2.5 pl-2 pr-3.5 text-right whitespace-nowrap">
                            ดึงเข้า &ldquo;รอจัดแผน&rdquo;
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {visibleMcInboxEntries.map(({ order: ord, planDate }, idx) => {
                          const isChecked = selectedMcOrderKeys.has(ord.orderGroupKey);
                          const salespersonName = extractMcSalespersonName(ord.sellerNote);
                          const paymentTag = extractMcPaymentTag(ord.buyerNote);
                          const hasValidZip =
                            !ord.isMasked &&
                            ord.postalCode &&
                            ord.postalCode !== 'MASKED' &&
                            ord.postalCode !== 'UNKNOWN' &&
                            /^\d{5}$/.test(ord.postalCode);
                          const suggestedZone = hasValidZip ? getZoneForPostal(ord.postalCode) : '';
                          const displayNote = buildCleanOrderDisplayNote(ord);

                          return (
                            <tr
                              key={`${planDate}::${ord.orderGroupKey}`}
                              className={`align-top transition-colors ${
                                isChecked ? 'bg-cyan-50/40' : 'hover:bg-slate-50/70'
                              }`}
                            >
                              <td className="py-2.5 pl-3.5 pr-1.5 text-center">
                                <input
                                  type="checkbox"
                                  aria-label={`เลือกออเดอร์ ${ord.orderNumber}`}
                                  checked={isChecked}
                                  onChange={(e) => {
                                    const nextChecked = e.target.checked;
                                    setSelectedMcOrderKeys((prev) => {
                                      const next = new Set(prev);
                                      if (nextChecked) next.add(ord.orderGroupKey);
                                      else next.delete(ord.orderGroupKey);
                                      return next;
                                    });
                                  }}
                                  className="w-3.5 h-3.5 rounded border-slate-300 text-[#1D4ED8] cursor-pointer mt-0.5"
                                />
                              </td>
                              <td className="py-2.5 px-1.5 text-center font-mono tabular-nums text-[11px] text-slate-400">
                                {idx + 1}
                              </td>
                              <td className="py-2.5 px-2 whitespace-nowrap tabular-nums">
                                <div className="flex items-center gap-1">
                                  <span className="font-semibold text-slate-800 text-[11px]">
                                    {formatThaiShortDate(planDate)}
                                  </span>
                                  {planDate === selectedPlanDate && (
                                    <span className="text-[10px] font-bold text-cyan-700">
                                      · ตรงวันแผน
                                    </span>
                                  )}
                                </div>
                                <div className="mt-0.5 font-mono font-bold text-[#1D4ED8] leading-tight">
                                  {hasValidZip ? ord.postalCode : (
                                    <span className="font-sans text-[11px] font-semibold text-amber-700">
                                      ไม่ระบุ ปณ.
                                    </span>
                                  )}
                                </div>
                                {suggestedZone && (
                                  <div
                                    className="text-[10px] text-slate-500 truncate max-w-[135px] mt-0.5"
                                    title={suggestedZone}
                                  >
                                    {suggestedZone}
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 px-2 whitespace-nowrap tabular-nums">
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => openOrderDetailModal(ord, planDate)}
                                    title="คลิกเพื่อดูรายละเอียดออเดอร์"
                                    className="font-mono font-bold text-[#1D4ED8] hover:text-blue-800 hover:underline underline-offset-2 text-[11px] leading-tight cursor-pointer text-left"
                                  >
                                    {ord.orderNumber}
                                  </button>
                                  <span
                                    className={`text-[9.5px] font-extrabold ${
                                      isSalesPreorderRow(ord) ? 'text-indigo-700' : 'text-cyan-700'
                                    }`}
                                  >
                                    {isSalesPreorderRow(ord) ? 'Preorder' : 'MC'}
                                  </span>
                                </div>
                                <div
                                  className={`mt-0.5 text-[11px] font-semibold truncate max-w-[165px] ${
                                    isSalesPreorderRow(ord) ? 'text-indigo-700' : 'text-cyan-700'
                                  }`}
                                >
                                  {salespersonName ||
                                    (isSalesPreorderRow(ord) ? 'เซลล์ Preorder' : 'เซลล์มอเตอร์ไซค์')}
                                </div>
                                {paymentTag && (
                                  <div
                                    className={`mt-0.5 text-[10px] font-semibold truncate max-w-[165px] ${
                                      paymentTag.tone === 'amber'
                                        ? 'text-amber-700'
                                        : paymentTag.tone === 'emerald'
                                        ? 'text-emerald-700'
                                        : 'text-indigo-700'
                                    }`}
                                    title={paymentTag.label}
                                  >
                                    {paymentTag.label}
                                  </div>
                                )}
                                {ord.orderTime && (
                                  <div className="mt-0.5 font-mono text-[10px] text-slate-400">
                                    คีย์ {formatCompactOrderTime(ord.orderTime)}
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 px-2 min-w-[200px] max-w-[280px]">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span
                                    className="font-semibold text-slate-900 truncate"
                                    title={ord.recipientName || '-'}
                                  >
                                    {ord.recipientName || '-'}
                                  </span>
                                  {ord.phone && (
                                    <a
                                      href={toTelHref(ord.phone)}
                                      className="font-mono text-[11px] text-slate-500 hover:text-[#1D4ED8] shrink-0"
                                    >
                                      {ord.phone}
                                    </a>
                                  )}
                                </div>
                                <div
                                  className="text-slate-600 text-[11px] truncate mt-0.5"
                                  title={ord.address || '-'}
                                >
                                  {ord.address || '-'}
                                </div>
                                <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                                  {getOrderTaxStatus(ord).needsTaxInvoice &&
                                    renderOrderTaxInvoiceBadge(ord)}
                                  {displayNote ? (
                                    <button
                                      type="button"
                                      onClick={() => openNoteEditorModal(ord)}
                                      className="inline-flex items-center gap-1 text-[10px] text-amber-800 hover:text-amber-950 hover:underline cursor-pointer max-w-full truncate"
                                      title={`${displayNote}\n(คลิกเพื่อแก้ไขหมายเหตุ)`}
                                    >
                                      <Pencil className="w-2.5 h-2.5 shrink-0" />
                                      <span className="truncate">{displayNote}</span>
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => openNoteEditorModal(ord)}
                                      className="inline-flex items-center gap-0.5 text-[10px] text-slate-400 hover:text-[#1D4ED8] cursor-pointer"
                                    >
                                      <Plus className="w-2.5 h-2.5" />
                                      <span>เพิ่มหมายเหตุ</span>
                                    </button>
                                  )}
                                </div>
                              </td>
                              <td className="py-2.5 px-2 min-w-[200px] max-w-[260px]">
                                <div className="space-y-0.5">
                                  {ord.items
                                    .filter((it) => !it.isNonWater)
                                    .map((it, i) => {
                                      const prodInfo = resolveProductName(it.sku, it.productName);
                                      return (
                                        <div
                                          key={i}
                                          title={buildProductTooltip(
                                            prodInfo,
                                            it.sku,
                                            `${it.quantity} ชุด (${it.totalPacks} แพค)`
                                          )}
                                          className="flex items-baseline justify-between gap-2 leading-snug min-w-0"
                                        >
                                          <div className="flex items-baseline gap-1.5 min-w-0">
                                            <span className="font-mono text-[10px] font-semibold text-slate-500 shrink-0">
                                              {it.sku || '-'}
                                            </span>
                                            <span className="text-slate-800 font-medium truncate">
                                              {prodInfo.displayName}
                                            </span>
                                          </div>
                                          <span className="font-mono text-[11px] font-bold text-slate-700 tabular-nums shrink-0">
                                            ×{it.quantity}
                                          </span>
                                        </div>
                                      );
                                    })}
                                </div>
                              </td>
                              <td className="py-2.5 px-2 text-right font-mono tabular-nums whitespace-nowrap">
                                <div className="font-bold text-[#1D4ED8] leading-tight">
                                  {ord.totalPacks} แพค
                                </div>
                                <div className="text-[10px] text-slate-400 mt-0.5">
                                  {ord.totalQuantity} หน่วย
                                </div>
                              </td>
                              <td className="py-2.5 pl-2 pr-3.5 text-right whitespace-nowrap">
                                <div className="inline-flex items-center justify-end gap-1.5">
                                  <button
                                    type="button"
                                    disabled={isPullingMcOrders || transferringOrderKey !== null}
                                    onClick={() => void handleTransferOrderToSalesPlan(ord, planDate)}
                                    title="ย้ายออเดอร์นี้ไปเข้าคิวรอจัดแผนในแท็บ แผนจัดส่งงานเซลล์"
                                    className="h-7 px-2 rounded-lg bg-white hover:bg-teal-50 text-[#0F766E] border border-slate-200 hover:border-teal-300 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap disabled:opacity-50 transition-colors"
                                  >
                                    {transferringOrderKey === ord.orderGroupKey ? (
                                      <Loader2 className="w-3 h-3 animate-spin" />
                                    ) : (
                                      <ArrowLeftRight className="w-3 h-3" />
                                    )}
                                    <span>ส่งไปแผนงานเซลล์</span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isPullingMcOrders || transferringOrderKey !== null}
                                    onClick={() => void handlePullMcOrdersToPlan([ord])}
                                    className="h-7 px-2.5 rounded-lg bg-[#1D4ED8] hover:bg-blue-700 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap disabled:opacity-50"
                                  >
                                    <ArrowDownToLine className="w-3 h-3" />
                                    <span>ดึงเข้า &ldquo;รอจัดแผน&rdquo;</span>
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Already-pulled Motorcycle Sales orders for selectedPlanDate */}
              {pulledMcOrdersForSelectedDate.length > 0 && (
                <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <h4 className="text-xs font-bold text-slate-900">
                        ออเดอร์งานพ่วงที่ดึงเข้าวันที่ {formatThaiShortDate(selectedPlanDate)} แล้ว (
                        {pulledMcOrdersForSelectedDate.length} ออเดอร์ ·{' '}
                        {pulledMcOrdersForSelectedDate
                          .reduce((s, o) => s + o.totalPacks, 0)
                          .toLocaleString()}{' '}
                        แพค)
                      </h4>
                    </div>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => setViewMode('unassigned')}
                        className="text-xs font-bold text-amber-700 hover:underline cursor-pointer"
                      >
                        ดูในแถบรอจัดแผน →
                      </button>
                      <button
                        type="button"
                        onClick={() => setViewMode('by_truck')}
                        className="text-xs font-bold text-[#1D4ED8] hover:underline cursor-pointer"
                      >
                        ดูในแถบจัดลงรถแล้ว →
                      </button>
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500 bg-slate-50/40">
                          <th className="py-2 pl-4 pr-2 whitespace-nowrap">ออเดอร์ / เซลล์</th>
                          <th className="py-2 px-2">ลูกค้า / ที่อยู่</th>
                          <th className="py-2 px-2 whitespace-nowrap">สายรถ / คนขับ</th>
                          <th className="py-2 px-2 text-right whitespace-nowrap">แพค</th>
                          <th className="py-2 px-2 whitespace-nowrap">สถานะ</th>
                          <th className="py-2 pl-2 pr-4 text-right whitespace-nowrap">จัดการ</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {pulledMcOrdersForSelectedDate.map((ord) => {
                          const salespersonName = extractMcSalespersonName(ord.sellerNote);
                          const canReturn =
                            ord.deliveryStatus === 'unassigned' ||
                            ord.deliveryStatus === 'pending' ||
                            ord.deliveryStatus === 'carryover' ||
                            ord.deliveryStatus === 'delivering';
                          return (
                            <tr key={ord.orderGroupKey} className="hover:bg-slate-50/60">
                              <td className="py-2 pl-4 pr-2 whitespace-nowrap">
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => openOrderDetailModal(ord, selectedPlanDate)}
                                    title="คลิกเพื่อดูรายละเอียดออเดอร์"
                                    className="font-mono font-bold text-[#1D4ED8] hover:text-blue-800 hover:underline underline-offset-2 text-[11px] cursor-pointer text-left"
                                  >
                                    {ord.orderNumber}
                                  </button>
                                  <span
                                    className={`text-[9.5px] font-extrabold ${
                                      isSalesPreorderRow(ord) ? 'text-indigo-700' : 'text-cyan-700'
                                    }`}
                                  >
                                    {isSalesPreorderRow(ord) ? 'Preorder' : 'MC'}
                                  </span>
                                </div>
                                <div
                                  className={`text-[10px] font-semibold ${
                                    isSalesPreorderRow(ord) ? 'text-indigo-700' : 'text-cyan-700'
                                  }`}
                                >
                                  {salespersonName ||
                                    (isSalesPreorderRow(ord) ? 'เซลล์ Preorder' : 'เซลล์มอเตอร์ไซค์')}
                                </div>
                              </td>
                              <td className="py-2 px-2 max-w-[260px]">
                                <div className="font-semibold text-slate-800 truncate">
                                  {ord.recipientName || '-'}
                                </div>
                                <div className="text-[11px] text-slate-500 truncate">
                                  {ord.address || '-'}
                                </div>
                              </td>
                              <td className="py-2 px-2 whitespace-nowrap">
                                <div className="font-semibold text-slate-800">
                                  {ord.assignedRoute || getZoneForPostal(ord.postalCode)}
                                </div>
                                {ord.assignedDriver && (
                                  <div className="text-[10px] text-slate-500">
                                    คนขับ: {ord.assignedDriver}
                                  </div>
                                )}
                              </td>
                              <td className="py-2 px-2 text-right font-mono font-bold text-[#1D4ED8] tabular-nums whitespace-nowrap">
                                {ord.totalPacks} แพค
                              </td>
                              <td className="py-2 px-2 whitespace-nowrap">
                                <span
                                  className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-bold ${getStatusSelectClasses(
                                    ord.deliveryStatus
                                  )}`}
                                >
                                  {getOnlineStatusLabelThai(ord.deliveryStatus)}
                                </span>
                              </td>
                              <td className="py-2 pl-2 pr-4 text-right whitespace-nowrap">
                                {canReturn ? (
                                  <button
                                    type="button"
                                    disabled={isPullingMcOrders}
                                    onClick={() => void handleReturnMcOrderToInbox(ord)}
                                    className="px-2 py-1 rounded-md bg-white hover:bg-slate-100 text-slate-600 border border-slate-200 text-[11px] font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
                                  >
                                    ส่งกลับแถบงานพ่วง
                                  </button>
                                ) : (
                                  <span className="text-[11px] text-slate-400">—</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ========================================================================
              4B-1C. VIEW MODE: PRESERVED CANCELLED ORDERS ARCHIVE (ออเดอร์สถานะยกเลิก)
             ======================================================================== */}
          {viewMode === 'cancelled_archive' && (
            <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
              <div className="px-4 py-3.5 border-b border-slate-200 bg-rose-50/50 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <AlertOctagon className="w-4 h-4 text-rose-700 shrink-0" />
                    <h3 className="text-sm font-bold text-slate-900 tabular-nums">
                      คลังออเดอร์สถานะยกเลิก ({allCancelledOrdersArchive.length} ออเดอร์)
                    </h3>
                  </div>
                  <p className="text-xs text-slate-600">
                    ระบบเก็บออเดอร์ที่ปรับเป็นสถานะยกเลิกไว้ทั้งหมดโดยไม่ลบ หากลูกค้าเปลี่ยนใจต้องการรับสินค้าในภายหลัง
                    สามารถกดปุ่ม <strong>&ldquo;กู้คืนเข้า &apos;รอจัดแผน&apos;&rdquo;</strong> เพื่อนำกลับมาจัดส่งในรอบวันที่{' '}
                    <strong className="text-[#1D4ED8]">{formatThaiShortDate(selectedPlanDate)}</strong> ได้ทันที
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {allCancelledOrdersArchive.length > 0 && (
                    <div className="inline-flex items-center p-0.5 rounded-lg bg-white border border-slate-200 text-[11px] font-semibold">
                      <button
                        type="button"
                        onClick={() => setCancelledDateFilter('all')}
                        className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                          cancelledDateFilter === 'all'
                            ? 'bg-slate-900 text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        ทั้งหมดทุกวัน ({allCancelledOrdersArchive.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setCancelledDateFilter('selected_date')}
                        className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                          cancelledDateFilter === 'selected_date'
                            ? 'bg-slate-900 text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        เฉพาะวันที่เลือก ({cancelledForSelectedDateCount})
                      </button>
                    </div>
                  )}

                  {canUseSheets && (
                    <button
                      type="button"
                      disabled={isLoadingSheets}
                      onClick={() => void loadFromGoogleSheets(false, 'plan_only')}
                      className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${isLoadingSheets ? 'animate-spin text-[#1D4ED8]' : ''}`}
                      />
                      <span>รีเฟรช</span>
                    </button>
                  )}
                </div>
              </div>

              {visibleCancelledArchiveEntries.length === 0 ? (
                <div className="p-10 text-center space-y-2">
                  <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
                    <AlertOctagon className="w-5 h-5" />
                  </div>
                  <div className="text-sm font-bold text-slate-800">
                    {allCancelledOrdersArchive.length === 0
                      ? 'ยังไม่มีออเดอร์สถานะยกเลิกที่เก็บไว้'
                      : 'ไม่พบออเดอร์ยกเลิกตามเงื่อนไขที่กรอง'}
                  </div>
                  <p className="text-xs text-slate-500 max-w-md mx-auto">
                    {allCancelledOrdersArchive.length === 0
                      ? 'เมื่อมีการปรับสถานะออเดอร์เป็น "ยกเลิก" ข้อมูลลูกค้าและรายการสินค้าจะถูกเก็บรักษาไว้ในหน้านี้เพื่อให้กู้คืนได้ทุกเมื่อ'
                      : 'ลองสลับตัวกรองเป็น "ทั้งหมดทุกวัน" หรือล้างคำค้นหา'}
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500 bg-slate-50/70">
                        <th className="py-2 pl-4 pr-2 whitespace-nowrap">วันที่เดิม</th>
                        <th className="py-2 px-2 whitespace-nowrap">เลขออเดอร์ / แพลตฟอร์ม</th>
                        <th className="py-2 px-2">ผู้รับ / เบอร์โทร / ที่อยู่</th>
                        <th className="py-2 px-2">สินค้า</th>
                        <th className="py-2 px-2 text-right whitespace-nowrap">แพค</th>
                        <th className="py-2 px-2">เหตุผลยกเลิก / ผู้ส่งเคส</th>
                        <th className="py-2 pl-2 pr-4 text-right whitespace-nowrap">กู้คืนออเดอร์</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {visibleCancelledArchiveEntries.map(({ order: ord, planDate }) => {
                        const meta = parseUrgentCancelMeta(ord.sellerNote, 'cancelled');
                        const consolidatedProducts = aggregateOrderItemsByProductName(ord);
                        const hasMultiple = consolidatedProducts.length > 1;
                        const productLabel =
                          consolidatedProducts.length > 0
                            ? consolidatedProducts
                                .map((p) =>
                                  hasMultiple ? `${p.displayName} (${p.packs})` : p.displayName
                                )
                                .join(' + ')
                            : '-';
                        return (
                          <tr
                            key={`${planDate}::${ord.orderGroupKey}`}
                            className="hover:bg-rose-50/30 transition-colors"
                          >
                            <td className="py-2.5 pl-4 pr-2 whitespace-nowrap tabular-nums">
                              <div className="font-mono font-bold text-slate-800">
                                {formatThaiShortDate(planDate)}
                              </div>
                              {meta.cancelledTimeLabel && (
                                <div className="text-[10px] text-slate-500">
                                  ยกเลิก {meta.cancelledTimeLabel} น.
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-2 whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => openOrderDetailModal(ord, planDate)}
                                title="คลิกเพื่อดูรายละเอียดออเดอร์"
                                className="font-mono font-bold text-[#1D4ED8] hover:text-blue-800 hover:underline underline-offset-2 tabular-nums cursor-pointer text-left"
                              >
                                #{ord.orderNumber}
                              </button>
                              <div className="text-[11px] text-slate-500">
                                {ord.platform || '-'}
                              </div>
                            </td>
                            <td className="py-2.5 px-2 min-w-[200px] max-w-[300px]">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="font-semibold text-slate-800 truncate">
                                  {ord.recipientName || '-'}
                                </span>
                                {ord.postalCode && ord.postalCode !== 'MASKED' && (
                                  <span className="font-mono text-[11px] font-bold text-[#1D4ED8] shrink-0">
                                    {ord.postalCode}
                                  </span>
                                )}
                              </div>
                              {ord.phone && (
                                <div className="text-[11px] font-mono text-slate-600 tabular-nums">
                                  {ord.phone}
                                </div>
                              )}
                              <div className="text-[11px] text-slate-500 truncate" title={ord.address}>
                                {ord.address || '-'}
                              </div>
                            </td>
                            <td className="py-2.5 px-2 min-w-[140px] max-w-[220px]">
                              <div className="text-slate-700 font-medium truncate" title={productLabel}>
                                {productLabel}
                              </div>
                            </td>
                            <td className="py-2.5 px-2 text-right font-mono font-bold text-rose-700 tabular-nums whitespace-nowrap">
                              {ord.totalPacks}
                            </td>
                            <td className="py-2.5 px-2 min-w-[170px] max-w-[260px]">
                              <div className="text-slate-800 font-medium">
                                {meta.reason || 'ยกเลิกการจัดส่ง'}
                              </div>
                              {meta.cancelledBy && (
                                <div className="text-[11px] font-semibold text-slate-700 mt-0.5">
                                  แอดมินผู้ส่งเคส: {meta.cancelledBy}
                                </div>
                              )}
                              <div className="text-[11px] text-slate-500">
                                {meta.routeLabel || ord.assignedRoute || '-'}
                                {meta.driverLabel || ord.assignedDriver
                                  ? ` · ${meta.driverLabel || ord.assignedDriver}`
                                  : ''}
                              </div>
                            </td>
                            <td className="py-2.5 pl-2 pr-4 text-right whitespace-nowrap">
                              <button
                                type="button"
                                disabled={isSyncingInline}
                                onClick={() => void handleRestoreCancelledOrder(ord, planDate)}
                                className="h-7 px-2.5 rounded-lg bg-[#1D4ED8] hover:bg-blue-700 text-white text-[11px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                                title={`กู้คืนออเดอร์นี้กลับเข้าแถบ รอจัดแผน วันที่ ${formatThaiShortDate(selectedPlanDate)}`}
                              >
                                <RotateCcw className="w-3 h-3" />
                                <span>กู้คืนเข้า &ldquo;รอจัดแผน&rdquo;</span>
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* ========================================================================
              4B-2. VIEW MODE: DEFERRED BACKLOG & NEXT-WORKING-DAY ROLLOVER (MON-SAT)
             ======================================================================== */}
          {viewMode === 'backlog' && (
            <div className="space-y-4">
              <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
                <div className="px-4 py-4 border-b border-slate-200 bg-slate-50/70 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-sm font-bold text-slate-900">
                        ถาดงานค้าง / เลื่อนส่งรอบถัดไป ({fullGroupedDataset.deferredOrders.length}{' '}
                        จุด · {datasetSummary.deferredPacks.toLocaleString()} แพค)
                      </h3>
                      {datasetSummary.deferredCriticalCount > 0 && (
                        <span className="text-xs font-bold text-[#DC2626] tabular-nums">
                          · มีด่วนวิกฤต {datasetSummary.deferredCriticalCount} จุด (ระวังเกิน 7 วันทำการ)
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      รายการในถาดนี้จะถูกแยกออกจากใบเบิกสินค้าและแผนออกรถวันนี้ — เมื่อกด{' '}
                      <strong>&ldquo;ยกยอดไปวันถัดไป&rdquo;</strong> ระบบจะย้ายวันส่งไปรอไว้ในรอบวันนั้น
                      และเมื่ออัปโหลดไฟล์ BigSeller วันพรุ่งนี้ ระบบจะนำมารวมจัดรถพร้อมตัดรายการซ้ำให้อัตโนมัติ
                    </p>
                  </div>

                  {fullGroupedDataset.deferredOrders.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 text-xs">
                        <Calendar className="w-3.5 h-3.5 text-[#1D4ED8] shrink-0" />
                        <span className="text-[11px] font-semibold text-slate-600 whitespace-nowrap">
                          ยกยอดไปวันที่:
                        </span>
                        <input
                          type="date"
                          value={rolloverTargetDate}
                          onChange={(e) =>
                            setRolloverTargetDate(
                              e.target.value || getNextWorkingDayMonSat(selectedPlanDate)
                            )
                          }
                          className="bg-transparent text-xs font-bold text-slate-900 focus:outline-none cursor-pointer tabular-nums"
                        />
                        <span className="text-[11px] text-slate-500 whitespace-nowrap">
                          ({getThaiWeekdayLabel(rolloverTargetDate)})
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          void handleRolloverBacklogToDate(
                            fullGroupedDataset.deferredOrders,
                            rolloverTargetDate
                          )
                        }
                        disabled={isRollingOver}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1D4ED8] hover:bg-blue-700 text-white text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        {isRollingOver ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <ArrowRightCircle className="w-3.5 h-3.5" />
                        )}
                        <span>
                          ยกยอดทั้งหมดไป {formatThaiShortDate(rolloverTargetDate)} (
                          {fullGroupedDataset.deferredOrders.length})
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          void handleRestoreOrdersFromBacklog(fullGroupedDataset.deferredOrders)
                        }
                        disabled={isRollingOver || isSyncingInline}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        <CornerUpLeft className="w-3.5 h-3.5" />
                        <span>ดึงทั้งหมดกลับวันนี้</span>
                      </button>
                    </div>
                  )}
                </div>

                {datasetSummary.deferredCriticalCount > 0 && (
                  <div className="px-4 py-2.5 bg-rose-50/80 border-b border-rose-200 text-xs text-rose-800 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-[#DC2626] shrink-0" />
                    <span>
                      <strong>แจ้งเตือน SLA:</strong> มีออเดอร์ด่วนวิกฤต (5–7+ วันทำการ) อยู่ในงานค้าง{' '}
                      <strong className="font-mono tabular-nums">
                        {datasetSummary.deferredCriticalCount}
                      </strong>{' '}
                      จุด แนะนำให้พิจารณาดึงกลับจัดรถเสริม/รถเงินสดวันนี้เพื่อไม่ให้เกินกำหนดจัดส่ง
                    </span>
                  </div>
                )}

                {fullGroupedDataset.deferredOrders.length === 0 ? (
                  <div className="p-10 text-center space-y-2">
                    <div className="text-sm font-bold text-slate-800">
                      ยังไม่มีงานค้าง / เลื่อนส่งในรอบวันที่ {formatThaiShortDate(selectedPlanDate)}
                    </div>
                    <p className="text-xs text-slate-500 max-w-md mx-auto">
                      หากมีคันรถที่ขึ้นสถานะ &ldquo;รอจัดหารถเพิ่ม&rdquo; หรือออเดอร์ที่ต้องการเลื่อนไปส่งวันถัดไป
                      สามารถกดปุ่ม &ldquo;ส่งเข้างานค้าง / เลื่อนไปพรุ่งนี้&rdquo; ที่หัวการ์ดคันรถ หรือเลือกจากช่อง &ldquo;ย้ายคัน&rdquo; ของแต่ละออเดอร์ได้ทันที
                    </p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500 bg-slate-50/50">
                          <th className="py-2 pl-3.5 pr-1.5 w-8 text-center">#</th>
                          <th className="py-2 px-1.5 whitespace-nowrap">ปณ. / สาย</th>
                          <th className="py-2 px-2 w-[170px] whitespace-nowrap">ออเดอร์ / SLA</th>
                          <th className="py-2 px-2">ผู้รับ / ที่อยู่</th>
                          <th className="py-2 px-2 min-w-[200px]">สินค้า</th>
                          <th className="py-2 px-2 w-[70px] text-right whitespace-nowrap">แพค</th>
                          <th className="py-2 pl-2 pr-3.5 text-right whitespace-nowrap">จัดการ</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {fullGroupedDataset.deferredOrders.map((ord, idx) => (
                          <tr key={ord.orderGroupKey} className="hover:bg-slate-50/70 align-top">
                            <td className="py-2 pl-3.5 pr-1.5 text-center font-mono tabular-nums text-[11px] text-slate-400">
                              {idx + 1}
                            </td>
                            <td className="py-2 px-1.5 whitespace-nowrap">
                              <div className="font-mono font-bold text-[#1D4ED8] leading-tight">
                                {ord.isMasked ? '****' : ord.postalCode}
                              </div>
                              <div className="text-[10px] text-slate-500 truncate max-w-[130px] mt-0.5">
                                {getZoneForPostal(ord.postalCode)}
                              </div>
                            </td>
                            <td className="py-2 px-2 whitespace-nowrap tabular-nums">
                              <button
                                type="button"
                                onClick={() => openOrderDetailModal(ord, selectedPlanDate)}
                                title="คลิกเพื่อดูรายละเอียดออเดอร์"
                                className={`font-mono font-semibold hover:underline underline-offset-2 text-[11px] leading-tight cursor-pointer text-left ${
                                  isSalesPlanMode
                                    ? 'text-[#0F766E] hover:text-teal-800'
                                    : 'text-[#1D4ED8] hover:text-blue-800'
                                }`}
                              >
                                {ord.orderNumber}
                              </button>
                              <div
                                className="mt-0.5 flex items-center gap-1 text-[11px] leading-tight"
                                title={`${ord.sla.detailLabel}${ord.orderTime ? ` · สั่ง ${ord.orderTime}` : ''}`}
                              >
                                <span className="text-slate-500">{ord.platform}</span>
                                <span className="text-slate-300" aria-hidden="true">·</span>
                                <span className={getSlaTextClasses(ord.sla.priority)}>
                                  {ord.sla.shortLabel}
                                </span>
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-x-1 text-[10px] text-slate-400">
                                <span className="font-mono">
                                  {formatCompactOrderTime(ord.orderTime)}
                                </span>
                                {ord.carryoverMeta.isCarryover && (
                                  <span
                                    className={
                                      ord.carryoverMeta.isRepeated
                                        ? 'text-[#DC2626] font-bold'
                                        : 'text-indigo-700 font-semibold'
                                    }
                                    title={ord.carryoverMeta.detailLabel}
                                  >
                                    · {ord.carryoverMeta.shortBadgeLabel}
                                  </span>
                                )}
                              </div>
                              {ord.carryoverMeta.deferredReason && (
                                <div
                                  className="text-[10px] text-amber-800 font-medium mt-0.5 max-w-[180px] truncate"
                                  title={ord.carryoverMeta.deferredReason}
                                >
                                  เหตุผล: {ord.carryoverMeta.deferredReason}
                                </div>
                              )}
                            </td>
                            <td className="py-2 px-2 min-w-[200px] max-w-[280px]">
                              <div className="font-semibold text-slate-900 truncate" title={ord.recipientName || '-'}>
                                {ord.recipientName || '-'}
                              </div>
                              <div
                                className="text-slate-600 text-[11px] truncate mt-0.5"
                                title={ord.address || '-'}
                              >
                                {ord.address || '-'}
                              </div>
                              {(() => {
                                const backlogNote = buildCleanOrderDisplayNote(ord);
                                return (
                                  <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                                    {getOrderTaxStatus(ord).needsTaxInvoice &&
                                      renderOrderTaxInvoiceBadge(ord)}
                                    {backlogNote ? (
                                      <button
                                        type="button"
                                        onClick={() => openNoteEditorModal(ord)}
                                        className="inline-flex items-center gap-1 text-[10px] text-amber-800 hover:text-amber-950 hover:underline cursor-pointer max-w-full truncate"
                                        title={`${backlogNote}\n(คลิกเพื่อแก้ไขหมายเหตุ)`}
                                      >
                                        <Pencil className="w-2.5 h-2.5 shrink-0" />
                                        <span className="truncate">{backlogNote}</span>
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => openNoteEditorModal(ord)}
                                        className="inline-flex items-center gap-0.5 text-[10px] text-slate-400 hover:text-[#1D4ED8] cursor-pointer"
                                      >
                                        <Plus className="w-2.5 h-2.5" />
                                        <span>เพิ่มหมายเหตุ</span>
                                      </button>
                                    )}
                                  </div>
                                );
                              })()}
                            </td>
                            <td className="py-2 px-2 min-w-[200px] max-w-[260px]">
                              <div className="space-y-0.5">
                                {ord.items
                                  .filter((it) => !it.isNonWater)
                                  .map((it, i) => {
                                    const prodInfo = resolveProductName(it.sku, it.productName);
                                    return (
                                      <div
                                        key={i}
                                        title={buildProductTooltip(
                                          prodInfo,
                                          it.sku,
                                          `${it.quantity} ชุด (${it.totalPacks} แพค)`
                                        )}
                                        className="flex items-baseline justify-between gap-2 leading-snug min-w-0"
                                      >
                                        <div className="flex items-baseline gap-1.5 min-w-0">
                                          <span className="font-mono text-[10px] font-semibold text-slate-500 shrink-0">
                                            {it.sku || '-'}
                                          </span>
                                          <span className="text-slate-800 font-medium truncate">
                                            {prodInfo.displayName}
                                          </span>
                                        </div>
                                        <span className="font-mono text-[11px] font-bold text-slate-700 tabular-nums shrink-0">
                                          ×{it.quantity}
                                        </span>
                                      </div>
                                    );
                                  })}
                              </div>
                            </td>
                            <td className="py-2 px-2 text-right font-mono tabular-nums whitespace-nowrap">
                              <div className="font-bold text-[#1D4ED8] leading-tight">
                                {ord.totalPacks} แพค
                              </div>
                              <div className="text-[10px] text-slate-400 mt-0.5">
                                {ord.totalQuantity} ชุด
                              </div>
                            </td>
                            <td className="py-2 pl-2 pr-3.5 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => void handleRestoreOrdersFromBacklog([ord])}
                                  disabled={isRollingOver || isSyncingInline}
                                  className="px-2 py-1 rounded-md bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 text-[11px] font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
                                >
                                  ดึงกลับวันนี้
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleRolloverBacklogToDate([ord], rolloverTargetDate)
                                  }
                                  disabled={isRollingOver}
                                  className="px-2 py-1 rounded-md bg-blue-50 hover:bg-blue-100 text-[#1D4ED8] text-[11px] font-bold cursor-pointer whitespace-nowrap disabled:opacity-50"
                                >
                                  ยกยอดไปวันถัดไป
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ========================================================================
              4C. VIEW MODE 3: HELD MASKED (****) & AUTO-EXCLUDED NON-WATER SKUS
             ======================================================================== */}
          {viewMode === 'held_excluded' && (
            <div className="space-y-4">
              {/* Section A: Masked Orders (****) */}
              <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
                <div className="px-4 py-3.5 border-b border-slate-200 bg-amber-50/50 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      1. กล่องพักออเดอร์รอเปิดข้อมูลที่อยู่ (****) — {fullGroupedDataset.maskedOrders.length}{' '}
                      ออเดอร์
                    </h3>
                    <p className="text-xs text-slate-600 mt-0.5">
                      ออเดอร์ที่แพลตฟอร์มยังปกปิดชื่อ/ที่อยู่/รหัสไปรษณีย์ จะไม่ถูกนำไปจัดสายรถก่อน
                      แต่ยังนับยอดแพคสะสม ({datasetSummary.maskedPacks.toLocaleString()} แพค) —
                      เมื่อเปิดข้อมูลใน BigSeller แล้วอัปโหลดไฟล์รอบใหม่ ระบบจะอัปเดตปลดปกปิดให้อัตโนมัติ
                    </p>
                  </div>
                </div>

                {fullGroupedDataset.maskedOrders.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    ไม่มีออเดอร์ที่ปกปิดที่อยู่ (****) ในชุดข้อมูลนี้
                  </div>
                ) : (
                  <div className="overflow-x-auto max-h-[380px]">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                        <tr>
                          <th className="py-2 pl-4 pr-2 w-9">#</th>
                          <th className="py-2 px-2">SLA (จ.–ส.)</th>
                          <th className="py-2 px-2">หมายเลขคำสั่งซื้อ</th>
                          <th className="py-2 px-2">แพลตฟอร์ม</th>
                          <th className="py-2 px-2">สินค้า (SKU)</th>
                          <th className="py-2 px-2 text-right">ชุด</th>
                          <th className="py-2 pl-2 pr-4 text-right">แพคจริง (รอจัดรถ)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {fullGroupedDataset.maskedOrders.map((ord, idx) => (
                          <tr key={ord.orderGroupKey} className="hover:bg-slate-50/70 align-top">
                            <td className="py-2 pl-4 pr-2 font-mono tabular-nums text-slate-400">
                              {idx + 1}
                            </td>
                            <td className="py-2 px-2 whitespace-nowrap tabular-nums">
                              <div className={`text-[11px] ${getSlaTextClasses(ord.sla.priority)}`}>
                                {ord.sla.shortLabel}
                              </div>
                              <div className="text-[10px] font-mono text-slate-400">
                                {ord.orderTime || '-'}
                              </div>
                            </td>
                            <td className="py-2 px-2 whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => openOrderDetailModal(ord, selectedPlanDate)}
                                title="คลิกเพื่อดูรายละเอียดออเดอร์"
                                className="font-mono font-bold text-[#1D4ED8] hover:text-blue-800 hover:underline underline-offset-2 cursor-pointer text-left"
                              >
                                {ord.orderNumber}
                              </button>
                              {getOrderTaxStatus(ord).needsTaxInvoice && (
                                <div className="mt-1">{renderOrderTaxInvoiceBadge(ord)}</div>
                              )}
                            </td>
                            <td className="py-2 px-2 text-slate-700 whitespace-nowrap">
                              {ord.platform}
                            </td>
                            <td className="py-2 px-2 max-w-[300px]">
                              <div className="space-y-0.5">
                                {ord.items.map((it, i) => {
                                  const prodInfo = resolveProductName(it.sku, it.productName);
                                  return (
                                    <div
                                      key={i}
                                      title={buildProductTooltip(prodInfo, it.sku)}
                                      className="flex items-baseline gap-1.5 leading-snug min-w-0"
                                    >
                                      <span className="font-mono text-[10px] font-semibold text-slate-500 shrink-0">
                                        {it.sku || '-'}
                                      </span>
                                      <span className="text-slate-800 truncate">
                                        {prodInfo.displayName}
                                      </span>
                                    </div>
                                  );
                                })}
                              </div>
                            </td>
                            <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-600">
                              {ord.totalQuantity}
                            </td>
                            <td className="py-2 pl-2 pr-4 text-right font-mono tabular-nums font-bold text-amber-700">
                              {ord.totalPacks} แพค
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Section B: Auto-Excluded Non-Water SKUs (e.g. SUNFOOD031/032) */}
              <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
                <div className="px-4 py-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      2. สินค้าไม่ใช่น้ำดื่มที่แยกออกอัตโนมัติ — {fullGroupedDataset.nonWaterOrders.length}{' '}
                      ออเดอร์
                    </h3>
                    <p className="text-xs text-slate-600 mt-0.5">
                      เช่น กลุ่ม SKU SUNFOOD / ลูกอม / สินค้าจัดส่งพัสดุปกติ —
                      แยกออกจากการนับจุดส่งและจำนวนแพคของรถส่งน้ำดื่มโดยอัตโนมัติ
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsSkuModalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-semibold cursor-pointer self-start sm:self-center whitespace-nowrap"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5 text-blue-600" />
                    <span>ตั้งค่ากฎ SKU</span>
                  </button>
                </div>

                {fullGroupedDataset.nonWaterOrders.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    ไม่พบรายการสินค้าไม่ใช่น้ำดื่มในชุดข้อมูลนี้
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                        <tr>
                          <th className="py-2 pl-4 pr-2 w-9">#</th>
                          <th className="py-2 px-2">หมายเลขคำสั่งซื้อ</th>
                          <th className="py-2 px-2">แพลตฟอร์ม</th>
                          <th className="py-2 px-2">ผู้รับ / ปณ.</th>
                          <th className="py-2 px-2">SKU</th>
                          <th className="py-2 px-2">ชื่อสินค้า</th>
                          <th className="py-2 pl-2 pr-4 text-right">จำนวน</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {fullGroupedDataset.nonWaterOrders.map((ord, idx) => (
                          <tr key={ord.orderGroupKey} className="hover:bg-slate-50/70 align-top">
                            <td className="py-2 pl-4 pr-2 font-mono tabular-nums text-slate-400">
                              {idx + 1}
                            </td>
                            <td className="py-2 px-2 whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => openOrderDetailModal(ord, selectedPlanDate)}
                                title="คลิกเพื่อดูรายละเอียดออเดอร์"
                                className="font-mono font-bold text-[#1D4ED8] hover:text-blue-800 hover:underline underline-offset-2 cursor-pointer text-left"
                              >
                                {ord.orderNumber}
                              </button>
                            </td>
                            <td className="py-2 px-2 text-slate-700 whitespace-nowrap">
                              {ord.platform}
                            </td>
                            <td className="py-2 px-2 whitespace-nowrap">
                              <span className="font-medium text-slate-800">
                                {ord.recipientName || '-'}
                              </span>{' '}
                              <span className="font-mono text-slate-500">
                                ({ord.isMasked ? '****' : ord.postalCode})
                              </span>
                            </td>
                            <td className="py-2 px-2 font-mono font-semibold text-slate-700 whitespace-nowrap">
                              {ord.items.map((it) => it.sku).join(', ')}
                            </td>
                            <td className="py-2 px-2 text-slate-700 max-w-[280px]">
                              <div
                                className="truncate"
                                title={ord.items
                                  .map((it) => resolveProductName(it.sku, it.productName).rawName || it.productName)
                                  .join(' / ')}
                              >
                                {ord.items
                                  .map((it) => resolveProductName(it.sku, it.productName).displayName)
                                  .join(' / ')}
                              </div>
                            </td>
                            <td className="py-2 pl-2 pr-4 text-right font-mono tabular-nums font-bold text-slate-900">
                              {ord.totalQuantity}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ========================================================================
              4D. VIEW MODE 4: ALL RAW ROWS TABLE
             ======================================================================== */}
          {viewMode === 'all_rows' && (
            <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="text-xs font-bold text-slate-800">
                  ข้อมูลดิบทั้งหมด ({visibleRawRows.length} แถว)
                </div>
                <select
                  value={selectedPostalCode}
                  onChange={(e) => setSelectedPostalCode(e.target.value)}
                  className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-700 cursor-pointer"
                >
                  <option value="ALL">ทุกรหัสไปรษณีย์</option>
                  {filteredGrouped.postalGroups.map((g) => (
                    <option key={g.postalCode} value={g.postalCode}>
                      {g.isMasked ? '**** (ปกปิด)' : `${g.postalCode} (${g.rawRowCount} แถว)`}
                    </option>
                  ))}
                </select>
              </div>

              <div className="overflow-x-auto max-h-[600px]">
                <table className="w-full text-left border-collapse">
                  <thead className="sticky top-0 bg-slate-50 z-10 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                    <tr>
                      <th className="py-2.5 pl-4 pr-2">#</th>
                      <th className="py-2.5 px-2 whitespace-nowrap">ประเภท</th>
                      <th className="py-2.5 px-2 whitespace-nowrap">SLA (จ.–ส.)</th>
                      <th className="py-2.5 px-2 whitespace-nowrap">ปณ.</th>
                      <th className="py-2.5 px-2 whitespace-nowrap">เที่ยวรถ / สาย</th>
                      <th className="py-2.5 px-2 whitespace-nowrap">หมายเลขคำสั่งซื้อ</th>
                      <th className="py-2.5 px-2 whitespace-nowrap">แพลตฟอร์ม</th>
                      <th className="py-2.5 px-2 whitespace-nowrap">ชื่อผู้รับ</th>
                      <th className="py-2.5 px-2 whitespace-nowrap">เบอร์โทร</th>
                      <th className="py-2.5 px-2 min-w-[200px]">ชื่อสินค้า</th>
                      <th className="py-2.5 px-2 whitespace-nowrap">SKU</th>
                      <th className="py-2.5 px-2 text-right whitespace-nowrap">ชุด</th>
                      <th className="py-2.5 px-2 text-right whitespace-nowrap">แพคจริง</th>
                      <th className="py-2.5 pl-2 pr-4 whitespace-nowrap">เวลาสั่งซื้อ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs tabular-nums">
                    {visibleRawRows.map((row, idx) => {
                      const trip = orderToTripMap.get(row.orderGroupKey || row.orderNumber);
                      const normOrderNo = normalizeShopeeOrderNumber(row.orderNumber);
                      const groupedOrd = normOrderNo
                        ? groupedOrderByNormalizedNumberMap.get(normOrderNo)
                        : undefined;
                      const sla =
                        groupedOrd?.sla || evaluateOrderSla(row.orderTime, selectedPlanDate);
                      return (
                        <tr
                          key={`${row.orderGroupKey || row.orderNumber}-${row.sku}-${row.rowIndex}-${idx}`}
                          className="hover:bg-slate-50/80 align-top"
                        >
                          <td className="py-2 pl-4 pr-2 font-mono text-slate-400">{idx + 1}</td>
                          <td className="py-2 px-2 whitespace-nowrap">
                            {row.isNonWater ? (
                              <span className="text-slate-500 font-semibold">ไม่ใช่น้ำดื่ม</span>
                            ) : row.isMasked ? (
                              <span className="text-amber-700 font-semibold">รอเปิดที่อยู่</span>
                            ) : (
                              <span className="text-[#1D4ED8] font-semibold">น้ำดื่ม</span>
                            )}
                          </td>
                          <td
                            className={`py-2 px-2 whitespace-nowrap text-[11px] ${getSlaTextClasses(
                              sla.priority
                            )}`}
                          >
                            {sla.shortLabel}
                          </td>
                          <td className="py-2 px-2 font-mono font-bold whitespace-nowrap">
                            <span className={row.isMasked ? 'text-amber-600' : 'text-[#1D4ED8]'}>
                              {row.isMasked ? '****' : row.postalCode}
                            </span>
                          </td>
                          <td className="py-2 px-2 whitespace-nowrap text-slate-700 font-medium">
                            {trip?.tripId || row.assignedRoute || getZoneForPostal(row.postalCode)}
                          </td>
                          <td className="py-2 px-2 whitespace-nowrap">
                            {groupedOrd ? (
                              <button
                                type="button"
                                onClick={() => openOrderDetailModal(groupedOrd, row.planDate || selectedPlanDate)}
                                title="คลิกเพื่อดูรายละเอียดออเดอร์"
                                className={`font-mono text-[11px] font-semibold hover:underline underline-offset-2 cursor-pointer text-left ${
                                  isSalesPlanMode
                                    ? 'text-[#0F766E] hover:text-teal-800'
                                    : 'text-[#1D4ED8] hover:text-blue-800'
                                }`}
                              >
                                {row.orderNumber}
                              </button>
                            ) : (
                              <div className="font-mono text-[11px] font-semibold text-slate-900">
                                {row.orderNumber}
                              </div>
                            )}
                            {groupedOrd &&
                              normOrderNo &&
                              taxInvoiceByOrderMap.has(normOrderNo) && (
                                <div className="mt-1">{renderOrderTaxInvoiceBadge(groupedOrd)}</div>
                              )}
                          </td>
                          <td className="py-2 px-2 whitespace-nowrap">
                            <span
                              className={
                                isSalesPreorderRow(row)
                                  ? 'font-bold text-indigo-700'
                                  : isSalesMotocycleRow(row)
                                  ? 'font-bold text-cyan-700'
                                  : 'text-slate-700'
                              }
                            >
                              {row.platform}
                            </span>
                          </td>
                          <td className="py-2 px-2 whitespace-nowrap text-slate-800 font-medium">
                            {row.recipientName || '-'}
                          </td>
                          <td className="py-2 px-2 font-mono text-[11px] whitespace-nowrap">
                            {row.phone || '-'}
                          </td>
                          <td className="py-2 px-2 text-slate-800 leading-snug max-w-[260px]">
                            {(() => {
                              const prodInfo = resolveProductName(row.sku, row.productName);
                              return (
                                <div
                                  className="truncate"
                                  title={buildProductTooltip(prodInfo, row.sku)}
                                >
                                  {prodInfo.displayName}
                                </div>
                              );
                            })()}
                          </td>
                          <td className="py-2 px-2 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                            {row.sku || '-'}
                          </td>
                          <td className="py-2 px-2 text-right font-mono text-slate-700">
                            {row.quantity}
                          </td>
                          <td className="py-2 px-2 text-right font-mono font-bold text-[#1D4ED8]">
                            {row.isNonWater ? '-' : row.totalPacks ?? row.quantity}
                          </td>
                          <td className="py-2 pl-2 pr-4 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                            {row.orderTime || '-'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {/* ========================================================================
          MODAL 1: SKU PACK MULTIPLIER & NON-WATER EXCLUSION RULES
         ======================================================================== */}
      {isSkuModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setIsSkuModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-3xl max-h-[88vh] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <SlidersHorizontal className="w-4 h-4 text-[#1D4ED8]" />
                  <span>ตั้งค่าตัวคูณจำนวนแพคต่อ SKU &amp; แยกสินค้าไม่ใช่น้ำดื่ม</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  ใช้แปลงช่อง "จำนวน" จาก BigSeller เป็นจำนวนแพคจริงสำหรับคำนวณลิมิตรถ (450 แพค/คัน)
                  หากไม่ตรงกฎ ระบบจะอ่านเลข <span className="font-mono">x10 แพ็ค / x15 แพ็ค</span>{' '}
                  จากชื่อสินค้าอัตโนมัติ
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsSkuModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              onSubmit={handleAddSkuRule}
              className="p-4 bg-slate-50 border-b border-slate-200 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end text-xs"
            >
              <div className="sm:col-span-3">
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  รหัส / คำขึ้นต้น SKU
                </label>
                <input
                  type="text"
                  value={newSkuPrefix}
                  onChange={(e) => setNewSkuPrefix(e.target.value.toUpperCase())}
                  placeholder="เช่น IORA013, SUNFOOD"
                  className="w-full px-2.5 py-1.5 font-mono font-bold bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  แพคต่อ 1 ชุด
                </label>
                <input
                  type="number"
                  min={1}
                  max={200}
                  disabled={newSkuNonWater}
                  value={newSkuNonWater ? 0 : newSkuPacks}
                  onChange={(e) => setNewSkuPacks(Math.max(1, Number(e.target.value) || 1))}
                  className="w-full px-2.5 py-1.5 font-mono font-bold bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500 disabled:bg-slate-100"
                />
              </div>
              <div className="sm:col-span-3">
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  คำอธิบาย
                </label>
                <input
                  type="text"
                  value={newSkuLabel}
                  onChange={(e) => setNewSkuLabel(e.target.value)}
                  placeholder="เช่น เซต 15 แพค"
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
                />
              </div>
              <div className="sm:col-span-2 flex items-center pb-1.5">
                <label className="inline-flex items-center gap-1.5 cursor-pointer select-none font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    checked={newSkuNonWater}
                    onChange={(e) => setNewSkuNonWater(e.target.checked)}
                    className="w-3.5 h-3.5 rounded border-slate-300 text-blue-600"
                  />
                  <span>ไม่ใช่น้ำดื่ม</span>
                </label>
              </div>
              <div className="sm:col-span-2">
                <button
                  type="submit"
                  className="w-full inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg bg-[#1D4ED8] hover:bg-blue-700 text-white font-bold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>เพิ่มกฎ</span>
                </button>
              </div>
            </form>

            <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-800">กฎที่ใช้งานอยู่ ({skuRules.length})</span>
                <button
                  type="button"
                  onClick={handleResetSkuRules}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>รีเซ็ตค่าเริ่มต้น</span>
                </button>
              </div>

              <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full min-w-[460px] text-left border-collapse">
                <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                  <tr>
                    <th className="py-2 px-3">SKU Prefix</th>
                    <th className="py-2 px-3">ประเภท</th>
                    <th className="py-2 px-3 text-right">แพค / 1 ชุด</th>
                    <th className="py-2 px-3">คำอธิบาย</th>
                    <th className="py-2 px-3 text-right">ลบ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {skuRules.map((rule) => (
                    <tr key={rule.skuPrefix}>
                      <td className="py-2 px-3 font-mono font-bold text-slate-900">
                        {rule.skuPrefix}
                      </td>
                      <td className="py-2 px-3">
                        {rule.isNonWater ? (
                          <span className="text-amber-700 font-semibold">แยกออก (ไม่ใช่น้ำดื่ม)</span>
                        ) : (
                          <span className="text-[#1D4ED8] font-semibold">น้ำดื่ม (นับลงรถ)</span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-right font-mono font-bold">
                        {rule.isNonWater ? '0' : `×${rule.packsPerUnit}`}
                      </td>
                      <td className="py-2 px-3 text-slate-600">{rule.label || '-'}</td>
                      <td className="py-2 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => handleDeleteSkuRule(rule.skuPrefix)}
                          className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                          title="ลบกฎนี้"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>

              {detectedSkusInDataset.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-slate-100">
                  <div className="font-bold text-slate-800">
                    SKU ที่ตรวจพบในข้อมูลปัจจุบัน ({detectedSkusInDataset.length} รายการ)
                  </div>
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                    {detectedSkusInDataset.map((item) => {
                      const prodInfo = resolveProductName(item.sku, item.productName);
                      return (
                        <div
                          key={`${item.sku}-${item.productName}`}
                          className="px-3 py-2 flex items-center justify-between gap-2 bg-white"
                        >
                          <div
                            className="min-w-0 flex items-baseline gap-2"
                            title={buildProductTooltip(prodInfo, item.sku)}
                          >
                            <span className="font-mono font-bold text-slate-900 shrink-0">
                              {item.sku}
                            </span>
                            <span className="text-slate-600 truncate">{prodInfo.displayName}</span>
                          </div>
                          <div className="font-mono font-semibold shrink-0 tabular-nums">
                            {item.isNonWater ? (
                              <span className="text-amber-700">แยกออก</span>
                            ) : (
                              <span className="text-[#1D4ED8]">×{item.packsPerUnit} แพค/ชุด</span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================
          MODAL 2: POSTAL CODE -> TRUCK ROUTE MAPPING MANAGER (OnlinePostalRoutes)
         ======================================================================== */}
      {isMappingModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setIsMappingModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-3xl max-h-[88vh] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <BookmarkCheck className="w-4 h-4 text-[#1D4ED8]" />
                  <span>ตารางจับคู่ รหัสไปรษณีย์ → สายรถจัดส่ง</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  จัดเก็บถาวรในแท็บ <span className="font-mono font-semibold">OnlinePostalRoutes</span>{' '}
                  เมื่ออัปโหลดไฟล์ BigSeller วันถัดไป ระบบจะจัดโซนสายวิ่งให้อัตโนมัติ
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsMappingModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              onSubmit={handleAddOrUpdateMappingRule}
              className="p-4 bg-slate-50 border-b border-slate-200 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end"
            >
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  รหัสไปรษณีย์
                </label>
                <input
                  type="text"
                  maxLength={5}
                  value={newMapZip}
                  onChange={(e) => setNewMapZip(e.target.value.replace(/\D/g, '').slice(0, 5))}
                  placeholder="เช่น 10240"
                  className="w-full px-2.5 py-1.5 text-xs font-mono font-bold bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
                />
              </div>
              <div className="sm:col-span-4">
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  สายรถจัดส่ง
                </label>
                <select
                  value={newMapRoute}
                  onChange={(e) => setNewMapRoute(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
                >
                  {availableRouteOptions.map((rt) => (
                    <option key={rt} value={rt}>
                      {rt}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-3">
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  คนขับประจำสาย
                </label>
                <select
                  value={newMapDriver}
                  onChange={(e) => setNewMapDriver(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
                >
                  <option value="">ไม่ระบุ</option>
                  {activeDrivers.map((d) => (
                    <option key={d.id} value={d.name}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-3">
                <button
                  type="submit"
                  disabled={isSavingMappingModal || !canUseSheets}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1D4ED8] hover:bg-blue-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {isSavingMappingModal ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Plus className="w-3.5 h-3.5" />
                  )}
                  <span>เพิ่ม / อัปเดตสาย</span>
                </button>
              </div>
            </form>

            <div className="px-4 py-2.5 border-b border-slate-100 flex items-center justify-between gap-2">
              <div className="relative flex-1 max-w-xs">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={mappingSearch}
                  onChange={(e) => setMappingSearch(e.target.value)}
                  placeholder="ค้นหารหัสไปรษณีย์หรือชื่อสาย..."
                  className="w-full pl-8 pr-3 py-1 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
                />
              </div>
              <span className="text-[11px] font-mono text-slate-500">
                ทั้งหมด {filteredMappingsModal.length} รหัส
              </span>
            </div>

            <div className="flex-1 overflow-auto">
              {filteredMappingsModal.length === 0 ? (
                <div className="p-10 text-center text-xs text-slate-500">
                  ยังไม่มีรายการจับคู่รหัสไปรษณีย์ในชีต OnlinePostalRoutes
                </div>
              ) : (
                <table className="w-full min-w-[460px] text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                    <tr>
                      <th className="py-2 pl-4 pr-2">รหัสไปรษณีย์</th>
                      <th className="py-2 px-2">สายรถจัดส่ง</th>
                      <th className="py-2 px-2">คนขับประจำสาย</th>
                      <th className="py-2 pl-2 pr-4 text-right">อัปเดตล่าสุด</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredMappingsModal.map((m) => (
                      <tr key={m.postalCode} className="hover:bg-slate-50/70">
                        <td className="py-2.5 pl-4 pr-2 font-mono font-bold text-[#1D4ED8]">
                          {m.postalCode}
                        </td>
                        <td className="py-2.5 px-2 font-medium text-slate-800">{m.routeName}</td>
                        <td className="py-2.5 px-2 text-slate-600">{m.driverName || '-'}</td>
                        <td className="py-2.5 pl-2 pr-4 text-right text-[11px] text-slate-400">
                          {m.updatedAt || '-'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================
          MODAL 3: PRINTABLE WAREHOUSE PICK-LIST & TRUCK DISPATCH SHEET (A4 LANDSCAPE)
         ======================================================================== */}
      {printSheet && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setPrintSheet(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 print:hidden">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900 truncate">{printSheet.title}</h3>
                <p className="text-xs text-slate-500 tabular-nums">
                  รอบวันที่ {formatThaiShortDate(selectedPlanDate)}
                  {printSheet.vehiclePlate ? ` · ทะเบียน ${printSheet.vehiclePlate}` : ''}
                  {printSheet.driverName ? ` · คนขับ: ${printSheet.driverName}` : ''}
                  <span> · A4 แนวนอน · </span>
                  <span className="font-semibold text-emerald-700">
                    {printSheet.orders.length <= 35
                      ? `พอดี 1 แผ่น (${printSheet.orders.length}/35 ออเดอร์)`
                      : `ประมาณ ${Math.ceil(printSheet.orders.length / 35)} แผ่น (${printSheet.orders.length} ออเดอร์)`}
                  </span>
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handlePrintDispatchSheet()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#1D4ED8] hover:bg-blue-700 text-white text-xs font-bold cursor-pointer whitespace-nowrap"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>พิมพ์ใบเบิก &amp; ใบจัดส่ง (A4 แนวนอน)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPrintSheet(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-4 overflow-y-auto space-y-3 text-black font-semibold">
              {/* Compact 2-Row Document Header (Logo + Title/Details left, Date top-right) */}
              <div className="flex items-center justify-between gap-3 border-b-2 border-black pb-2">
                <div className="flex items-center gap-3 min-w-0">
                  <TotalEmblem className="w-11 h-11 shrink-0" />
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-lg font-extrabold text-black leading-snug">
                      {printSheet.title}
                    </div>
                    <div className="text-[13px] font-semibold text-black tabular-nums leading-snug">
                      <span>{printSheet.subtitle}</span>
                      {printSheet.vehiclePlate ? <span> · รถ: {printSheet.vehiclePlate}</span> : null}
                      {printSheet.driverName ? <span> · คนขับ: {printSheet.driverName}</span> : null}
                      <span>
                        {' '}
                        · จุดส่ง{' '}
                        <strong className="font-mono font-extrabold text-black">
                          {printSheet.stopCount}
                          {printSheet.maxStops ? `/${printSheet.maxStops}` : ''}
                        </strong>
                      </span>
                      <span>
                        {' '}
                        · แพคจริง{' '}
                        <strong className="font-mono font-extrabold text-black">
                          {printSheet.totalPacks.toLocaleString()}
                          {printSheet.maxPacks ? `/${printSheet.maxPacks.toLocaleString()}` : ''}
                        </strong>
                      </span>
                      {printSheet.taxInvoiceCount > 0 && (
                        <span className="font-extrabold text-black">
                          {' '}
                          · ใบกำกับ {printSheet.taxInvoiceCount} ชุด
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                <div className="text-sm font-extrabold text-black whitespace-nowrap shrink-0 tabular-nums self-start">
                  วันที่ {formatThaiShortDate(selectedPlanDate)}
                </div>
              </div>

              {/* Ultra-Compact Single-Line Dispatch Table (9 Columns, Fits 35 Orders / 1 A4 Landscape Page) */}
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-[11px] border border-black text-black">
                  <thead>
                    <tr className="bg-slate-200 border-b border-black text-[10px] font-extrabold text-black">
                      <th className="py-1 px-1 border-r border-slate-500 w-[1%] text-center whitespace-nowrap">
                        #
                      </th>
                      <th className="py-1 px-1.5 border-r border-slate-500 w-[1%] whitespace-nowrap">
                        เลขออเดอร์
                      </th>
                      <th className="py-1 px-1.5 border-r border-slate-500 whitespace-nowrap">
                        ผู้รับ
                      </th>
                      <th className="py-1 px-1.5 border-r border-slate-500 w-[1%] whitespace-nowrap">
                        เบอร์โทร
                      </th>
                      <th className="py-1 px-1.5 border-r border-slate-500 w-[260px] xl:w-[340px] max-w-[260px] xl:max-w-[340px] whitespace-nowrap">
                        ที่อยู่จัดส่ง
                      </th>
                      <th className="py-1 px-1.5 border-r border-slate-500 w-[1%] whitespace-nowrap">
                        ชื่อสินค้า
                      </th>
                      <th className="py-1 px-1.5 border-r border-slate-500 text-right w-[1%] whitespace-nowrap">
                        แพค
                      </th>
                      <th className="py-1 px-1.5 border-r border-slate-500 min-w-[110px]">
                        หมายเหตุ / ใบกำกับภาษี
                      </th>
                      <th className="py-1 px-1 text-center w-[1%] whitespace-nowrap">
                        สำเร็จ
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-500 tabular-nums text-black font-semibold">
                    {printSheet.orders.map((ord, idx) => {
                      const districtLabel =
                        ord.city && !/^\*+$/.test(ord.city) ? ord.city.split('/')[0].trim() : '';
                      const compactAddress = compactThaiAddress(
                        ord.address,
                        districtLabel,
                        ord.postalCode
                      );
                      const combinedNote = buildCleanOrderDisplayNote(ord);
                      const { matchedRecord, hasNoteRequest } = getOrderTaxStatus(ord);
                      const consolidatedProducts = aggregateOrderItemsByProductName(ord);
                      const hasMultipleProducts = consolidatedProducts.length > 1;
                      const noteParts: React.ReactNode[] = [];
                      if (matchedRecord) {
                        noteParts.push(
                          <span key="tax" className="text-black font-extrabold">
                            [ใบกำกับ] {matchedRecord.invoiceName || '-'}
                            {matchedRecord.taxId ? ` (${matchedRecord.taxId})` : ''}
                          </span>
                        );
                      } else if (hasNoteRequest) {
                        noteParts.push(
                          <span key="tax" className="text-black font-extrabold">
                            [ใบกำกับ]
                          </span>
                        );
                      }
                      if (ord.carryoverMeta.isCarryover) {
                        const carryDisplay = `[ยกยอดครั้งที่ ${Math.max(1, ord.carryoverMeta.round)}]`;
                        noteParts.push(
                          <span key="carryover" className="font-extrabold text-black">
                            {carryDisplay}
                          </span>
                        );
                      }
                      if (ord.noteFlags.weekdayOfficeHoursOnly) {
                        noteParts.push(
                          <span key="office" className="font-extrabold text-black">
                            [จ-ศ]
                          </span>
                        );
                      }
                      if (combinedNote) {
                        noteParts.push(
                          <span key="note" className="font-semibold text-black">
                            {combinedNote}
                          </span>
                        );
                      }

                      return (
                        <tr
                          key={ord.orderGroupKey}
                          className="align-middle odd:bg-white even:bg-slate-50/70"
                        >
                          <td className="py-0.5 px-1 border-r border-slate-500 text-center font-mono font-bold text-[10px] text-black">
                            {idx + 1}
                          </td>
                          {/* 1. เลขออเดอร์ */}
                          <td className="py-0.5 px-1.5 border-r border-slate-500 w-[1%] whitespace-nowrap">
                            <span className="font-mono font-extrabold text-black text-[10.5px]">
                              {ord.orderNumber}
                            </span>
                            {isSalesMotocycleRow(ord) && (
                              <span className="ml-1 text-[9px] font-extrabold text-black">
                                [MC]
                              </span>
                            )}
                            {isSalesPreorderRow(ord) && (
                              <span className="ml-1 text-[9px] font-extrabold text-black">
                                [PO]
                              </span>
                            )}
                            {ord.sla.priority === 'critical' && (
                              <span className="ml-1 text-[9.5px] font-extrabold text-black">
                                ด่วน
                              </span>
                            )}
                          </td>
                          {/* 2. ผู้รับ */}
                          <td className="py-0.5 px-1.5 border-r border-slate-500 max-w-[120px]">
                            <div className="font-bold text-black truncate">
                              {ord.recipientName || '-'}
                            </div>
                          </td>
                          {/* 3. เบอร์โทร */}
                          <td className="py-0.5 px-1.5 border-r border-slate-500 w-[1%] whitespace-nowrap font-mono text-[10.5px] font-bold text-black">
                            {ord.phone || '-'}
                          </td>
                          {/* 4. ที่อยู่จัดส่ง */}
                          <td
                            className="py-0.5 px-1.5 border-r border-slate-500 text-[10.5px] font-semibold text-black leading-tight w-[260px] xl:w-[340px] max-w-[260px] xl:max-w-[340px]"
                            title={compactAddress}
                          >
                            <div className="truncate whitespace-nowrap overflow-hidden text-ellipsis">
                              {compactAddress}
                            </div>
                          </td>
                          {/* 5. ชื่อสินค้า */}
                          <td className="py-0.5 px-1.5 border-r border-slate-500 w-[1%] max-w-[280px] whitespace-nowrap">
                            {consolidatedProducts.length === 0 ? (
                              <span className="text-black">-</span>
                            ) : hasMultipleProducts ? (
                              <div className="divide-y divide-dashed divide-slate-500">
                                {consolidatedProducts.map((prod, pIdx) => (
                                  <div
                                    key={`${prod.displayName}-${pIdx}`}
                                    className="py-0.5 first:pt-0 last:pb-0 text-black font-bold truncate leading-tight"
                                    title={buildAggregatedProductTooltip(prod)}
                                  >
                                    <span className="text-black font-extrabold mr-1">•</span>
                                    {prod.displayName}
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <div
                                className="text-black font-bold truncate leading-tight"
                                title={buildAggregatedProductTooltip(consolidatedProducts[0])}
                              >
                                {consolidatedProducts[0].displayName}
                              </div>
                            )}
                          </td>
                          {/* 6. จำนวนแพค */}
                          <td className="py-0.5 px-1.5 border-r border-slate-500 text-right font-mono font-extrabold text-black w-[1%] whitespace-nowrap">
                            {hasMultipleProducts ? (
                              <div className="divide-y divide-dashed divide-slate-500">
                                {consolidatedProducts.map((prod, pIdx) => (
                                  <div
                                    key={`${prod.displayName}-packs-${pIdx}`}
                                    className="py-0.5 first:pt-0 last:pb-0 leading-tight"
                                  >
                                    {prod.packs.toLocaleString()}
                                  </div>
                                ))}
                              </div>
                            ) : (
                              ord.totalPacks.toLocaleString()
                            )}
                          </td>
                          {/* 7. หมายเหตุ และใบกำกับภาษี (คลิกเพิ่ม/แก้ไขได้ทันทีในพรีวิว) */}
                          <td className="py-0.5 px-1.5 border-r border-slate-500 text-[10px] leading-tight text-black">
                            <div className="flex items-center justify-between gap-1">
                              {noteParts.length > 0 ? (
                                <div className="flex flex-wrap items-center gap-x-1 min-w-0">
                                  {noteParts.map((part, pIdx) => (
                                    <React.Fragment key={pIdx}>
                                      {pIdx > 0 && <span className="text-black font-bold">·</span>}
                                      {part}
                                    </React.Fragment>
                                  ))}
                                </div>
                              ) : (
                                <span className="text-black">-</span>
                              )}
                              <button
                                type="button"
                                onClick={() => openNoteEditorModal(ord)}
                                className="p-0.5 rounded text-slate-500 hover:text-[#1D4ED8] hover:bg-blue-50 shrink-0 cursor-pointer print:hidden"
                                title="เพิ่ม / แก้ไขหมายเหตุ"
                                aria-label={`แก้ไขหมายเหตุ ${ord.orderNumber}`}
                              >
                                <Pencil className="w-2.5 h-2.5" />
                              </button>
                            </div>
                          </td>
                          {/* จัดส่งสำเร็จ */}
                          <td className="py-0.5 px-1 text-center align-middle">
                            <span className="inline-flex items-center justify-center w-3.5 h-3.5 rounded-[2px] border border-black bg-white">
                              {ord.deliveryStatus === 'completed' ? (
                                <Check className="w-2.5 h-2.5 text-black" />
                              ) : null}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Ultra-Compact Inline Pick-List Pack Summary (Moved Below Table) */}
              <div className="px-3 py-2 rounded-lg bg-slate-100 border border-black flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-[13px] tabular-nums text-black">
                <span className="font-extrabold text-black whitespace-nowrap">ใบเบิกขึ้นรถ:</span>
                {aggregateSummaryByProductName(printSheet.skuSummary).map((prod) => (
                  <span
                    key={prod.displayName}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap"
                    title={buildAggregatedProductTooltip(prod)}
                  >
                    <span className="inline-block w-3 h-3 rounded-[2px] border border-black bg-white shrink-0" />
                    <span className="text-black font-bold">{prod.displayName}</span>
                    <strong className="font-mono font-extrabold text-black">
                      {prod.packs.toLocaleString()} แพค
                    </strong>
                  </span>
                ))}
              </div>

              {/* 3-Column Formal Signature Footer */}
              <div className="pt-5 space-y-2.5 text-[13.5px] text-black">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-center">
                  <div className="space-y-1">
                    <div className="text-black font-semibold">
                      ลงชื่อ ..................................................
                    </div>
                    <div className="text-sm font-extrabold text-black">ผู้จัดทำเอกสาร</div>
                    <div className="text-black font-bold">
                      ({currentUser?.name?.trim() || '........................................'})
                    </div>
                  </div>
                  <div className="space-y-1">
                    <div className="text-black font-semibold">
                      ลงชื่อ ..................................................
                    </div>
                    <div className="text-sm font-extrabold text-black">ผู้จ่ายสินค้า/ผู้ตรวจสอบ</div>
                    <div className="text-black font-bold">(วันที่ ....... / ....... / .......)</div>
                  </div>
                  <div className="space-y-1">
                    <div className="text-black font-semibold">
                      ลงชื่อ ..................................................
                    </div>
                    <div className="text-sm font-extrabold text-black">ผู้เบิก/พนักงานขนส่ง</div>
                    <div className="text-black font-bold">
                      ({printSheet.driverName?.trim() || '........................................'})
                    </div>
                  </div>
                </div>
                <div className="text-right font-mono text-[11px] font-semibold text-black">
                  A4 แนวนอน · สูงสุด 35 ออเดอร์/แผ่น
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================
          MODAL 4: SHOPEE TAX INVOICE DETAILS (ใบกำกับภาษีเต็มรูป)
         ======================================================================== */}
      {activeTaxInvoiceModal && (
        <ShopeeTaxInvoiceModal
          order={activeTaxInvoiceModal.order}
          taxRecord={activeTaxInvoiceModal.taxRecord}
          onClose={() => setActiveTaxInvoiceModal(null)}
          onTriggerUploadShopee={() => shopeeTaxFileInputRef.current?.click()}
        />
      )}

      {/* ========================================================================
          MODAL 5: 1B PER-TRUCK & END-OF-DAY UNFINISHED ORDERS ROLLOVER
         ======================================================================== */}
      <OnlineRolloverModal
        isOpen={Boolean(rolloverModalState)}
        title={rolloverModalState?.title || ''}
        subtitle={rolloverModalState?.subtitle}
        orders={rolloverModalState?.orders || []}
        defaultTargetDate={rolloverTargetDate}
        selectedPlanDate={selectedPlanDate}
        isSubmitting={isRollingOver || isSyncingInline}
        formatThaiShortDate={formatThaiShortDate}
        getThaiWeekdayLabel={getThaiWeekdayLabel}
        onClose={() => setRolloverModalState(null)}
        onRolloverToDate={async (targetDate, reason) => {
          if (!rolloverModalState) return;
          await handleRolloverBacklogToDate(rolloverModalState.orders, targetDate, reason);
          setRolloverModalState(null);
        }}
        onDeferOnly={async (reason) => {
          if (!rolloverModalState) return;
          await handleDeferOrdersToBacklog(
            rolloverModalState.orders,
            rolloverModalState.title,
            reason
          );
          setRolloverModalState(null);
        }}
      />

      {/* ========================================================================
          MODAL 6: REALTIME URGENT DELIVERY CANCELLATION CONFIRMATION
         ======================================================================== */}
      {urgentCancelModalState && (
        <div
          className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="admin-urgent-cancel-title"
        >
          <div className="w-full max-w-lg rounded-2xl bg-white border border-rose-200 shadow-2xl overflow-hidden">
            <div className="bg-rose-600 text-white px-5 py-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
                  <AlertOctagon className="w-5 h-5 text-white" />
                </div>
                <div>
                  <h3 id="admin-urgent-cancel-title" className="text-base font-bold leading-snug">
                    ยืนยันยกเลิกจัดส่งด่วน (แจ้งเตือนรถอัตโนมัติ)
                  </h3>
                  <p className="text-xs text-rose-100">
                    นำออเดอร์ออกจากแผนทันที และแจ้งเตือนหน้าจอคนขับพร้อมเสียงเตือน
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isSubmittingUrgentCancel}
                onClick={() => setUrgentCancelModalState(null)}
                className="p-1.5 rounded-lg hover:bg-white/15 text-white cursor-pointer disabled:opacity-50"
                aria-label="ปิดหน้าต่าง"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {/* Target order & assigned vehicle summary */}
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-1.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-sm font-bold text-slate-900">
                    #{urgentCancelModalState.order.orderNumber}
                  </span>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 font-bold tabular-nums">
                    <PackageX className="w-3.5 h-3.5" />
                    คืนคลัง {urgentCancelModalState.order.totalPacks} แพค
                  </span>
                </div>
                <div className="font-semibold text-slate-800">
                  {urgentCancelModalState.order.recipientName || '-'}
                  {urgentCancelModalState.order.phone
                    ? ` · ${urgentCancelModalState.order.phone}`
                    : ''}
                </div>
                {urgentCancelModalState.order.address && (
                  <div className="text-slate-600 line-clamp-2">
                    {urgentCancelModalState.order.address}
                  </div>
                )}
                <div className="pt-1.5 mt-1 border-t border-slate-200/80 space-y-1 text-slate-700">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-semibold">
                      <Truck className="w-3.5 h-3.5 text-rose-600" />
                      แจ้งเตือนไปยัง:{' '}
                      {urgentCancelModalState.trip?.driverName ||
                        urgentCancelModalState.trip?.vehiclePlate ||
                        urgentCancelModalState.order.assignedDriver ||
                        'ยังไม่ได้ระบุคนขับ'}
                    </span>
                    {(urgentCancelModalState.trip?.tripId ||
                      urgentCancelModalState.order.assignedRoute) && (
                      <span className="text-slate-500">
                        {urgentCancelModalState.trip?.tripId ||
                          urgentCancelModalState.order.assignedRoute}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
                    <span>
                      ผู้กดส่งเคสยกเลิก:{' '}
                      <strong className="text-slate-900">
                        {currentUser?.name?.trim() ||
                          (currentUser as any)?.fullName?.trim() ||
                          currentUser?.email?.trim() ||
                          'แอดมิน'}
                      </strong>
                    </span>
                    <span className="text-slate-400">จะถูกบันทึกแนบไปกับเคสอัตโนมัติ</span>
                  </div>
                </div>
              </div>

              {/* Reason preset buttons */}
              <div className="space-y-2">
                <label className="block text-xs font-bold text-slate-700">
                  เหตุผลการยกเลิกด่วน (จะแสดงบนหน้าจอมือถือคนขับ)
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {URGENT_CANCEL_REASON_PRESETS.map((preset) => {
                    const selected =
                      urgentCancelCustomReason.trim() === '' && urgentCancelReason === preset;
                    return (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => {
                          setUrgentCancelReason(preset);
                          setUrgentCancelCustomReason('');
                        }}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                          selected
                            ? 'bg-rose-600 text-white border-rose-600'
                            : 'bg-white text-slate-700 border-slate-200 hover:border-rose-300 hover:bg-rose-50/60'
                        }`}
                      >
                        {preset}
                      </button>
                    );
                  })}
                </div>
                <input
                  type="text"
                  value={urgentCancelCustomReason}
                  onChange={(e) => setUrgentCancelCustomReason(e.target.value)}
                  placeholder="หรือพิมพ์เหตุผลเพิ่มเติม..."
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-rose-500"
                />
              </div>

              <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-[11px] text-amber-900 leading-relaxed">
                ระบบจะตรวจสอบสถานะ POD ล่าสุดก่อนบันทึก (หากคนขับส่งสำเร็จไปแล้วจะป้องกันไม่ให้ยกเลิก)
                และหน้าจอคนขับจะเด้งแจ้งเตือนพร้อมเสียงทันทีภายใน ~12 วินาที
              </div>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={isSubmittingUrgentCancel}
                onClick={() => setUrgentCancelModalState(null)}
                className="h-9 px-4 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={isSubmittingUrgentCancel}
                onClick={() => void handleConfirmUrgentCancel()}
                className="h-9 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {isSubmittingUrgentCancel ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>กำลังตรวจสอบและบันทึก...</span>
                  </>
                ) : (
                  <>
                    <BellRing className="w-4 h-4" />
                    <span>ยืนยันยกเลิกด่วนและแจ้งเตือนรถ</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================
          MODAL 7: ADD / EDIT CUSTOM DELIVERY NOTE (เพิ่ม / แก้ไขหมายเหตุเอง)
         ======================================================================== */}
      {noteEditorModalState && (
        <div
          className="fixed inset-0 z-[60] bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          onClick={() => {
            if (!isSavingCustomNote) setNoteEditorModalState(null);
          }}
        >
          <div
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-lg overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/80 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <Pencil className="w-4 h-4 text-[#1D4ED8] shrink-0" />
                  <span>เพิ่ม / แก้ไขหมายเหตุจัดส่ง</span>
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                  ออเดอร์ <span className="font-mono font-bold text-slate-800">{noteEditorModalState.order.orderNumber}</span>
                  {noteEditorModalState.order.recipientName
                    ? ` · ${noteEditorModalState.order.recipientName}`
                    : ''}
                  {` · ${noteEditorModalState.order.totalPacks} แพค`}
                </p>
              </div>
              <button
                type="button"
                disabled={isSavingCustomNote}
                onClick={() => setNoteEditorModalState(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 cursor-pointer disabled:opacity-50"
                aria-label="ปิดหน้าต่างแก้ไขหมายเหตุ"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5">
              {noteEditorModalState.order.buyerNote && (
                <div className="rounded-xl bg-amber-50/70 border border-amber-200 px-3.5 py-2.5 text-xs">
                  <div className="text-[10.5px] font-bold text-amber-900 mb-0.5">
                    หมายเหตุจากลูกค้า (ต้นฉบับ)
                  </div>
                  <div className="text-amber-950 leading-relaxed break-words">
                    {noteEditorModalState.order.buyerNote}
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="custom-delivery-note-input"
                    className="text-xs font-bold text-slate-800"
                  >
                    หมายเหตุเพิ่มเติม (แสดงในแผนจัดส่งและใบเบิกสินค้าขึ้นรถ)
                  </label>
                  {noteEditorModalState.draft.trim() && (
                    <button
                      type="button"
                      disabled={isSavingCustomNote}
                      onClick={() =>
                        setNoteEditorModalState((prev) => (prev ? { ...prev, draft: '' } : prev))
                      }
                      className="text-[11px] font-semibold text-rose-600 hover:text-rose-700 hover:underline cursor-pointer disabled:opacity-50"
                    >
                      ล้างข้อความ
                    </button>
                  )}
                </div>
                <textarea
                  id="custom-delivery-note-input"
                  rows={3}
                  autoFocus
                  value={noteEditorModalState.draft}
                  onChange={(e) => {
                    const val = e.target.value;
                    setNoteEditorModalState((prev) => (prev ? { ...prev, draft: val } : prev));
                  }}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                      e.preventDefault();
                      void handleSaveOrderCustomNote();
                    } else if (e.key === 'Escape' && !isSavingCustomNote) {
                      setNoteEditorModalState(null);
                    }
                  }}
                  placeholder="พิมพ์หมายเหตุเพิ่มเติม เช่น โทรก่อนส่ง, ส่งหลัง 14:00 น., ฝากนิติบุคคล..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-blue-100 resize-none"
                />
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-slate-500">ข้อความด่วน (คลิกเพื่อเพิ่ม)</div>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_DELIVERY_NOTE_PRESETS.map((preset) => {
                    const alreadyIncluded = noteEditorModalState.draft.includes(preset);
                    return (
                      <button
                        key={preset}
                        type="button"
                        disabled={isSavingCustomNote}
                        onClick={() => {
                          setNoteEditorModalState((prev) => {
                            if (!prev) return prev;
                            const cur = prev.draft.trim();
                            if (cur.includes(preset)) return prev;
                            return {
                              ...prev,
                              draft: cur ? `${cur}, ${preset}` : preset,
                            };
                          });
                        }}
                        className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                          alreadyIncluded
                            ? 'bg-blue-50 border-blue-300 text-[#1D4ED8]'
                            : 'bg-white border-slate-200 text-slate-700 hover:border-blue-300 hover:bg-blue-50/50'
                        }`}
                      >
                        + {preset}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2">
              <span className="text-[10.5px] text-slate-400 hidden sm:inline">
                กด Ctrl+Enter เพื่อบันทึกทันที
              </span>
              <div className="flex items-center gap-2 ml-auto">
                <button
                  type="button"
                  disabled={isSavingCustomNote}
                  onClick={() => setNoteEditorModalState(null)}
                  className="h-9 px-4 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  ยกเลิก
                </button>
                <button
                  type="button"
                  disabled={isSavingCustomNote}
                  onClick={() => void handleSaveOrderCustomNote()}
                  className="h-9 px-4 rounded-xl bg-[#1D4ED8] hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {isSavingCustomNote ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>กำลังบันทึก...</span>
                    </>
                  ) : (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>บันทึกหมายเหตุ</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* ========================================================================
          MODAL: BIGSELLER DUPLICATE ORDER NUMBERS ALERT
         ======================================================================== */}
      {duplicateUploadAlert && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setDuplicateUploadAlert(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl max-h-[85vh] flex flex-col overflow-hidden"
          >
            {/* Header */}
            <div className="px-5 py-4 bg-amber-50/90 border-b border-amber-200 flex items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-amber-100 border border-amber-300 text-amber-800 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div className="min-w-0 space-y-0.5">
                  <h3 className="text-base font-bold text-slate-900 tabular-nums">
                    ตรวจพบออเดอร์ซ้ำ {duplicateUploadAlert.duplicateOrders.length.toLocaleString()}{' '}
                    ออเดอร์
                  </h3>
                  <p className="text-xs text-amber-900 leading-relaxed">
                    หมายเลขออเดอร์เหล่านี้เคยถูกอัปโหลดลงในฐานข้อมูลแล้ว ระบบได้คัดออกและ
                    <strong> ไม่ได้อัปโหลดออเดอร์ที่ซ้ำลงฐานข้อมูล</strong>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDuplicateUploadAlert(null)}
                aria-label="ปิดหน้าต่างแจ้งเตือนออเดอร์ซ้ำ"
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-amber-100 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Summary Strip */}
            <div className="px-5 py-3 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <span>
                  ออเดอร์ซ้ำ (ไม่อัปโหลด):{' '}
                  <strong className="font-mono text-sm font-bold text-amber-700">
                    {duplicateUploadAlert.duplicateOrders.length.toLocaleString()}
                  </strong>{' '}
                  ออเดอร์
                </span>
                <span className="text-slate-300">|</span>
                <span>
                  อัปโหลดออเดอร์ใหม่สำเร็จ:{' '}
                  <strong className="font-mono text-sm font-bold text-emerald-700">
                    {duplicateUploadAlert.uploadedNewOrderCount.toLocaleString()}
                  </strong>{' '}
                  ออเดอร์
                </span>
                {duplicateUploadAlert.updatedUnmaskedCount > 0 && (
                  <>
                    <span className="text-slate-300">|</span>
                    <span>
                      ปลดที่อยู่ (***):{' '}
                      <strong className="font-mono font-bold text-[#1D4ED8]">
                        {duplicateUploadAlert.updatedUnmaskedCount.toLocaleString()}
                      </strong>
                    </span>
                  </>
                )}
              </div>
              <span className="text-[11px] font-mono text-slate-500 truncate max-w-[220px]">
                {duplicateUploadAlert.fileName}
              </span>
            </div>

            {/* Search bar when duplicate list is long */}
            {duplicateUploadAlert.duplicateOrders.length > 6 && (
              <div className="px-5 py-2.5 bg-slate-50/70 border-b border-slate-100">
                <div className="relative max-w-xs">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={duplicateAlertSearch}
                    onChange={(e) => setDuplicateAlertSearch(e.target.value)}
                    placeholder="ค้นหาเลขออเดอร์หรือชื่อผู้รับที่ซ้ำ..."
                    className="w-full h-8 pl-8 pr-3 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>
            )}

            {/* Duplicate Orders Table */}
            <div className="flex-1 overflow-auto">
              <table className="w-full min-w-[460px] text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                  <tr>
                    <th className="py-2 pl-5 pr-2 w-10">#</th>
                    <th className="py-2 px-2">หมายเลขออเดอร์</th>
                    <th className="py-2 px-2">ผู้รับ</th>
                    <th className="py-2 px-2 whitespace-nowrap">วันที่ในระบบ</th>
                    <th className="py-2 pl-2 pr-5 whitespace-nowrap">สถานะปัจจุบัน</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {duplicateUploadAlert.duplicateOrders
                    .filter((item) => {
                      const q = duplicateAlertSearch.trim().toLowerCase();
                      if (!q) return true;
                      return (
                        item.orderNumber.toLowerCase().includes(q) ||
                        item.recipientName.toLowerCase().includes(q) ||
                        item.existingPlanDate.includes(q) ||
                        item.existingRoute.toLowerCase().includes(q)
                      );
                    })
                    .map((item, idx) => (
                      <tr key={item.orderNumber} className="hover:bg-slate-50/70">
                        <td className="py-2 pl-5 pr-2 font-mono text-slate-400 tabular-nums">
                          {idx + 1}
                        </td>
                        <td className="py-2 px-2 font-mono font-bold text-slate-900 tabular-nums whitespace-nowrap">
                          {item.orderNumber}
                        </td>
                        <td className="py-2 px-2 text-slate-700 max-w-[180px] truncate">
                          {item.recipientName}
                        </td>
                        <td className="py-2 px-2 font-mono text-slate-600 tabular-nums whitespace-nowrap">
                          {item.existingPlanDate
                            ? formatThaiShortDate(item.existingPlanDate)
                            : '-'}
                        </td>
                        <td className="py-2 pl-2 pr-5 whitespace-nowrap">
                          <span className="font-semibold text-slate-700">
                            {getOnlineStatusLabelThai(item.existingStatus)}
                          </span>
                          {item.existingRoute && (
                            <span className="text-[11px] text-slate-400 ml-1.5">
                              ({item.existingRoute})
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>

            {/* Footer */}
            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end">
              <button
                type="button"
                onClick={() => setDuplicateUploadAlert(null)}
                className="h-9 px-5 rounded-xl bg-[#1D4ED8] hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
              >
                รับทราบ / ปิดหน้าต่าง
              </button>
            </div>
          </div>
        </div>
      )}
      {/* ========================================================================
          MODAL 9: ORDER DETAIL VIEWER (คลิกที่หมายเลขออเดอร์)
         ======================================================================== */}
      {resolvedDetailModalOrder && (
        <DeliveryPlanOrderDetailModal
          order={resolvedDetailModalOrder}
          matchedSalesOrder={resolvedDetailSalesOrder}
          matchedTaxInvoice={
            taxInvoiceByOrderMap.get(
              normalizeShopeeOrderNumber(resolvedDetailModalOrder.orderNumber)
            ) || null
          }
          trip={
            orderToTripMap.get(
              resolvedDetailModalOrder.orderGroupKey || resolvedDetailModalOrder.orderNumber
            ) || null
          }
          zoneName={
            resolvedDetailModalOrder.postalCode && resolvedDetailModalOrder.postalCode !== 'MASKED'
              ? getZoneForPostal(resolvedDetailModalOrder.postalCode)
              : undefined
          }
          planMode={planMode}
          planDate={detailModalState?.planDate || selectedPlanDate}
          formatThaiShortDate={formatThaiShortDate}
          resolveProductName={resolveProductName}
          onClose={() => setDetailModalState(null)}
          onEditNote={(ord) => openNoteEditorModal(ord)}
          onCopyTrackingLink={(ord) => void handleCopyOrderTrackingLink(ord)}
          canEditOrder={canEditDeliveryOrders}
          onEditSalesOrder={onEditSalesOrder}
          onSaveOnlineOrderEdit={handleSaveEditedOnlineOrder}
          onSaveBillNumber={canEditDeliveryOrders ? handleSaveDeliveryOrderBillNumber : undefined}
          onSplitSalesOrder={isSalesPlanMode ? (ord) => setSplitTargetOrder(ord) : undefined}
        />
      )}

      {/* ========================================================================
          MODAL 10: SPLIT SALES ORDER (> 550 PACKS -> 2 / 3 / N TRUCKS)
         ======================================================================== */}
      {isSalesPlanMode && splitTargetOrder && (
        <SalesSplitOrderModal
          isOpen={Boolean(splitTargetOrder)}
          order={splitTargetOrder}
          originalRows={(() => {
            const normNo = String(splitTargetOrder.orderNumber || '').trim().toUpperCase();
            const fromSheet = sheetAllRows.filter(
              (r) =>
                String(r.orderNumber || '').trim().toUpperCase() === normNo &&
                (!r.planDate || r.planDate === selectedPlanDate)
            );
            if (fromSheet.length > 0) return fromSheet;
            const fromPending = pendingRows.filter(
              (r) => String(r.orderNumber || '').trim().toUpperCase() === normNo
            );
            if (fromPending.length > 0) return fromPending;
            const fromLocal = localCarryoverRows.filter(
              (r) => String(r.orderNumber || '').trim().toUpperCase() === normNo
            );
            if (fromLocal.length > 0) return fromLocal;
            const fromVirtual = virtualSalesPlanRowsByOrderNum.get(normNo);
            if (fromVirtual && fromVirtual.length > 0) return fromVirtual;
            return sheetAllRows.filter(
              (r) => String(r.orderNumber || '').trim().toUpperCase() === normNo
            );
          })()}
          existingOrderNumbers={
            new Set([
              ...sheetAllRows.map((r) => String(r.orderNumber || '').trim().toUpperCase()),
              ...pendingRows.map((r) => String(r.orderNumber || '').trim().toUpperCase()),
              ...localCarryoverRows.map((r) => String(r.orderNumber || '').trim().toUpperCase()),
            ])
          }
          planDate={selectedPlanDate}
          isSaving={isSplittingOrder}
          onClose={() => {
            if (!isSplittingOrder) setSplitTargetOrder(null);
          }}
          onConfirmSplit={handleConfirmSplitSalesOrder}
        />
      )}

      {/* ========================================================================
          MODAL 11: PRINT SALES DELIVERY PLAN PICK LIST (MULTI-ROUND 1-4 + HAWAII HIGHLIGHT)
         ======================================================================== */}
      {isSalesPlanMode && isSalesPickListModalOpen && (
        <SalesPickListPrintModal
          isOpen={isSalesPickListModalOpen}
          planDateLabel={formatThaiShortDate(selectedPlanDate)}
          roundSlotGroups={salesRoundSlotGroups}
          fleetVehicles={fleetVehicles}
          products={products}
          preparerName={currentUser?.name}
          onClose={() => setIsSalesPickListModalOpen(false)}
          onShowToast={onShowToast}
        />
      )}
    </div>
  );
};
