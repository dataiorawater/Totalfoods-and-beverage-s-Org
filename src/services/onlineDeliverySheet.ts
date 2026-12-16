import {
  OnlineDeliveryDataset,
  OnlineDeliveryPhotoKey,
  OnlineDeliveryPhotoSlotResult,
  OnlineDeliveryPodRecord,
  OnlineDeliveryRecord,
  OnlineDeliveryTabSummary,
  ResolvedOnlineDeliveryPhotos,
} from '../types';
import { DEFAULT_GAS_URL, LEGACY_DEFAULT_GAS_URL } from './googleSheets';
import {
  DEFAULT_ONLINE_PHOTO_FOLDER_ID,
  extractDriveFolderId,
  getDriveImageDisplayUrl,
  getDriveViewUrl,
} from './googleDrive';

export { DEFAULT_ONLINE_PHOTO_FOLDER_ID };
export const DEFAULT_ONLINE_SPREADSHEET_ID = '14ZSqbTEIJZTIpDNzjx7l277VnDay1Mnzrd0HEvT_Il4';
export const ONLINE_DELIVERY_TARGET_TABS = ['Jobs', 'Completed_Jobs'] as const;
export const ONLINE_DELIVERY_DRIVERS_TAB = 'Drivers';

const ONLINE_DELIVERY_CACHE_KEY = 'iora_online_delivery_cache_v4';
const LEGACY_ONLINE_DELIVERY_CACHE_KEYS = [
  'iora_online_delivery_cache_v1',
  'iora_online_delivery_cache_v2',
  'iora_online_delivery_cache_v3',
];

// In-memory cache & in-flight deduplication per spreadsheetId
const memoryCache = new Map<string, OnlineDeliveryDataset>();
const inFlightRequests = new Map<string, Promise<OnlineDeliveryDataset>>();

export interface OnlineSheetTestResult {
  success: boolean;
  spreadsheetId?: string;
  totalTabs?: number;
  deliveryTabs?: number;
  totalRecords?: number;
  sampleTabNames?: string[];
  message: string;
}

export function extractGoogleSheetId(input?: string | null): string {
  if (!input) return '';
  const str = String(input).trim();
  if (!str) return '';

  const dMatch = str.match(/\/d\/([a-zA-Z0-9_-]{15,})/);
  if (dMatch && dMatch[1]) return dMatch[1];

  const idParam = str.match(/[?&]id=([a-zA-Z0-9_-]{15,})/);
  if (idParam && idParam[1]) return idParam[1];

  if (/^[a-zA-Z0-9_-]{15,120}$/.test(str) && !str.includes('http')) {
    return str;
  }
  return '';
}

export function getGoogleSheetUrl(spreadsheetIdOrUrl?: string | null): string {
  const id = extractGoogleSheetId(spreadsheetIdOrUrl);
  return id ? `https://docs.google.com/spreadsheets/d/${id}/edit` : '';
}

function resolveGasUrl(overrideUrl?: string): string {
  const cleanOverride = typeof overrideUrl === 'string' ? overrideUrl.trim() : '';
  if (cleanOverride && cleanOverride !== LEGACY_DEFAULT_GAS_URL && cleanOverride.startsWith('https://')) {
    return cleanOverride;
  }
  try {
    const saved = localStorage.getItem('iora_sheets_config');
    if (saved) {
      const parsed = JSON.parse(saved);
      const savedGas = typeof parsed?.gasUrl === 'string' ? parsed.gasUrl.trim() : '';
      if (savedGas && savedGas !== LEGACY_DEFAULT_GAS_URL && savedGas.startsWith('https://')) {
        return savedGas;
      }
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_GAS_URL;
}

function normalizeHeaderKey(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, ' ');
}

function parsePositiveNumber(val: unknown): number {
  if (typeof val === 'number') {
    return Number.isFinite(val) && val > 0 ? val : 0;
  }
  const str = String(val ?? '').trim().replace(/,/g, '');
  if (!str) return 0;
  const num = Number(str);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

function normalizeDisplayPhone(raw: unknown): string {
  const str = String(raw ?? '').trim();
  if (!str) return '';
  const digits = str.replace(/\D/g, '');
  if (digits.startsWith('660') && digits.length >= 12) {
    return '0' + digits.slice(3, 12);
  }
  if (digits.startsWith('66') && digits.length === 11) {
    return '0' + digits.slice(2);
  }
  if (digits.length === 9 && /^[689]/.test(digits)) {
    return '0' + digits;
  }
  return str;
}

function normalizeTwoDigitHour(rawHour: string): string {
  const padded = String(rawHour || '00').padStart(2, '0');
  return padded === '24' ? '00' : padded;
}

function formatBangkokDate(date: Date, includeTime: boolean): string {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Bangkok',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      ...(includeTime ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } : {}),
    }).formatToParts(date);
    const pick = (t: string) => parts.find((p) => p.type === t)?.value || '';
    const d = pick('day').padStart(2, '0');
    const m = pick('month').padStart(2, '0');
    const ceYear = Number(pick('year'));
    const beYear = Number.isFinite(ceYear) && ceYear > 0 ? String(ceYear + 543) : pick('year');
    if (!includeTime) {
      return `${d}/${m}/${beYear}`;
    }
    const h = normalizeTwoDigitHour(pick('hour'));
    const min = pick('minute').padStart(2, '0');
    if (h === '00' && min === '00') {
      return `${d}/${m}/${beYear}`;
    }
    return `${d}/${m}/${beYear} ${h}:${min} น.`;
  } catch {
    return date.toISOString().slice(0, includeTime ? 16 : 10).replace('T', ' ');
  }
}

/**
 * Formats a time-only ISO string anchored to Google Sheets epoch (1899-12-29 / 1899-12-30 / 1899-12-31).
 * Google Apps Script serializes time-only cells using the spreadsheet's IANA timezone (Asia/Bangkok,
 * whose historical 1899 LMT offset is +06:42:04), so formatting in Asia/Bangkok recovers the exact
 * wall-clock delivery time.
 */
function formatBangkokTimeOnly(date: Date): string {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Bangkok',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date);
    const pick = (t: string) => parts.find((p) => p.type === t)?.value || '';
    const h = normalizeTwoDigitHour(pick('hour'));
    const min = pick('minute').padStart(2, '0');
    return `${h}:${min} น.`;
  } catch {
    // Fallback using historical Asia/Bangkok 1899 LMT offset (+06:42:04)
    const adjusted = new Date(date.getTime() + (6 * 3600 + 42 * 60 + 4) * 1000);
    const hh = String(adjusted.getUTCHours()).padStart(2, '0');
    const mm = String(adjusted.getUTCMinutes()).padStart(2, '0');
    return `${hh}:${mm} น.`;
  }
}

/**
 * Formats an Excel / Google Sheets numeric serial (which stores local Bangkok wall-clock time,
 * NOT UTC) without applying an extra +07:00 timezone offset.
 */
function formatExcelSerialLocal(serial: number, dateOnly: boolean): string {
  if (!Number.isFinite(serial)) return '';

  // Pure fractional time-of-day (0 < serial < 1)
  if (serial > 0 && serial < 1) {
    const totalMins = Math.round(serial * 24 * 60);
    const hh = String(Math.floor(totalMins / 60) % 24).padStart(2, '0');
    const mm = String(totalMins % 60).padStart(2, '0');
    return `${hh}:${mm} น.`;
  }

  // Filter out invalid / corrupted negative or out-of-range serials (e.g. -611085)
  if (serial < 20000 || serial > 90000) {
    return '';
  }

  let wholeDays = Math.floor(serial);
  const frac = serial - wholeDays;
  let totalMins = Math.round(frac * 24 * 60);
  if (totalMins >= 1440) {
    wholeDays += 1;
    totalMins = 0;
  }

  const dateUtc = new Date(Date.UTC(1899, 11, 30 + wholeDays));
  if (Number.isNaN(dateUtc.getTime())) return '';

  const d = String(dateUtc.getUTCDate()).padStart(2, '0');
  const m = String(dateUtc.getUTCMonth() + 1).padStart(2, '0');
  const beYear = dateUtc.getUTCFullYear() + 543;

  if (dateOnly || totalMins === 0) {
    return `${d}/${m}/${beYear}`;
  }

  const hh = String(Math.floor(totalMins / 60)).padStart(2, '0');
  const mm = String(totalMins % 60).padStart(2, '0');
  return `${d}/${m}/${beYear} ${hh}:${mm} น.`;
}

function formatDateTimeValue(raw: unknown, dateOnly = false): string {
  if (raw === null || raw === undefined || raw === '') return '';

  // Excel / Google Sheets numeric serial (e.g. 46353.53 or time fraction 0.52)
  if (typeof raw === 'number') {
    return formatExcelSerialLocal(raw, dateOnly);
  }

  const str = String(raw).trim();
  if (!str) return '';

  // Pure numeric string representing Excel serial or invalid negative serial
  if (/^-?\d+(\.\d+)?$/.test(str)) {
    return formatExcelSerialLocal(Number(str), dateOnly);
  }

  // Time-only ISO from Google Sheets epoch (1899-12-29T / 1899-12-30T / 1899-12-31T)
  if (/^1899-12-(?:29|30|31)T/.test(str)) {
    const d = new Date(str);
    if (!Number.isNaN(d.getTime())) {
      return formatBangkokTimeOnly(d);
    }
  }

  // Plain time-only string e.g. "14:30" or "14:30:15"
  const timeOnlyMatch = str.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (timeOnlyMatch) {
    const hh = normalizeTwoDigitHour(timeOnlyMatch[1]);
    const mm = timeOnlyMatch[2].padStart(2, '0');
    return `${hh}:${mm} น.`;
  }

  // ISO string (including Thai Buddhist year e.g. 2569-11-29T17:00:00.000Z or CE 2026-11-24T17:14:00.000Z)
  const isoMatch = str.match(
    /^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?(Z|[+-]\d{2}:?\d{2})?$/i
  );
  if (isoMatch) {
    let year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    const hasTimePart = isoMatch[4] !== undefined && isoMatch[5] !== undefined;
    const tzPart = isoMatch[7];

    if (year > 2400) {
      year -= 543;
    }

    const yyyy = String(year).padStart(4, '0');
    const mm = String(month).padStart(2, '0');
    const dd = String(day).padStart(2, '0');

    if (tzPart) {
      // Explicit timezone (e.g. UTC "Z" from GAS) -> convert accurately to Asia/Bangkok
      const normalizedIso = `${yyyy}-${mm}-${dd}${str.slice(10)}`;
      const parsed = new Date(normalizedIso);
      if (!Number.isNaN(parsed.getTime())) {
        return formatBangkokDate(parsed, !dateOnly && hasTimePart);
      }
    } else {
      // Naive date/time without timezone -> treat wall-clock directly as Bangkok time
      const beYear = year + 543;
      if (dateOnly || !hasTimePart) {
        return `${dd}/${mm}/${beYear}`;
      }
      const hh = normalizeTwoDigitHour(isoMatch[4]);
      const min = isoMatch[5].padStart(2, '0');
      if (hh === '00' && min === '00') {
        return `${dd}/${mm}/${beYear}`;
      }
      return `${dd}/${mm}/${beYear} ${hh}:${min} น.`;
    }

    return `${dd}/${mm}/${year + 543}`;
  }

  // Slash date string e.g. "25/11/2026 14:30" or "25/11/2569"
  const slashMatch = str.match(
    /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})(?:\s+(\d{1,2}):(\d{2})(?::\d{2})?)?$/
  );
  if (slashMatch) {
    const dd = slashMatch[1].padStart(2, '0');
    const mm = slashMatch[2].padStart(2, '0');
    let year = Number(slashMatch[3]);
    if (year < 100) year += 2500;
    else if (year < 2400) year += 543;

    if (dateOnly || !slashMatch[4]) {
      return `${dd}/${mm}/${year}`;
    }
    const hh = normalizeTwoDigitHour(slashMatch[4]);
    const min = slashMatch[5].padStart(2, '0');
    if (hh === '00' && min === '00') {
      return `${dd}/${mm}/${year}`;
    }
    return `${dd}/${mm}/${year} ${hh}:${min} น.`;
  }

  return str;
}

/**
 * Extracts a normalized CE ISO date string (YYYY-MM-DD) in Asia/Bangkok timezone
 * from Excel serials, ISO timestamps (CE or Buddhist Era), or dd/mm/yyyy strings.
 */
export function extractIsoDateString(raw: unknown): string {
  if (raw === null || raw === undefined || raw === '') return '';

  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 20000 || raw > 90000) return '';
    const wholeDays = Math.floor(raw);
    const dateUtc = new Date(Date.UTC(1899, 11, 30 + wholeDays));
    if (Number.isNaN(dateUtc.getTime())) return '';
    const yyyy = String(dateUtc.getUTCFullYear()).padStart(4, '0');
    const mm = String(dateUtc.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(dateUtc.getUTCDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }

  const str = String(raw).trim();
  if (!str) return '';

  if (/^-?\d+(\.\d+)?$/.test(str)) {
    return extractIsoDateString(Number(str));
  }

  if (/^1899-12-(?:29|30|31)T/.test(str)) return '';

  const isoMatch = str.match(
    /^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?(Z|[+-]\d{2}:?\d{2})?$/i
  );
  if (isoMatch) {
    let year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    if (year > 2400) year -= 543;
    const yyyy = String(year).padStart(4, '0');
    const mm = String(month).padStart(2, '0');
    const dd = String(day).padStart(2, '0');

    if (isoMatch[7]) {
      const normalizedIso = `${yyyy}-${mm}-${dd}${str.slice(10)}`;
      const parsed = new Date(normalizedIso);
      if (!Number.isNaN(parsed.getTime())) {
        try {
          const parts = new Intl.DateTimeFormat('en-CA', {
            timeZone: 'Asia/Bangkok',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
          }).formatToParts(parsed);
          const pick = (t: string) => parts.find((p) => p.type === t)?.value || '';
          const pY = pick('year');
          const pM = pick('month').padStart(2, '0');
          const pD = pick('day').padStart(2, '0');
          if (pY && pM && pD) return `${pY}-${pM}-${pD}`;
        } catch {
          // fallback below
        }
      }
    }
    return `${yyyy}-${mm}-${dd}`;
  }

  const slashMatch = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (slashMatch) {
    const dd = slashMatch[1].padStart(2, '0');
    const mm = slashMatch[2].padStart(2, '0');
    let year = Number(slashMatch[3]);
    if (year < 100) year += 2000;
    else if (year > 2400) year -= 543;
    return `${String(year).padStart(4, '0')}-${mm}-${dd}`;
  }

  return '';
}

export function parseGpsCoords(raw: string): { lat: number; lng: number } | null {
  const clean = String(raw || '').trim();
  if (!clean) return null;
  const match = clean.match(/(-?\d{1,3}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/);
  if (!match) return null;
  const lat = Number(match[1]);
  const lng = Number(match[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

function findColumnIndex(headers: string[], candidates: string[]): number {
  for (const cand of candidates) {
    const idx = headers.findIndex((h) => h === cand);
    if (idx !== -1) return idx;
  }
  for (const cand of candidates) {
    const idx = headers.findIndex((h) => h.includes(cand));
    if (idx !== -1) return idx;
  }
  return -1;
}

function normalizeDriverLookupKey(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s\-_/]+/g, '');
}

export function formatOnlineDriverLabel(driver?: string | null, driverName?: string | null): string {
  const plate = String(driver || '').trim();
  const name = String(driverName || '').trim();
  if (!plate && !name) return '';
  if (!plate) return name;
  if (!name) return plate;
  if (normalizeDriverLookupKey(plate) === normalizeDriverLookupKey(name)) {
    return plate;
  }
  return `${plate} · ${name}`;
}

interface ParsedDriverProfile {
  driverId: string;
  driverName: string;
  vehiclePlate: string;
  phoneNumber: string;
}

function buildDriverLookupMap(driverRows: any[][]): {
  lookup: Map<string, ParsedDriverProfile>;
  driverCount: number;
} {
  const lookup = new Map<string, ParsedDriverProfile>();
  if (!Array.isArray(driverRows) || driverRows.length <= 1) {
    return { lookup, driverCount: 0 };
  }

  // Strictly read ONLY Driver ID, Driver Name, Vehicle Plate, Phone Number (never Password/Email)
  const headers = (driverRows[0] || []).map(normalizeHeaderKey);
  const colDriverId = findColumnIndex(headers, ['driver id', 'driverid', 'รหัสคนขับ']);
  const colDriverName = findColumnIndex(headers, ['driver name', 'drivername', 'ชื่อคนขับ', 'ชื่อพนักงาน']);
  const colVehiclePlate = findColumnIndex(headers, ['vehicle plate', 'plate', 'ทะเบียนรถ', 'ป้ายทะเบียน']);
  const colPhone = findColumnIndex(headers, ['phone number', 'phone', 'mobile', 'เบอร์โทร']);

  const pickCell = (row: any[], idx: number): string =>
    idx >= 0 && idx < row.length && row[idx] !== null && row[idx] !== undefined
      ? String(row[idx]).trim()
      : '';

  const registerKey = (keyRaw: string, profile: ParsedDriverProfile) => {
    const key = normalizeDriverLookupKey(keyRaw);
    if (!key) return;
    const existing = lookup.get(key);
    if (!existing) {
      lookup.set(key, profile);
      return;
    }
    // Prefer row with a non-empty driverName; preserve any non-empty phoneNumber from either row
    const hasNewName = Boolean(profile.driverName);
    const hasExistingName = Boolean(existing.driverName);
    if (hasNewName && !hasExistingName) {
      lookup.set(key, {
        ...profile,
        phoneNumber: profile.phoneNumber || existing.phoneNumber,
      });
    } else if (!existing.phoneNumber && profile.phoneNumber) {
      lookup.set(key, {
        ...existing,
        phoneNumber: profile.phoneNumber,
      });
    }
  };

  let driverCount = 0;
  for (let i = 1; i < driverRows.length; i++) {
    const row = driverRows[i];
    if (!Array.isArray(row)) continue;
    const driverId = pickCell(row, colDriverId);
    const driverName = pickCell(row, colDriverName);
    const vehiclePlate = pickCell(row, colVehiclePlate);
    const phoneNumber = normalizeDisplayPhone(colPhone >= 0 ? row[colPhone] : '');

    if (!driverId && !driverName && !vehiclePlate) continue;
    driverCount++;

    const profile: ParsedDriverProfile = {
      driverId,
      driverName,
      vehiclePlate,
      phoneNumber,
    };
    if (driverId) registerKey(driverId, profile);
    if (vehiclePlate) registerKey(vehiclePlate, profile);
  }

  return { lookup, driverCount };
}

function parseTargetTabsPayload(
  spreadsheetId: string,
  tabsData: Array<{ tabName: string; values: any[][] }>,
  driverRows: any[][] = []
): OnlineDeliveryDataset {
  const tabs: OnlineDeliveryTabSummary[] = [];
  const records: OnlineDeliveryRecord[] = [];
  const { lookup: driverLookup, driverCount } = buildDriverLookupMap(driverRows);

  for (const { tabName, values } of tabsData) {
    if (!Array.isArray(values) || values.length <= 1) {
      tabs.push({ name: tabName, rowCount: 0 });
      continue;
    }

    const normalizedHeaders = (values[0] || []).map(normalizeHeaderKey);
    const colJobId = findColumnIndex(normalizedHeaders, ['job id', 'jobid', 'order id', 'เลขออเดอร์']);
    const colJobType = findColumnIndex(normalizedHeaders, ['job type', 'channel', 'platform', 'ช่องทาง']);
    const colCustomerName = findColumnIndex(normalizedHeaders, ['customer name', 'customer', 'ชื่อลูกค้า']);
    const colCustomerPhone = findColumnIndex(normalizedHeaders, ['customer phone', 'phone', 'เบอร์โทร']);
    const colAddress = findColumnIndex(normalizedHeaders, ['delivery address', 'address', 'ที่อยู่']);
    const detectedDistrictCol = findColumnIndex(normalizedHeaders, ['district', 'เขต', 'อำเภอ']);
    const colDistrict = detectedDistrictCol >= 0 ? detectedDistrictCol : 5;
    const colCustomerNote = findColumnIndex(normalizedHeaders, ['customer note', 'หมายเหตุลูกค้า']);
    const colSku = findColumnIndex(normalizedHeaders, ['sku', 'รหัสสินค้า']);
    const colQty350 = findColumnIndex(normalizedHeaders, ['quantity 350 ml', 'qty 350 ml', '350 ml', '350ml']);
    const colQty600 = findColumnIndex(normalizedHeaders, ['quantity 600 ml', 'qty 600 ml', '600 ml', '600ml']);
    const colQty1500 = findColumnIndex(normalizedHeaders, ['quantity 1500 ml', 'qty 1500 ml', '1500 ml', '1500ml']);
    const colPurchaseDate = findColumnIndex(normalizedHeaders, ['purchase date', 'order date', 'วันที่สั่งซื้อ']);
    const colDriver = findColumnIndex(normalizedHeaders, ['driver', 'คนขับ', 'ทะเบียนรถ']);
    const colStatus = findColumnIndex(normalizedHeaders, ['status', 'สถานะ']);
    const colDriverNote = findColumnIndex(normalizedHeaders, ['driver note', 'หมายเหตุคนขับ']);
    const colDeliveredDate = findColumnIndex(normalizedHeaders, ['delivered date', 'วันที่จัดส่ง']);
    const colDeliveredTime = findColumnIndex(normalizedHeaders, ['delivered time', 'เวลาจัดส่ง']);
    const colDeliveryLocation = findColumnIndex(normalizedHeaders, ['delivery location', 'location', 'พิกัด']);
    const colPhotoReceipt = findColumnIndex(normalizedHeaders, ['photo receipt', 'ใบเสร็จ']);
    const colPhotoProduct = findColumnIndex(normalizedHeaders, ['photo product', 'รูปสินค้า']);
    const colPhotoLocation = findColumnIndex(normalizedHeaders, ['photo location', 'รูปสถานที่']);
    const colChecked = findColumnIndex(normalizedHeaders, ['checked', 'ตรวจสอบ']);

    if (colJobId === -1 && colCustomerName === -1) {
      tabs.push({ name: tabName, rowCount: 0 });
      continue;
    }

    const pickStr = (row: any[], idx: number): string =>
      idx >= 0 && idx < row.length && row[idx] !== null && row[idx] !== undefined
        ? String(row[idx]).trim()
        : '';

    const tabRecords: OnlineDeliveryRecord[] = [];

    for (let rIdx = 1; rIdx < values.length; rIdx++) {
      const row = values[rIdx];
      if (!Array.isArray(row)) continue;

      const jobId = pickStr(row, colJobId);
      const customerName = pickStr(row, colCustomerName);
      const customerPhone = normalizeDisplayPhone(colCustomerPhone >= 0 ? row[colCustomerPhone] : '');
      const deliveryAddress = pickStr(row, colAddress);

      // Skip blank rows
      if (!jobId && !customerName && !deliveryAddress) continue;

      const qty350ml = colQty350 >= 0 ? parsePositiveNumber(row[colQty350]) : 0;
      const qty600ml = colQty600 >= 0 ? parsePositiveNumber(row[colQty600]) : 0;
      const qty1500ml = colQty1500 >= 0 ? parsePositiveNumber(row[colQty1500]) : 0;
      const totalQty = qty350ml + qty600ml + qty1500ml;

      const purchaseDateVal = colPurchaseDate >= 0 ? row[colPurchaseDate] : '';
      const deliveredDateVal = colDeliveredDate >= 0 ? row[colDeliveredDate] : '';
      const deliveredTimeVal = colDeliveredTime >= 0 ? row[colDeliveredTime] : '';

      const deliveredDateStr = formatDateTimeValue(deliveredDateVal, true);
      const deliveredTimeStr = formatDateTimeValue(deliveredTimeVal, false);
      const deliveredTimeDisplay = [deliveredDateStr, deliveredTimeStr].filter(Boolean).join(' ');
      const deliveredDateIso =
        extractIsoDateString(deliveredDateVal) ||
        extractIsoDateString(deliveredDateStr) ||
        extractIsoDateString(purchaseDateVal);

      const rawStatus = pickStr(row, colStatus);
      // For Completed_Jobs rows without explicit status text, keep clean fallback
      const status = rawStatus || (tabName === 'Completed_Jobs' ? 'จัดส่งสำเร็จ' : '');

      const driverCode = pickStr(row, colDriver);
      const matchedDriver = driverCode
        ? driverLookup.get(normalizeDriverLookupKey(driverCode))
        : undefined;

      tabRecords.push({
        uid: `${tabName}__${rIdx + 1}__${jobId || 'row'}`,
        sheetTab: tabName,
        rowNumber: rIdx + 1,
        jobId: jobId || `ROW-${rIdx + 1}`,
        jobType: pickStr(row, colJobType) || 'ออนไลน์',
        customerName: customerName || '-',
        customerPhone,
        deliveryAddress,
        district: pickStr(row, colDistrict),
        customerNote: pickStr(row, colCustomerNote),
        sku: pickStr(row, colSku),
        qty350ml,
        qty600ml,
        qty1500ml,
        totalQty,
        purchaseDateRaw: String(purchaseDateVal ?? ''),
        purchaseDateDisplay: formatDateTimeValue(purchaseDateVal),
        driver: driverCode,
        driverName: matchedDriver?.driverName || '',
        driverPhone: matchedDriver?.phoneNumber || '',
        status,
        driverNote: colDriverNote >= 0 ? pickStr(row, colDriverNote) : '',
        deliveredTimeDisplay,
        deliveredDateDisplay: deliveredDateStr,
        deliveredDateIso,
        deliveryLocation: pickStr(row, colDeliveryLocation),
        photoReceipt: pickStr(row, colPhotoReceipt),
        photoProduct: pickStr(row, colPhotoProduct),
        photoLocation: pickStr(row, colPhotoLocation),
        checkedStatus: pickStr(row, colChecked),
      });
    }

    // Newest rows are appended at the bottom in Google Sheets -> reverse so latest appears first
    tabRecords.reverse();
    records.push(...tabRecords);
    tabs.push({ name: tabName, rowCount: tabRecords.length });
  }

  return {
    spreadsheetId,
    tabs,
    records,
    driverCount,
    fetchedAt: new Date().toISOString(),
  };
}

export function getOnlineDeliveryCache(spreadsheetId?: string): OnlineDeliveryDataset | null {
  const targetId = extractGoogleSheetId(spreadsheetId) || DEFAULT_ONLINE_SPREADSHEET_ID;
  const inMem = memoryCache.get(targetId);
  if (inMem) return inMem;

  try {
    LEGACY_ONLINE_DELIVERY_CACHE_KEYS.forEach((k) => localStorage.removeItem(k));
    const raw = localStorage.getItem(ONLINE_DELIVERY_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as OnlineDeliveryDataset;
    if (
      parsed &&
      parsed.spreadsheetId === targetId &&
      Array.isArray(parsed.records) &&
      Array.isArray(parsed.tabs)
    ) {
      memoryCache.set(targetId, parsed);
      return parsed;
    }
  } catch {
    // ignore corrupted cache
  }
  return null;
}

function saveOnlineDeliveryCache(dataset: OnlineDeliveryDataset): void {
  memoryCache.set(dataset.spreadsheetId, dataset);
  try {
    LEGACY_ONLINE_DELIVERY_CACHE_KEYS.forEach((k) => localStorage.removeItem(k));
    localStorage.setItem(ONLINE_DELIVERY_CACHE_KEY, JSON.stringify(dataset));
  } catch {
    // Payload exceeds localStorage quota (e.g. 6,000+ rows) — keep safely in memory cache
    try {
      localStorage.removeItem(ONLINE_DELIVERY_CACHE_KEY);
    } catch {
      // ignore
    }
  }
}

// Track GAS URLs that recently failed with 404 / Failed to fetch / HTML so subsequent tab reads
// go straight to the server-side Google Sheets CSV proxy without wasting roundtrips.
const failedGasReadCooldown = new Map<string, number>();
const FAILED_GAS_COOLDOWN_MS = 5 * 60 * 1000;

export function clearOnlineDeliveryCache(spreadsheetId?: string): void {
  failedGasReadCooldown.clear();
  if (spreadsheetId) {
    const targetId = extractGoogleSheetId(spreadsheetId);
    if (targetId) memoryCache.delete(targetId);
  } else {
    memoryCache.clear();
  }
  try {
    LEGACY_ONLINE_DELIVERY_CACHE_KEYS.forEach((k) => localStorage.removeItem(k));
    localStorage.removeItem(ONLINE_DELIVERY_CACHE_KEY);
  } catch {
    // ignore storage errors
  }
}

async function fetchSingleOnlineTabViaDirectProxy(
  spreadsheetId: string,
  tabName: string
): Promise<{ tabName: string; values: any[][]; notFound?: boolean; source: 'direct' }> {
  const res = await fetch('/api/sheets/read-tab', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      spreadsheetId,
      sheet: tabName,
    }),
  });

  const json = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok || !json?.success) {
    if (json?.notFound) {
      return { tabName, values: [], notFound: true, source: 'direct' };
    }
    throw new Error(
      String(
        json?.error ||
          `ไม่สามารถอ่านแท็บ ${tabName} จาก Google Sheets โดยตรงได้ (HTTP ${res.status})`
      )
    );
  }

  return {
    tabName,
    values: Array.isArray(json.values) ? json.values : [],
    source: 'direct',
  };
}

async function fetchSingleOnlineTab(
  spreadsheetId: string,
  tabName: string,
  gasUrlOverride?: string
): Promise<{ tabName: string; values: any[][]; notFound?: boolean; source?: 'gas' | 'direct' }> {
  const targetGasUrl = resolveGasUrl(gasUrlOverride);
  const cooldownUntil = failedGasReadCooldown.get(targetGasUrl) || 0;
  const shouldTryGas = Boolean(targetGasUrl) && Date.now() >= cooldownUntil;

  let gasError: Error | null = null;

  if (shouldTryGas) {
    try {
      const res = await fetch(targetGasUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'getData',
          spreadsheetId,
          sheet: tabName,
        }),
      });

      const text = await res.text();
      if (!res.ok || text.includes('<!DOCTYPE html>') || text.includes('<html')) {
        failedGasReadCooldown.set(targetGasUrl, Date.now() + FAILED_GAS_COOLDOWN_MS);
        gasError = new Error(
          'Google Apps Script ไม่พร้อมใช้งานหรือถูกลบไปแล้ว (กำลังสลับไปอ่านจาก Google Sheet โดยตรง)'
        );
      } else {
        let json: Record<string, any>;
        try {
          json = JSON.parse(text);
        } catch {
          failedGasReadCooldown.set(targetGasUrl, Date.now() + FAILED_GAS_COOLDOWN_MS);
          gasError = new Error(`การตอบกลับจาก Google Sheets ไม่ถูกต้อง (${res.status})`);
          json = {};
        }

        if (!gasError) {
          if (json?.error) {
            const errMsg = String(json.error);
            if (errMsg.toLowerCase().includes('sheet not found')) {
              return { tabName, values: [], notFound: true, source: 'gas' };
            }
            gasError = new Error(errMsg);
          } else {
            return {
              tabName,
              values: Array.isArray(json?.values) ? json.values : [],
              source: 'gas',
            };
          }
        }
      }
    } catch (err: any) {
      // Browser throws TypeError: Failed to fetch when GAS returns 404 / CORS error
      failedGasReadCooldown.set(targetGasUrl, Date.now() + FAILED_GAS_COOLDOWN_MS);
      gasError = err instanceof Error ? err : new Error(String(err || 'Failed to fetch'));
    }
  }

  // Automatic fallback: read directly from Google Sheets via server-side gviz CSV proxy
  try {
    return await fetchSingleOnlineTabViaDirectProxy(spreadsheetId, tabName);
  } catch (proxyErr: any) {
    if (proxyErr instanceof Error) {
      throw proxyErr;
    }
    throw gasError || new Error('ไม่สามารถเชื่อมต่อฐานข้อมูลงานออนไลน์ได้');
  }
}

function looksLikeDriversHeader(values: any[][]): boolean {
  if (!Array.isArray(values) || values.length === 0 || !Array.isArray(values[0])) return false;
  const headers = values[0].map(normalizeHeaderKey);
  const hasDriverCols =
    findColumnIndex(headers, ['driver id', 'driverid', 'รหัสคนขับ']) >= 0 ||
    findColumnIndex(headers, ['driver name', 'drivername', 'ชื่อคนขับ']) >= 0 ||
    findColumnIndex(headers, ['vehicle plate', 'ทะเบียนรถ']) >= 0;
  const hasJobCols = findColumnIndex(headers, ['job id', 'jobid', 'order id']) >= 0;
  return hasDriverCols && !hasJobCols;
}

async function fetchTargetOnlineTabs(
  spreadsheetId: string,
  gasUrlOverride?: string
): Promise<{
  tabsData: Array<{ tabName: string; values: any[][] }>;
  driverRows: any[][];
}> {
  const [deliveryResults, driversResult] = await Promise.all([
    Promise.all(
      ONLINE_DELIVERY_TARGET_TABS.map((tabName) =>
        fetchSingleOnlineTab(spreadsheetId, tabName, gasUrlOverride)
      )
    ),
    fetchSingleOnlineTab(spreadsheetId, ONLINE_DELIVERY_DRIVERS_TAB, gasUrlOverride).catch(() => ({
      tabName: ONLINE_DELIVERY_DRIVERS_TAB,
      values: [],
      notFound: true,
      source: 'direct' as const,
    })),
  ]);

  const allMissing = deliveryResults.every((r) => r.notFound);
  if (allMissing) {
    throw new Error(
      `ไม่พบแท็บ "${ONLINE_DELIVERY_TARGET_TABS.join('" หรือ "')}" ในไฟล์ Google Sheet นี้`
    );
  }

  // Guard against Google gviz silently returning the 1st sheet if a requested tab doesn't exist
  const validTabs: Array<{ tabName: string; values: any[][] }> = [];
  const seenSignatures = new Set<string>();
  for (const res of deliveryResults) {
    if (res.notFound) continue;
    const rows = Array.isArray(res.values) ? res.values : [];
    const sig =
      rows.length > 0
        ? `${rows.length}::${JSON.stringify(rows[0] || [])}::${JSON.stringify(rows[1] || [])}`
        : '';
    if (res.source === 'direct' && sig && seenSignatures.has(sig)) {
      continue;
    }
    if (sig) seenSignatures.add(sig);
    validTabs.push({ tabName: res.tabName, values: rows });
  }

  const validDriverRows =
    !driversResult.notFound &&
    (driversResult.source !== 'direct' || looksLikeDriversHeader(driversResult.values))
      ? driversResult.values
      : [];

  return {
    tabsData: validTabs,
    driverRows: validDriverRows,
  };
}

export async function fetchOnlineDeliveryFromSheet(
  spreadsheetIdOrUrl?: string,
  gasUrlOverride?: string,
  options?: { forceRefresh?: boolean }
): Promise<OnlineDeliveryDataset> {
  const spreadsheetId = extractGoogleSheetId(spreadsheetIdOrUrl) || DEFAULT_ONLINE_SPREADSHEET_ID;

  if (!options?.forceRefresh) {
    const cached = getOnlineDeliveryCache(spreadsheetId);
    if (cached) return cached;
  }

  const existingPromise = inFlightRequests.get(spreadsheetId);
  if (existingPromise) return existingPromise;

  const task = (async () => {
    try {
      const { tabsData, driverRows } = await fetchTargetOnlineTabs(spreadsheetId, gasUrlOverride);
      const dataset = parseTargetTabsPayload(spreadsheetId, tabsData, driverRows);
      saveOnlineDeliveryCache(dataset);
      return dataset;
    } finally {
      inFlightRequests.delete(spreadsheetId);
    }
  })();

  inFlightRequests.set(spreadsheetId, task);
  return task;
}

export async function testOnlineSheetConnection(
  spreadsheetIdOrUrl: string,
  gasUrlOverride?: string
): Promise<OnlineSheetTestResult> {
  const spreadsheetId = extractGoogleSheetId(spreadsheetIdOrUrl);
  if (!spreadsheetId) {
    return {
      success: false,
      message: 'กรุณาระบุ Google Spreadsheet ID หรือ URL ของไฟล์งานออนไลน์ให้ถูกต้อง',
    };
  }

  try {
    const { tabsData, driverRows } = await fetchTargetOnlineTabs(spreadsheetId, gasUrlOverride);
    const dataset = parseTargetTabsPayload(spreadsheetId, tabsData, driverRows);
    saveOnlineDeliveryCache(dataset);

    const tabSummaryParts = dataset.tabs.map(
      (t) => `${t.name} (${t.rowCount.toLocaleString()} รายการ)`
    );
    if (dataset.driverCount && dataset.driverCount > 0) {
      tabSummaryParts.push(`Drivers (${dataset.driverCount.toLocaleString()} รายชื่อ)`);
    }
    const tabSummaryText = tabSummaryParts.join(' · ');

    return {
      success: true,
      spreadsheetId,
      totalTabs: dataset.tabs.length,
      deliveryTabs: dataset.tabs.length,
      totalRecords: dataset.records.length,
      sampleTabNames: dataset.tabs.map((t) => `${t.name} (${t.rowCount.toLocaleString()})`),
      message: `เชื่อมต่อสำเร็จ! พบทั้งหมด ${dataset.records.length.toLocaleString()} รายการ — ${tabSummaryText}`,
    };
  } catch (err: any) {
    return {
      success: false,
      spreadsheetId,
      message: err?.message || 'ไม่สามารถเชื่อมต่อไฟล์ Google Sheet งานออนไลน์ได้',
    };
  }
}

// ============================================================
// On-Demand Delivery Photos Resolver (Delivered_Picture Drive Folder)
// 3-Tier Cache: Memory LRU -> Persistent localStorage Index -> Server/GAS
// ============================================================

const ONLINE_PHOTO_INDEX_KEY = 'iora_online_photo_index_v1';
const MAX_PHOTO_CACHE_ENTRIES = 120;
const MAX_PHOTO_INDEX_ENTRIES = 600;
const PHOTO_INDEX_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days
const MAX_PRELOADED_IMAGE_URLS = 160;

interface CachedPhotoIndexEntry {
  fileId?: string;
  fileName?: string;
  mimeType?: string;
  directUrl?: string;
  updatedAt: number;
}

const photoResolutionCache = new Map<string, ResolvedOnlineDeliveryPhotos>();
const photoResolutionInFlight = new Map<string, Promise<ResolvedOnlineDeliveryPhotos>>();
const batchPrefetchInFlightIds = new Set<string>();
const batchUnsupportedByGasUrl = new Map<string, boolean>();
const preloadedImageUrls = new Set<string>();

let photoIndexMap: Map<string, CachedPhotoIndexEntry> | null = null;
let persistIndexTimer: number | null = null;

function buildDrivePreviewUrl(fileId: string): string {
  return `https://drive.google.com/thumbnail?id=${fileId}&sz=w480`;
}

function buildDriveThumbUrl(fileId: string): string {
  return `https://drive.google.com/thumbnail?id=${fileId}&sz=w1200`;
}

function buildDriveFullUrl(fileId: string): string {
  return `https://drive.google.com/thumbnail?id=${fileId}&sz=w1600`;
}

function buildDriveFileViewUrl(fileId: string): string {
  return `https://drive.google.com/file/d/${fileId}/view`;
}

function normalizePhotoIndexKey(rootFolderId: string, rawPath: string): string {
  const normPath = String(rawPath || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .toLowerCase();
  return `${rootFolderId}::${normPath}`;
}

function ensurePhotoIndexLoaded(): Map<string, CachedPhotoIndexEntry> {
  if (photoIndexMap) return photoIndexMap;
  photoIndexMap = new Map<string, CachedPhotoIndexEntry>();
  if (typeof window === 'undefined' || !window.localStorage) return photoIndexMap;
  try {
    const raw = window.localStorage.getItem(ONLINE_PHOTO_INDEX_KEY);
    if (!raw) return photoIndexMap;
    const parsed = JSON.parse(raw) as Record<string, CachedPhotoIndexEntry>;
    if (!parsed || typeof parsed !== 'object') return photoIndexMap;
    const now = Date.now();
    for (const [key, entry] of Object.entries(parsed)) {
      if (
        entry &&
        typeof entry === 'object' &&
        (entry.fileId || entry.directUrl) &&
        typeof entry.updatedAt === 'number' &&
        now - entry.updatedAt <= PHOTO_INDEX_TTL_MS
      ) {
        photoIndexMap.set(key, entry);
      }
    }
  } catch {
    // Ignore corrupt or blocked localStorage
  }
  return photoIndexMap;
}

function schedulePersistPhotoIndex(): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  if (persistIndexTimer !== null) return;
  persistIndexTimer = window.setTimeout(() => {
    persistIndexTimer = null;
    if (!photoIndexMap) return;
    try {
      const obj: Record<string, CachedPhotoIndexEntry> = {};
      for (const [k, v] of photoIndexMap.entries()) {
        obj[k] = v;
      }
      window.localStorage.setItem(ONLINE_PHOTO_INDEX_KEY, JSON.stringify(obj));
    } catch {
      // If quota exceeded, trim oldest half and retry once
      try {
        const entries = Array.from(photoIndexMap.entries());
        const kept = entries.slice(Math.floor(entries.length / 2));
        photoIndexMap = new Map(kept);
        const obj: Record<string, CachedPhotoIndexEntry> = {};
        for (const [k, v] of photoIndexMap.entries()) {
          obj[k] = v;
        }
        window.localStorage.setItem(ONLINE_PHOTO_INDEX_KEY, JSON.stringify(obj));
      } catch {
        // Ignore storage write errors
      }
    }
  }, 150);
}

function readPhotoIndexEntry(rootFolderId: string, rawPath: string): CachedPhotoIndexEntry | null {
  const map = ensurePhotoIndexLoaded();
  const key = normalizePhotoIndexKey(rootFolderId, rawPath);
  const entry = map.get(key);
  if (!entry) return null;
  if (Date.now() - entry.updatedAt > PHOTO_INDEX_TTL_MS) {
    map.delete(key);
    schedulePersistPhotoIndex();
    return null;
  }
  // Refresh LRU recency
  map.delete(key);
  map.set(key, entry);
  return entry;
}

function writePhotoIndexEntry(
  rootFolderId: string,
  rawPath: string,
  entry: Omit<CachedPhotoIndexEntry, 'updatedAt'>
): void {
  if (!entry.fileId && !entry.directUrl) return;
  const map = ensurePhotoIndexLoaded();
  const key = normalizePhotoIndexKey(rootFolderId, rawPath);
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= MAX_PHOTO_INDEX_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest) map.delete(oldest);
  }
  map.set(key, {
    fileId: entry.fileId,
    fileName: entry.fileName,
    mimeType: entry.mimeType,
    directUrl: entry.directUrl,
    updatedAt: Date.now(),
  });
  schedulePersistPhotoIndex();
}

function evictPhotoIndexEntry(rootFolderId: string, rawPath: string): void {
  if (!rawPath) return;
  const map = ensurePhotoIndexLoaded();
  const key = normalizePhotoIndexKey(rootFolderId, rawPath);
  if (map.delete(key)) {
    schedulePersistPhotoIndex();
  }
}

function hydrateSlotFromIndex(
  key: OnlineDeliveryPhotoKey,
  rawPath: string,
  entry: CachedPhotoIndexEntry
): OnlineDeliveryPhotoSlotResult {
  if (entry.directUrl) {
    return {
      key,
      rawPath,
      status: 'direct_url',
      previewUrl: getDriveImageDisplayUrl(entry.directUrl, 480) || entry.directUrl,
      thumbnailUrl: getDriveImageDisplayUrl(entry.directUrl, 1200) || entry.directUrl,
      fullUrl: getDriveImageDisplayUrl(entry.directUrl, 1600) || entry.directUrl,
      webViewLink: getDriveViewUrl(entry.directUrl) || entry.directUrl,
    };
  }
  const fid = entry.fileId || '';
  return {
    key,
    rawPath,
    status: 'found',
    fileId: fid || undefined,
    fileName: entry.fileName,
    mimeType: entry.mimeType || 'image/jpeg',
    webViewLink: fid ? buildDriveFileViewUrl(fid) : undefined,
    previewUrl: fid ? buildDrivePreviewUrl(fid) : undefined,
    thumbnailUrl: fid ? buildDriveThumbUrl(fid) : undefined,
    fullUrl: fid ? buildDriveFullUrl(fid) : undefined,
  };
}

export function preloadImageUrl(url?: string): void {
  if (!url || typeof window === 'undefined' || typeof Image === 'undefined') return;
  if (url.startsWith('data:') || preloadedImageUrls.has(url)) return;
  if (preloadedImageUrls.size >= MAX_PRELOADED_IMAGE_URLS) {
    const oldest = preloadedImageUrls.values().next().value;
    if (oldest) preloadedImageUrls.delete(oldest);
  }
  preloadedImageUrls.add(url);
  try {
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    img.decoding = 'async';
    img.src = url;
  } catch {
    // Ignore browser preload errors
  }
}

export function preloadResolvedPhotoPreviews(resolved?: ResolvedOnlineDeliveryPhotos | null): void {
  if (!resolved) return;
  const slots: OnlineDeliveryPhotoSlotResult[] = [
    resolved.receipt,
    resolved.product,
    resolved.location,
  ];
  for (const slot of slots) {
    if (slot.status === 'found' || slot.status === 'direct_url') {
      const targetUrl = slot.previewUrl || slot.thumbnailUrl;
      if (targetUrl) preloadImageUrl(targetUrl);
    }
  }
}

export type RawPhotoClassification = 'empty' | 'upload_error' | 'direct_url' | 'drive_path';

export function classifyOnlinePhotoValue(raw?: string | null): RawPhotoClassification {
  const str = String(raw || '').trim();
  if (!str) return 'empty';
  const lower = str.toLowerCase();
  if (
    lower.includes('unable to load image') ||
    lower.includes('image may be missing') ||
    lower.startsWith('error:')
  ) {
    return 'upload_error';
  }
  if (/^https?:\/\//i.test(str) || /^data:image\//i.test(str)) {
    return 'direct_url';
  }
  return 'drive_path';
}

function buildPhotoCacheKey(
  rootFolderId: string,
  paths: { receipt: string; product: string; location: string }
): string {
  return `${rootFolderId}::${paths.receipt}|${paths.product}|${paths.location}`;
}

function buildInitialSlot(
  key: OnlineDeliveryPhotoKey,
  rawPath: string
): OnlineDeliveryPhotoSlotResult {
  const kind = classifyOnlinePhotoValue(rawPath);
  if (kind === 'empty') {
    return { key, rawPath: '', status: 'empty' };
  }
  if (kind === 'upload_error') {
    return {
      key,
      rawPath,
      status: 'upload_error',
      error: 'AppSheet อัปโหลดรูปไม่สำเร็จ',
    };
  }
  if (kind === 'direct_url') {
    return {
      key,
      rawPath,
      status: 'direct_url',
      previewUrl: getDriveImageDisplayUrl(rawPath, 480) || rawPath,
      thumbnailUrl: getDriveImageDisplayUrl(rawPath, 1200) || rawPath,
      fullUrl: getDriveImageDisplayUrl(rawPath, 1600) || rawPath,
      webViewLink: getDriveViewUrl(rawPath) || rawPath,
    };
  }
  return { key, rawPath, status: 'not_found' };
}

function savePhotoCache(key: string, value: ResolvedOnlineDeliveryPhotos): void {
  if (photoResolutionCache.has(key)) {
    photoResolutionCache.delete(key);
  } else if (photoResolutionCache.size >= MAX_PHOTO_CACHE_ENTRIES) {
    const oldest = photoResolutionCache.keys().next().value;
    if (oldest) photoResolutionCache.delete(oldest);
  }
  photoResolutionCache.set(key, value);
}

export function getCachedOnlineDeliveryPhotos(
  record: Pick<OnlineDeliveryRecord, 'photoReceipt' | 'photoProduct' | 'photoLocation'>,
  rootFolderIdOrUrl?: string
): ResolvedOnlineDeliveryPhotos | null {
  const rootFolderId = extractDriveFolderId(rootFolderIdOrUrl) || DEFAULT_ONLINE_PHOTO_FOLDER_ID;
  const rawMap: Record<OnlineDeliveryPhotoKey, string> = {
    receipt: String(record.photoReceipt || '').trim(),
    product: String(record.photoProduct || '').trim(),
    location: String(record.photoLocation || '').trim(),
  };
  const cacheKey = buildPhotoCacheKey(rootFolderId, rawMap);

  // Tier 1: In-memory resolved map
  const memHit = photoResolutionCache.get(cacheKey);
  if (memHit) return memHit;

  // Tier 2: Persistent localStorage fileId index (0 ms instant render across reloads)
  const slots: Record<OnlineDeliveryPhotoKey, OnlineDeliveryPhotoSlotResult> = {
    receipt: buildInitialSlot('receipt', rawMap.receipt),
    product: buildInitialSlot('product', rawMap.product),
    location: buildInitialSlot('location', rawMap.location),
  };

  let drivePathCount = 0;
  let indexHitCount = 0;

  for (const key of ['receipt', 'product', 'location'] as OnlineDeliveryPhotoKey[]) {
    if (classifyOnlinePhotoValue(rawMap[key]) === 'drive_path') {
      drivePathCount++;
      const idxEntry = readPhotoIndexEntry(rootFolderId, rawMap[key]);
      if (idxEntry) {
        slots[key] = hydrateSlotFromIndex(key, rawMap[key], idxEntry);
        indexHitCount++;
      }
    }
  }

  if (drivePathCount > 0 && indexHitCount === drivePathCount) {
    const assembled: ResolvedOnlineDeliveryPhotos = {
      rootFolderId,
      receipt: slots.receipt,
      product: slots.product,
      location: slots.location,
      resolvedAt: new Date().toISOString(),
    };
    savePhotoCache(cacheKey, assembled);
    return assembled;
  }

  return null;
}

export function clearOnlineDeliveryPhotosCache(): void {
  photoResolutionCache.clear();
  preloadedImageUrls.clear();
  batchUnsupportedByGasUrl.clear();
  if (photoIndexMap) photoIndexMap.clear();
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.removeItem(ONLINE_PHOTO_INDEX_KEY);
    } catch {
      // ignore
    }
  }
}

function hydrateApiPhotoSlot(
  slot: OnlineDeliveryPhotoSlotResult,
  rawItem: any,
  rootFolderId: string
): OnlineDeliveryPhotoSlotResult {
  if (!rawItem || !rawItem.found) {
    const reason = String(rawItem?.reason || '');
    const fileNameHint = rawItem?.fileName || slot.rawPath.split('/').pop() || '';
    return {
      ...slot,
      status: 'not_found',
      fileName: fileNameHint,
      error:
        reason === 'folder_not_found'
          ? 'ไม่พบโฟลเดอร์ของรหัสงานนี้ใน Google Drive'
          : 'ไม่พบไฟล์รูปภาพใน Google Drive',
    };
  }
  if (rawItem.directUrl) {
    const directUrl = String(rawItem.directUrl);
    writePhotoIndexEntry(rootFolderId, slot.rawPath, { directUrl });
    return {
      ...slot,
      status: 'direct_url',
      previewUrl: getDriveImageDisplayUrl(directUrl, 480) || directUrl,
      thumbnailUrl: getDriveImageDisplayUrl(directUrl, 1200) || directUrl,
      fullUrl: getDriveImageDisplayUrl(directUrl, 1600) || directUrl,
      webViewLink: getDriveViewUrl(directUrl) || directUrl,
    };
  }
  const fileId = rawItem.fileId ? String(rawItem.fileId) : undefined;
  const fileName = rawItem.fileName ? String(rawItem.fileName) : undefined;
  const mimeType = rawItem.mimeType ? String(rawItem.mimeType) : 'image/jpeg';

  if (fileId) {
    writePhotoIndexEntry(rootFolderId, slot.rawPath, {
      fileId,
      fileName,
      mimeType,
    });
  }

  return {
    ...slot,
    status: 'found',
    fileId,
    fileName,
    mimeType,
    webViewLink: rawItem.webViewLink
      ? String(rawItem.webViewLink)
      : fileId
      ? buildDriveFileViewUrl(fileId)
      : undefined,
    previewUrl: rawItem.previewUrl
      ? String(rawItem.previewUrl)
      : fileId
      ? buildDrivePreviewUrl(fileId)
      : undefined,
    thumbnailUrl: rawItem.thumbnailUrl
      ? String(rawItem.thumbnailUrl)
      : fileId
      ? buildDriveThumbUrl(fileId)
      : undefined,
    fullUrl: rawItem.fullUrl
      ? String(rawItem.fullUrl)
      : fileId
      ? buildDriveFullUrl(fileId)
      : undefined,
    dataUrl:
      typeof rawItem.dataUrl === 'string' && rawItem.dataUrl.startsWith('data:')
        ? rawItem.dataUrl
        : undefined,
  };
}

async function callResolvePhotosApi(payload: {
  rootFolderId: string;
  paths: Record<string, string>;
  gasUrl?: string;
  spreadsheetId?: string;
  includeDataUrl?: boolean;
  forceRefresh?: boolean;
}): Promise<Record<string, any>> {
  const targetGasUrl = resolveGasUrl(payload.gasUrl);
  const wantDataUrl = payload.includeDataUrl === true;
  const wantForceRefresh = payload.forceRefresh === true;

  try {
    const res = await fetch('/api/drive/resolve-online-photos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rootFolderId: payload.rootFolderId,
        paths: payload.paths,
        gasUrl: targetGasUrl,
        spreadsheetId: payload.spreadsheetId,
        includeDataUrl: wantDataUrl,
        forceRefresh: wantForceRefresh,
      }),
    });
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const json = (await res.json().catch(() => null)) as Record<string, any> | null;
      if (json && typeof json === 'object' && ('success' in json || 'error' in json)) {
        return json;
      }
    }
  } catch {
    // Fall back directly to Google Apps Script below
  }

  const gasRes = await fetch(targetGasUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      action: 'resolveDrivePhotosByPath',
      spreadsheetId: payload.spreadsheetId || '',
      rootFolderId: payload.rootFolderId,
      paths: payload.paths,
      includeDataUrl: wantDataUrl,
      forceRefresh: wantForceRefresh,
    }),
  });
  const text = await gasRes.text();
  if (text.includes('<!DOCTYPE html>') || text.includes('<html')) {
    return {
      success: false,
      error:
        'Google Apps Script ส่งคืนหน้าเว็บล็อกอิน กรุณาตรวจสอบสิทธิ์ Anyone และอนุญาตสิทธิ์ Google Drive แล้ว Deploy ใหม่',
    };
  }
  try {
    const json = JSON.parse(text) as Record<string, any>;
    if (json?.error) {
      const errStr = String(json.error);
      if (errStr === 'Invalid action' || errStr.includes('Invalid action')) {
        return {
          success: false,
          needsGasUpdate: true,
          error:
            'Google Apps Script เวอร์ชันเดิมยังไม่รองรับการดึงรูปจากโฟลเดอร์ Delivered_Picture — กรุณาคัดลอกโค้ด Apps Script (v6) ไปวางและกด Deploy เวอร์ชันใหม่',
        };
      }
      return { success: false, error: errStr };
    }
    return { success: true, ...json };
  } catch {
    return {
      success: false,
      error: `การตอบกลับจาก Google Apps Script ไม่ถูกต้อง (${gasRes.status})`,
    };
  }
}

async function callBatchResolvePhotosApi(payload: {
  rootFolderId: string;
  items: Array<{ id: string; paths: Record<string, string> }>;
  gasUrl?: string;
  spreadsheetId?: string;
  forceRefresh?: boolean;
}): Promise<Record<string, any>> {
  const targetGasUrl = resolveGasUrl(payload.gasUrl);
  const wantForceRefresh = payload.forceRefresh === true;

  try {
    const res = await fetch('/api/drive/batch-resolve-online-photos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rootFolderId: payload.rootFolderId,
        items: payload.items,
        gasUrl: targetGasUrl,
        spreadsheetId: payload.spreadsheetId,
        forceRefresh: wantForceRefresh,
      }),
    });
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const json = (await res.json().catch(() => null)) as Record<string, any> | null;
      if (json && typeof json === 'object' && ('success' in json || 'batchUnsupported' in json)) {
        return json;
      }
    }
  } catch {
    // Fall back directly to Google Apps Script below
  }

  try {
    const gasRes = await fetch(targetGasUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'batchResolveDrivePhotos',
        spreadsheetId: payload.spreadsheetId || '',
        rootFolderId: payload.rootFolderId,
        items: payload.items,
        includeDataUrl: false,
        forceRefresh: wantForceRefresh,
      }),
    });
    const text = await gasRes.text();
    if (text.includes('<!DOCTYPE html>') || text.includes('<html')) {
      return { success: false, error: 'GAS login page returned' };
    }
    const json = JSON.parse(text) as Record<string, any>;
    if (json?.error) {
      const errStr = String(json.error);
      if (errStr === 'Invalid action' || errStr.includes('Invalid action')) {
        return { success: false, batchUnsupported: true };
      }
      return { success: false, error: errStr };
    }
    return { success: true, ...json };
  } catch {
    return { success: false, error: 'Batch resolve failed' };
  }
}

export async function resolveOnlineDeliveryPhotos(
  record: Pick<OnlineDeliveryRecord, 'photoReceipt' | 'photoProduct' | 'photoLocation'>,
  options?: {
    rootFolderId?: string;
    gasUrl?: string;
    spreadsheetId?: string;
    forceRefresh?: boolean;
  }
): Promise<ResolvedOnlineDeliveryPhotos> {
  const rootFolderId = extractDriveFolderId(options?.rootFolderId) || DEFAULT_ONLINE_PHOTO_FOLDER_ID;
  const rawMap: Record<OnlineDeliveryPhotoKey, string> = {
    receipt: String(record.photoReceipt || '').trim(),
    product: String(record.photoProduct || '').trim(),
    location: String(record.photoLocation || '').trim(),
  };

  const cacheKey = buildPhotoCacheKey(rootFolderId, rawMap);

  if (options?.forceRefresh) {
    photoResolutionCache.delete(cacheKey);
    evictPhotoIndexEntry(rootFolderId, rawMap.receipt);
    evictPhotoIndexEntry(rootFolderId, rawMap.product);
    evictPhotoIndexEntry(rootFolderId, rawMap.location);
  } else {
    const cached = getCachedOnlineDeliveryPhotos(record, rootFolderId);
    if (cached && !cached.needsGasUpdate && !cached.error) {
      preloadResolvedPhotoPreviews(cached);
      return cached;
    }
  }

  const initialSlots: Record<OnlineDeliveryPhotoKey, OnlineDeliveryPhotoSlotResult> = {
    receipt: buildInitialSlot('receipt', rawMap.receipt),
    product: buildInitialSlot('product', rawMap.product),
    location: buildInitialSlot('location', rawMap.location),
  };

  const pathsToResolve: Record<string, string> = {};
  for (const key of ['receipt', 'product', 'location'] as OnlineDeliveryPhotoKey[]) {
    if (classifyOnlinePhotoValue(rawMap[key]) === 'drive_path') {
      if (!options?.forceRefresh) {
        const idxEntry = readPhotoIndexEntry(rootFolderId, rawMap[key]);
        if (idxEntry) {
          initialSlots[key] = hydrateSlotFromIndex(key, rawMap[key], idxEntry);
          continue;
        }
      }
      pathsToResolve[key] = rawMap[key];
    }
  }

  // All slots resolved locally (empty / direct URL / upload error / index hits)
  if (Object.keys(pathsToResolve).length === 0) {
    const immediate: ResolvedOnlineDeliveryPhotos = {
      rootFolderId,
      receipt: initialSlots.receipt,
      product: initialSlots.product,
      location: initialSlots.location,
      resolvedAt: new Date().toISOString(),
    };
    savePhotoCache(cacheKey, immediate);
    preloadResolvedPhotoPreviews(immediate);
    return immediate;
  }

  if (!options?.forceRefresh) {
    const inFlight = photoResolutionInFlight.get(cacheKey);
    if (inFlight) return inFlight;
  }

  const task = (async (): Promise<ResolvedOnlineDeliveryPhotos> => {
    try {
      const apiRes = await callResolvePhotosApi({
        rootFolderId,
        paths: pathsToResolve,
        gasUrl: options?.gasUrl,
        spreadsheetId: options?.spreadsheetId,
        includeDataUrl: false, // Light-first: return fileId + Drive CDN URLs (<1 KB JSON)
        forceRefresh: Boolean(options?.forceRefresh),
      });

      if (!apiRes?.success) {
        const errMsg = String(apiRes?.error || 'ไม่สามารถโหลดรูปภาพจาก Google Drive ได้');
        const needsGasUpdate = Boolean(apiRes?.needsGasUpdate);
        const mapErr = (slot: OnlineDeliveryPhotoSlotResult): OnlineDeliveryPhotoSlotResult =>
          slot.key in pathsToResolve ? { ...slot, status: 'error', error: errMsg } : slot;

        return {
          rootFolderId,
          receipt: mapErr(initialSlots.receipt),
          product: mapErr(initialSlots.product),
          location: mapErr(initialSlots.location),
          needsGasUpdate,
          error: errMsg,
          resolvedAt: new Date().toISOString(),
        };
      }

      const resolvedPhotos = (apiRes.photos || {}) as Record<string, any>;
      const resolvedRootId = String(apiRes.rootFolderId || rootFolderId);

      const finalizeSlot = (
        slot: OnlineDeliveryPhotoSlotResult
      ): OnlineDeliveryPhotoSlotResult => {
        if (!(slot.key in pathsToResolve)) return slot;
        return hydrateApiPhotoSlot(slot, resolvedPhotos[slot.key], resolvedRootId);
      };

      const result: ResolvedOnlineDeliveryPhotos = {
        rootFolderId: resolvedRootId,
        receipt: finalizeSlot(initialSlots.receipt),
        product: finalizeSlot(initialSlots.product),
        location: finalizeSlot(initialSlots.location),
        resolvedAt: new Date().toISOString(),
      };
      savePhotoCache(cacheKey, result);
      preloadResolvedPhotoPreviews(result);
      return result;
    } finally {
      photoResolutionInFlight.delete(cacheKey);
    }
  })();

  photoResolutionInFlight.set(cacheKey, task);
  return task;
}

/**
 * Single-slot Base64 fallback: invoked ONLY when a Google Drive CDN thumbnail
 * fails to load in the browser (e.g. private Drive file permissions).
 * Keeps Base64 strictly in RAM (never writes large strings to localStorage).
 */
export async function resolveSinglePhotoSlotFallback(
  record: Pick<OnlineDeliveryRecord, 'photoReceipt' | 'photoProduct' | 'photoLocation'>,
  slotKey: OnlineDeliveryPhotoKey,
  options?: {
    rootFolderId?: string;
    gasUrl?: string;
    spreadsheetId?: string;
  }
): Promise<OnlineDeliveryPhotoSlotResult | null> {
  const rootFolderId = extractDriveFolderId(options?.rootFolderId) || DEFAULT_ONLINE_PHOTO_FOLDER_ID;
  const rawMap: Record<OnlineDeliveryPhotoKey, string> = {
    receipt: String(record.photoReceipt || '').trim(),
    product: String(record.photoProduct || '').trim(),
    location: String(record.photoLocation || '').trim(),
  };
  const rawPath = rawMap[slotKey];
  if (classifyOnlinePhotoValue(rawPath) !== 'drive_path') return null;

  try {
    const apiRes = await callResolvePhotosApi({
      rootFolderId,
      paths: { [slotKey]: rawPath },
      gasUrl: options?.gasUrl,
      spreadsheetId: options?.spreadsheetId,
      includeDataUrl: true,
      forceRefresh: false,
    });
    if (!apiRes?.success) return null;
    const item = (apiRes.photos || {})[slotKey];
    if (!item?.found) return null;

    const updatedSlot = hydrateApiPhotoSlot(
      buildInitialSlot(slotKey, rawPath),
      item,
      String(apiRes.rootFolderId || rootFolderId)
    );

    const cacheKey = buildPhotoCacheKey(rootFolderId, rawMap);
    const existing = photoResolutionCache.get(cacheKey);
    if (existing) {
      savePhotoCache(cacheKey, {
        ...existing,
        [slotKey]: {
          ...existing[slotKey],
          ...updatedSlot,
        },
      });
    }
    return updatedSlot;
  } catch {
    return null;
  }
}

/**
 * Quietly resolves a single record's photo fileIds and preloads its w480 thumbnails.
 * Used on desktop row hover and next-2/prev-1 modal queue prefetching.
 */
export async function prefetchOnlineDeliveryPhotos(
  record: Pick<OnlineDeliveryRecord, 'photoReceipt' | 'photoProduct' | 'photoLocation'>,
  options?: {
    rootFolderId?: string;
    gasUrl?: string;
    spreadsheetId?: string;
  }
): Promise<void> {
  const hasDrivePath =
    classifyOnlinePhotoValue(record.photoReceipt) === 'drive_path' ||
    classifyOnlinePhotoValue(record.photoProduct) === 'drive_path' ||
    classifyOnlinePhotoValue(record.photoLocation) === 'drive_path';
  if (!hasDrivePath) return;

  try {
    const resolved = await resolveOnlineDeliveryPhotos(record, {
      rootFolderId: options?.rootFolderId,
      gasUrl: options?.gasUrl,
      spreadsheetId: options?.spreadsheetId,
      forceRefresh: false,
    });
    preloadResolvedPhotoPreviews(resolved);
  } catch {
    // Silent background prefetch
  }
}

/**
 * Quietly resolves fileIds for up to 12 visible records in a single batch call,
 * saving results into localStorage + RAM cache and preloading w480 thumbnails
 * for the top 3 items. Automatically degrades cleanly if deployed GAS is still on v5.
 */
export async function prefetchOnlineDeliveryPhotosBatch(
  records: Array<
    Pick<OnlineDeliveryRecord, 'uid' | 'photoReceipt' | 'photoProduct' | 'photoLocation'>
  >,
  options?: {
    rootFolderId?: string;
    gasUrl?: string;
    spreadsheetId?: string;
    preloadTopCount?: number;
  }
): Promise<void> {
  if (!records || records.length === 0) return;

  const rootFolderId = extractDriveFolderId(options?.rootFolderId) || DEFAULT_ONLINE_PHOTO_FOLDER_ID;
  const targetGasUrl = resolveGasUrl(options?.gasUrl);
  const preloadTopCount = options?.preloadTopCount ?? 3;

  const candidates: Array<{
    record: Pick<OnlineDeliveryRecord, 'uid' | 'photoReceipt' | 'photoProduct' | 'photoLocation'>;
    rawMap: Record<OnlineDeliveryPhotoKey, string>;
    missingPaths: Record<string, string>;
    cacheKey: string;
  }> = [];

  for (const rec of records) {
    if (candidates.length >= 12) break;
    const rawMap: Record<OnlineDeliveryPhotoKey, string> = {
      receipt: String(rec.photoReceipt || '').trim(),
      product: String(rec.photoProduct || '').trim(),
      location: String(rec.photoLocation || '').trim(),
    };
    const cacheKey = buildPhotoCacheKey(rootFolderId, rawMap);

    // If already cached locally, just warm top preview images and skip network
    const alreadyCached = getCachedOnlineDeliveryPhotos(rec, rootFolderId);
    if (alreadyCached) {
      if (candidates.length < preloadTopCount) {
        preloadResolvedPhotoPreviews(alreadyCached);
      }
      continue;
    }

    if (batchPrefetchInFlightIds.has(cacheKey) || photoResolutionInFlight.has(cacheKey)) {
      continue;
    }

    const missingPaths: Record<string, string> = {};
    for (const key of ['receipt', 'product', 'location'] as OnlineDeliveryPhotoKey[]) {
      if (classifyOnlinePhotoValue(rawMap[key]) === 'drive_path') {
        if (!readPhotoIndexEntry(rootFolderId, rawMap[key])) {
          missingPaths[key] = rawMap[key];
        }
      }
    }

    if (Object.keys(missingPaths).length > 0) {
      candidates.push({ record: rec, rawMap, missingPaths, cacheKey });
    }
  }

  if (candidates.length === 0) return;

  // Graceful v5 compatibility: if batch action isn't deployed yet on GAS, warm top 2 sequentially
  if (batchUnsupportedByGasUrl.get(targetGasUrl)) {
    for (const c of candidates.slice(0, 2)) {
      await prefetchOnlineDeliveryPhotos(c.record, {
        rootFolderId,
        gasUrl: targetGasUrl,
        spreadsheetId: options?.spreadsheetId,
      });
    }
    return;
  }

  candidates.forEach((c) => batchPrefetchInFlightIds.add(c.cacheKey));
  try {
    const apiRes = await callBatchResolvePhotosApi({
      rootFolderId,
      items: candidates.map((c) => ({
        id: c.record.uid,
        paths: c.missingPaths,
      })),
      gasUrl: targetGasUrl,
      spreadsheetId: options?.spreadsheetId,
      forceRefresh: false,
    });

    const resultsMap = (apiRes?.results || {}) as Record<string, Record<string, any>>;
    const resolvedRootId = String(apiRes?.rootFolderId || rootFolderId);

    // Hydrate any partial or full results returned (even if server cache answered some while GAS was v5)
    let preloadedCount = 0;
    for (const c of candidates) {
      const slotResults = resultsMap[c.record.uid];
      if (!slotResults || typeof slotResults !== 'object') continue;

      const slots: Record<OnlineDeliveryPhotoKey, OnlineDeliveryPhotoSlotResult> = {
        receipt: buildInitialSlot('receipt', c.rawMap.receipt),
        product: buildInitialSlot('product', c.rawMap.product),
        location: buildInitialSlot('location', c.rawMap.location),
      };

      let allDriveResolved = true;
      for (const key of ['receipt', 'product', 'location'] as OnlineDeliveryPhotoKey[]) {
        if (classifyOnlinePhotoValue(c.rawMap[key]) !== 'drive_path') continue;
        if (key in slotResults) {
          slots[key] = hydrateApiPhotoSlot(slots[key], slotResults[key], resolvedRootId);
        } else {
          const idxEntry = readPhotoIndexEntry(resolvedRootId, c.rawMap[key]);
          if (idxEntry) {
            slots[key] = hydrateSlotFromIndex(key, c.rawMap[key], idxEntry);
          } else {
            allDriveResolved = false;
          }
        }
      }

      if (allDriveResolved) {
        const resolvedObj: ResolvedOnlineDeliveryPhotos = {
          rootFolderId: resolvedRootId,
          receipt: slots.receipt,
          product: slots.product,
          location: slots.location,
          resolvedAt: new Date().toISOString(),
        };
        savePhotoCache(c.cacheKey, resolvedObj);
        if (preloadedCount < preloadTopCount) {
          preloadResolvedPhotoPreviews(resolvedObj);
          preloadedCount++;
        }
      }
    }

    if (apiRes?.batchUnsupported) {
      batchUnsupportedByGasUrl.set(targetGasUrl, true);
      // Warm top 2 uncached items gently using standard light resolver (works on GAS v5)
      for (const c of candidates.slice(0, 2)) {
        if (!getCachedOnlineDeliveryPhotos(c.record, rootFolderId)) {
          await prefetchOnlineDeliveryPhotos(c.record, {
            rootFolderId,
            gasUrl: targetGasUrl,
            spreadsheetId: options?.spreadsheetId,
          });
        }
      }
    }
  } catch {
    // Silent background prefetch
  } finally {
    candidates.forEach((c) => batchPrefetchInFlightIds.delete(c.cacheKey));
  }
}


// ============================================================
// Update Checked Status in Completed_Jobs (Single-Cell Safe Write)
// ============================================================

export const ONLINE_CHECKED_DONE = 'เช็คแล้ว';

export interface UpdateCheckedStatusResult {
  success: boolean;
  checkedStatus?: string;
  updatedRowIndex?: number;
  needsGasUpdate?: boolean;
  error?: string;
}

export async function updateOnlineDeliveryCheckedStatus(
  record: Pick<OnlineDeliveryRecord, 'uid' | 'sheetTab' | 'rowNumber' | 'jobId'>,
  newCheckedValue: string = ONLINE_CHECKED_DONE,
  options?: {
    spreadsheetId?: string;
    gasUrl?: string;
  }
): Promise<UpdateCheckedStatusResult> {
  if (record.sheetTab !== 'Completed_Jobs') {
    return {
      success: false,
      error: 'สามารถอัปเดตคอลัมน์ Checked ได้เฉพาะรายการในแท็บ Completed_Jobs เท่านั้น',
    };
  }

  const spreadsheetId =
    extractGoogleSheetId(options?.spreadsheetId) || DEFAULT_ONLINE_SPREADSHEET_ID;
  const targetGasUrl = resolveGasUrl(options?.gasUrl);

  try {
    const res = await fetch(targetGasUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'updateCell',
        spreadsheetId,
        sheet: 'Completed_Jobs',
        rowIndex: record.rowNumber,
        matchColumnName: 'Job ID',
        matchValue: record.jobId,
        columnName: 'Checked',
        value: newCheckedValue,
      }),
    });

    const text = await res.text();
    if (text.includes('<!DOCTYPE html>') || text.includes('<html')) {
      return {
        success: false,
        error:
          'Google Apps Script ส่งคืนหน้าเว็บล็อกอิน กรุณาตรวจสอบสิทธิ์ Anyone และแชร์สิทธิ์แก้ไขไฟล์ Google Sheet ให้บัญชีเจ้าของ Apps Script',
      };
    }

    let json: Record<string, any>;
    try {
      json = JSON.parse(text);
    } catch {
      return {
        success: false,
        error: `การตอบกลับจาก Google Sheets ไม่ถูกต้อง (${res.status})`,
      };
    }

    if (json?.error) {
      const errMsg = String(json.error);
      if (errMsg === 'Invalid action' || errMsg.includes('Invalid action')) {
        return {
          success: false,
          needsGasUpdate: true,
          error:
            'Google Apps Script เวอร์ชันเดิมยังไม่รองรับการอัปเดตคอลัมน์ Checked แบบปลอดภัย — กรุณาคัดลอกโค้ด Apps Script (v6) ไปวางและกด Deploy เวอร์ชันใหม่',
        };
      }
      if (
        errMsg.toLowerCase().includes('permission') ||
        errMsg.toLowerCase().includes('access') ||
        errMsg.toLowerCase().includes('protected')
      ) {
        return {
          success: false,
          error: `ไม่มีสิทธิ์แก้ไขไฟล์ Google Sheet กรุณาแชร์ไฟล์ให้บัญชีเจ้าของ Apps Script เป็น "ผู้แก้ไข (Editor)" (${errMsg})`,
        };
      }
      return { success: false, error: errMsg };
    }

    if (!json?.success) {
      return {
        success: false,
        error: 'ไม่สามารถบันทึกสถานะการตรวจสอบลง Google Sheet ได้',
      };
    }

    const updatedRowIndex = Number(json.rowIndex) || record.rowNumber;

    // Keep local memory & localStorage cache immediately synchronized
    const cached = getOnlineDeliveryCache(spreadsheetId);
    if (cached) {
      const updatedRecords = cached.records.map((item) =>
        item.uid === record.uid
          ? { ...item, checkedStatus: newCheckedValue, rowNumber: updatedRowIndex }
          : item
      );
      saveOnlineDeliveryCache({
        ...cached,
        records: updatedRecords,
      });
    }

    return {
      success: true,
      checkedStatus: newCheckedValue,
      updatedRowIndex,
    };
  } catch (err: any) {
    const rawMsg = String(err?.message || '');
    const isNetworkOrDeadGas =
      rawMsg === 'Failed to fetch' || rawMsg.toLowerCase().includes('network');
    return {
      success: false,
      needsGasUpdate: isNetworkOrDeadGas,
      error: isNetworkOrDeadGas
        ? 'ไม่สามารถบันทึกสถานะลง Google Sheet ได้ เนื่องจาก Google Apps Script URL เดิมถูกลบหรือไม่ตอบสนอง — กรุณา Deploy Apps Script ใหม่บนไฟล์ Google Sheet ที่ใช้งานอยู่แล้วอัปเดต URL ในหน้าตั้งค่าระบบ'
        : rawMsg || 'เกิดข้อผิดพลาดในการเชื่อมต่อ Google Sheets',
    };
  }
}

// ============================================================
// Sync Completed Driver POD -> Completed_Jobs Tab (Dynamic Header Mapping)
// ============================================================

export interface SyncCompletedJobsResult {
  success: boolean;
  action?: 'appended' | 'updated';
  rowIndex?: number;
  error?: string;
}

const DEFAULT_COMPLETED_JOBS_HEADERS = [
  'Job ID',
  'Job Type',
  'Customer Name',
  'Customer Phone',
  'Delivery Address',
  'District',
  'Customer Note',
  'SKU',
  'Quantity 350 ml',
  'Quantity 600 ml',
  'Quantity 1500 ml',
  'Purchase Date',
  'Driver',
  'Status',
  'Driver Note',
  'Delivered Date',
  'Delivered Time',
  'Delivery Location',
  'Photo Receipt',
  'Photo Product',
  'Photo Location',
  'Checked',
];

function formatSheetsSafeText(val: string): string {
  const s = String(val || '').replace(/^'+/, '').trim();
  if (!s) return '';
  // Preserve leading zeros (phones) and long numeric IDs (Shopee/Lazada/TikTok order IDs)
  if (/^0\d+$/.test(s) || /^\d{11,}$/.test(s)) {
    return `'${s}`;
  }
  return s;
}

interface CompletedJobsSessionCacheEntry {
  fetchedAt: number;
  headerRow: any[];
  rowCount: number;
  byOrderKey: Map<string, { rowIndex: number; rowValues: any[] }>;
}

const completedJobsSessionCache = new Map<string, CompletedJobsSessionCacheEntry>();
const COMPLETED_JOBS_CACHE_TTL_MS = 10 * 60 * 1000;

export async function syncDriverPodToCompletedJobsSheet(
  pod: OnlineDeliveryPodRecord,
  options?: {
    spreadsheetId?: string;
    gasUrl?: string;
  }
): Promise<SyncCompletedJobsResult> {
  const spreadsheetId =
    extractGoogleSheetId(options?.spreadsheetId) || DEFAULT_ONLINE_SPREADSHEET_ID;
  const targetGasUrl = resolveGasUrl(options?.gasUrl);

  try {
    // 1. Reuse 10-min session index of Completed_Jobs headers & existing Job IDs to avoid downloading thousands of rows on every stop
    const nowMs = Date.now();
    let cacheEntry = completedJobsSessionCache.get(spreadsheetId);
    if (!cacheEntry || nowMs - cacheEntry.fetchedAt > COMPLETED_JOBS_CACHE_TTL_MS) {
      const tabRes = await fetchSingleOnlineTab(spreadsheetId, 'Completed_Jobs', targetGasUrl);
      const values = tabRes.notFound ? [] : tabRes.values;
      const headerRow =
        values.length > 0 && Array.isArray(values[0]) && values[0].length > 0
          ? values[0]
          : DEFAULT_COMPLETED_JOBS_HEADERS;
      const tempNormHeaders = headerRow.map(normalizeHeaderKey);
      const tempColJobId = findColumnIndex(tempNormHeaders, [
        'job id',
        'jobid',
        'order id',
        'เลขออเดอร์',
      ]);
      const byOrderKey = new Map<string, { rowIndex: number; rowValues: any[] }>();
      if (tempColJobId >= 0) {
        for (let i = 1; i < values.length; i++) {
          const row = values[i];
          if (!Array.isArray(row)) continue;
          const cellJobId = String(row[tempColJobId] ?? '')
            .replace(/^'+/, '')
            .trim()
            .toUpperCase();
          if (cellJobId && !byOrderKey.has(cellJobId)) {
            byOrderKey.set(cellJobId, { rowIndex: i + 1, rowValues: [...row] });
          }
        }
      }
      cacheEntry = {
        fetchedAt: nowMs,
        headerRow,
        rowCount: Math.max(values.length, 1),
        byOrderKey,
      };
      completedJobsSessionCache.set(spreadsheetId, cacheEntry);
    }

    const headerRow = cacheEntry.headerRow;
    const normalizedHeaders = headerRow.map(normalizeHeaderKey);

    const colJobId = findColumnIndex(normalizedHeaders, ['job id', 'jobid', 'order id', 'เลขออเดอร์']);
    const colJobType = findColumnIndex(normalizedHeaders, ['job type', 'channel', 'platform', 'ช่องทาง']);
    const colCustomerName = findColumnIndex(normalizedHeaders, ['customer name', 'customer', 'ชื่อลูกค้า']);
    const colCustomerPhone = findColumnIndex(normalizedHeaders, ['customer phone', 'phone', 'เบอร์โทร']);
    const colAddress = findColumnIndex(normalizedHeaders, ['delivery address', 'address', 'ที่อยู่']);
    const colDistrict = findColumnIndex(normalizedHeaders, ['district', 'เขต', 'อำเภอ']);
    const colCustomerNote = findColumnIndex(normalizedHeaders, ['customer note', 'หมายเหตุลูกค้า']);
    const colSku = findColumnIndex(normalizedHeaders, ['sku', 'รหัสสินค้า']);
    const colQty350 = findColumnIndex(normalizedHeaders, ['quantity 350 ml', 'qty 350 ml', '350 ml', '350ml']);
    const colQty600 = findColumnIndex(normalizedHeaders, ['quantity 600 ml', 'qty 600 ml', '600 ml', '600ml']);
    const colQty1500 = findColumnIndex(normalizedHeaders, ['quantity 1500 ml', 'qty 1500 ml', '1500 ml', '1500ml']);
    const colPurchaseDate = findColumnIndex(normalizedHeaders, ['purchase date', 'order date', 'วันที่สั่งซื้อ']);
    const colDriver = findColumnIndex(normalizedHeaders, ['driver', 'คนขับ', 'ทะเบียนรถ']);
    const colStatus = findColumnIndex(normalizedHeaders, ['status', 'สถานะ']);
    const colDriverNote = findColumnIndex(normalizedHeaders, ['driver note', 'หมายเหตุคนขับ']);
    const colDeliveredDate = findColumnIndex(normalizedHeaders, ['delivered date', 'วันที่จัดส่ง']);
    const colDeliveredTime = findColumnIndex(normalizedHeaders, ['delivered time', 'เวลาจัดส่ง']);
    const colDeliveryLocation = findColumnIndex(normalizedHeaders, ['delivery location', 'location', 'พิกัด']);
    const colPhotoReceipt = findColumnIndex(normalizedHeaders, ['photo receipt', 'ใบเสร็จ']);
    const colPhotoProduct = findColumnIndex(normalizedHeaders, ['photo product', 'รูปสินค้า']);
    const colPhotoLocation = findColumnIndex(normalizedHeaders, ['photo location', 'รูปสถานที่']);
    const colChecked = findColumnIndex(normalizedHeaders, ['checked', 'ตรวจสอบ']);

    // Check if this Job ID already exists in Completed_Jobs (update in-place to avoid duplicate rows)
    const targetOrderKey = String(pod.orderNumber || '').replace(/^'+/, '').trim().toUpperCase();
    const existingHit = targetOrderKey ? cacheEntry.byOrderKey.get(targetOrderKey) : undefined;
    const existingRowIndex = existingHit ? existingHit.rowIndex : -1;
    const existingRowValues = existingHit ? existingHit.rowValues : [];

    const rowData: any[] = new Array(headerRow.length).fill('');
    if (existingRowValues.length > 0) {
      for (let c = 0; c < headerRow.length; c++) {
        rowData[c] = existingRowValues[c] ?? '';
      }
    }

    const setCol = (idx: number, val: any) => {
      if (idx >= 0 && idx < rowData.length) {
        rowData[idx] = val;
      }
    };

    setCol(colJobId, formatSheetsSafeText(pod.orderNumber));
    setCol(colJobType, pod.platform || 'ออนไลน์');
    setCol(colCustomerName, pod.recipientName || '');
    setCol(colCustomerPhone, formatSheetsSafeText(pod.phone));
    setCol(colAddress, pod.address || '');
    setCol(colDistrict, pod.district || pod.postalCode || '');
    setCol(colCustomerNote, pod.customerNote || '');
    setCol(colSku, pod.skuSummary || '');
    setCol(colQty350, Number(pod.qty350ml) || 0);
    setCol(colQty600, Number(pod.qty600ml) || 0);
    setCol(colQty1500, Number(pod.qty1500ml) || 0);
    setCol(colPurchaseDate, pod.planDate ? `'${pod.planDate}` : '');
    setCol(colDriver, pod.vehiclePlate || pod.driverName || '');
    setCol(colStatus, pod.statusLabel || 'จัดส่งสำเร็จ');
    setCol(colDriverNote, pod.driverNote || '');
    setCol(colDeliveredDate, pod.deliveredDateDisplay ? `'${pod.deliveredDateDisplay}` : '');
    setCol(colDeliveredTime, pod.deliveredTimeDisplay ? `'${pod.deliveredTimeDisplay}` : '');
    setCol(colDeliveryLocation, pod.locationText || '');
    setCol(colPhotoReceipt, pod.photoReceiptUrl || '');
    setCol(colPhotoProduct, pod.photoProductUrl || '');
    setCol(colPhotoLocation, pod.photoLocationUrl || '');
    if (colChecked >= 0 && existingRowIndex === -1) {
      rowData[colChecked] = '';
    }

    const payload: Record<string, any> =
      existingRowIndex >= 2
        ? {
            action: 'updateRow',
            spreadsheetId,
            sheet: 'Completed_Jobs',
            rowIndex: existingRowIndex,
            rowData,
          }
        : {
            action: 'appendRow',
            spreadsheetId,
            sheet: 'Completed_Jobs',
            rowData,
          };

    const res = await fetch(targetGasUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
    });

    const text = await res.text();
    if (text.includes('<!DOCTYPE html>') || text.includes('<html')) {
      return {
        success: false,
        error: 'ไม่สามารถเชื่อมต่อ Google Apps Script เพื่อบันทึกลงชีท Completed_Jobs ได้',
      };
    }

    let json: Record<string, any> = {};
    try {
      json = JSON.parse(text);
    } catch {
      return {
        success: false,
        error: `การตอบกลับจาก Completed_Jobs ไม่ถูกต้อง (${res.status})`,
      };
    }

    if (json?.error) {
      return { success: false, error: String(json.error) };
    }

    const finalRowIndex = existingRowIndex >= 2 ? existingRowIndex : cacheEntry.rowCount + 1;
    if (existingRowIndex === -1) {
      cacheEntry.rowCount = finalRowIndex;
    }
    if (targetOrderKey) {
      cacheEntry.byOrderKey.set(targetOrderKey, { rowIndex: finalRowIndex, rowValues: [...rowData] });
    }

    // Invalidate OnlineDelivery cache so "ข้อมูลการจัดส่ง" immediately reflects the new record
    memoryCache.delete(spreadsheetId);
    try {
      localStorage.removeItem(ONLINE_DELIVERY_CACHE_KEY);
    } catch {
      // ignore storage errors
    }

    return {
      success: true,
      action: existingRowIndex >= 2 ? 'updated' : 'appended',
      rowIndex: finalRowIndex,
    };
  } catch (err: any) {
    const rawMsg = String(err?.message || '');
    const isNetworkOrDeadGas =
      rawMsg === 'Failed to fetch' || rawMsg.toLowerCase().includes('network');
    return {
      success: false,
      error: isNetworkOrDeadGas
        ? 'Google Apps Script URL เดิมไม่ตอบสนอง (404) — กรุณาอัปเดต GAS URL ใหม่ในหน้าตั้งค่าระบบเพื่อให้ซิงก์เข้า Completed_Jobs ได้'
        : rawMsg || 'เกิดข้อผิดพลาดขณะซิงก์ข้อมูลเข้า Completed_Jobs',
    };
  }
}



