import type { RealtimeChannel } from '@supabase/supabase-js';
import { getSupabaseClient, isSupabaseConfigured } from './supabaseClient';
import type {
  DriverDailyDeliveryRow,
  DriverDailyExpenseLogRecord,
  OnlineCustomerCase,
  OnlineCustomerCasePlatform,
  OnlineCustomerCaseStatus,
  OnlineCustomerCaseTabType,
  OnlineDeliveryPodRecord,
  OnlineDeliveryPodStatus,
} from '../types';
import {
  parseOnlineStatusFromThai,
  type OnlineDeliveryStatus,
  type OnlineOrderRawRow,
  type OnlinePostalRouteMapping,
} from '../utils/onlineOrderCsv';
import type { ShopeeTaxInvoiceItem, ShopeeTaxInvoiceRecord } from '../utils/shopeeTaxInvoice';
import { isMissingTableError, toSafeNumber } from '../utils/supabaseHelpers';

/* ============================================================================
 * Total_DB_Online -> Supabase Service Layer (8 Tables + Multiplexed Realtime)
 * ========================================================================== */

export type OnlineOpsTableKey =
  | 'online_delivery_plan'
  | 'sales_delivery_plan'
  | 'online_postal_routes'
  | 'online_delivery_pods'
  | 'online_address_pins'
  | 'online_tax_invoices'
  | 'online_customer_cases'
  | 'driver_daily_expense_logs';

export type OnlineOpsTableGroup = 'plan' | 'driver' | 'customer';

export type DeliveryPlanTableName = 'online_delivery_plan' | 'sales_delivery_plan';

export interface OnlineOpsTableSpec {
  key: OnlineOpsTableKey;
  labelTh: string;
  sheetsTabLabel: string;
  primaryKey: string;
  group: OnlineOpsTableGroup;
}

export const ONLINE_OPS_TABLE_SPECS: OnlineOpsTableSpec[] = [
  {
    key: 'online_delivery_plan',
    labelTh: 'แผนจัดส่งออนไลน์',
    sheetsTabLabel: 'OnlineDeliveryPlan',
    primaryKey: 'id',
    group: 'plan',
  },
  {
    key: 'sales_delivery_plan',
    labelTh: 'แผนจัดส่งงานฝ่ายขาย',
    sheetsTabLabel: 'SalesDeliveryPlan',
    primaryKey: 'id',
    group: 'plan',
  },
  {
    key: 'online_postal_routes',
    labelTh: 'สายจัดส่งตามรหัสไปรษณีย์',
    sheetsTabLabel: 'OnlinePostalRoutes',
    primaryKey: 'postal_code',
    group: 'plan',
  },
  {
    key: 'online_delivery_pods',
    labelTh: 'หลักฐานจัดส่งคนขับ (POD)',
    sheetsTabLabel: 'OnlineDeliveryPOD',
    primaryKey: 'id',
    group: 'driver',
  },
  {
    key: 'driver_daily_expense_logs',
    labelTh: 'ค่าใช้จ่ายและไมล์รายวันคนขับ',
    sheetsTabLabel: 'DriverDailyExpenseLog',
    primaryKey: 'log_id',
    group: 'driver',
  },
  {
    key: 'online_address_pins',
    labelTh: 'หมุดพิกัดที่อยู่จัดส่ง',
    sheetsTabLabel: 'OnlineAddressPins',
    primaryKey: 'address_key',
    group: 'customer',
  },
  {
    key: 'online_tax_invoices',
    labelTh: 'ข้อมูลใบกำกับภาษีออนไลน์',
    sheetsTabLabel: 'OnlineTaxInvoices',
    primaryKey: 'order_number',
    group: 'customer',
  },
  {
    key: 'online_customer_cases',
    labelTh: 'เคสและข้อร้องเรียนลูกค้าออนไลน์',
    sheetsTabLabel: 'OnlineCustomerCases',
    primaryKey: 'id',
    group: 'customer',
  },
];

export interface SupabaseOnlineOpsAddressPinRecord {
  addressKey: string;
  lat: number;
  lng: number;
  formattedAddress: string;
  approximate: boolean;
  manualPin: boolean;
  updatedAt: string;
  sheetsRowIndex?: number;
}

export interface SupabaseOnlineOpsReadyState {
  configured: boolean;
  schemaReady: boolean;
  activePrimary: boolean;
  missingTables: OnlineOpsTableKey[];
  tableCounts: Record<OnlineOpsTableKey, number>;
  error?: string;
}

const ACTIVATION_FLAG_KEY = 'iora_supabase_online_ops_activated_v1';
const ONLINE_OPS_PRIMARY_SESSION_CACHE_KEY = 'iora_sb_online_ops_primary_ok_v1';
const READY_CACHE_TTL_MS = 6 * 60 * 60_000; // 6 hours — migration modal uses forceRefresh=true

let cachedReadyState: SupabaseOnlineOpsReadyState | null = null;
let cachedReadyTs = 0;
let cachedOnlineOpsPrimaryOkTs = 0;
let inFlightOnlineOpsCheck: Promise<SupabaseOnlineOpsReadyState> | null = null;
let inFlightOnlineOpsPrimaryProbe: Promise<boolean> | null = null;

function readOnlineOpsPrimarySessionCache(): boolean {
  if (
    cachedOnlineOpsPrimaryOkTs > 0 &&
    Date.now() - cachedOnlineOpsPrimaryOkTs < READY_CACHE_TTL_MS
  ) {
    return true;
  }
  try {
    if (typeof sessionStorage === 'undefined') return false;
    const raw = sessionStorage.getItem(ONLINE_OPS_PRIMARY_SESSION_CACHE_KEY);
    if (!raw) return false;
    const ts = Number(raw);
    if (Number.isFinite(ts) && Date.now() - ts < READY_CACHE_TTL_MS) {
      cachedOnlineOpsPrimaryOkTs = ts;
      return true;
    }
  } catch {
    // ignore storage errors
  }
  return false;
}

function writeOnlineOpsPrimarySessionCache(): void {
  const now = Date.now();
  cachedOnlineOpsPrimaryOkTs = now;
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(ONLINE_OPS_PRIMARY_SESSION_CACHE_KEY, String(now));
    }
  } catch {
    // ignore storage errors
  }
}

function makeEmptyCounts(): Record<OnlineOpsTableKey, number> {
  return {
    online_delivery_plan: -1,
    sales_delivery_plan: -1,
    online_postal_routes: -1,
    online_delivery_pods: -1,
    online_address_pins: -1,
    online_tax_invoices: -1,
    online_customer_cases: -1,
    driver_daily_expense_logs: -1,
  };
}

function readActivationFlag(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(ACTIVATION_FLAG_KEY) === 'true';
  } catch {
    return false;
  }
}

export function markSupabaseOnlineOpsActivated(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(ACTIVATION_FLAG_KEY, 'true');
    }
  } catch {
    // ignore storage errors
  }
  resetSupabaseOnlineOpsReadyCache();
}

export function resetSupabaseOnlineOpsReadyCache(): void {
  cachedReadyState = null;
  cachedReadyTs = 0;
  cachedOnlineOpsPrimaryOkTs = 0;
  inFlightOnlineOpsCheck = null;
  inFlightOnlineOpsPrimaryProbe = null;
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(ONLINE_OPS_PRIMARY_SESSION_CACHE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

function toSafeText(value: unknown, maxLen = 1000): string {
  const s = String(value ?? '').trim();
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function toSafeInt(value: unknown, fallback = 0): number {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? n : fallback;
}

function toSafeOptionalCoord(value: unknown, min: number, max: number): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return Number(n.toFixed(7));
}

function normalizeDeliveryStatus(raw: unknown): OnlineDeliveryStatus {
  const s = String(raw ?? '').trim().toLowerCase();
  if (
    s === 'unassigned' ||
    s === 'pending' ||
    s === 'delivering' ||
    s === 'completed' ||
    s === 'cancelled' ||
    s === 'deferred' ||
    s === 'carryover' ||
    s === 'mc_inbox'
  ) {
    return s;
  }
  return parseOnlineStatusFromThai(String(raw ?? ''));
}

function normalizePodStatus(raw: unknown): OnlineDeliveryPodStatus {
  const s = String(raw ?? '').trim().toLowerCase();
  if (s === 'completed' || s.includes('สำเร็จ')) return 'completed';
  if (s === 'cancelled' || s.includes('ยกเลิก') || s.includes('ตีกลับ')) return 'cancelled';
  return 'deferred';
}

function normalizeCaseTabType(raw: unknown): OnlineCustomerCaseTabType {
  const s = String(raw ?? '').trim().toLowerCase();
  if (s === 'pending_fix' || s === 'complaint') return s;
  return 'daily';
}

function normalizeCasePlatform(raw: unknown): OnlineCustomerCasePlatform {
  const s = String(raw ?? '').trim().toLowerCase();
  if (s === 'lazada') return 'Lazada';
  if (s === 'tiktok') return 'Tiktok';
  if (s === 'lineoa' || s === 'line oa' || s === 'line') return 'LineOA';
  if (s === 'thaimart') return 'Thaimart';
  return 'Shopee';
}

function normalizeCaseStatus(raw: unknown): OnlineCustomerCaseStatus | '' {
  const s = String(raw ?? '').trim();
  if (
    s === 'กำลังแก้ไข' ||
    s === 'แก้ไขสำเร็จ' ||
    s === 'หลุดส่ง' ||
    s === 'ขนส่งไม่โทร' ||
    s === 'ลูกค้าไม่พอใจ'
  ) {
    return s;
  }
  return '';
}

/* ============================================================================
 * Readiness Check (All 8 Tables)
 * ========================================================================== */

export async function checkSupabaseOnlineOpsReady(
  forceRefresh = false
): Promise<SupabaseOnlineOpsReadyState> {
  if (!forceRefresh && cachedReadyState && Date.now() - cachedReadyTs < READY_CACHE_TTL_MS) {
    return cachedReadyState;
  }

  if (!forceRefresh && inFlightOnlineOpsCheck) {
    return inFlightOnlineOpsCheck;
  }

  const run = async (): Promise<SupabaseOnlineOpsReadyState> => {
    const emptyCounts = makeEmptyCounts();
    if (!isSupabaseConfigured) {
      const res: SupabaseOnlineOpsReadyState = {
        configured: false,
        schemaReady: false,
        activePrimary: false,
        missingTables: ONLINE_OPS_TABLE_SPECS.map((s) => s.key),
        tableCounts: emptyCounts,
        error: 'ยังไม่ได้ตั้งค่าการเชื่อมต่อ Supabase',
      };
      cachedReadyState = res;
      cachedReadyTs = Date.now();
      return res;
    }

    const supabase = getSupabaseClient();
    if (!supabase) {
      const res: SupabaseOnlineOpsReadyState = {
        configured: false,
        schemaReady: false,
        activePrimary: false,
        missingTables: ONLINE_OPS_TABLE_SPECS.map((s) => s.key),
        tableCounts: emptyCounts,
        error: 'ไม่สามารถเริ่มต้น Supabase Client ได้',
      };
      cachedReadyState = res;
      cachedReadyTs = Date.now();
      return res;
    }

    const missingTables: OnlineOpsTableKey[] = [];
    const tableCounts: Record<OnlineOpsTableKey, number> = makeEmptyCounts();
    let firstError: string | undefined;

    await Promise.all(
      ONLINE_OPS_TABLE_SPECS.map(async (spec) => {
        try {
          const { count, error } = await supabase
            .from(spec.key)
            .select('*', { count: 'exact', head: true })
            .limit(1);
          if (error) {
            if (isMissingTableError(error)) {
              missingTables.push(spec.key);
              tableCounts[spec.key] = -1;
            } else {
              missingTables.push(spec.key);
              tableCounts[spec.key] = -1;
              if (!firstError) firstError = error.message;
            }
          } else {
            tableCounts[spec.key] = typeof count === 'number' ? count : 0;
          }
        } catch (err: any) {
          missingTables.push(spec.key);
          tableCounts[spec.key] = -1;
          if (!firstError) firstError = err?.message || 'ตรวจสอบตารางไม่สำเร็จ';
        }
      })
    );

    const schemaReady = missingTables.length === 0;
    const totalRows = (Object.values(tableCounts) as number[]).reduce<number>(
      (acc, v) => acc + (v > 0 ? v : 0),
      0
    );
    const activePrimary = schemaReady && (totalRows > 0 || readActivationFlag());

    const res: SupabaseOnlineOpsReadyState = {
      configured: true,
      schemaReady,
      activePrimary,
      missingTables,
      tableCounts,
      error: firstError,
    };
    cachedReadyState = res;
    cachedReadyTs = Date.now();
    if (res.activePrimary) {
      writeOnlineOpsPrimarySessionCache();
    }
    return res;
  };

  inFlightOnlineOpsCheck = run().finally(() => {
    inFlightOnlineOpsCheck = null;
  });
  return inFlightOnlineOpsCheck;
}

export async function isSupabaseOnlineOpsPrimaryActive(): Promise<boolean> {
  if (!isSupabaseConfigured) return false;
  if (readOnlineOpsPrimarySessionCache()) return true;
  if (cachedReadyState && Date.now() - cachedReadyTs < READY_CACHE_TTL_MS) {
    return cachedReadyState.activePrimary;
  }
  if (inFlightOnlineOpsPrimaryProbe) return inFlightOnlineOpsPrimaryProbe;

  const probe = async (): Promise<boolean> => {
    const supabase = getSupabaseClient();
    if (!supabase) return false;
    try {
      // Lightweight 1-row probe (avoids 8 parallel count:'exact' full-table scans)
      const { data, error } = await supabase.from('online_delivery_plan').select('id').limit(1);
      if (!error && ((Array.isArray(data) && data.length > 0) || readActivationFlag())) {
        writeOnlineOpsPrimarySessionCache();
        return true;
      }
    } catch {
      // Fallback to full check below
    }
    const st = await checkSupabaseOnlineOpsReady(false);
    return st.activePrimary;
  };

  inFlightOnlineOpsPrimaryProbe = probe().finally(() => {
    inFlightOnlineOpsPrimaryProbe = null;
  });
  return inFlightOnlineOpsPrimaryProbe;
}

/* ============================================================================
 * 1 & 2. DELIVERY PLANS (`public.online_delivery_plan`, `public.sales_delivery_plan`)
 * ========================================================================== */

function sheetTabToDeliveryPlanTable(sheetTabName?: string): DeliveryPlanTableName {
  return String(sheetTabName || '').trim() === 'SalesDeliveryPlan'
    ? 'sales_delivery_plan'
    : 'online_delivery_plan';
}

function deliveryPlanTableToSheetTab(table: DeliveryPlanTableName): string {
  return table === 'sales_delivery_plan' ? 'SalesDeliveryPlan' : 'OnlineDeliveryPlan';
}

function buildDeliveryPlanRowKey(row: OnlineOrderRawRow, fallbackSeq = 0): string {
  const planDate = toSafeText(row.planDate, 32);
  const orderNumber = toSafeText(row.orderNumber, 160).toUpperCase();
  const sku = toSafeText(row.sku, 160).toUpperCase();
  const productName = toSafeText(row.productName, 200).toUpperCase();
  const recipient = toSafeText(row.recipientName, 120).toUpperCase();
  const sheetIdx =
    typeof row.sheetsRowIndex === 'number' && Number.isInteger(row.sheetsRowIndex) && row.sheetsRowIndex >= 2
      ? `R${row.sheetsRowIndex}`
      : `N${fallbackSeq}`;
  const itemKey = sku || productName || 'ITEM';
  return `${planDate}::${orderNumber}::${itemKey}::${recipient.slice(0, 24)}::${sheetIdx}`;
}

function buildUniqueDeliveryPlanRowKey(row: OnlineOrderRawRow): string {
  const rand = Math.random().toString(36).slice(2, 8);
  const ts = Date.now().toString(36);
  const planDate = toSafeText(row.planDate, 32);
  const orderNumber = toSafeText(row.orderNumber, 160).toUpperCase();
  const sku = toSafeText(row.sku, 160).toUpperCase() || toSafeText(row.productName, 120).toUpperCase() || 'ITEM';
  return `${planDate}::${orderNumber}::${sku}::${ts}-${rand}`;
}

export function mapRowToDeliveryPlan(
  row: Record<string, any>,
  table: DeliveryPlanTableName
): OnlineOrderRawRow {
  const numericId = Number(row.id);
  const safeId = Number.isInteger(numericId) && numericId >= 2 ? numericId : 2;
  const postalCode = toSafeText(row.postal_code, 32);
  const rawPostalCode = toSafeText(row.raw_postal_code, 32) || postalCode;
  const isMasked =
    Boolean(row.is_masked) ||
    postalCode.toUpperCase() === 'MASKED' ||
    /^\*+$/.test(rawPostalCode);

  return {
    rowIndex: safeId - 1,
    sheetsRowIndex: safeId,
    planDate: toSafeText(row.plan_date, 32),
    orderNumber: toSafeText(row.order_number, 160),
    platform: toSafeText(row.platform, 120) || (table === 'sales_delivery_plan' ? 'Sales Preorder' : 'ออนไลน์'),
    recipientName: toSafeText(row.recipient_name, 240),
    phone: toSafeText(row.phone, 60),
    rawPhone: toSafeText(row.raw_phone, 60) || toSafeText(row.phone, 60),
    address: toSafeText(row.address, 1000),
    city: toSafeText(row.city, 160),
    postalCode: isMasked ? 'MASKED' : postalCode,
    rawPostalCode,
    isMasked,
    productName: toSafeText(row.product_name, 300),
    sku: toSafeText(row.sku, 160),
    quantity: Math.max(1, toSafeInt(row.quantity, 1)),
    buyerNote: toSafeText(row.buyer_note, 1000),
    sellerNote: toSafeText(row.seller_note, 1000),
    orderTime: toSafeText(row.order_time, 80),
    assignedRoute: toSafeText(row.assigned_route, 200),
    assignedDriver: toSafeText(row.assigned_driver, 200),
    deliveryStatus: normalizeDeliveryStatus(row.delivery_status),
    billNumber: toSafeText(row.bill_number, 120),
    updatedAt: toSafeText(row.updated_at, 80),
    source: 'sheets',
    sourceSheetTab: deliveryPlanTableToSheetTab(table),
  };
}

function toDeliveryPlanPayload(
  row: OnlineOrderRawRow,
  table: DeliveryPlanTableName,
  rowKey?: string
): Record<string, any> | null {
  const orderNumber = toSafeText(row.orderNumber, 160);
  if (!orderNumber) return null;

  const isMasked =
    Boolean(row.isMasked) ||
    String(row.postalCode || '').trim().toUpperCase() === 'MASKED' ||
    /^\*+$/.test(String(row.rawPostalCode || '').trim());

  const payload: Record<string, any> = {
    plan_date: toSafeText(row.planDate, 32),
    order_number: orderNumber,
    platform:
      toSafeText(row.platform, 120) ||
      (table === 'sales_delivery_plan' ? 'Sales Preorder' : 'ออนไลน์'),
    recipient_name: toSafeText(row.recipientName, 240),
    phone: toSafeText(row.phone, 60),
    raw_phone: toSafeText(row.rawPhone || row.phone, 60),
    address: toSafeText(row.address, 1000),
    city: toSafeText(row.city, 160),
    postal_code: isMasked ? 'MASKED' : toSafeText(row.postalCode, 32),
    raw_postal_code: toSafeText(row.rawPostalCode || (isMasked ? '****' : row.postalCode), 32),
    is_masked: isMasked,
    product_name: toSafeText(row.productName, 300),
    sku: toSafeText(row.sku, 160),
    quantity: Math.max(1, toSafeInt(row.quantity, 1)),
    buyer_note: toSafeText(row.buyerNote, 1000),
    seller_note: toSafeText(row.sellerNote, 1000),
    order_time: toSafeText(row.orderTime, 80),
    assigned_route: toSafeText(row.assignedRoute, 200),
    assigned_driver: toSafeText(row.assignedDriver, 200),
    delivery_status: normalizeDeliveryStatus(row.deliveryStatus),
    bill_number: toSafeText(row.billNumber, 120),
    updated_at: toSafeText(row.updatedAt, 80) || new Date().toLocaleString('th-TH'),
    synced_at: new Date().toISOString(),
  };

  if (rowKey) {
    payload.row_key = rowKey;
  }
  return payload;
}

export interface OnlineOpsFetchOptions {
  /** Override rolling cutoff date (YYYY-MM-DD). */
  sinceDate?: string;
  /** Number of rolling days back to fetch (defaults to 45 for plans/PODs, 60 for expense logs). */
  daysBack?: number;
  /** Fetch full unfiltered history (used by monthly/historical reports & migrations). */
  includeAllHistory?: boolean;
  /** Skip short-TTL in-memory cache. */
  bypassCache?: boolean;
}

const DEFAULT_DELIVERY_PLAN_DAYS_BACK = 14;
const DEFAULT_POD_DAYS_BACK = 14;
const DEFAULT_EXPENSE_LOG_DAYS_BACK = 14;
const ONLINE_OPS_MEM_CACHE_TTL_MS = 5 * 60_000; // 5 minutes (Realtime handles live row deltas)
const ADDRESS_PINS_MEM_CACHE_TTL_MS = 30 * 60_000; // 30 minutes (address pins rarely change)

interface OnlineOpsMemCacheEntry<T> {
  ts: number;
  data?: T;
  inFlight?: Promise<T>;
}

const onlineOpsMemCache = new Map<string, OnlineOpsMemCacheEntry<any>>();

export function invalidateOnlineOpsReadCache(prefix?: string): void {
  if (!prefix) {
    onlineOpsMemCache.clear();
    return;
  }
  for (const key of Array.from(onlineOpsMemCache.keys())) {
    if (key.startsWith(prefix)) {
      onlineOpsMemCache.delete(key);
    }
  }
}

function getCutoffDateIsoDaysAgo(daysBack: number): string {
  const safeDays = Math.max(1, Math.floor(daysBack));
  // Compute Bangkok (UTC+7) calendar date minus `safeDays`
  const bkkNow = new Date(Date.now() + 7 * 60 * 60 * 1000 - safeDays * 86_400_000);
  const y = bkkNow.getUTCFullYear();
  const m = String(bkkNow.getUTCMonth() + 1).padStart(2, '0');
  const d = String(bkkNow.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function resolveCutoffIso(options: OnlineOpsFetchOptions | undefined, defaultDays: number): string | null {
  if (options?.includeAllHistory) return null;
  if (options?.sinceDate && /^\d{4}-\d{2}-\d{2}$/.test(options.sinceDate)) {
    return options.sinceDate;
  }
  const days = typeof options?.daysBack === 'number' && options.daysBack > 0 ? options.daysBack : defaultDays;
  return getCutoffDateIsoDaysAgo(days);
}

async function runCachedOnlineOpsRead<T>(
  cacheKey: string,
  bypassCache: boolean,
  fetcher: () => Promise<T>,
  ttlMs: number = ONLINE_OPS_MEM_CACHE_TTL_MS
): Promise<T> {
  const now = Date.now();
  const existing = onlineOpsMemCache.get(cacheKey);
  if (!bypassCache && existing) {
    if (existing.data !== undefined && now - existing.ts < ttlMs) {
      return existing.data as T;
    }
    if (existing.inFlight) {
      return existing.inFlight as Promise<T>;
    }
  }

  const promise = fetcher()
    .then((result) => {
      onlineOpsMemCache.set(cacheKey, { ts: Date.now(), data: result });
      return result;
    })
    .catch((err) => {
      const cur = onlineOpsMemCache.get(cacheKey);
      if (cur && cur.inFlight === promise) {
        onlineOpsMemCache.delete(cacheKey);
      }
      throw err;
    });

  onlineOpsMemCache.set(cacheKey, {
    ts: existing?.ts ?? 0,
    data: existing?.data,
    inFlight: promise,
  });
  return promise;
}

export async function fetchDeliveryPlanFromSupabase(
  sheetTabName: string = 'OnlineDeliveryPlan',
  options?: OnlineOpsFetchOptions
): Promise<OnlineOrderRawRow[]> {
  const supabase = getSupabaseClient();
  if (!supabase) return [];
  const table = sheetTabToDeliveryPlanTable(sheetTabName);
  const cutoffIso = resolveCutoffIso(options, DEFAULT_DELIVERY_PLAN_DAYS_BACK);
  const cacheKey = `${table}::${cutoffIso ?? 'ALL'}`;

  return runCachedOnlineOpsRead(cacheKey, Boolean(options?.bypassCache), async () => {
    const allRows: OnlineOrderRawRow[] = [];
    const pageSize = 1000;
    let offset = 0;

    while (true) {
      let query = supabase
        .from(table)
        .select('*')
        .order('id', { ascending: true })
        .range(offset, offset + pageSize - 1);

      if (cutoffIso) {
        // Keep rows on/after cutoff date OR rows without a plan_date yet
        query = query.or(`plan_date.gte.${cutoffIso},plan_date.eq.`);
      }

      const { data, error } = await query;

      if (error) {
        throw new Error(error.message || `ไม่สามารถดึงข้อมูลจากตาราง ${table} ได้`);
      }
      if (!data || data.length === 0) break;

      for (const r of data) {
        allRows.push(mapRowToDeliveryPlan(r, table));
      }
      if (data.length < pageSize) break;
      offset += pageSize;
    }

    return allRows;
  });
}

export async function fetchAllDeliveryPlansFromSupabase(
  options?: OnlineOpsFetchOptions
): Promise<OnlineOrderRawRow[]> {
  const [onlineRows, salesRows] = await Promise.all([
    fetchDeliveryPlanFromSupabase('OnlineDeliveryPlan', options).catch(() => []),
    fetchDeliveryPlanFromSupabase('SalesDeliveryPlan', options).catch(() => []),
  ]);
  return [...onlineRows, ...salesRows];
}

/**
 * Targeted lightweight query for Sales / Motocycle / Pre-Order reconstruction (`App.tsx` OrderList & Billing).
 * Fetches `sales_delivery_plan` + ONLY piggyback sales rows from `online_delivery_plan` (skipping 95%+ Shopee/TikTok/Lazada rows).
 */
export async function fetchPiggybackSalesDeliveryPlanFromSupabase(
  options?: OnlineOpsFetchOptions
): Promise<OnlineOrderRawRow[]> {
  const supabase = getSupabaseClient();
  if (!supabase) return [];

  const cutoffIso = resolveCutoffIso(options, DEFAULT_DELIVERY_PLAN_DAYS_BACK);
  const cacheKey = `piggyback_sales_plan::${cutoffIso ?? 'ALL'}`;

  return runCachedOnlineOpsRead(
    cacheKey,
    Boolean(options?.bypassCache),
    async () => {
      const fetchSalesPlanAll = fetchDeliveryPlanFromSupabase('SalesDeliveryPlan', {
        daysBack: options?.daysBack,
        sinceDate: options?.sinceDate,
        includeAllHistory: options?.includeAllHistory,
        bypassCache: options?.bypassCache,
      }).catch(() => []);

      const fetchOnlinePiggyback = (async (): Promise<OnlineOrderRawRow[]> => {
        const collected: OnlineOrderRawRow[] = [];
        const pageSize = 1000;
        let offset = 0;
        while (true) {
          let query = supabase
            .from('online_delivery_plan')
            .select('*')
            .or(
              'platform.ilike.%sales%,platform.ilike.%motocycle%,platform.ilike.%motorcycle%,platform.ilike.%preorder%,platform.ilike.%pre-order%,platform.ilike.%พรีออเดอร์%,order_number.ilike.MC-%'
            )
            .order('id', { ascending: true })
            .range(offset, offset + pageSize - 1);

          if (cutoffIso) {
            query = query.gte('plan_date', cutoffIso);
          }

          const { data, error } = await query;

          if (error) {
            throw new Error(error.message || 'ไม่สามารถดึงออเดอร์เซลล์ฝากส่งจาก Supabase ได้');
          }
          if (!data || data.length === 0) break;
          for (const r of data) {
            collected.push(mapRowToDeliveryPlan(r, 'online_delivery_plan'));
          }
          if (data.length < pageSize) break;
          offset += pageSize;
        }
        return collected;
      })().catch(() => []);

      const [salesRows, onlinePiggybackRows] = await Promise.all([
        fetchSalesPlanAll,
        fetchOnlinePiggyback,
      ]);
      return [...onlinePiggybackRows, ...salesRows];
    }
  );
}

/**
 * Targeted query for updating status or bill numbers of specific order numbers (including multi-drop `-D1`, `-D2` stops)
 * across BOTH `online_delivery_plan` and `sales_delivery_plan` without downloading either full table.
 */
export async function fetchDeliveryPlanRowsByOrderNumbersFromSupabase(
  orderNumbers: string[]
): Promise<OnlineOrderRawRow[]> {
  const supabase = getSupabaseClient();
  if (!supabase) return [];

  const cleanRoots = Array.from(
    new Set(
      orderNumbers
        .map((n) => String(n || '').trim())
        .filter(Boolean)
    )
  );
  if (cleanRoots.length === 0) return [];

  const queryTable = async (table: DeliveryPlanTableName): Promise<OnlineOrderRawRow[]> => {
    const collected: OnlineOrderRawRow[] = [];
    const seenIds = new Set<number>();
    const chunkSize = 25;
    for (let i = 0; i < cleanRoots.length; i += chunkSize) {
      const batch = cleanRoots.slice(i, i + chunkSize);
      // Match exact order_number OR multi-drop stops starting with "<orderNumber>-D"
      const orClauses = batch.flatMap((ord) => {
        const safe = ord.replace(/[,%()]/g, '');
        if (!safe) return [];
        return [`order_number.ilike.${safe}`, `order_number.ilike.${safe}-D%`];
      });
      if (orClauses.length === 0) continue;

      const { data, error } = await supabase
        .from(table)
        .select('*')
        .or(orClauses.join(','));
      if (error) continue;
      for (const r of data || []) {
        const idNum = Number(r.id);
        if (Number.isFinite(idNum) && seenIds.has(idNum)) continue;
        if (Number.isFinite(idNum)) seenIds.add(idNum);
        collected.push(mapRowToDeliveryPlan(r, table));
      }
    }
    return collected;
  };

  const [onlineRows, salesRows] = await Promise.all([
    queryTable('online_delivery_plan'),
    queryTable('sales_delivery_plan'),
  ]);
  return [...onlineRows, ...salesRows];
}

/**
 * Idempotent batch upsert used during Google Sheets -> Supabase migration (conflict on `row_key`).
 */
export async function upsertDeliveryPlanRowsBatchToSupabase(
  sheetTabName: string,
  rows: OnlineOrderRawRow[]
): Promise<number> {
  const supabase = getSupabaseClient();
  if (!supabase || rows.length === 0) return 0;
  const table = sheetTabToDeliveryPlanTable(sheetTabName);

  const byKey = new Map<string, Record<string, any>>();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const rowKey = buildDeliveryPlanRowKey(r, i + 1);
    const payload = toDeliveryPlanPayload(r, table, rowKey);
    if (payload) {
      byKey.set(rowKey, payload);
    }
  }

  const payloads = Array.from(byKey.values());
  const chunkSize = 200;
  for (let i = 0; i < payloads.length; i += chunkSize) {
    const { error } = await supabase
      .from(table)
      .upsert(payloads.slice(i, i + chunkSize), { onConflict: 'row_key' });
    if (error) {
      throw new Error(error.message || `ไม่สามารถย้ายข้อมูลเข้าตาราง ${table} ได้`);
    }
  }
  return payloads.length;
}

export async function insertDeliveryPlanRowsToSupabase(
  sheetTabName: string,
  rows: OnlineOrderRawRow[]
): Promise<number> {
  const supabase = getSupabaseClient();
  if (!supabase || rows.length === 0) return 0;
  const table = sheetTabToDeliveryPlanTable(sheetTabName);

  const payloads: Record<string, any>[] = [];
  for (const r of rows) {
    const payload = toDeliveryPlanPayload(r, table, buildUniqueDeliveryPlanRowKey(r));
    if (payload) payloads.push(payload);
  }
  if (payloads.length === 0) return 0;

  const chunkSize = 200;
  for (let i = 0; i < payloads.length; i += chunkSize) {
    const { error } = await supabase.from(table).insert(payloads.slice(i, i + chunkSize));
    if (error) {
      throw new Error(error.message || `ไม่สามารถเพิ่มรายการในตาราง ${table} ได้`);
    }
  }
  return payloads.length;
}

export async function updateDeliveryPlanRowsByIdInSupabase(
  sheetTabName: string,
  updates: Map<number, OnlineOrderRawRow>
): Promise<number> {
  const supabase = getSupabaseClient();
  if (!supabase || updates.size === 0) return 0;
  const table = sheetTabToDeliveryPlanTable(sheetTabName);

  const entries = Array.from(updates.entries()).filter(
    ([id]) => Number.isInteger(id) && id >= 2
  );
  if (entries.length === 0) return 0;

  let updatedCount = 0;
  const concurrency = 15;
  for (let i = 0; i < entries.length; i += concurrency) {
    const batch = entries.slice(i, i + concurrency);
    await Promise.all(
      batch.map(async ([id, row]) => {
        const payload = toDeliveryPlanPayload(row, table);
        if (!payload) return;
        const { error } = await supabase.from(table).update(payload).eq('id', id);
        if (error) {
          throw new Error(error.message || `ไม่สามารถอัปเดตแถว #${id} ใน ${table} ได้`);
        }
        updatedCount += 1;
      })
    );
  }
  return updatedCount;
}

export async function deleteDeliveryPlanRowsByIdsFromSupabase(
  sheetTabName: string,
  ids: number[]
): Promise<number> {
  const supabase = getSupabaseClient();
  const cleanIds = Array.from(new Set(ids.filter((id) => Number.isInteger(id) && id >= 2)));
  if (!supabase || cleanIds.length === 0) return 0;
  const table = sheetTabToDeliveryPlanTable(sheetTabName);

  const chunkSize = 150;
  for (let i = 0; i < cleanIds.length; i += chunkSize) {
    const { error } = await supabase
      .from(table)
      .delete()
      .in('id', cleanIds.slice(i, i + chunkSize));
    if (error) {
      throw new Error(error.message || `ไม่สามารถลบรายการในตาราง ${table} ได้`);
    }
  }
  return cleanIds.length;
}

/* ============================================================================
 * 3. ONLINE POSTAL ROUTES (`public.online_postal_routes`)
 * ========================================================================== */

export function mapRowToPostalRoute(
  row: Record<string, any>,
  idx = 0
): OnlinePostalRouteMapping {
  return {
    postalCode: toSafeText(row.postal_code, 32),
    routeName: toSafeText(row.route_name, 160),
    driverName: toSafeText(row.driver_name, 160),
    notes: toSafeText(row.notes, 500),
    updatedAt: toSafeText(row.updated_at, 80),
    sheetsRowIndex: idx + 2,
  };
}

export async function fetchOnlinePostalRoutesFromSupabase(): Promise<OnlinePostalRouteMapping[]> {
  const supabase = getSupabaseClient();
  if (!supabase) return [];
  const allRows: OnlinePostalRouteMapping[] = [];
  const pageSize = 1000;
  let offset = 0;

  while (true) {
    const { data, error } = await supabase
      .from('online_postal_routes')
      .select('*')
      .order('postal_code', { ascending: true })
      .range(offset, offset + pageSize - 1);

    if (error) {
      throw new Error(error.message || 'ไม่สามารถดึงข้อมูลสายไปรษณีย์จาก Supabase ได้');
    }
    if (!data || data.length === 0) break;

    for (let i = 0; i < data.length; i++) {
      allRows.push(mapRowToPostalRoute(data[i], offset + i));
    }
    if (data.length < pageSize) break;
    offset += pageSize;
  }

  return allRows;
}

export async function upsertOnlinePostalRoutesBatchToSupabase(
  mappings: Array<{
    postalCode: string;
    routeName: string;
    driverName?: string;
    notes?: string;
    updatedAt?: string;
  }>
): Promise<number> {
  const supabase = getSupabaseClient();
  if (!supabase || mappings.length === 0) return 0;

  const valid = mappings.filter(
    (m) => m.postalCode && m.postalCode !== 'MASKED' && toSafeText(m.routeName, 160) !== ''
  );
  if (valid.length === 0) return 0;

  // Preserve existing driver_name / notes when caller omits optional fields
  const existing = await fetchOnlinePostalRoutesFromSupabase().catch(() => []);
  const existingMap = new Map<string, OnlinePostalRouteMapping>();
  for (const item of existing) {
    existingMap.set(item.postalCode, item);
  }

  const nowStr = new Date().toLocaleString('th-TH');
  const nowIso = new Date().toISOString();
  const byZip = new Map<string, Record<string, any>>();

  for (const m of valid) {
    const zip = toSafeText(m.postalCode, 32);
    const prev = existingMap.get(zip);
    const driverName = m.driverName !== undefined ? toSafeText(m.driverName, 160) : prev?.driverName || '';
    const notes = m.notes !== undefined ? toSafeText(m.notes, 500) : prev?.notes || '';
    byZip.set(zip, {
      postal_code: zip,
      route_name: toSafeText(m.routeName, 160),
      driver_name: driverName,
      notes,
      updated_at: toSafeText(m.updatedAt, 80) || nowStr,
      synced_at: nowIso,
    });
  }

  const rows = Array.from(byZip.values());
  const chunkSize = 200;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const { error } = await supabase
      .from('online_postal_routes')
      .upsert(rows.slice(i, i + chunkSize), { onConflict: 'postal_code' });
    if (error) {
      throw new Error(error.message || 'ไม่สามารถบันทึกสายไปรษณีย์ลง Supabase ได้');
    }
  }
  return rows.length;
}

/* ============================================================================
 * 4. ONLINE DELIVERY POD (`public.online_delivery_pods`)
 * ========================================================================== */

export function mapRowToDeliveryPod(
  row: Record<string, any>,
  idx = 0
): OnlineDeliveryPodRecord {
  const status = normalizePodStatus(row.status);
  return {
    id: toSafeText(row.id, 160) || `pod_${idx + 2}`,
    planDate: toSafeText(row.plan_date, 32),
    orderNumber: toSafeText(row.order_number, 160),
    orderGroupKey: toSafeText(row.order_group_key, 200) || undefined,
    platform: toSafeText(row.platform, 120) || 'ออนไลน์',
    recipientName: toSafeText(row.recipient_name, 240),
    phone: toSafeText(row.phone, 60),
    address: toSafeText(row.address, 1000),
    district: toSafeText(row.district, 160),
    postalCode: toSafeText(row.postal_code, 32),
    skuSummary: toSafeText(row.sku_summary, 500),
    qty350ml: Math.max(0, toSafeInt(row.qty_350ml, 0)),
    qty600ml: Math.max(0, toSafeInt(row.qty_600ml, 0)),
    qty1500ml: Math.max(0, toSafeInt(row.qty_1500ml, 0)),
    totalPacks: Math.max(0, toSafeInt(row.total_packs, 0)),
    itemsSummary: toSafeText(row.items_summary, 1000),
    customerNote: toSafeText(row.customer_note, 1000),
    needsTaxInvoice: Boolean(row.needs_tax_invoice),
    driverId: toSafeText(row.driver_id, 120),
    driverUsername: toSafeText(row.driver_username, 120),
    driverName: toSafeText(row.driver_name, 160),
    driverPhone: toSafeText(row.driver_phone, 60),
    vehiclePlate: toSafeText(row.vehicle_plate, 60),
    assignedRoute: toSafeText(row.assigned_route, 160),
    status,
    statusLabel:
      toSafeText(row.status_label, 80) ||
      (status === 'completed' ? 'จัดส่งสำเร็จ' : status === 'cancelled' ? 'ยกเลิก' : 'เลื่อนส่ง'),
    driverNote: toSafeText(row.driver_note, 1000),
    photoProductUrl: toSafeText(row.photo_product_url, 1500),
    photoReceiptUrl: toSafeText(row.photo_receipt_url, 1500),
    photoLocationUrl: toSafeText(row.photo_location_url, 1500),
    latitude:
      row.latitude !== null && row.latitude !== undefined && Number.isFinite(Number(row.latitude))
        ? Number(row.latitude)
        : undefined,
    longitude:
      row.longitude !== null && row.longitude !== undefined && Number.isFinite(Number(row.longitude))
        ? Number(row.longitude)
        : undefined,
    locationText: toSafeText(row.location_text, 120),
    deliveredAt: toSafeText(row.delivered_at, 80),
    deliveredDateDisplay: toSafeText(row.delivered_date_display, 40),
    deliveredTimeDisplay: toSafeText(row.delivered_time_display, 40),
    syncedCompletedJobs: Boolean(row.synced_completed_jobs),
    updatedAt: toSafeText(row.updated_at, 80) || toSafeText(row.delivered_at, 80),
    sheetsRowIndex: idx + 2,
  };
}

function toDeliveryPodRow(pod: OnlineDeliveryPodRecord): Record<string, any> | null {
  const orderNumber = toSafeText(pod.orderNumber, 160);
  if (!orderNumber) return null;
  const planDate = toSafeText(pod.planDate, 32);
  const id =
    toSafeText(pod.id, 160) ||
    `pod_${planDate || 'nodate'}_${orderNumber.toUpperCase()}`;

  return {
    id,
    plan_date: planDate,
    order_number: orderNumber,
    order_group_key: toSafeText(pod.orderGroupKey, 200),
    platform: toSafeText(pod.platform, 120) || 'ออนไลน์',
    recipient_name: toSafeText(pod.recipientName, 240),
    phone: toSafeText(pod.phone, 60),
    address: toSafeText(pod.address, 1000),
    district: toSafeText(pod.district, 160),
    postal_code: toSafeText(pod.postalCode, 32),
    sku_summary: toSafeText(pod.skuSummary, 500),
    qty_350ml: Math.max(0, toSafeInt(pod.qty350ml, 0)),
    qty_600ml: Math.max(0, toSafeInt(pod.qty600ml, 0)),
    qty_1500ml: Math.max(0, toSafeInt(pod.qty1500ml, 0)),
    total_packs: Math.max(0, toSafeInt(pod.totalPacks, 0)),
    items_summary: toSafeText(pod.itemsSummary, 1000),
    customer_note: toSafeText(pod.customerNote, 1000),
    needs_tax_invoice: Boolean(pod.needsTaxInvoice),
    driver_id: toSafeText(pod.driverId, 120),
    driver_username: toSafeText(pod.driverUsername, 120),
    driver_name: toSafeText(pod.driverName, 160),
    driver_phone: toSafeText(pod.driverPhone, 60),
    vehicle_plate: toSafeText(pod.vehiclePlate, 60),
    assigned_route: toSafeText(pod.assignedRoute, 160),
    status: normalizePodStatus(pod.status),
    status_label: toSafeText(pod.statusLabel, 80) || 'จัดส่งสำเร็จ',
    driver_note: toSafeText(pod.driverNote, 1000),
    photo_product_url: toSafeText(pod.photoProductUrl, 1500),
    photo_receipt_url: toSafeText(pod.photoReceiptUrl, 1500),
    photo_location_url: toSafeText(pod.photoLocationUrl, 1500),
    latitude: toSafeOptionalCoord(pod.latitude, -90, 90),
    longitude: toSafeOptionalCoord(pod.longitude, -180, 180),
    location_text: toSafeText(pod.locationText, 120),
    delivered_at: toSafeText(pod.deliveredAt, 80),
    delivered_date_display: toSafeText(pod.deliveredDateDisplay, 40),
    delivered_time_display: toSafeText(pod.deliveredTimeDisplay, 40),
    synced_completed_jobs: Boolean(pod.syncedCompletedJobs),
    updated_at: toSafeText(pod.updatedAt, 80) || new Date().toISOString(),
    synced_at: new Date().toISOString(),
  };
}

export async function fetchOnlineDeliveryPodsFromSupabase(
  options?: OnlineOpsFetchOptions
): Promise<OnlineDeliveryPodRecord[]> {
  const supabase = getSupabaseClient();
  if (!supabase) return [];
  const cutoffIso = resolveCutoffIso(options, DEFAULT_POD_DAYS_BACK);
  const cacheKey = `online_delivery_pods::${cutoffIso ?? 'ALL'}`;

  return runCachedOnlineOpsRead(cacheKey, Boolean(options?.bypassCache), async () => {
    const allRows: OnlineDeliveryPodRecord[] = [];
    const pageSize = 1000;
    let offset = 0;

    while (true) {
      let query = supabase
        .from('online_delivery_pods')
        .select('*')
        .order('updated_at', { ascending: false })
        .range(offset, offset + pageSize - 1);

      if (cutoffIso) {
        query = query.or(`plan_date.gte.${cutoffIso},updated_at.gte.${cutoffIso}T00:00:00Z`);
      }

      const { data, error } = await query;

      if (error) {
        throw new Error(error.message || 'ไม่สามารถดึงข้อมูล POD จาก Supabase ได้');
      }
      if (!data || data.length === 0) break;

      for (let i = 0; i < data.length; i++) {
        allRows.push(mapRowToDeliveryPod(data[i], offset + i));
      }
      if (data.length < pageSize) break;
      offset += pageSize;
    }

    return allRows.sort((a, b) =>
      (b.deliveredAt || b.updatedAt || '').localeCompare(a.deliveredAt || a.updatedAt || '')
    );
  });
}

export async function upsertOnlineDeliveryPodToSupabase(
  pod: OnlineDeliveryPodRecord
): Promise<OnlineDeliveryPodRecord> {
  const supabase = getSupabaseClient();
  if (!supabase) return pod;
  const row = toDeliveryPodRow(pod);
  if (!row) return pod;

  const { error } = await supabase
    .from('online_delivery_pods')
    .upsert(row, { onConflict: 'id' });
  if (error) {
    throw new Error(error.message || 'ไม่สามารถบันทึกหลักฐานจัดส่ง POD ลง Supabase ได้');
  }
  return { ...pod, id: row.id, sheetsRowIndex: pod.sheetsRowIndex ?? 2 };
}

export async function upsertOnlineDeliveryPodsBatchToSupabase(
  pods: OnlineDeliveryPodRecord[]
): Promise<number> {
  const supabase = getSupabaseClient();
  if (!supabase || pods.length === 0) return 0;

  const byId = new Map<string, Record<string, any>>();
  for (const pod of pods) {
    const row = toDeliveryPodRow(pod);
    if (row) byId.set(row.id, row);
  }
  const rows = Array.from(byId.values());
  const chunkSize = 200;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const { error } = await supabase
      .from('online_delivery_pods')
      .upsert(rows.slice(i, i + chunkSize), { onConflict: 'id' });
    if (error) {
      throw new Error(error.message || 'ไม่สามารถย้ายข้อมูล POD เข้า Supabase ได้');
    }
  }
  return rows.length;
}

/* ============================================================================
 * 5. ONLINE ADDRESS PINS (`public.online_address_pins`)
 * ========================================================================== */

export function mapRowToAddressPin(
  row: Record<string, any>,
  idx = 0
): SupabaseOnlineOpsAddressPinRecord {
  return {
    addressKey: toSafeText(row.address_key, 400),
    lat: toSafeNumber(row.lat, 0),
    lng: toSafeNumber(row.lng, 0),
    formattedAddress: toSafeText(row.formatted_address, 400),
    approximate: Boolean(row.approximate),
    manualPin: Boolean(row.manual_pin),
    updatedAt: toSafeText(row.updated_at, 80),
    sheetsRowIndex: idx + 2,
  };
}

export async function fetchOnlineAddressPinsFromSupabase(
  options?: { bypassCache?: boolean }
): Promise<SupabaseOnlineOpsAddressPinRecord[]> {
  const supabase = getSupabaseClient();
  if (!supabase) return [];

  return runCachedOnlineOpsRead(
    'online_address_pins::ALL',
    Boolean(options?.bypassCache),
    async () => {
      const allRows: SupabaseOnlineOpsAddressPinRecord[] = [];
      const pageSize = 1000;
      let offset = 0;

      while (true) {
        const { data, error } = await supabase
          .from('online_address_pins')
          .select('*')
          .order('address_key', { ascending: true })
          .range(offset, offset + pageSize - 1);

        if (error) {
          throw new Error(error.message || 'ไม่สามารถดึงหมุดพิกัดที่อยู่จาก Supabase ได้');
        }
        if (!data || data.length === 0) break;

        for (let i = 0; i < data.length; i++) {
          allRows.push(mapRowToAddressPin(data[i], offset + i));
        }
        if (data.length < pageSize) break;
        offset += pageSize;
      }

      return allRows;
    },
    ADDRESS_PINS_MEM_CACHE_TTL_MS
  );
}

export async function upsertOnlineAddressPinsToSupabase(
  pins: Array<{
    addressKey: string;
    lat: number;
    lng: number;
    formattedAddress: string;
    approximate: boolean;
    manualPin?: boolean;
    updatedAt?: string;
  }>
): Promise<number> {
  const supabase = getSupabaseClient();
  if (!supabase || pins.length === 0) return 0;

  const validPins = pins.filter(
    (p) =>
      toSafeText(p.addressKey, 400).length > 0 &&
      Number.isFinite(p.lat) &&
      Number.isFinite(p.lng) &&
      p.lat >= -90 &&
      p.lat <= 90 &&
      p.lng >= -180 &&
      p.lng <= 180
  );
  if (validPins.length === 0) return 0;

  // Preserve human-verified manualPin records so auto-geocode never overwrites them
  const autoKeys = validPins
    .filter((p) => !p.manualPin)
    .map((p) => toSafeText(p.addressKey, 400));
  const protectedManualKeys = new Set<string>();
  if (autoKeys.length > 0) {
    const lookupChunk = 150;
    for (let i = 0; i < autoKeys.length; i += lookupChunk) {
      const { data } = await supabase
        .from('online_address_pins')
        .select('address_key, manual_pin')
        .in('address_key', autoKeys.slice(i, i + lookupChunk));
      if (Array.isArray(data)) {
        for (const r of data) {
          if (r.manual_pin) protectedManualKeys.add(String(r.address_key));
        }
      }
    }
  }

  const nowStr = new Date().toLocaleString('th-TH');
  const nowIso = new Date().toISOString();
  const byKey = new Map<string, Record<string, any>>();

  for (const p of validPins) {
    const key = toSafeText(p.addressKey, 400);
    const isManual = Boolean(p.manualPin);
    if (!isManual && protectedManualKeys.has(key)) continue;

    const existing = byKey.get(key);
    if (existing && existing.manual_pin && !isManual) continue;

    byKey.set(key, {
      address_key: key,
      lat: Number(p.lat.toFixed(7)),
      lng: Number(p.lng.toFixed(7)),
      formatted_address: toSafeText(p.formattedAddress, 300),
      approximate: Boolean(p.approximate),
      manual_pin: isManual,
      updated_at: toSafeText(p.updatedAt, 80) || nowStr,
      synced_at: nowIso,
    });
  }

  const rows = Array.from(byKey.values());
  if (rows.length === 0) return 0;

  const chunkSize = 200;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const { error } = await supabase
      .from('online_address_pins')
      .upsert(rows.slice(i, i + chunkSize), { onConflict: 'address_key' });
    if (error) {
      throw new Error(error.message || 'ไม่สามารถบันทึกหมุดพิกัดที่อยู่ลง Supabase ได้');
    }
  }
  return rows.length;
}

export async function deleteOnlineAddressPinFromSupabase(addressKey: string): Promise<void> {
  const cleanKey = toSafeText(addressKey, 400);
  if (!cleanKey) return;
  const supabase = getSupabaseClient();
  if (!supabase) return;
  const { error } = await supabase
    .from('online_address_pins')
    .delete()
    .eq('address_key', cleanKey);
  if (error) {
    throw new Error(error.message || 'ไม่สามารถลบหมุดพิกัดที่อยู่บน Supabase ได้');
  }
}

/* ============================================================================
 * 6. ONLINE TAX INVOICES (`public.online_tax_invoices`)
 * ========================================================================== */

export function mapRowToTaxInvoice(
  row: Record<string, any>,
  idx = 0
): ShopeeTaxInvoiceRecord {
  const itemsRaw = Array.isArray(row.items) ? row.items : [];
  const items: ShopeeTaxInvoiceItem[] = itemsRaw.map((it: any) => ({
    sku: toSafeText(it?.sku, 120),
    productName: toSafeText(it?.productName, 300),
    variation: toSafeText(it?.variation, 200),
    quantity: Math.max(1, toSafeInt(it?.quantity, 1)),
    unitPrice: toSafeNumber(it?.unitPrice, 0),
    netPrice: toSafeNumber(it?.netPrice, 0),
  }));

  return {
    orderNumber: toSafeText(row.order_number, 160),
    taxType: toSafeText(row.tax_type, 60) || 'Personal',
    invoiceName: toSafeText(row.invoice_name, 300),
    taxId: toSafeText(row.tax_id, 32),
    branchType: toSafeText(row.branch_type, 80),
    branchName: toSafeText(row.branch_name, 160),
    branchCode: toSafeText(row.branch_code, 32),
    fullTaxAddress: toSafeText(row.full_tax_address, 1000),
    addressDetail: toSafeText(row.address_detail, 600),
    subDistrict: toSafeText(row.sub_district, 120),
    district: toSafeText(row.district, 120),
    province: toSafeText(row.province, 120),
    postalCode: toSafeText(row.postal_code, 32),
    taxPhone: toSafeText(row.tax_phone, 60),
    recipientPhone: toSafeText(row.recipient_phone, 60),
    recipientName: toSafeText(row.recipient_name, 200),
    email: toSafeText(row.email, 200),
    sellerNote: toSafeText(row.seller_note, 1000),
    buyerNote: toSafeText(row.buyer_note, 1000),
    orderStatus: toSafeText(row.order_status, 100),
    buyerUsername: toSafeText(row.buyer_username, 160),
    orderDate: toSafeText(row.order_date, 60),
    paidTime: toSafeText(row.paid_time, 60),
    paymentMethod: toSafeText(row.payment_method, 120),
    buyerPaidProductAmount: toSafeNumber(row.buyer_paid_product_amount, 0),
    buyerPaidShipping: toSafeNumber(row.buyer_paid_shipping, 0),
    grandTotalAmount: toSafeNumber(row.grand_total_amount, 0),
    shopeeDiscount: toSafeNumber(row.shopee_discount, 0),
    sellerVoucher: toSafeNumber(row.seller_voucher, 0),
    shopeeVoucher: toSafeNumber(row.shopee_voucher, 0),
    coinsDiscount: toSafeNumber(row.coins_discount, 0),
    items,
    sourceFileName: toSafeText(row.source_file_name, 300),
    uploadedAt: toSafeText(row.uploaded_at, 80),
    sheetsRowIndex: idx + 2,
  };
}

function toTaxInvoiceRow(rec: ShopeeTaxInvoiceRecord, nowStr: string): Record<string, any> | null {
  const orderNumber = toSafeText(rec.orderNumber, 160).toUpperCase();
  if (!orderNumber) return null;

  return {
    order_number: orderNumber,
    tax_type: toSafeText(rec.taxType, 60) || 'Personal',
    invoice_name: toSafeText(rec.invoiceName, 300),
    tax_id: toSafeText(rec.taxId, 32),
    branch_type: toSafeText(rec.branchType, 80),
    branch_name: toSafeText(rec.branchName, 160),
    branch_code: toSafeText(rec.branchCode, 32),
    full_tax_address: toSafeText(rec.fullTaxAddress, 1000),
    address_detail: toSafeText(rec.addressDetail, 600),
    sub_district: toSafeText(rec.subDistrict, 120),
    district: toSafeText(rec.district, 120),
    province: toSafeText(rec.province, 120),
    postal_code: toSafeText(rec.postalCode, 32),
    tax_phone: toSafeText(rec.taxPhone, 60),
    recipient_phone: toSafeText(rec.recipientPhone, 60),
    recipient_name: toSafeText(rec.recipientName, 200),
    email: toSafeText(rec.email, 200),
    seller_note: toSafeText(rec.sellerNote, 1000),
    buyer_note: toSafeText(rec.buyerNote, 1000),
    order_status: toSafeText(rec.orderStatus, 100),
    buyer_username: toSafeText(rec.buyerUsername, 160),
    order_date: toSafeText(rec.orderDate, 60),
    paid_time: toSafeText(rec.paidTime, 60),
    payment_method: toSafeText(rec.paymentMethod, 120),
    buyer_paid_product_amount: toSafeNumber(rec.buyerPaidProductAmount, 0),
    buyer_paid_shipping: toSafeNumber(rec.buyerPaidShipping, 0),
    grand_total_amount: toSafeNumber(rec.grandTotalAmount, 0),
    shopee_discount: toSafeNumber(rec.shopeeDiscount, 0),
    seller_voucher: toSafeNumber(rec.sellerVoucher, 0),
    shopee_voucher: toSafeNumber(rec.shopeeVoucher, 0),
    coins_discount: toSafeNumber(rec.coinsDiscount, 0),
    items: Array.isArray(rec.items) ? rec.items : [],
    source_file_name: toSafeText(rec.sourceFileName, 300),
    uploaded_at: toSafeText(rec.uploadedAt, 80) || nowStr,
    updated_at: new Date().toISOString(),
  };
}

export async function fetchOnlineTaxInvoicesFromSupabase(
  options?: { bypassCache?: boolean }
): Promise<ShopeeTaxInvoiceRecord[]> {
  const supabase = getSupabaseClient();
  if (!supabase) return [];

  return runCachedOnlineOpsRead(
    'online_tax_invoices::ALL',
    Boolean(options?.bypassCache),
    async () => {
      const allRows: ShopeeTaxInvoiceRecord[] = [];
      const pageSize = 1000;
      let offset = 0;

      while (true) {
        const { data, error } = await supabase
          .from('online_tax_invoices')
          .select('*')
          .order('updated_at', { ascending: false })
          .range(offset, offset + pageSize - 1);

        if (error) {
          throw new Error(error.message || 'ไม่สามารถดึงข้อมูลใบกำกับภาษีจาก Supabase ได้');
        }
        if (!data || data.length === 0) break;

        for (let i = 0; i < data.length; i++) {
          allRows.push(mapRowToTaxInvoice(data[i], offset + i));
        }
        if (data.length < pageSize) break;
        offset += pageSize;
      }

      return allRows;
    }
  );
}

export async function upsertOnlineTaxInvoicesBatchToSupabase(
  records: ShopeeTaxInvoiceRecord[]
): Promise<{ addedCount: number; updatedCount: number; totalCount: number }> {
  const supabase = getSupabaseClient();
  if (!supabase || records.length === 0) {
    return { addedCount: 0, updatedCount: 0, totalCount: 0 };
  }

  const nowStr = new Date().toLocaleString('th-TH');
  const byOrder = new Map<string, Record<string, any>>();
  for (const rec of records) {
    const row = toTaxInvoiceRow(rec, nowStr);
    if (row) byOrder.set(row.order_number, row);
  }

  const keys = Array.from(byOrder.keys());
  if (keys.length === 0) return { addedCount: 0, updatedCount: 0, totalCount: 0 };

  const existingKeys = new Set<string>();
  const lookupChunk = 150;
  for (let i = 0; i < keys.length; i += lookupChunk) {
    const { data } = await supabase
      .from('online_tax_invoices')
      .select('order_number')
      .in('order_number', keys.slice(i, i + lookupChunk));
    if (Array.isArray(data)) {
      for (const r of data) {
        if (r?.order_number) existingKeys.add(String(r.order_number));
      }
    }
  }

  const rows = Array.from(byOrder.values());
  const chunkSize = 200;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const { error } = await supabase
      .from('online_tax_invoices')
      .upsert(rows.slice(i, i + chunkSize), { onConflict: 'order_number' });
    if (error) {
      throw new Error(error.message || 'ไม่สามารถบันทึกใบกำกับภาษีลง Supabase ได้');
    }
  }

  let updatedCount = 0;
  for (const k of keys) {
    if (existingKeys.has(k)) updatedCount += 1;
  }
  return {
    addedCount: keys.length - updatedCount,
    updatedCount,
    totalCount: rows.length,
  };
}

/* ============================================================================
 * 7. ONLINE CUSTOMER CASES (`public.online_customer_cases`)
 * ========================================================================== */

export const ONLINE_CUSTOMER_CASES_IMAGE_COLUMN_SQL =
  "alter table public.online_customer_cases add column if not exists image_urls jsonb not null default '[]'::jsonb;";

export const CUSTOMER_CASE_IMAGE_COLUMN_MISSING_CODE = 'CUSTOMER_CASE_IMAGE_COLUMN_MISSING';

export function normalizeCustomerCaseImageUrls(raw: unknown): string[] {
  let list: unknown[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    const trimmed = raw.trim();
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) list = parsed;
      } catch {
        list = [];
      }
    } else {
      list = trimmed.split(/[\n|,]+/);
    }
  }
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const item of list) {
    const url = toSafeText(item, 600);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    cleaned.push(url);
    if (cleaned.length >= 3) break;
  }
  return cleaned;
}

export function isMissingCustomerCaseImageUrlsColumnError(err: unknown): boolean {
  const code = String((err as any)?.code || '').toUpperCase();
  const msg = String((err as any)?.message || err || '').toLowerCase();
  if (msg.includes(CUSTOMER_CASE_IMAGE_COLUMN_MISSING_CODE.toLowerCase())) return true;
  if (msg.includes('image_urls') && (code === '42703' || code === 'PGRST204' || msg.includes('column') || msg.includes('schema cache'))) {
    return true;
  }
  return false;
}

export function mapRowToCustomerCase(row: Record<string, any>): OnlineCustomerCase {
  return {
    id: toSafeText(row.id, 160),
    caseNumber: toSafeText(row.case_number, 100),
    tabType: normalizeCaseTabType(row.tab_type),
    caseDate: toSafeText(row.case_date, 32),
    platform: normalizeCasePlatform(row.platform),
    orderNumber: toSafeText(row.order_number, 160),
    note: toSafeText(row.note, 2000),
    status: normalizeCaseStatus(row.status),
    imageUrls: normalizeCustomerCaseImageUrls(row.image_urls),
    createdAt: toSafeText(row.created_at, 80),
    createdBy: toSafeText(row.created_by, 160),
    updatedAt: toSafeText(row.updated_at, 80),
    updatedBy: toSafeText(row.updated_by, 160),
  };
}

function toCustomerCaseRow(
  item: OnlineCustomerCase,
  includeImageUrls = true
): Record<string, any> | null {
  const id = toSafeText(item.id, 160);
  if (!id) return null;
  const nowIso = new Date().toISOString();

  const row: Record<string, any> = {
    id,
    case_number: toSafeText(item.caseNumber, 100),
    tab_type: normalizeCaseTabType(item.tabType),
    case_date: toSafeText(item.caseDate, 32),
    platform: normalizeCasePlatform(item.platform),
    order_number: toSafeText(item.orderNumber, 160),
    note: toSafeText(item.note, 2000),
    status: normalizeCaseStatus(item.status),
    created_at: toSafeText(item.createdAt, 80) || nowIso,
    created_by: toSafeText(item.createdBy, 160),
    updated_at: toSafeText(item.updatedAt, 80) || nowIso,
    updated_by: toSafeText(item.updatedBy, 160),
    synced_at: nowIso,
  };
  if (includeImageUrls) {
    row.image_urls = normalizeCustomerCaseImageUrls(item.imageUrls);
  }
  return row;
}

export async function fetchOnlineCustomerCasesFromSupabase(): Promise<OnlineCustomerCase[]> {
  const supabase = getSupabaseClient();
  if (!supabase) return [];
  const allRows: OnlineCustomerCase[] = [];
  const pageSize = 1000;
  let offset = 0;

  while (true) {
    const { data, error } = await supabase
      .from('online_customer_cases')
      .select('*')
      .order('case_date', { ascending: false })
      .order('created_at', { ascending: false })
      .range(offset, offset + pageSize - 1);

    if (error) {
      throw new Error(error.message || 'ไม่สามารถดึงข้อมูลเคสลูกค้าออนไลน์จาก Supabase ได้');
    }
    if (!data || data.length === 0) break;

    for (const r of data) {
      allRows.push(mapRowToCustomerCase(r));
    }
    if (data.length < pageSize) break;
    offset += pageSize;
  }

  return allRows;
}

export async function upsertOnlineCustomerCaseToSupabase(
  item: OnlineCustomerCase
): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) return;
  const row = toCustomerCaseRow(item, true);
  if (!row) return;

  const { error } = await supabase
    .from('online_customer_cases')
    .upsert(row, { onConflict: 'id' });
  if (error) {
    if (isMissingCustomerCaseImageUrlsColumnError(error)) {
      const fallbackRow = toCustomerCaseRow(item, false);
      if (fallbackRow) {
        const { error: fallbackError } = await supabase
          .from('online_customer_cases')
          .upsert(fallbackRow, { onConflict: 'id' });
        if (fallbackError) {
          throw new Error(
            fallbackError.message || 'ไม่สามารถบันทึกเคสลูกค้าออนไลน์ลง Supabase ได้'
          );
        }
      }
      if (normalizeCustomerCaseImageUrls(item.imageUrls).length > 0) {
        const err = new Error(
          `${CUSTOMER_CASE_IMAGE_COLUMN_MISSING_CODE}: บันทึกข้อมูลเคสแล้ว แต่ฐานข้อมูล Supabase ยังไม่มีคอลัมน์ image_urls สำหรับเก็บลิงก์รูปภาพ กรุณารันคำสั่ง SQL เพิ่มคอลัมน์ 1 บรรทัดแล้วกดส่งซ้ำ`
        );
        (err as any).code = CUSTOMER_CASE_IMAGE_COLUMN_MISSING_CODE;
        throw err;
      }
      return;
    }
    throw new Error(error.message || 'ไม่สามารถบันทึกเคสลูกค้าออนไลน์ลง Supabase ได้');
  }
}

export async function upsertOnlineCustomerCasesBatchToSupabase(
  items: OnlineCustomerCase[]
): Promise<number> {
  const supabase = getSupabaseClient();
  if (!supabase || items.length === 0) return 0;

  const buildRows = (includeImageUrls: boolean) => {
    const byId = new Map<string, Record<string, any>>();
    for (const item of items) {
      const row = toCustomerCaseRow(item, includeImageUrls);
      if (row) byId.set(row.id, row);
    }
    return Array.from(byId.values());
  };

  let rows = buildRows(true);
  let omitImageUrls = false;
  const chunkSize = 200;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const { error } = await supabase
      .from('online_customer_cases')
      .upsert(rows.slice(i, i + chunkSize), { onConflict: 'id' });
    if (error) {
      if (!omitImageUrls && isMissingCustomerCaseImageUrlsColumnError(error)) {
        omitImageUrls = true;
        rows = buildRows(false);
        const { error: retryErr } = await supabase
          .from('online_customer_cases')
          .upsert(rows.slice(i, i + chunkSize), { onConflict: 'id' });
        if (!retryErr) continue;
        throw new Error(retryErr.message || 'ไม่สามารถย้ายเคสลูกค้าออนไลน์เข้า Supabase ได้');
      }
      throw new Error(error.message || 'ไม่สามารถย้ายเคสลูกค้าออนไลน์เข้า Supabase ได้');
    }
  }
  return rows.length;
}

export async function deleteOnlineCustomerCaseFromSupabase(caseId: string): Promise<void> {
  const cleanId = toSafeText(caseId, 160);
  if (!cleanId) return;
  const supabase = getSupabaseClient();
  if (!supabase) return;

  const { error } = await supabase.from('online_customer_cases').delete().eq('id', cleanId);
  if (error) {
    throw new Error(error.message || 'ไม่สามารถลบเคสลูกค้าออนไลน์บน Supabase ได้');
  }
}

/* ============================================================================
 * 8. DRIVER DAILY EXPENSE LOGS (`public.driver_daily_expense_logs`)
 * ========================================================================== */

export function mapRowToDriverDailyExpenseLog(
  row: Record<string, any>,
  idx = 0
): DriverDailyExpenseLogRecord {
  const rowsRaw = Array.isArray(row.delivery_rows) ? row.delivery_rows : [];
  const deliveryRows: DriverDailyDeliveryRow[] = rowsRaw.map((dr: any, i: number) => ({
    rowNo: toSafeInt(dr?.rowNo, i + 1),
    startMileage: toSafeText(dr?.startMileage, 40),
    endMileage: toSafeText(dr?.endMileage, 40),
    docNo: toSafeText(dr?.docNo, 120),
    customerRoute: toSafeText(dr?.customerRoute, 300),
    qty350ml: Math.max(0, toSafeInt(dr?.qty350ml, 0)),
    qty600ml: Math.max(0, toSafeInt(dr?.qty600ml, 0)),
    qty1500ml: Math.max(0, toSafeInt(dr?.qty1500ml, 0)),
    ...(dr?.jobType === 'sales_preorder' || dr?.jobType === 'online'
      ? { jobType: dr.jobType }
      : {}),
    ...(dr?.startMileagePhoto ? { startMileagePhoto: toSafeText(dr.startMileagePhoto, 1200) } : {}),
    ...(dr?.endMileagePhoto ? { endMileagePhoto: toSafeText(dr.endMileagePhoto, 1200) } : {}),
    ...(dr?.startRecordedAt ? { startRecordedAt: toSafeText(dr.startRecordedAt, 80) } : {}),
    ...(dr?.endRecordedAt ? { endRecordedAt: toSafeText(dr.endRecordedAt, 80) } : {}),
    ...(dr?.expenseSubmittedAt ? { expenseSubmittedAt: toSafeText(dr.expenseSubmittedAt, 80) } : {}),
  }));

  const rowWithStartPhoto = deliveryRows.find((dr) => dr.startMileagePhoto);
  const rowWithEndPhoto = deliveryRows.find((dr) => dr.endMileagePhoto);
  const rowWithExpenseSubmitted = deliveryRows.find((dr) => dr.expenseSubmittedAt);

  return {
    logId: toSafeText(row.log_id, 160),
    logDate: toSafeText(row.log_date, 32),
    vehiclePlate: toSafeText(row.vehicle_plate, 60),
    driverName: toSafeText(row.driver_name, 160),
    driverUsername: toSafeText(row.driver_username, 120),
    helperName: toSafeText(row.helper_name, 160),
    assignedRoutesSummary: toSafeText(row.assigned_routes_summary, 500),
    startMileage: toSafeText(row.start_mileage, 40),
    endMileage: toSafeText(row.end_mileage, 40),
    totalDistanceKm: toSafeNumber(row.total_distance_km, 0),
    total350ml: Math.max(0, toSafeInt(row.total_350ml, 0)),
    total600ml: Math.max(0, toSafeInt(row.total_600ml, 0)),
    total1500ml: Math.max(0, toSafeInt(row.total_1500ml, 0)),
    cashAdvance: toSafeNumber(row.cash_advance, 0),
    fuelCost: toSafeNumber(row.fuel_cost, 0),
    fuelMileage: toSafeText(row.fuel_mileage, 40),
    tollFee: toSafeNumber(row.toll_fee, 0),
    parkingFee: toSafeNumber(row.parking_fee, 0),
    allowanceFee: toSafeNumber(row.allowance_fee, 0),
    extraAdvance: toSafeNumber(row.extra_advance, 0),
    otherExpense: toSafeNumber(row.other_expense, 0),
    totalExpenseAmount: toSafeNumber(row.total_expense_amount, 0),
    deliveryRows,
    startMileagePhoto:
      toSafeText(row.start_mileage_photo, 1200) || rowWithStartPhoto?.startMileagePhoto || undefined,
    endMileagePhoto:
      toSafeText(row.end_mileage_photo, 1200) || rowWithEndPhoto?.endMileagePhoto || undefined,
    startMileageRecordedAt:
      toSafeText(row.start_mileage_recorded_at, 80) || rowWithStartPhoto?.startRecordedAt || undefined,
    endMileageRecordedAt:
      toSafeText(row.end_mileage_recorded_at, 80) || rowWithEndPhoto?.endRecordedAt || undefined,
    expenseSubmittedAt:
      toSafeText(row.expense_submitted_at, 80) || rowWithExpenseSubmitted?.expenseSubmittedAt || undefined,
    updatedAt: toSafeText(row.updated_at, 80),
    updatedBy: toSafeText(row.updated_by, 160),
    sheetsRowIndex: idx + 2,
  };
}

function toDriverDailyExpenseLogRow(
  record: DriverDailyExpenseLogRecord
): Record<string, any> | null {
  const logId = toSafeText(record.logId, 160);
  if (!logId) return null;
  const nowIso = new Date().toISOString();

  return {
    log_id: logId,
    log_date: toSafeText(record.logDate, 32),
    vehicle_plate: toSafeText(record.vehiclePlate, 60),
    driver_name: toSafeText(record.driverName, 160),
    driver_username: toSafeText(record.driverUsername, 120),
    helper_name: toSafeText(record.helperName, 160),
    assigned_routes_summary: toSafeText(record.assignedRoutesSummary, 500),
    start_mileage: toSafeText(record.startMileage, 40),
    end_mileage: toSafeText(record.endMileage, 40),
    total_distance_km: toSafeNumber(record.totalDistanceKm, 0),
    total_350ml: Math.max(0, toSafeInt(record.total350ml, 0)),
    total_600ml: Math.max(0, toSafeInt(record.total600ml, 0)),
    total_1500ml: Math.max(0, toSafeInt(record.total1500ml, 0)),
    cash_advance: toSafeNumber(record.cashAdvance, 0),
    fuel_cost: toSafeNumber(record.fuelCost, 0),
    fuel_mileage: toSafeText(record.fuelMileage, 40),
    toll_fee: toSafeNumber(record.tollFee, 0),
    parking_fee: toSafeNumber(record.parkingFee, 0),
    allowance_fee: toSafeNumber(record.allowanceFee, 0),
    extra_advance: toSafeNumber(record.extraAdvance, 0),
    other_expense: toSafeNumber(record.otherExpense, 0),
    total_expense_amount: toSafeNumber(record.totalExpenseAmount, 0),
    delivery_rows: Array.isArray(record.deliveryRows) ? record.deliveryRows : [],
    updated_at: toSafeText(record.updatedAt, 80) || nowIso,
    updated_by: toSafeText(record.updatedBy, 160),
    synced_at: nowIso,
  };
}

export async function fetchDriverDailyExpenseLogsFromSupabase(
  options?: OnlineOpsFetchOptions
): Promise<DriverDailyExpenseLogRecord[]> {
  const supabase = getSupabaseClient();
  if (!supabase) return [];
  const cutoffIso = resolveCutoffIso(options, DEFAULT_EXPENSE_LOG_DAYS_BACK);
  const cacheKey = `driver_daily_expense_logs::${cutoffIso ?? 'ALL'}`;

  return runCachedOnlineOpsRead(cacheKey, Boolean(options?.bypassCache), async () => {
    const allRows: DriverDailyExpenseLogRecord[] = [];
    const pageSize = 1000;
    let offset = 0;

    while (true) {
      let query = supabase
        .from('driver_daily_expense_logs')
        .select('*')
        .order('log_date', { ascending: false })
        .order('updated_at', { ascending: false })
        .range(offset, offset + pageSize - 1);

      if (cutoffIso) {
        query = query.gte('log_date', cutoffIso);
      }

      const { data, error } = await query;

      if (error) {
        throw new Error(error.message || 'ไม่สามารถดึงบันทึกค่าใช้จ่ายคนขับจาก Supabase ได้');
      }
      if (!data || data.length === 0) break;

      for (let i = 0; i < data.length; i++) {
        allRows.push(mapRowToDriverDailyExpenseLog(data[i], offset + i));
      }
      if (data.length < pageSize) break;
      offset += pageSize;
    }

    return allRows;
  });
}

export async function saveDriverDailyExpenseLogToSupabase(
  record: DriverDailyExpenseLogRecord
): Promise<{ mode: 'updated' | 'appended' }> {
  const supabase = getSupabaseClient();
  if (!supabase || !record?.logId) {
    throw new Error('ไม่สามารถเชื่อมต่อ Supabase หรือไม่พบรหัสบันทึก (logId)');
  }
  const row = toDriverDailyExpenseLogRow(record);
  if (!row) throw new Error('ข้อมูลบันทึกค่าใช้จ่ายคนขับไม่ถูกต้อง');

  const { data: existing } = await supabase
    .from('driver_daily_expense_logs')
    .select('log_id')
    .eq('log_id', row.log_id)
    .maybeSingle();

  const { error } = await supabase
    .from('driver_daily_expense_logs')
    .upsert(row, { onConflict: 'log_id' });
  if (error) {
    throw new Error(error.message || 'ไม่สามารถบันทึกค่าใช้จ่ายคนขับลง Supabase ได้');
  }
  return { mode: existing ? 'updated' : 'appended' };
}

export async function upsertDriverDailyExpenseLogsBatchToSupabase(
  records: DriverDailyExpenseLogRecord[]
): Promise<number> {
  const supabase = getSupabaseClient();
  if (!supabase || records.length === 0) return 0;

  const byId = new Map<string, Record<string, any>>();
  for (const rec of records) {
    const row = toDriverDailyExpenseLogRow(rec);
    if (row) byId.set(row.log_id, row);
  }
  const rows = Array.from(byId.values());
  const chunkSize = 200;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const { error } = await supabase
      .from('driver_daily_expense_logs')
      .upsert(rows.slice(i, i + chunkSize), { onConflict: 'log_id' });
    if (error) {
      throw new Error(error.message || 'ไม่สามารถย้ายบันทึกค่าใช้จ่ายคนขับเข้า Supabase ได้');
    }
  }
  return rows.length;
}

export async function deleteDriverDailyExpenseLogFromSupabase(logId: string): Promise<number> {
  const cleanId = toSafeText(logId, 160);
  if (!cleanId) return 0;
  const supabase = getSupabaseClient();
  if (!supabase) return 0;

  const { error } = await supabase
    .from('driver_daily_expense_logs')
    .delete()
    .eq('log_id', cleanId);
  if (error) {
    throw new Error(error.message || 'ไม่สามารถลบบันทึกค่าใช้จ่ายคนขับบน Supabase ได้');
  }
  return 1;
}

/* ============================================================================
 * Multiplexed Reference-Counted Supabase Realtime Channel (All 8 Tables)
 * ========================================================================== */

export type OnlineOpsRealtimeEventType = 'INSERT' | 'UPDATE' | 'DELETE';

export interface OnlineOpsRealtimeCallbacks {
  onAnyChange?: (table: OnlineOpsTableKey, eventType: OnlineOpsRealtimeEventType) => void;
  onDeliveryPlanEvent?: (
    table: DeliveryPlanTableName,
    eventType: OnlineOpsRealtimeEventType,
    record?: OnlineOrderRawRow,
    deletedId?: number
  ) => void;
  onPostalRouteEvent?: (
    eventType: OnlineOpsRealtimeEventType,
    record?: OnlinePostalRouteMapping,
    deletedPostalCode?: string
  ) => void;
  onPodEvent?: (
    eventType: OnlineOpsRealtimeEventType,
    record?: OnlineDeliveryPodRecord,
    deletedId?: string
  ) => void;
  onAddressPinEvent?: (
    eventType: OnlineOpsRealtimeEventType,
    record?: SupabaseOnlineOpsAddressPinRecord,
    deletedKey?: string
  ) => void;
  onTaxInvoiceEvent?: (
    eventType: OnlineOpsRealtimeEventType,
    record?: ShopeeTaxInvoiceRecord,
    deletedOrderNumber?: string
  ) => void;
  onCustomerCaseEvent?: (
    eventType: OnlineOpsRealtimeEventType,
    record?: OnlineCustomerCase,
    deletedId?: string
  ) => void;
  onDriverExpenseLogEvent?: (
    eventType: OnlineOpsRealtimeEventType,
    record?: DriverDailyExpenseLogRecord,
    deletedId?: string
  ) => void;
  onStatusChange?: (status: string) => void;
}

const activeListeners = new Set<OnlineOpsRealtimeCallbacks>();
let sharedChannel: RealtimeChannel | null = null;

function notifyAny(table: OnlineOpsTableKey, type: OnlineOpsRealtimeEventType): void {
  // Invalidate short-TTL read cache for the changed table so any explicit reload sees fresh data
  invalidateOnlineOpsReadCache(`${table}::`);
  if (table === 'online_delivery_plan' || table === 'sales_delivery_plan') {
    invalidateOnlineOpsReadCache('piggyback_sales_plan::');
  }
  activeListeners.forEach((cb) => {
    try {
      cb.onAnyChange?.(table, type);
    } catch {
      // isolate listener errors
    }
  });
}

/* ============================================================================
 * REUSABLE REALTIME DELTA PATCHERS (Avoid full-table refetches on Realtime events)
 * ========================================================================== */

export function applyDeliveryPlanRealtimeDelta(
  prevRows: OnlineOrderRawRow[],
  table: DeliveryPlanTableName,
  eventType: OnlineOpsRealtimeEventType,
  record?: OnlineOrderRawRow,
  deletedId?: number
): OnlineOrderRawRow[] {
  const targetTab = deliveryPlanTableToSheetTab(table);
  if (eventType === 'DELETE') {
    if (typeof deletedId !== 'number' || !Number.isFinite(deletedId)) return prevRows;
    const filtered = prevRows.filter(
      (r) => !(r.sheetsRowIndex === deletedId && (r.sourceSheetTab || 'OnlineDeliveryPlan') === targetTab)
    );
    return filtered.length === prevRows.length ? prevRows : filtered;
  }
  if (!record) return prevRows;
  const targetId = record.sheetsRowIndex;
  const idx = prevRows.findIndex(
    (r) => r.sheetsRowIndex === targetId && (r.sourceSheetTab || 'OnlineDeliveryPlan') === targetTab
  );
  if (idx >= 0) {
    const next = prevRows.slice();
    next[idx] = record;
    return next;
  }
  return [...prevRows, record];
}

export function applyPodRealtimeDelta(
  prevPods: OnlineDeliveryPodRecord[],
  eventType: OnlineOpsRealtimeEventType,
  record?: OnlineDeliveryPodRecord,
  deletedId?: string
): OnlineDeliveryPodRecord[] {
  if (eventType === 'DELETE') {
    if (!deletedId) return prevPods;
    const filtered = prevPods.filter((p) => p.id !== deletedId);
    return filtered.length === prevPods.length ? prevPods : filtered;
  }
  if (!record || !record.id) return prevPods;
  const idx = prevPods.findIndex((p) => p.id === record.id);
  let next: OnlineDeliveryPodRecord[];
  if (idx >= 0) {
    next = prevPods.slice();
    next[idx] = record;
  } else {
    next = [record, ...prevPods];
  }
  return next.sort((a, b) =>
    (b.deliveredAt || b.updatedAt || '').localeCompare(a.deliveredAt || a.updatedAt || '')
  );
}

export function applyTaxInvoiceListRealtimeDelta(
  prevList: ShopeeTaxInvoiceRecord[],
  eventType: OnlineOpsRealtimeEventType,
  record?: ShopeeTaxInvoiceRecord,
  deletedOrderNumber?: string
): ShopeeTaxInvoiceRecord[] {
  const norm = (s: string) => String(s || '').trim().toUpperCase();
  if (eventType === 'DELETE') {
    const target = norm(deletedOrderNumber || '');
    if (!target) return prevList;
    const filtered = prevList.filter((item) => norm(item.orderNumber) !== target);
    return filtered.length === prevList.length ? prevList : filtered;
  }
  if (!record || !record.orderNumber) return prevList;
  const target = norm(record.orderNumber);
  const idx = prevList.findIndex((item) => norm(item.orderNumber) === target);
  if (idx >= 0) {
    const next = prevList.slice();
    next[idx] = record;
    return next;
  }
  return [record, ...prevList];
}

export function applyPostalRouteRealtimeDelta(
  prevList: OnlinePostalRouteMapping[],
  eventType: OnlineOpsRealtimeEventType,
  record?: OnlinePostalRouteMapping,
  deletedKey?: string
): OnlinePostalRouteMapping[] {
  const norm = (s: string) => String(s || '').trim();
  if (eventType === 'DELETE') {
    const target = norm(deletedKey || '');
    if (!target) return prevList;
    const filtered = prevList.filter((item) => norm(item.postalCode) !== target);
    return filtered.length === prevList.length ? prevList : filtered;
  }
  if (!record || !record.postalCode) return prevList;
  const target = norm(record.postalCode);
  const idx = prevList.findIndex((item) => norm(item.postalCode) === target);
  if (idx >= 0) {
    const next = prevList.slice();
    next[idx] = record;
    return next;
  }
  return [...prevList, record];
}

function ensureSharedOnlineOpsChannel(): void {
  if (sharedChannel || activeListeners.size === 0) return;
  const supabase = getSupabaseClient();
  if (!supabase) return;

  const channel = supabase
    .channel('iora-online-ops-realtime-v1')
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'online_delivery_plan' },
      (payload) => {
        const type = payload.eventType as OnlineOpsRealtimeEventType;
        notifyAny('online_delivery_plan', type);
        const mapped =
          type !== 'DELETE' && payload.new
            ? mapRowToDeliveryPlan(payload.new as Record<string, any>, 'online_delivery_plan')
            : undefined;
        const deletedId =
          type === 'DELETE' ? Number((payload.old as Record<string, any>)?.id) : undefined;
        activeListeners.forEach((cb) => {
          try {
            cb.onDeliveryPlanEvent?.(
              'online_delivery_plan',
              type,
              mapped,
              Number.isFinite(deletedId) ? deletedId : undefined
            );
          } catch {
            // isolate listener errors
          }
        });
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'sales_delivery_plan' },
      (payload) => {
        const type = payload.eventType as OnlineOpsRealtimeEventType;
        notifyAny('sales_delivery_plan', type);
        const mapped =
          type !== 'DELETE' && payload.new
            ? mapRowToDeliveryPlan(payload.new as Record<string, any>, 'sales_delivery_plan')
            : undefined;
        const deletedId =
          type === 'DELETE' ? Number((payload.old as Record<string, any>)?.id) : undefined;
        activeListeners.forEach((cb) => {
          try {
            cb.onDeliveryPlanEvent?.(
              'sales_delivery_plan',
              type,
              mapped,
              Number.isFinite(deletedId) ? deletedId : undefined
            );
          } catch {
            // isolate listener errors
          }
        });
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'online_postal_routes' },
      (payload) => {
        const type = payload.eventType as OnlineOpsRealtimeEventType;
        notifyAny('online_postal_routes', type);
        const mapped =
          type !== 'DELETE' && payload.new
            ? mapRowToPostalRoute(payload.new as Record<string, any>)
            : undefined;
        const deletedKey =
          type === 'DELETE'
            ? String((payload.old as Record<string, any>)?.postal_code || '').trim()
            : undefined;
        activeListeners.forEach((cb) => {
          try {
            cb.onPostalRouteEvent?.(type, mapped, deletedKey || undefined);
          } catch {
            // isolate listener errors
          }
        });
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'online_delivery_pods' },
      (payload) => {
        const type = payload.eventType as OnlineOpsRealtimeEventType;
        notifyAny('online_delivery_pods', type);
        const mapped =
          type !== 'DELETE' && payload.new
            ? mapRowToDeliveryPod(payload.new as Record<string, any>)
            : undefined;
        const deletedId =
          type === 'DELETE'
            ? String((payload.old as Record<string, any>)?.id || '').trim()
            : undefined;
        activeListeners.forEach((cb) => {
          try {
            cb.onPodEvent?.(type, mapped, deletedId || undefined);
          } catch {
            // isolate listener errors
          }
        });
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'online_address_pins' },
      (payload) => {
        const type = payload.eventType as OnlineOpsRealtimeEventType;
        notifyAny('online_address_pins', type);
        const mapped =
          type !== 'DELETE' && payload.new
            ? mapRowToAddressPin(payload.new as Record<string, any>)
            : undefined;
        const deletedKey =
          type === 'DELETE'
            ? String((payload.old as Record<string, any>)?.address_key || '').trim()
            : undefined;
        activeListeners.forEach((cb) => {
          try {
            cb.onAddressPinEvent?.(type, mapped, deletedKey || undefined);
          } catch {
            // isolate listener errors
          }
        });
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'online_tax_invoices' },
      (payload) => {
        const type = payload.eventType as OnlineOpsRealtimeEventType;
        notifyAny('online_tax_invoices', type);
        const mapped =
          type !== 'DELETE' && payload.new
            ? mapRowToTaxInvoice(payload.new as Record<string, any>)
            : undefined;
        const deletedOrder =
          type === 'DELETE'
            ? String((payload.old as Record<string, any>)?.order_number || '').trim()
            : undefined;
        activeListeners.forEach((cb) => {
          try {
            cb.onTaxInvoiceEvent?.(type, mapped, deletedOrder || undefined);
          } catch {
            // isolate listener errors
          }
        });
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'online_customer_cases' },
      (payload) => {
        const type = payload.eventType as OnlineOpsRealtimeEventType;
        notifyAny('online_customer_cases', type);
        const mapped =
          type !== 'DELETE' && payload.new
            ? mapRowToCustomerCase(payload.new as Record<string, any>)
            : undefined;
        const deletedId =
          type === 'DELETE'
            ? String((payload.old as Record<string, any>)?.id || '').trim()
            : undefined;
        activeListeners.forEach((cb) => {
          try {
            cb.onCustomerCaseEvent?.(type, mapped, deletedId || undefined);
          } catch {
            // isolate listener errors
          }
        });
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'driver_daily_expense_logs' },
      (payload) => {
        const type = payload.eventType as OnlineOpsRealtimeEventType;
        notifyAny('driver_daily_expense_logs', type);
        const mapped =
          type !== 'DELETE' && payload.new
            ? mapRowToDriverDailyExpenseLog(payload.new as Record<string, any>)
            : undefined;
        const deletedId =
          type === 'DELETE'
            ? String((payload.old as Record<string, any>)?.log_id || '').trim()
            : undefined;
        activeListeners.forEach((cb) => {
          try {
            cb.onDriverExpenseLogEvent?.(type, mapped, deletedId || undefined);
          } catch {
            // isolate listener errors
          }
        });
      }
    )
    .subscribe((status) => {
      activeListeners.forEach((cb) => {
        try {
          cb.onStatusChange?.(status);
        } catch {
          // isolate listener errors
        }
      });
    });

  sharedChannel = channel;
}

function teardownSharedOnlineOpsChannelIfUnused(): void {
  if (activeListeners.size > 0 || !sharedChannel) return;
  const supabase = getSupabaseClient();
  const ch = sharedChannel;
  sharedChannel = null;
  if (supabase) {
    try {
      void supabase.removeChannel(ch);
    } catch {
      // ignore cleanup errors
    }
  }
}

/**
 * Reference-counted single-channel Realtime subscription for all 8 Total_DB_Online tables.
 * Multiple mounted screens share 1 WebSocket channel and clean up when the last listener unmounts.
 */
export function subscribeOnlineOpsRealtime(callbacks: OnlineOpsRealtimeCallbacks): () => void {
  if (!isSupabaseConfigured) {
    return () => {};
  }
  activeListeners.add(callbacks);
  ensureSharedOnlineOpsChannel();

  let unsubscribed = false;
  return () => {
    if (unsubscribed) return;
    unsubscribed = true;
    activeListeners.delete(callbacks);
    teardownSharedOnlineOpsChannelIfUnused();
  };
}
