export const DAILY_SESSION_STORAGE_KEY = 'iora_login_session';
export const LOGGED_IN_STORAGE_KEY = 'iora_logged_in';
export const CURRENT_USER_STORAGE_KEY = 'iora_current_user';

const THAILAND_UTC_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface DailyLoginSession {
  version: 1;
  userId: string;
  email: string;
  /** Calendar date in Asia/Bangkok (UTC+7), formatted as YYYY-MM-DD */
  loginDateKey: string;
  /** Authoritative epoch ms when the user signed in */
  loggedInAt: number;
  /** Exact epoch ms of the next 00:00:00.000 Asia/Bangkok (UTC+7) */
  expiresAt: number;
  /** Unique identifier for this daily session */
  sessionId: string;
}

export type DailySessionInvalidReason =
  | 'missing'
  | 'legacy_session'
  | 'invalid_format'
  | 'user_mismatch'
  | 'midnight_expired'
  | 'date_mismatch'
  | 'tampered_expiry';

export interface DailySessionValidationResult {
  valid: boolean;
  reason?: DailySessionInvalidReason;
  session: DailyLoginSession | null;
  currentDateKey: string;
  nextMidnightMs: number;
}

export interface AuthoritativeServerTime {
  serverTimeMs: number;
  bangkokDateKey: string;
  nextMidnightMs: number;
  clockOffsetMs: number;
}

/**
 * Returns the calendar date key (YYYY-MM-DD) in Thailand timezone (Asia/Bangkok, UTC+7).
 */
export function getBangkokDateKey(epochMs: number = Date.now()): string {
  const bkk = new Date(epochMs + THAILAND_UTC_OFFSET_MS);
  const year = bkk.getUTCFullYear();
  const month = String(bkk.getUTCMonth() + 1).padStart(2, '0');
  const day = String(bkk.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Returns the UTC epoch ms for 00:00:00.000 Asia/Bangkok (UTC+7) of the given timestamp's day.
 */
export function getBangkokDayStartMs(epochMs: number = Date.now()): number {
  const shifted = epochMs + THAILAND_UTC_OFFSET_MS;
  const startOfShiftedDay = Math.floor(shifted / DAY_MS) * DAY_MS;
  return startOfShiftedDay - THAILAND_UTC_OFFSET_MS;
}

/**
 * Returns the UTC epoch ms for the NEXT midnight (00:00:00.000 Asia/Bangkok, UTC+7).
 */
export function getNextBangkokMidnightMs(epochMs: number = Date.now()): number {
  return getBangkokDayStartMs(epochMs) + DAY_MS;
}

function generateSessionId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    // Fallback below
  }
  return `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * Creates a daily login session record anchored to the current Asia/Bangkok calendar day,
 * expiring strictly at the upcoming 00:00:00 Asia/Bangkok.
 */
export function createDailySessionRecord(
  user: { id?: string; email?: string },
  authoritativeNowMs: number = Date.now()
): DailyLoginSession {
  const cleanEmail = String(user.email || '').trim().toLowerCase();
  const safeNow = Number.isFinite(authoritativeNowMs) ? authoritativeNowMs : Date.now();
  return {
    version: 1,
    userId: String(user.id || cleanEmail || 'user'),
    email: cleanEmail,
    loginDateKey: getBangkokDateKey(safeNow),
    loggedInAt: safeNow,
    expiresAt: getNextBangkokMidnightMs(safeNow),
    sessionId: generateSessionId(),
  };
}

export function saveDailySession(session: DailyLoginSession): void {
  try {
    localStorage.setItem(DAILY_SESSION_STORAGE_KEY, JSON.stringify(session));
    localStorage.setItem(LOGGED_IN_STORAGE_KEY, 'true');
  } catch {
    // Ignore storage quota errors
  }
}

export function readDailySession(): DailyLoginSession | null {
  try {
    const raw = localStorage.getItem(DAILY_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    if (
      parsed.version !== 1 ||
      typeof parsed.email !== 'string' ||
      typeof parsed.loginDateKey !== 'string' ||
      typeof parsed.loggedInAt !== 'number' ||
      typeof parsed.expiresAt !== 'number' ||
      typeof parsed.sessionId !== 'string'
    ) {
      return null;
    }
    return parsed as DailyLoginSession;
  } catch {
    return null;
  }
}

export function clearDailySessionStorage(): void {
  try {
    localStorage.removeItem(DAILY_SESSION_STORAGE_KEY);
    localStorage.removeItem(CURRENT_USER_STORAGE_KEY);
    localStorage.setItem(LOGGED_IN_STORAGE_KEY, 'false');
  } catch {
    // Ignore storage errors
  }
}

/**
 * Validates whether a stored daily session is still active for the current Asia/Bangkok day.
 * Rejects legacy sessions without a daily record, tampered expiry timestamps, account mismatches,
 * backward date mismatches, and sessions past 00:00:00 Asia/Bangkok.
 */
export function validateDailySession(options?: {
  nowMs?: number;
  expectedEmail?: string;
  session?: DailyLoginSession | null;
  requireLoggedInFlag?: boolean;
}): DailySessionValidationResult {
  const nowMs =
    options?.nowMs !== undefined && Number.isFinite(options.nowMs)
      ? options.nowMs
      : Date.now();
  const currentDateKey = getBangkokDateKey(nowMs);
  const nextMidnightMs = getNextBangkokMidnightMs(nowMs);

  let loggedInFlag = true;
  if (options?.requireLoggedInFlag !== false) {
    try {
      loggedInFlag = localStorage.getItem(LOGGED_IN_STORAGE_KEY) === 'true';
    } catch {
      loggedInFlag = false;
    }
  }

  const session =
    options && 'session' in options ? options.session ?? null : readDailySession();

  if (!loggedInFlag) {
    return {
      valid: false,
      reason: 'missing',
      session: null,
      currentDateKey,
      nextMidnightMs,
    };
  }

  if (!session) {
    return {
      valid: false,
      reason: 'legacy_session',
      session: null,
      currentDateKey,
      nextMidnightMs,
    };
  }

  const cleanSessionEmail = session.email.trim().toLowerCase();
  if (
    !cleanSessionEmail ||
    !/^\d{4}-\d{2}-\d{2}$/.test(session.loginDateKey) ||
    !Number.isFinite(session.loggedInAt) ||
    !Number.isFinite(session.expiresAt)
  ) {
    return {
      valid: false,
      reason: 'invalid_format',
      session,
      currentDateKey,
      nextMidnightMs,
    };
  }

  if (options?.expectedEmail) {
    const cleanExpected = options.expectedEmail.trim().toLowerCase();
    if (cleanExpected && cleanExpected !== cleanSessionEmail) {
      return {
        valid: false,
        reason: 'user_mismatch',
        session,
        currentDateKey,
        nextMidnightMs,
      };
    }
  }

  // Verify expiresAt was not manually extended past the login day's midnight
  const expectedExpiryForLogin = getNextBangkokMidnightMs(session.loggedInAt);
  const expectedDateForLogin = getBangkokDateKey(session.loggedInAt);
  if (
    session.loginDateKey !== expectedDateForLogin ||
    Math.abs(session.expiresAt - expectedExpiryForLogin) > 1000
  ) {
    return {
      valid: false,
      reason: 'tampered_expiry',
      session,
      currentDateKey,
      nextMidnightMs,
    };
  }

  // Enforce strict midnight reset (00:00:00 Asia/Bangkok)
  if (nowMs >= session.expiresAt) {
    return {
      valid: false,
      reason: 'midnight_expired',
      session,
      currentDateKey,
      nextMidnightMs,
    };
  }

  // Also reject if the current Bangkok calendar date differs from loginDateKey (e.g. clock rolled back)
  if (currentDateKey !== session.loginDateKey) {
    return {
      valid: false,
      reason: 'date_mismatch',
      session,
      currentDateKey,
      nextMidnightMs,
    };
  }

  return {
    valid: true,
    session,
    currentDateKey,
    nextMidnightMs,
  };
}

/**
 * Fetches authoritative server time in Asia/Bangkok from the backend to prevent
 * client-side clock manipulation from bypassing the midnight login reset.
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

    if (
      !Number.isFinite(serverTimeMs) ||
      !Number.isFinite(nextMidnightMs) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(bangkokDateKey)
    ) {
      return null;
    }

    // Account for half the round-trip latency when computing local clock offset
    const localMidpointMs = Math.round((requestStartedAt + requestFinishedAt) / 2);
    const clockOffsetMs = serverTimeMs - localMidpointMs;

    return {
      serverTimeMs,
      bangkokDateKey,
      nextMidnightMs,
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
