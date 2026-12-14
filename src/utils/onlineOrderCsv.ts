// Online order CSV & Excel parsing, SKU pack multiplier, Mon-Sat SLA, and Auto-Routing utilities
import {
  FleetVehicle,
  FreebieItem,
  MultiDropPaymentMode,
  Order,
  OrderDeliveryStop,
  OrderItem,
  Product,
  StaffUser,
} from '../types';
import { normalizeThaiPhone } from './phoneUtils';
import { CarryoverMeta, parseCarryoverMeta } from './carryoverUtils';
import { parseUrgentCancelMeta } from './urgentCancelUtils';
import {
  getThailandDateIso,
  getTodayThailandDateIso,
  parseDateRobust,
} from './dateUtils';

export const SALES_MOTOCYCLE_PLATFORM = 'Sales Motocycle';
export const SALES_PREORDER_PLATFORM = 'Sales Preorder';
export const SALES_MOTOCYCLE_ORDER_PREFIX = 'MC-';
export const SALES_DELIVERY_MIN_PAID_PACKS = 400;
export const SALES_TRUCK_SPLIT_THRESHOLD_PACKS = 550;
export const SALES_DELIVERY_ROUNDS = [
  'งานรอบที่ 1 (งานเช้า)',
  'งานรอบที่ 2 (งานบ่าย)',
  'งานรอบที่ 3 (รอบเสริม)',
  'งานรอบที่ 4 (รอบเสริม)',
] as const;
export type SalesDeliveryRoundName = (typeof SALES_DELIVERY_ROUNDS)[number];
export const SALES_NORMAL_ROUND_BUCKET = 'ตามรอบปกติ (รอระบุรอบ)' as const;
export type SalesStagingRoundBucket = SalesDeliveryRoundName | typeof SALES_NORMAL_ROUND_BUCKET;
export const SALES_STAGING_ROUND_BUCKETS: readonly SalesStagingRoundBucket[] = [
  ...SALES_DELIVERY_ROUNDS,
  SALES_NORMAL_ROUND_BUCKET,
];

export interface SalesPreferredTimeSlotInfo {
  bucket: SalesStagingRoundBucket;
  suggestedRound: SalesDeliveryRoundName | null;
  timeSlotLabel: string;
  kind: 'morning' | 'afternoon' | 'custom_morning' | 'custom_afternoon' | 'explicit_round' | 'normal';
}

export const MC_PULLED_TAG = '[ดึงเข้าแผนแล้ว]';
const MC_PULLED_TAG_REGEX = /\[ดึงเข้าแผนแล้ว\]/g;
export const MANUAL_PIGGYBACK_TAG = '[ย้ายไปงานพ่วง]';
const MANUAL_PIGGYBACK_TAG_REGEX = /\[ย้ายไปงานพ่วง\]/g;
export const MANUAL_SALES_PLAN_TAG = '[ย้ายเข้าแผนเซลล์]';
const MANUAL_SALES_PLAN_TAG_REGEX = /\[ย้ายเข้าแผนเซลล์\]/g;

export const SALES_SLOT_ID_SEPARATOR = '::';

export function buildSalesSlotTripId(roundName: SalesDeliveryRoundName, vehicleId: string): string {
  return `${roundName}${SALES_SLOT_ID_SEPARATOR}${vehicleId}`;
}

export function parseSalesSlotTripId(tripId?: string | null): {
  roundName: SalesDeliveryRoundName | null;
  vehicleId: string;
  isOverflow: boolean;
} {
  const raw = String(tripId || '').trim();
  if (!raw) return { roundName: null, vehicleId: '', isOverflow: false };
  const sepIdx = raw.indexOf(SALES_SLOT_ID_SEPARATOR);
  if (sepIdx >= 0) {
    const left = raw.slice(0, sepIdx).trim();
    const right = raw.slice(sepIdx + SALES_SLOT_ID_SEPARATOR.length).trim();
    const roundName = resolveSalesDeliveryRound(left);
    const isOverflow = right.startsWith('overflow-');
    return {
      roundName,
      vehicleId: isOverflow ? '' : right,
      isOverflow,
    };
  }
  return {
    roundName: resolveSalesDeliveryRound(raw),
    vehicleId: '',
    isOverflow: false,
  };
}

export function isSalesDeliveryRound(raw?: string): raw is SalesDeliveryRoundName {
  return (SALES_DELIVERY_ROUNDS as readonly string[]).includes(String(raw || '').trim());
}

export function resolveSalesDeliveryRound(raw?: string): SalesDeliveryRoundName | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  const basePart = s.includes(SALES_SLOT_ID_SEPARATOR)
    ? s.slice(0, s.indexOf(SALES_SLOT_ID_SEPARATOR)).trim()
    : s;
  if (isSalesDeliveryRound(basePart)) return basePart;
  const lower = basePart.toLowerCase();
  if (lower.includes('รอบที่ 1') || lower.includes('รอบ 1') || lower.includes('งานเช้า') || lower.includes('ช่วงเช้า')) {
    return SALES_DELIVERY_ROUNDS[0];
  }
  if (lower.includes('รอบที่ 2') || lower.includes('รอบ 2') || lower.includes('งานบ่าย') || lower.includes('ช่วงบ่าย')) {
    return SALES_DELIVERY_ROUNDS[1];
  }
  if (lower.includes('รอบที่ 4') || lower.includes('รอบ 4')) {
    return SALES_DELIVERY_ROUNDS[3];
  }
  if (lower.includes('รอบที่ 3') || lower.includes('รอบ 3')) {
    return SALES_DELIVERY_ROUNDS[2];
  }
  return null;
}

/**
 * Resolves the salesperson's chosen "ช่วงเวลาจัดส่งที่สะดวก" into a staging round bucket:
 * - ช่วงเช้า / custom time < 12:00 -> งานรอบที่ 1 (งานเช้า)
 * - ช่วงบ่าย / custom time >= 12:00 -> งานรอบที่ 2 (งานบ่าย)
 * - Explicit รอบ 3 / รอบ 4 -> งานรอบที่ 3/4 (รอบเสริม)
 * - ตามรอบปกติ (no time tag) -> ตามรอบปกติ (รอระบุรอบ)
 */
export function extractSalesPreferredTimeSlot(
  ord: Pick<OnlineGroupedOrder, 'assignedRoute' | 'buyerNote' | 'sellerNote'>
): SalesPreferredTimeSlotInfo {
  const combinedNotes = `${ord.buyerNote || ''} ${ord.sellerNote || ''}`.trim();

  // Extract display label from parenthesized time slot if present (e.g. "(ช่วงเช้า 08:30 - 12:00)" or "(เวลา 10:30 น.)")
  const morningParenMatch = combinedNotes.match(/\(\s*(ช่วงเช้า[^)]*)\)/);
  const afternoonParenMatch = combinedNotes.match(/\(\s*(ช่วงบ่าย[^)]*)\)/);
  const customTimeParenMatch = combinedNotes.match(/\(\s*เวลา\s*(\d{1,2})[:.](\d{2})(?:\s*น\.?)?\s*\)/);
  const inlineCustomTimeMatch =
    customTimeParenMatch ||
    combinedNotes.match(/เวลา\s*(\d{1,2})[:.](\d{2})\s*น\.?/);

  let detectedTimeLabel = '';
  if (morningParenMatch) detectedTimeLabel = morningParenMatch[1].trim();
  else if (afternoonParenMatch) detectedTimeLabel = afternoonParenMatch[1].trim();
  else if (inlineCustomTimeMatch) {
    const hh = String(parseInt(inlineCustomTimeMatch[1], 10)).padStart(2, '0');
    const mm = inlineCustomTimeMatch[2];
    detectedTimeLabel = `เวลา ${hh}:${mm} น.`;
  }

  // 1. Explicit round already assigned on route (e.g. moved/returned from a specific round)
  const fromRoute = resolveSalesDeliveryRound(ord.assignedRoute);
  if (fromRoute) {
    return {
      bucket: fromRoute,
      suggestedRound: fromRoute,
      timeSlotLabel: detectedTimeLabel || fromRoute,
      kind: 'explicit_round',
    };
  }

  // 2. Explicit extra rounds (Round 4 / Round 3) in notes
  if (/รอบที่\s*4|รอบ\s*4/.test(combinedNotes)) {
    return {
      bucket: SALES_DELIVERY_ROUNDS[3],
      suggestedRound: SALES_DELIVERY_ROUNDS[3],
      timeSlotLabel: detectedTimeLabel || 'รอบที่ 4 (รอบเสริม)',
      kind: 'explicit_round',
    };
  }
  if (/รอบที่\s*3|รอบ\s*3/.test(combinedNotes)) {
    return {
      bucket: SALES_DELIVERY_ROUNDS[2],
      suggestedRound: SALES_DELIVERY_ROUNDS[2],
      timeSlotLabel: detectedTimeLabel || 'รอบที่ 3 (รอบเสริม)',
      kind: 'explicit_round',
    };
  }

  // 3. Morning / Afternoon tags from OrderFormModal ("ช่วงเช้า (ก่อนเที่ยง)" / "ช่วงบ่าย (13-17 น.)")
  if (/ช่วงเช้า|งานเช้า|ก่อนเที่ยง|รอบที่\s*1|รอบ\s*1/.test(combinedNotes)) {
    return {
      bucket: SALES_DELIVERY_ROUNDS[0],
      suggestedRound: SALES_DELIVERY_ROUNDS[0],
      timeSlotLabel: detectedTimeLabel || 'ช่วงเช้า (ก่อนเที่ยง)',
      kind: 'morning',
    };
  }
  if (/ช่วงบ่าย|งานบ่าย|รอบที่\s*2|รอบ\s*2/.test(combinedNotes)) {
    return {
      bucket: SALES_DELIVERY_ROUNDS[1],
      suggestedRound: SALES_DELIVERY_ROUNDS[1],
      timeSlotLabel: detectedTimeLabel || 'ช่วงบ่าย (13:00 - 17:00)',
      kind: 'afternoon',
    };
  }

  // 4. Custom time ("ระบุเวลาเฉพาะ" -> < 12:00 goes to Round 1 Morning, >= 12:00 goes to Round 2 Afternoon)
  if (inlineCustomTimeMatch) {
    const hour = parseInt(inlineCustomTimeMatch[1], 10);
    const hh = String(hour).padStart(2, '0');
    const mm = inlineCustomTimeMatch[2];
    const label = `เวลา ${hh}:${mm} น.`;
    if (Number.isFinite(hour) && hour >= 12) {
      return {
        bucket: SALES_DELIVERY_ROUNDS[1],
        suggestedRound: SALES_DELIVERY_ROUNDS[1],
        timeSlotLabel: label,
        kind: 'custom_afternoon',
      };
    }
    return {
      bucket: SALES_DELIVERY_ROUNDS[0],
      suggestedRound: SALES_DELIVERY_ROUNDS[0],
      timeSlotLabel: label,
      kind: 'custom_morning',
    };
  }

  // 5. Default ("ตามรอบปกติ") -> kept in its own waiting group for dispatchers to assign a round
  return {
    bucket: SALES_NORMAL_ROUND_BUCKET,
    suggestedRound: null,
    timeSlotLabel: 'ตามรอบปกติ',
    kind: 'normal',
  };
}

export function suggestSalesRoundForOrder(
  ord: Pick<OnlineGroupedOrder, 'assignedRoute' | 'buyerNote' | 'sellerNote'>
): SalesDeliveryRoundName {
  const info = extractSalesPreferredTimeSlot(ord);
  return info.suggestedRound || SALES_DELIVERY_ROUNDS[0];
}

export function isSalesMotocyclePlatform(platform?: string): boolean {
  const norm = String(platform || '').trim().toLowerCase();
  return norm === 'sales motocycle' || norm === 'sales motorcycle';
}

export function isSalesPreorderPlatform(platform?: string): boolean {
  const norm = String(platform || '').trim().toLowerCase();
  return norm === 'sales preorder' || norm === 'sales pre-order' || norm === 'preorder';
}

export function isSalesMotocycleOrderNumber(orderNumber?: string): boolean {
  return String(orderNumber || '').trim().toUpperCase().startsWith(SALES_MOTOCYCLE_ORDER_PREFIX);
}

export function isSalesMotocycleRow(row?: { platform?: string; orderNumber?: string } | null): boolean {
  if (!row) return false;
  return isSalesMotocyclePlatform(row.platform) || isSalesMotocycleOrderNumber(row.orderNumber);
}

export const SALES_PREORDER_ONLINE_ID_PREFIX = 'po-plan-';

export function isSalesPreorderOnlinePlanId(orderId?: string | null): boolean {
  return String(orderId || '').trim().toLowerCase().startsWith(SALES_PREORDER_ONLINE_ID_PREFIX);
}

export function isStoredInOnlinePlanOrder(
  order?: { id?: string | null; orderNumber?: string | null } | null
): boolean {
  if (!order) return false;
  return (
    isSalesMotocycleOrderNumber(order.orderNumber || undefined) ||
    String(order.id || '').startsWith('online-') ||
    isSalesPreorderOnlinePlanId(order.id)
  );
}

export function isSalesPreorderRow(row?: { platform?: string; orderNumber?: string } | null): boolean {
  if (!row) return false;
  return isSalesPreorderPlatform(row.platform);
}

export function isPiggybackSalesRow(row?: { platform?: string; orderNumber?: string } | null): boolean {
  if (!row) return false;
  return isSalesMotocycleRow(row) || isSalesPreorderRow(row);
}

export function hasMcPulledTag(sellerNote?: string): boolean {
  return String(sellerNote || '').includes(MC_PULLED_TAG);
}

export function stripMcPulledTag(sellerNote?: string): string {
  return String(sellerNote || '')
    .replace(MC_PULLED_TAG_REGEX, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function stampMcPulledTag(sellerNote?: string): string {
  const base = stripMcPulledTag(sellerNote);
  return base ? `${base} ${MC_PULLED_TAG}` : MC_PULLED_TAG;
}

export function hasManualPiggybackTag(sellerNote?: string): boolean {
  return String(sellerNote || '').includes(MANUAL_PIGGYBACK_TAG);
}

export function stripManualPlanTransferTags(sellerNote?: string): string {
  return String(sellerNote || '')
    .replace(MANUAL_PIGGYBACK_TAG_REGEX, '')
    .replace(MANUAL_SALES_PLAN_TAG_REGEX, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function stampManualPiggybackTag(sellerNote?: string): string {
  const base = stripManualPlanTransferTags(stripMcPulledTag(sellerNote));
  return base ? `${base} ${MANUAL_PIGGYBACK_TAG}` : MANUAL_PIGGYBACK_TAG;
}

export function stampManualSalesPlanTag(sellerNote?: string): string {
  const base = stripManualPlanTransferTags(sellerNote);
  return base ? `${base} ${MANUAL_SALES_PLAN_TAG}` : MANUAL_SALES_PLAN_TAG;
}

export function isFreebieOnlineOrderRow(row?: {
  sku?: string;
  productName?: string;
} | null): boolean {
  if (!row) return false;
  const sku = String(row.sku || '').trim().toUpperCase();
  const name = String(row.productName || '').trim();
  return (
    sku.includes('-FREE') ||
    /^\[(?:ของแถม|แถมฟรี)\]/i.test(name)
  );
}

/**
 * Returns true if an OnlineDeliveryPlan row/order should sit in the "งานเซลล์มอเตอร์ไซค์" inbox tab
 * waiting for a dispatcher to pull it into the truck delivery plan.
 * Covers both:
 * 1) Explicit `mc_inbox` status (written by updated clients)
 * 2) Un-pulled Motorcycle Sales orders written by older/cached clients (status='pending', no driver,
 *    no specific truck trip "คันที่", and not yet stamped with [ดึงเข้าแผนแล้ว]).
 */
export function isPendingMcInboxRow(
  row?: {
    platform?: string;
    orderNumber?: string;
    deliveryStatus?: OnlineDeliveryStatus;
    assignedRoute?: string;
    assignedDriver?: string;
    sellerNote?: string;
  } | null
): boolean {
  if (!row) return false;
  if (row.deliveryStatus === 'mc_inbox') return true;
  if (!isPiggybackSalesRow(row)) return false;
  if (row.deliveryStatus !== 'pending') return false;
  if (hasMcPulledTag(row.sellerNote)) return false;
  if (String(row.assignedDriver || '').trim()) return false;
  if (String(row.assignedRoute || '').includes('คันที่')) return false;
  return true;
}

/**
 * Returns true if an OnlineDeliveryPlan row/order is staged in the "รอจัดแผน" queue
 * (newly uploaded from BigSeller and not yet matched to a truck route).
 */
export function isUnassignedStagingRow(
  row?: { deliveryStatus?: OnlineDeliveryStatus } | null
): boolean {
  return row?.deliveryStatus === 'unassigned';
}

/**
 * Returns true ONLY if an OnlineDeliveryPlan row belongs to a truck plan that has
 * been explicitly saved/dispatched ("บันทึกแผนรถ") by the dispatcher.
 * - Excludes pending / carryover (staged on truck draft but not yet clicked "บันทึกแผนรถ")
 * - Excludes unassigned ("รอจัดแผน") and mc_inbox ("งานพ่วง") rows
 * - Requires both assignedRoute and assignedDriver to be present
 * - Keeps delivering, completed, deferred, and cancelled (for driver urgent-cancel alerts)
 */
export function isSavedTruckPlanRow(
  row?: {
    platform?: string;
    orderNumber?: string;
    deliveryStatus?: OnlineDeliveryStatus;
    assignedRoute?: string;
    assignedDriver?: string;
    sellerNote?: string;
  } | null
): boolean {
  if (!row) return false;
  if (isPendingMcInboxRow(row) || isUnassignedStagingRow(row)) return false;
  const status = row.deliveryStatus || 'pending';
  if (status === 'pending' || status === 'carryover' || status === 'unassigned') return false;
  const hasRoute = Boolean(String(row.assignedRoute || '').trim());
  const hasDriver = Boolean(String(row.assignedDriver || '').trim());
  return hasRoute && hasDriver;
}

export function extractThaiPostalCodeFromText(text?: string): string {
  if (!text) return '';
  const matches = String(text).match(/(?:^|\D)([1-9]\d{4})(?=\D|$)/g);
  if (!matches || matches.length === 0) return '';
  const last = matches[matches.length - 1];
  const digits = last.replace(/\D/g, '');
  return /^[1-9]\d{4}$/.test(digits) ? digits : '';
}

export function extractThaiDistrictFromText(text?: string): string {
  if (!text) return '';
  const clean = String(text).replace(/\s+/g, ' ').trim();
  const khetMatch = clean.match(/(?:เขต|อำเภอ|อ\.)\s*([ก-๙a-zA-Z0-9-]+)/);
  if (khetMatch && khetMatch[1]) {
    const prefix = khetMatch[0].startsWith('เขต') ? 'เขต' : 'อำเภอ';
    return `${prefix}${khetMatch[1].trim()}`;
  }
  return '';
}

export function extractCashOnDeliveryLabel(buyerNote?: string): string | null {
  if (!buyerNote) return null;
  const raw = String(buyerNote);
  const bracketMatch = raw.match(/\[((?:เก็บเงินสดหน้างาน|เงินสด)[^\]]*)\]/);
  if (bracketMatch?.[1]) return bracketMatch[1].trim();
  const legacyMatch = raw.match(/(เก็บเงินสดหน้างาน[^\]]*)/);
  return legacyMatch?.[1] ? legacyMatch[1].trim() : null;
}

export function mapSalesStatusToOnlineStatus(status?: Order['status']): OnlineDeliveryStatus {
  switch (status) {
    case 'delivering':
      return 'delivering';
    case 'completed':
      return 'completed';
    case 'cancelled':
      return 'cancelled';
    case 'pending':
    case 'confirmed':
    default:
      return 'pending';
  }
}

export function mapOnlineStatusToSalesStatus(status?: OnlineDeliveryStatus | string): Order['status'] {
  switch (status) {
    case 'delivering':
      return 'delivering';
    case 'completed':
      return 'completed';
    case 'cancelled':
      return 'cancelled';
    case 'deferred':
    case 'carryover':
    case 'mc_inbox':
    case 'unassigned':
    case 'pending':
    default:
      return 'pending';
  }
}

export type OnlineDeliveryStatus =
  | 'unassigned'
  | 'pending'
  | 'delivering'
  | 'completed'
  | 'cancelled'
  | 'deferred'
  | 'carryover'
  | 'mc_inbox';

export const DEFAULT_VEHICLE_MAX_STOPS = 45;
export const DEFAULT_VEHICLE_MAX_PACKS = 450;

export const DEFAULT_ONLINE_TRUCK_ROUTES: string[] = [
  'สายออนไลน์ A (โซนตะวันออก / บางกะปิ-สวนหลวง)',
  'สายออนไลน์ B (โซนเหนือ / สายไหม-บางเขน-จตุจักร)',
  'สายออนไลน์ C (โซนกลาง / วังทองหลาง-ราชเทวี-ปทุมวัน)',
  'สายออนไลน์ D (โซนใต้-ฝั่งธน / ภาษีเจริญ-ราษฎร์บูรณะ)',
  'สายออนไลน์ E (สมุทรปราการ / บางพลี-เมือง-พระประแดง)',
];

function normalizeRouteSortKey(raw?: string): string {
  return String(raw || '')
    .trim()
    .replace(/([ก-๙a-zA-Z])(\d)/g, '$1 $2')
    .replace(/(\d)([ก-๙a-zA-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ');
}

function extractZoneOrRouteNumber(raw?: string): number | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  const labeled = s.match(/(?:โซน|zone|สาย|เส้นทาง|route|z)\s*#?\s*(\d{1,4})(?!\d)/i);
  if (labeled?.[1]) return Number(labeled[1]);
  const leading = s.match(/^\s*(\d{1,4})(?!\d)/);
  if (leading?.[1]) return Number(leading[1]);
  return null;
}

/**
 * Natural alphabetical + numeric comparator for route names (e.g. โซน 1, โซน 2, โซน 10, สายออนไลน์ A..E).
 */
export function compareRouteNameNatural(a?: string, b?: string): number {
  const normA = normalizeRouteSortKey(a);
  const normB = normalizeRouteSortKey(b);
  if (!normA && !normB) return 0;
  if (!normA) return 1;
  if (!normB) return -1;
  return normA.localeCompare(normB, 'th', { numeric: true, sensitivity: 'base' });
}

/**
 * Sorts zone cards by zone/route number ascending (1, 2, 3, ..., 10), then natural Thai route name.
 */
export function compareZoneNumberFirst(a?: string, b?: string): number {
  const numA = extractZoneOrRouteNumber(a);
  const numB = extractZoneOrRouteNumber(b);
  if (numA !== null && numB !== null && numA !== numB) {
    return numA - numB;
  }
  if (numA !== null && numB === null) return -1;
  if (numA === null && numB !== null) return 1;
  return compareRouteNameNatural(a, b);
}

/**
 * Extracts unique 5-digit Thai postal codes from a freeform string (e.g. "10240, 10250 10520").
 */
export function parsePostalCodesInput(raw?: string): string[] {
  if (!raw) return [];
  const matches = String(raw).match(/\b[1-9]\d{4}\b/g) || [];
  return Array.from(new Set(matches));
}

export type TripVehicleMatchReason =
  | 'postal_match'
  | 'route_primary'
  | 'route_backup'
  | 'overflow_free'
  | 'manual'
  | 'unassigned';

export const SKU_PACK_RULES_STORAGE_KEY = 'iora_online_sku_pack_rules_v1';

export interface SkuPackRule {
  skuPrefix: string; // Uppercase prefix or exact SKU e.g. 'IORA005', 'IORA013', 'SUNFOOD'
  packsPerUnit: number; // Real packs per 1 set/unit (0 when isNonWater = true)
  isNonWater: boolean; // True -> excluded automatically from water truck delivery plan
  label: string;
}

export const DEFAULT_SKU_PACK_RULES: SkuPackRule[] = [
  { skuPrefix: 'IORA001', packsPerUnit: 10, isNonWater: false, label: 'น้ำแร่ 350 ml (×10 แพค/ชุด)' },
  { skuPrefix: 'IORA005', packsPerUnit: 10, isNonWater: false, label: 'น้ำแร่ 600 ml (×10 แพค/ชุด)' },
  { skuPrefix: 'IORA009', packsPerUnit: 10, isNonWater: false, label: 'น้ำแร่ 1500 ml (×10 แพค/ชุด)' },
  { skuPrefix: 'IORA013', packsPerUnit: 15, isNonWater: false, label: 'เซตคละ 3 ขนาด (×15 แพค/ชุด)' },
  { skuPrefix: 'SUNFOOD', packsPerUnit: 0, isNonWater: true, label: 'สินค้าไม่ใช่น้ำดื่ม (แยกจัดส่ง)' },
];

export function loadSkuPackRules(): SkuPackRule[] {
  try {
    const raw = localStorage.getItem(SKU_PACK_RULES_STORAGE_KEY);
    if (!raw) return [...DEFAULT_SKU_PACK_RULES];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return [...DEFAULT_SKU_PACK_RULES];
    return parsed
      .filter((r: any) => r && typeof r.skuPrefix === 'string' && r.skuPrefix.trim())
      .map((r: any) => ({
        skuPrefix: String(r.skuPrefix).trim().toUpperCase(),
        packsPerUnit: r.isNonWater ? 0 : Math.max(1, Number(r.packsPerUnit) || 1),
        isNonWater: Boolean(r.isNonWater),
        label: String(r.label || '').trim(),
      }));
  } catch {
    return [...DEFAULT_SKU_PACK_RULES];
  }
}

export function saveSkuPackRules(rules: SkuPackRule[]): void {
  try {
    localStorage.setItem(SKU_PACK_RULES_STORAGE_KEY, JSON.stringify(rules));
  } catch {
    // ignore storage quota errors
  }
}

const NON_WATER_PRODUCT_KEYWORDS = [
  'ลูกอม',
  'โพรไบโอติก',
  'buddy pop',
  'ขนม',
  'เยลลี่',
  'วิตามิน',
  'คอลลาเจน',
];

export function resolveSkuPackInfo(
  sku: string,
  productName: string,
  rules: SkuPackRule[] = DEFAULT_SKU_PACK_RULES
): { packsPerUnit: number; isNonWater: boolean; matchedBy: 'rule' | 'regex' | 'keyword' | 'default' } {
  const upperSku = String(sku || '').trim().toUpperCase();
  const lowerName = String(productName || '').trim().toLowerCase();

  // 1. Longest-prefix match against configured SKU rules (exact SKU wins over prefix)
  if (upperSku && rules.length > 0) {
    const sortedRules = [...rules].sort((a, b) => b.skuPrefix.length - a.skuPrefix.length);
    for (const rule of sortedRules) {
      const prefix = rule.skuPrefix.trim().toUpperCase();
      if (!prefix) continue;
      if (upperSku === prefix || upperSku.startsWith(prefix)) {
        return {
          packsPerUnit: rule.isNonWater ? 0 : Math.max(1, Number(rule.packsPerUnit) || 1),
          isNonWater: Boolean(rule.isNonWater),
          matchedBy: 'rule',
        };
      }
    }
  }

  // 2. Non-water product keyword check
  if (lowerName && NON_WATER_PRODUCT_KEYWORDS.some((kw) => lowerName.includes(kw))) {
    return { packsPerUnit: 0, isNonWater: true, matchedBy: 'keyword' };
  }

  // 3. Auto-detect pack count from product title, e.g. "x10 แพ็ค", "x15 แพ็ค (3 ไซส์ x 5)", "10 แพค"
  const xPackMatch = productName.match(/(?:x|×|\*)\s*(\d+)\s*(?:แพ็ค|แพค|pack)/i);
  if (xPackMatch) {
    const n = parseInt(xPackMatch[1], 10);
    if (n > 0 && n <= 200) {
      return { packsPerUnit: n, isNonWater: false, matchedBy: 'regex' };
    }
  }
  const plainPackMatch = productName.match(/(\d+)\s*(?:แพ็ค|แพค|pack)/i);
  if (plainPackMatch) {
    const n = parseInt(plainPackMatch[1], 10);
    if (n > 0 && n <= 200) {
      return { packsPerUnit: n, isNonWater: false, matchedBy: 'regex' };
    }
  }

  // 4. Default fallback: 1 pack per unit
  return { packsPerUnit: 1, isNonWater: false, matchedBy: 'default' };
}

export type SlaPriorityLevel = 'critical' | 'due_soon' | 'normal' | 'unknown';

export interface OrderSlaInfo {
  orderDateIso: string | null;
  businessDaysElapsed: number | null; // Mon-Sat business days elapsed until planDate
  priority: SlaPriorityLevel;
  priorityRank: number; // 0 = critical, 1 = due_soon, 2 = normal, 3 = unknown
  shortLabel: string;
  detailLabel: string;
  isOverdue: boolean;
}

export interface OrderNoteFlags {
  needsTaxInvoice: boolean;
  weekdayOfficeHoursOnly: boolean;
  callBeforeDelivery: boolean;
}

export interface OnlinePostalRouteMapping {
  postalCode: string;
  routeName: string;
  driverName: string;
  notes: string;
  updatedAt?: string;
  sheetsRowIndex?: number;
}

export interface OnlineOrderRawRow {
  rowIndex: number;
  planDate?: string; // YYYY-MM-DD
  orderNumber: string;
  platform: string;
  recipientName: string;
  phone: string;
  rawPhone: string;
  address: string;
  city: string;
  buyerNote: string;
  sellerNote: string;
  orderTime: string;
  productName: string;
  sku: string;
  quantity: number;
  packsPerUnit?: number;
  totalPacks?: number;
  isNonWater?: boolean;
  hasScientificOrderId?: boolean;
  orderGroupKey?: string;
  postalCode: string; // 5-digit zip or 'MASKED'
  rawPostalCode: string;
  isMasked: boolean;
  assignedRoute?: string;
  assignedDriver?: string;
  deliveryStatus?: OnlineDeliveryStatus;
  missingFromLatestUpload?: boolean;
  updatedAt?: string;
  sheetsRowIndex?: number;
  source?: 'sheets' | 'upload' | 'sample' | 'local_carryover';
  /** Originating Google Sheets tab name (e.g. 'OnlineDeliveryPlan' or 'SalesDeliveryPlan') */
  sourceSheetTab?: string;
  /** Bill / Invoice number for Sales & Piggyback orders (หมายเลขบิล) */
  billNumber?: string;
}

export interface OnlineOrderItem {
  productName: string;
  sku: string;
  quantity: number; // Number of sets/units ordered
  packsPerUnit: number; // Packs per 1 set
  totalPacks: number; // quantity * packsPerUnit
  isNonWater: boolean;
  sheetsRowIndex?: number;
}

export interface OnlineGroupedOrder {
  orderGroupKey: string; // Collision-safe grouping key (handles Lazada/TikTok 1.11569E+15)
  orderNumber: string;
  hasScientificOrderId: boolean;
  platform: string;
  recipientName: string;
  phone: string;
  address: string;
  city: string;
  buyerNote: string;
  sellerNote: string;
  orderTime: string;
  postalCode: string;
  rawPostalCode: string;
  isMasked: boolean;
  isNonWaterOnly: boolean;
  items: OnlineOrderItem[];
  totalQuantity: number; // Raw sets/units (backward-compatible)
  totalPacks: number; // True water packs count (for 450-pack truck capacity)
  sla: OrderSlaInfo;
  noteFlags: OrderNoteFlags;
  assignedRoute?: string;
  assignedDriver?: string;
  deliveryStatus: OnlineDeliveryStatus;
  carryoverMeta: CarryoverMeta;
  missingFromLatestUpload: boolean;
  sheetsRowIndices: number[];
  isSavedToSheets: boolean;
  /** Originating Google Sheets tab name (e.g. 'OnlineDeliveryPlan' or 'SalesDeliveryPlan') */
  sourceSheetTab?: string;
  /** Bill / Invoice number for Sales & Piggyback orders (หมายเลขบิล) */
  billNumber?: string;
}

export function isScientificNotationOrderId(orderNumber: string): boolean {
  return /^\d+(?:\.\d+)?e[+-]?\d+$/i.test(String(orderNumber || '').trim());
}

export function buildOrderGroupKey(
  orderNumber: string,
  recipientName: string,
  postalCode: string
): string {
  const cleanOrder = String(orderNumber || '').trim().toUpperCase();
  if (isScientificNotationOrderId(cleanOrder)) {
    const cleanRecipient = String(recipientName || '').trim().toLowerCase();
    const cleanZip = String(postalCode || '').trim().toUpperCase();
    return `${cleanOrder}::${cleanRecipient}::${cleanZip}`;
  }
  return cleanOrder;
}

/**
 * Normalized cross-date identity key for an online order line item.
 * Uses OrderNumber + SKU (ignoring fragile productName whitespace/punctuation diffs when SKU exists),
 * with recipient+postalCode disambiguation for Excel-truncated scientific-notation IDs (E+17).
 */
export function buildCrossDateOrderSkuKey(
  orderNumber: string,
  sku: string,
  productName: string,
  recipientName?: string,
  postalCode?: string
): string {
  const cleanOrder = String(orderNumber || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
  const cleanSku = String(sku || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
  const itemPart =
    cleanSku ||
    String(productName || '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .slice(0, 60);

  const base = [cleanOrder, itemPart];
  if (isScientificNotationOrderId(cleanOrder)) {
    base.push(String(recipientName || '').trim().toLowerCase().replace(/\s+/g, ' '));
    base.push(String(postalCode || '').trim().toUpperCase());
  }
  return base.join('|');
}

export function buildOnlineRowDedupKey(
  planDate: string,
  orderNumber: string,
  sku: string,
  productName: string,
  recipientName?: string,
  postalCode?: string
): string {
  const datePart = String(planDate || '').trim();
  const itemKey = buildCrossDateOrderSkuKey(
    orderNumber,
    sku,
    productName,
    recipientName,
    postalCode
  );
  return `${datePart}|${itemKey}`;
}

const DELIVERY_STATUS_KEEPER_RANK: Record<OnlineDeliveryStatus, number> = {
  completed: 5,
  delivering: 4,
  cancelled: 3,
  carryover: 2,
  deferred: 1,
  pending: 0,
  unassigned: -1,
  mc_inbox: -1,
};

export interface DuplicateOnlinePlanScanResult {
  keeperUpdates: OnlineOrderRawRow[];
  duplicateRowsToDelete: OnlineOrderRawRow[];
  duplicateGroupCount: number;
}

/**
 * Scans a list of saved OnlineOrderRawRow records for exact same-date duplicate order+SKU lines.
 * Picks the highest-value keeper row per group, merges any carryover note / unmasked info into the keeper,
 * and returns redundant rows that can be safely deleted.
 */
export function findDuplicateOnlinePlanRows(
  rows: OnlineOrderRawRow[]
): DuplicateOnlinePlanScanResult {
  const groups = new Map<string, OnlineOrderRawRow[]>();
  for (const row of rows) {
    const key = buildOnlineRowDedupKey(
      row.planDate || '',
      row.orderNumber,
      row.sku,
      row.productName,
      row.recipientName,
      row.postalCode
    );
    const list = groups.get(key) || [];
    list.push(row);
    groups.set(key, list);
  }

  const keeperUpdates: OnlineOrderRawRow[] = [];
  const duplicateRowsToDelete: OnlineOrderRawRow[] = [];
  let duplicateGroupCount = 0;

  for (const groupRows of groups.values()) {
    if (groupRows.length <= 1) continue;
    duplicateGroupCount += 1;

    const sorted = [...groupRows].sort((a, b) => {
      const rankA = DELIVERY_STATUS_KEEPER_RANK[a.deliveryStatus || 'pending'] ?? 0;
      const rankB = DELIVERY_STATUS_KEEPER_RANK[b.deliveryStatus || 'pending'] ?? 0;
      if (rankB !== rankA) return rankB - rankA;
      if (a.isMasked !== b.isMasked) return a.isMasked ? 1 : -1;
      const hasRouteA = a.assignedRoute ? 1 : 0;
      const hasRouteB = b.assignedRoute ? 1 : 0;
      if (hasRouteB !== hasRouteA) return hasRouteB - hasRouteA;
      const roundA = parseCarryoverMeta(a.sellerNote, a.deliveryStatus).round;
      const roundB = parseCarryoverMeta(b.sellerNote, b.deliveryStatus).round;
      if (roundB !== roundA) return roundB - roundA;
      return (a.sheetsRowIndex ?? 999999) - (b.sheetsRowIndex ?? 999999);
    });

    const keeper = { ...sorted[0] };
    const extras = sorted.slice(1);
    let keeperChanged = false;

    for (const dup of extras) {
      duplicateRowsToDelete.push(dup);

      // Merge useful fields from duplicate into keeper so no info is lost
      if (keeper.isMasked && !dup.isMasked) {
        keeper.recipientName = dup.recipientName || keeper.recipientName;
        keeper.phone = dup.phone || keeper.phone;
        keeper.rawPhone = dup.rawPhone || keeper.rawPhone;
        keeper.address = dup.address || keeper.address;
        keeper.city = dup.city || keeper.city;
        keeper.postalCode = dup.postalCode;
        keeper.rawPostalCode = dup.rawPostalCode;
        keeper.isMasked = false;
        keeperChanged = true;
      }
      if (!keeper.assignedRoute && dup.assignedRoute) {
        keeper.assignedRoute = dup.assignedRoute;
        keeperChanged = true;
      }
      if (!keeper.assignedDriver && dup.assignedDriver) {
        keeper.assignedDriver = dup.assignedDriver;
        keeperChanged = true;
      }
      const keeperMeta = parseCarryoverMeta(keeper.sellerNote, keeper.deliveryStatus);
      const dupMeta = parseCarryoverMeta(dup.sellerNote, dup.deliveryStatus);
      if (dupMeta.round > keeperMeta.round && dup.sellerNote) {
        keeper.sellerNote = dup.sellerNote;
        if (keeper.deliveryStatus === 'pending' && dup.deliveryStatus === 'carryover') {
          keeper.deliveryStatus = 'carryover';
        }
        keeperChanged = true;
      }
      if (!keeper.buyerNote && dup.buyerNote) {
        keeper.buyerNote = dup.buyerNote;
        keeperChanged = true;
      }
    }

    if (keeperChanged && typeof keeper.sheetsRowIndex === 'number' && keeper.sheetsRowIndex >= 2) {
      keeperUpdates.push(keeper);
    }
  }

  return { keeperUpdates, duplicateRowsToDelete, duplicateGroupCount };
}

const EN_MONTH_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

const TH_MONTH_MAP: Array<[string, number]> = [
  ['มกราคม', 1],
  ['ม.ค.', 1],
  ['ม.ค', 1],
  ['กุมภาพันธ์', 2],
  ['ก.พ.', 2],
  ['ก.พ', 2],
  ['มีนาคม', 3],
  ['มี.ค.', 3],
  ['มี.ค', 3],
  ['เมษายน', 4],
  ['เม.ย.', 4],
  ['เม.ย', 4],
  ['พฤษภาคม', 5],
  ['พ.ค.', 5],
  ['พ.ค', 5],
  ['มิถุนายน', 6],
  ['มิ.ย.', 6],
  ['มิ.ย', 6],
  ['กรกฎาคม', 7],
  ['ก.ค.', 7],
  ['ก.ค', 7],
  ['สิงหาคม', 8],
  ['ส.ค.', 8],
  ['ส.ค', 8],
  ['กันยายน', 9],
  ['ก.ย.', 9],
  ['ก.ย', 9],
  ['ตุลาคม', 10],
  ['ต.ค.', 10],
  ['ต.ค', 10],
  ['พฤศจิกายน', 11],
  ['พ.ย.', 11],
  ['พ.ย', 11],
  ['ธันวาคม', 12],
  ['ธ.ค.', 12],
  ['ธ.ค', 12],
];

function buildValidIsoDate(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() + 1 !== month ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function normalizeParsedYear(rawYear: number, allowThai2DigitBe = false): number {
  let year = rawYear;
  if (year < 100) {
    // 2-digit Thai Buddhist Era year (e.g. 68 -> 2568 -> 2025, 69 -> 2569 -> 2026)
    if (allowThai2DigitBe && year >= 55 && year <= 99) {
      year = 2500 + year - 543;
    } else {
      year += 2000;
    }
  }
  if (year > 2400) year -= 543;
  return year;
}

function diffIsoDays(startIso: string, endIso: string): number | null {
  const s = startIso.split('-').map(Number);
  const e = endIso.split('-').map(Number);
  if (s.length !== 3 || e.length !== 3) return null;
  const st = Date.UTC(s[0], s[1] - 1, s[2]);
  const et = Date.UTC(e[0], e[1] - 1, e[2]);
  if (isNaN(st) || isNaN(et)) return null;
  return Math.round((et - st) / (24 * 60 * 60 * 1000));
}

export function parseBigSellerOrderDateIso(
  orderTime?: string,
  referenceDateIso?: string
): string | null {
  const s = String(orderTime || '')
    .trim()
    .replace(/^['"`]+/, '')
    .replace(/['"`]+$/, '')
    .trim();
  if (!s) return null;

  // Format 0: Full ISO 8601 timestamp with UTC Z or explicit timezone offset (e.g. from Google Apps Script Date JSON)
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s) && /(?:Z|[+-]\d{2}:?\d{2})$/i.test(s)) {
    const parsed = new Date(s);
    if (!isNaN(parsed.getTime())) {
      // Shift to Thailand local time (UTC+7) so midnight local dates never drift back 1 day
      const bkk = new Date(parsed.getTime() + 7 * 60 * 60 * 1000);
      return buildValidIsoDate(bkk.getUTCFullYear(), bkk.getUTCMonth() + 1, bkk.getUTCDate());
    }
  }

  // Format 1: ISO YYYY-MM-DD or YYYY/M/D (optional time, supports BE years > 2400)
  const isoMatch = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (isoMatch) {
    const year = normalizeParsedYear(parseInt(isoMatch[1], 10));
    const month = parseInt(isoMatch[2], 10);
    const day = parseInt(isoMatch[3], 10);
    const iso = buildValidIsoDate(year, month, day);
    if (iso) return iso;
  }

  // Format 2: Numeric D/M/Y or M/D/Y (BigSeller Thai DD/M/YYYY, Excel SheetJS US M/D/YY, BE years)
  const numMatch = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
  if (numMatch) {
    const p1 = parseInt(numMatch[1], 10);
    const p2 = parseInt(numMatch[2], 10);
    const rawYearStr = numMatch[3];
    const year = normalizeParsedYear(parseInt(rawYearStr, 10));

    const dmyIso = buildValidIsoDate(year, p2, p1);
    const mdyIso = buildValidIsoDate(year, p1, p2);

    if (dmyIso && !mdyIso) return dmyIso;
    if (mdyIso && !dmyIso) return mdyIso;
    if (dmyIso && mdyIso) {
      if (dmyIso === mdyIso) return dmyIso;

      // Disambiguate DMY vs MDY (e.g. SheetJS "12/1/26" vs Thai "1/12/2026") using referenceDateIso
      const refIso = referenceDateIso || new Date().toISOString().slice(0, 10);
      const dmyAge = diffIsoDays(dmyIso, refIso);
      const mdyAge = diffIsoDays(mdyIso, refIso);

      const dmyRecent = dmyAge !== null && dmyAge >= 0 && dmyAge <= 60;
      const mdyRecent = mdyAge !== null && mdyAge >= 0 && mdyAge <= 60;

      if (dmyRecent && !mdyRecent) return dmyIso;
      if (mdyRecent && !dmyRecent) return mdyIso;

      // If one is in the future and the other is in the past, pick the non-future date
      if (dmyAge !== null && mdyAge !== null) {
        if (dmyAge < 0 && mdyAge >= 0) return mdyIso;
        if (mdyAge < 0 && dmyAge >= 0) return dmyIso;
        // 2-digit year without leading zero often comes from SheetJS default US M/D/YY format
        if (rawYearStr.length === 2 && mdyAge >= 0 && mdyAge < dmyAge) {
          return mdyIso;
        }
      }
      return dmyIso;
    }
  }

  // Format 3: English month formats (Lazada "01 Apr 2026 14:22", "Apr 01, 2026", or JS Date "Wed Apr 01 2026 ...")
  const dMonYMatch = s.match(/^(\d{1,2})[\s,-]+([A-Za-z]{3,9})[\s,-]+(\d{2,4})/);
  if (dMonYMatch) {
    const day = parseInt(dMonYMatch[1], 10);
    const month = EN_MONTH_MAP[dMonYMatch[2].toLowerCase()];
    const year = normalizeParsedYear(parseInt(dMonYMatch[3], 10));
    if (month) {
      const iso = buildValidIsoDate(year, month, day);
      if (iso) return iso;
    }
  }

  const monDYMatch = s.match(/^(?:[A-Za-z]{3,9},?\s+)?([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{2,4})/);
  if (monDYMatch) {
    const month = EN_MONTH_MAP[monDYMatch[1].toLowerCase()];
    const day = parseInt(monDYMatch[2], 10);
    const year = normalizeParsedYear(parseInt(monDYMatch[3], 10));
    if (month) {
      const iso = buildValidIsoDate(year, month, day);
      if (iso) return iso;
    }
  }

  // Format 4: Thai month names ("1 เม.ย. 2569", "01 ธ.ค. 69 14:20", "1 ธันวาคม 2569")
  for (const [thMonth, monthNum] of TH_MONTH_MAP) {
    if (!s.includes(thMonth)) continue;
    const escaped = thMonth.replace(/\./g, '\\.');
    const thMatch = s.match(new RegExp(`(\\d{1,2})\\s*${escaped}\\s*(\\d{2,4})`));
    if (thMatch) {
      const day = parseInt(thMatch[1], 10);
      const year = normalizeParsedYear(parseInt(thMatch[2], 10), true);
      const iso = buildValidIsoDate(year, monthNum, day);
      if (iso) return iso;
    }
  }

  // Format 5: Raw Excel numeric serial date (e.g. 46113 or 46113.598)
  if (/^\d{5}(?:\.\d+)?$/.test(s)) {
    const serial = parseFloat(s);
    if (serial >= 35000 && serial <= 65000) {
      // Excel epoch: 1899-12-30 UTC
      const utcMs = Date.UTC(1899, 11, 30) + Math.floor(serial) * 24 * 60 * 60 * 1000;
      const dt = new Date(utcMs);
      const iso = buildValidIsoDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
      if (iso) return iso;
    }
  }

  return null;
}

/**
 * Counts business days strictly after orderDateIso up to planDateIso,
 * counting Monday through Saturday (skipping Sundays only per company policy).
 */
export function countBusinessDaysMonSat(orderDateIso: string, planDateIso: string): number {
  const startParts = orderDateIso.split('-').map(Number);
  const endParts = planDateIso.split('-').map(Number);
  if (startParts.length !== 3 || endParts.length !== 3) return 0;

  const start = new Date(Date.UTC(startParts[0], startParts[1] - 1, startParts[2]));
  const end = new Date(Date.UTC(endParts[0], endParts[1] - 1, endParts[2]));
  if (isNaN(start.getTime()) || isNaN(end.getTime())) return 0;
  if (end <= start) return 0;

  // Guard against absurd dates (> 2 years diff)
  const diffDays = Math.round((end.getTime() - start.getTime()) / (24 * 60 * 60 * 1000));
  if (diffDays > 730) return diffDays;

  // O(1) Mon-Sat count: subtract exact number of Sundays strictly after start up to end
  const startDow = start.getUTCDay(); // 0 = Sun, 1..6 = Mon..Sat
  const fullWeeks = Math.floor(diffDays / 7);
  const rem = diffDays % 7;
  const sundays = fullWeeks + (startDow + rem >= 7 ? 1 : 0);
  return diffDays - sundays;
}

/**
 * Returns the next Mon-Sat working day (YYYY-MM-DD) after baseDateIso.
 * Automatically skips Sunday (Saturday -> Monday).
 */
export function getNextWorkingDayMonSat(baseDateIso: string): string {
  const parts = String(baseDateIso || '').split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => isNaN(n))) {
    const fallback = new Date();
    fallback.setDate(fallback.getDate() + 1);
    if (fallback.getDay() === 0) fallback.setDate(fallback.getDate() + 1);
    return `${fallback.getFullYear()}-${String(fallback.getMonth() + 1).padStart(2, '0')}-${String(
      fallback.getDate()
    ).padStart(2, '0')}`;
  }
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  dt.setUTCDate(dt.getUTCDate() + 1);
  if (dt.getUTCDay() === 0) {
    dt.setUTCDate(dt.getUTCDate() + 1);
  }
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(
    dt.getUTCDate()
  ).padStart(2, '0')}`;
}

/**
 * Evaluates SLA priority for 3-7 Mon-Sat business-day delivery rule:
 * - Day 5-7 or >7: critical (ด่วนวิกฤต — ต้องออกส่งทันที)
 * - Day 3-4: due_soon (ควรออกวันนี้)
 * - Day 0-2: normal (ปกติ — ใช้เติมเต็มคัน)
 */
export function evaluateOrderSla(orderTime: string, planDateIso: string): OrderSlaInfo {
  const orderDateIso = parseBigSellerOrderDateIso(orderTime, planDateIso);
  if (!orderDateIso || !planDateIso) {
    return {
      orderDateIso,
      businessDaysElapsed: null,
      priority: 'unknown',
      priorityRank: 3,
      shortLabel: 'ไม่ระบุเวลาสั่ง',
      detailLabel: 'ไม่พบวันที่สั่งซื้อสำหรับคำนวณ SLA',
      isOverdue: false,
    };
  }

  const elapsed = countBusinessDaysMonSat(orderDateIso, planDateIso);

  if (elapsed > 7) {
    return {
      orderDateIso,
      businessDaysElapsed: elapsed,
      priority: 'critical',
      priorityRank: 0,
      shortLabel: `เกินกำหนด (+${elapsed - 7} วัน)`,
      detailLabel: `ผ่านมาแล้ว ${elapsed} วันทำการ (เกินกำหนด 7 วันทำการ)`,
      isOverdue: true,
    };
  }

  if (elapsed >= 5) {
    return {
      orderDateIso,
      businessDaysElapsed: elapsed,
      priority: 'critical',
      priorityRank: 0,
      shortLabel: `ด่วนวิกฤต (${elapsed}/7 วัน)`,
      detailLabel: `วันทำการที่ ${elapsed} จาก 7 วัน (ต้องออกจัดส่งทันที)`,
      isOverdue: false,
    };
  }

  if (elapsed >= 3) {
    return {
      orderDateIso,
      businessDaysElapsed: elapsed,
      priority: 'due_soon',
      priorityRank: 1,
      shortLabel: `ควรออกวันนี้ (${elapsed}/7 วัน)`,
      detailLabel: `วันทำการที่ ${elapsed} จาก 7 วัน (เข้าช่วงส่ง 3–7 วันทำการ)`,
      isOverdue: false,
    };
  }

  return {
    orderDateIso,
    businessDaysElapsed: elapsed,
    priority: 'normal',
    priorityRank: 2,
    shortLabel: `ปกติ (${elapsed}/7 วัน)`,
    detailLabel: `วันทำการที่ ${elapsed} จาก 7 วัน (เติมเต็มเที่ยวรถได้)`,
    isOverdue: false,
  };
}

export function extractOrderNoteFlags(buyerNote?: string, sellerNote?: string): OrderNoteFlags {
  const combined = `${buyerNote || ''} ${sellerNote || ''}`.toLowerCase();
  return {
    needsTaxInvoice:
      combined.includes('ใบกำกับภาษี') ||
      combined.includes('บิลแวต') ||
      combined.includes('tax invoice') ||
      combined.includes('เลขผู้เสียภาษี') ||
      combined.includes('ออกบิล'),
    weekdayOfficeHoursOnly:
      (combined.includes('จันทร์') && combined.includes('ศุกร์')) ||
      combined.includes('เวลาราชการ') ||
      combined.includes('หยุดเสาร์') ||
      combined.includes('เสาร์-อาทิตย์') ||
      combined.includes('8:30') ||
      combined.includes('08:30') ||
      combined.includes('16:00') ||
      combined.includes('17:00') ||
      combined.includes('ออฟฟิศ'),
    callBeforeDelivery:
      combined.includes('โทรก่อน') ||
      combined.includes('โทรแจ้ง') ||
      combined.includes('ติดต่อก่อน'),
  };
}

export function enrichOnlineOrderRow(
  row: OnlineOrderRawRow,
  skuRules: SkuPackRule[] = DEFAULT_SKU_PACK_RULES
): OnlineOrderRawRow {
  // Piggyback sales orders (Motocycle & Preorder) enter quantities directly in individual packs/units (1:1), never Shopee x10 bundles
  const packInfo = isPiggybackSalesRow(row)
    ? { packsPerUnit: 1, isNonWater: false, matchedBy: 'default' as const }
    : resolveSkuPackInfo(row.sku, row.productName, skuRules);
  const qty = Math.max(1, Number(row.quantity) || 1);
  const hasSci = isScientificNotationOrderId(row.orderNumber);
  return {
    ...row,
    quantity: qty,
    packsPerUnit: packInfo.packsPerUnit,
    totalPacks: packInfo.isNonWater ? 0 : qty * packInfo.packsPerUnit,
    isNonWater: packInfo.isNonWater,
    hasScientificOrderId: hasSci,
    orderGroupKey: buildOrderGroupKey(row.orderNumber, row.recipientName, row.postalCode),
  };
}

export function getOnlineStatusLabelThai(status?: OnlineDeliveryStatus | string): string {
  switch (status) {
    case 'delivering':
      return 'กำลังจัดส่ง';
    case 'completed':
      return 'จัดส่งสำเร็จ';
    case 'cancelled':
      return 'ยกเลิก';
    case 'deferred':
      return 'งานค้าง (เลื่อนส่ง)';
    case 'carryover':
      return 'ยกยอดจากวันก่อน';
    case 'mc_inbox':
      return 'รอดึงเข้าแผน (งานพ่วง)';
    case 'unassigned':
      return 'รอจัดแผน';
    case 'pending':
    default:
      return 'รอจัดส่ง';
  }
}

export function parseOnlineStatusFromThai(raw?: string): OnlineDeliveryStatus {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'completed' || s.includes('สำเร็จ') || s.includes('เรียบร้อย')) return 'completed';
  if (s === 'delivering' || s === 'shipped' || s.includes('กำลังจัดส่ง')) return 'delivering';
  if (s === 'cancelled' || s.includes('ยกเลิก')) return 'cancelled';
  if (s === 'deferred' || s.includes('งานค้าง') || s.includes('เลื่อนส่ง')) return 'deferred';
  if (s === 'carryover' || s.includes('ยกยอด')) return 'carryover';
  if (
    s === 'mc_inbox' ||
    s.includes('รอดึงเข้าแผน') ||
    s.includes('งานเซลล์มอเตอร์ไซค์') ||
    s.includes('งานพ่วง')
  ) {
    return 'mc_inbox';
  }
  if (s === 'unassigned' || s.includes('รอจัดแผน')) {
    return 'unassigned';
  }
  return 'pending';
}

export interface MergedOnlineUploadResult {
  mergedRows: OnlineOrderRawRow[];
  existingCarryoverRowCount: number;
  matchedExistingCount: number;
  missingFromUploadRowCount: number;
  missingFromUploadOrderCount: number;
  unmaskUpgradeCount: number;
  newUploadedRowCount: number;
}

/**
 * Merges already-saved rows for a delivery date (including carryover backlog from previous day)
 * with a newly uploaded BigSeller file so dispatchers can auto-route everything together immediately:
 * - Deduplicates repeated order+SKU lines (prevents double-counting packs)
 * - Auto-upgrades previously masked (****) saved rows when the new file has unmasked address/postalCode
 * - Flags saved pending/carryover rows that do NOT appear in the newly uploaded In-Process file
 */
export function mergeSavedAndUploadedOnlineRows(
  savedRowsForDate: OnlineOrderRawRow[],
  uploadedRows: OnlineOrderRawRow[],
  planDate: string,
  skuRules: SkuPackRule[] = DEFAULT_SKU_PACK_RULES
): MergedOnlineUploadResult {
  const enrichedSaved = savedRowsForDate.map((r) => enrichOnlineOrderRow(r, skuRules));
  if (uploadedRows.length === 0) {
    return {
      mergedRows: enrichedSaved.map((r) => ({ ...r, missingFromLatestUpload: false })),
      existingCarryoverRowCount: enrichedSaved.filter(
        (r) => parseCarryoverMeta(r.sellerNote, r.deliveryStatus).isCarryover
      ).length,
      matchedExistingCount: 0,
      missingFromUploadRowCount: 0,
      missingFromUploadOrderCount: 0,
      unmaskUpgradeCount: 0,
      newUploadedRowCount: 0,
    };
  }

  const enrichedUploaded = uploadedRows.map((r) => enrichOnlineOrderRow(r, skuRules));

  // Build quick lookup indices for uploaded rows
  const uploadByDedupKey = new Map<string, OnlineOrderRawRow>();
  const uploadByOrderSku = new Map<string, OnlineOrderRawRow>();
  const uploadOrderNumbers = new Set<string>();

  for (const up of enrichedUploaded) {
    const cleanOrd = String(up.orderNumber || '').trim().toUpperCase();
    const cleanSku = String(up.sku || '').trim().toUpperCase();
    uploadOrderNumbers.add(cleanOrd);
    const dedupKey = buildOnlineRowDedupKey(
      planDate,
      up.orderNumber,
      up.sku,
      up.productName,
      up.recipientName,
      up.postalCode
    );
    if (!uploadByDedupKey.has(dedupKey)) {
      uploadByDedupKey.set(dedupKey, up);
    }
    const osKey = `${cleanOrd}|${cleanSku}`;
    if (!uploadByOrderSku.has(osKey)) {
      uploadByOrderSku.set(osKey, up);
    }
  }

  const consumedUploadDedupKeys = new Set<string>();
  const mergedRows: OnlineOrderRawRow[] = [];
  const missingOrderSet = new Set<string>();
  let existingCarryoverRowCount = 0;
  let matchedExistingCount = 0;
  let missingFromUploadRowCount = 0;
  let unmaskUpgradeCount = 0;

  for (const sv of enrichedSaved) {
    if (parseCarryoverMeta(sv.sellerNote, sv.deliveryStatus).isCarryover) {
      existingCarryoverRowCount++;
    }
    const cleanOrd = String(sv.orderNumber || '').trim().toUpperCase();
    const cleanSku = String(sv.sku || '').trim().toUpperCase();
    const svDedupKey = buildOnlineRowDedupKey(
      planDate,
      sv.orderNumber,
      sv.sku,
      sv.productName,
      sv.recipientName,
      sv.postalCode
    );
    const osKey = `${cleanOrd}|${cleanSku}`;

    const directMatch = uploadByDedupKey.get(svDedupKey);
    const orderSkuMatch = uploadByOrderSku.get(osKey);

    if (directMatch) {
      consumedUploadDedupKeys.add(svDedupKey);
      matchedExistingCount++;
      mergedRows.push({
        ...sv,
        // Upgrade phone/address/notes if upload has cleaner data
        phone: sv.phone && !/^\*+$/.test(sv.phone) ? sv.phone : directMatch.phone,
        address: sv.address && !/^\*+$/.test(sv.address) ? sv.address : directMatch.address,
        missingFromLatestUpload: false,
      });
    } else if (sv.isMasked && orderSkuMatch && !orderSkuMatch.isMasked) {
      const matchDedup = buildOnlineRowDedupKey(
        planDate,
        orderSkuMatch.orderNumber,
        orderSkuMatch.sku,
        orderSkuMatch.productName,
        orderSkuMatch.recipientName,
        orderSkuMatch.postalCode
      );
      consumedUploadDedupKeys.add(matchDedup);
      unmaskUpgradeCount++;
      matchedExistingCount++;
      mergedRows.push(
        enrichOnlineOrderRow(
          {
            ...sv,
            recipientName: orderSkuMatch.recipientName || sv.recipientName,
            phone: orderSkuMatch.phone || sv.phone,
            rawPhone: orderSkuMatch.rawPhone || sv.rawPhone,
            address: orderSkuMatch.address || sv.address,
            city: orderSkuMatch.city || sv.city,
            postalCode: orderSkuMatch.postalCode,
            rawPostalCode: orderSkuMatch.rawPostalCode,
            isMasked: false,
            buyerNote: orderSkuMatch.buyerNote || sv.buyerNote,
            sellerNote: orderSkuMatch.sellerNote || sv.sellerNote,
            missingFromLatestUpload: false,
          },
          skuRules
        )
      );
    } else {
      // Saved row is NOT in the newly uploaded file.
      // Only flag active waiting orders (carryover / pending); completed/delivering/cancelled won't be in In Process.
      const isInProcessCheckable =
        sv.deliveryStatus === 'carryover' || sv.deliveryStatus === 'pending';
      const orderAppearsAtAll = uploadOrderNumbers.has(cleanOrd);
      const isMissing = isInProcessCheckable && !orderAppearsAtAll;
      if (isMissing) {
        missingFromUploadRowCount++;
        missingOrderSet.add(sv.orderGroupKey || sv.orderNumber);
      }
      mergedRows.push({
        ...sv,
        missingFromLatestUpload: isMissing,
      });
    }
  }

  let newUploadedRowCount = 0;
  const seenAddedKeys = new Set<string>();
  for (const up of enrichedUploaded) {
    const dedupKey = buildOnlineRowDedupKey(
      planDate,
      up.orderNumber,
      up.sku,
      up.productName,
      up.recipientName,
      up.postalCode
    );
    if (consumedUploadDedupKeys.has(dedupKey) || seenAddedKeys.has(dedupKey)) {
      continue;
    }
    seenAddedKeys.add(dedupKey);
    newUploadedRowCount++;
    mergedRows.push({
      ...up,
      planDate,
      missingFromLatestUpload: false,
    });
  }

  return {
    mergedRows,
    existingCarryoverRowCount,
    matchedExistingCount,
    missingFromUploadRowCount,
    missingFromUploadOrderCount: missingOrderSet.size,
    unmaskUpgradeCount,
    newUploadedRowCount,
  };
}

export interface PostalCodeRouteGroup {
  postalCode: string; // 5-digit zip or 'MASKED'
  displayLabel: string;
  isMasked: boolean;
  districts: string[];
  orders: OnlineGroupedOrder[];
  rawRowCount: number;
  totalQuantity: number; // Raw sets
  totalPacks: number; // Real packs
  criticalCount: number;
  dueSoonCount: number;
  taxInvoiceCount: number;
  platforms: Record<string, number>;
  skuSummary: Array<{ sku: string; productName: string; quantity: number; packs: number }>;
  suggestedZone: string;
}

export interface PlannedTruckTrip {
  tripId: string; // e.g., "สายออนไลน์ A (โซนตะวันออก...) · คันที่ 1"
  baseZone: string;
  tripIndex: number;
  vehicleId: string;
  vehiclePlate: string;
  driverName: string;
  matchReason: TripVehicleMatchReason;
  matchLabel: string;
  maxStops: number;
  maxPacks: number;
  orders: OnlineGroupedOrder[];
  stopCount: number;
  totalPacks: number;
  totalUnits: number;
  criticalCount: number;
  dueSoonCount: number;
  normalCount: number;
  taxInvoiceCount: number;
  postalCodes: string[];
  districts: string[];
  skuSummary: Array<{ sku: string; productName: string; units: number; packs: number }>;
  stopsRatio: number;
  packsRatio: number;
  isOverStops: boolean;
  isOverPacks: boolean;
}

export interface SalesRoundVehicleSlot {
  slotKey: string;
  roundName: SalesDeliveryRoundName;
  slotIndex: number;
  vehicle?: FleetVehicle;
  trip?: PlannedTruckTrip;
  isEmpty: boolean;
  isOverflow: boolean;
  isOffRosterVehicle: boolean;
}

export interface SalesRoundSlotGroup {
  roundName: SalesDeliveryRoundName;
  roundIndex: number;
  dailyVehicleQuota: number;
  occupiedCount: number;
  vacantCount: number;
  overflowCount: number;
  totalOrders: number;
  totalPacks: number;
  slots: SalesRoundVehicleSlot[];
}

function matchVehicleByDriverOrPlate(
  driverText: string,
  fleetVehicles: FleetVehicle[]
): FleetVehicle | undefined {
  const norm = String(driverText || '').trim().toLowerCase();
  if (!norm) return undefined;
  return fleetVehicles.find(
    (v) =>
      String(v.driverName || '').trim().toLowerCase() === norm ||
      String(v.plateNumber || '').trim().toLowerCase() === norm
  );
}

function buildSingleOrderSalesTrip(params: {
  tripId: string;
  roundName: SalesDeliveryRoundName;
  tripIndex: number;
  order: OnlineGroupedOrder;
  chosenVehicle?: FleetVehicle;
  fallbackDriverName?: string;
  matchReason: TripVehicleMatchReason;
  matchLabel: string;
  defaultMaxPacks: number;
}): PlannedTruckTrip {
  const {
    tripId,
    roundName,
    tripIndex,
    order,
    chosenVehicle,
    fallbackDriverName = '',
    matchReason,
    matchLabel,
    defaultMaxPacks,
  } = params;

  // Strictly 1 order per 1 trip in Sales Delivery Plan
  const maxStops = 1;
  const maxPacks = chosenVehicle?.maxPacksPerDay ?? defaultMaxPacks;
  const orders = [order];

  const totalPacks = order.totalPacks;
  const totalUnits = order.totalQuantity;
  const criticalCount = order.sla.priority === 'critical' || order.sla.isOverdue ? 1 : 0;
  const dueSoonCount = !criticalCount && order.sla.priority === 'due_soon' ? 1 : 0;
  const normalCount = !criticalCount && !dueSoonCount ? 1 : 0;
  const taxInvoiceCount = order.noteFlags?.needsTaxInvoice ? 1 : 0;

  const postalCodes =
    order.postalCode && order.postalCode !== 'MASKED' && order.postalCode !== 'UNKNOWN'
      ? [order.postalCode]
      : [];
  const districts: string[] = [];
  if (order.city && !/^\*+$/.test(order.city)) {
    const cleanCity = order.city.split('/')[0].trim();
    if (cleanCity) districts.push(cleanCity);
  }

  const skuMap = new Map<string, { sku: string; productName: string; units: number; packs: number }>();
  for (const item of order.items) {
    const key = (item.sku || item.productName || 'UNKNOWN').trim();
    const prev = skuMap.get(key);
    if (prev) {
      prev.units += item.quantity;
      prev.packs += item.totalPacks;
    } else {
      skuMap.set(key, {
        sku: item.sku || key,
        productName: item.productName || key,
        units: item.quantity,
        packs: item.totalPacks,
      });
    }
  }

  const stopCount = 1;
  const stopsRatio = stopCount / maxStops;
  const packsRatio = maxPacks > 0 ? totalPacks / maxPacks : 0;

  return {
    tripId,
    baseZone: roundName,
    tripIndex,
    vehicleId: chosenVehicle?.id || '',
    vehiclePlate: chosenVehicle?.plateNumber || '',
    driverName: chosenVehicle?.driverName || fallbackDriverName || '',
    matchReason,
    matchLabel,
    maxStops,
    maxPacks,
    orders,
    stopCount,
    totalPacks,
    totalUnits,
    criticalCount,
    dueSoonCount,
    normalCount,
    taxInvoiceCount,
    postalCodes,
    districts,
    skuSummary: Array.from(skuMap.values()).sort((a, b) => b.packs - a.packs),
    stopsRatio,
    packsRatio,
    isOverStops: stopCount > maxStops,
    isOverPacks: totalPacks > maxPacks,
  };
}

/**
 * Plans Sales Delivery trips using a 4-Round × Active Daily Vehicles matrix:
 * - Strictly 1 order per 1 trip slot within a round (maxStops = 1)
 * - A single vehicle can run across all 4 rounds (Round 1, 2, 3, 4) in the same day
 * - If assigned orders in a round exceed today's active vehicles, overflow trips are preserved with a clear warning
 */
export function planSalesRoundTrips(params: {
  waterOrders: OnlineGroupedOrder[];
  fleetVehicles: FleetVehicle[];
  unavailableVehicleIds?: string[];
  defaultMaxStops?: number;
  defaultMaxPacks?: number;
  orderTripOverrides?: Record<string, string>;
  tripVehicleOverrides?: Record<string, string>;
  ignorePersistedDraftAssignments?: boolean;
}): PlannedTruckTrip[] {
  const {
    waterOrders,
    fleetVehicles,
    unavailableVehicleIds = [],
    defaultMaxPacks = DEFAULT_VEHICLE_MAX_PACKS,
    orderTripOverrides = {},
    tripVehicleOverrides = {},
    ignorePersistedDraftAssignments = false,
  } = params;

  const unavailableSet = new Set(unavailableVehicleIds);
  const availableFleet = fleetVehicles
    .filter((v) => v.status === 'active' && !unavailableSet.has(v.id))
    .sort((a, b) => a.plateNumber.localeCompare(b.plateNumber, 'th'));
  const availableFleetIdSet = new Set(availableFleet.map((v) => v.id));

  const fleetById = new Map<string, FleetVehicle>();
  for (const v of fleetVehicles) {
    fleetById.set(v.id, v);
  }

  interface OrderRoundIntent {
    order: OnlineGroupedOrder;
    roundName: SalesDeliveryRoundName;
    preferredVehicleId: string;
    fallbackDriverName: string;
    isExplicitOverride: boolean;
  }

  const roundBuckets = new Map<SalesDeliveryRoundName, OrderRoundIntent[]>();
  for (const roundName of SALES_DELIVERY_ROUNDS) {
    roundBuckets.set(roundName, []);
  }

  for (const ord of waterOrders) {
    const isLockedStatus =
      ord.deliveryStatus === 'delivering' || ord.deliveryStatus === 'completed';
    const rawOverride = orderTripOverrides[ord.orderGroupKey];
    const parsedOverride = parseSalesSlotTripId(rawOverride);
    const persistedRound =
      !ignorePersistedDraftAssignments || isLockedStatus
        ? resolveSalesDeliveryRound(ord.assignedRoute)
        : null;

    const chosenRound =
      parsedOverride.roundName || persistedRound || suggestSalesRoundForOrder(ord);

    // Resolve preferred vehicle (override composite tripId -> tripVehicleOverrides -> persisted driver/plate)
    let preferredVehicleId = '';
    let fallbackDriverName = '';
    let isExplicitOverride = false;

    if (parsedOverride.vehicleId && fleetById.has(parsedOverride.vehicleId)) {
      preferredVehicleId = parsedOverride.vehicleId;
      isExplicitOverride = true;
    } else if (rawOverride && tripVehicleOverrides[rawOverride] && fleetById.has(tripVehicleOverrides[rawOverride])) {
      preferredVehicleId = tripVehicleOverrides[rawOverride];
      isExplicitOverride = true;
    } else if (!ignorePersistedDraftAssignments || isLockedStatus) {
      const persistedDrv = String(ord.assignedDriver || '').trim();
      if (persistedDrv) {
        fallbackDriverName = persistedDrv;
        const matchedVeh = matchVehicleByDriverOrPlate(persistedDrv, fleetVehicles);
        if (matchedVeh) {
          preferredVehicleId = matchedVeh.id;
        }
      }
    }

    roundBuckets.get(chosenRound)!.push({
      order: ord,
      roundName: chosenRound,
      preferredVehicleId,
      fallbackDriverName,
      isExplicitOverride,
    });
  }

  const trips: PlannedTruckTrip[] = [];

  SALES_DELIVERY_ROUNDS.forEach((roundName) => {
    const intents = roundBuckets.get(roundName) || [];
    if (intents.length === 0) return;

    // Sort deterministically: explicit/locked & carryover & urgent first
    intents.sort((a, b) => {
      if (a.isExplicitOverride !== b.isExplicitOverride) return a.isExplicitOverride ? -1 : 1;
      const aHasPref = a.preferredVehicleId ? 1 : 0;
      const bHasPref = b.preferredVehicleId ? 1 : 0;
      if (aHasPref !== bHasPref) return bHasPref - aHasPref;
      const aCarry = a.order.carryoverMeta.isCarryover
        ? Math.max(1, a.order.carryoverMeta.round)
        : 0;
      const bCarry = b.order.carryoverMeta.isCarryover
        ? Math.max(1, b.order.carryoverMeta.round)
        : 0;
      if (aCarry !== bCarry) return bCarry - aCarry;
      if (a.order.sla.priorityRank !== b.order.sla.priorityRank) {
        return a.order.sla.priorityRank - b.order.sla.priorityRank;
      }
      return a.order.orderNumber.localeCompare(b.order.orderNumber);
    });

    // Track vehicles already occupied in THIS round (each vehicle max 1 order per round)
    const occupiedVehicleIdsInRound = new Set<string>();
    const assignedSlots = new Map<
      string,
      {
        order: OnlineGroupedOrder;
        vehicle?: FleetVehicle;
        fallbackDriverName: string;
        matchReason: TripVehicleMatchReason;
        matchLabel: string;
      }
    >();
    const unplaced: OrderRoundIntent[] = [];

    // Pass 1: Honor preferred/persisted vehicle if not yet occupied in THIS round
    for (const intent of intents) {
      const prefId = intent.preferredVehicleId;
      if (prefId && fleetById.has(prefId) && !occupiedVehicleIdsInRound.has(prefId)) {
        const veh = fleetById.get(prefId)!;
        const isInTodayFleet = availableFleetIdSet.has(prefId);
        occupiedVehicleIdsInRound.add(prefId);
        assignedSlots.set(prefId, {
          order: intent.order,
          vehicle: veh,
          fallbackDriverName: intent.fallbackDriverName,
          matchReason: intent.isExplicitOverride
            ? 'manual'
            : isInTodayFleet
            ? 'route_primary'
            : 'manual',
          matchLabel: intent.isExplicitOverride
            ? 'กำหนดรถเอง'
            : isInTodayFleet
            ? 'รถที่บันทึกไว้'
            : 'รถนอกตารางวันนี้',
        });
      } else {
        unplaced.push(intent);
      }
    }

    // Pass 2: Place remaining orders onto free active daily vehicles in THIS round (1 order = 1 truck)
    const overflowIntents: OrderRoundIntent[] = [];
    for (const intent of unplaced) {
      const roundMatchedVeh = availableFleet.find(
        (v) =>
          !occupiedVehicleIdsInRound.has(v.id) &&
          (v.assignedRoutes || []).some((rt) => resolveSalesDeliveryRound(rt) === roundName)
      );
      const freeVeh =
        roundMatchedVeh || availableFleet.find((v) => !occupiedVehicleIdsInRound.has(v.id));

      if (freeVeh) {
        occupiedVehicleIdsInRound.add(freeVeh.id);
        assignedSlots.set(freeVeh.id, {
          order: intent.order,
          vehicle: freeVeh,
          fallbackDriverName: intent.fallbackDriverName,
          matchReason: roundMatchedVeh ? 'route_primary' : 'overflow_free',
          matchLabel: roundMatchedVeh ? 'รถประจำรอบ' : 'รถงานเซลล์พร้อมวิ่ง',
        });
      } else {
        overflowIntents.push(intent);
      }
    }

    // Emit occupied trips ordered cleanly by daily fleet order, then off-roster persisted vehicles, then overflow
    let tripSeqInRound = 0;

    for (const veh of availableFleet) {
      const slot = assignedSlots.get(veh.id);
      if (!slot) continue;
      tripSeqInRound++;
      const tripId = buildSalesSlotTripId(roundName, veh.id);
      const manualOverrideVehId = tripVehicleOverrides[tripId];
      const finalVeh =
        manualOverrideVehId && fleetById.has(manualOverrideVehId)
          ? fleetById.get(manualOverrideVehId)!
          : veh;
      trips.push(
        buildSingleOrderSalesTrip({
          tripId,
          roundName,
          tripIndex: tripSeqInRound,
          order: slot.order,
          chosenVehicle: finalVeh,
          fallbackDriverName: slot.fallbackDriverName,
          matchReason: slot.matchReason,
          matchLabel: slot.matchLabel,
          defaultMaxPacks,
        })
      );
    }

    // Off-roster vehicles that already have persisted orders in this round
    for (const [vehId, slot] of assignedSlots.entries()) {
      if (availableFleetIdSet.has(vehId)) continue;
      tripSeqInRound++;
      trips.push(
        buildSingleOrderSalesTrip({
          tripId: buildSalesSlotTripId(roundName, vehId),
          roundName,
          tripIndex: tripSeqInRound,
          order: slot.order,
          chosenVehicle: slot.vehicle,
          fallbackDriverName: slot.fallbackDriverName,
          matchReason: slot.matchReason,
          matchLabel: slot.matchLabel,
          defaultMaxPacks,
        })
      );
    }

    // Overflow orders (exceeded active daily vehicles in this round)
    overflowIntents.forEach((intent, ovIdx) => {
      tripSeqInRound++;
      trips.push(
        buildSingleOrderSalesTrip({
          tripId: buildSalesSlotTripId(roundName, `overflow-${ovIdx + 1}`),
          roundName,
          tripIndex: tripSeqInRound,
          order: intent.order,
          chosenVehicle: undefined,
          fallbackDriverName: intent.fallbackDriverName,
          matchReason: 'unassigned',
          matchLabel: 'เกินจำนวนรถวิ่งวันนี้',
          defaultMaxPacks,
        })
      );
    });
  });

  return trips;
}

/**
 * Builds the 4-Round × Daily Active Vehicles slot matrix for the Assigned view:
 * Every round displays 1 slot per active daily vehicle (both occupied 1/1 and vacant 0/1)
 * plus any persisted off-roster or overflow trips.
 */
export function buildSalesRoundSlotGroups(params: {
  plannedTrips: PlannedTruckTrip[];
  fleetVehicles: FleetVehicle[];
  unavailableVehicleIds?: string[];
}): SalesRoundSlotGroup[] {
  const { plannedTrips, fleetVehicles, unavailableVehicleIds = [] } = params;
  const unavailableSet = new Set(unavailableVehicleIds);
  const availableFleet = fleetVehicles
    .filter((v) => v.status === 'active' && !unavailableSet.has(v.id))
    .sort((a, b) => a.plateNumber.localeCompare(b.plateNumber, 'th'));
  const availableFleetIdSet = new Set(availableFleet.map((v) => v.id));

  return SALES_DELIVERY_ROUNDS.map((roundName, roundIndex) => {
    const roundTrips = plannedTrips.filter(
      (t) => resolveSalesDeliveryRound(t.baseZone || t.tripId) === roundName
    );
    const tripByVehicleId = new Map<string, PlannedTruckTrip>();
    const extraTrips: PlannedTruckTrip[] = [];

    for (const trip of roundTrips) {
      if (trip.vehicleId && !tripByVehicleId.has(trip.vehicleId)) {
        tripByVehicleId.set(trip.vehicleId, trip);
      } else {
        extraTrips.push(trip);
      }
    }

    const slots: SalesRoundVehicleSlot[] = [];

    // 1. One slot for every active daily vehicle (occupied OR vacant)
    availableFleet.forEach((vehicle, idx) => {
      const matchedTrip = tripByVehicleId.get(vehicle.id);
      slots.push({
        slotKey: buildSalesSlotTripId(roundName, vehicle.id),
        roundName,
        slotIndex: idx + 1,
        vehicle,
        trip: matchedTrip,
        isEmpty: !matchedTrip,
        isOverflow: false,
        isOffRosterVehicle: false,
      });
    });

    // 2. Any occupied trip whose vehicle is off-roster (disabled/maintenance)
    for (const [vehId, trip] of tripByVehicleId.entries()) {
      if (availableFleetIdSet.has(vehId)) continue;
      const offVeh = fleetVehicles.find((v) => v.id === vehId);
      slots.push({
        slotKey: trip.tripId,
        roundName,
        slotIndex: slots.length + 1,
        vehicle: offVeh,
        trip,
        isEmpty: false,
        isOverflow: false,
        isOffRosterVehicle: true,
      });
    }

    // 3. Overflow trips (more orders in this round than active daily vehicles)
    extraTrips.forEach((trip) => {
      slots.push({
        slotKey: trip.tripId,
        roundName,
        slotIndex: slots.length + 1,
        vehicle: undefined,
        trip,
        isEmpty: false,
        isOverflow: true,
        isOffRosterVehicle: false,
      });
    });

    const occupiedCount = slots.filter((s) => !s.isEmpty && !s.isOverflow).length;
    const vacantCount = slots.filter((s) => s.isEmpty).length;
    const overflowCount = slots.filter((s) => s.isOverflow).length;
    const totalOrders = roundTrips.reduce((s, t) => s + t.stopCount, 0);
    const totalPacks = roundTrips.reduce((s, t) => s + t.totalPacks, 0);

    return {
      roundName,
      roundIndex: roundIndex + 1,
      dailyVehicleQuota: availableFleet.length,
      occupiedCount,
      vacantCount,
      overflowCount,
      totalOrders,
      totalPacks,
      slots,
    };
  });
}

export const SAMPLE_ONLINE_CSV_PATH =
  '/assets/aistudio/Order-SKU-inprocess20260715090107415_3a457049.csv';

/**
 * Common Thai postal code area hints (Bangkok & Samut Prakan focus)
 * Used alongside district names parsed directly from the uploaded CSV.
 */
const POSTAL_ZONE_HINTS: Record<string, string> = {
  '10100': 'โซนพระนคร-ป้อมปราบ-สัมพันธวงศ์',
  '10110': 'โซนวัฒนา-คลองเตย',
  '10120': 'โซนยานนาวา-บางคอแหลม-สาทร',
  '10130': 'โซนพระประแดง (สมุทรปราการ)',
  '10140': 'โซนราษฎร์บูรณะ-ทุ่งครุ',
  '10150': 'โซนบางขุนเทียน-จอมทอง-บางบอน',
  '10160': 'โซนภาษีเจริญ-บางแค-หนองแขม',
  '10170': 'โซนตลิ่งชัน-ทวีวัฒนา',
  '10200': 'โซนพระนคร',
  '10210': 'โซนหลักสี่-ดอนเมือง',
  '10220': 'โซนบางเขน-สายไหม',
  '10230': 'โซนลาดพร้าว-คันนายาว-บึงกุ่ม',
  '10240': 'โซนบางกะปิ-บึงกุ่ม-สะพานสูง',
  '10250': 'โซนสวนหลวง-ประเวศ',
  '10260': 'โซนบางนา-พระโขนง',
  '10270': 'โซนเมืองสมุทรปราการ',
  '10280': 'โซนบางปู-เมืองสมุทรปราการ',
  '10290': 'โซนพระสมุทรเจดีย์',
  '10300': 'โซนดุสิต',
  '10310': 'โซนวังทองหลาง-ห้วยขวาง',
  '10320': 'โซนห้วยขวาง-ดินแดง',
  '10330': 'โซนปทุมวัน',
  '10400': 'โซนราชเทวี-พญาไท-ดินแดง',
  '10500': 'โซนบางรัก',
  '10510': 'โซนคลองสามวา-มีนบุรี',
  '10520': 'โซนลาดกระบัง',
  '10530': 'โซนหนองจอก',
  '10540': 'โซนบางพลี-บางเสาธง (สมุทรปราการ)',
  '10560': 'โซนบางบ่อ (สมุทรปราการ)',
  '10600': 'โซนธนบุรี-คลองสาน-บางกอกใหญ่',
  '10700': 'โซนบางกอกน้อย-บางพลัด',
  '10800': 'โซนบางซื่อ',
  '10900': 'โซนจตุจักร',
};

export function getSuggestedZoneForPostalCode(postalCode: string): string {
  if (postalCode === 'MASKED') return 'รอข้อมูลรหัสไปรษณีย์ (ปกปิด)';
  return POSTAL_ZONE_HINTS[postalCode] || `สายรหัสไปรษณีย์ ${postalCode}`;
}

/**
 * Decodes an ArrayBuffer from an uploaded CSV file, automatically detecting
 * UTF-8 (with or without BOM) vs Windows-874 / TIS-620 Thai encoding.
 */
export function decodeCsvBuffer(buffer: ArrayBuffer): { text: string; encoding: 'utf-8' | 'windows-874' } {
  const bytes = new Uint8Array(buffer);
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    const utf8Text = new TextDecoder('utf-8').decode(bytes.subarray(3));
    return { text: utf8Text, encoding: 'utf-8' };
  }

  const utf8Text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  const replacementCount = (utf8Text.match(/\uFFFD/g) || []).length;

  if (replacementCount > 0) {
    try {
      const thaiText = new TextDecoder('windows-874').decode(bytes);
      return { text: thaiText, encoding: 'windows-874' };
    } catch {
      return { text: utf8Text, encoding: 'utf-8' };
    }
  }

  return { text: utf8Text, encoding: 'utf-8' };
}

/**
 * Standard RFC-4180 CSV parser supporting quoted fields, embedded commas, and newlines.
 */
export function parseCsvMatrix(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    if (inQuotes) {
      if (ch === '"' && csvText[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(current);
        current = '';
      } else if (ch === '\r') {
        // ignore CR
      } else if (ch === '\n') {
        row.push(current);
        rows.push(row);
        row = [];
        current = '';
      } else {
        current += ch;
      }
    }
  }

  if (current.length > 0 || row.length > 0) {
    row.push(current);
    rows.push(row);
  }

  return rows.filter((r) => r.some((cell) => cell.trim() !== ''));
}

function cleanStrayTrailingParen(val: string): string {
  const trimmed = val.trim();
  if (!trimmed) return '';
  if (trimmed.endsWith(')') && !trimmed.includes('(')) {
    return trimmed.slice(0, -1).trim();
  }
  const openCount = (trimmed.match(/\(/g) || []).length;
  const closeCount = (trimmed.match(/\)/g) || []).length;
  if (trimmed.endsWith(')') && closeCount === openCount + 1) {
    return trimmed.slice(0, -1).trim();
  }
  return trimmed;
}

function cleanOnlinePhone(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || /^\*+$/.test(trimmed)) return trimmed;
  // Preserve scientific notation phone string cleanly as warning rather than corrupting digits
  if (/^\d+(?:\.\d+)?e[+-]?\d+$/i.test(trimmed)) return trimmed;
  const cleaned = trimmed.replace(/^\(\+?66\)\s*/, '0').replace(/^\+66\s*/, '0');
  const digitsOnly = cleaned.replace(/\D/g, '');
  if (digitsOnly.startsWith('660') && digitsOnly.length === 12) {
    return `0${digitsOnly.slice(3)}`;
  }
  if (digitsOnly.startsWith('66') && (digitsOnly.length === 11 || digitsOnly.length === 10)) {
    return `0${digitsOnly.slice(2)}`;
  }
  if (digitsOnly.startsWith('00') && digitsOnly.length === 11) {
    return digitsOnly.slice(1);
  }
  return normalizeThaiPhone(cleaned);
}

function extractPostalCode(rawZip: string, address: string): { postalCode: string; isMasked: boolean } {
  const cleanZip = rawZip.trim();
  const directMatch = cleanZip.match(/\b([1-9]\d{4})\b/);
  if (directMatch) {
    return { postalCode: directMatch[1], isMasked: false };
  }
  const addrMatch = address.match(/\b([1-9]\d{4})\b(?!.*\b[1-9]\d{4}\b)/);
  if (addrMatch) {
    return { postalCode: addrMatch[1], isMasked: false };
  }
  return { postalCode: 'MASKED', isMasked: true };
}

export function parseOnlineOrdersFromMatrix(
  rawMatrix: unknown[][],
  skuRules: SkuPackRule[] = DEFAULT_SKU_PACK_RULES
): {
  headers: string[];
  rows: OnlineOrderRawRow[];
} {
  const matrix: string[][] = rawMatrix
    .map((row) =>
      Array.isArray(row) ? row.map((cell) => String(cell ?? '').trim()) : []
    )
    .filter((row) => row.some((cell) => cell !== ''));

  if (matrix.length <= 1) {
    return { headers: matrix[0] || [], rows: [] };
  }

  const headerKeywords = [
    'หมายเลขคำสั่งซื้อ',
    'เลขที่คำสั่งซื้อ',
    'order',
    'ชื่อผู้รับ',
    'รหัสไปรษณีย์',
    'postal',
    'zip',
    'sku',
    'แพลตฟอร์ม',
  ];
  let headerRowIdx = 0;
  for (let rIdx = 0; rIdx < Math.min(5, matrix.length - 1); rIdx++) {
    const rowLower = matrix[rIdx].map((c) => c.toLowerCase());
    const hits = headerKeywords.filter((kw) =>
      rowLower.some((cell) => cell.includes(kw.toLowerCase()))
    ).length;
    if (hits >= 2) {
      headerRowIdx = rIdx;
      break;
    }
  }

  const headers = matrix[headerRowIdx].map((h) => h.trim());
  const dataRows = matrix.slice(headerRowIdx + 1);

  const findCol = (keywords: string[], fallbackIdx: number): number => {
    const idx = headers.findIndex((h) => {
      const lower = h.toLowerCase();
      return keywords.some((kw) => lower.includes(kw.toLowerCase()));
    });
    return idx !== -1 ? idx : fallbackIdx;
  };

  const colOrderNo = findCol(['หมายเลขคำสั่งซื้อ', 'order', 'เลขที่คำสั่งซื้อ'], 0);
  const colPlatform = findCol(['แพลตฟอร์ม', 'platform', 'ช่องทาง'], 1);
  const colRecipient = findCol(['ชื่อผู้รับ', 'recipient', 'ชื่อลูกค้า'], 2);
  const colPhone = findCol(['เบอร์โทรศัพท์', 'เบอร์โทร', 'phone', 'tel'], 3);
  const colAddress = findCol(['ที่อยู่รับสินค้า', 'ที่อยู่', 'address'], 4);
  const colCity = findCol(['เมือง', 'เขต', 'อำเภอ', 'city', 'district'], 5);
  const colBuyerNote = findCol(['หมายเหตุผู้ซื้อ', 'buyer'], 6);
  const colSellerNote = findCol(['หมายเหตุผู้ขาย', 'seller'], 7);
  const findOrderTimeCol = (): number => {
    const primaryKeywords = [
      'เวลาสั่งซื้อ',
      'เวลาที่สั่งซื้อ',
      'วันที่สั่งซื้อ',
      'วันสั่งซื้อ',
      'เวลาสร้างคำสั่งซื้อ',
      'เวลาสร้างออเดอร์',
      'order time',
      'order date',
      'create time',
      'created time',
      'order creation',
    ];
    const primaryIdx = headers.findIndex((h) => {
      const lower = h.toLowerCase();
      return primaryKeywords.some((kw) => lower.includes(kw));
    });
    if (primaryIdx !== -1) return primaryIdx;

    const excludedKeywords = ['จัดส่ง', 'อัปเดต', 'พิมพ์', 'ship', 'deliver', 'update', 'print'];
    const fallbackKeywords = ['เวลาชำระเงิน', 'เวลาสร้าง', 'paid time', 'time', 'date'];
    const fallbackIdx = headers.findIndex((h) => {
      const lower = h.toLowerCase();
      if (excludedKeywords.some((ex) => lower.includes(ex))) return false;
      return fallbackKeywords.some((kw) => lower.includes(kw));
    });
    return fallbackIdx !== -1 ? fallbackIdx : 8;
  };
  const colOrderTime = findOrderTimeCol();
  const colProduct = findCol(['ชื่อสินค้า', 'product', 'รายการสินค้า'], 9);
  const colSku = findCol(['sku', 'รหัสสินค้า'], 10);
  const colQty = findCol(['จำนวน', 'qty', 'quantity'], 11);
  const colZip = findCol(['รหัสไปรษณีย์', 'postal', 'zip'], 12);

  // Consolidate repeated identical SKU lines within the SAME order inside this upload
  // (e.g., Lazada orders that split 3 sets of IORA005-02 into 3 separate qty=1 lines)
  const consolidatedMap = new Map<string, OnlineOrderRawRow>();

  dataRows.forEach((cols, idx) => {
    const rawOrder = (cols[colOrderNo] || '').replace(/^'+/, '').trim();
    const rawPlatform = (cols[colPlatform] || '').trim() || 'ออนไลน์';
    const rawRecipient = cleanStrayTrailingParen(cols[colRecipient] || '');
    const rawPhone = (cols[colPhone] || '').replace(/^'+/, '').trim();
    const rawAddress = cleanStrayTrailingParen(cols[colAddress] || '');
    const rawCity = (cols[colCity] || '').trim();
    const rawBuyerNote = (cols[colBuyerNote] || '').trim();
    const rawSellerNote = (cols[colSellerNote] || '').trim();
    const rawOrderTime = (cols[colOrderTime] || '').replace(/^'+/, '').trim();
    const rawProduct = (cols[colProduct] || '').trim();
    const rawSku = (cols[colSku] || '').replace(/^'+/, '').trim();
    const qty = Math.max(1, parseInt((cols[colQty] || '1').replace(/[^0-9]/g, ''), 10) || 1);
    const rawPostalCode = (cols[colZip] || '').replace(/^'+/, '').trim();

    const { postalCode, isMasked } = extractPostalCode(rawPostalCode, rawAddress);
    const orderNumber = rawOrder || `ONLINE-${idx + 1}`;
    const orderGroupKey = buildOrderGroupKey(orderNumber, rawRecipient, postalCode);

    const consolidateKey = [
      orderGroupKey,
      rawSku.toUpperCase(),
      rawProduct.toLowerCase().slice(0, 60),
    ].join('|');

    const existing = consolidatedMap.get(consolidateKey);
    if (existing) {
      existing.quantity += qty;
      const enriched = enrichOnlineOrderRow(existing, skuRules);
      consolidatedMap.set(consolidateKey, enriched);
    } else {
      const baseRow: OnlineOrderRawRow = {
        rowIndex: idx + 1,
        orderNumber,
        platform: rawPlatform,
        recipientName: rawRecipient,
        phone: cleanOnlinePhone(rawPhone),
        rawPhone,
        address: rawAddress,
        city: rawCity,
        buyerNote: rawBuyerNote,
        sellerNote: rawSellerNote,
        orderTime: rawOrderTime,
        productName: rawProduct,
        sku: rawSku,
        quantity: qty,
        postalCode,
        rawPostalCode,
        isMasked,
      };
      consolidatedMap.set(consolidateKey, enrichOnlineOrderRow(baseRow, skuRules));
    }
  });

  return { headers, rows: Array.from(consolidatedMap.values()) };
}

export function parseOnlineOrdersFromCsv(
  csvText: string,
  skuRules: SkuPackRule[] = DEFAULT_SKU_PACK_RULES
): {
  headers: string[];
  rows: OnlineOrderRawRow[];
} {
  const matrix = parseCsvMatrix(csvText);
  return parseOnlineOrdersFromMatrix(matrix, skuRules);
}

/**
 * Unified parser supporting both Excel (.xlsx / .xls) and CSV (UTF-8 / Windows-874) files.
 */
export async function parseOnlineOrdersFromFileBuffer(
  buffer: ArrayBuffer,
  fileName: string,
  skuRules: SkuPackRule[] = DEFAULT_SKU_PACK_RULES
): Promise<{
  headers: string[];
  rows: OnlineOrderRawRow[];
  formatLabel: string;
}> {
  const lower = fileName.toLowerCase();
  const bytes = new Uint8Array(buffer);
  const isZipMagic =
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04;
  const isOleMagic =
    bytes.length >= 4 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0;
  const isExcel = lower.endsWith('.xlsx') || lower.endsWith('.xls') || isZipMagic || isOleMagic;

  if (isExcel) {
    const XLSX = await import('xlsx');
    const workbook = XLSX.read(buffer, { type: 'array' });
    let bestMatrix: unknown[][] = [];

    for (const sheetName of workbook.SheetNames) {
      const sheet = workbook.Sheets[sheetName];
      if (!sheet) continue;
      const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
        header: 1,
        raw: false,
        defval: '',
        dateNF: 'yyyy-mm-dd hh:mm:ss',
      });
      if (matrix.length > 1) {
        bestMatrix = matrix;
        break;
      }
      if (matrix.length > bestMatrix.length) {
        bestMatrix = matrix;
      }
    }

    const { headers, rows } = parseOnlineOrdersFromMatrix(bestMatrix, skuRules);
    const extLabel =
      lower.endsWith('.xls') && !lower.endsWith('.xlsx') ? 'EXCEL (XLS)' : 'EXCEL (XLSX)';
    return { headers, rows, formatLabel: extLabel };
  }

  const { text, encoding } = decodeCsvBuffer(buffer);
  const { headers, rows } = parseOnlineOrdersFromCsv(text, skuRules);
  return { headers, rows, formatLabel: `CSV (${encoding.toUpperCase()})` };
}

export function groupOnlineOrdersByPostalCode(
  rows: OnlineOrderRawRow[],
  options: {
    planDateIso?: string;
    skuRules?: SkuPackRule[];
  } = {}
): {
  groupedOrders: OnlineGroupedOrder[];
  waterOrders: OnlineGroupedOrder[];
  unassignedOrders: OnlineGroupedOrder[];
  deferredOrders: OnlineGroupedOrder[];
  cancelledOrders: OnlineGroupedOrder[];
  mcInboxOrders: OnlineGroupedOrder[];
  nonWaterOrders: OnlineGroupedOrder[];
  maskedOrders: OnlineGroupedOrder[];
  postalGroups: PostalCodeRouteGroup[];
} {
  const rules = options.skuRules || DEFAULT_SKU_PACK_RULES;
  const planDateIso =
    options.planDateIso || new Date().toISOString().slice(0, 10);

  // 1. Merge multi-SKU rows under collision-safe orderGroupKey (while deduplicating exact repeated order+SKU rows!)
  const orderMap = new Map<string, OnlineGroupedOrder>();
  const seenItemKeysByGroup = new Map<string, Set<string>>();
  const rowCountByZip = new Map<string, number>();

  for (const rawRow of rows) {
    const row = enrichOnlineOrderRow(rawRow, rules);
    const groupKey = row.orderGroupKey || buildOrderGroupKey(row.orderNumber, row.recipientName, row.postalCode);
    const itemDedupKey = buildCrossDateOrderSkuKey(
      row.orderNumber,
      row.sku,
      row.productName,
      row.recipientName,
      row.postalCode
    );
    const packsPerUnit = row.packsPerUnit ?? 1;
    const itemPacks = row.totalPacks ?? (row.isNonWater ? 0 : row.quantity * packsPerUnit);
    const isNonWater = Boolean(row.isNonWater);

    const existing = orderMap.get(groupKey);
    const itemEntry: OnlineOrderItem = {
      productName: row.productName,
      sku: row.sku,
      quantity: row.quantity,
      packsPerUnit,
      totalPacks: itemPacks,
      isNonWater,
      sheetsRowIndex: row.sheetsRowIndex,
    };

    if (!existing) {
      seenItemKeysByGroup.set(groupKey, new Set([itemDedupKey]));
      orderMap.set(groupKey, {
        orderGroupKey: groupKey,
        orderNumber: row.orderNumber,
        hasScientificOrderId: Boolean(row.hasScientificOrderId),
        platform: row.platform,
        recipientName: row.recipientName,
        phone: row.phone,
        address: row.address,
        city: row.city,
        buyerNote: row.buyerNote,
        sellerNote: row.sellerNote,
        orderTime: row.orderTime,
        postalCode: row.postalCode,
        rawPostalCode: row.rawPostalCode,
        isMasked: row.isMasked,
        isNonWaterOnly: isNonWater,
        items: [itemEntry],
        totalQuantity: row.quantity,
        totalPacks: itemPacks,
        sla: evaluateOrderSla(row.orderTime, planDateIso),
        noteFlags: extractOrderNoteFlags(row.buyerNote, row.sellerNote),
        assignedRoute: row.assignedRoute,
        assignedDriver: row.assignedDriver,
        deliveryStatus: row.deliveryStatus || 'pending',
        carryoverMeta: parseCarryoverMeta(row.sellerNote, row.deliveryStatus || 'pending'),
        missingFromLatestUpload: Boolean(row.missingFromLatestUpload),
        sheetsRowIndices: row.sheetsRowIndex ? [row.sheetsRowIndex] : [],
        isSavedToSheets: Boolean(row.sheetsRowIndex),
        sourceSheetTab: row.sourceSheetTab,
        billNumber: String(row.billNumber || '').trim() || undefined,
      });
    } else {
      const seenItems = seenItemKeysByGroup.get(groupKey) || new Set<string>();
      const isDuplicateLine = seenItems.has(itemDedupKey);

      if (!isDuplicateLine) {
        seenItems.add(itemDedupKey);
        seenItemKeysByGroup.set(groupKey, seenItems);
        existing.items.push(itemEntry);
        existing.totalQuantity += row.quantity;
        existing.totalPacks += itemPacks;
      }

      if (!isNonWater) {
        existing.isNonWaterOnly = false;
      }
      if (row.sheetsRowIndex && !existing.sheetsRowIndices.includes(row.sheetsRowIndex)) {
        existing.sheetsRowIndices.push(row.sheetsRowIndex);
        existing.isSavedToSheets = true;
      }
      if (!existing.sourceSheetTab && row.sourceSheetTab) {
        existing.sourceSheetTab = row.sourceSheetTab;
      }
      if (!existing.billNumber && String(row.billNumber || '').trim()) {
        existing.billNumber = String(row.billNumber || '').trim();
      }
      if (row.missingFromLatestUpload && !isDuplicateLine) {
        existing.missingFromLatestUpload = true;
      }
      // Keep the highest-priority delivery status across duplicate/multi-SKU lines
      const curRank = DELIVERY_STATUS_KEEPER_RANK[existing.deliveryStatus || 'pending'] ?? 0;
      const nextRank = DELIVERY_STATUS_KEEPER_RANK[row.deliveryStatus || 'pending'] ?? 0;
      if (row.deliveryStatus && nextRank > curRank) {
        existing.deliveryStatus = row.deliveryStatus;
      }
      if (existing.isMasked && !row.isMasked) {
        existing.recipientName = row.recipientName || existing.recipientName;
        existing.phone = row.phone || existing.phone;
        existing.address = row.address || existing.address;
        existing.city = row.city || existing.city;
        existing.postalCode = row.postalCode;
        existing.rawPostalCode = row.rawPostalCode;
        existing.isMasked = false;
      }
      if (!existing.buyerNote && row.buyerNote) existing.buyerNote = row.buyerNote;
      const existingCarry = parseCarryoverMeta(existing.sellerNote, existing.deliveryStatus);
      const rowCarry = parseCarryoverMeta(row.sellerNote, row.deliveryStatus);
      const existingUrgent = parseUrgentCancelMeta(existing.sellerNote, existing.deliveryStatus);
      const rowUrgent = parseUrgentCancelMeta(row.sellerNote, row.deliveryStatus);
      if (!existing.sellerNote && row.sellerNote) {
        existing.sellerNote = row.sellerNote;
      } else if (
        rowUrgent.isUrgentCancel &&
        (!existingUrgent.isUrgentCancel || (rowUrgent.isAcknowledged && !existingUrgent.isAcknowledged)) &&
        row.sellerNote
      ) {
        existing.sellerNote = row.sellerNote;
      } else if (!existingUrgent.isUrgentCancel && rowCarry.round > existingCarry.round && row.sellerNote) {
        existing.sellerNote = row.sellerNote;
      }
      existing.noteFlags = extractOrderNoteFlags(existing.buyerNote, existing.sellerNote);
      existing.carryoverMeta = parseCarryoverMeta(existing.sellerNote, existing.deliveryStatus);
      if (!existing.orderTime && row.orderTime) {
        existing.orderTime = row.orderTime;
        existing.sla = evaluateOrderSla(existing.orderTime, planDateIso);
      }
      const existingHasTripId = Boolean(existing.assignedRoute && existing.assignedRoute.includes(' · คันที่ '));
      const rowHasTripId = Boolean(row.assignedRoute && row.assignedRoute.includes(' · คันที่ '));
      if (
        row.assignedRoute &&
        (!existing.assignedRoute ||
          (rowHasTripId && !existingHasTripId) ||
          (row.deliveryStatus && nextRank > curRank))
      ) {
        existing.assignedRoute = row.assignedRoute;
      }
      if (
        row.assignedDriver &&
        (!existing.assignedDriver || (row.deliveryStatus && nextRank > curRank))
      ) {
        existing.assignedDriver = row.assignedDriver;
      }
    }

    if (!isNonWater) {
      rowCountByZip.set(row.postalCode, (rowCountByZip.get(row.postalCode) || 0) + 1);
    }
  }

  const allGroupedOrders = Array.from(orderMap.values()).sort((a, b) => {
    // 2A + 3A: Repeated carryover (round >= 2) & carryover orders take priority ahead of regular orders
    const carryTierA = a.carryoverMeta.isRepeated ? 0 : a.carryoverMeta.isCarryover ? 1 : 2;
    const carryTierB = b.carryoverMeta.isRepeated ? 0 : b.carryoverMeta.isCarryover ? 1 : 2;
    if (carryTierA !== carryTierB) return carryTierA - carryTierB;
    if (b.carryoverMeta.round !== a.carryoverMeta.round) {
      return b.carryoverMeta.round - a.carryoverMeta.round;
    }
    if (a.sla.priorityRank !== b.sla.priorityRank) return a.sla.priorityRank - b.sla.priorityRank;
    const daysA = a.sla.businessDaysElapsed ?? -1;
    const daysB = b.sla.businessDaysElapsed ?? -1;
    if (daysB !== daysA) return daysB - daysA;
    if (a.postalCode !== b.postalCode) return a.postalCode.localeCompare(b.postalCode);
    return a.orderNumber.localeCompare(b.orderNumber);
  });

  const nonWaterOrders = allGroupedOrders.filter((o) => o.isNonWaterOnly);
  const mcInboxOrders = allGroupedOrders.filter(
    (o) => !o.isNonWaterOnly && isPendingMcInboxRow(o)
  );
  const unassignedOrders = allGroupedOrders.filter(
    (o) =>
      !o.isNonWaterOnly &&
      (!o.isMasked || isPiggybackSalesRow(o)) &&
      !isPendingMcInboxRow(o) &&
      o.deliveryStatus === 'unassigned'
  );
  const deferredOrders = allGroupedOrders.filter(
    (o) => !o.isNonWaterOnly && o.deliveryStatus === 'deferred'
  );
  const cancelledOrders = allGroupedOrders.filter(
    (o) => !o.isNonWaterOnly && o.deliveryStatus === 'cancelled'
  );
  const waterOrders = allGroupedOrders.filter(
    (o) =>
      !o.isNonWaterOnly &&
      (!o.isMasked || isPiggybackSalesRow(o)) &&
      o.deliveryStatus !== 'deferred' &&
      o.deliveryStatus !== 'cancelled' &&
      o.deliveryStatus !== 'unassigned' &&
      !isPendingMcInboxRow(o)
  );
  const maskedOrders = allGroupedOrders.filter(
    (o) =>
      !o.isNonWaterOnly &&
      o.isMasked &&
      !isPiggybackSalesRow(o) &&
      o.deliveryStatus !== 'deferred' &&
      o.deliveryStatus !== 'cancelled' &&
      !isPendingMcInboxRow(o)
  );

  // 2. Group active water orders (plus masked water orders) by Postal Code (excluding deferred, cancelled, unassigned, and mc_inbox)
  const zipMap = new Map<string, OnlineGroupedOrder[]>();
  for (const ord of allGroupedOrders) {
    if (
      ord.isNonWaterOnly ||
      ord.deliveryStatus === 'deferred' ||
      ord.deliveryStatus === 'cancelled' ||
      ord.deliveryStatus === 'unassigned' ||
      isPendingMcInboxRow(ord)
    ) {
      continue;
    }
    const list = zipMap.get(ord.postalCode) || [];
    list.push(ord);
    zipMap.set(ord.postalCode, list);
  }

  const postalGroups: PostalCodeRouteGroup[] = Array.from(zipMap.entries()).map(
    ([postalCode, orders]) => {
      const isMasked = postalCode === 'MASKED';
      const districtSet = new Set<string>();
      const platforms: Record<string, number> = {};
      const skuMap = new Map<
        string,
        { sku: string; productName: string; quantity: number; packs: number }
      >();
      let totalQuantity = 0;
      let totalPacks = 0;
      let criticalCount = 0;
      let dueSoonCount = 0;
      let taxInvoiceCount = 0;

      for (const ord of orders) {
        if (ord.city && !/^\*+$/.test(ord.city)) {
          const cleanCity = ord.city.split('/')[0].trim();
          if (cleanCity) districtSet.add(cleanCity);
        }
        platforms[ord.platform] = (platforms[ord.platform] || 0) + 1;
        totalQuantity += ord.totalQuantity;
        totalPacks += ord.totalPacks;
        if (ord.sla.priority === 'critical') criticalCount++;
        else if (ord.sla.priority === 'due_soon') dueSoonCount++;
        if (ord.noteFlags.needsTaxInvoice) taxInvoiceCount++;

        for (const item of ord.items) {
          if (item.isNonWater) continue;
          const skuKey = item.sku || item.productName || 'UNKNOWN';
          const prev = skuMap.get(skuKey);
          if (prev) {
            prev.quantity += item.quantity;
            prev.packs += item.totalPacks;
          } else {
            skuMap.set(skuKey, {
              sku: item.sku || '-',
              productName: item.productName,
              quantity: item.quantity,
              packs: item.totalPacks,
            });
          }
        }
      }

      const skuSummary = Array.from(skuMap.values()).sort((a, b) => b.packs - a.packs);

      return {
        postalCode,
        displayLabel: isMasked ? 'ยังไม่ระบุรหัสไปรษณีย์ (****)' : `สายรหัส ${postalCode}`,
        isMasked,
        districts: Array.from(districtSet),
        orders,
        rawRowCount: rowCountByZip.get(postalCode) || orders.length,
        totalQuantity,
        totalPacks,
        criticalCount,
        dueSoonCount,
        taxInvoiceCount,
        platforms,
        skuSummary,
        suggestedZone: getSuggestedZoneForPostalCode(postalCode),
      };
    }
  );

  postalGroups.sort((a, b) => {
    if (a.isMasked !== b.isMasked) return a.isMasked ? 1 : -1;
    if (b.criticalCount !== a.criticalCount) return b.criticalCount - a.criticalCount;
    if (b.totalPacks !== a.totalPacks) return b.totalPacks - a.totalPacks;
    return a.postalCode.localeCompare(b.postalCode);
  });

  return {
    groupedOrders: allGroupedOrders.filter((o) => !o.isNonWaterOnly),
    waterOrders,
    unassignedOrders,
    deferredOrders,
    cancelledOrders,
    mcInboxOrders,
    nonWaterOrders,
    maskedOrders,
    postalGroups,
  };
}

/**
 * Auto-plans eligible water delivery orders into truck trips respecting:
 * 1. Today's available active fleet (skips maintenance/inactive & daily unchecked vehicles)
 * 2. Strict vehicle-to-route priority:
 *    - Dedicated 5-digit postal code match (assignedPostalCodes)
 *    - Regular route primary truck (assignedRoutes + routeRole !== 'backup')
 *    - Regular route backup truck (assignedRoutes + routeRole === 'backup')
 *    - Preferred driver / general backup truck
 *    - Free overflow truck (avoiding stealing another active zone's primary truck)
 *    - Unassigned placeholder if fleet capacity is exhausted
 * 3. SLA urgency ordering (P1 Critical -> P2 Due Soon -> P3 Normal)
 * 4. Per-vehicle daily limits (default 45 stops / 450 packs, applied BEFORE bin-packing)
 */
export function autoPlanOnlineTruckTrips(params: {
  waterOrders: OnlineGroupedOrder[];
  getZoneForPostalCode: (postalCode: string) => string;
  getDriverForPostalCode?: (postalCode: string) => string;
  fleetVehicles: FleetVehicle[];
  unavailableVehicleIds?: string[];
  defaultMaxStops?: number;
  defaultMaxPacks?: number;
  orderTripOverrides?: Record<string, string>;
  tripVehicleOverrides?: Record<string, string>;
  tripLimitOverrides?: Record<string, { maxStops?: number; maxPacks?: number }>;
  /** When true, allows re-packing unsaved draft orders (never moves already-saved delivering/completed orders). */
  ignorePersistedDraftAssignments?: boolean;
}): PlannedTruckTrip[] {
  const {
    waterOrders,
    getZoneForPostalCode,
    getDriverForPostalCode,
    fleetVehicles,
    unavailableVehicleIds = [],
    defaultMaxStops = DEFAULT_VEHICLE_MAX_STOPS,
    defaultMaxPacks = DEFAULT_VEHICLE_MAX_PACKS,
    orderTripOverrides = {},
    tripVehicleOverrides = {},
    tripLimitOverrides = {},
    ignorePersistedDraftAssignments = false,
  } = params;

  const unavailableSet = new Set(unavailableVehicleIds);
  const availableVehicles = fleetVehicles.filter(
    (v) => v.status === 'active' && !unavailableSet.has(v.id)
  );

  // Vehicles explicitly pinned via manual trip override are reserved for those trips
  const manuallyPinnedVehicleIds = new Set(
    Object.values(tripVehicleOverrides).filter((id): id is string => Boolean(id))
  );

  const normalizeRouteKey = (name?: string): string =>
    String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');

  const normalizeVehicleMatchToken = (raw?: string): string =>
    String(raw || '').trim().toLowerCase().replace(/\s+/g, ' ');

  const vehicleMatchesZone = (vehicle: FleetVehicle, zone: string): boolean => {
    const routes = vehicle.assignedRoutes || [];
    if (routes.length === 0) return false;
    const zNorm = normalizeRouteKey(zone);
    if (!zNorm) return false;
    return routes.some((r) => {
      const rNorm = normalizeRouteKey(r);
      if (!rNorm) return false;
      return rNorm === zNorm || zNorm.includes(rNorm) || rNorm.includes(zNorm);
    });
  };

  const parseTripIdParts = (tripId: string, fallbackZone: string): { baseZone: string; tripIndex: number } => {
    const clean = String(tripId || '').trim();
    const parts = clean.split(' · คันที่ ');
    const baseZone = (parts[0] || fallbackZone || 'สายออนไลน์').trim();
    const parsedIdx = parts.length > 1 ? parseInt(parts[1], 10) : 1;
    return {
      baseZone,
      tripIndex: Number.isFinite(parsedIdx) && parsedIdx > 0 ? parsedIdx : 1,
    };
  };

  const resolvePersistedTripId = (ord: OnlineGroupedOrder): string | null => {
    const rawRoute = String(ord.assignedRoute || '').trim();
    const rawDriver = String(ord.assignedDriver || '').trim();
    const isDispatchedOrDone =
      ord.deliveryStatus === 'delivering' || ord.deliveryStatus === 'completed';

    if (ignorePersistedDraftAssignments && !isDispatchedOrDone) {
      return null;
    }

    if (!rawRoute) return null;
    const hasExplicitTripSuffix = rawRoute.includes(' · คันที่ ');
    if (hasExplicitTripSuffix) return rawRoute;
    if (isDispatchedOrDone || rawDriver) {
      return `${rawRoute} · คันที่ 1`;
    }
    return null;
  };

  const sortOrdersBySla = (list: OnlineGroupedOrder[]): OnlineGroupedOrder[] =>
    [...list].sort((a, b) => {
      // 2A + 3A: Carryover orders (especially round >= 2) claim truck capacity first so they never overflow twice
      const carryTierA = a.carryoverMeta.isRepeated ? 0 : a.carryoverMeta.isCarryover ? 1 : 2;
      const carryTierB = b.carryoverMeta.isRepeated ? 0 : b.carryoverMeta.isCarryover ? 1 : 2;
      if (carryTierA !== carryTierB) return carryTierA - carryTierB;
      if (b.carryoverMeta.round !== a.carryoverMeta.round) {
        return b.carryoverMeta.round - a.carryoverMeta.round;
      }
      if (a.sla.priorityRank !== b.sla.priorityRank) return a.sla.priorityRank - b.sla.priorityRank;
      const dA = a.sla.businessDaysElapsed ?? -1;
      const dB = b.sla.businessDaysElapsed ?? -1;
      if (dB !== dA) return dB - dA;
      if (a.postalCode !== b.postalCode) return a.postalCode.localeCompare(b.postalCode);
      return a.orderNumber.localeCompare(b.orderNumber);
    });

  // Partition orders into:
  // 1) Locked orders (explicit in-session orderTripOverrides OR persisted truck assignment in Sheets/state)
  // 2) Truly auto-plannable orders (no trip assignment yet)
  // This guarantees already-assigned & already-saved orders NEVER get silently re-packed or scattered!
  const autoOrders: OnlineGroupedOrder[] = [];
  const lockedOrdersByTripId = new Map<string, OnlineGroupedOrder[]>();

  for (const ord of waterOrders) {
    const manualTripId = orderTripOverrides[ord.orderGroupKey];
    const targetLockedTripId = manualTripId || resolvePersistedTripId(ord);
    if (targetLockedTripId) {
      const list = lockedOrdersByTripId.get(targetLockedTripId) || [];
      list.push(ord);
      lockedOrdersByTripId.set(targetLockedTripId, list);
    } else {
      autoOrders.push(ord);
    }
  }

  interface RawTripBucket {
    tripId: string;
    baseZone: string;
    tripIndex: number;
    vehicleId: string;
    vehiclePlate: string;
    driverName: string;
    matchReason: TripVehicleMatchReason;
    matchLabel: string;
    maxStops: number;
    maxPacks: number;
    orders: OnlineGroupedOrder[];
    hasDispatchedOrders?: boolean;
  }

  const tripBuckets: RawTripBucket[] = [];
  const bucketById = new Map<string, RawTripBucket>();
  const usedVehicleIds = new Set<string>();
  const zoneTripCounters = new Map<string, number>();

  const reserveZoneTripIndex = (zone: string, idx: number) => {
    const cur = zoneTripCounters.get(zone) || 0;
    if (idx > cur) zoneTripCounters.set(zone, idx);
  };

  const nextTripIndexForZone = (zone: string): number => {
    let next = (zoneTripCounters.get(zone) || 0) + 1;
    while (bucketById.has(`${zone} · คันที่ ${next}`)) {
      next++;
    }
    zoneTripCounters.set(zone, next);
    return next;
  };

  // Helper to resolve a FleetVehicle matching a saved driverName or plateNumber
  const findVehicleByDriverOrPlate = (driverOrPlate: string): FleetVehicle | undefined => {
    const tok = normalizeVehicleMatchToken(driverOrPlate);
    if (!tok) return undefined;
    const matchesToken = (v: FleetVehicle): boolean => {
      const d = normalizeVehicleMatchToken(v.driverName);
      const p = normalizeVehicleMatchToken(v.plateNumber);
      return (Boolean(d) && d === tok) || (Boolean(p) && p === tok);
    };
    return (
      availableVehicles.find((v) => !usedVehicleIds.has(v.id) && matchesToken(v)) ||
      fleetVehicles.find((v) => !usedVehicleIds.has(v.id) && matchesToken(v)) ||
      fleetVehicles.find((v) => matchesToken(v))
    );
  };

  // Pre-compute remaining zones needed by autoOrders so vehicle picker avoids stealing other zones' primaries
  const remainingZoneNames = new Set<string>();
  for (const ord of autoOrders) {
    remainingZoneNames.add(getZoneForPostalCode(ord.postalCode));
  }

  const pickVehicleForZoneTrip = (
    tripId: string,
    zone: string,
    preferredDriver: string
  ): {
    vehicle?: FleetVehicle;
    matchReason: TripVehicleMatchReason;
    matchLabel: string;
    maxStops: number;
    maxPacks: number;
  } => {
    const overrideVehId = tripVehicleOverrides[tripId];
    let vehicle: FleetVehicle | undefined;
    let matchReason: TripVehicleMatchReason = 'unassigned';
    let matchLabel = 'รอจัดหารถเพิ่ม';

    if (overrideVehId) {
      vehicle = fleetVehicles.find((v) => v.id === overrideVehId);
      if (vehicle) {
        matchReason = 'manual';
        matchLabel = 'เลือกเอง';
      }
    }

    const isFree = (v: FleetVehicle) =>
      !usedVehicleIds.has(v.id) &&
      (!manuallyPinnedVehicleIds.has(v.id) || overrideVehId === v.id);

    // Priority 1: Primary vehicle assigned to this regular route (specialists with fewer routes first)
    if (!vehicle && !overrideVehId) {
      const primaryMatches = availableVehicles
        .filter((v) => isFree(v) && v.routeRole !== 'backup' && vehicleMatchesZone(v, zone))
        .sort((a, b) => (a.assignedRoutes?.length || 99) - (b.assignedRoutes?.length || 99));
      if (primaryMatches.length > 0) {
        vehicle = primaryMatches[0];
        matchReason = 'route_primary';
        matchLabel = 'รถประจำสาย';
      }
    }

    // Priority 2: Backup vehicle specifically assigned to help this route
    if (!vehicle && !overrideVehId) {
      const routeBackupMatches = availableVehicles
        .filter((v) => isFree(v) && v.routeRole === 'backup' && vehicleMatchesZone(v, zone))
        .sort((a, b) => (a.assignedRoutes?.length || 99) - (b.assignedRoutes?.length || 99));
      if (routeBackupMatches.length > 0) {
        vehicle = routeBackupMatches[0];
        matchReason = 'route_backup';
        matchLabel = 'รถเสริมประจำสาย';
      }
    }

    // Priority 3: Preferred driver mapped on OnlinePostalRoutes
    if (!vehicle && !overrideVehId && preferredDriver.trim()) {
      const lowerDriver = preferredDriver.trim().toLowerCase();
      const driverMatch = availableVehicles.find(
        (v) =>
          isFree(v) &&
          ((v.driverName || '').trim().toLowerCase() === lowerDriver ||
            (v.plateNumber || '').trim().toLowerCase() === lowerDriver)
      );
      if (driverMatch) {
        vehicle = driverMatch;
        matchReason = driverMatch.routeRole === 'backup' ? 'route_backup' : 'route_primary';
        matchLabel = driverMatch.routeRole === 'backup' ? 'รถเสริม (ตรงคนขับ)' : 'ตรงคนขับประจำสาย';
      }
    }

    // Priority 4: General backup truck (routeRole === 'backup' with no specific route lock)
    if (!vehicle && !overrideVehId) {
      const generalBackup = availableVehicles.find(
        (v) => isFree(v) && v.routeRole === 'backup' && !(v.assignedRoutes && v.assignedRoutes.length > 0)
      );
      if (generalBackup) {
        vehicle = generalBackup;
        matchReason = 'route_backup';
        matchLabel = 'รถเสริมช่วยวิ่ง';
      }
    }

    // Priority 5: Any remaining free active truck (prefer unassigned-route trucks & avoid stealing another pending zone's primary)
    if (!vehicle && !overrideVehId) {
      const freePool = availableVehicles.filter((v) => isFree(v));
      if (freePool.length > 0) {
        const scoredPool = [...freePool].sort((a, b) => {
          const aNeededElsewhere = Array.from(remainingZoneNames).some(
            (rz) => rz !== zone && vehicleMatchesZone(a, rz)
          )
            ? 1
            : 0;
          const bNeededElsewhere = Array.from(remainingZoneNames).some(
            (rz) => rz !== zone && vehicleMatchesZone(b, rz)
          )
            ? 1
            : 0;
          if (aNeededElsewhere !== bNeededElsewhere) return aNeededElsewhere - bNeededElsewhere;
          const aHasRoutes = (a.assignedRoutes?.length || 0) > 0 ? 1 : 0;
          const bHasRoutes = (b.assignedRoutes?.length || 0) > 0 ? 1 : 0;
          return aHasRoutes - bHasRoutes;
        });
        vehicle = scoredPool[0];
        matchReason = 'overflow_free';
        matchLabel = 'รถว่างรับงานล้น';
      }
    }

    if (vehicle) {
      usedVehicleIds.add(vehicle.id);
    }

    const limitOverride = tripLimitOverrides[tripId];
    const maxStops = Math.max(
      1,
      limitOverride?.maxStops ?? vehicle?.maxStopsPerDay ?? defaultMaxStops
    );
    const maxPacks = Math.max(
      1,
      limitOverride?.maxPacks ?? vehicle?.maxPacksPerDay ?? defaultMaxPacks
    );

    return { vehicle, matchReason, matchLabel, maxStops, maxPacks };
  };

  // =========================================================================
  // STEP 0: Materialize ALL Locked / Already-Assigned Truck Trips FIRST
  // Keeps every matched/saved order glued to its exact truck & reserves its vehicle.
  // =========================================================================
  const sortedLockedEntries = Array.from(lockedOrdersByTripId.entries()).sort(([idA], [idB]) => {
    const pA = parseTripIdParts(idA, '');
    const pB = parseTripIdParts(idB, '');
    const zCmp = compareZoneNumberFirst(pA.baseZone, pB.baseZone);
    if (zCmp !== 0) return zCmp;
    return pA.tripIndex - pB.tripIndex;
  });

  // First pass: reserve all explicit trip indices so no collision can happen
  for (const [tripId, orders] of sortedLockedEntries) {
    const fallbackZone = orders[0] ? getZoneForPostalCode(orders[0].postalCode) : 'สายออนไลน์';
    const { baseZone, tripIndex } = parseTripIdParts(tripId, fallbackZone);
    reserveZoneTripIndex(baseZone, tripIndex);
  }

  for (const [tripId, orders] of sortedLockedEntries) {
    const fallbackZone = orders[0] ? getZoneForPostalCode(orders[0].postalCode) : 'สายออนไลน์';
    const { baseZone, tripIndex } = parseTripIdParts(tripId, fallbackZone);
    const hasDispatchedOrders = orders.some(
      (o) => o.deliveryStatus === 'delivering' || o.deliveryStatus === 'completed'
    );

    // Find the dominant persisted assignedDriver across locked orders on this trip
    const driverFreq = new Map<string, number>();
    for (const o of orders) {
      const d = String(o.assignedDriver || '').trim();
      if (d) driverFreq.set(d, (driverFreq.get(d) || 0) + 1);
    }
    let dominantDriver = '';
    let bestCount = 0;
    for (const [drv, cnt] of driverFreq.entries()) {
      if (cnt > bestCount) {
        bestCount = cnt;
        dominantDriver = drv;
      }
    }

    const overrideVehId = tripVehicleOverrides[tripId];
    let vehicle: FleetVehicle | undefined;
    let matchReason: TripVehicleMatchReason = 'manual';
    let matchLabel = 'ตามแผนที่จัด';
    let maxStops = defaultMaxStops;
    let maxPacks = defaultMaxPacks;

    if (overrideVehId) {
      vehicle = fleetVehicles.find((v) => v.id === overrideVehId);
      if (vehicle) {
        usedVehicleIds.add(vehicle.id);
        matchReason = 'manual';
        matchLabel = 'เลือกเอง';
      }
    }

    if (!vehicle && dominantDriver) {
      vehicle = findVehicleByDriverOrPlate(dominantDriver);
      if (vehicle) {
        usedVehicleIds.add(vehicle.id);
        const vehZips = new Set(vehicle.assignedPostalCodes || []);
        if (vehZips.size > 0 && orders.some((o) => vehZips.has(o.postalCode))) {
          matchReason = 'postal_match';
          matchLabel = 'ตรงรหัส ปณ. ประจำ';
        } else if (vehicleMatchesZone(vehicle, baseZone)) {
          matchReason = vehicle.routeRole === 'backup' ? 'route_backup' : 'route_primary';
          matchLabel = vehicle.routeRole === 'backup' ? 'รถเสริมประจำสาย' : 'รถประจำสาย';
        } else {
          matchReason = 'manual';
          matchLabel = 'ตามแผนที่จัด';
        }
      }
    }

    if (!vehicle && !dominantDriver) {
      const picked = pickVehicleForZoneTrip(tripId, baseZone, '');
      vehicle = picked.vehicle;
      matchReason = picked.matchReason;
      matchLabel = picked.matchLabel;
      maxStops = picked.maxStops;
      maxPacks = picked.maxPacks;
    } else {
      const limitOverride = tripLimitOverrides[tripId];
      maxStops = Math.max(1, limitOverride?.maxStops ?? vehicle?.maxStopsPerDay ?? defaultMaxStops);
      maxPacks = Math.max(1, limitOverride?.maxPacks ?? vehicle?.maxPacksPerDay ?? defaultMaxPacks);
    }

    const bucket: RawTripBucket = {
      tripId,
      baseZone,
      tripIndex,
      vehicleId: vehicle?.id || '',
      vehiclePlate: vehicle?.plateNumber || '',
      driverName: vehicle?.driverName || dominantDriver || '',
      matchReason,
      matchLabel,
      maxStops,
      maxPacks,
      orders: [...orders],
      hasDispatchedOrders,
    };
    tripBuckets.push(bucket);
    bucketById.set(tripId, bucket);
  }

  // =========================================================================
  // STEP 1: Dedicated Postal Code Vehicles (assignedPostalCodes) — ONLY for truly unassigned autoOrders
  // Pull matching autoOrders up to each dedicated vehicle's capacity first;
  // any overflow stays in the regular zone pool.
  // =========================================================================
  const claimedOrderKeys = new Set<string>();

  const postalDedicatedVehicles = availableVehicles
    .filter(
      (v) =>
        Array.isArray(v.assignedPostalCodes) &&
        v.assignedPostalCodes.length > 0 &&
        !manuallyPinnedVehicleIds.has(v.id)
    )
    .sort((a, b) => {
      const roleA = a.routeRole === 'backup' ? 1 : 0;
      const roleB = b.routeRole === 'backup' ? 1 : 0;
      if (roleA !== roleB) return roleA - roleB;
      return (a.assignedPostalCodes?.length || 0) - (b.assignedPostalCodes?.length || 0);
    });

  for (const veh of postalDedicatedVehicles) {
    const zipSet = new Set(veh.assignedPostalCodes || []);
    const candidates = sortOrdersBySla(
      autoOrders.filter((ord) => !claimedOrderKeys.has(ord.orderGroupKey) && zipSet.has(ord.postalCode))
    );
    if (candidates.length === 0) continue;

    // If this dedicated vehicle is ALREADY assigned to an existing unsaved draft bucket, top it up safely
    const existingVehBucket = tripBuckets.find((b) => b.vehicleId === veh.id);
    if (existingVehBucket) {
      if (existingVehBucket.hasDispatchedOrders) {
        // Never silently dump new autoOrders into an already-saved/dispatched truck!
        continue;
      }
      let currentPacks = existingVehBucket.orders.reduce((s, o) => s + o.totalPacks, 0);
      for (const ord of candidates) {
        const wouldExceedStops = existingVehBucket.orders.length + 1 > existingVehBucket.maxStops;
        const wouldExceedPacks =
          existingVehBucket.orders.length > 0 &&
          currentPacks + ord.totalPacks > existingVehBucket.maxPacks;
        if (wouldExceedStops || wouldExceedPacks) break;
        existingVehBucket.orders.push(ord);
        currentPacks += ord.totalPacks;
        claimedOrderKeys.add(ord.orderGroupKey);
      }
      continue;
    }

    if (usedVehicleIds.has(veh.id)) continue;

    const primaryZone = getZoneForPostalCode(candidates[0].postalCode);
    const tripIdx = nextTripIndexForZone(primaryZone);
    const tripId = `${primaryZone} · คันที่ ${tripIdx}`;

    const overrideVehId = tripVehicleOverrides[tripId];
    const effectiveVehicle = overrideVehId
      ? fleetVehicles.find((v) => v.id === overrideVehId) || veh
      : veh;

    const limitOverride = tripLimitOverrides[tripId];
    const maxStops = Math.max(
      1,
      limitOverride?.maxStops ?? effectiveVehicle.maxStopsPerDay ?? defaultMaxStops
    );
    const maxPacks = Math.max(
      1,
      limitOverride?.maxPacks ?? effectiveVehicle.maxPacksPerDay ?? defaultMaxPacks
    );

    const packedOrders: OnlineGroupedOrder[] = [];
    let currentPacks = 0;

    for (const ord of candidates) {
      const wouldExceedStops = packedOrders.length + 1 > maxStops;
      const wouldExceedPacks = packedOrders.length > 0 && currentPacks + ord.totalPacks > maxPacks;
      if (wouldExceedStops || wouldExceedPacks) break;
      packedOrders.push(ord);
      currentPacks += ord.totalPacks;
      claimedOrderKeys.add(ord.orderGroupKey);
    }

    if (packedOrders.length > 0) {
      usedVehicleIds.add(effectiveVehicle.id);
      const bucket: RawTripBucket = {
        tripId,
        baseZone: primaryZone,
        tripIndex: tripIdx,
        vehicleId: effectiveVehicle.id,
        vehiclePlate: effectiveVehicle.plateNumber || '',
        driverName: effectiveVehicle.driverName || '',
        matchReason: overrideVehId ? 'manual' : 'postal_match',
        matchLabel: overrideVehId ? 'เลือกเอง' : 'ตรงรหัส ปณ. ประจำ',
        maxStops,
        maxPacks,
        orders: packedOrders,
        hasDispatchedOrders: false,
      };
      tripBuckets.push(bucket);
      bucketById.set(tripId, bucket);
    }
  }

  // =========================================================================
  // STEP 2: Group remaining autoOrders by Base Zone
  // Top up existing unsaved draft trips in the same zone if they fit, otherwise open new trips.
  // =========================================================================
  const zoneBuckets = new Map<string, OnlineGroupedOrder[]>();
  for (const ord of autoOrders) {
    if (claimedOrderKeys.has(ord.orderGroupKey)) continue;
    const zone = getZoneForPostalCode(ord.postalCode);
    const list = zoneBuckets.get(zone) || [];
    list.push(ord);
    zoneBuckets.set(zone, list);
  }

  const sortedZones = Array.from(zoneBuckets.entries()).sort((a, b) => {
    const urgentA = a[1].filter(
      (o) => o.carryoverMeta.isRepeated || o.sla.priority === 'critical'
    ).length;
    const urgentB = b[1].filter(
      (o) => o.carryoverMeta.isRepeated || o.sla.priority === 'critical'
    ).length;
    if (urgentB !== urgentA) return urgentB - urgentA;
    const carryA = a[1].filter((o) => o.carryoverMeta.isCarryover).length;
    const carryB = b[1].filter((o) => o.carryoverMeta.isCarryover).length;
    if (carryB !== carryA) return carryB - carryA;
    const packsA = a[1].reduce((s, o) => s + o.totalPacks, 0);
    const packsB = b[1].reduce((s, o) => s + o.totalPacks, 0);
    return packsB - packsA;
  });

  for (const [zone, orders] of sortedZones) {
    const sortedOrders = sortOrdersBySla(orders);

    // Find existing unsaved draft trips in this same zone that still have capacity
    const existingDraftZoneTrips = tripBuckets.filter(
      (b) => normalizeRouteKey(b.baseZone) === normalizeRouteKey(zone) && !b.hasDispatchedOrders
    );

    let currentTrip: RawTripBucket | null = null;
    let currentPacks = 0;

    const startNewTrip = (sampleOrder: OnlineGroupedOrder): RawTripBucket => {
      const tripIdx = nextTripIndexForZone(zone);
      const tripId = `${zone} · คันที่ ${tripIdx}`;
      const preferredDriver =
        sampleOrder.assignedDriver ||
        (getDriverForPostalCode ? getDriverForPostalCode(sampleOrder.postalCode) : '') ||
        '';
      const { vehicle, matchReason, matchLabel, maxStops, maxPacks } = pickVehicleForZoneTrip(
        tripId,
        zone,
        preferredDriver
      );
      const bucket: RawTripBucket = {
        tripId,
        baseZone: zone,
        tripIndex: tripIdx,
        vehicleId: vehicle?.id || '',
        vehiclePlate: vehicle?.plateNumber || '',
        driverName: vehicle?.driverName || preferredDriver || '',
        matchReason,
        matchLabel,
        maxStops,
        maxPacks,
        orders: [],
        hasDispatchedOrders: false,
      };
      tripBuckets.push(bucket);
      bucketById.set(tripId, bucket);
      return bucket;
    };

    for (const ord of sortedOrders) {
      // First try topping up an existing unsaved draft trip in the same zone without moving existing orders
      const fittingExisting = existingDraftZoneTrips.find((b) => {
        const packs = b.orders.reduce((s, o) => s + o.totalPacks, 0);
        return (
          b.orders.length + 1 <= b.maxStops &&
          (b.orders.length === 0 || packs + ord.totalPacks <= b.maxPacks)
        );
      });
      if (fittingExisting) {
        fittingExisting.orders.push(ord);
        continue;
      }

      if (!currentTrip) {
        currentTrip = startNewTrip(ord);
        currentPacks = 0;
      }

      const wouldExceedStops = currentTrip.orders.length + 1 > currentTrip.maxStops;
      const wouldExceedPacks =
        currentTrip.orders.length > 0 && currentPacks + ord.totalPacks > currentTrip.maxPacks;

      if (wouldExceedStops || wouldExceedPacks) {
        currentTrip = startNewTrip(ord);
        currentPacks = 0;
      }

      currentTrip.orders.push(ord);
      currentPacks += ord.totalPacks;
    }

    remainingZoneNames.delete(zone);
  }

  // Finalize trip summaries & metrics
  return tripBuckets
    .filter((b) => b.orders.length > 0)
    .map((b) => {
      const ordered = sortOrdersBySla(b.orders);

      const postalSet = new Set<string>();
      const districtSet = new Set<string>();
      const skuMap = new Map<string, { sku: string; productName: string; units: number; packs: number }>();

      let totalPacks = 0;
      let totalUnits = 0;
      let criticalCount = 0;
      let dueSoonCount = 0;
      let normalCount = 0;
      let taxInvoiceCount = 0;

      for (const ord of ordered) {
        postalSet.add(ord.postalCode);
        if (ord.city && !/^\*+$/.test(ord.city)) {
          const cleanCity = ord.city.split('/')[0].trim();
          if (cleanCity) districtSet.add(cleanCity);
        }
        totalPacks += ord.totalPacks;
        totalUnits += ord.totalQuantity;
        if (ord.sla.priority === 'critical') criticalCount++;
        else if (ord.sla.priority === 'due_soon') dueSoonCount++;
        else normalCount++;
        if (ord.noteFlags.needsTaxInvoice) taxInvoiceCount++;

        for (const it of ord.items) {
          if (it.isNonWater) continue;
          const k = it.sku || it.productName || 'UNKNOWN';
          const prev = skuMap.get(k);
          if (prev) {
            prev.units += it.quantity;
            prev.packs += it.totalPacks;
          } else {
            skuMap.set(k, {
              sku: it.sku || '-',
              productName: it.productName,
              units: it.quantity,
              packs: it.totalPacks,
            });
          }
        }
      }

      const stopCount = ordered.length;
      return {
        tripId: b.tripId,
        baseZone: b.baseZone,
        tripIndex: b.tripIndex,
        vehicleId: b.vehicleId,
        vehiclePlate: b.vehiclePlate,
        driverName: b.driverName,
        matchReason: b.matchReason,
        matchLabel: b.matchLabel,
        maxStops: b.maxStops,
        maxPacks: b.maxPacks,
        orders: ordered,
        stopCount,
        totalPacks,
        totalUnits,
        criticalCount,
        dueSoonCount,
        normalCount,
        taxInvoiceCount,
        postalCodes: Array.from(postalSet).sort(),
        districts: Array.from(districtSet),
        skuSummary: Array.from(skuMap.values()).sort((aSku, bSku) => bSku.packs - aSku.packs),
        stopsRatio: b.maxStops > 0 ? stopCount / b.maxStops : 0,
        packsRatio: b.maxPacks > 0 ? totalPacks / b.maxPacks : 0,
        isOverStops: stopCount > b.maxStops,
        isOverPacks: totalPacks > b.maxPacks,
      };
    });
}

/**
 * Exports rows with their assigned delivery route, true pack count, and Mon-Sat SLA to UTF-8 BOM CSV.
 */
export function buildExportOnlinePlanCsv(
  rows: OnlineOrderRawRow[],
  routeAssignments: Record<string, string>,
  driverAssignments: Record<string, string> = {},
  options: { planDateIso?: string; skuRules?: SkuPackRule[] } = {}
): string {
  const planDateIso = options.planDateIso || new Date().toISOString().slice(0, 10);
  const skuRules = options.skuRules || DEFAULT_SKU_PACK_RULES;

  const escapeCell = (val: unknown) => {
    const s = String(val ?? '');
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };

  const headers = [
    'วันที่จัดส่ง',
    'สายจัดส่ง / เที่ยวรถ',
    'พนักงานขับรถ',
    'สถานะจัดส่ง',
    'ระดับเร่งด่วน (SLA จ.-ส.)',
    'วันทำการสะสม',
    'ใบกำกับภาษี',
    'รหัสไปรษณีย์',
    'หมายเลขคำสั่งซื้อ',
    'แพลตฟอร์ม',
    'ชื่อผู้รับ',
    'เบอร์โทรศัพท์',
    'ที่อยู่รับสินค้า',
    'เมือง/เขต',
    'หมายเหตุผู้ซื้อ',
    'หมายเหตุผู้ขาย',
    'เวลาสั่งซื้อ',
    'ชื่อสินค้า',
    'SKU',
    'จำนวนชุด',
    'แพคต่อชุด',
    'จำนวนแพคจริง',
    'ประเภทสินค้า',
  ];

  const enrichedRows = rows.map((r) => enrichOnlineOrderRow(r, skuRules));

  const sortedRows = [...enrichedRows].sort((a, b) => {
    const routeA =
      a.assignedRoute ||
      routeAssignments[a.postalCode] ||
      (a.isMasked ? 'ZZZ-รอตรวจสอบ' : `สาย ${a.postalCode}`);
    const routeB =
      b.assignedRoute ||
      routeAssignments[b.postalCode] ||
      (b.isMasked ? 'ZZZ-รอตรวจสอบ' : `สาย ${b.postalCode}`);
    if (routeA !== routeB) return routeA.localeCompare(routeB, 'th');
    return a.postalCode.localeCompare(b.postalCode);
  });

  const lines = [
    headers.map(escapeCell).join(','),
    ...sortedRows.map((r) => {
      const assigned =
        r.assignedRoute ||
        routeAssignments[r.postalCode] ||
        (r.isMasked ? 'รอตรวจสอบรหัสไปรษณีย์' : `สาย ${r.postalCode}`);
      const driver = r.assignedDriver || driverAssignments[r.postalCode] || '';
      const sla = evaluateOrderSla(r.orderTime, r.planDate || planDateIso);
      const flags = extractOrderNoteFlags(r.buyerNote, r.sellerNote);
      return [
        r.planDate || planDateIso,
        assigned,
        driver,
        getOnlineStatusLabelThai(r.deliveryStatus),
        sla.shortLabel,
        sla.businessDaysElapsed ?? '',
        flags.needsTaxInvoice ? 'ขอใบกำกับภาษี' : '',
        r.isMasked ? '****' : r.postalCode,
        r.orderNumber,
        r.platform,
        r.recipientName,
        r.phone ? `'${r.phone}` : '',
        r.address,
        r.city,
        r.buyerNote,
        r.sellerNote,
        r.orderTime,
        r.productName,
        r.sku,
        r.quantity,
        r.packsPerUnit ?? 1,
        r.totalPacks ?? r.quantity,
        r.isNonWater ? 'ไม่ใช่น้ำดื่ม (แยกออก)' : 'น้ำดื่ม',
      ]
        .map(escapeCell)
        .join(',');
    }),
  ];

  return `\uFEFF${lines.join('\r\n')}`;
}

function getLocalIsoDateToday(): string {
  return getTodayThailandDateIso();
}

function formatThaiOrderTimeShort(isoOrDate?: string): string {
  const d = isoOrDate ? parseDateRobust(isoOrDate) : new Date();
  if (Number.isNaN(d.getTime())) return '';
  const bkk = new Date(d.getTime() + 7 * 60 * 60 * 1000);
  const months = [
    'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
    'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.',
  ];
  const day = String(bkk.getUTCDate()).padStart(2, '0');
  const month = months[bkk.getUTCMonth()] || '';
  const year = bkk.getUTCFullYear();
  const hh = String(bkk.getUTCHours()).padStart(2, '0');
  const mi = String(bkk.getUTCMinutes()).padStart(2, '0');
  return `${day} ${month} ${year} ${hh}:${mi}`;
}

function resolveCatalogSkuForSalesItem(
  products: Product[],
  productId?: string,
  name?: string
): string {
  if (productId) {
    const byId = products.find((p) => p.id === productId);
    if (byId?.sku) return byId.sku.trim();
  }
  const cleanName = String(name || '').replace(/^\[(?:แถมฟรี|ของแถม)\]\s*/i, '').trim().toLowerCase();
  if (cleanName) {
    const byName = products.find((p) => String(p.name || '').trim().toLowerCase() === cleanName);
    if (byName?.sku) return byName.sku.trim();
  }
  return '';
}

export interface MultiDropTagMeta {
  parentOrderNumber: string;
  stopNumber: number;
  totalStops: number;
  paymentCollectionMode: MultiDropPaymentMode;
  lumpSumStopNumber?: number;
  parentCustomerName?: string;
}

export interface MultiDropStopPinPayload {
  addressQuery: string;
  lat: number;
  lng: number;
  formattedAddress: string;
}

export function buildMultiDropStopOrderNumber(parentOrderNumber: string, stopNumber: number): string {
  return `${String(parentOrderNumber || '').trim()}-D${Math.max(1, Math.floor(stopNumber || 1))}`;
}

/**
 * Returns true if `rowOrderNumber` is either the exact parent order number
 * OR one of its multi-drop stop order numbers (`PARENT-D1`, `PARENT-D2`, or truck-split `PARENT-D1-1`).
 */
export function isOrderRowBelongingToSalesOrder(
  rowOrderNumber: string,
  parentOrderNumber: string
): boolean {
  const rowNorm = String(rowOrderNumber || '').trim().toUpperCase();
  const parentNorm = String(parentOrderNumber || '').trim().toUpperCase();
  if (!rowNorm || !parentNorm) return false;
  if (rowNorm === parentNorm) return true;
  if (!rowNorm.startsWith(`${parentNorm}-D`)) return false;
  const suffix = rowNorm.slice(parentNorm.length);
  return /^-D\d+(?:-\d+)?$/i.test(suffix);
}

export function extractParentOrderNumberFromStop(orderNumber?: string): string {
  const clean = String(orderNumber || '').trim();
  const match = clean.match(/^(.+?)-D\d+(?:-\d+)?$/i);
  return match ? match[1].trim() : clean;
}

export function buildMultiDropTag(meta: MultiDropTagMeta): string {
  const safeParent = String(meta.parentOrderNumber || '').replace(/[\|\[\]]/g, '').trim();
  const safeCust = String(meta.parentCustomerName || '').replace(/[\|\[\]]/g, '').trim().slice(0, 80);
  const payPart =
    meta.paymentCollectionMode === 'lump_sum'
      ? `lump_sum@${Math.max(1, Math.floor(meta.lumpSumStopNumber || 1))}`
      : 'split';
  const parts = [
    `หลายจุด:${safeParent}`,
    `จุด:${Math.max(1, meta.stopNumber)}/${Math.max(1, meta.totalStops)}`,
    `เก็บ:${payPart}`,
  ];
  if (safeCust) {
    parts.push(`ลูกค้าแม่:${safeCust}`);
  }
  return `[${parts.join('|')}]`;
}

export function parseMultiDropMeta(sellerNote?: string): MultiDropTagMeta | null {
  const text = String(sellerNote || '');
  const match = text.match(/\[หลายจุด:([^\]]+)\]/);
  if (!match || !match[1]) return null;
  const tokens = match[1].split('|');
  const parentOrderNumber = String(tokens[0] || '').trim();
  if (!parentOrderNumber) return null;

  let stopNumber = 1;
  let totalStops = 2;
  let paymentCollectionMode: MultiDropPaymentMode = 'split';
  let lumpSumStopNumber: number | undefined;
  let parentCustomerName: string | undefined;

  for (let i = 1; i < tokens.length; i += 1) {
    const t = tokens[i].trim();
    if (t.startsWith('จุด:')) {
      const m = t.slice(4).match(/^(\d+)\/(\d+)$/);
      if (m) {
        stopNumber = Math.max(1, parseInt(m[1], 10));
        totalStops = Math.max(stopNumber, parseInt(m[2], 10));
      }
    } else if (t.startsWith('เก็บ:')) {
      const val = t.slice(5).trim();
      if (val.startsWith('lump_sum')) {
        paymentCollectionMode = 'lump_sum';
        const atMatch = val.match(/@(\d+)/);
        lumpSumStopNumber = atMatch ? Math.max(1, parseInt(atMatch[1], 10)) : 1;
      } else {
        paymentCollectionMode = 'split';
      }
    } else if (t.startsWith('ลูกค้าแม่:')) {
      parentCustomerName = t.slice(10).trim() || undefined;
    }
  }

  return {
    parentOrderNumber,
    stopNumber,
    totalStops,
    paymentCollectionMode,
    lumpSumStopNumber,
    parentCustomerName,
  };
}

export function stripMultiDropTagsFromSellerNote(sellerNote?: string): string {
  return String(sellerNote || '')
    .replace(/\[หลายจุด:[^\]]+\]/g, '')
    .replace(/\[พิกัดจุด:[^\]]+\]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function parseStopCoordsFromSellerNote(
  sellerNote?: string
): { latitude?: number; longitude?: number } {
  const m = String(sellerNote || '').match(/\[พิกัดจุด:(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)\]/);
  if (!m) return {};
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return {};
  return { latitude: lat, longitude: lng };
}

/**
 * Computes exact per-stop discount and payment collection amounts for a Multi-Drop order,
 * supporting both 'split' (proportional per stop) and 'lump_sum' (100% at one chosen stop).
 */
export function computeMultiDropStopCollections(
  stops: Pick<OrderDeliveryStop, 'stopNumber' | 'items'>[],
  orderDiscount: number,
  paymentCollectionMode: MultiDropPaymentMode = 'split',
  lumpSumStopNumber = 1
): Array<{
  stopNumber: number;
  grossAmount: number;
  allocatedDiscount: number;
  collectAmount: number;
  isPaymentCollector: boolean;
}> {
  const safeDiscount = Math.max(0, Number(orderDiscount) || 0);
  const grossList = stops.map((s) =>
    Math.round(
      (s.items || []).reduce(
        (sum, it) =>
          sum + Math.max(0, Number(it.quantity) || 0) * Math.max(0, Number(it.unitPrice) || 0),
        0
      ) * 100
    ) / 100
  );
  const totalGross = Math.round(grossList.reduce((a, b) => a + b, 0) * 100) / 100;
  const totalNet = Math.max(0, Math.round((totalGross - safeDiscount) * 100) / 100);

  if (paymentCollectionMode === 'lump_sum') {
    const validStopNums = new Set(stops.map((s) => s.stopNumber));
    const targetCollector = validStopNums.has(lumpSumStopNumber)
      ? lumpSumStopNumber
      : stops[0]?.stopNumber || 1;
    return stops.map((s, idx) => {
      const isCollector = s.stopNumber === targetCollector;
      return {
        stopNumber: s.stopNumber,
        grossAmount: grossList[idx],
        allocatedDiscount: isCollector ? safeDiscount : 0,
        collectAmount: isCollector ? totalNet : 0,
        isPaymentCollector: isCollector,
      };
    });
  }

  // Split payment mode: distribute discount proportionally across stops so sum === orderNet
  let remainingDiscount = safeDiscount;
  return stops.map((s, idx) => {
    const gross = grossList[idx];
    let allocDisc = 0;
    if (safeDiscount > 0 && totalGross > 0) {
      if (idx === stops.length - 1) {
        allocDisc = Math.max(0, Math.round(remainingDiscount * 100) / 100);
      } else {
        allocDisc = Math.min(
          remainingDiscount,
          Math.round(((safeDiscount * gross) / totalGross) * 100) / 100
        );
        remainingDiscount = Math.max(0, Math.round((remainingDiscount - allocDisc) * 100) / 100);
      }
    }
    const collect = Math.max(0, Math.round((gross - allocDisc) * 100) / 100);
    return {
      stopNumber: s.stopNumber,
      grossAmount: gross,
      allocatedDiscount: allocDisc,
      collectAmount: collect,
      isPaymentCollector: true,
    };
  });
}

function parseDeliveryDateAndSlot(
  rawDeliveryDate: string,
  fallbackCreatedAt?: string
): { planDate: string; timeSlotPart: string } {
  const clean = String(rawDeliveryDate || '').trim();
  let parsedPlanDate = '';
  let timeSlotPart = '';
  const isoMatch = clean.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);
  const dmyMatch = clean.match(/\b(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})\b/);
  if (isoMatch) {
    let y = parseInt(isoMatch[1], 10);
    if (y > 2400) y -= 543;
    const m = String(parseInt(isoMatch[2], 10)).padStart(2, '0');
    const d = String(parseInt(isoMatch[3], 10)).padStart(2, '0');
    parsedPlanDate = `${y}-${m}-${d}`;
    timeSlotPart = clean.replace(isoMatch[0], '').trim();
  } else if (dmyMatch) {
    const d = String(parseInt(dmyMatch[1], 10)).padStart(2, '0');
    const m = String(parseInt(dmyMatch[2], 10)).padStart(2, '0');
    let y = parseInt(dmyMatch[3], 10);
    if (y > 2400) y -= 543;
    parsedPlanDate = `${y}-${m}-${d}`;
    timeSlotPart = clean.replace(dmyMatch[0], '').trim();
  } else {
    const createdIsoMatch = String(fallbackCreatedAt || '').match(/\b(\d{4}-\d{2}-\d{2})\b/);
    parsedPlanDate = createdIsoMatch ? createdIsoMatch[1] : getLocalIsoDateToday();
    timeSlotPart = clean;
  }
  return {
    planDate: parsedPlanDate || getLocalIsoDateToday(),
    timeSlotPart,
  };
}

/**
 * Converts a Sales order (single-drop OR multi-drop, including paid items AND freebies)
 * into `OnlineDeliveryPlan` / `SalesDeliveryPlan` rows with distinct freebie SKU keys.
 * For multi-drop orders, emits independent delivery stop jobs (`ORD-xxx-D1`, `-D2`, ...)
 * each with its own delivery date, recipient, address, items, GPS pin, and payment collection tag.
 */
export function buildOnlineDeliveryPlanRowsFromSalesOrder(
  order: Order,
  products: Product[] = [],
  options?: { postalCodeOverride?: string; cityOverride?: string; platformOverride?: string }
): {
  planDate: string;
  rows: OnlineOrderRawRow[];
  postalCode: string;
  city: string;
  addressQuery: string;
  stopPins?: MultiDropStopPinPayload[];
} {
  const effectivePlatform = options?.platformOverride || SALES_MOTOCYCLE_PLATFORM;
  const fallbackSkuPrefix =
    effectivePlatform === SALES_PREORDER_PLATFORM ? 'PO' : 'MC';

  const taxInvoiceNoteTag = order.requireTaxInvoice
    ? order.taxInvoiceDetails?.companyName || order.taxInvoiceDetails?.taxId
      ? `[ขอใบกำกับภาษี: ${order.taxInvoiceDetails.companyName || order.customerName}${
          order.taxInvoiceDetails.taxId ? ` TaxID:${order.taxInvoiceDetails.taxId}` : ''
        }${
          order.taxInvoiceDetails.branchType === 'branch'
            ? ` สาขา:${order.taxInvoiceDetails.branchNumber || '-'}`
            : ''
        }]`
      : 'ขอใบกำกับภาษี'
    : '';
  const baseSellerNoteParts = [
    order.salespersonName ? `เซลล์: ${order.salespersonName}` : '',
    taxInvoiceNoteTag,
  ].filter(Boolean);
  const baseSellerNote = baseSellerNoteParts.join(' · ');
  const discountVal = Math.max(0, Number(order.discount) || 0);
  const orderTime = formatThaiOrderTimeShort(order.createdAt);

  const cleanOrderNoteWithoutPaymentPrefix = String(order.note || '')
    .trim()
    .replace(/^(?:โอนเงินเข้าบัญชี|โอนเงินแล้ว|เก็บเงินสดหน้างาน|เงินสด|เครดิต)(?:\s*[·\-:|]\s*|\s+|$)/, '')
    .trim();

  const paymentMethodWord =
    order.paymentMethod === 'cash'
      ? 'เงินสด'
      : order.paymentMethod === 'credit'
        ? 'เครดิต'
        : 'โอนเงินเข้าบัญชี';

  // === MULTI-DROP ORDER PATH ===
  const hasMultiDropStops =
    order.deliveryMode === 'multi_drop' &&
    Array.isArray(order.deliveryStops) &&
    order.deliveryStops.length >= 2;

  if (hasMultiDropStops) {
    const sortedStops = [...(order.deliveryStops || [])].sort(
      (a, b) => (a.stopNumber || 0) - (b.stopNumber || 0)
    );
    const totalStops = sortedStops.length;
    const collectionMode: MultiDropPaymentMode = order.paymentCollectionMode || 'split';
    const lumpSumStop = Math.max(1, Math.floor(order.lumpSumStopNumber || 1));
    const allocations = computeMultiDropStopCollections(
      sortedStops,
      discountVal,
      collectionMode,
      lumpSumStop
    );

    const allRows: OnlineOrderRawRow[] = [];
    const stopPins: MultiDropStopPinPayload[] = [];
    let earliestPlanDate = '';
    let firstPostalCode = '';
    let firstCity = '';
    let firstAddressQuery = '';

    sortedStops.forEach((stop, stopIdx) => {
      const stopNumber = stop.stopNumber || stopIdx + 1;
      const stopOrderNumber = buildMultiDropStopOrderNumber(order.orderNumber, stopNumber);
      const alloc = allocations[stopIdx] || {
        stopNumber,
        grossAmount: 0,
        allocatedDiscount: 0,
        collectAmount: 0,
        isPaymentCollector: true,
      };

      const { planDate: stopPlanDate, timeSlotPart: stopTimeSlot } = parseDeliveryDateAndSlot(
        stop.requestedDeliveryDate || order.requestedDeliveryDate || '',
        order.createdAt
      );
      if (!earliestPlanDate || stopPlanDate < earliestPlanDate) {
        earliestPlanDate = stopPlanDate;
      }

      const rawStopAddr = String(stop.address || order.location?.address || '').trim();
      const stopPostal = extractThaiPostalCodeFromText(rawStopAddr);
      const stopCity = extractThaiDistrictFromText(rawStopAddr);
      const stopFullAddress =
        stopPostal && rawStopAddr && !rawStopAddr.includes(stopPostal)
          ? `${rawStopAddr} ${stopPostal}`
          : rawStopAddr || (stopPostal ? `รหัสไปรษณีย์ ${stopPostal}` : '');
      const stopIsMasked = !stopPostal || stopPostal.length !== 5;
      const stopPhone = normalizeThaiPhone(stop.recipientPhone || order.customerPhone || '');

      const cleanAddrForPin = stopFullAddress.replace(/\*+/g, '').replace(/\s+/g, ' ').trim();
      const pinParts: string[] = [];
      if (cleanAddrForPin.length >= 6) {
        pinParts.push(cleanAddrForPin);
        if (stopCity && !cleanAddrForPin.includes(stopCity)) pinParts.push(stopCity);
        if (stopPostal && !cleanAddrForPin.includes(stopPostal)) pinParts.push(stopPostal);
      } else {
        if (stopCity) pinParts.push(stopCity);
        if (stopPostal) pinParts.push(stopPostal);
      }
      const stopAddressQuery = pinParts.join(' ');
      if (stopIdx === 0) {
        firstPostalCode = stopPostal;
        firstCity = stopCity;
        firstAddressQuery = stopAddressQuery;
      }

      if (
        stopAddressQuery &&
        typeof stop.latitude === 'number' &&
        typeof stop.longitude === 'number' &&
        Number.isFinite(stop.latitude) &&
        Number.isFinite(stop.longitude) &&
        (Math.abs(stop.latitude) > 0.001 || Math.abs(stop.longitude) > 0.001)
      ) {
        stopPins.push({
          addressQuery: stopAddressQuery,
          lat: stop.latitude,
          lng: stop.longitude,
          formattedAddress: stop.address || stopAddressQuery,
        });
      }

      // Build stop-specific payment tag (split vs lump-sum)
      let stopPaymentTag = '';
      if (collectionMode === 'lump_sum') {
        if (alloc.isPaymentCollector) {
          stopPaymentTag = `[${paymentMethodWord} ฿${alloc.collectAmount.toLocaleString()}] [เก็บรวมทั้งบิลที่จุดนี้ · จุด ${stopNumber}/${totalStops}]`;
        } else {
          stopPaymentTag = `[${paymentMethodWord} ฿0] [เก็บเงินรวมที่จุด ${lumpSumStop} แล้ว · จุด ${stopNumber}/${totalStops}]`;
        }
      } else {
        stopPaymentTag = `[${paymentMethodWord} ฿${alloc.collectAmount.toLocaleString()}] [แยกเก็บ · จุด ${stopNumber}/${totalStops}]`;
      }

      const stopNoteClean = String(stop.note || '').trim();
      const stopBuyerNote = [
        stopPaymentTag,
        stopTimeSlot,
        stopNoteClean || cleanOrderNoteWithoutPaymentPrefix,
      ]
        .filter(Boolean)
        .join(' ');

      const multiDropTag = buildMultiDropTag({
        parentOrderNumber: order.orderNumber,
        stopNumber,
        totalStops,
        paymentCollectionMode: collectionMode,
        lumpSumStopNumber: collectionMode === 'lump_sum' ? lumpSumStop : undefined,
        parentCustomerName: order.customerName,
      });
      const coordTag =
        typeof stop.latitude === 'number' &&
        typeof stop.longitude === 'number' &&
        Number.isFinite(stop.latitude) &&
        Number.isFinite(stop.longitude)
          ? `[พิกัดจุด:${stop.latitude.toFixed(6)},${stop.longitude.toFixed(6)}]`
          : '';
      const stopBaseSellerNote = [baseSellerNote, multiDropTag, coordTag].filter(Boolean).join(' ');

      const stopDeliveryStatus = mapSalesStatusToOnlineStatus(stop.status || order.status);
      const usedSkuCounter = new Map<string, number>();
      const makeUniqueSku = (rawSku: string, fallbackPrefix: string, isFreebie: boolean): string => {
        const base = (rawSku || fallbackPrefix).trim().toUpperCase();
        const tagged = isFreebie ? (base.endsWith('-FREE') ? base : `${base}-FREE`) : base;
        const count = (usedSkuCounter.get(tagged) || 0) + 1;
        usedSkuCounter.set(tagged, count);
        return count > 1 ? `${tagged}-${count}` : tagged;
      };

      const stopItems = (stop.items || []).filter((it) => Number(it.quantity) > 0);
      const stopFreebies = (stop.freebies || []).filter((fb) => Number(fb.quantity) > 0);
      let stampedDiscountForStop = false;

      stopItems.forEach((item, idx) => {
        const qty = Math.max(1, Number(item.quantity) || 1);
        const unitPrice = Math.max(0, Number(item.unitPrice) || 0);
        const catalogSku = resolveCatalogSkuForSalesItem(products, item.productId, item.name);
        const sku = makeUniqueSku(catalogSku, `${fallbackSkuPrefix}-ITEM-${idx + 1}`, false);
        const itemSellerTags: string[] = [stopBaseSellerNote];
        if (unitPrice > 0) itemSellerTags.push(`[ราคา@${unitPrice}]`);
        if (!stampedDiscountForStop && alloc.allocatedDiscount > 0) {
          itemSellerTags.push(`[ส่วนลด@${alloc.allocatedDiscount}]`);
          stampedDiscountForStop = true;
        }
        allRows.push(
          enrichOnlineOrderRow({
            rowIndex: allRows.length + 1,
            planDate: stopPlanDate,
            orderNumber: stopOrderNumber,
            platform: effectivePlatform,
            recipientName: stop.recipientName || order.customerName || 'ลูกค้า',
            phone: stopPhone,
            rawPhone: stop.recipientPhone || order.customerPhone || '',
            address: stopFullAddress,
            city: stopCity,
            postalCode: stopIsMasked ? 'UNKNOWN' : stopPostal,
            rawPostalCode: stopPostal,
            isMasked: stopIsMasked,
            productName: item.name || 'สินค้า',
            sku,
            quantity: qty,
            buyerNote: stopBuyerNote,
            sellerNote: itemSellerTags.filter(Boolean).join(' '),
            orderTime,
            assignedRoute: stop.deliveryVehicle || '',
            assignedDriver: stop.deliveryDriverName || '',
            deliveryStatus: stopDeliveryStatus,
            updatedAt: order.updatedAt || new Date().toISOString(),
            source: 'sheets',
            billNumber: String(order.billNumber || '').trim(),
          })
        );
      });

      stopFreebies.forEach((freebie, idx) => {
        const qty = Math.max(1, Number(freebie.quantity) || 1);
        const catalogSku = resolveCatalogSkuForSalesItem(products, freebie.productId, freebie.name);
        const sku = makeUniqueSku(catalogSku, `${fallbackSkuPrefix}-FREE-${idx + 1}`, true);
        const cleanFreebieName = String(freebie.name || 'ของแถม')
          .replace(/^\[(?:แถมฟรี|ของแถม)\]\s*/i, '')
          .trim();
        allRows.push(
          enrichOnlineOrderRow({
            rowIndex: allRows.length + 1,
            planDate: stopPlanDate,
            orderNumber: stopOrderNumber,
            platform: effectivePlatform,
            recipientName: stop.recipientName || order.customerName || 'ลูกค้า',
            phone: stopPhone,
            rawPhone: stop.recipientPhone || order.customerPhone || '',
            address: stopFullAddress,
            city: stopCity,
            postalCode: stopIsMasked ? 'UNKNOWN' : stopPostal,
            rawPostalCode: stopPostal,
            isMasked: stopIsMasked,
            productName: `[ของแถม] ${cleanFreebieName}`,
            sku,
            quantity: qty,
            buyerNote: stopBuyerNote,
            sellerNote: stopBaseSellerNote,
            orderTime,
            assignedRoute: stop.deliveryVehicle || '',
            assignedDriver: stop.deliveryDriverName || '',
            deliveryStatus: stopDeliveryStatus,
            updatedAt: order.updatedAt || new Date().toISOString(),
            source: 'sheets',
            billNumber: String(order.billNumber || '').trim(),
          })
        );
      });

      if (stopItems.length === 0 && stopFreebies.length === 0) {
        const fallbackSku = makeUniqueSku('', `${fallbackSkuPrefix}-ITEM-1`, false);
        allRows.push(
          enrichOnlineOrderRow({
            rowIndex: allRows.length + 1,
            planDate: stopPlanDate,
            orderNumber: stopOrderNumber,
            platform: effectivePlatform,
            recipientName: stop.recipientName || order.customerName || 'ลูกค้า',
            phone: stopPhone,
            rawPhone: stop.recipientPhone || order.customerPhone || '',
            address: stopFullAddress,
            city: stopCity,
            postalCode: stopIsMasked ? 'UNKNOWN' : stopPostal,
            rawPostalCode: stopPostal,
            isMasked: stopIsMasked,
            productName: 'รายการสินค้า (ตรวจสอบในบิล)',
            sku: fallbackSku,
            quantity: 1,
            buyerNote: stopBuyerNote,
            sellerNote: stopBaseSellerNote,
            orderTime,
            assignedRoute: stop.deliveryVehicle || '',
            assignedDriver: stop.deliveryDriverName || '',
            deliveryStatus: stopDeliveryStatus,
            updatedAt: order.updatedAt || new Date().toISOString(),
            source: 'sheets',
            billNumber: String(order.billNumber || '').trim(),
          })
        );
      }
    });

    return {
      planDate: earliestPlanDate || getLocalIsoDateToday(),
      rows: allRows,
      postalCode: firstPostalCode,
      city: firstCity,
      addressQuery: firstAddressQuery,
      stopPins,
    };
  }

  // === SINGLE-DROP ORDER PATH (100% unchanged) ===
  const { planDate, timeSlotPart } = parseDeliveryDateAndSlot(
    order.requestedDeliveryDate || '',
    order.createdAt
  );

  const rawAddress = String(order.location?.address || '').trim();
  const postalCode =
    String(options?.postalCodeOverride || '').replace(/\D/g, '').slice(0, 5) ||
    extractThaiPostalCodeFromText(rawAddress);
  const city =
    String(options?.cityOverride || '').trim() ||
    extractThaiDistrictFromText(rawAddress);
  const fullAddress =
    postalCode && rawAddress && !rawAddress.includes(postalCode)
      ? `${rawAddress} ${postalCode}`
      : rawAddress || (postalCode ? `รหัสไปรษณีย์ ${postalCode}` : '');

  const cleanPhone = normalizeThaiPhone(order.customerPhone || '');
  const netAmt = Number(order.netAmount) || 0;
  const paymentTag = `[${paymentMethodWord} ฿${netAmt.toLocaleString()}]`;

  const buyerNoteParts = [
    paymentTag,
    timeSlotPart,
    cleanOrderNoteWithoutPaymentPrefix,
  ].filter(Boolean);
  const buyerNote = buyerNoteParts.join(' ');

  const deliveryStatus = mapSalesStatusToOnlineStatus(order.status);
  const isMasked = !postalCode || postalCode.length !== 5;

  const rows: OnlineOrderRawRow[] = [];
  const usedSkuCounter = new Map<string, number>();

  const makeUniqueSku = (rawSku: string, fallbackPrefix: string, isFreebie: boolean): string => {
    const base = (rawSku || fallbackPrefix).trim().toUpperCase();
    const tagged = isFreebie ? (base.endsWith('-FREE') ? base : `${base}-FREE`) : base;
    const count = (usedSkuCounter.get(tagged) || 0) + 1;
    usedSkuCounter.set(tagged, count);
    return count > 1 ? `${tagged}-${count}` : tagged;
  };

  (order.items || []).forEach((item, idx) => {
    const qty = Math.max(1, Number(item.quantity) || 1);
    const unitPrice = Math.max(0, Number(item.unitPrice) || 0);
    const catalogSku = resolveCatalogSkuForSalesItem(products, item.productId, item.name);
    const sku = makeUniqueSku(catalogSku, `${fallbackSkuPrefix}-ITEM-${idx + 1}`, false);
    const itemSellerNoteTags: string[] = [];
    if (baseSellerNote) itemSellerNoteTags.push(baseSellerNote);
    if (unitPrice > 0) itemSellerNoteTags.push(`[ราคา@${unitPrice}]`);
    if (idx === 0 && discountVal > 0) itemSellerNoteTags.push(`[ส่วนลด@${discountVal}]`);
    const itemSellerNote = itemSellerNoteTags.join(' ');
    rows.push(
      enrichOnlineOrderRow({
        rowIndex: idx + 1,
        planDate,
        orderNumber: order.orderNumber,
        platform: effectivePlatform,
        recipientName: order.customerName || 'ลูกค้า',
        phone: cleanPhone,
        rawPhone: order.customerPhone || '',
        address: fullAddress,
        city,
        postalCode: isMasked ? 'UNKNOWN' : postalCode,
        rawPostalCode: postalCode,
        isMasked,
        productName: item.name || 'สินค้า',
        sku,
        quantity: qty,
        buyerNote,
        sellerNote: itemSellerNote,
        orderTime,
        assignedRoute: order.deliveryVehicle || '',
        assignedDriver: order.deliveryDriverName || '',
        deliveryStatus,
        updatedAt: order.updatedAt || new Date().toISOString(),
        source: 'sheets',
        billNumber: String(order.billNumber || '').trim(),
      })
    );
  });

  (order.freebies || []).forEach((freebie, idx) => {
    const qty = Math.max(1, Number(freebie.quantity) || 1);
    const catalogSku = resolveCatalogSkuForSalesItem(products, freebie.productId, freebie.name);
    const sku = makeUniqueSku(catalogSku, `${fallbackSkuPrefix}-FREE-${idx + 1}`, true);
    const cleanFreebieName = String(freebie.name || 'ของแถม')
      .replace(/^\[(?:แถมฟรี|ของแถม)\]\s*/i, '')
      .trim();
    rows.push(
      enrichOnlineOrderRow({
        rowIndex: rows.length + 1,
        planDate,
        orderNumber: order.orderNumber,
        platform: effectivePlatform,
        recipientName: order.customerName || 'ลูกค้า',
        phone: cleanPhone,
        rawPhone: order.customerPhone || '',
        address: fullAddress,
        city,
        postalCode: isMasked ? 'UNKNOWN' : postalCode,
        rawPostalCode: postalCode,
        isMasked,
        productName: `[ของแถม] ${cleanFreebieName}`,
        sku,
        quantity: qty,
        buyerNote,
        sellerNote: baseSellerNote,
        orderTime,
        assignedRoute: order.deliveryVehicle || '',
        assignedDriver: order.deliveryDriverName || '',
        deliveryStatus,
        updatedAt: order.updatedAt || new Date().toISOString(),
        source: 'sheets',
        billNumber: String(order.billNumber || '').trim(),
      })
    );
  });

  // Never silently drop a sales order whose item cell in Sheets was blank, "-", or unparseable
  if (rows.length === 0) {
    const fallbackSku = makeUniqueSku('', `${fallbackSkuPrefix}-ITEM-1`, false);
    rows.push(
      enrichOnlineOrderRow({
        rowIndex: 1,
        planDate,
        orderNumber: order.orderNumber,
        platform: effectivePlatform,
        recipientName: order.customerName || 'ลูกค้า',
        phone: cleanPhone,
        rawPhone: order.customerPhone || '',
        address: fullAddress,
        city,
        postalCode: isMasked ? 'UNKNOWN' : postalCode,
        rawPostalCode: postalCode,
        isMasked,
        productName: cleanOrderNoteWithoutPaymentPrefix || 'รายการสินค้า (ตรวจสอบในบิล)',
        sku: fallbackSku,
        quantity: 1,
        buyerNote,
        sellerNote: baseSellerNote,
        orderTime,
        assignedRoute: order.deliveryVehicle || '',
        assignedDriver: order.deliveryDriverName || '',
        deliveryStatus,
        updatedAt: order.updatedAt || new Date().toISOString(),
        source: 'sheets',
        billNumber: String(order.billNumber || '').trim(),
      })
    );
  }

  const cleanAddrForPin = fullAddress.replace(/\*+/g, '').replace(/\s+/g, ' ').trim();
  const pinParts: string[] = [];
  if (cleanAddrForPin.length >= 6) {
    pinParts.push(cleanAddrForPin);
    if (city && !cleanAddrForPin.includes(city)) pinParts.push(city);
    if (postalCode && !cleanAddrForPin.includes(postalCode)) pinParts.push(postalCode);
  } else {
    if (city) pinParts.push(city);
    if (postalCode) pinParts.push(postalCode);
  }

  return {
    planDate,
    rows,
    postalCode,
    city,
    addressQuery: pinParts.join(' '),
  };
}

const THAI_MONTH_TO_INDEX: Record<string, number> = {
  'ม.ค.': 0, 'มกราคม': 0,
  'ก.พ.': 1, 'กุมภาพันธ์': 1,
  'มี.ค.': 2, 'มีนาคม': 2,
  'เม.ย.': 3, 'เมษายน': 3,
  'พ.ค.': 4, 'พฤษภาคม': 4,
  'มิ.ย.': 5, 'มิถุนายน': 5,
  'ก.ค.': 6, 'กรกฎาคม': 6,
  'ส.ค.': 7, 'สิงหาคม': 7,
  'ก.ย.': 8, 'กันยายน': 8,
  'ต.ค.': 9, 'ตุลาคม': 9,
  'พ.ย.': 10, 'พฤศจิกายน': 10,
  'ธ.ค.': 11, 'ธันวาคม': 11,
};

function parseThaiOrderTimeToIso(
  orderTime?: string,
  planDate?: string,
  updatedAt?: string
): string {
  const toUtcPlus7Iso = (
    year: number,
    month1To12: number,
    day: number,
    hh = 9,
    mi = 0,
    ss = 0
  ): string | null => {
    if (year < 2000 || year > 2100 || month1To12 < 1 || month1To12 > 12 || day < 1 || day > 31) {
      return null;
    }
    const safeH = Math.min(23, Math.max(0, Number.isFinite(hh) ? hh : 0));
    const safeM = Math.min(59, Math.max(0, Number.isFinite(mi) ? mi : 0));
    const safeS = Math.min(59, Math.max(0, Number.isFinite(ss) ? ss : 0));
    const iso = `${year}-${String(month1To12).padStart(2, '0')}-${String(day).padStart(2, '0')}T${String(safeH).padStart(2, '0')}:${String(safeM).padStart(2, '0')}:${String(safeS).padStart(2, '0')}+07:00`;
    const check = new Date(iso);
    return Number.isNaN(check.getTime()) ? null : iso;
  };

  const normalizeOrderYear = (rawYear: number): number => {
    if (rawYear >= 2400) return rawYear - 543;
    if (rawYear >= 100) return rawYear;
    // 2-digit year: >= 40 is Thai BE short year (e.g. 69 -> 2569 -> 2026), < 40 is CE (e.g. 26 -> 2026)
    return rawYear >= 40 ? 2500 + rawYear - 543 : 2000 + rawYear;
  };

  const raw = String(orderTime || '').trim().replace(/^'+/, '');
  if (raw) {
    // 1. Thai short/full format: "06 ธ.ค. 2026 14:30" or "06 ธ.ค. 69 14:30" or "06 ธ.ค. 2569"
    const thaiMatch = raw.match(
      /^(\d{1,2})\s+([ก-๙.]+)\s+(\d{2,4})(?:[,\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/
    );
    if (thaiMatch) {
      const day = Number(thaiMatch[1]);
      const monthIdx = THAI_MONTH_TO_INDEX[thaiMatch[2].trim()];
      const year = normalizeOrderYear(Number(thaiMatch[3]));
      const hh = thaiMatch[4] !== undefined ? Number(thaiMatch[4]) : 9;
      const mi = thaiMatch[5] !== undefined ? Number(thaiMatch[5]) : 0;
      const ss = thaiMatch[6] !== undefined ? Number(thaiMatch[6]) : 0;
      if (monthIdx !== undefined) {
        const res = toUtcPlus7Iso(year, monthIdx + 1, day, hh, mi, ss);
        if (res) return res;
      }
    }

    // 2. Numeric dd/MM/yyyy HH:mm or dd-MM-yyyy HH:mm (supports 2-digit & 4-digit BE/CE years)
    const dmyMatch = raw.match(
      /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})(?:[,\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/
    );
    if (dmyMatch) {
      const day = Number(dmyMatch[1]);
      const month = Number(dmyMatch[2]);
      const year = normalizeOrderYear(Number(dmyMatch[3]));
      const hh = dmyMatch[4] !== undefined ? Number(dmyMatch[4]) : 9;
      const mi = dmyMatch[5] !== undefined ? Number(dmyMatch[5]) : 0;
      const ss = dmyMatch[6] !== undefined ? Number(dmyMatch[6]) : 0;
      const res = toUtcPlus7Iso(year, month, day, hh, mi, ss);
      if (res) return res;
    }

    // 3. ISO with timezone or YYYY-MM-DD (handles GAS Date cells accurately in UTC+7)
    if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw)) {
      const direct = new Date(raw);
      if (!Number.isNaN(direct.getTime())) return direct.toISOString();
    }
    const isoNoTz = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
    if (isoNoTz) {
      const year = normalizeOrderYear(Number(isoNoTz[1]));
      const res = toUtcPlus7Iso(
        year,
        Number(isoNoTz[2]),
        Number(isoNoTz[3]),
        isoNoTz[4] !== undefined ? Number(isoNoTz[4]) : 9,
        isoNoTz[5] !== undefined ? Number(isoNoTz[5]) : 0,
        isoNoTz[6] !== undefined ? Number(isoNoTz[6]) : 0
      );
      if (res) return res;
    }

    // 4. Generic robust fallback (Sheets serial number, etc.)
    const dateIso = getThailandDateIso(raw);
    if (dateIso) {
      const [y, m, d] = dateIso.split('-').map(Number);
      const res = toUtcPlus7Iso(y, m, d, 9, 0, 0);
      if (res) return res;
    }
  }

  // Fallback to updatedAt BEFORE planDate (because planDate is requestedDeliveryDate, often tomorrow!)
  const rawUpd = String(updatedAt || '').trim();
  if (rawUpd) {
    const updIso = getThailandDateIso(rawUpd);
    if (updIso) {
      const parsedUpd = parseDateRobust(rawUpd);
      if (!Number.isNaN(parsedUpd.getTime())) return parsedUpd.toISOString();
    }
  }

  // Last fallback to planDate (YYYY-MM-DD)
  const planIso = getThailandDateIso(planDate);
  if (planIso) {
    const [y, m, d] = planIso.split('-').map(Number);
    const res = toUtcPlus7Iso(y, m, d, 9, 0, 0);
    if (res) return res;
  }

  return new Date().toISOString();
}

function parsePaymentAndNoteFromBuyerNote(buyerNote?: string): {
  paymentMethod: Order['paymentMethod'];
  taggedNetAmount: number;
  timeSlot: string;
  cleanNote: string;
} {
  let text = String(buyerNote || '').trim();
  let paymentMethod: Order['paymentMethod'] = 'transfer';
  let taggedNetAmount = 0;

  const paymentRegex =
    /\[(เก็บเงินสดหน้างาน|เงินสด|เครดิต|โอนเงินเข้าบัญชี|โอนเงินแล้ว)(?:\s*฿?([\d,]+(?:\.\d+)?))?\]/;
  const payMatch = text.match(paymentRegex);
  if (payMatch) {
    const label = payMatch[1];
    if (label === 'เก็บเงินสดหน้างาน' || label === 'เงินสด') paymentMethod = 'cash';
    else if (label === 'เครดิต') paymentMethod = 'credit';
    else paymentMethod = 'transfer';
    taggedNetAmount = Number(String(payMatch[2] || '0').replace(/,/g, '')) || 0;
    text = text.replace(paymentRegex, '').trim();
  }

  // Extract optional delivery time slot e.g. "ช่วงเช้า (ก่อนเที่ยง)", "ช่วงบ่าย (13-17 น.)", "เวลา 10:30 น.", "ตามรอบปกติ", or "(ช่วงเช้า ...)"
  let timeSlot = '';
  const slotPatterns = [
    /\((?:ช่วงเช้า|ช่วงบ่าย|ตลอดวัน|เวลา)[^)]*\)/,
    /ช่วงเช้า\s*\([^)]*\)/,
    /ช่วงบ่าย\s*\([^)]*\)/,
    /เวลา\s*\d{1,2}[:.]\d{2}\s*น\.?/,
    /ตามรอบปกติ(?:\s*\([^)]*\))?/,
    /ช่วงเช้า|ช่วงบ่าย/,
  ];
  for (const pat of slotPatterns) {
    const m = text.match(pat);
    if (m) {
      timeSlot = m[0].trim();
      text = text.replace(m[0], '').trim();
      break;
    }
  }

  // Strip multi-drop collection indicator tags from buyerNote so cleanNote stays clean on edit
  text = text
    .replace(/\[(?:แยกเก็บ|เก็บรวมทั้งบิลที่จุดนี้|เก็บเงินรวมที่จุด\s*\d+\s*แล้ว)[^\]]*\]/g, '')
    .replace(/\[จุด\s*\d+\/\d+\]/g, '')
    .trim();

  return {
    paymentMethod,
    taggedNetAmount,
    timeSlot,
    cleanNote: text.replace(/\s{2,}/g, ' ').trim(),
  };
}

function resolveCatalogProductForOnlineRow(
  products: Product[],
  sku?: string,
  productName?: string
): Product | undefined {
  const cleanSku = String(sku || '')
    .trim()
    .toUpperCase()
    .replace(/-FREE(?:-\d+)?$/i, '')
    .replace(/-\d+$/, '');
  if (
    cleanSku &&
    !cleanSku.startsWith('MC-ITEM') &&
    !cleanSku.startsWith('MC-FREE') &&
    !cleanSku.startsWith('PO-ITEM') &&
    !cleanSku.startsWith('PO-FREE')
  ) {
    const byExactSku = products.find((p) => String(p.sku || '').trim().toUpperCase() === cleanSku);
    if (byExactSku) return byExactSku;
  }
  const cleanName = String(productName || '')
    .replace(/^\[(?:แถมฟรี|ของแถม)\]\s*/i, '')
    .trim()
    .toLowerCase();
  if (cleanName) {
    const byExactName = products.find(
      (p) => String(p.name || '').trim().toLowerCase() === cleanName
    );
    if (byExactName) return byExactName;
  }
  return undefined;
}

/**
 * Reconstructs Sales Motocycle (`online-...`) AND Sales Preorder (`po-plan-...`) `Order` objects
 * directly from `Total_DB_Online` (`OnlineDeliveryPlan` + `SalesDeliveryPlan`) rows
 * so OrderList, DashboardView, and Delivery Plans read from a single source of truth with zero duplicates.
 */
export function buildSalesOrdersFromOnlineDeliveryPlanRows(
  rows: OnlineOrderRawRow[],
  products: Product[] = [],
  staffList: StaffUser[] = []
): Order[] {
  const salesRows = (rows || []).filter(
    (r) => isPiggybackSalesRow(r) && String(r.orderNumber || '').trim()
  );
  if (salesRows.length === 0) return [];

  // Group by normalized parent order number (grouping multi-drop stops together under their parent bill)
  const byParentOrderKey = new Map<string, { rows: OnlineOrderRawRow[]; isMultiDrop: boolean }>();
  for (const row of salesRows) {
    const multiMeta = parseMultiDropMeta(row.sellerNote);
    const rawOrderNo = String(row.orderNumber || '').trim();
    const key = multiMeta
      ? multiMeta.parentOrderNumber.trim().toUpperCase()
      : rawOrderNo.toUpperCase();
    if (!key) continue;
    const existing = byParentOrderKey.get(key) || { rows: [], isMultiDrop: false };
    existing.rows.push(row);
    if (multiMeta) existing.isMultiDrop = true;
    byParentOrderKey.set(key, existing);
  }

  const reconstructed: Order[] = [];

  for (const [orderKey, groupEntry] of byParentOrderKey.entries()) {
    const allRowsForOrder = groupEntry.rows;

    // === MULTI-DROP PARENT RECONSTRUCTION ===
    if (groupEntry.isMultiDrop) {
      // Sub-group by individual stop orderNumber / stopNumber
      const stopBuckets = new Map<
        number,
        { stopNumber: number; rows: OnlineOrderRawRow[]; meta: MultiDropTagMeta | null }
      >();

      let detectedPaymentMode: MultiDropPaymentMode = 'split';
      let detectedLumpSumStop: number | undefined;
      let detectedParentCustomerName = '';
      let detectedParentOrderNumber = orderKey;

      for (const row of allRowsForOrder) {
        const meta = parseMultiDropMeta(row.sellerNote);
        if (meta) {
          detectedParentOrderNumber = meta.parentOrderNumber;
          detectedPaymentMode = meta.paymentCollectionMode;
          if (meta.lumpSumStopNumber) detectedLumpSumStop = meta.lumpSumStopNumber;
          if (meta.parentCustomerName && !detectedParentCustomerName) {
            detectedParentCustomerName = meta.parentCustomerName;
          }
        }
        const stopNum = meta?.stopNumber || 1;
        const bucket = stopBuckets.get(stopNum) || { stopNumber: stopNum, rows: [], meta };
        bucket.rows.push(row);
        if (meta && !bucket.meta) bucket.meta = meta;
        stopBuckets.set(stopNum, bucket);
      }

      const sortedBuckets = Array.from(stopBuckets.values()).sort(
        (a, b) => a.stopNumber - b.stopNumber
      );

      const deliveryStops: OrderDeliveryStop[] = [];
      const mergedItemsMap = new Map<string, OrderItem>();
      const mergedFreebiesMap = new Map<string, FreebieItem>();
      let totalDiscountAcrossStops = 0;
      let earliestPlanDate = '';
      let latestUpdatedAt = '';
      let parentPrimaryRow: OnlineOrderRawRow | null = null;
      const allActiveStopRows: OnlineOrderRawRow[] = [];

      for (const bucket of sortedBuckets) {
        // Keep only latest planDate for this specific stop (avoids rollover double counting)
        let stopLatestPlanDate = '';
        for (const r of bucket.rows) {
          const pd = String(r.planDate || '').trim();
          if (pd > stopLatestPlanDate) stopLatestPlanDate = pd;
        }
        const stopRows = stopLatestPlanDate
          ? bucket.rows.filter((r) => String(r.planDate || '').trim() === stopLatestPlanDate)
          : bucket.rows;
        const stopPrimary = stopRows[0];
        if (!stopPrimary) continue;
        if (!parentPrimaryRow) parentPrimaryRow = stopPrimary;
        allActiveStopRows.push(...stopRows);

        if (stopLatestPlanDate && (!earliestPlanDate || stopLatestPlanDate < earliestPlanDate)) {
          earliestPlanDate = stopLatestPlanDate;
        }
        if (stopPrimary.updatedAt && stopPrimary.updatedAt > latestUpdatedAt) {
          latestUpdatedAt = stopPrimary.updatedAt;
        }

        let stopOnlineStatus: OnlineDeliveryStatus = stopPrimary.deliveryStatus || 'pending';
        if (stopRows.some((r) => r.deliveryStatus === 'completed')) {
          stopOnlineStatus = 'completed';
        } else if (stopRows.every((r) => r.deliveryStatus === 'cancelled')) {
          stopOnlineStatus = 'cancelled';
        } else if (stopRows.some((r) => r.deliveryStatus === 'delivering')) {
          stopOnlineStatus = 'delivering';
        } else if (stopRows.some((r) => r.deliveryStatus === 'deferred')) {
          stopOnlineStatus = 'deferred';
        } else if (stopRows.some((r) => r.deliveryStatus === 'carryover')) {
          stopOnlineStatus = 'carryover';
        }
        const stopStatus = mapOnlineStatusToSalesStatus(stopOnlineStatus);

        const stopParsedBuyer = parsePaymentAndNoteFromBuyerNote(stopPrimary.buyerNote);
        const stopSellerCombined = stopRows.map((r) => String(r.sellerNote || '')).join(' ');
        const stopDiscMatch = stopSellerCombined.match(/\[ส่วนลด@([\d.,]+)\]/);
        const stopDiscount =
          stopDiscMatch && stopDiscMatch[1]
            ? Number(stopDiscMatch[1].replace(/,/g, '')) || 0
            : 0;
        totalDiscountAcrossStops =
          Math.round((totalDiscountAcrossStops + stopDiscount) * 100) / 100;

        const stopItems: OrderItem[] = [];
        const stopFreebies: FreebieItem[] = [];

        stopRows.forEach((row, idx) => {
          const rawName = String(row.productName || '').trim();
          const rawSku = String(row.sku || '').trim();
          const qty = Math.max(1, Number(row.quantity) || 1);
          const isFreebieRow =
            /^\[(?:ของแถม|แถมฟรี)\]/i.test(rawName) || /-FREE(?:-\d+)?$/i.test(rawSku);
          const catalogProd = resolveCatalogProductForOnlineRow(products, rawSku, rawName);

          if (isFreebieRow) {
            const cleanFreeName =
              rawName.replace(/^\[(?:ของแถม|แถมฟรี)\]\s*/i, '').trim() || 'ของแถม';
            const fb: FreebieItem = {
              id: `free-${orderKey}-d${bucket.stopNumber}-${idx}`,
              productId: catalogProd?.id,
              name: cleanFreeName,
              quantity: qty,
              unit: catalogProd?.unit || 'แพค',
            };
            stopFreebies.push(fb);
            const mKey = cleanFreeName.toLowerCase();
            const existingFb = mergedFreebiesMap.get(mKey);
            if (existingFb) {
              existingFb.quantity += qty;
            } else {
              mergedFreebiesMap.set(mKey, { ...fb, id: `free-${orderKey}-${mergedFreebiesMap.size}` });
            }
            return;
          }

          const rowPriceMatch = String(row.sellerNote || '').match(/\[ราคา@([\d.,]+)\]/);
          let unitPrice = 0;
          if (rowPriceMatch && rowPriceMatch[1]) {
            const parsedPrice = Number(rowPriceMatch[1].replace(/,/g, ''));
            if (Number.isFinite(parsedPrice) && parsedPrice >= 0) {
              unitPrice = parsedPrice;
            }
          }
          if (unitPrice === 0 && catalogProd && Number(catalogProd.price) > 0) {
            unitPrice = Number(catalogProd.price);
          }

          const itemObj: OrderItem = {
            id: `item-${orderKey}-d${bucket.stopNumber}-${idx}`,
            productId: catalogProd?.id,
            name: rawName || catalogProd?.name || 'สินค้า',
            quantity: qty,
            unitPrice,
            subtotal: Math.round(qty * unitPrice * 100) / 100,
            unit: catalogProd?.unit || 'แพค',
          };
          stopItems.push(itemObj);

          const mKey = `${itemObj.name.toLowerCase()}::${unitPrice}`;
          const existingIt = mergedItemsMap.get(mKey);
          if (existingIt) {
            existingIt.quantity += qty;
            existingIt.subtotal = Math.round(existingIt.quantity * existingIt.unitPrice * 100) / 100;
          } else {
            mergedItemsMap.set(mKey, {
              ...itemObj,
              id: `item-${orderKey}-${mergedItemsMap.size}`,
            });
          }
        });

        const stopAssignedRoute =
          stopRows.find((r) => String(r.assignedRoute || '').trim())?.assignedRoute || '';
        const stopAssignedDriver =
          stopRows.find((r) => String(r.assignedDriver || '').trim())?.assignedDriver || '';
        const stopAllUnassigned = stopRows.every((r) => isUnassignedStagingRow(r));
        const stopAllMcInbox = stopRows.every((r) => isPendingMcInboxRow(r));
        const stopIsAssigned =
          !stopAllUnassigned &&
          !stopAllMcInbox &&
          stopOnlineStatus !== 'cancelled' &&
          (Boolean(stopAssignedDriver.trim()) ||
            Boolean(stopAssignedRoute.trim()) ||
            stopOnlineStatus === 'delivering' ||
            stopOnlineStatus === 'completed');

        const coords = parseStopCoordsFromSellerNote(stopSellerCombined);
        const stopReqDate = stopLatestPlanDate
          ? stopParsedBuyer.timeSlot
            ? `${stopLatestPlanDate} ${stopParsedBuyer.timeSlot}`
            : stopLatestPlanDate
          : '';

        const stopGross =
          Math.round(stopItems.reduce((s, it) => s + (it.subtotal || 0), 0) * 100) / 100;
        const isCollector =
          detectedPaymentMode === 'lump_sum'
            ? bucket.stopNumber === (detectedLumpSumStop || 1)
            : true;
        const stopCollectAmt =
          detectedPaymentMode === 'lump_sum'
            ? isCollector
              ? stopParsedBuyer.taggedNetAmount || Math.max(0, stopGross - stopDiscount)
              : 0
            : Math.max(0, Math.round((stopGross - stopDiscount) * 100) / 100);

        deliveryStops.push({
          id: `stop-${orderKey}-${bucket.stopNumber}`,
          stopNumber: bucket.stopNumber,
          stopOrderNumber: stopPrimary.orderNumber.trim(),
          recipientName: stopPrimary.recipientName || detectedParentCustomerName || 'ลูกค้า',
          recipientPhone: stopPrimary.phone || stopPrimary.rawPhone || '',
          address: stopPrimary.address || '',
          latitude: coords.latitude,
          longitude: coords.longitude,
          mapsUrl:
            coords.latitude !== undefined && coords.longitude !== undefined
              ? `https://maps.google.com/?q=${coords.latitude},${coords.longitude}`
              : undefined,
          requestedDeliveryDate: stopReqDate,
          items: stopItems,
          freebies: stopFreebies.length > 0 ? stopFreebies : undefined,
          collectAmount: stopCollectAmt,
          isPaymentCollector: isCollector,
          note: stopParsedBuyer.cleanNote || undefined,
          status: stopStatus,
          deliveryDriverName: stopAssignedDriver || undefined,
          deliveryVehicle: stopAssignedRoute || undefined,
          deliveryPlanDate: stopLatestPlanDate || undefined,
          isAssignedToTruck: stopIsAssigned,
        });
      }

      if (!parentPrimaryRow || deliveryStops.length === 0) continue;

      const items = Array.from(mergedItemsMap.values());
      const freebies = Array.from(mergedFreebiesMap.values());
      const totalAmount =
        Math.round(items.reduce((sum, it) => sum + (it.subtotal || 0), 0) * 100) / 100;
      const discount = totalDiscountAcrossStops;
      const netAmount = Math.max(0, Math.round((totalAmount - discount) * 100) / 100);

      // Keep lump-sum collector stop's collectAmount synced to exact parent netAmount
      if (detectedPaymentMode === 'lump_sum') {
        const targetCol = detectedLumpSumStop || deliveryStops[0].stopNumber;
        deliveryStops.forEach((st) => {
          st.isPaymentCollector = st.stopNumber === targetCol;
          st.collectAmount = st.isPaymentCollector ? netAmount : 0;
        });
      }

      // Aggregate parent status across all stops
      let parentStatus: Order['status'] = 'pending';
      if (deliveryStops.every((s) => s.status === 'completed')) {
        parentStatus = 'completed';
      } else if (deliveryStops.every((s) => s.status === 'cancelled')) {
        parentStatus = 'cancelled';
      } else if (
        deliveryStops.some((s) => s.status === 'delivering' || s.status === 'completed')
      ) {
        parentStatus = 'delivering';
      }

      const combinedSellerNote = allActiveStopRows.map((r) => String(r.sellerNote || '')).join(' ');
      const requireTaxInvoice = combinedSellerNote.includes('ขอใบกำกับภาษี');
      let taxInvoiceDetails: Order['taxInvoiceDetails'];
      const taxMatch = combinedSellerNote.match(/\[ขอใบกำกับภาษี:\s*([^\]]+)\]/);
      if (taxMatch && taxMatch[1]) {
        const inner = taxMatch[1].trim();
        const taxIdMatch = inner.match(/TaxID:\s*([^\s\]]+)/i);
        const branchMatch = inner.match(/สาขา:\s*([^\s\]]+)/);
        const companyName = inner
          .replace(/TaxID:\s*[^\s\]]+/i, '')
          .replace(/สาขา:\s*[^\s\]]+/, '')
          .trim();
        taxInvoiceDetails = {
          companyName: companyName || detectedParentCustomerName || parentPrimaryRow.recipientName || '',
          taxId: taxIdMatch ? taxIdMatch[1].trim() : '',
          branchType: branchMatch ? 'branch' : 'headquarters',
          branchNumber: branchMatch ? branchMatch[1].trim() : undefined,
          address: parentPrimaryRow.address || '',
        };
      }

      const isMcOrder = allActiveStopRows.some((r) => isSalesMotocycleRow(r));
      let salespersonName = '';
      const salesMatch = combinedSellerNote.match(/เซลล์:\s*([^·\[\n]+)/);
      if (salesMatch && salesMatch[1]) {
        salespersonName = salesMatch[1].trim();
      }
      let matchedStaff: StaffUser | undefined;
      if (salespersonName && staffList.length > 0) {
        const normSales = salespersonName.toLowerCase();
        matchedStaff =
          staffList.find((u) => String(u.name || '').trim().toLowerCase() === normSales) ||
          staffList.find(
            (u) =>
              String(u.name || '').trim().toLowerCase().includes(normSales) ||
              normSales.includes(String(u.name || '').trim().toLowerCase())
          );
      }
      const salesPrefix = isMcOrder ? 'mc' : 'po';
      const salespersonId =
        matchedStaff?.id ||
        (salespersonName
          ? `${salesPrefix}-sales-${salespersonName.toLowerCase().replace(/\s+/g, '-')}`
          : `${salesPrefix}-sales-unknown`);
      const salespersonEmail = matchedStaff?.email || '';
      const resolvedSalespersonName =
        matchedStaff?.name || salespersonName || (isMcOrder ? 'Sales Motocycle' : 'Sales Preorder');

      const { paymentMethod, cleanNote } = parsePaymentAndNoteFromBuyerNote(
        parentPrimaryRow.buyerNote
      );
      const createdAt = parseThaiOrderTimeToIso(
        parentPrimaryRow.orderTime,
        earliestPlanDate,
        parentPrimaryRow.updatedAt
      );
      const billNumber =
        allActiveStopRows.find((r) => String(r.billNumber || '').trim())?.billNumber?.trim() ||
        undefined;
      const nonCancelledStops = deliveryStops.filter((s) => s.status !== 'cancelled');
      const allStopsAssigned =
        nonCancelledStops.length > 0 && nonCancelledStops.every((s) => Boolean(s.isAssignedToTruck));

      const payWord =
        paymentMethod === 'cash'
          ? 'เงินสด'
          : paymentMethod === 'credit'
            ? 'เครดิต'
            : 'โอนเงินเข้าบัญชี';
      const trimmedClean = cleanNote
        .replace(/^(?:โอนเงินเข้าบัญชี|โอนเงินแล้ว|เก็บเงินสดหน้างาน|เงินสด|เครดิต)(?:\s*[·\-:|]\s*|\s+|$)/, '')
        .trim();

      reconstructed.push({
        id: isMcOrder
          ? `online-${orderKey.toLowerCase()}`
          : `${SALES_PREORDER_ONLINE_ID_PREFIX}${orderKey.toLowerCase()}`,
        orderNumber: detectedParentOrderNumber,
        customerName: detectedParentCustomerName || parentPrimaryRow.recipientName || 'ลูกค้า',
        customerPhone: parentPrimaryRow.phone || parentPrimaryRow.rawPhone || '',
        salespersonId,
        salespersonName: resolvedSalespersonName,
        salespersonEmail,
        items,
        freebies: freebies.length > 0 ? freebies : undefined,
        totalAmount,
        discount,
        netAmount,
        paymentMethod,
        requireTaxInvoice,
        taxInvoiceDetails,
        requestedDeliveryDate: earliestPlanDate || deliveryStops[0].requestedDeliveryDate,
        note: trimmedClean ? `${payWord} · ${trimmedClean}` : payWord,
        status: parentStatus,
        deliveryVehicle:
          deliveryStops.map((s) => s.deliveryVehicle).filter(Boolean).join(', ') || undefined,
        deliveryDriverName:
          Array.from(new Set(deliveryStops.map((s) => s.deliveryDriverName).filter(Boolean))).join(
            ', '
          ) || undefined,
        billNumber,
        deliveryPlanDate: earliestPlanDate || undefined,
        isAssignedToTruck: allStopsAssigned,
        salesChannel: isMcOrder ? 'motorcycle' : 'preorder',
        location: {
          address: deliveryStops[0].address || parentPrimaryRow.address || '',
          latitude: deliveryStops[0].latitude,
          longitude: deliveryStops[0].longitude,
          mapsUrl: deliveryStops[0].mapsUrl,
        },
        deliveryMode: 'multi_drop',
        paymentCollectionMode: detectedPaymentMode,
        lumpSumStopNumber: detectedPaymentMode === 'lump_sum' ? detectedLumpSumStop || 1 : undefined,
        deliveryStops,
        createdAt,
        updatedAt: latestUpdatedAt || parentPrimaryRow.updatedAt || createdAt,
        syncedToSheets: true,
      });
      continue;
    }

    // === SINGLE-DROP ORDER RECONSTRUCTION (unchanged) ===
    // If historical rows exist across multiple planDates, keep only the latest planDate to avoid double-counting items
    let latestPlanDate = '';
    for (const r of allRowsForOrder) {
      const pd = String(r.planDate || '').trim();
      if (pd > latestPlanDate) latestPlanDate = pd;
    }
    const orderRows = latestPlanDate
      ? allRowsForOrder.filter((r) => String(r.planDate || '').trim() === latestPlanDate)
      : allRowsForOrder;

    const primary = orderRows[0];
    if (!primary) continue;

    // Aggregate status across rows of the same order
    let resolvedOnlineStatus: OnlineDeliveryStatus = primary.deliveryStatus || 'pending';
    if (orderRows.some((r) => r.deliveryStatus === 'completed')) {
      resolvedOnlineStatus = 'completed';
    } else if (orderRows.every((r) => r.deliveryStatus === 'cancelled')) {
      resolvedOnlineStatus = 'cancelled';
    } else if (orderRows.some((r) => r.deliveryStatus === 'delivering')) {
      resolvedOnlineStatus = 'delivering';
    } else if (orderRows.some((r) => r.deliveryStatus === 'deferred')) {
      resolvedOnlineStatus = 'deferred';
    } else if (orderRows.some((r) => r.deliveryStatus === 'carryover')) {
      resolvedOnlineStatus = 'carryover';
    }
    const status = mapOnlineStatusToSalesStatus(resolvedOnlineStatus);

    const { paymentMethod, taggedNetAmount, timeSlot, cleanNote } =
      parsePaymentAndNoteFromBuyerNote(primary.buyerNote);

    const isMcOrder = orderRows.some((r) => isSalesMotocycleRow(r));

    // Extract seller metadata across all rows (salesperson, tax invoice, discount)
    const combinedSellerNote = orderRows.map((r) => String(r.sellerNote || '')).join(' ');
    const requireTaxInvoice = combinedSellerNote.includes('ขอใบกำกับภาษี');
    let taxInvoiceDetails: Order['taxInvoiceDetails'];
    const taxMatch = combinedSellerNote.match(/\[ขอใบกำกับภาษี:\s*([^\]]+)\]/);
    if (taxMatch && taxMatch[1]) {
      const inner = taxMatch[1].trim();
      const taxIdMatch = inner.match(/TaxID:\s*([^\s\]]+)/i);
      const branchMatch = inner.match(/สาขา:\s*([^\s\]]+)/);
      const companyName = inner
        .replace(/TaxID:\s*[^\s\]]+/i, '')
        .replace(/สาขา:\s*[^\s\]]+/, '')
        .trim();
      taxInvoiceDetails = {
        companyName: companyName || primary.recipientName || '',
        taxId: taxIdMatch ? taxIdMatch[1].trim() : '',
        branchType: branchMatch ? 'branch' : 'headquarters',
        branchNumber: branchMatch ? branchMatch[1].trim() : undefined,
        address: primary.address || '',
      };
    }

    let salespersonName = '';
    const salesMatch = combinedSellerNote.match(/เซลล์:\s*([^·\[\n]+)/);
    if (salesMatch && salesMatch[1]) {
      salespersonName = salesMatch[1].trim();
    }

    // Match salespersonName against staffList to fill accurate salespersonId & salespersonEmail
    let matchedStaff: StaffUser | undefined;
    if (salespersonName && staffList.length > 0) {
      const normSales = salespersonName.toLowerCase();
      matchedStaff =
        staffList.find((u) => String(u.name || '').trim().toLowerCase() === normSales) ||
        staffList.find(
          (u) =>
            String(u.name || '').trim().toLowerCase().includes(normSales) ||
            normSales.includes(String(u.name || '').trim().toLowerCase())
        );
    }

    const salesPrefix = isMcOrder ? 'mc' : 'po';
    const salespersonId =
      matchedStaff?.id ||
      (salespersonName
        ? `${salesPrefix}-sales-${salespersonName.toLowerCase().replace(/\s+/g, '-')}`
        : `${salesPrefix}-sales-unknown`);
    const salespersonEmail = matchedStaff?.email || '';
    const resolvedSalespersonName =
      matchedStaff?.name || salespersonName || (isMcOrder ? 'Sales Motocycle' : 'Sales Preorder');

    // Extract explicit discount tag if stored
    let explicitDiscount: number | null = null;
    const discountMatch = combinedSellerNote.match(/\[ส่วนลด@([\d.,]+)\]/);
    if (discountMatch && discountMatch[1]) {
      const parsedDisc = Number(discountMatch[1].replace(/,/g, ''));
      if (Number.isFinite(parsedDisc) && parsedDisc >= 0) {
        explicitDiscount = parsedDisc;
      }
    }

    // Separate paid items vs freebies
    const items: OrderItem[] = [];
    const freebies: FreebieItem[] = [];
    let hasExplicitRowPrice = false;

    orderRows.forEach((row, idx) => {
      const rawName = String(row.productName || '').trim();
      const rawSku = String(row.sku || '').trim();
      const qty = Math.max(1, Number(row.quantity) || 1);
      const isFreebieRow =
        /^\[(?:ของแถม|แถมฟรี)\]/i.test(rawName) || /-FREE(?:-\d+)?$/i.test(rawSku);
      const catalogProd = resolveCatalogProductForOnlineRow(products, rawSku, rawName);

      if (isFreebieRow) {
        const cleanFreeName = rawName.replace(/^\[(?:ของแถม|แถมฟรี)\]\s*/i, '').trim() || 'ของแถม';
        freebies.push({
          id: `free-${orderKey}-${idx}`,
          productId: catalogProd?.id,
          name: cleanFreeName,
          quantity: qty,
          unit: catalogProd?.unit || 'แพค',
        });
        return;
      }

      const rowPriceMatch = String(row.sellerNote || '').match(/\[ราคา@([\d.,]+)\]/);
      let unitPrice = 0;
      if (rowPriceMatch && rowPriceMatch[1]) {
        const parsedPrice = Number(rowPriceMatch[1].replace(/,/g, ''));
        if (Number.isFinite(parsedPrice) && parsedPrice >= 0) {
          unitPrice = parsedPrice;
          hasExplicitRowPrice = true;
        }
      }
      if (unitPrice === 0 && catalogProd && Number(catalogProd.price) > 0) {
        unitPrice = Number(catalogProd.price);
      }

      items.push({
        id: `mc-item-${orderKey}-${idx}`,
        productId: catalogProd?.id,
        name: rawName || catalogProd?.name || 'สินค้า',
        quantity: qty,
        unitPrice,
        subtotal: Math.round(qty * unitPrice * 100) / 100,
        unit: catalogProd?.unit || 'แพค',
      });
    });

    // Fallback for legacy single-item rows with unknown custom price: derive unitPrice from payment tag
    if (
      items.length === 1 &&
      items[0].unitPrice === 0 &&
      taggedNetAmount > 0 &&
      items[0].quantity > 0
    ) {
      const derivedTotal = taggedNetAmount + (explicitDiscount ?? 0);
      const derivedUnit = Math.round((derivedTotal / items[0].quantity) * 100) / 100;
      items[0].unitPrice = derivedUnit;
      items[0].subtotal = Math.round(derivedUnit * items[0].quantity * 100) / 100;
    }

    const itemsTotal = Math.round(items.reduce((sum, it) => sum + (it.subtotal || 0), 0) * 100) / 100;
    let totalAmount = itemsTotal;
    let discount = explicitDiscount ?? 0;
    let netAmount = Math.max(0, totalAmount - discount);

    if (taggedNetAmount > 0) {
      if (itemsTotal <= 0) {
        totalAmount = taggedNetAmount + discount;
        netAmount = taggedNetAmount;
      } else if (!hasExplicitRowPrice && explicitDiscount === null && taggedNetAmount !== itemsTotal) {
        // Legacy row saved before [ราคา@]/[ส่วนลด@] tags: trust the payment tag's exact netAmount
        if (taggedNetAmount < itemsTotal) {
          discount = Math.round((itemsTotal - taggedNetAmount) * 100) / 100;
          netAmount = taggedNetAmount;
        } else {
          totalAmount = taggedNetAmount;
          netAmount = taggedNetAmount;
        }
      }
    }

    const createdAt = parseThaiOrderTimeToIso(primary.orderTime, latestPlanDate, primary.updatedAt);
    const requestedDeliveryDate = latestPlanDate
      ? timeSlot
        ? `${latestPlanDate} ${timeSlot}`
        : latestPlanDate
      : '';

    const assignedRoute =
      orderRows.find((r) => String(r.assignedRoute || '').trim())?.assignedRoute || '';
    const assignedDriver =
      orderRows.find((r) => String(r.assignedDriver || '').trim())?.assignedDriver || '';
    const billNumber =
      orderRows.find((r) => String(r.billNumber || '').trim())?.billNumber?.trim() ||
      allRowsForOrder.find((r) => String(r.billNumber || '').trim())?.billNumber?.trim() ||
      undefined;

    const allRowsUnassigned = orderRows.every((r) => isUnassignedStagingRow(r));
    const allRowsMcInbox = orderRows.every((r) => isPendingMcInboxRow(r));
    const isAssignedToTruck =
      !allRowsUnassigned &&
      !allRowsMcInbox &&
      resolvedOnlineStatus !== 'cancelled' &&
      (Boolean(assignedDriver.trim()) ||
        Boolean(assignedRoute.trim()) ||
        resolvedOnlineStatus === 'delivering' ||
        resolvedOnlineStatus === 'completed');

    reconstructed.push({
      id: isMcOrder
        ? `online-${orderKey.toLowerCase()}`
        : `${SALES_PREORDER_ONLINE_ID_PREFIX}${orderKey.toLowerCase()}`,
      orderNumber: primary.orderNumber.trim(),
      customerName: primary.recipientName || 'ลูกค้า',
      customerPhone: primary.phone || primary.rawPhone || '',
      salespersonId,
      salespersonName: resolvedSalespersonName,
      salespersonEmail,
      items,
      freebies: freebies.length > 0 ? freebies : undefined,
      totalAmount,
      discount,
      netAmount,
      paymentMethod,
      requireTaxInvoice,
      taxInvoiceDetails,
      requestedDeliveryDate,
      note: (() => {
        const payWord =
          paymentMethod === 'cash'
            ? 'เงินสด'
            : paymentMethod === 'credit'
              ? 'เครดิต'
              : 'โอนเงินเข้าบัญชี';
        const trimmedClean = cleanNote
          .replace(/^(?:โอนเงินเข้าบัญชี|โอนเงินแล้ว|เก็บเงินสดหน้างาน|เงินสด)(?:\s*[·\-:|]\s*|\s+|$)/, '')
          .trim();
        return trimmedClean ? `${payWord} · ${trimmedClean}` : payWord;
      })(),
      status,
      deliveryVehicle: assignedRoute || undefined,
      deliveryDriverName: assignedDriver || undefined,
      billNumber,
      deliveryPlanDate: latestPlanDate || undefined,
      isAssignedToTruck,
      salesChannel: isMcOrder ? 'motorcycle' : 'preorder',
      location: {
        address: primary.address || '',
      },
      createdAt,
      updatedAt: primary.updatedAt || createdAt,
      syncedToSheets: true,
    });
  }

  reconstructed.sort((a, b) => {
    const tA = new Date(a.createdAt).getTime() || 0;
    const tB = new Date(b.createdAt).getTime() || 0;
    return tB - tA;
  });

  return reconstructed;
}

/**
 * Sums total water packs across PAID / MAIN product rows only (strictly excludes freebie rows).
 */
export function calculateRowsPaidMainPacks(
  rows: OnlineOrderRawRow[],
  skuRules: SkuPackRule[] = DEFAULT_SKU_PACK_RULES
): number {
  let total = 0;
  for (const raw of rows || []) {
    if (isFreebieOnlineOrderRow(raw)) continue;
    const enriched = enrichOnlineOrderRow(raw, skuRules);
    if (enriched.isNonWater) continue;
    total += Math.max(0, Number(enriched.totalPacks) || 0);
  }
  return total;
}

/**
 * Calculates total paid/main-product packs for a Sales Order (strictly excluding `order.freebies`),
 * using the same SKU pack-multiplier rules as the delivery planner.
 */
export function calculateSalesOrderPaidMainPacks(
  order: Order,
  products: Product[] = [],
  skuRules: SkuPackRule[] = DEFAULT_SKU_PACK_RULES
): number {
  const built = buildOnlineDeliveryPlanRowsFromSalesOrder(order, products);
  return calculateRowsPaidMainPacks(built.rows, skuRules);
}

/**
 * Returns true if a Sales Order meets the >= 400 paid main-product packs threshold
 * to route directly into the "แผนจัดส่งงานเซลล์" (SalesDeliveryPlan) tab.
 */
export function qualifiesForSalesDeliveryPlan(
  order: Order,
  products: Product[] = [],
  skuRules: SkuPackRule[] = DEFAULT_SKU_PACK_RULES
): boolean {
  return calculateSalesOrderPaidMainPacks(order, products, skuRules) >= SALES_DELIVERY_MIN_PAID_PACKS;
}

/**
 * Returns true if an Order has already been assigned to a delivery truck ("จัดลงรถแล้ว")
 * rather than sitting in unassigned staging or pending piggyback inbox.
 */
export function isOrderAssignedToTruck(order: Order): boolean {
  if (!order || order.status === 'cancelled') return false;
  if (typeof order.isAssignedToTruck === 'boolean') {
    return order.isAssignedToTruck;
  }
  return (
    order.status === 'delivering' ||
    order.status === 'completed' ||
    Boolean(String(order.deliveryDriverName || '').trim()) ||
    Boolean(String(order.deliveryVehicle || '').trim())
  );
}

/**
 * Resolves the YYYY-MM-DD delivery plan date for an Order (preferring deliveryPlanDate,
 * then requestedDeliveryDate ISO prefix, then Thailand createdAt date).
 */
export function getOrderDeliveryDateIso(order: Order): string {
  const explicit = String(order.deliveryPlanDate || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(explicit)) return explicit;
  const req = String(order.requestedDeliveryDate || '').trim();
  const isoMatch = req.match(/(\d{4}-\d{2}-\d{2})/);
  if (isoMatch?.[1]) return isoMatch[1];
  return getThailandDateIso(order.createdAt) || getTodayThailandDateIso();
}

export interface SalesSplitPartItemAllocation {
  /** Index into the original order's OnlineOrderRawRow[] */
  sourceRowIdx: number;
  /** Quantity allocated to this truck part (must be >= 0) */
  quantity: number;
}

export interface SalesSplitPartPlan {
  /** Split suffix / order number (e.g. ORD-20261212-001-1) */
  orderNumber: string;
  /** Optional preferred delivery round for this split part */
  targetRound?: SalesDeliveryRoundName | '';
  /** Item quantity allocations referencing originalRows indices */
  allocations: SalesSplitPartItemAllocation[];
}

/**
 * Generates collision-free split order numbers (e.g. ORD-001-1, ORD-001-2, ORD-001-3)
 */
export function generateSplitOrderNumbers(
  baseOrderNumber: string,
  truckCount: number,
  existingOrderNumbers: Set<string>
): string[] {
  const cleanBase = String(baseOrderNumber || '').trim();
  const result: string[] = [];
  const taken = new Set<string>();
  existingOrderNumbers.forEach((n) => taken.add(String(n || '').trim().toUpperCase()));
  // Allow reusing suffixes relative to baseOrderNumber, while avoiding existing siblings
  taken.delete(cleanBase.toUpperCase());

  let seq = 1;
  while (result.length < truckCount) {
    const candidate = `${cleanBase}-${seq}`;
    const norm = candidate.toUpperCase();
    if (!taken.has(norm)) {
      result.push(candidate);
      taken.add(norm);
    }
    seq++;
  }
  return result;
}

/**
 * Builds replacement `OnlineOrderRawRow[]` for splitting a single Sales Delivery Plan order
 * (typically > 550 packs) into N separate truck orders in `SalesDeliveryPlan`.
 * - Preserves per-row `[ราคา@X]` unit prices, tax invoice details, customer/sales metadata, and billNumber.
 * - Proportionally splits order-level `[ส่วนลด@D]` and updates payment tag `ยอด ฿...` accurately.
 * - Stamps `[ย้ายเข้าแผนเซลล์]` so split parts under 400 packs remain in `SalesDeliveryPlan`.
 */
export function buildSplitSalesOrderRawRows(params: {
  originalOrderNumber: string;
  originalRows: OnlineOrderRawRow[];
  parts: SalesSplitPartPlan[];
  planDate: string;
}): OnlineOrderRawRow[] {
  const { originalOrderNumber, originalRows, parts, planDate } = params;
  if (!originalRows.length || parts.length < 2) return [];

  // Parse original order-level discount & per-row unit prices
  const combinedSellerNote = originalRows.map((r) => String(r.sellerNote || '')).join(' ');
  const discMatch = combinedSellerNote.match(/\[ส่วนลด@([\d.,]+)\]/);
  const originalDiscount = discMatch?.[1]
    ? Math.max(0, Number(discMatch[1].replace(/,/g, '')) || 0)
    : 0;

  const rowUnitPrices = originalRows.map((row) => {
    if (isFreebieOnlineOrderRow(row)) return 0;
    const m = String(row.sellerNote || '').match(/\[ราคา@([\d.,]+)\]/);
    return m?.[1] ? Math.max(0, Number(m[1].replace(/,/g, '')) || 0) : 0;
  });

  // Compute each part's gross subtotal for proportional discount split
  const partGrossTotals = parts.map((part) => {
    let total = 0;
    for (const alloc of part.allocations) {
      if (alloc.quantity <= 0) continue;
      const unitPrice = rowUnitPrices[alloc.sourceRowIdx] || 0;
      total += alloc.quantity * unitPrice;
    }
    return Math.round(total * 100) / 100;
  });

  const grandGrossTotal = partGrossTotals.reduce((s, v) => s + v, 0);
  const partDiscounts: number[] = parts.map((_, idx) => {
    if (originalDiscount <= 0 || grandGrossTotal <= 0) return 0;
    if (idx === parts.length - 1) return 0; // remainder calculated below
    return Math.round(((originalDiscount * partGrossTotals[idx]) / grandGrossTotal) * 100) / 100;
  });
  if (originalDiscount > 0 && parts.length > 0) {
    const usedSoFar = partDiscounts.slice(0, -1).reduce((s, v) => s + v, 0);
    partDiscounts[parts.length - 1] = Math.max(
      0,
      Math.round((originalDiscount - usedSoFar) * 100) / 100
    );
  }

  const totalParts = parts.length;
  const outputRows: OnlineOrderRawRow[] = [];
  let syntheticIdx = 1;

  parts.forEach((part, partIdx) => {
    const partNumber = partIdx + 1;
    const partGross = partGrossTotals[partIdx];
    const partDiscount = partDiscounts[partIdx];
    const partNet = Math.max(0, Math.round((partGross - partDiscount) * 100) / 100);
    const splitTag = `[แตกจาก #${originalOrderNumber} (คันที่ ${partNumber}/${totalParts})]`;

    part.allocations.forEach((alloc) => {
      const qty = Math.floor(Number(alloc.quantity) || 0);
      if (qty <= 0) return;
      const src = originalRows[alloc.sourceRowIdx];
      if (!src) return;

      // Update buyerNote amount tag (`ยอด ฿...`) if present and gross/net was calculable
      let nextBuyerNote = String(src.buyerNote || '');
      if (partGross > 0 && /ยอด\s*฿?[\d,.]+/.test(nextBuyerNote)) {
        nextBuyerNote = nextBuyerNote.replace(
          /ยอด\s*฿?[\d,.]+/,
          `ยอด ฿${partNet.toLocaleString()}`
        );
      }

      // Clean old discount & split tags, then re-stamp accurate part discount + manual sales tag + split tag
      let nextSellerNote = String(src.sellerNote || '')
        .replace(/\[ส่วนลด@[\d.,]+\]/g, '')
        .replace(/\[แตกจาก\s*#[^\]]+\]/g, '')
        .replace(/\s+/g, ' ')
        .trim();

      if (partDiscount > 0) {
        nextSellerNote = `${nextSellerNote} [ส่วนลด@${partDiscount}]`.trim();
      }
      nextSellerNote = stampManualSalesPlanTag(`${nextSellerNote} ${splitTag}`.trim());

      const packsPerUnit = Math.max(1, Number(src.packsPerUnit) || 1);
      const nextTotalPacks = src.isNonWater ? 0 : qty * packsPerUnit;

      outputRows.push({
        ...src,
        rowIndex: syntheticIdx++,
        planDate: planDate || src.planDate || '',
        orderNumber: part.orderNumber,
        orderGroupKey: buildOrderGroupKey(part.orderNumber, src.recipientName, src.postalCode),
        quantity: qty,
        packsPerUnit,
        totalPacks: nextTotalPacks,
        buyerNote: nextBuyerNote,
        sellerNote: nextSellerNote,
        assignedRoute: part.targetRound || '',
        assignedDriver: '',
        deliveryStatus: 'unassigned',
        sheetsRowIndex: undefined,
        sourceSheetTab: 'SalesDeliveryPlan',
      });
    });
  });

  return outputRows;
}




