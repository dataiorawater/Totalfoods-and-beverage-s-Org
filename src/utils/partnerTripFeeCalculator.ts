import type {
  Customer,
  CustomerLogisticsMeta,
  DailyFuelPriceRecord,
  FleetVehicle,
  Order,
  PartnerTripCalculatedRow,
  PartnerTripColumnAverages,
  PartnerTripColumnTotals,
  PartnerTripEntryOverride,
  PartnerTripFeeConfig,
  PartnerTripIncentiveResult,
  PartnerTripLedgerSummary,
  PartnerTripMonthlyMeta,
  PartnerTripPeriodMode,
  StaffUser,
} from '../types';
import {
  buildPartnerMonthlyMetaKey,
  lookupCustomerLogisticsMeta,
} from '../services/partnerTripFeeService';
import { normalizeMatchToken } from './commonHelpers';

export const round2 = (n: number): number =>
  Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;

export const round3 = (n: number): number =>
  Math.round((Number.isFinite(n) ? n : 0) * 1000) / 1000;

export function formatNumber2(n: number | null | undefined, blankIfZero = false): string {
  const val = Number(n);
  if (!Number.isFinite(val)) return '';
  if (blankIfZero && Math.abs(val) < 0.0001) return '';
  return val.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function formatNumber3(n: number | null | undefined, blankIfZero = false): string {
  const val = Number(n);
  if (!Number.isFinite(val)) return '';
  if (blankIfZero && Math.abs(val) < 0.00001) return '';
  return val.toLocaleString('en-US', {
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
  });
}

export function formatDateShortSlash(isoDate: string): string {
  const m = String(isoDate || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return isoDate || '-';
  return `${Number(m[3])}/${Number(m[2])}/${m[1]}`;
}

export function getLastDayOfYearMonth(yearMonth: string): number {
  const m = String(yearMonth || '').match(/^(\d{4})-(\d{2})$/);
  if (!m) return 30;
  const year = Number(m[1]);
  const month = Number(m[2]);
  return new Date(year, month, 0).getDate();
}

export function getPartnerPeriodBounds(
  yearMonth: string,
  periodMode: PartnerTripPeriodMode
): {
  yearMonth: string;
  startIso: string;
  endIso: string;
  monthStartIso: string;
  monthEndIso: string;
  lastDay: number;
  periodCodeLabel: string;
  fullMonthLabel: string;
} {
  const m = String(yearMonth || '').match(/^(\d{4})-(\d{2})$/);
  const now = new Date();
  const year = m ? m[1] : String(now.getFullYear());
  const month = m ? m[2] : String(now.getMonth() + 1).padStart(2, '0');
  const safeYm = `${year}-${month}`;
  const lastDay = getLastDayOfYearMonth(safeYm);
  const lastDayStr = String(lastDay).padStart(2, '0');

  const monthStartIso = `${safeYm}-01`;
  const monthEndIso = `${safeYm}-${lastDayStr}`;

  if (periodMode === 'first_half') {
    return {
      yearMonth: safeYm,
      startIso: `${safeYm}-01`,
      endIso: `${safeYm}-15`,
      monthStartIso,
      monthEndIso,
      lastDay,
      periodCodeLabel: `1-15/${month}/${year}`,
      fullMonthLabel: `1-${lastDay}.${month}.${year}`,
    };
  }
  if (periodMode === 'second_half') {
    return {
      yearMonth: safeYm,
      startIso: `${safeYm}-16`,
      endIso: `${safeYm}-${lastDayStr}`,
      monthStartIso,
      monthEndIso,
      lastDay,
      periodCodeLabel: `16-${lastDay}/${month}/${year}`,
      fullMonthLabel: `1-${lastDay}.${month}.${year}`,
    };
  }
  return {
    yearMonth: safeYm,
    startIso: monthStartIso,
    endIso: monthEndIso,
    monthStartIso,
    monthEndIso,
    lastDay,
    periodCodeLabel: `1-${lastDay}/${month}/${year}`,
    fullMonthLabel: `1-${lastDay}.${month}.${year}`,
  };
}

export function resolveFuelPriceForDate(
  isoDate: string,
  fuelPrices: DailyFuelPriceRecord[],
  fallbackPrice: number
): { price: number; isFallback: boolean; matchedDate?: string } {
  if (!fuelPrices || fuelPrices.length === 0) {
    return { price: fallbackPrice, isFallback: true };
  }
  const cleanDate = String(isoDate || '').slice(0, 10);
  const exact = fuelPrices.find((r) => r.priceDate === cleanDate && r.pricePerLiter > 0);
  if (exact) {
    return { price: exact.pricePerLiter, isFallback: false, matchedDate: exact.priceDate };
  }
  const sortedDesc = [...fuelPrices]
    .filter((r) => r.pricePerLiter > 0 && r.priceDate)
    .sort((a, b) => b.priceDate.localeCompare(a.priceDate));

  const earlier = sortedDesc.find((r) => r.priceDate <= cleanDate);
  if (earlier) {
    return { price: earlier.pricePerLiter, isFallback: false, matchedDate: earlier.priceDate };
  }
  if (sortedDesc.length > 0) {
    return { price: sortedDesc[sortedDesc.length - 1].pricePerLiter, isFallback: true };
  }
  return { price: fallbackPrice, isFallback: true };
}

/**
 * Resolve water trip fee from pack count against configured 3-tier rates
 * (e.g. <=450 => 675, 451..500 => 760, >500 (550) => 850).
 */
export function resolvePartnerWaterTripFee(
  totalWaterPacks: number,
  config: PartnerTripFeeConfig
): number {
  const packs = Number(totalWaterPacks) || 0;
  if (packs <= 0) return 0;
  const tiers = [...(config.packRateTiers || [])].sort(
    (a, b) => a.packThreshold - b.packThreshold
  );
  if (tiers.length === 0) return 0;
  for (const tier of tiers) {
    if (packs <= tier.packThreshold) {
      return round2(tier.feeAmount);
    }
  }
  return round2(tiers[tiers.length - 1].feeAmount);
}

export function extractLocationAreaFromAddress(address?: string): string {
  const raw = String(address || '').trim();
  if (!raw) return '';
  // Look for Thai district/subdistrict keywords
  const districtMatch = raw.match(/(?:เขต|อ\.|อำเภอ)\s*([ก-๙a-zA-Z0-9.\-]+(?:\s+[ก-๙a-zA-Z0-9.\-]+)?)/);
  if (districtMatch?.[1]) {
    return districtMatch[1].trim().slice(0, 40);
  }
  const subDistrictMatch = raw.match(/(?:แขวง|ต\.|ตำบล)\s*([ก-๙a-zA-Z0-9.\-]+)/);
  if (subDistrictMatch?.[1]) {
    return subDistrictMatch[1].trim().slice(0, 40);
  }
  const provinceMatch = raw.match(/(?:จ\.|จังหวัด)\s*([ก-๙a-zA-Z0-9.\-]+)/);
  if (provinceMatch?.[1]) {
    return provinceMatch[1].trim().slice(0, 40);
  }
  return raw.length > 26 ? `${raw.slice(0, 26)}…` : raw;
}

export function extractOrderPartnerQuantities(order: Order): {
  qty350ml: number;
  qty600ml: number;
  qty1500ml: number;
  freebie600ml: number;
  dishSoapCartons: number;
} {
  let qty350ml = 0;
  let qty600ml = 0;
  let qty1500ml = 0;
  let freebie600ml = 0;
  let dishSoapCartons = 0;

  const classifyName = (
    rawName: string,
    qty: number,
    isFreebie: boolean
  ) => {
    const q = Math.max(0, Number(qty) || 0);
    if (q <= 0) return;
    const s = String(rawName || '').toLowerCase().replace(/\s+/g, '');

    if (
      s.includes('ล้างจาน') ||
      s.includes('โมโม่') ||
      s.includes('momo') ||
      s.includes('545g') ||
      s.includes('545กรัม')
    ) {
      dishSoapCartons += q;
      return;
    }

    if (isFreebie || s.includes('แถม')) {
      if (s.includes('600')) {
        freebie600ml += q;
        return;
      }
      if (s.includes('350')) {
        qty350ml += q;
        return;
      }
      if (s.includes('1500') || s.includes('1.5')) {
        qty1500ml += q;
        return;
      }
      freebie600ml += q;
      return;
    }

    if (s.includes('1500') || s.includes('1.5l') || s.includes('1.5ลิตร')) {
      qty1500ml += q;
    } else if (s.includes('350')) {
      qty350ml += q;
    } else if (s.includes('600')) {
      qty600ml += q;
    }
  };

  for (const item of order.items || []) {
    const isFreeLine = Number(item.unitPrice) === 0 && String(item.name || '').includes('แถม');
    classifyName(item.name || '', item.quantity, isFreeLine);
  }
  for (const fb of order.freebies || []) {
    classifyName(fb.name || '', fb.quantity, true);
  }

  return {
    qty350ml: round2(qty350ml),
    qty600ml: round2(qty600ml),
    qty1500ml: round2(qty1500ml),
    freebie600ml: round2(freebie600ml),
    dishSoapCartons: round2(dishSoapCartons),
  };
}

function extractOrderTripIsoDate(order: Order): string {
  const candidates = [
    order.deliveryPlanDate,
    order.deliveredAt,
    order.requestedDeliveryDate,
    order.createdAt,
  ];
  for (const raw of candidates) {
    const s = String(raw || '').trim();
    const isoMatch = s.match(/^(\d{4}-\d{2}-\d{2})/);
    if (isoMatch) return isoMatch[1];
  }
  return '';
}

function normalizePlateToken(plate?: string): string {
  return String(plate || '')
    .toLowerCase()
    .replace(/[\s\-_/().]+/g, '')
    .trim();
}

export interface PartnerDriverDirectoryItem {
  driverKey: string;
  driverName: string;
  vehiclePlate: string;
  vehicleId?: string;
  monthTripCount: number;
}

/**
 * Build directory of partner vehicles / drivers (`ownershipType === 'hired'`)
 * plus any drivers referenced in manual overrides.
 */
export function buildPartnerDriverDirectory(params: {
  fleetVehicles: FleetVehicle[];
  staffList: StaffUser[];
  orders: Order[];
  overrides: PartnerTripEntryOverride[];
  yearMonth: string;
}): PartnerDriverDirectoryItem[] {
  const { fleetVehicles, orders, overrides, yearMonth } = params;
  const map = new Map<string, PartnerDriverDirectoryItem>();

  const hiredVehicles = (fleetVehicles || []).filter((v) => v.ownershipType === 'hired');

  for (const v of hiredVehicles) {
    const name = String(v.driverName || v.plateNumber || '').trim();
    const plate = String(v.plateNumber || '').trim();
    const key = normalizeMatchToken(name) || normalizePlateToken(plate);
    if (!key) continue;
    if (!map.has(key)) {
      map.set(key, {
        driverKey: key,
        driverName: name || plate,
        vehiclePlate: plate,
        vehicleId: v.id,
        monthTripCount: 0,
      });
    } else if (plate && !map.get(key)!.vehiclePlate) {
      map.get(key)!.vehiclePlate = plate;
    }
  }

  for (const ov of overrides || []) {
    if (ov.isDeleted) continue;
    const key = ov.driverKey || normalizeMatchToken(ov.driverName || ov.vehiclePlate || '');
    if (!key) continue;
    if (!map.has(key)) {
      map.set(key, {
        driverKey: key,
        driverName: ov.driverName || ov.vehiclePlate || key,
        vehiclePlate: ov.vehiclePlate || '',
        monthTripCount: 0,
      });
    }
  }

  // Count trips in selected yearMonth for sorting/visibility
  const monthPrefix = `${String(yearMonth || '').slice(0, 7)}-`;
  const plateToKey = new Map<string, string>();
  for (const entry of map.values()) {
    const pt = normalizePlateToken(entry.vehiclePlate);
    if (pt) plateToKey.set(pt, entry.driverKey);
  }

  const deletedOrderIds = new Set<string>();
  const countedManualIds = new Set<string>();
  for (const ov of overrides || []) {
    if (ov.sourceType === 'order' && ov.isDeleted) {
      deletedOrderIds.add(ov.entryId);
    }
    if (
      ov.sourceType === 'manual' &&
      !ov.isDeleted &&
      !ov.isDayOff &&
      ov.tripDate.startsWith(monthPrefix)
    ) {
      const k = ov.driverKey || normalizeMatchToken(ov.driverName || ov.vehiclePlate || '');
      const item = map.get(k);
      if (item && !countedManualIds.has(ov.entryId)) {
        item.monthTripCount += 1;
        countedManualIds.add(ov.entryId);
      }
    }
  }

  for (const order of orders || []) {
    if (order.status === 'cancelled') continue;
    if (deletedOrderIds.has(order.id)) continue;
    const tripDate = extractOrderTripIsoDate(order);
    if (!tripDate.startsWith(monthPrefix)) continue;

    const matchedKey = matchOrderToPartnerDriverKey(order, map, plateToKey);
    if (matchedKey && map.has(matchedKey)) {
      map.get(matchedKey)!.monthTripCount += 1;
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    if (b.monthTripCount !== a.monthTripCount) return b.monthTripCount - a.monthTripCount;
    return a.driverName.localeCompare(b.driverName, 'th');
  });
}

function matchOrderToPartnerDriverKey(
  order: Order,
  dirMap: Map<string, PartnerDriverDirectoryItem>,
  plateToKey: Map<string, string>
): string | null {
  const plateToken = normalizePlateToken(order.deliveryVehicle);
  if (plateToken && plateToKey.has(plateToken)) {
    return plateToKey.get(plateToken)!;
  }
  const driverToken = normalizeMatchToken(order.deliveryDriverName || '');
  if (driverToken && dirMap.has(driverToken)) {
    return driverToken;
  }
  // Partial plate match inside deliveryVehicle string (e.g. "รถร่วม บล-3256 (ปัทวี)")
  if (plateToken) {
    for (const [pt, key] of plateToKey.entries()) {
      if (pt.length >= 4 && plateToken.includes(pt)) return key;
    }
  }
  if (driverToken) {
    for (const key of dirMap.keys()) {
      if (key.length >= 3 && (driverToken.includes(key) || key.includes(driverToken))) {
        return key;
      }
    }
  }
  return null;
}

function matchCustomerForOrder(
  customerName: string,
  customers: Customer[]
): Customer | undefined {
  const norm = normalizeMatchToken(customerName);
  if (!norm) return undefined;
  return customers.find((c) => normalizeMatchToken(c.name || '') === norm);
}

/**
 * Main calculation engine for Partner Trip Fees Ledger.
 * Always computes the full month (1..lastDay) to determine continuous row numbering,
 * monthly cumulative trip count, and Incentive Steps 1-4, then slices the displayed
 * rows for `first_half` (1-15), `second_half` (16-end), or `full_month`.
 */
export function calculatePartnerTripLedger(params: {
  selectedDriver: PartnerDriverDirectoryItem | null;
  yearMonth: string;
  periodMode: PartnerTripPeriodMode;
  orders: Order[];
  customers: Customer[];
  customerLogistics: Record<string, CustomerLogisticsMeta>;
  fleetVehicles: FleetVehicle[];
  staffList: StaffUser[];
  config: PartnerTripFeeConfig;
  fuelPrices: DailyFuelPriceRecord[];
  overrides: PartnerTripEntryOverride[];
  monthlyMetas: PartnerTripMonthlyMeta[];
}): PartnerTripLedgerSummary {
  const {
    selectedDriver,
    yearMonth,
    periodMode,
    orders,
    customers,
    customerLogistics,
    fleetVehicles,
    staffList,
    config,
    fuelPrices,
    overrides,
    monthlyMetas,
  } = params;

  const bounds = getPartnerPeriodBounds(yearMonth, periodMode);
  const driverKey = selectedDriver?.driverKey || '';
  const driverName = selectedDriver?.driverName || '-';
  const defaultPlate = selectedDriver?.vehiclePlate || '';

  const directory = buildPartnerDriverDirectory({
    fleetVehicles,
    staffList,
    orders,
    overrides,
    yearMonth: bounds.yearMonth,
  });
  const dirMap = new Map<string, PartnerDriverDirectoryItem>();
  const plateToKey = new Map<string, string>();
  for (const d of directory) {
    dirMap.set(d.driverKey, d);
    const pt = normalizePlateToken(d.vehiclePlate);
    if (pt) plateToKey.set(pt, d.driverKey);
  }

  const overridesById = new Map<string, PartnerTripEntryOverride>();
  for (const ov of overrides || []) {
    overridesById.set(ov.entryId, ov);
  }

  interface RawTripCandidate {
    entryId: string;
    sourceType: 'order' | 'manual';
    tripDate: string;
    sortTieBreaker: string;
    customerId?: string;
    customerCode: string;
    customerName: string;
    billNumber: string;
    locationArea: string;
    qty350ml: number;
    qty600ml: number;
    qty1500ml: number;
    freebie600ml: number;
    dishSoapCartons: number;
    vehiclePlate: string;
    oneWayDistanceKm: number | null;
    roundTripDistanceOverride: number | null;
    waterTripFeeOverride: number | null;
    dishSoapFeeOverride: number | null;
    specialAmount: number;
    isDayOff: boolean;
    dayOffReason: string;
    hasOverride: boolean;
    override?: PartnerTripEntryOverride;
    orderRef?: Order;
  }

  const monthCandidates: RawTripCandidate[] = [];
  const monthPrefix = `${bounds.yearMonth}-`;

  if (driverKey) {
    // 1. Auto-pull from Sales Orders assigned to this partner driver/vehicle
    for (const order of orders || []) {
      if (order.status === 'cancelled') continue;
      const ov = overridesById.get(order.id);
      if (ov?.isDeleted) continue;

      const matchedKey = ov?.driverKey || matchOrderToPartnerDriverKey(order, dirMap, plateToKey);
      if (matchedKey !== driverKey) continue;

      const tripDate = String(ov?.tripDate || extractOrderTripIsoDate(order)).slice(0, 10);
      if (!tripDate.startsWith(monthPrefix)) continue;

      const autoQty = extractOrderPartnerQuantities(order);
      const custName = ov?.customerName ?? order.customerName ?? '';
      const matchedCust = matchCustomerForOrder(custName, customers);
      const meta = lookupCustomerLogisticsMeta(customerLogistics, matchedCust?.id, custName);

      const oneWayFromCustomer =
        typeof matchedCust?.oneWayDistanceKm === 'number' && Number.isFinite(matchedCust.oneWayDistanceKm)
          ? matchedCust.oneWayDistanceKm
          : typeof meta?.oneWayDistanceKm === 'number' && Number.isFinite(meta.oneWayDistanceKm)
            ? meta.oneWayDistanceKm
            : null;

      const resolvedOneWay =
        ov?.oneWayDistanceKm !== undefined && ov?.oneWayDistanceKm !== null
          ? Number(ov.oneWayDistanceKm)
          : oneWayFromCustomer;

      const resolvedRoundTripOverride =
        ov?.roundTripDistanceKm !== undefined && ov?.roundTripDistanceKm !== null
          ? Number(ov.roundTripDistanceKm)
          : null;

      monthCandidates.push({
        entryId: order.id,
        sourceType: 'order',
        tripDate,
        sortTieBreaker: String(order.billNumber || order.orderNumber || order.createdAt || ''),
        customerId: matchedCust?.id,
        customerCode: ov?.customerCode ?? matchedCust?.customerCode ?? meta?.customerCode ?? '',
        customerName: custName,
        billNumber: ov?.billNumber ?? order.billNumber ?? order.orderNumber ?? '',
        locationArea:
          ov?.locationArea ??
          matchedCust?.locationArea ??
          meta?.locationArea ??
          extractLocationAreaFromAddress(order.location?.address || matchedCust?.address),
        qty350ml: ov?.qty350ml !== undefined && ov?.qty350ml !== null ? Number(ov.qty350ml) : autoQty.qty350ml,
        qty600ml: ov?.qty600ml !== undefined && ov?.qty600ml !== null ? Number(ov.qty600ml) : autoQty.qty600ml,
        qty1500ml: ov?.qty1500ml !== undefined && ov?.qty1500ml !== null ? Number(ov.qty1500ml) : autoQty.qty1500ml,
        freebie600ml:
          ov?.freebie600ml !== undefined && ov?.freebie600ml !== null
            ? Number(ov.freebie600ml)
            : autoQty.freebie600ml,
        dishSoapCartons:
          ov?.dishSoapCartons !== undefined && ov?.dishSoapCartons !== null
            ? Number(ov.dishSoapCartons)
            : autoQty.dishSoapCartons,
        vehiclePlate: ov?.vehiclePlate || defaultPlate || order.deliveryVehicle || '',
        oneWayDistanceKm: resolvedOneWay,
        roundTripDistanceOverride: resolvedRoundTripOverride,
        waterTripFeeOverride:
          ov?.waterTripFeeOverride !== undefined && ov?.waterTripFeeOverride !== null
            ? Number(ov.waterTripFeeOverride)
            : null,
        dishSoapFeeOverride:
          ov?.dishSoapFeeOverride !== undefined && ov?.dishSoapFeeOverride !== null
            ? Number(ov.dishSoapFeeOverride)
            : null,
        specialAmount:
          ov?.specialAmount !== undefined && ov?.specialAmount !== null
            ? round2(Number(ov.specialAmount))
            : 0,
        isDayOff: Boolean(ov?.isDayOff),
        dayOffReason: String(ov?.dayOffReason || ov?.note || '').trim(),
        hasOverride: Boolean(ov),
        override: ov,
        orderRef: order,
      });
    }

    // 2. Include manual partner trips added directly in this menu
    for (const ov of overrides || []) {
      if (ov.sourceType !== 'manual' || ov.isDeleted) continue;
      if (ov.driverKey !== driverKey) continue;
      const tripDate = String(ov.tripDate || '').slice(0, 10);
      if (!tripDate.startsWith(monthPrefix)) continue;

      const custName = ov.customerName || '';
      const matchedCust = matchCustomerForOrder(custName, customers);
      const meta = lookupCustomerLogisticsMeta(customerLogistics, matchedCust?.id, custName);

      const oneWayFromCustomer =
        typeof matchedCust?.oneWayDistanceKm === 'number' && Number.isFinite(matchedCust.oneWayDistanceKm)
          ? matchedCust.oneWayDistanceKm
          : typeof meta?.oneWayDistanceKm === 'number' && Number.isFinite(meta.oneWayDistanceKm)
            ? meta.oneWayDistanceKm
            : null;

      const resolvedOneWay =
        ov.oneWayDistanceKm !== undefined && ov.oneWayDistanceKm !== null
          ? Number(ov.oneWayDistanceKm)
          : oneWayFromCustomer;

      monthCandidates.push({
        entryId: ov.entryId,
        sourceType: 'manual',
        tripDate,
        sortTieBreaker: String(ov.billNumber || ov.updatedAt || ov.entryId),
        customerId: matchedCust?.id,
        customerCode: ov.customerCode ?? matchedCust?.customerCode ?? meta?.customerCode ?? '',
        customerName: custName || '-',
        billNumber: ov.billNumber || '-',
        locationArea:
          ov.locationArea ??
          matchedCust?.locationArea ??
          meta?.locationArea ??
          extractLocationAreaFromAddress(matchedCust?.address),
        qty350ml: Math.max(0, Number(ov.qty350ml) || 0),
        qty600ml: Math.max(0, Number(ov.qty600ml) || 0),
        qty1500ml: Math.max(0, Number(ov.qty1500ml) || 0),
        freebie600ml: Math.max(0, Number(ov.freebie600ml) || 0),
        dishSoapCartons: Math.max(0, Number(ov.dishSoapCartons) || 0),
        vehiclePlate: ov.vehiclePlate || defaultPlate,
        oneWayDistanceKm: resolvedOneWay,
        roundTripDistanceOverride:
          ov.roundTripDistanceKm !== undefined && ov.roundTripDistanceKm !== null
            ? Number(ov.roundTripDistanceKm)
            : null,
        waterTripFeeOverride:
          ov.waterTripFeeOverride !== undefined && ov.waterTripFeeOverride !== null
            ? Number(ov.waterTripFeeOverride)
            : null,
        dishSoapFeeOverride:
          ov.dishSoapFeeOverride !== undefined && ov.dishSoapFeeOverride !== null
            ? Number(ov.dishSoapFeeOverride)
            : null,
        specialAmount:
          ov.specialAmount !== undefined && ov.specialAmount !== null
            ? round2(Number(ov.specialAmount))
            : 0,
        isDayOff: Boolean(ov.isDayOff),
        dayOffReason: String(ov.dayOffReason || ov.note || '').trim(),
        hasOverride: true,
        override: ov,
      });
    }
  }

  // Sort chronologically across the month for continuous row numbering (1..N)
  monthCandidates.sort((a, b) => {
    const dCmp = a.tripDate.localeCompare(b.tripDate);
    if (dCmp !== 0) return dCmp;
    return a.sortTieBreaker.localeCompare(b.sortTieBreaker, undefined, { numeric: true });
  });

  // Compute every calculated row across the full month
  // Real trips receive continuous rowIndex 1..N; day-off rows receive rowIndex 0
  let runningTripIndex = 0;
  const allMonthRows: PartnerTripCalculatedRow[] = monthCandidates.map((c) => {
    if (c.isDayOff) {
      return {
        entryId: c.entryId,
        sourceType: c.sourceType,
        rowIndex: 0,
        tripDate: c.tripDate,
        customerId: c.customerId,
        customerCode: '',
        customerName: 'วันหยุด / ไม่ได้ออกวิ่งงาน',
        billNumber: '',
        locationArea: c.dayOffReason || 'วันหยุด',
        qty350ml: 0,
        qty600ml: 0,
        qty1500ml: 0,
        freebie600ml: 0,
        totalWaterPacks: 0,
        dishSoapCartons: 0,
        fuelPriceUsed: 0,
        fuelPriceIsFallback: false,
        vehiclePlate: c.vehiclePlate || defaultPlate,
        driverName,
        driverKey,
        weightKg: 0,
        oneWayDistanceKm: null,
        roundTripDistanceKm: 0,
        distanceMissing: false,
        waterTripFee: 0,
        waterTripFeeIsOverridden: false,
        dishSoapTripFee: 0,
        dishSoapTripFeeIsOverridden: false,
        specialAmount: 0,
        fuelCost: 0,
        miscCost: 0,
        rowTotalCost: 0,
        avgCostPerPack: 0,
        isDayOff: true,
        dayOffReason: c.dayOffReason || 'วันหยุด',
        hasOverride: c.hasOverride,
        override: c.override,
        orderRef: c.orderRef,
      };
    }

    runningTripIndex += 1;
    const totalWaterPacks = round2(c.qty350ml + c.qty600ml + c.qty1500ml + c.freebie600ml);
    const fuelInfo = resolveFuelPriceForDate(c.tripDate, fuelPrices, config.fallbackFuelPrice);

    const weightKg = round2(
      c.qty350ml * config.weight350mlKg +
        (c.qty600ml + c.freebie600ml) * config.weight600mlKg +
        c.qty1500ml * config.weight1500mlKg +
        c.dishSoapCartons * config.weightDishSoapKg
    );

    let roundTripDistanceKm = 0;
    let distanceMissing = false;
    if (c.roundTripDistanceOverride !== null && Number.isFinite(c.roundTripDistanceOverride)) {
      roundTripDistanceKm = round2(Math.max(0, c.roundTripDistanceOverride));
    } else if (c.oneWayDistanceKm !== null && Number.isFinite(c.oneWayDistanceKm) && c.oneWayDistanceKm > 0) {
      roundTripDistanceKm = round2(c.oneWayDistanceKm * 2);
    } else {
      roundTripDistanceKm = 0;
      distanceMissing = true;
    }

    const autoWaterTripFee = resolvePartnerWaterTripFee(totalWaterPacks, config);
    const waterTripFee =
      c.waterTripFeeOverride !== null && Number.isFinite(c.waterTripFeeOverride)
        ? round2(Math.max(0, c.waterTripFeeOverride))
        : autoWaterTripFee;

    const autoDishSoapFee = round2(c.dishSoapCartons * config.dishSoapRatePerCarton);
    const dishSoapTripFee =
      c.dishSoapFeeOverride !== null && Number.isFinite(c.dishSoapFeeOverride)
        ? round2(Math.max(0, c.dishSoapFeeOverride))
        : autoDishSoapFee;

    const specialAmount = round2(Math.max(0, c.specialAmount || 0));
    const kmPerLiter = config.fuelConsumptionKmPerLiter > 0 ? config.fuelConsumptionKmPerLiter : 10;
    const fuelCost = round2((roundTripDistanceKm / kmPerLiter) * fuelInfo.price);
    const miscCost = round2(roundTripDistanceKm * config.miscCostPerKm);

    const rowTotalCost = round2(waterTripFee + dishSoapTripFee + specialAmount + fuelCost + miscCost);
    const avgCostPerPack = totalWaterPacks > 0 ? round3(rowTotalCost / totalWaterPacks) : 0;

    return {
      entryId: c.entryId,
      sourceType: c.sourceType,
      rowIndex: runningTripIndex,
      tripDate: c.tripDate,
      customerId: c.customerId,
      customerCode: c.customerCode,
      customerName: c.customerName,
      billNumber: c.billNumber,
      locationArea: c.locationArea,
      qty350ml: c.qty350ml,
      qty600ml: c.qty600ml,
      qty1500ml: c.qty1500ml,
      freebie600ml: c.freebie600ml,
      totalWaterPacks,
      dishSoapCartons: c.dishSoapCartons,
      fuelPriceUsed: fuelInfo.price,
      fuelPriceIsFallback: fuelInfo.isFallback,
      vehiclePlate: c.vehiclePlate || defaultPlate,
      driverName,
      driverKey,
      weightKg,
      oneWayDistanceKm: c.oneWayDistanceKm,
      roundTripDistanceKm,
      distanceMissing,
      waterTripFee,
      waterTripFeeIsOverridden: c.waterTripFeeOverride !== null,
      dishSoapTripFee,
      dishSoapTripFeeIsOverridden: c.dishSoapFeeOverride !== null,
      specialAmount,
      fuelCost,
      miscCost,
      rowTotalCost,
      avgCostPerPack,
      isDayOff: false,
      dayOffReason: '',
      hasOverride: c.hasOverride,
      override: c.override,
      orderRef: c.orderRef,
    };
  });

  // Monthly cumulative stats (1..lastDay) — active trips vs day-offs
  const activeMonthRows = allMonthRows.filter((r) => !r.isDayOff);
  const dayOffMonthRows = allMonthRows.filter((r) => r.isDayOff);
  const monthlyDayOffCount = dayOffMonthRows.length;

  const metaKey = buildPartnerMonthlyMetaKey(bounds.yearMonth, driverKey);
  const monthlyMeta = monthlyMetas.find((m) => m.metaKey === metaKey);
  const manualAbsenceDays = monthlyMeta
    ? Math.max(0, Math.round(Number(monthlyMeta.absenceDays) || 0))
    : 0;
  // Use the higher of recorded day-off rows or manually entered absence days so adding a day-off
  // immediately reflects in "จำนวนการลางาน/ขาดงาน/วันหยุด" and Step 1 eligibility
  const monthlyAbsenceDays = Math.max(monthlyDayOffCount, manualAbsenceDays);
  const monthlyTripCount = activeMonthRows.length;
  const monthlyTotalPacks = round2(
    activeMonthRows.reduce((sum, r) => sum + r.totalWaterPacks, 0)
  );
  const monthlyTotalPriceBeforeIncentive = round2(
    activeMonthRows.reduce((sum, r) => sum + r.rowTotalCost, 0)
  );

  // Incentive Step 1-4 based on full-month trip count & absence days
  const incentiveResults: PartnerTripIncentiveResult[] = (config.incentiveSteps || []).map((step) => {
    const qualified =
      monthlyTripCount >= step.minMonthlyTrips &&
      (!step.requireZeroAbsence || monthlyAbsenceDays === 0);
    return {
      stepNumber: step.stepNumber,
      minMonthlyTrips: step.minMonthlyTrips,
      bonusAmount: step.bonusAmount,
      requireZeroAbsence: step.requireZeroAbsence,
      description: step.description,
      qualified,
      earnedAmount: qualified ? round2(step.bonusAmount) : 0,
    };
  });

  const incentiveTotalEarned = round2(
    incentiveResults.reduce((sum, s) => sum + s.earnedAmount, 0)
  );
  const monthlyTotalTripFeesWithIncentive = round2(
    monthlyTotalPriceBeforeIncentive + incentiveTotalEarned
  );

  // Slice rows to active period
  const periodRows = allMonthRows.filter(
    (r) => r.tripDate >= bounds.startIso && r.tripDate <= bounds.endIso
  );
  const activePeriodRows = periodRows.filter((r) => !r.isDayOff);
  const dayOffPeriodRows = periodRows.filter((r) => r.isDayOff);

  // Column totals (exclude day-off rows)
  const totals: PartnerTripColumnTotals = {
    qty350ml: round2(activePeriodRows.reduce((s, r) => s + r.qty350ml, 0)),
    qty600ml: round2(activePeriodRows.reduce((s, r) => s + r.qty600ml, 0)),
    qty1500ml: round2(activePeriodRows.reduce((s, r) => s + r.qty1500ml, 0)),
    freebie600ml: round2(activePeriodRows.reduce((s, r) => s + r.freebie600ml, 0)),
    totalWaterPacks: round2(activePeriodRows.reduce((s, r) => s + r.totalWaterPacks, 0)),
    dishSoapCartons: round2(activePeriodRows.reduce((s, r) => s + r.dishSoapCartons, 0)),
    fuelPriceSum: round2(activePeriodRows.reduce((s, r) => s + r.fuelPriceUsed, 0)),
    weightKg: round2(activePeriodRows.reduce((s, r) => s + r.weightKg, 0)),
    roundTripDistanceKm: round2(activePeriodRows.reduce((s, r) => s + r.roundTripDistanceKm, 0)),
    waterTripFee: round2(activePeriodRows.reduce((s, r) => s + r.waterTripFee, 0)),
    dishSoapTripFee: round2(activePeriodRows.reduce((s, r) => s + r.dishSoapTripFee, 0)),
    specialAmount: round2(activePeriodRows.reduce((s, r) => s + r.specialAmount, 0)),
    fuelCost: round2(activePeriodRows.reduce((s, r) => s + r.fuelCost, 0)),
    miscCost: round2(activePeriodRows.reduce((s, r) => s + r.miscCost, 0)),
    totalPriceBeforeIncentive: round2(activePeriodRows.reduce((s, r) => s + r.rowTotalCost, 0)),
  };

  // Excel AVERAGE behavior over active (non-day-off) rows
  const avgNonZero = (getter: (r: PartnerTripCalculatedRow) => number): number => {
    const vals = activePeriodRows.map(getter).filter((v) => Math.abs(v) > 0.0001);
    if (vals.length === 0) return 0;
    return round2(vals.reduce((s, v) => s + v, 0) / vals.length);
  };
  const avgAll = (getter: (r: PartnerTripCalculatedRow) => number): number => {
    if (activePeriodRows.length === 0) return 0;
    return round2(activePeriodRows.reduce((s, r) => s + getter(r), 0) / activePeriodRows.length);
  };
  const avgAll3 = (getter: (r: PartnerTripCalculatedRow) => number): number => {
    const vals = activePeriodRows.map(getter).filter((v) => v > 0);
    if (vals.length === 0) return 0;
    return round3(vals.reduce((s, v) => s + v, 0) / vals.length);
  };

  const averages: PartnerTripColumnAverages = {
    qty350ml: avgNonZero((r) => r.qty350ml),
    qty600ml: avgNonZero((r) => r.qty600ml),
    qty1500ml: avgNonZero((r) => r.qty1500ml),
    freebie600ml: avgNonZero((r) => r.freebie600ml),
    totalWaterPacks: avgAll((r) => r.totalWaterPacks),
    dishSoapCartons: avgNonZero((r) => r.dishSoapCartons),
    fuelPriceAvg: avgAll((r) => r.fuelPriceUsed),
    weightKg: avgAll((r) => r.weightKg),
    roundTripDistanceKm: avgAll((r) => r.roundTripDistanceKm),
    waterTripFee: avgNonZero((r) => r.waterTripFee),
    dishSoapTripFee: avgNonZero((r) => r.dishSoapTripFee),
    specialAmount: avgNonZero((r) => r.specialAmount),
    fuelCost: avgAll((r) => r.fuelCost),
    miscCost: avgAll((r) => r.miscCost),
    avgCostPerPack: avgAll3((r) => r.avgCostPerPack),
  };

  const showIncentiveInPeriod = periodMode === 'second_half' || periodMode === 'full_month';
  const incentiveAppliedToPeriod = showIncentiveInPeriod ? incentiveTotalEarned : 0;
  const grandTotalWithIncentive = round2(
    totals.totalPriceBeforeIncentive + incentiveAppliedToPeriod
  );
  const grandAvgCostPerPack =
    totals.totalWaterPacks > 0 ? round3(grandTotalWithIncentive / totals.totalWaterPacks) : 0;

  return {
    driverKey,
    driverName,
    vehiclePlate: defaultPlate,
    yearMonth: bounds.yearMonth,
    periodMode,
    periodStartIso: bounds.startIso,
    periodEndIso: bounds.endIso,
    periodCodeLabel: bounds.periodCodeLabel,
    fullMonthLabel: bounds.fullMonthLabel,
    rows: periodRows,
    totals,
    averages,
    showIncentiveInPeriod,
    incentiveResults,
    incentiveTotalEarned,
    incentiveAppliedToPeriod,
    grandTotalWithIncentive,
    grandAvgCostPerPack,
    periodActiveTripCount: activePeriodRows.length,
    periodDayOffCount: dayOffPeriodRows.length,
    monthlyDayOffCount,
    dayOffNotes: dayOffMonthRows.map((r) => ({
      date: r.tripDate,
      reason: r.dayOffReason || 'วันหยุด',
    })),
    periodDayOffNotes: dayOffPeriodRows.map((r) => ({
      date: r.tripDate,
      reason: r.dayOffReason || 'วันหยุด',
    })),
    monthlyAbsenceDays,
    monthlyTripCount,
    monthlyTotalPacks,
    monthlyTotalTripFeesWithIncentive,
  };
}
