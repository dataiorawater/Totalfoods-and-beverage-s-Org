import type {
  CompanyTripClosing100Tier,
  CompanyTripDayOverride,
  CompanyTripFeeConfig,
  CompanyTripPersonRole,
  DailyFuelPriceRecord,
  PreOrderTripAllowanceTierConfig,
} from '../types';
import { getSupabaseClient, isSupabaseConfigured } from './supabaseClient';
import { isMissingTableError, toSafeNumber } from '../utils/supabaseHelpers';
import { normalizeMatchToken } from '../utils/commonHelpers';

const LS_CONFIG_KEY = 'iora_company_trip_fee_config_v1';
const LS_FUEL_PRICES_KEY = 'iora_daily_fuel_prices_v1';
const LS_OVERRIDES_KEY = 'iora_company_trip_day_overrides_v1';

export const DEFAULT_PREORDER_TRIP_ALLOWANCE: PreOrderTripAllowanceTierConfig = {
  trip1: 50,
  trip2: 50,
  trip3: 100,
  trip4Plus: 150,
};

export const DEFAULT_CLOSING_100_TIERS: CompanyTripClosing100Tier[] = [
  { id: 'tier_base', minPacks: 1, bonus: 50, note: 'ต่ำกว่า 300 แพ็ค (ปิด 100%)' },
  { id: 'tier_300', minPacks: 300, bonus: 50, note: '300 - 349 แพ็ค' },
  { id: 'tier_350', minPacks: 350, bonus: 50, note: '350 - 399 แพ็ค' },
  { id: 'tier_400', minPacks: 400, bonus: 100, note: '400 - 449 แพ็ค' },
  { id: 'tier_450', minPacks: 450, bonus: 125, note: '450 - 499 แพ็ค' },
  { id: 'tier_500', minPacks: 500, bonus: 150, note: '500 - 549 แพ็ค' },
  { id: 'tier_550', minPacks: 550, bonus: 200, note: '550 แพ็คขึ้นไป' },
];

export const DEFAULT_COMPANY_TRIP_FEE_CONFIG: CompanyTripFeeConfig = {
  driverDailyWage: 420,
  helperDailyWage: 372,
  vehicleDailyCost: 372,
  fuelConsumptionKmPerLiter: 9,
  fallbackFuelPrice: 36.69,
  soloMinPacksForIncentive: 250,
  soloDriverMultiplier: 0.6,
  withHelperMinPacksForIncentive: 250,
  withHelperDriverMultiplier: 0.3,
  helperMinPacksForIncentive: 250,
  helperMultiplier: 0.3,
  minPacksForClosing100: 1,
  closing100Tiers: DEFAULT_CLOSING_100_TIERS,
  preOrderDriverAllowance: { ...DEFAULT_PREORDER_TRIP_ALLOWANCE },
  preOrderHelperAllowance: { ...DEFAULT_PREORDER_TRIP_ALLOWANCE },
  phoneAllowance: 0,
  diligenceBonus: 0,
};

export const COMPANY_TRIP_FEES_SUPABASE_SQL = `-- สร้างตารางสำหรับเมนู ค่าเที่ยวรถบริษัท (Company Trip Fees)
create table if not exists public.company_trip_fee_config (
  config_key text primary key,
  config_json jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by text default ''
);

create table if not exists public.daily_fuel_prices (
  price_date text primary key,
  fuel_type text not null default 'ดีเซล (ปตท.)',
  price_per_liter numeric(10,2) not null,
  source text not null default '',
  is_manual_override boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by text default ''
);

create table if not exists public.company_trip_day_overrides (
  override_id text primary key,
  trip_date text not null,
  person_name text not null,
  person_role text not null default 'driver',
  payload jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by text default ''
);

create index if not exists idx_company_trip_day_overrides_date
  on public.company_trip_day_overrides (trip_date desc);

alter table public.company_trip_fee_config enable row level security;
alter table public.daily_fuel_prices enable row level security;
alter table public.company_trip_day_overrides enable row level security;

drop policy if exists "allow_all_company_trip_fee_config" on public.company_trip_fee_config;
create policy "allow_all_company_trip_fee_config"
  on public.company_trip_fee_config for all using (true) with check (true);

drop policy if exists "allow_all_daily_fuel_prices" on public.daily_fuel_prices;
create policy "allow_all_daily_fuel_prices"
  on public.daily_fuel_prices for all using (true) with check (true);

drop policy if exists "allow_all_company_trip_day_overrides" on public.company_trip_day_overrides;
create policy "allow_all_company_trip_day_overrides"
  on public.company_trip_day_overrides for all using (true) with check (true);`;

export function buildCompanyTripOverrideId(
  tripDate: string,
  personRole: CompanyTripPersonRole,
  personName: string
): string {
  const safeDate = String(tripDate || '').trim().slice(0, 10);
  const safeRole = personRole === 'helper' ? 'helper' : 'driver';
  const safePerson = normalizeMatchToken(personName) || String(personName || '').trim().toLowerCase();
  return `${safeDate}__${safeRole}__${safePerson}`;
}

export function sanitizeCompanyTripFeeConfig(raw: Partial<CompanyTripFeeConfig> | null | undefined): CompanyTripFeeConfig {
  const src = raw || {};
  const clampNonNeg = (v: unknown, fallback: number) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : fallback;
  };
  const clampPositive = (v: unknown, fallback: number) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : fallback;
  };

  const rawTiers = Array.isArray(src.closing100Tiers) ? src.closing100Tiers : DEFAULT_CLOSING_100_TIERS;
  const cleanedTiers: CompanyTripClosing100Tier[] = rawTiers
    .filter((t) => t && typeof t === 'object')
    .map((t, idx) => ({
      id: typeof t.id === 'string' && t.id.trim() ? t.id.trim() : `tier_${idx + 1}`,
      minPacks: Math.max(0, Math.round(Number(t.minPacks) || 0)),
      bonus: clampNonNeg(t.bonus, 0),
      note: typeof t.note === 'string' ? t.note.trim().slice(0, 120) : '',
    }))
    .sort((a, b) => a.minPacks - b.minPacks);

  const sanitizePreOrderTiers = (
    rawTier?: Partial<PreOrderTripAllowanceTierConfig> | null
  ): PreOrderTripAllowanceTierConfig => ({
    trip1: clampNonNeg(rawTier?.trip1, DEFAULT_PREORDER_TRIP_ALLOWANCE.trip1),
    trip2: clampNonNeg(rawTier?.trip2, DEFAULT_PREORDER_TRIP_ALLOWANCE.trip2),
    trip3: clampNonNeg(rawTier?.trip3, DEFAULT_PREORDER_TRIP_ALLOWANCE.trip3),
    trip4Plus: clampNonNeg(rawTier?.trip4Plus, DEFAULT_PREORDER_TRIP_ALLOWANCE.trip4Plus),
  });

  return {
    driverDailyWage: clampNonNeg(src.driverDailyWage, DEFAULT_COMPANY_TRIP_FEE_CONFIG.driverDailyWage),
    helperDailyWage: clampNonNeg(src.helperDailyWage, DEFAULT_COMPANY_TRIP_FEE_CONFIG.helperDailyWage),
    vehicleDailyCost: clampNonNeg(src.vehicleDailyCost, DEFAULT_COMPANY_TRIP_FEE_CONFIG.vehicleDailyCost),
    fuelConsumptionKmPerLiter: clampPositive(
      src.fuelConsumptionKmPerLiter,
      DEFAULT_COMPANY_TRIP_FEE_CONFIG.fuelConsumptionKmPerLiter
    ),
    fallbackFuelPrice: clampPositive(
      src.fallbackFuelPrice,
      DEFAULT_COMPANY_TRIP_FEE_CONFIG.fallbackFuelPrice
    ),
    soloMinPacksForIncentive: Math.max(
      0,
      Math.round(Number(src.soloMinPacksForIncentive ?? DEFAULT_COMPANY_TRIP_FEE_CONFIG.soloMinPacksForIncentive))
    ),
    soloDriverMultiplier: clampNonNeg(
      src.soloDriverMultiplier,
      DEFAULT_COMPANY_TRIP_FEE_CONFIG.soloDriverMultiplier
    ),
    withHelperMinPacksForIncentive: Math.max(
      0,
      Math.round(
        Number(src.withHelperMinPacksForIncentive ?? DEFAULT_COMPANY_TRIP_FEE_CONFIG.withHelperMinPacksForIncentive)
      )
    ),
    withHelperDriverMultiplier: clampNonNeg(
      src.withHelperDriverMultiplier,
      DEFAULT_COMPANY_TRIP_FEE_CONFIG.withHelperDriverMultiplier
    ),
    helperMinPacksForIncentive: Math.max(
      0,
      Math.round(Number(src.helperMinPacksForIncentive ?? DEFAULT_COMPANY_TRIP_FEE_CONFIG.helperMinPacksForIncentive))
    ),
    helperMultiplier: clampNonNeg(
      src.helperMultiplier,
      DEFAULT_COMPANY_TRIP_FEE_CONFIG.helperMultiplier
    ),
    minPacksForClosing100: Math.max(
      0,
      Math.round(Number(src.minPacksForClosing100 ?? DEFAULT_COMPANY_TRIP_FEE_CONFIG.minPacksForClosing100))
    ),
    closing100Tiers: cleanedTiers.length > 0 ? cleanedTiers : DEFAULT_CLOSING_100_TIERS,
    preOrderDriverAllowance: sanitizePreOrderTiers(src.preOrderDriverAllowance),
    preOrderHelperAllowance: sanitizePreOrderTiers(src.preOrderHelperAllowance),
    phoneAllowance: clampNonNeg(src.phoneAllowance, DEFAULT_COMPANY_TRIP_FEE_CONFIG.phoneAllowance),
    diligenceBonus: clampNonNeg(src.diligenceBonus, DEFAULT_COMPANY_TRIP_FEE_CONFIG.diligenceBonus),
    updatedAt: typeof src.updatedAt === 'string' ? src.updatedAt : undefined,
    updatedBy: typeof src.updatedBy === 'string' ? src.updatedBy : undefined,
  };
}

// ============================================================================
// LocalStorage helpers
// ============================================================================

export function loadLocalCompanyTripFeeConfig(): CompanyTripFeeConfig {
  try {
    const raw = localStorage.getItem(LS_CONFIG_KEY);
    if (!raw) return DEFAULT_COMPANY_TRIP_FEE_CONFIG;
    return sanitizeCompanyTripFeeConfig(JSON.parse(raw));
  } catch {
    return DEFAULT_COMPANY_TRIP_FEE_CONFIG;
  }
}

export function saveLocalCompanyTripFeeConfig(config: CompanyTripFeeConfig): void {
  try {
    localStorage.setItem(LS_CONFIG_KEY, JSON.stringify(sanitizeCompanyTripFeeConfig(config)));
  } catch {
    // ignore storage quota
  }
}

export function loadLocalDailyFuelPrices(): DailyFuelPriceRecord[] {
  try {
    const raw = localStorage.getItem(LS_FUEL_PRICES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((r) => r && typeof r.priceDate === 'string' && Number(r.pricePerLiter) > 0)
      .sort((a, b) => b.priceDate.localeCompare(a.priceDate));
  } catch {
    return [];
  }
}

export function saveLocalDailyFuelPrices(records: DailyFuelPriceRecord[]): void {
  try {
    const sorted = [...records].sort((a, b) => b.priceDate.localeCompare(a.priceDate));
    localStorage.setItem(LS_FUEL_PRICES_KEY, JSON.stringify(sorted));
  } catch {
    // ignore
  }
}

export function loadLocalCompanyTripDayOverrides(): CompanyTripDayOverride[] {
  try {
    const raw = localStorage.getItem(LS_OVERRIDES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((r) => r && typeof r.overrideId === 'string' && typeof r.tripDate === 'string');
  } catch {
    return [];
  }
}

export function saveLocalCompanyTripDayOverrides(records: CompanyTripDayOverride[]): void {
  try {
    localStorage.setItem(LS_OVERRIDES_KEY, JSON.stringify(records));
  } catch {
    // ignore
  }
}

// ============================================================================
// Supabase Sync + Automatic Fallback
// ============================================================================

export interface CompanyTripPersistenceSnapshot {
  config: CompanyTripFeeConfig;
  fuelPrices: DailyFuelPriceRecord[];
  overrides: CompanyTripDayOverride[];
  supabaseReady: boolean;
  missingTables: boolean;
}

export async function loadCompanyTripFeeBundle(): Promise<CompanyTripPersistenceSnapshot> {
  const localConfig = loadLocalCompanyTripFeeConfig();
  const localFuels = loadLocalDailyFuelPrices();
  const localOverrides = loadLocalCompanyTripDayOverrides();

  if (!isSupabaseConfigured) {
    return {
      config: localConfig,
      fuelPrices: localFuels,
      overrides: localOverrides,
      supabaseReady: false,
      missingTables: false,
    };
  }

  const supabase = getSupabaseClient();
  if (!supabase) {
    return {
      config: localConfig,
      fuelPrices: localFuels,
      overrides: localOverrides,
      supabaseReady: false,
      missingTables: false,
    };
  }

  let missingTables = false;
  let finalConfig = localConfig;
  let finalFuels = localFuels;
  let finalOverrides = localOverrides;

  const [cfgRes, fuelRes, ovRes] = await Promise.all([
    supabase
      .from('company_trip_fee_config')
      .select('*')
      .eq('config_key', 'default')
      .maybeSingle(),
    supabase
      .from('daily_fuel_prices')
      .select('*')
      .order('price_date', { ascending: false })
      .limit(400),
    supabase
      .from('company_trip_day_overrides')
      .select('*')
      .order('trip_date', { ascending: false })
      .limit(1000),
  ]);

  if (cfgRes.error) {
    if (isMissingTableError(cfgRes.error)) missingTables = true;
  } else if (cfgRes.data?.config_json) {
    finalConfig = sanitizeCompanyTripFeeConfig({
      ...(cfgRes.data.config_json as Partial<CompanyTripFeeConfig>),
      updatedAt: cfgRes.data.updated_at || undefined,
      updatedBy: cfgRes.data.updated_by || undefined,
    });
    saveLocalCompanyTripFeeConfig(finalConfig);
  }

  if (fuelRes.error) {
    if (isMissingTableError(fuelRes.error)) missingTables = true;
  } else if (Array.isArray(fuelRes.data)) {
    const mergedMap = new Map<string, DailyFuelPriceRecord>();
    for (const item of localFuels) {
      mergedMap.set(item.priceDate, item);
    }
    for (const row of fuelRes.data) {
      const priceDate = String(row.price_date || '').trim();
      const pricePerLiter = toSafeNumber(row.price_per_liter, 0);
      if (!priceDate || pricePerLiter <= 0) continue;
      mergedMap.set(priceDate, {
        priceDate,
        fuelType: String(row.fuel_type || 'ดีเซล (ปตท.)'),
        pricePerLiter,
        source: String(row.source || 'ปตท.'),
        isManualOverride: Boolean(row.is_manual_override),
        updatedAt: String(row.updated_at || new Date().toISOString()),
        updatedBy: String(row.updated_by || ''),
      });
    }
    finalFuels = Array.from(mergedMap.values()).sort((a, b) =>
      b.priceDate.localeCompare(a.priceDate)
    );
    saveLocalDailyFuelPrices(finalFuels);
  }

  if (ovRes.error) {
    if (isMissingTableError(ovRes.error)) missingTables = true;
  } else if (Array.isArray(ovRes.data)) {
    const ovMap = new Map<string, CompanyTripDayOverride>();
    for (const item of localOverrides) {
      ovMap.set(item.overrideId, item);
    }
    for (const row of ovRes.data) {
      const payload = (row.payload || {}) as Partial<CompanyTripDayOverride>;
      const overrideId = String(row.override_id || '').trim();
      if (!overrideId) continue;
      ovMap.set(overrideId, {
        ...payload,
        overrideId,
        tripDate: String(row.trip_date || payload.tripDate || ''),
        personName: String(row.person_name || payload.personName || ''),
        personRole:
          (row.person_role === 'helper' ? 'helper' : 'driver') as CompanyTripPersonRole,
        isDayOff: Boolean(payload.isDayOff),
        updatedAt: String(row.updated_at || payload.updatedAt || ''),
        updatedBy: String(row.updated_by || payload.updatedBy || ''),
      });
    }
    finalOverrides = Array.from(ovMap.values());
    saveLocalCompanyTripDayOverrides(finalOverrides);
  }

  return {
    config: finalConfig,
    fuelPrices: finalFuels,
    overrides: finalOverrides,
    supabaseReady: !missingTables,
    missingTables,
  };
}

export async function persistCompanyTripFeeConfig(
  config: CompanyTripFeeConfig,
  actorName: string
): Promise<{ savedToSupabase: boolean; missingTables: boolean; config: CompanyTripFeeConfig }> {
  const sanitized: CompanyTripFeeConfig = {
    ...sanitizeCompanyTripFeeConfig(config),
    updatedAt: new Date().toISOString(),
    updatedBy: actorName,
  };
  saveLocalCompanyTripFeeConfig(sanitized);

  const supabase = getSupabaseClient();
  if (!supabase) {
    return { savedToSupabase: false, missingTables: false, config: sanitized };
  }

  const { error } = await supabase.from('company_trip_fee_config').upsert(
    {
      config_key: 'default',
      config_json: sanitized,
      updated_at: sanitized.updatedAt,
      updated_by: actorName,
    },
    { onConflict: 'config_key' }
  );

  if (error) {
    return {
      savedToSupabase: false,
      missingTables: isMissingTableError(error),
      config: sanitized,
    };
  }
  return { savedToSupabase: true, missingTables: false, config: sanitized };
}

export async function upsertDailyFuelPriceRecord(
  record: DailyFuelPriceRecord,
  actorName: string
): Promise<{ savedToSupabase: boolean; missingTables: boolean; record: DailyFuelPriceRecord }> {
  const clean: DailyFuelPriceRecord = {
    priceDate: String(record.priceDate || '').trim().slice(0, 10),
    fuelType: String(record.fuelType || 'ดีเซล (ปตท.)').trim().slice(0, 80),
    pricePerLiter: Math.round(Math.max(1, Number(record.pricePerLiter) || 0) * 100) / 100,
    source: String(record.source || 'ปตท.').trim().slice(0, 120),
    isManualOverride: Boolean(record.isManualOverride),
    updatedAt: new Date().toISOString(),
    updatedBy: actorName,
  };

  const existing = loadLocalDailyFuelPrices().filter((r) => r.priceDate !== clean.priceDate);
  saveLocalDailyFuelPrices([clean, ...existing]);

  const supabase = getSupabaseClient();
  if (!supabase) {
    return { savedToSupabase: false, missingTables: false, record: clean };
  }

  const { error } = await supabase.from('daily_fuel_prices').upsert(
    {
      price_date: clean.priceDate,
      fuel_type: clean.fuelType,
      price_per_liter: clean.pricePerLiter,
      source: clean.source,
      is_manual_override: clean.isManualOverride,
      updated_at: clean.updatedAt,
      updated_by: actorName,
    },
    { onConflict: 'price_date' }
  );

  if (error) {
    return {
      savedToSupabase: false,
      missingTables: isMissingTableError(error),
      record: clean,
    };
  }
  return { savedToSupabase: true, missingTables: false, record: clean };
}

export async function deleteDailyFuelPriceRecord(
  priceDate: string
): Promise<{ deletedFromSupabase: boolean; missingTables: boolean }> {
  const cleanDate = String(priceDate || '').trim().slice(0, 10);
  const existing = loadLocalDailyFuelPrices().filter((r) => r.priceDate !== cleanDate);
  saveLocalDailyFuelPrices(existing);

  const supabase = getSupabaseClient();
  if (!supabase) return { deletedFromSupabase: false, missingTables: false };

  const { error } = await supabase
    .from('daily_fuel_prices')
    .delete()
    .eq('price_date', cleanDate);

  if (error) {
    return { deletedFromSupabase: false, missingTables: isMissingTableError(error) };
  }
  return { deletedFromSupabase: true, missingTables: false };
}

export async function upsertCompanyTripDayOverride(
  override: CompanyTripDayOverride,
  actorName: string
): Promise<{ savedToSupabase: boolean; missingTables: boolean; record: CompanyTripDayOverride }> {
  const overrideId =
    override.overrideId ||
    buildCompanyTripOverrideId(override.tripDate, override.personRole, override.personName);
  const clean: CompanyTripDayOverride = {
    ...override,
    overrideId,
    tripDate: String(override.tripDate || '').trim().slice(0, 10),
    personName: String(override.personName || '').trim(),
    personRole: override.personRole === 'helper' ? 'helper' : 'driver',
    isDayOff: Boolean(override.isDayOff),
    updatedAt: new Date().toISOString(),
    updatedBy: actorName,
  };

  const existing = loadLocalCompanyTripDayOverrides().filter(
    (r) => r.overrideId !== clean.overrideId
  );
  saveLocalCompanyTripDayOverrides([clean, ...existing]);

  const supabase = getSupabaseClient();
  if (!supabase) {
    return { savedToSupabase: false, missingTables: false, record: clean };
  }

  const { error } = await supabase.from('company_trip_day_overrides').upsert(
    {
      override_id: clean.overrideId,
      trip_date: clean.tripDate,
      person_name: clean.personName,
      person_role: clean.personRole,
      payload: clean,
      updated_at: clean.updatedAt,
      updated_by: actorName,
    },
    { onConflict: 'override_id' }
  );

  if (error) {
    return {
      savedToSupabase: false,
      missingTables: isMissingTableError(error),
      record: clean,
    };
  }
  return { savedToSupabase: true, missingTables: false, record: clean };
}

export async function deleteCompanyTripDayOverride(
  overrideId: string
): Promise<{ deletedFromSupabase: boolean; missingTables: boolean }> {
  const existing = loadLocalCompanyTripDayOverrides().filter((r) => r.overrideId !== overrideId);
  saveLocalCompanyTripDayOverrides(existing);

  const supabase = getSupabaseClient();
  if (!supabase) return { deletedFromSupabase: false, missingTables: false };

  const { error } = await supabase
    .from('company_trip_day_overrides')
    .delete()
    .eq('override_id', overrideId);

  if (error) {
    return { deletedFromSupabase: false, missingTables: isMissingTableError(error) };
  }
  return { deletedFromSupabase: true, missingTables: false };
}

export interface LiveFuelPriceResponse {
  success: boolean;
  date?: string;
  fuelType?: string;
  price?: number;
  source?: string;
  fetchedAt?: string;
  cached?: boolean;
  error?: string;
}

export async function fetchTodayPttFuelPrice(force = false): Promise<LiveFuelPriceResponse> {
  try {
    const res = await fetch(`/api/fuel-price${force ? '?force=1' : ''}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    const json = (await res.json()) as LiveFuelPriceResponse;
    if (!res.ok || !json.success || !json.price || !json.date) {
      return {
        success: false,
        error: json.error || 'ไม่สามารถดึงราคาน้ำมันดีเซล ปตท. ได้ในขณะนี้',
      };
    }
    return json;
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || 'ไม่สามารถเชื่อมต่อบริการดึงราคาน้ำมันได้',
    };
  }
}
