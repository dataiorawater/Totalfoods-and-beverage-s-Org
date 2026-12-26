import type { RealtimeChannel } from '@supabase/supabase-js';
import type {
  Customer,
  CustomerLocation,
  DepositRecord,
  DepositStatus,
  Expense,
  FreebieItem,
  MultiDropPaymentMode,
  Order,
  OrderDeliveryStop,
  OrderItem,
  OrderStatus,
  SalesDivision,
  StoreCheckIn,
  TaxInvoiceDetails,
} from '../types';
import { getSupabaseClient, isSupabaseConfigured } from './supabaseClient';
import {
  isSyntheticRowId,
  normalizeCustomerNameKey,
  normalizeCustomerPhoneKey,
} from '../utils/customerDuplicateUtils';
import {
  getTodayBangkokYmd,
  isMissingTableError,
  toSafeDateYmd,
  toSafeIso,
  toSafeNumber,
  toSafeOptionalNumber,
  toSafeUrl,
} from '../utils/supabaseHelpers';

export type SalesTableKey =
  | 'sales_orders'
  | 'sales_customers'
  | 'sales_checkins'
  | 'sales_expenses'
  | 'sales_deposits';

export interface SalesTableSpec {
  key: SalesTableKey;
  labelTh: string;
  sheetsTabLabel: string;
  pkColumn: string;
}

export const SALES_TABLE_SPECS: readonly SalesTableSpec[] = [
  {
    key: 'sales_orders',
    labelTh: 'รายการออเดอร์ (Orders · รองรับหลายจุดส่ง)',
    sheetsTabLabel: 'Orders',
    pkColumn: 'order_number',
  },
  {
    key: 'sales_customers',
    labelTh: 'ข้อมูลลูกค้า/ร้านค้า (Customers)',
    sheetsTabLabel: 'Customers',
    pkColumn: 'id',
  },
  {
    key: 'sales_checkins',
    labelTh: 'ประวัติเช็คอินร้านค้า (CheckIn)',
    sheetsTabLabel: 'CheckIn',
    pkColumn: 'id',
  },
  {
    key: 'sales_expenses',
    labelTh: 'บันทึกค่าใช้จ่ายเซลล์ (Expenses)',
    sheetsTabLabel: 'Expenses',
    pkColumn: 'id',
  },
  {
    key: 'sales_deposits',
    labelTh: 'บันทึกเงินประกันสินค้า (Deposits)',
    sheetsTabLabel: 'Deposits',
    pkColumn: 'id',
  },
];

export interface SupabaseSalesReadyState {
  configured: boolean;
  schemaReady: boolean;
  hasMigratedData: boolean;
  /** True when all 5 tables exist AND data has been migrated or activated (zero-downtime guarantee) */
  activePrimary: boolean;
  missingTables: SalesTableKey[];
  tableCounts: Record<SalesTableKey, number>;
  checkedAt: number;
  error?: string;
}

const SALES_ACTIVATED_STORAGE_KEY = 'iora_supabase_sales_activated';
const SALES_PRIMARY_SESSION_CACHE_KEY = 'iora_sb_sales_primary_ok_v1';
const READY_CACHE_TTL_MS = 6 * 60 * 60_000; // 6 hours — migration modal uses forceRefresh=true
export const DEFAULT_SALES_HISTORY_DAYS = 14;

export interface SalesFetchOptions {
  /** Override default 14-day window (e.g., 30, 60) */
  daysBack?: number;
  /** When true, fetches complete unbounded history */
  includeAllHistory?: boolean;
  /** Delta Sync: fetch only rows with updated_at (or created_at) strictly newer than this ISO timestamp */
  updatedAfterIso?: string;
}

function resolveSalesCutoff(
  options?: SalesFetchOptions,
  defaultDays = DEFAULT_SALES_HISTORY_DAYS
): { iso: string; ymd: string } | null {
  if (options?.includeAllHistory) return null;
  const days =
    typeof options?.daysBack === 'number' && Number.isFinite(options.daysBack) && options.daysBack > 0
      ? Math.floor(options.daysBack)
      : defaultDays;
  const dt = new Date(Date.now() - days * 86_400_000);
  const bangkok = new Date(dt.getTime() + 7 * 60 * 60 * 1000);
  return {
    iso: dt.toISOString(),
    ymd: bangkok.toISOString().slice(0, 10),
  };
}

/** Guard against storing huge inline base64 data URLs inside Postgres (prevents TOAST bloat & Egress spikes) */
function sanitizeUrlForDb(value?: string | null): string {
  const safe = toSafeUrl(value);
  if (!safe) return '';
  if (safe.toLowerCase().startsWith('data:') && safe.length > 4096) {
    return '';
  }
  return safe;
}

const ORDER_SELECT_COLUMNS = [
  'order_number',
  'id',
  'created_at',
  'salesperson_id',
  'salesperson_email',
  'salesperson_name',
  'customer_name',
  'customer_phone',
  'items',
  'freebies',
  'total_amount',
  'discount',
  'net_amount',
  'note',
  'requested_delivery_date',
  'payment_method',
  'location',
  'status',
  'require_tax_invoice',
  'tax_invoice_details',
  'delivery_driver_id',
  'delivery_driver_name',
  'delivery_vehicle',
  'delivery_sequence',
  'delivery_proof_photo',
  'delivery_proof_note',
  'delivered_at',
  'sales_channel',
  'bill_number',
  'delivery_plan_date',
  'is_assigned_to_truck',
  'delivery_mode',
  'payment_collection_mode',
  'lump_sum_stop_number',
  'delivery_stops',
  'updated_at',
].join(',');

const CUSTOMER_SELECT_COLUMNS = [
  'id',
  'name',
  'phone',
  'address',
  'route_name',
  'route_id',
  'salesperson_name',
  'maps_url',
  'latitude',
  'longitude',
  'notes',
  'photo_urls',
  'updated_at',
].join(',');

const EXPENSE_SELECT_COLUMNS = [
  'id',
  'created_at',
  'expense_date',
  'salesperson_id',
  'salesperson_name',
  'expense_type',
  'amount',
  'receipt_url',
  'note',
  'status',
  'start_mileage',
  'end_mileage',
  'distance',
  'start_mileage_photo',
  'end_mileage_photo',
  'updated_at',
].join(',');

const DEPOSIT_SELECT_COLUMNS = [
  'id',
  'deposit_number',
  'created_at',
  'customer_id',
  'customer_name',
  'customer_phone',
  'customer_address',
  'route_name',
  'item_type',
  'quantity',
  'unit_price',
  'total_amount',
  'refunded_amount',
  'deducted_amount',
  'status',
  'payment_method',
  'slip_photo_url',
  'received_by',
  'received_by_id',
  'refunded_at',
  'refunded_by',
  'refund_reason',
  'notes',
  'updated_at',
].join(',');

let cachedSalesReady: SupabaseSalesReadyState | null = null;
let cachedSalesPrimaryOkTs = 0;
let inFlightSalesCheck: Promise<SupabaseSalesReadyState> | null = null;
let inFlightSalesPrimaryProbe: Promise<boolean> | null = null;

function readSalesPrimarySessionCache(): boolean {
  if (cachedSalesPrimaryOkTs > 0 && Date.now() - cachedSalesPrimaryOkTs < READY_CACHE_TTL_MS) {
    return true;
  }
  try {
    if (typeof sessionStorage === 'undefined') return false;
    const raw = sessionStorage.getItem(SALES_PRIMARY_SESSION_CACHE_KEY);
    if (!raw) return false;
    const ts = Number(raw);
    if (Number.isFinite(ts) && Date.now() - ts < READY_CACHE_TTL_MS) {
      cachedSalesPrimaryOkTs = ts;
      return true;
    }
  } catch {
    // ignore storage errors
  }
  return false;
}

function writeSalesPrimarySessionCache(): void {
  const now = Date.now();
  cachedSalesPrimaryOkTs = now;
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(SALES_PRIMARY_SESSION_CACHE_KEY, String(now));
    }
  } catch {
    // ignore storage errors
  }
}

function emptyCounts(): Record<SalesTableKey, number> {
  return {
    sales_orders: 0,
    sales_customers: 0,
    sales_checkins: 0,
    sales_expenses: 0,
    sales_deposits: 0,
  };
}

function isActivatedFlagSet(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(SALES_ACTIVATED_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function markSupabaseSalesActivated(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SALES_ACTIVATED_STORAGE_KEY, 'true');
    }
  } catch {
    // ignore storage errors
  }
  resetSupabaseSalesReadyCache();
}

export function resetSupabaseSalesReadyCache(): void {
  cachedSalesReady = null;
  cachedSalesPrimaryOkTs = 0;
  inFlightSalesCheck = null;
  inFlightSalesPrimaryProbe = null;
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(SALES_PRIMARY_SESSION_CACHE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export async function checkSupabaseSalesReady(
  forceRefresh = false
): Promise<SupabaseSalesReadyState> {
  if (!isSupabaseConfigured) {
    return {
      configured: false,
      schemaReady: false,
      hasMigratedData: false,
      activePrimary: false,
      missingTables: SALES_TABLE_SPECS.map((t) => t.key),
      tableCounts: emptyCounts(),
      checkedAt: Date.now(),
    };
  }

  const now = Date.now();
  if (!forceRefresh && cachedSalesReady && now - cachedSalesReady.checkedAt < READY_CACHE_TTL_MS) {
    return cachedSalesReady;
  }

  if (!forceRefresh && inFlightSalesCheck) {
    return inFlightSalesCheck;
  }

  const run = async (): Promise<SupabaseSalesReadyState> => {
    const supabase = getSupabaseClient();
    if (!supabase) {
      return {
        configured: false,
        schemaReady: false,
        hasMigratedData: false,
        activePrimary: false,
        missingTables: SALES_TABLE_SPECS.map((t) => t.key),
        tableCounts: emptyCounts(),
        checkedAt: Date.now(),
      };
    }

    const counts = emptyCounts();
    const missingTables: SalesTableKey[] = [];
    let firstOtherError = '';

    await Promise.all(
      SALES_TABLE_SPECS.map(async (spec) => {
        const { count, error } = await supabase
          .from(spec.key)
          .select(spec.pkColumn, { count: 'exact', head: true })
          .limit(1);

        if (error) {
          if (isMissingTableError(error)) {
            missingTables.push(spec.key);
          } else if (!firstOtherError) {
            firstOtherError = error.message || 'ไม่สามารถตรวจสอบตาราง Sales บน Supabase ได้';
          }
        } else {
          counts[spec.key] = typeof count === 'number' ? count : 0;
        }
      })
    );

    const schemaReady = missingTables.length === 0 && !firstOtherError;
    const totalRows =
      counts.sales_orders +
      counts.sales_customers +
      counts.sales_checkins +
      counts.sales_expenses +
      counts.sales_deposits;
    const hasMigratedData = schemaReady && (totalRows > 0 || isActivatedFlagSet());
    const result: SupabaseSalesReadyState = {
      configured: true,
      schemaReady,
      hasMigratedData,
      activePrimary: schemaReady && hasMigratedData,
      missingTables,
      tableCounts: counts,
      checkedAt: Date.now(),
      error: firstOtherError || undefined,
    };

    cachedSalesReady = result;
    if (result.activePrimary) {
      writeSalesPrimarySessionCache();
    }
    return result;
  };

  inFlightSalesCheck = run().finally(() => {
    inFlightSalesCheck = null;
  });

  return inFlightSalesCheck;
}

export async function isSupabaseSalesPrimaryActive(): Promise<boolean> {
  if (!isSupabaseConfigured) return false;
  if (readSalesPrimarySessionCache()) return true;
  if (cachedSalesReady && Date.now() - cachedSalesReady.checkedAt < READY_CACHE_TTL_MS) {
    return cachedSalesReady.activePrimary;
  }
  if (inFlightSalesPrimaryProbe) return inFlightSalesPrimaryProbe;

  const probe = async (): Promise<boolean> => {
    const supabase = getSupabaseClient();
    if (!supabase) return false;
    try {
      // Lightweight 1-row probe (avoids 5 parallel count:'exact' full-table scans)
      const { data, error } = await supabase.from('sales_orders').select('order_number').limit(1);
      if (!error && ((Array.isArray(data) && data.length > 0) || isActivatedFlagSet())) {
        writeSalesPrimarySessionCache();
        return true;
      }
    } catch {
      // Fallback to full check below
    }
    const state = await checkSupabaseSalesReady(false);
    return state.activePrimary;
  };

  inFlightSalesPrimaryProbe = probe().finally(() => {
    inFlightSalesPrimaryProbe = null;
  });
  return inFlightSalesPrimaryProbe;
}

/* ============================================================================
 * Shared Sanitizers
 * ========================================================================== */

function toSafePaymentMethod(value?: string | null): 'cash' | 'transfer' | 'credit' {
  const v = String(value || '').trim().toLowerCase();
  if (v === 'transfer' || v.includes('โอน')) return 'transfer';
  if (v === 'credit' || v.includes('เครดิต')) return 'credit';
  return 'cash';
}

function toSafeOrderStatus(value?: string | null): OrderStatus {
  const v = String(value || '').trim().toLowerCase();
  if (v === 'confirmed' || v.includes('ยืนยัน')) return 'confirmed';
  if (v === 'delivering' || v.includes('กำลัง')) return 'delivering';
  if (v === 'completed' || v.includes('สำเร็จ') || v.includes('ส่งแล้ว')) return 'completed';
  if (v === 'cancelled' || v.includes('ยกเลิก')) return 'cancelled';
  return 'pending';
}

function toSafeDepositStatus(value?: string | null): DepositStatus {
  const v = String(value || '').trim().toLowerCase();
  if (v === 'refunded') return 'refunded';
  if (v === 'forfeited') return 'forfeited';
  if (v === 'partial_refunded') return 'partial_refunded';
  return 'active';
}

function buildDeterministicCustomerId(c: Pick<Customer, 'id' | 'name' | 'phone'>, index = 0): string {
  const existingId = String(c.id || '').trim();
  if (existingId && !isSyntheticRowId(existingId)) {
    return existingId.slice(0, 120);
  }
  const nameKey = normalizeCustomerNameKey(c.name || '');
  const phoneKey = normalizeCustomerPhoneKey(c.phone || '');
  const rawKey = `${nameKey}|${phoneKey}`;
  // Compact stable FNV-1a hash so Thai names map cleanly into an ASCII ID <= 64 chars
  let h1 = 0x811c9dc5;
  for (let i = 0; i < rawKey.length; i++) {
    h1 ^= rawKey.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193);
  }
  const hex = (h1 >>> 0).toString(16).padStart(8, '0');
  const suffix = phoneKey ? phoneKey.slice(-6) : String(index + 1);
  return `cust-${hex}-${suffix}`;
}

/* ============================================================================
 * 1. SALES ORDERS (`public.sales_orders`)
 * ========================================================================== */

export function mapRowToOrder(row: Record<string, any>): Order {
  const rawLocation = row.location && typeof row.location === 'object' ? row.location : {};
  const location: CustomerLocation = {
    address: rawLocation.address ? String(rawLocation.address) : undefined,
    latitude: toSafeOptionalNumber(rawLocation.latitude) ?? undefined,
    longitude: toSafeOptionalNumber(rawLocation.longitude) ?? undefined,
    mapsUrl: rawLocation.mapsUrl ? toSafeUrl(String(rawLocation.mapsUrl)) : undefined,
  };

  const deliveryStops: OrderDeliveryStop[] | undefined =
    Array.isArray(row.delivery_stops) && row.delivery_stops.length > 0
      ? (row.delivery_stops as OrderDeliveryStop[])
      : undefined;

  const deliveryMode: 'single' | 'multi_drop' | undefined =
    row.delivery_mode === 'multi_drop' || (deliveryStops && deliveryStops.length > 1)
      ? 'multi_drop'
      : row.delivery_mode === 'single'
        ? 'single'
        : undefined;

  const paymentCollectionMode: MultiDropPaymentMode | undefined =
    row.payment_collection_mode === 'split' || row.payment_collection_mode === 'lump_sum'
      ? (row.payment_collection_mode as MultiDropPaymentMode)
      : undefined;

  const salesChannel: SalesDivision | undefined =
    row.sales_channel === 'preorder' || row.sales_channel === 'motorcycle'
      ? (row.sales_channel as SalesDivision)
      : undefined;

  const orderNumber = String(row.order_number || '').trim();
  return {
    id: String(row.id || '').trim() || orderNumber,
    orderNumber,
    createdAt: row.created_at ? String(row.created_at) : new Date().toISOString(),
    salespersonId: String(row.salesperson_id || ''),
    salespersonEmail: String(row.salesperson_email || '') || undefined,
    salespersonName: String(row.salesperson_name || ''),
    customerName: String(row.customer_name || ''),
    customerPhone: String(row.customer_phone || ''),
    items: Array.isArray(row.items) ? (row.items as OrderItem[]) : [],
    freebies: Array.isArray(row.freebies) && row.freebies.length > 0 ? (row.freebies as FreebieItem[]) : undefined,
    totalAmount: toSafeNumber(row.total_amount, 0),
    discount: toSafeNumber(row.discount, 0),
    netAmount: toSafeNumber(row.net_amount, 0),
    note: String(row.note || '') || undefined,
    requestedDeliveryDate: String(row.requested_delivery_date || '') || undefined,
    paymentMethod: toSafePaymentMethod(row.payment_method),
    location,
    status: toSafeOrderStatus(row.status),
    syncedToSheets: true,
    requireTaxInvoice: Boolean(row.require_tax_invoice),
    taxInvoiceDetails:
      row.tax_invoice_details && typeof row.tax_invoice_details === 'object'
        ? (row.tax_invoice_details as TaxInvoiceDetails)
        : undefined,
    updatedAt: row.updated_at ? String(row.updated_at) : undefined,
    deliveryDriverId: String(row.delivery_driver_id || '') || undefined,
    deliveryDriverName: String(row.delivery_driver_name || '') || undefined,
    deliveryVehicle: String(row.delivery_vehicle || '') || undefined,
    deliverySequence: toSafeOptionalNumber(row.delivery_sequence) ?? undefined,
    deliveryProofPhoto: toSafeUrl(row.delivery_proof_photo) || undefined,
    deliveryProofNote: String(row.delivery_proof_note || '') || undefined,
    deliveredAt: row.delivered_at ? String(row.delivered_at) : undefined,
    salesChannel,
    billNumber: String(row.bill_number || '') || undefined,
    deliveryPlanDate: String(row.delivery_plan_date || '') || undefined,
    isAssignedToTruck: Boolean(row.is_assigned_to_truck),
    deliveryMode,
    paymentCollectionMode,
    lumpSumStopNumber: toSafeOptionalNumber(row.lump_sum_stop_number) ?? undefined,
    deliveryStops,
  };
}

function toOrderRow(order: Order): Record<string, any> {
  const nowIso = new Date().toISOString();
  const orderNumber = String(order.orderNumber || order.id || '').trim() || `ORD-${Date.now()}`;
  const isMultiDrop =
    order.deliveryMode === 'multi_drop' ||
    (Array.isArray(order.deliveryStops) && order.deliveryStops.length > 1);

  return {
    order_number: orderNumber,
    id: String(order.id || '').trim() || orderNumber,
    created_at: toSafeIso(order.createdAt) || nowIso,
    salesperson_id: String(order.salespersonId || ''),
    salesperson_email: String(order.salespersonEmail || ''),
    salesperson_name: String(order.salespersonName || ''),
    customer_name: String(order.customerName || ''),
    customer_phone: String(order.customerPhone || ''),
    items: Array.isArray(order.items) ? order.items : [],
    freebies: Array.isArray(order.freebies) ? order.freebies : [],
    total_amount: toSafeNumber(order.totalAmount, 0),
    discount: toSafeNumber(order.discount, 0),
    net_amount: toSafeNumber(order.netAmount, 0),
    note: String(order.note || ''),
    requested_delivery_date: String(order.requestedDeliveryDate || ''),
    payment_method: toSafePaymentMethod(order.paymentMethod),
    location: order.location
      ? {
          address: order.location.address || '',
          latitude: toSafeOptionalNumber(order.location.latitude) ?? undefined,
          longitude: toSafeOptionalNumber(order.location.longitude) ?? undefined,
          mapsUrl: toSafeUrl(order.location.mapsUrl),
        }
      : {},
    status: toSafeOrderStatus(order.status),
    require_tax_invoice: Boolean(order.requireTaxInvoice),
    tax_invoice_details: order.taxInvoiceDetails ?? null,
    delivery_driver_id: String(order.deliveryDriverId || ''),
    delivery_driver_name: String(order.deliveryDriverName || ''),
    delivery_vehicle: String(order.deliveryVehicle || ''),
    delivery_sequence: toSafeOptionalNumber(order.deliverySequence),
    delivery_proof_photo: sanitizeUrlForDb(order.deliveryProofPhoto),
    delivery_proof_note: String(order.deliveryProofNote || ''),
    delivered_at: toSafeIso(order.deliveredAt),
    sales_channel: String(order.salesChannel || ''),
    bill_number: String(order.billNumber || ''),
    delivery_plan_date: String(order.deliveryPlanDate || ''),
    is_assigned_to_truck: Boolean(order.isAssignedToTruck),
    delivery_mode: isMultiDrop ? 'multi_drop' : 'single',
    payment_collection_mode: String(order.paymentCollectionMode || ''),
    lump_sum_stop_number: toSafeOptionalNumber(order.lumpSumStopNumber),
    delivery_stops: Array.isArray(order.deliveryStops) ? order.deliveryStops : [],
    updated_at: toSafeIso(order.updatedAt) || nowIso,
  };
}

export async function fetchOrdersFromSupabase(options?: SalesFetchOptions): Promise<Order[]> {
  const supabase = getSupabaseClient();
  if (!supabase) return [];

  const updatedAfter = String(options?.updatedAfterIso || '').trim();
  const cutoff = updatedAfter ? null : resolveSalesCutoff(options, DEFAULT_SALES_HISTORY_DAYS);

  const collected: Order[] = [];
  const pageSize = 1000;
  let offset = 0;

  while (offset < 30000) {
    let query = supabase
      .from('sales_orders')
      .select(ORDER_SELECT_COLUMNS)
      .order('created_at', { ascending: false })
      .range(offset, offset + pageSize - 1);

    if (updatedAfter) {
      query = query.gt('updated_at', updatedAfter);
    } else if (cutoff) {
      // Always include open/in-progress orders alongside recent 14-day history so pending jobs never vanish
      query = query.or(
        `created_at.gte.${cutoff.iso},updated_at.gte.${cutoff.iso},status.in.(pending,confirmed,delivering)`
      );
    }

    const { data, error } = await query;

    if (error) {
      throw new Error(error.message || 'ไม่สามารถดึงรายการออเดอร์จาก Supabase ได้');
    }

    const rows = data || [];
    for (const row of rows as Record<string, any>[]) {
      collected.push(mapRowToOrder(row));
    }
    if (rows.length < pageSize) break;
    offset += pageSize;
  }

  return collected;
}

/**
 * Lightweight targeted fetch of specific sales orders by order_number (for Driver Jobs mobile view)
 */
export async function fetchOrdersByOrderNumbersFromSupabase(
  orderNumbers: string[]
): Promise<Order[]> {
  const supabase = getSupabaseClient();
  if (!supabase) return [];

  const uniqueKeys = Array.from(
    new Set(
      orderNumbers
        .map((n) => String(n || '').trim())
        .filter(Boolean)
        .flatMap((n) => [n, n.toUpperCase()])
    )
  );
  if (uniqueKeys.length === 0) return [];

  const collected: Order[] = [];
  const chunkSize = 100;
  for (let i = 0; i < uniqueKeys.length; i += chunkSize) {
    const batch = uniqueKeys.slice(i, i + chunkSize);
    const { data, error } = await supabase
      .from('sales_orders')
      .select('*')
      .in('order_number', batch);
    if (error) {
      throw new Error(error.message || 'ไม่สามารถดึงข้อมูลออเดอร์ที่เกี่ยวข้องจาก Supabase ได้');
    }
    for (const row of (data || []) as Record<string, any>[]) {
      collected.push(mapRowToOrder(row));
    }
  }

  return collected;
}

export async function upsertOrderToSupabase(order: Order): Promise<Order> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    throw new Error('Supabase ยังไม่ได้เชื่อมต่อ');
  }
  const row = toOrderRow({ ...order, updatedAt: order.updatedAt || new Date().toISOString() });
  const { data, error } = await supabase
    .from('sales_orders')
    .upsert(row, { onConflict: 'order_number' })
    .select('*')
    .maybeSingle();

  if (error) {
    throw new Error(error.message || 'ไม่สามารถบันทึกออเดอร์ลง Supabase ได้');
  }
  return data ? mapRowToOrder(data as Record<string, any>) : mapRowToOrder(row);
}

export async function upsertOrdersBatchToSupabase(orders: Order[]): Promise<number> {
  const supabase = getSupabaseClient();
  if (!supabase || orders.length === 0) return 0;

  const byOrderNo = new Map<string, Record<string, any>>();
  for (const order of orders) {
    const row = toOrderRow(order);
    const key = String(row.order_number || '').trim();
    if (!key) continue;
    byOrderNo.set(key, row);
  }

  const rows = Array.from(byOrderNo.values());
  const chunkSize = 200;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    const { error } = await supabase
      .from('sales_orders')
      .upsert(chunk, { onConflict: 'order_number' });
    if (error) {
      throw new Error(error.message || 'ไม่สามารถนำเข้าข้อมูลออเดอร์เข้า Supabase ได้');
    }
  }
  return rows.length;
}

export async function updateOrderStatusInSupabase(
  orderNumber: string,
  newStatus: OrderStatus,
  options?: {
    noteAppend?: string;
    onlyIfCurrentStatusIn?: OrderStatus[];
  }
): Promise<{ updated: boolean; appliedStatus?: OrderStatus }> {
  const cleanOrderNo = String(orderNumber || '').trim();
  if (!cleanOrderNo) return { updated: false };
  const supabase = getSupabaseClient();
  if (!supabase) return { updated: false };

  const candidates = Array.from(new Set([cleanOrderNo, cleanOrderNo.toUpperCase()]));
  const { data: existingList, error: fetchError } = await supabase
    .from('sales_orders')
    .select('order_number,status,note')
    .in('order_number', candidates)
    .limit(1);

  if (fetchError || !existingList || existingList.length === 0) {
    return { updated: false };
  }

  const existing = existingList[0] as { order_number: string; status: string; note?: string };
  const currentStatus = toSafeOrderStatus(existing.status);
  if (
    options?.onlyIfCurrentStatusIn &&
    options.onlyIfCurrentStatusIn.length > 0 &&
    !options.onlyIfCurrentStatusIn.includes(currentStatus)
  ) {
    return { updated: false, appliedStatus: currentStatus };
  }

  const noteTag = String(options?.noteAppend || '').trim();
  let nextNote = String(existing.note || '').trim();
  if (noteTag && !nextNote.includes(noteTag)) {
    nextNote = nextNote ? `${nextNote} ${noteTag}` : noteTag;
  }

  const safeStatus = toSafeOrderStatus(newStatus);
  const { error: updateError } = await supabase
    .from('sales_orders')
    .update({
      status: safeStatus,
      note: nextNote,
      updated_at: new Date().toISOString(),
    })
    .eq('order_number', existing.order_number);

  if (updateError) {
    throw new Error(updateError.message || 'ไม่สามารถอัปเดตสถานะออเดอร์บน Supabase ได้');
  }

  return { updated: true, appliedStatus: safeStatus };
}

export async function updateOrderBillNumbersBatchInSupabase(
  updates: Array<{ orderNumber: string; billNumber: string }>
): Promise<number> {
  const supabase = getSupabaseClient();
  if (!supabase || updates.length === 0) return 0;

  let updatedCount = 0;
  const nowIso = new Date().toISOString();
  for (const item of updates) {
    const cleanNo = String(item.orderNumber || '').trim();
    if (!cleanNo) continue;
    const candidates = Array.from(new Set([cleanNo, cleanNo.toUpperCase()]));
    const { data, error } = await supabase
      .from('sales_orders')
      .update({ bill_number: String(item.billNumber || '').trim(), updated_at: nowIso })
      .in('order_number', candidates)
      .select('order_number');
    if (!error && Array.isArray(data) && data.length > 0) {
      updatedCount += data.length;
    }
  }
  return updatedCount;
}

export async function deleteOrderFromSupabase(orderNumber: string): Promise<number> {
  const cleanOrderNo = String(orderNumber || '').trim();
  if (!cleanOrderNo) return 0;
  const supabase = getSupabaseClient();
  if (!supabase) return 0;

  const candidates = Array.from(new Set([cleanOrderNo, cleanOrderNo.toUpperCase()]));
  const { data, error } = await supabase
    .from('sales_orders')
    .delete()
    .in('order_number', candidates)
    .select('order_number');

  if (error) {
    throw new Error(error.message || 'ไม่สามารถลบออเดอร์บน Supabase ได้');
  }
  return Array.isArray(data) ? data.length : 0;
}

/* ============================================================================
 * 2. SALES CUSTOMERS (`public.sales_customers`)
 * ========================================================================== */

export function mapRowToCustomer(row: Record<string, any>): Customer {
  const photoUrls = Array.isArray(row.photo_urls)
    ? row.photo_urls.map((u: unknown) => toSafeUrl(String(u || ''))).filter(Boolean)
    : [];

  return {
    id: String(row.id || ''),
    name: String(row.name || ''),
    phone: String(row.phone || ''),
    address: String(row.address || ''),
    routeName: String(row.route_name || '') || undefined,
    routeId: String(row.route_id || '') || undefined,
    salespersonName: String(row.salesperson_name || '') || undefined,
    mapsUrl: toSafeUrl(row.maps_url),
    latitude: toSafeOptionalNumber(row.latitude) ?? undefined,
    longitude: toSafeOptionalNumber(row.longitude) ?? undefined,
    updatedAt: row.updated_at ? String(row.updated_at) : undefined,
    notes: String(row.notes || '') || undefined,
    photoUrls: photoUrls.length > 0 ? photoUrls : undefined,
    syncedToSheets: true,
  };
}

function toCustomerRow(customer: Customer, index = 0): Record<string, any> {
  const nowIso = new Date().toISOString();
  const id = buildDeterministicCustomerId(customer, index);
  const photos = Array.isArray(customer.photoUrls)
    ? customer.photoUrls.map((u) => sanitizeUrlForDb(u)).filter(Boolean).slice(0, 5)
    : [];

  return {
    id,
    name: String(customer.name || '').trim() || 'ลูกค้าไม่ระบุชื่อ',
    phone: String(customer.phone || '').trim(),
    address: String(customer.address || '').trim(),
    route_name: String(customer.routeName || '').trim(),
    route_id: String(customer.routeId || '').trim(),
    salesperson_name: String(customer.salespersonName || '').trim(),
    maps_url: toSafeUrl(customer.mapsUrl),
    latitude: toSafeOptionalNumber(customer.latitude),
    longitude: toSafeOptionalNumber(customer.longitude),
    notes: String(customer.notes || ''),
    photo_urls: photos,
    updated_at: toSafeIso(customer.updatedAt) || nowIso,
  };
}

export async function fetchCustomersFromSupabase(
  options?: Pick<SalesFetchOptions, 'updatedAfterIso'>
): Promise<Customer[]> {
  const supabase = getSupabaseClient();
  if (!supabase) return [];

  const updatedAfter = String(options?.updatedAfterIso || '').trim();
  const collected: Customer[] = [];
  const pageSize = 1000;
  let offset = 0;

  while (offset < 30000) {
    let query = supabase
      .from('sales_customers')
      .select(CUSTOMER_SELECT_COLUMNS)
      .order('name', { ascending: true })
      .range(offset, offset + pageSize - 1);

    if (updatedAfter) {
      query = query.gt('updated_at', updatedAfter);
    }

    const { data, error } = await query;

    if (error) {
      throw new Error(error.message || 'ไม่สามารถดึงข้อมูลลูกค้าจาก Supabase ได้');
    }

    const rows = data || [];
    for (const row of rows as Record<string, any>[]) {
      collected.push(mapRowToCustomer(row));
    }
    if (rows.length < pageSize) break;
    offset += pageSize;
  }

  return collected;
}

/**
 * Lightweight primary-key snapshot for deletion reconciliation during customer delta sync.
 * Fetches only the `id` column so hard-deleted records are reliably pruned from local caches.
 */
export async function fetchExistingCustomerIdsFromSupabase(): Promise<Set<string>> {
  const supabase = getSupabaseClient();
  if (!supabase) return new Set();

  const ids = new Set<string>();
  const pageSize = 1000;
  let offset = 0;

  while (offset < 30000) {
    const { data, error } = await supabase
      .from('sales_customers')
      .select('id')
      .order('id', { ascending: true })
      .range(offset, offset + pageSize - 1);

    if (error) {
      throw new Error(error.message || 'ไม่สามารถตรวจสอบรายการลูกค้าที่คงอยู่บน Supabase ได้');
    }

    const rows = data || [];
    for (const row of rows as Array<{ id?: string | null }>) {
      const id = String(row.id || '').trim();
      if (id) ids.add(id);
    }
    if (rows.length < pageSize) break;
    offset += pageSize;
  }

  return ids;
}

/**
 * Lightweight fetch of customer location fields only (skips photo_urls/notes)
 * used by Driver Jobs when resolving latest store pins for Pre-Order & Motocycle orders.
 */
export async function fetchCustomerLocationsFromSupabase(): Promise<Customer[]> {
  const supabase = getSupabaseClient();
  if (!supabase) return [];

  const collected: Customer[] = [];
  const pageSize = 1000;
  let offset = 0;

  while (offset < 30000) {
    const { data, error } = await supabase
      .from('sales_customers')
      .select('id, name, phone, address, maps_url, latitude, longitude, updated_at')
      .order('name', { ascending: true })
      .range(offset, offset + pageSize - 1);

    if (error) {
      throw new Error(error.message || 'ไม่สามารถดึงพิกัดลูกค้าจาก Supabase ได้');
    }

    const rows = data || [];
    for (const row of rows as Record<string, any>[]) {
      collected.push(mapRowToCustomer(row));
    }
    if (rows.length < pageSize) break;
    offset += pageSize;
  }

  return collected;
}

export async function upsertCustomerToSupabase(
  customer: Customer,
  options?: { originalName?: string; originalPhone?: string }
): Promise<{ customer: Customer; mode: 'updated' | 'appended' }> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    throw new Error('Supabase ยังไม่ได้เชื่อมต่อ');
  }

  let resolvedId =
    customer.id && !isSyntheticRowId(customer.id) ? String(customer.id).trim() : '';
  let exists = false;

  if (resolvedId) {
    const { data: byId } = await supabase
      .from('sales_customers')
      .select('id')
      .eq('id', resolvedId)
      .maybeSingle();
    if (byId?.id) {
      exists = true;
    }
  }

  if (!exists && (options?.originalName || customer.name)) {
    const lookupName = String(options?.originalName || customer.name || '').trim();
    if (lookupName) {
      const { data: candidates } = await supabase
        .from('sales_customers')
        .select('id,name,phone')
        .eq('name', lookupName)
        .limit(10);
      const targetPhoneKey = normalizeCustomerPhoneKey(options?.originalPhone || customer.phone || '');
      const matched = (candidates || []).find((row: any) => {
        if (!targetPhoneKey) return true;
        return normalizeCustomerPhoneKey(String(row.phone || '')) === targetPhoneKey;
      });
      if (matched?.id) {
        resolvedId = String(matched.id);
        exists = true;
      }
    }
  }

  const row = toCustomerRow({
    ...customer,
    id: resolvedId || customer.id || `cust-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    updatedAt: new Date().toISOString(),
  });

  const { data, error } = await supabase
    .from('sales_customers')
    .upsert(row, { onConflict: 'id' })
    .select('*')
    .maybeSingle();

  if (error) {
    throw new Error(error.message || 'ไม่สามารถบันทึกข้อมูลลูกค้าลง Supabase ได้');
  }

  return {
    customer: data ? mapRowToCustomer(data as Record<string, any>) : mapRowToCustomer(row),
    mode: exists ? 'updated' : 'appended',
  };
}

export async function upsertCustomersBatchToSupabase(customers: Customer[]): Promise<number> {
  const supabase = getSupabaseClient();
  if (!supabase || customers.length === 0) return 0;

  const byId = new Map<string, Record<string, any>>();
  for (let i = 0; i < customers.length; i++) {
    const c = customers[i];
    if (!String(c.name || '').trim()) continue;
    const row = toCustomerRow(c, i);
    byId.set(row.id, row);
  }

  const rows = Array.from(byId.values());
  const chunkSize = 200;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    const { error } = await supabase
      .from('sales_customers')
      .upsert(chunk, { onConflict: 'id' });
    if (error) {
      throw new Error(error.message || 'ไม่สามารถนำเข้าข้อมูลลูกค้าเข้า Supabase ได้');
    }
  }
  return rows.length;
}

export async function deleteCustomerFromSupabase(
  customer: Pick<Customer, 'id' | 'name' | 'phone'>
): Promise<number> {
  const supabase = getSupabaseClient();
  if (!supabase) return 0;

  const cleanId = customer.id && !isSyntheticRowId(customer.id) ? String(customer.id).trim() : '';
  if (cleanId) {
    const { data, error } = await supabase
      .from('sales_customers')
      .delete()
      .eq('id', cleanId)
      .select('id');
    if (error) {
      throw new Error(error.message || 'ไม่สามารถลบข้อมูลลูกค้าบน Supabase ได้');
    }
    if (Array.isArray(data) && data.length > 0) {
      return data.length;
    }
  }

  const cleanName = String(customer.name || '').trim();
  if (!cleanName) return 0;
  const { data: candidates } = await supabase
    .from('sales_customers')
    .select('id,phone')
    .eq('name', cleanName)
    .limit(20);

  const phoneKey = normalizeCustomerPhoneKey(customer.phone || '');
  const idsToDelete = (candidates || [])
    .filter((r: any) => !phoneKey || normalizeCustomerPhoneKey(String(r.phone || '')) === phoneKey)
    .map((r: any) => String(r.id));

  if (idsToDelete.length === 0) return 0;
  const { error } = await supabase.from('sales_customers').delete().in('id', idsToDelete);
  if (error) {
    throw new Error(error.message || 'ไม่สามารถลบข้อมูลลูกค้าบน Supabase ได้');
  }
  return idsToDelete.length;
}

/* ============================================================================
 * 3. STORE CHECK-INS (`public.sales_checkins`)
 * ========================================================================== */

export function mapRowToCheckIn(row: Record<string, any>): StoreCheckIn {
  return {
    id: String(row.id || ''),
    createdAt: row.created_at ? String(row.created_at) : new Date().toISOString(),
    timestampStr: String(row.timestamp_str || ''),
    customerId: String(row.customer_id || '') || undefined,
    customerName: String(row.customer_name || '') || undefined,
    storeName: String(row.store_name || ''),
    customerPhone: String(row.customer_phone || '') || undefined,
    address: String(row.address || '') || undefined,
    salespersonId: String(row.salesperson_id || ''),
    salespersonName: String(row.salesperson_name || ''),
    latitude: toSafeNumber(row.latitude, 0),
    longitude: toSafeNumber(row.longitude, 0),
    accuracy: toSafeOptionalNumber(row.accuracy) ?? undefined,
    mapsUrl: toSafeUrl(row.maps_url),
    photoUrl: toSafeUrl(row.photo_url),
    notes: String(row.notes || '') || undefined,
    distanceMeters: toSafeOptionalNumber(row.distance_meters) ?? undefined,
    syncedToSheets: true,
    isOffRoute: Boolean(row.is_off_route),
    routeStatus: String(row.route_status || '') || undefined,
    routeName: String(row.route_name || '') || undefined,
    scheduledRouteName: String(row.scheduled_route_name || '') || undefined,
  };
}

const CHECKIN_SELECT_COLUMNS = [
  'id',
  'created_at',
  'timestamp_str',
  'customer_id',
  'customer_name',
  'store_name',
  'customer_phone',
  'address',
  'salesperson_id',
  'salesperson_name',
  'latitude',
  'longitude',
  'accuracy',
  'maps_url',
  'photo_url',
  'notes',
  'distance_meters',
  'is_off_route',
  'route_status',
  'route_name',
  'scheduled_route_name',
].join(',');

const sanitizeCheckInPhotoUrlForDb = (value?: string | null): string => {
  const safe = toSafeUrl(value);
  if (!safe) return '';
  // Guard against storing huge inline base64 data URLs inside Postgres (causes TOAST bloat & query timeouts)
  if (safe.toLowerCase().startsWith('data:') && safe.length > 4096) {
    return '';
  }
  return safe;
};

function toCheckInRow(c: StoreCheckIn, index = 0): Record<string, any> {
  const nowIso = new Date().toISOString();
  const createdAt = toSafeIso(c.createdAt) || nowIso;
  const existingId = String(c.id || '').trim();
  const id =
    existingId ||
    `ci-${createdAt.replace(/[^0-9]/g, '').slice(0, 14)}-${index + 1}`;

  return {
    id: id.slice(0, 120),
    created_at: createdAt,
    timestamp_str: String(c.timestampStr || ''),
    customer_id: String(c.customerId || ''),
    customer_name: String(c.customerName || c.storeName || ''),
    store_name: String(c.storeName || c.customerName || ''),
    customer_phone: String(c.customerPhone || ''),
    address: String(c.address || ''),
    salesperson_id: String(c.salespersonId || ''),
    salesperson_name: String(c.salespersonName || ''),
    latitude: toSafeNumber(c.latitude, 0),
    longitude: toSafeNumber(c.longitude, 0),
    accuracy: toSafeOptionalNumber(c.accuracy),
    maps_url: toSafeUrl(c.mapsUrl),
    photo_url: sanitizeCheckInPhotoUrlForDb(c.photoUrl),
    notes: String(c.notes || ''),
    distance_meters: toSafeOptionalNumber(c.distanceMeters),
    is_off_route: Boolean(c.isOffRoute),
    route_status: String(c.routeStatus || ''),
    route_name: String(c.routeName || ''),
    scheduled_route_name: String(c.scheduledRouteName || ''),
  };
}

const isStatementTimeoutError = (error: any): boolean => {
  const code = String(error?.code || '').trim();
  const message = String(error?.message || '').toLowerCase();
  return code === '57014' || message.includes('statement timeout') || message.includes('canceling statement');
};

const inFlightCheckInsFetchByKey = new Map<string, Promise<StoreCheckIn[]>>();

export async function fetchCheckInsFromSupabase(
  options?: SalesFetchOptions
): Promise<StoreCheckIn[]> {
  const updatedAfter = String(options?.updatedAfterIso || '').trim();
  const cutoff = updatedAfter ? null : resolveSalesCutoff(options, DEFAULT_SALES_HISTORY_DAYS);
  const dedupScopeKey = updatedAfter
    ? `delta:${updatedAfter}`
    : cutoff
      ? `cutoff:${cutoff.ymd}`
      : 'ALL';

  const existingInFlight = inFlightCheckInsFetchByKey.get(dedupScopeKey);
  if (existingInFlight) {
    return existingInFlight;
  }

  const run = (async (): Promise<StoreCheckIn[]> => {
    const supabase = getSupabaseClient();
    if (!supabase) return [];

    const collected: StoreCheckIn[] = [];
    const seenIds = new Set<string>();
    const maxRows = 30000;
    let pageSize = 350;
    let cursorCreatedAt: string | null = null;
    let useStrictLessThan = false;
    let pageCount = 0;

    while (collected.length < maxRows && pageCount < 200) {
      pageCount += 1;
      let rows: Record<string, any>[] | null = null;
      let lastError: any = null;

      // Adaptive retry on 57014 statement timeout with smaller page sizes
      for (let attempt = 0; attempt < 3; attempt += 1) {
        let query = supabase
          .from('sales_checkins')
          .select(CHECKIN_SELECT_COLUMNS)
          .order('created_at', { ascending: false })
          .limit(pageSize);

        if (updatedAfter) {
          query = query.gt('created_at', updatedAfter);
        } else if (cutoff) {
          query = query.gte('created_at', cutoff.iso);
        }

        if (cursorCreatedAt) {
          query = useStrictLessThan
            ? query.lt('created_at', cursorCreatedAt)
            : query.lte('created_at', cursorCreatedAt);
        }

        const { data, error } = await query;
        if (!error) {
          rows = (data || []) as Record<string, any>[];
          lastError = null;
          break;
        }

        lastError = error;
        if (isStatementTimeoutError(error) && attempt < 2) {
          pageSize = Math.max(100, Math.floor(pageSize / 2));
          await new Promise((resolve) => setTimeout(resolve, 150 * (attempt + 1)));
          continue;
        }
        break;
      }

      if (lastError) {
        if (collected.length > 0 && isStatementTimeoutError(lastError)) {
          console.warn(
            `[sales_checkins] Statement timeout on older page after loading ${collected.length} check-ins; returning loaded records.`
          );
          break;
        }
        throw new Error(lastError.message || 'ไม่สามารถดึงประวัติเช็คอินจาก Supabase ได้');
      }

      const batch = rows || [];
      if (batch.length === 0) break;

      let addedInPage = 0;
      for (const row of batch) {
        const mapped = mapRowToCheckIn(row);
        const dedupKey = mapped.id || `${mapped.createdAt}-${mapped.storeName}-${mapped.salespersonId}`;
        if (!seenIds.has(dedupKey)) {
          seenIds.add(dedupKey);
          collected.push(mapped);
          addedInPage += 1;
        }
      }

      if (batch.length < pageSize) break;

      const lastRowCreatedAt = batch[batch.length - 1]?.created_at
        ? String(batch[batch.length - 1].created_at)
        : null;
      if (!lastRowCreatedAt) break;

      if (lastRowCreatedAt === cursorCreatedAt || addedInPage === 0) {
        if (useStrictLessThan) break;
        useStrictLessThan = true;
      } else {
        cursorCreatedAt = lastRowCreatedAt;
        useStrictLessThan = false;
      }
    }

    return collected;
  })();

  inFlightCheckInsFetchByKey.set(dedupScopeKey, run);
  try {
    return await run;
  } finally {
    if (inFlightCheckInsFetchByKey.get(dedupScopeKey) === run) {
      inFlightCheckInsFetchByKey.delete(dedupScopeKey);
    }
  }
}

export async function upsertCheckInToSupabase(checkIn: StoreCheckIn): Promise<StoreCheckIn> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    throw new Error('Supabase ยังไม่ได้เชื่อมต่อ');
  }
  const row = toCheckInRow(checkIn);
  const { data, error } = await supabase
    .from('sales_checkins')
    .upsert(row, { onConflict: 'id' })
    .select('*')
    .maybeSingle();

  if (error) {
    throw new Error(error.message || 'ไม่สามารถบันทึกเช็คอินลง Supabase ได้');
  }
  return data ? mapRowToCheckIn(data as Record<string, any>) : mapRowToCheckIn(row);
}

export async function upsertCheckInsBatchToSupabase(checkIns: StoreCheckIn[]): Promise<number> {
  const supabase = getSupabaseClient();
  if (!supabase || checkIns.length === 0) return 0;

  const byId = new Map<string, Record<string, any>>();
  for (let i = 0; i < checkIns.length; i++) {
    const row = toCheckInRow(checkIns[i], i);
    byId.set(row.id, row);
  }

  const rows = Array.from(byId.values());
  const chunkSize = 200;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    const { error } = await supabase
      .from('sales_checkins')
      .upsert(chunk, { onConflict: 'id' });
    if (error) {
      throw new Error(error.message || 'ไม่สามารถนำเข้าข้อมูลเช็คอินเข้า Supabase ได้');
    }
  }
  return rows.length;
}

/* ============================================================================
 * 4. SALES EXPENSES (`public.sales_expenses`)
 * ========================================================================== */

export function mapRowToExpense(row: Record<string, any>): Expense {
  return {
    id: String(row.id || ''),
    createdAt: row.created_at ? String(row.created_at) : new Date().toISOString(),
    date: String(row.expense_date || ''),
    salespersonId: String(row.salesperson_id || ''),
    salespersonName: String(row.salesperson_name || ''),
    expenseType: String(row.expense_type || ''),
    amount: toSafeNumber(row.amount, 0),
    receiptUrl: toSafeUrl(row.receipt_url) || undefined,
    note: String(row.note || '') || undefined,
    status: String(row.status || 'รออนุมัติ'),
    syncedToSheets: true,
    startMileage: toSafeOptionalNumber(row.start_mileage) ?? undefined,
    endMileage: toSafeOptionalNumber(row.end_mileage) ?? undefined,
    distance: toSafeOptionalNumber(row.distance) ?? undefined,
    startMileagePhoto: toSafeUrl(row.start_mileage_photo) || undefined,
    endMileagePhoto: toSafeUrl(row.end_mileage_photo) || undefined,
  };
}

function toExpenseRow(e: Expense, index = 0): Record<string, any> {
  const nowIso = new Date().toISOString();
  const id = String(e.id || '').trim() || `exp-${Date.now()}-${index + 1}`;
  return {
    id: id.slice(0, 120),
    created_at: toSafeIso(e.createdAt) || nowIso,
    expense_date: toSafeDateYmd(e.date || e.createdAt),
    salesperson_id: String(e.salespersonId || ''),
    salesperson_name: String(e.salespersonName || ''),
    expense_type: String(e.expenseType || ''),
    amount: toSafeNumber(e.amount, 0),
    receipt_url: sanitizeUrlForDb(e.receiptUrl),
    note: String(e.note || ''),
    status: String(e.status || 'รออนุมัติ'),
    start_mileage: toSafeOptionalNumber(e.startMileage),
    end_mileage: toSafeOptionalNumber(e.endMileage),
    distance: toSafeOptionalNumber(e.distance),
    start_mileage_photo: sanitizeUrlForDb(e.startMileagePhoto),
    end_mileage_photo: sanitizeUrlForDb(e.endMileagePhoto),
    updated_at: nowIso,
  };
}

export async function fetchExpensesFromSupabase(
  options?: SalesFetchOptions
): Promise<Expense[]> {
  const supabase = getSupabaseClient();
  if (!supabase) return [];

  const updatedAfter = String(options?.updatedAfterIso || '').trim();
  const cutoff = updatedAfter ? null : resolveSalesCutoff(options, DEFAULT_SALES_HISTORY_DAYS);

  const collected: Expense[] = [];
  const pageSize = 1000;
  let offset = 0;

  while (offset < 20000) {
    let query = supabase
      .from('sales_expenses')
      .select(EXPENSE_SELECT_COLUMNS)
      .order('expense_date', { ascending: false })
      .order('created_at', { ascending: false })
      .range(offset, offset + pageSize - 1);

    if (updatedAfter) {
      query = query.gt('updated_at', updatedAfter);
    } else if (cutoff) {
      query = query.or(`expense_date.gte.${cutoff.ymd},created_at.gte.${cutoff.iso},status.eq.รออนุมัติ`);
    }

    const { data, error } = await query;

    if (error) {
      throw new Error(error.message || 'ไม่สามารถดึงข้อมูลค่าใช้จ่ายจาก Supabase ได้');
    }

    const rows = data || [];
    for (const row of rows as Record<string, any>[]) {
      collected.push(mapRowToExpense(row));
    }
    if (rows.length < pageSize) break;
    offset += pageSize;
  }

  return collected;
}

export async function upsertExpenseToSupabase(expense: Expense): Promise<Expense> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    throw new Error('Supabase ยังไม่ได้เชื่อมต่อ');
  }
  const row = toExpenseRow(expense);
  const { data, error } = await supabase
    .from('sales_expenses')
    .upsert(row, { onConflict: 'id' })
    .select('*')
    .maybeSingle();

  if (error) {
    throw new Error(error.message || 'ไม่สามารถบันทึกค่าใช้จ่ายลง Supabase ได้');
  }
  return data ? mapRowToExpense(data as Record<string, any>) : mapRowToExpense(row);
}

export async function upsertExpensesBatchToSupabase(expenses: Expense[]): Promise<number> {
  const supabase = getSupabaseClient();
  if (!supabase || expenses.length === 0) return 0;

  const byId = new Map<string, Record<string, any>>();
  for (let i = 0; i < expenses.length; i++) {
    const row = toExpenseRow(expenses[i], i);
    byId.set(row.id, row);
  }

  const rows = Array.from(byId.values());
  const chunkSize = 200;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    const { error } = await supabase
      .from('sales_expenses')
      .upsert(chunk, { onConflict: 'id' });
    if (error) {
      throw new Error(error.message || 'ไม่สามารถนำเข้าข้อมูลค่าใช้จ่ายเข้า Supabase ได้');
    }
  }
  return rows.length;
}

export async function deleteExpenseFromSupabase(expenseId: string): Promise<number> {
  const cleanId = String(expenseId || '').trim();
  if (!cleanId) return 0;
  const supabase = getSupabaseClient();
  if (!supabase) return 0;

  const { data, error } = await supabase
    .from('sales_expenses')
    .delete()
    .eq('id', cleanId)
    .select('id');

  if (error) {
    throw new Error(error.message || 'ไม่สามารถลบค่าใช้จ่ายบน Supabase ได้');
  }
  return Array.isArray(data) ? data.length : 0;
}

/* ============================================================================
 * 5. SALES DEPOSITS (`public.sales_deposits`)
 * ========================================================================== */

export function mapRowToDeposit(row: Record<string, any>): DepositRecord {
  return {
    id: String(row.id || ''),
    depositNumber: String(row.deposit_number || ''),
    createdAt: row.created_at ? String(row.created_at) : new Date().toISOString(),
    customerId: String(row.customer_id || '') || undefined,
    customerName: String(row.customer_name || ''),
    customerPhone: String(row.customer_phone || '') || undefined,
    customerAddress: String(row.customer_address || '') || undefined,
    routeName: String(row.route_name || '') || undefined,
    itemType: String(row.item_type || ''),
    quantity: toSafeNumber(row.quantity, 0),
    unitPrice: toSafeNumber(row.unit_price, 0),
    totalAmount: toSafeNumber(row.total_amount, 0),
    refundedAmount: toSafeNumber(row.refunded_amount, 0),
    deductedAmount: toSafeNumber(row.deducted_amount, 0),
    status: toSafeDepositStatus(row.status),
    paymentMethod: toSafePaymentMethod(row.payment_method),
    slipPhotoUrl: toSafeUrl(row.slip_photo_url) || undefined,
    receivedBy: String(row.received_by || ''),
    receivedById: String(row.received_by_id || '') || undefined,
    refundedAt: row.refunded_at ? String(row.refunded_at) : undefined,
    refundedBy: String(row.refunded_by || '') || undefined,
    refundReason: String(row.refund_reason || '') || undefined,
    notes: String(row.notes || '') || undefined,
    syncedToSheets: true,
  };
}

function toDepositRow(d: DepositRecord, index = 0): Record<string, any> {
  const nowIso = new Date().toISOString();
  const id =
    String(d.id || '').trim() ||
    String(d.depositNumber || '').trim() ||
    `dep-${Date.now()}-${index + 1}`;

  return {
    id: id.slice(0, 120),
    deposit_number: String(d.depositNumber || id),
    created_at: toSafeIso(d.createdAt) || nowIso,
    customer_id: String(d.customerId || ''),
    customer_name: String(d.customerName || ''),
    customer_phone: String(d.customerPhone || ''),
    customer_address: String(d.customerAddress || ''),
    route_name: String(d.routeName || ''),
    item_type: String(d.itemType || ''),
    quantity: toSafeNumber(d.quantity, 0),
    unit_price: toSafeNumber(d.unitPrice, 0),
    total_amount: toSafeNumber(d.totalAmount, 0),
    refunded_amount: toSafeNumber(d.refundedAmount, 0),
    deducted_amount: toSafeNumber(d.deductedAmount, 0),
    status: toSafeDepositStatus(d.status),
    payment_method: toSafePaymentMethod(d.paymentMethod),
    slip_photo_url: sanitizeUrlForDb(d.slipPhotoUrl),
    received_by: String(d.receivedBy || ''),
    received_by_id: String(d.receivedById || ''),
    refunded_at: toSafeIso(d.refundedAt),
    refunded_by: String(d.refundedBy || ''),
    refund_reason: String(d.refundReason || ''),
    notes: String(d.notes || ''),
    updated_at: nowIso,
  };
}

export async function fetchDepositsFromSupabase(
  options?: SalesFetchOptions
): Promise<DepositRecord[]> {
  const supabase = getSupabaseClient();
  if (!supabase) return [];

  const updatedAfter = String(options?.updatedAfterIso || '').trim();
  const cutoff = updatedAfter ? null : resolveSalesCutoff(options, DEFAULT_SALES_HISTORY_DAYS);

  const collected: DepositRecord[] = [];
  const pageSize = 1000;
  let offset = 0;

  while (offset < 20000) {
    let query = supabase
      .from('sales_deposits')
      .select(DEPOSIT_SELECT_COLUMNS)
      .order('created_at', { ascending: false })
      .range(offset, offset + pageSize - 1);

    if (updatedAfter) {
      query = query.gt('updated_at', updatedAfter);
    } else if (cutoff) {
      // Keep all currently active/partially-refunded deposits alongside recent 14-day history
      query = query.or(
        `created_at.gte.${cutoff.iso},updated_at.gte.${cutoff.iso},status.in.(active,partial_refunded)`
      );
    }

    const { data, error } = await query;

    if (error) {
      throw new Error(error.message || 'ไม่สามารถดึงข้อมูลเงินประกันจาก Supabase ได้');
    }

    const rows = data || [];
    for (const row of rows as Record<string, any>[]) {
      collected.push(mapRowToDeposit(row));
    }
    if (rows.length < pageSize) break;
    offset += pageSize;
  }

  return collected;
}

export async function upsertDepositToSupabase(deposit: DepositRecord): Promise<DepositRecord> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    throw new Error('Supabase ยังไม่ได้เชื่อมต่อ');
  }
  const row = toDepositRow(deposit);
  const { data, error } = await supabase
    .from('sales_deposits')
    .upsert(row, { onConflict: 'id' })
    .select('*')
    .maybeSingle();

  if (error) {
    throw new Error(error.message || 'ไม่สามารถบันทึกเงินประกันลง Supabase ได้');
  }
  return data ? mapRowToDeposit(data as Record<string, any>) : mapRowToDeposit(row);
}

export async function upsertDepositsBatchToSupabase(deposits: DepositRecord[]): Promise<number> {
  const supabase = getSupabaseClient();
  if (!supabase || deposits.length === 0) return 0;

  const byId = new Map<string, Record<string, any>>();
  for (let i = 0; i < deposits.length; i++) {
    const row = toDepositRow(deposits[i], i);
    byId.set(row.id, row);
  }

  const rows = Array.from(byId.values());
  const chunkSize = 200;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    const { error } = await supabase
      .from('sales_deposits')
      .upsert(chunk, { onConflict: 'id' });
    if (error) {
      throw new Error(error.message || 'ไม่สามารถนำเข้าข้อมูลเงินประกันเข้า Supabase ได้');
    }
  }
  return rows.length;
}

/* ============================================================================
 * 6. SINGLE-CHANNEL SUPABASE REALTIME SUBSCRIPTION FOR ALL 5 SALES TABLES
 * ========================================================================== */

export type SalesRealtimeEventType = 'INSERT' | 'UPDATE' | 'DELETE';

export interface SalesRealtimeCallbacks {
  onOrderEvent?: (type: SalesRealtimeEventType, order?: Order, deletedOrderNumber?: string) => void;
  onCustomerEvent?: (type: SalesRealtimeEventType, customer?: Customer, deletedId?: string) => void;
  onCheckInEvent?: (type: SalesRealtimeEventType, checkIn?: StoreCheckIn, deletedId?: string) => void;
  onExpenseEvent?: (type: SalesRealtimeEventType, expense?: Expense, deletedId?: string) => void;
  onDepositEvent?: (type: SalesRealtimeEventType, deposit?: DepositRecord, deletedId?: string) => void;
  onStatusChange?: (status: string) => void;
}

/**
 * Opens one multiplexed Supabase Realtime channel listening to postgres_changes
 * across all 5 Total_DB_Sales tables. Safe against recursive teardown loops.
 */
export function subscribeSalesRealtime(callbacks: SalesRealtimeCallbacks): () => void {
  const supabase = getSupabaseClient();
  if (!supabase || !isSupabaseConfigured) {
    return () => {};
  }

  let disposed = false;
  const channelName = `sales-db-live-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const channel: RealtimeChannel = supabase
    .channel(channelName)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'sales_orders' },
      (payload) => {
        if (disposed || !callbacks.onOrderEvent) return;
        const type = payload.eventType as SalesRealtimeEventType;
        if (type === 'DELETE') {
          const oldRow = (payload.old || {}) as Record<string, any>;
          const orderNo = String(oldRow.order_number || '').trim();
          if (orderNo) callbacks.onOrderEvent('DELETE', undefined, orderNo);
        } else if (payload.new && typeof payload.new === 'object') {
          callbacks.onOrderEvent(type, mapRowToOrder(payload.new as Record<string, any>));
        }
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'sales_customers' },
      (payload) => {
        if (disposed || !callbacks.onCustomerEvent) return;
        const type = payload.eventType as SalesRealtimeEventType;
        if (type === 'DELETE') {
          const oldRow = (payload.old || {}) as Record<string, any>;
          const id = String(oldRow.id || '').trim();
          if (id) callbacks.onCustomerEvent('DELETE', undefined, id);
        } else if (payload.new && typeof payload.new === 'object') {
          callbacks.onCustomerEvent(type, mapRowToCustomer(payload.new as Record<string, any>));
        }
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'sales_checkins' },
      (payload) => {
        if (disposed || !callbacks.onCheckInEvent) return;
        const type = payload.eventType as SalesRealtimeEventType;
        if (type === 'DELETE') {
          const oldRow = (payload.old || {}) as Record<string, any>;
          const id = String(oldRow.id || '').trim();
          if (id) callbacks.onCheckInEvent('DELETE', undefined, id);
        } else if (payload.new && typeof payload.new === 'object') {
          callbacks.onCheckInEvent(type, mapRowToCheckIn(payload.new as Record<string, any>));
        }
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'sales_expenses' },
      (payload) => {
        if (disposed || !callbacks.onExpenseEvent) return;
        const type = payload.eventType as SalesRealtimeEventType;
        if (type === 'DELETE') {
          const oldRow = (payload.old || {}) as Record<string, any>;
          const id = String(oldRow.id || '').trim();
          if (id) callbacks.onExpenseEvent('DELETE', undefined, id);
        } else if (payload.new && typeof payload.new === 'object') {
          callbacks.onExpenseEvent(type, mapRowToExpense(payload.new as Record<string, any>));
        }
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'sales_deposits' },
      (payload) => {
        if (disposed || !callbacks.onDepositEvent) return;
        const type = payload.eventType as SalesRealtimeEventType;
        if (type === 'DELETE') {
          const oldRow = (payload.old || {}) as Record<string, any>;
          const id = String(oldRow.id || '').trim();
          if (id) callbacks.onDepositEvent('DELETE', undefined, id);
        } else if (payload.new && typeof payload.new === 'object') {
          callbacks.onDepositEvent(type, mapRowToDeposit(payload.new as Record<string, any>));
        }
      }
    )
    .subscribe((status) => {
      if (disposed) return;
      callbacks.onStatusChange?.(status);
    });

  return () => {
    if (disposed) return;
    disposed = true;
    try {
      void supabase.removeChannel(channel);
    } catch {
      // ignore teardown errors
    }
  };
}
