import type {
  StaffUser,
  StockTransferItem,
  StockTransferRecord,
  StockTransferStatus,
  WarehouseColorTone,
  WarehouseRecord,
  WarehouseStatus,
} from '../types';
import { getSupabaseClient, isSupabaseConfigured } from './supabaseClient';
import { logAuditEvent } from './auditLogger';

export const DEFAULT_WAREHOUSE_ID = 'WH-MAIN';
export const ALL_WAREHOUSES_SCOPE = 'all';

const WAREHOUSES_STORAGE_KEY = 'iora_warehouses_v1';
const STOCK_TRANSFERS_STORAGE_KEY = 'iora_stock_transfers_v1';
const ACTIVE_WAREHOUSE_STORAGE_KEY = 'iora_active_warehouse_scope_v1';
export const SYSTEM_CONFIG_WAREHOUSES_KEY = 'warehouses_registry_json';
export const SYSTEM_CONFIG_USER_WH_MAP_KEY = 'user_warehouse_assignments_json';

export const DEFAULT_MAIN_WAREHOUSE: WarehouseRecord = {
  id: DEFAULT_WAREHOUSE_ID,
  code: 'WH-MAIN',
  name: 'คลังหลัก (สำนักงานใหญ่)',
  shortName: 'คลังหลัก',
  address: 'สำนักงานใหญ่ / ศูนย์กระจายสินค้าหลัก',
  phone: '',
  managerName: '',
  colorTone: 'navy',
  isMain: true,
  status: 'active',
  notes: 'คลังสินค้าเริ่มต้นของระบบ ข้อมูลเดิมทั้งหมดผูกกับคลังนี้โดยอัตโนมัติ',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

export const WAREHOUSE_COLOR_OPTIONS: ReadonlyArray<{
  value: WarehouseColorTone;
  label: string;
  swatchClass: string;
  badgeClass: string;
  dotClass: string;
}> = [
  {
    value: 'navy',
    label: 'น้ำเงินหลัก (Navy)',
    swatchClass: 'bg-[#12376A]',
    badgeClass:
      'bg-[#12376A]/10 text-[#12376A] border-[#12376A]/25 dark:bg-[#1D5297]/25 dark:text-[#93C5FD] dark:border-[#1D5297]/50',
    dotClass: 'bg-[#12376A] dark:bg-[#60A5FA]',
  },
  {
    value: 'blue',
    label: 'ฟ้า (Blue)',
    swatchClass: 'bg-sky-600',
    badgeClass:
      'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-900/30 dark:text-sky-300 dark:border-sky-800/60',
    dotClass: 'bg-sky-500',
  },
  {
    value: 'emerald',
    label: 'เขียวมรกต (Emerald)',
    swatchClass: 'bg-emerald-600',
    badgeClass:
      'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-300 dark:border-emerald-800/60',
    dotClass: 'bg-emerald-500',
  },
  {
    value: 'amber',
    label: 'ทองอำพัน (Amber)',
    swatchClass: 'bg-amber-600',
    badgeClass:
      'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-900/30 dark:text-amber-300 dark:border-amber-800/60',
    dotClass: 'bg-amber-500',
  },
  {
    value: 'purple',
    label: 'ม่วง (Purple)',
    swatchClass: 'bg-purple-600',
    badgeClass:
      'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-900/30 dark:text-purple-300 dark:border-purple-800/60',
    dotClass: 'bg-purple-500',
  },
  {
    value: 'teal',
    label: 'เขียวน้ำทะเล (Teal)',
    swatchClass: 'bg-teal-600',
    badgeClass:
      'bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-900/30 dark:text-teal-300 dark:border-teal-800/60',
    dotClass: 'bg-teal-500',
  },
  {
    value: 'rose',
    label: 'แดงกุหลาบ (Rose)',
    swatchClass: 'bg-rose-600',
    badgeClass:
      'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-900/30 dark:text-rose-300 dark:border-rose-800/60',
    dotClass: 'bg-rose-500',
  },
  {
    value: 'slate',
    label: 'เทาเข้ม (Slate)',
    swatchClass: 'bg-slate-600',
    badgeClass:
      'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
    dotClass: 'bg-slate-500',
  },
];

export function normalizeWarehouseId(id?: string | null): string {
  const clean = String(id || '').trim();
  return clean.length > 0 ? clean : DEFAULT_WAREHOUSE_ID;
}

export function getUserWarehouseId(user?: StaffUser | null): string {
  return normalizeWarehouseId(user?.warehouseId);
}

/**
 * Active allowed warehouse IDs for the currently logged-in user (synced from App).
 * - `null` means unrestricted access to all warehouses (Admin / Manager / warehouses:switch_all)
 * - `string[]` restricts `'all'` scope and single-warehouse checks to the listed warehouses only
 */
let activeAllowedWarehouseIds: string[] | null = null;

export function setActiveAllowedWarehouseIds(ids: string[] | null): void {
  if (ids === null) {
    activeAllowedWarehouseIds = null;
    return;
  }
  const normalized = Array.from(
    new Set(ids.map((id) => normalizeWarehouseId(id)).filter(Boolean))
  );
  activeAllowedWarehouseIds = normalized.length > 0 ? normalized : [DEFAULT_WAREHOUSE_ID];
}

export function getActiveAllowedWarehouseIds(): string[] | null {
  return activeAllowedWarehouseIds;
}

export function isWarehouseIdAllowed(
  warehouseId: string | undefined | null,
  allowedIdsOverride?: string[] | null
): boolean {
  const effectiveAllowed =
    allowedIdsOverride !== undefined ? allowedIdsOverride : activeAllowedWarehouseIds;
  if (effectiveAllowed === null) return true;
  return effectiveAllowed.includes(normalizeWarehouseId(warehouseId));
}

export function matchesWarehouseScope(
  recordWarehouseId: string | undefined | null,
  activeScope: string,
  allowedIdsOverride?: string[] | null
): boolean {
  const effectiveAllowed =
    allowedIdsOverride !== undefined ? allowedIdsOverride : activeAllowedWarehouseIds;
  const normalizedRecord = normalizeWarehouseId(recordWarehouseId);

  if (!activeScope || activeScope === ALL_WAREHOUSES_SCOPE) {
    if (effectiveAllowed === null) return true;
    return effectiveAllowed.includes(normalizedRecord);
  }

  const target = normalizeWarehouseId(activeScope);
  if (effectiveAllowed !== null && !effectiveAllowed.includes(target)) {
    return false;
  }
  return normalizedRecord === target;
}

export function filterByWarehouseScope<T extends { warehouseId?: string }>(
  items: T[],
  activeScope: string,
  allowedIdsOverride?: string[] | null
): T[] {
  const effectiveAllowed =
    allowedIdsOverride !== undefined ? allowedIdsOverride : activeAllowedWarehouseIds;

  if (!activeScope || activeScope === ALL_WAREHOUSES_SCOPE) {
    if (effectiveAllowed === null) return items;
    const allowedSet = new Set(effectiveAllowed.map((id) => normalizeWarehouseId(id)));
    return items.filter((item) => allowedSet.has(normalizeWarehouseId(item.warehouseId)));
  }

  const target = normalizeWarehouseId(activeScope);
  if (effectiveAllowed !== null && !effectiveAllowed.includes(target)) {
    return [];
  }
  return items.filter((item) => normalizeWarehouseId(item.warehouseId) === target);
}

export function resolveWriteWarehouseId(
  activeScope: string,
  currentUser?: StaffUser | null,
  explicitWarehouseId?: string | null
): string {
  if (explicitWarehouseId && explicitWarehouseId !== ALL_WAREHOUSES_SCOPE) {
    return normalizeWarehouseId(explicitWarehouseId);
  }
  if (activeScope && activeScope !== ALL_WAREHOUSES_SCOPE) {
    return normalizeWarehouseId(activeScope);
  }
  return getUserWarehouseId(currentUser);
}

export function getWarehouseColorOption(tone?: WarehouseColorTone) {
  return (
    WAREHOUSE_COLOR_OPTIONS.find((opt) => opt.value === tone) || WAREHOUSE_COLOR_OPTIONS[0]
  );
}

export function getWarehouseById(
  warehouses: WarehouseRecord[],
  id?: string | null
): WarehouseRecord {
  const target = normalizeWarehouseId(id);
  const found = warehouses.find((w) => w.id === target || w.code === target);
  if (found) return found;
  if (target === DEFAULT_WAREHOUSE_ID) return DEFAULT_MAIN_WAREHOUSE;
  return {
    ...DEFAULT_MAIN_WAREHOUSE,
    id: target,
    code: target,
    name: target,
    shortName: target,
    isMain: false,
    colorTone: 'slate',
  };
}

export function getWarehouseShortLabel(
  warehouses: WarehouseRecord[],
  id?: string | null
): string {
  if (id === ALL_WAREHOUSES_SCOPE) return 'ทุกคลัง (ภาพรวม)';
  const wh = getWarehouseById(warehouses, id);
  return wh.shortName || wh.name || wh.code;
}

export function ensureMainWarehousePresent(list: WarehouseRecord[]): WarehouseRecord[] {
  const map = new Map<string, WarehouseRecord>();
  for (const item of list) {
    if (!item || !item.id) continue;
    const id = normalizeWarehouseId(item.id);
    map.set(id, {
      ...item,
      id,
      code: (item.code || id).trim().toUpperCase(),
      name: (item.name || id).trim(),
      shortName: (item.shortName || item.name || id).trim(),
      colorTone: item.colorTone || (id === DEFAULT_WAREHOUSE_ID ? 'navy' : 'blue'),
      isMain: id === DEFAULT_WAREHOUSE_ID ? true : Boolean(item.isMain),
      status: item.status === 'inactive' && id !== DEFAULT_WAREHOUSE_ID ? 'inactive' : 'active',
      createdAt: item.createdAt || new Date().toISOString(),
      updatedAt: item.updatedAt || new Date().toISOString(),
    });
  }
  if (!map.has(DEFAULT_WAREHOUSE_ID)) {
    map.set(DEFAULT_WAREHOUSE_ID, { ...DEFAULT_MAIN_WAREHOUSE });
  }
  const arr = Array.from(map.values());
  arr.sort((a, b) => {
    if (a.isMain && !b.isMain) return -1;
    if (!a.isMain && b.isMain) return 1;
    if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
    return a.code.localeCompare(b.code, 'th');
  });
  return arr;
}

export function loadLocalWarehouses(): WarehouseRecord[] {
  try {
    const raw = localStorage.getItem(WAREHOUSES_STORAGE_KEY);
    if (!raw) return [DEFAULT_MAIN_WAREHOUSE];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [DEFAULT_MAIN_WAREHOUSE];
    return ensureMainWarehousePresent(parsed);
  } catch {
    return [DEFAULT_MAIN_WAREHOUSE];
  }
}

export function saveLocalWarehouses(list: WarehouseRecord[]): WarehouseRecord[] {
  const normalized = ensureMainWarehousePresent(list);
  try {
    localStorage.setItem(WAREHOUSES_STORAGE_KEY, JSON.stringify(normalized));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('iora:warehouses-updated', { detail: normalized }));
    }
  } catch {
    // ignore storage errors
  }
  return normalized;
}

export function loadSavedWarehouseScope(): string {
  try {
    return localStorage.getItem(ACTIVE_WAREHOUSE_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function saveWarehouseScopePreference(scope: string): void {
  try {
    localStorage.setItem(ACTIVE_WAREHOUSE_STORAGE_KEY, scope);
  } catch {
    // ignore storage errors
  }
}

const USER_WAREHOUSE_MAP_KEY = 'iora_user_warehouse_map_v1';

export function loadUserWarehouseAssignments(): Record<string, string> {
  try {
    const raw = localStorage.getItem(USER_WAREHOUSE_MAP_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function saveUserWarehouseAssignmentsMap(map: Record<string, string>): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(map || {})) {
    const cleanKey = String(k || '').trim().toLowerCase();
    const cleanVal = String(v || '').trim();
    if (cleanKey && cleanVal) {
      clean[cleanKey] = normalizeWarehouseId(cleanVal);
    }
  }
  try {
    localStorage.setItem(USER_WAREHOUSE_MAP_KEY, JSON.stringify(clean));
  } catch {
    // ignore storage errors
  }
  return clean;
}

export function saveUserWarehouseAssignment(emailOrId: string, warehouseId?: string): void {
  const key = String(emailOrId || '').trim().toLowerCase();
  if (!key) return;
  try {
    const map = loadUserWarehouseAssignments();
    map[key] = normalizeWarehouseId(warehouseId);
    localStorage.setItem(USER_WAREHOUSE_MAP_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

export async function fetchUserWarehouseAssignmentsFromSupabase(): Promise<Record<string, string>> {
  const local = loadUserWarehouseAssignments();
  if (!isSupabaseConfigured) return local;
  const sb = getSupabaseClient();
  if (!sb) return local;

  try {
    const { data, error } = await sb
      .from('system_config')
      .select('config_value')
      .eq('config_key', SYSTEM_CONFIG_USER_WH_MAP_KEY)
      .maybeSingle();

    if (error || !data?.config_value) return local;
    const parsed = JSON.parse(String(data.config_value));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return local;

    const merged: Record<string, string> = { ...local };
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      const cleanKey = String(k || '').trim().toLowerCase();
      const cleanVal = String(v || '').trim();
      if (cleanKey && cleanVal) {
        merged[cleanKey] = normalizeWarehouseId(cleanVal);
      }
    }
    return saveUserWarehouseAssignmentsMap(merged);
  } catch {
    return local;
  }
}

export async function syncUserWarehouseAssignmentToCloud(
  email?: string,
  userId?: string,
  warehouseId?: string
): Promise<boolean> {
  const normalizedWh = normalizeWarehouseId(warehouseId);
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanId = String(userId || '').trim().toLowerCase();
  if (cleanEmail) saveUserWarehouseAssignment(cleanEmail, normalizedWh);
  if (cleanId) saveUserWarehouseAssignment(cleanId, normalizedWh);

  if (!isSupabaseConfigured) return false;
  const sb = getSupabaseClient();
  if (!sb) return false;

  try {
    const currentCloud = await fetchUserWarehouseAssignmentsFromSupabase();
    const nextMap: Record<string, string> = { ...currentCloud };
    if (cleanEmail) nextMap[cleanEmail] = normalizedWh;
    if (cleanId) nextMap[cleanId] = normalizedWh;
    saveUserWarehouseAssignmentsMap(nextMap);

    const { error } = await sb.from('system_config').upsert(
      {
        config_key: SYSTEM_CONFIG_USER_WH_MAP_KEY,
        config_value: JSON.stringify(nextMap),
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'config_key' }
    );
    return !error;
  } catch {
    return false;
  }
}

export function resolveUserWarehouseWithFallback(user: StaffUser): string {
  const map = loadUserWarehouseAssignments();
  const byEmail = user.email ? map[user.email.trim().toLowerCase()] : undefined;
  const byId = user.id ? map[user.id.trim().toLowerCase()] : undefined;
  if (user.warehouseId && user.warehouseId.trim()) {
    const explicit = normalizeWarehouseId(user.warehouseId);
    // If user.warehouseId defaulted to WH-MAIN while shared cloud map has a specific non-main branch, prefer the cloud map
    if (explicit === DEFAULT_WAREHOUSE_ID) {
      const mapped = byEmail || byId;
      if (mapped && mapped !== DEFAULT_WAREHOUSE_ID) return normalizeWarehouseId(mapped);
    }
    return explicit;
  }
  return normalizeWarehouseId(byEmail || byId || DEFAULT_WAREHOUSE_ID);
}

export function loadLocalStockTransfers(): StockTransferRecord[] {
  try {
    const raw = localStorage.getItem(STOCK_TRANSFERS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((t) => t && t.id && t.fromWarehouseId && t.toWarehouseId)
      .sort((a, b) => String(b.dispatchedAt || '').localeCompare(String(a.dispatchedAt || '')));
  } catch {
    return [];
  }
}

export function saveLocalStockTransfers(list: StockTransferRecord[]): StockTransferRecord[] {
  const sorted = [...list].sort((a, b) =>
    String(b.dispatchedAt || '').localeCompare(String(a.dispatchedAt || ''))
  );
  try {
    localStorage.setItem(STOCK_TRANSFERS_STORAGE_KEY, JSON.stringify(sorted));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('iora:stock-transfers-updated', { detail: sorted }));
    }
  } catch {
    // ignore storage errors
  }
  return sorted;
}

function isMissingRelationError(err: unknown): boolean {
  const msg = String((err as { message?: string; code?: string })?.message || '').toLowerCase();
  const code = String((err as { code?: string })?.code || '');
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('does not exist') ||
    msg.includes('could not find the table') ||
    msg.includes('schema cache')
  );
}

// ============================================================================
// Supabase Sync (Dual-Layer: public.warehouses + public.system_config fallback)
// Guarantees instant cross-device sync even before optional SQL migration runs
// ============================================================================

function mergeWarehouseLists(
  baseList: WarehouseRecord[],
  incomingList: WarehouseRecord[]
): WarehouseRecord[] {
  const map = new Map<string, WarehouseRecord>();
  const put = (item: WarehouseRecord) => {
    if (!item || !item.id) return;
    const id = normalizeWarehouseId(item.id);
    const normalized: WarehouseRecord = {
      ...item,
      id,
      code: (item.code || id).trim().toUpperCase(),
      name: (item.name || id).trim(),
      shortName: (item.shortName || item.name || id).trim(),
      colorTone: item.colorTone || (id === DEFAULT_WAREHOUSE_ID ? 'navy' : 'blue'),
      isMain: id === DEFAULT_WAREHOUSE_ID ? true : Boolean(item.isMain),
      status: item.status === 'inactive' && id !== DEFAULT_WAREHOUSE_ID ? 'inactive' : 'active',
      createdAt: item.createdAt || '2026-01-01T00:00:00.000Z',
      updatedAt: item.updatedAt || item.createdAt || '2026-01-01T00:00:00.000Z',
    };
    const existing = map.get(id);
    if (!existing) {
      map.set(id, normalized);
      return;
    }
    if (String(normalized.updatedAt) >= String(existing.updatedAt)) {
      map.set(id, normalized);
    }
  };
  for (const item of baseList) put(item);
  for (const item of incomingList) put(item);
  return ensureMainWarehousePresent(Array.from(map.values()));
}

async function fetchWarehousesFromSystemConfig(): Promise<WarehouseRecord[] | null> {
  if (!isSupabaseConfigured) return null;
  const sb = getSupabaseClient();
  if (!sb) return null;
  try {
    const { data, error } = await sb
      .from('system_config')
      .select('config_value')
      .eq('config_key', SYSTEM_CONFIG_WAREHOUSES_KEY)
      .maybeSingle();

    if (error || !data?.config_value) return null;
    const parsed = JSON.parse(String(data.config_value));
    if (!Array.isArray(parsed) || parsed.length === 0) return null;
    return ensureMainWarehousePresent(parsed as WarehouseRecord[]);
  } catch {
    return null;
  }
}

async function saveWarehousesToSystemConfig(list: WarehouseRecord[]): Promise<boolean> {
  if (!isSupabaseConfigured) return false;
  const sb = getSupabaseClient();
  if (!sb) return false;
  try {
    const normalized = ensureMainWarehousePresent(list);
    const { error } = await sb.from('system_config').upsert(
      {
        config_key: SYSTEM_CONFIG_WAREHOUSES_KEY,
        config_value: JSON.stringify(normalized),
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'config_key' }
    );
    if (error) {
      console.warn('[WarehouseService] saveWarehousesToSystemConfig error:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('[WarehouseService] saveWarehousesToSystemConfig exception:', err);
    return false;
  }
}

async function upsertWarehouseRowsToSupabaseTable(
  records: WarehouseRecord[]
): Promise<{ ok: boolean; needsMigration?: boolean }> {
  if (!isSupabaseConfigured || records.length === 0) return { ok: false };
  const sb = getSupabaseClient();
  if (!sb) return { ok: false };
  try {
    const payload = records.map((prepared) => ({
      id: prepared.id,
      code: prepared.code,
      name: prepared.name,
      short_name: prepared.shortName,
      address: prepared.address || null,
      phone: prepared.phone || null,
      manager_name: prepared.managerName || null,
      lat: typeof prepared.lat === 'number' ? prepared.lat : null,
      lng: typeof prepared.lng === 'number' ? prepared.lng : null,
      color_tone: prepared.colorTone,
      is_main: Boolean(prepared.isMain),
      status: prepared.status,
      notes: prepared.notes || null,
      created_at: prepared.createdAt,
      updated_at: prepared.updatedAt,
    }));
    const { error } = await sb.from('warehouses').upsert(payload, { onConflict: 'id' });
    if (!error) return { ok: true };
    if (isMissingRelationError(error)) return { ok: false, needsMigration: true };
    console.warn('[WarehouseService] upsertWarehouseRows error:', error.message);
    return { ok: false };
  } catch (err) {
    console.warn('[WarehouseService] upsertWarehouseRows exception:', err);
    return { ok: false };
  }
}

export async function fetchWarehousesFromSupabase(): Promise<{
  warehouses: WarehouseRecord[];
  syncedFromCloud: boolean;
  needsMigration?: boolean;
}> {
  const local = loadLocalWarehouses();
  if (!isSupabaseConfigured) {
    return { warehouses: local, syncedFromCloud: false };
  }
  const sb = getSupabaseClient();
  if (!sb) return { warehouses: local, syncedFromCloud: false };

  let tableRows: WarehouseRecord[] = [];
  let tableAvailable = false;
  let needsMigration = false;

  const [tableOutcome, configWarehouses] = await Promise.all([
    (async () => {
      try {
        const { data, error } = await sb
          .from('warehouses')
          .select('*')
          .order('is_main', { ascending: false })
          .order('code', { ascending: true });

        if (error) {
          if (isMissingRelationError(error)) {
            return { rows: [] as WarehouseRecord[], available: false, missing: true };
          }
          console.warn('[WarehouseService] fetchWarehouses error:', error.message);
          return { rows: [] as WarehouseRecord[], available: false, missing: false };
        }

        const mapped: WarehouseRecord[] = (data || []).map((row: Record<string, unknown>) => ({
          id: normalizeWarehouseId(String(row.id || '')),
          code: String(row.code || row.id || '').trim().toUpperCase(),
          name: String(row.name || row.id || '').trim(),
          shortName: String(row.short_name || row.name || row.id || '').trim(),
          address: row.address ? String(row.address) : undefined,
          phone: row.phone ? String(row.phone) : undefined,
          managerName: row.manager_name ? String(row.manager_name) : undefined,
          lat: typeof row.lat === 'number' && Number.isFinite(row.lat) ? row.lat : undefined,
          lng: typeof row.lng === 'number' && Number.isFinite(row.lng) ? row.lng : undefined,
          colorTone: (row.color_tone as WarehouseColorTone) || 'navy',
          isMain: Boolean(row.is_main) || String(row.id) === DEFAULT_WAREHOUSE_ID,
          status: (row.status as WarehouseStatus) === 'inactive' ? 'inactive' : 'active',
          notes: row.notes ? String(row.notes) : undefined,
          createdAt: String(row.created_at || new Date().toISOString()),
          updatedAt: String(row.updated_at || new Date().toISOString()),
        }));
        return { rows: mapped, available: true, missing: false };
      } catch (err) {
        console.warn('[WarehouseService] fetchWarehouses exception:', err);
        return { rows: [] as WarehouseRecord[], available: false, missing: false };
      }
    })(),
    fetchWarehousesFromSystemConfig(),
    fetchUserWarehouseAssignmentsFromSupabase(),
  ]);

  tableRows = tableOutcome.rows;
  tableAvailable = tableOutcome.available;
  needsMigration = tableOutcome.missing;

  const hasCloudData = tableRows.length > 0 || (configWarehouses && configWarehouses.length > 0);
  const cloudMerged = hasCloudData
    ? mergeWarehouseLists(configWarehouses || [], tableRows)
    : [];

  // Merge local + cloud so any warehouse previously saved only in localStorage is preserved and auto-backfilled to cloud
  const finalMerged = mergeWarehouseLists(local, cloudMerged);

  const cloudIdSet = new Set(cloudMerged.map((w) => w.id));
  const localHasUnsyncedBranch = local.some(
    (w) =>
      !cloudIdSet.has(w.id) ||
      (w.id !== DEFAULT_WAREHOUSE_ID &&
        cloudMerged.some((cw) => cw.id === w.id && String(w.updatedAt) > String(cw.updatedAt)))
  );
  const configNeedsBackfill =
    !configWarehouses ||
    finalMerged.some((w) => !configWarehouses.some((cw) => cw.id === w.id));

  let pushedToCloud = false;
  if (localHasUnsyncedBranch || (tableRows.length > 1 && configNeedsBackfill)) {
    const [cfgOk, tblRes] = await Promise.all([
      saveWarehousesToSystemConfig(finalMerged),
      tableAvailable ? upsertWarehouseRowsToSupabaseTable(finalMerged) : Promise.resolve({ ok: false }),
    ]);
    pushedToCloud = cfgOk || tblRes.ok;
  }

  const saved = saveLocalWarehouses(finalMerged);
  return {
    warehouses: saved,
    syncedFromCloud: Boolean(hasCloudData || pushedToCloud),
    needsMigration,
  };
}

export async function syncAllLocalWarehousesToCloud(): Promise<{
  warehouses: WarehouseRecord[];
  syncedToCloud: boolean;
}> {
  const local = loadLocalWarehouses();
  const fetched = await fetchWarehousesFromSupabase();
  const merged = mergeWarehouseLists(local, fetched.warehouses);
  const [cfgOk, tblRes] = await Promise.all([
    saveWarehousesToSystemConfig(merged),
    upsertWarehouseRowsToSupabaseTable(merged),
  ]);
  const saved = saveLocalWarehouses(merged);
  return {
    warehouses: saved,
    syncedToCloud: cfgOk || tblRes.ok || fetched.syncedFromCloud,
  };
}

export function subscribeWarehousesRealtime(
  onWarehousesUpdated: (list: WarehouseRecord[]) => void
): () => void {
  if (!isSupabaseConfigured) return () => {};
  const sb = getSupabaseClient();
  if (!sb) return () => {};

  let disposed = false;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  const triggerSync = () => {
    if (disposed) return;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      if (disposed) return;
      void fetchWarehousesFromSupabase().then((res) => {
        if (!disposed) onWarehousesUpdated(res.warehouses);
      });
    }, 350);
  };

  const channel = sb
    .channel(`warehouses_sync_${Date.now()}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'warehouses' },
      () => triggerSync()
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'system_config',
        filter: `config_key=eq.${SYSTEM_CONFIG_WAREHOUSES_KEY}`,
      },
      () => triggerSync()
    )
    .subscribe();

  return () => {
    disposed = true;
    if (debounceTimer) clearTimeout(debounceTimer);
    try {
      void sb.removeChannel(channel);
    } catch {
      // ignore cleanup error
    }
  };
}

export async function upsertWarehouseRecord(
  record: WarehouseRecord,
  actor?: StaffUser | null,
  isNew = false
): Promise<{ warehouses: WarehouseRecord[]; syncedToCloud: boolean }> {
  const nowIso = new Date().toISOString();
  const cleanId = normalizeWarehouseId(record.id || record.code);
  const prepared: WarehouseRecord = {
    ...record,
    id: cleanId,
    code: (record.code || cleanId).trim().toUpperCase(),
    name: record.name.trim(),
    shortName: (record.shortName || record.name).trim(),
    isMain: cleanId === DEFAULT_WAREHOUSE_ID ? true : Boolean(record.isMain),
    status: cleanId === DEFAULT_WAREHOUSE_ID ? 'active' : record.status,
    createdAt: record.createdAt || nowIso,
    updatedAt: nowIso,
  };

  const current = loadLocalWarehouses();
  const existsIdx = current.findIndex((w) => w.id === prepared.id);
  const nextList =
    existsIdx >= 0
      ? current.map((w, idx) => (idx === existsIdx ? prepared : w))
      : [...current, prepared];
  const savedLocal = saveLocalWarehouses(nextList);

  let syncedToCloud = false;
  if (isSupabaseConfigured) {
    const [tableRes, sysConfigOk] = await Promise.all([
      upsertWarehouseRowsToSupabaseTable([prepared]),
      saveWarehousesToSystemConfig(savedLocal),
    ]);
    syncedToCloud = tableRes.ok || sysConfigOk;
  }

  logAuditEvent({
    actorOverride: actor || null,
    module: 'system',
    action: isNew ? 'CREATE' : 'UPDATE',
    entityType: 'warehouse',
    entityId: prepared.id,
    entityLabel: `${prepared.code} · ${prepared.name}`,
    summary: isNew
      ? `เพิ่มคลังสินค้าใหม่ "${prepared.name}" (${prepared.code})`
      : `อัปเดตข้อมูลคลังสินค้า "${prepared.name}" (${prepared.code})`,
  });

  return { warehouses: savedLocal, syncedToCloud };
}

export async function fetchStockTransfersFromSupabase(): Promise<{
  transfers: StockTransferRecord[];
  syncedFromCloud: boolean;
  needsMigration?: boolean;
}> {
  const local = loadLocalStockTransfers();
  if (!isSupabaseConfigured) {
    return { transfers: local, syncedFromCloud: false };
  }
  const sb = getSupabaseClient();
  if (!sb) return { transfers: local, syncedFromCloud: false };

  try {
    const { data, error } = await sb
      .from('stock_transfers')
      .select('*')
      .order('dispatched_at', { ascending: false })
      .limit(500);

    if (error) {
      if (isMissingRelationError(error)) {
        return { transfers: local, syncedFromCloud: false, needsMigration: true };
      }
      console.warn('[WarehouseService] fetchStockTransfers error:', error.message);
      return { transfers: local, syncedFromCloud: false };
    }

    if (!data) return { transfers: local, syncedFromCloud: true };

    const mapped: StockTransferRecord[] = data.map((row: Record<string, unknown>) => ({
      id: String(row.id || ''),
      transferNumber: String(row.transfer_number || ''),
      transferDate: String(row.transfer_date || ''),
      fromWarehouseId: normalizeWarehouseId(String(row.from_warehouse_id || '')),
      toWarehouseId: normalizeWarehouseId(String(row.to_warehouse_id || '')),
      status: (row.status as StockTransferStatus) || 'in_transit',
      items: Array.isArray(row.items) ? (row.items as StockTransferItem[]) : [],
      totalSentQty: Number(row.total_sent_qty || 0),
      totalReceivedQty:
        row.total_received_qty !== null && row.total_received_qty !== undefined
          ? Number(row.total_received_qty)
          : undefined,
      vehiclePlate: row.vehicle_plate ? String(row.vehicle_plate) : undefined,
      driverName: row.driver_name ? String(row.driver_name) : undefined,
      dispatchNote: row.dispatch_note ? String(row.dispatch_note) : undefined,
      createdByUserId: String(row.created_by_user_id || ''),
      createdByName: String(row.created_by_name || ''),
      dispatchedAt: String(row.dispatched_at || new Date().toISOString()),
      receivedByUserId: row.received_by_user_id ? String(row.received_by_user_id) : undefined,
      receivedByName: row.received_by_name ? String(row.received_by_name) : undefined,
      receivedAt: row.received_at ? String(row.received_at) : undefined,
      receiveNote: row.receive_note ? String(row.receive_note) : undefined,
      cancelledByName: row.cancelled_by_name ? String(row.cancelled_by_name) : undefined,
      cancelledAt: row.cancelled_at ? String(row.cancelled_at) : undefined,
      cancelReason: row.cancel_reason ? String(row.cancel_reason) : undefined,
      updatedAt: String(row.updated_at || new Date().toISOString()),
    }));

    // Merge cloud + any unsynced local items by id (preferring newer updatedAt)
    const map = new Map<string, StockTransferRecord>();
    for (const item of local) map.set(item.id, item);
    for (const item of mapped) {
      const existing = map.get(item.id);
      if (!existing || String(item.updatedAt) >= String(existing.updatedAt)) {
        map.set(item.id, item);
      }
    }
    const merged = saveLocalStockTransfers(Array.from(map.values()));
    return { transfers: merged, syncedFromCloud: true };
  } catch (err) {
    console.warn('[WarehouseService] fetchStockTransfers exception:', err);
    return { transfers: local, syncedFromCloud: false };
  }
}

async function persistStockTransferToSupabase(record: StockTransferRecord): Promise<boolean> {
  if (!isSupabaseConfigured) return false;
  const sb = getSupabaseClient();
  if (!sb) return false;
  try {
    const { error } = await sb.from('stock_transfers').upsert(
      {
        id: record.id,
        transfer_number: record.transferNumber,
        transfer_date: record.transferDate,
        from_warehouse_id: record.fromWarehouseId,
        to_warehouse_id: record.toWarehouseId,
        status: record.status,
        items: record.items,
        total_sent_qty: record.totalSentQty,
        total_received_qty:
          record.totalReceivedQty !== undefined ? record.totalReceivedQty : null,
        vehicle_plate: record.vehiclePlate || null,
        driver_name: record.driverName || null,
        dispatch_note: record.dispatchNote || null,
        created_by_user_id: record.createdByUserId,
        created_by_name: record.createdByName,
        dispatched_at: record.dispatchedAt,
        received_by_user_id: record.receivedByUserId || null,
        received_by_name: record.receivedByName || null,
        received_at: record.receivedAt || null,
        receive_note: record.receiveNote || null,
        cancelled_by_name: record.cancelledByName || null,
        cancelled_at: record.cancelledAt || null,
        cancel_reason: record.cancelReason || null,
        updated_at: record.updatedAt,
      },
      { onConflict: 'id' }
    );
    if (!error) return true;
    if (!isMissingRelationError(error)) {
      console.warn('[WarehouseService] persistStockTransfer error:', error.message);
    }
    return false;
  } catch (err) {
    console.warn('[WarehouseService] persistStockTransfer exception:', err);
    return false;
  }
}

export function generateNextTransferNumber(
  existing: StockTransferRecord[],
  dateYmd?: string
): string {
  const ymd = (dateYmd || new Date().toISOString().slice(0, 10)).replace(/-/g, '');
  const prefix = `TRF-${ymd}-`;
  let maxSeq = 0;
  for (const rec of existing) {
    if (rec.transferNumber?.startsWith(prefix)) {
      const seq = Number(rec.transferNumber.slice(prefix.length));
      if (Number.isFinite(seq) && seq > maxSeq) maxSeq = seq;
    }
  }
  return `${prefix}${String(maxSeq + 1).padStart(3, '0')}`;
}

export interface CreateStockTransferInput {
  transferDate: string;
  fromWarehouseId: string;
  toWarehouseId: string;
  items: Array<{
    productId?: string;
    sku?: string;
    productName: string;
    unit: string;
    sentQty: number;
    note?: string;
  }>;
  vehiclePlate?: string;
  driverName?: string;
  dispatchNote?: string;
}

export async function createStockTransferDispatch(
  input: CreateStockTransferInput,
  actor: StaffUser,
  canSwitchAllWarehouses: boolean,
  allowedWarehouseIds?: string[] | null
): Promise<{ record: StockTransferRecord; transfers: StockTransferRecord[]; syncedToCloud: boolean }> {
  const actorWarehouse = getUserWarehouseId(actor);
  const requestedFromWh = normalizeWarehouseId(input.fromWarehouseId);
  const canOperateFromRequested =
    canSwitchAllWarehouses ||
    (Array.isArray(allowedWarehouseIds)
      ? allowedWarehouseIds.map((id) => normalizeWarehouseId(id)).includes(requestedFromWh)
      : requestedFromWh === actorWarehouse);

  if (!canOperateFromRequested && Array.isArray(allowedWarehouseIds) && allowedWarehouseIds.length > 1) {
    throw new Error('คุณไม่มีสิทธิ์สร้างใบส่งโอนออกจากคลังต้นทางที่เลือก');
  }

  const fromWh = canOperateFromRequested ? requestedFromWh : actorWarehouse;
  const toWh = normalizeWarehouseId(input.toWarehouseId);

  if (fromWh === toWh) {
    throw new Error('คลังต้นทางและคลังปลายทางต้องเป็นคนละคลังกัน');
  }
  const cleanItems: StockTransferItem[] = input.items
    .filter((i) => i.productName.trim() && Number(i.sentQty) > 0)
    .map((i, idx) => ({
      id: `trf_item_${Date.now()}_${idx}`,
      productId: i.productId,
      sku: i.sku,
      productName: i.productName.trim(),
      unit: i.unit || 'แพค',
      sentQty: Math.round(Number(i.sentQty)),
      note: i.note?.trim() || undefined,
    }));

  if (cleanItems.length === 0) {
    throw new Error('กรุณาเลือกสินค้าและระบุจำนวนส่งโอนอย่างน้อย 1 รายการ');
  }

  const existing = loadLocalStockTransfers();
  const nowIso = new Date().toISOString();
  const transferDate = input.transferDate || nowIso.slice(0, 10);
  const transferNumber = generateNextTransferNumber(existing, transferDate);
  const totalSentQty = cleanItems.reduce((sum, it) => sum + it.sentQty, 0);

  const record: StockTransferRecord = {
    id: `trf_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    transferNumber,
    transferDate,
    fromWarehouseId: fromWh,
    toWarehouseId: toWh,
    status: 'in_transit',
    items: cleanItems,
    totalSentQty,
    vehiclePlate: input.vehiclePlate?.trim() || undefined,
    driverName: input.driverName?.trim() || undefined,
    dispatchNote: input.dispatchNote?.trim() || undefined,
    createdByUserId: actor.id,
    createdByName: actor.name,
    dispatchedAt: nowIso,
    updatedAt: nowIso,
  };

  const nextList = saveLocalStockTransfers([record, ...existing]);
  const syncedToCloud = await persistStockTransferToSupabase(record);

  logAuditEvent({
    actorOverride: actor,
    module: 'store',
    action: 'TRANSFER',
    entityType: 'stock_transfer',
    entityId: record.id,
    entityLabel: record.transferNumber,
    summary: `สร้างใบส่งโอน ${record.transferNumber} จาก ${fromWh} ไป ${toWh} (${cleanItems.length} รายการ รวม ${totalSentQty} หน่วย)`,
  });

  return { record, transfers: nextList, syncedToCloud };
}

export async function confirmStockTransferReceive(
  transferId: string,
  receivedByItemId: Record<string, { receivedQty: number; note?: string }>,
  receiveNote: string,
  actor: StaffUser,
  canSwitchAllWarehouses: boolean,
  allowedWarehouseIds?: string[] | null
): Promise<{ record: StockTransferRecord; transfers: StockTransferRecord[]; syncedToCloud: boolean }> {
  const existing = loadLocalStockTransfers();
  const target = existing.find((t) => t.id === transferId);
  if (!target) {
    throw new Error('ไม่พบเอกสารใบโอนย้ายสินค้าที่ต้องการตรวจรับ');
  }
  if (target.status !== 'in_transit') {
    throw new Error('ใบโอนย้ายนี้ถูกดำเนินการเสร็จสิ้นหรือยกเลิกไปแล้ว');
  }

  const actorWarehouse = getUserWarehouseId(actor);
  const targetToWh = normalizeWarehouseId(target.toWarehouseId);
  const canReceiveTarget =
    canSwitchAllWarehouses ||
    (Array.isArray(allowedWarehouseIds)
      ? allowedWarehouseIds.map((id) => normalizeWarehouseId(id)).includes(targetToWh)
      : targetToWh === actorWarehouse);

  if (!canReceiveTarget) {
    throw new Error('เฉพาะพนักงานหรือผู้ดูแลคลังปลายทางเท่านั้นที่สามารถกดตรวจรับเข้าคลังนี้ได้');
  }

  const nowIso = new Date().toISOString();
  const updatedItems: StockTransferItem[] = target.items.map((item) => {
    const entry = receivedByItemId[item.id];
    const recQty =
      entry && Number.isFinite(Number(entry.receivedQty))
        ? Math.max(0, Math.round(Number(entry.receivedQty)))
        : item.sentQty;
    return {
      ...item,
      receivedQty: recQty,
      diffQty: recQty - item.sentQty,
      note: entry?.note !== undefined ? entry.note.trim() || undefined : item.note,
    };
  });

  const totalReceivedQty = updatedItems.reduce((sum, it) => sum + (it.receivedQty ?? 0), 0);

  const updated: StockTransferRecord = {
    ...target,
    status: 'completed',
    items: updatedItems,
    totalReceivedQty,
    receivedByUserId: actor.id,
    receivedByName: actor.name,
    receivedAt: nowIso,
    receiveNote: receiveNote.trim() || undefined,
    updatedAt: nowIso,
  };

  const nextList = saveLocalStockTransfers(
    existing.map((t) => (t.id === transferId ? updated : t))
  );
  const syncedToCloud = await persistStockTransferToSupabase(updated);

  const hasDiff = updatedItems.some((it) => (it.diffQty ?? 0) !== 0);
  logAuditEvent({
    actorOverride: actor,
    module: 'store',
    action: 'STATUS_CHANGE',
    entityType: 'stock_transfer',
    entityId: updated.id,
    entityLabel: updated.transferNumber,
    summary: `ตรวจรับสินค้าเข้าคลัง ${updated.toWarehouseId} ตามใบโอน ${updated.transferNumber} (รับจริง ${totalReceivedQty}/${updated.totalSentQty} หน่วย${hasDiff ? ' · มีส่วนต่าง' : ''})`,
  });

  return { record: updated, transfers: nextList, syncedToCloud };
}

export async function cancelStockTransfer(
  transferId: string,
  cancelReason: string,
  actor: StaffUser,
  canSwitchAllWarehouses: boolean,
  allowedWarehouseIds?: string[] | null
): Promise<{ record: StockTransferRecord; transfers: StockTransferRecord[]; syncedToCloud: boolean }> {
  const existing = loadLocalStockTransfers();
  const target = existing.find((t) => t.id === transferId);
  if (!target) {
    throw new Error('ไม่พบเอกสารใบโอนย้ายสินค้า');
  }
  if (target.status !== 'in_transit') {
    throw new Error('สามารถยกเลิกได้เฉพาะใบโอนที่อยู่ระหว่างรอปลายทางรับเท่านั้น');
  }

  const actorWarehouse = getUserWarehouseId(actor);
  const targetFromWh = normalizeWarehouseId(target.fromWarehouseId);
  const canCancelTarget =
    canSwitchAllWarehouses ||
    (Array.isArray(allowedWarehouseIds)
      ? allowedWarehouseIds.map((id) => normalizeWarehouseId(id)).includes(targetFromWh)
      : targetFromWh === actorWarehouse);

  if (!canCancelTarget) {
    throw new Error('เฉพาะผู้ดูแลคลังต้นทางหรือแอดมินเท่านั้นที่สามารถยกเลิกใบโอนนี้ได้');
  }

  const nowIso = new Date().toISOString();
  const updated: StockTransferRecord = {
    ...target,
    status: 'cancelled',
    cancelledByName: actor.name,
    cancelledAt: nowIso,
    cancelReason: cancelReason.trim() || 'ยกเลิกโดยผู้ส่งโอน',
    updatedAt: nowIso,
  };

  const nextList = saveLocalStockTransfers(
    existing.map((t) => (t.id === transferId ? updated : t))
  );
  const syncedToCloud = await persistStockTransferToSupabase(updated);

  logAuditEvent({
    actorOverride: actor,
    module: 'store',
    action: 'STATUS_CHANGE',
    entityType: 'stock_transfer',
    entityId: updated.id,
    entityLabel: updated.transferNumber,
    summary: `ยกเลิกใบโอนย้าย ${updated.transferNumber} (${updated.cancelReason})`,
  });

  return { record: updated, transfers: nextList, syncedToCloud };
}

export interface ProductTransferMovement {
  productKey: string;
  productName: string;
  unit: string;
  receivedInQty: number;
  sentOutQty: number;
  inTransitOutQty: number;
  inTransitInQty: number;
  netDelta: number;
}

export function computeWarehouseTransferMovements(
  transfers: StockTransferRecord[],
  warehouseId: string
): Record<string, ProductTransferMovement> {
  const targetWh = normalizeWarehouseId(warehouseId);
  const map: Record<string, ProductTransferMovement> = {};

  for (const trf of transfers) {
    if (trf.status === 'cancelled') continue;
    const isOut = normalizeWarehouseId(trf.fromWarehouseId) === targetWh;
    const isIn = normalizeWarehouseId(trf.toWarehouseId) === targetWh;
    if (!isOut && !isIn) continue;

    for (const item of trf.items) {
      const key = item.productName.trim().toLowerCase();
      if (!map[key]) {
        map[key] = {
          productKey: key,
          productName: item.productName,
          unit: item.unit || 'แพค',
          receivedInQty: 0,
          sentOutQty: 0,
          inTransitOutQty: 0,
          inTransitInQty: 0,
          netDelta: 0,
        };
      }
      if (isOut) {
        if (trf.status === 'completed') {
          map[key].sentOutQty += item.sentQty;
          map[key].netDelta -= item.sentQty;
        } else if (trf.status === 'in_transit') {
          map[key].inTransitOutQty += item.sentQty;
        }
      }
      if (isIn) {
        if (trf.status === 'completed') {
          const qty = item.receivedQty ?? item.sentQty;
          map[key].receivedInQty += qty;
          map[key].netDelta += qty;
        } else if (trf.status === 'in_transit') {
          map[key].inTransitInQty += item.sentQty;
        }
      }
    }
  }
  return map;
}

export function escapeHtmlForPrint(text: unknown): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildTransferSlipPrintHtml(
  transfer: StockTransferRecord,
  warehouses: WarehouseRecord[]
): string {
  const fromWh = getWarehouseById(warehouses, transfer.fromWarehouseId);
  const toWh = getWarehouseById(warehouses, transfer.toWarehouseId);
  const statusLabel =
    transfer.status === 'completed'
      ? 'ตรวจรับเข้าคลังแล้ว'
      : transfer.status === 'cancelled'
      ? 'ยกเลิกแล้ว'
      : 'กำลังขนส่ง / รอปลายทางตรวจรับ';

  const rowsHtml = transfer.items
    .map((item, idx) => {
      const receivedText =
        transfer.status === 'completed' ? String(item.receivedQty ?? item.sentQty) : '________';
      const diffText =
        transfer.status === 'completed'
          ? (item.diffQty ?? 0) === 0
            ? '0'
            : (item.diffQty ?? 0) > 0
            ? `+${item.diffQty}`
            : String(item.diffQty)
          : '-';
      return `
        <tr>
          <td style="text-align:center;">${idx + 1}</td>
          <td>
            <div style="font-weight:600;">${escapeHtmlForPrint(item.productName)}</div>
            ${item.sku ? `<div style="font-size:11px;color:#64748b;">SKU: ${escapeHtmlForPrint(item.sku)}</div>` : ''}
          </td>
          <td style="text-align:center;">${escapeHtmlForPrint(item.unit)}</td>
          <td style="text-align:right;font-weight:700;">${item.sentQty.toLocaleString()}</td>
          <td style="text-align:right;font-weight:700;">${escapeHtmlForPrint(receivedText)}</td>
          <td style="text-align:center;">${escapeHtmlForPrint(diffText)}</td>
          <td>${escapeHtmlForPrint(item.note || '')}</td>
        </tr>
      `;
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="th">
<head>
  <meta charset="UTF-8" />
  <title>ใบโอนย้ายสินค้า ${escapeHtmlForPrint(transfer.transferNumber)}</title>
  <style>
    @page { size: A4 portrait; margin: 14mm; }
    body { font-family: 'Sarabun', 'Noto Sans Thai', sans-serif; color: #0f172a; margin: 0; font-size: 13px; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #12376A; padding-bottom: 12px; margin-bottom: 16px; }
    .title { font-size: 20px; font-weight: 800; color: #12376A; margin: 0; }
    .subtitle { font-size: 12px; color: #475569; margin-top: 2px; }
    .doc-box { text-align: right; }
    .doc-no { font-size: 16px; font-weight: 800; color: #12376A; }
    .badge { display: inline-block; padding: 3px 10px; border-radius: 6px; font-size: 11px; font-weight: 700; margin-top: 4px; background: #eff6ff; color: #1d5297; border: 1px solid #bfdbfe; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 16px; }
    .card { border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px 12px; background: #f8fafc; }
    .card-label { font-size: 11px; font-weight: 700; color: #64748b; text-transform: uppercase; margin-bottom: 4px; }
    .card-name { font-size: 15px; font-weight: 800; color: #0f172a; }
    .meta { font-size: 12px; color: #475569; margin-top: 3px; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 16px; }
    th { background: #12376A; color: #ffffff; padding: 8px 10px; font-size: 12px; text-align: left; }
    td { border: 1px solid #cbd5e1; padding: 8px 10px; vertical-align: top; }
    tr:nth-child(even) td { background: #f8fafc; }
    .summary-row td { background: #eff6ff !important; font-weight: 800; }
    .notes { border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; margin-bottom: 24px; font-size: 12px; }
    .sign-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; margin-top: 28px; }
    .sign-box { text-align: center; }
    .sign-line { border-bottom: 1px dashed #64748b; height: 34px; margin-bottom: 6px; }
    .sign-label { font-weight: 700; font-size: 12px; color: #0f172a; }
    .sign-sub { font-size: 11px; color: #64748b; margin-top: 2px; }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <h1 class="title">ใบโอนย้ายสินค้าระหว่างคลัง (Stock Transfer Slip)</h1>
      <div class="subtitle">เอกสารกำกับการส่งโอนและตรวจรับสินค้าเข้าคลังปลายทาง</div>
    </div>
    <div class="doc-box">
      <div class="doc-no">${escapeHtmlForPrint(transfer.transferNumber)}</div>
      <div class="subtitle">วันที่โอน: ${escapeHtmlForPrint(transfer.transferDate)}</div>
      <div class="badge">${escapeHtmlForPrint(statusLabel)}</div>
    </div>
  </div>

  <div class="grid">
    <div class="card">
      <div class="card-label">คลังต้นทาง (ผู้ส่งโอน)</div>
      <div class="card-name">${escapeHtmlForPrint(fromWh.name)} (${escapeHtmlForPrint(fromWh.code)})</div>
      <div class="meta">${escapeHtmlForPrint(fromWh.address || '-')}</div>
      <div class="meta">ผู้ส่งโอน: ${escapeHtmlForPrint(transfer.createdByName)}</div>
    </div>
    <div class="card">
      <div class="card-label">คลังปลายทาง (ผู้ตรวจรับ)</div>
      <div class="card-name">${escapeHtmlForPrint(toWh.name)} (${escapeHtmlForPrint(toWh.code)})</div>
      <div class="meta">${escapeHtmlForPrint(toWh.address || '-')}</div>
      <div class="meta">ผู้ตรวจรับ: ${escapeHtmlForPrint(transfer.receivedByName || 'รอตรวจรับเข้าคลัง')}</div>
    </div>
  </div>

  <div class="notes">
    <strong>ข้อมูลขนส่ง:</strong>
    ทะเบียนรถ ${escapeHtmlForPrint(transfer.vehiclePlate || '-')} ·
    พนักงานขับรถ ${escapeHtmlForPrint(transfer.driverName || '-')}
    ${transfer.dispatchNote ? `<br/><strong>หมายเหตุต้นทาง:</strong> ${escapeHtmlForPrint(transfer.dispatchNote)}` : ''}
    ${transfer.receiveNote ? `<br/><strong>หมายเหตุปลายทาง:</strong> ${escapeHtmlForPrint(transfer.receiveNote)}` : ''}
  </div>

  <table>
    <thead>
      <tr>
        <th style="width:44px;text-align:center;">ลำดับ</th>
        <th>รายการสินค้า</th>
        <th style="width:70px;text-align:center;">หน่วย</th>
        <th style="width:90px;text-align:right;">จำนวนส่ง</th>
        <th style="width:90px;text-align:right;">จำนวนรับจริง</th>
        <th style="width:70px;text-align:center;">ผลต่าง</th>
        <th style="width:140px;">หมายเหตุ</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
      <tr class="summary-row">
        <td colspan="3" style="text-align:right;">รวมจำนวนทั้งหมด (${transfer.items.length} รายการ)</td>
        <td style="text-align:right;">${transfer.totalSentQty.toLocaleString()}</td>
        <td style="text-align:right;">${transfer.status === 'completed' ? (transfer.totalReceivedQty ?? transfer.totalSentQty).toLocaleString() : '-'}</td>
        <td colspan="2"></td>
      </tr>
    </tbody>
  </table>

  <div class="sign-grid">
    <div class="sign-box">
      <div class="sign-line"></div>
      <div class="sign-label">ผู้จ่ายสินค้า (คลังต้นทาง)</div>
      <div class="sign-sub">${escapeHtmlForPrint(transfer.createdByName)}</div>
    </div>
    <div class="sign-box">
      <div class="sign-line"></div>
      <div class="sign-label">พนักงานขับรถ / ผู้นำส่ง</div>
      <div class="sign-sub">${escapeHtmlForPrint(transfer.driverName || '................................')}</div>
    </div>
    <div class="sign-box">
      <div class="sign-line"></div>
      <div class="sign-label">ผู้ตรวจรับเข้าคลัง (ปลายทาง)</div>
      <div class="sign-sub">${escapeHtmlForPrint(transfer.receivedByName || '................................')}</div>
    </div>
  </div>
</body>
</html>`;
}

export const MULTI_WAREHOUSE_MIGRATION_SQL = `-- ============================================================================
-- Multi-Warehouse System Migration SQL (Idempotent / Zero-Downtime)
-- รันใน Supabase SQL Editor เพื่อรองรับการแยกคลังและโอนย้ายสินค้าระหว่างคลัง
-- ข้อมูลเดิมทั้งหมดจะได้รับค่าเริ่มต้นเป็น 'WH-MAIN' (คลังหลัก) อัตโนมัติ
-- ============================================================================

-- 1. ตารางทะเบียนคลังสินค้า (warehouses)
CREATE TABLE IF NOT EXISTS public.warehouses (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  short_name TEXT NOT NULL,
  address TEXT,
  phone TEXT,
  manager_name TEXT,
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  color_tone TEXT NOT NULL DEFAULT 'navy',
  is_main BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'active',
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.warehouses (id, code, name, short_name, address, color_tone, is_main, status)
VALUES ('WH-MAIN', 'WH-MAIN', 'คลังหลัก (สำนักงานใหญ่)', 'คลังหลัก', 'สำนักงานใหญ่ / ศูนย์กระจายสินค้าหลัก', 'navy', TRUE, 'active')
ON CONFLICT (id) DO NOTHING;

-- 2. ตารางใบโอนย้ายสินค้าระหว่างคลังแบบ 2 ขั้นตอน (stock_transfers)
CREATE TABLE IF NOT EXISTS public.stock_transfers (
  id TEXT PRIMARY KEY,
  transfer_number TEXT NOT NULL UNIQUE,
  transfer_date DATE NOT NULL,
  from_warehouse_id TEXT NOT NULL REFERENCES public.warehouses(id),
  to_warehouse_id TEXT NOT NULL REFERENCES public.warehouses(id),
  status TEXT NOT NULL DEFAULT 'in_transit',
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  total_sent_qty INTEGER NOT NULL DEFAULT 0,
  total_received_qty INTEGER,
  vehicle_plate TEXT,
  driver_name TEXT,
  dispatch_note TEXT,
  created_by_user_id TEXT NOT NULL,
  created_by_name TEXT NOT NULL,
  dispatched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  received_by_user_id TEXT,
  received_by_name TEXT,
  received_at TIMESTAMPTZ,
  receive_note TEXT,
  cancelled_by_name TEXT,
  cancelled_at TIMESTAMPTZ,
  cancel_reason TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_stock_transfers_from_wh ON public.stock_transfers (from_warehouse_id, status);
CREATE INDEX IF NOT EXISTS idx_stock_transfers_to_wh ON public.stock_transfers (to_warehouse_id, status);

-- 3. เพิ่มคอลัมน์ warehouse_id ในตารางเดิมทั้งหมด (ค่าเริ่มต้น 'WH-MAIN')
ALTER TABLE IF EXISTS public.staff_users ADD COLUMN IF NOT EXISTS warehouse_id TEXT DEFAULT 'WH-MAIN';
ALTER TABLE IF EXISTS public.sales_routes ADD COLUMN IF NOT EXISTS warehouse_id TEXT DEFAULT 'WH-MAIN';
ALTER TABLE IF EXISTS public.daily_stock_counts ADD COLUMN IF NOT EXISTS warehouse_id TEXT DEFAULT 'WH-MAIN';
ALTER TABLE IF EXISTS public.warehouse_sales ADD COLUMN IF NOT EXISTS warehouse_id TEXT DEFAULT 'WH-MAIN';
ALTER TABLE IF EXISTS public.water_paper_purchases ADD COLUMN IF NOT EXISTS warehouse_id TEXT DEFAULT 'WH-MAIN';
ALTER TABLE IF EXISTS public.sales_orders ADD COLUMN IF NOT EXISTS warehouse_id TEXT DEFAULT 'WH-MAIN';
ALTER TABLE IF EXISTS public.sales_customers ADD COLUMN IF NOT EXISTS warehouse_id TEXT DEFAULT 'WH-MAIN';
ALTER TABLE IF EXISTS public.sales_checkins ADD COLUMN IF NOT EXISTS warehouse_id TEXT DEFAULT 'WH-MAIN';
ALTER TABLE IF EXISTS public.sales_expenses ADD COLUMN IF NOT EXISTS warehouse_id TEXT DEFAULT 'WH-MAIN';
ALTER TABLE IF EXISTS public.sales_deposits ADD COLUMN IF NOT EXISTS warehouse_id TEXT DEFAULT 'WH-MAIN';
ALTER TABLE IF EXISTS public.fleet_vehicles ADD COLUMN IF NOT EXISTS warehouse_id TEXT DEFAULT 'WH-MAIN';
ALTER TABLE IF EXISTS public.vehicle_maintenance ADD COLUMN IF NOT EXISTS warehouse_id TEXT DEFAULT 'WH-MAIN';
ALTER TABLE IF EXISTS public.hired_vehicle_trips ADD COLUMN IF NOT EXISTS warehouse_id TEXT DEFAULT 'WH-MAIN';
ALTER TABLE IF EXISTS public.hired_transfer_slips ADD COLUMN IF NOT EXISTS warehouse_id TEXT DEFAULT 'WH-MAIN';
ALTER TABLE IF EXISTS public.partner_deposit_vehicles ADD COLUMN IF NOT EXISTS warehouse_id TEXT DEFAULT 'WH-MAIN';
ALTER TABLE IF EXISTS public.daily_route_schedules ADD COLUMN IF NOT EXISTS warehouse_id TEXT DEFAULT 'WH-MAIN';
ALTER TABLE IF EXISTS public.online_delivery_plan ADD COLUMN IF NOT EXISTS warehouse_id TEXT DEFAULT 'WH-MAIN';
ALTER TABLE IF EXISTS public.sales_delivery_plan ADD COLUMN IF NOT EXISTS warehouse_id TEXT DEFAULT 'WH-MAIN';
ALTER TABLE IF EXISTS public.online_delivery_pods ADD COLUMN IF NOT EXISTS warehouse_id TEXT DEFAULT 'WH-MAIN';
ALTER TABLE IF EXISTS public.driver_daily_expense_logs ADD COLUMN IF NOT EXISTS warehouse_id TEXT DEFAULT 'WH-MAIN';
ALTER TABLE IF EXISTS public.online_customer_cases ADD COLUMN IF NOT EXISTS warehouse_id TEXT DEFAULT 'WH-MAIN';

-- 4. ตารางรับเข้า-จ่ายออกสินค้า (warehouse_stock_movements) และเกณฑ์สต๊อคขั้นต่ำ (warehouse_min_stock_rules)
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

ALTER TABLE public.warehouses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.warehouse_stock_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.warehouse_min_stock_rules ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "warehouses_all_access" ON public.warehouses;
CREATE POLICY "warehouses_all_access"
  ON public.warehouses
  FOR ALL USING (true) WITH CHECK (char_length(trim(id)) >= 1);

DROP POLICY IF EXISTS "stock_transfers_all_access" ON public.stock_transfers;
CREATE POLICY "stock_transfers_all_access"
  ON public.stock_transfers
  FOR ALL USING (true) WITH CHECK (char_length(trim(id)) >= 1);

DROP POLICY IF EXISTS "wh_movements_all_access" ON public.warehouse_stock_movements;
CREATE POLICY "wh_movements_all_access"
  ON public.warehouse_stock_movements
  FOR ALL USING (true) WITH CHECK (char_length(trim(id)) >= 1);

DROP POLICY IF EXISTS "wh_min_stock_all_access" ON public.warehouse_min_stock_rules;
CREATE POLICY "wh_min_stock_all_access"
  ON public.warehouse_min_stock_rules
  FOR ALL USING (true) WITH CHECK (char_length(trim(id)) >= 1);

-- 5. เปิดสิทธิ์ SELECT/UPDATE คอลัมน์ warehouse_id บน public.staff_users (สำหรับฐานข้อมูลที่มี column-level grant)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'staff_users' AND column_name = 'warehouse_id'
  ) THEN
    EXECUTE 'GRANT SELECT (warehouse_id), UPDATE (warehouse_id) ON public.staff_users TO anon, authenticated';
  END IF;
END $$;

-- 6. เปิด Realtime สำหรับตาราง warehouses และ stock_transfers
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'warehouses'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.warehouses;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'stock_transfers'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.stock_transfers;
  END IF;
END $$;
`;

