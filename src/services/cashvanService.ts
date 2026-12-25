import * as XLSX from 'xlsx';
import type {
  CashvanLoadRequest,
  CashvanPromotion,
  CashvanReturnLineItem,
  CashvanReturnRecord,
  CashvanSaleRecord,
  CashvanStockItem,
  CashvanTripRecord,
  CashvanVanStockRow,
  Product,
  StaffUser,
  WarehouseStockMovement,
  WarehouseStockMovementItem,
} from '../types';
import { getSupabaseClient, isSupabaseConfigured } from './supabaseClient';
import { logAuditEvent } from './auditLogger';
import {
  createWarehouseStockMovement,
  decomposeQtyToPallets,
  getDefaultPerPalletForProduct,
  getTodayYmdLocal,
  normalizeInventoryProductKey,
  resolveDefaultUnitForProduct,
} from './warehouseInventoryService';
import { normalizeWarehouseId } from './warehouseService';

// ============================================================================
// Dedicated Supabase Tables + Legacy system_config Fallback Keys
// ============================================================================

export const CASHVAN_TRIPS_KEY = 'cashvan_trips_v1';
export const CASHVAN_LOADS_KEY = 'cashvan_loads_v1';
export const CASHVAN_SALES_KEY = 'cashvan_sales_v1';
export const CASHVAN_RETURNS_KEY = 'cashvan_returns_v1';
export const CASHVAN_PROMOTIONS_KEY = 'cashvan_promotions_v1';

export const CASHVAN_TABLE_NAMES = {
  trips: 'cashvan_trips',
  loads: 'cashvan_load_requests',
  sales: 'cashvan_sales',
  returns: 'cashvan_returns',
  promotions: 'cashvan_promotions',
} as const;

export type CashvanStorageMode = 'dedicated_tables' | 'system_config' | 'local_only';

export interface CashvanDataSnapshot {
  trips: CashvanTripRecord[];
  loads: CashvanLoadRequest[];
  sales: CashvanSaleRecord[];
  returns: CashvanReturnRecord[];
  promotions: CashvanPromotion[];
}

export interface CashvanTableStatus {
  mode: CashvanStorageMode;
  readyTables: string[];
  missingTables: string[];
  checkedAt: string;
}

// ============================================================================
// Complete Idempotent Supabase PostgreSQL Schema for Cashvan (5 Tables)
// ============================================================================

export const CASHVAN_DB_SCHEMA_SQL = `-- ============================================================================
-- Cashvan (หน่วยรถขายเงินสด) Dedicated Supabase PostgreSQL Schema
-- แยกตารางเฉพาะ 5 ตาราง รองรับข้อมูลระยะยาว, Index, RLS และ Realtime Sync
-- รันใน Supabase → SQL Editor ได้อย่างปลอดภัย (Idempotent / รันซ้ำได้)
-- ============================================================================

-- 1. ตารางรอบวิ่งรถขายเงินสดประจำวัน (cashvan_trips)
CREATE TABLE IF NOT EXISTS public.cashvan_trips (
  id TEXT PRIMARY KEY,
  trip_code TEXT NOT NULL UNIQUE,
  trip_date DATE NOT NULL,
  warehouse_id TEXT NOT NULL DEFAULT 'WH-MAIN',
  vehicle_id TEXT,
  vehicle_plate TEXT NOT NULL,
  vehicle_name TEXT,
  route_id TEXT,
  route_name TEXT,
  salesperson_id TEXT,
  salesperson_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  carry_over_from_trip_id TEXT,
  carry_over_items JSONB NOT NULL DEFAULT '[]'::jsonb,
  settlement JSONB,
  note TEXT,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_cashvan_trips_wh_date
  ON public.cashvan_trips (warehouse_id, trip_date DESC);
CREATE INDEX IF NOT EXISTS idx_cashvan_trips_vehicle_date
  ON public.cashvan_trips (vehicle_plate, trip_date DESC);
CREATE INDEX IF NOT EXISTS idx_cashvan_trips_status
  ON public.cashvan_trips (status);

-- 2. ตารางใบขอเบิกสินค้าขึ้นรถ / เบิกเพิ่มระหว่างวัน (cashvan_load_requests)
CREATE TABLE IF NOT EXISTS public.cashvan_load_requests (
  id TEXT PRIMARY KEY,
  document_number TEXT NOT NULL UNIQUE,
  trip_id TEXT NOT NULL,
  warehouse_id TEXT NOT NULL DEFAULT 'WH-MAIN',
  vehicle_plate TEXT NOT NULL,
  driver_name TEXT NOT NULL,
  request_type TEXT NOT NULL DEFAULT 'initial',
  status TEXT NOT NULL DEFAULT 'pending',
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  total_requested_qty INTEGER NOT NULL DEFAULT 0,
  total_approved_qty INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  store_note TEXT,
  inventory_movement_id TEXT,
  inventory_document_number TEXT,
  requested_by TEXT NOT NULL,
  requested_by_id TEXT,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  approved_by TEXT,
  approved_by_id TEXT,
  approved_at TIMESTAMPTZ,
  rejected_reason TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cashvan_loads_trip
  ON public.cashvan_load_requests (trip_id, requested_at DESC);
CREATE INDEX IF NOT EXISTS idx_cashvan_loads_wh_status
  ON public.cashvan_load_requests (warehouse_id, status);

-- 3. ตารางบิลขายหน้ารถ (cashvan_sales)
CREATE TABLE IF NOT EXISTS public.cashvan_sales (
  id TEXT PRIMARY KEY,
  receipt_number TEXT NOT NULL UNIQUE,
  trip_id TEXT NOT NULL,
  warehouse_id TEXT NOT NULL DEFAULT 'WH-MAIN',
  sale_date DATE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  vehicle_plate TEXT NOT NULL,
  route_name TEXT,
  salesperson_id TEXT,
  salesperson_name TEXT NOT NULL,
  customer_id TEXT,
  customer_name TEXT NOT NULL,
  customer_phone TEXT,
  is_walk_in BOOLEAN NOT NULL DEFAULT TRUE,
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  applied_promotions JSONB NOT NULL DEFAULT '[]'::jsonb,
  subtotal_before_discount NUMERIC(12,2) NOT NULL DEFAULT 0,
  promo_discount_total NUMERIC(12,2) NOT NULL DEFAULT 0,
  manual_bill_discount NUMERIC(12,2) NOT NULL DEFAULT 0,
  manual_bill_discount_mode TEXT,
  manual_bill_discount_input NUMERIC(12,2),
  net_total NUMERIC(12,2) NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL DEFAULT 'cash',
  cash_received NUMERIC(12,2),
  cash_change NUMERIC(12,2),
  transfer_slip_url TEXT,
  transfer_ref TEXT,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'completed',
  voided_by TEXT,
  voided_at TIMESTAMPTZ,
  void_reason TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cashvan_sales_trip
  ON public.cashvan_sales (trip_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_cashvan_sales_wh_date
  ON public.cashvan_sales (warehouse_id, sale_date DESC);
CREATE INDEX IF NOT EXISTS idx_cashvan_sales_status
  ON public.cashvan_sales (status);

-- 4. ตารางใบส่งคืนคลังและกระทบยอดปิดรอบ (cashvan_returns)
CREATE TABLE IF NOT EXISTS public.cashvan_returns (
  id TEXT PRIMARY KEY,
  document_number TEXT NOT NULL UNIQUE,
  trip_id TEXT NOT NULL,
  warehouse_id TEXT NOT NULL DEFAULT 'WH-MAIN',
  return_date DATE NOT NULL,
  vehicle_plate TEXT NOT NULL,
  driver_name TEXT NOT NULL,
  lines JSONB NOT NULL DEFAULT '[]'::jsonb,
  total_good_return_qty INTEGER NOT NULL DEFAULT 0,
  total_damaged_qty INTEGER NOT NULL DEFAULT 0,
  total_carry_over_qty INTEGER NOT NULL DEFAULT 0,
  total_variance_qty INTEGER NOT NULL DEFAULT 0,
  damaged_photo_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
  sales_note TEXT,
  store_status TEXT NOT NULL DEFAULT 'pending',
  store_note TEXT,
  store_approved_by TEXT,
  store_approved_at TIMESTAMPTZ,
  inventory_movement_id TEXT,
  inventory_document_number TEXT,
  submitted_by TEXT NOT NULL,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cashvan_returns_trip
  ON public.cashvan_returns (trip_id);
CREATE INDEX IF NOT EXISTS idx_cashvan_returns_wh_status
  ON public.cashvan_returns (warehouse_id, store_status);

-- 5. ตารางเซ็ตโปรโมชั่นหน่วยรถขายเงินสด (cashvan_promotions)
CREATE TABLE IF NOT EXISTS public.cashvan_promotions (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  type TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  warehouse_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  route_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  max_per_bill INTEGER,
  rule_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cashvan_promotions_active_dates
  ON public.cashvan_promotions (is_active, start_date, end_date);

-- 6. เปิด RLS, กำหนดสิทธิ์เข้าถึง (Grants + Policies) และเปิด Realtime
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'cashvan_trips',
    'cashvan_load_requests',
    'cashvan_sales',
    'cashvan_returns',
    'cashvan_promotions'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'allow_all_' || tbl, tbl);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO anon, authenticated USING (true) WITH CHECK (true)',
      'allow_all_' || tbl,
      tbl
    );
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO anon, authenticated', tbl);
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = tbl
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
    END IF;
  END LOOP;
END $$;
`;

// ============================================================================
// Local Cache Helpers
// ============================================================================

function readLocalArray<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function writeLocalArray<T>(key: string, list: T[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch {
    // ignore quota errors
  }
}

export function loadLocalCashvanSnapshot(): CashvanDataSnapshot {
  return {
    trips: readLocalArray<CashvanTripRecord>(CASHVAN_TRIPS_KEY),
    loads: readLocalArray<CashvanLoadRequest>(CASHVAN_LOADS_KEY),
    sales: readLocalArray<CashvanSaleRecord>(CASHVAN_SALES_KEY),
    returns: readLocalArray<CashvanReturnRecord>(CASHVAN_RETURNS_KEY),
    promotions: readLocalArray<CashvanPromotion>(CASHVAN_PROMOTIONS_KEY),
  };
}

export function saveLocalCashvanSnapshot(snapshot: Partial<CashvanDataSnapshot>): void {
  if (snapshot.trips) writeLocalArray(CASHVAN_TRIPS_KEY, snapshot.trips);
  if (snapshot.loads) writeLocalArray(CASHVAN_LOADS_KEY, snapshot.loads);
  if (snapshot.sales) writeLocalArray(CASHVAN_SALES_KEY, snapshot.sales);
  if (snapshot.returns) writeLocalArray(CASHVAN_RETURNS_KEY, snapshot.returns);
  if (snapshot.promotions) writeLocalArray(CASHVAN_PROMOTIONS_KEY, snapshot.promotions);
}

// ============================================================================
// Row Mappers (App Domain Model <-> Dedicated PostgreSQL Rows)
// ============================================================================

function tripToDbRow(t: CashvanTripRecord) {
  return {
    id: t.id,
    trip_code: t.tripCode,
    trip_date: t.tripDate || getTodayYmdLocal(),
    warehouse_id: normalizeWarehouseId(t.warehouseId),
    vehicle_id: t.vehicleId || null,
    vehicle_plate: t.vehiclePlate,
    vehicle_name: t.vehicleName || null,
    route_id: t.routeId || null,
    route_name: t.routeName || null,
    salesperson_id: t.salespersonId || null,
    salesperson_name: t.salespersonName,
    status: t.status,
    carry_over_from_trip_id: t.carryOverFromTripId || null,
    carry_over_items: Array.isArray(t.carryOverItems) ? t.carryOverItems : [],
    settlement: t.settlement || null,
    note: t.note || null,
    created_by: t.createdBy || 'Staff',
    created_at: t.createdAt || new Date().toISOString(),
    updated_at: t.updatedAt || new Date().toISOString(),
    closed_at: t.closedAt || null,
  };
}

function dbRowToTrip(row: any): CashvanTripRecord {
  return {
    id: String(row.id),
    tripCode: String(row.trip_code || ''),
    tripDate: String(row.trip_date || '').slice(0, 10),
    warehouseId: normalizeWarehouseId(row.warehouse_id),
    vehicleId: row.vehicle_id || undefined,
    vehiclePlate: String(row.vehicle_plate || ''),
    vehicleName: row.vehicle_name || undefined,
    routeId: row.route_id || undefined,
    routeName: row.route_name || undefined,
    salespersonId: row.salesperson_id || undefined,
    salespersonName: String(row.salesperson_name || ''),
    status: row.status || 'draft',
    carryOverFromTripId: row.carry_over_from_trip_id || undefined,
    carryOverItems: Array.isArray(row.carry_over_items) ? row.carry_over_items : [],
    settlement: row.settlement || undefined,
    note: row.note || undefined,
    createdBy: String(row.created_by || ''),
    createdAt: String(row.created_at || new Date().toISOString()),
    updatedAt: String(row.updated_at || row.created_at || new Date().toISOString()),
    closedAt: row.closed_at || undefined,
  };
}

function loadToDbRow(l: CashvanLoadRequest) {
  return {
    id: l.id,
    document_number: l.documentNumber,
    trip_id: l.tripId,
    warehouse_id: normalizeWarehouseId(l.warehouseId),
    vehicle_plate: l.vehiclePlate,
    driver_name: l.driverName,
    request_type: l.requestType || 'initial',
    status: l.status || 'pending',
    items: Array.isArray(l.items) ? l.items : [],
    total_requested_qty: Math.round(Number(l.totalRequestedQty) || 0),
    total_approved_qty: Math.round(Number(l.totalApprovedQty) || 0),
    note: l.note || null,
    store_note: l.storeNote || null,
    inventory_movement_id: l.inventoryMovementId || null,
    inventory_document_number: l.inventoryDocumentNumber || null,
    requested_by: l.requestedBy || 'Staff',
    requested_by_id: l.requestedById || null,
    requested_at: l.requestedAt || new Date().toISOString(),
    approved_by: l.approvedBy || null,
    approved_by_id: l.approvedById || null,
    approved_at: l.approvedAt || null,
    rejected_reason: l.rejectedReason || null,
    updated_at: l.approvedAt || l.requestedAt || new Date().toISOString(),
  };
}

function dbRowToLoad(row: any): CashvanLoadRequest {
  return {
    id: String(row.id),
    documentNumber: String(row.document_number || ''),
    tripId: String(row.trip_id || ''),
    warehouseId: normalizeWarehouseId(row.warehouse_id),
    vehiclePlate: String(row.vehicle_plate || ''),
    driverName: String(row.driver_name || ''),
    requestType: row.request_type === 'topup' ? 'topup' : 'initial',
    status: row.status || 'pending',
    items: Array.isArray(row.items) ? row.items : [],
    totalRequestedQty: Number(row.total_requested_qty) || 0,
    totalApprovedQty: Number(row.total_approved_qty) || 0,
    note: row.note || undefined,
    storeNote: row.store_note || undefined,
    inventoryMovementId: row.inventory_movement_id || undefined,
    inventoryDocumentNumber: row.inventory_document_number || undefined,
    requestedBy: String(row.requested_by || ''),
    requestedById: row.requested_by_id || undefined,
    requestedAt: String(row.requested_at || new Date().toISOString()),
    approvedBy: row.approved_by || undefined,
    approvedById: row.approved_by_id || undefined,
    approvedAt: row.approved_at || undefined,
    rejectedReason: row.rejected_reason || undefined,
  };
}

function sanitizeSlipUrlForDb(url?: string): string | null {
  const clean = String(url || '').trim();
  if (!clean) return null;
  // Keep Drive URLs or compact thumbnails; avoid storing huge raw base64 blobs
  if (clean.startsWith('data:image/') && clean.length > 65000) return null;
  return clean;
}

function saleToDbRow(s: CashvanSaleRecord) {
  return {
    id: s.id,
    receipt_number: s.receiptNumber,
    trip_id: s.tripId,
    warehouse_id: normalizeWarehouseId(s.warehouseId),
    sale_date: s.saleDate || getTodayYmdLocal(),
    created_at: s.createdAt || new Date().toISOString(),
    vehicle_plate: s.vehiclePlate,
    route_name: s.routeName || null,
    salesperson_id: s.salespersonId || null,
    salesperson_name: s.salespersonName,
    customer_id: s.customerId || null,
    customer_name: s.customerName,
    customer_phone: s.customerPhone || null,
    is_walk_in: Boolean(s.isWalkIn),
    items: Array.isArray(s.items) ? s.items : [],
    applied_promotions: Array.isArray(s.appliedPromotions) ? s.appliedPromotions : [],
    subtotal_before_discount: Number(s.subtotalBeforeDiscount) || 0,
    promo_discount_total: Number(s.promoDiscountTotal) || 0,
    manual_bill_discount: Number(s.manualBillDiscount) || 0,
    manual_bill_discount_mode: s.manualBillDiscountMode || null,
    manual_bill_discount_input: s.manualBillDiscountInput ?? null,
    net_total: Number(s.netTotal) || 0,
    payment_method: s.paymentMethod || 'cash',
    cash_received: s.cashReceived ?? null,
    cash_change: s.cashChange ?? null,
    transfer_slip_url: sanitizeSlipUrlForDb(s.transferSlipUrl),
    transfer_ref: s.transferRef || null,
    note: s.note || null,
    status: s.status || 'completed',
    voided_by: s.voidedBy || null,
    voided_at: s.voidedAt || null,
    void_reason: s.voidReason || null,
    updated_at: s.voidedAt || s.createdAt || new Date().toISOString(),
  };
}

function dbRowToSale(row: any): CashvanSaleRecord {
  return {
    id: String(row.id),
    receiptNumber: String(row.receipt_number || ''),
    tripId: String(row.trip_id || ''),
    warehouseId: normalizeWarehouseId(row.warehouse_id),
    saleDate: String(row.sale_date || '').slice(0, 10),
    createdAt: String(row.created_at || new Date().toISOString()),
    vehiclePlate: String(row.vehicle_plate || ''),
    routeName: row.route_name || undefined,
    salespersonId: row.salesperson_id || undefined,
    salespersonName: String(row.salesperson_name || ''),
    customerId: row.customer_id || undefined,
    customerName: String(row.customer_name || ''),
    customerPhone: row.customer_phone || undefined,
    isWalkIn: Boolean(row.is_walk_in),
    items: Array.isArray(row.items) ? row.items : [],
    appliedPromotions: Array.isArray(row.applied_promotions) ? row.applied_promotions : [],
    subtotalBeforeDiscount: Number(row.subtotal_before_discount) || 0,
    promoDiscountTotal: Number(row.promo_discount_total) || 0,
    manualBillDiscount: Number(row.manual_bill_discount) || 0,
    manualBillDiscountMode: row.manual_bill_discount_mode || undefined,
    manualBillDiscountInput:
      row.manual_bill_discount_input !== null && row.manual_bill_discount_input !== undefined
        ? Number(row.manual_bill_discount_input)
        : undefined,
    netTotal: Number(row.net_total) || 0,
    paymentMethod: row.payment_method === 'transfer' ? 'transfer' : 'cash',
    cashReceived:
      row.cash_received !== null && row.cash_received !== undefined
        ? Number(row.cash_received)
        : undefined,
    cashChange:
      row.cash_change !== null && row.cash_change !== undefined
        ? Number(row.cash_change)
        : undefined,
    transferSlipUrl: row.transfer_slip_url || undefined,
    transferRef: row.transfer_ref || undefined,
    note: row.note || undefined,
    status: row.status === 'voided' ? 'voided' : 'completed',
    voidedBy: row.voided_by || undefined,
    voidedAt: row.voided_at || undefined,
    voidReason: row.void_reason || undefined,
  };
}

function returnToDbRow(r: CashvanReturnRecord) {
  return {
    id: r.id,
    document_number: r.documentNumber,
    trip_id: r.tripId,
    warehouse_id: normalizeWarehouseId(r.warehouseId),
    return_date: r.returnDate || getTodayYmdLocal(),
    vehicle_plate: r.vehiclePlate,
    driver_name: r.driverName,
    lines: Array.isArray(r.lines) ? r.lines : [],
    total_good_return_qty: Math.round(Number(r.totalGoodReturnQty) || 0),
    total_damaged_qty: Math.round(Number(r.totalDamagedQty) || 0),
    total_carry_over_qty: Math.round(Number(r.totalCarryOverQty) || 0),
    total_variance_qty: Math.round(Number(r.totalVarianceQty) || 0),
    damaged_photo_urls: Array.isArray(r.damagedPhotoUrls) ? r.damagedPhotoUrls : [],
    sales_note: r.salesNote || null,
    store_status: r.storeStatus || 'pending',
    store_note: r.storeNote || null,
    store_approved_by: r.storeApprovedBy || null,
    store_approved_at: r.storeApprovedAt || null,
    inventory_movement_id: r.inventoryMovementId || null,
    inventory_document_number: r.inventoryDocumentNumber || null,
    submitted_by: r.submittedBy || 'Staff',
    submitted_at: r.submittedAt || new Date().toISOString(),
    updated_at: r.storeApprovedAt || r.submittedAt || new Date().toISOString(),
  };
}

function dbRowToReturn(row: any): CashvanReturnRecord {
  return {
    id: String(row.id),
    documentNumber: String(row.document_number || ''),
    tripId: String(row.trip_id || ''),
    warehouseId: normalizeWarehouseId(row.warehouse_id),
    returnDate: String(row.return_date || '').slice(0, 10),
    vehiclePlate: String(row.vehicle_plate || ''),
    driverName: String(row.driver_name || ''),
    lines: Array.isArray(row.lines) ? row.lines : [],
    totalGoodReturnQty: Number(row.total_good_return_qty) || 0,
    totalDamagedQty: Number(row.total_damaged_qty) || 0,
    totalCarryOverQty: Number(row.total_carry_over_qty) || 0,
    totalVarianceQty: Number(row.total_variance_qty) || 0,
    damagedPhotoUrls: Array.isArray(row.damaged_photo_urls) ? row.damaged_photo_urls : [],
    salesNote: row.sales_note || undefined,
    storeStatus: row.store_status === 'approved' ? 'approved' : 'pending',
    storeNote: row.store_note || undefined,
    storeApprovedBy: row.store_approved_by || undefined,
    storeApprovedAt: row.store_approved_at || undefined,
    inventoryMovementId: row.inventory_movement_id || undefined,
    inventoryDocumentNumber: row.inventory_document_number || undefined,
    submittedBy: String(row.submitted_by || ''),
    submittedAt: String(row.submitted_at || new Date().toISOString()),
  };
}

function promoToDbRow(p: CashvanPromotion) {
  return {
    id: p.id,
    code: p.code,
    name: p.name,
    description: p.description || null,
    type: p.type,
    is_active: Boolean(p.isActive),
    start_date: p.startDate || getTodayYmdLocal(),
    end_date: p.endDate || getTodayYmdLocal(),
    warehouse_ids: Array.isArray(p.warehouseIds) ? p.warehouseIds : [],
    route_ids: Array.isArray(p.routeIds) ? p.routeIds : [],
    max_per_bill: p.maxPerBill ?? null,
    rule_config: {
      bundleItems: p.bundleItems,
      bundlePrice: p.bundlePrice,
      buyProductId: p.buyProductId,
      buyProductName: p.buyProductName,
      buyUnit: p.buyUnit,
      buyQty: p.buyQty,
      freeProductId: p.freeProductId,
      freeProductName: p.freeProductName,
      freeUnit: p.freeUnit,
      freeQty: p.freeQty,
      tierProductId: p.tierProductId,
      tierProductName: p.tierProductName,
      tierUnit: p.tierUnit,
      tiers: p.tiers,
      minBillAmount: p.minBillAmount,
      discountMode: p.discountMode,
      discountValue: p.discountValue,
      maxDiscountAmount: p.maxDiscountAmount,
    },
    created_by: p.createdBy || 'Staff',
    created_at: p.createdAt || new Date().toISOString(),
    updated_at: p.updatedAt || new Date().toISOString(),
  };
}

function dbRowToPromo(row: any): CashvanPromotion {
  const cfg = (row.rule_config && typeof row.rule_config === 'object' ? row.rule_config : {}) as any;
  return {
    id: String(row.id),
    code: String(row.code || ''),
    name: String(row.name || ''),
    description: row.description || undefined,
    type: row.type || 'bundle',
    isActive: Boolean(row.is_active),
    startDate: String(row.start_date || '').slice(0, 10),
    endDate: String(row.end_date || '').slice(0, 10),
    warehouseIds: Array.isArray(row.warehouse_ids) ? row.warehouse_ids : [],
    routeIds: Array.isArray(row.route_ids) ? row.route_ids : [],
    maxPerBill:
      row.max_per_bill !== null && row.max_per_bill !== undefined
        ? Number(row.max_per_bill)
        : undefined,
    bundleItems: Array.isArray(cfg.bundleItems) ? cfg.bundleItems : undefined,
    bundlePrice: cfg.bundlePrice !== undefined ? Number(cfg.bundlePrice) : undefined,
    buyProductId: cfg.buyProductId || undefined,
    buyProductName: cfg.buyProductName || undefined,
    buyUnit: cfg.buyUnit || undefined,
    buyQty: cfg.buyQty !== undefined ? Number(cfg.buyQty) : undefined,
    freeProductId: cfg.freeProductId || undefined,
    freeProductName: cfg.freeProductName || undefined,
    freeUnit: cfg.freeUnit || undefined,
    freeQty: cfg.freeQty !== undefined ? Number(cfg.freeQty) : undefined,
    tierProductId: cfg.tierProductId || undefined,
    tierProductName: cfg.tierProductName || undefined,
    tierUnit: cfg.tierUnit || undefined,
    tiers: Array.isArray(cfg.tiers) ? cfg.tiers : undefined,
    minBillAmount: cfg.minBillAmount !== undefined ? Number(cfg.minBillAmount) : undefined,
    discountMode: cfg.discountMode || undefined,
    discountValue: cfg.discountValue !== undefined ? Number(cfg.discountValue) : undefined,
    maxDiscountAmount:
      cfg.maxDiscountAmount !== undefined ? Number(cfg.maxDiscountAmount) : undefined,
    createdBy: String(row.created_by || ''),
    createdAt: String(row.created_at || new Date().toISOString()),
    updatedAt: String(row.updated_at || row.created_at || new Date().toISOString()),
  };
}

// ============================================================================
// Table Availability Probe & Legacy system_config Helpers
// ============================================================================

let cachedDedicatedTablesReady: boolean | null = null;

function isTableMissingError(err: any): boolean {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('could not find the table') ||
    msg.includes('does not exist')
  );
}

export async function probeCashvanTableStatus(): Promise<CashvanTableStatus> {
  const checkedAt = new Date().toISOString();
  const allTableNames = Object.values(CASHVAN_TABLE_NAMES);

  if (!isSupabaseConfigured) {
    cachedDedicatedTablesReady = false;
    return {
      mode: 'local_only',
      readyTables: [],
      missingTables: [...allTableNames],
      checkedAt,
    };
  }

  const supabase = getSupabaseClient();
  if (!supabase) {
    cachedDedicatedTablesReady = false;
    return {
      mode: 'local_only',
      readyTables: [],
      missingTables: [...allTableNames],
      checkedAt,
    };
  }

  const checks = await Promise.all(
    allTableNames.map(async (tableName) => {
      try {
        const { error } = await supabase.from(tableName).select('id').limit(1);
        return { tableName, ok: !error };
      } catch {
        return { tableName, ok: false };
      }
    })
  );

  const readyTables = checks.filter((c) => c.ok).map((c) => c.tableName);
  const missingTables = checks.filter((c) => !c.ok).map((c) => c.tableName);
  const allReady = missingTables.length === 0;
  cachedDedicatedTablesReady = allReady;

  return {
    mode: allReady ? 'dedicated_tables' : 'system_config',
    readyTables,
    missingTables,
    checkedAt,
  };
}

function mergeByIdWithUpdatedAt<T extends { id: string; updatedAt?: string; createdAt?: string }>(
  remote: T[],
  local: T[]
): T[] {
  const map = new Map<string, T>();
  for (const item of local) {
    if (item?.id) map.set(item.id, item);
  }
  for (const item of remote) {
    if (!item?.id) continue;
    const prev = map.get(item.id);
    if (!prev) {
      map.set(item.id, item);
      continue;
    }
    const prevTs = String(prev.updatedAt || prev.createdAt || '');
    const nextTs = String(item.updatedAt || item.createdAt || '');
    if (nextTs >= prevTs) {
      map.set(item.id, item);
    }
  }
  return Array.from(map.values()).sort((a, b) => {
    const ta = String(a.updatedAt || a.createdAt || '');
    const tb = String(b.updatedAt || b.createdAt || '');
    return tb.localeCompare(ta);
  });
}

async function fetchConfigJsonArray<T>(configKey: string): Promise<T[] | null> {
  if (!isSupabaseConfigured) return null;
  const supabase = getSupabaseClient();
  if (!supabase) return null;
  try {
    const { data, error } = await supabase
      .from('system_config')
      .select('value')
      .eq('key', configKey)
      .maybeSingle();
    if (error || !data?.value) return null;
    const parsed = JSON.parse(String(data.value));
    return Array.isArray(parsed) ? (parsed as T[]) : null;
  } catch {
    return null;
  }
}

async function saveConfigJsonArray<T>(
  configKey: string,
  list: T[],
  updatedBy?: string
): Promise<boolean> {
  writeLocalArray(configKey, list);
  if (!isSupabaseConfigured) return false;
  const supabase = getSupabaseClient();
  if (!supabase) return false;
  try {
    const payload = JSON.stringify(list);
    const { error } = await supabase.from('system_config').upsert(
      {
        key: configKey,
        value: payload,
        updated_at: new Date().toISOString(),
        updated_by: updatedBy || 'Cashvan',
      },
      { onConflict: 'key' }
    );
    return !error;
  } catch {
    return false;
  }
}

// ============================================================================
// Primary Fetch + Dedicated Tables Read + Auto-Fallback
// ============================================================================

export async function fetchCashvanSnapshotFromCloud(): Promise<{
  snapshot: CashvanDataSnapshot;
  syncedFromCloud: boolean;
  storageMode: CashvanStorageMode;
}> {
  const local = loadLocalCashvanSnapshot();
  if (!isSupabaseConfigured) {
    return { snapshot: local, syncedFromCloud: false, storageMode: 'local_only' };
  }
  const supabase = getSupabaseClient();
  if (!supabase) {
    return { snapshot: local, syncedFromCloud: false, storageMode: 'local_only' };
  }

  // Try dedicated PostgreSQL tables first (long-term scalable path)
  const [tRes, lRes, sRes, rRes, pRes] = await Promise.all([
    supabase
      .from(CASHVAN_TABLE_NAMES.trips)
      .select('*')
      .order('trip_date', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(500),
    supabase
      .from(CASHVAN_TABLE_NAMES.loads)
      .select('*')
      .order('requested_at', { ascending: false })
      .limit(1000),
    supabase
      .from(CASHVAN_TABLE_NAMES.sales)
      .select('*')
      .order('created_at', { ascending: false })
      .limit(2000),
    supabase
      .from(CASHVAN_TABLE_NAMES.returns)
      .select('*')
      .order('submitted_at', { ascending: false })
      .limit(500),
    supabase
      .from(CASHVAN_TABLE_NAMES.promotions)
      .select('*')
      .order('updated_at', { ascending: false })
      .limit(300),
  ]);

  const dedicatedReady = !tRes.error && !lRes.error && !sRes.error && !rRes.error && !pRes.error;
  if (dedicatedReady) {
    cachedDedicatedTablesReady = true;
    const remoteTrips = (tRes.data || []).map(dbRowToTrip);
    const remoteLoads = (lRes.data || []).map(dbRowToLoad);
    const remoteSales = (sRes.data || []).map(dbRowToSale);
    const remoteReturns = (rRes.data || []).map(dbRowToReturn);
    const remotePromos = (pRes.data || []).map(dbRowToPromo);

    const isDedicatedEmpty =
      remoteTrips.length === 0 &&
      remoteLoads.length === 0 &&
      remoteSales.length === 0 &&
      remoteReturns.length === 0 &&
      remotePromos.length === 0;

    // Auto-migrate legacy system_config / local data seamlessly if dedicated tables were just created
    if (isDedicatedEmpty) {
      const migrated = await migrateCashvanDataToDedicatedTables(local);
      if (migrated.totalMigrated > 0) {
        return {
          snapshot: migrated.mergedSnapshot,
          syncedFromCloud: true,
          storageMode: 'dedicated_tables',
        };
      }
    }

    const snapshot: CashvanDataSnapshot = {
      trips: remoteTrips,
      loads: remoteLoads,
      sales: remoteSales,
      returns: remoteReturns,
      promotions: remotePromos,
    };
    saveLocalCashvanSnapshot(snapshot);
    return { snapshot, syncedFromCloud: true, storageMode: 'dedicated_tables' };
  }

  if (
    isTableMissingError(tRes.error) ||
    isTableMissingError(lRes.error) ||
    isTableMissingError(sRes.error) ||
    isTableMissingError(rRes.error) ||
    isTableMissingError(pRes.error)
  ) {
    cachedDedicatedTablesReady = false;
  }

  // Fallback to legacy system_config JSON keys until SQL tables are created
  const [rTrips, rLoads, rSales, rReturns, rPromos] = await Promise.all([
    fetchConfigJsonArray<CashvanTripRecord>(CASHVAN_TRIPS_KEY),
    fetchConfigJsonArray<CashvanLoadRequest>(CASHVAN_LOADS_KEY),
    fetchConfigJsonArray<CashvanSaleRecord>(CASHVAN_SALES_KEY),
    fetchConfigJsonArray<CashvanReturnRecord>(CASHVAN_RETURNS_KEY),
    fetchConfigJsonArray<CashvanPromotion>(CASHVAN_PROMOTIONS_KEY),
  ]);

  const anyCloud = Boolean(rTrips || rLoads || rSales || rReturns || rPromos);
  const snapshot: CashvanDataSnapshot = {
    trips: rTrips ? mergeByIdWithUpdatedAt(rTrips, local.trips) : local.trips,
    loads: rLoads
      ? mergeByIdWithUpdatedAt(
          rLoads.map((x) => ({ ...x, updatedAt: x.approvedAt || x.requestedAt })),
          local.loads.map((x) => ({ ...x, updatedAt: x.approvedAt || x.requestedAt }))
        )
      : local.loads,
    sales: rSales
      ? mergeByIdWithUpdatedAt(
          rSales.map((x) => ({ ...x, updatedAt: x.voidedAt || x.createdAt })),
          local.sales.map((x) => ({ ...x, updatedAt: x.voidedAt || x.createdAt }))
        )
      : local.sales,
    returns: rReturns
      ? mergeByIdWithUpdatedAt(
          rReturns.map((x) => ({ ...x, updatedAt: x.storeApprovedAt || x.submittedAt })),
          local.returns.map((x) => ({ ...x, updatedAt: x.storeApprovedAt || x.submittedAt }))
        )
      : local.returns,
    promotions: rPromos ? mergeByIdWithUpdatedAt(rPromos, local.promotions) : local.promotions,
  };

  saveLocalCashvanSnapshot(snapshot);
  return { snapshot, syncedFromCloud: anyCloud, storageMode: 'system_config' };
}

// ============================================================================
// One-Click Zero-Downtime Migration: system_config + localStorage -> 5 Tables
// ============================================================================

export async function migrateCashvanDataToDedicatedTables(
  currentStateSnapshot?: CashvanDataSnapshot
): Promise<{
  ok: boolean;
  error?: string;
  counts: { trips: number; loads: number; sales: number; returns: number; promotions: number };
  totalMigrated: number;
  mergedSnapshot: CashvanDataSnapshot;
}> {
  const local = currentStateSnapshot || loadLocalCashvanSnapshot();
  const emptyCounts = { trips: 0, loads: 0, sales: 0, returns: 0, promotions: 0 };

  if (!isSupabaseConfigured) {
    return {
      ok: false,
      error: 'ยังไม่ได้เชื่อมต่อ Supabase',
      counts: emptyCounts,
      totalMigrated: 0,
      mergedSnapshot: local,
    };
  }

  const supabase = getSupabaseClient();
  if (!supabase) {
    return {
      ok: false,
      error: 'ไม่พบการเชื่อมต่อ Supabase Client',
      counts: emptyCounts,
      totalMigrated: 0,
      mergedSnapshot: local,
    };
  }

  const status = await probeCashvanTableStatus();
  if (status.mode !== 'dedicated_tables') {
    return {
      ok: false,
      error: `ยังสร้างตารางไม่ครบ (ขาด: ${status.missingTables.join(', ')}) กรุณารันสคริปต์ SQL ใน Supabase SQL Editor ก่อน`,
      counts: emptyCounts,
      totalMigrated: 0,
      mergedSnapshot: local,
    };
  }

  // Pull any legacy records from system_config and merge with local
  const [cTrips, cLoads, cSales, cReturns, cPromos] = await Promise.all([
    fetchConfigJsonArray<CashvanTripRecord>(CASHVAN_TRIPS_KEY),
    fetchConfigJsonArray<CashvanLoadRequest>(CASHVAN_LOADS_KEY),
    fetchConfigJsonArray<CashvanSaleRecord>(CASHVAN_SALES_KEY),
    fetchConfigJsonArray<CashvanReturnRecord>(CASHVAN_RETURNS_KEY),
    fetchConfigJsonArray<CashvanPromotion>(CASHVAN_PROMOTIONS_KEY),
  ]);

  const mergedSnapshot: CashvanDataSnapshot = {
    trips: mergeByIdWithUpdatedAt(cTrips || [], local.trips),
    loads: mergeByIdWithUpdatedAt(
      (cLoads || []).map((x) => ({ ...x, updatedAt: x.approvedAt || x.requestedAt })),
      local.loads.map((x) => ({ ...x, updatedAt: x.approvedAt || x.requestedAt }))
    ),
    sales: mergeByIdWithUpdatedAt(
      (cSales || []).map((x) => ({ ...x, updatedAt: x.voidedAt || x.createdAt })),
      local.sales.map((x) => ({ ...x, updatedAt: x.voidedAt || x.createdAt }))
    ),
    returns: mergeByIdWithUpdatedAt(
      (cReturns || []).map((x) => ({ ...x, updatedAt: x.storeApprovedAt || x.submittedAt })),
      local.returns.map((x) => ({ ...x, updatedAt: x.storeApprovedAt || x.submittedAt }))
    ),
    promotions: mergeByIdWithUpdatedAt(cPromos || [], local.promotions),
  };

  const batchUpsert = async (tableName: string, rows: any[]): Promise<number> => {
    if (rows.length === 0) return 0;
    const chunkSize = 100;
    let count = 0;
    for (let i = 0; i < rows.length; i += chunkSize) {
      const chunk = rows.slice(i, i + chunkSize);
      const { error } = await supabase.from(tableName).upsert(chunk, { onConflict: 'id' });
      if (error) throw new Error(`ตาราง ${tableName}: ${error.message}`);
      count += chunk.length;
    }
    return count;
  };

  try {
    const counts = {
      trips: await batchUpsert(CASHVAN_TABLE_NAMES.trips, mergedSnapshot.trips.map(tripToDbRow)),
      loads: await batchUpsert(CASHVAN_TABLE_NAMES.loads, mergedSnapshot.loads.map(loadToDbRow)),
      sales: await batchUpsert(CASHVAN_TABLE_NAMES.sales, mergedSnapshot.sales.map(saleToDbRow)),
      returns: await batchUpsert(
        CASHVAN_TABLE_NAMES.returns,
        mergedSnapshot.returns.map(returnToDbRow)
      ),
      promotions: await batchUpsert(
        CASHVAN_TABLE_NAMES.promotions,
        mergedSnapshot.promotions.map(promoToDbRow)
      ),
    };
    saveLocalCashvanSnapshot(mergedSnapshot);
    const totalMigrated =
      counts.trips + counts.loads + counts.sales + counts.returns + counts.promotions;
    return { ok: true, counts, totalMigrated, mergedSnapshot };
  } catch (err: any) {
    return {
      ok: false,
      error: err?.message || 'ย้ายข้อมูลไม่สำเร็จ',
      counts: emptyCounts,
      totalMigrated: 0,
      mergedSnapshot,
    };
  }
}

// ============================================================================
// Row-Level Persistence API (Dedicated Table Primary + system_config Fallback)
// ============================================================================

export async function upsertCashvanTripRecord(
  trip: CashvanTripRecord,
  allTrips: CashvanTripRecord[],
  updatedBy?: string
): Promise<boolean> {
  writeLocalArray(CASHVAN_TRIPS_KEY, allTrips);
  if (!isSupabaseConfigured) return false;
  const supabase = getSupabaseClient();
  if (!supabase) return false;

  if (cachedDedicatedTablesReady !== false) {
    const { error } = await supabase
      .from(CASHVAN_TABLE_NAMES.trips)
      .upsert(tripToDbRow(trip), { onConflict: 'id' });
    if (!error) {
      cachedDedicatedTablesReady = true;
      return true;
    }
    if (isTableMissingError(error)) cachedDedicatedTablesReady = false;
  }
  return saveConfigJsonArray(CASHVAN_TRIPS_KEY, allTrips, updatedBy);
}

export async function upsertCashvanLoadRecord(
  load: CashvanLoadRequest,
  allLoads: CashvanLoadRequest[],
  updatedBy?: string
): Promise<boolean> {
  writeLocalArray(CASHVAN_LOADS_KEY, allLoads);
  if (!isSupabaseConfigured) return false;
  const supabase = getSupabaseClient();
  if (!supabase) return false;

  if (cachedDedicatedTablesReady !== false) {
    const { error } = await supabase
      .from(CASHVAN_TABLE_NAMES.loads)
      .upsert(loadToDbRow(load), { onConflict: 'id' });
    if (!error) {
      cachedDedicatedTablesReady = true;
      return true;
    }
    if (isTableMissingError(error)) cachedDedicatedTablesReady = false;
  }
  return saveConfigJsonArray(CASHVAN_LOADS_KEY, allLoads, updatedBy);
}

export async function upsertCashvanSaleRecord(
  sale: CashvanSaleRecord,
  allSales: CashvanSaleRecord[],
  updatedBy?: string
): Promise<boolean> {
  writeLocalArray(CASHVAN_SALES_KEY, allSales);
  if (!isSupabaseConfigured) return false;
  const supabase = getSupabaseClient();
  if (!supabase) return false;

  if (cachedDedicatedTablesReady !== false) {
    const { error } = await supabase
      .from(CASHVAN_TABLE_NAMES.sales)
      .upsert(saleToDbRow(sale), { onConflict: 'id' });
    if (!error) {
      cachedDedicatedTablesReady = true;
      return true;
    }
    if (isTableMissingError(error)) cachedDedicatedTablesReady = false;
  }
  return saveConfigJsonArray(CASHVAN_SALES_KEY, allSales, updatedBy);
}

export async function upsertCashvanReturnRecord(
  ret: CashvanReturnRecord,
  allReturns: CashvanReturnRecord[],
  updatedBy?: string
): Promise<boolean> {
  writeLocalArray(CASHVAN_RETURNS_KEY, allReturns);
  if (!isSupabaseConfigured) return false;
  const supabase = getSupabaseClient();
  if (!supabase) return false;

  if (cachedDedicatedTablesReady !== false) {
    const { error } = await supabase
      .from(CASHVAN_TABLE_NAMES.returns)
      .upsert(returnToDbRow(ret), { onConflict: 'id' });
    if (!error) {
      cachedDedicatedTablesReady = true;
      return true;
    }
    if (isTableMissingError(error)) cachedDedicatedTablesReady = false;
  }
  return saveConfigJsonArray(CASHVAN_RETURNS_KEY, allReturns, updatedBy);
}

export async function upsertCashvanPromotionRecord(
  promo: CashvanPromotion,
  allPromotions: CashvanPromotion[],
  updatedBy?: string
): Promise<boolean> {
  writeLocalArray(CASHVAN_PROMOTIONS_KEY, allPromotions);
  if (!isSupabaseConfigured) return false;
  const supabase = getSupabaseClient();
  if (!supabase) return false;

  if (cachedDedicatedTablesReady !== false) {
    const { error } = await supabase
      .from(CASHVAN_TABLE_NAMES.promotions)
      .upsert(promoToDbRow(promo), { onConflict: 'id' });
    if (!error) {
      cachedDedicatedTablesReady = true;
      return true;
    }
    if (isTableMissingError(error)) cachedDedicatedTablesReady = false;
  }
  return saveConfigJsonArray(CASHVAN_PROMOTIONS_KEY, allPromotions, updatedBy);
}

export async function deleteCashvanPromotionRecord(
  promoId: string,
  remainingPromotions: CashvanPromotion[],
  updatedBy?: string
): Promise<boolean> {
  writeLocalArray(CASHVAN_PROMOTIONS_KEY, remainingPromotions);
  if (!isSupabaseConfigured) return false;
  const supabase = getSupabaseClient();
  if (!supabase) return false;

  if (cachedDedicatedTablesReady !== false) {
    const { error } = await supabase
      .from(CASHVAN_TABLE_NAMES.promotions)
      .delete()
      .eq('id', promoId);
    if (!error) {
      cachedDedicatedTablesReady = true;
      return true;
    }
    if (isTableMissingError(error)) cachedDedicatedTablesReady = false;
  }
  return saveConfigJsonArray(CASHVAN_PROMOTIONS_KEY, remainingPromotions, updatedBy);
}

// ============================================================================
// Realtime Subscription (Watches all 5 dedicated tables + system_config)
// ============================================================================

export function subscribeCashvanRealtime(onRemoteChange: () => void): () => void {
  if (!isSupabaseConfigured) return () => {};
  const supabase = getSupabaseClient();
  if (!supabase) return () => {};

  const watchedConfigKeys = new Set([
    CASHVAN_TRIPS_KEY,
    CASHVAN_LOADS_KEY,
    CASHVAN_SALES_KEY,
    CASHVAN_RETURNS_KEY,
    CASHVAN_PROMOTIONS_KEY,
  ]);

  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  const triggerDebounced = () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      onRemoteChange();
    }, 300);
  };

  const channel = supabase
    .channel('cashvan-dedicated-realtime-sync')
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: CASHVAN_TABLE_NAMES.trips },
      triggerDebounced
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: CASHVAN_TABLE_NAMES.loads },
      triggerDebounced
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: CASHVAN_TABLE_NAMES.sales },
      triggerDebounced
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: CASHVAN_TABLE_NAMES.returns },
      triggerDebounced
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: CASHVAN_TABLE_NAMES.promotions },
      triggerDebounced
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'system_config' },
      (payload: any) => {
        const key = String(payload?.new?.key || payload?.old?.key || '');
        if (watchedConfigKeys.has(key)) triggerDebounced();
      }
    )
    .subscribe();

  return () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    try {
      void supabase.removeChannel(channel);
    } catch {
      // ignore cleanup error
    }
  };
}

// ============================================================================
// Document Number Generators
// ============================================================================

export function generateCashvanDocNumber(
  prefix: 'CV' | 'CVL' | 'CVB' | 'CVR',
  dateYmd: string,
  existingNumbers: string[]
): string {
  const cleanDate = (dateYmd || getTodayYmdLocal()).replace(/-/g, '').slice(0, 8);
  const fullPrefix = `${prefix}-${cleanDate}-`;
  let maxSeq = 0;
  for (const num of existingNumbers) {
    if (String(num || '').startsWith(fullPrefix)) {
      const seq = Number(String(num).slice(fullPrefix.length));
      if (Number.isFinite(seq) && seq > maxSeq) maxSeq = seq;
    }
  }
  return `${fullPrefix}${String(maxSeq + 1).padStart(3, '0')}`;
}

// ============================================================================
// Live Van Stock Ledger & Carry-Over Calculation
// ============================================================================

export function computeVanStockLedger(params: {
  trip: CashvanTripRecord;
  loads: CashvanLoadRequest[];
  sales: CashvanSaleRecord[];
  products: Product[];
}): CashvanVanStockRow[] {
  const { trip, loads, sales, products } = params;
  const productByKey = new Map<string, Product>();
  for (const p of products) {
    if (!p?.name) continue;
    productByKey.set(normalizeInventoryProductKey(p.name), p);
  }

  const rows = new Map<string, CashvanVanStockRow>();

  const ensureRow = (info: {
    productId?: string;
    sku?: string;
    productName: string;
    unit?: string;
    unitPrice?: number;
  }): CashvanVanStockRow => {
    const cleanName = String(info.productName || '').replace(/\s+/g, ' ').trim();
    const key = normalizeInventoryProductKey(cleanName);
    const existing = rows.get(key);
    if (existing) return existing;
    const cat = productByKey.get(key);
    const created: CashvanVanStockRow = {
      productKey: key,
      productId: info.productId || cat?.id,
      sku: info.sku || cat?.sku,
      productName: cleanName,
      unit: resolveDefaultUnitForProduct(cleanName, info.unit || cat?.unit),
      unitPrice: Math.max(0, Number(info.unitPrice ?? cat?.price ?? 0)),
      openingCarryOverQty: 0,
      approvedLoadQty: 0,
      pendingLoadQty: 0,
      soldNormalQty: 0,
      soldBundleQty: 0,
      freebieQty: 0,
      totalOutQty: 0,
      systemRemainingQty: 0,
    };
    rows.set(key, created);
    return created;
  };

  for (const co of trip.carryOverItems || []) {
    if (!co.productName || co.qty <= 0) continue;
    const row = ensureRow(co);
    row.openingCarryOverQty += Math.max(0, Math.floor(Number(co.qty) || 0));
  }

  const tripLoads = loads.filter((l) => l.tripId === trip.id);
  for (const load of tripLoads) {
    for (const item of load.items || []) {
      if (!item.productName) continue;
      const row = ensureRow(item);
      if (load.status === 'approved') {
        row.approvedLoadQty += Math.max(0, Math.floor(Number(item.approvedQty) || 0));
      } else if (load.status === 'pending') {
        row.pendingLoadQty += Math.max(0, Math.floor(Number(item.requestedQty) || 0));
      }
    }
  }

  const tripSales = sales.filter((s) => s.tripId === trip.id && s.status !== 'voided');
  for (const sale of tripSales) {
    for (const line of sale.items || []) {
      if (line.lineType === 'product') {
        const row = ensureRow({
          productId: line.productId,
          sku: line.sku,
          productName: line.productName,
          unit: line.unit,
          unitPrice: line.regularUnitPrice,
        });
        row.soldNormalQty += Math.max(0, Math.floor(Number(line.qty) || 0));
      } else if (line.lineType === 'bundle' && Array.isArray(line.bundleComponents)) {
        for (const comp of line.bundleComponents) {
          const row = ensureRow({
            productId: comp.productId,
            sku: comp.sku,
            productName: comp.productName,
            unit: comp.unit,
          });
          row.soldBundleQty += Math.max(0, Math.floor(Number(comp.totalQty) || 0));
        }
      } else if (line.lineType === 'freebie') {
        const row = ensureRow({
          productId: line.productId,
          sku: line.sku,
          productName: line.productName,
          unit: line.unit,
          unitPrice: line.regularUnitPrice,
        });
        row.freebieQty += Math.max(0, Math.floor(Number(line.qty) || 0));
      }
    }
  }

  return Array.from(rows.values())
    .map((r) => {
      const totalOutQty = r.soldNormalQty + r.soldBundleQty + r.freebieQty;
      const systemRemainingQty = r.openingCarryOverQty + r.approvedLoadQty - totalOutQty;
      return {
        ...r,
        totalOutQty,
        systemRemainingQty,
      };
    })
    .sort((a, b) => a.productName.localeCompare(b.productName, 'th'));
}

export function findLatestVehicleCarryOver(params: {
  vehiclePlate: string;
  warehouseId: string;
  trips: CashvanTripRecord[];
  returns: CashvanReturnRecord[];
}): { fromTripId?: string; items: CashvanStockItem[] } {
  const plate = String(params.vehiclePlate || '').trim().toLowerCase();
  const wh = normalizeWarehouseId(params.warehouseId);
  if (!plate) return { items: [] };

  const candidateTrips = params.trips
    .filter(
      (t) =>
        String(t.vehiclePlate || '').trim().toLowerCase() === plate &&
        normalizeWarehouseId(t.warehouseId) === wh &&
        (t.status === 'closed' || t.status === 'pending_settlement' || t.status === 'pending_return')
    )
    .sort((a, b) =>
      String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt))
    );

  for (const prevTrip of candidateTrips) {
    const alreadyConsumed = params.trips.some((t) => t.carryOverFromTripId === prevTrip.id);
    if (alreadyConsumed) continue;

    const ret = params.returns.find((r) => r.tripId === prevTrip.id);
    if (!ret) continue;
    const carryItems: CashvanStockItem[] = (ret.lines || [])
      .filter((l) => Number(l.carryOverQty) > 0)
      .map((l) => ({
        productId: l.productId,
        sku: l.sku,
        productName: l.productName,
        unit: l.unit,
        qty: Math.max(0, Math.floor(Number(l.carryOverQty) || 0)),
      }));
    if (carryItems.length > 0) {
      return { fromTripId: prevTrip.id, items: carryItems };
    }
  }
  return { items: [] };
}

export function buildDefaultReturnLinesFromLedger(
  ledger: CashvanVanStockRow[]
): CashvanReturnLineItem[] {
  return ledger.map((row) => {
    const rem = Math.max(0, row.systemRemainingQty);
    return {
      productKey: row.productKey,
      productId: row.productId,
      sku: row.sku,
      productName: row.productName,
      unit: row.unit,
      openingCarryOverQty: row.openingCarryOverQty,
      approvedLoadQty: row.approvedLoadQty,
      soldNormalQty: row.soldNormalQty,
      soldBundleQty: row.soldBundleQty,
      freebieQty: row.freebieQty,
      systemRemainingQty: row.systemRemainingQty,
      goodReturnQty: rem,
      damagedQty: 0,
      damagedReason: '',
      carryOverQty: 0,
      varianceQty: rem - row.systemRemainingQty,
    };
  });
}

// ============================================================================
// Warehouse Inventory Integration Handshakes (Idempotent)
// ============================================================================

export async function approveCashvanLoadWithInventoryCut(params: {
  load: CashvanLoadRequest;
  trip: CashvanTripRecord;
  approvedItems: Array<{ productName: string; approvedQty: number; note?: string }>;
  storeNote?: string;
  currentUser: StaffUser;
  existingWarehouseMovements: WarehouseStockMovement[];
}): Promise<{
  updatedLoad: CashvanLoadRequest;
  nextWarehouseMovements: WarehouseStockMovement[];
  inventoryDocumentNumber?: string;
}> {
  const { load, trip, approvedItems, storeNote, currentUser, existingWarehouseMovements } = params;
  const approvedMap = new Map<string, { qty: number; note?: string }>();
  approvedItems.forEach((it) => {
    approvedMap.set(normalizeInventoryProductKey(it.productName), {
      qty: Math.max(0, Math.floor(Number(it.approvedQty) || 0)),
      note: it.note,
    });
  });

  const nextItems = load.items.map((item) => {
    const found = approvedMap.get(normalizeInventoryProductKey(item.productName));
    const finalQty = found ? found.qty : item.requestedQty;
    return {
      ...item,
      approvedQty: finalQty,
      note: found?.note ?? item.note,
    };
  });

  const totalApprovedQty = nextItems.reduce((s, i) => s + i.approvedQty, 0);
  if (totalApprovedQty <= 0) {
    throw new Error('กรุณาระบุจำนวนจ่ายจริงอย่างน้อย 1 หน่วย');
  }

  const sourceRefKey = `cashvan_load::${load.id}`;
  const alreadyPosted = existingWarehouseMovements.find(
    (m) => m.status === 'posted' && m.sourceRefKey === sourceRefKey
  );

  let nextWarehouseMovements = existingWarehouseMovements;
  let movementId = alreadyPosted?.id;
  let inventoryDocumentNumber = alreadyPosted?.documentNumber;

  if (!alreadyPosted) {
    const movementItems: WarehouseStockMovementItem[] = nextItems
      .filter((it) => it.approvedQty > 0)
      .map((it) => {
        const perPallet = getDefaultPerPalletForProduct(it.productName, it.sku);
        const { pallets, looseQty } = decomposeQtyToPallets(it.approvedQty, perPallet);
        return {
          productId: it.productId,
          sku: it.sku,
          productName: it.productName,
          unit: resolveDefaultUnitForProduct(it.productName, it.unit),
          pallets,
          perPallet,
          looseQty,
          totalQty: it.approvedQty,
          note: it.note,
        };
      });

    const created = await createWarehouseStockMovement({
      direction: 'outbound',
      movementType: 'truck_dispatch',
      movementDate: trip.tripDate || getTodayYmdLocal(),
      warehouseId: trip.warehouseId,
      counterpartyName: `หน่วยรถขายเงินสด ${trip.vehiclePlate}${trip.routeName ? ` (${trip.routeName})` : ''}`,
      vehiclePlate: trip.vehiclePlate,
      driverName: trip.salespersonName,
      referenceCode: load.documentNumber,
      sourceType: 'cashvan_load',
      sourceRefKey,
      items: movementItems,
      note: `อนุมัติเบิกขึ้นรถ Cashvan รอบ ${trip.tripCode}${storeNote ? ` · ${storeNote}` : ''}`,
      currentUser,
      existingMovements: existingWarehouseMovements,
    });
    nextWarehouseMovements = created.nextList;
    movementId = created.movement.id;
    inventoryDocumentNumber = created.movement.documentNumber;
  }

  const nowIso = new Date().toISOString();
  const updatedLoad: CashvanLoadRequest = {
    ...load,
    status: 'approved',
    items: nextItems,
    totalApprovedQty,
    storeNote: storeNote?.trim() || undefined,
    inventoryMovementId: movementId,
    inventoryDocumentNumber,
    approvedBy: currentUser.name || currentUser.email || 'Store',
    approvedById: currentUser.id,
    approvedAt: nowIso,
  };

  void logAuditEvent({
    actorOverride: currentUser,
    module: 'store',
    action: 'UPDATE',
    entityType: 'CashvanLoadRequest',
    entityId: load.id,
    entityLabel: load.documentNumber,
    summary: `สโตร์อนุมัติจ่ายสินค้าขึ้นรถ Cashvan ${trip.vehiclePlate} (${load.documentNumber}) รวม ${totalApprovedQty.toLocaleString('th-TH')} หน่วย${inventoryDocumentNumber ? ` · เอกสารคลัง ${inventoryDocumentNumber}` : ''}`,
    source: 'cashvan_load',
  });

  return {
    updatedLoad,
    nextWarehouseMovements,
    inventoryDocumentNumber,
  };
}

export async function approveCashvanReturnWithInventoryRestock(params: {
  returnRecord: CashvanReturnRecord;
  trip: CashvanTripRecord;
  verifiedLines: CashvanReturnLineItem[];
  storeNote?: string;
  currentUser: StaffUser;
  existingWarehouseMovements: WarehouseStockMovement[];
}): Promise<{
  updatedReturn: CashvanReturnRecord;
  nextWarehouseMovements: WarehouseStockMovement[];
  inventoryDocumentNumber?: string;
}> {
  const {
    returnRecord,
    trip,
    verifiedLines,
    storeNote,
    currentUser,
    existingWarehouseMovements,
  } = params;

  const finalLines = verifiedLines.map((line) => {
    const goodQty = Math.max(
      0,
      Math.floor(Number(line.storeVerifiedGoodQty ?? line.goodReturnQty) || 0)
    );
    const dmgQty = Math.max(
      0,
      Math.floor(Number(line.storeVerifiedDamagedQty ?? line.damagedQty) || 0)
    );
    const carryQty = Math.max(0, Math.floor(Number(line.carryOverQty) || 0));
    return {
      ...line,
      goodReturnQty: goodQty,
      damagedQty: dmgQty,
      storeVerifiedGoodQty: goodQty,
      storeVerifiedDamagedQty: dmgQty,
      carryOverQty: carryQty,
      varianceQty: goodQty + dmgQty + carryQty - line.systemRemainingQty,
    };
  });

  const totalGoodReturnQty = finalLines.reduce((s, l) => s + l.goodReturnQty, 0);
  const totalDamagedQty = finalLines.reduce((s, l) => s + l.damagedQty, 0);
  const totalCarryOverQty = finalLines.reduce((s, l) => s + l.carryOverQty, 0);
  const totalVarianceQty = finalLines.reduce((s, l) => s + l.varianceQty, 0);

  let nextWarehouseMovements = existingWarehouseMovements;
  let movementId = returnRecord.inventoryMovementId;
  let inventoryDocumentNumber = returnRecord.inventoryDocumentNumber;

  if (totalGoodReturnQty > 0) {
    const sourceRefKey = `cashvan_return::${returnRecord.id}`;
    const alreadyPosted = existingWarehouseMovements.find(
      (m) => m.status === 'posted' && m.sourceRefKey === sourceRefKey
    );

    if (alreadyPosted) {
      movementId = alreadyPosted.id;
      inventoryDocumentNumber = alreadyPosted.documentNumber;
    } else {
      const movementItems: WarehouseStockMovementItem[] = finalLines
        .filter((l) => l.goodReturnQty > 0)
        .map((l) => {
          const perPallet = getDefaultPerPalletForProduct(l.productName, l.sku);
          const { pallets, looseQty } = decomposeQtyToPallets(l.goodReturnQty, perPallet);
          return {
            productId: l.productId,
            sku: l.sku,
            productName: l.productName,
            unit: resolveDefaultUnitForProduct(l.productName, l.unit),
            pallets,
            perPallet,
            looseQty,
            totalQty: l.goodReturnQty,
          };
        });

      const created = await createWarehouseStockMovement({
        direction: 'inbound',
        movementType: 'customer_return',
        movementDate: returnRecord.returnDate || getTodayYmdLocal(),
        warehouseId: trip.warehouseId,
        counterpartyName: `คืนคลังจากรถ Cashvan ${trip.vehiclePlate}`,
        vehiclePlate: trip.vehiclePlate,
        driverName: trip.salespersonName,
        referenceCode: returnRecord.documentNumber,
        sourceType: 'cashvan_return',
        sourceRefKey,
        items: movementItems,
        note: `รับคืนของดีจาก Cashvan รอบ ${trip.tripCode} (ชำรุด ${totalDamagedQty} / ยกยอดค้างรถ ${totalCarryOverQty})${storeNote ? ` · ${storeNote}` : ''}`,
        currentUser,
        existingMovements: existingWarehouseMovements,
      });

      nextWarehouseMovements = created.nextList;
      movementId = created.movement.id;
      inventoryDocumentNumber = created.movement.documentNumber;
    }
  }

  const nowIso = new Date().toISOString();
  const updatedReturn: CashvanReturnRecord = {
    ...returnRecord,
    lines: finalLines,
    totalGoodReturnQty,
    totalDamagedQty,
    totalCarryOverQty,
    totalVarianceQty,
    storeStatus: 'approved',
    storeNote: storeNote?.trim() || undefined,
    storeApprovedBy: currentUser.name || currentUser.email || 'Store',
    storeApprovedAt: nowIso,
    inventoryMovementId: movementId,
    inventoryDocumentNumber,
  };

  void logAuditEvent({
    actorOverride: currentUser,
    module: 'store',
    action: 'UPDATE',
    entityType: 'CashvanReturnRecord',
    entityId: returnRecord.id,
    entityLabel: returnRecord.documentNumber,
    summary: `สโตร์รับคืนสินค้า Cashvan ${trip.vehiclePlate} (${returnRecord.documentNumber}): ของดีคืนคลัง ${totalGoodReturnQty} · ชำรุด ${totalDamagedQty} · ยกยอดค้างรถ ${totalCarryOverQty}`,
    source: 'cashvan_return',
  });

  return {
    updatedReturn,
    nextWarehouseMovements,
    inventoryDocumentNumber,
  };
}

// ============================================================================
// Excel Export (Multi-sheet Cashvan Report)
// ============================================================================

export function exportCashvanReportToExcel(params: {
  trips: CashvanTripRecord[];
  sales: CashvanSaleRecord[];
  returns: CashvanReturnRecord[];
  loads: CashvanLoadRequest[];
  dateRangeLabel: string;
}): void {
  const wb = XLSX.utils.book_new();

  const tripRows = params.trips.map((t) => {
    const tSales = params.sales.filter((s) => s.tripId === t.id && s.status !== 'voided');
    const totalNet = tSales.reduce((sum, s) => sum + s.netTotal, 0);
    const totalCash = tSales
      .filter((s) => s.paymentMethod === 'cash')
      .reduce((sum, s) => sum + s.netTotal, 0);
    const totalTransfer = tSales
      .filter((s) => s.paymentMethod === 'transfer')
      .reduce((sum, s) => sum + s.netTotal, 0);
    const totalDiscount = tSales.reduce(
      (sum, s) => sum + s.promoDiscountTotal + s.manualBillDiscount,
      0
    );
    const ret = params.returns.find((r) => r.tripId === t.id);
    return {
      'รหัสรอบวิ่ง': t.tripCode,
      'วันที่': t.tripDate,
      'คลัง': t.warehouseId,
      'ทะเบียนรถ': t.vehiclePlate,
      'พนักงานขาย': t.salespersonName,
      'สายวิ่ง': t.routeName || '-',
      'จำนวนบิล': tSales.length,
      'ยอดขายสุทธิ (บาท)': totalNet,
      'ยอดเงินสด (บาท)': totalCash,
      'ยอดโอน (บาท)': totalTransfer,
      'ส่วนลดรวม (บาท)': totalDiscount,
      'คืนของดี (หน่วย)': ret?.totalGoodReturnQty ?? 0,
      'ชำรุด (หน่วย)': ret?.totalDamagedQty ?? 0,
      'ยกยอดค้างรถ (หน่วย)': ret?.totalCarryOverQty ?? 0,
      'ผลต่างเงินสด (บาท)': t.settlement?.cashVariance ?? 0,
      'สถานะ': t.status,
    };
  });
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(tripRows.length ? tripRows : [{ หมายเหตุ: 'ไม่มีข้อมูลรอบวิ่ง' }]),
    'สรุปรอบวิ่ง'
  );

  const saleRows = params.sales.map((s) => ({
    'เลขที่บิล': s.receiptNumber,
    'วันที่': s.saleDate,
    'เวลา': s.createdAt ? new Date(s.createdAt).toLocaleTimeString('th-TH') : '-',
    'ทะเบียนรถ': s.vehiclePlate,
    'พนักงานขาย': s.salespersonName,
    'ลูกค้า': s.customerName,
    'ประเภทลูกค้า': s.isWalkIn ? 'ขาจร' : 'ลูกค้าประจำ',
    'รายการสินค้า': s.items
      .map((i) => `${i.productName}${i.lineType === 'freebie' ? ' (แถม)' : ''} ×${i.qty}`)
      .join(', '),
    'ยอดก่อนลด': s.subtotalBeforeDiscount,
    'ส่วนลดโปรโมชั่น': s.promoDiscountTotal,
    'ส่วนลดท้ายบิล': s.manualBillDiscount,
    'ยอดสุทธิ': s.netTotal,
    'วิธีชำระ': s.paymentMethod === 'cash' ? 'เงินสด' : 'โอนเงิน',
    'สถานะ': s.status === 'voided' ? 'ยกเลิก' : 'สำเร็จ',
  }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(saleRows.length ? saleRows : [{ หมายเหตุ: 'ไม่มีข้อมูลบิลขาย' }]),
    'รายการบิลขาย'
  );

  const returnRows: Record<string, any>[] = [];
  for (const r of params.returns) {
    for (const l of r.lines || []) {
      returnRows.push({
        'เลขที่ใบคืน': r.documentNumber,
        'วันที่': r.returnDate,
        'ทะเบียนรถ': r.vehiclePlate,
        'สินค้า': l.productName,
        'หน่วย': l.unit,
        'ยอดยกมา': l.openingCarryOverQty,
        'เบิกขึ้นรถ': l.approvedLoadQty,
        'ขายปกติ': l.soldNormalQty,
        'ขายในเซ็ต': l.soldBundleQty,
        'ของแถม': l.freebieQty,
        'คงเหลือตามระบบ': l.systemRemainingQty,
        'คืนคลัง(ของดี)': l.goodReturnQty,
        'ชำรุด/แตก': l.damagedQty,
        'เหตุผลชำรุด': l.damagedReason || '-',
        'ยกยอดค้างรถ': l.carryOverQty,
        'ผลต่าง(ขาด/เกิน)': l.varianceQty,
        'สถานะสโตร์': r.storeStatus === 'approved' ? 'รับคืนแล้ว' : 'รอตรวจรับ',
      });
    }
  }
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      returnRows.length ? returnRows : [{ หมายเหตุ: 'ไม่มีข้อมูลใบส่งคืนคลัง' }]
    ),
    'กระทบยอดสต็อก-คืนคลัง'
  );

  const safeLabel = params.dateRangeLabel.replace(/[^\w\d_-]+/g, '_');
  XLSX.writeFile(wb, `Cashvan_Report_${safeLabel || getTodayYmdLocal()}.xlsx`);
}
