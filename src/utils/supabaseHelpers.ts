/**
 * Shared Supabase row normalization and PostgREST error classification helpers
 * used across core, sales, logistics, and online-ops Supabase services.
 */

export function isMissingTableError(err: unknown): boolean {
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
    msg.includes('schema cache')
  );
}

export function toSafeIso(value?: string | null): string | null {
  const raw = String(value || '').trim();
  if (!raw) return null;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

export function getTodayBangkokYmd(): string {
  const nowBkk = new Date(Date.now() + 7 * 60 * 60 * 1000);
  return `${nowBkk.getUTCFullYear()}-${String(nowBkk.getUTCMonth() + 1).padStart(2, '0')}-${String(
    nowBkk.getUTCDate()
  ).padStart(2, '0')}`;
}

export function toSafeDateYmd(value?: string | null): string {
  const raw = String(value || '').trim();
  const direct = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (direct) return `${direct[1]}-${direct[2]}-${direct[3]}`;
  const dmy = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (dmy) {
    let year = Number(dmy[3]);
    if (year > 2400) year -= 543;
    return `${year}-${String(Number(dmy[2])).padStart(2, '0')}-${String(Number(dmy[1])).padStart(2, '0')}`;
  }
  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) {
    const bkk = new Date(parsed.getTime() + 7 * 60 * 60 * 1000);
    return `${bkk.getUTCFullYear()}-${String(bkk.getUTCMonth() + 1).padStart(2, '0')}-${String(
      bkk.getUTCDate()
    ).padStart(2, '0')}`;
  }
  return getTodayBangkokYmd();
}

export function toSafeNumber(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function toSafeOptionalNumber(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function toSafeUrl(value?: string | null): string {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const lower = raw.toLowerCase();
  if (lower.startsWith('javascript:') || lower.startsWith('vbscript:')) {
    return '';
  }
  return raw;
}
