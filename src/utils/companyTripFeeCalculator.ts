import type {
  CompanyTripCalculatedRow,
  CompanyTripDayOverride,
  CompanyTripFeeConfig,
  CompanyTripJobFilter,
  CompanyTripPersonRole,
  DailyFuelPriceRecord,
  DriverDailyExpenseLogRecord,
  FleetVehicle,
  OnlineDeliveryPodRecord,
  Order,
  PreOrderTripAllowanceTierConfig,
  StaffUser,
} from '../types';
import {
  OnlineOrderRawRow,
  SALES_MOTOCYCLE_PLATFORM,
  SALES_PREORDER_PLATFORM,
  buildOrderGroupKey,
  enrichOnlineOrderRow,
  isSavedTruckPlanRow,
  loadSkuPackRules,
  parseSalesSlotTripId,
} from './onlineOrderCsv';
import { buildCompanyTripOverrideId } from '../services/companyTripFeeService';
import { normalizeMatchToken } from './commonHelpers';

export const round2 = (n: number): number =>
  Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;

export function formatDateDDMMYYYY(isoDate: string): string {
  const m = String(isoDate || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return isoDate || '-';
  return `${m[3]}/${m[2]}/${m[1]}`;
}

export function formatThaiNumeric(val: number | null | undefined, decimals = 2): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '';
  return val.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function formatThaiInt(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '';
  return Math.round(val).toLocaleString('en-US');
}

/**
 * Cumulative Pre-Order sales trip allowance per day:
 *   0 trips -> 0
 *   1 trip  -> trip1 (e.g. 50)
 *   2 trips -> trip1 + trip2 (e.g. 100)
 *   3 trips -> trip1 + trip2 + trip3 (e.g. 200)
 *   N >= 4  -> trip1 + trip2 + trip3 + (N - 3) * trip4Plus (e.g. 4=350, 5=500)
 */
export function calculatePreOrderTripAllowance(
  tripCount: number,
  tiers: PreOrderTripAllowanceTierConfig
): number {
  const n = Math.max(0, Math.round(Number(tripCount) || 0));
  if (n <= 0) return 0;
  const t1 = Math.max(0, Number(tiers?.trip1 || 0));
  const t2 = Math.max(0, Number(tiers?.trip2 || 0));
  const t3 = Math.max(0, Number(tiers?.trip3 || 0));
  const t4 = Math.max(0, Number(tiers?.trip4Plus || 0));

  let total = 0;
  if (n >= 1) total += t1;
  if (n >= 2) total += t2;
  if (n >= 3) total += t3;
  if (n >= 4) total += (n - 3) * t4;
  return round2(total);
}

const isNonEmptyExpenseDeliveryRow = (row: {
  customerRoute?: string;
  docNo?: string;
  startMileage?: string;
  endMileage?: string;
  qty350ml?: number;
  qty600ml?: number;
  qty1500ml?: number;
}): boolean =>
  Boolean(
    String(row.customerRoute || '').trim() ||
      String(row.docNo || '').trim() ||
      String(row.startMileage || '').trim() ||
      String(row.endMileage || '').trim() ||
      Number(row.qty350ml || 0) + Number(row.qty600ml || 0) + Number(row.qty1500ml || 0) > 0
  );

const routeLooksPreOrderSales = (rawRoute?: string | null): boolean => {
  const s = String(rawRoute || '').trim().toLowerCase();
  if (!s) return false;
  return (
    s.includes('pre-order') ||
    s.includes('preorder') ||
    s.includes('พรีออเดอร์') ||
    s.includes('เซลล์') ||
    s.includes('sales')
  );
};

/**
 * Counts Pre-Order sales trips from the driver daily expense log's `deliveryRows`.
 * Supports both explicitly tagged rows (`jobType === 'sales_preorder'`) and legacy logs
 * (inferred from route name keywords or when the day only contains sales jobs).
 */
export function countPreOrderTripsFromExpenseLog(
  exp?: DriverDailyExpenseLogRecord | null,
  dayHasOnlySales = false
): number {
  if (!exp || !Array.isArray(exp.deliveryRows)) return 0;
  let count = 0;
  for (const row of exp.deliveryRows) {
    if (!isNonEmptyExpenseDeliveryRow(row)) continue;
    if (row.jobType === 'sales_preorder') {
      count += 1;
    } else if (row.jobType === 'online') {
      continue;
    } else if (routeLooksPreOrderSales(row.customerRoute) || dayHasOnlySales) {
      count += 1;
    }
  }
  return count;
}

export function parseNumericMileage(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) && raw > 0 ? raw : null;
  const cleaned = String(raw).replace(/,/g, '').replace(/[^\d.]/g, '').trim();
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) && num > 0 ? num : null;
}

export interface CompanyTravelerOption {
  name: string;
  role: CompanyTripPersonRole;
  regularPlate: string;
  tokens: string[];
}

export interface CompanyTripTotals {
  activeTripCount: number;
  dayOffCount: number;
  totalRounds: number;
  totalStops: number;
  totalDistanceKm: number;
  totalFuelCost: number;
  totalTollFee: number;
  totalParkingFee: number;
  totalDriverWage: number;
  totalHelperWage: number;
  totalVehicleCost: number;
  totalSubtotalVehicleCost: number;
  totalAcceptedPacks: number;
  totalDeliveredPacks: number;
  totalAllowanceFee: number;
  totalIncentive: number;
  totalClosing100: number;
  totalSubtotalReward: number;
  totalGrandExpense: number;
}

export interface CompanyTripAverages {
  avgDistanceKm: number;
  avgFuelCost: number;
  avgTollFee: number;
  avgParkingFee: number;
  avgDriverWage: number;
  avgHelperWage: number;
  avgVehicleCost: number;
  avgSubtotalVehicleCost: number;
  avgAcceptedPacks: number;
  avgDeliveredPacks: number;
  avgDeliveryPercent: number;
  avgMultiplier: number | null;
  avgAllowanceFee: number;
  avgIncentive: number;
  avgClosing100: number;
  avgSubtotalReward: number;
  avgGrandExpense: number;
  avgCostPerPack: number;
}

export interface CompanyTripLedgerResult {
  rows: CompanyTripCalculatedRow[];
  totals: CompanyTripTotals;
  averages: CompanyTripAverages;
  summary: {
    defaultWorkingDays: number;
    totalTrips: number;
    avgRoundsPerTrip: number;
    totalRewardPayable: number;
    dayOffNotes: Array<{ date: string; personName: string; reason: string }>;
  };
}

function normalizeIsoDate(raw?: string | null): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  const dmyMatch = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (dmyMatch) {
    let y = Number(dmyMatch[3]);
    if (y > 2400) y -= 543;
    return `${y}-${String(Number(dmyMatch[2])).padStart(2, '0')}-${String(Number(dmyMatch[1])).padStart(2, '0')}`;
  }
  return '';
}

function isDateInRange(isoDate: string, startDate: string, endDate: string): boolean {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return false;
  if (startDate && isoDate < startDate) return false;
  if (endDate && isoDate > endDate) return false;
  return true;
}

function isSalesPlanRow(row: OnlineOrderRawRow): boolean {
  if (row.sourceSheetTab === 'SalesDeliveryPlan') return true;
  const plat = String(row.platform || '').trim();
  if (plat === SALES_PREORDER_PLATFORM || plat === SALES_MOTOCYCLE_PLATFORM) return true;
  if (parseSalesSlotTripId(row.assignedRoute).roundName !== null) return true;
  return false;
}

function extractDistrictLabel(rawCity?: string, rawRoute?: string, rawAddress?: string): string {
  const city = String(rawCity || '').trim();
  if (city) {
    if (city.startsWith('เขต') || city.startsWith('อำเภอ') || city.startsWith('อ.')) return city;
    return city;
  }
  const route = String(rawRoute || '').trim();
  if (route) {
    const cleaned = route
      .replace(/^(สาย|เส้นทาง|ส่งน้ำออนไลน์|งานออนไลน์)\s*/i, '')
      .replace(/::.*$/, '')
      .trim();
    if (cleaned) return cleaned;
  }
  const addr = String(rawAddress || '').trim();
  const m = addr.match(/(เขต[ก-๙]+|อำเภอ[ก-๙]+|อ\.[ก-๙]+)/);
  return m ? m[1] : '';
}

export function resolveFuelPriceForDate(
  isoDate: string,
  fuelPrices: DailyFuelPriceRecord[],
  fallbackPrice: number
): { price: number; isFallback: boolean; record?: DailyFuelPriceRecord } {
  if (!fuelPrices || fuelPrices.length === 0) {
    return { price: fallbackPrice, isFallback: true };
  }
  const exact = fuelPrices.find((r) => r.priceDate === isoDate && r.pricePerLiter > 0);
  if (exact) {
    return { price: exact.pricePerLiter, isFallback: false, record: exact };
  }
  // Find most recent saved price on or before isoDate
  const sortedDesc = [...fuelPrices]
    .filter((r) => r.pricePerLiter > 0)
    .sort((a, b) => b.priceDate.localeCompare(a.priceDate));

  const prior = sortedDesc.find((r) => r.priceDate <= isoDate);
  if (prior) {
    return { price: prior.pricePerLiter, isFallback: true, record: prior };
  }
  return { price: fallbackPrice, isFallback: true };
}

export function lookupClosing100Bonus(
  deliveredPacks: number,
  deliveryPercent: number,
  config: CompanyTripFeeConfig
): number {
  if (deliveryPercent < 100) return 0;
  if (deliveredPacks <= 0) return 0;
  if (deliveredPacks < config.minPacksForClosing100) return 0;

  const tiers = [...(config.closing100Tiers || [])].sort((a, b) => a.minPacks - b.minPacks);
  let matched = 0;
  for (const tier of tiers) {
    if (deliveredPacks >= tier.minPacks) {
      matched = tier.bonus;
    }
  }
  return round2(matched);
}

export function buildCompanyTravelerDirectory(params: {
  fleetVehicles: FleetVehicle[];
  staffList: StaffUser[];
  expenseLogs: DriverDailyExpenseLogRecord[];
  planRows: OnlineOrderRawRow[];
  podRecords: OnlineDeliveryPodRecord[];
  orders: Order[];
  overrides: CompanyTripDayOverride[];
}): { drivers: CompanyTravelerOption[]; helpers: CompanyTravelerOption[] } {
  const { fleetVehicles, staffList, expenseLogs, planRows, podRecords, orders, overrides } = params;

  // Identify partner-only driver tokens so we prioritize company vehicles
  const partnerVehicleTokens = new Set<string>();
  const companyVehicleDrivers = new Map<string, { name: string; plate: string; tokens: Set<string> }>();

  for (const v of fleetVehicles) {
    const drv = String(v.driverName || '').trim();
    const plate = String(v.plateNumber || '').trim();
    const drvTok = normalizeMatchToken(drv);
    const plateTok = normalizeMatchToken(plate);
    if (v.ownershipType !== 'company') {
      if (drvTok) partnerVehicleTokens.add(drvTok);
      continue;
    }
    if (drv && drvTok) {
      const existing = companyVehicleDrivers.get(drvTok);
      if (existing) {
        if (!existing.plate && plate) existing.plate = plate;
        if (plateTok) existing.tokens.add(plateTok);
      } else {
        const tokens = new Set<string>([drvTok]);
        if (plateTok) tokens.add(plateTok);
        companyVehicleDrivers.set(drvTok, { name: drv, plate, tokens });
      }
    }
  }

  const addDriverCandidate = (rawName?: string, rawPlate?: string, extraToken?: string) => {
    const name = String(rawName || '').trim();
    if (!name) return;
    const tok = normalizeMatchToken(name);
    if (!tok) return;
    // Skip if strictly a partner vehicle driver and not in companyVehicleDrivers
    if (partnerVehicleTokens.has(tok) && !companyVehicleDrivers.has(tok)) return;

    // Match existing by token inclusion
    for (const entry of companyVehicleDrivers.values()) {
      if (
        entry.tokens.has(tok) ||
        (tok.length >= 3 && Array.from(entry.tokens).some((t) => t.length >= 3 && (t.includes(tok) || tok.includes(t))))
      ) {
        entry.tokens.add(tok);
        if (extraToken) entry.tokens.add(extraToken);
        if (!entry.plate && rawPlate) entry.plate = rawPlate.trim();
        return;
      }
    }

    const tokens = new Set<string>([tok]);
    if (extraToken) tokens.add(extraToken);
    if (rawPlate) {
      const pt = normalizeMatchToken(rawPlate);
      if (pt) tokens.add(pt);
    }
    companyVehicleDrivers.set(tok, {
      name,
      plate: String(rawPlate || '').trim(),
      tokens,
    });
  };

  // Staff with driver roles
  for (const u of staffList) {
    const roleLower = String(u.role || '').toLowerCase();
    const nameLower = String(u.name || '').toLowerCase();
    if (
      roleLower.includes('driver') ||
      roleLower.includes('ขับรถ') ||
      nameLower.includes('ขับรถ')
    ) {
      addDriverCandidate(u.name, '', normalizeMatchToken(u.email));
    }
  }

  // From daily expense logs
  for (const log of expenseLogs) {
    addDriverCandidate(log.driverName, log.vehiclePlate, normalizeMatchToken(log.driverUsername));
  }

  // From overrides (driver)
  for (const ov of overrides) {
    if (ov.personRole === 'driver') {
      addDriverCandidate(ov.personName, ov.manualVehiclePlate || '');
    }
  }

  // Also include drivers from plans / pods / orders if not partner-only
  for (const pod of podRecords) {
    addDriverCandidate(pod.driverName, pod.vehiclePlate, normalizeMatchToken(pod.driverUsername));
  }
  for (const row of planRows) {
    if (row.assignedDriver) addDriverCandidate(row.assignedDriver);
  }
  for (const ord of orders) {
    if (ord.deliveryDriverName) addDriverCandidate(ord.deliveryDriverName, ord.deliveryVehicle);
  }

  // Helpers directory
  const helpersMap = new Map<string, { name: string; tokens: Set<string> }>();
  const addHelperCandidate = (rawName?: string) => {
    const name = String(rawName || '').trim();
    if (!name || name === '-' || name === 'ไม่มี' || name === 'ไม่มีเด็กรถ' || name === 'ไม่มีเด็กติดรถ') return;
    // Support multiple helpers separated by comma or slash
    const parts = name.split(/[,/]/).map((p) => p.trim()).filter(Boolean);
    for (const part of parts) {
      const tok = normalizeMatchToken(part);
      if (!tok) continue;
      if (!helpersMap.has(tok)) {
        helpersMap.set(tok, { name: part, tokens: new Set([tok]) });
      }
    }
  };

  for (const log of expenseLogs) {
    addHelperCandidate(log.helperName);
  }
  for (const ov of overrides) {
    if (ov.personRole === 'helper') addHelperCandidate(ov.personName);
    if (ov.helperNameOverride) addHelperCandidate(ov.helperNameOverride);
  }
  for (const u of staffList) {
    const roleLower = String(u.role || '').toLowerCase();
    const posLower = String(u.position || '').toLowerCase();
    const nameLower = String(u.name || '').toLowerCase();
    if (
      roleLower.includes('helper') ||
      roleLower.includes('เด็กรถ') ||
      roleLower.includes('ติดรถ') ||
      posLower.includes('helper') ||
      posLower.includes('เด็กรถ') ||
      posLower.includes('ติดรถ') ||
      nameLower.includes('เด็กรถ')
    ) {
      addHelperCandidate(u.name);
    }
  }

  const drivers: CompanyTravelerOption[] = Array.from(companyVehicleDrivers.values())
    .map((d) => ({
      name: d.name,
      role: 'driver' as const,
      regularPlate: d.plate,
      tokens: Array.from(d.tokens),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'th'));

  const helpers: CompanyTravelerOption[] = Array.from(helpersMap.values())
    .map((h) => ({
      name: h.name,
      role: 'helper' as const,
      regularPlate: '',
      tokens: Array.from(h.tokens),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'th'));

  return { drivers, helpers };
}

function matchPersonToOption(
  rawName: string | undefined,
  options: CompanyTravelerOption[],
  rawPlate?: string
): CompanyTravelerOption | null {
  const nameTok = normalizeMatchToken(rawName);
  const plateTok = normalizeMatchToken(rawPlate);
  if (!nameTok && !plateTok) return null;

  for (const opt of options) {
    if (nameTok && opt.tokens.includes(nameTok)) return opt;
  }
  if (nameTok && nameTok.length >= 3) {
    for (const opt of options) {
      if (opt.tokens.some((t) => t.length >= 3 && (t.includes(nameTok) || nameTok.includes(t)))) {
        return opt;
      }
    }
  }
  if (plateTok && plateTok.length >= 4) {
    for (const opt of options) {
      if (opt.regularPlate && normalizeMatchToken(opt.regularPlate) === plateTok) {
        return opt;
      }
    }
  }
  return null;
}

interface DayDriverBucket {
  tripDate: string;
  driverName: string;
  regularPlate: string;
  jobCategories: Set<'online' | 'sales'>;
  onlineOrders: Map<
    string,
    {
      packs: number;
      completed: boolean;
      district: string;
      routeLabel: string;
      roundTag: string;
    }
  >;
  salesOrders: Map<
    string,
    {
      packs: number;
      completed: boolean;
      storeName: string;
      roundTag: string;
    }
  >;
  expenseLog?: DriverDailyExpenseLogRecord;
}

export function calculateCompanyTripLedger(params: {
  startDate: string;
  endDate: string;
  personMode: 'driver' | 'helper' | 'all_drivers';
  selectedPersonName: string;
  jobFilter: CompanyTripJobFilter;
  config: CompanyTripFeeConfig;
  fuelPrices: DailyFuelPriceRecord[];
  overrides: CompanyTripDayOverride[];
  planRows: OnlineOrderRawRow[];
  podRecords: OnlineDeliveryPodRecord[];
  orders: Order[];
  expenseLogs: DriverDailyExpenseLogRecord[];
  fleetVehicles: FleetVehicle[];
  staffList: StaffUser[];
}): CompanyTripLedgerResult {
  const {
    startDate,
    endDate,
    personMode,
    selectedPersonName,
    jobFilter,
    config,
    fuelPrices,
    overrides,
    planRows,
    podRecords,
    orders,
    expenseLogs,
    fleetVehicles,
    staffList,
  } = params;

  const { drivers, helpers } = buildCompanyTravelerDirectory({
    fleetVehicles,
    staffList,
    expenseLogs,
    planRows,
    podRecords,
    orders,
    overrides,
  });

  // Partner-only driver tokens to exclude from company trip fees unless explicitly selected
  const companyDriverNames = new Set(drivers.map((d) => normalizeMatchToken(d.name)));
  const partnerOnlyTokens = new Set<string>();
  for (const v of fleetVehicles) {
    if (v.ownershipType !== 'company') {
      const dt = normalizeMatchToken(v.driverName);
      if (dt && !companyDriverNames.has(dt)) partnerOnlyTokens.add(dt);
    }
  }

  // Load SKU pack conversion rules (identical to DriverDeliverySummaryView & OnlineDeliveryView)
  const skuRules = loadSkuPackRules();

  // Index all planRows by normalized orderNumber for deferred-POD carry-forward parity
  const planRowsByOrderNum = new Map<string, OnlineOrderRawRow[]>();
  for (const r of planRows) {
    const k = String(r.orderNumber || '').trim().toUpperCase();
    if (!k) continue;
    const list = planRowsByOrderNum.get(k) || [];
    list.push(r);
    planRowsByOrderNum.set(k, list);
  }

  // Index POD records by `${planDate}::${orderGroupKey}` and `${planDate}::${orderNumber}`
  const podByKey = new Map<string, OnlineDeliveryPodRecord>();
  for (const pod of podRecords) {
    const d = normalizeIsoDate(pod.planDate);
    if (!isDateInRange(d, startDate, endDate)) continue;
    if (pod.orderGroupKey) podByKey.set(`${d}::${pod.orderGroupKey}`, pod);
    if (pod.orderNumber) podByKey.set(`${d}::${String(pod.orderNumber).trim().toUpperCase()}`, pod);
  }

  // Track orderNumbers already ingested on each date to prevent double-counting with standalone PODs
  const ingestedDateOrders = new Set<string>();

  // Aggregate driver buckets by `${tripDate}::${canonicalDriverTok}`
  const buckets = new Map<string, DayDriverBucket>();
  const getOrCreateBucket = (
    tripDate: string,
    rawDriverName: string,
    rawPlate?: string
  ): DayDriverBucket | null => {
    const matched = matchPersonToOption(rawDriverName, drivers, rawPlate);
    const canonicalName = matched?.name || String(rawDriverName || '').trim();
    const canonicalTok = normalizeMatchToken(canonicalName);
    if (!canonicalTok) return null;
    if (partnerOnlyTokens.has(canonicalTok)) return null;

    const key = `${tripDate}::${canonicalTok}`;
    let b = buckets.get(key);
    if (!b) {
      b = {
        tripDate,
        driverName: canonicalName,
        regularPlate: matched?.regularPlate || String(rawPlate || '').trim(),
        jobCategories: new Set(),
        onlineOrders: new Map(),
        salesOrders: new Map(),
      };
      buckets.set(key, b);
    } else if (!b.regularPlate && rawPlate) {
      b.regularPlate = rawPlate.trim();
    }
    return b;
  };

  // 1) Ingest Online & Sales Delivery Plan Rows (using enrichOnlineOrderRow for true SKU pack counts)
  for (const rawRow of planRows) {
    if (!isSavedTruckPlanRow(rawRow)) continue;
    const tripDate = normalizeIsoDate(rawRow.planDate);
    if (!isDateInRange(tripDate, startDate, endDate)) continue;
    if (!rawRow.assignedDriver) continue;

    const isSales = isSalesPlanRow(rawRow);
    if (jobFilter === 'online' && isSales) continue;
    if (jobFilter === 'sales' && !isSales) continue;

    const bucket = getOrCreateBucket(tripDate, rawRow.assignedDriver);
    if (!bucket) continue;
    bucket.jobCategories.add(isSales ? 'sales' : 'online');

    // Enrich row with SKU pack multiplier (e.g. online x10 bundles vs sales 1:1 packs)
    const row = enrichOnlineOrderRow(rawRow, skuRules);

    const groupKey =
      row.orderGroupKey ||
      buildOrderGroupKey(row.orderNumber, row.recipientName, row.postalCode || row.rawPostalCode);
    const orderNumUpper = String(row.orderNumber || '').trim().toUpperCase();
    if (orderNumUpper) {
      ingestedDateOrders.add(`${tripDate}::${orderNumUpper}`);
    }
    const pod =
      podByKey.get(`${tripDate}::${groupKey}`) ||
      (orderNumUpper ? podByKey.get(`${tripDate}::${orderNumUpper}`) : undefined);

    const packs = row.isNonWater
      ? 0
      : Math.max(0, Number(row.totalPacks ?? 0) || 0);

    // Match DriverDeliverySummaryView.getEffectiveStatus exactly
    const completed =
      pod?.status === 'completed' ||
      (!pod && row.deliveryStatus === 'completed');

    if (isSales) {
      const roundParsed = parseSalesSlotTripId(row.assignedRoute);
      const roundTag = roundParsed.roundName || 'รอบที่ 1';
      const existing = bucket.salesOrders.get(groupKey);
      if (existing) {
        existing.packs += packs;
        existing.completed = existing.completed || completed;
      } else {
        bucket.salesOrders.set(groupKey, {
          packs,
          completed,
          storeName: String(row.recipientName || '').trim() || 'ลูกค้างานเซลล์',
          roundTag,
        });
      }
    } else {
      const district = extractDistrictLabel(row.city, row.assignedRoute, row.address);
      const existing = bucket.onlineOrders.get(groupKey);
      if (existing) {
        existing.packs += packs;
        existing.completed = existing.completed || completed;
        if (!existing.district && district) existing.district = district;
      } else {
        bucket.onlineOrders.set(groupKey, {
          packs,
          completed,
          district,
          routeLabel: String(row.assignedRoute || '').trim(),
          roundTag: 'online_1',
        });
      }
    }
  }

  // 2) Ingest POD records not present in planRows on tripDate (matching DriverDeliverySummaryView deferred parity)
  for (const pod of podRecords) {
    const tripDate = normalizeIsoDate(pod.planDate);
    if (!isDateInRange(tripDate, startDate, endDate)) continue;
    if (!pod.driverName) continue;

    const orderNumUpper = String(pod.orderNumber || '').trim().toUpperCase();
    if (orderNumUpper && ingestedDateOrders.has(`${tripDate}::${orderNumUpper}`)) {
      continue;
    }

    // Cross-check deferred PODs against live planRows so deleted/reassigned/unstaged orders never ghost-count
    if (planRows.length > 0 && orderNumUpper) {
      const matchedPlan = planRowsByOrderNum.get(orderNumUpper);
      if (pod.status === 'deferred') {
        if (!matchedPlan || matchedPlan.length === 0) continue;
        const stillOnSameDate = matchedPlan.some((r) => normalizeIsoDate(r.planDate) === tripDate);
        if (stillOnSameDate) continue;
        const movedToFutureDate = matchedPlan.some((r) => {
          const pd = normalizeIsoDate(r.planDate);
          return pd !== '' && pd > tripDate;
        });
        if (!movedToFutureDate) continue;
      } else if (matchedPlan && matchedPlan.some((r) => normalizeIsoDate(r.planDate) === tripDate)) {
        // Order exists on this date in planRows (e.g., filtered out by jobFilter or reassigned) -> do not duplicate
        continue;
      }
    }

    const plat = String(pod.platform || '').trim();
    const isSales =
      plat === SALES_PREORDER_PLATFORM ||
      plat === SALES_MOTOCYCLE_PLATFORM ||
      parseSalesSlotTripId(pod.assignedRoute).roundName !== null;

    if (jobFilter === 'online' && isSales) continue;
    if (jobFilter === 'sales' && !isSales) continue;

    const bucket = getOrCreateBucket(tripDate, pod.driverName, pod.vehiclePlate);
    if (!bucket) continue;
    bucket.jobCategories.add(isSales ? 'sales' : 'online');

    const groupKey =
      pod.orderGroupKey ||
      buildOrderGroupKey(pod.orderNumber, pod.recipientName, pod.postalCode || '');
    const packs = Math.max(
      0,
      Number(pod.totalPacks || 0) ||
        (Number(pod.qty350ml || 0) + Number(pod.qty600ml || 0) + Number(pod.qty1500ml || 0))
    );
    const completed = pod.status === 'completed';

    if (isSales) {
      if (!bucket.salesOrders.has(groupKey)) {
        const roundParsed = parseSalesSlotTripId(pod.assignedRoute);
        bucket.salesOrders.set(groupKey, {
          packs,
          completed,
          storeName: String(pod.recipientName || '').trim() || 'ลูกค้างานเซลล์',
          roundTag: roundParsed.roundName || 'รอบที่ 1',
        });
      }
    } else {
      if (!bucket.onlineOrders.has(groupKey)) {
        bucket.onlineOrders.set(groupKey, {
          packs,
          completed,
          district: extractDistrictLabel(pod.district, pod.assignedRoute, pod.address),
          routeLabel: String(pod.assignedRoute || '').trim(),
          roundTag: 'online_1',
        });
      }
    }
  }

  // 3) Ingest direct Sales Orders (if jobFilter includes sales)
  if (jobFilter === 'all' || jobFilter === 'sales') {
    for (const ord of orders) {
      if (ord.status === 'cancelled') continue;
      if (!ord.deliveryDriverName) continue;
      const tripDate = normalizeIsoDate(
        ord.deliveryPlanDate || ord.deliveredAt || ord.requestedDeliveryDate
      );
      if (!isDateInRange(tripDate, startDate, endDate)) continue;

      const bucket = getOrCreateBucket(tripDate, ord.deliveryDriverName, ord.deliveryVehicle);
      if (!bucket) continue;

      const ordKey = String(ord.orderNumber || ord.billNumber || ord.id).trim().toUpperCase();
      // Skip if already present in salesOrders
      let alreadyPresent = false;
      for (const existingKey of bucket.salesOrders.keys()) {
        if (existingKey.toUpperCase().includes(ordKey)) {
          alreadyPresent = true;
          break;
        }
      }
      if (alreadyPresent) continue;

      const packs = (ord.items || []).reduce(
        (sum, it) => sum + Math.max(0, Number(it.quantity || 0)),
        0
      );
      const completed = ord.status === 'completed';
      bucket.jobCategories.add('sales');
      bucket.salesOrders.set(`ORD::${ordKey}`, {
        packs,
        completed,
        storeName: String(ord.customerName || '').trim() || 'ร้านค้างานเซลล์',
        roundTag: 'รอบที่ 1',
      });
    }
  }

  // 4) Attach Driver Daily Expense Logs (mileage, toll, parking, allowance, helper, plate)
  for (const log of expenseLogs) {
    const tripDate = normalizeIsoDate(log.logDate);
    if (!isDateInRange(tripDate, startDate, endDate)) continue;
    if (!log.driverName) continue;

    // Infer whether expense log looks like sales or online (preferring explicit deliveryRow.jobType)
    const routesSummaryLower = String(log.assignedRoutesSummary || '').toLowerCase();
    const hasExplicitPreOrderRows = (log.deliveryRows || []).some(
      (r) => isNonEmptyExpenseDeliveryRow(r) && r.jobType === 'sales_preorder'
    );
    const hasExplicitOnlineRows = (log.deliveryRows || []).some(
      (r) => isNonEmptyExpenseDeliveryRow(r) && r.jobType === 'online'
    );
    const looksOnline =
      hasExplicitOnlineRows ||
      routesSummaryLower.includes('ออนไลน์') ||
      routesSummaryLower.includes('online') ||
      routesSummaryLower.includes('เขต');
    const looksSales =
      hasExplicitPreOrderRows ||
      routesSummaryLower.includes('เซลล์') ||
      routesSummaryLower.includes('ร้าน') ||
      routesSummaryLower.includes('pre-order') ||
      routesSummaryLower.includes('preorder') ||
      routesSummaryLower.includes('sales');

    const matched = matchPersonToOption(log.driverName, drivers, log.vehiclePlate);
    const canonicalName = matched?.name || log.driverName.trim();
    const canonicalTok = normalizeMatchToken(canonicalName);
    const existingKey = `${tripDate}::${canonicalTok}`;
    const existingBucket = buckets.get(existingKey);

    if (existingBucket) {
      existingBucket.expenseLog = log;
      if (log.vehiclePlate) existingBucket.regularPlate = log.vehiclePlate.trim();
      if (hasExplicitPreOrderRows) existingBucket.jobCategories.add('sales');
      if (hasExplicitOnlineRows) existingBucket.jobCategories.add('online');
      continue;
    }

    // If no delivery plan matched on this date, still include expense log if jobFilter allows
    if (jobFilter === 'online' && looksSales && !looksOnline) continue;
    if (jobFilter === 'sales' && looksOnline && !looksSales) continue;

    const bucket = getOrCreateBucket(tripDate, log.driverName, log.vehiclePlate);
    if (!bucket) continue;
    bucket.expenseLog = log;
    if (looksSales) bucket.jobCategories.add('sales');
    if (looksOnline || !looksSales) bucket.jobCategories.add('online');
  }

  // Index overrides by overrideId
  const overrideById = new Map<string, CompanyTripDayOverride>();
  for (const ov of overrides) {
    if (!isDateInRange(ov.tripDate, startDate, endDate)) continue;
    overrideById.set(ov.overrideId, ov);
  }

  const selectedTok = normalizeMatchToken(selectedPersonName);

  // Build candidate items depending on personMode
  interface CandidateEntry {
    tripDate: string;
    travelerName: string;
    travelerRole: CompanyTripPersonRole;
    driverName: string;
    bucket?: DayDriverBucket;
    override?: CompanyTripDayOverride;
  }

  const candidates = new Map<string, CandidateEntry>();

  if (personMode === 'helper') {
    // Helper mode: find all buckets where this helper (or any helper) accompanied the driver
    for (const bucket of buckets.values()) {
      const logHelperRaw = String(bucket.expenseLog?.helperName || '').trim();
      // Also check if a driver override explicitly set helperNameOverride
      const driverOvId = buildCompanyTripOverrideId(bucket.tripDate, 'driver', bucket.driverName);
      const driverOv = overrideById.get(driverOvId);
      const effectiveHelperRaw =
        driverOv?.helperNameOverride !== undefined && driverOv?.helperNameOverride !== null
          ? String(driverOv.helperNameOverride).trim()
          : logHelperRaw;

      if (!effectiveHelperRaw) continue;
      const helperParts = effectiveHelperRaw
        .split(/[,/]/)
        .map((p) => p.trim())
        .filter(Boolean);

      for (const hName of helperParts) {
        const hTok = normalizeMatchToken(hName);
        if (!hTok) continue;
        if (selectedTok && hTok !== selectedTok && !hTok.includes(selectedTok) && !selectedTok.includes(hTok)) {
          continue;
        }
        const matchedHelper = matchPersonToOption(hName, helpers);
        const canonicalHelper = matchedHelper?.name || hName;
        const ovId = buildCompanyTripOverrideId(bucket.tripDate, 'helper', canonicalHelper);
        candidates.set(ovId, {
          tripDate: bucket.tripDate,
          travelerName: canonicalHelper,
          travelerRole: 'helper',
          driverName: bucket.driverName,
          bucket,
          override: overrideById.get(ovId),
        });
      }
    }

    // Add standalone helper overrides (e.g., day-off entries)
    for (const ov of overrideById.values()) {
      if (ov.personRole !== 'helper') continue;
      const hTok = normalizeMatchToken(ov.personName);
      if (selectedTok && hTok !== selectedTok && !hTok.includes(selectedTok) && !selectedTok.includes(hTok)) {
        continue;
      }
      if (!candidates.has(ov.overrideId)) {
        candidates.set(ov.overrideId, {
          tripDate: ov.tripDate,
          travelerName: ov.personName,
          travelerRole: 'helper',
          driverName: '',
          override: ov,
        });
      }
    }
  } else {
    // Driver mode (single selected driver OR all_drivers)
    for (const bucket of buckets.values()) {
      const dTok = normalizeMatchToken(bucket.driverName);
      if (
        personMode === 'driver' &&
        selectedTok &&
        dTok !== selectedTok &&
        !dTok.includes(selectedTok) &&
        !selectedTok.includes(dTok)
      ) {
        continue;
      }
      const ovId = buildCompanyTripOverrideId(bucket.tripDate, 'driver', bucket.driverName);
      candidates.set(ovId, {
        tripDate: bucket.tripDate,
        travelerName: bucket.driverName,
        travelerRole: 'driver',
        driverName: bucket.driverName,
        bucket,
        override: overrideById.get(ovId),
      });
    }

    // Add standalone driver overrides (such as Day-Off / Leave rows on dates without trips)
    for (const ov of overrideById.values()) {
      if (ov.personRole !== 'driver') continue;
      const dTok = normalizeMatchToken(ov.personName);
      if (
        personMode === 'driver' &&
        selectedTok &&
        dTok !== selectedTok &&
        !dTok.includes(selectedTok) &&
        !selectedTok.includes(dTok)
      ) {
        continue;
      }
      if (!candidates.has(ov.overrideId)) {
        candidates.set(ov.overrideId, {
          tripDate: ov.tripDate,
          travelerName: ov.personName,
          travelerRole: 'driver',
          driverName: ov.personName,
          override: ov,
        });
      }
    }
  }

  // Sort chronologically by tripDate asc, then travelerName asc
  const sortedCandidates = Array.from(candidates.entries()).sort(([, a], [, b]) => {
    const dc = a.tripDate.localeCompare(b.tripDate);
    if (dc !== 0) return dc;
    return a.travelerName.localeCompare(b.travelerName, 'th');
  });

  // Compute all 28 columns for every candidate row
  const calculatedRows: CompanyTripCalculatedRow[] = sortedCandidates.map(
    ([rowKey, item], idx) => {
      const { tripDate, travelerName, travelerRole, driverName, bucket, override } = item;
      const exp = bucket?.expenseLog;
      const isDayOff = Boolean(override?.isDayOff);
      const dayOffReason = String(override?.dayOffReason || '').trim();
      const matchedOpt = matchPersonToOption(driverName || travelerName, drivers);
      const fuelInfo = resolveFuelPriceForDate(tripDate, fuelPrices, config.fallbackFuelPrice);

      const defaultPlate =
        String(override?.manualVehiclePlate || '').trim() ||
        String(exp?.vehiclePlate || '').trim() ||
        String(bucket?.regularPlate || '').trim() ||
        matchedOpt?.regularPlate ||
        '';

      // Build Location string (Col 6)
      let autoLocation = '';
      if (bucket) {
        const parts: string[] = [];
        if (bucket.onlineOrders.size > 0) {
          const districts = Array.from(
            new Set(
              Array.from(bucket.onlineOrders.values())
                .map((o) => o.district)
                .filter(Boolean)
            )
          );
          if (districts.length > 0) {
            parts.push(`ส่งน้ำออนไลน์ ${districts.join(',')}`);
          } else {
            parts.push('ส่งน้ำออนไลน์');
          }
        }
        if (bucket.salesOrders.size > 0) {
          const stores = Array.from(
            new Set(
              Array.from(bucket.salesOrders.values())
                .map((o) => o.storeName)
                .filter(Boolean)
            )
          );
          if (stores.length > 0) {
            const preview =
              stores.length <= 4
                ? stores.join(', ')
                : `${stores.slice(0, 4).join(', ')} (+${stores.length - 4} ร้าน)`;
            parts.push(bucket.onlineOrders.size > 0 ? `งานเซลล์: ${preview}` : preview);
          } else {
            parts.push('จัดส่งงานเซลล์');
          }
        }
        if (parts.length === 0 && exp) {
          const routeLines = (exp.deliveryRows || [])
            .map((r) => String(r.customerRoute || '').trim())
            .filter(Boolean);
          autoLocation =
            String(exp.assignedRoutesSummary || '').trim() ||
            Array.from(new Set(routeLines)).join(', ');
        } else {
          autoLocation = parts.join(' | ');
        }
      }
      const location =
        override?.manualLocation !== undefined &&
        override?.manualLocation !== null &&
        override.manualLocation.trim() !== ''
          ? override.manualLocation.trim()
          : autoLocation;

      // If Day Off -> black-highlighted row with blank/zero metrics
      if (isDayOff) {
        return {
          rowKey,
          rowIndex: idx + 1,
          tripDate,
          travelerName,
          travelerRole,
          rounds: 0,
          vehiclePlate: defaultPlate,
          location: location || '',
          note: dayOffReason || String(override?.note || '').trim() || 'วันหยุด',
          isDayOff: true,
          dayOffReason: dayOffReason || String(override?.note || '').trim() || 'วันหยุด',
          stopCount: 0,
          startMileage: null,
          endMileage: null,
          distanceKm: 0,
          fuelPriceUsed: fuelInfo.price,
          fuelPriceIsFallback: fuelInfo.isFallback,
          fuelCost: 0,
          tollFee: 0,
          parkingFee: 0,
          driverWage: 0,
          helperWage: 0,
          vehicleCost: 0,
          subtotalVehicleCost: 0,
          acceptedPacks: 0,
          deliveredPacks: 0,
          deliveryPercent: 0,
          multiplier: null,
          allowanceFee: 0,
          preOrderTrips: 0,
          preOrderAllowanceFee: 0,
          incentiveAmount: 0,
          closing100Bonus: 0,
          subtotalReward: 0,
          grandTotalExpense: 0,
          avgCostPerPack: 0,
          hasHelper: false,
          helperName: '',
          driverName: driverName || travelerName,
          jobCategories: bucket ? Array.from(bucket.jobCategories) : [],
          hasOverride: true,
          override,
        };
      }

      // Compute Stops (Col 8), Rounds (Col 4), Accepted & Delivered Packs (Col 19 & 20)
      let autoStops = 0;
      let autoAcceptedPacks = 0;
      let autoDeliveredPacks = 0;
      let onlineAcceptedPacks = 0;
      let onlineDeliveredPacks = 0;
      let salesOrderCount = 0;
      const roundSet = new Set<string>();

      if (bucket) {
        for (const o of bucket.onlineOrders.values()) {
          autoStops += 1;
          autoAcceptedPacks += o.packs;
          onlineAcceptedPacks += o.packs;
          if (o.completed) {
            autoDeliveredPacks += o.packs;
            onlineDeliveredPacks += o.packs;
          }
          roundSet.add(o.roundTag);
        }
        for (const o of bucket.salesOrders.values()) {
          autoStops += 1;
          salesOrderCount += 1;
          autoAcceptedPacks += o.packs;
          if (o.completed) autoDeliveredPacks += o.packs;
          roundSet.add(o.roundTag);
        }

        // Fallback to expense log delivery rows if plan/pod had 0 orders
        if (autoStops === 0 && exp) {
          const validRows = (exp.deliveryRows || []).filter((r) => isNonEmptyExpenseDeliveryRow(r));
          autoStops = validRows.length;
          const totalLogPacks =
            Math.max(0, Number(exp.total350ml || 0)) +
            Math.max(0, Number(exp.total600ml || 0)) +
            Math.max(0, Number(exp.total1500ml || 0));
          autoAcceptedPacks = totalLogPacks;
          autoDeliveredPacks = totalLogPacks;

          // Also sum online-only rows from expense log if present
          const onlineRowsPacks = validRows
            .filter(
              (r) =>
                r.jobType === 'online' ||
                (r.jobType === undefined &&
                  !routeLooksPreOrderSales(r.customerRoute) &&
                  !(bucket.jobCategories.has('sales') && !bucket.jobCategories.has('online')))
            )
            .reduce(
              (sum, r) =>
                sum +
                Math.max(0, Number(r.qty350ml || 0)) +
                Math.max(0, Number(r.qty600ml || 0)) +
                Math.max(0, Number(r.qty1500ml || 0)),
              0
            );
          onlineAcceptedPacks = onlineRowsPacks;
          onlineDeliveredPacks = onlineRowsPacks;

          if (validRows.length > 0 || totalLogPacks > 0 || (exp.totalDistanceKm || 0) > 0) {
            roundSet.add('round_1');
          }
        }
      }

      // Detect Pre-Order trips strictly from driver expense log delivery rows (unless manually overridden)
      const hasOnlineInLog = Boolean(
        exp?.deliveryRows?.some(
          (r) =>
            isNonEmptyExpenseDeliveryRow(r) &&
            (r.jobType === 'online' ||
              (r.jobType === undefined && !routeLooksPreOrderSales(r.customerRoute)))
        )
      );
      const hasOnlineJobs = (bucket?.onlineOrders.size ?? 0) > 0 || (onlineDeliveredPacks > 0 && hasOnlineInLog);
      const dayHasOnlySales =
        jobFilter === 'sales' ||
        (!hasOnlineJobs &&
          (salesOrderCount > 0 ||
            Boolean(bucket?.jobCategories.has('sales') && !bucket?.jobCategories.has('online'))));

      const autoPreOrderTrips =
        jobFilter === 'online' ? 0 : countPreOrderTripsFromExpenseLog(exp, dayHasOnlySales);
      const preOrderTrips =
        jobFilter === 'online'
          ? 0
          : override?.manualPreOrderTrips !== undefined && override?.manualPreOrderTrips !== null
            ? Math.max(0, Math.round(override.manualPreOrderTrips))
            : autoPreOrderTrips;

      const rounds =
        override?.manualRounds !== undefined && override?.manualRounds !== null
          ? Math.max(0, Math.round(override.manualRounds))
          : preOrderTrips > 0 && !hasOnlineJobs
            ? preOrderTrips
            : Math.max(1, roundSet.size || 1, preOrderTrips);

      const stopCount =
        override?.manualStopCount !== undefined && override?.manualStopCount !== null
          ? Math.max(0, Math.round(override.manualStopCount))
          : autoStops;

      const acceptedPacks =
        override?.manualAcceptedPacks !== undefined && override?.manualAcceptedPacks !== null
          ? Math.max(0, Math.round(override.manualAcceptedPacks))
          : Math.round(autoAcceptedPacks);

      const deliveredPacks =
        override?.manualDeliveredPacks !== undefined && override?.manualDeliveredPacks !== null
          ? Math.max(0, Math.round(override.manualDeliveredPacks))
          : Math.round(autoDeliveredPacks);

      // Mileage & Distance (Col 9, 10, 11)
      const startMileage =
        override?.manualStartMileage !== undefined && override?.manualStartMileage !== null
          ? override.manualStartMileage
          : parseNumericMileage(exp?.startMileage);
      const endMileage =
        override?.manualEndMileage !== undefined && override?.manualEndMileage !== null
          ? override.manualEndMileage
          : parseNumericMileage(exp?.endMileage);

      let distanceKm = 0;
      if (startMileage !== null && endMileage !== null && endMileage >= startMileage) {
        distanceKm = Math.round((endMileage - startMileage) * 100) / 100;
      } else if (exp && Number(exp.totalDistanceKm) > 0) {
        distanceKm = Math.round(Number(exp.totalDistanceKm) * 100) / 100;
      }

      // Col 12: ค่าน้ำมัน = (ราคาน้ำมันวันนั้น / อัตราสิ้นเปลือง) * ระยะทาง
      const fuelCost =
        distanceKm > 0 && config.fuelConsumptionKmPerLiter > 0
          ? round2((fuelInfo.price / config.fuelConsumptionKmPerLiter) * distanceKm)
          : 0;

      // Col 13 & 14: ค่าทางด่วน, ค่าจอดรถ
      const tollFee =
        override?.manualTollFee !== undefined && override?.manualTollFee !== null
          ? round2(Math.max(0, override.manualTollFee))
          : round2(Math.max(0, Number(exp?.tollFee || 0)));
      const parkingFee =
        override?.manualParkingFee !== undefined && override?.manualParkingFee !== null
          ? round2(Math.max(0, override.manualParkingFee))
          : round2(Math.max(0, Number(exp?.parkingFee || 0)));

      // Helper detection
      const rawHelperName =
        override?.helperNameOverride !== undefined && override?.helperNameOverride !== null
          ? String(override.helperNameOverride).trim()
          : travelerRole === 'helper'
            ? travelerName
            : String(exp?.helperName || '').trim();

      const hasHelper =
        override?.hasHelperOverride !== undefined && override?.hasHelperOverride !== null
          ? Boolean(override.hasHelperOverride)
          : travelerRole === 'helper'
            ? true
            : Boolean(
                rawHelperName &&
                  rawHelperName !== '-' &&
                  rawHelperName !== 'ไม่มี' &&
                  rawHelperName !== 'ไม่มีเด็กรถ' &&
                  rawHelperName !== 'ไม่มีเด็กติดรถ'
              );

      // Col 15, 16, 17: ค่าแรงคนขับ, ค่าแรงเด็กรถ, ต้นทุนรถ
      const driverWage = round2(config.driverDailyWage);
      const helperWage = hasHelper ? round2(config.helperDailyWage) : 0;
      const vehicleCost = round2(config.vehicleDailyCost);

      // Col 18: รวม (12..17)
      const subtotalVehicleCost = round2(
        fuelCost + tollFee + parkingFee + driverWage + helperWage + vehicleCost
      );

      // Col 21: % จัดส่ง
      const deliveryPercent =
        acceptedPacks > 0 ? Math.min(100, Math.round((deliveredPacks / acceptedPacks) * 100)) : 0;

      // Pre-Order sales allowance (separate from Online Incentive & Closing 100%)
      const preOrderTiers =
        travelerRole === 'helper'
          ? config.preOrderHelperAllowance
          : config.preOrderDriverAllowance;
      const preOrderAllowanceFee =
        preOrderTrips > 0 ? calculatePreOrderTripAllowance(preOrderTrips, preOrderTiers) : 0;

      // Pure Pre-Order days do NOT receive Online Incentive multiplier or Closing 100% bonus.
      // On mixed days (both Online + Pre-Order), Incentive & Closing 100% apply strictly to Online packs.
      const isPurePreOrderSalesDay =
        jobFilter === 'sales' || (!hasOnlineJobs && (preOrderTrips > 0 || dayHasOnlySales));

      const hasManualPackOverride =
        (override?.manualAcceptedPacks !== undefined && override?.manualAcceptedPacks !== null) ||
        (override?.manualDeliveredPacks !== undefined && override?.manualDeliveredPacks !== null);

      const bonusAcceptedPacks = isPurePreOrderSalesDay
        ? 0
        : hasOnlineJobs && (preOrderTrips > 0 || salesOrderCount > 0) && !hasManualPackOverride
          ? Math.round(onlineAcceptedPacks)
          : acceptedPacks;

      const bonusDeliveredPacks = isPurePreOrderSalesDay
        ? 0
        : hasOnlineJobs && (preOrderTrips > 0 || salesOrderCount > 0) && !hasManualPackOverride
          ? Math.round(onlineDeliveredPacks)
          : deliveredPacks;

      const bonusDeliveryPercent =
        bonusAcceptedPacks > 0
          ? Math.min(100, Math.round((bonusDeliveredPacks / bonusAcceptedPacks) * 100))
          : 0;

      // Col 22: ตัวคูณ (งานออนไลน์เท่านั้น)
      let multiplier: number | null = null;
      if (!isPurePreOrderSalesDay && bonusDeliveredPacks > 0) {
        if (travelerRole === 'helper') {
          if (
            bonusDeliveredPacks >= config.helperMinPacksForIncentive &&
            config.helperMultiplier > 0
          ) {
            multiplier = config.helperMultiplier;
          }
        } else if (hasHelper) {
          if (
            bonusDeliveredPacks >= config.withHelperMinPacksForIncentive &&
            config.withHelperDriverMultiplier > 0
          ) {
            multiplier = config.withHelperDriverMultiplier;
          }
        } else {
          if (
            bonusDeliveredPacks >= config.soloMinPacksForIncentive &&
            config.soloDriverMultiplier > 0
          ) {
            multiplier = config.soloDriverMultiplier;
          }
        }
      }

      // Col 23: เบี้ยเลี้ยง (Manual override > Pre-Order trip cumulative allowance > Expense log allowance)
      const allowanceFee =
        override?.manualAllowanceFee !== undefined && override?.manualAllowanceFee !== null
          ? round2(Math.max(0, override.manualAllowanceFee))
          : preOrderTrips > 0
            ? preOrderAllowanceFee
            : round2(Math.max(0, Number(exp?.allowanceFee || 0)));

      // Col 24: Incentive = ยอดส่งออนไลน์ * ตัวคูณ
      const incentiveAmount = multiplier !== null ? round2(bonusDeliveredPacks * multiplier) : 0;

      // Col 25: ปิด 100% (งานออนไลน์เท่านั้น)
      const closing100Bonus = isPurePreOrderSalesDay
        ? 0
        : lookupClosing100Bonus(bonusDeliveredPacks, bonusDeliveryPercent, config);

      // Col 26: รวม (23..25)
      const subtotalReward = round2(allowanceFee + incentiveAmount + closing100Bonus);

      // Col 27: รวมค่าใช้จ่าย (18 + 26)
      const grandTotalExpense = round2(subtotalVehicleCost + subtotalReward);

      // Col 28: เฉลี่ย/แพค (27 / 20)
      const avgCostPerPack =
        deliveredPacks > 0 ? round2(grandTotalExpense / deliveredPacks) : 0;

      return {
        rowKey,
        rowIndex: idx + 1,
        tripDate,
        travelerName,
        travelerRole,
        rounds,
        vehiclePlate: defaultPlate,
        location,
        note: String(override?.note || '').trim(),
        isDayOff: false,
        dayOffReason: '',
        stopCount,
        startMileage,
        endMileage,
        distanceKm,
        fuelPriceUsed: fuelInfo.price,
        fuelPriceIsFallback: fuelInfo.isFallback,
        fuelCost,
        tollFee,
        parkingFee,
        driverWage,
        helperWage,
        vehicleCost,
        subtotalVehicleCost,
        acceptedPacks,
        deliveredPacks,
        deliveryPercent,
        multiplier,
        allowanceFee,
        preOrderTrips,
        preOrderAllowanceFee,
        incentiveAmount,
        closing100Bonus,
        subtotalReward,
        grandTotalExpense,
        avgCostPerPack,
        hasHelper,
        helperName: rawHelperName,
        driverName: driverName || travelerName,
        jobCategories: bucket ? Array.from(bucket.jobCategories) : [],
        hasOverride: Boolean(override),
        override,
      };
    }
  );

  // Totals & Averages (excluding day-off rows from averages)
  const activeRows = calculatedRows.filter((r) => !r.isDayOff);
  const dayOffRows = calculatedRows.filter((r) => r.isDayOff);

  const sumBy = (arr: CompanyTripCalculatedRow[], fn: (r: CompanyTripCalculatedRow) => number) =>
    round2(arr.reduce((acc, r) => acc + fn(r), 0));

  const avgPositive = (
    arr: CompanyTripCalculatedRow[],
    fn: (r: CompanyTripCalculatedRow) => number
  ) => {
    const vals = arr.map(fn).filter((v) => v > 0);
    if (vals.length === 0) return 0;
    return round2(vals.reduce((a, b) => a + b, 0) / vals.length);
  };

  const totals: CompanyTripTotals = {
    activeTripCount: activeRows.length,
    dayOffCount: dayOffRows.length,
    totalRounds: activeRows.reduce((s, r) => s + r.rounds, 0),
    totalStops: activeRows.reduce((s, r) => s + r.stopCount, 0),
    totalDistanceKm: sumBy(activeRows, (r) => r.distanceKm),
    totalFuelCost: sumBy(activeRows, (r) => r.fuelCost),
    totalTollFee: sumBy(activeRows, (r) => r.tollFee),
    totalParkingFee: sumBy(activeRows, (r) => r.parkingFee),
    totalDriverWage: sumBy(activeRows, (r) => r.driverWage),
    totalHelperWage: sumBy(activeRows, (r) => r.helperWage),
    totalVehicleCost: sumBy(activeRows, (r) => r.vehicleCost),
    totalSubtotalVehicleCost: sumBy(activeRows, (r) => r.subtotalVehicleCost),
    totalAcceptedPacks: activeRows.reduce((s, r) => s + r.acceptedPacks, 0),
    totalDeliveredPacks: activeRows.reduce((s, r) => s + r.deliveredPacks, 0),
    totalAllowanceFee: sumBy(activeRows, (r) => r.allowanceFee),
    totalIncentive: sumBy(activeRows, (r) => r.incentiveAmount),
    totalClosing100: sumBy(activeRows, (r) => r.closing100Bonus),
    totalSubtotalReward: sumBy(activeRows, (r) => r.subtotalReward),
    totalGrandExpense: sumBy(activeRows, (r) => r.grandTotalExpense),
  };

  const activeCount = activeRows.length;
  const multVals = activeRows
    .map((r) => r.multiplier)
    .filter((m): m is number => m !== null && m > 0);

  const averages: CompanyTripAverages = {
    avgDistanceKm: activeCount > 0 ? Math.round(totals.totalDistanceKm / activeCount) : 0,
    avgFuelCost: activeCount > 0 ? round2(totals.totalFuelCost / activeCount) : 0,
    avgTollFee: avgPositive(activeRows, (r) => r.tollFee),
    avgParkingFee: avgPositive(activeRows, (r) => r.parkingFee),
    avgDriverWage: activeCount > 0 ? round2(totals.totalDriverWage / activeCount) : 0,
    avgHelperWage: avgPositive(activeRows, (r) => r.helperWage),
    avgVehicleCost: activeCount > 0 ? round2(totals.totalVehicleCost / activeCount) : 0,
    avgSubtotalVehicleCost:
      activeCount > 0 ? round2(totals.totalSubtotalVehicleCost / activeCount) : 0,
    avgAcceptedPacks: activeCount > 0 ? Math.round(totals.totalAcceptedPacks / activeCount) : 0,
    avgDeliveredPacks: activeCount > 0 ? Math.round(totals.totalDeliveredPacks / activeCount) : 0,
    avgDeliveryPercent:
      totals.totalAcceptedPacks > 0
        ? Math.round((totals.totalDeliveredPacks / totals.totalAcceptedPacks) * 100)
        : 0,
    avgMultiplier:
      multVals.length > 0
        ? round2(multVals.reduce((a, b) => a + b, 0) / multVals.length)
        : null,
    avgAllowanceFee: avgPositive(activeRows, (r) => r.allowanceFee),
    avgIncentive: avgPositive(activeRows, (r) => r.incentiveAmount),
    avgClosing100: avgPositive(activeRows, (r) => r.closing100Bonus),
    avgSubtotalReward: avgPositive(activeRows, (r) => r.subtotalReward),
    avgGrandExpense: activeCount > 0 ? round2(totals.totalGrandExpense / activeCount) : 0,
    avgCostPerPack: avgPositive(activeRows, (r) => r.avgCostPerPack),
  };

  // จำนวนวันทำงาน นับจากวันที่มีประวัติการวิ่งงานจริงบนตาราง (ไม่รวมแถววันหยุด)
  const defaultWorkingDays = new Set(activeRows.map((r) => r.tripDate)).size;

  return {
    rows: calculatedRows,
    totals,
    averages,
    summary: {
      defaultWorkingDays,
      totalTrips: activeCount,
      avgRoundsPerTrip: activeCount > 0 ? round2(totals.totalRounds / activeCount) : 0,
      totalRewardPayable: totals.totalSubtotalReward,
      dayOffNotes: dayOffRows.map((r) => ({
        date: r.tripDate,
        personName: r.travelerName,
        reason: r.dayOffReason || r.note || 'วันหยุด',
      })),
    },
  };
}
