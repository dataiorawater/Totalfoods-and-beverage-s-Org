import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { logAuditEvent } from '../services/auditLogger';
import {
  AlertTriangle,
  Calendar,
  Camera,
  CheckCircle2,
  ClipboardList,
  Eye,
  FileText,
  History,
  Loader2,
  Lock,
  Plus,
  Printer,
  RefreshCw,
  Save,
  Search,
  Trash2,
  Truck,
  UserCheck,
  Wallet,
  X,
} from 'lucide-react';
import {
  DriverDailyDeliveryRow,
  DriverDailyExpenseLogRecord,
  DriverDeliveryRowJobType,
  FleetVehicle,
  OnlineDeliveryPodRecord,
  Order,
  OrderDeliveryStop,
  Product,
  RoleDefinition,
  SheetsConfig,
  StaffUser,
} from '../types';
import {
  deleteDriverDailyExpenseLogFromSheet,
  fetchDriverDailyExpenseLogsFromSheet,
  fetchAllDeliveryPlansFromSheet,
  fetchOnlineDeliveryPodsFromSheet,
  loadLocalDriverDailyExpenseLogs,
  loadLocalOnlineDeliveryPods,
  mergeDriverDailyExpenseLogs,
  mergeOnlineDeliveryPods,
  resolveDomainSpreadsheetId,
  saveDriverDailyExpenseLogToSheet,
  saveLocalDriverDailyExpenseLogs,
  saveLocalOnlineDeliveryPods,
} from '../services/googleSheets';
import {
  buildDriverDailyExpensePrintHtml,
  printDriverDailyExpenseForm,
} from '../services/driverDailyExpensePrint';
import { getDriveImageDisplayUrl } from '../services/googleDrive';
import { hasPermission } from '../services/permissions';
import {
  applyDeliveryPlanRealtimeDelta,
  applyPodRealtimeDelta,
  isSupabaseOnlineOpsPrimaryActive,
  subscribeOnlineOpsRealtime,
} from '../services/onlineOpsSupabaseService';
import {
  OnlineGroupedOrder,
  OnlineOrderRawRow,
  SALES_PREORDER_PLATFORM,
  groupOnlineOrdersByPostalCode,
  isSalesMotocycleOrderNumber,
  isSalesPreorderPlatform,
  isSalesPreorderRow,
  isSavedTruckPlanRow,
  loadSkuPackRules,
  parseSalesSlotTripId,
} from '../utils/onlineOrderCsv';
import {
  DriverProductSkuLookupIndex,
  buildDriverProductSkuLookup,
  resolveDriverProductDisplayInfo,
} from '../utils/driverProductMatch';
import { getTodayBangkokIso, normalizeMatchToken } from '../utils/commonHelpers';
import {
  extractMileageMetaFromExpenseLog,
  isDriverExpenseLogSubmitted,
} from '../utils/driverMileageUtils';

interface DriverExpenseViewProps {
  currentUser: StaffUser;
  roleList: RoleDefinition[];
  fleetVehicles: FleetVehicle[];
  staffList: StaffUser[];
  orders?: Order[];
  products?: Product[];
  sheetsConfig: SheetsConfig;
  sheetsConnected: boolean;
  onShowToast?: (type: 'success' | 'error' | 'info', title: string, message?: string) => void;
}

const MAX_DELIVERY_ROWS = 7;

function formatThaiShortDate(isoDate?: string): string {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate || '-';
  const [y, m, d] = isoDate.split('-').map(Number);
  const months = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  return `${d} ${months[(m - 1) % 12]} ${y + 543}`;
}

function slugifyLogKey(raw: string): string {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9ก-๙_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'driver';
}

function buildLogId(logDate: string, driverKey: string): string {
  return `DDL-${logDate}-${slugifyLogKey(driverKey)}`;
}

function inferDeliveryRowJobType(row?: Partial<DriverDailyDeliveryRow>): DriverDeliveryRowJobType {
  if (row?.jobType === 'sales_preorder' || row?.jobType === 'online') {
    return row.jobType;
  }
  const routeLower = String(row?.customerRoute || '').trim().toLowerCase();
  if (
    routeLower.includes('pre-order') ||
    routeLower.includes('preorder') ||
    routeLower.includes('พรีออเดอร์') ||
    routeLower.includes('เซลล์') ||
    routeLower.includes('sales')
  ) {
    return 'sales_preorder';
  }
  return 'online';
}

function createEmptyDeliveryRow(
  rowNo: number,
  jobType: DriverDeliveryRowJobType = 'online'
): DriverDailyDeliveryRow {
  return {
    rowNo,
    startMileage: '',
    endMileage: '',
    docNo: '',
    customerRoute: '',
    qty350ml: 0,
    qty600ml: 0,
    qty1500ml: 0,
    jobType,
  };
}

function parseNumericInput(raw: string): number {
  const cleaned = String(raw || '').replace(/,/g, '').trim();
  if (!cleaned) return 0;
  const n = Number(cleaned);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

const NO_HELPER_LABEL_SET = new Set(['-', 'ไม่มี', 'ไม่มีเด็กรถ', 'ไม่มีเด็กติดรถ']);

function normalizeStoredHelperName(raw?: string | null): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed || NO_HELPER_LABEL_SET.has(trimmed)) return '';
  return trimmed;
}

function isHelperRoleOrPositionText(raw?: string | null): boolean {
  const text = String(raw || '').trim().toLowerCase();
  if (!text) return false;
  return (
    text.includes('เด็กติดรถ') ||
    text.includes('เด็กรถ') ||
    text.includes('ติดรถ') ||
    text.includes('helper') ||
    text.includes('ผู้ช่วยคนขับ') ||
    text.includes('ผู้ช่วยส่ง')
  );
}

function normalizeIsoDateFlexible(raw?: string | null): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  // Full ISO timestamp -> convert to Asia/Bangkok calendar date
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
    const dt = new Date(s);
    if (!Number.isNaN(dt.getTime())) {
      const bkk = new Date(dt.getTime() + 7 * 60 * 60 * 1000);
      const y = bkk.getUTCFullYear();
      const m = String(bkk.getUTCMonth() + 1).padStart(2, '0');
      const d = String(bkk.getUTCDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
  }
  const isoMatch = s.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);
  if (isoMatch) {
    let y = parseInt(isoMatch[1], 10);
    if (y > 2400) y -= 543;
    const m = String(parseInt(isoMatch[2], 10)).padStart(2, '0');
    const d = String(parseInt(isoMatch[3], 10)).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const dmyMatch = s.match(/\b(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})\b/);
  if (dmyMatch) {
    const d = String(parseInt(dmyMatch[1], 10)).padStart(2, '0');
    const m = String(parseInt(dmyMatch[2], 10)).padStart(2, '0');
    let y = parseInt(dmyMatch[3], 10);
    if (y > 2400) y -= 543;
    return `${y}-${m}-${d}`;
  }
  return '';
}

function getPodRelevantDates(pod: OnlineDeliveryPodRecord): {
  planDateIso: string;
  deliveredDateIso: string;
} {
  return {
    planDateIso: normalizeIsoDateFlexible(pod.planDate),
    deliveredDateIso:
      normalizeIsoDateFlexible(pod.deliveredAt) ||
      normalizeIsoDateFlexible(pod.deliveredDateDisplay),
  };
}

function stripSalesSplitOrStopSuffix(orderNumberUpper: string): string {
  return orderNumberUpper
    .replace(/-D\d+(?:-\d+)?$/i, '')
    .replace(/-\d+$/i, '')
    .trim();
}

function classifyWaterSizeForItem(
  sku: string | undefined,
  productName: string | undefined,
  packs: number,
  productLookup?: DriverProductSkuLookupIndex
): { qty350ml: number; qty600ml: number; qty1500ml: number } {
  const safePacks = Math.max(0, Math.round(Number(packs) || 0));
  if (safePacks <= 0) return { qty350ml: 0, qty600ml: 0, qty1500ml: 0 };

  const skuUpper = String(sku || '').trim().toUpperCase();
  const resolvedName = productLookup
    ? resolveDriverProductDisplayInfo(sku, productName, productLookup).displayName
    : String(productName || '').trim();
  const nameLower = `${resolvedName} ${String(productName || '')}`.trim().toLowerCase();

  if (
    skuUpper.startsWith('IORA013') ||
    nameLower.includes('คละ 3') ||
    nameLower.includes('3 ไซส์') ||
    nameLower.includes('คละขนาด')
  ) {
    const third = Math.floor(safePacks / 3);
    const rem = safePacks - third * 3;
    return {
      qty350ml: third,
      qty600ml: third + rem,
      qty1500ml: third,
    };
  }
  if (skuUpper.startsWith('IORA001') || nameLower.includes('350')) {
    return { qty350ml: safePacks, qty600ml: 0, qty1500ml: 0 };
  }
  if (
    skuUpper.startsWith('IORA009') ||
    nameLower.includes('1500') ||
    nameLower.includes('1,500') ||
    nameLower.includes('1.5')
  ) {
    return { qty350ml: 0, qty600ml: 0, qty1500ml: safePacks };
  }
  if (skuUpper.startsWith('IORA005') || nameLower.includes('600')) {
    return { qty350ml: 0, qty600ml: safePacks, qty1500ml: 0 };
  }
  return { qty350ml: 0, qty600ml: safePacks, qty1500ml: 0 };
}

function computeOrderWaterBreakdown(
  order: OnlineGroupedOrder,
  productLookup?: DriverProductSkuLookupIndex,
  isSalesPreOrder = false
): {
  qty350ml: number;
  qty600ml: number;
  qty1500ml: number;
} {
  let qty350ml = 0;
  let qty600ml = 0;
  let qty1500ml = 0;

  for (const it of order.items) {
    const effectivePacks =
      it.totalPacks > 0
        ? it.totalPacks
        : isSalesPreOrder && Number(it.quantity || 0) > 0
          ? Number(it.quantity || 0)
          : 0;
    if ((!isSalesPreOrder && it.isNonWater) || effectivePacks <= 0) continue;
    const part = classifyWaterSizeForItem(it.sku, it.productName, effectivePacks, productLookup);
    qty350ml += part.qty350ml;
    qty600ml += part.qty600ml;
    qty1500ml += part.qty1500ml;
  }

  if (qty350ml + qty600ml + qty1500ml === 0) {
    const fallbackPacks = Math.max(0, Math.round(Number(order.totalPacks || 0) || (isSalesPreOrder ? Number(order.totalQuantity || 0) : 0)));
    if (fallbackPacks > 0) {
      qty600ml += fallbackPacks;
    }
  }

  return { qty350ml, qty600ml, qty1500ml };
}

function computeSalesItemsWaterBreakdown(
  items: Array<{ productId?: string; name?: string; quantity?: number }> = [],
  freebies: Array<{ productId?: string; name?: string; quantity?: number }> = [],
  products: Product[] = [],
  productLookup?: DriverProductSkuLookupIndex
): { qty350ml: number; qty600ml: number; qty1500ml: number } {
  let qty350ml = 0;
  let qty600ml = 0;
  let qty1500ml = 0;

  const productById = new Map<string, Product>();
  for (const p of products) {
    if (p.id) productById.set(p.id, p);
  }

  for (const entry of [...(items || []), ...(freebies || [])]) {
    const qty = Math.max(0, Math.round(Number(entry?.quantity || 0)));
    if (qty <= 0) continue;
    const matchedProd = entry.productId ? productById.get(entry.productId) : undefined;
    const part = classifyWaterSizeForItem(
      matchedProd?.sku,
      entry.name || matchedProd?.name,
      qty,
      productLookup
    );
    qty350ml += part.qty350ml;
    qty600ml += part.qty600ml;
    qty1500ml += part.qty1500ml;
  }

  return { qty350ml, qty600ml, qty1500ml };
}

function computePodWaterBreakdownFallback(
  pod: OnlineDeliveryPodRecord,
  allPlanRows: OnlineOrderRawRow[],
  orders: Order[],
  products: Product[],
  productLookup: DriverProductSkuLookupIndex
): { qty350ml: number; qty600ml: number; qty1500ml: number } {
  const direct350 = Math.max(0, Math.round(Number(pod.qty350ml || 0)));
  const direct600 = Math.max(0, Math.round(Number(pod.qty600ml || 0)));
  const direct1500 = Math.max(0, Math.round(Number(pod.qty1500ml || 0)));
  if (direct350 + direct600 + direct1500 > 0) {
    return { qty350ml: direct350, qty600ml: direct600, qty1500ml: direct1500 };
  }

  const orderKey = String(pod.orderNumber || '').trim().toUpperCase();
  if (orderKey) {
    // 1. Try matching raw plan rows across all dates
    const matchedPlanRows = allPlanRows.filter(
      (r) => String(r.orderNumber || '').trim().toUpperCase() === orderKey
    );
    if (matchedPlanRows.length > 0) {
      const { groupedOrders } = groupOnlineOrdersByPostalCode(matchedPlanRows, {
        skuRules: loadSkuPackRules(),
      });
      if (groupedOrders.length > 0) {
        const isPreOrder =
          isSalesPreorderPlatform(pod.platform) ||
          groupedOrders.some((o) => isSalesPreorderRow(o));
        const breakdown = computeOrderWaterBreakdown(groupedOrders[0], productLookup, isPreOrder);
        if (breakdown.qty350ml + breakdown.qty600ml + breakdown.qty1500ml > 0) {
          return breakdown;
        }
      }
    }

    // 2. Try matching direct Sales Order (single-drop or multi-drop stop)
    const stopMatch = orderKey.match(/^(.+)-D(\d+)(?:-\d+)?$/i);
    const parentKey = stopMatch ? stopMatch[1].trim() : stripSalesSplitOrStopSuffix(orderKey);
    const targetStopNum = stopMatch ? parseInt(stopMatch[2], 10) : null;
    const matchedOrder = orders.find((o) => {
      const oKey = String(o.orderNumber || '').trim().toUpperCase();
      return oKey === orderKey || (parentKey && oKey === parentKey);
    });
    if (matchedOrder) {
      if (targetStopNum !== null && Array.isArray(matchedOrder.deliveryStops)) {
        const stop = matchedOrder.deliveryStops.find((s) => s.stopNumber === targetStopNum);
        if (stop) {
          const breakdown = computeSalesItemsWaterBreakdown(
            stop.items,
            stop.freebies,
            products,
            productLookup
          );
          if (breakdown.qty350ml + breakdown.qty600ml + breakdown.qty1500ml > 0) {
            return breakdown;
          }
        }
      }
      const breakdown = computeSalesItemsWaterBreakdown(
        matchedOrder.items,
        matchedOrder.freebies,
        products,
        productLookup
      );
      if (breakdown.qty350ml + breakdown.qty600ml + breakdown.qty1500ml > 0) {
        return breakdown;
      }
    }
  }

  // 3. Final fallback: preserve pod.totalPacks so total packs never silently drop to 0
  const fallbackTotal = Math.max(0, Math.round(Number(pod.totalPacks || 0)));
  if (fallbackTotal > 0) {
    return classifyWaterSizeForItem(pod.skuSummary, pod.itemsSummary, fallbackTotal, productLookup);
  }
  return { qty350ml: 0, qty600ml: 0, qty1500ml: 0 };
}

interface DriverOptionItem {
  key: string;
  driverName: string;
  driverUsername: string;
  vehiclePlate: string;
  matchTokens: string[];
}

interface ExpenseFormState {
  logId: string;
  logDate: string;
  vehiclePlate: string;
  driverName: string;
  driverUsername: string;
  helperName: string;
  deliveryRows: DriverDailyDeliveryRow[];
  cashAdvance: string;
  fuelCost: string;
  fuelMileage: string;
  tollFee: string;
  parkingFee: string;
  allowanceFee: string;
  extraAdvance: string;
  otherExpense: string;
}

export const DriverExpenseView: React.FC<DriverExpenseViewProps> = ({
  currentUser,
  roleList,
  fleetVehicles,
  staffList,
  orders = [],
  products = [],
  sheetsConfig,
  sheetsConnected,
  onShowToast,
}) => {
  const productSkuLookup = useMemo(() => buildDriverProductSkuLookup(products), [products]);

  const canViewAllDrivers = useMemo(
    () => hasPermission(currentUser, 'driver_jobs:view_all', roleList),
    [currentUser, roleList]
  );

  const onlineOpsSpreadsheetId = useMemo(
    () => resolveDomainSpreadsheetId(sheetsConfig, 'onlineOps'),
    [sheetsConfig]
  );

  const [activeSubTab, setActiveSubTab] = useState<'form' | 'history'>('form');
  // Strictly locked to today's date (Bangkok timezone) — non-editable per requirement
  const selectedDate = getTodayBangkokIso();
  const [allPlanRows, setAllPlanRows] = useState<OnlineOrderRawRow[]>([]);
  const [podRecords, setPodRecords] = useState<OnlineDeliveryPodRecord[]>(() =>
    loadLocalOnlineDeliveryPods()
  );
  const [savedLogs, setSavedLogs] = useState<DriverDailyExpenseLogRecord[]>(() =>
    loadLocalDriverDailyExpenseLogs()
  );
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [deletingLogId, setDeletingLogId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // History filters
  const [historySearch, setHistorySearch] = useState<string>('');
  const [historyDriverFilter, setHistoryDriverFilter] = useState<string>('__all__');
  const [historyDateFilter, setHistoryDateFilter] = useState<string>('');

  // Print preview modal & odometer photo lightbox
  const [previewRecord, setPreviewRecord] = useState<DriverDailyExpenseLogRecord | null>(null);
  const [odometerLightbox, setOdometerLightbox] = useState<{ url: string; label: string } | null>(
    null
  );

  const resolveOdometerPhotoSrc = useCallback((raw?: string): string => {
    const clean = String(raw || '').trim();
    if (!clean) return '';
    if (clean.startsWith('data:')) return clean;
    return getDriveImageDisplayUrl(clean, 800) || clean;
  }, []);

  // Build driver options list (always includes currentUser + matched fleet vehicles + drivers from plan/logs)
  const driverOptions = useMemo<DriverOptionItem[]>(() => {
    const byKey = new Map<string, DriverOptionItem>();

    const registerDriver = (params: {
      driverName: string;
      driverUsername?: string;
      vehiclePlate?: string;
    }) => {
      const name = String(params.driverName || '').trim();
      const username = String(params.driverUsername || '').trim();
      const plate = String(params.vehiclePlate || '').trim();
      if (!name && !username) return;

      const nameTok = normalizeMatchToken(name);
      const userTok = normalizeMatchToken(username);

      // Find existing entry if same driver/username
      let existingKey: string | null = null;
      for (const [k, item] of byKey.entries()) {
        if (
          (userTok && normalizeMatchToken(item.driverUsername) === userTok) ||
          (nameTok && normalizeMatchToken(item.driverName) === nameTok)
        ) {
          existingKey = k;
          break;
        }
      }

      if (existingKey) {
        const cur = byKey.get(existingKey)!;
        const tokens = new Set(cur.matchTokens);
        if (nameTok) tokens.add(nameTok);
        if (userTok) tokens.add(userTok);
        if (plate) tokens.add(normalizeMatchToken(plate));
        byKey.set(existingKey, {
          ...cur,
          driverName: cur.driverName || name,
          driverUsername: cur.driverUsername || username,
          vehiclePlate: cur.vehiclePlate || plate,
          matchTokens: Array.from(tokens).filter(Boolean),
        });
        return;
      }

      // Try to enrich plate from fleetVehicles
      let resolvedPlate = plate;
      const tokens = new Set<string>();
      if (nameTok) tokens.add(nameTok);
      if (userTok) tokens.add(userTok);
      if (plate) tokens.add(normalizeMatchToken(plate));

      for (const v of fleetVehicles) {
        const vDrv = normalizeMatchToken(v.driverName);
        if (!vDrv) continue;
        if (
          (nameTok && (vDrv === nameTok || vDrv.includes(nameTok) || nameTok.includes(vDrv))) ||
          (userTok && (vDrv === userTok || vDrv.includes(userTok)))
        ) {
          if (!resolvedPlate && v.plateNumber) resolvedPlate = v.plateNumber.trim();
          if (v.plateNumber) tokens.add(normalizeMatchToken(v.plateNumber));
          tokens.add(vDrv);
        }
      }

      const key = username || name;
      byKey.set(key, {
        key,
        driverName: name || username,
        driverUsername: username || name,
        vehiclePlate: resolvedPlate,
        matchTokens: Array.from(tokens).filter(Boolean),
      });
    };

    // 1. Current user first
    registerDriver({
      driverName: currentUser.name || currentUser.fullName || currentUser.username,
      driverUsername: currentUser.username,
    });

    // 2. Fleet vehicles with driverName
    for (const v of fleetVehicles) {
      if (!v.driverName?.trim()) continue;
      const matchedStaff = staffList.find((s) => {
        const sName = normalizeMatchToken(s.name || s.fullName);
        const vName = normalizeMatchToken(v.driverName);
        return sName && (sName === vName || sName.includes(vName) || vName.includes(sName));
      });
      registerDriver({
        driverName: matchedStaff?.name || v.driverName.trim(),
        driverUsername: matchedStaff?.username || '',
        vehiclePlate: v.plateNumber,
      });
    }

    // 3. Drivers present in saved truck plans & saved expense logs
    for (const r of allPlanRows) {
      if (!isSavedTruckPlanRow(r)) continue;
      const drv = String(r.assignedDriver || '').trim();
      if (drv) registerDriver({ driverName: drv });
    }
    for (const l of savedLogs) {
      if (l.driverName || l.driverUsername) {
        registerDriver({
          driverName: l.driverName,
          driverUsername: l.driverUsername,
          vehiclePlate: l.vehiclePlate,
        });
      }
    }

    return Array.from(byKey.values()).sort((a, b) => a.driverName.localeCompare(b.driverName, 'th'));
  }, [currentUser, fleetVehicles, staffList, allPlanRows, savedLogs]);

  const currentUserDriverKey = useMemo(() => {
    const userTok = normalizeMatchToken(currentUser.username);
    const nameTok = normalizeMatchToken(currentUser.name || currentUser.fullName);
    const hit = driverOptions.find(
      (d) =>
        (userTok && normalizeMatchToken(d.driverUsername) === userTok) ||
        (nameTok && normalizeMatchToken(d.driverName) === nameTok)
    );
    return hit?.key || currentUser.username || currentUser.name;
  }, [currentUser, driverOptions]);

  // Strictly locked to the logged-in user who prepares the document
  const lockedDriverName = useMemo(
    () => String(currentUser.name || currentUser.fullName || currentUser.username || '').trim(),
    [currentUser.name, currentUser.fullName, currentUser.username]
  );
  const lockedDriverUsername = useMemo(
    () => String(currentUser.username || '').trim(),
    [currentUser.username]
  );

  const activeDriver = useMemo<DriverOptionItem>(() => {
    const matched = driverOptions.find((d) => d.key === currentUserDriverKey);
    const tokens = new Set<string>(matched?.matchTokens || []);
    const primaryNameTok = normalizeMatchToken(currentUser.name);
    const fullNameTok = normalizeMatchToken(currentUser.fullName);
    const usernameTok = normalizeMatchToken(currentUser.username);
    if (lockedDriverName) tokens.add(normalizeMatchToken(lockedDriverName));
    if (primaryNameTok) tokens.add(primaryNameTok);
    if (fullNameTok) tokens.add(fullNameTok);
    if (lockedDriverUsername) tokens.add(normalizeMatchToken(lockedDriverUsername));
    if (usernameTok) tokens.add(usernameTok);
    if (matched?.vehiclePlate) tokens.add(normalizeMatchToken(matched.vehiclePlate));

    let resolvedPlate = matched?.vehiclePlate || '';
    for (const v of fleetVehicles) {
      const vDrv = normalizeMatchToken(v.driverName);
      if (!vDrv) continue;
      const matchesUser =
        (primaryNameTok && (vDrv === primaryNameTok || vDrv.includes(primaryNameTok) || primaryNameTok.includes(vDrv))) ||
        (fullNameTok && (vDrv === fullNameTok || vDrv.includes(fullNameTok) || fullNameTok.includes(vDrv))) ||
        (usernameTok && (vDrv === usernameTok || vDrv.includes(usernameTok)));
      if (matchesUser) {
        if (!resolvedPlate && v.plateNumber) resolvedPlate = v.plateNumber.trim();
        if (v.plateNumber) tokens.add(normalizeMatchToken(v.plateNumber));
        tokens.add(vDrv);
      }
    }

    return {
      key: currentUserDriverKey,
      driverName: lockedDriverName,
      driverUsername: lockedDriverUsername,
      vehiclePlate: resolvedPlate,
      matchTokens: Array.from(tokens).filter(Boolean),
    };
  }, [
    driverOptions,
    currentUserDriverKey,
    lockedDriverName,
    lockedDriverUsername,
    currentUser.name,
    currentUser.fullName,
    currentUser.username,
    fleetVehicles,
  ]);

  const matchesDriverToken = useCallback(
    (candidateRaw?: string | null, driverItem: DriverOptionItem = activeDriver): boolean => {
      const candidate = normalizeMatchToken(candidateRaw);
      if (!candidate) return false;
      for (const tok of driverItem.matchTokens) {
        if (!tok) continue;
        if (candidate === tok) return true;
        if (tok.length >= 3 && candidate.length >= 3 && (candidate.includes(tok) || tok.includes(candidate))) {
          return true;
        }
      }
      return false;
    },
    [activeDriver]
  );

  // Fetch OnlineDeliveryPlan + OnlineDeliveryPOD + DriverDailyExpenseLog from Total_DB_Online
  const loadData = useCallback(
    async (silent = false) => {
      const useSupabase = await isSupabaseOnlineOpsPrimaryActive();
      if (!onlineOpsSpreadsheetId && !useSupabase) {
        setLoadError('ยังไม่ได้เชื่อมต่อฐานข้อมูลจัดส่งออนไลน์ (Total_DB_Online)');
        return;
      }
      if (!silent) setIsLoading(true);
      setLoadError(null);
      try {
        const [planRows, remotePods, remoteLogs] = await Promise.all([
          fetchAllDeliveryPlansFromSheet(onlineOpsSpreadsheetId).catch(() => []),
          fetchOnlineDeliveryPodsFromSheet(onlineOpsSpreadsheetId, { throwOnError: true }).catch(
            () => null
          ),
          fetchDriverDailyExpenseLogsFromSheet(onlineOpsSpreadsheetId, { throwOnError: true }).catch(
            () => null
          ),
        ]);

        setAllPlanRows(planRows);

        const mergedPods = mergeOnlineDeliveryPods(
          remotePods ?? [],
          loadLocalOnlineDeliveryPods(),
          { remoteAuthoritative: remotePods !== null }
        );
        setPodRecords(mergedPods);
        saveLocalOnlineDeliveryPods(mergedPods);

        const mergedLogs = mergeDriverDailyExpenseLogs(
          remoteLogs ?? [],
          loadLocalDriverDailyExpenseLogs(),
          { remoteAuthoritative: remoteLogs !== null }
        );
        setSavedLogs(mergedLogs);
        saveLocalDriverDailyExpenseLogs(mergedLogs);
      } catch (err: any) {
        setLoadError(err?.message || 'โหลดข้อมูลค่าใช้จ่ายพนักงานขับรถไม่สำเร็จ');
      } finally {
        if (!silent) setIsLoading(false);
      }
    },
    [onlineOpsSpreadsheetId]
  );

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  // Realtime cross-device delta updates from Supabase (expense logs, POD, delivery plans) — zero full-table refetch!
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
          setPodRecords((prev) => {
            const next = applyPodRealtimeDelta(prev, type, record, deletedId);
            saveLocalOnlineDeliveryPods(next);
            return next;
          });
        },
        onDriverExpenseLogEvent: (type, record, deletedId) => {
          if (!active) return;
          if (type === 'DELETE' && deletedId) {
            setSavedLogs((prev) => {
              const next = prev.filter((item) => item.logId !== deletedId);
              saveLocalDriverDailyExpenseLogs(next);
              return next;
            });
          } else if (record) {
            setSavedLogs((prev) => {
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

  // Compute auto-populated delivery rows (assigned routes + ACTUAL delivered 350/600/1500 ml packs)
  // for the currently selected date + active driver (covers Online, SalesDeliveryPlan Pre-Order, PODs, and direct Sales Orders)
  const autoDeliveryStats = useMemo(() => {
    const skuRules = loadSkuPackRules();

    const matchesPodToActiveDriver = (pod?: OnlineDeliveryPodRecord | null): boolean => {
      if (!pod) return false;
      if (currentUser.id && pod.driverId && pod.driverId === currentUser.id) return true;
      return (
        matchesDriverToken(pod.driverUsername, activeDriver) ||
        matchesDriverToken(pod.driverName, activeDriver) ||
        matchesDriverToken(pod.vehiclePlate, activeDriver)
      );
    };

    // 1. Filter POD records relevant to selectedDate (either planned for today OR actually delivered today)
    const podsForDate = podRecords.filter((p) => {
      const { planDateIso, deliveredDateIso } = getPodRelevantDates(p);
      if (planDateIso === selectedDate) return true;
      if (p.status === 'completed' && deliveredDateIso === selectedDate) return true;
      return false;
    });

    // Prefer completed POD over deferred/cancelled, and latest timestamp over older
    const podByOrderKey = new Map<string, OnlineDeliveryPodRecord>();
    for (const p of podsForDate) {
      const k = String(p.orderNumber || '').trim().toUpperCase();
      if (!k) continue;
      const prev = podByOrderKey.get(k);
      if (!prev) {
        podByOrderKey.set(k, p);
      } else {
        const prevCompleted = prev.status === 'completed';
        const nextCompleted = p.status === 'completed';
        if (nextCompleted && !prevCompleted) {
          podByOrderKey.set(k, p);
        } else if (nextCompleted === prevCompleted) {
          const prevTs = String(prev.deliveredAt || prev.updatedAt || '');
          const nextTs = String(p.deliveredAt || p.updatedAt || '');
          if (nextTs > prevTs) {
            podByOrderKey.set(k, p);
          }
        }
      }
    }

    // 2. Index direct Sales Orders (single-drop + multi-drop stops) so we can verify completion status & fallback packs
    const salesOrderCompletionByKey = new Map<
      string,
      { completed: boolean; order: Order; stop?: OrderDeliveryStop }
    >();
    for (const salesOrd of orders) {
      const ordNumUpper = String(salesOrd.orderNumber || '').trim().toUpperCase();
      if (!ordNumUpper) continue;
      salesOrderCompletionByKey.set(ordNumUpper, {
        completed: salesOrd.status === 'completed',
        order: salesOrd,
      });
      if (Array.isArray(salesOrd.deliveryStops)) {
        for (const stop of salesOrd.deliveryStops) {
          const stopKey = String(
            stop.stopOrderNumber || `${ordNumUpper}-D${stop.stopNumber || 1}`
          )
            .trim()
            .toUpperCase();
          if (stopKey) {
            salesOrderCompletionByKey.set(stopKey, {
              completed: stop.status === 'completed' || salesOrd.status === 'completed',
              order: salesOrd,
              stop,
            });
          }
        }
      }
    }

    // 3. Filter plan rows for selectedDate + activeDriver (covers OnlineDeliveryPlan + SalesDeliveryPlan)
    const savedDateRows = allPlanRows.filter((r) => {
      const orderKey = String(r.orderNumber || '').trim().toUpperCase();
      const matchedPod = orderKey ? podByOrderKey.get(orderKey) : undefined;
      const planDateIso = normalizeIsoDateFlexible(r.planDate);
      const deliveredTodayViaPod = Boolean(
        matchedPod &&
          matchedPod.status === 'completed' &&
          getPodRelevantDates(matchedPod).deliveredDateIso === selectedDate
      );
      if (planDateIso !== selectedDate && !deliveredTodayViaPod) return false;

      const driverMatched =
        matchesDriverToken(r.assignedDriver, activeDriver) ||
        matchesPodToActiveDriver(matchedPod);
      if (!driverMatched) return false;

      // Allow standard dispatched truck rows, plus completed SalesDeliveryPlan / POD-completed rows even if assignedRoute was blank
      if (isSavedTruckPlanRow(r)) return true;
      if (r.deliveryStatus === 'completed' || matchedPod?.status === 'completed') return true;
      return false;
    });

    const { groupedOrders } = groupOnlineOrdersByPostalCode(savedDateRows, {
      planDateIso: selectedDate,
      skuRules,
    });

    // Aggregate per route / Pre-Order trip
    const routeBuckets = new Map<
      string,
      {
        routeLabel: string;
        storeNames: string[];
        billNumbers: string[];
        jobType: DriverDeliveryRowJobType;
        qty350ml: number;
        qty600ml: number;
        qty1500ml: number;
        completedCount: number;
        totalPlannedCount: number;
      }
    >();

    const pickStoreName = (...candidates: Array<string | undefined | null>): string => {
      const cleaned = candidates.map((c) => String(c || '').trim()).filter(Boolean);
      const meaningful = cleaned.find((c) => c !== 'ลูกค้า' && c !== '-');
      return meaningful || cleaned[0] || '';
    };

    const resolveBillNumber = (
      orderKey: string,
      directBill?: string | null,
      salesMatch?: { order: Order; stop?: OrderDeliveryStop }
    ): string => {
      const fromSales = String(salesMatch?.order?.billNumber || '').trim();
      if (fromSales) return fromSales;
      const fromDirect = String(directBill || '').trim();
      if (fromDirect) return fromDirect;
      if (orderKey) {
        const parentKey = stripSalesSplitOrStopSuffix(orderKey);
        const matchedPlan = allPlanRows.find((r) => {
          if (!String(r.billNumber || '').trim()) return false;
          const rKey = String(r.orderNumber || '').trim().toUpperCase();
          return rKey === orderKey || (parentKey && stripSalesSplitOrStopSuffix(rKey) === parentKey);
        });
        if (matchedPlan?.billNumber) return String(matchedPlan.billNumber).trim();
      }
      return '';
    };

    const appendUniqueText = (list: string[], value?: string | null) => {
      const v = String(value || '').trim();
      if (v && !list.includes(v)) list.push(v);
    };

    const getOrCreateBucket = (
      jobType: DriverDeliveryRowJobType,
      bucketId: string,
      routeLabel: string
    ) => {
      const bucketKey = `${jobType}::${bucketId}`;
      let bucket = routeBuckets.get(bucketKey);
      if (!bucket) {
        bucket = {
          routeLabel,
          storeNames: [],
          billNumbers: [],
          jobType,
          qty350ml: 0,
          qty600ml: 0,
          qty1500ml: 0,
          completedCount: 0,
          totalPlannedCount: 0,
        };
        routeBuckets.set(bucketKey, bucket);
      }
      return bucket;
    };

    let resolvedPlateFromData = activeDriver.vehiclePlate || '';
    const seenOrderNumbers = new Set<string>();
    const seenParentSalesOrders = new Set<string>();

    for (const ord of groupedOrders) {
      const orderKey = String(ord.orderNumber || '').trim().toUpperCase();
      if (orderKey) {
        seenOrderNumbers.add(orderKey);
        const parentKey = stripSalesSplitOrStopSuffix(orderKey);
        if (parentKey) seenParentSalesOrders.add(parentKey);
      }

      const pod = podByOrderKey.get(orderKey);
      if (!resolvedPlateFromData && pod?.vehiclePlate) {
        resolvedPlateFromData = pod.vehiclePlate.trim();
      }

      const routeRaw = String(ord.assignedRoute || pod?.assignedRoute || '').trim();
      const salesSlot = parseSalesSlotTripId(routeRaw);
      const isSalesPreOrder =
        isSalesPreorderRow(ord) ||
        isSalesPreorderPlatform(pod?.platform) ||
        salesSlot.roundName !== null;

      const salesCompletion =
        salesOrderCompletionByKey.get(orderKey) ||
        salesOrderCompletionByKey.get(stripSalesSplitOrStopSuffix(orderKey));

      const jobType: DriverDeliveryRowJobType = isSalesPreOrder ? 'sales_preorder' : 'online';
      const storeName = isSalesPreOrder
        ? pickStoreName(
            salesCompletion?.stop?.recipientName,
            salesCompletion?.order?.customerName,
            ord.recipientName,
            pod?.recipientName
          )
        : '';
      const billNo = isSalesPreOrder
        ? resolveBillNumber(orderKey, ord.billNumber, salesCompletion)
        : '';

      const routeLabel = isSalesPreOrder
        ? storeName ||
          (salesSlot.roundName
            ? `เซลล์ Pre-Order (${salesSlot.roundName})`
            : routeRaw
              ? `เซลล์ Pre-Order (${routeRaw})`
              : 'เซลล์ Pre-Order')
        : routeRaw
          ? routeRaw.startsWith('ออนไลน์')
            ? routeRaw
            : `ออนไลน์ (${routeRaw})`
          : 'ออนไลน์';

      const bucketId = isSalesPreOrder
        ? salesSlot.roundName
          ? `round::${salesSlot.roundName}`
          : `order::${orderKey || storeName || routeLabel}`
        : routeLabel;

      const bucket = getOrCreateBucket(jobType, bucketId, routeLabel);
      if (isSalesPreOrder) {
        appendUniqueText(bucket.storeNames, storeName);
        appendUniqueText(bucket.billNumbers, billNo);
      }
      if (ord.deliveryStatus !== 'cancelled') {
        bucket.totalPlannedCount += 1;
      }

      const isDelivered =
        pod?.status === 'completed' ||
        ord.deliveryStatus === 'completed' ||
        Boolean(isSalesPreOrder && salesCompletion?.completed);

      if (isDelivered) {
        bucket.completedCount += 1;
        const hasPodBreakdown =
          pod &&
          (Number(pod.qty350ml || 0) > 0 ||
            Number(pod.qty600ml || 0) > 0 ||
            Number(pod.qty1500ml || 0) > 0);
        if (hasPodBreakdown && pod) {
          bucket.qty350ml += Number(pod.qty350ml || 0);
          bucket.qty600ml += Number(pod.qty600ml || 0);
          bucket.qty1500ml += Number(pod.qty1500ml || 0);
        } else {
          const breakdown = computeOrderWaterBreakdown(ord, productSkuLookup, isSalesPreOrder);
          if (breakdown.qty350ml + breakdown.qty600ml + breakdown.qty1500ml > 0) {
            bucket.qty350ml += breakdown.qty350ml;
            bucket.qty600ml += breakdown.qty600ml;
            bucket.qty1500ml += breakdown.qty1500ml;
          } else if (pod) {
            const podFallback = computePodWaterBreakdownFallback(
              pod,
              allPlanRows,
              orders,
              products,
              productSkuLookup
            );
            bucket.qty350ml += podFallback.qty350ml;
            bucket.qty600ml += podFallback.qty600ml;
            bucket.qty1500ml += podFallback.qty1500ml;
          } else if (salesCompletion) {
            const ordFallback = computeSalesItemsWaterBreakdown(
              salesCompletion.stop ? salesCompletion.stop.items : salesCompletion.order.items,
              salesCompletion.stop ? salesCompletion.stop.freebies : salesCompletion.order.freebies,
              products,
              productSkuLookup
            );
            bucket.qty350ml += ordFallback.qty350ml;
            bucket.qty600ml += ordFallback.qty600ml;
            bucket.qty1500ml += ordFallback.qty1500ml;
          }
        }
      }
    }

    // 4. Also include completed POD records for this driver & date that were not in savedDateRows
    for (const pod of podsForDate) {
      if (pod.status !== 'completed') continue;
      const orderKey = String(pod.orderNumber || '').trim().toUpperCase();
      if (orderKey && seenOrderNumbers.has(orderKey)) continue;
      if (!matchesPodToActiveDriver(pod)) continue;

      if (orderKey) {
        seenOrderNumbers.add(orderKey);
        const parentKey = stripSalesSplitOrStopSuffix(orderKey);
        if (parentKey) seenParentSalesOrders.add(parentKey);
      }
      if (!resolvedPlateFromData && pod.vehiclePlate) {
        resolvedPlateFromData = pod.vehiclePlate.trim();
      }
      const routeRaw = String(pod.assignedRoute || '').trim();
      const salesSlot = parseSalesSlotTripId(routeRaw);
      const isSalesPreOrder =
        isSalesPreorderPlatform(pod.platform) || salesSlot.roundName !== null;
      const jobType: DriverDeliveryRowJobType = isSalesPreOrder ? 'sales_preorder' : 'online';
      const salesCompletion = orderKey
        ? salesOrderCompletionByKey.get(orderKey) ||
          salesOrderCompletionByKey.get(stripSalesSplitOrStopSuffix(orderKey))
        : undefined;
      const storeName = isSalesPreOrder
        ? pickStoreName(
            salesCompletion?.stop?.recipientName,
            salesCompletion?.order?.customerName,
            pod.recipientName
          )
        : '';
      const billNo = isSalesPreOrder
        ? resolveBillNumber(orderKey, undefined, salesCompletion)
        : '';

      const routeLabel = isSalesPreOrder
        ? storeName ||
          (salesSlot.roundName
            ? `เซลล์ Pre-Order (${salesSlot.roundName})`
            : routeRaw
              ? `เซลล์ Pre-Order (${routeRaw})`
              : 'เซลล์ Pre-Order')
        : routeRaw
          ? routeRaw.startsWith('ออนไลน์')
            ? routeRaw
            : `ออนไลน์ (${routeRaw})`
          : 'ออนไลน์';

      const bucketId = isSalesPreOrder
        ? salesSlot.roundName
          ? `round::${salesSlot.roundName}`
          : `order::${orderKey || storeName || routeLabel}`
        : routeLabel;

      const bucket = getOrCreateBucket(jobType, bucketId, routeLabel);
      if (isSalesPreOrder) {
        appendUniqueText(bucket.storeNames, storeName);
        appendUniqueText(bucket.billNumbers, billNo);
      }
      bucket.completedCount += 1;
      bucket.totalPlannedCount += 1;
      const podBreakdown = computePodWaterBreakdownFallback(
        pod,
        allPlanRows,
        orders,
        products,
        productSkuLookup
      );
      bucket.qty350ml += podBreakdown.qty350ml;
      bucket.qty600ml += podBreakdown.qty600ml;
      bucket.qty1500ml += podBreakdown.qty1500ml;
    }

    // 5. Fallback: Direct completed Sales Pre-Order orders (single-drop & multi-drop) assigned to this driver
    //    that were completed directly in the Orders table without a matching planRow/POD for today
    for (const salesOrd of orders) {
      if (salesOrd.status === 'cancelled') continue;
      const ordNumUpper = String(salesOrd.orderNumber || '').trim().toUpperCase();
      if (!ordNumUpper) continue;

      const isMotocycle =
        salesOrd.salesChannel === 'motorcycle' || isSalesMotocycleOrderNumber(salesOrd.orderNumber);
      const jobType: DriverDeliveryRowJobType = isMotocycle ? 'online' : 'sales_preorder';

      const hasMultiDrop =
        salesOrd.deliveryMode === 'multi_drop' &&
        Array.isArray(salesOrd.deliveryStops) &&
        salesOrd.deliveryStops.length >= 2;

      if (hasMultiDrop && salesOrd.deliveryStops) {
        for (const stop of salesOrd.deliveryStops) {
          if (stop.status !== 'completed' && salesOrd.status !== 'completed') continue;
          const stopKey = String(
            stop.stopOrderNumber || `${ordNumUpper}-D${stop.stopNumber || 1}`
          )
            .trim()
            .toUpperCase();
          if (seenOrderNumbers.has(stopKey)) continue;

          const stopDriver = stop.deliveryDriverName || salesOrd.deliveryDriverName || '';
          const stopVehicle = stop.deliveryVehicle || salesOrd.deliveryVehicle || '';
          const driverMatch =
            (currentUser.id && salesOrd.deliveryDriverId === currentUser.id) ||
            matchesDriverToken(stopDriver, activeDriver) ||
            matchesDriverToken(stopVehicle, activeDriver);
          if (!driverMatch) continue;

          const stopDateIso =
            normalizeIsoDateFlexible(stop.deliveryPlanDate) ||
            normalizeIsoDateFlexible(salesOrd.deliveredAt) ||
            normalizeIsoDateFlexible(stop.requestedDeliveryDate) ||
            normalizeIsoDateFlexible(salesOrd.deliveryPlanDate);
          if (stopDateIso !== selectedDate) continue;

          seenOrderNumbers.add(stopKey);
          const salesSlot = parseSalesSlotTripId(stopVehicle);
          const storeName =
            jobType === 'sales_preorder'
              ? pickStoreName(stop.recipientName, salesOrd.customerName)
              : '';
          const billNo =
            jobType === 'sales_preorder' ? String(salesOrd.billNumber || '').trim() : '';
          const routeLabel =
            jobType === 'sales_preorder'
              ? storeName ||
                (salesSlot.roundName
                  ? `เซลล์ Pre-Order (${salesSlot.roundName})`
                  : 'เซลล์ Pre-Order')
              : 'ออนไลน์';
          const bucketId =
            jobType === 'sales_preorder'
              ? salesSlot.roundName
                ? `round::${salesSlot.roundName}`
                : `order::${stopKey}`
              : routeLabel;
          const bucket = getOrCreateBucket(jobType, bucketId, routeLabel);
          if (jobType === 'sales_preorder') {
            appendUniqueText(bucket.storeNames, storeName);
            appendUniqueText(bucket.billNumbers, billNo);
          }
          bucket.completedCount += 1;
          bucket.totalPlannedCount += 1;
          const wb = computeSalesItemsWaterBreakdown(
            stop.items,
            stop.freebies,
            products,
            productSkuLookup
          );
          bucket.qty350ml += wb.qty350ml;
          bucket.qty600ml += wb.qty600ml;
          bucket.qty1500ml += wb.qty1500ml;
        }
        continue;
      }

      if (salesOrd.status !== 'completed') continue;
      if (seenOrderNumbers.has(ordNumUpper) || seenParentSalesOrders.has(ordNumUpper)) continue;

      const driverMatch =
        (currentUser.id && salesOrd.deliveryDriverId === currentUser.id) ||
        matchesDriverToken(salesOrd.deliveryDriverName, activeDriver) ||
        matchesDriverToken(salesOrd.deliveryVehicle, activeDriver);
      if (!driverMatch) continue;

      const ordDateIso =
        normalizeIsoDateFlexible(salesOrd.deliveredAt) ||
        normalizeIsoDateFlexible(salesOrd.deliveryPlanDate) ||
        normalizeIsoDateFlexible(salesOrd.requestedDeliveryDate);
      if (ordDateIso !== selectedDate) continue;

      seenOrderNumbers.add(ordNumUpper);
      seenParentSalesOrders.add(ordNumUpper);
      const salesSlot = parseSalesSlotTripId(salesOrd.deliveryVehicle);
      const storeName =
        jobType === 'sales_preorder' ? pickStoreName(salesOrd.customerName) : '';
      const billNo =
        jobType === 'sales_preorder' ? String(salesOrd.billNumber || '').trim() : '';
      const routeLabel =
        jobType === 'sales_preorder'
          ? storeName ||
            (salesSlot.roundName
              ? `เซลล์ Pre-Order (${salesSlot.roundName})`
              : 'เซลล์ Pre-Order')
          : 'ออนไลน์';
      const bucketId =
        jobType === 'sales_preorder'
          ? salesSlot.roundName
            ? `round::${salesSlot.roundName}`
            : `order::${ordNumUpper}`
          : routeLabel;
      const bucket = getOrCreateBucket(jobType, bucketId, routeLabel);
      if (jobType === 'sales_preorder') {
        appendUniqueText(bucket.storeNames, storeName);
        appendUniqueText(bucket.billNumbers, billNo);
      }
      bucket.completedCount += 1;
      bucket.totalPlannedCount += 1;
      const wb = computeSalesItemsWaterBreakdown(
        salesOrd.items,
        salesOrd.freebies,
        products,
        productSkuLookup
      );
      bucket.qty350ml += wb.qty350ml;
      bucket.qty600ml += wb.qty600ml;
      bucket.qty1500ml += wb.qty1500ml;
    }

    const bucketList = Array.from(routeBuckets.values()).slice(0, MAX_DELIVERY_ROWS);
    const autoRows: DriverDailyDeliveryRow[] =
      bucketList.length > 0
        ? bucketList.map((b, idx) => ({
            rowNo: idx + 1,
            startMileage: '',
            endMileage: '',
            docNo: b.jobType === 'sales_preorder' ? b.billNumbers.join(', ') : '',
            customerRoute:
              b.jobType === 'sales_preorder' && b.storeNames.length > 0
                ? b.storeNames.join(', ')
                : b.routeLabel,
            qty350ml: b.qty350ml,
            qty600ml: b.qty600ml,
            qty1500ml: b.qty1500ml,
            jobType: b.jobType,
          }))
        : [createEmptyDeliveryRow(1)];

    const totalCompletedOrders = bucketList.reduce((s, b) => s + b.completedCount, 0);
    const totalPlannedOrders = bucketList.reduce((s, b) => s + b.totalPlannedCount, 0);
    const totalDeliveredPacks = autoRows.reduce(
      (s, r) => s + Number(r.qty350ml || 0) + Number(r.qty600ml || 0) + Number(r.qty1500ml || 0),
      0
    );

    return {
      rows: autoRows,
      hasAssignedRoutes: bucketList.length > 0,
      resolvedPlate: resolvedPlateFromData,
      totalCompletedOrders,
      totalPlannedOrders,
      totalDeliveredPacks,
    };
  }, [
    allPlanRows,
    podRecords,
    orders,
    products,
    productSkuLookup,
    selectedDate,
    activeDriver,
    currentUser.id,
    matchesDriverToken,
  ]);

  // Existing saved log for (selectedDate, activeDriver)
  const existingSavedLog = useMemo(() => {
    const targetLogId = buildLogId(selectedDate, activeDriver.driverUsername || activeDriver.driverName);
    return (
      savedLogs.find((l) => l.logId.toUpperCase() === targetLogId.toUpperCase()) ||
      savedLogs.find(
        (l) =>
          l.logDate === selectedDate &&
          (matchesDriverToken(l.driverUsername, activeDriver) ||
            matchesDriverToken(l.driverName, activeDriver))
      ) ||
      null
    );
  }, [savedLogs, selectedDate, activeDriver, matchesDriverToken]);

  // True only when the driver has formally submitted their daily expense form for today
  // (mileage-only skeletons auto-created by start/end mileage popup still return false)
  const isExpenseSubmittedToday = useMemo(
    () => isDriverExpenseLogSubmitted(existingSavedLog),
    [existingSavedLog]
  );

  const savedLogNeedsAutoHydration = useMemo(() => {
    if (!existingSavedLog) return true;
    const savedRows = Array.isArray(existingSavedLog.deliveryRows) ? existingSavedLog.deliveryRows : [];
    if (savedRows.length === 0) return true;
    const savedTotalPacks = savedRows.reduce(
      (sum, r) => sum + Number(r.qty350ml || 0) + Number(r.qty600ml || 0) + Number(r.qty1500ml || 0),
      0
    );
    // Logs auto-created by start/end mileage popup have 0 packs — auto-hydrate with delivered rows while preserving mileage
    if (savedTotalPacks === 0 && autoDeliveryStats.totalDeliveredPacks > 0) return true;
    // If driver already had saved Online rows but subsequently completed Sales Pre-Order trips not yet in savedRows
    const savedHasPreOrderPacks = savedRows.some(
      (r) =>
        inferDeliveryRowJobType(r) === 'sales_preorder' &&
        Number(r.qty350ml || 0) + Number(r.qty600ml || 0) + Number(r.qty1500ml || 0) > 0
    );
    const autoHasPreOrderPacks = autoDeliveryStats.rows.some(
      (r) =>
        r.jobType === 'sales_preorder' &&
        Number(r.qty350ml || 0) + Number(r.qty600ml || 0) + Number(r.qty1500ml || 0) > 0
    );
    if (!savedHasPreOrderPacks && autoHasPreOrderPacks) return true;
    // If a saved Pre-Order row still has the legacy generic label or empty docNo while auto rows have real store name / bill number
    const hasUpgradeablePreOrderRow = savedRows.some((r) => {
      if (inferDeliveryRowJobType(r) !== 'sales_preorder') return false;
      const isGenericLabel = String(r.customerRoute || '').trim().startsWith('เซลล์ Pre-Order');
      const isMissingBill = !String(r.docNo || '').trim();
      return (
        (isGenericLabel &&
          autoDeliveryStats.rows.some(
            (ar) =>
              ar.jobType === 'sales_preorder' &&
              ar.customerRoute.trim() &&
              !ar.customerRoute.trim().startsWith('เซลล์ Pre-Order')
          )) ||
        (isMissingBill &&
          autoDeliveryStats.rows.some(
            (ar) => ar.jobType === 'sales_preorder' && Boolean(String(ar.docNo || '').trim())
          ))
      );
    });
    if (hasUpgradeablePreOrderRow) return true;
    return false;
  }, [existingSavedLog, autoDeliveryStats.totalDeliveredPacks, autoDeliveryStats.rows]);

  const buildInitialFormState = useCallback((): ExpenseFormState => {
    const targetLogId =
      existingSavedLog?.logId ||
      buildLogId(selectedDate, activeDriver.driverUsername || activeDriver.driverName);

    if (existingSavedLog) {
      const savedRows: DriverDailyDeliveryRow[] =
        existingSavedLog.deliveryRows && existingSavedLog.deliveryRows.length > 0
          ? existingSavedLog.deliveryRows.slice(0, MAX_DELIVERY_ROWS).map((r, i) => ({
              ...r,
              rowNo: i + 1,
              jobType: inferDeliveryRowJobType(r),
            }))
          : [];

      const savedTotalPacks = savedRows.reduce(
        (sum, r) => sum + Number(r.qty350ml || 0) + Number(r.qty600ml || 0) + Number(r.qty1500ml || 0),
        0
      );

      let rows: DriverDailyDeliveryRow[];
      if (savedRows.length === 0) {
        rows = autoDeliveryStats.rows;
      } else if (savedTotalPacks === 0 && autoDeliveryStats.hasAssignedRoutes) {
        // Preserve recorded start/end mileage & manual docNo from mileage-seeded skeleton rows while populating auto routes, store names, bill numbers & packs
        const mergedAuto = autoDeliveryStats.rows.map((autoRow, idx) => {
          const existing = savedRows[idx];
          return {
            ...autoRow,
            rowNo: idx + 1,
            startMileage: existing?.startMileage || '',
            endMileage: existing?.endMileage || '',
            docNo: existing?.docNo?.trim() || autoRow.docNo || '',
          };
        });
        const extraManual = savedRows
          .slice(mergedAuto.length)
          .filter(
            (r) =>
              r.customerRoute.trim() ||
              r.startMileage.trim() ||
              r.endMileage.trim() ||
              r.docNo.trim()
          );
        rows = [...mergedAuto, ...extraManual]
          .slice(0, MAX_DELIVERY_ROWS)
          .map((r, i) => ({ ...r, rowNo: i + 1 }));
      } else {
        // Keep saved rows intact; hydrate missing Pre-Order rows or upgrade legacy generic labels / missing bill numbers
        const savedHasPreOrderPacks = savedRows.some(
          (r) =>
            inferDeliveryRowJobType(r) === 'sales_preorder' &&
            Number(r.qty350ml || 0) + Number(r.qty600ml || 0) + Number(r.qty1500ml || 0) > 0
        );
        const autoPreOrderRows = autoDeliveryStats.rows.filter(
          (r) => r.jobType === 'sales_preorder'
        );
        const autoPreOrderWithPacks = autoPreOrderRows.filter(
          (r) =>
            Number(r.qty350ml || 0) + Number(r.qty600ml || 0) + Number(r.qty1500ml || 0) > 0
        );
        if (!savedHasPreOrderPacks && autoPreOrderWithPacks.length > 0) {
          const nextRows = [...savedRows];
          for (const poRow of autoPreOrderWithPacks) {
            const emptyPreOrderIdx = nextRows.findIndex(
              (r) =>
                inferDeliveryRowJobType(r) === 'sales_preorder' &&
                Number(r.qty350ml || 0) + Number(r.qty600ml || 0) + Number(r.qty1500ml || 0) === 0
            );
            if (emptyPreOrderIdx >= 0) {
              const prevRow = nextRows[emptyPreOrderIdx];
              const prevRouteClean = prevRow.customerRoute.trim();
              nextRows[emptyPreOrderIdx] = {
                ...poRow,
                rowNo: emptyPreOrderIdx + 1,
                startMileage: prevRow.startMileage || '',
                endMileage: prevRow.endMileage || '',
                docNo: prevRow.docNo?.trim() || poRow.docNo || '',
                customerRoute:
                  prevRouteClean && !prevRouteClean.startsWith('เซลล์ Pre-Order')
                    ? prevRouteClean
                    : poRow.customerRoute,
              };
            } else if (nextRows.length < MAX_DELIVERY_ROWS) {
              nextRows.push({ ...poRow, rowNo: nextRows.length + 1 });
            }
          }
          rows = nextRows.slice(0, MAX_DELIVERY_ROWS).map((r, i) => ({ ...r, rowNo: i + 1 }));
        } else if (autoPreOrderRows.length > 0) {
          let poCursor = 0;
          rows = savedRows.map((r) => {
            if (inferDeliveryRowJobType(r) !== 'sales_preorder') return r;
            const autoMatch = autoPreOrderRows[poCursor++];
            if (!autoMatch) return r;
            const curRoute = String(r.customerRoute || '').trim();
            const curDoc = String(r.docNo || '').trim();
            const nextRoute =
              (!curRoute || curRoute.startsWith('เซลล์ Pre-Order')) &&
              autoMatch.customerRoute.trim() &&
              !autoMatch.customerRoute.trim().startsWith('เซลล์ Pre-Order')
                ? autoMatch.customerRoute.trim()
                : r.customerRoute;
            const nextDoc = !curDoc && autoMatch.docNo ? autoMatch.docNo : r.docNo;
            if (nextRoute === r.customerRoute && nextDoc === r.docNo) return r;
            return { ...r, customerRoute: nextRoute, docNo: nextDoc };
          });
        } else {
          rows = savedRows;
        }
      }

      return {
        logId: targetLogId,
        logDate: selectedDate,
        vehiclePlate: existingSavedLog.vehiclePlate || autoDeliveryStats.resolvedPlate || activeDriver.vehiclePlate || '',
        driverName: lockedDriverName,
        driverUsername: lockedDriverUsername,
        helperName: normalizeStoredHelperName(existingSavedLog.helperName),
        deliveryRows: rows,
        cashAdvance: existingSavedLog.cashAdvance ? String(existingSavedLog.cashAdvance) : '',
        fuelCost: existingSavedLog.fuelCost ? String(existingSavedLog.fuelCost) : '',
        fuelMileage: existingSavedLog.fuelMileage || '',
        tollFee: existingSavedLog.tollFee ? String(existingSavedLog.tollFee) : '',
        parkingFee: existingSavedLog.parkingFee ? String(existingSavedLog.parkingFee) : '',
        allowanceFee: existingSavedLog.allowanceFee ? String(existingSavedLog.allowanceFee) : '',
        extraAdvance: existingSavedLog.extraAdvance ? String(existingSavedLog.extraAdvance) : '',
        otherExpense: existingSavedLog.otherExpense ? String(existingSavedLog.otherExpense) : '',
      };
    }

    return {
      logId: targetLogId,
      logDate: selectedDate,
      vehiclePlate: autoDeliveryStats.resolvedPlate || activeDriver.vehiclePlate || '',
      driverName: lockedDriverName,
      driverUsername: lockedDriverUsername,
      helperName: '',
      deliveryRows: autoDeliveryStats.rows,
      cashAdvance: '',
      fuelCost: '',
      fuelMileage: '',
      tollFee: '',
      parkingFee: '',
      allowanceFee: '',
      extraAdvance: '',
      otherExpense: '',
    };
  }, [existingSavedLog, selectedDate, activeDriver, autoDeliveryStats, lockedDriverName, lockedDriverUsername]);

  // Build dropdown options for staff whose role or position is "เด็กติดรถ"
  const helperStaffOptions = useMemo(() => {
    const roleById = new Map<string, RoleDefinition>();
    for (const r of roleList || []) {
      const idKey = String(r.id || '').trim().toLowerCase();
      if (idKey) roleById.set(idKey, r);
    }

    const seenNames = new Set<string>();
    const options: { id: string; name: string }[] = [];

    for (const staff of staffList || []) {
      if (staff.status === 'inactive') continue;
      const cleanName = String(staff.name || '').trim();
      if (!cleanName) continue;

      const roleIds = [
        String(staff.role || '').trim(),
        ...(Array.isArray(staff.secondaryRoles) ? staff.secondaryRoles.map((r) => String(r || '').trim()) : []),
      ].filter(Boolean);

      const candidates: string[] = [String(staff.position || '').trim()];
      for (const rid of roleIds) {
        candidates.push(rid);
        const matchedRole = roleById.get(rid.toLowerCase());
        if (matchedRole) {
          candidates.push(matchedRole.id, matchedRole.name);
        }
      }

      if (!candidates.some((c) => isHelperRoleOrPositionText(c))) continue;

      const dedupKey = normalizeMatchToken(cleanName) || cleanName.toLowerCase();
      if (seenNames.has(dedupKey)) continue;
      seenNames.add(dedupKey);
      options.push({ id: staff.id || cleanName, name: cleanName });
    }

    return options.sort((a, b) => a.name.localeCompare(b.name, 'th'));
  }, [staffList, roleList]);

  const [formState, setFormState] = useState<ExpenseFormState>(() => buildInitialFormState());
  const [hasUnsavedEdits, setHasUnsavedEdits] = useState<boolean>(false);

  // Sync form state whenever selectedDate, activeDriver, or loaded remote data changes
  // (only if user hasn't started typing unsaved edits on the exact same scope)
  const autoRowsDigest = `${autoDeliveryStats.totalCompletedOrders}-${autoDeliveryStats.totalDeliveredPacks}-${autoDeliveryStats.rows.length}-${autoDeliveryStats.resolvedPlate}-${autoDeliveryStats.rows
    .map((r) => `${r.jobType || ''}:${r.customerRoute}:${r.docNo}`)
    .join('|')}`;
  const formScopeSignature = `${selectedDate}::${activeDriver.key}::${existingSavedLog?.updatedAt || 'new'}::${
    savedLogNeedsAutoHydration ? `auto:${autoRowsDigest}` : 'saved'
  }`;

  const [appliedScopeSig, setAppliedScopeSig] = useState<string>('');
  useEffect(() => {
    const scopePrefix = `${selectedDate}::${activeDriver.key}::`;
    const isSameDriverDate = appliedScopeSig.startsWith(scopePrefix);
    if (isSameDriverDate && hasUnsavedEdits) return;
    if (appliedScopeSig === formScopeSignature) return;
    setFormState(buildInitialFormState());
    setAppliedScopeSig(formScopeSignature);
    setHasUnsavedEdits(false);
  }, [formScopeSignature, appliedScopeSig, selectedDate, activeDriver.key, hasUnsavedEdits, buildInitialFormState]);

  const handleSyncLatestDeliveryData = () => {
    setFormState((prev) => {
      // Preserve user-entered mileages while refreshing store names / routes, bill numbers (Pre-Order), and delivered pack counts
      const mergedRows = autoDeliveryStats.rows.map((autoRow, idx) => {
        const existing = prev.deliveryRows[idx];
        return {
          ...autoRow,
          rowNo: idx + 1,
          startMileage: existing?.startMileage || '',
          endMileage: existing?.endMileage || '',
          docNo:
            autoRow.jobType === 'sales_preorder' && autoRow.docNo
              ? autoRow.docNo
              : existing?.docNo || autoRow.docNo || '',
        };
      });
      // Keep any extra manual rows beyond auto rows (up to 7)
      const extraRows = prev.deliveryRows
        .slice(mergedRows.length)
        .filter((r) => r.customerRoute.trim() || r.startMileage.trim() || r.endMileage.trim() || r.qty350ml > 0 || r.qty600ml > 0 || r.qty1500ml > 0);
      const combined = [...mergedRows, ...extraRows]
        .slice(0, MAX_DELIVERY_ROWS)
        .map((r, i) => ({ ...r, rowNo: i + 1 }));

      return {
        ...prev,
        vehiclePlate: prev.vehiclePlate || autoDeliveryStats.resolvedPlate || activeDriver.vehiclePlate || '',
        deliveryRows: combined.length > 0 ? combined : [createEmptyDeliveryRow(1)],
      };
    });
    setHasUnsavedEdits(true);
    onShowToast?.(
      'success',
      'อัปเดตสายวิ่งและยอดแพ็คส่งจริงแล้ว',
      `ดึงข้อมูลส่งสำเร็จ ${autoDeliveryStats.totalCompletedOrders} ออเดอร์ รวม ${autoDeliveryStats.totalDeliveredPacks.toLocaleString('th-TH')} แพ็ค ของวันที่ ${formatThaiShortDate(selectedDate)}`
    );
  };

  const updateFormField = <K extends keyof ExpenseFormState>(key: K, value: ExpenseFormState[K]) => {
    setFormState((prev) => ({ ...prev, [key]: value }));
    setHasUnsavedEdits(true);
  };

  const updateDeliveryRow = (
    idx: number,
    field: keyof DriverDailyDeliveryRow,
    value: string | number
  ) => {
    setFormState((prev) => {
      const nextRows = prev.deliveryRows.map((row, i) =>
        i === idx ? { ...row, [field]: value } : row
      );
      return { ...prev, deliveryRows: nextRows };
    });
    setHasUnsavedEdits(true);
  };

  const handleAddDeliveryRow = () => {
    setFormState((prev) => {
      if (prev.deliveryRows.length >= MAX_DELIVERY_ROWS) return prev;
      return {
        ...prev,
        deliveryRows: [...prev.deliveryRows, createEmptyDeliveryRow(prev.deliveryRows.length + 1)],
      };
    });
    setHasUnsavedEdits(true);
  };

  const handleRemoveDeliveryRow = (idx: number) => {
    setFormState((prev) => {
      if (prev.deliveryRows.length <= 1) {
        return { ...prev, deliveryRows: [createEmptyDeliveryRow(1)] };
      }
      const next = prev.deliveryRows
        .filter((_, i) => i !== idx)
        .map((r, i) => ({ ...r, rowNo: i + 1 }));
      return { ...prev, deliveryRows: next };
    });
    setHasUnsavedEdits(true);
  };

  // Live computed totals & record builder
  const computedSummary = useMemo(() => {
    let total350 = 0;
    let total600 = 0;
    let total1500 = 0;
    let firstStartMileage = '';
    let lastEndMileage = '';
    const routeNames: string[] = [];

    for (const r of formState.deliveryRows) {
      total350 += Math.max(0, Math.round(Number(r.qty350ml || 0)));
      total600 += Math.max(0, Math.round(Number(r.qty600ml || 0)));
      total1500 += Math.max(0, Math.round(Number(r.qty1500ml || 0)));
      if (!firstStartMileage && r.startMileage.trim()) firstStartMileage = r.startMileage.trim();
      if (r.endMileage.trim()) lastEndMileage = r.endMileage.trim();
      if (r.customerRoute.trim() && !routeNames.includes(r.customerRoute.trim())) {
        routeNames.push(r.customerRoute.trim());
      }
    }

    const startNum = parseNumericInput(firstStartMileage);
    const endNum = parseNumericInput(lastEndMileage);
    const totalDistanceKm = startNum > 0 && endNum >= startNum ? Math.round(endNum - startNum) : 0;

    const cashAdvance = parseNumericInput(formState.cashAdvance);
    const fuelCost = parseNumericInput(formState.fuelCost);
    const tollFee = parseNumericInput(formState.tollFee);
    const parkingFee = parseNumericInput(formState.parkingFee);
    const allowanceFee = parseNumericInput(formState.allowanceFee);
    const extraAdvance = parseNumericInput(formState.extraAdvance);
    const otherExpense = parseNumericInput(formState.otherExpense);

    const totalExpenseAmount = fuelCost + tollFee + parkingFee + allowanceFee + otherExpense;
    const netBalance = cashAdvance + extraAdvance - totalExpenseAmount;

    const preOrderRowCount = formState.deliveryRows.filter((r) => {
      const hasContent = Boolean(
        String(r.customerRoute || '').trim() ||
          String(r.docNo || '').trim() ||
          String(r.startMileage || '').trim() ||
          String(r.endMileage || '').trim() ||
          Number(r.qty350ml || 0) + Number(r.qty600ml || 0) + Number(r.qty1500ml || 0) > 0
      );
      return hasContent && inferDeliveryRowJobType(r) === 'sales_preorder';
    }).length;
    const onlineRowCount = formState.deliveryRows.filter((r) => {
      const hasContent = Boolean(
        String(r.customerRoute || '').trim() ||
          String(r.docNo || '').trim() ||
          String(r.startMileage || '').trim() ||
          String(r.endMileage || '').trim() ||
          Number(r.qty350ml || 0) + Number(r.qty600ml || 0) + Number(r.qty1500ml || 0) > 0
      );
      return hasContent && inferDeliveryRowJobType(r) === 'online';
    }).length;

    return {
      total350,
      total600,
      total1500,
      totalPacks: total350 + total600 + total1500,
      firstStartMileage,
      lastEndMileage,
      totalDistanceKm,
      assignedRoutesSummary: routeNames.join(', '),
      cashAdvance,
      fuelCost,
      tollFee,
      parkingFee,
      allowanceFee,
      extraAdvance,
      otherExpense,
      totalExpenseAmount,
      netBalance,
      preOrderRowCount,
      onlineRowCount,
    };
  }, [formState]);

  const existingMileageMeta = useMemo(
    () => extractMileageMetaFromExpenseLog(existingSavedLog),
    [existingSavedLog]
  );

  const buildRecordFromForm = useCallback((): DriverDailyExpenseLogRecord => {
    const existingMeta = extractMileageMetaFromExpenseLog(existingSavedLog);
    const nowIso = new Date().toISOString();
    const submittedAtIso = existingSavedLog?.expenseSubmittedAt || nowIso;
    const cleanRows: DriverDailyDeliveryRow[] = formState.deliveryRows
      .slice(0, MAX_DELIVERY_ROWS)
      .map((r, i) => ({
        rowNo: i + 1,
        startMileage: String(r.startMileage || '').trim(),
        endMileage: String(r.endMileage || '').trim(),
        docNo: String(r.docNo || '').trim(),
        customerRoute: String(r.customerRoute || '').trim(),
        qty350ml: Math.max(0, Math.round(Number(r.qty350ml || 0))),
        qty600ml: Math.max(0, Math.round(Number(r.qty600ml || 0))),
        qty1500ml: Math.max(0, Math.round(Number(r.qty1500ml || 0))),
        jobType: inferDeliveryRowJobType(r),
        ...(i === 0 ? { expenseSubmittedAt: submittedAtIso } : {}),
        ...(i === 0 && existingMeta.startMileagePhoto
          ? { startMileagePhoto: existingMeta.startMileagePhoto }
          : {}),
        ...(i === 0 && existingMeta.endMileagePhoto
          ? { endMileagePhoto: existingMeta.endMileagePhoto }
          : {}),
        ...(i === 0 && existingMeta.startMileageRecordedAt
          ? { startRecordedAt: existingMeta.startMileageRecordedAt }
          : {}),
        ...(i === 0 && existingMeta.endMileageRecordedAt
          ? { endRecordedAt: existingMeta.endMileageRecordedAt }
          : {}),
      }));

    const lockedTodayIso = getTodayBangkokIso();
    return {
      logId: buildLogId(lockedTodayIso, lockedDriverUsername || lockedDriverName),
      logDate: lockedTodayIso,
      vehiclePlate: formState.vehiclePlate.trim(),
      driverName: lockedDriverName,
      driverUsername: lockedDriverUsername,
      helperName: formState.helperName.trim(),
      assignedRoutesSummary: computedSummary.assignedRoutesSummary,
      startMileage: computedSummary.firstStartMileage,
      endMileage: computedSummary.lastEndMileage,
      totalDistanceKm: computedSummary.totalDistanceKm,
      total350ml: computedSummary.total350,
      total600ml: computedSummary.total600,
      total1500ml: computedSummary.total1500,
      cashAdvance: computedSummary.cashAdvance,
      fuelCost: computedSummary.fuelCost,
      fuelMileage: formState.fuelMileage.trim(),
      tollFee: computedSummary.tollFee,
      parkingFee: computedSummary.parkingFee,
      allowanceFee: computedSummary.allowanceFee,
      extraAdvance: computedSummary.extraAdvance,
      otherExpense: computedSummary.otherExpense,
      totalExpenseAmount: computedSummary.totalExpenseAmount,
      deliveryRows: cleanRows,
      startMileagePhoto: existingMeta.startMileagePhoto || undefined,
      endMileagePhoto: existingMeta.endMileagePhoto || undefined,
      startMileageRecordedAt: existingMeta.startMileageRecordedAt || undefined,
      endMileageRecordedAt: existingMeta.endMileageRecordedAt || undefined,
      expenseSubmittedAt: submittedAtIso,
      updatedAt: nowIso,
      updatedBy: lockedDriverName,
      sheetsRowIndex: existingSavedLog?.sheetsRowIndex,
    };
  }, [formState, computedSummary, lockedDriverName, lockedDriverUsername, existingSavedLog]);

  const handleSaveRecord = async (): Promise<DriverDailyExpenseLogRecord | null> => {
    if (!formState.driverName.trim()) {
      onShowToast?.('error', 'กรุณาระบุชื่อพนักงานขับรถ');
      return null;
    }

    const lockedTodayIso = getTodayBangkokIso();
    const targetTodayLogId = buildLogId(lockedTodayIso, lockedDriverUsername || lockedDriverName);
    const allKnownLogs = mergeDriverDailyExpenseLogs(savedLogs, loadLocalDriverDailyExpenseLogs());
    const alreadySubmittedToday =
      isExpenseSubmittedToday ||
      allKnownLogs.some((rec) => {
        if (rec.logDate !== lockedTodayIso) return false;
        const matchesDriver =
          rec.logId.toUpperCase() === targetTodayLogId.toUpperCase() ||
          matchesDriverToken(rec.driverUsername, activeDriver) ||
          matchesDriverToken(rec.driverName, activeDriver);
        return matchesDriver && isDriverExpenseLogSubmitted(rec);
      });

    if (alreadySubmittedToday) {
      onShowToast?.(
        'error',
        'ไม่สามารถบันทึกซ้ำได้',
        `คุณได้บันทึกค่าใช้จ่ายประจำวันที่ ${formatThaiShortDate(lockedTodayIso)} ไปแล้ว ไม่สามารถบันทึกซ้ำในวันที่เดียวกันได้`
      );
      return null;
    }

    const record = buildRecordFromForm();
    setIsSaving(true);
    try {
      // Save locally first so data is never lost
      const nextLocal = mergeDriverDailyExpenseLogs([record], savedLogs);
      setSavedLogs(nextLocal);
      saveLocalDriverDailyExpenseLogs(nextLocal);

      if (onlineOpsSpreadsheetId) {
        const res = await saveDriverDailyExpenseLogToSheet(onlineOpsSpreadsheetId, record);
        setHasUnsavedEdits(false);
        onShowToast?.(
          'success',
          'บันทึกใบตรวจสอบและค่าใช้จ่ายเรียบร้อย',
          `บันทึกลง Total_DB_Online (DriverDailyExpenseLog) วันที่ ${formatThaiShortDate(record.logDate)} แล้ว`
        );
        logAuditEvent({
          module: 'driver',
          action: res.mode === 'updated' ? 'UPDATE' : 'CREATE',
          entityType: 'driver_daily_expense',
          entityId: record.logId,
          entityLabel: `${record.driverName} (${record.logDate})`,
          summary: `${res.mode === 'updated' ? 'อัปเดต' : 'บันทึก'}ใบตรวจสอบและค่าใช้จ่ายคนขับ ${record.driverName} วันที่ ${record.logDate} รวม ฿${(record.totalExpenseAmount || 0).toLocaleString()}`,
          source: 'DriverExpenseView',
        });
        void loadData(true);
      } else {
        setHasUnsavedEdits(false);
        logAuditEvent({
          module: 'driver',
          action: 'CREATE',
          entityType: 'driver_daily_expense',
          entityId: record.logId,
          entityLabel: `${record.driverName} (${record.logDate})`,
          summary: `บันทึกใบตรวจสอบและค่าใช้จ่ายคนขับ ${record.driverName} วันที่ ${record.logDate} รวม ฿${(record.totalExpenseAmount || 0).toLocaleString()}`,
          source: 'DriverExpenseView',
        });
        onShowToast?.(
          'info',
          'บันทึกในเครื่องแล้ว (ยังไม่ได้เชื่อมฐานข้อมูลออนไลน์)',
          'กรุณาตรวจสอบการเชื่อมต่อ Total_DB_Online ในหน้าตั้งค่าระบบ'
        );
      }
      return record;
    } catch (err: any) {
      onShowToast?.(
        'error',
        'บันทึกขึ้นฐานข้อมูลไม่สำเร็จ (สำรองไว้ในเครื่องแล้ว)',
        err?.message || 'กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองบันทึกอีกครั้ง'
      );
      return record;
    } finally {
      setIsSaving(false);
    }
  };

  const handlePrintRecord = async (recordToPrint: DriverDailyExpenseLogRecord) => {
    try {
      await printDriverDailyExpenseForm(recordToPrint);
      logAuditEvent({
        module: 'driver',
        action: 'PRINT',
        entityType: 'driver_daily_expense',
        entityId: recordToPrint.logId,
        entityLabel: `${recordToPrint.driverName} (${recordToPrint.logDate})`,
        summary: `สั่งพิมพ์ใบตรวจสอบและค่าใช้จ่ายคนขับ ${recordToPrint.driverName} วันที่ ${recordToPrint.logDate}`,
        source: 'DriverExpenseView',
      });
    } catch (err: any) {
      onShowToast?.('error', 'สั่งพิมพ์ไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
    }
  };

  const handleDeleteLog = async (rec: DriverDailyExpenseLogRecord) => {
    setDeletingLogId(rec.logId);
    try {
      if (onlineOpsSpreadsheetId) {
        await deleteDriverDailyExpenseLogFromSheet(onlineOpsSpreadsheetId, rec.logId);
      }
      const next = savedLogs.filter((item) => item.logId !== rec.logId);
      setSavedLogs(next);
      saveLocalDriverDailyExpenseLogs(next);
      onShowToast?.('success', 'ลบรายการเรียบร้อย', `ลบใบตรวจสอบวันที่ ${formatThaiShortDate(rec.logDate)} แล้ว`);
      logAuditEvent({
        module: 'driver',
        action: 'DELETE',
        entityType: 'driver_daily_expense',
        entityId: rec.logId,
        entityLabel: `${rec.driverName} (${rec.logDate})`,
        summary: `ลบใบตรวจสอบและค่าใช้จ่ายคนขับ ${rec.driverName} วันที่ ${rec.logDate}`,
        source: 'DriverExpenseView',
      });
    } catch (err: any) {
      onShowToast?.('error', 'ลบรายการไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      setDeletingLogId(null);
    }
  };

  const isOwnTodayRecord = useCallback(
    (rec: DriverDailyExpenseLogRecord): boolean => {
      if (rec.logDate !== selectedDate) return false;
      return (
        (lockedDriverUsername !== '' &&
          normalizeMatchToken(rec.driverUsername) === normalizeMatchToken(lockedDriverUsername)) ||
        (lockedDriverName !== '' &&
          normalizeMatchToken(rec.driverName) === normalizeMatchToken(lockedDriverName))
      );
    },
    [selectedDate, lockedDriverUsername, lockedDriverName]
  );

  const handleOpenHistoryForEdit = (rec: DriverDailyExpenseLogRecord) => {
    if (!isOwnTodayRecord(rec) || isDriverExpenseLogSubmitted(rec)) {
      setPreviewRecord(rec);
      return;
    }
    setHasUnsavedEdits(false);
    setActiveSubTab('form');
  };

  // History list scoped by permission
  const visibleHistoryLogs = useMemo(() => {
    const searchLower = historySearch.trim().toLowerCase();
    return savedLogs.filter((rec) => {
      if (!canViewAllDrivers) {
        const ownDriver = driverOptions.find((d) => d.key === currentUserDriverKey);
        const matchesOwn =
          (ownDriver &&
            (matchesDriverToken(rec.driverUsername, ownDriver) ||
              matchesDriverToken(rec.driverName, ownDriver))) ||
          normalizeMatchToken(rec.driverUsername) === normalizeMatchToken(currentUser.username) ||
          normalizeMatchToken(rec.driverName) === normalizeMatchToken(currentUser.name);
        if (!matchesOwn) return false;
      } else if (historyDriverFilter !== '__all__') {
        const target = driverOptions.find((d) => d.key === historyDriverFilter);
        if (
          target &&
          !matchesDriverToken(rec.driverUsername, target) &&
          !matchesDriverToken(rec.driverName, target)
        ) {
          return false;
        }
      }

      if (historyDateFilter && rec.logDate !== historyDateFilter) return false;

      if (searchLower) {
        const hay = `${rec.vehiclePlate} ${rec.driverName} ${rec.helperName} ${rec.assignedRoutesSummary} ${rec.logDate}`.toLowerCase();
        if (!hay.includes(searchLower)) return false;
      }
      return true;
    });
  }, [
    savedLogs,
    canViewAllDrivers,
    driverOptions,
    currentUserDriverKey,
    matchesDriverToken,
    currentUser.username,
    currentUser.name,
    historyDriverFilter,
    historyDateFilter,
    historySearch,
  ]);

  const previewHtml = useMemo(
    () => (previewRecord ? buildDriverDailyExpensePrintHtml(previewRecord) : ''),
    [previewRecord]
  );

  return (
    <div className="w-full space-y-4 pb-8">
      {/* Operational Header Bar */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs px-4 py-3.5 sm:px-5 sm:py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center justify-between gap-2.5 min-w-0">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl page-header-icon flex items-center justify-center shrink-0">
              <Wallet className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-extrabold text-slate-900 leading-tight truncate">
                บันทึกค่าใช้จ่ายและใบตรวจสอบรับ-ส่งสินค้าประจำวัน
              </h1>
              <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5 truncate">
                <span className="hidden sm:inline">ฐานข้อมูล Total_DB_Online · ชีท DriverDailyExpenseLog · </span>
                {isExpenseSubmittedToday && existingSavedLog
                  ? `บันทึกค่าใช้จ่ายวันนี้เรียบร้อยแล้ว (${existingSavedLog.updatedBy || lockedDriverName})`
                  : 'ยังไม่บันทึกค่าใช้จ่ายวันนี้'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => loadData(false)}
            disabled={isLoading}
            aria-label="รีเฟรชข้อมูล"
            className="lg:hidden w-10 h-10 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 active:scale-95 text-slate-700 inline-flex items-center justify-center shrink-0 transition-all cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {/* Controls: Sub-tabs + Desktop Refresh */}
        <div className="flex items-center gap-2 shrink-0 w-full lg:w-auto">
          <div
            role="tablist"
            aria-label="มุมมองเมนูบันทึกค่าใช้จ่าย"
            className="grid grid-cols-2 w-full sm:w-auto sm:inline-flex items-center bg-slate-100 p-1 rounded-xl sm:rounded-lg gap-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeSubTab === 'form'}
              onClick={() => setActiveSubTab('form')}
              className={`h-11 sm:h-9 px-3 sm:px-3.5 rounded-lg sm:rounded-md text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-all active:scale-[0.98] cursor-pointer ${
                activeSubTab === 'form'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ClipboardList className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
              <span>ฟอร์มประจำวัน</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeSubTab === 'history'}
              onClick={() => setActiveSubTab('history')}
              className={`h-11 sm:h-9 px-3 sm:px-3.5 rounded-lg sm:rounded-md text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-all active:scale-[0.98] cursor-pointer tabular-nums ${
                activeSubTab === 'history'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <History className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
              <span>ประวัติ ({visibleHistoryLogs.length})</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => loadData(false)}
            disabled={isLoading}
            className="hidden lg:inline-flex h-10 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>รีเฟรช</span>
          </button>
        </div>
      </div>

      {loadError && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl px-4 py-3 flex items-center gap-2.5 text-xs sm:text-sm text-rose-800">
          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{loadError}</span>
        </div>
      )}

      {!sheetsConnected && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex items-center gap-2.5 text-xs sm:text-sm text-amber-900">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
          <span>ยังไม่ได้ตั้งค่าการเชื่อมต่อ Google Sheets ระบบจะสำรองข้อมูลไว้ในอุปกรณ์ชั่วคราว</span>
        </div>
      )}

      {activeSubTab === 'form' ? (
        isExpenseSubmittedToday && existingSavedLog ? (
          /* Locked Daily Completion Card — hides orders & prevents duplicate submission on the same date */
          <div className="bg-white rounded-2xl border border-emerald-200 shadow-xs p-5 sm:p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 border-b border-slate-100">
              <div className="flex items-start gap-3.5 min-w-0">
                <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center shrink-0">
                  <CheckCircle2 className="w-6 h-6" />
                </div>
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base sm:text-lg font-extrabold text-slate-900">
                      บันทึกค่าใช้จ่ายประจำวันที่ {formatThaiShortDate(selectedDate)} เรียบร้อยแล้ว
                    </h2>
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-md">
                      <Lock className="w-3.5 h-3.5" />
                      <span>ล็อคการบันทึกซ้ำวันนี้</span>
                    </span>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                    ระบบได้บันทึกใบตรวจสอบและค่าใช้จ่ายของวันนี้เรียบร้อยแล้ว จึงไม่แสดงรายการออเดอร์และไม่สามารถบันทึกซ้ำในวันที่เดียวกันได้
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3.5 py-3">
                <div className="text-[11px] font-semibold text-slate-500">รถและพนักงานขับรถ</div>
                <div className="text-sm sm:text-base font-extrabold text-slate-900 mt-0.5 truncate">
                  {existingSavedLog.vehiclePlate || '-'}
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                  {existingSavedLog.driverName || lockedDriverName}
                  {existingSavedLog.helperName ? ` · เด็กติดรถ ${existingSavedLog.helperName}` : ''}
                </div>
              </div>

              <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3.5 py-3">
                <div className="text-[11px] font-semibold text-slate-500">ยอดส่งจริงรวม</div>
                <div className="text-base sm:text-lg font-extrabold text-slate-900 tabular-nums mt-0.5">
                  {(
                    Number(existingSavedLog.total350ml || 0) +
                    Number(existingSavedLog.total600ml || 0) +
                    Number(existingSavedLog.total1500ml || 0)
                  ).toLocaleString('th-TH')}{' '}
                  แพ็ค
                </div>
                <div className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                  350ml: {existingSavedLog.total350ml || 0} · 600ml: {existingSavedLog.total600ml || 0} · 1500ml: {existingSavedLog.total1500ml || 0}
                </div>
              </div>

              <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3.5 py-3">
                <div className="text-[11px] font-semibold text-slate-500">ระยะทางวิ่งรวม</div>
                <div className="text-base sm:text-lg font-extrabold text-slate-900 tabular-nums mt-0.5">
                  {existingSavedLog.totalDistanceKm > 0
                    ? `${existingSavedLog.totalDistanceKm.toLocaleString('th-TH')} กม.`
                    : '-'}
                </div>
                <div className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                  ไป {existingSavedLog.startMileage || '-'} → กลับ {existingSavedLog.endMileage || '-'}
                </div>
              </div>

              <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3.5 py-3">
                <div className="text-[11px] font-semibold text-slate-500">ค่าใช้จ่ายขนส่งรวม</div>
                <div className="text-base sm:text-lg font-extrabold text-slate-900 tabular-nums mt-0.5">
                  {Number(existingSavedLog.totalExpenseAmount || 0).toLocaleString('th-TH', {
                    maximumFractionDigits: 2,
                  })}{' '}
                  บาท
                </div>
                <div className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                  เบิกไป{' '}
                  {(
                    Number(existingSavedLog.cashAdvance || 0) +
                    Number(existingSavedLog.extraAdvance || 0)
                  ).toLocaleString('th-TH')}{' '}
                  บาท
                </div>
              </div>
            </div>

            <div className="pt-2 flex flex-wrap items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setPreviewRecord(existingSavedLog)}
                className="h-11 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 active:scale-[0.98] text-slate-800 text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-all cursor-pointer"
              >
                <Eye className="w-4 h-4 shrink-0" />
                <span>ดูตัวอย่างเอกสาร</span>
              </button>
              <button
                type="button"
                onClick={() => void handlePrintRecord(existingSavedLog)}
                className="h-11 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 active:scale-[0.98] text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-all cursor-pointer"
              >
                <Printer className="w-4 h-4 shrink-0" />
                <span>สั่งพิมพ์เอกสาร</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveSubTab('history')}
                className="h-11 px-4 rounded-xl border border-blue-200 bg-blue-50 hover:bg-blue-100 active:scale-[0.98] text-blue-800 text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-all cursor-pointer"
              >
                <History className="w-4 h-4 shrink-0" />
                <span>ดูประวัติการบันทึก</span>
              </button>
            </div>
          </div>
        ) : (
        <div className="space-y-4">
          {/* Locked Today Date & Logged-In Driver Strip + Live Summary Strip */}
          <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-4">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-3 pb-4 border-b border-slate-100">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:flex lg:items-end gap-3 flex-1">
                <div>
                  <label className="flex items-center gap-1.5 text-xs font-bold text-slate-600 mb-1.5">
                    <Lock className="w-3.5 h-3.5 text-slate-400" />
                    <span>วันที่บันทึก / วิ่งงาน (ล็อควันที่ปัจจุบัน)</span>
                  </label>
                  <div className="relative">
                    <Calendar className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      readOnly
                      disabled
                      value={formatThaiShortDate(selectedDate)}
                      aria-label="วันที่บันทึก (ล็อควันที่ปัจจุบัน)"
                      className="w-full sm:w-52 h-11 pl-9 pr-3 rounded-lg border border-slate-200 bg-slate-100 text-sm font-bold text-slate-700 cursor-not-allowed select-none"
                    />
                  </div>
                </div>

                <div className="min-w-0 sm:min-w-[220px]">
                  <label className="flex items-center gap-1.5 text-xs font-bold text-slate-600 mb-1.5">
                    <Lock className="w-3.5 h-3.5 text-slate-400" />
                    <span>ผู้ทำเอกสาร / พนักงานขับรถ</span>
                  </label>
                  <div className="relative">
                    <UserCheck className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      readOnly
                      disabled
                      value={lockedDriverName}
                      aria-label="ชื่อพนักงานขับรถผู้ทำเอกสาร"
                      className="w-full h-11 pl-9 pr-3 rounded-lg border border-slate-200 bg-slate-100 text-sm font-bold text-slate-700 cursor-not-allowed select-none"
                    />
                  </div>
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={handleSyncLatestDeliveryData}
                    className="w-full sm:w-auto h-11 px-3.5 rounded-xl sm:rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 active:scale-[0.98] text-blue-800 text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-all cursor-pointer"
                  >
                    <RefreshCw className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                    <span>ดึงสายวิ่งและยอดส่งจริงล่าสุด</span>
                  </button>
                </div>
              </div>

              <div className="text-xs text-slate-500 flex items-center gap-2 shrink-0">
                {existingSavedLog ? (
                  <>
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span className="font-semibold text-emerald-700">บันทึกแล้ว</span>
                  </>
                ) : (
                  <span>ฉบับร่างใหม่ · วันที่ {formatThaiShortDate(selectedDate)}</span>
                )}
              </div>
            </div>

            {/* 4-Column Quantitative KPI Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-3.5 py-2.5">
                <div className="text-[11px] font-semibold text-slate-500">ยอดส่งจริงรวม (3 ขนาด)</div>
                <div className="text-lg font-extrabold text-slate-900 tabular-nums mt-0.5">
                  {computedSummary.totalPacks.toLocaleString('th-TH')} แพ็ค
                </div>
                <div className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                  350ml: {computedSummary.total350} · 600ml: {computedSummary.total600} · 1500ml: {computedSummary.total1500}
                </div>
              </div>

              <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-3.5 py-2.5">
                <div className="text-[11px] font-semibold text-slate-500">ระยะทางวิ่งรวม</div>
                <div className="text-lg font-extrabold text-slate-900 tabular-nums mt-0.5">
                  {computedSummary.totalDistanceKm > 0
                    ? `${computedSummary.totalDistanceKm.toLocaleString('th-TH')} กม.`
                    : '-'}
                </div>
                <div className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                  ไป {computedSummary.firstStartMileage || '-'} → กลับ {computedSummary.lastEndMileage || '-'}
                </div>
              </div>

              <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-3.5 py-2.5">
                <div className="text-[11px] font-semibold text-slate-500">ค่าใช้จ่ายขนส่งรวม</div>
                <div className="text-lg font-extrabold text-slate-900 tabular-nums mt-0.5">
                  {computedSummary.totalExpenseAmount.toLocaleString('th-TH', { maximumFractionDigits: 2 })} บาท
                </div>
                <div className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                  น้ำมัน + ทางด่วน + จอดรถ + เบี้ยเลี้ยง + อื่นๆ
                </div>
              </div>

              <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-3.5 py-2.5">
                <div className="text-[11px] font-semibold text-slate-500">
                  {computedSummary.netBalance >= 0 ? 'เงินทอนคืนบริษัท' : 'ยอดเบิกเพิ่มสุทธิ'}
                </div>
                <div
                  className={`text-lg font-extrabold tabular-nums mt-0.5 ${
                    computedSummary.netBalance >= 0 ? 'text-emerald-700' : 'text-rose-700'
                  }`}
                >
                  {Math.abs(computedSummary.netBalance).toLocaleString('th-TH', { maximumFractionDigits: 2 })} บาท
                </div>
                <div className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                  เบิกไป {(computedSummary.cashAdvance + computedSummary.extraAdvance).toLocaleString('th-TH')} บาท
                </div>
              </div>
            </div>
          </div>

          {/* Section 1: Header Info (Vehicle Plate, Driver, Helper, Date) */}
          <div className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm sm:text-base font-bold text-slate-900">
                  1. ข้อมูลรถและผู้ปฏิบัติงาน
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  ดึงหมายเลขทะเบียนรถและชื่อพนักงานขับรถจากฐานข้อมูลอัตโนมัติ และเลือกชื่อเด็กติดรถได้จากรายชื่อพนักงาน
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  หมายเลขทะเบียนรถ
                </label>
                <div className="relative">
                  <Truck className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={formState.vehiclePlate}
                    onChange={(e) => updateFormField('vehiclePlate', e.target.value)}
                    placeholder="เช่น 2 ฒฮ 731"
                    className="w-full h-11 pl-9 pr-3 rounded-lg border border-slate-300 bg-white text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                  />
                </div>
              </div>

              <div>
                <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700 mb-1.5">
                  <Lock className="w-3.5 h-3.5 text-slate-400" />
                  <span>พนักงานขับรถ (ล็อคตามบัญชีที่เข้าใช้)</span>
                </label>
                <input
                  type="text"
                  readOnly
                  disabled
                  value={lockedDriverName}
                  className="w-full h-11 px-3 rounded-lg border border-slate-200 bg-slate-100 text-sm font-bold text-slate-700 cursor-not-allowed select-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  เด็กติดรถ
                </label>
                <select
                  value={normalizeStoredHelperName(formState.helperName)}
                  onChange={(e) => updateFormField('helperName', e.target.value)}
                  className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 cursor-pointer"
                >
                  <option value="">ไม่มีเด็กรถ</option>
                  {helperStaffOptions.map((helper) => (
                    <option key={helper.id} value={helper.name}>
                      {helper.name}
                    </option>
                  ))}
                  {(() => {
                    const currentHelper = normalizeStoredHelperName(formState.helperName);
                    if (
                      currentHelper &&
                      !helperStaffOptions.some((h) => h.name === currentHelper)
                    ) {
                      return (
                        <option value={currentHelper}>
                          {currentHelper} (บันทึกเดิม)
                        </option>
                      );
                    }
                    return null;
                  })()}
                </select>
              </div>

              <div>
                <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700 mb-1.5">
                  <Lock className="w-3.5 h-3.5 text-slate-400" />
                  <span>วันที่บนเอกสาร (ล็อควันที่ปัจจุบัน)</span>
                </label>
                <input
                  type="text"
                  readOnly
                  disabled
                  value={formatThaiShortDate(selectedDate)}
                  className="w-full h-11 px-3 rounded-lg border border-slate-200 bg-slate-100 text-sm font-bold text-slate-700 cursor-not-allowed select-none"
                />
              </div>
            </div>
          </div>

          {/* Section 2: Delivery Rows (Auto-populated routes & 3-size delivered packs, up to 7 rows) */}
          <div className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm sm:text-base font-bold text-slate-900">
                    2. รายการรับ-ส่งสินค้าประจำวัน ({formState.deliveryRows.length}/{MAX_DELIVERY_ROWS} แถว)
                  </h2>
                  <div className="flex items-center gap-1.5 text-[11px] font-bold">
                    <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200/80 tabular-nums">
                      ออนไลน์ {computedSummary.onlineRowCount} แถว
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-violet-50 text-violet-700 border border-violet-200/80 tabular-nums">
                      เซลล์ Pre-Order {computedSummary.preOrderRowCount} เที่ยว
                    </span>
                  </div>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  ดึงสายวิ่งงานและจำนวนแพ็คส่งสำเร็จจริงแยก 3 ขนาดอัตโนมัติ · ระบุประเภทงานแต่ละแถว (ออนไลน์ / เซลล์ Pre-Order) เพื่อนับจำนวนเที่ยวคำนวณเบี้ยเลี้ยงได้สูงสุด 7 แถว
                </p>
              </div>

              <button
                type="button"
                onClick={handleAddDeliveryRow}
                disabled={formState.deliveryRows.length >= MAX_DELIVERY_ROWS}
                className="w-full sm:w-auto h-11 sm:h-10 px-3.5 rounded-xl sm:rounded-lg bg-slate-900 hover:bg-slate-800 active:scale-[0.98] disabled:opacity-40 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-all cursor-pointer shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>เพิ่มแถวรายการ</span>
              </button>
            </div>

            {/* Synced Odometer Photos from Driver Daily Mileage Popup */}
            {(existingMileageMeta.startMileagePhoto || existingMileageMeta.endMileagePhoto) && (
              <div className="rounded-xl border border-slate-200 bg-slate-50/80 px-3.5 py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-700">
                  <Camera className="w-4 h-4 text-blue-600 shrink-0" />
                  <span>รูปถ่ายหน้าปัดเลขไมล์ประจำวัน (ซิงค์อัตโนมัติจากหน้างานจัดส่ง)</span>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  {existingMileageMeta.startMileagePhoto && (
                    <button
                      type="button"
                      onClick={() =>
                        setOdometerLightbox({
                          url: resolveOdometerPhotoSrc(existingMileageMeta.startMileagePhoto),
                          label: `รูปหน้าปัดไมล์ไป (${existingMileageMeta.startMileage || computedSummary.firstStartMileage || '-'} กม.)`,
                        })
                      }
                      className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white hover:border-blue-400 px-2 py-1.5 text-xs font-semibold text-slate-800 transition-colors cursor-pointer"
                    >
                      <img
                        src={resolveOdometerPhotoSrc(existingMileageMeta.startMileagePhoto)}
                        alt="รูปหน้าปัดไมล์ไป"
                        referrerPolicy="no-referrer"
                        className="w-9 h-9 rounded object-cover border border-slate-200 shrink-0"
                      />
                      <span className="tabular-nums text-left">
                        <span className="block text-[10px] text-slate-500">ไมล์ไป</span>
                        <span className="font-bold">
                          {existingMileageMeta.startMileage || computedSummary.firstStartMileage || '-'} กม.
                        </span>
                      </span>
                    </button>
                  )}
                  {existingMileageMeta.endMileagePhoto && (
                    <button
                      type="button"
                      onClick={() =>
                        setOdometerLightbox({
                          url: resolveOdometerPhotoSrc(existingMileageMeta.endMileagePhoto),
                          label: `รูปหน้าปัดไมล์กลับ (${existingMileageMeta.endMileage || computedSummary.lastEndMileage || '-'} กม.)`,
                        })
                      }
                      className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white hover:border-emerald-400 px-2 py-1.5 text-xs font-semibold text-slate-800 transition-colors cursor-pointer"
                    >
                      <img
                        src={resolveOdometerPhotoSrc(existingMileageMeta.endMileagePhoto)}
                        alt="รูปหน้าปัดไมล์กลับ"
                        referrerPolicy="no-referrer"
                        className="w-9 h-9 rounded object-cover border border-slate-200 shrink-0"
                      />
                      <span className="tabular-nums text-left">
                        <span className="block text-[10px] text-slate-500">ไมล์กลับ</span>
                        <span className="font-bold">
                          {existingMileageMeta.endMileage || computedSummary.lastEndMileage || '-'} กม.
                        </span>
                      </span>
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Desktop Table */}
            <div className="hidden lg:block overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-700">
                    <th className="py-2.5 px-2.5 text-center w-12">ลำดับ</th>
                    <th className="py-2.5 px-2.5 w-36">ประเภทงาน</th>
                    <th className="py-2.5 px-2.5 w-28">เลขไมล์ไป</th>
                    <th className="py-2.5 px-2.5 w-28">เลขไมล์กลับ</th>
                    <th className="py-2.5 px-2.5 w-32">เลขที่เอกสาร</th>
                    <th className="py-2.5 px-2.5 min-w-[200px]">ชื่อลูกค้า (สายวิ่งงาน)</th>
                    <th className="py-2.5 px-2.5 text-right w-24">IORA 350 ML</th>
                    <th className="py-2.5 px-2.5 text-right w-24">IORA 600 ML</th>
                    <th className="py-2.5 px-2.5 text-right w-24">IORA 1500 ML</th>
                    <th className="py-2.5 px-2 text-center w-12">ลบ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {formState.deliveryRows.map((row, idx) => {
                    const rowJobType = inferDeliveryRowJobType(row);
                    return (
                    <tr key={idx} className="hover:bg-slate-50/70">
                      <td className="py-2 px-2.5 text-center font-bold text-slate-600 tabular-nums">
                        {idx + 1}
                      </td>
                      <td className="py-2 px-2">
                        <select
                          value={rowJobType}
                          onChange={(e) =>
                            updateDeliveryRow(idx, 'jobType', e.target.value as DriverDeliveryRowJobType)
                          }
                          className={`w-full h-9 px-2 rounded-md border text-xs font-bold focus:outline-none focus:ring-2 cursor-pointer ${
                            rowJobType === 'sales_preorder'
                              ? 'border-violet-300 bg-violet-50 text-violet-800 focus:ring-violet-500/20 focus:border-violet-600'
                              : 'border-blue-200 bg-blue-50/50 text-blue-800 focus:ring-blue-500/20 focus:border-blue-600'
                          }`}
                        >
                          <option value="online">ออนไลน์</option>
                          <option value="sales_preorder">เซลล์ Pre-Order</option>
                        </select>
                      </td>
                      <td className="py-2 px-2">
                        <input
                          type="text"
                          inputMode="numeric"
                          value={row.startMileage}
                          onChange={(e) => updateDeliveryRow(idx, 'startMileage', e.target.value)}
                          placeholder="ไมล์ไป"
                          className="w-full h-9 px-2.5 rounded-md border border-slate-300 text-sm font-semibold tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                        />
                      </td>
                      <td className="py-2 px-2">
                        <input
                          type="text"
                          inputMode="numeric"
                          value={row.endMileage}
                          onChange={(e) => updateDeliveryRow(idx, 'endMileage', e.target.value)}
                          placeholder="ไมล์กลับ"
                          className="w-full h-9 px-2.5 rounded-md border border-slate-300 text-sm font-semibold tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                        />
                      </td>
                      <td className="py-2 px-2">
                        <input
                          type="text"
                          value={row.docNo}
                          onChange={(e) => updateDeliveryRow(idx, 'docNo', e.target.value)}
                          placeholder={rowJobType === 'sales_preorder' ? 'เลขที่บิล' : 'ถ้ามี'}
                          className="w-full h-9 px-2.5 rounded-md border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                        />
                      </td>
                      <td className="py-2 px-2">
                        <input
                          type="text"
                          value={row.customerRoute}
                          onChange={(e) => updateDeliveryRow(idx, 'customerRoute', e.target.value)}
                          placeholder={
                            rowJobType === 'sales_preorder'
                              ? 'ชื่อร้านค้า (จากออเดอร์)'
                              : 'เช่น ออนไลน์ (บางพลี)'
                          }
                          className="w-full h-9 px-2.5 rounded-md border border-slate-300 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                        />
                      </td>
                      <td className="py-2 px-2">
                        <input
                          type="number"
                          min={0}
                          value={row.qty350ml || ''}
                          onChange={(e) =>
                            updateDeliveryRow(idx, 'qty350ml', parseNumericInput(e.target.value))
                          }
                          placeholder="0"
                          className="w-full h-9 px-2 rounded-md border border-slate-300 text-right text-sm font-bold tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                        />
                      </td>
                      <td className="py-2 px-2">
                        <input
                          type="number"
                          min={0}
                          value={row.qty600ml || ''}
                          onChange={(e) =>
                            updateDeliveryRow(idx, 'qty600ml', parseNumericInput(e.target.value))
                          }
                          placeholder="0"
                          className="w-full h-9 px-2 rounded-md border border-slate-300 text-right text-sm font-bold tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                        />
                      </td>
                      <td className="py-2 px-2">
                        <input
                          type="number"
                          min={0}
                          value={row.qty1500ml || ''}
                          onChange={(e) =>
                            updateDeliveryRow(idx, 'qty1500ml', parseNumericInput(e.target.value))
                          }
                          placeholder="0"
                          className="w-full h-9 px-2 rounded-md border border-slate-300 text-right text-sm font-bold tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                        />
                      </td>
                      <td className="py-2 px-2 text-center">
                        <button
                          type="button"
                          onClick={() => handleRemoveDeliveryRow(idx)}
                          title="ลบแถวนี้"
                          aria-label={`ลบแถวที่ ${idx + 1}`}
                          className="w-8 h-8 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 inline-flex items-center justify-center transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="bg-slate-50 border-t border-slate-200 font-bold text-xs text-slate-800">
                    <td colSpan={6} className="py-2.5 px-3 text-right">
                      รวมยอดส่งจริงทั้งหมด
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums text-sm">
                      {computedSummary.total350.toLocaleString('th-TH')}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums text-sm">
                      {computedSummary.total600.toLocaleString('th-TH')}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums text-sm">
                      {computedSummary.total1500.toLocaleString('th-TH')}
                    </td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* Mobile Stacked Cards (Touch-Friendly >= 44px targets) */}
            <div className="lg:hidden space-y-3">
              {formState.deliveryRows.map((row, idx) => {
                const rowJobType = inferDeliveryRowJobType(row);
                return (
                <div
                  key={idx}
                  className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-700">ลำดับที่ {idx + 1}</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveDeliveryRow(idx)}
                      className="h-8 px-2.5 rounded-md text-xs font-semibold text-rose-600 hover:bg-rose-50 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>ลบแถว</span>
                    </button>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      ประเภทงาน
                    </label>
                    <select
                      value={rowJobType}
                      onChange={(e) =>
                        updateDeliveryRow(idx, 'jobType', e.target.value as DriverDeliveryRowJobType)
                      }
                      className={`w-full h-11 px-3 rounded-lg border text-sm font-bold cursor-pointer ${
                        rowJobType === 'sales_preorder'
                          ? 'border-violet-300 bg-violet-50 text-violet-800'
                          : 'border-blue-200 bg-blue-50/60 text-blue-800'
                      }`}
                    >
                      <option value="online">งานออนไลน์</option>
                      <option value="sales_preorder">งานเซลล์ Pre-Order (นับเป็น 1 เที่ยว)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      {rowJobType === 'sales_preorder' ? 'ชื่อร้านค้า / ลูกค้า' : 'ชื่อลูกค้า / สายวิ่งงาน'}
                    </label>
                    <input
                      type="text"
                      value={row.customerRoute}
                      onChange={(e) => updateDeliveryRow(idx, 'customerRoute', e.target.value)}
                      placeholder={
                        rowJobType === 'sales_preorder'
                          ? 'ชื่อร้านค้า (จากออเดอร์)'
                          : 'เช่น ออนไลน์ (บางพลี)'
                      }
                      className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm font-semibold"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        เลขไมล์ไป
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={row.startMileage}
                        onChange={(e) => updateDeliveryRow(idx, 'startMileage', e.target.value)}
                        placeholder="เลขไมล์ไป"
                        className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm font-semibold tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        เลขไมล์กลับ
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={row.endMileage}
                        onChange={(e) => updateDeliveryRow(idx, 'endMileage', e.target.value)}
                        placeholder="เลขไมล์กลับ"
                        className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm font-semibold tabular-nums"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      {rowJobType === 'sales_preorder' ? 'เลขที่เอกสาร (เลขที่บิล)' : 'เลขที่เอกสาร (ถ้ามี)'}
                    </label>
                    <input
                      type="text"
                      value={row.docNo}
                      onChange={(e) => updateDeliveryRow(idx, 'docNo', e.target.value)}
                      placeholder={rowJobType === 'sales_preorder' ? 'เลขที่บิล' : 'เลขที่เอกสาร'}
                      className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm"
                    />
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        IORA 350 ML
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={row.qty350ml || ''}
                        onChange={(e) =>
                          updateDeliveryRow(idx, 'qty350ml', parseNumericInput(e.target.value))
                        }
                        placeholder="0"
                        className="w-full h-11 px-2.5 rounded-lg border border-slate-300 bg-white text-right text-sm font-bold tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        IORA 600 ML
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={row.qty600ml || ''}
                        onChange={(e) =>
                          updateDeliveryRow(idx, 'qty600ml', parseNumericInput(e.target.value))
                        }
                        placeholder="0"
                        className="w-full h-11 px-2.5 rounded-lg border border-slate-300 bg-white text-right text-sm font-bold tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        IORA 1500 ML
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={row.qty1500ml || ''}
                        onChange={(e) =>
                          updateDeliveryRow(idx, 'qty1500ml', parseNumericInput(e.target.value))
                        }
                        placeholder="0"
                        className="w-full h-11 px-2.5 rounded-lg border border-slate-300 bg-white text-right text-sm font-bold tabular-nums"
                      />
                    </div>
                  </div>
                </div>
                );
              })}
            </div>
          </div>

          {/* Section 3: Transport Expenses (Exact 8 Fields from Paper Form) */}
          <div className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-4">
            <div>
              <h2 className="text-sm sm:text-base font-bold text-slate-900">
                3. คิดค่าใช้จ่ายขนส่ง (8 หัวข้อตามแบบฟอร์ม)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                กรอกเฉพาะรายการที่มีค่าใช้จ่าย ช่องที่ว่างจะเว้นว่างไว้บนเอกสารสั่งพิมพ์
              </p>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  เบิกเงินไป (บาท)
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  value={formState.cashAdvance}
                  onChange={(e) => updateFormField('cashAdvance', e.target.value)}
                  placeholder="0"
                  className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-right text-sm font-bold tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  เติมน้ำมัน (บาท)
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  value={formState.fuelCost}
                  onChange={(e) => updateFormField('fuelCost', e.target.value)}
                  placeholder="0"
                  className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-right text-sm font-bold tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  เลขไมล์เติม
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={formState.fuelMileage}
                  onChange={(e) => updateFormField('fuelMileage', e.target.value)}
                  placeholder="เลขไมล์ขณะเติม"
                  className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-right text-sm font-bold tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  ค่าทางด่วน (บาท)
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  value={formState.tollFee}
                  onChange={(e) => updateFormField('tollFee', e.target.value)}
                  placeholder="0"
                  className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-right text-sm font-bold tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  ค่าที่จอดรถ (บาท)
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  value={formState.parkingFee}
                  onChange={(e) => updateFormField('parkingFee', e.target.value)}
                  placeholder="0"
                  className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-right text-sm font-bold tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  เบี้ยเลี้ยง (บาท)
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  value={formState.allowanceFee}
                  onChange={(e) => updateFormField('allowanceFee', e.target.value)}
                  placeholder="0"
                  className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-right text-sm font-bold tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  เบิกเพิ่ม (บาท)
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  value={formState.extraAdvance}
                  onChange={(e) => updateFormField('extraAdvance', e.target.value)}
                  placeholder="0"
                  className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-right text-sm font-bold tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  อื่นๆ (บาท)
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  value={formState.otherExpense}
                  onChange={(e) => updateFormField('otherExpense', e.target.value)}
                  placeholder="0"
                  className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-right text-sm font-bold tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                />
              </div>
            </div>

            {/* Action Footer */}
            <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
              <div className="text-xs text-slate-500">
                ขนาดเอกสารพิมพ์: <strong className="text-slate-700">A4 แนวตั้ง (ครึ่งบนของหน้ากระดาษ)</strong>
              </div>

              <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPreviewRecord(buildRecordFromForm())}
                  className="h-11 px-3 sm:px-4 rounded-xl sm:rounded-lg border border-slate-300 bg-white hover:bg-slate-50 active:scale-[0.98] text-slate-800 text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 sm:gap-2 whitespace-nowrap transition-all cursor-pointer"
                >
                  <Eye className="w-4 h-4 shrink-0" />
                  <span>ดูตัวอย่าง</span>
                </button>

                <button
                  type="button"
                  onClick={async () => {
                    const saved = await handleSaveRecord();
                    if (saved) await handlePrintRecord(saved);
                  }}
                  disabled={isSaving}
                  className="h-11 px-3 sm:px-4 rounded-xl sm:rounded-lg border border-slate-900 bg-white hover:bg-slate-100 active:scale-[0.98] text-slate-900 text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 sm:gap-2 whitespace-nowrap transition-all cursor-pointer disabled:opacity-50"
                >
                  <Printer className="w-4 h-4 shrink-0" />
                  <span>บันทึกและพิมพ์</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleSaveRecord()}
                  disabled={isSaving}
                  className="col-span-2 sm:col-span-1 h-12 sm:h-11 px-5 rounded-xl sm:rounded-lg bg-blue-600 hover:bg-blue-700 active:scale-[0.98] disabled:opacity-50 text-white text-sm font-bold inline-flex items-center justify-center gap-2 whitespace-nowrap shadow-sm shadow-blue-600/20 transition-all cursor-pointer"
                >
                  {isSaving ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Save className="w-4 h-4" />
                  )}
                  <span>บันทึกข้อมูล</span>
                </button>
              </div>
            </div>
          </div>
        </div>
        )
      ) : (
        /* Tab 2: History List (Mobile Cards + Desktop Table) */
        <div className="bg-white rounded-2xl sm:rounded-xl border border-slate-200 p-3.5 sm:p-5 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 sm:gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="ค้นหาทะเบียนรถ, ชื่อคนขับ, เด็กติดรถ, สายวิ่ง..."
                className="w-full h-11 sm:h-10 pl-9 pr-3 rounded-xl sm:rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="date"
                value={historyDateFilter}
                onChange={(e) => setHistoryDateFilter(e.target.value)}
                aria-label="กรองตามวันที่"
                className="h-11 sm:h-10 flex-1 sm:flex-initial px-3 rounded-xl sm:rounded-lg border border-slate-300 text-sm sm:text-xs font-semibold text-slate-800"
              />
              {historyDateFilter && (
                <button
                  type="button"
                  onClick={() => setHistoryDateFilter('')}
                  className="h-11 sm:h-10 px-3 rounded-xl sm:rounded-lg border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  ทุกวัน
                </button>
              )}

              {canViewAllDrivers && (
                <select
                  value={historyDriverFilter}
                  onChange={(e) => setHistoryDriverFilter(e.target.value)}
                  aria-label="กรองตามพนักงานขับรถ"
                  className="h-11 sm:h-10 w-full sm:w-auto px-3 rounded-xl sm:rounded-lg border border-slate-300 text-sm sm:text-xs font-semibold text-slate-800 bg-white"
                >
                  <option value="__all__">พนักงานขับรถทุกคน</option>
                  {driverOptions.map((opt) => (
                    <option key={opt.key} value={opt.key}>
                      {opt.driverName}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          {visibleHistoryLogs.length === 0 ? (
            <div className="py-12 sm:py-14 text-center space-y-2 border border-dashed border-slate-200 rounded-xl px-4">
              <FileText className="w-8 h-8 text-slate-300 mx-auto" />
              <div className="text-sm font-bold text-slate-700">ยังไม่มีประวัติการบันทึก</div>
              <p className="text-xs text-slate-500">
                เมื่อบันทึกใบตรวจสอบการรับ-ส่งสินค้าประจำวัน รายการจะแสดงที่นี่เพื่อให้ดูย้อนหลังหรือสั่งพิมพ์ซ้ำได้
              </p>
              <button
                type="button"
                onClick={() => setActiveSubTab('form')}
                className="mt-2 h-11 sm:h-10 px-4 rounded-xl sm:rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
              >
                ไปหน้าบันทึกข้อมูลวันนี้
              </button>
            </div>
          ) : (
            <>
              {/* Mobile Stacked History Cards */}
              <div className="lg:hidden space-y-3">
                {visibleHistoryLogs.map((rec) => (
                  <article
                    key={rec.logId}
                    className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums">
                          <span className="text-xs font-extrabold text-slate-900">
                            {formatThaiShortDate(rec.logDate)}
                          </span>
                          <span className="text-slate-300">·</span>
                          <span className="text-xs font-bold text-blue-700">
                            {rec.vehiclePlate || '-'}
                          </span>
                        </div>
                        <p className="text-sm font-bold text-slate-900 mt-0.5 truncate">
                          {rec.driverName || '-'}
                          {rec.helperName ? (
                            <span className="text-xs font-normal text-slate-500">
                              {' '}· เด็กติดรถ {rec.helperName}
                            </span>
                          ) : null}
                        </p>
                      </div>
                      <div className="text-right shrink-0 tabular-nums">
                        <div className="text-[11px] font-semibold text-slate-500">ค่าใช้จ่ายรวม</div>
                        <div className="text-base font-extrabold text-slate-900">
                          {rec.totalExpenseAmount.toLocaleString('th-TH', { maximumFractionDigits: 2 })} ฿
                        </div>
                      </div>
                    </div>

                    {rec.assignedRoutesSummary && (
                      <p className="text-xs text-slate-700 bg-white rounded-lg border border-slate-200/80 px-2.5 py-2 leading-snug">
                        <span className="font-bold text-slate-500">สายวิ่ง: </span>
                        {rec.assignedRoutesSummary}
                      </p>
                    )}

                    <div className="grid grid-cols-2 gap-2 text-xs tabular-nums">
                      <div className="rounded-lg bg-white border border-slate-200/80 px-2.5 py-2">
                        <div className="text-[10px] font-semibold text-slate-500">แพ็ค (350/600/1500)</div>
                        <div className="font-extrabold text-slate-900 mt-0.5">
                          {rec.total350ml} / {rec.total600ml} / {rec.total1500ml}
                        </div>
                      </div>
                      <div className="rounded-lg bg-white border border-slate-200/80 px-2.5 py-2">
                        <div className="text-[10px] font-semibold text-slate-500">เลขไมล์ (กม.)</div>
                        <div className="font-extrabold text-slate-900 mt-0.5 truncate">
                          {rec.startMileage || rec.endMileage
                            ? `${rec.startMileage || '-'} → ${rec.endMileage || '-'}`
                            : '-'}
                        </div>
                        {(() => {
                          const recMeta = extractMileageMetaFromExpenseLog(rec);
                          if (!recMeta.startMileagePhoto && !recMeta.endMileagePhoto) return null;
                          return (
                            <div className="flex items-center gap-1.5 mt-1.5">
                              {recMeta.startMileagePhoto && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setOdometerLightbox({
                                      url: resolveOdometerPhotoSrc(recMeta.startMileagePhoto),
                                      label: `รูปหน้าปัดไมล์ไป · ${rec.driverName} (${rec.startMileage || '-'} กม.)`,
                                    })
                                  }
                                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:underline cursor-pointer"
                                >
                                  <Camera className="w-3 h-3" />
                                  <span>รูปไป</span>
                                </button>
                              )}
                              {recMeta.endMileagePhoto && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setOdometerLightbox({
                                      url: resolveOdometerPhotoSrc(recMeta.endMileagePhoto),
                                      label: `รูปหน้าปัดไมล์กลับ · ${rec.driverName} (${rec.endMileage || '-'} กม.)`,
                                    })
                                  }
                                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 hover:underline cursor-pointer"
                                >
                                  <Camera className="w-3 h-3" />
                                  <span>รูปกลับ</span>
                                </button>
                              )}
                            </div>
                          );
                        })()}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 pt-1">
                      {isOwnTodayRecord(rec) && !isDriverExpenseLogSubmitted(rec) && (
                        <button
                          type="button"
                          onClick={() => handleOpenHistoryForEdit(rec)}
                          className="h-11 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 active:scale-[0.98] text-slate-800 text-xs font-bold transition-all cursor-pointer"
                        >
                          แก้ไข
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setPreviewRecord(rec)}
                        className="flex-1 h-11 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 active:scale-[0.98] text-slate-800 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                      >
                        <Eye className="w-4 h-4" />
                        <span>ดูตัวอย่าง</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handlePrintRecord(rec)}
                        className="flex-1 h-11 px-3 rounded-xl bg-slate-900 hover:bg-slate-800 active:scale-[0.98] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                      >
                        <Printer className="w-4 h-4" />
                        <span>สั่งพิมพ์</span>
                      </button>
                      {canViewAllDrivers && (
                        <button
                          type="button"
                          disabled={deletingLogId === rec.logId}
                          onClick={() => void handleDeleteLog(rec)}
                          title="ลบรายการ"
                          aria-label="ลบรายการ"
                          className="w-11 h-11 rounded-xl border border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100 active:scale-95 inline-flex items-center justify-center shrink-0 transition-all cursor-pointer disabled:opacity-40"
                        >
                          {deletingLogId === rec.logId ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <Trash2 className="w-4 h-4" />
                          )}
                        </button>
                      )}
                    </div>
                  </article>
                ))}
              </div>

              {/* Desktop History Table */}
              <div className="hidden lg:block overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-700">
                      <th className="py-2.5 px-3 whitespace-nowrap">วันที่</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">ทะเบียนรถ</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">พนักงานขับรถ / เด็กติดรถ</th>
                      <th className="py-2.5 px-3">สายวิ่งงาน</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">350 / 600 / 1500</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">เลขไมล์ (กม.)</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">ค่าใช้จ่ายรวม</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">จัดการ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-xs sm:text-sm">
                    {visibleHistoryLogs.map((rec) => (
                      <tr key={rec.logId} className="hover:bg-slate-50/80">
                        <td className="py-2.5 px-3 font-semibold text-slate-900 whitespace-nowrap tabular-nums">
                          {formatThaiShortDate(rec.logDate)}
                        </td>
                        <td className="py-2.5 px-3 font-bold text-slate-800 whitespace-nowrap">
                          {rec.vehiclePlate || '-'}
                        </td>
                        <td className="py-2.5 px-3 text-slate-800">
                          <div className="font-semibold">{rec.driverName || '-'}</div>
                          {rec.helperName && (
                            <div className="text-[11px] text-slate-500">เด็กติดรถ: {rec.helperName}</div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-slate-700 max-w-[240px] truncate">
                          {rec.assignedRoutesSummary || '-'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-semibold tabular-nums whitespace-nowrap text-slate-800">
                          {rec.total350ml} / {rec.total600ml} / {rec.total1500ml}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap text-slate-700">
                          {rec.startMileage || rec.endMileage ? (
                            <div className="flex flex-col items-end gap-1">
                              <div>
                                <span className="font-semibold">
                                  {rec.startMileage || '-'} → {rec.endMileage || '-'}
                                </span>
                                {rec.totalDistanceKm > 0 && (
                                  <div className="text-[11px] text-slate-500">
                                    ({rec.totalDistanceKm.toLocaleString('th-TH')} กม.)
                                  </div>
                                )}
                              </div>
                              {(() => {
                                const recMeta = extractMileageMetaFromExpenseLog(rec);
                                if (!recMeta.startMileagePhoto && !recMeta.endMileagePhoto) return null;
                                return (
                                  <div className="inline-flex items-center gap-1.5">
                                    {recMeta.startMileagePhoto && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setOdometerLightbox({
                                            url: resolveOdometerPhotoSrc(recMeta.startMileagePhoto),
                                            label: `รูปหน้าปัดไมล์ไป · ${rec.driverName} (${rec.startMileage || '-'} กม.)`,
                                          })
                                        }
                                        title="ดูรูปหน้าปัดไมล์ไป"
                                        className="w-6 h-6 rounded overflow-hidden border border-slate-200 hover:border-blue-500 cursor-pointer"
                                      >
                                        <img
                                          src={resolveOdometerPhotoSrc(recMeta.startMileagePhoto)}
                                          alt="รูปหน้าปัดไมล์ไป"
                                          referrerPolicy="no-referrer"
                                          className="w-full h-full object-cover"
                                        />
                                      </button>
                                    )}
                                    {recMeta.endMileagePhoto && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setOdometerLightbox({
                                            url: resolveOdometerPhotoSrc(recMeta.endMileagePhoto),
                                            label: `รูปหน้าปัดไมล์กลับ · ${rec.driverName} (${rec.endMileage || '-'} กม.)`,
                                          })
                                        }
                                        title="ดูรูปหน้าปัดไมล์กลับ"
                                        className="w-6 h-6 rounded overflow-hidden border border-slate-200 hover:border-emerald-500 cursor-pointer"
                                      >
                                        <img
                                          src={resolveOdometerPhotoSrc(recMeta.endMileagePhoto)}
                                          alt="รูปหน้าปัดไมล์กลับ"
                                          referrerPolicy="no-referrer"
                                          className="w-full h-full object-cover"
                                        />
                                      </button>
                                    )}
                                  </div>
                                );
                              })()}
                            </div>
                          ) : (
                            '-'
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-bold tabular-nums whitespace-nowrap text-slate-900">
                          {rec.totalExpenseAmount.toLocaleString('th-TH', { maximumFractionDigits: 2 })} บาท
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {isOwnTodayRecord(rec) && !isDriverExpenseLogSubmitted(rec) && (
                              <button
                                type="button"
                                onClick={() => handleOpenHistoryForEdit(rec)}
                                className="h-8 px-2.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold cursor-pointer"
                              >
                                แก้ไข
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setPreviewRecord(rec)}
                              className="h-8 px-2.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>ดู</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handlePrintRecord(rec)}
                              className="h-8 px-2.5 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Printer className="w-3.5 h-3.5" />
                              <span>พิมพ์</span>
                            </button>
                            {canViewAllDrivers && (
                              <button
                                type="button"
                                disabled={deletingLogId === rec.logId}
                                onClick={() => void handleDeleteLog(rec)}
                                title="ลบรายการ"
                                aria-label="ลบรายการ"
                                className="w-8 h-8 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 inline-flex items-center justify-center cursor-pointer disabled:opacity-40"
                              >
                                {deletingLogId === rec.logId ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Trash2 className="w-3.5 h-3.5" />
                                )}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* Print Preview Modal */}
      {previewRecord && (
        <div
          className="fixed inset-0 z-[1300] bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-label="ตัวอย่างใบตรวจสอบการรับ-ส่งสินค้าประจำวัน"
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm sm:text-base font-bold text-slate-900">
                  ตัวอย่างเอกสารสั่งพิมพ์ (A4 แนวตั้ง · ครึ่งบนของหน้ากระดาษ)
                </h3>
                <p className="text-xs text-slate-500">
                  ทะเบียนรถ {previewRecord.vehiclePlate || '-'} · {previewRecord.driverName || '-'} · วันที่{' '}
                  {formatThaiShortDate(previewRecord.logDate)}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handlePrintRecord(previewRecord)}
                  className="h-9 px-3.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>สั่งพิมพ์</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewRecord(null)}
                  aria-label="ปิดหน้าต่างตัวอย่าง"
                  className="w-9 h-9 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-600 inline-flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 min-h-0 bg-slate-100 p-3 overflow-auto">
              <iframe
                title="ตัวอย่างใบตรวจสอบการรับ-ส่งสินค้าประจำวัน"
                srcDoc={previewHtml}
                className="w-full min-h-[560px] h-[66vh] rounded-lg border border-slate-300 bg-white"
              />
            </div>
          </div>
        </div>
      )}

      {/* Odometer Photo Lightbox Modal */}
      {odometerLightbox && (
        <div
          className="fixed inset-0 z-[1350] bg-slate-950/85 backdrop-blur-xs flex flex-col items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={odometerLightbox.label}
          onClick={() => setOdometerLightbox(null)}
        >
          <button
            type="button"
            onClick={() => setOdometerLightbox(null)}
            aria-label="ปิดรูปภาพ"
            className="fixed top-4 right-4 min-h-[44px] min-w-[44px] rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-6 h-6" />
          </button>
          <div
            className="max-w-3xl w-full flex flex-col items-center gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="text-xs sm:text-sm font-bold text-white text-center tabular-nums">
              {odometerLightbox.label}
            </p>
            <img
              src={odometerLightbox.url}
              alt={odometerLightbox.label}
              referrerPolicy="no-referrer"
              className="max-w-full max-h-[80vh] rounded-2xl shadow-2xl object-contain"
            />
          </div>
        </div>
      )}
    </div>
  );
};
