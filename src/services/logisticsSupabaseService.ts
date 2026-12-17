import type { RealtimeChannel } from '@supabase/supabase-js';
import type {
  CompletedJobsRateConfig,
  CompletedJobWhtPercent,
  DailyRouteSchedule,
  FleetVehicle,
  FleetVehicleStatus,
  HiredTransferSlip,
  HiredTransferSlipCategory,
  HiredVehicleTripRecord,
  MaintenanceCategory,
  MaintenancePartItem,
  MaintenanceStatus,
  PartnerCompanyLoan,
  PartnerCompanyLoanStatus,
  PartnerDepositDeduction,
  PartnerDepositStatus,
  PartnerDepositVehicle,
  PartnerDepositWithdrawal,
  PartnerLoanRepayment,
  PayoutStatus,
  RouteScheduleActionType,
  RouteScheduleHistoryEntry,
  VehicleMaintenanceRecord,
  VehicleOwnershipType,
  VehicleRouteRole,
} from '../types';
import { getSupabaseClient, isSupabaseConfigured } from './supabaseClient';
import {
  getTodayBangkokYmd,
  isMissingTableError,
  toSafeDateYmd,
  toSafeIso,
  toSafeNumber,
  toSafeOptionalNumber,
  toSafeUrl,
} from '../utils/supabaseHelpers';

export type LogisticsTableKey =
  | 'fleet_vehicles'
  | 'vehicle_maintenance'
  | 'hired_vehicle_trips'
  | 'hired_rate_config'
  | 'hired_transfer_slips'
  | 'partner_deposit_vehicles'
  | 'partner_deposit_deductions'
  | 'partner_deposit_withdrawals'
  | 'daily_route_schedules'
  | 'route_schedule_history';

export type LogisticsTableGroup = 'fleet' | 'hired' | 'partner_deposit' | 'schedule';

export interface LogisticsTableSpec {
  key: LogisticsTableKey;
  labelTh: string;
  sheetsTabLabel: string;
  pkColumn: string;
  group: LogisticsTableGroup;
}

export const LOGISTICS_TABLE_SPECS: readonly LogisticsTableSpec[] = [
  {
    key: 'fleet_vehicles',
    labelTh: 'ข้อมูลรถขนส่ง (FleetVehicles)',
    sheetsTabLabel: 'FleetVehicles',
    pkColumn: 'id',
    group: 'fleet',
  },
  {
    key: 'vehicle_maintenance',
    labelTh: 'ประวัติซ่อมบำรุงรถ (VehicleMaintenance)',
    sheetsTabLabel: 'VehicleMaintenance',
    pkColumn: 'id',
    group: 'fleet',
  },
  {
    key: 'hired_vehicle_trips',
    labelTh: 'บันทึกค่าเที่ยวรถจ้าง (HiredVehicles)',
    sheetsTabLabel: 'HiredVehicles',
    pkColumn: 'id',
    group: 'hired',
  },
  {
    key: 'hired_rate_config',
    labelTh: 'ตั้งค่าเรทค่ารถจ้าง (HiredRateConfig)',
    sheetsTabLabel: 'HiredRateConfig',
    pkColumn: 'config_key',
    group: 'hired',
  },
  {
    key: 'hired_transfer_slips',
    labelTh: 'สลิปโอนค่ารถจ้าง (HiredTransferSlips)',
    sheetsTabLabel: 'HiredTransferSlips',
    pkColumn: 'id',
    group: 'hired',
  },
  {
    key: 'partner_deposit_vehicles',
    labelTh: 'ทะเบียนกองทุนประกันรถร่วม (PartnerDepositVehicles)',
    sheetsTabLabel: 'PartnerDepositVehicles',
    pkColumn: 'vehicle_id',
    group: 'partner_deposit',
  },
  {
    key: 'partner_deposit_deductions',
    labelTh: 'ประวัติหักเงินประกันรถร่วม (PartnerDepositDeductions)',
    sheetsTabLabel: 'PartnerDepositDeductions',
    pkColumn: 'deduction_id',
    group: 'partner_deposit',
  },
  {
    key: 'partner_deposit_withdrawals',
    labelTh: 'ประวัติเบิก/คืนเงินประกันรถร่วม (PartnerDepositWithdrawals)',
    sheetsTabLabel: 'PartnerDepositWithdrawals',
    pkColumn: 'withdrawal_id',
    group: 'partner_deposit',
  },
  {
    key: 'daily_route_schedules',
    labelTh: 'ตารางแผนสายวิ่งประจำวัน (DailyRouteSchedules)',
    sheetsTabLabel: 'DailyRouteSchedules',
    pkColumn: 'schedule_date',
    group: 'schedule',
  },
  {
    key: 'route_schedule_history',
    labelTh: 'ประวัติแก้ไขแผนสายวิ่ง (RouteScheduleHistory)',
    sheetsTabLabel: 'RouteScheduleHistory',
    pkColumn: 'id',
    group: 'schedule',
  },
];

export interface SupabaseLogisticsReadyState {
  configured: boolean;
  schemaReady: boolean;
  hasMigratedData: boolean;
  /** True when all 10 tables exist AND data has been migrated or activated (zero-downtime guarantee) */
  activePrimary: boolean;
  missingTables: LogisticsTableKey[];
  tableCounts: Record<LogisticsTableKey, number>;
  checkedAt: number;
  error?: string;
}

const LOGISTICS_ACTIVATED_STORAGE_KEY = 'iora_supabase_logistics_activated';
const LOGISTICS_PRIMARY_SESSION_CACHE_KEY = 'iora_sb_logistics_primary_ok_v1';
const READY_CACHE_TTL_MS = 6 * 60 * 60_000; // 6 hours — migration modal uses forceRefresh=true
let cachedLogisticsReady: SupabaseLogisticsReadyState | null = null;
let cachedLogisticsPrimaryOkTs = 0;
let inFlightLogisticsCheck: Promise<SupabaseLogisticsReadyState> | null = null;
let inFlightLogisticsPrimaryProbe: Promise<boolean> | null = null;

function readLogisticsPrimarySessionCache(): boolean {
  if (
    cachedLogisticsPrimaryOkTs > 0 &&
    Date.now() - cachedLogisticsPrimaryOkTs < READY_CACHE_TTL_MS
  ) {
    return true;
  }
  try {
    if (typeof sessionStorage === 'undefined') return false;
    const raw = sessionStorage.getItem(LOGISTICS_PRIMARY_SESSION_CACHE_KEY);
    if (!raw) return false;
    const ts = Number(raw);
    if (Number.isFinite(ts) && Date.now() - ts < READY_CACHE_TTL_MS) {
      cachedLogisticsPrimaryOkTs = ts;
      return true;
    }
  } catch {
    // ignore storage errors
  }
  return false;
}

function writeLogisticsPrimarySessionCache(): void {
  const now = Date.now();
  cachedLogisticsPrimaryOkTs = now;
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(LOGISTICS_PRIMARY_SESSION_CACHE_KEY, String(now));
    }
  } catch {
    // ignore storage errors
  }
}

function emptyCounts(): Record<LogisticsTableKey, number> {
  return {
    fleet_vehicles: 0,
    vehicle_maintenance: 0,
    hired_vehicle_trips: 0,
    hired_rate_config: 0,
    hired_transfer_slips: 0,
    partner_deposit_vehicles: 0,
    partner_deposit_deductions: 0,
    partner_deposit_withdrawals: 0,
    daily_route_schedules: 0,
    route_schedule_history: 0,
  };
}

function isActivatedFlagSet(): boolean {
  try {
    return (
      typeof localStorage !== 'undefined' &&
      localStorage.getItem(LOGISTICS_ACTIVATED_STORAGE_KEY) === 'true'
    );
  } catch {
    return false;
  }
}

export function markSupabaseLogisticsActivated(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LOGISTICS_ACTIVATED_STORAGE_KEY, 'true');
    }
  } catch {
    // ignore storage errors
  }
  resetSupabaseLogisticsReadyCache();
}

export function resetSupabaseLogisticsReadyCache(): void {
  cachedLogisticsReady = null;
  cachedLogisticsPrimaryOkTs = 0;
  inFlightLogisticsCheck = null;
  inFlightLogisticsPrimaryProbe = null;
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(LOGISTICS_PRIMARY_SESSION_CACHE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export async function checkSupabaseLogisticsReady(
  forceRefresh = false
): Promise<SupabaseLogisticsReadyState> {
  if (!isSupabaseConfigured) {
    return {
      configured: false,
      schemaReady: false,
      hasMigratedData: false,
      activePrimary: false,
      missingTables: LOGISTICS_TABLE_SPECS.map((t) => t.key),
      tableCounts: emptyCounts(),
      checkedAt: Date.now(),
    };
  }

  const now = Date.now();
  if (!forceRefresh && cachedLogisticsReady && now - cachedLogisticsReady.checkedAt < READY_CACHE_TTL_MS) {
    return cachedLogisticsReady;
  }

  if (!forceRefresh && inFlightLogisticsCheck) {
    return inFlightLogisticsCheck;
  }

  const run = async (): Promise<SupabaseLogisticsReadyState> => {
    const supabase = getSupabaseClient();
    if (!supabase) {
      return {
        configured: false,
        schemaReady: false,
        hasMigratedData: false,
        activePrimary: false,
        missingTables: LOGISTICS_TABLE_SPECS.map((t) => t.key),
        tableCounts: emptyCounts(),
        checkedAt: Date.now(),
      };
    }

    const counts = emptyCounts();
    const missingTables: LogisticsTableKey[] = [];
    let firstOtherError = '';

    await Promise.all(
      LOGISTICS_TABLE_SPECS.map(async (spec) => {
        const { count, error } = await supabase
          .from(spec.key)
          .select(spec.pkColumn, { count: 'exact', head: true })
          .limit(1);

        if (error) {
          if (isMissingTableError(error)) {
            missingTables.push(spec.key);
          } else if (!firstOtherError) {
            firstOtherError = error.message || 'ไม่สามารถตรวจสอบตารางโลจิสติกส์บน Supabase ได้';
          }
        } else {
          counts[spec.key] = typeof count === 'number' ? count : 0;
        }
      })
    );

    const schemaReady = missingTables.length === 0 && !firstOtherError;
    const totalRows = Object.values(counts).reduce((sum, n) => sum + n, 0);
    const hasMigratedData = schemaReady && (totalRows > 0 || isActivatedFlagSet());
    const result: SupabaseLogisticsReadyState = {
      configured: true,
      schemaReady,
      hasMigratedData,
      activePrimary: schemaReady && hasMigratedData,
      missingTables,
      tableCounts: counts,
      checkedAt: Date.now(),
      error: firstOtherError || undefined,
    };

    cachedLogisticsReady = result;
    if (result.activePrimary) {
      writeLogisticsPrimarySessionCache();
    }
    return result;
  };

  inFlightLogisticsCheck = run().finally(() => {
    inFlightLogisticsCheck = null;
  });

  return inFlightLogisticsCheck;
}

export async function isSupabaseLogisticsPrimaryActive(): Promise<boolean> {
  if (!isSupabaseConfigured) return false;
  if (readLogisticsPrimarySessionCache()) return true;
  if (cachedLogisticsReady && Date.now() - cachedLogisticsReady.checkedAt < READY_CACHE_TTL_MS) {
    return cachedLogisticsReady.activePrimary;
  }
  if (inFlightLogisticsPrimaryProbe) return inFlightLogisticsPrimaryProbe;

  const probe = async (): Promise<boolean> => {
    const supabase = getSupabaseClient();
    if (!supabase) return false;
    try {
      // Lightweight 1-row probe (avoids 10 parallel count:'exact' full-table scans)
      const { data, error } = await supabase.from('fleet_vehicles').select('id').limit(1);
      if (!error && ((Array.isArray(data) && data.length > 0) || isActivatedFlagSet())) {
        writeLogisticsPrimarySessionCache();
        return true;
      }
    } catch {
      // Fallback to full check below
    }
    const state = await checkSupabaseLogisticsReady(false);
    return state.activePrimary;
  };

  inFlightLogisticsPrimaryProbe = probe().finally(() => {
    inFlightLogisticsPrimaryProbe = null;
  });
  return inFlightLogisticsPrimaryProbe;
}

/* ============================================================================
 * Shared Sanitizers
 * ========================================================================== */

function toSafeStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((v) => String(v || '').trim()).filter(Boolean);
}

function toSafeOwnershipType(value?: string | null): VehicleOwnershipType {
  const v = String(value || '').trim().toLowerCase();
  if (v === 'hired' || v.includes('ร่วม') || v.includes('จ้าง')) return 'hired';
  if (v === 'cash' || v.includes('เงินสด')) return 'cash';
  return 'company';
}

function toSafeFleetStatus(value?: string | null): FleetVehicleStatus {
  const v = String(value || '').trim().toLowerCase();
  if (v === 'maintenance' || v.includes('ซ่อม')) return 'maintenance';
  if (v === 'inactive' || v.includes('ปลด') || v.includes('หยุด')) return 'inactive';
  return 'active';
}

function toSafeRouteRole(value?: string | null): VehicleRouteRole {
  return String(value || '').trim().toLowerCase() === 'backup' ? 'backup' : 'primary';
}

function toSafeMaintenanceStatus(value?: string | null): MaintenanceStatus {
  const v = String(value || '').trim().toLowerCase();
  if (v === 'in_progress' || v.includes('กำลัง')) return 'in_progress';
  if (v === 'scheduled' || v.includes('นัด')) return 'scheduled';
  return 'completed';
}

function toSafePayoutStatus(value?: string | null): PayoutStatus {
  const v = String(value || '').trim().toLowerCase();
  return v === 'paid' || v.includes('จ่ายแล้ว') ? 'paid' : 'pending';
}

function toSafeSlipCategory(value?: string | null): HiredTransferSlipCategory {
  const v = String(value || '').trim().toLowerCase();
  if (v === 'cash_sales' || v === 'paper_fee' || v === 'other') {
    return v as HiredTransferSlipCategory;
  }
  return 'cash_online';
}

function toSafePartnerDepositStatus(value?: string | null): PartnerDepositStatus {
  const v = String(value || '').trim();
  if (v === 'ครบกำหนดหักแล้ว' || v === 'หยุดวิ่งงาน') return v;
  return 'กำลังหักเงิน';
}

/* ============================================================================
 * 1. FLEET VEHICLES (`public.fleet_vehicles`)
 * ========================================================================== */

export function mapRowToFleetVehicle(row: Record<string, any>): FleetVehicle {
  const photos = Array.isArray(row.photo_urls)
    ? row.photo_urls.map((u: unknown) => toSafeUrl(String(u || ''))).filter(Boolean)
    : [];
  const assignedRoutes = toSafeStringArray(row.assigned_routes);
  const assignedPostalCodes = toSafeStringArray(row.assigned_postal_codes);

  return {
    id: String(row.id || ''),
    plateNumber: String(row.plate_number || ''),
    province: String(row.province || '') || undefined,
    ownershipType: toSafeOwnershipType(row.ownership_type),
    vehicleType: String(row.vehicle_type || ''),
    brand: String(row.brand || ''),
    model: String(row.model || ''),
    modelYear: String(row.model_year || '') || undefined,
    color: String(row.color || '') || undefined,
    fuelType: String(row.fuel_type || '') || undefined,
    status: toSafeFleetStatus(row.status),
    driverName: String(row.driver_name || '') || undefined,
    driverPhone: String(row.driver_phone || '') || undefined,
    bankName: String(row.bank_name || '') || undefined,
    bankAccountNumber: String(row.bank_account_number || '') || undefined,
    currentMileage: toSafeOptionalNumber(row.current_mileage) ?? undefined,
    taxExpiryDate: String(row.tax_expiry_date || '') || undefined,
    taxCost: toSafeOptionalNumber(row.tax_cost) ?? undefined,
    prbCompany: String(row.prb_company || '') || undefined,
    prbPolicyNumber: String(row.prb_policy_number || '') || undefined,
    prbExpiryDate: String(row.prb_expiry_date || '') || undefined,
    prbCost: toSafeOptionalNumber(row.prb_cost) ?? undefined,
    insuranceCompany: String(row.insurance_company || '') || undefined,
    insuranceType: String(row.insurance_type || '') || undefined,
    insurancePolicyNumber: String(row.insurance_policy_number || '') || undefined,
    insuranceExpiryDate: String(row.insurance_expiry_date || '') || undefined,
    insuranceCost: toSafeOptionalNumber(row.insurance_cost) ?? undefined,
    photoUrls: photos.length > 0 ? photos : undefined,
    notes: String(row.notes || '') || undefined,
    updatedAt: row.updated_at ? String(row.updated_at) : undefined,
    depositEnabled: Boolean(row.deposit_enabled),
    depositCode: String(row.deposit_code || '') || undefined,
    depositStartDate: String(row.deposit_start_date || '') || undefined,
    depositMonthlyDeduction: toSafeOptionalNumber(row.deposit_monthly_deduction) ?? undefined,
    depositTargetAmount: toSafeOptionalNumber(row.deposit_target_amount) ?? undefined,
    depositStatus: row.deposit_status ? toSafePartnerDepositStatus(row.deposit_status) : undefined,
    depositNotes: String(row.deposit_notes || '') || undefined,
    maxStopsPerDay: toSafeOptionalNumber(row.max_stops_per_day) ?? undefined,
    maxPacksPerDay: toSafeOptionalNumber(row.max_packs_per_day) ?? undefined,
    assignedRoutes: assignedRoutes.length > 0 ? assignedRoutes : undefined,
    assignedPostalCodes: assignedPostalCodes.length > 0 ? assignedPostalCodes : undefined,
    routeRole: toSafeRouteRole(row.route_role),
    syncedToSheets: true,
  };
}

function toFleetVehicleRow(v: FleetVehicle, index = 0): Record<string, any> {
  const nowIso = new Date().toISOString();
  const id = String(v.id || '').trim() || `veh-${Date.now()}-${index + 1}`;
  return {
    id: id.slice(0, 120),
    plate_number: String(v.plateNumber || '').trim(),
    province: String(v.province || '').trim(),
    ownership_type: toSafeOwnershipType(v.ownershipType),
    vehicle_type: String(v.vehicleType || '').trim(),
    brand: String(v.brand || '').trim(),
    model: String(v.model || '').trim(),
    model_year: String(v.modelYear || '').trim(),
    color: String(v.color || '').trim(),
    fuel_type: String(v.fuelType || '').trim(),
    status: toSafeFleetStatus(v.status),
    driver_name: String(v.driverName || '').trim(),
    driver_phone: String(v.driverPhone || '').trim(),
    bank_name: String(v.bankName || '').trim(),
    bank_account_number: String(v.bankAccountNumber || '').trim(),
    current_mileage: toSafeOptionalNumber(v.currentMileage),
    tax_expiry_date: String(v.taxExpiryDate || '').trim(),
    tax_cost: toSafeOptionalNumber(v.taxCost),
    prb_company: String(v.prbCompany || '').trim(),
    prb_policy_number: String(v.prbPolicyNumber || '').trim(),
    prb_expiry_date: String(v.prbExpiryDate || '').trim(),
    prb_cost: toSafeOptionalNumber(v.prbCost),
    insurance_company: String(v.insuranceCompany || '').trim(),
    insurance_type: String(v.insuranceType || '').trim(),
    insurance_policy_number: String(v.insurancePolicyNumber || '').trim(),
    insurance_expiry_date: String(v.insuranceExpiryDate || '').trim(),
    insurance_cost: toSafeOptionalNumber(v.insuranceCost),
    photo_urls: Array.isArray(v.photoUrls) ? v.photoUrls.map((u) => toSafeUrl(u)).filter(Boolean) : [],
    notes: String(v.notes || ''),
    deposit_enabled: Boolean(v.depositEnabled),
    deposit_code: String(v.depositCode || '').trim(),
    deposit_start_date: String(v.depositStartDate || '').trim(),
    deposit_monthly_deduction: toSafeOptionalNumber(v.depositMonthlyDeduction),
    deposit_target_amount: toSafeOptionalNumber(v.depositTargetAmount),
    deposit_status: String(v.depositStatus || '').trim(),
    deposit_notes: String(v.depositNotes || ''),
    max_stops_per_day: toSafeOptionalNumber(v.maxStopsPerDay),
    max_packs_per_day: toSafeOptionalNumber(v.maxPacksPerDay),
    assigned_routes: toSafeStringArray(v.assignedRoutes),
    assigned_postal_codes: toSafeStringArray(v.assignedPostalCodes),
    route_role: toSafeRouteRole(v.routeRole),
    updated_at: toSafeIso(v.updatedAt) || nowIso,
  };
}

export async function fetchFleetVehiclesFromSupabase(): Promise<FleetVehicle[]> {
  const supabase = getSupabaseClient();
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('fleet_vehicles')
    .select('*')
    .order('plate_number', { ascending: true });
  if (error) throw new Error(error.message || 'ไม่สามารถดึงข้อมูลรถขนส่งจาก Supabase ได้');
  return (data || []).map((row: Record<string, any>) => mapRowToFleetVehicle(row));
}

export async function upsertFleetVehicleToSupabase(vehicle: FleetVehicle): Promise<FleetVehicle> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase ยังไม่ได้เชื่อมต่อ');
  const row = toFleetVehicleRow({ ...vehicle, updatedAt: new Date().toISOString() });
  const { data, error } = await supabase
    .from('fleet_vehicles')
    .upsert(row, { onConflict: 'id' })
    .select('*')
    .maybeSingle();
  if (error) throw new Error(error.message || 'ไม่สามารถบันทึกข้อมูลรถขนส่งลง Supabase ได้');
  return data ? mapRowToFleetVehicle(data as Record<string, any>) : mapRowToFleetVehicle(row);
}

export async function upsertFleetVehiclesBatchToSupabase(vehicles: FleetVehicle[]): Promise<number> {
  const supabase = getSupabaseClient();
  if (!supabase || vehicles.length === 0) return 0;
  const byId = new Map<string, Record<string, any>>();
  for (let i = 0; i < vehicles.length; i++) {
    const row = toFleetVehicleRow(vehicles[i], i);
    byId.set(row.id, row);
  }
  const rows = Array.from(byId.values());
  const chunkSize = 200;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const { error } = await supabase
      .from('fleet_vehicles')
      .upsert(rows.slice(i, i + chunkSize), { onConflict: 'id' });
    if (error) throw new Error(error.message || 'ไม่สามารถนำเข้าข้อมูลรถขนส่งเข้า Supabase ได้');
  }
  return rows.length;
}

export async function deleteFleetVehicleFromSupabase(vehicleId: string): Promise<number> {
  const cleanId = String(vehicleId || '').trim();
  if (!cleanId) return 0;
  const supabase = getSupabaseClient();
  if (!supabase) return 0;
  const { data, error } = await supabase
    .from('fleet_vehicles')
    .delete()
    .eq('id', cleanId)
    .select('id');
  if (error) throw new Error(error.message || 'ไม่สามารถลบรถขนส่งบน Supabase ได้');
  return Array.isArray(data) ? data.length : 0;
}

/* ============================================================================
 * 2. VEHICLE MAINTENANCE (`public.vehicle_maintenance`)
 * ========================================================================== */

export function mapRowToMaintenance(row: Record<string, any>): VehicleMaintenanceRecord {
  const partsList: MaintenancePartItem[] | undefined =
    Array.isArray(row.parts_list) && row.parts_list.length > 0
      ? (row.parts_list as MaintenancePartItem[])
      : undefined;

  return {
    id: String(row.id || ''),
    date: String(row.service_date || ''),
    vehiclePlate: String(row.vehicle_plate || ''),
    vehicleType: String(row.vehicle_type || '') || undefined,
    driverName: String(row.driver_name || '') || undefined,
    currentMileage: toSafeNumber(row.current_mileage, 0),
    serviceCategory: (String(row.service_category || 'other') as MaintenanceCategory),
    title: String(row.title || ''),
    description: String(row.description || '') || undefined,
    serviceCenter: String(row.service_center || ''),
    invoiceNumber: String(row.invoice_number || '') || undefined,
    costParts: toSafeNumber(row.cost_parts, 0),
    costLabor: toSafeNumber(row.cost_labor, 0),
    costOther: toSafeNumber(row.cost_other, 0),
    totalCost: toSafeNumber(row.total_cost, 0),
    status: toSafeMaintenanceStatus(row.status),
    nextServiceMileage: toSafeOptionalNumber(row.next_service_mileage) ?? undefined,
    nextServiceDate: String(row.next_service_date || '') || undefined,
    partsList,
    receiptPhotoUrl: toSafeUrl(row.receipt_photo_url) || undefined,
    recordedBy: String(row.recorded_by || ''),
    recordedById: String(row.recorded_by_id || '') || undefined,
    notes: String(row.notes || '') || undefined,
    syncedToSheets: true,
  };
}

function toMaintenanceRow(m: VehicleMaintenanceRecord, index = 0): Record<string, any> {
  const id = String(m.id || '').trim() || `MNT-${Date.now()}-${index + 1}`;
  return {
    id: id.slice(0, 120),
    service_date: toSafeDateYmd(m.date),
    vehicle_plate: String(m.vehiclePlate || '').trim(),
    vehicle_type: String(m.vehicleType || '').trim(),
    driver_name: String(m.driverName || '').trim(),
    current_mileage: toSafeNumber(m.currentMileage, 0),
    service_category: String(m.serviceCategory || 'other').trim(),
    title: String(m.title || '').trim(),
    description: String(m.description || ''),
    service_center: String(m.serviceCenter || '').trim(),
    invoice_number: String(m.invoiceNumber || '').trim(),
    cost_parts: toSafeNumber(m.costParts, 0),
    cost_labor: toSafeNumber(m.costLabor, 0),
    cost_other: toSafeNumber(m.costOther, 0),
    total_cost: toSafeNumber(m.totalCost, 0),
    status: toSafeMaintenanceStatus(m.status),
    next_service_mileage: toSafeOptionalNumber(m.nextServiceMileage),
    next_service_date: String(m.nextServiceDate || '').trim(),
    parts_list: Array.isArray(m.partsList) ? m.partsList : [],
    receipt_photo_url: toSafeUrl(m.receiptPhotoUrl),
    recorded_by: String(m.recordedBy || '').trim(),
    recorded_by_id: String(m.recordedById || '').trim(),
    notes: String(m.notes || ''),
    updated_at: new Date().toISOString(),
  };
}

export async function fetchMaintenanceFromSupabase(): Promise<VehicleMaintenanceRecord[]> {
  const supabase = getSupabaseClient();
  if (!supabase) return [];
  const collected: VehicleMaintenanceRecord[] = [];
  const pageSize = 1000;
  let offset = 0;
  while (offset < 20000) {
    const { data, error } = await supabase
      .from('vehicle_maintenance')
      .select('*')
      .order('service_date', { ascending: false })
      .range(offset, offset + pageSize - 1);
    if (error) throw new Error(error.message || 'ไม่สามารถดึงประวัติซ่อมบำรุงจาก Supabase ได้');
    const rows = data || [];
    for (const row of rows as Record<string, any>[]) {
      collected.push(mapRowToMaintenance(row));
    }
    if (rows.length < pageSize) break;
    offset += pageSize;
  }
  return collected;
}

export async function upsertMaintenanceToSupabase(
  mnt: VehicleMaintenanceRecord
): Promise<VehicleMaintenanceRecord> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase ยังไม่ได้เชื่อมต่อ');
  const row = toMaintenanceRow(mnt);
  const { data, error } = await supabase
    .from('vehicle_maintenance')
    .upsert(row, { onConflict: 'id' })
    .select('*')
    .maybeSingle();
  if (error) throw new Error(error.message || 'ไม่สามารถบันทึกประวัติซ่อมบำรุงลง Supabase ได้');
  return data ? mapRowToMaintenance(data as Record<string, any>) : mapRowToMaintenance(row);
}

export async function upsertMaintenanceBatchToSupabase(
  records: VehicleMaintenanceRecord[]
): Promise<number> {
  const supabase = getSupabaseClient();
  if (!supabase || records.length === 0) return 0;
  const byId = new Map<string, Record<string, any>>();
  for (let i = 0; i < records.length; i++) {
    const row = toMaintenanceRow(records[i], i);
    byId.set(row.id, row);
  }
  const rows = Array.from(byId.values());
  const chunkSize = 200;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const { error } = await supabase
      .from('vehicle_maintenance')
      .upsert(rows.slice(i, i + chunkSize), { onConflict: 'id' });
    if (error) throw new Error(error.message || 'ไม่สามารถนำเข้าประวัติซ่อมบำรุงเข้า Supabase ได้');
  }
  return rows.length;
}

export async function deleteMaintenanceFromSupabase(mntId: string): Promise<number> {
  const cleanId = String(mntId || '').trim();
  if (!cleanId) return 0;
  const supabase = getSupabaseClient();
  if (!supabase) return 0;
  const { data, error } = await supabase
    .from('vehicle_maintenance')
    .delete()
    .eq('id', cleanId)
    .select('id');
  if (error) throw new Error(error.message || 'ไม่สามารถลบประวัติซ่อมบำรุงบน Supabase ได้');
  return Array.isArray(data) ? data.length : 0;
}

/* ============================================================================
 * 3. HIRED VEHICLE TRIPS (`public.hired_vehicle_trips`)
 * ========================================================================== */

export function mapRowToHiredTrip(row: Record<string, any>): HiredVehicleTripRecord {
  const orderIds = toSafeStringArray(row.order_ids);
  const orderNumbers = toSafeStringArray(row.order_numbers);
  const customerNames = toSafeStringArray(row.customer_names);

  return {
    id: String(row.id || ''),
    date: String(row.trip_date || ''),
    vehiclePlate: String(row.vehicle_plate || ''),
    vehicleType: String(row.vehicle_type || '') || undefined,
    driverName: String(row.driver_name || ''),
    driverPhone: String(row.driver_phone || '') || undefined,
    routeName: String(row.route_name || '') || undefined,
    tripNumber: toSafeNumber(row.trip_number, 1),
    orderIds: orderIds.length > 0 ? orderIds : undefined,
    orderNumbers: orderNumbers.length > 0 ? orderNumbers : undefined,
    customerNames: customerNames.length > 0 ? customerNames : undefined,
    dropCount: toSafeNumber(row.drop_count, 0),
    totalUnitsDelivered: toSafeNumber(row.total_units_delivered, 0),
    baseTripRate: toSafeNumber(row.base_trip_rate, 0),
    dropRate: toSafeNumber(row.drop_rate, 0),
    totalDropFee: toSafeNumber(row.total_drop_fee, 0),
    unitRate: toSafeNumber(row.unit_rate, 0),
    totalUnitFee: toSafeNumber(row.total_unit_fee, 0),
    fuelAllowance: toSafeNumber(row.fuel_allowance, 0),
    overtimeOrSpecialFee: toSafeNumber(row.overtime_or_special_fee, 0),
    deductions: toSafeNumber(row.deductions, 0),
    deductionReason: String(row.deduction_reason || '') || undefined,
    grossAmount: toSafeNumber(row.gross_amount, 0),
    taxWithholdingPercent: toSafeNumber(row.tax_withholding_percent, 0),
    taxWithholdingAmount: toSafeNumber(row.tax_withholding_amount, 0),
    netPayout: toSafeNumber(row.net_payout, 0),
    payoutStatus: toSafePayoutStatus(row.payout_status),
    paidAt: String(row.paid_at || '') || undefined,
    paidBy: String(row.paid_by || '') || undefined,
    paymentMethod: String(row.payment_method || '').toLowerCase() === 'cash' ? 'cash' : 'transfer',
    paymentRef: String(row.payment_ref || '') || undefined,
    notes: String(row.notes || '') || undefined,
    isCustomManual: Boolean(row.is_custom_manual),
    syncedToSheets: true,
  };
}

function toHiredTripRow(t: HiredVehicleTripRecord, index = 0): Record<string, any> {
  const id = String(t.id || '').trim() || `trip-${Date.now()}-${index + 1}`;
  return {
    id: id.slice(0, 120),
    trip_date: toSafeDateYmd(t.date),
    vehicle_plate: String(t.vehiclePlate || '').trim(),
    vehicle_type: String(t.vehicleType || '').trim(),
    driver_name: String(t.driverName || '').trim(),
    driver_phone: String(t.driverPhone || '').trim(),
    route_name: String(t.routeName || '').trim(),
    trip_number: Math.round(toSafeNumber(t.tripNumber, 1)),
    order_ids: toSafeStringArray(t.orderIds),
    order_numbers: toSafeStringArray(t.orderNumbers),
    customer_names: toSafeStringArray(t.customerNames),
    drop_count: Math.round(toSafeNumber(t.dropCount, 0)),
    total_units_delivered: toSafeNumber(t.totalUnitsDelivered, 0),
    base_trip_rate: toSafeNumber(t.baseTripRate, 0),
    drop_rate: toSafeNumber(t.dropRate, 0),
    total_drop_fee: toSafeNumber(t.totalDropFee, 0),
    unit_rate: toSafeNumber(t.unitRate, 0),
    total_unit_fee: toSafeNumber(t.totalUnitFee, 0),
    fuel_allowance: toSafeNumber(t.fuelAllowance, 0),
    overtime_or_special_fee: toSafeNumber(t.overtimeOrSpecialFee, 0),
    deductions: toSafeNumber(t.deductions, 0),
    deduction_reason: String(t.deductionReason || ''),
    gross_amount: toSafeNumber(t.grossAmount, 0),
    tax_withholding_percent: toSafeNumber(t.taxWithholdingPercent, 0),
    tax_withholding_amount: toSafeNumber(t.taxWithholdingAmount, 0),
    net_payout: toSafeNumber(t.netPayout, 0),
    payout_status: toSafePayoutStatus(t.payoutStatus),
    paid_at: String(t.paidAt || ''),
    paid_by: String(t.paidBy || ''),
    payment_method: t.paymentMethod === 'cash' ? 'cash' : 'transfer',
    payment_ref: String(t.paymentRef || ''),
    notes: String(t.notes || ''),
    is_custom_manual: Boolean(t.isCustomManual),
    updated_at: new Date().toISOString(),
  };
}

export async function fetchHiredVehicleTripsFromSupabase(): Promise<HiredVehicleTripRecord[]> {
  const supabase = getSupabaseClient();
  if (!supabase) return [];
  const collected: HiredVehicleTripRecord[] = [];
  const pageSize = 1000;
  let offset = 0;
  while (offset < 20000) {
    const { data, error } = await supabase
      .from('hired_vehicle_trips')
      .select('*')
      .order('trip_date', { ascending: false })
      .range(offset, offset + pageSize - 1);
    if (error) throw new Error(error.message || 'ไม่สามารถดึงข้อมูลค่าเที่ยวรถจ้างจาก Supabase ได้');
    const rows = data || [];
    for (const row of rows as Record<string, any>[]) {
      collected.push(mapRowToHiredTrip(row));
    }
    if (rows.length < pageSize) break;
    offset += pageSize;
  }
  return collected;
}

export async function upsertHiredVehicleTripToSupabase(
  trip: HiredVehicleTripRecord
): Promise<HiredVehicleTripRecord> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase ยังไม่ได้เชื่อมต่อ');
  const row = toHiredTripRow(trip);
  const { data, error } = await supabase
    .from('hired_vehicle_trips')
    .upsert(row, { onConflict: 'id' })
    .select('*')
    .maybeSingle();
  if (error) throw new Error(error.message || 'ไม่สามารถบันทึกค่าเที่ยวรถจ้างลง Supabase ได้');
  return data ? mapRowToHiredTrip(data as Record<string, any>) : mapRowToHiredTrip(row);
}

export async function upsertHiredVehicleTripsBatchToSupabase(
  trips: HiredVehicleTripRecord[]
): Promise<number> {
  const supabase = getSupabaseClient();
  if (!supabase || trips.length === 0) return 0;
  const byId = new Map<string, Record<string, any>>();
  for (let i = 0; i < trips.length; i++) {
    const row = toHiredTripRow(trips[i], i);
    byId.set(row.id, row);
  }
  const rows = Array.from(byId.values());
  const chunkSize = 200;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const { error } = await supabase
      .from('hired_vehicle_trips')
      .upsert(rows.slice(i, i + chunkSize), { onConflict: 'id' });
    if (error) throw new Error(error.message || 'ไม่สามารถนำเข้าข้อมูลค่าเที่ยวรถจ้างเข้า Supabase ได้');
  }
  return rows.length;
}

export async function deleteHiredVehicleTripFromSupabase(tripId: string): Promise<number> {
  const cleanId = String(tripId || '').trim();
  if (!cleanId) return 0;
  const supabase = getSupabaseClient();
  if (!supabase) return 0;
  const { data, error } = await supabase
    .from('hired_vehicle_trips')
    .delete()
    .eq('id', cleanId)
    .select('id');
  if (error) throw new Error(error.message || 'ไม่สามารถลบค่าเที่ยวรถจ้างบน Supabase ได้');
  return Array.isArray(data) ? data.length : 0;
}

/* ============================================================================
 * 4. HIRED RATE CONFIG (`public.hired_rate_config`)
 * ========================================================================== */

const DEFAULT_HIRED_RATE_CONFIG_KEY = 'default';

function normalizeWhtPercent(v: unknown): CompletedJobWhtPercent {
  const n = Number(v);
  if (n === 1 || n === 3) return n;
  return 0;
}

export async function fetchHiredRateConfigFromSupabase(): Promise<CompletedJobsRateConfig | null> {
  const supabase = getSupabaseClient();
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('hired_rate_config')
    .select('config_payload')
    .eq('config_key', DEFAULT_HIRED_RATE_CONFIG_KEY)
    .maybeSingle();

  if (error || !data || !data.config_payload || typeof data.config_payload !== 'object') {
    return null;
  }

  const p = data.config_payload as Record<string, any>;
  return {
    globalRatePerPack: toSafeNumber(p.globalRatePerPack, 5),
    globalWhtPercent: normalizeWhtPercent(p.globalWhtPercent),
    driverRates: p.driverRates && typeof p.driverRates === 'object' ? p.driverRates : {},
    driverWht: p.driverWht && typeof p.driverWht === 'object' ? p.driverWht : {},
    rowRateOverrides:
      p.rowRateOverrides && typeof p.rowRateOverrides === 'object' ? p.rowRateOverrides : {},
    skuMapping: p.skuMapping && typeof p.skuMapping === 'object' ? p.skuMapping : undefined,
  };
}

export async function saveHiredRateConfigToSupabase(
  config: CompletedJobsRateConfig
): Promise<boolean> {
  const supabase = getSupabaseClient();
  if (!supabase) return false;
  const { error } = await supabase.from('hired_rate_config').upsert(
    {
      config_key: DEFAULT_HIRED_RATE_CONFIG_KEY,
      config_payload: {
        globalRatePerPack: toSafeNumber(config.globalRatePerPack, 5),
        globalWhtPercent: normalizeWhtPercent(config.globalWhtPercent),
        driverRates: config.driverRates || {},
        driverWht: config.driverWht || {},
        rowRateOverrides: config.rowRateOverrides || {},
        skuMapping: config.skuMapping || undefined,
      },
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'config_key' }
  );
  if (error) throw new Error(error.message || 'ไม่สามารถบันทึกเรทค่ารถจ้างลง Supabase ได้');
  return true;
}

/* ============================================================================
 * 5. HIRED TRANSFER SLIPS (`public.hired_transfer_slips`)
 * ========================================================================== */

export function mapRowToHiredTransferSlip(row: Record<string, any>): HiredTransferSlip {
  return {
    id: String(row.id || ''),
    workDate: String(row.work_date || ''),
    category: toSafeSlipCategory(row.category),
    driverName: String(row.driver_name || ''),
    note: String(row.note || ''),
    fileId: String(row.file_id || ''),
    imageUrl: toSafeUrl(row.image_url),
    webViewLink: toSafeUrl(row.web_view_link),
    uploadedAt: row.uploaded_at ? String(row.uploaded_at) : new Date().toISOString(),
    uploadedBy: String(row.uploaded_by || ''),
  };
}

function toHiredTransferSlipRow(s: HiredTransferSlip, index = 0): Record<string, any> {
  const id = String(s.id || '').trim() || `slip-${Date.now()}-${index + 1}`;
  return {
    id: id.slice(0, 120),
    work_date: toSafeDateYmd(s.workDate),
    category: toSafeSlipCategory(s.category),
    driver_name: String(s.driverName || '').trim(),
    note: String(s.note || ''),
    file_id: String(s.fileId || '').trim(),
    image_url: toSafeUrl(s.imageUrl),
    web_view_link: toSafeUrl(s.webViewLink),
    uploaded_at: toSafeIso(s.uploadedAt) || new Date().toISOString(),
    uploaded_by: String(s.uploadedBy || '').trim(),
  };
}

export async function fetchHiredTransferSlipsFromSupabase(): Promise<HiredTransferSlip[]> {
  const supabase = getSupabaseClient();
  if (!supabase) return [];
  const collected: HiredTransferSlip[] = [];
  const pageSize = 1000;
  let offset = 0;
  while (offset < 20000) {
    const { data, error } = await supabase
      .from('hired_transfer_slips')
      .select('*')
      .order('work_date', { ascending: false })
      .order('uploaded_at', { ascending: false })
      .range(offset, offset + pageSize - 1);
    if (error) throw new Error(error.message || 'ไม่สามารถดึงสลิปโอนค่ารถจ้างจาก Supabase ได้');
    const rows = data || [];
    for (const row of rows as Record<string, any>[]) {
      collected.push(mapRowToHiredTransferSlip(row));
    }
    if (rows.length < pageSize) break;
    offset += pageSize;
  }
  return collected;
}

export async function upsertHiredTransferSlipsBatchToSupabase(
  slips: HiredTransferSlip[]
): Promise<number> {
  const supabase = getSupabaseClient();
  if (!supabase || slips.length === 0) return 0;
  const byId = new Map<string, Record<string, any>>();
  for (let i = 0; i < slips.length; i++) {
    const row = toHiredTransferSlipRow(slips[i], i);
    byId.set(row.id, row);
  }
  const rows = Array.from(byId.values());
  const chunkSize = 200;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const { error } = await supabase
      .from('hired_transfer_slips')
      .upsert(rows.slice(i, i + chunkSize), { onConflict: 'id' });
    if (error) throw new Error(error.message || 'ไม่สามารถบันทึกสลิปโอนค่ารถจ้างเข้า Supabase ได้');
  }
  return rows.length;
}

export async function upsertHiredTransferSlipToSupabase(slip: HiredTransferSlip): Promise<void> {
  await upsertHiredTransferSlipsBatchToSupabase([slip]);
}

export async function deleteHiredTransferSlipFromSupabase(slipId: string): Promise<boolean> {
  const cleanId = String(slipId || '').trim();
  if (!cleanId) return false;
  const supabase = getSupabaseClient();
  if (!supabase) return false;
  const { error } = await supabase.from('hired_transfer_slips').delete().eq('id', cleanId);
  if (error) throw new Error(error.message || 'ไม่สามารถลบสลิปโอนค่ารถจ้างบน Supabase ได้');
  return true;
}

/* ============================================================================
 * 6-8. PARTNER DEPOSIT VEHICLES, DEDUCTIONS & WITHDRAWALS
 * ========================================================================== */

export function mapRowToPartnerDepositVehicle(row: Record<string, any>): PartnerDepositVehicle {
  return {
    vehicleId: String(row.vehicle_id || ''),
    licensePlate: String(row.license_plate || ''),
    driverName: String(row.driver_name || ''),
    phone: String(row.phone || ''),
    startDate: String(row.start_date || ''),
    monthlyDeduction: toSafeNumber(row.monthly_deduction, 2500),
    targetAmount: toSafeNumber(row.target_amount, 30000),
    status: toSafePartnerDepositStatus(row.status),
    notes: String(row.notes || '') || undefined,
    fleetVehicleId: String(row.fleet_vehicle_id || '') || undefined,
    syncedToSheets: true,
  };
}

function toPartnerDepositVehicleRow(v: PartnerDepositVehicle, index = 0): Record<string, any> {
  const id = String(v.vehicleId || '').trim() || `V${String(index + 1).padStart(3, '0')}`;
  return {
    vehicle_id: id.slice(0, 120),
    license_plate: String(v.licensePlate || '').trim(),
    driver_name: String(v.driverName || '').trim(),
    phone: String(v.phone || '').trim(),
    start_date: String(v.startDate || '').trim(),
    monthly_deduction: toSafeNumber(v.monthlyDeduction, 2500),
    target_amount: toSafeNumber(v.targetAmount, 30000),
    status: toSafePartnerDepositStatus(v.status),
    notes: String(v.notes || ''),
    fleet_vehicle_id: String(v.fleetVehicleId || '').trim(),
    updated_at: new Date().toISOString(),
  };
}

export function mapRowToPartnerDepositDeduction(row: Record<string, any>): PartnerDepositDeduction {
  return {
    deductionId: String(row.deduction_id || ''),
    vehicleId: String(row.vehicle_id || ''),
    monthYear: String(row.month_year || ''),
    date: String(row.deduction_date || ''),
    amount: toSafeNumber(row.amount, 0),
    notes: String(row.notes || '') || undefined,
    syncedToSheets: true,
  };
}

function toPartnerDepositDeductionRow(d: PartnerDepositDeduction, index = 0): Record<string, any> {
  const id = String(d.deductionId || '').trim() || `D-${Date.now()}-${index + 1}`;
  return {
    deduction_id: id.slice(0, 120),
    vehicle_id: String(d.vehicleId || '').trim(),
    month_year: String(d.monthYear || '').trim(),
    deduction_date: toSafeDateYmd(d.date),
    amount: toSafeNumber(d.amount, 0),
    notes: String(d.notes || ''),
    updated_at: new Date().toISOString(),
  };
}

export function mapRowToPartnerDepositWithdrawal(
  row: Record<string, any>
): PartnerDepositWithdrawal {
  return {
    withdrawalId: String(row.withdrawal_id || ''),
    vehicleId: String(row.vehicle_id || ''),
    date: String(row.withdrawal_date || ''),
    amount: toSafeNumber(row.amount, 0),
    reason: String(row.reason || ''),
    notes: String(row.notes || '') || undefined,
    syncedToSheets: true,
  };
}

function toPartnerDepositWithdrawalRow(
  w: PartnerDepositWithdrawal,
  index = 0
): Record<string, any> {
  const id = String(w.withdrawalId || '').trim() || `W-${Date.now()}-${index + 1}`;
  return {
    withdrawal_id: id.slice(0, 120),
    vehicle_id: String(w.vehicleId || '').trim(),
    withdrawal_date: toSafeDateYmd(w.date),
    amount: toSafeNumber(w.amount, 0),
    reason: String(w.reason || ''),
    notes: String(w.notes || ''),
    updated_at: new Date().toISOString(),
  };
}

function toSafePartnerLoanStatus(raw: unknown): PartnerCompanyLoanStatus {
  const s = String(raw || '').trim();
  if (s === 'ชำระครบแล้ว' || s === 'ยกเลิก') return s;
  return 'กำลังผ่อนชำระ';
}

export function mapRowToPartnerCompanyLoan(row: Record<string, any>): PartnerCompanyLoan {
  const principalAmount = toSafeNumber(row.principal_amount, 0);
  const interestAmount = toSafeNumber(row.interest_amount, 0);
  const rawTotal = toSafeNumber(row.total_repayable, principalAmount + interestAmount);
  return {
    loanId: String(row.loan_id || ''),
    vehicleId: String(row.vehicle_id || ''),
    loanDate: String(row.loan_date || ''),
    principalAmount,
    interestAmount,
    totalRepayable: rawTotal > 0 ? rawTotal : principalAmount + interestAmount,
    monthlyInstallment: toSafeOptionalNumber(row.monthly_installment),
    reason: String(row.reason || ''),
    status: toSafePartnerLoanStatus(row.status),
    notes: String(row.notes || '') || undefined,
    createdBy: String(row.created_by || '') || undefined,
    createdAt: row.created_at ? String(row.created_at) : undefined,
    syncedToSheets: true,
  };
}

function toPartnerCompanyLoanRow(l: PartnerCompanyLoan, index = 0): Record<string, any> {
  const id = String(l.loanId || '').trim() || `L-${Date.now()}-${index + 1}`;
  const principal = Math.max(0, toSafeNumber(l.principalAmount, 0));
  const interest = Math.max(0, toSafeNumber(l.interestAmount, 0));
  const totalRepayable = Math.max(principal, toSafeNumber(l.totalRepayable, principal + interest));
  return {
    loan_id: id.slice(0, 120),
    vehicle_id: String(l.vehicleId || '').trim(),
    loan_date: toSafeDateYmd(l.loanDate),
    principal_amount: principal,
    interest_amount: interest,
    total_repayable: totalRepayable,
    monthly_installment:
      l.monthlyInstallment !== undefined && l.monthlyInstallment !== null && Number.isFinite(Number(l.monthlyInstallment))
        ? Math.max(0, Number(l.monthlyInstallment))
        : null,
    reason: String(l.reason || '').trim(),
    status: toSafePartnerLoanStatus(l.status),
    notes: String(l.notes || ''),
    created_by: String(l.createdBy || ''),
    created_at: toSafeIso(l.createdAt) || new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
}

export function mapRowToPartnerLoanRepayment(row: Record<string, any>): PartnerLoanRepayment {
  return {
    repaymentId: String(row.repayment_id || ''),
    loanId: String(row.loan_id || ''),
    vehicleId: String(row.vehicle_id || ''),
    monthYear: String(row.month_year || ''),
    date: String(row.repayment_date || ''),
    amount: toSafeNumber(row.amount, 0),
    linkedDeductionId: String(row.linked_deduction_id || '') || undefined,
    notes: String(row.notes || '') || undefined,
    syncedToSheets: true,
  };
}

function toPartnerLoanRepaymentRow(r: PartnerLoanRepayment, index = 0): Record<string, any> {
  const id = String(r.repaymentId || '').trim() || `LR-${Date.now()}-${index + 1}`;
  return {
    repayment_id: id.slice(0, 120),
    loan_id: String(r.loanId || '').trim(),
    vehicle_id: String(r.vehicleId || '').trim(),
    month_year: String(r.monthYear || '').trim(),
    repayment_date: toSafeDateYmd(r.date),
    amount: Math.max(0, toSafeNumber(r.amount, 0)),
    linked_deduction_id: String(r.linkedDeductionId || '').trim(),
    notes: String(r.notes || ''),
    updated_at: new Date().toISOString(),
  };
}

export async function fetchPartnerDepositDataFromSupabase(): Promise<{
  vehicles: PartnerDepositVehicle[];
  deductions: PartnerDepositDeduction[];
  withdrawals: PartnerDepositWithdrawal[];
  loans: PartnerCompanyLoan[];
  loanRepayments: PartnerLoanRepayment[];
  loanTablesMissing?: boolean;
}> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    return { vehicles: [], deductions: [], withdrawals: [], loans: [], loanRepayments: [] };
  }

  const [vRes, dRes, wRes, lRes, lrRes] = await Promise.all([
    supabase.from('partner_deposit_vehicles').select('*').order('vehicle_id', { ascending: true }),
    supabase
      .from('partner_deposit_deductions')
      .select('*')
      .order('deduction_date', { ascending: false }),
    supabase
      .from('partner_deposit_withdrawals')
      .select('*')
      .order('withdrawal_date', { ascending: false }),
    supabase
      .from('partner_company_loans')
      .select('*')
      .order('loan_date', { ascending: true }),
    supabase
      .from('partner_loan_repayments')
      .select('*')
      .order('repayment_date', { ascending: false }),
  ]);

  if (vRes.error) throw new Error(vRes.error.message || 'ไม่สามารถดึงทะเบียนเงินประกันรถร่วมได้');
  if (dRes.error) throw new Error(dRes.error.message || 'ไม่สามารถดึงประวัติหักเงินประกันรถร่วมได้');
  if (wRes.error) throw new Error(wRes.error.message || 'ไม่สามารถดึงประวัติเบิกเงินประกันรถร่วมได้');

  const loanTablesMissing =
    (lRes.error && isMissingTableError(lRes.error)) ||
    (lrRes.error && isMissingTableError(lrRes.error)) ||
    false;

  const loans =
    !lRes.error && Array.isArray(lRes.data)
      ? lRes.data.map((r: Record<string, any>) => mapRowToPartnerCompanyLoan(r))
      : [];
  const loanRepayments =
    !lrRes.error && Array.isArray(lrRes.data)
      ? lrRes.data.map((r: Record<string, any>) => mapRowToPartnerLoanRepayment(r))
      : [];

  return {
    vehicles: (vRes.data || []).map((r: Record<string, any>) => mapRowToPartnerDepositVehicle(r)),
    deductions: (dRes.data || []).map((r: Record<string, any>) => mapRowToPartnerDepositDeduction(r)),
    withdrawals: (wRes.data || []).map((r: Record<string, any>) => mapRowToPartnerDepositWithdrawal(r)),
    loans,
    loanRepayments,
    loanTablesMissing,
  };
}

export async function upsertPartnerDepositVehicleToSupabase(
  v: PartnerDepositVehicle
): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) return;
  const { error } = await supabase
    .from('partner_deposit_vehicles')
    .upsert(toPartnerDepositVehicleRow(v), { onConflict: 'vehicle_id' });
  if (error) throw new Error(error.message || 'ไม่สามารถบันทึกทะเบียนเงินประกันรถร่วมลง Supabase ได้');
}

export async function upsertPartnerDepositVehiclesBatchToSupabase(
  vehicles: PartnerDepositVehicle[]
): Promise<number> {
  const supabase = getSupabaseClient();
  if (!supabase || vehicles.length === 0) return 0;
  const byId = new Map<string, Record<string, any>>();
  for (let i = 0; i < vehicles.length; i++) {
    const row = toPartnerDepositVehicleRow(vehicles[i], i);
    byId.set(row.vehicle_id, row);
  }
  const rows = Array.from(byId.values());
  const chunkSize = 200;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const { error } = await supabase
      .from('partner_deposit_vehicles')
      .upsert(rows.slice(i, i + chunkSize), { onConflict: 'vehicle_id' });
    if (error) throw new Error(error.message || 'ไม่สามารถนำเข้าทะเบียนเงินประกันรถร่วมเข้า Supabase ได้');
  }
  return rows.length;
}

export async function deletePartnerDepositVehicleFromSupabase(vehicleId: string): Promise<void> {
  const cleanId = String(vehicleId || '').trim();
  if (!cleanId) return;
  const supabase = getSupabaseClient();
  if (!supabase) return;
  const { error } = await supabase
    .from('partner_deposit_vehicles')
    .delete()
    .eq('vehicle_id', cleanId);
  if (error) throw new Error(error.message || 'ไม่สามารถลบทะเบียนเงินประกันรถร่วมบน Supabase ได้');
}

export async function deletePartnerDepositHistoryForVehicleFromSupabase(
  vehicleId: string
): Promise<void> {
  const cleanId = String(vehicleId || '').trim();
  if (!cleanId) return;
  const supabase = getSupabaseClient();
  if (!supabase) return;
  const [dRes, wRes, lRes, lrRes] = await Promise.all([
    supabase.from('partner_deposit_deductions').delete().eq('vehicle_id', cleanId),
    supabase.from('partner_deposit_withdrawals').delete().eq('vehicle_id', cleanId),
    supabase.from('partner_company_loans').delete().eq('vehicle_id', cleanId),
    supabase.from('partner_loan_repayments').delete().eq('vehicle_id', cleanId),
  ]);
  if (dRes.error) throw new Error(dRes.error.message || 'ไม่สามารถลบประวัติหักเงินประกันรถร่วมได้');
  if (wRes.error) throw new Error(wRes.error.message || 'ไม่สามารถลบประวัติเบิกเงินประกันรถร่วมได้');
  if (lRes.error && !isMissingTableError(lRes.error)) {
    throw new Error(lRes.error.message || 'ไม่สามารถลบประวัติสัญญาเงินกู้รถร่วมได้');
  }
  if (lrRes.error && !isMissingTableError(lrRes.error)) {
    throw new Error(lrRes.error.message || 'ไม่สามารถลบประวัติชำระเงินกู้รถร่วมได้');
  }
}

export async function upsertPartnerDepositDeductionToSupabase(
  d: PartnerDepositDeduction
): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) return;
  const { error } = await supabase
    .from('partner_deposit_deductions')
    .upsert(toPartnerDepositDeductionRow(d), { onConflict: 'deduction_id' });
  if (error) throw new Error(error.message || 'ไม่สามารถบันทึกหักเงินประกันรถร่วมลง Supabase ได้');
}

export async function upsertPartnerDepositDeductionsBatchToSupabase(
  deductions: PartnerDepositDeduction[]
): Promise<number> {
  const supabase = getSupabaseClient();
  if (!supabase || deductions.length === 0) return 0;
  const byId = new Map<string, Record<string, any>>();
  for (let i = 0; i < deductions.length; i++) {
    const row = toPartnerDepositDeductionRow(deductions[i], i);
    byId.set(row.deduction_id, row);
  }
  const rows = Array.from(byId.values());
  const chunkSize = 200;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const { error } = await supabase
      .from('partner_deposit_deductions')
      .upsert(rows.slice(i, i + chunkSize), { onConflict: 'deduction_id' });
    if (error) throw new Error(error.message || 'ไม่สามารถนำเข้าประวัติหักเงินประกันรถร่วมเข้า Supabase ได้');
  }
  return rows.length;
}

export async function deletePartnerDepositDeductionFromSupabase(deductionId: string): Promise<void> {
  const cleanId = String(deductionId || '').trim();
  if (!cleanId) return;
  const supabase = getSupabaseClient();
  if (!supabase) return;
  const { error } = await supabase
    .from('partner_deposit_deductions')
    .delete()
    .eq('deduction_id', cleanId);
  if (error) throw new Error(error.message || 'ไม่สามารถลบรายการหักเงินประกันรถร่วมได้');
}

export async function upsertPartnerDepositWithdrawalToSupabase(
  w: PartnerDepositWithdrawal
): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) return;
  const { error } = await supabase
    .from('partner_deposit_withdrawals')
    .upsert(toPartnerDepositWithdrawalRow(w), { onConflict: 'withdrawal_id' });
  if (error) throw new Error(error.message || 'ไม่สามารถบันทึกการเบิกเงินประกันรถร่วมลง Supabase ได้');
}

export async function upsertPartnerDepositWithdrawalsBatchToSupabase(
  withdrawals: PartnerDepositWithdrawal[]
): Promise<number> {
  const supabase = getSupabaseClient();
  if (!supabase || withdrawals.length === 0) return 0;
  const byId = new Map<string, Record<string, any>>();
  for (let i = 0; i < withdrawals.length; i++) {
    const row = toPartnerDepositWithdrawalRow(withdrawals[i], i);
    byId.set(row.withdrawal_id, row);
  }
  const rows = Array.from(byId.values());
  const chunkSize = 200;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const { error } = await supabase
      .from('partner_deposit_withdrawals')
      .upsert(rows.slice(i, i + chunkSize), { onConflict: 'withdrawal_id' });
    if (error) throw new Error(error.message || 'ไม่สามารถนำเข้าประวัติเบิกเงินประกันรถร่วมเข้า Supabase ได้');
  }
  return rows.length;
}

export async function deletePartnerDepositWithdrawalFromSupabase(
  withdrawalId: string
): Promise<void> {
  const cleanId = String(withdrawalId || '').trim();
  if (!cleanId) return;
  const supabase = getSupabaseClient();
  if (!supabase) return;
  const { error } = await supabase
    .from('partner_deposit_withdrawals')
    .delete()
    .eq('withdrawal_id', cleanId);
  if (error) throw new Error(error.message || 'ไม่สามารถลบรายการเบิกเงินประกันรถร่วมได้');
}

export async function upsertPartnerCompanyLoanToSupabase(
  loan: PartnerCompanyLoan
): Promise<{ tableMissing?: boolean }> {
  const supabase = getSupabaseClient();
  if (!supabase) return {};
  const { error } = await supabase
    .from('partner_company_loans')
    .upsert(toPartnerCompanyLoanRow(loan), { onConflict: 'loan_id' });
  if (error) {
    if (isMissingTableError(error)) return { tableMissing: true };
    throw new Error(error.message || 'ไม่สามารถบันทึกสัญญาเงินกู้รถร่วมลง Supabase ได้');
  }
  return {};
}

export async function deletePartnerCompanyLoanFromSupabase(
  loanId: string
): Promise<{ tableMissing?: boolean }> {
  const cleanId = String(loanId || '').trim();
  if (!cleanId) return {};
  const supabase = getSupabaseClient();
  if (!supabase) return {};
  const [repRes, loanRes] = await Promise.all([
    supabase.from('partner_loan_repayments').delete().eq('loan_id', cleanId),
    supabase.from('partner_company_loans').delete().eq('loan_id', cleanId),
  ]);
  if (
    (repRes.error && isMissingTableError(repRes.error)) ||
    (loanRes.error && isMissingTableError(loanRes.error))
  ) {
    return { tableMissing: true };
  }
  if (repRes.error) throw new Error(repRes.error.message || 'ไม่สามารถลบประวัติชำระของสัญญาเงินกู้ได้');
  if (loanRes.error) throw new Error(loanRes.error.message || 'ไม่สามารถลบสัญญาเงินกู้รถร่วมได้');
  return {};
}

export async function upsertPartnerLoanRepaymentsBatchToSupabase(
  repayments: PartnerLoanRepayment[]
): Promise<{ count: number; tableMissing?: boolean }> {
  const supabase = getSupabaseClient();
  if (!supabase || repayments.length === 0) return { count: 0 };
  const rows = repayments.map((r, i) => toPartnerLoanRepaymentRow(r, i));
  const { error } = await supabase
    .from('partner_loan_repayments')
    .upsert(rows, { onConflict: 'repayment_id' });
  if (error) {
    if (isMissingTableError(error)) return { count: 0, tableMissing: true };
    throw new Error(error.message || 'ไม่สามารถบันทึกรายการชำระเงินกู้รถร่วมลง Supabase ได้');
  }
  return { count: rows.length };
}

export async function deletePartnerLoanRepaymentFromSupabase(
  repaymentId: string
): Promise<{ tableMissing?: boolean }> {
  const cleanId = String(repaymentId || '').trim();
  if (!cleanId) return {};
  const supabase = getSupabaseClient();
  if (!supabase) return {};
  const { error } = await supabase
    .from('partner_loan_repayments')
    .delete()
    .eq('repayment_id', cleanId);
  if (error) {
    if (isMissingTableError(error)) return { tableMissing: true };
    throw new Error(error.message || 'ไม่สามารถลบรายการชำระเงินกู้รถร่วมได้');
  }
  return {};
}

/* ============================================================================
 * 9. DAILY ROUTE SCHEDULES (`public.daily_route_schedules`)
 * ========================================================================== */

export function mapRowToDailyRouteSchedule(row: Record<string, any>): DailyRouteSchedule {
  const additional = toSafeStringArray(row.additional_customer_ids);
  const selfSwitched = toSafeStringArray(row.self_switched_route_ids);
  const plannedBefore = toSafeStringArray(row.planned_route_ids_before_switch);

  return {
    date: String(row.schedule_date || ''),
    routeIds: toSafeStringArray(row.route_ids),
    notes: String(row.notes || '') || undefined,
    assignedSales: String(row.assigned_sales || '') || undefined,
    additionalCustomerIds: additional.length > 0 ? additional : undefined,
    selfSwitchedRouteIds: selfSwitched.length > 0 ? selfSwitched : undefined,
    plannedRouteIdsBeforeSwitch: plannedBefore.length > 0 ? plannedBefore : undefined,
    updatedBy: String(row.updated_by || '') || undefined,
    updatedAt: row.updated_at ? String(row.updated_at) : undefined,
  };
}

function toDailyRouteScheduleRow(s: DailyRouteSchedule): Record<string, any> | null {
  const dateStr = toSafeDateYmd(s.date);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  return {
    schedule_date: dateStr,
    route_ids: toSafeStringArray(s.routeIds),
    notes: String(s.notes || ''),
    assigned_sales: String(s.assignedSales || ''),
    additional_customer_ids: toSafeStringArray(s.additionalCustomerIds),
    self_switched_route_ids: toSafeStringArray(s.selfSwitchedRouteIds),
    planned_route_ids_before_switch: toSafeStringArray(s.plannedRouteIdsBeforeSwitch),
    updated_by: String(s.updatedBy || ''),
    updated_at: toSafeIso(s.updatedAt) || new Date().toISOString(),
  };
}

export async function fetchDailyRouteSchedulesFromSupabase(): Promise<
  Record<string, DailyRouteSchedule>
> {
  const supabase = getSupabaseClient();
  if (!supabase) return {};
  const map: Record<string, DailyRouteSchedule> = {};
  const pageSize = 1000;
  let offset = 0;
  while (offset < 20000) {
    const { data, error } = await supabase
      .from('daily_route_schedules')
      .select('*')
      .order('schedule_date', { ascending: false })
      .range(offset, offset + pageSize - 1);
    if (error) throw new Error(error.message || 'ไม่สามารถดึงแผนสายวิ่งประจำวันจาก Supabase ได้');
    const rows = data || [];
    for (const row of rows as Record<string, any>[]) {
      const sched = mapRowToDailyRouteSchedule(row);
      if (sched.date) map[sched.date] = sched;
    }
    if (rows.length < pageSize) break;
    offset += pageSize;
  }
  return map;
}

export async function upsertDailyRouteScheduleToSupabase(
  schedule: DailyRouteSchedule
): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) return;
  const row = toDailyRouteScheduleRow(schedule);
  if (!row) return;
  const { error } = await supabase
    .from('daily_route_schedules')
    .upsert(row, { onConflict: 'schedule_date' });
  if (error) throw new Error(error.message || 'ไม่สามารถบันทึกแผนสายวิ่งประจำวันลง Supabase ได้');
}

export async function upsertBatchDailyRouteSchedulesToSupabase(
  schedules: DailyRouteSchedule[]
): Promise<number> {
  const supabase = getSupabaseClient();
  if (!supabase || schedules.length === 0) return 0;
  const byDate = new Map<string, Record<string, any>>();
  for (const s of schedules) {
    const row = toDailyRouteScheduleRow(s);
    if (row) byDate.set(row.schedule_date, row);
  }
  const rows = Array.from(byDate.values());
  const chunkSize = 200;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const { error } = await supabase
      .from('daily_route_schedules')
      .upsert(rows.slice(i, i + chunkSize), { onConflict: 'schedule_date' });
    if (error) throw new Error(error.message || 'ไม่สามารถบันทึกแผนสายวิ่งแบบกลุ่มลง Supabase ได้');
  }
  return rows.length;
}

export async function deleteDailyRouteScheduleFromSupabase(date: string): Promise<void> {
  const cleanDate = toSafeDateYmd(date);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) return;
  const supabase = getSupabaseClient();
  if (!supabase) return;
  const { error } = await supabase
    .from('daily_route_schedules')
    .delete()
    .eq('schedule_date', cleanDate);
  if (error) throw new Error(error.message || 'ไม่สามารถลบแผนสายวิ่งประจำวันบน Supabase ได้');
}

/* ============================================================================
 * 10. ROUTE SCHEDULE HISTORY (`public.route_schedule_history`)
 * ========================================================================== */

export function mapRowToRouteScheduleHistory(row: Record<string, any>): RouteScheduleHistoryEntry {
  return {
    id: String(row.id || ''),
    timestamp: row.changed_at ? String(row.changed_at) : new Date().toISOString(),
    targetDate: String(row.target_date || ''),
    actionType: (String(row.action_type || 'update_daily') as RouteScheduleActionType),
    changedBy: String(row.changed_by || ''),
    changedByRole: String(row.changed_by_role || ''),
    previousRouteIds: toSafeStringArray(row.previous_route_ids),
    previousRouteNames: String(row.previous_route_names || ''),
    newRouteIds: toSafeStringArray(row.new_route_ids),
    newRouteNames: String(row.new_route_names || ''),
    notes: String(row.notes || '') || undefined,
  };
}

function toRouteScheduleHistoryRow(
  entry: RouteScheduleHistoryEntry,
  index = 0
): Record<string, any> {
  const id = String(entry.id || '').trim() || `hist-${Date.now()}-${index + 1}`;
  return {
    id: id.slice(0, 120),
    changed_at: toSafeIso(entry.timestamp) || new Date().toISOString(),
    target_date: String(entry.targetDate || ''),
    action_type: String(entry.actionType || 'update_daily'),
    changed_by: String(entry.changedBy || ''),
    changed_by_role: String(entry.changedByRole || ''),
    previous_route_ids: toSafeStringArray(entry.previousRouteIds),
    previous_route_names: String(entry.previousRouteNames || ''),
    new_route_ids: toSafeStringArray(entry.newRouteIds),
    new_route_names: String(entry.newRouteNames || ''),
    notes: String(entry.notes || ''),
  };
}

export async function fetchRouteScheduleHistoryFromSupabase(): Promise<
  RouteScheduleHistoryEntry[]
> {
  const supabase = getSupabaseClient();
  if (!supabase) return [];
  const collected: RouteScheduleHistoryEntry[] = [];
  const pageSize = 1000;
  let offset = 0;
  while (offset < 20000) {
    const { data, error } = await supabase
      .from('route_schedule_history')
      .select('*')
      .order('changed_at', { ascending: false })
      .range(offset, offset + pageSize - 1);
    if (error) throw new Error(error.message || 'ไม่สามารถดึงประวัติการแก้ไขแผนสายวิ่งได้');
    const rows = data || [];
    for (const row of rows as Record<string, any>[]) {
      collected.push(mapRowToRouteScheduleHistory(row));
    }
    if (rows.length < pageSize) break;
    offset += pageSize;
  }
  return collected;
}

export async function appendRouteScheduleHistoryToSupabase(
  entry: RouteScheduleHistoryEntry
): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) return;
  const { error } = await supabase
    .from('route_schedule_history')
    .upsert(toRouteScheduleHistoryRow(entry), { onConflict: 'id' });
  if (error) throw new Error(error.message || 'ไม่สามารถบันทึกประวัติแผนสายวิ่งลง Supabase ได้');
}

export async function upsertRouteScheduleHistoryBatchToSupabase(
  entries: RouteScheduleHistoryEntry[]
): Promise<number> {
  const supabase = getSupabaseClient();
  if (!supabase || entries.length === 0) return 0;
  const byId = new Map<string, Record<string, any>>();
  for (let i = 0; i < entries.length; i++) {
    const row = toRouteScheduleHistoryRow(entries[i], i);
    byId.set(row.id, row);
  }
  const rows = Array.from(byId.values());
  const chunkSize = 200;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const { error } = await supabase
      .from('route_schedule_history')
      .upsert(rows.slice(i, i + chunkSize), { onConflict: 'id' });
    if (error) throw new Error(error.message || 'ไม่สามารถนำเข้าประวัติแผนสายวิ่งเข้า Supabase ได้');
  }
  return rows.length;
}

/* ============================================================================
 * 11. SINGLE-CHANNEL SUPABASE REALTIME SUBSCRIPTION FOR ALL 10 LOGISTICS TABLES
 * ========================================================================== */

export type LogisticsRealtimeEventType = 'INSERT' | 'UPDATE' | 'DELETE';

export interface LogisticsRealtimeCallbacks {
  onFleetVehicleEvent?: (
    type: LogisticsRealtimeEventType,
    vehicle?: FleetVehicle,
    deletedId?: string
  ) => void;
  onMaintenanceEvent?: (
    type: LogisticsRealtimeEventType,
    record?: VehicleMaintenanceRecord,
    deletedId?: string
  ) => void;
  onHiredTripEvent?: (
    type: LogisticsRealtimeEventType,
    trip?: HiredVehicleTripRecord,
    deletedId?: string
  ) => void;
  onPartnerDeductionEvent?: (
    type: LogisticsRealtimeEventType,
    deduction?: PartnerDepositDeduction,
    deletedId?: string
  ) => void;
  onPartnerWithdrawalEvent?: (
    type: LogisticsRealtimeEventType,
    withdrawal?: PartnerDepositWithdrawal,
    deletedId?: string
  ) => void;
  onPartnerLoanEvent?: (
    type: LogisticsRealtimeEventType,
    loan?: PartnerCompanyLoan,
    deletedId?: string
  ) => void;
  onPartnerLoanRepaymentEvent?: (
    type: LogisticsRealtimeEventType,
    repayment?: PartnerLoanRepayment,
    deletedId?: string
  ) => void;
  onDailyScheduleEvent?: (
    type: LogisticsRealtimeEventType,
    schedule?: DailyRouteSchedule,
    deletedDate?: string
  ) => void;
  onScheduleHistoryEvent?: (
    type: LogisticsRealtimeEventType,
    entry?: RouteScheduleHistoryEntry,
    deletedId?: string
  ) => void;
  onHiredTransferSlipEvent?: (
    type: LogisticsRealtimeEventType,
    slip?: HiredTransferSlip,
    deletedId?: string
  ) => void;
  onHiredRateConfigChange?: () => void;
  onStatusChange?: (status: string) => void;
}

export function subscribeLogisticsRealtime(callbacks: LogisticsRealtimeCallbacks): () => void {
  const supabase = getSupabaseClient();
  if (!supabase || !isSupabaseConfigured) {
    return () => {};
  }

  let disposed = false;
  const channelName = `logistics-db-live-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const channel: RealtimeChannel = supabase
    .channel(channelName)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'fleet_vehicles' },
      (payload) => {
        if (disposed || !callbacks.onFleetVehicleEvent) return;
        const type = payload.eventType as LogisticsRealtimeEventType;
        if (type === 'DELETE') {
          const id = String((payload.old as Record<string, any>)?.id || '').trim();
          if (id) callbacks.onFleetVehicleEvent('DELETE', undefined, id);
        } else if (payload.new && typeof payload.new === 'object') {
          callbacks.onFleetVehicleEvent(type, mapRowToFleetVehicle(payload.new as Record<string, any>));
        }
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'vehicle_maintenance' },
      (payload) => {
        if (disposed || !callbacks.onMaintenanceEvent) return;
        const type = payload.eventType as LogisticsRealtimeEventType;
        if (type === 'DELETE') {
          const id = String((payload.old as Record<string, any>)?.id || '').trim();
          if (id) callbacks.onMaintenanceEvent('DELETE', undefined, id);
        } else if (payload.new && typeof payload.new === 'object') {
          callbacks.onMaintenanceEvent(type, mapRowToMaintenance(payload.new as Record<string, any>));
        }
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'hired_vehicle_trips' },
      (payload) => {
        if (disposed || !callbacks.onHiredTripEvent) return;
        const type = payload.eventType as LogisticsRealtimeEventType;
        if (type === 'DELETE') {
          const id = String((payload.old as Record<string, any>)?.id || '').trim();
          if (id) callbacks.onHiredTripEvent('DELETE', undefined, id);
        } else if (payload.new && typeof payload.new === 'object') {
          callbacks.onHiredTripEvent(type, mapRowToHiredTrip(payload.new as Record<string, any>));
        }
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'partner_deposit_deductions' },
      (payload) => {
        if (disposed || !callbacks.onPartnerDeductionEvent) return;
        const type = payload.eventType as LogisticsRealtimeEventType;
        if (type === 'DELETE') {
          const id = String((payload.old as Record<string, any>)?.deduction_id || '').trim();
          if (id) callbacks.onPartnerDeductionEvent('DELETE', undefined, id);
        } else if (payload.new && typeof payload.new === 'object') {
          callbacks.onPartnerDeductionEvent(
            type,
            mapRowToPartnerDepositDeduction(payload.new as Record<string, any>)
          );
        }
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'partner_deposit_withdrawals' },
      (payload) => {
        if (disposed || !callbacks.onPartnerWithdrawalEvent) return;
        const type = payload.eventType as LogisticsRealtimeEventType;
        if (type === 'DELETE') {
          const id = String((payload.old as Record<string, any>)?.withdrawal_id || '').trim();
          if (id) callbacks.onPartnerWithdrawalEvent('DELETE', undefined, id);
        } else if (payload.new && typeof payload.new === 'object') {
          callbacks.onPartnerWithdrawalEvent(
            type,
            mapRowToPartnerDepositWithdrawal(payload.new as Record<string, any>)
          );
        }
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'partner_company_loans' },
      (payload) => {
        if (disposed || !callbacks.onPartnerLoanEvent) return;
        const type = payload.eventType as LogisticsRealtimeEventType;
        if (type === 'DELETE') {
          const id = String((payload.old as Record<string, any>)?.loan_id || '').trim();
          if (id) callbacks.onPartnerLoanEvent('DELETE', undefined, id);
        } else if (payload.new && typeof payload.new === 'object') {
          callbacks.onPartnerLoanEvent(
            type,
            mapRowToPartnerCompanyLoan(payload.new as Record<string, any>)
          );
        }
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'partner_loan_repayments' },
      (payload) => {
        if (disposed || !callbacks.onPartnerLoanRepaymentEvent) return;
        const type = payload.eventType as LogisticsRealtimeEventType;
        if (type === 'DELETE') {
          const id = String((payload.old as Record<string, any>)?.repayment_id || '').trim();
          if (id) callbacks.onPartnerLoanRepaymentEvent('DELETE', undefined, id);
        } else if (payload.new && typeof payload.new === 'object') {
          callbacks.onPartnerLoanRepaymentEvent(
            type,
            mapRowToPartnerLoanRepayment(payload.new as Record<string, any>)
          );
        }
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'daily_route_schedules' },
      (payload) => {
        if (disposed || !callbacks.onDailyScheduleEvent) return;
        const type = payload.eventType as LogisticsRealtimeEventType;
        if (type === 'DELETE') {
          const dt = String((payload.old as Record<string, any>)?.schedule_date || '').trim();
          if (dt) callbacks.onDailyScheduleEvent('DELETE', undefined, dt);
        } else if (payload.new && typeof payload.new === 'object') {
          callbacks.onDailyScheduleEvent(
            type,
            mapRowToDailyRouteSchedule(payload.new as Record<string, any>)
          );
        }
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'route_schedule_history' },
      (payload) => {
        if (disposed || !callbacks.onScheduleHistoryEvent) return;
        const type = payload.eventType as LogisticsRealtimeEventType;
        if (type === 'DELETE') {
          const id = String((payload.old as Record<string, any>)?.id || '').trim();
          if (id) callbacks.onScheduleHistoryEvent('DELETE', undefined, id);
        } else if (payload.new && typeof payload.new === 'object') {
          callbacks.onScheduleHistoryEvent(
            type,
            mapRowToRouteScheduleHistory(payload.new as Record<string, any>)
          );
        }
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'hired_transfer_slips' },
      (payload) => {
        if (disposed || !callbacks.onHiredTransferSlipEvent) return;
        const type = payload.eventType as LogisticsRealtimeEventType;
        if (type === 'DELETE') {
          const id = String((payload.old as Record<string, any>)?.id || '').trim();
          if (id) callbacks.onHiredTransferSlipEvent('DELETE', undefined, id);
        } else if (payload.new && typeof payload.new === 'object') {
          callbacks.onHiredTransferSlipEvent(
            type,
            mapRowToHiredTransferSlip(payload.new as Record<string, any>)
          );
        }
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'hired_rate_config' },
      () => {
        if (disposed) return;
        callbacks.onHiredRateConfigChange?.();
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
