import type { DriverDailyDeliveryRow, DriverDailyExpenseLogRecord } from '../types';

export const DRIVER_SHIFT_RESET_HOUR_BANGKOK = 5; // 05:00 AM Thailand time (UTC+7)
const LOCAL_DRIVER_DAILY_MILEAGE_KEY = 'iora_driver_daily_mileage_v1';
const LOCAL_REQUIRE_MILEAGE_SETTING_KEY = 'iora_require_driver_daily_mileage_v1';

export interface DriverDailyMileageRecord {
  shiftDate: string; // YYYY-MM-DD (resets daily at 05:00 Bangkok time)
  driverKey: string;
  driverUsername: string;
  driverName: string;
  vehiclePlate: string;
  startMileage: string;
  startMileagePhoto: string;
  startRecordedAt: string;
  endMileage: string;
  endMileagePhoto: string;
  endRecordedAt: string;
  totalDistanceKm: number;
  shiftClosed: boolean;
  updatedAt: string;
}

/**
 * Computes the operational driver shift date in Thailand time (UTC+7) with a 05:00 AM daily reset.
 * Example:
 * - 2026-12-16 04:59 Bangkok -> '2026-12-15' (still previous shift)
 * - 2026-12-16 05:00 Bangkok -> '2026-12-16' (new shift starts)
 */
export function getDriverShiftDateIso(now: Date = new Date()): string {
  // UTC + 7h (Bangkok) - 5h (reset hour) = UTC + 2h
  const shiftedMs = now.getTime() + (7 - DRIVER_SHIFT_RESET_HOUR_BANGKOK) * 60 * 60 * 1000;
  const shifted = new Date(shiftedMs);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function slugifyDriverLogKey(raw: string): string {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9ก-๙_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'driver';
}

export function buildDriverDailyExpenseLogId(logDate: string, driverKey: string): string {
  return `DDL-${logDate}-${slugifyDriverLogKey(driverKey)}`;
}

export function parseMileageNumber(raw?: string | number | null): number {
  const cleaned = String(raw ?? '').replace(/,/g, '').trim();
  if (!cleaned) return 0;
  const n = Number(cleaned);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : 0;
}

export function buildDriverMileageCacheKey(shiftDate: string, driverKey: string): string {
  return `${shiftDate}::${slugifyDriverLogKey(driverKey)}`;
}

export function loadLocalDriverDailyMileageMap(): Record<string, DriverDailyMileageRecord> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(LOCAL_DRIVER_DAILY_MILEAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, DriverDailyMileageRecord>;
  } catch {
    return {};
  }
}

export function getLocalDriverDailyMileage(
  shiftDate: string,
  driverKey: string
): DriverDailyMileageRecord | null {
  const map = loadLocalDriverDailyMileageMap();
  const key = buildDriverMileageCacheKey(shiftDate, driverKey);
  return map[key] || null;
}

export function saveLocalDriverDailyMileage(record: DriverDailyMileageRecord): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const map = loadLocalDriverDailyMileageMap();
    const key = buildDriverMileageCacheKey(record.shiftDate, record.driverKey);
    map[key] = record;

    // Keep last 45 days to prevent unbounded localStorage growth
    const entries = Object.entries(map).sort((a, b) =>
      String(b[1]?.shiftDate || '').localeCompare(String(a[1]?.shiftDate || ''))
    );
    const pruned = Object.fromEntries(entries.slice(0, 90));
    localStorage.setItem(LOCAL_DRIVER_DAILY_MILEAGE_KEY, JSON.stringify(pruned));
  } catch {
    // ignore storage quota errors
  }
}

export function readCachedRequireDriverDailyMileage(fallback = true): boolean {
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const raw = localStorage.getItem(LOCAL_REQUIRE_MILEAGE_SETTING_KEY);
    if (raw === 'true') return true;
    if (raw === 'false') return false;
  } catch {
    // ignore storage errors
  }
  return fallback;
}

export function writeCachedRequireDriverDailyMileage(enabled: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(LOCAL_REQUIRE_MILEAGE_SETTING_KEY, enabled ? 'true' : 'false');
  } catch {
    // ignore storage errors
  }
}

export function extractMileageMetaFromExpenseLog(
  log: DriverDailyExpenseLogRecord | null | undefined
): {
  startMileage: string;
  endMileage: string;
  startMileagePhoto: string;
  endMileagePhoto: string;
  startMileageRecordedAt: string;
  endMileageRecordedAt: string;
} {
  if (!log) {
    return {
      startMileage: '',
      endMileage: '',
      startMileagePhoto: '',
      endMileagePhoto: '',
      startMileageRecordedAt: '',
      endMileageRecordedAt: '',
    };
  }

  const rows = Array.isArray(log.deliveryRows) ? log.deliveryRows : [];
  const rowWithStartPhoto = rows.find((r) => String(r?.startMileagePhoto || '').trim());
  const rowWithEndPhoto = rows.find((r) => String(r?.endMileagePhoto || '').trim());
  const rowWithStart = rows.find((r) => String(r?.startMileage || '').trim());
  const rowWithEnd = [...rows].reverse().find((r) => String(r?.endMileage || '').trim());

  return {
    startMileage: String(log.startMileage || rowWithStart?.startMileage || '').trim(),
    endMileage: String(log.endMileage || rowWithEnd?.endMileage || '').trim(),
    startMileagePhoto: String(log.startMileagePhoto || rowWithStartPhoto?.startMileagePhoto || '').trim(),
    endMileagePhoto: String(log.endMileagePhoto || rowWithEndPhoto?.endMileagePhoto || '').trim(),
    startMileageRecordedAt: String(
      log.startMileageRecordedAt || rowWithStartPhoto?.startRecordedAt || ''
    ).trim(),
    endMileageRecordedAt: String(
      log.endMileageRecordedAt || rowWithEndPhoto?.endRecordedAt || ''
    ).trim(),
  };
}

export function expenseLogToDailyMileageRecord(
  log: DriverDailyExpenseLogRecord,
  fallbackDriverKey: string
): DriverDailyMileageRecord {
  const meta = extractMileageMetaFromExpenseLog(log);
  const startNum = parseMileageNumber(meta.startMileage);
  const endNum = parseMileageNumber(meta.endMileage);
  const totalDistanceKm =
    startNum > 0 && endNum >= startNum ? Math.round(endNum - startNum) : log.totalDistanceKm || 0;

  return {
    shiftDate: log.logDate,
    driverKey: slugifyDriverLogKey(log.driverUsername || log.driverName || fallbackDriverKey),
    driverUsername: log.driverUsername || '',
    driverName: log.driverName || '',
    vehiclePlate: log.vehiclePlate || '',
    startMileage: meta.startMileage,
    startMileagePhoto: meta.startMileagePhoto,
    startRecordedAt: meta.startMileageRecordedAt || (meta.startMileage ? log.updatedAt : ''),
    endMileage: meta.endMileage,
    endMileagePhoto: meta.endMileagePhoto,
    endRecordedAt: meta.endMileageRecordedAt || (meta.endMileage ? log.updatedAt : ''),
    totalDistanceKm,
    shiftClosed: Boolean(meta.endMileage),
    updatedAt: log.updatedAt || new Date().toISOString(),
  };
}

/**
 * Merges a start/end mileage capture into an existing (or brand-new) DriverDailyExpenseLogRecord
 * while preserving all user-entered expenses, delivery rows, and photo metadata without requiring SQL schema changes.
 */
export function buildMergedExpenseLogWithMileage(params: {
  existingLog?: DriverDailyExpenseLogRecord | null;
  mileage: DriverDailyMileageRecord;
  updatedBy: string;
}): DriverDailyExpenseLogRecord {
  const { existingLog, mileage, updatedBy } = params;
  const nowIso = new Date().toISOString();
  const driverKey = mileage.driverUsername || mileage.driverName || mileage.driverKey;
  const logId = existingLog?.logId || buildDriverDailyExpenseLogId(mileage.shiftDate, driverKey);

  const existingMeta = extractMileageMetaFromExpenseLog(existingLog);
  const finalStartMileage = mileage.startMileage || existingMeta.startMileage;
  const finalEndMileage = mileage.endMileage || existingMeta.endMileage;
  const finalStartPhoto = mileage.startMileagePhoto || existingMeta.startMileagePhoto;
  const finalEndPhoto = mileage.endMileagePhoto || existingMeta.endMileagePhoto;
  const finalStartRecordedAt = mileage.startRecordedAt || existingMeta.startMileageRecordedAt;
  const finalEndRecordedAt = mileage.endRecordedAt || existingMeta.endMileageRecordedAt;

  const startNum = parseMileageNumber(finalStartMileage);
  const endNum = parseMileageNumber(finalEndMileage);
  const totalDistanceKm =
    startNum > 0 && endNum >= startNum
      ? Math.round(endNum - startNum)
      : existingLog?.totalDistanceKm || 0;

  const baseRows: DriverDailyDeliveryRow[] =
    existingLog?.deliveryRows && existingLog.deliveryRows.length > 0
      ? existingLog.deliveryRows.map((r, i) => ({ ...r, rowNo: i + 1 }))
      : [
          {
            rowNo: 1,
            startMileage: '',
            endMileage: '',
            docNo: '',
            customerRoute: '',
            qty350ml: 0,
            qty600ml: 0,
            qty1500ml: 0,
          },
        ];

  const existingSubmittedAt = String(
    existingLog?.expenseSubmittedAt ||
      (Array.isArray(existingLog?.deliveryRows)
        ? existingLog.deliveryRows.find((r) => String(r?.expenseSubmittedAt || '').trim())
            ?.expenseSubmittedAt
        : '') ||
      ''
  ).trim();

  const firstRow: DriverDailyDeliveryRow = {
    ...baseRows[0],
    rowNo: 1,
    startMileage: finalStartMileage || baseRows[0].startMileage || '',
    endMileage: finalEndMileage || baseRows[0].endMileage || '',
    ...(finalStartPhoto ? { startMileagePhoto: finalStartPhoto } : {}),
    ...(finalEndPhoto ? { endMileagePhoto: finalEndPhoto } : {}),
    ...(finalStartRecordedAt ? { startRecordedAt: finalStartRecordedAt } : {}),
    ...(finalEndRecordedAt ? { endRecordedAt: finalEndRecordedAt } : {}),
    ...(existingSubmittedAt ? { expenseSubmittedAt: existingSubmittedAt } : {}),
  };

  const nextRows = [firstRow, ...baseRows.slice(1)];

  return {
    logId,
    logDate: mileage.shiftDate,
    vehiclePlate: mileage.vehiclePlate || existingLog?.vehiclePlate || '',
    driverName: mileage.driverName || existingLog?.driverName || updatedBy,
    driverUsername: mileage.driverUsername || existingLog?.driverUsername || '',
    helperName: existingLog?.helperName || '',
    assignedRoutesSummary: existingLog?.assignedRoutesSummary || '',
    startMileage: finalStartMileage,
    endMileage: finalEndMileage,
    totalDistanceKm,
    total350ml: existingLog?.total350ml || 0,
    total600ml: existingLog?.total600ml || 0,
    total1500ml: existingLog?.total1500ml || 0,
    cashAdvance: existingLog?.cashAdvance || 0,
    fuelCost: existingLog?.fuelCost || 0,
    fuelMileage: existingLog?.fuelMileage || '',
    tollFee: existingLog?.tollFee || 0,
    parkingFee: existingLog?.parkingFee || 0,
    allowanceFee: existingLog?.allowanceFee || 0,
    extraAdvance: existingLog?.extraAdvance || 0,
    otherExpense: existingLog?.otherExpense || 0,
    totalExpenseAmount: existingLog?.totalExpenseAmount || 0,
    deliveryRows: nextRows,
    startMileagePhoto: finalStartPhoto || undefined,
    endMileagePhoto: finalEndPhoto || undefined,
    startMileageRecordedAt: finalStartRecordedAt || undefined,
    endMileageRecordedAt: finalEndRecordedAt || undefined,
    expenseSubmittedAt: existingSubmittedAt || undefined,
    updatedAt: nowIso,
    updatedBy: updatedBy || mileage.driverName || 'คนขับ',
    sheetsRowIndex: existingLog?.sheetsRowIndex,
  };
}

/**
 * Returns true if the driver has formally submitted their daily expense form
 * (distinguishing real expense submissions from auto-created start/end mileage skeletons).
 */
export function isDriverExpenseLogSubmitted(
  log: DriverDailyExpenseLogRecord | null | undefined
): boolean {
  if (!log) return false;
  if (String(log.expenseSubmittedAt || '').trim()) return true;
  const rows = Array.isArray(log.deliveryRows) ? log.deliveryRows : [];
  if (rows.some((r) => Boolean(String(r?.expenseSubmittedAt || '').trim()))) return true;

  // Backward-compatible detection for records saved before expenseSubmittedAt existed:
  // Mileage-only skeletons leave routes, helper, docNo, pack counts, and all expense amounts empty/zero.
  if (String(log.assignedRoutesSummary || '').trim()) return true;
  if (String(log.helperName || '').trim()) return true;
  if (String(log.fuelMileage || '').trim()) return true;
  if (
    Number(log.total350ml || 0) > 0 ||
    Number(log.total600ml || 0) > 0 ||
    Number(log.total1500ml || 0) > 0
  ) {
    return true;
  }
  if (
    Number(log.cashAdvance || 0) > 0 ||
    Number(log.fuelCost || 0) > 0 ||
    Number(log.tollFee || 0) > 0 ||
    Number(log.parkingFee || 0) > 0 ||
    Number(log.allowanceFee || 0) > 0 ||
    Number(log.extraAdvance || 0) > 0 ||
    Number(log.otherExpense || 0) > 0 ||
    Number(log.totalExpenseAmount || 0) > 0
  ) {
    return true;
  }
  if (
    rows.some(
      (r) =>
        Boolean(String(r?.customerRoute || '').trim()) ||
        Boolean(String(r?.docNo || '').trim()) ||
        Number(r?.qty350ml || 0) + Number(r?.qty600ml || 0) + Number(r?.qty1500ml || 0) > 0
    )
  ) {
    return true;
  }
  return false;
}
