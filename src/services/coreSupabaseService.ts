import type {
  DailyStockCountRecord,
  DataScope,
  DataScopeKey,
  PermissionKey,
  Product,
  RoleColorTone,
  RoleDefinition,
  Route,
  StaffRole,
  StaffUser,
  TeamGroup,
  UserPermissionOverrides,
  WarehouseSaleItem,
  WarehouseSaleRecord,
  WaterPaperPurchaseRecord,
} from '../types';
import { getSupabaseClient, isSupabaseConfigured } from './supabaseClient';
import {
  MAX_CONCURRENT_SESSIONS,
  mergeActiveSessionTokens,
  parseActiveSessionTokens,
  removeActiveSessionToken,
} from '../utils/dailySession';
import { toSafeDateYmd, toSafeIso } from '../utils/supabaseHelpers';
import {
  fetchUserWarehouseAssignmentsFromSupabase,
  normalizeWarehouseId,
  resolveUserWarehouseWithFallback,
  saveUserWarehouseAssignment,
  syncUserWarehouseAssignmentToCloud,
} from './warehouseService';

export type CoreTableKey =
  | 'staff_roles'
  | 'staff_users'
  | 'products'
  | 'sales_routes'
  | 'system_config'
  | 'daily_stock_counts'
  | 'warehouse_sales'
  | 'water_paper_purchases';

export interface CoreTableSpec {
  key: CoreTableKey;
  labelTh: string;
  sheetsTabLabel: string;
  pkColumn: string;
  group: 'master' | 'store';
}

export const CORE_TABLE_SPECS: readonly CoreTableSpec[] = [
  {
    key: 'staff_roles',
    labelTh: 'ระดับสิทธิ์ (Roles)',
    sheetsTabLabel: 'ระดับสิทธิ์ (Roles)',
    pkColumn: 'id',
    group: 'master',
  },
  {
    key: 'staff_users',
    labelTh: 'บัญชีพนักงาน (Users · bcrypt)',
    sheetsTabLabel: 'Users',
    pkColumn: 'id',
    group: 'master',
  },
  {
    key: 'products',
    labelTh: 'แคตตาล็อกสินค้า (Products)',
    sheetsTabLabel: 'Products',
    pkColumn: 'id',
    group: 'master',
  },
  {
    key: 'sales_routes',
    labelTh: 'สายการเข้าเยี่ยม (routes)',
    sheetsTabLabel: 'routes',
    pkColumn: 'id',
    group: 'master',
  },
  {
    key: 'system_config',
    labelTh: 'ตั้งค่าระบบกลาง (SystemConfig)',
    sheetsTabLabel: 'SystemConfig',
    pkColumn: 'config_key',
    group: 'master',
  },
  {
    key: 'daily_stock_counts',
    labelTh: 'นับสต๊อกประจำวัน (DailyStockCounts)',
    sheetsTabLabel: 'DailyStockCounts',
    pkColumn: 'id',
    group: 'store',
  },
  {
    key: 'warehouse_sales',
    labelTh: 'ขายสินค้าหน้าโกดัง (WarehouseSales)',
    sheetsTabLabel: 'WarehouseSales',
    pkColumn: 'id',
    group: 'store',
  },
  {
    key: 'water_paper_purchases',
    labelTh: 'รับซื้อกระดาษห่อน้ำ (WaterPaperPurchases)',
    sheetsTabLabel: 'WaterPaperPurchases',
    pkColumn: 'id',
    group: 'store',
  },
];

// Explicit column projection — NEVER selects password_hash into browser memory
const STAFF_USER_PUBLIC_COLUMNS =
  'id,name,email,role,phone,has_password,status,created_at,last_login,avatar,position,permission_overrides,team_group,secondary_roles,active_session_token,updated_at';

const WATER_PAPER_PRICE_CONFIG_KEY = 'waterPaperPricePerSheet';

export interface SupabaseCoreSharedConfig {
  gasUrl?: string;
  onlineSpreadsheetId?: string;
  salesSpreadsheetId?: string;
  logisticsSpreadsheetId?: string;
  onlineOpsSpreadsheetId?: string;
  auditLogSpreadsheetId?: string;
  onlinePhotoFolderId?: string;
  paymentProofPhotoFolderId?: string;
  storePhotoFolderId?: string;
  checkInPhotoFolderId?: string;
  publicTrackingBaseUrl?: string;
  onlineUnavailableVehiclesByDateJson?: string;
  salesUnavailableVehiclesByDateJson?: string;
  requireDriverDailyMileage?: boolean;
  updatedAt?: string;
}

export interface SupabaseCoreReadyState {
  configured: boolean;
  schemaReady: boolean;
  hasMigratedUsers: boolean;
  /** True only when all 8 tables exist AND staff_users has at least 1 migrated user (zero-lockout guarantee) */
  activePrimary: boolean;
  missingTables: CoreTableKey[];
  tableCounts: Record<CoreTableKey, number>;
  checkedAt: number;
  error?: string;
}

const READY_CACHE_TTL_MS = 6 * 60 * 60_000; // 6 hours — migration modal uses forceRefresh=true
const CORE_PRIMARY_SESSION_CACHE_KEY = 'iora_sb_core_primary_ok_v1';
let cachedCoreReady: SupabaseCoreReadyState | null = null;
let cachedCorePrimaryOkTs = 0;
let inFlightCoreCheck: Promise<SupabaseCoreReadyState> | null = null;
let inFlightCorePrimaryProbe: Promise<boolean> | null = null;

function readCorePrimarySessionCache(): boolean {
  if (cachedCorePrimaryOkTs > 0 && Date.now() - cachedCorePrimaryOkTs < READY_CACHE_TTL_MS) {
    return true;
  }
  try {
    if (typeof sessionStorage === 'undefined') return false;
    const raw = sessionStorage.getItem(CORE_PRIMARY_SESSION_CACHE_KEY);
    if (!raw) return false;
    const ts = Number(raw);
    if (Number.isFinite(ts) && Date.now() - ts < READY_CACHE_TTL_MS) {
      cachedCorePrimaryOkTs = ts;
      return true;
    }
  } catch {
    // ignore storage errors
  }
  return false;
}

function writeCorePrimarySessionCache(): void {
  const now = Date.now();
  cachedCorePrimaryOkTs = now;
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(CORE_PRIMARY_SESSION_CACHE_KEY, String(now));
    }
  } catch {
    // ignore storage errors
  }
}

function isMissingTableOrRpcError(err: unknown): boolean {
  if (!err) return false;
  const obj = err as { code?: string; message?: string; details?: string };
  const code = String(obj.code || '');
  const msg = `${obj.message || ''} ${obj.details || ''}`.toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    code === 'PGRST202' ||
    msg.includes('does not exist') ||
    msg.includes('could not find the table') ||
    msg.includes('could not find the function')
  );
}

function emptyCounts(): Record<CoreTableKey, number> {
  return {
    staff_roles: 0,
    staff_users: 0,
    products: 0,
    sales_routes: 0,
    system_config: 0,
    daily_stock_counts: 0,
    warehouse_sales: 0,
    water_paper_purchases: 0,
  };
}

export function resetSupabaseCoreReadyCache(): void {
  cachedCoreReady = null;
  cachedCorePrimaryOkTs = 0;
  inFlightCoreCheck = null;
  inFlightCorePrimaryProbe = null;
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(CORE_PRIMARY_SESSION_CACHE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export async function checkSupabaseCoreReady(
  forceRefresh = false
): Promise<SupabaseCoreReadyState> {
  if (!isSupabaseConfigured) {
    return {
      configured: false,
      schemaReady: false,
      hasMigratedUsers: false,
      activePrimary: false,
      missingTables: CORE_TABLE_SPECS.map((t) => t.key),
      tableCounts: emptyCounts(),
      checkedAt: Date.now(),
    };
  }

  const now = Date.now();
  if (!forceRefresh && cachedCoreReady && now - cachedCoreReady.checkedAt < READY_CACHE_TTL_MS) {
    return cachedCoreReady;
  }

  if (!forceRefresh && inFlightCoreCheck) {
    return inFlightCoreCheck;
  }

  const run = async (): Promise<SupabaseCoreReadyState> => {
    const supabase = getSupabaseClient();
    if (!supabase) {
      return {
        configured: false,
        schemaReady: false,
        hasMigratedUsers: false,
        activePrimary: false,
        missingTables: CORE_TABLE_SPECS.map((t) => t.key),
        tableCounts: emptyCounts(),
        checkedAt: Date.now(),
      };
    }

    const counts = emptyCounts();
    const missingTables: CoreTableKey[] = [];
    let firstOtherError = '';

    await Promise.all(
      CORE_TABLE_SPECS.map(async (spec) => {
        const { count, error } = await supabase
          .from(spec.key)
          .select(spec.pkColumn, { count: 'exact', head: true })
          .limit(1);

        if (error) {
          if (isMissingTableOrRpcError(error)) {
            missingTables.push(spec.key);
          } else if (!firstOtherError) {
            firstOtherError = error.message || `ไม่สามารถตรวจสอบตาราง ${spec.key} ได้`;
          }
        } else {
          counts[spec.key] = Number(count) || 0;
        }
      })
    );

    const schemaReady = missingTables.length === 0 && !firstOtherError;
    const hasMigratedUsers = schemaReady && counts.staff_users > 0;
    const state: SupabaseCoreReadyState = {
      configured: true,
      schemaReady,
      hasMigratedUsers,
      activePrimary: schemaReady && hasMigratedUsers,
      missingTables,
      tableCounts: counts,
      checkedAt: Date.now(),
      error: firstOtherError || undefined,
    };
    cachedCoreReady = state;
    if (state.activePrimary) {
      writeCorePrimarySessionCache();
    }
    return state;
  };

  inFlightCoreCheck = run().finally(() => {
    inFlightCoreCheck = null;
  });
  return inFlightCoreCheck;
}

export async function isSupabaseCorePrimaryActive(): Promise<boolean> {
  if (!isSupabaseConfigured) return false;
  if (readCorePrimarySessionCache()) return true;
  if (cachedCoreReady && Date.now() - cachedCoreReady.checkedAt < READY_CACHE_TTL_MS) {
    return cachedCoreReady.activePrimary;
  }
  if (inFlightCorePrimaryProbe) return inFlightCorePrimaryProbe;

  const probe = async (): Promise<boolean> => {
    const supabase = getSupabaseClient();
    if (!supabase) return false;
    try {
      // Lightweight 1-row probe (avoids 8 parallel count:'exact' full-table scans)
      const { data, error } = await supabase.from('staff_users').select('id').limit(1);
      if (!error && Array.isArray(data) && data.length > 0) {
        writeCorePrimarySessionCache();
        return true;
      }
    } catch {
      // Fallback to full check below
    }
    const state = await checkSupabaseCoreReady(false);
    return state.activePrimary;
  };

  inFlightCorePrimaryProbe = probe().finally(() => {
    inFlightCorePrimaryProbe = null;
  });
  return inFlightCorePrimaryProbe;
}

function mapRowToStaffUser(row: Record<string, any>): StaffUser {
  const secondaryRaw = Array.isArray(row.secondary_roles) ? row.secondary_roles : [];
  const primaryRole = String(row.role || 'viewer') as StaffRole;
  const secondaryRoles = secondaryRaw
    .map((r: any) => String(r || '').trim())
    .filter((r: string) => r && r !== primaryRole) as StaffRole[];

  return {
    id: String(row.id || ''),
    name: String(row.name || ''),
    email: String(row.email || ''),
    role: primaryRole,
    phone: String(row.phone || ''),
    hasPassword: Boolean(row.has_password),
    status: row.status === 'inactive' ? 'inactive' : 'active',
    createdAt: row.created_at ? String(row.created_at) : '',
    lastLogin: row.last_login ? String(row.last_login) : '',
    avatar: String(row.avatar || ''),
    position: String(row.position || ''),
    permissionOverrides:
      row.permission_overrides && typeof row.permission_overrides === 'object'
        ? (row.permission_overrides as UserPermissionOverrides)
        : undefined,
    teamGroup: row.team_group ? (String(row.team_group) as TeamGroup) : undefined,
    secondaryRoles: secondaryRoles.length > 0 ? secondaryRoles : undefined,
    activeSessionToken: String(row.active_session_token || '').trim() || undefined,
  };
}

/* ============================================================================
 * 1. ROLES (`public.staff_roles`)
 * ========================================================================== */

export async function fetchRolesFromSupabase(): Promise<RoleDefinition[]> {
  const supabase = getSupabaseClient();
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('staff_roles')
    .select('id,name,description,color,is_system,base_team,permissions,scopes,updated_at')
    .order('is_system', { ascending: false })
    .order('id', { ascending: true });

  if (error) {
    throw new Error(error.message || 'ไม่สามารถดึงข้อมูลระดับสิทธิ์จาก Supabase ได้');
  }

  return (data || []).map((row: any) => ({
    id: String(row.id || ''),
    name: String(row.name || row.id || ''),
    description: String(row.description || ''),
    color: (String(row.color || 'slate') as RoleColorTone),
    isSystem: Boolean(row.is_system),
    baseTeam: (String(row.base_team || 'general') as TeamGroup),
    permissions: Array.isArray(row.permissions) ? (row.permissions as PermissionKey[]) : [],
    scopes:
      row.scopes && typeof row.scopes === 'object'
        ? (row.scopes as Record<DataScopeKey, DataScope>)
        : ({} as Record<DataScopeKey, DataScope>),
    updatedAt: row.updated_at ? String(row.updated_at) : '',
  }));
}

export async function upsertRoleToSupabase(role: RoleDefinition): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) return;
  const payload = {
    id: String(role.id || '').trim(),
    name: String(role.name || role.id || '').trim(),
    description: String(role.description || ''),
    color: String(role.color || 'slate'),
    is_system: Boolean(role.isSystem),
    base_team: String(role.baseTeam || 'general'),
    permissions: Array.isArray(role.permissions) ? role.permissions : [],
    scopes: role.scopes && typeof role.scopes === 'object' ? role.scopes : {},
    updated_at: new Date().toISOString(),
  };
  const { error } = await supabase.from('staff_roles').upsert(payload, { onConflict: 'id' });
  if (error) {
    throw new Error(error.message || 'ไม่สามารถบันทึกระดับสิทธิ์ลง Supabase ได้');
  }
}

export async function upsertRolesBatchToSupabase(roles: RoleDefinition[]): Promise<number> {
  const supabase = getSupabaseClient();
  if (!supabase || roles.length === 0) return 0;

  const byId = new Map<string, any>();
  const nowIso = new Date().toISOString();
  for (const role of roles) {
    const id = String(role.id || '').trim();
    if (!id) continue;
    byId.set(id, {
      id,
      name: String(role.name || id).trim(),
      description: String(role.description || ''),
      color: String(role.color || 'slate'),
      is_system: Boolean(role.isSystem),
      base_team: String(role.baseTeam || 'general'),
      permissions: Array.isArray(role.permissions) ? role.permissions : [],
      scopes: role.scopes && typeof role.scopes === 'object' ? role.scopes : {},
      updated_at: toSafeIso(role.updatedAt) || nowIso,
    });
  }
  const rows = Array.from(byId.values());
  if (rows.length === 0) return 0;

  const { error } = await supabase.from('staff_roles').upsert(rows, { onConflict: 'id' });
  if (error) {
    throw new Error(error.message || 'ไม่สามารถนำเข้าข้อมูลระดับสิทธิ์เข้า Supabase ได้');
  }
  return rows.length;
}

export async function deleteRoleFromSupabase(roleId: string): Promise<boolean> {
  const cleanId = String(roleId || '').trim();
  if (!cleanId || cleanId === 'admin') return false;
  const supabase = getSupabaseClient();
  if (!supabase) return false;
  const { error } = await supabase.from('staff_roles').delete().eq('id', cleanId);
  if (error) {
    throw new Error(error.message || 'ไม่สามารถลบระดับสิทธิ์บน Supabase ได้');
  }
  return true;
}

/* ============================================================================
 * 2. STAFF USERS & BCRYPT AUTH RPCs (`public.staff_users`)
 * ========================================================================== */

export async function fetchUsersFromSupabase(): Promise<StaffUser[]> {
  const supabase = getSupabaseClient();
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('staff_users')
    .select(STAFF_USER_PUBLIC_COLUMNS)
    .order('created_at', { ascending: true });

  if (error) {
    throw new Error(error.message || 'ไม่สามารถดึงรายชื่อพนักงานจาก Supabase ได้');
  }
  const users = (data || []).map((row: any) => mapRowToStaffUser(row));

  // Hydrate shared cloud user->warehouse assignment map (works even before staff_users.warehouse_id grant)
  await fetchUserWarehouseAssignmentsFromSupabase();

  // Best-effort hydration of warehouse_id column (safe if SQL migration hasn't run yet)
  try {
    const whRes = await supabase.from('staff_users').select('id,email,warehouse_id');
    if (!whRes.error && Array.isArray(whRes.data)) {
      const whById = new Map<string, string>();
      const whByEmail = new Map<string, string>();
      for (const r of whRes.data as Array<{ id?: string; email?: string; warehouse_id?: string }>) {
        if (r.warehouse_id) {
          if (r.id) whById.set(String(r.id), normalizeWarehouseId(r.warehouse_id));
          if (r.email) whByEmail.set(String(r.email).trim().toLowerCase(), normalizeWarehouseId(r.warehouse_id));
        }
      }
      return users.map((u) => {
        const cloudWh =
          whById.get(u.id) || whByEmail.get(String(u.email || '').trim().toLowerCase());
        return {
          ...u,
          warehouseId:
            cloudWh && cloudWh !== 'WH-MAIN'
              ? cloudWh
              : resolveUserWarehouseWithFallback({ ...u, warehouseId: cloudWh || u.warehouseId }),
        };
      });
    }
  } catch {
    // Column not migrated yet — fallback cleanly to shared cloud/local assignment map or WH-MAIN
  }

  return users.map((u) => ({
    ...u,
    warehouseId: resolveUserWarehouseWithFallback(u),
  }));
}

/**
 * Lightweight single-row, single-column query for durable concurrent-login session verification.
 * Avoids scanning the entire staff_users table on periodic checks.
 */
export async function fetchUserSessionTokenFromSupabase(email: string): Promise<string | null> {
  const supabase = getSupabaseClient();
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!supabase || !cleanEmail) return null;

  const { data, error } = await supabase
    .from('staff_users')
    .select('active_session_token')
    .ilike('email', cleanEmail)
    .limit(1)
    .maybeSingle();

  if (error || !data) return null;
  const token = String((data as { active_session_token?: string | null }).active_session_token || '').trim();
  return token || null;
}

export async function upsertUserToSupabase(user: StaffUser): Promise<StaffUser | null> {
  const supabase = getSupabaseClient();
  if (!supabase) return null;

  const cleanEmail = String(user.email || '').trim().toLowerCase();
  if (!cleanEmail) {
    throw new Error('กรุณาระบุอีเมลพนักงาน');
  }

  const { data, error } = await supabase.rpc('upsert_staff_user_with_password', {
    p_id: String(user.id || '').trim() || `user-${Date.now()}`,
    p_name: String(user.name || '').trim(),
    p_email: cleanEmail,
    p_role: String(user.role || 'viewer').trim(),
    p_phone: String(user.phone || '').trim(),
    p_plain_password:
      user.password !== undefined && String(user.password).trim() !== ''
        ? String(user.password).trim()
        : null,
    p_status: user.status === 'inactive' ? 'inactive' : 'active',
    p_created_at: toSafeIso(user.createdAt) || new Date().toISOString(),
    p_last_login: toSafeIso(user.lastLogin),
    p_avatar: String(user.avatar || '').trim(),
    p_position: String(user.position || '').trim(),
    p_permission_overrides: user.permissionOverrides ?? null,
    p_team_group: user.teamGroup ?? null,
    p_secondary_roles: Array.isArray(user.secondaryRoles) ? user.secondaryRoles : [],
    p_active_session_token:
      user.activeSessionToken !== undefined ? String(user.activeSessionToken) : null,
  });

  if (error) {
    throw new Error(error.message || 'ไม่สามารถบันทึกบัญชีพนักงานลง Supabase ได้');
  }

  const assignedWarehouseId = normalizeWarehouseId(user.warehouseId);
  saveUserWarehouseAssignment(cleanEmail, assignedWarehouseId);
  if (user.id) saveUserWarehouseAssignment(user.id, assignedWarehouseId);

  // Persist to shared system_config map (works immediately across all devices) + staff_users.warehouse_id column
  await Promise.allSettled([
    syncUserWarehouseAssignmentToCloud(cleanEmail, user.id, assignedWarehouseId),
    supabase
      .from('staff_users')
      .update({ warehouse_id: assignedWarehouseId })
      .ilike('email', cleanEmail),
  ]);

  if (data && typeof data === 'object') {
    const mapped = mapRowToStaffUser(data as Record<string, any>);
    return { ...mapped, warehouseId: assignedWarehouseId };
  }
  return null;
}

export async function upsertUsersBatchToSupabase(users: StaffUser[]): Promise<number> {
  let migrated = 0;
  for (const u of users) {
    const cleanEmail = String(u.email || '').trim().toLowerCase();
    if (!cleanEmail) continue;
    await upsertUserToSupabase(u);
    migrated++;
  }
  if (migrated > 0) {
    resetSupabaseCoreReadyCache();
  }
  return migrated;
}

export interface SupabaseLoginVerifyResult {
  ok: boolean;
  reason: 'ok' | 'not_found' | 'no_password' | 'invalid_password' | 'inactive' | 'rpc_unavailable';
  user?: StaffUser;
}

export async function verifyStaffLoginViaSupabase(
  email: string,
  password: string
): Promise<SupabaseLoginVerifyResult> {
  const supabase = getSupabaseClient();
  if (!supabase) return { ok: false, reason: 'rpc_unavailable' };

  const { data, error } = await supabase.rpc('verify_staff_login', {
    p_email: String(email || '').trim().toLowerCase(),
    p_password: String(password || '').trim(),
  });

  if (error) {
    if (isMissingTableOrRpcError(error)) {
      return { ok: false, reason: 'rpc_unavailable' };
    }
    throw new Error(error.message || 'ไม่สามารถตรวจสอบการเข้าสู่ระบบบน Supabase ได้');
  }

  const res = (data || {}) as { ok?: boolean; reason?: string; user?: Record<string, any> };
  const reason = (res.reason || (res.ok ? 'ok' : 'invalid_password')) as SupabaseLoginVerifyResult['reason'];
  return {
    ok: Boolean(res.ok),
    reason,
    user: res.user ? mapRowToStaffUser(res.user) : undefined,
  };
}

export async function setStaffPasswordViaSupabase(
  email: string,
  newPassword: string
): Promise<boolean> {
  const supabase = getSupabaseClient();
  if (!supabase) return false;
  const { data, error } = await supabase.rpc('set_staff_password', {
    p_email: String(email || '').trim().toLowerCase(),
    p_new_password: String(newPassword || '').trim(),
  });
  if (error) {
    throw new Error(error.message || 'ไม่สามารถอัปเดตรหัสผ่านบน Supabase ได้');
  }
  return Boolean(data);
}

export async function changeStaffPasswordViaSupabase(
  email: string,
  currentPassword: string,
  newPassword: string
): Promise<{ ok: boolean; reason?: string }> {
  const supabase = getSupabaseClient();
  if (!supabase) return { ok: false, reason: 'not_configured' };

  const { data, error } = await supabase.rpc('change_staff_password', {
    p_email: String(email || '').trim().toLowerCase(),
    p_current_password: String(currentPassword || '').trim(),
    p_new_password: String(newPassword || '').trim(),
  });

  if (error) {
    throw new Error(error.message || 'ไม่สามารถเปลี่ยนรหัสผ่านบน Supabase ได้');
  }
  const res = (data || {}) as { ok?: boolean; reason?: string };
  return { ok: Boolean(res.ok), reason: res.reason };
}

export async function recordStaffLoginSessionViaSupabase(
  email: string,
  sessionInfo?: { sessionId: string; loggedInAt: number; deviceLabel: string }
): Promise<{ savedToken?: string; loggedInAt?: number; activeSessionIds?: string[] }> {
  const supabase = getSupabaseClient();
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!supabase || !cleanEmail) return {};

  const safeSessionId = String(sessionInfo?.sessionId || '').trim();
  const safeLoggedInAt = Math.floor(sessionInfo?.loggedInAt || Date.now());
  const safeDeviceLabel = String(sessionInfo?.deviceLabel || 'อุปกรณ์อื่น');

  // Primary path: read existing multi-device tokens, merge up to MAX_CONCURRENT_SESSIONS (2), and persist directly
  // so 2-device login works immediately even before a user re-runs the SQL RPC upgrade.
  if (safeSessionId) {
    try {
      const { data: userRows, error: fetchErr } = await supabase
        .from('staff_users')
        .select('id,email,active_session_token')
        .ilike('email', cleanEmail)
        .limit(5);

      const matched = !fetchErr
        ? (userRows || []).find(
            (r: any) => String(r?.email || '').trim().toLowerCase() === cleanEmail
          )
        : undefined;

      if (matched?.id) {
        const merged = mergeActiveSessionTokens(
          matched.active_session_token,
          {
            sessionId: safeSessionId,
            loggedInAt: safeLoggedInAt,
            deviceLabel: safeDeviceLabel,
          },
          MAX_CONCURRENT_SESSIONS
        );
        const nowIso = new Date().toISOString();
        const { error: updateErr } = await supabase
          .from('staff_users')
          .update({
            last_login: new Date(merged.finalLoggedInAt).toISOString(),
            active_session_token: merged.encoded,
            updated_at: nowIso,
          })
          .eq('id', matched.id);

        if (!updateErr) {
          return {
            savedToken: merged.encoded,
            loggedInAt: merged.finalLoggedInAt,
            activeSessionIds: merged.tokens.map((t) => t.sessionId),
          };
        }
      }
    } catch {
      // Fall back to RPC below
    }
  }

  const { data, error } = await supabase.rpc('record_staff_login_session', {
    p_email: cleanEmail,
    p_session_id: safeSessionId,
    p_logged_in_at: safeLoggedInAt,
    p_device_label: safeDeviceLabel,
  });

  if (error || !data) {
    return {};
  }
  const res = data as { ok?: boolean; saved_token?: string; logged_in_at?: number };
  if (!res.ok) return {};
  const savedToken = res.saved_token ? String(res.saved_token) : undefined;
  return {
    savedToken,
    loggedInAt: Number(res.logged_in_at) || undefined,
    activeSessionIds: savedToken
      ? parseActiveSessionTokens(savedToken).map((t) => t.sessionId)
      : undefined,
  };
}

export async function removeStaffLoginSessionViaSupabase(
  email: string,
  sessionId: string
): Promise<void> {
  const supabase = getSupabaseClient();
  const cleanEmail = String(email || '').trim().toLowerCase();
  const targetId = String(sessionId || '').trim();
  if (!supabase || !cleanEmail || !targetId) return;

  try {
    const { data: userRows, error: fetchErr } = await supabase
      .from('staff_users')
      .select('id,email,active_session_token')
      .ilike('email', cleanEmail)
      .limit(5);
    if (fetchErr) return;

    const matched = (userRows || []).find(
      (r: any) => String(r?.email || '').trim().toLowerCase() === cleanEmail
    );
    if (!matched?.id || !matched.active_session_token) return;

    const nextEncoded = removeActiveSessionToken(matched.active_session_token, targetId);
    if (nextEncoded === String(matched.active_session_token || '').trim()) return;

    await supabase
      .from('staff_users')
      .update({
        active_session_token: nextEncoded,
        updated_at: new Date().toISOString(),
      })
      .eq('id', matched.id);
  } catch {
    // Best-effort cleanup on voluntary logout
  }
}

/* ============================================================================
 * 3. PRODUCTS (`public.products`)
 * ========================================================================== */

export async function fetchProductsFromSupabase(): Promise<Product[]> {
  const supabase = getSupabaseClient();
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('products')
    .select('id,name,sku,category,price,unit,stock,image_url')
    .order('category', { ascending: true })
    .order('name', { ascending: true });

  if (error) {
    throw new Error(error.message || 'ไม่สามารถดึงรายการสินค้าจาก Supabase ได้');
  }

  return (data || []).map((row: any) => ({
    id: String(row.id || ''),
    name: String(row.name || ''),
    sku: String(row.sku || ''),
    category: String(row.category || ''),
    price: Number(row.price) || 0,
    unit: String(row.unit || ''),
    stock: Number(row.stock) || 0,
    imageUrl: String(row.image_url || ''),
  }));
}

export async function upsertProductsBatchToSupabase(products: Product[]): Promise<number> {
  const supabase = getSupabaseClient();
  if (!supabase || products.length === 0) return 0;

  const byId = new Map<string, any>();
  const nowIso = new Date().toISOString();
  for (let i = 0; i < products.length; i++) {
    const p = products[i];
    const id = String(p.id || '').trim() || `prod-${i + 1}`;
    byId.set(id, {
      id,
      name: String(p.name || ''),
      sku: String(p.sku || ''),
      category: String(p.category || ''),
      price: Number.isFinite(Number(p.price)) ? Number(p.price) : 0,
      unit: String(p.unit || ''),
      stock: Number.isFinite(Number(p.stock)) ? Math.round(Number(p.stock)) : 0,
      image_url: String(p.imageUrl || ''),
      updated_at: nowIso,
    });
  }

  const rows = Array.from(byId.values());
  const chunkSize = 200;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    const { error } = await supabase.from('products').upsert(chunk, { onConflict: 'id' });
    if (error) {
      throw new Error(error.message || 'ไม่สามารถบันทึกข้อมูลสินค้าเข้า Supabase ได้');
    }
  }
  return rows.length;
}

/* ============================================================================
 * 4. SALES ROUTES (`public.sales_routes`)
 * ========================================================================== */

export async function fetchRoutesFromSupabase(): Promise<Route[]> {
  const supabase = getSupabaseClient();
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('sales_routes')
    .select('id,name,salesrep_name,salesperson_id,notes,color')
    .order('name', { ascending: true });

  if (error) {
    throw new Error(error.message || 'ไม่สามารถดึงข้อมูลสายการเข้าเยี่ยมจาก Supabase ได้');
  }

  return (data || []).map((row: any) => ({
    id: String(row.id || ''),
    name: String(row.name || ''),
    salesrepName: String(row.salesrep_name || ''),
    salespersonId: String(row.salesperson_id || '') || undefined,
    notes: String(row.notes || ''),
    color: String(row.color || '') || undefined,
  }));
}

export async function upsertRouteToSupabase(route: Route): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) return;
  const payload = {
    id: String(route.id || '').trim() || String(Date.now()),
    name: String(route.name || ''),
    salesrep_name: String(route.salesrepName || ''),
    salesperson_id: String(route.salespersonId || ''),
    notes: String(route.notes || ''),
    color: String(route.color || ''),
    updated_at: new Date().toISOString(),
  };
  const { error } = await supabase.from('sales_routes').upsert(payload, { onConflict: 'id' });
  if (error) {
    throw new Error(error.message || 'ไม่สามารถบันทึกสายการเข้าเยี่ยมลง Supabase ได้');
  }
}

export async function upsertRoutesBatchToSupabase(routes: Route[]): Promise<number> {
  const supabase = getSupabaseClient();
  if (!supabase || routes.length === 0) return 0;

  const byId = new Map<string, any>();
  const nowIso = new Date().toISOString();
  for (let i = 0; i < routes.length; i++) {
    const r = routes[i];
    const id = String(r.id || '').trim() || `route-${i + 1}`;
    byId.set(id, {
      id,
      name: String(r.name || ''),
      salesrep_name: String(r.salesrepName || ''),
      salesperson_id: String(r.salespersonId || ''),
      notes: String(r.notes || ''),
      color: String(r.color || ''),
      updated_at: nowIso,
    });
  }
  const rows = Array.from(byId.values());
  const { error } = await supabase.from('sales_routes').upsert(rows, { onConflict: 'id' });
  if (error) {
    throw new Error(error.message || 'ไม่สามารถนำเข้าข้อมูลสายการเข้าเยี่ยมเข้า Supabase ได้');
  }
  return rows.length;
}

export async function deleteRouteFromSupabase(routeId: string): Promise<void> {
  const cleanId = String(routeId || '').trim();
  if (!cleanId) return;
  const supabase = getSupabaseClient();
  if (!supabase) return;
  const { error } = await supabase.from('sales_routes').delete().eq('id', cleanId);
  if (error) {
    throw new Error(error.message || 'ไม่สามารถลบสายการเข้าเยี่ยมบน Supabase ได้');
  }
}

/* ============================================================================
 * 5. SYSTEM CONFIG (`public.system_config`)
 * ========================================================================== */

function isValidGasUrl(url?: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url.trim());
    return (
      parsed.protocol === 'https:' &&
      (parsed.hostname === 'script.google.com' || parsed.hostname === 'script.googleusercontent.com')
    );
  } catch {
    return false;
  }
}

export async function fetchSharedSystemConfigFromSupabase(): Promise<SupabaseCoreSharedConfig | null> {
  const supabase = getSupabaseClient();
  if (!supabase) return null;

  const { data, error } = await supabase
    .from('system_config')
    .select('config_key,config_value,updated_at');

  if (error || !data || data.length === 0) return null;

  const config: SupabaseCoreSharedConfig = {};
  let hasAnyKey = false;
  for (const row of data as Array<{ config_key: string; config_value: string; updated_at?: string }>) {
    const key = String(row.config_key || '').trim();
    const value = String(row.config_value || '').trim();
    const updatedAt = String(row.updated_at || '').trim();
    if (!key) continue;

    if (key === 'gasUrl' && isValidGasUrl(value)) {
      config.gasUrl = value;
      hasAnyKey = true;
    } else if (key === 'onlineSpreadsheetId') {
      config.onlineSpreadsheetId = value;
      hasAnyKey = true;
    } else if (key === 'salesSpreadsheetId') {
      config.salesSpreadsheetId = value;
      hasAnyKey = true;
    } else if (key === 'logisticsSpreadsheetId') {
      config.logisticsSpreadsheetId = value;
      hasAnyKey = true;
    } else if (key === 'onlineOpsSpreadsheetId') {
      config.onlineOpsSpreadsheetId = value;
      hasAnyKey = true;
    } else if (key === 'auditLogSpreadsheetId') {
      config.auditLogSpreadsheetId = value;
      hasAnyKey = true;
    } else if (key === 'onlinePhotoFolderId') {
      config.onlinePhotoFolderId = value;
      hasAnyKey = true;
    } else if (key === 'paymentProofPhotoFolderId') {
      config.paymentProofPhotoFolderId = value;
      hasAnyKey = true;
    } else if (key === 'storePhotoFolderId') {
      config.storePhotoFolderId = value;
      hasAnyKey = true;
    } else if (key === 'checkInPhotoFolderId') {
      config.checkInPhotoFolderId = value;
      hasAnyKey = true;
    } else if (key === 'publicTrackingBaseUrl') {
      config.publicTrackingBaseUrl = value;
      hasAnyKey = true;
    } else if (key === 'onlineUnavailableVehiclesByDate') {
      config.onlineUnavailableVehiclesByDateJson = value;
      hasAnyKey = true;
    } else if (key === 'salesUnavailableVehiclesByDate') {
      config.salesUnavailableVehiclesByDateJson = value;
      hasAnyKey = true;
    } else if (key === 'requireDriverDailyMileage') {
      config.requireDriverDailyMileage = value.toLowerCase() !== 'false';
      hasAnyKey = true;
    }

    if (updatedAt && (!config.updatedAt || updatedAt > config.updatedAt)) {
      config.updatedAt = updatedAt;
    }
  }

  return hasAnyKey ? config : null;
}

export async function upsertSystemConfigEntriesToSupabase(
  entries: Array<{ key: string; value: string; updatedAt?: string }>
): Promise<number> {
  const supabase = getSupabaseClient();
  if (!supabase || entries.length === 0) return 0;

  const byKey = new Map<string, { config_key: string; config_value: string; updated_at: string }>();
  const nowIso = new Date().toISOString();
  for (const item of entries) {
    const k = String(item.key || '').trim();
    if (!k) continue;
    byKey.set(k, {
      config_key: k,
      config_value: String(item.value ?? ''),
      updated_at: toSafeIso(item.updatedAt) || nowIso,
    });
  }
  const rows = Array.from(byKey.values());
  if (rows.length === 0) return 0;

  const { error } = await supabase
    .from('system_config')
    .upsert(rows, { onConflict: 'config_key' });
  if (error) {
    throw new Error(error.message || 'ไม่สามารถบันทึกตั้งค่าระบบลง Supabase ได้');
  }
  return rows.length;
}

export async function saveSharedSystemConfigToSupabase(
  config: SupabaseCoreSharedConfig
): Promise<boolean> {
  const entries: Array<{ key: string; value: string }> = [];
  if (isValidGasUrl(config.gasUrl)) {
    entries.push({ key: 'gasUrl', value: config.gasUrl!.trim() });
  }
  if (config.onlineSpreadsheetId !== undefined) {
    entries.push({ key: 'onlineSpreadsheetId', value: String(config.onlineSpreadsheetId || '').trim() });
  }
  if (config.salesSpreadsheetId !== undefined) {
    entries.push({ key: 'salesSpreadsheetId', value: String(config.salesSpreadsheetId || '').trim() });
  }
  if (config.logisticsSpreadsheetId !== undefined) {
    entries.push({ key: 'logisticsSpreadsheetId', value: String(config.logisticsSpreadsheetId || '').trim() });
  }
  if (config.onlineOpsSpreadsheetId !== undefined) {
    entries.push({ key: 'onlineOpsSpreadsheetId', value: String(config.onlineOpsSpreadsheetId || '').trim() });
  }
  if (config.auditLogSpreadsheetId !== undefined) {
    entries.push({ key: 'auditLogSpreadsheetId', value: String(config.auditLogSpreadsheetId || '').trim() });
  }
  if (config.onlinePhotoFolderId !== undefined) {
    entries.push({ key: 'onlinePhotoFolderId', value: String(config.onlinePhotoFolderId || '').trim() });
  }
  if (config.paymentProofPhotoFolderId !== undefined) {
    entries.push({ key: 'paymentProofPhotoFolderId', value: String(config.paymentProofPhotoFolderId || '').trim() });
  }
  if (config.storePhotoFolderId !== undefined) {
    entries.push({ key: 'storePhotoFolderId', value: String(config.storePhotoFolderId || '').trim() });
  }
  if (config.checkInPhotoFolderId !== undefined) {
    entries.push({ key: 'checkInPhotoFolderId', value: String(config.checkInPhotoFolderId || '').trim() });
  }
  if (config.publicTrackingBaseUrl !== undefined) {
    entries.push({ key: 'publicTrackingBaseUrl', value: String(config.publicTrackingBaseUrl || '').trim() });
  }
  if (config.onlineUnavailableVehiclesByDateJson !== undefined) {
    entries.push({
      key: 'onlineUnavailableVehiclesByDate',
      value: String(config.onlineUnavailableVehiclesByDateJson || '').trim(),
    });
  }
  if (config.salesUnavailableVehiclesByDateJson !== undefined) {
    entries.push({
      key: 'salesUnavailableVehiclesByDate',
      value: String(config.salesUnavailableVehiclesByDateJson || '').trim(),
    });
  }
  if (config.requireDriverDailyMileage !== undefined) {
    entries.push({
      key: 'requireDriverDailyMileage',
      value: config.requireDriverDailyMileage ? 'true' : 'false',
    });
  }

  if (entries.length === 0) return false;
  await upsertSystemConfigEntriesToSupabase(entries);
  return true;
}

export async function fetchWaterPaperPricePerSheetFromSupabase(): Promise<number | null> {
  const supabase = getSupabaseClient();
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('system_config')
    .select('config_value')
    .eq('config_key', WATER_PAPER_PRICE_CONFIG_KEY)
    .maybeSingle();

  if (error || !data) return null;
  const val = Number(String(data.config_value || '').replace(/,/g, '').trim());
  if (!Number.isFinite(val) || val < 0) return null;
  return Math.round(val * 100) / 100;
}

export async function saveWaterPaperPricePerSheetToSupabase(price: number): Promise<boolean> {
  const clean = Number.isFinite(price) && price >= 0 ? Math.round(price * 100) / 100 : 3;
  await upsertSystemConfigEntriesToSupabase([
    { key: WATER_PAPER_PRICE_CONFIG_KEY, value: String(clean) },
  ]);
  return true;
}

/* ============================================================================
 * 6. DAILY STOCK COUNTS (`public.daily_stock_counts`)
 * ========================================================================== */

export const DEFAULT_STORE_HISTORY_DAYS = 14;

export interface StoreFetchOptions {
  daysBack?: number;
  includeAllHistory?: boolean;
}

function resolveStoreCutoffYmd(
  options?: StoreFetchOptions,
  defaultDays = DEFAULT_STORE_HISTORY_DAYS
): string | null {
  if (options?.includeAllHistory) return null;
  const days =
    typeof options?.daysBack === 'number' && Number.isFinite(options.daysBack) && options.daysBack > 0
      ? Math.floor(options.daysBack)
      : defaultDays;
  const dt = new Date(Date.now() - days * 86_400_000 + 7 * 60 * 60 * 1000);
  return dt.toISOString().slice(0, 10);
}

function sanitizeCoreUrlForDb(value?: string | null): string {
  const str = String(value || '').trim();
  if (!str) return '';
  if (str.toLowerCase().startsWith('data:') && str.length > 4096) {
    return '';
  }
  return str;
}

export async function fetchDailyStockCountsFromSupabase(
  options?: StoreFetchOptions
): Promise<DailyStockCountRecord[]> {
  const supabase = getSupabaseClient();
  if (!supabase) return [];

  const cutoffYmd = resolveStoreCutoffYmd(options, DEFAULT_STORE_HISTORY_DAYS);
  const collected: DailyStockCountRecord[] = [];
  const pageSize = 1000;
  let offset = 0;

  while (offset < 20000) {
    let query = supabase
      .from('daily_stock_counts')
      .select('id,count_date,product_id,sku,product_name,category,unit,system_stock,counted_qty,diff_qty,breakdown_text,note,counted_by,counted_at')
      .order('count_date', { ascending: false })
      .order('product_name', { ascending: true })
      .range(offset, offset + pageSize - 1);

    if (cutoffYmd) {
      query = query.gte('count_date', cutoffYmd);
    }

    const { data, error } = await query;

    if (error) {
      throw new Error(error.message || 'ไม่สามารถดึงข้อมูลนับสต๊อกประจำวันจาก Supabase ได้');
    }
    const rows = data || [];
    for (const row of rows as any[]) {
      collected.push({
        id: String(row.id || ''),
        countDate: String(row.count_date || ''),
        productId: String(row.product_id || ''),
        sku: String(row.sku || ''),
        productName: String(row.product_name || ''),
        category: String(row.category || ''),
        unit: String(row.unit || ''),
        systemStock: Number(row.system_stock) || 0,
        countedQty: Number(row.counted_qty) || 0,
        diffQty: Number(row.diff_qty) || 0,
        breakdownText: String(row.breakdown_text || ''),
        note: String(row.note || ''),
        countedBy: String(row.counted_by || ''),
        countedAt: row.counted_at ? String(row.counted_at) : '',
      });
    }
    if (rows.length < pageSize) break;
    offset += pageSize;
  }

  return collected;
}

export async function upsertDailyStockCountsBatchToSupabase(
  records: DailyStockCountRecord[]
): Promise<{ updatedCount: number; appendedCount: number }> {
  const supabase = getSupabaseClient();
  if (!supabase || records.length === 0) {
    return { updatedCount: 0, appendedCount: 0 };
  }

  const byId = new Map<string, any>();
  const nowIso = new Date().toISOString();
  for (const rec of records) {
    const countDate = toSafeDateYmd(rec.countDate);
    const id =
      String(rec.id || '').trim() ||
      `${countDate}::${String(rec.productId || rec.sku || rec.productName || 'item').trim()}`;
    byId.set(id, {
      id,
      count_date: countDate,
      product_id: String(rec.productId || ''),
      sku: String(rec.sku || ''),
      product_name: String(rec.productName || ''),
      category: String(rec.category || ''),
      unit: String(rec.unit || ''),
      system_stock: Number(rec.systemStock) || 0,
      counted_qty: Number(rec.countedQty) || 0,
      diff_qty: Number(rec.diffQty) || 0,
      breakdown_text: String(rec.breakdownText || ''),
      note: String(rec.note || ''),
      counted_by: String(rec.countedBy || ''),
      counted_at: toSafeIso(rec.countedAt) || nowIso,
    });
  }

  const rows = Array.from(byId.values());
  const chunkSize = 200;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    const { error } = await supabase.from('daily_stock_counts').upsert(chunk, { onConflict: 'id' });
    if (error) {
      throw new Error(error.message || 'ไม่สามารถบันทึกข้อมูลนับสต๊อกลง Supabase ได้');
    }
  }

  return { updatedCount: rows.length, appendedCount: 0 };
}

/* ============================================================================
 * 7. WAREHOUSE SALES (`public.warehouse_sales`)
 * ========================================================================== */

function mapRowToWarehouseSale(row: any): WarehouseSaleRecord {
  return {
    id: String(row.id || ''),
    billNumber: String(row.bill_number || ''),
    saleDate: String(row.sale_date || ''),
    soldAt: row.sold_at ? String(row.sold_at) : '',
    customerName: String(row.customer_name || ''),
    customerPhone: String(row.customer_phone || '') || undefined,
    items: Array.isArray(row.items) ? (row.items as WarehouseSaleItem[]) : [],
    totalQty: Number(row.total_qty) || 0,
    subtotal: Number(row.subtotal) || 0,
    discount: Number(row.discount) || 0,
    netAmount: Number(row.net_amount) || 0,
    paymentMethod: String(row.payment_method || ''),
    slipPhotoUrl: String(row.slip_photo_url || '') || undefined,
    note: String(row.note || '') || undefined,
    recordedBy: String(row.recorded_by || ''),
    recordedById: String(row.recorded_by_id || '') || undefined,
    updatedAt: row.updated_at ? String(row.updated_at) : '',
  };
}

function toWarehouseSaleRow(rec: WarehouseSaleRecord): Record<string, any> {
  const nowIso = new Date().toISOString();
  return {
    id: String(rec.id || '').trim() || `wh-${Date.now()}`,
    bill_number: String(rec.billNumber || '').trim(),
    sale_date: toSafeDateYmd(rec.saleDate),
    sold_at: toSafeIso(rec.soldAt) || nowIso,
    customer_name: String(rec.customerName || ''),
    customer_phone: String(rec.customerPhone || ''),
    items: Array.isArray(rec.items) ? rec.items : [],
    total_qty: Number(rec.totalQty) || 0,
    subtotal: Number(rec.subtotal) || 0,
    discount: Number(rec.discount) || 0,
    net_amount: Number(rec.netAmount) || 0,
    payment_method: String(rec.paymentMethod || ''),
    slip_photo_url: sanitizeCoreUrlForDb(rec.slipPhotoUrl),
    note: String(rec.note || ''),
    recorded_by: String(rec.recordedBy || ''),
    recorded_by_id: String(rec.recordedById || ''),
    updated_at: toSafeIso(rec.updatedAt) || nowIso,
  };
}

export async function fetchWarehouseSalesFromSupabase(
  options?: StoreFetchOptions
): Promise<WarehouseSaleRecord[]> {
  const supabase = getSupabaseClient();
  if (!supabase) return [];

  const cutoffYmd = resolveStoreCutoffYmd(options, DEFAULT_STORE_HISTORY_DAYS);
  const collected: WarehouseSaleRecord[] = [];
  const pageSize = 1000;
  let offset = 0;

  while (offset < 20000) {
    let query = supabase
      .from('warehouse_sales')
      .select('id,bill_number,sale_date,sold_at,customer_name,customer_phone,items,total_qty,subtotal,discount,net_amount,payment_method,slip_photo_url,note,recorded_by,recorded_by_id,updated_at')
      .order('sale_date', { ascending: false })
      .order('sold_at', { ascending: false })
      .range(offset, offset + pageSize - 1);

    if (cutoffYmd) {
      query = query.gte('sale_date', cutoffYmd);
    }

    const { data, error } = await query;

    if (error) {
      throw new Error(error.message || 'ไม่สามารถดึงข้อมูลขายหน้าโกดังจาก Supabase ได้');
    }
    const rows = data || [];
    for (const row of rows) {
      collected.push(mapRowToWarehouseSale(row));
    }
    if (rows.length < pageSize) break;
    offset += pageSize;
  }

  return collected;
}

export async function upsertWarehouseSaleToSupabase(
  record: WarehouseSaleRecord
): Promise<{ mode: 'updated' | 'appended' }> {
  const supabase = getSupabaseClient();
  if (!supabase || !record?.id) {
    throw new Error('Missing Supabase client or record');
  }

  const { data: existing } = await supabase
    .from('warehouse_sales')
    .select('id')
    .eq('id', String(record.id).trim())
    .maybeSingle();

  const { error } = await supabase
    .from('warehouse_sales')
    .upsert(toWarehouseSaleRow(record), { onConflict: 'id' });

  if (error) {
    throw new Error(error.message || 'ไม่สามารถบันทึกบิลขายหน้าโกดังลง Supabase ได้');
  }
  return { mode: existing ? 'updated' : 'appended' };
}

export async function upsertWarehouseSalesBatchToSupabase(
  records: WarehouseSaleRecord[]
): Promise<number> {
  const supabase = getSupabaseClient();
  if (!supabase || records.length === 0) return 0;

  const byId = new Map<string, any>();
  for (const rec of records) {
    const row = toWarehouseSaleRow(rec);
    byId.set(row.id, row);
  }
  const rows = Array.from(byId.values());
  const chunkSize = 200;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    const { error } = await supabase.from('warehouse_sales').upsert(chunk, { onConflict: 'id' });
    if (error) {
      throw new Error(error.message || 'ไม่สามารถนำเข้าข้อมูลขายหน้าโกดังเข้า Supabase ได้');
    }
  }
  return rows.length;
}

export async function deleteWarehouseSaleFromSupabase(idOrBillNumber: string): Promise<number> {
  const clean = String(idOrBillNumber || '').trim();
  if (!clean) return 0;
  const supabase = getSupabaseClient();
  if (!supabase) return 0;

  const [byIdRes, byBillRes] = await Promise.all([
    supabase.from('warehouse_sales').select('id').eq('id', clean),
    supabase.from('warehouse_sales').select('id').eq('bill_number', clean),
  ]);

  const idSet = new Set<string>();
  for (const r of [...(byIdRes.data || []), ...(byBillRes.data || [])] as Array<{ id?: string }>) {
    if (r?.id) idSet.add(String(r.id));
  }
  const ids = Array.from(idSet);
  if (ids.length === 0) return 0;

  const { error } = await supabase.from('warehouse_sales').delete().in('id', ids);
  if (error) {
    throw new Error(error.message || 'ไม่สามารถลบบิลขายหน้าโกดังบน Supabase ได้');
  }
  return ids.length;
}

/* ============================================================================
 * 8. WATER PAPER PURCHASES (`public.water_paper_purchases`)
 * ========================================================================== */

function mapRowToWaterPaperPurchase(row: any): WaterPaperPurchaseRecord {
  return {
    id: String(row.id || ''),
    purchaseDate: String(row.purchase_date || ''),
    vehicleId: String(row.vehicle_id || '') || undefined,
    plateNumber: String(row.plate_number || '') || undefined,
    sellerName: String(row.seller_name || ''),
    bankName: String(row.bank_name || ''),
    bankAccountNumber: String(row.bank_account_number || ''),
    sheetCount: Number(row.sheet_count) || 0,
    pricePerSheet: Number(row.price_per_sheet) || 0,
    totalAmount: Number(row.total_amount) || 0,
    note: String(row.note || '') || undefined,
    recordedBy: String(row.recorded_by || ''),
    recordedById: String(row.recorded_by_id || '') || undefined,
    createdAt: row.created_at ? String(row.created_at) : '',
    updatedAt: row.updated_at ? String(row.updated_at) : '',
  };
}

function toWaterPaperPurchaseRow(rec: WaterPaperPurchaseRecord): Record<string, any> {
  const nowIso = new Date().toISOString();
  return {
    id: String(rec.id || '').trim() || `wp-${Date.now()}`,
    purchase_date: toSafeDateYmd(rec.purchaseDate),
    vehicle_id: String(rec.vehicleId || ''),
    plate_number: String(rec.plateNumber || ''),
    seller_name: String(rec.sellerName || ''),
    bank_name: String(rec.bankName || ''),
    bank_account_number: String(rec.bankAccountNumber || ''),
    sheet_count: Number(rec.sheetCount) || 0,
    price_per_sheet: Number(rec.pricePerSheet) || 0,
    total_amount: Number(rec.totalAmount) || 0,
    note: String(rec.note || ''),
    recorded_by: String(rec.recordedBy || ''),
    recorded_by_id: String(rec.recordedById || ''),
    created_at: toSafeIso(rec.createdAt) || nowIso,
    updated_at: toSafeIso(rec.updatedAt) || nowIso,
  };
}

export async function fetchWaterPaperPurchasesFromSupabase(
  options?: StoreFetchOptions
): Promise<WaterPaperPurchaseRecord[]> {
  const supabase = getSupabaseClient();
  if (!supabase) return [];

  const cutoffYmd = resolveStoreCutoffYmd(options, DEFAULT_STORE_HISTORY_DAYS);
  const collected: WaterPaperPurchaseRecord[] = [];
  const pageSize = 1000;
  let offset = 0;

  while (offset < 20000) {
    let query = supabase
      .from('water_paper_purchases')
      .select('id,purchase_date,vehicle_id,plate_number,seller_name,bank_name,bank_account_number,sheet_count,price_per_sheet,total_amount,note,recorded_by,recorded_by_id,created_at,updated_at')
      .order('purchase_date', { ascending: false })
      .order('created_at', { ascending: false })
      .range(offset, offset + pageSize - 1);

    if (cutoffYmd) {
      query = query.gte('purchase_date', cutoffYmd);
    }

    const { data, error } = await query;

    if (error) {
      throw new Error(error.message || 'ไม่สามารถดึงข้อมูลรับซื้อกระดาษห่อน้ำจาก Supabase ได้');
    }
    const rows = data || [];
    for (const row of rows) {
      collected.push(mapRowToWaterPaperPurchase(row));
    }
    if (rows.length < pageSize) break;
    offset += pageSize;
  }

  return collected;
}

export async function upsertWaterPaperPurchaseToSupabase(
  record: WaterPaperPurchaseRecord
): Promise<{ mode: 'updated' | 'appended' }> {
  const supabase = getSupabaseClient();
  if (!supabase || !record?.id) {
    throw new Error('Missing Supabase client or record');
  }

  const { data: existing } = await supabase
    .from('water_paper_purchases')
    .select('id')
    .eq('id', String(record.id).trim())
    .maybeSingle();

  const { error } = await supabase
    .from('water_paper_purchases')
    .upsert(toWaterPaperPurchaseRow(record), { onConflict: 'id' });

  if (error) {
    throw new Error(error.message || 'ไม่สามารถบันทึกรายการรับซื้อกระดาษลง Supabase ได้');
  }
  return { mode: existing ? 'updated' : 'appended' };
}

export async function upsertWaterPaperPurchasesBatchToSupabase(
  records: WaterPaperPurchaseRecord[]
): Promise<number> {
  const supabase = getSupabaseClient();
  if (!supabase || records.length === 0) return 0;

  const byId = new Map<string, any>();
  for (const rec of records) {
    const row = toWaterPaperPurchaseRow(rec);
    byId.set(row.id, row);
  }
  const rows = Array.from(byId.values());
  const chunkSize = 200;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    const { error } = await supabase
      .from('water_paper_purchases')
      .upsert(chunk, { onConflict: 'id' });
    if (error) {
      throw new Error(error.message || 'ไม่สามารถนำเข้าข้อมูลรับซื้อกระดาษเข้า Supabase ได้');
    }
  }
  return rows.length;
}

export async function deleteWaterPaperPurchaseFromSupabase(recordId: string): Promise<number> {
  const clean = String(recordId || '').trim();
  if (!clean) return 0;
  const supabase = getSupabaseClient();
  if (!supabase) return 0;

  const { data: existing } = await supabase
    .from('water_paper_purchases')
    .select('id')
    .eq('id', clean);

  if (!existing || existing.length === 0) return 0;

  const { error } = await supabase.from('water_paper_purchases').delete().eq('id', clean);
  if (error) {
    throw new Error(error.message || 'ไม่สามารถลบรายการรับซื้อกระดาษบน Supabase ได้');
  }
  return existing.length;
}
