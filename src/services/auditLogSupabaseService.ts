import { RealtimeChannel } from '@supabase/supabase-js';
import type {
  AuditLogAction,
  AuditLogEntry,
  AuditLogFieldChange,
  AuditLogModule,
} from '../types';
import { getBangkokMonthKey } from './googleSheets';
import { getSupabaseClient, isSupabaseConfigured } from './supabaseClient';

const AUDIT_LOGS_TABLE = 'audit_logs';
const VALID_MODULES = new Set<AuditLogModule>([
  'auth',
  'sales',
  'logistics',
  'online',
  'driver',
  'store',
  'system',
]);
const VALID_ACTIONS = new Set<AuditLogAction>([
  'LOGIN',
  'LOGOUT',
  'CREATE',
  'UPDATE',
  'DELETE',
  'STATUS_CHANGE',
  'TRANSFER',
  'PRINT',
  'EXPORT',
  'SETTING',
]);

interface SupabaseAuditLogRow {
  log_id: string;
  created_at: string;
  month_key: string;
  actor_id: string;
  actor_name: string;
  actor_role: string;
  module: string;
  action: string;
  entity_type: string;
  entity_id: string;
  entity_label: string;
  summary: string;
  changes: Record<string, AuditLogFieldChange> | null;
  status: string;
  source: string;
  device: string;
}

export function isMissingAuditLogsTableError(err: unknown): boolean {
  if (!err) return false;
  const obj = err as { code?: string; message?: string; details?: string };
  const code = String(obj.code || '');
  const msg = `${obj.message || ''} ${obj.details || ''}`.toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('does not exist') ||
    msg.includes('could not find the table') ||
    msg.includes('relation "public.audit_logs" does not exist')
  );
}

function normalizeModule(raw: unknown): AuditLogModule {
  const val = String(raw || '').trim() as AuditLogModule;
  return VALID_MODULES.has(val) ? val : 'system';
}

function normalizeAction(raw: unknown): AuditLogAction {
  const val = String(raw || '').trim() as AuditLogAction;
  return VALID_ACTIONS.has(val) ? val : 'UPDATE';
}

function toSafeIsoTimestamp(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return new Date().toISOString();
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return new Date().toISOString();
  return parsed.toISOString();
}

function toSafeMonthKey(monthKey: string | undefined, isoTimestamp: string): string {
  const clean = String(monthKey || '').trim();
  if (/^\d{4}_\d{2}$/.test(clean)) return clean;
  return getBangkokMonthKey(isoTimestamp);
}

function toSupabaseRow(entry: AuditLogEntry): SupabaseAuditLogRow {
  const createdAt = toSafeIsoTimestamp(entry.timestamp);
  const logId = String(entry.logId || '').trim().slice(0, 80) || `LOG-${Date.now()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
  const summary = String(entry.summary || entry.entityLabel || entry.action || 'บันทึกเหตุการณ์').trim().slice(0, 2000);
  return {
    log_id: logId,
    created_at: createdAt,
    month_key: toSafeMonthKey(entry.monthKey, createdAt),
    actor_id: String(entry.actorId || '').trim().slice(0, 160),
    actor_name: String(entry.actorName || 'ระบบ').trim().slice(0, 160) || 'ระบบ',
    actor_role: String(entry.actorRole || '').trim().slice(0, 80),
    module: normalizeModule(entry.module),
    action: normalizeAction(entry.action),
    entity_type: String(entry.entityType || '').trim().slice(0, 120),
    entity_id: String(entry.entityId || '').trim().slice(0, 160),
    entity_label: String(entry.entityLabel || '').trim().slice(0, 300),
    summary,
    changes: entry.changes && Object.keys(entry.changes).length > 0 ? entry.changes : null,
    status: entry.status === 'failed' ? 'failed' : 'success',
    source: String(entry.source || '').trim().slice(0, 120),
    device: entry.device === 'Mobile' ? 'Mobile' : 'Desktop',
  };
}

function fromSupabaseRow(row: SupabaseAuditLogRow): AuditLogEntry {
  const ts = row.created_at || new Date().toISOString();
  return {
    logId: String(row.log_id || ''),
    timestamp: ts,
    monthKey: toSafeMonthKey(row.month_key, ts),
    actorId: String(row.actor_id || ''),
    actorName: String(row.actor_name || 'ระบบ'),
    actorRole: String(row.actor_role || ''),
    module: normalizeModule(row.module),
    action: normalizeAction(row.action),
    entityType: String(row.entity_type || ''),
    entityId: String(row.entity_id || ''),
    entityLabel: String(row.entity_label || ''),
    summary: String(row.summary || ''),
    changes:
      row.changes && typeof row.changes === 'object' && Object.keys(row.changes).length > 0
        ? row.changes
        : undefined,
    status: row.status === 'failed' ? 'failed' : 'success',
    source: row.source || undefined,
    device: row.device === 'Mobile' ? 'Mobile' : 'Desktop',
  };
}

export interface SupabaseAuditReadyState {
  configured: boolean;
  ready: boolean;
  missingTable: boolean;
  error?: string;
}

const AUDIT_READY_CACHE_TTL_MS = 30 * 60_000;
let cachedAuditReady: { state: SupabaseAuditReadyState; ts: number } | null = null;

export async function checkSupabaseAuditLogsReady(
  forceRefresh = false
): Promise<SupabaseAuditReadyState> {
  const supabase = getSupabaseClient();
  if (!supabase || !isSupabaseConfigured) {
    return { configured: false, ready: false, missingTable: false };
  }
  if (
    !forceRefresh &&
    cachedAuditReady &&
    cachedAuditReady.state.ready &&
    Date.now() - cachedAuditReady.ts < AUDIT_READY_CACHE_TTL_MS
  ) {
    return cachedAuditReady.state;
  }

  // Lightweight 1-row existence check (avoids count:'exact' full-table scan)
  const { error } = await supabase.from(AUDIT_LOGS_TABLE).select('log_id').limit(1);

  if (!error) {
    const state: SupabaseAuditReadyState = { configured: true, ready: true, missingTable: false };
    cachedAuditReady = { state, ts: Date.now() };
    return state;
  }
  if (isMissingAuditLogsTableError(error)) {
    return {
      configured: true,
      ready: false,
      missingTable: true,
      error: 'ยังไม่ได้สร้างตาราง audit_logs บน Supabase',
    };
  }
  return {
    configured: true,
    ready: false,
    missingTable: false,
    error: error.message || 'ไม่สามารถเชื่อมต่อตาราง audit_logs ได้',
  };
}

/**
 * Idempotent batch insert (ON CONFLICT (log_id) DO NOTHING) into Supabase `audit_logs`.
 * Safe for both live queue flushing and historical Google Sheets migration.
 */
export async function upsertAuditLogsBatchToSupabase(
  entries: AuditLogEntry[],
  chunkSize = 200
): Promise<{ processed: number; missingTable?: boolean }> {
  const supabase = getSupabaseClient();
  if (!supabase || !isSupabaseConfigured || entries.length === 0) {
    return { processed: 0 };
  }

  // Deduplicate by log_id within this batch before sending
  const byId = new Map<string, SupabaseAuditLogRow>();
  for (const entry of entries) {
    const row = toSupabaseRow(entry);
    if (!byId.has(row.log_id)) {
      byId.set(row.log_id, row);
    }
  }
  const uniqueRows = Array.from(byId.values());
  let processed = 0;

  for (let i = 0; i < uniqueRows.length; i += chunkSize) {
    const chunk = uniqueRows.slice(i, i + chunkSize);
    const { error } = await supabase
      .from(AUDIT_LOGS_TABLE)
      .upsert(chunk, { onConflict: 'log_id', ignoreDuplicates: true });

    if (error) {
      if (isMissingAuditLogsTableError(error)) {
        return { processed, missingTable: true };
      }
      throw new Error(error.message || 'ไม่สามารถบันทึก Audit Log ลง Supabase ได้');
    }
    processed += chunk.length;
  }

  return { processed };
}

export interface FetchSupabaseAuditLogsParams {
  monthKey?: string; // 'all' or 'YYYY_MM'
  module?: string;
  action?: string;
  actorName?: string;
  startDate?: string; // YYYY-MM-DD (Bangkok time)
  endDate?: string;   // YYYY-MM-DD (Bangkok time)
  searchQuery?: string;
  limit?: number;
}

export async function fetchAuditLogsFromSupabase(
  params: FetchSupabaseAuditLogsParams
): Promise<{ entries: AuditLogEntry[]; hasMore: boolean; missingTable?: boolean }> {
  const supabase = getSupabaseClient();
  if (!supabase || !isSupabaseConfigured) {
    return { entries: [], hasMore: false };
  }

  const limit = Math.min(Math.max(Number(params.limit) || 300, 50), 1000);
  let query = supabase
    .from(AUDIT_LOGS_TABLE)
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit + 1);

  if (params.monthKey && params.monthKey !== 'all' && /^\d{4}_\d{2}$/.test(params.monthKey)) {
    query = query.eq('month_key', params.monthKey);
  }
  if (params.module && params.module !== 'all' && VALID_MODULES.has(params.module as AuditLogModule)) {
    query = query.eq('module', params.module);
  }
  if (params.action && params.action !== 'all' && VALID_ACTIONS.has(params.action as AuditLogAction)) {
    query = query.eq('action', params.action);
  }
  if (params.actorName && params.actorName !== 'all') {
    query = query.eq('actor_name', params.actorName);
  }
  if (params.startDate && /^\d{4}-\d{2}-\d{2}$/.test(params.startDate)) {
    query = query.gte('created_at', `${params.startDate}T00:00:00+07:00`);
  }
  if (params.endDate && /^\d{4}-\d{2}-\d{2}$/.test(params.endDate)) {
    query = query.lte('created_at', `${params.endDate}T23:59:59.999+07:00`);
  }

  // Safe parameterized search across key text columns when searching across all months
  const rawSearch = String(params.searchQuery || '').trim();
  if (rawSearch) {
    // Strip characters that carry PostgREST filter syntax meaning (commas, parens, percent wildcards)
    const safeToken = rawSearch.replace(/[,()%*\\]/g, ' ').trim().slice(0, 80);
    if (safeToken) {
      const pattern = `%${safeToken}%`;
      query = query.or(
        `summary.ilike.${pattern},actor_name.ilike.${pattern},entity_id.ilike.${pattern},entity_label.ilike.${pattern},log_id.ilike.${pattern}`
      );
    }
  }

  const { data, error } = await query;
  if (error) {
    if (isMissingAuditLogsTableError(error)) {
      return { entries: [], hasMore: false, missingTable: true };
    }
    throw new Error(error.message || 'ไม่สามารถดึง Audit Log จาก Supabase ได้');
  }

  const rows = (data || []) as SupabaseAuditLogRow[];
  const hasMore = rows.length > limit;
  const sliced = hasMore ? rows.slice(0, limit) : rows;
  return {
    entries: sliced.map(fromSupabaseRow),
    hasMore,
  };
}

const AUDIT_MONTHS_CACHE_TTL_MS = 10 * 60_000;
let cachedAuditMonths: { months: string[]; ts: number } | null = null;

export async function listAuditLogMonthsFromSupabase(forceRefresh = false): Promise<string[]> {
  const supabase = getSupabaseClient();
  if (!supabase || !isSupabaseConfigured) return [];

  if (
    !forceRefresh &&
    cachedAuditMonths &&
    Date.now() - cachedAuditMonths.ts < AUDIT_MONTHS_CACHE_TTL_MS
  ) {
    return cachedAuditMonths.months;
  }

  const { data, error } = await supabase
    .from(AUDIT_LOGS_TABLE)
    .select('month_key')
    .order('month_key', { ascending: false })
    .limit(500);

  if (error || !data) return cachedAuditMonths?.months || [];
  const monthSet = new Set<string>();
  for (const row of data as Array<{ month_key?: string }>) {
    const mk = String(row.month_key || '').trim();
    if (/^\d{4}_\d{2}$/.test(mk)) {
      monthSet.add(mk);
    }
  }
  const months = Array.from(monthSet).sort((a, b) => b.localeCompare(a));
  cachedAuditMonths = { months, ts: Date.now() };
  return months;
}

export interface SixMonthRetentionSummary {
  cutoffIso: string;
  cutoffDateIso: string;
  oldCount: number;
  oldestTimestamp: string | null;
}

export function computeSixMonthCutoffIso(now = new Date()): { cutoffIso: string; cutoffDateIso: string } {
  const cutoff = new Date(now.getTime());
  cutoff.setMonth(cutoff.getMonth() - 6);
  const bkk = new Date(cutoff.getTime() + 7 * 60 * 60 * 1000);
  const y = bkk.getUTCFullYear();
  const m = String(bkk.getUTCMonth() + 1).padStart(2, '0');
  const d = String(bkk.getUTCDate()).padStart(2, '0');
  return {
    cutoffIso: cutoff.toISOString(),
    cutoffDateIso: `${y}-${m}-${d}`,
  };
}

export async function getSixMonthRetentionSummaryFromSupabase(): Promise<SixMonthRetentionSummary> {
  const { cutoffIso, cutoffDateIso } = computeSixMonthCutoffIso();
  const supabase = getSupabaseClient();
  if (!supabase || !isSupabaseConfigured) {
    return { cutoffIso, cutoffDateIso, oldCount: 0, oldestTimestamp: null };
  }

  const [{ count, error: countErr }, { data: oldestRow }] = await Promise.all([
    supabase
      .from(AUDIT_LOGS_TABLE)
      .select('log_id', { count: 'exact', head: true })
      .lt('created_at', cutoffIso),
    supabase
      .from(AUDIT_LOGS_TABLE)
      .select('created_at')
      .lt('created_at', cutoffIso)
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle(),
  ]);

  if (countErr) {
    if (isMissingAuditLogsTableError(countErr)) {
      return { cutoffIso, cutoffDateIso, oldCount: 0, oldestTimestamp: null };
    }
    throw new Error(countErr.message || 'ไม่สามารถตรวจสอบข้อมูลเก่ากว่า 6 เดือนได้');
  }

  return {
    cutoffIso,
    cutoffDateIso,
    oldCount: Number(count) || 0,
    oldestTimestamp: oldestRow?.created_at ? String(oldestRow.created_at) : null,
  };
}

export async function fetchAuditLogsOlderThanCutoffFromSupabase(
  cutoffIso: string,
  maxRows = 25000
): Promise<AuditLogEntry[]> {
  const supabase = getSupabaseClient();
  if (!supabase || !isSupabaseConfigured) return [];

  const pageSize = 1000;
  const collected: AuditLogEntry[] = [];
  let offset = 0;

  while (collected.length < maxRows) {
    const { data, error } = await supabase
      .from(AUDIT_LOGS_TABLE)
      .select('*')
      .lt('created_at', cutoffIso)
      .order('created_at', { ascending: true })
      .range(offset, offset + pageSize - 1);

    if (error) {
      throw new Error(error.message || 'ไม่สามารถดึงข้อมูลเก่าสำหรับส่งออกได้');
    }

    const rows = (data || []) as SupabaseAuditLogRow[];
    if (rows.length === 0) break;
    collected.push(...rows.map(fromSupabaseRow));
    if (rows.length < pageSize) break;
    offset += pageSize;
  }

  return collected;
}

export async function purgeAuditLogsOlderThanCutoffFromSupabase(
  cutoffIso: string
): Promise<{ deletedCount: number }> {
  const supabase = getSupabaseClient();
  if (!supabase || !isSupabaseConfigured) {
    return { deletedCount: 0 };
  }

  const { count: beforeCount } = await supabase
    .from(AUDIT_LOGS_TABLE)
    .select('log_id', { count: 'exact', head: true })
    .lt('created_at', cutoffIso);

  const { error } = await supabase
    .from(AUDIT_LOGS_TABLE)
    .delete()
    .lt('created_at', cutoffIso);

  if (error) {
    throw new Error(error.message || 'ไม่สามารถลบข้อมูลเก่ากว่า 6 เดือนได้');
  }

  const { count: afterCount } = await supabase
    .from(AUDIT_LOGS_TABLE)
    .select('log_id', { count: 'exact', head: true })
    .lt('created_at', cutoffIso);

  const deletedCount = Math.max(0, (Number(beforeCount) || 0) - (Number(afterCount) || 0));
  return { deletedCount };
}

export function subscribeAuditLogsRealtime(
  onNewEntry: (entry: AuditLogEntry) => void,
  onStatusChange?: (status: 'connected' | 'disconnected') => void
): () => void {
  const supabase = getSupabaseClient();
  if (!supabase || !isSupabaseConfigured) {
    onStatusChange?.('disconnected');
    return () => {};
  }

  let disposed = false;
  const channelName = `audit_logs_live_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  let channel: RealtimeChannel | null = supabase
    .channel(channelName)
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: AUDIT_LOGS_TABLE,
      },
      (payload) => {
        if (disposed || !payload?.new) return;
        try {
          const entry = fromSupabaseRow(payload.new as SupabaseAuditLogRow);
          if (entry.logId) {
            onNewEntry(entry);
          }
        } catch {
          // ignore malformed row payload
        }
      }
    )
    .subscribe((status) => {
      if (disposed) return;
      if (status === 'SUBSCRIBED') {
        onStatusChange?.('connected');
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        onStatusChange?.('disconnected');
      }
    });

  return () => {
    disposed = true;
    onStatusChange?.('disconnected');
    if (channel) {
      const ch = channel;
      channel = null;
      try {
        void supabase.removeChannel(ch).catch(() => {});
      } catch {
        // ignore
      }
    }
  };
}
