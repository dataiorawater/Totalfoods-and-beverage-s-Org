import type {
  Customer,
  CustomerLogisticsMeta,
  DailyFuelPriceRecord,
  PartnerTripEntryOverride,
  PartnerTripFeeConfig,
  PartnerTripIncentiveStep,
  PartnerTripMonthlyMeta,
  PartnerTripPackRateTier,
} from '../types';
import { getSupabaseClient, isSupabaseConfigured } from './supabaseClient';
import {
  fetchTodayPttFuelPrice,
  loadLocalDailyFuelPrices,
  saveLocalDailyFuelPrices,
  upsertDailyFuelPriceRecord,
  deleteDailyFuelPriceRecord,
} from './companyTripFeeService';
import { normalizeMatchToken } from '../utils/commonHelpers';

export {
  fetchTodayPttFuelPrice,
  upsertDailyFuelPriceRecord,
  deleteDailyFuelPriceRecord,
};

const LS_PARTNER_CONFIG_KEY = 'iora_partner_trip_fee_config_v1';
const LS_PARTNER_OVERRIDES_KEY = 'iora_partner_trip_entry_overrides_v1';
const LS_PARTNER_MONTHLY_META_KEY = 'iora_partner_trip_monthly_meta_v1';
const LS_CUSTOMER_LOGISTICS_KEY = 'iora_customer_logistics_meta_v1';

// Reuse already-provisioned `public.company_trip_fee_config` table (config_key primary key, config_json jsonb)
// so partner trip fees & customer logistics sync across devices with zero manual SQL migration required.
const SB_KEY_PARTNER_CONFIG = 'partner_trip_fee_default';
const SB_KEY_PARTNER_OVERRIDES = 'partner_trip_entry_overrides_v1';
const SB_KEY_PARTNER_MONTHLY_META = 'partner_trip_monthly_meta_v1';
const SB_KEY_CUSTOMER_LOGISTICS = 'customer_logistics_directory_v1';

export const DEFAULT_PARTNER_PACK_RATE_TIERS: PartnerTripPackRateTier[] = [
  { id: 'pack_450', packThreshold: 450, feeAmount: 675, label: 'เรท 450 แพ็ค' },
  { id: 'pack_500', packThreshold: 500, feeAmount: 760, label: 'เรท 500 แพ็ค' },
  { id: 'pack_550', packThreshold: 550, feeAmount: 850, label: 'เรท 550 แพ็ค' },
];

export const DEFAULT_PARTNER_INCENTIVE_STEPS: PartnerTripIncentiveStep[] = [
  {
    stepNumber: 1,
    minMonthlyTrips: 52,
    bonusAmount: 1000,
    requireZeroAbsence: true,
    description: 'เบี้ยขยันไม่ขาดไม่ลา และวิ่งได้ 52 เที่ยวขึ้นไป',
  },
  {
    stepNumber: 2,
    minMonthlyTrips: 78,
    bonusAmount: 1000,
    requireZeroAbsence: false,
    description: 'ทำรอบได้ 78 เที่ยวขึ้นไป',
  },
  {
    stepNumber: 3,
    minMonthlyTrips: 91,
    bonusAmount: 1000,
    requireZeroAbsence: false,
    description: 'ทำรอบได้ 91 เที่ยวขึ้นไป',
  },
  {
    stepNumber: 4,
    minMonthlyTrips: 104,
    bonusAmount: 1000,
    requireZeroAbsence: false,
    description: 'ทำรอบได้ 104 เที่ยวขึ้นไป',
  },
];

export const DEFAULT_PARTNER_TRIP_FEE_CONFIG: PartnerTripFeeConfig = {
  packRateTiers: DEFAULT_PARTNER_PACK_RATE_TIERS,
  dishSoapRatePerCarton: 8,
  fuelConsumptionKmPerLiter: 10,
  miscCostPerKm: 1,
  fallbackFuelPrice: 36.69,
  weight350mlKg: 4.2,
  weight600mlKg: 7.2,
  weight1500mlKg: 9.0,
  weightDishSoapKg: 0,
  incentiveSteps: DEFAULT_PARTNER_INCENTIVE_STEPS,
};

export function sanitizePartnerTripFeeConfig(
  raw: Partial<PartnerTripFeeConfig> | null | undefined
): PartnerTripFeeConfig {
  const src = raw || {};
  const clampNonNeg = (v: unknown, fallback: number) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : fallback;
  };
  const clampPositive = (v: unknown, fallback: number) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : fallback;
  };

  const rawTiers = Array.isArray(src.packRateTiers) && src.packRateTiers.length > 0
    ? src.packRateTiers
    : DEFAULT_PARTNER_PACK_RATE_TIERS;
  const packRateTiers: PartnerTripPackRateTier[] = rawTiers
    .filter((t) => t && typeof t === 'object')
    .map((t, idx) => ({
      id: typeof t.id === 'string' && t.id.trim() ? t.id.trim() : `pack_tier_${idx + 1}`,
      packThreshold: Math.max(1, Math.round(Number(t.packThreshold) || 450)),
      feeAmount: clampNonNeg(t.feeAmount, 675),
      label: typeof t.label === 'string' ? t.label.trim().slice(0, 80) : `เรท ${Math.round(Number(t.packThreshold) || 450)} แพ็ค`,
    }))
    .sort((a, b) => a.packThreshold - b.packThreshold);

  const rawSteps = Array.isArray(src.incentiveSteps) && src.incentiveSteps.length > 0
    ? src.incentiveSteps
    : DEFAULT_PARTNER_INCENTIVE_STEPS;
  const incentiveSteps: PartnerTripIncentiveStep[] = rawSteps
    .filter((s) => s && typeof s === 'object')
    .map((s, idx) => {
      const stepNum = Math.max(1, Math.round(Number(s.stepNumber) || idx + 1));
      const minTrips = Math.max(1, Math.round(Number(s.minMonthlyTrips) || 52));
      const bonus = clampNonNeg(s.bonusAmount, 1000);
      const reqZero = Boolean(s.requireZeroAbsence);
      return {
        stepNumber: stepNum,
        minMonthlyTrips: minTrips,
        bonusAmount: bonus,
        requireZeroAbsence: reqZero,
        description:
          typeof s.description === 'string' && s.description.trim()
            ? s.description.trim().slice(0, 160)
            : reqZero
              ? `เบี้ยขยันไม่ขาดไม่ลา และวิ่งได้ ${minTrips} เที่ยวขึ้นไป`
              : `ทำรอบได้ ${minTrips} เที่ยวขึ้นไป`,
      };
    })
    .sort((a, b) => a.stepNumber - b.stepNumber);

  return {
    packRateTiers: packRateTiers.length > 0 ? packRateTiers : DEFAULT_PARTNER_PACK_RATE_TIERS,
    dishSoapRatePerCarton: clampNonNeg(
      src.dishSoapRatePerCarton,
      DEFAULT_PARTNER_TRIP_FEE_CONFIG.dishSoapRatePerCarton
    ),
    fuelConsumptionKmPerLiter: clampPositive(
      src.fuelConsumptionKmPerLiter,
      DEFAULT_PARTNER_TRIP_FEE_CONFIG.fuelConsumptionKmPerLiter
    ),
    miscCostPerKm: clampNonNeg(src.miscCostPerKm, DEFAULT_PARTNER_TRIP_FEE_CONFIG.miscCostPerKm),
    fallbackFuelPrice: clampPositive(
      src.fallbackFuelPrice,
      DEFAULT_PARTNER_TRIP_FEE_CONFIG.fallbackFuelPrice
    ),
    weight350mlKg: clampNonNeg(src.weight350mlKg, DEFAULT_PARTNER_TRIP_FEE_CONFIG.weight350mlKg),
    weight600mlKg: clampNonNeg(src.weight600mlKg, DEFAULT_PARTNER_TRIP_FEE_CONFIG.weight600mlKg),
    weight1500mlKg: clampNonNeg(src.weight1500mlKg, DEFAULT_PARTNER_TRIP_FEE_CONFIG.weight1500mlKg),
    weightDishSoapKg: clampNonNeg(
      src.weightDishSoapKg,
      DEFAULT_PARTNER_TRIP_FEE_CONFIG.weightDishSoapKg
    ),
    incentiveSteps: incentiveSteps.length > 0 ? incentiveSteps : DEFAULT_PARTNER_INCENTIVE_STEPS,
    updatedAt: typeof src.updatedAt === 'string' ? src.updatedAt : undefined,
    updatedBy: typeof src.updatedBy === 'string' ? src.updatedBy : undefined,
  };
}

export function buildCustomerLogisticsKey(customerId?: string, customerName?: string): string {
  const cleanId = String(customerId || '').trim();
  if (cleanId) return `id:${cleanId}`;
  const normName = normalizeMatchToken(customerName || '');
  if (normName) return `name:${normName}`;
  return '';
}

export function buildPartnerMonthlyMetaKey(yearMonth: string, driverKey: string): string {
  return `${String(yearMonth || '').trim().slice(0, 7)}__${String(driverKey || '').trim().toLowerCase()}`;
}

// ============================================================================
// LocalStorage Helpers
// ============================================================================

export function loadLocalPartnerTripFeeConfig(): PartnerTripFeeConfig {
  try {
    const raw = localStorage.getItem(LS_PARTNER_CONFIG_KEY);
    if (!raw) return DEFAULT_PARTNER_TRIP_FEE_CONFIG;
    return sanitizePartnerTripFeeConfig(JSON.parse(raw));
  } catch {
    return DEFAULT_PARTNER_TRIP_FEE_CONFIG;
  }
}

export function saveLocalPartnerTripFeeConfig(config: PartnerTripFeeConfig): void {
  try {
    localStorage.setItem(LS_PARTNER_CONFIG_KEY, JSON.stringify(sanitizePartnerTripFeeConfig(config)));
  } catch {
    // ignore quota
  }
}

export function loadLocalPartnerTripOverrides(): PartnerTripEntryOverride[] {
  try {
    const raw = localStorage.getItem(LS_PARTNER_OVERRIDES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((r) => r && typeof r.entryId === 'string' && typeof r.tripDate === 'string');
  } catch {
    return [];
  }
}

export function saveLocalPartnerTripOverrides(records: PartnerTripEntryOverride[]): void {
  try {
    localStorage.setItem(LS_PARTNER_OVERRIDES_KEY, JSON.stringify(records));
  } catch {
    // ignore quota
  }
}

export function loadLocalPartnerMonthlyMeta(): PartnerTripMonthlyMeta[] {
  try {
    const raw = localStorage.getItem(LS_PARTNER_MONTHLY_META_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((r) => r && typeof r.metaKey === 'string');
  } catch {
    return [];
  }
}

export function saveLocalPartnerMonthlyMeta(records: PartnerTripMonthlyMeta[]): void {
  try {
    localStorage.setItem(LS_PARTNER_MONTHLY_META_KEY, JSON.stringify(records));
  } catch {
    // ignore quota
  }
}

export function loadLocalCustomerLogisticsMap(): Record<string, CustomerLogisticsMeta> {
  try {
    const raw = localStorage.getItem(LS_CUSTOMER_LOGISTICS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, CustomerLogisticsMeta>;
  } catch {
    return {};
  }
}

export function saveLocalCustomerLogisticsMap(map: Record<string, CustomerLogisticsMeta>): void {
  try {
    localStorage.setItem(LS_CUSTOMER_LOGISTICS_KEY, JSON.stringify(map));
  } catch {
    // ignore quota
  }
}

/**
 * Enrich a Customer[] array with stored customer logistics metadata (code, locationArea, oneWayDistanceKm).
 */
export function applyCustomerLogisticsMeta(
  customers: Customer[],
  logisticsMap: Record<string, CustomerLogisticsMeta>
): Customer[] {
  if (!logisticsMap || Object.keys(logisticsMap).length === 0) return customers;
  return customers.map((c) => {
    const byId = c.id ? logisticsMap[`id:${String(c.id).trim()}`] : undefined;
    const normName = normalizeMatchToken(c.name || '');
    const byName = normName ? logisticsMap[`name:${normName}`] : undefined;
    const meta = byId || byName;
    if (!meta) return c;
    return {
      ...c,
      customerCode: c.customerCode || meta.customerCode || undefined,
      locationArea: c.locationArea || meta.locationArea || undefined,
      oneWayDistanceKm:
        typeof c.oneWayDistanceKm === 'number' && Number.isFinite(c.oneWayDistanceKm)
          ? c.oneWayDistanceKm
          : typeof meta.oneWayDistanceKm === 'number' && Number.isFinite(meta.oneWayDistanceKm)
            ? meta.oneWayDistanceKm
            : undefined,
    };
  });
}

/**
 * Find CustomerLogisticsMeta for a given customer id or name.
 */
export function lookupCustomerLogisticsMeta(
  logisticsMap: Record<string, CustomerLogisticsMeta>,
  customerId?: string,
  customerName?: string
): CustomerLogisticsMeta | undefined {
  if (!logisticsMap) return undefined;
  const cleanId = String(customerId || '').trim();
  if (cleanId && logisticsMap[`id:${cleanId}`]) return logisticsMap[`id:${cleanId}`];
  const normName = normalizeMatchToken(customerName || '');
  if (normName && logisticsMap[`name:${normName}`]) return logisticsMap[`name:${normName}`];
  return undefined;
}

// ============================================================================
// Supabase Sync Helpers (reuses `company_trip_fee_config` & `daily_fuel_prices`)
// ============================================================================

async function upsertConfigJsonRow(
  configKey: string,
  configJson: unknown,
  updatedBy = ''
): Promise<{ syncedToCloud: boolean; error?: string }> {
  if (!isSupabaseConfigured) return { syncedToCloud: false };
  const supabase = getSupabaseClient();
  if (!supabase) return { syncedToCloud: false };

  try {
    const { error } = await supabase.from('company_trip_fee_config').upsert(
      {
        config_key: configKey,
        config_json: configJson,
        updated_at: new Date().toISOString(),
        updated_by: updatedBy,
      },
      { onConflict: 'config_key' }
    );
    if (error) {
      return { syncedToCloud: false, error: error.message };
    }
    return { syncedToCloud: true };
  } catch (err: any) {
    return { syncedToCloud: false, error: err?.message || 'ไม่สามารถซิงค์ข้อมูลขึ้น Supabase ได้' };
  }
}

export interface PartnerTripPersistenceBundle {
  config: PartnerTripFeeConfig;
  fuelPrices: DailyFuelPriceRecord[];
  overrides: PartnerTripEntryOverride[];
  monthlyMetas: PartnerTripMonthlyMeta[];
  customerLogistics: Record<string, CustomerLogisticsMeta>;
  syncedFromCloud: boolean;
}

export async function loadPartnerTripFeeBundle(): Promise<PartnerTripPersistenceBundle> {
  const localConfig = loadLocalPartnerTripFeeConfig();
  const localFuels = loadLocalDailyFuelPrices();
  const localOverrides = loadLocalPartnerTripOverrides();
  const localMonthlyMetas = loadLocalPartnerMonthlyMeta();
  const localCustomerLogistics = loadLocalCustomerLogisticsMap();

  if (!isSupabaseConfigured) {
    return {
      config: localConfig,
      fuelPrices: localFuels,
      overrides: localOverrides,
      monthlyMetas: localMonthlyMetas,
      customerLogistics: localCustomerLogistics,
      syncedFromCloud: false,
    };
  }

  const supabase = getSupabaseClient();
  if (!supabase) {
    return {
      config: localConfig,
      fuelPrices: localFuels,
      overrides: localOverrides,
      monthlyMetas: localMonthlyMetas,
      customerLogistics: localCustomerLogistics,
      syncedFromCloud: false,
    };
  }

  try {
    const [cfgRowsRes, fuelsRes] = await Promise.all([
      supabase
        .from('company_trip_fee_config')
        .select('config_key, config_json, updated_at, updated_by')
        .in('config_key', [
          SB_KEY_PARTNER_CONFIG,
          SB_KEY_PARTNER_OVERRIDES,
          SB_KEY_PARTNER_MONTHLY_META,
          SB_KEY_CUSTOMER_LOGISTICS,
        ]),
      supabase
        .from('daily_fuel_prices')
        .select('*')
        .order('price_date', { ascending: false })
        .limit(400),
    ]);

    let finalConfig = localConfig;
    let finalOverrides = localOverrides;
    let finalMonthlyMetas = localMonthlyMetas;
    let finalCustomerLogistics = localCustomerLogistics;
    let syncedFromCloud = false;

    if (!cfgRowsRes.error && Array.isArray(cfgRowsRes.data)) {
      syncedFromCloud = true;
      for (const row of cfgRowsRes.data as Array<{
        config_key: string;
        config_json: any;
        updated_at?: string;
        updated_by?: string;
      }>) {
        if (row.config_key === SB_KEY_PARTNER_CONFIG && row.config_json) {
          finalConfig = sanitizePartnerTripFeeConfig({
            ...(row.config_json as Partial<PartnerTripFeeConfig>),
            updatedAt: row.updated_at || undefined,
            updatedBy: row.updated_by || undefined,
          });
          saveLocalPartnerTripFeeConfig(finalConfig);
        } else if (row.config_key === SB_KEY_PARTNER_OVERRIDES && Array.isArray(row.config_json)) {
          // Merge by entryId preferring newer updatedAt
          const byId = new Map<string, PartnerTripEntryOverride>();
          for (const item of localOverrides) {
            byId.set(item.entryId, item);
          }
          for (const item of row.config_json as PartnerTripEntryOverride[]) {
            if (!item?.entryId) continue;
            const prev = byId.get(item.entryId);
            if (!prev || (item.updatedAt || '') >= (prev.updatedAt || '')) {
              byId.set(item.entryId, item);
            }
          }
          finalOverrides = Array.from(byId.values());
          saveLocalPartnerTripOverrides(finalOverrides);
        } else if (row.config_key === SB_KEY_PARTNER_MONTHLY_META && Array.isArray(row.config_json)) {
          const byKey = new Map<string, PartnerTripMonthlyMeta>();
          for (const item of localMonthlyMetas) {
            byKey.set(item.metaKey, item);
          }
          for (const item of row.config_json as PartnerTripMonthlyMeta[]) {
            if (!item?.metaKey) continue;
            const prev = byKey.get(item.metaKey);
            if (!prev || (item.updatedAt || '') >= (prev.updatedAt || '')) {
              byKey.set(item.metaKey, item);
            }
          }
          finalMonthlyMetas = Array.from(byKey.values());
          saveLocalPartnerMonthlyMeta(finalMonthlyMetas);
        } else if (
          row.config_key === SB_KEY_CUSTOMER_LOGISTICS &&
          row.config_json &&
          typeof row.config_json === 'object' &&
          !Array.isArray(row.config_json)
        ) {
          const merged: Record<string, CustomerLogisticsMeta> = { ...localCustomerLogistics };
          for (const [k, v] of Object.entries(row.config_json as Record<string, CustomerLogisticsMeta>)) {
            if (!v) continue;
            const prev = merged[k];
            if (!prev || (v.updatedAt || '') >= (prev.updatedAt || '')) {
              merged[k] = v;
            }
          }
          finalCustomerLogistics = merged;
          saveLocalCustomerLogisticsMap(finalCustomerLogistics);
        }
      }
    }

    let finalFuels = localFuels;
    if (!fuelsRes.error && Array.isArray(fuelsRes.data)) {
      const cloudFuels: DailyFuelPriceRecord[] = fuelsRes.data
        .map((r: any) => ({
          priceDate: String(r.price_date || '').slice(0, 10),
          fuelType: String(r.fuel_type || 'ดีเซล (ปตท.)'),
          pricePerLiter: Number(r.price_per_liter) || 0,
          source: String(r.source || ''),
          isManualOverride: Boolean(r.is_manual_override),
          updatedAt: String(r.updated_at || new Date().toISOString()),
          updatedBy: String(r.updated_by || ''),
        }))
        .filter((f) => f.priceDate && f.pricePerLiter > 0);
      const map = new Map<string, DailyFuelPriceRecord>();
      for (const f of localFuels) map.set(f.priceDate, f);
      for (const f of cloudFuels) map.set(f.priceDate, f);
      finalFuels = Array.from(map.values()).sort((a, b) => b.priceDate.localeCompare(a.priceDate));
      saveLocalDailyFuelPrices(finalFuels);
    }

    return {
      config: finalConfig,
      fuelPrices: finalFuels,
      overrides: finalOverrides,
      monthlyMetas: finalMonthlyMetas,
      customerLogistics: finalCustomerLogistics,
      syncedFromCloud,
    };
  } catch {
    return {
      config: localConfig,
      fuelPrices: localFuels,
      overrides: localOverrides,
      monthlyMetas: localMonthlyMetas,
      customerLogistics: localCustomerLogistics,
      syncedFromCloud: false,
    };
  }
}

export async function loadCustomerLogisticsDirectory(): Promise<Record<string, CustomerLogisticsMeta>> {
  const localMap = loadLocalCustomerLogisticsMap();
  if (!isSupabaseConfigured) return localMap;
  const supabase = getSupabaseClient();
  if (!supabase) return localMap;

  try {
    const { data, error } = await supabase
      .from('company_trip_fee_config')
      .select('config_json')
      .eq('config_key', SB_KEY_CUSTOMER_LOGISTICS)
      .maybeSingle();
    if (error || !data?.config_json || typeof data.config_json !== 'object') return localMap;

    const merged: Record<string, CustomerLogisticsMeta> = { ...localMap };
    for (const [k, v] of Object.entries(data.config_json as Record<string, CustomerLogisticsMeta>)) {
      if (!v) continue;
      const prev = merged[k];
      if (!prev || (v.updatedAt || '') >= (prev.updatedAt || '')) {
        merged[k] = v;
      }
    }
    saveLocalCustomerLogisticsMap(merged);
    return merged;
  } catch {
    return localMap;
  }
}

export async function persistPartnerTripFeeConfig(
  config: PartnerTripFeeConfig,
  updatedBy = ''
): Promise<{ syncedToCloud: boolean; config: PartnerTripFeeConfig; error?: string }> {
  const sanitized: PartnerTripFeeConfig = {
    ...sanitizePartnerTripFeeConfig(config),
    updatedAt: new Date().toISOString(),
    updatedBy,
  };
  saveLocalPartnerTripFeeConfig(sanitized);
  const res = await upsertConfigJsonRow(SB_KEY_PARTNER_CONFIG, sanitized, updatedBy);
  return { ...res, config: sanitized };
}

export async function upsertPartnerTripEntryOverride(
  record: PartnerTripEntryOverride,
  currentList: PartnerTripEntryOverride[],
  updatedBy = ''
): Promise<{ syncedToCloud: boolean; list: PartnerTripEntryOverride[]; error?: string }> {
  const stamped: PartnerTripEntryOverride = {
    ...record,
    updatedAt: new Date().toISOString(),
    updatedBy,
  };
  const next = [
    ...currentList.filter((item) => item.entryId !== stamped.entryId),
    stamped,
  ];
  saveLocalPartnerTripOverrides(next);
  const res = await upsertConfigJsonRow(SB_KEY_PARTNER_OVERRIDES, next, updatedBy);
  return { ...res, list: next };
}

export async function deletePartnerTripEntryOverride(
  entryId: string,
  currentList: PartnerTripEntryOverride[],
  updatedBy = ''
): Promise<{ syncedToCloud: boolean; list: PartnerTripEntryOverride[]; error?: string }> {
  const next = currentList.filter((item) => item.entryId !== entryId);
  saveLocalPartnerTripOverrides(next);
  const res = await upsertConfigJsonRow(SB_KEY_PARTNER_OVERRIDES, next, updatedBy);
  return { ...res, list: next };
}

export async function upsertPartnerMonthlyMeta(
  record: PartnerTripMonthlyMeta,
  currentList: PartnerTripMonthlyMeta[],
  updatedBy = ''
): Promise<{ syncedToCloud: boolean; list: PartnerTripMonthlyMeta[]; error?: string }> {
  const stamped: PartnerTripMonthlyMeta = {
    ...record,
    absenceDays: Math.max(0, Math.round(Number(record.absenceDays) || 0)),
    updatedAt: new Date().toISOString(),
    updatedBy,
  };
  const next = [
    ...currentList.filter((item) => item.metaKey !== stamped.metaKey),
    stamped,
  ];
  saveLocalPartnerMonthlyMeta(next);
  const res = await upsertConfigJsonRow(SB_KEY_PARTNER_MONTHLY_META, next, updatedBy);
  return { ...res, list: next };
}

export async function upsertCustomerLogisticsEntry(
  entry: CustomerLogisticsMeta,
  updatedBy = ''
): Promise<{ syncedToCloud: boolean; map: Record<string, CustomerLogisticsMeta>; error?: string }> {
  const current = loadLocalCustomerLogisticsMap();
  const stamped: CustomerLogisticsMeta = {
    customerId: entry.customerId ? String(entry.customerId).trim() : undefined,
    customerName: String(entry.customerName || '').trim(),
    customerCode: String(entry.customerCode || '').trim(),
    locationArea: String(entry.locationArea || '').trim(),
    oneWayDistanceKm:
      entry.oneWayDistanceKm !== null &&
      entry.oneWayDistanceKm !== undefined &&
      Number.isFinite(Number(entry.oneWayDistanceKm)) &&
      Number(entry.oneWayDistanceKm) >= 0
        ? Math.round(Number(entry.oneWayDistanceKm) * 100) / 100
        : null,
    updatedAt: new Date().toISOString(),
  };

  const next: Record<string, CustomerLogisticsMeta> = { ...current };
  if (stamped.customerId) {
    next[`id:${stamped.customerId}`] = stamped;
  }
  const normName = normalizeMatchToken(stamped.customerName);
  if (normName) {
    next[`name:${normName}`] = stamped;
  }

  saveLocalCustomerLogisticsMap(next);
  const res = await upsertConfigJsonRow(SB_KEY_CUSTOMER_LOGISTICS, next, updatedBy);
  return { ...res, map: next };
}
