import { getSupabaseClient } from './supabaseClient';
import type { Order } from '../types';
import {
  OnlineGroupedOrder,
  OnlineOrderRawRow,
  isSalesMotocycleRow,
  isSalesPreorderRow,
  parsePaymentAndNoteFromBuyerNote,
} from '../utils/onlineOrderCsv';

export type SalesReceivableChannel = 'preorder' | 'motorcycle';
export type SalesPaymentStatus = 'unpaid' | 'partial' | 'paid' | 'voided';
export type SalesPaymentMethod = 'cash' | 'transfer';
export type SalesPaymentStage = 'driver_pod' | 'settlement';

export interface SalesOrderReceivable {
  orderKey: string;
  parentOrderNumber: string;
  salesChannel: SalesReceivableChannel;
  customerName: string;
  customerPhone: string;
  salespersonId: string;
  salespersonName: string;
  deliveryDate: string;
  deliveredAt?: string;
  driverId: string;
  driverName: string;
  vehiclePlate: string;
  podId: string;
  expectedAmount: number;
  paidAmount: number;
  remainingAmount: number;
  paymentStatus: SalesPaymentStatus;
  unpaidReason: string;
  lastPaymentMethod: '' | SalesPaymentMethod;
  lastPaymentAt?: string;
  lastProofPhotoUrl: string;
  note: string;
  createdAt: string;
  updatedAt: string;
}

export interface SalesPaymentTransaction {
  id: string;
  receivableOrderKey: string;
  parentOrderNumber: string;
  salesChannel: SalesReceivableChannel;
  customerName: string;
  amount: number;
  paymentMethod: SalesPaymentMethod;
  proofPhotoUrl: string;
  collectionStage: SalesPaymentStage;
  collectedById: string;
  collectedByName: string;
  collectedByRole: string;
  collectedAt: string;
  note: string;
  isVoided: boolean;
  voidReason: string;
  voidedBy: string;
  voidedAt?: string;
  createdAt: string;
}

export interface SalesOrderPaymentHint {
  isSalesOrder: boolean;
  salesChannel: SalesReceivableChannel | null;
  parentOrderNumber: string;
  orderKey: string;
  expectedAmount: number;
  defaultMethod: SalesPaymentMethod;
  originalPaymentLabel: string;
  isCreditHint: boolean;
  isMultiDropNonCollector: boolean;
  multiDropCollectorNote: string;
  salespersonId: string;
  salespersonName: string;
  customerName: string;
  customerPhone: string;
}

export interface DriverPaymentCollectionDraft {
  choice: '' | 'collected' | 'unpaid';
  method: SalesPaymentMethod;
  collectedAmountInput: string;
  proofPhotoUrl: string;
  unpaidReason: string;
  note: string;
}

export interface RecordDriverPodPaymentInput {
  orderKey: string;
  parentOrderNumber: string;
  salesChannel: SalesReceivableChannel;
  customerName: string;
  customerPhone?: string;
  salespersonId?: string;
  salespersonName?: string;
  deliveryDate: string;
  deliveredAt?: string;
  driverId: string;
  driverName: string;
  driverRole?: string;
  vehiclePlate?: string;
  podId?: string;
  expectedAmount: number;
  collectionStatus: 'collected' | 'unpaid';
  collectedAmount?: number;
  paymentMethod?: SalesPaymentMethod;
  proofPhotoUrl?: string;
  unpaidReason?: string;
  note?: string;
}

export interface RecordSettlementInput {
  receivable: SalesOrderReceivable;
  amount: number;
  paymentMethod: SalesPaymentMethod;
  proofPhotoUrl: string;
  collectedById: string;
  collectedByName: string;
  collectedByRole: string;
  collectedAt?: string;
  note?: string;
}

export const SALES_RECEIVABLES_SETUP_SQL = `-- รัน SQL นี้ครั้งเดียวใน Supabase SQL Editor เพื่อเปิดใช้งานระบบเก็บเงินคนขับ & ยอดค้างชำระลูกค้า
create table if not exists public.sales_order_receivables (
  order_key text primary key,
  parent_order_number text not null default '',
  sales_channel text not null check (sales_channel in ('preorder', 'motorcycle')),
  customer_name text not null default '',
  customer_phone text not null default '',
  salesperson_id text not null default '',
  salesperson_name text not null default '',
  delivery_date text not null default '',
  delivered_at timestamptz,
  driver_id text not null default '',
  driver_name text not null default '',
  vehicle_plate text not null default '',
  pod_id text not null default '',
  expected_amount numeric(12, 2) not null default 0 check (expected_amount >= 0),
  paid_amount numeric(12, 2) not null default 0 check (paid_amount >= 0),
  remaining_amount numeric(12, 2) generated always as (greatest(expected_amount - paid_amount, 0)) stored,
  payment_status text not null default 'unpaid' check (payment_status in ('unpaid', 'partial', 'paid', 'voided')),
  unpaid_reason text not null default '',
  last_payment_method text not null default '',
  last_payment_at timestamptz,
  last_proof_photo_url text not null default '',
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_sales_order_receivables_status_channel
  on public.sales_order_receivables (payment_status, sales_channel, delivery_date desc);
create index if not exists idx_sales_order_receivables_customer
  on public.sales_order_receivables (customer_name, updated_at desc);
create index if not exists idx_sales_order_receivables_salesperson
  on public.sales_order_receivables (salesperson_id, payment_status);
create index if not exists idx_sales_order_receivables_parent_order
  on public.sales_order_receivables (parent_order_number);

create table if not exists public.sales_payment_transactions (
  id uuid primary key default gen_random_uuid(),
  receivable_order_key text not null references public.sales_order_receivables(order_key) on delete cascade,
  parent_order_number text not null default '',
  sales_channel text not null check (sales_channel in ('preorder', 'motorcycle')),
  customer_name text not null default '',
  amount numeric(12, 2) not null check (amount > 0),
  payment_method text not null check (payment_method in ('cash', 'transfer')),
  proof_photo_url text not null default '',
  collection_stage text not null default 'driver_pod' check (collection_stage in ('driver_pod', 'settlement')),
  collected_by_id text not null default '',
  collected_by_name text not null default '',
  collected_by_role text not null default '',
  collected_at timestamptz not null default now(),
  note text not null default '',
  is_voided boolean not null default false,
  void_reason text not null default '',
  voided_by text not null default '',
  voided_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_sales_payment_tx_receivable
  on public.sales_payment_transactions (receivable_order_key, collected_at desc);
create index if not exists idx_sales_payment_tx_collected_at
  on public.sales_payment_transactions (collected_at desc)
  where is_voided = false;

alter table public.sales_order_receivables enable row level security;
alter table public.sales_payment_transactions enable row level security;

drop policy if exists "sales_order_receivables_all_access" on public.sales_order_receivables;
create policy "sales_order_receivables_all_access"
  on public.sales_order_receivables for all to anon, authenticated using (true) with check (true);

drop policy if exists "sales_payment_transactions_all_access" on public.sales_payment_transactions;
create policy "sales_payment_transactions_all_access"
  on public.sales_payment_transactions for all to anon, authenticated using (true) with check (true);

do $$ begin
  alter publication supabase_realtime add table public.sales_order_receivables;
exception when duplicate_object then null; when undefined_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.sales_payment_transactions;
exception when duplicate_object then null; when undefined_object then null; end $$;`;

const RECEIVABLES_LOCAL_CACHE_KEY = 'iora_sales_receivables_cache_v1';

export function isMissingReceivablesSchemaError(error: any): boolean {
  if (!error) return false;
  const code = String(error.code || '').toUpperCase();
  const msg = String(error.message || error.details || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('sales_order_receivables') && (msg.includes('does not exist') || msg.includes('not found') || msg.includes('schema cache')) ||
    msg.includes('sales_payment_transactions') && (msg.includes('does not exist') || msg.includes('not found') || msg.includes('schema cache'))
  );
}

export function normalizeReceivableOrderKey(orderNumber: string): string {
  return String(orderNumber || '').trim().toUpperCase();
}

export function extractParentOrderNumber(orderNumber: string): string {
  const cleaned = String(orderNumber || '').trim();
  return cleaned.replace(/-D\d+$/i, '');
}

function roundMoney(value: number): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  return Math.round(value * 100) / 100;
}

export function computePaymentStatus(expectedAmount: number, paidAmount: number): SalesPaymentStatus {
  const exp = roundMoney(expectedAmount);
  const paid = roundMoney(paidAmount);
  if (paid <= 0) return 'unpaid';
  if (exp > 0 && paid + 0.005 >= exp) return 'paid';
  if (exp <= 0 && paid > 0) return 'paid';
  return 'partial';
}

export function extractSalesOrderPaymentHint(
  ord: Pick<
    OnlineGroupedOrder | OnlineOrderRawRow,
    'orderNumber' | 'platform' | 'recipientName' | 'phone' | 'buyerNote' | 'sellerNote'
  >,
  salesOrders?: Order[]
): SalesOrderPaymentHint {
  const isPreorder = isSalesPreorderRow(ord);
  const isMotorcycle = isSalesMotocycleRow(ord);
  const isSalesOrder = isPreorder || isMotorcycle;
  const salesChannel: SalesReceivableChannel | null = isPreorder
    ? 'preorder'
    : isMotorcycle
    ? 'motorcycle'
    : null;

  const orderKey = normalizeReceivableOrderKey(ord.orderNumber);
  const parentOrderNumber = extractParentOrderNumber(ord.orderNumber);
  const buyerNote = String(ord.buyerNote || '');
  const sellerNote = String(ord.sellerNote || '');
  const parsed = parsePaymentAndNoteFromBuyerNote(buyerNote);

  const nonCollectorMatch = buyerNote.match(/\[(เก็บเงินรวมที่จุด[^\]]*)\]/);
  const lumpSumCollectorMatch = buyerNote.match(/\[(เก็บรวมทั้งบิลที่จุดนี้[^\]]*)\]/);
  const isMultiDropNonCollector = Boolean(nonCollectorMatch);
  const multiDropCollectorNote = nonCollectorMatch
    ? nonCollectorMatch[1]
    : lumpSumCollectorMatch
    ? lumpSumCollectorMatch[1]
    : '';

  // Try matching back to sales_orders for exact salesperson & fallback netAmount
  let matchedOrder: Order | undefined;
  if (Array.isArray(salesOrders) && salesOrders.length > 0 && parentOrderNumber) {
    const parentUpper = parentOrderNumber.toUpperCase();
    matchedOrder = salesOrders.find((o) => {
      const num = String(o.orderNumber || '').trim().toUpperCase();
      const id = String(o.id || '').trim().toUpperCase();
      return num === parentUpper || id === parentUpper || num === orderKey;
    });
  }

  let expectedAmount = 0;
  if (isMultiDropNonCollector) {
    expectedAmount = 0;
  } else if (typeof parsed.taggedNetAmount === 'number' && parsed.taggedNetAmount > 0) {
    expectedAmount = roundMoney(parsed.taggedNetAmount);
  } else if (matchedOrder && Number(matchedOrder.netAmount || 0) > 0) {
    expectedAmount = roundMoney(Number(matchedOrder.netAmount));
  }

  const effectiveRawMethod = matchedOrder?.paymentMethod || parsed.paymentMethod;
  const isCreditHint = effectiveRawMethod === 'credit';
  const defaultMethod: SalesPaymentMethod =
    effectiveRawMethod === 'cash' ? 'cash' : 'transfer';
  const originalPaymentLabel =
    effectiveRawMethod === 'cash'
      ? 'เงินสด'
      : effectiveRawMethod === 'credit'
      ? 'เครดิต'
      : 'โอนเงิน';

  // Extract salesperson name from sellerNote tag `[เซลล์: ชื่อเซลล์]` if matchedOrder unavailable
  const sellerTagMatch = sellerNote.match(/\[(?:เซลล์|พนักงานขาย)\s*:\s*([^\]]+)\]/);
  const salespersonName =
    String(matchedOrder?.salespersonName || '').trim() ||
    (sellerTagMatch ? sellerTagMatch[1].trim() : '');
  const salespersonId = String(matchedOrder?.salespersonId || '').trim();

  return {
    isSalesOrder,
    salesChannel,
    parentOrderNumber,
    orderKey,
    expectedAmount,
    defaultMethod,
    originalPaymentLabel,
    isCreditHint,
    isMultiDropNonCollector,
    multiDropCollectorNote,
    salespersonId,
    salespersonName,
    customerName: String(ord.recipientName || matchedOrder?.customerName || '').trim(),
    customerPhone: String(ord.phone || matchedOrder?.customerPhone || '').trim(),
  };
}

function mapReceivableRow(row: any): SalesOrderReceivable {
  const expectedAmount = roundMoney(Number(row.expected_amount ?? 0));
  const paidAmount = roundMoney(Number(row.paid_amount ?? 0));
  const remainingAmount =
    row.remaining_amount !== undefined && row.remaining_amount !== null
      ? roundMoney(Number(row.remaining_amount))
      : roundMoney(Math.max(expectedAmount - paidAmount, 0));

  return {
    orderKey: String(row.order_key || ''),
    parentOrderNumber: String(row.parent_order_number || ''),
    salesChannel: row.sales_channel === 'motorcycle' ? 'motorcycle' : 'preorder',
    customerName: String(row.customer_name || ''),
    customerPhone: String(row.customer_phone || ''),
    salespersonId: String(row.salesperson_id || ''),
    salespersonName: String(row.salesperson_name || ''),
    deliveryDate: String(row.delivery_date || ''),
    deliveredAt: row.delivered_at ? String(row.delivered_at) : undefined,
    driverId: String(row.driver_id || ''),
    driverName: String(row.driver_name || ''),
    vehiclePlate: String(row.vehicle_plate || ''),
    podId: String(row.pod_id || ''),
    expectedAmount,
    paidAmount,
    remainingAmount,
    paymentStatus: (row.payment_status as SalesPaymentStatus) || computePaymentStatus(expectedAmount, paidAmount),
    unpaidReason: String(row.unpaid_reason || ''),
    lastPaymentMethod:
      row.last_payment_method === 'cash' || row.last_payment_method === 'transfer'
        ? row.last_payment_method
        : '',
    lastPaymentAt: row.last_payment_at ? String(row.last_payment_at) : undefined,
    lastProofPhotoUrl: String(row.last_proof_photo_url || ''),
    note: String(row.note || ''),
    createdAt: String(row.created_at || new Date().toISOString()),
    updatedAt: String(row.updated_at || new Date().toISOString()),
  };
}

function mapTransactionRow(row: any): SalesPaymentTransaction {
  return {
    id: String(row.id || ''),
    receivableOrderKey: String(row.receivable_order_key || ''),
    parentOrderNumber: String(row.parent_order_number || ''),
    salesChannel: row.sales_channel === 'motorcycle' ? 'motorcycle' : 'preorder',
    customerName: String(row.customer_name || ''),
    amount: roundMoney(Number(row.amount ?? 0)),
    paymentMethod: row.payment_method === 'transfer' ? 'transfer' : 'cash',
    proofPhotoUrl: String(row.proof_photo_url || ''),
    collectionStage: row.collection_stage === 'settlement' ? 'settlement' : 'driver_pod',
    collectedById: String(row.collected_by_id || ''),
    collectedByName: String(row.collected_by_name || ''),
    collectedByRole: String(row.collected_by_role || ''),
    collectedAt: String(row.collected_at || row.created_at || new Date().toISOString()),
    note: String(row.note || ''),
    isVoided: Boolean(row.is_voided),
    voidReason: String(row.void_reason || ''),
    voidedBy: String(row.voided_by || ''),
    voidedAt: row.voided_at ? String(row.voided_at) : undefined,
    createdAt: String(row.created_at || new Date().toISOString()),
  };
}

export function loadLocalReceivablesCache(): SalesOrderReceivable[] {
  try {
    const raw = localStorage.getItem(RECEIVABLES_LOCAL_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLocalReceivablesCache(items: SalesOrderReceivable[]): void {
  try {
    localStorage.setItem(RECEIVABLES_LOCAL_CACHE_KEY, JSON.stringify(items.slice(0, 500)));
  } catch {
    // ignore quota errors
  }
}

async function recalculateAndUpdateReceivable(
  orderKey: string,
  expectedAmountOverride?: number,
  extraFields?: Partial<{
    unpaid_reason: string;
    note: string;
  }>
): Promise<SalesOrderReceivable | null> {
  const supabase = getSupabaseClient();
  if (!supabase) return null;

  const { data: currentRow, error: fetchErr } = await supabase
    .from('sales_order_receivables')
    .select('*')
    .eq('order_key', orderKey)
    .maybeSingle();

  if (fetchErr) throw fetchErr;
  if (!currentRow) return null;

  const { data: txRows, error: txErr } = await supabase
    .from('sales_payment_transactions')
    .select('*')
    .eq('receivable_order_key', orderKey)
    .eq('is_voided', false)
    .order('collected_at', { ascending: false });

  if (txErr) throw txErr;

  const activeTxs = Array.isArray(txRows) ? txRows : [];
  const totalPaid = roundMoney(
    activeTxs.reduce((sum, tx) => sum + Number(tx.amount || 0), 0)
  );
  const expected = roundMoney(
    expectedAmountOverride !== undefined
      ? expectedAmountOverride
      : Number(currentRow.expected_amount || 0)
  );
  const nextStatus = computePaymentStatus(expected, totalPaid);
  const latestTx = activeTxs[0];
  const nowIso = new Date().toISOString();

  const updatePayload: Record<string, any> = {
    expected_amount: expected,
    paid_amount: totalPaid,
    payment_status: nextStatus,
    last_payment_method: latestTx ? String(latestTx.payment_method || '') : '',
    last_payment_at: latestTx ? String(latestTx.collected_at || nowIso) : null,
    last_proof_photo_url: latestTx ? String(latestTx.proof_photo_url || '') : '',
    updated_at: nowIso,
  };

  if (nextStatus === 'paid') {
    updatePayload.unpaid_reason = '';
  } else if (extraFields?.unpaid_reason !== undefined) {
    updatePayload.unpaid_reason = extraFields.unpaid_reason;
  }
  if (extraFields?.note !== undefined) {
    updatePayload.note = extraFields.note;
  }

  const { data: updated, error: updErr } = await supabase
    .from('sales_order_receivables')
    .update(updatePayload)
    .eq('order_key', orderKey)
    .select('*')
    .single();

  if (updErr) throw updErr;
  return mapReceivableRow(updated);
}

/**
 * Records or updates the payment collection outcome when a driver submits POD
 * for a Sales Pre-Order or Sales Motocycle order.
 * Safe on re-submission: supersedes prior `driver_pod` transaction (soft-void)
 * without touching any subsequent accounting `settlement` transactions.
 */
export async function recordDriverPodPaymentOutcome(
  input: RecordDriverPodPaymentInput
): Promise<{
  success: boolean;
  schemaMissing?: boolean;
  receivable?: SalesOrderReceivable;
  error?: string;
}> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    return { success: false, error: 'ยังไม่ได้ตั้งค่าการเชื่อมต่อ Supabase' };
  }

  const orderKey = normalizeReceivableOrderKey(input.orderKey);
  if (!orderKey) {
    return { success: false, error: 'ไม่พบเลขที่ออเดอร์สำหรับบันทึกการเก็บเงิน' };
  }

  const nowIso = new Date().toISOString();
  const expectedAmount = roundMoney(input.expectedAmount);
  const collectedAmount =
    input.collectionStatus === 'collected' ? roundMoney(Number(input.collectedAmount || 0)) : 0;

  try {
    // 1. Check if receivable exists
    const { data: existingRow, error: checkErr } = await supabase
      .from('sales_order_receivables')
      .select('order_key, paid_amount')
      .eq('order_key', orderKey)
      .maybeSingle();

    if (checkErr) {
      if (isMissingReceivablesSchemaError(checkErr)) {
        return { success: false, schemaMissing: true, error: 'ยังไม่ได้สร้างตาราง sales_order_receivables ใน Supabase' };
      }
      throw checkErr;
    }

    // 2. Upsert receivable parent row
    const baseRow = {
      order_key: orderKey,
      parent_order_number: input.parentOrderNumber || extractParentOrderNumber(orderKey),
      sales_channel: input.salesChannel,
      customer_name: input.customerName || '',
      customer_phone: input.customerPhone || '',
      salesperson_id: input.salespersonId || '',
      salesperson_name: input.salespersonName || '',
      delivery_date: input.deliveryDate || '',
      delivered_at: input.deliveredAt || nowIso,
      driver_id: input.driverId || '',
      driver_name: input.driverName || '',
      vehicle_plate: input.vehiclePlate || '',
      pod_id: input.podId || '',
      expected_amount: expectedAmount,
      unpaid_reason: input.collectionStatus === 'unpaid' ? String(input.unpaidReason || '').trim() : '',
      note: String(input.note || '').trim(),
      updated_at: nowIso,
    };

    if (!existingRow) {
      const { error: insertErr } = await supabase.from('sales_order_receivables').insert({
        ...baseRow,
        paid_amount: 0,
        payment_status: 'unpaid',
        created_at: nowIso,
      });
      if (insertErr) throw insertErr;
    } else {
      const { error: updateErr } = await supabase
        .from('sales_order_receivables')
        .update(baseRow)
        .eq('order_key', orderKey);
      if (updateErr) throw updateErr;
    }

    // 3. Soft-void any previous active `driver_pod` transaction for this orderKey so re-edits never double-count
    const { error: voidOldErr } = await supabase
      .from('sales_payment_transactions')
      .update({
        is_voided: true,
        void_reason: 'อัปเดตข้อมูลการเก็บเงินใหม่จากหน้าส่งงานคนขับ',
        voided_by: input.driverName || input.driverId || 'driver',
        voided_at: nowIso,
      })
      .eq('receivable_order_key', orderKey)
      .eq('collection_stage', 'driver_pod')
      .eq('is_voided', false);

    if (voidOldErr) throw voidOldErr;

    // 4. Insert new `driver_pod` transaction if collected > 0
    if (input.collectionStatus === 'collected' && collectedAmount > 0) {
      const { error: txInsErr } = await supabase.from('sales_payment_transactions').insert({
        receivable_order_key: orderKey,
        parent_order_number: baseRow.parent_order_number,
        sales_channel: input.salesChannel,
        customer_name: input.customerName || '',
        amount: collectedAmount,
        payment_method: input.paymentMethod === 'transfer' ? 'transfer' : 'cash',
        proof_photo_url: String(input.proofPhotoUrl || '').trim(),
        collection_stage: 'driver_pod',
        collected_by_id: input.driverId || '',
        collected_by_name: input.driverName || '',
        collected_by_role: input.driverRole || 'driver',
        collected_at: input.deliveredAt || nowIso,
        note: String(input.note || '').trim(),
        is_voided: false,
      });
      if (txInsErr) throw txInsErr;
    }

    // 5. Recalculate accurate totals (including any accounting settlement txs)
    const updatedReceivable = await recalculateAndUpdateReceivable(orderKey, expectedAmount, {
      unpaid_reason: input.collectionStatus === 'unpaid' ? String(input.unpaidReason || '').trim() : '',
      note: String(input.note || '').trim(),
    });

    return {
      success: true,
      receivable: updatedReceivable || undefined,
    };
  } catch (err: any) {
    if (isMissingReceivablesSchemaError(err)) {
      return {
        success: false,
        schemaMissing: true,
        error: 'ยังไม่ได้สร้างตารางยอดค้างชำระใน Supabase',
      };
    }
    return {
      success: false,
      error: err?.message || 'บันทึกข้อมูลการเก็บเงินไม่สำเร็จ',
    };
  }
}

const RECEIVABLES_MEM_CACHE_TTL_MS = 60_000;
let receivablesMemCache: {
  ts: number;
  result?: { items: SalesOrderReceivable[]; schemaMissing: boolean; error?: string };
  inFlight?: Promise<{ items: SalesOrderReceivable[]; schemaMissing: boolean; error?: string }>;
} | null = null;

export function invalidateReceivablesCache(): void {
  receivablesMemCache = null;
}

export async function fetchAllReceivables(options?: {
  bypassCache?: boolean;
}): Promise<{
  items: SalesOrderReceivable[];
  schemaMissing: boolean;
  error?: string;
}> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    return { items: loadLocalReceivablesCache(), schemaMissing: false };
  }

  const now = Date.now();
  if (!options?.bypassCache && receivablesMemCache) {
    if (
      receivablesMemCache.result &&
      now - receivablesMemCache.ts < RECEIVABLES_MEM_CACHE_TTL_MS
    ) {
      return receivablesMemCache.result;
    }
    if (receivablesMemCache.inFlight) {
      return receivablesMemCache.inFlight;
    }
  }

  const reqPromise = (async () => {
    const { data, error } = await supabase
      .from('sales_order_receivables')
      .select('*')
      .order('delivery_date', { ascending: false })
      .order('updated_at', { ascending: false })
      .limit(2000);

    if (error) {
      if (isMissingReceivablesSchemaError(error)) {
        return { items: [], schemaMissing: true };
      }
      return {
        items: loadLocalReceivablesCache(),
        schemaMissing: false,
        error: error.message,
      };
    }

    const items = (Array.isArray(data) ? data : []).map(mapReceivableRow);
    saveLocalReceivablesCache(items);
    const result = { items, schemaMissing: false };
    receivablesMemCache = { ts: Date.now(), result };
    return result;
  })().catch((err) => {
    receivablesMemCache = null;
    throw err;
  });

  receivablesMemCache = {
    ts: receivablesMemCache?.ts ?? 0,
    result: receivablesMemCache?.result,
    inFlight: reqPromise,
  };
  return reqPromise;
}

export async function fetchAllPaymentTransactions(limit = 3000): Promise<{
  items: SalesPaymentTransaction[];
  schemaMissing: boolean;
  error?: string;
}> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    return { items: [], schemaMissing: false };
  }

  const { data, error } = await supabase
    .from('sales_payment_transactions')
    .select('*')
    .order('collected_at', { ascending: false })
    .limit(limit);

  if (error) {
    if (isMissingReceivablesSchemaError(error)) {
      return { items: [], schemaMissing: true };
    }
    return { items: [], schemaMissing: false, error: error.message };
  }

  return {
    items: (Array.isArray(data) ? data : []).map(mapTransactionRow),
    schemaMissing: false,
  };
}

export async function fetchTransactionsForReceivable(
  orderKey: string
): Promise<{ items: SalesPaymentTransaction[]; error?: string }> {
  const supabase = getSupabaseClient();
  if (!supabase) return { items: [] };

  const normalizedKey = normalizeReceivableOrderKey(orderKey);
  const { data, error } = await supabase
    .from('sales_payment_transactions')
    .select('*')
    .eq('receivable_order_key', normalizedKey)
    .order('collected_at', { ascending: false });

  if (error) {
    return { items: [], error: error.message };
  }

  return {
    items: (Array.isArray(data) ? data : []).map(mapTransactionRow),
  };
}

export async function recordReceivableSettlement(
  input: RecordSettlementInput
): Promise<{
  success: boolean;
  receivable?: SalesOrderReceivable;
  transaction?: SalesPaymentTransaction;
  error?: string;
}> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    return { success: false, error: 'ยังไม่ได้ตั้งค่าการเชื่อมต่อ Supabase' };
  }

  const amount = roundMoney(input.amount);
  if (amount <= 0) {
    return { success: false, error: 'ยอดรับชำระต้องมากกว่า 0 บาท' };
  }

  const nowIso = input.collectedAt || new Date().toISOString();
  const orderKey = normalizeReceivableOrderKey(input.receivable.orderKey);

  try {
    const { data: insertedTx, error: txErr } = await supabase
      .from('sales_payment_transactions')
      .insert({
        receivable_order_key: orderKey,
        parent_order_number: input.receivable.parentOrderNumber,
        sales_channel: input.receivable.salesChannel,
        customer_name: input.receivable.customerName,
        amount,
        payment_method: input.paymentMethod,
        proof_photo_url: String(input.proofPhotoUrl || '').trim(),
        collection_stage: 'settlement',
        collected_by_id: input.collectedById,
        collected_by_name: input.collectedByName,
        collected_by_role: input.collectedByRole,
        collected_at: nowIso,
        note: String(input.note || '').trim(),
        is_voided: false,
      })
      .select('*')
      .single();

    if (txErr) throw txErr;

    const updatedReceivable = await recalculateAndUpdateReceivable(orderKey);
    return {
      success: true,
      receivable: updatedReceivable || undefined,
      transaction: mapTransactionRow(insertedTx),
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || 'บันทึกรับชำระเงินไม่สำเร็จ',
    };
  }
}

export async function voidPaymentTransaction(params: {
  transactionId: string;
  receivableOrderKey: string;
  voidReason: string;
  voidedBy: string;
}): Promise<{
  success: boolean;
  receivable?: SalesOrderReceivable;
  error?: string;
}> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    return { success: false, error: 'ยังไม่ได้ตั้งค่าการเชื่อมต่อ Supabase' };
  }

  const reason = String(params.voidReason || '').trim();
  if (!reason) {
    return { success: false, error: 'กรุณาระบุเหตุผลการยกเลิกรายการรับเงิน' };
  }

  try {
    const { error: voidErr } = await supabase
      .from('sales_payment_transactions')
      .update({
        is_voided: true,
        void_reason: reason,
        voided_by: params.voidedBy,
        voided_at: new Date().toISOString(),
      })
      .eq('id', params.transactionId);

    if (voidErr) throw voidErr;

    const updatedReceivable = await recalculateAndUpdateReceivable(
      normalizeReceivableOrderKey(params.receivableOrderKey)
    );
    return {
      success: true,
      receivable: updatedReceivable || undefined,
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || 'ยกเลิกรายการรับเงินไม่สำเร็จ',
    };
  }
}

export function applyReceivableRealtimeDelta(
  prevList: SalesOrderReceivable[],
  eventType: 'INSERT' | 'UPDATE' | 'DELETE',
  record?: SalesOrderReceivable,
  deletedOrderKey?: string
): SalesOrderReceivable[] {
  if (eventType === 'DELETE') {
    const key = normalizeReceivableOrderKey(deletedOrderKey || '');
    if (!key) return prevList;
    const filtered = prevList.filter((r) => normalizeReceivableOrderKey(r.orderKey) !== key);
    return filtered.length === prevList.length ? prevList : filtered;
  }
  if (!record || !record.orderKey) return prevList;
  const key = normalizeReceivableOrderKey(record.orderKey);
  const idx = prevList.findIndex((r) => normalizeReceivableOrderKey(r.orderKey) === key);
  if (idx >= 0) {
    const next = prevList.slice();
    next[idx] = record;
    return next;
  }
  return [record, ...prevList];
}

export function subscribeReceivablesDeltaRealtime(
  onReceivableEvent: (
    eventType: 'INSERT' | 'UPDATE' | 'DELETE',
    record?: SalesOrderReceivable,
    deletedOrderKey?: string
  ) => void
): () => void {
  const supabase = getSupabaseClient();
  if (!supabase) return () => {};

  const channelName = `sales_receivables_delta_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const channel = supabase
    .channel(channelName)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'sales_order_receivables' },
      (payload) => {
        invalidateReceivablesCache();
        const type = payload.eventType as 'INSERT' | 'UPDATE' | 'DELETE';
        const mapped =
          type !== 'DELETE' && payload.new ? mapReceivableRow(payload.new) : undefined;
        const deletedKey =
          type === 'DELETE'
            ? String((payload.old as Record<string, any>)?.order_key || '').trim()
            : undefined;
        try {
          onReceivableEvent(type, mapped, deletedKey || undefined);
        } catch {
          // isolate listener errors
        }
      }
    )
    .subscribe();

  return () => {
    try {
      supabase.removeChannel(channel);
    } catch {
      // ignore cleanup error
    }
  };
}

export function subscribeReceivablesRealtime(onChange: () => void): () => void {
  const supabase = getSupabaseClient();
  if (!supabase) return () => {};

  const channelName = `sales_receivables_rt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;

  const triggerRefresh = () => {
    invalidateReceivablesCache();
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      onChange();
    }, 600);
  };

  const channel = supabase
    .channel(channelName)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'sales_order_receivables' },
      triggerRefresh
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'sales_payment_transactions' },
      triggerRefresh
    )
    .subscribe();

  return () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    try {
      supabase.removeChannel(channel);
    } catch {
      // ignore cleanup error
    }
  };
}
