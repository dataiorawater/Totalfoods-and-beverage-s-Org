// Shared Thai date parsing and formatting utilities used across views

export const THAI_SHORT_MONTHS = [
  'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
  'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.',
] as const;

const THAI_MONTH_LOOKUP: Array<[string, number]> = [
  ['มกราคม', 1], ['ม.ค.', 1], ['ม.ค', 1],
  ['กุมภาพันธ์', 2], ['ก.พ.', 2], ['ก.พ', 2],
  ['มีนาคม', 3], ['มี.ค.', 3], ['มี.ค', 3],
  ['เมษายน', 4], ['เม.ย.', 4], ['เม.ย', 4],
  ['พฤษภาคม', 5], ['พ.ค.', 5], ['พ.ค', 5],
  ['มิถุนายน', 6], ['มิ.ย.', 6], ['มิ.ย', 6],
  ['กรกฎาคม', 7], ['ก.ค.', 7], ['ก.ค', 7],
  ['สิงหาคม', 8], ['ส.ค.', 8], ['ส.ค', 8],
  ['กันยายน', 9], ['ก.ย.', 9], ['ก.ย', 9],
  ['ตุลาคม', 10], ['ต.ค.', 10], ['ต.ค', 10],
  ['พฤศจิกายน', 11], ['พ.ย.', 11], ['พ.ย', 11],
  ['ธันวาคม', 12], ['ธ.ค.', 12], ['ธ.ค', 12],
];

const UTC_PLUS_7_MS = 7 * 60 * 60 * 1000;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function normalizeYearCE(rawYear: number, allow2DigitThaiBE = false): number {
  let y = rawYear;
  if (y < 100) {
    if (allow2DigitThaiBE && y >= 55 && y <= 99) {
      y = 2500 + y - 543;
    } else {
      y += 2000;
    }
  }
  if (y > 2400) y -= 543;
  return y;
}

function buildValidDateIso(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() + 1 !== month ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function safeClampTimePart(hour: number, min: number, sec: number): { hour: number; min: number; sec: number } {
  if (
    !Number.isFinite(hour) ||
    !Number.isFinite(min) ||
    !Number.isFinite(sec) ||
    hour < 0 ||
    hour > 23 ||
    min < 0 ||
    min > 59 ||
    sec < 0 ||
    sec > 59
  ) {
    return { hour: 0, min: 0, sec: 0 };
  }
  return { hour, min, sec };
}

/**
 * Returns today's calendar date in Thailand timezone (UTC+7) as 'YYYY-MM-DD'.
 */
export function getTodayThailandDateIso(now: Date = new Date()): string {
  const bkk = new Date(now.getTime() + UTC_PLUS_7_MS);
  return `${bkk.getUTCFullYear()}-${pad2(bkk.getUTCMonth() + 1)}-${pad2(bkk.getUTCDate())}`;
}

/**
 * Returns an offset calendar date from today in Thailand timezone (UTC+7) as 'YYYY-MM-DD'.
 */
export function getOffsetThailandDateIso(offsetDays: number, now: Date = new Date()): string {
  const bkk = new Date(now.getTime() + UTC_PLUS_7_MS);
  bkk.setUTCDate(bkk.getUTCDate() + offsetDays);
  return `${bkk.getUTCFullYear()}-${pad2(bkk.getUTCMonth() + 1)}-${pad2(bkk.getUTCDate())}`;
}

/**
 * Strictly extracts the CE calendar date ('YYYY-MM-DD') in Thailand timezone (UTC+7)
 * from any ISO timestamp, YYYY-MM-DD, DD/MM/YYYY (CE or BE), Thai month string,
 * Date object, or Google Sheets serial number.
 * Returns null if the input cannot be parsed cleanly (never performs fuzzy substring matching).
 */
export function getThailandDateIso(raw?: string | number | Date | null): string | null {
  if (raw === undefined || raw === null) return null;

  if (raw instanceof Date) {
    if (isNaN(raw.getTime())) return null;
    const bkk = new Date(raw.getTime() + UTC_PLUS_7_MS);
    const y = normalizeYearCE(bkk.getUTCFullYear());
    return buildValidDateIso(y, bkk.getUTCMonth() + 1, bkk.getUTCDate());
  }

  const trimmed = String(raw)
    .trim()
    .replace(/^['"`]+/, '')
    .replace(/['"`]+$/, '')
    .trim();
  if (!trimmed) return null;

  // 1. Numeric Google Sheets / Excel serial date (e.g. 46348 or 46348.4375)
  if (/^\d{5}(?:\.\d+)?$/.test(trimmed)) {
    const serial = Number(trimmed);
    if (serial >= 20000 && serial <= 100000) {
      const utcMs = Math.round((serial - 25569) * 86400 * 1000);
      const d = new Date(utcMs);
      if (!isNaN(d.getTime())) {
        return buildValidDateIso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
      }
    }
  }

  // 2. Date-only YYYY-MM-DD (or BE 2569-MM-DD) -> no timezone shift
  const isoDateOnly = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (isoDateOnly) {
    const y = normalizeYearCE(parseInt(isoDateOnly[1], 10));
    return buildValidDateIso(y, parseInt(isoDateOnly[2], 10), parseInt(isoDateOnly[3], 10));
  }

  // 3. ISO 8601 datetime with explicit timezone (Z or ±HH:MM)
  const isoWithTz = trimmed.match(
    /^(\d{4})-(\d{1,2})-(\d{1,2})[T ](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})$/i
  );
  if (isoWithTz) {
    const rawYear = parseInt(isoWithTz[1], 10);
    const m = parseInt(isoWithTz[2], 10);
    const d = parseInt(isoWithTz[3], 10);
    const tz = isoWithTz[7];

    // Legacy Buddhist Era timestamp serialized with Z is already wall-clock UTC+7
    if (rawYear > 2400 && tz.toUpperCase() === 'Z') {
      return buildValidDateIso(rawYear - 543, m, d);
    }

    const normYear = normalizeYearCE(rawYear);
    const normTz =
      tz.toUpperCase() === 'Z'
        ? 'Z'
        : tz.includes(':')
          ? tz
          : `${tz.slice(0, 3)}:${tz.slice(3)}`;
    const normalizedIso = `${normYear}-${pad2(m)}-${pad2(d)}T${pad2(parseInt(isoWithTz[4], 10))}:${isoWithTz[5]}:${pad2(parseInt(isoWithTz[6] || '0', 10))}${normTz}`;
    const parsed = new Date(normalizedIso);
    if (!isNaN(parsed.getTime())) {
      const bkk = new Date(parsed.getTime() + UTC_PLUS_7_MS);
      return buildValidDateIso(bkk.getUTCFullYear(), bkk.getUTCMonth() + 1, bkk.getUTCDate());
    }
  }

  // 4. ISO datetime WITHOUT timezone (already local Thailand wall-clock, even if time is malformed)
  const isoNoTz = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})[T ]/);
  if (isoNoTz) {
    const y = normalizeYearCE(parseInt(isoNoTz[1], 10));
    return buildValidDateIso(y, parseInt(isoNoTz[2], 10), parseInt(isoNoTz[3], 10));
  }

  // 5. Thai month names ("11 ธ.ค. 2569", "11 ธ.ค. 69 14:20", "11 ธันวาคม 2569")
  for (const [thMonth, monthNum] of THAI_MONTH_LOOKUP) {
    if (!trimmed.includes(thMonth)) continue;
    const escaped = thMonth.replace(/\./g, '\\.');
    const thMatch = trimmed.match(new RegExp(`(\\d{1,2})\\s*${escaped}\\s*(\\d{2,4})`));
    if (thMatch) {
      const day = parseInt(thMatch[1], 10);
      const year = normalizeYearCE(parseInt(thMatch[2], 10), true);
      const iso = buildValidDateIso(year, monthNum, day);
      if (iso) return iso;
    }
  }

  // 6. Numeric DD/MM/YYYY or DD-MM-YYYY (with optional time, supports BE years > 2400)
  const dmyMatch = trimmed.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})(?:[,\sT]|$)/);
  if (dmyMatch) {
    const p1 = parseInt(dmyMatch[1], 10);
    const p2 = parseInt(dmyMatch[2], 10);
    const year = normalizeYearCE(parseInt(dmyMatch[3], 10), true);
    // Prefer DD/MM/YYYY (Thai standard); only flip to MM/DD if second part > 12 and first <= 12
    const day = p2 > 12 && p1 <= 12 ? p2 : p1;
    const month = p2 > 12 && p1 <= 12 ? p1 : p2;
    const iso = buildValidDateIso(year, month, day);
    if (iso) return iso;
  }

  // 7. Fallback JS Date parse (e.g. "Fri Dec 11 2026 ...")
  const fallback = new Date(trimmed);
  if (!isNaN(fallback.getTime())) {
    const bkk = new Date(fallback.getTime() + UTC_PLUS_7_MS);
    const y = normalizeYearCE(bkk.getUTCFullYear());
    return buildValidDateIso(y, bkk.getUTCMonth() + 1, bkk.getUTCDate());
  }

  return null;
}

/**
 * Strictly extracts the check-in date ('YYYY-MM-DD' in Thailand UTC+7) from a StoreCheckIn record.
 * Uses createdAt first, falling back to full-date parsing of timestampStr only when createdAt is missing/unparseable.
 */
export function resolveCheckInDateIso(ci: { createdAt?: string; timestampStr?: string }): string | null {
  return getThailandDateIso(ci.createdAt) || getThailandDateIso(ci.timestampStr);
}

/**
 * Robust date parser supporting ISO strings, DD/MM/YYYY, YYYY-MM-DD,
 * Buddhist Era years (25xx), Thai month names, and optional time components.
 */
export function parseDateRobust(dateStr: string): Date {
  if (!dateStr) return new Date();
  const trimmed = String(dateStr).trim().replace(/^['"`]+/, '').replace(/['"`]+$/, '').trim();
  if (!trimmed) return new Date();

  // 1. Date-only YYYY-MM-DD -> parse as local calendar date (never UTC shift)
  const isoDateOnly = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (isoDateOnly) {
    const year = normalizeYearCE(parseInt(isoDateOnly[1], 10));
    const month = parseInt(isoDateOnly[2], 10);
    const day = parseInt(isoDateOnly[3], 10);
    const localDt = new Date(year, month - 1, day, 0, 0, 0);
    if (!isNaN(localDt.getTime())) return localDt;
  }

  // 2. ISO 8601 with explicit timezone (Z or ±HH:MM)
  const isoWithTz = trimmed.match(
    /^(\d{4})-(\d{1,2})-(\d{1,2})[T ](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})$/i
  );
  if (isoWithTz) {
    const rawYear = parseInt(isoWithTz[1], 10);
    const m = parseInt(isoWithTz[2], 10);
    const d = parseInt(isoWithTz[3], 10);
    const { hour, min, sec } = safeClampTimePart(
      parseInt(isoWithTz[4], 10),
      parseInt(isoWithTz[5], 10),
      parseInt(isoWithTz[6] || '0', 10)
    );
    const tz = isoWithTz[7];

    if (rawYear > 2400 && tz.toUpperCase() === 'Z') {
      return new Date(rawYear - 543, m - 1, d, hour, min, sec);
    }

    const normYear = normalizeYearCE(rawYear);
    const normTz =
      tz.toUpperCase() === 'Z'
        ? 'Z'
        : tz.includes(':')
          ? tz
          : `${tz.slice(0, 3)}:${tz.slice(3)}`;
    const parsed = new Date(
      `${normYear}-${pad2(m)}-${pad2(d)}T${pad2(hour)}:${pad2(min)}:${pad2(sec)}${normTz}`
    );
    if (!isNaN(parsed.getTime())) return parsed;
  }

  // 3. Thai month string ("11 ธ.ค. 2569 14:30")
  for (const [thMonth, monthNum] of THAI_MONTH_LOOKUP) {
    if (!trimmed.includes(thMonth)) continue;
    const escaped = thMonth.replace(/\./g, '\\.');
    const thMatch = trimmed.match(
      new RegExp(`(\\d{1,2})\\s*${escaped}\\s*(\\d{2,4})(?:[\\s,]+(\\d{1,2}):(\\d{2})(?::(\\d{2}))?)?`)
    );
    if (thMatch) {
      const day = parseInt(thMatch[1], 10);
      const year = normalizeYearCE(parseInt(thMatch[2], 10), true);
      const { hour, min, sec } = safeClampTimePart(
        parseInt(thMatch[3] || '0', 10),
        parseInt(thMatch[4] || '0', 10),
        parseInt(thMatch[5] || '0', 10)
      );
      const result = new Date(year, monthNum - 1, day, hour, min, sec);
      if (!isNaN(result.getTime())) return result;
    }
  }

  // 4. Handle YYYY-MM-DD HH:mm:ss, DD/MM/YYYY, or DD-MM-YYYY with optional time
  const normalized = trimmed.replace('T', ' ');
  const parts = normalized.split(/[\s,]+/).filter(Boolean);
  const datePart = parts[0] || '';
  const timePart = parts[1] || '00:00:00';

  if (datePart.includes('/') || datePart.includes('-')) {
    const separator = datePart.includes('/') ? '/' : '-';
    const dParts = datePart.split(separator);
    let day = 1;
    let month = 1;
    let year = new Date().getFullYear();

    if (dParts.length === 3) {
      if (dParts[0].length === 4) {
        year = normalizeYearCE(parseInt(dParts[0], 10) || year);
        month = parseInt(dParts[1], 10) || 1;
        day = parseInt(dParts[2], 10) || 1;
      } else {
        const p1 = parseInt(dParts[0], 10) || 1;
        const p2 = parseInt(dParts[1], 10) || 1;
        year = normalizeYearCE(parseInt(dParts[2], 10) || year, true);
        if (p2 > 12 && p1 <= 12) {
          month = p1;
          day = p2;
        } else {
          day = p1;
          month = p2;
        }
      }

      const tParts = timePart.split(':');
      const { hour, min, sec } = safeClampTimePart(
        parseInt(tParts[0] || '0', 10),
        parseInt(tParts[1] || '0', 10),
        parseInt(tParts[2] || '0', 10)
      );

      const result = new Date(year, month - 1, day, hour, min, sec);
      if (!isNaN(result.getTime())) {
        return result;
      }
    }
  }

  const fallback = new Date(trimmed);
  if (!isNaN(fallback.getTime())) {
    if (fallback.getFullYear() > 2400) {
      fallback.setFullYear(fallback.getFullYear() - 543);
    }
    return fallback;
  }

  return new Date();
}

/**
 * Formats a date string into Thai short date with optional time (e.g. "26 พ.ย. 2569 เวลา 14:30 น.").
 */
export function formatThaiDateTime(dateStr: string): string {
  if (!dateStr) return '-';
  try {
    const d = parseDateRobust(dateStr);
    if (isNaN(d.getTime())) return String(dateStr);

    const bkk = new Date(d.getTime() + UTC_PLUS_7_MS);
    const day = bkk.getUTCDate();
    const month = THAI_SHORT_MONTHS[bkk.getUTCMonth()];
    const year = bkk.getUTCFullYear() + 543;
    const hours = pad2(bkk.getUTCHours());
    const minutes = pad2(bkk.getUTCMinutes());

    const hasTime = dateStr.includes(':') || dateStr.includes('T');
    if (hasTime && (bkk.getUTCHours() > 0 || bkk.getUTCMinutes() > 0)) {
      return `${day} ${month} ${year} เวลา ${hours}:${minutes} น.`;
    }
    return `${day} ${month} ${year}`;
  } catch {
    return String(dateStr);
  }
}

/**
 * Formats a date string into concise Thai date (e.g. "26 พ.ย. 69" or "26 พ.ย. 2569")
 * using Thailand calendar date (UTC+7).
 */
export function formatThaiDateShort(
  dateStr?: string,
  options: { showYear?: boolean; shortYear?: boolean } = {}
): string {
  const { showYear = true, shortYear = false } = options;
  if (!dateStr) return '-';
  try {
    const iso = getThailandDateIso(dateStr);
    if (iso) {
      const [yStr, mStr, dStr] = iso.split('-');
      const day = parseInt(dStr, 10);
      const month = THAI_SHORT_MONTHS[parseInt(mStr, 10) - 1];
      if (!showYear) return `${day} ${month}`;
      const beYear = parseInt(yStr, 10) + 543;
      const yearLabel = shortYear ? String(beYear).slice(-2) : String(beYear);
      return `${day} ${month} ${yearLabel}`;
    }

    const d = parseDateRobust(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    const day = d.getDate();
    const month = THAI_SHORT_MONTHS[d.getMonth()];
    if (!showYear) return `${day} ${month}`;
    const beYear = d.getFullYear() + 543;
    const yearLabel = shortYear ? String(beYear).slice(-2) : String(beYear);
    return `${day} ${month} ${yearLabel}`;
  } catch {
    return dateStr;
  }
}
