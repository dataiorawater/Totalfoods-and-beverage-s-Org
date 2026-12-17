export const DAILY_SESSION_STORAGE_KEY = 'iora_login_session';
export const LOGGED_IN_STORAGE_KEY = 'iora_logged_in';
export const CURRENT_USER_STORAGE_KEY = 'iora_current_user';

export interface ActiveLoginSession {
  version: 2;
  userId: string;
  email: string;
  /** Authoritative epoch ms when the user signed in */
  loggedInAt: number;
  /** Cryptographically unique identifier for this active device session */
  sessionId: string;
  /** Human-readable device label, e.g. "Chrome · Windows" */
  deviceLabel: string;
}

export type ActiveSessionInvalidReason =
  | 'missing'
  | 'invalid_format'
  | 'user_mismatch';

export interface ActiveSessionValidationResult {
  valid: boolean;
  reason?: ActiveSessionInvalidReason;
  session: ActiveLoginSession | null;
}

export interface ParsedActiveSessionToken {
  sessionId: string;
  loggedInAt: number;
  deviceLabel: string;
}

export interface AuthoritativeServerTime {
  serverTimeMs: number;
  bangkokDateKey: string;
  nextMidnightMs: number;
  clockOffsetMs: number;
}

export const MAX_CONCURRENT_SESSIONS = 2;
export const ACTIVE_SESSION_TOKEN_DELIMITER = ';;';

const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{8,96}$/;

function generateSessionId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    }
  } catch {
    // Fallback below
  }
  return `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

export function sanitizeDeviceLabel(raw: unknown): string {
  const cleaned = String(raw || '')
    .replace(/[\r\n\t|;]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'อุปกรณ์อื่น';
  return cleaned.slice(0, 60);
}

export function detectCurrentDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'เว็บเบราว์เซอร์';
  const ua = String(navigator.userAgent || '');

  let browser = 'เบราว์เซอร์';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/OPR\//i.test(ua) || /Opera/i.test(ua)) browser = 'Opera';
  else if (/Line\//i.test(ua)) browser = 'LINE';
  else if (/Chrome\//i.test(ua) && !/Chromium/i.test(ua)) browser = 'Chrome';
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = 'Safari';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';

  let os = '';
  if (/iPhone/i.test(ua)) os = 'iPhone';
  else if (/iPad/i.test(ua)) os = 'iPad';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'Mac';
  else if (/Linux/i.test(ua)) os = 'Linux';

  return sanitizeDeviceLabel(os ? `${browser} · ${os}` : browser);
}

/**
 * Creates a fresh active login session for multi-device concurrent login protection
 * (up to MAX_CONCURRENT_SESSIONS devices per account). Does NOT expire at midnight.
 */
export function createActiveSessionRecord(
  user: { id?: string; email?: string },
  authoritativeNowMs: number = Date.now(),
  deviceLabel?: string
): ActiveLoginSession {
  const cleanEmail = String(user.email || '').trim().toLowerCase();
  const safeNow = Number.isFinite(authoritativeNowMs) ? Math.floor(authoritativeNowMs) : Date.now();
  return {
    version: 2,
    userId: String(user.id || cleanEmail || 'user'),
    email: cleanEmail,
    loggedInAt: safeNow,
    sessionId: generateSessionId(),
    deviceLabel: sanitizeDeviceLabel(deviceLabel || detectCurrentDeviceLabel()),
  };
}

export function encodeActiveSessionToken(
  session: Pick<ActiveLoginSession, 'sessionId' | 'loggedInAt' | 'deviceLabel'>
): string {
  const safeId = String(session.sessionId || '').trim();
  const safeTime = Number.isFinite(session.loggedInAt) ? Math.floor(session.loggedInAt) : Date.now();
  const safeLabel = sanitizeDeviceLabel(session.deviceLabel);
  return `${safeId}|${safeTime}|${safeLabel}`;
}

function parseSingleActiveSessionToken(raw: string): ParsedActiveSessionToken | null {
  const text = String(raw || '').trim();
  if (!text) return null;
  const parts = text.split('|');
  if (parts.length < 2) return null;
  const sessionId = parts[0].trim();
  const loggedInAt = Number(parts[1]);
  const deviceLabel = sanitizeDeviceLabel(parts.slice(2).join(' '));
  if (!SESSION_ID_PATTERN.test(sessionId) || !Number.isFinite(loggedInAt) || loggedInAt <= 0) {
    return null;
  }
  return {
    sessionId,
    loggedInAt: Math.floor(loggedInAt),
    deviceLabel,
  };
}

function compareSessionsNewestFirst(
  a: Pick<ParsedActiveSessionToken, 'sessionId' | 'loggedInAt'>,
  b: Pick<ParsedActiveSessionToken, 'sessionId' | 'loggedInAt'>
): number {
  if (b.loggedInAt !== a.loggedInAt) return b.loggedInAt - a.loggedInAt;
  return b.sessionId.localeCompare(a.sessionId);
}

/**
 * Parses one or more active session tokens separated by `;;`, deduplicated and sorted newest-first.
 * Fully backwards compatible with legacy single-token values.
 */
export function parseActiveSessionTokens(raw: unknown): ParsedActiveSessionToken[] {
  const text = String(raw || '').trim();
  if (!text) return [];
  const byId = new Map<string, ParsedActiveSessionToken>();
  const segments = text.split(ACTIVE_SESSION_TOKEN_DELIMITER);
  for (const seg of segments) {
    const parsed = parseSingleActiveSessionToken(seg);
    if (!parsed) continue;
    const prev = byId.get(parsed.sessionId);
    if (!prev || parsed.loggedInAt > prev.loggedInAt) {
      byId.set(parsed.sessionId, parsed);
    }
  }
  return Array.from(byId.values()).sort(compareSessionsNewestFirst);
}

/**
 * Merges a new login session into the stored multi-device token list, keeping the
 * `maxSessions` (default 2) most recent distinct devices and guaranteeing a strictly
 * monotonic timestamp relative to the newest previously stored session.
 */
export function mergeActiveSessionTokens(
  existingRaw: unknown,
  incoming: Pick<ActiveLoginSession, 'sessionId' | 'loggedInAt' | 'deviceLabel'>,
  maxSessions: number = MAX_CONCURRENT_SESSIONS
): {
  tokens: ParsedActiveSessionToken[];
  encoded: string;
  finalLoggedInAt: number;
} {
  const limit = Math.max(1, Math.floor(maxSessions));
  const existing = parseActiveSessionTokens(existingRaw);
  const newestExistingTs = existing[0]?.loggedInAt || 0;
  let finalLoggedInAt = Number.isFinite(incoming.loggedInAt)
    ? Math.floor(incoming.loggedInAt)
    : Date.now();
  if (newestExistingTs >= finalLoggedInAt) {
    finalLoggedInAt = newestExistingTs + 1;
  }

  const nextToken: ParsedActiveSessionToken = {
    sessionId: String(incoming.sessionId || '').trim(),
    loggedInAt: finalLoggedInAt,
    deviceLabel: sanitizeDeviceLabel(incoming.deviceLabel),
  };

  const merged = [
    nextToken,
    ...existing.filter((t) => t.sessionId !== nextToken.sessionId),
  ]
    .sort(compareSessionsNewestFirst)
    .slice(0, limit);

  return {
    tokens: merged,
    encoded: merged.map((t) => encodeActiveSessionToken(t)).join(ACTIVE_SESSION_TOKEN_DELIMITER),
    finalLoggedInAt,
  };
}

/**
 * Removes a specific sessionId from the stored multi-device token list (e.g., on manual logout).
 */
export function removeActiveSessionToken(existingRaw: unknown, sessionIdToRemove: string): string {
  const targetId = String(sessionIdToRemove || '').trim();
  if (!targetId) return String(existingRaw || '').trim();
  const remaining = parseActiveSessionTokens(existingRaw).filter(
    (t) => t.sessionId !== targetId
  );
  return remaining.map((t) => encodeActiveSessionToken(t)).join(ACTIVE_SESSION_TOKEN_DELIMITER);
}

/**
 * Returns true if the remote session belongs to a different device/login AND is newer
 * (or breaks an exact millisecond tie deterministically).
 */
export function isRemoteSessionNewer(
  remote: Pick<ParsedActiveSessionToken, 'sessionId' | 'loggedInAt'>,
  local: Pick<ActiveLoginSession, 'sessionId' | 'loggedInAt'>
): boolean {
  if (!remote.sessionId || !local.sessionId) return false;
  if (remote.sessionId === local.sessionId) return false;
  if (remote.loggedInAt > local.loggedInAt) return true;
  if (remote.loggedInAt === local.loggedInAt && remote.sessionId > local.sessionId) return true;
  return false;
}

/**
 * Large non-essential data cache keys that can safely be evicted from localStorage
 * when storage quota (~5MB) is full, guaranteeing tiny critical auth/session keys
 * ALWAYS persist across page refreshes.
 */
const EVICTABLE_CACHE_KEYS: readonly string[] = [
  'iora_online_delivery_cache',
  'iora_online_delivery_cache_v2',
  'iora_online_delivery_cache_v3',
  'iora_orders',
  'iora_customers',
  'iora_checkins',
  'iora_route_schedule_history',
  'iora_water_paper_purchases_v1',
  'iora_online_customer_cases_v1',
  'iora_hired_transfer_slips_v1',
  'iora_sales_receivables_cache_v1',
  'iora_online_delivery_pod_v1',
  'iora_shopee_tax_invoices_v1',
  'iora_driver_daily_expense_logs_v1',
  'iora_daily_stock_counts_v1',
  'iora_warehouse_counter_sales_v1',
  'iora_expenses',
  'iora_vehicle_maintenance',
  'iora_hired_vehicles',
  'iora_call_plan_daily_schedule',
  'iora_deposits',
  'iora_partner_deposit_deductions',
  'iora_partner_deposit_withdrawals',
  'iora_fleet_vehicles',
  'iora_routes',
  'iora_products',
  'iora_staff_list',
];

const PROTECTED_AUTH_KEYS = new Set<string>([
  DAILY_SESSION_STORAGE_KEY,
  LOGGED_IN_STORAGE_KEY,
  CURRENT_USER_STORAGE_KEY,
  'iora_sheets_config',
  'iora_active_tab',
  'iora_role_list',
]);

/**
 * Durably writes a tiny critical auth/session key to BOTH sessionStorage (survives page
 * refresh even if localStorage is restricted) and localStorage (survives browser restart).
 * If localStorage throws QuotaExceededError because large data caches filled the 5MB budget,
 * automatically evicts non-essential caches largest-first and retries.
 */
export function setCriticalStorageItem(key: string, value: string): boolean {
  let wroteSession = false;
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(key, value);
      wroteSession = true;
    }
  } catch {
    // Ignore sessionStorage restrictions
  }

  if (typeof localStorage === 'undefined') {
    return wroteSession;
  }

  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    // Attempt targeted eviction of known large non-essential caches first
    for (const cacheKey of EVICTABLE_CACHE_KEYS) {
      if (PROTECTED_AUTH_KEYS.has(cacheKey) || cacheKey === key) continue;
      try {
        if (localStorage.getItem(cacheKey) !== null) {
          localStorage.removeItem(cacheKey);
          localStorage.setItem(key, value);
          return true;
        }
      } catch {
        // Continue evicting next cache key
      }
    }

    // Last-resort eviction: remove largest non-protected keys in localStorage until auth write succeeds
    try {
      const candidates: Array<{ k: string; len: number }> = [];
      for (let i = 0; i < localStorage.length; i += 1) {
        const k = localStorage.key(i);
        if (!k || PROTECTED_AUTH_KEYS.has(k) || k === key) continue;
        const v = localStorage.getItem(k);
        candidates.push({ k, len: v ? v.length : 0 });
      }
      candidates.sort((a, b) => b.len - a.len);
      for (const item of candidates) {
        try {
          localStorage.removeItem(item.k);
          localStorage.setItem(key, value);
          return true;
        } catch {
          // Continue evicting
        }
      }
    } catch {
      // Ignore enumeration errors
    }
  }

  return wroteSession;
}

/**
 * Reads a critical auth/session key from localStorage first, falling back to sessionStorage
 * (and backfilling localStorage when available).
 */
export function getCriticalStorageItem(key: string): string | null {
  let localVal: string | null = null;
  try {
    if (typeof localStorage !== 'undefined') {
      localVal = localStorage.getItem(key);
    }
  } catch {
    localVal = null;
  }
  if (localVal !== null) {
    // Keep sessionStorage mirror warm so rapid refresh never loses it
    try {
      if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem(key) !== localVal) {
        sessionStorage.setItem(key, localVal);
      }
    } catch {
      // Ignore
    }
    return localVal;
  }

  let sessionVal: string | null = null;
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionVal = sessionStorage.getItem(key);
    }
  } catch {
    sessionVal = null;
  }

  if (sessionVal !== null) {
    setCriticalStorageItem(key, sessionVal);
  }
  return sessionVal;
}

export function removeCriticalStorageItem(key: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage errors
  }
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(key);
    }
  } catch {
    // Ignore storage errors
  }
}

/**
 * Creates a compact, password-free snapshot of the signed-in user for auth persistence.
 * Strips password (never persist credentials) and strips oversized inline base64 avatar
 * blobs (> 16 KB) so the user record stays tiny and never triggers QuotaExceededError.
 */
export function buildPersistableUserSnapshot<T extends Record<string, any>>(user: T): Omit<T, 'password'> {
  const { password: _omitPassword, ...rest } = user;
  const copy: Record<string, any> = { ...rest };
  if (
    typeof copy.avatar === 'string' &&
    copy.avatar.startsWith('data:') &&
    copy.avatar.length > 16_384
  ) {
    copy.avatar = '';
  }
  return copy as Omit<T, 'password'>;
}

export function savePersistedAuthUser<T extends Record<string, any>>(user: T): boolean {
  try {
    const compact = buildPersistableUserSnapshot(user);
    return setCriticalStorageItem(CURRENT_USER_STORAGE_KEY, JSON.stringify(compact));
  } catch {
    return false;
  }
}

export function readPersistedAuthUser<T = Record<string, any>>(): T | null {
  try {
    const raw = getCriticalStorageItem(CURRENT_USER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed as T;
  } catch {
    return null;
  }
}

export function saveActiveSession(session: ActiveLoginSession): void {
  setCriticalStorageItem(DAILY_SESSION_STORAGE_KEY, JSON.stringify(session));
  setCriticalStorageItem(LOGGED_IN_STORAGE_KEY, 'true');
}

export function readActiveSession(): ActiveLoginSession | null {
  try {
    const raw = getCriticalStorageItem(DAILY_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;

    // Seamlessly support both v2 active sessions and v1 legacy sessions (ignoring old midnight expiry)
    if (
      (parsed.version !== 1 && parsed.version !== 2) ||
      typeof parsed.email !== 'string' ||
      typeof parsed.loggedInAt !== 'number' ||
      !Number.isFinite(parsed.loggedInAt) ||
      typeof parsed.sessionId !== 'string' ||
      !SESSION_ID_PATTERN.test(parsed.sessionId)
    ) {
      return null;
    }

    return {
      version: 2,
      userId: String(parsed.userId || parsed.email || 'user'),
      email: parsed.email.trim().toLowerCase(),
      loggedInAt: Math.floor(parsed.loggedInAt),
      sessionId: parsed.sessionId,
      deviceLabel: sanitizeDeviceLabel(parsed.deviceLabel || detectCurrentDeviceLabel()),
    };
  } catch {
    return null;
  }
}

export function clearActiveSessionStorage(): void {
  removeCriticalStorageItem(DAILY_SESSION_STORAGE_KEY);
  removeCriticalStorageItem(CURRENT_USER_STORAGE_KEY);
  setCriticalStorageItem(LOGGED_IN_STORAGE_KEY, 'false');
}

/**
 * Validates whether a stored active session is present and matches the signed-in account.
 * No midnight time-based expiry is enforced.
 */
export function validateActiveSession(options?: {
  expectedEmail?: string;
  session?: ActiveLoginSession | null;
  requireLoggedInFlag?: boolean;
}): ActiveSessionValidationResult {
  let loggedInFlag = true;
  if (options?.requireLoggedInFlag !== false) {
    loggedInFlag = getCriticalStorageItem(LOGGED_IN_STORAGE_KEY) === 'true';
  }

  const session =
    options && 'session' in options ? options.session ?? null : readActiveSession();

  if (!loggedInFlag || !session) {
    return {
      valid: false,
      reason: 'missing',
      session: null,
    };
  }

  const cleanSessionEmail = session.email.trim().toLowerCase();
  if (!cleanSessionEmail || !Number.isFinite(session.loggedInAt) || !SESSION_ID_PATTERN.test(session.sessionId)) {
    return {
      valid: false,
      reason: 'invalid_format',
      session,
    };
  }

  if (options?.expectedEmail) {
    const cleanExpected = options.expectedEmail.trim().toLowerCase();
    if (cleanExpected && cleanExpected !== cleanSessionEmail) {
      return {
        valid: false,
        reason: 'user_mismatch',
        session,
      };
    }
  }

  return {
    valid: true,
    session,
  };
}

/**
 * Fetches authoritative server time from the backend to keep timestamps aligned
 * across devices (used for music sync and concurrent-login ordering).
 */
export async function fetchAuthoritativeServerTime(
  timeoutMs: number = 4000
): Promise<AuthoritativeServerTime | null> {
  if (typeof fetch === 'undefined') return null;

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer =
    controller !== null
      ? window.setTimeout(() => controller.abort(), timeoutMs)
      : null;

  try {
    const requestStartedAt = Date.now();
    const res = await fetch('/api/session/time', {
      method: 'GET',
      cache: 'no-store',
      headers: {
        Accept: 'application/json',
        'Cache-Control': 'no-cache',
      },
      signal: controller?.signal,
    });

    if (!res.ok) return null;
    const data = await res.json();
    const requestFinishedAt = Date.now();
    const serverTimeMs = Number(data?.serverTimeMs);
    const bangkokDateKey = typeof data?.bangkokDateKey === 'string' ? data.bangkokDateKey : '';
    const nextMidnightMs = Number(data?.nextMidnightMs);

    if (!Number.isFinite(serverTimeMs)) {
      return null;
    }

    // Account for half the round-trip latency when computing local clock offset
    const localMidpointMs = Math.round((requestStartedAt + requestFinishedAt) / 2);
    const clockOffsetMs = serverTimeMs - localMidpointMs;

    return {
      serverTimeMs,
      bangkokDateKey,
      nextMidnightMs: Number.isFinite(nextMidnightMs) ? nextMidnightMs : serverTimeMs,
      clockOffsetMs,
    };
  } catch {
    return null;
  } finally {
    if (timer !== null) {
      window.clearTimeout(timer);
    }
  }
}
