import {
  OnlineDeliveryDataset,
  OnlineDeliveryPhotoKey,
  OnlineDeliveryPhotoSlotResult,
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

const ONLINE_DELIVERY_CACHE_KEY = 'iora_online_delivery_cache_v3';
const LEGACY_ONLINE_DELIVERY_CACHE_KEYS = [
  'iora_online_delivery_cache_v1',
  'iora_online_delivery_cache_v2',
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

function excelSerialToDate(serial: number): Date | null {
  if (!Number.isFinite(serial) || serial < 20000 || serial > 90000) return null;
  const utcMs = Math.round((serial - 25569) * 86400 * 1000);
  const d = new Date(utcMs);
  return Number.isNaN(d.getTime()) ? null : d;
}

function formatBangkokDate(date: Date, includeTime: boolean): string {
  try {
    const parts = new Intl.DateTimeFormat('th-TH', {
      timeZone: 'Asia/Bangkok',
      day: '2-digit',
      month: '2-digit',
      year: '2-digit',
      ...(includeTime ? { hour: '2-digit', minute: '2-digit', hour12: false } : {}),
    }).formatToParts(date);
    const pick = (t: string) => parts.find((p) => p.type === t)?.value || '';
    const d = pick('day');
    const m = pick('month');
    const y = pick('year');
    if (!includeTime) {
      return `${d}/${m}/${y}`;
    }
    const h = pick('hour');
    const min = pick('minute');
    if (h === '00' && min === '00') {
      return `${d}/${m}/${y}`;
    }
    return `${d}/${m}/${y} ${h}:${min}`;
  } catch {
    return date.toISOString().slice(0, includeTime ? 16 : 10).replace('T', ' ');
  }
}

function formatDateTimeValue(raw: unknown, dateOnly = false): string {
  if (raw === null || raw === undefined || raw === '') return '';

  // Excel serial number (e.g. 46353.52)
  if (typeof raw === 'number') {
    if (raw > 0 && raw < 1) {
      const totalMins = Math.round(raw * 24 * 60);
      const hh = String(Math.floor(totalMins / 60) % 24).padStart(2, '0');
      const mm = String(totalMins % 60).padStart(2, '0');
      return `${hh}:${mm} น.`;
    }
    const d = excelSerialToDate(raw);
    if (d) {
      return formatBangkokDate(d, !dateOnly);
    }
    return String(raw);
  }

  const str = String(raw).trim();
  if (!str) return '';

  // Pure numeric string representing Excel serial
  if (/^\d{5}(\.\d+)?$/.test(str)) {
    const d = excelSerialToDate(Number(str));
    if (d) return formatBangkokDate(d, !dateOnly);
  }

  // Time-only ISO from Sheets epoch 1899-12-30T09:41:30.000Z
  if (str.startsWith('1899-12-30T') || str.startsWith('1899-12-31T')) {
    const d = new Date(str);
    if (!Number.isNaN(d.getTime())) {
      const hh = String(d.getUTCHours()).padStart(2, '0');
      const mm = String(d.getUTCMinutes()).padStart(2, '0');
      return `${hh}:${mm} น.`;
    }
  }

  // ISO string (including Thai Buddhist year e.g. 2569-11-29T17:00:00.000Z)
  const isoMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/);
  if (isoMatch) {
    let year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    if (year > 2400) {
      year -= 543;
    }
    const normalizedIso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}${str.slice(10)}`;
    const parsed = new Date(normalizedIso);
    if (!Number.isNaN(parsed.getTime())) {
      return formatBangkokDate(parsed, !dateOnly);
    }
    return `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${String(year + 543).slice(-2)}`;
  }

  return str;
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

export function clearOnlineDeliveryCache(spreadsheetId?: string): void {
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

async function fetchSingleOnlineTab(
  spreadsheetId: string,
  tabName: string,
  gasUrlOverride?: string
): Promise<{ tabName: string; values: any[][]; notFound?: boolean }> {
  const targetGasUrl = resolveGasUrl(gasUrlOverride);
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
  if (text.includes('<!DOCTYPE html>') || text.includes('<html')) {
    throw new Error(
      'Google Apps Script ส่งคืนหน้าเว็บล็อกอิน กรุณาตรวจสอบว่าตั้งค่าสิทธิ์ Anyone (ทุกคน) และแชร์ไฟล์ Google Sheet งานออนไลน์ให้บัญชีเจ้าของ Apps Script แล้ว'
    );
  }

  let json: Record<string, any>;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`การตอบกลับจาก Google Sheets ไม่ถูกต้อง (${res.status})`);
  }

  if (json?.error) {
    const errMsg = String(json.error);
    if (errMsg.toLowerCase().includes('sheet not found')) {
      return { tabName, values: [], notFound: true };
    }
    if (errMsg.toLowerCase().includes('permission') || errMsg.toLowerCase().includes('access')) {
      throw new Error(
        `ไม่สามารถเข้าถึงไฟล์ Google Sheet งานออนไลน์ได้ กรุณาแชร์สิทธิ์ไฟล์ให้บัญชีเจ้าของ Apps Script (${errMsg})`
      );
    }
    throw new Error(errMsg);
  }

  return {
    tabName,
    values: Array.isArray(json?.values) ? json.values : [],
  };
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
    })),
  ]);

  const allMissing = deliveryResults.every((r) => r.notFound);
  if (allMissing) {
    throw new Error(
      `ไม่พบแท็บ "${ONLINE_DELIVERY_TARGET_TABS.join('" หรือ "')}" ในไฟล์ Google Sheet นี้`
    );
  }

  return {
    tabsData: deliveryResults
      .filter((r) => !r.notFound)
      .map((r) => ({ tabName: r.tabName, values: r.values })),
    driverRows: !driversResult.notFound ? driversResult.values : [],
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
// ============================================================

const photoResolutionCache = new Map<string, ResolvedOnlineDeliveryPhotos>();
const photoResolutionInFlight = new Map<string, Promise<ResolvedOnlineDeliveryPhotos>>();
const MAX_PHOTO_CACHE_ENTRIES = 80;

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
      thumbnailUrl: getDriveImageDisplayUrl(rawPath, 1200) || rawPath,
      webViewLink: getDriveViewUrl(rawPath) || rawPath,
    };
  }
  return { key, rawPath, status: 'not_found' };
}

export function getCachedOnlineDeliveryPhotos(
  record: Pick<OnlineDeliveryRecord, 'photoReceipt' | 'photoProduct' | 'photoLocation'>,
  rootFolderIdOrUrl?: string
): ResolvedOnlineDeliveryPhotos | null {
  const rootFolderId = extractDriveFolderId(rootFolderIdOrUrl) || DEFAULT_ONLINE_PHOTO_FOLDER_ID;
  const cacheKey = buildPhotoCacheKey(rootFolderId, {
    receipt: String(record.photoReceipt || '').trim(),
    product: String(record.photoProduct || '').trim(),
    location: String(record.photoLocation || '').trim(),
  });
  return photoResolutionCache.get(cacheKey) || null;
}

export function clearOnlineDeliveryPhotosCache(): void {
  photoResolutionCache.clear();
}

function savePhotoCache(key: string, value: ResolvedOnlineDeliveryPhotos): void {
  if (photoResolutionCache.size >= MAX_PHOTO_CACHE_ENTRIES) {
    const oldest = photoResolutionCache.keys().next().value;
    if (oldest) photoResolutionCache.delete(oldest);
  }
  photoResolutionCache.set(key, value);
}

async function callResolvePhotosApi(
  payload: {
    rootFolderId: string;
    paths: Record<string, string>;
    gasUrl?: string;
    spreadsheetId?: string;
    includeDataUrl?: boolean;
  }
): Promise<Record<string, any>> {
  const targetGasUrl = resolveGasUrl(payload.gasUrl);
  try {
    const res = await fetch('/api/drive/resolve-online-photos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rootFolderId: payload.rootFolderId,
        paths: payload.paths,
        gasUrl: targetGasUrl,
        spreadsheetId: payload.spreadsheetId,
        includeDataUrl: payload.includeDataUrl ?? true,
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
      includeDataUrl: payload.includeDataUrl ?? true,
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
            'Google Apps Script เวอร์ชันเดิมยังไม่รองรับการดึงรูปจากโฟลเดอร์ Delivered_Picture — กรุณาคัดลอกโค้ด Apps Script (v5) ไปวางและกด Deploy เวอร์ชันใหม่',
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
  if (!options?.forceRefresh) {
    const cached = photoResolutionCache.get(cacheKey);
    if (cached && !cached.needsGasUpdate && !cached.error) {
      return cached;
    }
  }

  const receiptSlot = buildInitialSlot('receipt', rawMap.receipt);
  const productSlot = buildInitialSlot('product', rawMap.product);
  const locationSlot = buildInitialSlot('location', rawMap.location);

  const pathsToResolve: Record<string, string> = {};
  if (classifyOnlinePhotoValue(rawMap.receipt) === 'drive_path') {
    pathsToResolve.receipt = rawMap.receipt;
  }
  if (classifyOnlinePhotoValue(rawMap.product) === 'drive_path') {
    pathsToResolve.product = rawMap.product;
  }
  if (classifyOnlinePhotoValue(rawMap.location) === 'drive_path') {
    pathsToResolve.location = rawMap.location;
  }

  // No Drive relative paths to resolve (all empty / direct URL / upload error)
  if (Object.keys(pathsToResolve).length === 0) {
    const immediate: ResolvedOnlineDeliveryPhotos = {
      rootFolderId,
      receipt: receiptSlot,
      product: productSlot,
      location: locationSlot,
      resolvedAt: new Date().toISOString(),
    };
    savePhotoCache(cacheKey, immediate);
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
        includeDataUrl: true,
      });

      if (!apiRes?.success) {
        const errMsg = String(apiRes?.error || 'ไม่สามารถโหลดรูปภาพจาก Google Drive ได้');
        const needsGasUpdate = Boolean(apiRes?.needsGasUpdate);
        const mapErr = (slot: OnlineDeliveryPhotoSlotResult): OnlineDeliveryPhotoSlotResult =>
          slot.key in pathsToResolve ? { ...slot, status: 'error', error: errMsg } : slot;

        return {
          rootFolderId,
          receipt: mapErr(receiptSlot),
          product: mapErr(productSlot),
          location: mapErr(locationSlot),
          needsGasUpdate,
          error: errMsg,
          resolvedAt: new Date().toISOString(),
        };
      }

      const resolvedPhotos = (apiRes.photos || {}) as Record<string, any>;
      const hydrateSlot = (
        slot: OnlineDeliveryPhotoSlotResult
      ): OnlineDeliveryPhotoSlotResult => {
        if (!(slot.key in pathsToResolve)) return slot;
        const item = resolvedPhotos[slot.key];
        if (!item || !item.found) {
          const reason = String(item?.reason || '');
          const fileNameHint = item?.fileName || slot.rawPath.split('/').pop() || '';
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
        if (item.directUrl) {
          return {
            ...slot,
            status: 'direct_url',
            thumbnailUrl: getDriveImageDisplayUrl(item.directUrl, 1200) || item.directUrl,
            webViewLink: getDriveViewUrl(item.directUrl) || item.directUrl,
          };
        }
        return {
          ...slot,
          status: 'found',
          fileId: item.fileId ? String(item.fileId) : undefined,
          fileName: item.fileName ? String(item.fileName) : undefined,
          mimeType: item.mimeType ? String(item.mimeType) : 'image/jpeg',
          webViewLink: item.webViewLink
            ? String(item.webViewLink)
            : item.fileId
            ? `https://drive.google.com/file/d/${item.fileId}/view`
            : undefined,
          thumbnailUrl: item.thumbnailUrl
            ? String(item.thumbnailUrl)
            : item.fileId
            ? `https://drive.google.com/thumbnail?id=${item.fileId}&sz=w1200`
            : undefined,
          dataUrl: typeof item.dataUrl === 'string' && item.dataUrl.startsWith('data:')
            ? item.dataUrl
            : undefined,
        };
      };

      const result: ResolvedOnlineDeliveryPhotos = {
        rootFolderId: String(apiRes.rootFolderId || rootFolderId),
        receipt: hydrateSlot(receiptSlot),
        product: hydrateSlot(productSlot),
        location: hydrateSlot(locationSlot),
        resolvedAt: new Date().toISOString(),
      };
      savePhotoCache(cacheKey, result);
      return result;
    } finally {
      photoResolutionInFlight.delete(cacheKey);
    }
  })();

  photoResolutionInFlight.set(cacheKey, task);
  return task;
}

