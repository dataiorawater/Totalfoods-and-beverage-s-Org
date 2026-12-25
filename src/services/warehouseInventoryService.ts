import * as XLSX from 'xlsx';
import type {
  DailyStockCountRecord,
  Order,
  Product,
  StaffUser,
  StockTransferRecord,
  WarehouseMinStockRule,
  WarehouseMovementDirection,
  WarehouseMovementSourceType,
  WarehouseMovementType,
  WarehousePendingSyncItem,
  WarehouseRecord,
  WarehouseSaleRecord,
  WarehouseStockBalanceRow,
  WarehouseStockCardEntry,
  WarehouseStockMovement,
  WarehouseStockMovementItem,
} from '../types';
import type { OnlineOrderRawRow } from '../utils/onlineOrderCsv';
import { getSupabaseClient, isSupabaseConfigured } from './supabaseClient';
import { logAuditEvent } from './auditLogger';
import {
  ALL_WAREHOUSES_SCOPE,
  DEFAULT_WAREHOUSE_ID,
  escapeHtmlForPrint,
  getWarehouseById,
  matchesWarehouseScope,
  normalizeWarehouseId,
} from './warehouseService';

// ============================================================================
// Constants, Labels & Storage Keys
// ============================================================================

export const DEFAULT_INVENTORY_HISTORY_DAYS = 14;
export const WAREHOUSE_MOVEMENTS_STORAGE_KEY = 'warehouse_stock_movements_v1';
export const WAREHOUSE_MIN_STOCK_STORAGE_KEY = 'warehouse_min_stock_rules_v1';

export const PALLET_PRESET_SIZES = [70, 112, 150, 250] as const;

export interface MovementTypeOption {
  value: WarehouseMovementType;
  label: string;
  shortLabel: string;
  direction: WarehouseMovementDirection;
  description: string;
}

export const INBOUND_TYPE_OPTIONS: readonly MovementTypeOption[] = [
  {
    value: 'factory_in',
    label: 'รับเข้าจากโรงงาน / ซัพพลายเออร์',
    shortLabel: 'รับจากโรงงาน',
    direction: 'inbound',
    description: 'รับสินค้าน้ำดื่มหรือสินค้าหลักเข้าคลังจากโรงงานผลิต/ซัพพลายเออร์',
  },
  {
    value: 'customer_return',
    label: 'รับคืนสินค้าจากลูกค้า / รถขนส่ง',
    shortLabel: 'รับคืนสินค้า',
    direction: 'inbound',
    description: 'สินค้าเหลือกลับจากรถส่ง สินค้าคืนจากร้านค้า หรือเลื่อนส่งนำกลับเข้าคลัง',
  },
  {
    value: 'transfer_in',
    label: 'รับโอนจากคลังอื่น',
    shortLabel: 'รับโอนเข้า',
    direction: 'inbound',
    description: 'รับสินค้าเข้าคลังจากใบโอนย้ายระหว่างคลัง',
  },
  {
    value: 'adjust_in',
    label: 'ปรับเพิ่มสต๊อค / ตั้งยอดยกมา',
    shortLabel: 'ปรับเพิ่ม / ยกมา',
    direction: 'inbound',
    description: 'ตั้งต้นยอดคงเหลือยกมา หรือปรับเพิ่มยอดให้ตรงผลนับสต๊อคจริง',
  },
] as const;

export const OUTBOUND_TYPE_OPTIONS: readonly MovementTypeOption[] = [
  {
    value: 'truck_dispatch',
    label: 'จ่ายขึ้นรถจัดส่ง (ออนไลน์ / งานเซลล์)',
    shortLabel: 'จ่ายขึ้นรถส่ง',
    direction: 'outbound',
    description: 'เบิกสินค้าขึ้นรถขนส่งตามแผนจัดส่งประจำวัน',
  },
  {
    value: 'sales_order_out',
    label: 'จ่ายตามออเดอร์ฝ่ายขาย',
    shortLabel: 'จ่ายตามออเดอร์',
    direction: 'outbound',
    description: 'ตัดสต๊อคสินค้าตามใบสั่งซื้อของฝ่ายขาย',
  },
  {
    value: 'counter_sale_out',
    label: 'จ่ายขายหน้าโกดัง (POS)',
    shortLabel: 'ขายหน้าโกดัง',
    direction: 'outbound',
    description: 'ตัดสต๊อคสินค้าตามยอดขายหน้าร้าน/หน้าโกดัง',
  },
  {
    value: 'transfer_out',
    label: 'จ่ายโอนไปคลังอื่น',
    shortLabel: 'จ่ายโอนออก',
    direction: 'outbound',
    description: 'ตัดสต๊อคจ่ายออกตามใบโอนย้ายระหว่างคลัง',
  },
  {
    value: 'damaged_sample',
    label: 'เบิกเสียหาย / แตก / แจกตัวอย่าง',
    shortLabel: 'เสียหาย / ตัวอย่าง',
    direction: 'outbound',
    description: 'ตัดสต๊อคสินค้าชำรุด ขวดแตก เสียหาย หรือเบิกใช้ภายใน/แจกตัวอย่าง',
  },
  {
    value: 'adjust_out',
    label: 'ปรับลดสต๊อค',
    shortLabel: 'ปรับลดยอด',
    direction: 'outbound',
    description: 'ปรับลดยอดสต๊อคในระบบให้ตรงผลนับสต๊อคจริง',
  },
] as const;

export const ALL_MOVEMENT_TYPE_OPTIONS: readonly MovementTypeOption[] = [
  ...INBOUND_TYPE_OPTIONS,
  ...OUTBOUND_TYPE_OPTIONS,
];

export function getMovementTypeMeta(type: WarehouseMovementType): MovementTypeOption {
  return (
    ALL_MOVEMENT_TYPE_OPTIONS.find((opt) => opt.value === type) || {
      value: type,
      label: type,
      shortLabel: type,
      direction: type.endsWith('_in') ? 'inbound' : 'outbound',
      description: '',
    }
  );
}

export function getSourceTypeLabel(sourceType: WarehouseMovementSourceType): string {
  switch (sourceType) {
    case 'delivery_plan':
      return 'แผนจัดส่ง';
    case 'sales_order':
      return 'ออเดอร์ขาย';
    case 'counter_sale':
      return 'ขายหน้าโกดัง';
    case 'stock_transfer':
      return 'โอนระหว่างคลัง';
    case 'daily_stock_adjust':
      return 'ปรับเทียบยอดนับ';
    case 'cashvan_load':
      return 'เบิกขึ้นรถ Cashvan';
    case 'cashvan_return':
      return 'คืนคลังจาก Cashvan';
    default:
      return 'บันทึกเอง';
  }
}

export function getTodayYmdLocal(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getCutoffYmdDaysAgo(daysBack: number): string {
  const d = new Date();
  d.setDate(d.getDate() - Math.max(1, Math.floor(daysBack)));
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function normalizeInventoryProductKey(name?: string | null): string {
  return String(name || '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function getDefaultPerPalletForProduct(name: string, sku?: string): number {
  const compactName = String(name || '')
    .toLowerCase()
    .replace(/,/g, '')
    .replace(/\./g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const compactSku = String(sku || '').toLowerCase();

  if (
    compactName.includes('momo') ||
    compactName.includes('น้ำยาล้างจาน') ||
    compactSku.includes('momo')
  ) {
    return 70;
  }

  const isKnownWaterOrMl =
    compactName.includes('น้ำดื่ม') ||
    compactName.includes('iora') ||
    compactName.includes('ไอออร่า') ||
    compactName.includes('ฮาวาย') ||
    compactName.includes('hawaii') ||
    compactName.includes('คริสตัล') ||
    compactName.includes('crystal') ||
    compactName.includes('ml') ||
    compactName.includes('มล');

  if (isKnownWaterOrMl) {
    if (/(^|[^\d])350([^\d]|$)/.test(compactName)) return 250;
    if (/(^|[^\d])600([^\d]|$)/.test(compactName)) return 150;
    if (/(^|[^\d])1500([^\d]|$)/.test(compactName)) return 112;
  }

  return 150;
}

export function resolveDefaultUnitForProduct(name: string, rawUnit?: string): string {
  const cleanUnit = String(rawUnit || '').trim();
  if (cleanUnit) return cleanUnit;
  const lower = String(name || '').toLowerCase();
  if (lower.includes('momo') || lower.includes('น้ำยาล้างจาน')) return 'ลัง';
  if (
    lower.includes('น้ำดื่ม') ||
    lower.includes('iora') ||
    lower.includes('ฮาวาย') ||
    lower.includes('คริสตัล')
  ) {
    return 'แพค';
  }
  return 'แพค';
}

export function decomposeQtyToPallets(
  totalQty: number,
  perPallet: number
): { pallets: number; looseQty: number } {
  const safeTotal = Math.max(0, Math.round(Number(totalQty) || 0));
  const safePer = Math.max(1, Math.round(Number(perPallet) || 150));
  return {
    pallets: Math.floor(safeTotal / safePer),
    looseQty: safeTotal % safePer,
  };
}

function sanitizePhotoUrlsForDb(urls?: string[]): string[] {
  if (!Array.isArray(urls)) return [];
  return urls
    .map((u) => String(u || '').trim())
    .filter((u) => {
      if (!u) return false;
      // Guard Supabase egress: never persist raw multi-KB base64 images directly into Postgres
      if (u.startsWith('data:image/') && u.length > 4096) return false;
      return true;
    })
    .slice(0, 6);
}

// ============================================================================
// LocalStorage Persistence Helpers
// ============================================================================

export function loadLocalWarehouseMovements(): WarehouseStockMovement[] {
  try {
    const raw = localStorage.getItem(WAREHOUSE_MOVEMENTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((m) => m && typeof m === 'object' && m.id && m.documentNumber)
      .map((m) => ({
        ...m,
        warehouseId: normalizeWarehouseId(m.warehouseId),
        items: Array.isArray(m.items) ? m.items : [],
        totalQty: Number(m.totalQty) || 0,
      }))
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  } catch {
    return [];
  }
}

export function saveLocalWarehouseMovements(list: WarehouseStockMovement[]): void {
  try {
    const sorted = [...list].sort((a, b) =>
      String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
    );
    localStorage.setItem(WAREHOUSE_MOVEMENTS_STORAGE_KEY, JSON.stringify(sorted.slice(0, 1200)));
  } catch {
    // ignore quota errors
  }
}

export function mergeWarehouseMovements(
  localList: WarehouseStockMovement[],
  remoteList: WarehouseStockMovement[]
): WarehouseStockMovement[] {
  const map = new Map<string, WarehouseStockMovement>();
  for (const m of localList) {
    map.set(m.id, m);
  }
  for (const r of remoteList) {
    const existing = map.get(r.id);
    if (!existing) {
      map.set(r.id, r);
    } else {
      const existingTs = String(existing.updatedAt || existing.createdAt || '');
      const remoteTs = String(r.updatedAt || r.createdAt || '');
      if (remoteTs >= existingTs || r.status === 'voided') {
        map.set(r.id, r);
      }
    }
  }
  return Array.from(map.values()).sort((a, b) =>
    String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
  );
}

export function loadLocalWarehouseMinStockRules(): WarehouseMinStockRule[] {
  try {
    const raw = localStorage.getItem(WAREHOUSE_MIN_STOCK_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((r) => r && typeof r === 'object' && r.id && r.productKey)
      .map((r) => ({
        ...r,
        warehouseId: normalizeWarehouseId(r.warehouseId),
        minQty: Math.max(0, Number(r.minQty) || 0),
        reorderTargetQty:
          r.reorderTargetQty !== undefined && r.reorderTargetQty !== null
            ? Math.max(0, Number(r.reorderTargetQty) || 0)
            : undefined,
      }));
  } catch {
    return [];
  }
}

export function saveLocalWarehouseMinStockRules(list: WarehouseMinStockRule[]): void {
  try {
    localStorage.setItem(WAREHOUSE_MIN_STOCK_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // ignore storage errors
  }
}

export function mergeMinStockRules(
  localList: WarehouseMinStockRule[],
  remoteList: WarehouseMinStockRule[]
): WarehouseMinStockRule[] {
  const map = new Map<string, WarehouseMinStockRule>();
  for (const r of localList) map.set(r.id, r);
  for (const r of remoteList) map.set(r.id, r);
  return Array.from(map.values());
}

// ============================================================================
// Supabase Persistence (Free-Tier Friendly: Explicit Columns + 14-Day Window)
// ============================================================================

const MOVEMENT_SELECT_COLUMNS =
  'id,document_number,direction,movement_type,status,movement_date,warehouse_id,counterparty_name,vehicle_plate,driver_name,reference_code,source_type,source_ref_key,items_json,total_qty,photo_urls,note,created_by,created_by_id,created_at,updated_at,voided_by,voided_at,void_reason';

const MIN_STOCK_SELECT_COLUMNS =
  'id,warehouse_id,product_key,product_name,min_qty,reorder_target_qty,updated_by,updated_at';

function mapMovementRowFromDb(row: any): WarehouseStockMovement {
  let items: WarehouseStockMovementItem[] = [];
  if (Array.isArray(row?.items_json)) {
    items = row.items_json;
  } else if (typeof row?.items_json === 'string') {
    try {
      const parsed = JSON.parse(row.items_json);
      if (Array.isArray(parsed)) items = parsed;
    } catch {
      items = [];
    }
  }
  let photoUrls: string[] = [];
  if (Array.isArray(row?.photo_urls)) {
    photoUrls = row.photo_urls.filter((x: unknown) => typeof x === 'string' && x.trim().length > 0);
  }
  return {
    id: String(row?.id || ''),
    documentNumber: String(row?.document_number || ''),
    direction: row?.direction === 'inbound' ? 'inbound' : 'outbound',
    movementType: (row?.movement_type || (row?.direction === 'inbound' ? 'factory_in' : 'truck_dispatch')) as WarehouseMovementType,
    status: row?.status === 'voided' ? 'voided' : 'posted',
    movementDate: String(row?.movement_date || '').slice(0, 10) || getTodayYmdLocal(),
    warehouseId: normalizeWarehouseId(row?.warehouse_id),
    counterpartyName: row?.counterparty_name ? String(row.counterparty_name) : undefined,
    vehiclePlate: row?.vehicle_plate ? String(row.vehicle_plate) : undefined,
    driverName: row?.driver_name ? String(row.driver_name) : undefined,
    referenceCode: row?.reference_code ? String(row.reference_code) : undefined,
    sourceType: (row?.source_type || 'manual') as WarehouseMovementSourceType,
    sourceRefKey: row?.source_ref_key ? String(row.source_ref_key) : undefined,
    items,
    totalQty: Number(row?.total_qty) || items.reduce((s, it) => s + (Number(it.totalQty) || 0), 0),
    photoUrls,
    note: row?.note ? String(row.note) : undefined,
    createdBy: String(row?.created_by || ''),
    createdById: row?.created_by_id ? String(row.created_by_id) : undefined,
    createdAt: String(row?.created_at || new Date().toISOString()),
    updatedAt: row?.updated_at ? String(row.updated_at) : undefined,
    voidedBy: row?.voided_by ? String(row.voided_by) : undefined,
    voidedAt: row?.voided_at ? String(row.voided_at) : undefined,
    voidReason: row?.void_reason ? String(row.void_reason) : undefined,
  };
}

function isMissingTableError(error: any): boolean {
  const msg = String(error?.message || error?.details || '').toLowerCase();
  const code = String(error?.code || '');
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('does not exist') ||
    msg.includes('could not find the table') ||
    msg.includes('relation')
  );
}

export async function fetchWarehouseStockMovementsFromSupabase(options?: {
  includeAllHistory?: boolean;
  daysBack?: number;
}): Promise<{ movements: WarehouseStockMovement[]; tableMissing: boolean }> {
  const localFallback = loadLocalWarehouseMovements();
  if (!isSupabaseConfigured) {
    return { movements: localFallback, tableMissing: false };
  }
  const supabase = getSupabaseClient();
  if (!supabase) {
    return { movements: localFallback, tableMissing: false };
  }

  try {
    const includeAll = Boolean(options?.includeAllHistory);
    const daysBack = options?.daysBack ?? DEFAULT_INVENTORY_HISTORY_DAYS;
    const cutoffYmd = includeAll ? null : getCutoffYmdDaysAgo(daysBack);

    const collected: WarehouseStockMovement[] = [];
    const pageSize = 500;
    let offset = 0;

    while (offset < 5000) {
      let query = supabase
        .from('warehouse_stock_movements')
        .select(MOVEMENT_SELECT_COLUMNS)
        .order('movement_date', { ascending: false })
        .order('created_at', { ascending: false })
        .range(offset, offset + pageSize - 1);

      if (cutoffYmd) {
        query = query.gte('movement_date', cutoffYmd);
      }

      const { data, error } = await query;
      if (error) {
        if (isMissingTableError(error)) {
          return { movements: localFallback, tableMissing: true };
        }
        throw error;
      }

      const rows = Array.isArray(data) ? data : [];
      for (const r of rows) {
        collected.push(mapMovementRowFromDb(r));
      }
      if (rows.length < pageSize) break;
      offset += pageSize;
    }

    const merged = mergeWarehouseMovements(localFallback, collected);
    saveLocalWarehouseMovements(merged);
    return { movements: merged, tableMissing: false };
  } catch (err) {
    console.warn('[WarehouseInventory] Fetch movements fallback to local:', err);
    return { movements: localFallback, tableMissing: false };
  }
}

export async function upsertWarehouseStockMovementToSupabase(
  movement: WarehouseStockMovement
): Promise<{ synced: boolean; tableMissing: boolean }> {
  if (!isSupabaseConfigured) return { synced: false, tableMissing: false };
  const supabase = getSupabaseClient();
  if (!supabase) return { synced: false, tableMissing: false };

  try {
    const payload = {
      id: movement.id,
      document_number: movement.documentNumber,
      direction: movement.direction,
      movement_type: movement.movementType,
      status: movement.status,
      movement_date: movement.movementDate,
      warehouse_id: normalizeWarehouseId(movement.warehouseId),
      counterparty_name: movement.counterpartyName || null,
      vehicle_plate: movement.vehiclePlate || null,
      driver_name: movement.driverName || null,
      reference_code: movement.referenceCode || null,
      source_type: movement.sourceType,
      source_ref_key: movement.sourceRefKey || null,
      items_json: movement.items,
      total_qty: Number(movement.totalQty) || 0,
      photo_urls: sanitizePhotoUrlsForDb(movement.photoUrls),
      note: movement.note || null,
      created_by: movement.createdBy,
      created_by_id: movement.createdById || null,
      created_at: movement.createdAt,
      updated_at: movement.updatedAt || new Date().toISOString(),
      voided_by: movement.voidedBy || null,
      voided_at: movement.voidedAt || null,
      void_reason: movement.voidReason || null,
    };

    const { error } = await supabase
      .from('warehouse_stock_movements')
      .upsert(payload, { onConflict: 'id' });

    if (error) {
      if (isMissingTableError(error)) {
        return { synced: false, tableMissing: true };
      }
      console.warn('[WarehouseInventory] Upsert movement error:', error);
      return { synced: false, tableMissing: false };
    }
    return { synced: true, tableMissing: false };
  } catch (err) {
    console.warn('[WarehouseInventory] Upsert movement exception:', err);
    return { synced: false, tableMissing: false };
  }
}

export async function fetchWarehouseMinStockRulesFromSupabase(): Promise<{
  rules: WarehouseMinStockRule[];
  tableMissing: boolean;
}> {
  const localFallback = loadLocalWarehouseMinStockRules();
  if (!isSupabaseConfigured) {
    return { rules: localFallback, tableMissing: false };
  }
  const supabase = getSupabaseClient();
  if (!supabase) {
    return { rules: localFallback, tableMissing: false };
  }

  try {
    const { data, error } = await supabase
      .from('warehouse_min_stock_rules')
      .select(MIN_STOCK_SELECT_COLUMNS)
      .order('product_name', { ascending: true })
      .limit(2000);

    if (error) {
      if (isMissingTableError(error)) {
        return { rules: localFallback, tableMissing: true };
      }
      throw error;
    }

    const remote: WarehouseMinStockRule[] = (Array.isArray(data) ? data : []).map((row: any) => ({
      id: String(row.id || ''),
      warehouseId: normalizeWarehouseId(row.warehouse_id),
      productKey: String(row.product_key || ''),
      productName: String(row.product_name || ''),
      minQty: Math.max(0, Number(row.min_qty) || 0),
      reorderTargetQty:
        row.reorder_target_qty !== null && row.reorder_target_qty !== undefined
          ? Math.max(0, Number(row.reorder_target_qty) || 0)
          : undefined,
      updatedBy: String(row.updated_by || ''),
      updatedAt: String(row.updated_at || new Date().toISOString()),
    }));

    const merged = mergeMinStockRules(localFallback, remote);
    saveLocalWarehouseMinStockRules(merged);
    return { rules: merged, tableMissing: false };
  } catch (err) {
    console.warn('[WarehouseInventory] Fetch min stock rules fallback to local:', err);
    return { rules: localFallback, tableMissing: false };
  }
}

export async function upsertWarehouseMinStockRuleToSupabase(
  rule: WarehouseMinStockRule
): Promise<{ synced: boolean; tableMissing: boolean }> {
  if (!isSupabaseConfigured) return { synced: false, tableMissing: false };
  const supabase = getSupabaseClient();
  if (!supabase) return { synced: false, tableMissing: false };

  try {
    const { error } = await supabase.from('warehouse_min_stock_rules').upsert(
      {
        id: rule.id,
        warehouse_id: normalizeWarehouseId(rule.warehouseId),
        product_key: rule.productKey,
        product_name: rule.productName,
        min_qty: Math.max(0, Number(rule.minQty) || 0),
        reorder_target_qty:
          rule.reorderTargetQty !== undefined ? Math.max(0, Number(rule.reorderTargetQty) || 0) : null,
        updated_by: rule.updatedBy,
        updated_at: rule.updatedAt,
      },
      { onConflict: 'id' }
    );
    if (error) {
      if (isMissingTableError(error)) return { synced: false, tableMissing: true };
      return { synced: false, tableMissing: false };
    }
    return { synced: true, tableMissing: false };
  } catch {
    return { synced: false, tableMissing: false };
  }
}

export async function deleteWarehouseMinStockRuleFromSupabase(id: string): Promise<boolean> {
  if (!isSupabaseConfigured) return false;
  const supabase = getSupabaseClient();
  if (!supabase) return false;
  try {
    const { error } = await supabase.from('warehouse_min_stock_rules').delete().eq('id', id);
    return !error;
  } catch {
    return false;
  }
}

// ============================================================================
// Document Creation, Void & Min-Stock Mutations
// ============================================================================

export function generateMovementDocumentNumber(
  direction: WarehouseMovementDirection,
  movementDateYmd: string,
  existing: WarehouseStockMovement[]
): string {
  const prefix = direction === 'inbound' ? 'IN' : 'OUT';
  const compactDate = String(movementDateYmd || getTodayYmdLocal()).replace(/[^0-9]/g, '').slice(0, 8);
  const fullPrefix = `${prefix}-${compactDate}-`;
  let maxSeq = 0;
  for (const m of existing) {
    if (m.documentNumber.startsWith(fullPrefix)) {
      const seq = parseInt(m.documentNumber.slice(fullPrefix.length), 10);
      if (Number.isFinite(seq) && seq > maxSeq) maxSeq = seq;
    }
  }
  return `${fullPrefix}${String(maxSeq + 1).padStart(3, '0')}`;
}

export async function createWarehouseStockMovement(params: {
  direction: WarehouseMovementDirection;
  movementType: WarehouseMovementType;
  movementDate: string;
  warehouseId: string;
  counterpartyName?: string;
  vehiclePlate?: string;
  driverName?: string;
  referenceCode?: string;
  sourceType?: WarehouseMovementSourceType;
  sourceRefKey?: string;
  items: WarehouseStockMovementItem[];
  photoUrls?: string[];
  note?: string;
  currentUser: StaffUser;
  existingMovements: WarehouseStockMovement[];
}): Promise<{
  movement: WarehouseStockMovement;
  nextList: WarehouseStockMovement[];
  synced: boolean;
  tableMissing: boolean;
}> {
  const cleanItems = params.items
    .map((item) => {
      const perPallet = Math.max(1, Math.round(Number(item.perPallet) || 150));
      const pallets = Math.max(0, Math.round(Number(item.pallets) || 0));
      const looseQty = Math.max(0, Math.round(Number(item.looseQty) || 0));
      const totalQty =
        Math.max(0, Math.round(Number(item.totalQty) || 0)) || pallets * perPallet + looseQty;
      return {
        ...item,
        productName: String(item.productName || '').replace(/\s+/g, ' ').trim(),
        unit: resolveDefaultUnitForProduct(item.productName, item.unit),
        pallets,
        perPallet,
        looseQty,
        totalQty,
        lotNumber: item.lotNumber?.trim() || undefined,
        mfgDate: item.mfgDate?.trim() || undefined,
        expDate: item.expDate?.trim() || undefined,
        note: item.note?.trim() || undefined,
      };
    })
    .filter((item) => item.productName && item.totalQty > 0);

  if (cleanItems.length === 0) {
    throw new Error('กรุณาเพิ่มรายการสินค้าอย่างน้อย 1 รายการที่มีจำนวนมากกว่า 0');
  }

  const nowIso = new Date().toISOString();
  const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(params.movementDate)
    ? params.movementDate
    : getTodayYmdLocal();
  const safeWarehouseId = normalizeWarehouseId(params.warehouseId);
  const docNumber = generateMovementDocumentNumber(
    params.direction,
    safeDate,
    params.existingMovements
  );
  const totalQty = cleanItems.reduce((sum, it) => sum + it.totalQty, 0);

  const movement: WarehouseStockMovement = {
    id: `wm_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    documentNumber: docNumber,
    direction: params.direction,
    movementType: params.movementType,
    status: 'posted',
    movementDate: safeDate,
    warehouseId: safeWarehouseId,
    counterpartyName: params.counterpartyName?.trim() || undefined,
    vehiclePlate: params.vehiclePlate?.trim() || undefined,
    driverName: params.driverName?.trim() || undefined,
    referenceCode: params.referenceCode?.trim() || undefined,
    sourceType: params.sourceType || 'manual',
    sourceRefKey: params.sourceRefKey?.trim() || undefined,
    items: cleanItems,
    totalQty,
    photoUrls: Array.isArray(params.photoUrls) ? params.photoUrls.filter(Boolean) : [],
    note: params.note?.trim() || undefined,
    createdBy: params.currentUser.name || params.currentUser.email || 'Staff',
    createdById: params.currentUser.id,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const nextList = [movement, ...params.existingMovements];
  saveLocalWarehouseMovements(nextList);

  const { synced, tableMissing } = await upsertWarehouseStockMovementToSupabase(movement);

  const typeMeta = getMovementTypeMeta(movement.movementType);
  void logAuditEvent({
    actorOverride: params.currentUser,
    module: 'store',
    action: 'CREATE',
    entityType: movement.direction === 'inbound' ? 'WarehouseInbound' : 'WarehouseOutbound',
    entityId: movement.id,
    entityLabel: movement.documentNumber,
    summary: `${movement.direction === 'inbound' ? 'รับเข้าคลัง' : 'จ่ายออกคลัง'} (${typeMeta.shortLabel}) ${movement.documentNumber} รวม ${movement.totalQty.toLocaleString('th-TH')} หน่วย (${cleanItems.length} รายการ)`,
    source: movement.sourceType,
  });

  return { movement, nextList, synced, tableMissing };
}

export async function voidWarehouseStockMovement(params: {
  movementId: string;
  reason: string;
  currentUser: StaffUser;
  existingMovements: WarehouseStockMovement[];
}): Promise<{
  updated: WarehouseStockMovement;
  nextList: WarehouseStockMovement[];
  synced: boolean;
  tableMissing: boolean;
}> {
  const target = params.existingMovements.find((m) => m.id === params.movementId);
  if (!target) {
    throw new Error('ไม่พบเอกสารที่ต้องการยกเลิก');
  }
  const nowIso = new Date().toISOString();
  const updated: WarehouseStockMovement = {
    ...target,
    status: 'voided',
    voidedBy: params.currentUser.name || params.currentUser.email || 'Staff',
    voidedAt: nowIso,
    voidReason: params.reason.trim() || 'ยกเลิกเอกสารโดยผู้ดูแลคลัง',
    updatedAt: nowIso,
  };

  const nextList = params.existingMovements.map((m) => (m.id === updated.id ? updated : m));
  saveLocalWarehouseMovements(nextList);
  const { synced, tableMissing } = await upsertWarehouseStockMovementToSupabase(updated);

  void logAuditEvent({
    actorOverride: params.currentUser,
    module: 'store',
    action: 'STATUS_CHANGE',
    entityType: target.direction === 'inbound' ? 'WarehouseInbound' : 'WarehouseOutbound',
    entityId: updated.id,
    entityLabel: updated.documentNumber,
    summary: `ยกเลิกเอกสาร ${updated.documentNumber} เหตุผล: ${updated.voidReason}`,
  });

  return { updated, nextList, synced, tableMissing };
}

export async function saveWarehouseMinStockRule(params: {
  warehouseId: string;
  productName: string;
  minQty: number;
  reorderTargetQty?: number;
  currentUser: StaffUser;
  existingRules: WarehouseMinStockRule[];
}): Promise<{
  rule: WarehouseMinStockRule;
  nextRules: WarehouseMinStockRule[];
  synced: boolean;
  tableMissing: boolean;
}> {
  const wh = normalizeWarehouseId(params.warehouseId);
  const productKey = normalizeInventoryProductKey(params.productName);
  const id = `${wh}::${productKey}`;
  const nowIso = new Date().toISOString();

  const rule: WarehouseMinStockRule = {
    id,
    warehouseId: wh,
    productKey,
    productName: String(params.productName || '').replace(/\s+/g, ' ').trim(),
    minQty: Math.max(0, Math.round(Number(params.minQty) || 0)),
    reorderTargetQty:
      params.reorderTargetQty !== undefined && Number(params.reorderTargetQty) > 0
        ? Math.round(Number(params.reorderTargetQty))
        : undefined,
    updatedBy: params.currentUser.name || params.currentUser.email || 'Staff',
    updatedAt: nowIso,
  };

  const exists = params.existingRules.some((r) => r.id === id);
  const nextRules = exists
    ? params.existingRules.map((r) => (r.id === id ? rule : r))
    : [...params.existingRules, rule];
  saveLocalWarehouseMinStockRules(nextRules);

  const { synced, tableMissing } = await upsertWarehouseMinStockRuleToSupabase(rule);

  void logAuditEvent({
    actorOverride: params.currentUser,
    module: 'store',
    action: 'SETTING',
    entityType: 'WarehouseMinStockRule',
    entityId: rule.id,
    entityLabel: `${rule.productName} (${wh})`,
    summary: `ตั้งค่า Min Stock ${rule.productName} คลัง ${wh} ขั้นต่ำ ${rule.minQty.toLocaleString('th-TH')} หน่วย`,
  });

  return { rule, nextRules, synced, tableMissing };
}

export async function removeWarehouseMinStockRule(params: {
  ruleId: string;
  existingRules: WarehouseMinStockRule[];
}): Promise<WarehouseMinStockRule[]> {
  const nextRules = params.existingRules.filter((r) => r.id !== params.ruleId);
  saveLocalWarehouseMinStockRules(nextRules);
  await deleteWarehouseMinStockRuleFromSupabase(params.ruleId);
  return nextRules;
}

// ============================================================================
// Pending Confirmation Sync Queue Builder (Confirm-to-Post Queue)
// ============================================================================

function aggregateRawItemsToMovementItems(
  rawItems: Array<{
    productId?: string;
    sku?: string;
    productName: string;
    unit?: string;
    qty: number;
  }>
): WarehouseStockMovementItem[] {
  const map = new Map<
    string,
    { productId?: string; sku?: string; productName: string; unit: string; totalQty: number }
  >();
  for (const row of rawItems) {
    const cleanName = String(row.productName || '').replace(/\s+/g, ' ').trim();
    const qty = Math.max(0, Math.round(Number(row.qty) || 0));
    if (!cleanName || qty <= 0) continue;
    const key = normalizeInventoryProductKey(cleanName);
    const existing = map.get(key);
    if (existing) {
      existing.totalQty += qty;
      if (!existing.sku && row.sku) existing.sku = row.sku;
      if (!existing.productId && row.productId) existing.productId = row.productId;
    } else {
      map.set(key, {
        productId: row.productId,
        sku: row.sku,
        productName: cleanName,
        unit: resolveDefaultUnitForProduct(cleanName, row.unit),
        totalQty: qty,
      });
    }
  }

  return Array.from(map.values()).map((entry) => {
    const perPallet = getDefaultPerPalletForProduct(entry.productName, entry.sku);
    const { pallets, looseQty } = decomposeQtyToPallets(entry.totalQty, perPallet);
    return {
      productId: entry.productId,
      sku: entry.sku,
      productName: entry.productName,
      unit: entry.unit,
      pallets,
      perPallet,
      looseQty,
      totalQty: entry.totalQty,
    };
  });
}

export function buildWarehousePendingSyncQueue(params: {
  activeWarehouseScope: string;
  movements: WarehouseStockMovement[];
  orders: Order[];
  deliveryPlanRows: OnlineOrderRawRow[];
  counterSales: WarehouseSaleRecord[];
  transfers: StockTransferRecord[];
  warehouses: WarehouseRecord[];
  daysBack?: number;
}): WarehousePendingSyncItem[] {
  const cutoffYmd = getCutoffYmdDaysAgo(params.daysBack ?? DEFAULT_INVENTORY_HISTORY_DAYS);
  const postedSourceKeys = new Set<string>();
  for (const m of params.movements) {
    if (m.status === 'posted' && m.sourceRefKey) {
      postedSourceKeys.add(m.sourceRefKey.trim());
    }
  }

  const queue: WarehousePendingSyncItem[] = [];

  // 1. Delivery Plans (Online + Sales Delivery Plans grouped by Date + Assigned Driver/Route)
  const planGroups = new Map<
    string,
    {
      date: string;
      warehouseId: string;
      driverOrRoute: string;
      planKind: string;
      orderNumbers: Set<string>;
      rawItems: Array<{ sku?: string; productName: string; qty: number }>;
    }
  >();

  for (const row of params.deliveryPlanRows || []) {
    const planDate = String(row.planDate || '').slice(0, 10);
    if (!planDate || planDate < cutoffYmd) continue;
    if (row.deliveryStatus === 'cancelled') continue;
    const assignedDriver = String(row.assignedDriver || '').trim();
    const assignedRoute = String(row.assignedRoute || '').trim();
    if (!assignedDriver && !assignedRoute) continue;

    const wh = normalizeWarehouseId((row as any).warehouseId || DEFAULT_WAREHOUSE_ID);
    if (!matchesWarehouseScope(wh, params.activeWarehouseScope)) continue;

    const driverOrRoute = assignedDriver || assignedRoute;
    const isSalesPlan = String(row.sourceSheetTab || '').toLowerCase().includes('sales');
    const planKind = isSalesPlan ? 'แผนจัดส่งงานเซลล์' : 'แผนจัดส่งออนไลน์';
    const groupKey = `PLAN::${planDate}::${wh}::${driverOrRoute.toUpperCase()}`;

    if (postedSourceKeys.has(groupKey)) continue;

    let grp = planGroups.get(groupKey);
    if (!grp) {
      grp = {
        date: planDate,
        warehouseId: wh,
        driverOrRoute,
        planKind,
        orderNumbers: new Set(),
        rawItems: [],
      };
      planGroups.set(groupKey, grp);
    }
    if (row.orderNumber) grp.orderNumbers.add(row.orderNumber);
    grp.rawItems.push({
      sku: row.sku,
      productName: row.productName || row.sku || 'สินค้าจัดส่ง',
      qty: Number(row.quantity) || 1,
    });
  }

  for (const [sourceRefKey, grp] of planGroups.entries()) {
    const items = aggregateRawItemsToMovementItems(grp.rawItems);
    const totalQty = items.reduce((s, it) => s + it.totalQty, 0);
    if (totalQty <= 0) continue;
    queue.push({
      id: `q_${sourceRefKey}`,
      sourceType: 'delivery_plan',
      sourceRefKey,
      direction: 'outbound',
      suggestedMovementType: 'truck_dispatch',
      date: grp.date,
      warehouseId: grp.warehouseId,
      title: `${grp.planKind} · ${grp.driverOrRoute}`,
      subtitle: `${grp.orderNumbers.size.toLocaleString('th-TH')} ออเดอร์ · ${items.length} รายการสินค้า`,
      counterpartyName: `${grp.planKind} (${grp.driverOrRoute})`,
      vehiclePlate: grp.driverOrRoute,
      driverName: grp.driverOrRoute,
      referenceCode: `PLAN-${grp.date}-${grp.driverOrRoute.slice(0, 18)}`,
      items,
      totalQty,
      sourceCount: grp.orderNumbers.size,
    });
  }

  // 2. Sales Orders (Confirmed / Shipping / Delivered orders not yet posted to Outbound)
  for (const order of params.orders || []) {
    if (!order || order.status === 'cancelled' || order.status === 'pending') continue;
    const orderDate = String(
      order.deliveryPlanDate || order.requestedDeliveryDate || order.createdAt || ''
    ).slice(0, 10);
    if (!orderDate || orderDate < cutoffYmd) continue;
    const wh = normalizeWarehouseId(order.warehouseId);
    if (!matchesWarehouseScope(wh, params.activeWarehouseScope)) continue;

    const orderRef = String(order.orderNumber || order.id || '').trim();
    if (!orderRef) continue;
    const sourceRefKey = `ORDER::${orderRef.toUpperCase()}`;
    if (postedSourceKeys.has(sourceRefKey)) continue;

    const items = aggregateRawItemsToMovementItems([
      ...(order.items || []).map((it) => ({
        productId: it.productId,
        productName: it.name,
        unit: it.unit,
        qty: Number(it.quantity) || 0,
      })),
      ...(order.freebies || []).map((fb) => ({
        productId: fb.productId,
        productName: fb.name,
        unit: fb.unit,
        qty: Number(fb.quantity) || 0,
      })),
    ]);
    const totalQty = items.reduce((s, it) => s + it.totalQty, 0);
    if (totalQty <= 0) continue;

    queue.push({
      id: `q_${sourceRefKey}`,
      sourceType: 'sales_order',
      sourceRefKey,
      direction: 'outbound',
      suggestedMovementType: 'sales_order_out',
      date: orderDate,
      warehouseId: wh,
      title: `ออเดอร์ ${orderRef} · ${order.customerName || 'ลูกค้า'}`,
      subtitle: `เซลล์ ${order.salespersonName || '-'} · ${items.length} รายการสินค้า`,
      counterpartyName: order.customerName || 'ลูกค้า',
      vehiclePlate: order.deliveryVehicle || undefined,
      driverName: order.deliveryDriverName || undefined,
      referenceCode: orderRef,
      items,
      totalQty,
      sourceCount: 1,
    });
  }

  // 3. Warehouse Counter Sales (Grouped per day × warehouse for 1-click daily POS stock deduction)
  const posGroups = new Map<
    string,
    {
      date: string;
      warehouseId: string;
      billCount: number;
      billNumbers: string[];
      rawItems: Array<{ productId?: string; sku?: string; productName: string; unit?: string; qty: number }>;
    }
  >();

  for (const bill of params.counterSales || []) {
    if (!bill) continue;
    const saleDate = String(bill.saleDate || '').slice(0, 10);
    if (!saleDate || saleDate < cutoffYmd) continue;
    const wh = normalizeWarehouseId(bill.warehouseId);
    if (!matchesWarehouseScope(wh, params.activeWarehouseScope)) continue;

    const sourceRefKey = `POS::${saleDate}::${wh}`;
    if (postedSourceKeys.has(sourceRefKey)) continue;

    let grp = posGroups.get(sourceRefKey);
    if (!grp) {
      grp = { date: saleDate, warehouseId: wh, billCount: 0, billNumbers: [], rawItems: [] };
      posGroups.set(sourceRefKey, grp);
    }
    grp.billCount += 1;
    if (bill.billNumber) grp.billNumbers.push(bill.billNumber);
    for (const it of bill.items || []) {
      grp.rawItems.push({
        productId: it.productId,
        sku: it.sku,
        productName: it.productName,
        unit: it.unit,
        qty: Number(it.quantity) || 0,
      });
    }
  }

  for (const [sourceRefKey, grp] of posGroups.entries()) {
    const items = aggregateRawItemsToMovementItems(grp.rawItems);
    const totalQty = items.reduce((s, it) => s + it.totalQty, 0);
    if (totalQty <= 0) continue;
    queue.push({
      id: `q_${sourceRefKey}`,
      sourceType: 'counter_sale',
      sourceRefKey,
      direction: 'outbound',
      suggestedMovementType: 'counter_sale_out',
      date: grp.date,
      warehouseId: grp.warehouseId,
      title: `สรุปขายหน้าโกดัง วันที่ ${grp.date}`,
      subtitle: `${grp.billCount.toLocaleString('th-TH')} บิล · ${items.length} รายการสินค้า`,
      counterpartyName: `ขายหน้าโกดัง (${grp.billCount} บิล)`,
      referenceCode:
        grp.billNumbers.length <= 2
          ? grp.billNumbers.join(', ')
          : `${grp.billNumbers[0]} .. ${grp.billNumbers[grp.billNumbers.length - 1]}`,
      items,
      totalQty,
      sourceCount: grp.billCount,
    });
  }

  // 4. Inter-Warehouse Stock Transfers (Outbound from source WH + Inbound to destination WH)
  for (const trf of params.transfers || []) {
    if (!trf || trf.status === 'cancelled') continue;
    const trfDate = String(trf.transferDate || '').slice(0, 10);
    if (!trfDate || trfDate < cutoffYmd) continue;

    const fromWh = normalizeWarehouseId(trf.fromWarehouseId);
    const toWh = normalizeWarehouseId(trf.toWarehouseId);
    const fromLabel = getWarehouseById(params.warehouses, fromWh)?.name || fromWh;
    const toLabel = getWarehouseById(params.warehouses, toWh)?.name || toWh;

    // 4a. Outbound leg for source warehouse
    const outKey = `TRF::${trf.id}::OUT`;
    if (matchesWarehouseScope(fromWh, params.activeWarehouseScope) && !postedSourceKeys.has(outKey)) {
      const outItems = aggregateRawItemsToMovementItems(
        (trf.items || []).map((it) => ({
          productId: it.productId,
          sku: it.sku,
          productName: it.productName,
          unit: it.unit,
          qty: Number(it.sentQty) || 0,
        }))
      );
      const totalQty = outItems.reduce((s, it) => s + it.totalQty, 0);
      if (totalQty > 0) {
        queue.push({
          id: `q_${outKey}`,
          sourceType: 'stock_transfer',
          sourceRefKey: outKey,
          direction: 'outbound',
          suggestedMovementType: 'transfer_out',
          date: trfDate,
          warehouseId: fromWh,
          title: `โอนออก ${trf.transferNumber} → ${toLabel}`,
          subtitle: `ส่งออกโดย ${trf.createdByName || '-'} · ${outItems.length} รายการสินค้า`,
          counterpartyName: `โอนไปยัง ${toLabel}`,
          vehiclePlate: trf.vehiclePlate,
          driverName: trf.driverName,
          referenceCode: trf.transferNumber,
          items: outItems,
          totalQty,
          sourceCount: 1,
        });
      }
    }

    // 4b. Inbound leg for destination warehouse (once received/completed)
    const inKey = `TRF::${trf.id}::IN`;
    if (
      trf.status === 'completed' &&
      matchesWarehouseScope(toWh, params.activeWarehouseScope) &&
      !postedSourceKeys.has(inKey)
    ) {
      const inItems = aggregateRawItemsToMovementItems(
        (trf.items || []).map((it) => ({
          productId: it.productId,
          sku: it.sku,
          productName: it.productName,
          unit: it.unit,
          qty: Number(it.receivedQty ?? it.sentQty) || 0,
        }))
      );
      const totalQty = inItems.reduce((s, it) => s + it.totalQty, 0);
      if (totalQty > 0) {
        queue.push({
          id: `q_${inKey}`,
          sourceType: 'stock_transfer',
          sourceRefKey: inKey,
          direction: 'inbound',
          suggestedMovementType: 'transfer_in',
          date: String(trf.receivedAt || trf.transferDate).slice(0, 10),
          warehouseId: toWh,
          title: `รับโอนเข้า ${trf.transferNumber} ← ${fromLabel}`,
          subtitle: `ตรวจรับโดย ${trf.receivedByName || '-'} · ${inItems.length} รายการสินค้า`,
          counterpartyName: `รับโอนจาก ${fromLabel}`,
          vehiclePlate: trf.vehiclePlate,
          driverName: trf.driverName,
          referenceCode: trf.transferNumber,
          items: inItems,
          totalQty,
          sourceCount: 1,
        });
      }
    }
  }

  return queue.sort((a, b) => b.date.localeCompare(a.date) || b.totalQty - a.totalQty);
}

// ============================================================================
// Stock Balance & Daily Count Reconciliation Engine
// ============================================================================

export function computeWarehouseStockBalances(params: {
  activeWarehouseScope: string;
  products: Product[];
  movements: WarehouseStockMovement[];
  dailyStockCounts: DailyStockCountRecord[];
  minStockRules: WarehouseMinStockRule[];
}): WarehouseStockBalanceRow[] {
  const isAllScope =
    !params.activeWarehouseScope || params.activeWarehouseScope === ALL_WAREHOUSES_SCOPE;
  const targetWarehouseId = isAllScope
    ? ALL_WAREHOUSES_SCOPE
    : normalizeWarehouseId(params.activeWarehouseScope);

  interface Bucket {
    productKey: string;
    productId?: string;
    sku?: string;
    productName: string;
    category?: string;
    unit: string;
    inboundQty: number;
    outboundQty: number;
    lastMovementAt: string | null;
    lots: Set<string>;
  }

  const buckets = new Map<string, Bucket>();

  // 1. Seed active catalog products (deduplicated by normalized name)
  for (const p of params.products || []) {
    if (!p) continue;
    const cleanName = String(p.name || '').replace(/\s+/g, ' ').trim();
    if (!cleanName) continue;
    const key = normalizeInventoryProductKey(cleanName);
    if (!buckets.has(key)) {
      buckets.set(key, {
        productKey: key,
        productId: p.id,
        sku: p.sku,
        productName: cleanName,
        category: p.category,
        unit: resolveDefaultUnitForProduct(cleanName, p.unit),
        inboundQty: 0,
        outboundQty: 0,
        lastMovementAt: null,
        lots: new Set(),
      });
    }
  }

  // 2. Fold posted movements within active warehouse scope
  for (const mov of params.movements || []) {
    if (!mov || mov.status !== 'posted') continue;
    if (!matchesWarehouseScope(mov.warehouseId, params.activeWarehouseScope)) continue;

    for (const item of mov.items || []) {
      const cleanName = String(item.productName || '').replace(/\s+/g, ' ').trim();
      const qty = Math.max(0, Number(item.totalQty) || 0);
      if (!cleanName || qty <= 0) continue;
      const key = normalizeInventoryProductKey(cleanName);
      let b = buckets.get(key);
      if (!b) {
        b = {
          productKey: key,
          productId: item.productId,
          sku: item.sku,
          productName: cleanName,
          unit: resolveDefaultUnitForProduct(cleanName, item.unit),
          inboundQty: 0,
          outboundQty: 0,
          lastMovementAt: null,
          lots: new Set(),
        };
        buckets.set(key, b);
      }
      if (mov.direction === 'inbound') {
        b.inboundQty += qty;
      } else {
        b.outboundQty += qty;
      }
      if (!b.lastMovementAt || mov.createdAt > b.lastMovementAt) {
        b.lastMovementAt = mov.createdAt;
      }
      if (item.lotNumber) {
        b.lots.add(item.lotNumber);
      }
    }
  }

  // 3. Latest Daily Stock Count per product (if ALL scope, sum latest count per warehouse!)
  const latestCountPerWhProduct = new Map<
    string,
    { date: string; updatedAt: string; qty: number; productKey: string; productName: string; unit: string }
  >();

  for (const rec of params.dailyStockCounts || []) {
    if (!rec) continue;
    const wh = normalizeWarehouseId(rec.warehouseId);
    if (!matchesWarehouseScope(wh, params.activeWarehouseScope)) continue;
    const key = normalizeInventoryProductKey(rec.productName);
    if (!key) continue;
    const composite = `${wh}::${key}`;
    const existing = latestCountPerWhProduct.get(composite);
    const recStamp = `${rec.countDate || ''}T${rec.countedAt || ''}`;
    const existingStamp = existing ? `${existing.date}T${existing.updatedAt}` : '';
    if (!existing || recStamp >= existingStamp) {
      latestCountPerWhProduct.set(composite, {
        date: rec.countDate,
        updatedAt: rec.countedAt || '',
        qty: Number(rec.countedQty) || 0,
        productKey: key,
        productName: rec.productName,
        unit: rec.unit || 'แพค',
      });
    }
  }

  const dailyCountByProduct = new Map<string, { qty: number; latestDate: string }>();
  for (const entry of latestCountPerWhProduct.values()) {
    if (!buckets.has(entry.productKey)) {
      buckets.set(entry.productKey, {
        productKey: entry.productKey,
        productName: entry.productName,
        unit: resolveDefaultUnitForProduct(entry.productName, entry.unit),
        inboundQty: 0,
        outboundQty: 0,
        lastMovementAt: null,
        lots: new Set(),
      });
    }
    const prev = dailyCountByProduct.get(entry.productKey);
    if (!prev) {
      dailyCountByProduct.set(entry.productKey, { qty: entry.qty, latestDate: entry.date });
    } else {
      dailyCountByProduct.set(entry.productKey, {
        qty: prev.qty + entry.qty,
        latestDate: entry.date > prev.latestDate ? entry.date : prev.latestDate,
      });
    }
  }

  // 4. Min stock rules per product (sum thresholds across warehouses when in ALL scope)
  const minRuleByProduct = new Map<string, { minQty: number; reorderTargetQty: number }>();
  for (const rule of params.minStockRules || []) {
    if (!matchesWarehouseScope(rule.warehouseId, params.activeWarehouseScope)) continue;
    const prev = minRuleByProduct.get(rule.productKey);
    if (!prev) {
      minRuleByProduct.set(rule.productKey, {
        minQty: rule.minQty,
        reorderTargetQty: rule.reorderTargetQty || 0,
      });
    } else {
      minRuleByProduct.set(rule.productKey, {
        minQty: prev.minQty + rule.minQty,
        reorderTargetQty: prev.reorderTargetQty + (rule.reorderTargetQty || 0),
      });
    }
  }

  // 5. Assemble rows
  const rows: WarehouseStockBalanceRow[] = [];
  for (const b of buckets.values()) {
    const systemBalance = b.inboundQty - b.outboundQty;
    const countInfo = dailyCountByProduct.get(b.productKey);
    const latestDailyCountQty = countInfo ? countInfo.qty : null;
    const latestDailyCountDate = countInfo ? countInfo.latestDate : null;
    const varianceVsDailyCount =
      latestDailyCountQty !== null ? latestDailyCountQty - systemBalance : null;
    const rule = minRuleByProduct.get(b.productKey);
    const minStockQty = rule ? rule.minQty : null;
    const reorderTargetQty = rule && rule.reorderTargetQty > 0 ? rule.reorderTargetQty : null;
    const isBelowMinStock = minStockQty !== null && minStockQty > 0 && systemBalance < minStockQty;
    const shortageToMin = isBelowMinStock && minStockQty !== null ? minStockQty - systemBalance : 0;

    rows.push({
      productKey: b.productKey,
      productId: b.productId,
      sku: b.sku,
      productName: b.productName,
      category: b.category,
      unit: b.unit,
      warehouseId: targetWarehouseId,
      inboundQty: b.inboundQty,
      outboundQty: b.outboundQty,
      systemBalance,
      latestDailyCountQty,
      latestDailyCountDate,
      varianceVsDailyCount,
      minStockQty,
      reorderTargetQty,
      isBelowMinStock,
      shortageToMin,
      lastMovementAt: b.lastMovementAt,
      activeLots: Array.from(b.lots).slice(0, 6),
    });
  }

  return rows.sort((a, b) => {
    if (a.isBelowMinStock !== b.isBelowMinStock) return a.isBelowMinStock ? -1 : 1;
    const activityA = a.inboundQty + a.outboundQty > 0 ? 1 : 0;
    const activityB = b.inboundQty + b.outboundQty > 0 ? 1 : 0;
    if (activityA !== activityB) return activityB - activityA;
    return a.productName.localeCompare(b.productName, 'th');
  });
}

// ============================================================================
// Stock Card Engine (Chronological Running Balance)
// ============================================================================

export function buildWarehouseStockCard(params: {
  activeWarehouseScope: string;
  movements: WarehouseStockMovement[];
  productKey?: string; // If omitted, returns all products ordered chronologically
}): WarehouseStockCardEntry[] {
  const targetKey = params.productKey ? normalizeInventoryProductKey(params.productKey) : '';

  const filteredMovements = (params.movements || [])
    .filter(
      (m) =>
        m &&
        m.status === 'posted' &&
        matchesWarehouseScope(m.warehouseId, params.activeWarehouseScope)
    )
    .sort((a, b) => {
      const dCmp = a.movementDate.localeCompare(b.movementDate);
      if (dCmp !== 0) return dCmp;
      return a.createdAt.localeCompare(b.createdAt);
    });

  const runningByProduct = new Map<string, number>();
  const entries: WarehouseStockCardEntry[] = [];

  for (const mov of filteredMovements) {
    for (let idx = 0; idx < (mov.items || []).length; idx++) {
      const item = mov.items[idx];
      const pKey = normalizeInventoryProductKey(item.productName);
      if (targetKey && pKey !== targetKey) continue;

      const qty = Math.max(0, Number(item.totalQty) || 0);
      if (qty <= 0) continue;

      const inQty = mov.direction === 'inbound' ? qty : 0;
      const outQty = mov.direction === 'outbound' ? qty : 0;
      const prevBal = runningByProduct.get(pKey) || 0;
      const nextBal = prevBal + inQty - outQty;
      runningByProduct.set(pKey, nextBal);

      entries.push({
        entryId: `${mov.id}_${idx}`,
        movementId: mov.id,
        documentNumber: mov.documentNumber,
        movementDate: mov.movementDate,
        createdAt: mov.createdAt,
        warehouseId: mov.warehouseId,
        direction: mov.direction,
        movementType: mov.movementType,
        counterpartyName: mov.counterpartyName,
        vehiclePlate: mov.vehiclePlate,
        referenceCode: mov.referenceCode,
        productName: item.productName,
        unit: item.unit || 'แพค',
        pallets: item.pallets || 0,
        perPallet: item.perPallet || 150,
        looseQty: item.looseQty || 0,
        inQty,
        outQty,
        runningBalance: nextBal,
        lotNumber: item.lotNumber,
        mfgDate: item.mfgDate,
        expDate: item.expDate,
        note: item.note || mov.note,
        createdBy: mov.createdBy,
      });
    }
  }

  return entries.reverse();
}

// ============================================================================
// Print Slip Generator (A4 GRN Inbound / GI Outbound Voucher)
// ============================================================================

export function buildInventoryVoucherPrintHtml(
  movement: WarehouseStockMovement,
  warehouses: WarehouseRecord[]
): string {
  const wh = getWarehouseById(warehouses, movement.warehouseId);
  const whLabel = wh ? `${wh.name} (${wh.code})` : movement.warehouseId;
  const isInbound = movement.direction === 'inbound';
  const docTitle = isInbound ? 'ใบรับสินค้าเข้าคลัง (Goods Receipt Note — GRN)' : 'ใบเบิกจ่ายสินค้าออกคลัง (Goods Issue — GI)';
  const typeMeta = getMovementTypeMeta(movement.movementType);
  const statusBanner =
    movement.status === 'voided'
      ? `<div style="margin-bottom:12px;padding:8px 12px;border:1.5px solid #be123c;background:#fff1f2;color:#be123c;font-weight:700;border-radius:6px;">เอกสารฉบับนี้ถูกยกเลิก (VOIDED) โดย ${escapeHtmlForPrint(movement.voidedBy || '-')} · เหตุผล: ${escapeHtmlForPrint(movement.voidReason || '-')}</div>`
      : '';

  const rowsHtml = movement.items
    .map((item, idx) => {
      const breakdown =
        item.pallets > 0
          ? `${item.pallets} พาเลท × ${item.perPallet}${item.looseQty > 0 ? ` + ${item.looseQty}` : ''}`
          : item.looseQty > 0
          ? `เศษ ${item.looseQty}`
          : '-';
      const lotParts = [
        item.lotNumber ? `Lot: ${item.lotNumber}` : '',
        item.mfgDate ? `MFG: ${item.mfgDate}` : '',
        item.expDate ? `EXP: ${item.expDate}` : '',
      ]
        .filter(Boolean)
        .join(' · ');

      return `
        <tr>
          <td style="text-align:center;">${idx + 1}</td>
          <td>
            <div style="font-weight:600;color:#0f2747;">${escapeHtmlForPrint(item.productName)}</div>
            ${item.sku ? `<div style="font-size:11px;color:#64748b;">SKU: ${escapeHtmlForPrint(item.sku)}</div>` : ''}
            ${lotParts ? `<div style="font-size:11px;color:#1d5297;margin-top:2px;">${escapeHtmlForPrint(lotParts)}</div>` : ''}
          </td>
          <td style="text-align:center;font-family:monospace;">${escapeHtmlForPrint(breakdown)}</td>
          <td style="text-align:right;font-weight:700;font-family:monospace;font-size:13px;">${item.totalQty.toLocaleString('th-TH')}</td>
          <td style="text-align:center;">${escapeHtmlForPrint(item.unit || 'แพค')}</td>
          <td>${escapeHtmlForPrint(item.note || '-')}</td>
        </tr>
      `;
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="th">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtmlForPrint(movement.documentNumber)} - ${escapeHtmlForPrint(docTitle)}</title>
  <style>
    @page { size: A4 portrait; margin: 14mm; }
    * { box-sizing: border-box; }
    body { font-family: 'Prompt', 'Sarabun', -apple-system, sans-serif; color: #0f2747; margin: 0; padding: 16px; font-size: 12.5px; line-height: 1.45; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #12376A; padding-bottom: 12px; margin-bottom: 14px; }
    .title { font-size: 17px; font-weight: 700; color: #12376A; margin: 0; }
    .subtitle { font-size: 12px; color: #475569; margin-top: 3px; }
    .doc-box { text-align: right; }
    .doc-num { font-family: monospace; font-size: 16px; font-weight: 700; color: #12376A; }
    .meta-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px 18px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 14px; margin-bottom: 14px; }
    .meta-row { display: flex; gap: 6px; }
    .meta-label { color: #64748b; min-width: 105px; flex-shrink: 0; }
    .meta-val { font-weight: 600; color: #0f2747; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 14px; }
    th { background: #12376A; color: #fff; padding: 8px 8px; font-weight: 600; font-size: 12px; border: 1px solid #12376A; }
    td { padding: 7px 8px; border: 1px solid #cbd5e1; vertical-align: top; }
    tfoot td { background: #f1f5f9; font-weight: 700; }
    .note-box { border: 1px solid #e2e8f0; border-radius: 6px; padding: 8px 12px; margin-bottom: 24px; min-height: 44px; }
    .sig-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 18px; margin-top: 30px; }
    .sig-box { text-align: center; }
    .sig-line { border-bottom: 1px solid #475569; height: 34px; margin-bottom: 6px; }
    .sig-label { font-weight: 600; font-size: 12px; }
    .sig-date { font-size: 11px; color: #64748b; margin-top: 2px; }
    .print-btn { position: fixed; top: 12px; right: 12px; padding: 8px 16px; background: #1D5297; color: #fff; border: none; border-radius: 8px; font-weight: 600; cursor: pointer; }
    @media print { .print-btn { display: none; } body { padding: 0; } }
  </style>
</head>
<body>
  <button class="print-btn" onclick="window.print()">พิมพ์เอกสาร</button>
  ${statusBanner}
  <div class="header">
    <div>
      <h1 class="title">${escapeHtmlForPrint(docTitle)}</h1>
      <div class="subtitle">TOTAL Solution Warehouse Operations · ประเภท: ${escapeHtmlForPrint(typeMeta.label)}</div>
    </div>
    <div class="doc-box">
      <div class="doc-num">${escapeHtmlForPrint(movement.documentNumber)}</div>
      <div class="subtitle">วันที่เอกสาร: ${escapeHtmlForPrint(movement.movementDate)}</div>
    </div>
  </div>

  <div class="meta-grid">
    <div class="meta-row"><span class="meta-label">คลังสินค้า:</span><span class="meta-val">${escapeHtmlForPrint(whLabel)}</span></div>
    <div class="meta-row"><span class="meta-label">แหล่งที่มาข้อมูล:</span><span class="meta-val">${escapeHtmlForPrint(getSourceTypeLabel(movement.sourceType))}</span></div>
    <div class="meta-row"><span class="meta-label">${isInbound ? 'ผู้ส่ง / แหล่งรับ:' : 'ปลายทาง / สายรถ:'}</span><span class="meta-val">${escapeHtmlForPrint(movement.counterpartyName || '-')}</span></div>
    <div class="meta-row"><span class="meta-label">เลขที่อ้างอิง:</span><span class="meta-val">${escapeHtmlForPrint(movement.referenceCode || '-')}</span></div>
    <div class="meta-row"><span class="meta-label">ทะเบียนรถ / คนขับ:</span><span class="meta-val">${escapeHtmlForPrint([movement.vehiclePlate, movement.driverName].filter(Boolean).join(' · ') || '-')}</span></div>
    <div class="meta-row"><span class="meta-label">ผู้บันทึกเอกสาร:</span><span class="meta-val">${escapeHtmlForPrint(movement.createdBy)}</span></div>
  </div>

  <table>
    <thead>
      <tr>
        <th style="width:38px;">#</th>
        <th style="text-align:left;">รายการสินค้า / ล็อต</th>
        <th style="width:155px;">คำนวณพาเลท + เศษ</th>
        <th style="width:90px;text-align:right;">จำนวนรวม</th>
        <th style="width:55px;">หน่วย</th>
        <th style="width:130px;text-align:left;">หมายเหตุ</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
    </tbody>
    <tfoot>
      <tr>
        <td colspan="3" style="text-align:right;">รวมจำนวนทั้งหมด (${movement.items.length} รายการ)</td>
        <td style="text-align:right;font-family:monospace;font-size:14px;">${movement.totalQty.toLocaleString('th-TH')}</td>
        <td colspan="2">หน่วย</td>
      </tr>
    </tfoot>
  </table>

  <div class="note-box">
    <strong style="color:#475569;">หมายเหตุเอกสาร:</strong>
    <span>${escapeHtmlForPrint(movement.note || '-')}</span>
  </div>

  <div class="sig-grid">
    <div class="sig-box">
      <div class="sig-line"></div>
      <div class="sig-label">${isInbound ? 'ผู้ส่งสินค้า / พนักงานขับรถ' : 'ผู้รับสินค้า / พนักงานขับรถ'}</div>
      <div class="sig-date">วันที่ ____ / ____ / ________</div>
    </div>
    <div class="sig-box">
      <div class="sig-line"></div>
      <div class="sig-label">เจ้าหน้าที่คลังผู้ตรวจนับ</div>
      <div class="sig-date">(${escapeHtmlForPrint(movement.createdBy)})</div>
    </div>
    <div class="sig-box">
      <div class="sig-line"></div>
      <div class="sig-label">หัวหน้าคลัง / ผู้อนุมัติ</div>
      <div class="sig-date">วันที่ ____ / ____ / ________</div>
    </div>
  </div>
</body>
</html>`;
}

export function printInventoryVoucher(
  movement: WarehouseStockMovement,
  warehouses: WarehouseRecord[]
): void {
  const html = buildInventoryVoucherPrintHtml(movement, warehouses);
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const blobUrl = URL.createObjectURL(blob);
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.src = blobUrl;
  document.body.appendChild(iframe);
  iframe.onload = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      setTimeout(() => {
        URL.revokeObjectURL(blobUrl);
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      }, 60_000);
    }
  };
}

// ============================================================================
// Multi-Sheet Excel Export (.xlsx)
// ============================================================================

export function exportWarehouseInventoryToExcel(params: {
  warehouseLabel: string;
  balances: WarehouseStockBalanceRow[];
  movements: WarehouseStockMovement[];
  stockCard: WarehouseStockCardEntry[];
  warehouses: WarehouseRecord[];
}): void {
  const wb = XLSX.utils.book_new();

  // Sheet 1: Stock Balance & Reconciliation vs Daily Count
  const balanceSheetRows = params.balances.map((row, idx) => ({
    ลำดับ: idx + 1,
    สินค้า: row.productName,
    รหัสSKU: row.sku || '-',
    หน่วย: row.unit,
    รับเข้ารวม: row.inboundQty,
    จ่ายออกรวม: row.outboundQty,
    คงเหลือในระบบ: row.systemBalance,
    ยอดนับจริงล่าสุด: row.latestDailyCountQty ?? '',
    วันที่นับล่าสุด: row.latestDailyCountDate || '-',
    ส่วนต่าง_นับจริงลบระบบ: row.varianceVsDailyCount ?? '',
    เกณฑ์ขั้นต่ำ_MinStock: row.minStockQty ?? '',
    สถานะสต๊อค: row.isBelowMinStock
      ? `ต่ำกว่าเกณฑ์ (ขาด ${row.shortageToMin})`
      : row.minStockQty
      ? 'ปกติ'
      : 'ยังไม่ตั้งเกณฑ์',
    เลขล็อตล่าสุด: row.activeLots.join(', ') || '-',
  }));
  const wsBalance = XLSX.utils.json_to_sheet(
    balanceSheetRows.length > 0 ? balanceSheetRows : [{ ข้อมูล: 'ไม่มีรายการสต๊อค' }]
  );
  XLSX.utils.book_append_sheet(wb, wsBalance, 'สต๊อคคงเหลือและส่วนต่าง');

  // Sheet 2: Inbound Ledger
  const inboundRows = params.movements
    .filter((m) => m.direction === 'inbound')
    .flatMap((m) => {
      const whName = getWarehouseById(params.warehouses, m.warehouseId)?.name || m.warehouseId;
      const typeLabel = getMovementTypeMeta(m.movementType).shortLabel;
      return m.items.map((it) => ({
        เลขเอกสาร: m.documentNumber,
        วันที่: m.movementDate,
        คลังสินค้า: whName,
        ประเภทรับเข้า: typeLabel,
        สถานะ: m.status === 'posted' ? 'บันทึกแล้ว' : 'ยกเลิก',
        ผู้ส่ง_แหล่งที่มา: m.counterpartyName || '-',
        เลขอ้างอิง: m.referenceCode || '-',
        ทะเบียนรถ: m.vehiclePlate || '-',
        สินค้า: it.productName,
        พาเลท: it.pallets,
        แพคต่อพาเลท: it.perPallet,
        เศษ: it.looseQty,
        จำนวนรวม: it.totalQty,
        หน่วย: it.unit,
        เลขล็อต: it.lotNumber || '-',
        วันผลิต: it.mfgDate || '-',
        วันหมดอายุ: it.expDate || '-',
        ผู้บันทึก: m.createdBy,
        หมายเหตุ: it.note || m.note || '-',
      }));
    });
  const wsInbound = XLSX.utils.json_to_sheet(
    inboundRows.length > 0 ? inboundRows : [{ ข้อมูล: 'ไม่มีรายการรับเข้า' }]
  );
  XLSX.utils.book_append_sheet(wb, wsInbound, 'รายการรับเข้า_Inbound');

  // Sheet 3: Outbound Ledger
  const outboundRows = params.movements
    .filter((m) => m.direction === 'outbound')
    .flatMap((m) => {
      const whName = getWarehouseById(params.warehouses, m.warehouseId)?.name || m.warehouseId;
      const typeLabel = getMovementTypeMeta(m.movementType).shortLabel;
      return m.items.map((it) => ({
        เลขเอกสาร: m.documentNumber,
        วันที่: m.movementDate,
        คลังสินค้า: whName,
        ประเภทจ่ายออก: typeLabel,
        สถานะ: m.status === 'posted' ? 'บันทึกแล้ว' : 'ยกเลิก',
        ปลายทาง_สายรถ: m.counterpartyName || '-',
        เลขอ้างอิง: m.referenceCode || '-',
        ทะเบียนรถ: m.vehiclePlate || '-',
        สินค้า: it.productName,
        พาเลท: it.pallets,
        แพคต่อพาเลท: it.perPallet,
        เศษ: it.looseQty,
        จำนวนรวม: it.totalQty,
        หน่วย: it.unit,
        เลขล็อต: it.lotNumber || '-',
        ผู้บันทึก: m.createdBy,
        หมายเหตุ: it.note || m.note || '-',
      }));
    });
  const wsOutbound = XLSX.utils.json_to_sheet(
    outboundRows.length > 0 ? outboundRows : [{ ข้อมูล: 'ไม่มีรายการจ่ายออก' }]
  );
  XLSX.utils.book_append_sheet(wb, wsOutbound, 'รายการจ่ายออก_Outbound');

  // Sheet 4: Stock Card
  const cardRows = params.stockCard.map((entry) => ({
    วันที่: entry.movementDate,
    เลขเอกสาร: entry.documentNumber,
    คลังสินค้า: getWarehouseById(params.warehouses, entry.warehouseId)?.name || entry.warehouseId,
    สินค้า: entry.productName,
    ประเภท: getMovementTypeMeta(entry.movementType).shortLabel,
    คู่ค้า_สายรถ: entry.counterpartyName || '-',
    อ้างอิง: entry.referenceCode || '-',
    รับเข้า: entry.inQty || 0,
    จ่ายออก: entry.outQty || 0,
    คงเหลือสะสม: entry.runningBalance,
    หน่วย: entry.unit,
    เลขล็อต: entry.lotNumber || '-',
    ผู้บันทึก: entry.createdBy,
  }));
  const wsCard = XLSX.utils.json_to_sheet(
    cardRows.length > 0 ? cardRows : [{ ข้อมูล: 'ไม่มีความเคลื่อนไหว Stock Card' }]
  );
  XLSX.utils.book_append_sheet(wb, wsCard, 'Stock_Card');

  const safeWh = params.warehouseLabel.replace(/[^a-zA-Z0-9ก-๙_-]/g, '_').slice(0, 32);
  XLSX.writeFile(wb, `สต๊อค_Inbound_Outbound_${safeWh}_${getTodayYmdLocal()}.xlsx`);
}

// ============================================================================
// Supabase One-Click SQL Setup Script
// ============================================================================

export const WAREHOUSE_INVENTORY_SCHEMA_SQL = `-- ============================================================================
-- Warehouse Inbound / Outbound & Min-Stock Rules Schema (Supabase Core DB)
-- รันครั้งเดียวใน Supabase SQL Editor เพื่อเปิดใช้งานซิงค์ข้ามอุปกรณ์
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.warehouse_stock_movements (
  id TEXT PRIMARY KEY,
  document_number TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  movement_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'posted' CHECK (status IN ('posted', 'voided')),
  movement_date DATE NOT NULL,
  warehouse_id TEXT NOT NULL DEFAULT 'WH-MAIN',
  counterparty_name TEXT,
  vehicle_plate TEXT,
  driver_name TEXT,
  reference_code TEXT,
  source_type TEXT NOT NULL DEFAULT 'manual',
  source_ref_key TEXT,
  items_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  total_qty NUMERIC NOT NULL DEFAULT 0,
  photo_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
  note TEXT,
  created_by TEXT NOT NULL,
  created_by_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  voided_by TEXT,
  voided_at TIMESTAMPTZ,
  void_reason TEXT
);

CREATE INDEX IF NOT EXISTS idx_wh_movements_date_wh
  ON public.warehouse_stock_movements (movement_date DESC, warehouse_id);

CREATE INDEX IF NOT EXISTS idx_wh_movements_source_ref
  ON public.warehouse_stock_movements (source_ref_key)
  WHERE source_ref_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.warehouse_min_stock_rules (
  id TEXT PRIMARY KEY,
  warehouse_id TEXT NOT NULL DEFAULT 'WH-MAIN',
  product_key TEXT NOT NULL,
  product_name TEXT NOT NULL,
  min_qty NUMERIC NOT NULL DEFAULT 0,
  reorder_target_qty NUMERIC,
  updated_by TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wh_min_stock_wh
  ON public.warehouse_min_stock_rules (warehouse_id);

ALTER TABLE public.warehouse_stock_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.warehouse_min_stock_rules ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "wh_movements_all_access" ON public.warehouse_stock_movements;
CREATE POLICY "wh_movements_all_access"
  ON public.warehouse_stock_movements
  FOR ALL
  USING (true)
  WITH CHECK (char_length(trim(id)) >= 1);

DROP POLICY IF EXISTS "wh_min_stock_all_access" ON public.warehouse_min_stock_rules;
CREATE POLICY "wh_min_stock_all_access"
  ON public.warehouse_min_stock_rules
  FOR ALL
  USING (true)
  WITH CHECK (char_length(trim(id)) >= 1);
`;
