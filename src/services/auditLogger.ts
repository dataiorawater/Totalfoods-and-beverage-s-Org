import type {
  AuditLogAction,
  AuditLogEntry,
  AuditLogFieldChange,
  AuditLogModule,
  StaffUser,
} from '../types';
import {
  appendAuditLogsBatchToSheet,
  getBangkokMonthKey,
} from './googleSheets';

const AUDIT_QUEUE_STORAGE_KEY = 'iora_audit_log_pending_queue_v1';
const AUDIT_RECENT_STORAGE_KEY = 'iora_audit_log_recent_cache_v1';
const MAX_PENDING_QUEUE = 500;
const MAX_RECENT_CACHE = 400;
const BATCH_FLUSH_DELAY_MS = 3500;
const BATCH_IMMEDIATE_THRESHOLD = 8;

const SENSITIVE_FIELD_PATTERN = /(password|passwd|token|secret|apikey|api_key|credential|auth)/i;

interface AuditLoggerRuntimeContext {
  spreadsheetId: string;
  actorId: string;
  actorName: string;
  actorRole: string;
}

const runtimeContext: AuditLoggerRuntimeContext = {
  spreadsheetId: '',
  actorId: '',
  actorName: 'ระบบ',
  actorRole: '',
};

let flushTimerId: number | null = null;
let isFlushing = false;
let listenersBound = false;

function detectDeviceType(): 'Mobile' | 'Desktop' {
  if (typeof window === 'undefined') return 'Desktop';
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua) || window.innerWidth < 768) {
    return 'Mobile';
  }
  return 'Desktop';
}

function createAuditLogId(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const rand = Math.random().toString(36).slice(2, 7).toUpperCase();
  return `LOG-${y}${m}${d}-${rand}`;
}

function sanitizeAuditValue(val: unknown): unknown {
  if (val === undefined || val === null) return '';
  if (typeof val === 'string') {
    if (val.startsWith('data:image/') || val.length > 500) {
      if (val.startsWith('data:image/')) return '[รูปภาพ]';
      return `${val.slice(0, 180)}...`;
    }
    return val;
  }
  if (typeof val === 'number' || typeof val === 'boolean') return val;
  if (Array.isArray(val)) {
    if (val.length > 10) return `[รายการ ${val.length} รายการ]`;
    return val.map((item) => sanitizeAuditValue(item));
  }
  if (typeof val === 'object') {
    try {
      const str = JSON.stringify(val);
      return str.length > 220 ? `${str.slice(0, 217)}...` : str;
    } catch {
      return '[Object]';
    }
  }
  return String(val);
}

/**
 * Computes a clean field-by-field diff object between `before` and `after`,
 * stripping sensitive fields and oversized payloads (e.g. base64 images).
 */
export function computeAuditDiff(
  before: Record<string, any> | null | undefined,
  after: Record<string, any> | null | undefined,
  fields?: readonly string[]
): Record<string, AuditLogFieldChange> | undefined {
  if (!before || !after) return undefined;
  const keys = fields
    ? Array.from(fields)
    : Array.from(new Set([...Object.keys(before), ...Object.keys(after)]));

  const ignoreKeys = new Set([
    'updatedAt',
    'updatedBy',
    'createdAt',
    'syncedToSheets',
    'sheetsRowIndex',
    'localPreviewUrl',
  ]);

  const diff: Record<string, AuditLogFieldChange> = {};
  for (const key of keys) {
    if (ignoreKeys.has(key) || SENSITIVE_FIELD_PATTERN.test(key)) continue;
    const prevVal = sanitizeAuditValue(before[key]);
    const nextVal = sanitizeAuditValue(after[key]);
    const prevStr = JSON.stringify(prevVal);
    const nextStr = JSON.stringify(nextVal);
    if (prevStr !== nextStr) {
      diff[key] = { before: prevVal, after: nextVal };
    }
  }
  return Object.keys(diff).length > 0 ? diff : undefined;
}

function readStoredList(key: string): AuditLogEntry[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeStoredList(key: string, list: AuditLogEntry[], maxLen: number): void {
  try {
    localStorage.setItem(key, JSON.stringify(list.slice(0, maxLen)));
  } catch {
    // ignore storage quota errors
  }
}

export function getPendingAuditLogCount(): number {
  return readStoredList(AUDIT_QUEUE_STORAGE_KEY).length;
}

export function getLocalRecentAuditLogs(monthKey?: string): AuditLogEntry[] {
  const recent = readStoredList(AUDIT_RECENT_STORAGE_KEY);
  const queued = readStoredList(AUDIT_QUEUE_STORAGE_KEY);
  const byId = new Map<string, AuditLogEntry>();
  for (const item of [...queued, ...recent]) {
    if (item?.logId) {
      byId.set(item.logId, item);
    }
  }
  const all = Array.from(byId.values());
  const filtered = monthKey ? all.filter((e) => e.monthKey === monthKey) : all;
  return filtered.sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
}

function bindLifecycleFlushListeners(): void {
  if (listenersBound || typeof window === 'undefined') return;
  listenersBound = true;

  window.addEventListener('online', () => {
    void flushAuditLogQueue();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      void flushAuditLogQueue();
    }
  });

  window.addEventListener('pagehide', () => {
    void flushAuditLogQueue();
  });
}

function scheduleFlush(): void {
  if (typeof window === 'undefined') return;
  const queueLen = getPendingAuditLogCount();
  if (queueLen >= BATCH_IMMEDIATE_THRESHOLD) {
    if (flushTimerId !== null) {
      window.clearTimeout(flushTimerId);
      flushTimerId = null;
    }
    void flushAuditLogQueue();
    return;
  }

  if (flushTimerId !== null) return;
  flushTimerId = window.setTimeout(() => {
    flushTimerId = null;
    void flushAuditLogQueue();
  }, BATCH_FLUSH_DELAY_MS);
}

/**
 * Updates the active Google Sheet target and signed-in actor context.
 * Called automatically from App.tsx whenever sheetsConfig or currentUser changes.
 */
export function configureAuditLogger(params: {
  spreadsheetId?: string;
  actor?: StaffUser | null;
}): void {
  bindLifecycleFlushListeners();
  if (params.spreadsheetId !== undefined) {
    runtimeContext.spreadsheetId = String(params.spreadsheetId || '').trim();
  }
  if (params.actor !== undefined) {
    if (params.actor) {
      runtimeContext.actorId = params.actor.id || params.actor.email || '';
      runtimeContext.actorName = params.actor.name || params.actor.email || 'พนักงาน';
      runtimeContext.actorRole = params.actor.role || '';
    } else {
      runtimeContext.actorId = '';
      runtimeContext.actorName = 'ระบบ';
      runtimeContext.actorRole = '';
    }
  }

  if (runtimeContext.spreadsheetId && getPendingAuditLogCount() > 0) {
    scheduleFlush();
  }
}

export interface LogAuditEventInput {
  module: AuditLogModule;
  action: AuditLogAction;
  entityType: string;
  entityId?: string;
  entityLabel?: string;
  summary: string;
  changes?: Record<string, AuditLogFieldChange>;
  status?: 'success' | 'failed';
  source?: string;
  actorOverride?: StaffUser | null;
}

/**
 * Zero-lag synchronous audit logger.
 * Saves immediately to local cache + persistent queue, then batch-flushes to Google Sheets in the background.
 */
export function logAuditEvent(input: LogAuditEventInput): AuditLogEntry {
  bindLifecycleFlushListeners();

  const nowIso = new Date().toISOString();
  const monthKey = getBangkokMonthKey(nowIso);
  const actor = input.actorOverride;

  const entry: AuditLogEntry = {
    logId: createAuditLogId(),
    timestamp: nowIso,
    monthKey,
    actorId: actor ? actor.id || actor.email || '' : runtimeContext.actorId,
    actorName: actor ? actor.name || actor.email || 'พนักงาน' : runtimeContext.actorName,
    actorRole: actor ? actor.role || '' : runtimeContext.actorRole,
    module: input.module,
    action: input.action,
    entityType: input.entityType,
    entityId: String(input.entityId || '').trim(),
    entityLabel: String(input.entityLabel || '').trim(),
    summary: String(input.summary || '').trim(),
    changes: input.changes && Object.keys(input.changes).length > 0 ? input.changes : undefined,
    status: input.status === 'failed' ? 'failed' : 'success',
    source: input.source,
    device: detectDeviceType(),
  };

  // 1. Update local recent history for instant UI visibility
  const recent = readStoredList(AUDIT_RECENT_STORAGE_KEY);
  writeStoredList(AUDIT_RECENT_STORAGE_KEY, [entry, ...recent], MAX_RECENT_CACHE);

  // 2. Append to offline-safe pending queue (FIFO order for sheet append)
  const queue = readStoredList(AUDIT_QUEUE_STORAGE_KEY);
  queue.push(entry);
  writeStoredList(
    AUDIT_QUEUE_STORAGE_KEY,
    queue.slice(-MAX_PENDING_QUEUE),
    MAX_PENDING_QUEUE
  );

  // 3. Schedule background batch flush
  if (runtimeContext.spreadsheetId) {
    scheduleFlush();
  }

  return entry;
}

/**
 * Flushes all queued audit log entries grouped by monthly tab (`AuditLog_YYYY_MM`).
 * Safe to call repeatedly; never throws unhandled rejections.
 */
export async function flushAuditLogQueue(
  spreadsheetIdOverride?: string
): Promise<{ flushed: number; remaining: number }> {
  const targetSheetId = String(spreadsheetIdOverride || runtimeContext.spreadsheetId || '').trim();
  if (!targetSheetId) {
    return { flushed: 0, remaining: getPendingAuditLogCount() };
  }
  if (isFlushing) {
    return { flushed: 0, remaining: getPendingAuditLogCount() };
  }

  const queue = readStoredList(AUDIT_QUEUE_STORAGE_KEY);
  if (queue.length === 0) {
    return { flushed: 0, remaining: 0 };
  }

  isFlushing = true;
  let flushedCount = 0;

  try {
    // Group queued events by monthKey while preserving order
    const groups = new Map<string, AuditLogEntry[]>();
    for (const item of queue) {
      const mk = item.monthKey || getBangkokMonthKey(item.timestamp);
      const list = groups.get(mk) || [];
      list.push(item);
      groups.set(mk, list);
    }

    const flushedIds = new Set<string>();
    for (const [monthKey, entries] of groups.entries()) {
      try {
        await appendAuditLogsBatchToSheet(targetSheetId, monthKey, entries);
        for (const e of entries) {
          flushedIds.add(e.logId);
        }
        flushedCount += entries.length;
      } catch (err) {
        console.warn(`[AuditLogger] Failed to flush month ${monthKey}:`, err);
      }
    }

    if (flushedIds.size > 0) {
      // Re-read queue in case new events arrived while flushing
      const latestQueue = readStoredList(AUDIT_QUEUE_STORAGE_KEY);
      const remainingQueue = latestQueue.filter((item) => !flushedIds.has(item.logId));
      writeStoredList(AUDIT_QUEUE_STORAGE_KEY, remainingQueue, MAX_PENDING_QUEUE);
    }
  } finally {
    isFlushing = false;
  }

  return { flushed: flushedCount, remaining: getPendingAuditLogCount() };
}
