// Shared server-side Public Parcel Tracking engine (Express + Vercel Serverless)
// Reads ALL sales channels: Total_DB_Online (OnlineDeliveryPlan, Jobs, Completed_Jobs, OnlineDeliveryPOD)
// and Total_DB_Sales (Orders), verifies customer phone last-4 digits (or masked-phone postal / signed token)
// on the server, and projects ONLY safe fields.
import crypto from 'node:crypto';

export type PublicTrackingStatus =
  | 'pending'
  | 'confirmed'
  | 'delivering'
  | 'completed'
  | 'deferred'
  | 'cancelled';

export interface PublicTrackingTimelineStep {
  key: string;
  label: string;
  description: string;
  timestamp?: string;
  completed: boolean;
  active: boolean;
}

export interface PublicTrackingItem {
  name: string;
  sku?: string;
  quantity: number;
  unit: string;
  isFreebie?: boolean;
}

export interface PublicTrackingPhoto {
  key: 'product' | 'receipt' | 'location';
  label: string;
  url: string;
  fallbackUrl?: string;
}

export interface PublicTrackingResult {
  orderNumber: string;
  channelLabel: string;
  sourceType: 'online' | 'preorder';
  status: PublicTrackingStatus;
  statusLabel: string;
  customerDisplayName: string;
  destinationSummary: string;
  orderedAtDisplay: string;
  plannedDeliveryDisplay: string;
  deliveredAtDisplay: string;
  updatedAtDisplay: string;
  routeDisplay: string;
  driverDisplay: string;
  items: PublicTrackingItem[];
  totalQuantity: number;
  timeline: PublicTrackingTimelineStep[];
  photos: PublicTrackingPhoto[];
  hasPendingPhotos?: boolean;
}

export interface PublicTrackResponse {
  success: boolean;
  data?: PublicTrackingResult;
  error?: string;
  code?: 'INVALID_INPUT' | 'RATE_LIMITED' | 'NOT_FOUND' | 'SERVER_ERROR';
}

export interface PublicTrackPhotosResponse {
  success: boolean;
  photos?: PublicTrackingPhoto[];
  error?: string;
  code?: 'INVALID_INPUT' | 'RATE_LIMITED' | 'NOT_FOUND' | 'SERVER_ERROR';
}

export interface PublicTrackLinkResponse {
  success: boolean;
  token?: string;
  error?: string;
  code?: 'INVALID_INPUT' | 'RATE_LIMITED' | 'NOT_FOUND' | 'SERVER_ERROR';
}

const DEFAULT_MAIN_SPREADSHEET_ID = '1a4fKQhjvqwg486PXTO7VRPU65IPaUW_gEARl9Ky7USA';
const DEFAULT_SALES_SPREADSHEET_ID = '1nu7yq8LZbDz4iuHLwtP7-_asUaHaTotwULvLweVndJQ';
const DEFAULT_ONLINE_OPS_SPREADSHEET_ID = '1ZiwkaTlF-WAaMOLgOjAFHiAicrXlvTYs1I53Bm5OSoo';
const DEFAULT_ONLINE_SPREADSHEET_ID = '14ZSqbTEIJZTIpDNzjx7l277VnDay1Mnzrd0HEvT_Il4';
const DEFAULT_ONLINE_PHOTO_FOLDER_ID = '1SQdt2sYvVfwzFqlu8j-fGJ87t2YlXv_m';
const LEGACY_DEFAULT_GAS_URL =
  'https://script.google.com/macros/s/AKfycbzfqWujgz3EhJJ4fJ6DEf6J6RibJvyp_b8QA2OwVAhN1WG4gVEr2OnrOXtqvJnJqMU9/exec';
const DEFAULT_GAS_URL =
  'https://script.google.com/macros/s/AKfycbzlUqmp9Qf4MT4t_m74j26IEU_wOMv3t41mVIJp3ZL8-4e4KqZgjOPE1rucgi6Feg/exec';

const ALLOWED_GAS_HOSTS = new Set(['script.google.com', 'script.googleusercontent.com']);

// Tiered server-side cache TTLs to protect Google Sheets / GAS quotas
const SHEET_CACHE_TTL_MS = 60 * 1000;
const COMPLETED_JOBS_CACHE_TTL_MS = 3 * 60 * 1000;
const REFERENCE_TABLE_CACHE_TTL_MS = 15 * 60 * 1000;
const SYSTEM_CONFIG_CACHE_TTL_MS = 10 * 60 * 1000;
const PHOTO_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 30;
const TRACKING_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days

let fallbackTokenSecret: string | null = null;
function getTrackingTokenSecret(): string {
  const envSecret = process.env.TRACKING_TOKEN_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) return envSecret;
  if (!fallbackTokenSecret) {
    fallbackTokenSecret = crypto.randomBytes(32).toString('hex');
  }
  return fallbackTokenSecret;
}

export function signTrackingToken(orderNumber: string, ttlSeconds = TRACKING_TOKEN_TTL_SECONDS): string {
  const normKey = normalizeOrderLookupKey(orderNumber);
  const expSec = Math.floor(Date.now() / 1000) + Math.max(60, ttlSeconds);
  const payload = `${normKey}.${expSec}`;
  const sig = crypto
    .createHmac('sha256', getTrackingTokenSecret())
    .update(payload)
    .digest('base64url')
    .slice(0, 24);
  return `${expSec}.${sig}`;
}

export function verifyTrackingToken(orderNumber: string, rawToken: string): boolean {
  const cleanToken = String(rawToken || '').trim();
  if (!cleanToken) return false;
  const parts = cleanToken.split('.');
  if (parts.length !== 2) return false;
  const expSec = Number(parts[0]);
  const providedSig = parts[1];
  if (!Number.isInteger(expSec) || expSec <= Math.floor(Date.now() / 1000)) return false;
  if (!/^[A-Za-z0-9_-]{24}$/.test(providedSig)) return false;

  const normKey = normalizeOrderLookupKey(orderNumber);
  if (!normKey) return false;
  const payload = `${normKey}.${expSec}`;
  const expectedSig = crypto
    .createHmac('sha256', getTrackingTokenSecret())
    .update(payload)
    .digest('base64url')
    .slice(0, 24);

  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const sheetCache = new Map<string, CacheEntry<any[][]>>();
const inflightSheetFetches = new Map<string, Promise<any[][]>>();
const systemConfigCache = new Map<string, CacheEntry<ResolvedSystemTargets>>();
const photoCache = new Map<string, CacheEntry<{ url: string; fallbackUrl?: string }>>();
const ipRateLimits = new Map<string, number[]>();
const gasTrackOrderUnsupportedUntil = new Map<string, number>();

interface ResolvedSystemTargets {
  gasUrl: string;
  mainSpreadsheetId: string;
  salesSpreadsheetId: string;
  onlineOpsSpreadsheetId: string;
  onlineSpreadsheetId: string;
  onlinePhotoFolderId: string;
}

function validateGasUrl(candidate?: string): string | null {
  const raw = String(candidate || '').trim();
  if (!raw || raw === LEGACY_DEFAULT_GAS_URL) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return null;
    if (!ALLOWED_GAS_HOSTS.has(parsed.hostname.toLowerCase())) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function extractSheetId(input?: string): string {
  const raw = String(input || '').trim();
  if (!raw) return '';
  const urlMatch = raw.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  if (urlMatch && urlMatch[1]) return urlMatch[1];
  const driveMatch = raw.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (driveMatch && driveMatch[1]) return driveMatch[1];
  return /^[a-zA-Z0-9_-]{15,120}$/.test(raw) ? raw : '';
}

function extractDriveFolderId(input?: string): string {
  const raw = String(input || '').trim();
  if (!raw) return '';
  const folderMatch = raw.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (folderMatch && folderMatch[1]) return folderMatch[1];
  const idMatch = raw.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (idMatch && idMatch[1]) return idMatch[1];
  return /^[a-zA-Z0-9_-]{10,120}$/.test(raw) ? raw : '';
}

function resolveDefaultGasUrl(): string {
  return validateGasUrl(process.env.GAS_URL) || DEFAULT_GAS_URL;
}

async function fetchSheetValues(
  gasUrl: string,
  spreadsheetId: string,
  sheetName: string,
  ttlMs = SHEET_CACHE_TTL_MS
): Promise<any[][]> {
  if (!spreadsheetId || !sheetName) return [];
  const cacheKey = `${spreadsheetId}::${sheetName}`;
  const now = Date.now();
  const cached = sheetCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }

  const existingInflight = inflightSheetFetches.get(cacheKey);
  if (existingInflight) {
    return existingInflight;
  }

  const fetchPromise = (async () => {
    try {
      const res = await fetch(gasUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'getData',
          spreadsheetId,
          sheet: sheetName,
        }),
        signal: AbortSignal.timeout(25000),
      });
      const text = await res.text();
      if (text.includes('<!DOCTYPE html>') || text.includes('<html')) {
        return [];
      }
      const json = JSON.parse(text);
      if (json?.error) {
        return [];
      }
      const values = Array.isArray(json?.values) ? json.values : [];
      if (sheetCache.size >= 40) {
        const firstKey = sheetCache.keys().next().value;
        if (firstKey) sheetCache.delete(firstKey);
      }
      sheetCache.set(cacheKey, { value: values, expiresAt: Date.now() + ttlMs });
      return values;
    } catch {
      return [];
    } finally {
      inflightSheetFetches.delete(cacheKey);
    }
  })();

  inflightSheetFetches.set(cacheKey, fetchPromise);
  return fetchPromise;
}

interface RawTrackingDatasets {
  planRows: any[][];
  completedJobsRows: any[][];
  activeJobsRows: any[][];
  podRows: any[][];
  driversRows: any[][];
  ordersRows: any[][];
  productsRows: any[][];
}

async function fetchTrackingDatasetsFastOrFallback(
  targets: ResolvedSystemTargets,
  cleanOrderQuery: string
): Promise<RawTrackingDatasets> {
  // Path 1: Fast GAS v7 `trackOrder` (TextFinder inside Google Sheets — 1 round-trip, ~1-2s)
  const unsupportedUntil = gasTrackOrderUnsupportedUntil.get(targets.gasUrl) || 0;
  if (Date.now() > unsupportedUntil) {
    try {
      const res = await fetch(targets.gasUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'trackOrder',
          spreadsheetId: targets.mainSpreadsheetId,
          orderNumber: cleanOrderQuery,
          targets: {
            mainSpreadsheetId: targets.mainSpreadsheetId,
            salesSpreadsheetId: targets.salesSpreadsheetId,
            onlineOpsSpreadsheetId: targets.onlineOpsSpreadsheetId,
            onlineSpreadsheetId: targets.onlineSpreadsheetId,
          },
        }),
        signal: AbortSignal.timeout(25000),
      });
      const text = await res.text();
      if (!text.includes('<!DOCTYPE html>') && !text.includes('<html')) {
        const json = JSON.parse(text);
        if (json?.success && json?.fastTrack) {
          return {
            planRows: Array.isArray(json.planRows) ? json.planRows : [],
            completedJobsRows: Array.isArray(json.completedJobsRows) ? json.completedJobsRows : [],
            activeJobsRows: Array.isArray(json.activeJobsRows) ? json.activeJobsRows : [],
            podRows: Array.isArray(json.podRows) ? json.podRows : [],
            driversRows: Array.isArray(json.driversRows) ? json.driversRows : [],
            ordersRows: Array.isArray(json.ordersRows) ? json.ordersRows : [],
            productsRows: Array.isArray(json.productsRows) ? json.productsRows : [],
          };
        }
        if (typeof json?.error === 'string' && json.error.includes('Invalid action')) {
          // Deployed GAS is still on v6; skip trackOrder probe for 5 minutes
          gasTrackOrderUnsupportedUntil.set(targets.gasUrl, Date.now() + 5 * 60 * 1000);
        }
      }
    } catch {
      // Fall back gracefully to multi-sheet cached lookup
    }
  }

  // Path 2: Fallback multi-sheet fetch with tiered caching (compatible with GAS v6)
  const [planRows, completedJobsRows, activeJobsRows, podRows, driversRows, ordersRows, productsRows] =
    await Promise.all([
      fetchSheetValues(targets.gasUrl, targets.onlineOpsSpreadsheetId, 'OnlineDeliveryPlan', SHEET_CACHE_TTL_MS),
      fetchSheetValues(targets.gasUrl, targets.onlineSpreadsheetId, 'Completed_Jobs', COMPLETED_JOBS_CACHE_TTL_MS),
      fetchSheetValues(targets.gasUrl, targets.onlineSpreadsheetId, 'Jobs', SHEET_CACHE_TTL_MS),
      fetchSheetValues(targets.gasUrl, targets.onlineOpsSpreadsheetId, 'OnlineDeliveryPOD', SHEET_CACHE_TTL_MS),
      fetchSheetValues(targets.gasUrl, targets.onlineSpreadsheetId, 'Drivers', REFERENCE_TABLE_CACHE_TTL_MS),
      fetchOrdersTabValues(targets.gasUrl, targets.salesSpreadsheetId, targets.mainSpreadsheetId),
      fetchSheetValues(targets.gasUrl, targets.mainSpreadsheetId, 'Products', REFERENCE_TABLE_CACHE_TTL_MS),
    ]);

  return {
    planRows,
    completedJobsRows,
    activeJobsRows,
    podRows,
    driversRows,
    ordersRows,
    productsRows,
  };
}

const resolvedOrdersTabCache = new Map<string, CacheEntry<{ spreadsheetId: string; tabName: string }>>();

async function fetchOrdersTabValues(
  gasUrl: string,
  salesSpreadsheetId: string,
  mainSpreadsheetId: string
): Promise<any[][]> {
  const cacheKey = `${salesSpreadsheetId}::${mainSpreadsheetId}`;
  const cachedTarget = resolvedOrdersTabCache.get(cacheKey);
  if (cachedTarget && cachedTarget.expiresAt > Date.now()) {
    return fetchSheetValues(gasUrl, cachedTarget.value.spreadsheetId, cachedTarget.value.tabName);
  }

  const primaryTab = 'รายการออเดอร์ (Orders)';
  const fallbackTabs = ['Orders', 'รายการออเดอร์', 'ออเดอร์'];
  const candidateSpreadsheets =
    salesSpreadsheetId && salesSpreadsheetId !== mainSpreadsheetId
      ? [salesSpreadsheetId, mainSpreadsheetId]
      : [salesSpreadsheetId || mainSpreadsheetId];

  for (const sid of candidateSpreadsheets) {
    const primaryValues = await fetchSheetValues(gasUrl, sid, primaryTab);
    if (Array.isArray(primaryValues) && primaryValues.length >= 1) {
      resolvedOrdersTabCache.set(cacheKey, {
        value: { spreadsheetId: sid, tabName: primaryTab },
        expiresAt: Date.now() + 10 * 60 * 1000,
      });
      return primaryValues;
    }

    const results = await Promise.all(
      fallbackTabs.map(async (tab) => ({
        tab,
        values: await fetchSheetValues(gasUrl, sid, tab),
      }))
    );
    const nonEmpty =
      results.find((r) => Array.isArray(r.values) && r.values.length > 1) ||
      results.find((r) => Array.isArray(r.values) && r.values.length >= 1);
    if (nonEmpty) {
      resolvedOrdersTabCache.set(cacheKey, {
        value: { spreadsheetId: sid, tabName: nonEmpty.tab },
        expiresAt: Date.now() + 10 * 60 * 1000,
      });
      return nonEmpty.values;
    }
  }
  return [];
}

let inflightSystemConfigRefresh: Promise<void> | null = null;

async function resolveSystemTargets(): Promise<ResolvedSystemTargets> {
  const mainSpreadsheetId =
    extractSheetId(process.env.SPREADSHEET_ID) || DEFAULT_MAIN_SPREADSHEET_ID;
  const fallbackGas = resolveDefaultGasUrl();

  const cached = systemConfigCache.get(mainSpreadsheetId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  // Use env vars / known live domain defaults immediately (avoids adding a 2.5s sequential cold-start round-trip)
  const targets: ResolvedSystemTargets = {
    gasUrl: fallbackGas,
    mainSpreadsheetId,
    salesSpreadsheetId:
      extractSheetId(process.env.SALES_SPREADSHEET_ID) || DEFAULT_SALES_SPREADSHEET_ID,
    onlineOpsSpreadsheetId:
      extractSheetId(process.env.ONLINE_OPS_SPREADSHEET_ID) || DEFAULT_ONLINE_OPS_SPREADSHEET_ID,
    onlineSpreadsheetId:
      extractSheetId(process.env.ONLINE_SPREADSHEET_ID) || DEFAULT_ONLINE_SPREADSHEET_ID,
    onlinePhotoFolderId:
      extractDriveFolderId(process.env.ONLINE_PHOTO_FOLDER_ID) || DEFAULT_ONLINE_PHOTO_FOLDER_ID,
  };

  // Seed cache immediately and refresh SystemConfig asynchronously in the background
  systemConfigCache.set(mainSpreadsheetId, {
    value: targets,
    expiresAt: Date.now() + SYSTEM_CONFIG_CACHE_TTL_MS,
  });

  if (!inflightSystemConfigRefresh) {
    inflightSystemConfigRefresh = (async () => {
      try {
        const rows = await fetchSheetValues(fallbackGas, mainSpreadsheetId, 'SystemConfig');
        if (rows.length > 0) {
          const updated: ResolvedSystemTargets = { ...targets };
          const firstCell = String(rows[0]?.[0] || '').trim().toLowerCase();
          const hasHeader =
            firstCell === 'key' ||
            firstCell === 'setting' ||
            firstCell === 'name' ||
            firstCell === 'ชื่อคีย์' ||
            firstCell === 'รหัส';
          const dataRows = hasHeader ? rows.slice(1) : rows;
          for (const row of dataRows) {
            const key = String(row?.[0] || '').trim();
            const val = String(row?.[1] || '').trim();
            if (!key || !val) continue;
            if (key === 'gasUrl') {
              const valid = validateGasUrl(val);
              if (valid) updated.gasUrl = valid;
            } else if (key === 'salesSpreadsheetId') {
              const sid = extractSheetId(val);
              if (sid) updated.salesSpreadsheetId = sid;
            } else if (key === 'onlineOpsSpreadsheetId') {
              const oid = extractSheetId(val);
              if (oid) updated.onlineOpsSpreadsheetId = oid;
            } else if (key === 'onlineSpreadsheetId') {
              const did = extractSheetId(val);
              if (did) updated.onlineSpreadsheetId = did;
            } else if (key === 'onlinePhotoFolderId') {
              const fid = extractDriveFolderId(val);
              if (fid) updated.onlinePhotoFolderId = fid;
            }
          }
          systemConfigCache.set(mainSpreadsheetId, {
            value: updated,
            expiresAt: Date.now() + SYSTEM_CONFIG_CACHE_TTL_MS,
          });
        }
      } catch {
        // Keep defaults gracefully
      } finally {
        inflightSystemConfigRefresh = null;
      }
    })();
  }

  return targets;
}

export function checkPublicTrackRateLimit(clientIp: string): boolean {
  const key = (clientIp || 'unknown').slice(0, 80);
  const now = Date.now();
  const windowStart = now - RATE_LIMIT_WINDOW_MS;

  if (ipRateLimits.size > 2000) {
    for (const [ip, timestamps] of ipRateLimits.entries()) {
      const recent = timestamps.filter((t) => t > windowStart);
      if (recent.length === 0) ipRateLimits.delete(ip);
      else ipRateLimits.set(ip, recent);
    }
  }

  const prev = (ipRateLimits.get(key) || []).filter((t) => t > windowStart);
  if (prev.length >= RATE_LIMIT_MAX_REQUESTS) {
    ipRateLimits.set(key, prev);
    return false;
  }
  prev.push(now);
  ipRateLimits.set(key, prev);
  return true;
}

function cleanCell(val: unknown): string {
  return String(val ?? '')
    .replace(/^'+/, '')
    .trim();
}

function normalizeOrderLookupKey(val: unknown): string {
  return cleanCell(val)
    .replace(/^#+/, '')
    .toUpperCase()
    .replace(/\s+/g, '');
}

function hasVerifiablePhone(rawPhoneCandidates: string[]): boolean {
  for (const raw of rawPhoneCandidates) {
    const cleaned = cleanCell(raw);
    if (!cleaned || /^\*+$/.test(cleaned) || cleaned.includes('****')) continue;
    const tokens = cleaned.split(/[,/;\n|]+/);
    for (const token of tokens) {
      const digits = token.replace(/\D/g, '');
      if (digits.length >= 4) return true;
    }
  }
  return false;
}

function phoneMatchesLast4(rawPhoneCandidates: string[], phoneLast4: string): boolean {
  for (const raw of rawPhoneCandidates) {
    const cleaned = cleanCell(raw);
    if (!cleaned || /^\*+$/.test(cleaned) || cleaned.includes('****')) continue;
    // Split multi-phone strings (comma, slash, semicolon, newline)
    const tokens = cleaned.split(/[,/;\n|]+/);
    for (const token of tokens) {
      const digits = token.replace(/\D/g, '');
      if (digits.length >= 4 && digits.slice(-4) === phoneLast4) {
        return true;
      }
    }
  }
  return false;
}

function postalMatchesCode(rawPostalAndAddressCandidates: string[], postalCode5: string): boolean {
  if (!/^\d{5}$/.test(postalCode5)) return false;
  for (const raw of rawPostalAndAddressCandidates) {
    const cleaned = cleanCell(raw);
    if (!cleaned || cleaned.includes('****')) continue;
    const matches = cleaned.match(/\b\d{5}\b/g);
    if (matches && matches.includes(postalCode5)) {
      return true;
    }
  }
  return false;
}

function maskCustomerName(rawName: string): string {
  const cleaned = cleanCell(rawName);
  if (!cleaned || cleaned === '-') return 'คุณลูกค้า';
  const tokens = cleaned.split(/\s+/).filter(Boolean);
  const maskedTokens = tokens.slice(0, 4).map((token) => {
    const chars = Array.from(token);
    if (chars.length <= 1) return '*';
    if (chars.length === 2) return `${chars[0]}*`;
    if (chars.length <= 4) return `${chars.slice(0, 2).join('')}${'*'.repeat(chars.length - 2)}`;
    const visible = Math.min(3, Math.ceil(chars.length * 0.4));
    return `${chars.slice(0, visible).join('')}***`;
  });
  return maskedTokens.join(' ');
}

function formatChannelLabel(rawPlatform: string, orderNumber: string, isPreOrder: boolean): string {
  const raw = cleanCell(rawPlatform);
  const upperOrder = orderNumber.toUpperCase();
  if (upperOrder.startsWith('SM') || raw.toLowerCase().includes('moto') || raw.includes('มอเตอร์ไซค์')) {
    return 'เซลล์สายส่ง (Motocycle)';
  }
  if (isPreOrder && !raw) {
    return 'Pre-Order / สั่งซื้อโดยตรง';
  }
  const lower = raw.toLowerCase();
  if (lower.includes('shopee')) return 'Shopee';
  if (lower.includes('lazada')) return 'Lazada';
  if (lower.includes('tiktok')) return 'TikTok Shop';
  if (lower.includes('facebook') || lower === 'fb') return 'Facebook';
  if (lower.includes('line')) return 'LINE Official';
  if (lower.includes('pre') || lower.includes('direct') || lower.includes('ขายตรง')) {
    return 'Pre-Order / สั่งซื้อโดยตรง';
  }
  return raw || (isPreOrder ? 'Pre-Order / สั่งซื้อโดยตรง' : 'สั่งซื้อออนไลน์');
}

function buildSafeDestinationSummary(
  cityOrDistrict?: string,
  postalCode?: string,
  addressFallback?: string
): string {
  const parts: string[] = [];
  const cleanDistrict = cleanCell(cityOrDistrict);
  const cleanZip = cleanCell(postalCode);
  if (cleanDistrict && !cleanDistrict.includes('****')) {
    parts.push(cleanDistrict);
  }
  if (/^\d{5}$/.test(cleanZip)) {
    parts.push(cleanZip);
  }
  if (parts.length > 0) {
    return parts.join(' · ');
  }

  // Fallback: extract province/district words only (never house number or street)
  const rawAddr = cleanCell(addressFallback);
  if (rawAddr && !rawAddr.includes('****')) {
    const provMatch = rawAddr.match(/(จังหวัด|จ\.|กรุงเทพมหานคร|กรุงเทพฯ|กทม\.?)\s*([ก-๙A-Za-z]+)?/);
    const amphoeMatch = rawAddr.match(/(เขต|อำเภอ|อ\.)\s*([ก-๙A-Za-z]+)/);
    const extracted = [
      amphoeMatch ? amphoeMatch[0].trim() : '',
      provMatch ? provMatch[0].trim() : '',
    ].filter(Boolean);
    if (extracted.length > 0) {
      return extracted.join(' · ');
    }
  }
  return 'ปลายทางตามที่อยู่ที่ลงทะเบียน';
}

function normalizeDisplayDateTime(raw: unknown): string {
  if (raw === null || raw === undefined || raw === '') return '';
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    if (raw > 0 && raw < 1) {
      const mins = Math.round(raw * 24 * 60);
      return `${String(Math.floor(mins / 60) % 24).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')} น.`;
    }
    if (raw >= 20000 && raw <= 90000) {
      const wholeDays = Math.floor(raw);
      const frac = raw - wholeDays;
      const mins = Math.round(frac * 24 * 60);
      const dateUtc = new Date(Date.UTC(1899, 11, 30 + wholeDays));
      if (!Number.isNaN(dateUtc.getTime())) {
        const d = String(dateUtc.getUTCDate()).padStart(2, '0');
        const m = String(dateUtc.getUTCMonth() + 1).padStart(2, '0');
        const y = dateUtc.getUTCFullYear() + 543;
        if (mins <= 0) return `${d}/${m}/${y}`;
        return `${d}/${m}/${y} ${String(Math.floor(mins / 60) % 24).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')} น.`;
      }
    }
  }

  const str = cleanCell(raw);
  if (!str) return '';

  const plainTimeMatch = str.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (plainTimeMatch) {
    const hh = String(plainTimeMatch[1]).padStart(2, '0');
    return `${hh === '24' ? '00' : hh}:${plainTimeMatch[2]} น.`;
  }

  if (/^1899-12-(?:29|30|31)T/.test(str)) {
    const d = new Date(str);
    if (!Number.isNaN(d.getTime())) {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Bangkok',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).formatToParts(d);
      const hh = parts.find((p) => p.type === 'hour')?.value || '00';
      const mm = parts.find((p) => p.type === 'minute')?.value || '00';
      return `${hh === '24' ? '00' : hh}:${mm} น.`;
    }
  }

  const isoMatch = str.match(
    /^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?(Z|[+-]\d{2}:?\d{2})?$/i
  );
  if (isoMatch) {
    let year = Number(isoMatch[1]);
    if (year > 2400) year -= 543;
    const yyyy = String(year).padStart(4, '0');
    const mm = isoMatch[2];
    const dd = isoMatch[3];
    const hasTime = Boolean(isoMatch[4] && isoMatch[5]);
    if (isoMatch[7]) {
      const parsed = new Date(`${yyyy}-${mm}-${dd}${str.slice(10)}`);
      if (!Number.isNaN(parsed.getTime())) {
        const parts = new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Asia/Bangkok',
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
          ...(hasTime ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } : {}),
        }).formatToParts(parsed);
        const pick = (t: string) => parts.find((p) => p.type === t)?.value || '';
        const pD = pick('day');
        const pM = pick('month');
        const pY = Number(pick('year')) + 543;
        if (!hasTime) return `${pD}/${pM}/${pY}`;
        const h = pick('hour') === '24' ? '00' : pick('hour');
        const min = pick('minute');
        if (h === '00' && min === '00') return `${pD}/${pM}/${pY}`;
        return `${pD}/${pM}/${pY} ${h}:${min} น.`;
      }
    }
    const beYear = year + 543;
    if (!hasTime || (isoMatch[4] === '00' && isoMatch[5] === '00')) {
      return `${dd}/${mm}/${beYear}`;
    }
    return `${dd}/${mm}/${beYear} ${isoMatch[4]}:${isoMatch[5]} น.`;
  }

  const slashMatch = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})(?:\s+(\d{1,2}):(\d{2}))?/);
  if (slashMatch) {
    const dd = slashMatch[1].padStart(2, '0');
    const mm = slashMatch[2].padStart(2, '0');
    let year = Number(slashMatch[3]);
    if (year < 100) year += 2500;
    else if (year < 2400) year += 543;
    if (!slashMatch[4]) return `${dd}/${mm}/${year}`;
    return `${dd}/${mm}/${year} ${slashMatch[4].padStart(2, '0')}:${slashMatch[5]} น.`;
  }

  return str;
}

function classifyPublicStatus(rawStatus: string): {
  status: PublicTrackingStatus;
  label: string;
} {
  const s = cleanCell(rawStatus).toLowerCase();
  if (
    !s ||
    s === 'pending' ||
    s.includes('รอจัดส่ง') ||
    s.includes('รอดำเนินการ') ||
    s.includes('รอจัดแผน') ||
    s.includes('รอดึงเข้าแผน')
  ) {
    return { status: 'pending', label: 'รอจัดเตรียมสินค้า' };
  }
  if (s === 'cancelled' || s.includes('ยกเลิก') || s.includes('ตีกลับ') || s.includes('ไม่สำเร็จ')) {
    return { status: 'cancelled', label: 'ยกเลิก / ตีกลับ' };
  }
  if (s === 'deferred' || s.includes('เลื่อนส่ง') || s.includes('เลื่อน')) {
    return { status: 'deferred', label: 'เลื่อนการนำส่ง' };
  }
  if (
    s === 'completed' ||
    s === 'delivered' ||
    s.includes('สำเร็จ') ||
    s.includes('ส่งแล้ว') ||
    s.includes('เสร็จ')
  ) {
    return { status: 'completed', label: 'จัดส่งสำเร็จ' };
  }
  if (
    s === 'delivering' ||
    s === 'shipped' ||
    s === 'in_transit' ||
    s.includes('กำลังจัดส่ง') ||
    s.includes('กำลังนำส่ง') ||
    s.includes('ออกส่ง')
  ) {
    return { status: 'delivering', label: 'กำลังจัดส่ง' };
  }
  if (
    s === 'confirmed' ||
    s.includes('ยืนยัน') ||
    s.includes('จัดสาย') ||
    s.includes('มอบหมาย') ||
    s.includes('เตรียม')
  ) {
    return { status: 'confirmed', label: 'จัดเตรียมสินค้าและวางแผนส่ง' };
  }
  return { status: 'pending', label: 'รอดำเนินการ' };
}

function statusPriority(st: PublicTrackingStatus): number {
  switch (st) {
    case 'completed':
      return 5;
    case 'cancelled':
      return 4;
    case 'deferred':
      return 3;
    case 'delivering':
      return 2;
    case 'confirmed':
      return 1;
    default:
      return 0;
  }
}

function buildTimeline(
  status: PublicTrackingStatus,
  meta: {
    hasRouteOrDriver: boolean;
    orderedAtDisplay: string;
    plannedDeliveryDisplay: string;
    deliveredAtDisplay: string;
    updatedAtDisplay: string;
  }
): PublicTrackingTimelineStep[] {
  if (status === 'cancelled') {
    return [
      {
        key: 'received',
        label: 'รับคำสั่งซื้อเข้าระบบ',
        description: 'บันทึกข้อมูลคำสั่งซื้อเรียบร้อย',
        timestamp: meta.orderedAtDisplay || undefined,
        completed: true,
        active: false,
      },
      {
        key: 'cancelled',
        label: 'คำสั่งซื้อถูกยกเลิก / ตีกลับ',
        description: 'หากต้องการข้อมูลเพิ่มเติม กรุณาติดต่อร้านค้าหรือแอดมินช่องทางที่สั่งซื้อ',
        timestamp: meta.updatedAtDisplay || undefined,
        completed: false,
        active: true,
      },
    ];
  }

  if (status === 'deferred') {
    return [
      {
        key: 'received',
        label: 'รับคำสั่งซื้อเข้าระบบ',
        description: 'บันทึกข้อมูลคำสั่งซื้อเรียบร้อย',
        timestamp: meta.orderedAtDisplay || undefined,
        completed: true,
        active: false,
      },
      {
        key: 'preparing',
        label: 'จัดเตรียมสินค้าและรอบรถ',
        description: meta.plannedDeliveryDisplay
          ? `รอบจัดส่ง ${meta.plannedDeliveryDisplay}`
          : 'เตรียมสินค้าขึ้นรถจัดส่ง',
        completed: true,
        active: false,
      },
      {
        key: 'deferred',
        label: 'เลื่อนการนำส่งชั่วคราว',
        description: 'อยู่ระหว่างนัดหมายนำส่งใหม่อีกครั้ง',
        timestamp: meta.updatedAtDisplay || undefined,
        completed: false,
        active: true,
      },
    ];
  }

  const isConfirmedDone =
    status === 'confirmed' ||
    status === 'delivering' ||
    status === 'completed' ||
    meta.hasRouteOrDriver;
  const isDeliveringDone = status === 'delivering' || status === 'completed';
  const isCompletedDone = status === 'completed';

  return [
    {
      key: 'received',
      label: 'รับคำสั่งซื้อเข้าระบบ',
      description: 'บันทึกคำสั่งซื้อและตรวจสอบรายการสินค้าแล้ว',
      timestamp: meta.orderedAtDisplay || undefined,
      completed: true,
      active: status === 'pending' && !meta.hasRouteOrDriver,
    },
    {
      key: 'preparing',
      label: 'เตรียมสินค้า & จัดสายจัดส่ง',
      description: meta.plannedDeliveryDisplay
        ? `แผนจัดส่งวันที่ ${meta.plannedDeliveryDisplay}`
        : 'จัดเตรียมสินค้าเพื่อเตรียมนำส่ง',
      completed: isConfirmedDone,
      active: (status === 'confirmed' || (status === 'pending' && meta.hasRouteOrDriver)) && !isDeliveringDone,
    },
    {
      key: 'delivering',
      label: 'กำลังนำส่งถึงปลายทาง',
      description: 'พนักงานขับรถกำลังเดินทางนำส่งสินค้า',
      completed: isCompletedDone,
      active: status === 'delivering',
    },
    {
      key: 'completed',
      label: 'จัดส่งสำเร็จ',
      description: 'ส่งมอบสินค้าถึงผู้รับเรียบร้อยแล้ว',
      timestamp: isCompletedDone ? meta.deliveredAtDisplay || meta.updatedAtDisplay || undefined : undefined,
      completed: isCompletedDone,
      active: isCompletedDone,
    },
  ];
}

function buildDirectDriveImageUrls(rawRef: string): { url: string; fallbackUrl?: string } | null {
  const clean = cleanCell(rawRef);
  if (!clean) return null;

  // Already HTTP URL
  if (/^https?:\/\//i.test(clean)) {
    const fileMatch = clean.match(/\/file\/d\/([a-zA-Z0-9_-]+)/) || clean.match(/[?&]id=([a-zA-Z0-9_-]+)/);
    if (fileMatch?.[1]) {
      const id = fileMatch[1];
      return {
        url: `https://drive.google.com/thumbnail?id=${id}&sz=w1200`,
        fallbackUrl: `https://lh3.googleusercontent.com/d/${id}=w1200`,
      };
    }
    return { url: clean };
  }

  // Raw Drive File ID
  if (/^[a-zA-Z0-9_-]{20,}$/.test(clean) && !clean.includes('/') && !clean.includes('.')) {
    return {
      url: `https://drive.google.com/thumbnail?id=${clean}&sz=w1200`,
      fallbackUrl: `https://lh3.googleusercontent.com/d/${clean}=w1200`,
    };
  }

  return null;
}

function getInstantPublicPodPhotos(
  targets: ResolvedSystemTargets,
  rawSlots: Array<{ key: 'product' | 'receipt' | 'location'; label: string; value: string }>
): { photos: PublicTrackingPhoto[]; hasPendingPhotos: boolean } {
  const photos: PublicTrackingPhoto[] = [];
  let hasPendingPhotos = false;

  for (const slot of rawSlots) {
    const clean = cleanCell(slot.value);
    if (!clean) continue;
    const direct = buildDirectDriveImageUrls(clean);
    if (direct) {
      photos.push({
        key: slot.key,
        label: slot.label,
        url: direct.url,
        fallbackUrl: direct.fallbackUrl,
      });
      continue;
    }

    const cacheKey = `${targets.onlinePhotoFolderId}::${clean.toLowerCase()}`;
    const cached = photoCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      photos.push({
        key: slot.key,
        label: slot.label,
        url: cached.value.url,
        fallbackUrl: cached.value.fallbackUrl,
      });
      continue;
    }

    hasPendingPhotos = true;
  }

  return { photos, hasPendingPhotos };
}

async function resolvePublicPodPhotos(
  targets: ResolvedSystemTargets,
  rawSlots: Array<{ key: 'product' | 'receipt' | 'location'; label: string; value: string }>
): Promise<PublicTrackingPhoto[]> {
  const photos: PublicTrackingPhoto[] = [];
  const pathsToResolve: Record<string, string> = {};
  const labelMap: Record<string, string> = {};

  for (const slot of rawSlots) {
    const clean = cleanCell(slot.value);
    if (!clean) continue;
    const direct = buildDirectDriveImageUrls(clean);
    if (direct) {
      photos.push({
        key: slot.key,
        label: slot.label,
        url: direct.url,
        fallbackUrl: direct.fallbackUrl,
      });
      continue;
    }

    const cacheKey = `${targets.onlinePhotoFolderId}::${clean.toLowerCase()}`;
    const cached = photoCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      photos.push({
        key: slot.key,
        label: slot.label,
        url: cached.value.url,
        fallbackUrl: cached.value.fallbackUrl,
      });
      continue;
    }

    pathsToResolve[slot.key] = clean;
    labelMap[slot.key] = slot.label;
  }

  if (Object.keys(pathsToResolve).length > 0) {
    try {
      const gasRes = await fetch(targets.gasUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'resolveDrivePhotosByPath',
          spreadsheetId: targets.mainSpreadsheetId,
          rootFolderId: targets.onlinePhotoFolderId,
          paths: pathsToResolve,
          includeDataUrl: false,
        }),
        signal: AbortSignal.timeout(15000),
      });
      const text = await gasRes.text();
      if (!text.includes('<!DOCTYPE html>') && !text.includes('<html')) {
        const json = JSON.parse(text);
        const resolvedPhotos = (json?.photos || {}) as Record<string, any>;
        for (const [slotKey, rawPath] of Object.entries(pathsToResolve)) {
          const item = resolvedPhotos[slotKey];
          if (!item?.found) continue;
          const fileId = cleanCell(item.fileId);
          const url = fileId
            ? `https://drive.google.com/thumbnail?id=${fileId}&sz=w1200`
            : cleanCell(item.thumbnailUrl || item.directUrl);
          if (!url) continue;
          const fallbackUrl = fileId
            ? `https://lh3.googleusercontent.com/d/${fileId}=w1200`
            : undefined;
          const cacheKey = `${targets.onlinePhotoFolderId}::${rawPath.toLowerCase()}`;
          photoCache.set(cacheKey, {
            value: { url, fallbackUrl },
            expiresAt: Date.now() + PHOTO_CACHE_TTL_MS,
          });
          photos.push({
            key: slotKey as 'product' | 'receipt' | 'location',
            label: labelMap[slotKey] || 'ภาพหลักฐานการจัดส่ง',
            url,
            fallbackUrl,
          });
        }
      }
    } catch {
      // Non-fatal: still return tracking data without photos if Drive resolver times out
    }
  }

  return photos;
}

function buildProductNameMap(productsValues: any[][]): Map<string, { name: string; unit: string }> {
  const map = new Map<string, { name: string; unit: string }>();
  if (!Array.isArray(productsValues) || productsValues.length <= 1) return map;
  for (let i = 1; i < productsValues.length; i++) {
    const r = productsValues[i] || [];
    const name = cleanCell(r[1]);
    const sku = cleanCell(r[2]).toUpperCase();
    const unit = cleanCell(r[5]) || 'แพ็ค';
    if (sku && name) {
      map.set(sku, { name, unit });
    }
  }
  return map;
}

function buildDriverNameMap(driversValues: any[][]): Map<string, string> {
  const map = new Map<string, string>();
  if (!Array.isArray(driversValues) || driversValues.length <= 1) return map;
  const headers = (driversValues[0] || []).map((h) => cleanCell(h).toLowerCase());
  const findIdx = (keys: string[]) => headers.findIndex((h) => keys.some((k) => h === k || h.includes(k)));
  const colId = findIdx(['driver id', 'driverid', 'รหัสคนขับ']);
  const colName = findIdx(['driver name', 'drivername', 'ชื่อคนขับ', 'ชื่อพนักงาน']);
  const colPlate = findIdx(['vehicle plate', 'plate', 'ทะเบียนรถ', 'ป้ายทะเบียน']);
  for (let i = 1; i < driversValues.length; i++) {
    const r = driversValues[i] || [];
    const id = colId >= 0 ? cleanCell(r[colId]) : '';
    const name = colName >= 0 ? cleanCell(r[colName]) : '';
    const plate = colPlate >= 0 ? cleanCell(r[colPlate]) : '';
    const label = [plate, name].filter(Boolean).join(' · ');
    if (!label) continue;
    if (id) map.set(id.toUpperCase().replace(/[\s\-_/]+/g, ''), label);
    if (plate) map.set(plate.toUpperCase().replace(/[\s\-_/]+/g, ''), label);
  }
  return map;
}

function formatDriverDisplay(
  rawDriver: string,
  driverNameFromPod: string,
  vehiclePlateFromPod: string,
  driverMap: Map<string, string>
): string {
  const podLabel = [cleanCell(vehiclePlateFromPod), cleanCell(driverNameFromPod)].filter(Boolean).join(' · ');
  if (podLabel) return podLabel;
  const cleanDriver = cleanCell(rawDriver);
  if (!cleanDriver) return '';
  const mapped = driverMap.get(cleanDriver.toUpperCase().replace(/[\s\-_/]+/g, ''));
  return mapped || cleanDriver;
}

function findHeaderCol(headers: string[], keywords: string[], fallback: number): number {
  for (const k of keywords) {
    const idx = headers.findIndex((h) => h === k);
    if (idx !== -1) return idx;
  }
  for (const k of keywords) {
    const idx = headers.findIndex((h) => h.includes(k));
    if (idx !== -1) return idx;
  }
  return fallback;
}

interface VerifiedOrderBundle {
  targets: ResolvedSystemTargets;
  orderQuery: string;
  lookupKey: string;
  matchedPlanRows: any[][];
  matchedCompletedJobs: Array<{
    jobId: string;
    jobType: string;
    customerName: string;
    phone: string;
    address: string;
    district: string;
    sku: string;
    qty350: number;
    qty600: number;
    qty1500: number;
    purchaseDate: unknown;
    driver: string;
    status: string;
    deliveredDate: unknown;
    deliveredTime: unknown;
    photoReceipt: string;
    photoProduct: string;
    photoLocation: string;
  }>;
  matchedActiveJobs: Array<{
    jobId: string;
    jobType: string;
    customerName: string;
    phone: string;
    address: string;
    district: string;
    sku: string;
    qty350: number;
    qty600: number;
    qty1500: number;
    purchaseDate: unknown;
    driver: string;
    status: string;
    deliveredDate: unknown;
    deliveredTime: unknown;
    photoReceipt: string;
    photoProduct: string;
    photoLocation: string;
  }>;
  matchedPods: Array<{
    orderNumber: string;
    platform: string;
    recipientName: string;
    phone: string;
    district: string;
    postalCode: string;
    address: string;
    itemsSummary: string;
    skuSummary: string;
    totalPacks: number;
    driverName: string;
    vehiclePlate: string;
    assignedRoute: string;
    status: string;
    photoProductUrl: string;
    photoReceiptUrl: string;
    photoLocationUrl: string;
    deliveredAt: string;
    deliveredDateDisplay: string;
    deliveredTimeDisplay: string;
    updatedAt: string;
    planDate: string;
  }>;
  matchedSalesRows: Array<{
    orderNumber: string;
    date: unknown;
    time: unknown;
    customerName: string;
    phone: string;
    deliveryDate: unknown;
    itemName: string;
    quantity: number;
    mapsOrAddress: string;
    status: string;
    updatedAt: unknown;
  }>;
  productNameMap: Map<string, { name: string; unit: string }>;
  driverMap: Map<string, string>;
  bestStatus: { status: PublicTrackingStatus; label: string };
}

async function resolveVerifiedOrderBundle(
  rawOrderNumber: string,
  rawVerifyCode: string,
  rawToken: string,
  clientIp: string
): Promise<
  | { ok: true; bundle: VerifiedOrderBundle }
  | { ok: false; code: 'INVALID_INPUT' | 'RATE_LIMITED' | 'NOT_FOUND' | 'SERVER_ERROR'; error: string }
> {
  if (!checkPublicTrackRateLimit(clientIp)) {
    return {
      ok: false,
      code: 'RATE_LIMITED',
      error: 'มีการค้นหาถี่เกินไป กรุณารอสักครู่แล้วลองใหม่อีกครั้ง',
    };
  }

  const orderQuery = cleanCell(rawOrderNumber);
  const verifyDigits = cleanCell(rawVerifyCode).replace(/\D/g, '');
  const cleanToken = cleanCell(rawToken);
  const lookupKey = normalizeOrderLookupKey(orderQuery);

  if (!lookupKey || lookupKey.length < 3 || lookupKey.length > 80) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      error: 'กรุณากรอกเลขที่คำสั่งซื้อให้ถูกต้อง',
    };
  }

  const tokenValid = cleanToken ? verifyTrackingToken(orderQuery, cleanToken) : false;
  const isVerifyDigitsValid = /^\d{4,5}$/.test(verifyDigits);

  if (!tokenValid && !isVerifyDigitsValid) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      error: cleanToken
        ? 'ลิงก์ติดตามพัสดุหมดอายุหรือไม่ถูกต้อง กรุณากรอกเบอร์โทร 4 ตัวท้ายเพื่อตรวจสอบ'
        : 'กรุณากรอกเบอร์โทรศัพท์ 4 ตัวท้าย (หรือรหัสไปรษณีย์ 5 หลักกรณีเบอร์ถูกปิดบัง)',
    };
  }

  try {
    const targets = await resolveSystemTargets();
    const {
      planRows,
      completedJobsRows,
      activeJobsRows,
      podRows,
      driversRows,
      ordersRows,
      productsRows,
    } = await fetchTrackingDatasetsFastOrFallback(targets, orderQuery.replace(/^#+/, '').trim());

    const productNameMap = buildProductNameMap(productsRows);
    const driverMap = buildDriverNameMap(driversRows);

    // 1. Collect matching OnlineDeliveryPlan rows
    const matchedPlanRows: any[][] = [];
    for (let i = 1; i < planRows.length; i++) {
      const r = planRows[i] || [];
      if (normalizeOrderLookupKey(r[1]) === lookupKey) {
        matchedPlanRows.push(r);
      }
    }

    // 2. Collect matching Completed_Jobs & Jobs rows (dynamic header mapping)
    const matchJobTabRows = (tabValues: any[][]) => {
      const results: VerifiedOrderBundle['matchedCompletedJobs'] = [];
      if (tabValues.length <= 1) return results;
      const headers = (tabValues[0] || []).map((h) => cleanCell(h).toLowerCase().replace(/[\s_-]+/g, ' '));
      const cJobId = findHeaderCol(headers, ['job id', 'jobid', 'order id', 'เลขออเดอร์'], 0);
      const cJobType = findHeaderCol(headers, ['job type', 'channel', 'platform', 'ช่องทาง'], 1);
      const cCust = findHeaderCol(headers, ['customer name', 'customer', 'ชื่อลูกค้า'], 2);
      const cPhone = findHeaderCol(headers, ['customer phone', 'phone', 'เบอร์โทร'], 3);
      const cAddr = findHeaderCol(headers, ['delivery address', 'address', 'ที่อยู่'], 4);
      const cDistrict = findHeaderCol(headers, ['district', 'เขต', 'อำเภอ'], 5);
      const cSku = findHeaderCol(headers, ['sku', 'รหัสสินค้า'], 7);
      const cQ350 = findHeaderCol(headers, ['quantity 350 ml', 'qty 350 ml', '350 ml', '350ml'], -1);
      const cQ600 = findHeaderCol(headers, ['quantity 600 ml', 'qty 600 ml', '600 ml', '600ml'], -1);
      const cQ1500 = findHeaderCol(headers, ['quantity 1500 ml', 'qty 1500 ml', '1500 ml', '1500ml'], -1);
      const cPurchase = findHeaderCol(headers, ['purchase date', 'order date', 'วันที่สั่งซื้อ'], -1);
      const cDriver = findHeaderCol(headers, ['driver', 'คนขับ', 'ทะเบียนรถ'], -1);
      const cStatus = findHeaderCol(headers, ['status', 'สถานะ'], -1);
      const cDelDate = findHeaderCol(headers, ['delivered date', 'วันที่จัดส่ง'], -1);
      const cDelTime = findHeaderCol(headers, ['delivered time', 'เวลาจัดส่ง'], -1);
      const cPhotoReceipt = findHeaderCol(headers, ['photo receipt', 'ใบเสร็จ'], -1);
      const cPhotoProduct = findHeaderCol(headers, ['photo product', 'รูปสินค้า'], -1);
      const cPhotoLocation = findHeaderCol(headers, ['photo location', 'รูปสถานที่'], -1);

      for (let i = 1; i < tabValues.length; i++) {
        const r = tabValues[i] || [];
        const jId = cleanCell(r[cJobId]);
        if (normalizeOrderLookupKey(jId) !== lookupKey) continue;
        results.push({
          jobId: jId,
          jobType: cleanCell(r[cJobType]),
          customerName: cleanCell(r[cCust]),
          phone: cleanCell(r[cPhone]),
          address: cleanCell(r[cAddr]),
          district: cDistrict >= 0 ? cleanCell(r[cDistrict]) : '',
          sku: cSku >= 0 ? cleanCell(r[cSku]) : '',
          qty350: cQ350 >= 0 ? Number(r[cQ350]) || 0 : 0,
          qty600: cQ600 >= 0 ? Number(r[cQ600]) || 0 : 0,
          qty1500: cQ1500 >= 0 ? Number(r[cQ1500]) || 0 : 0,
          purchaseDate: cPurchase >= 0 ? r[cPurchase] : '',
          driver: cDriver >= 0 ? cleanCell(r[cDriver]) : '',
          status: cStatus >= 0 ? cleanCell(r[cStatus]) : '',
          deliveredDate: cDelDate >= 0 ? r[cDelDate] : '',
          deliveredTime: cDelTime >= 0 ? r[cDelTime] : '',
          photoReceipt: cPhotoReceipt >= 0 ? cleanCell(r[cPhotoReceipt]) : '',
          photoProduct: cPhotoProduct >= 0 ? cleanCell(r[cPhotoProduct]) : '',
          photoLocation: cPhotoLocation >= 0 ? cleanCell(r[cPhotoLocation]) : '',
        });
      }
      return results;
    };

    const matchedCompletedJobs = matchJobTabRows(completedJobsRows);
    const matchedActiveJobs = matchJobTabRows(activeJobsRows);

    // 3. Collect matching OnlineDeliveryPOD rows
    const matchedPods: VerifiedOrderBundle['matchedPods'] = [];
    for (let i = 1; i < podRows.length; i++) {
      const r = podRows[i] || [];
      if (normalizeOrderLookupKey(r[2]) !== lookupKey) continue;
      matchedPods.push({
        orderNumber: cleanCell(r[2]),
        planDate: cleanCell(r[1]),
        platform: cleanCell(r[4]),
        recipientName: cleanCell(r[5]),
        phone: cleanCell(r[6]),
        address: cleanCell(r[7]),
        district: cleanCell(r[8]),
        postalCode: cleanCell(r[9]),
        skuSummary: cleanCell(r[10]),
        totalPacks: Number(r[14]) || 0,
        itemsSummary: cleanCell(r[15]),
        driverName: cleanCell(r[20]),
        vehiclePlate: cleanCell(r[22]),
        assignedRoute: cleanCell(r[23]),
        status: cleanCell(r[25] || r[24]),
        photoProductUrl: cleanCell(r[27]),
        photoReceiptUrl: cleanCell(r[28]),
        photoLocationUrl: cleanCell(r[29]),
        deliveredAt: cleanCell(r[33]),
        deliveredDateDisplay: cleanCell(r[34]),
        deliveredTimeDisplay: cleanCell(r[35]),
        updatedAt: cleanCell(r[37] || r[33]),
      });
    }

    // 4. Collect matching Orders (Pre-Order / Sales DB) rows
    const matchedSalesRows: VerifiedOrderBundle['matchedSalesRows'] = [];
    if (ordersRows.length > 1) {
      const headers = (ordersRows[0] || []).map((h) => cleanCell(h).toLowerCase());
      const cOrd = findHeaderCol(headers, ['เลขที่ออเดอร์', 'ordernumber', 'order_number', 'เลขที่'], 0);
      const cDate = findHeaderCol(headers, ['วันที่', 'date', 'createddate'], 1);
      const cTime = findHeaderCol(headers, ['เวลา', 'time', 'createdtime'], 2);
      const cCust = findHeaderCol(headers, ['ชื่อลูกค้า', 'customername', 'ลูกค้า'], 5);
      const cPhone = findHeaderCol(headers, ['เบอร์ติดต่อ', 'customerphone', 'phone', 'เบอร์โทร'], 6);
      const cDelDate = findHeaderCol(headers, ['วันที่ต้องการให้ส่ง', 'วันที่นัดส่ง', 'deliverydate'], 7);
      const cItem = findHeaderCol(headers, ['รายการสินค้า', 'itemname', 'ชื่อสินค้า', 'สินค้า'], 8);
      const cQty = findHeaderCol(headers, ['จำนวน', 'quantity', 'qty'], 9);
      const cMaps = findHeaderCol(headers, ['พิกัดแผนที่', 'mapsurl', 'แผนที่', 'ที่อยู่'], 15);
      const cStatus = findHeaderCol(headers, ['สถานะ', 'status'], 16);
      const cUpdated = findHeaderCol(headers, ['อัปเดตล่าสุด', 'updatedat'], 17);

      let lastOrdKey = '';
      for (let i = 1; i < ordersRows.length; i++) {
        const r = ordersRows[i] || [];
        const rawOrd = cleanCell(r[cOrd]);
        const currentOrdKey = rawOrd ? normalizeOrderLookupKey(rawOrd) : lastOrdKey;
        if (rawOrd) lastOrdKey = currentOrdKey;
        if (currentOrdKey !== lookupKey) continue;

        matchedSalesRows.push({
          orderNumber: rawOrd || orderQuery,
          date: r[cDate],
          time: r[cTime],
          customerName: cleanCell(r[cCust]),
          phone: cleanCell(r[cPhone]),
          deliveryDate: r[cDelDate],
          itemName: cleanCell(r[cItem]),
          quantity: Math.max(1, parseInt(cleanCell(r[cQty]).replace(/[^0-9]/g, ''), 10) || 1),
          mapsOrAddress: cleanCell(r[cMaps]),
          status: cleanCell(r[cStatus]),
          updatedAt: r[cUpdated],
        });
      }
    }

    const totalMatches =
      matchedPlanRows.length +
      matchedCompletedJobs.length +
      matchedActiveJobs.length +
      matchedPods.length +
      matchedSalesRows.length;

    if (totalMatches === 0) {
      return {
        ok: false,
        code: 'NOT_FOUND',
        error: 'ไม่พบข้อมูลคำสั่งซื้อ หรือรหัสยืนยันไม่ถูกต้อง',
      };
    }

    // Verify access via Signed Token OR Phone Last-4 OR (Masked-phone only) 5-digit Postal Code
    if (!tokenValid) {
      const phoneCandidates: string[] = [
        ...matchedPlanRows.map((r) => cleanCell(r[4])),
        ...matchedCompletedJobs.map((j) => j.phone),
        ...matchedActiveJobs.map((j) => j.phone),
        ...matchedPods.map((p) => p.phone),
        ...matchedSalesRows.map((o) => o.phone),
      ];

      let verified = false;
      if (verifyDigits.length === 4) {
        verified = phoneMatchesLast4(phoneCandidates, verifyDigits);
      } else if (verifyDigits.length === 5 && !hasVerifiablePhone(phoneCandidates)) {
        const postalAndAddressCandidates: string[] = [
          ...matchedPlanRows.flatMap((r) => [cleanCell(r[7]), cleanCell(r[5])]),
          ...matchedCompletedJobs.map((j) => j.address),
          ...matchedActiveJobs.map((j) => j.address),
          ...matchedPods.flatMap((p) => [p.postalCode, p.address]),
          ...matchedSalesRows.map((o) => o.mapsOrAddress),
        ];
        verified = postalMatchesCode(postalAndAddressCandidates, verifyDigits);
      }

      if (!verified) {
        // Uniform error message to prevent order-ID enumeration
        return {
          ok: false,
          code: 'NOT_FOUND',
          error: 'ไม่พบข้อมูลคำสั่งซื้อ หรือเบอร์โทรศัพท์ 4 ตัวท้ายไม่ถูกต้อง',
        };
      }
    }

    // Choose best merged status across all matched sources (with real-world active job inference)
    const candidateStatuses: Array<{ status: PublicTrackingStatus; label: string }> = [];
    for (const r of matchedPlanRows) {
      const classified = classifyPublicStatus(cleanCell(r[16]));
      const hasAssignedRouteOrDriver = Boolean(cleanCell(r[14]) || cleanCell(r[15]));
      if (classified.status === 'pending' && hasAssignedRouteOrDriver) {
        candidateStatuses.push({
          status: 'confirmed',
          label: 'จัดเตรียมสินค้าและจัดสายจัดส่งแล้ว',
        });
      } else {
        candidateStatuses.push(classified);
      }
    }
    for (const j of matchedCompletedJobs) {
      candidateStatuses.push(classifyPublicStatus(j.status || 'จัดส่งสำเร็จ'));
    }
    for (const j of matchedActiveJobs) {
      if (!cleanCell(j.status)) {
        // Active row in `Jobs` tab with blank status: if driver assigned -> delivering, else confirmed
        if (cleanCell(j.driver)) {
          candidateStatuses.push({ status: 'delivering', label: 'กำลังจัดส่ง' });
        } else {
          candidateStatuses.push({
            status: 'confirmed',
            label: 'จัดเตรียมสินค้าและรอรถเข้ารับ',
          });
        }
      } else {
        candidateStatuses.push(classifyPublicStatus(j.status));
      }
    }
    for (const p of matchedPods) {
      candidateStatuses.push(classifyPublicStatus(p.status));
    }
    for (const o of matchedSalesRows) {
      candidateStatuses.push(classifyPublicStatus(o.status));
    }

    const bestStatus = candidateStatuses.sort(
      (a, b) => statusPriority(b.status) - statusPriority(a.status)
    )[0] || { status: 'pending' as PublicTrackingStatus, label: 'รอจัดเตรียมสินค้า' };

    return {
      ok: true,
      bundle: {
        targets,
        orderQuery,
        lookupKey,
        matchedPlanRows,
        matchedCompletedJobs,
        matchedActiveJobs,
        matchedPods,
        matchedSalesRows,
        productNameMap,
        driverMap,
        bestStatus,
      },
    };
  } catch (err: any) {
    return {
      ok: false,
      code: 'SERVER_ERROR',
      error: err?.message || 'ไม่สามารถเชื่อมต่อข้อมูลติดตามพัสดุได้ชั่วคราว กรุณาลองใหม่อีกครั้ง',
    };
  }
}

export async function lookupPublicTracking(
  rawOrderNumber: string,
  rawVerifyCode: string,
  clientIp = 'unknown',
  rawToken = ''
): Promise<PublicTrackResponse> {
  const verifiedRes = await resolveVerifiedOrderBundle(
    rawOrderNumber,
    rawVerifyCode,
    rawToken,
    clientIp
  );
  if (!('bundle' in verifiedRes)) {
    return {
      success: false,
      code: verifiedRes.code,
      error: verifiedRes.error,
    };
  }

  const {
    targets,
    orderQuery,
    matchedPlanRows,
    matchedCompletedJobs,
    matchedActiveJobs,
    matchedPods,
    matchedSalesRows,
    productNameMap,
    driverMap,
    bestStatus,
  } = verifiedRes.bundle;

  const primaryPlan = matchedPlanRows[0];
  const primaryCompleted = matchedCompletedJobs[0];
  const primaryActive = matchedActiveJobs[0];
  const primaryPod = matchedPods[0];
  const primarySales = matchedSalesRows[0];

  const displayOrderNumber =
    cleanCell(primaryPlan?.[1]) ||
    primaryCompleted?.jobId ||
    primaryPod?.orderNumber ||
    primaryActive?.jobId ||
    primarySales?.orderNumber ||
    orderQuery;

  const rawCustomerName =
    primaryCompleted?.customerName ||
    primaryPod?.recipientName ||
    cleanCell(primaryPlan?.[3]) ||
    primaryActive?.customerName ||
    primarySales?.customerName ||
    '';

  const rawPlatform =
    cleanCell(primaryPlan?.[2]) ||
    primaryPod?.platform ||
    primaryCompleted?.jobType ||
    primaryActive?.jobType ||
    '';

  const isPreOrderOnly =
    matchedPlanRows.length === 0 &&
    matchedCompletedJobs.length === 0 &&
    matchedActiveJobs.length === 0 &&
    matchedPods.length === 0 &&
    matchedSalesRows.length > 0;

  const channelLabel = formatChannelLabel(rawPlatform, displayOrderNumber, isPreOrderOnly);

  const destinationSummary = buildSafeDestinationSummary(
    cleanCell(primaryPlan?.[6]) ||
      primaryPod?.district ||
      primaryCompleted?.district ||
      primaryActive?.district,
    cleanCell(primaryPlan?.[7]) || primaryPod?.postalCode,
    cleanCell(primaryPlan?.[5]) ||
      primaryPod?.address ||
      primaryCompleted?.address ||
      primarySales?.mapsOrAddress
  );

  const orderedAtDisplay =
    normalizeDisplayDateTime(primaryCompleted?.purchaseDate) ||
    normalizeDisplayDateTime(primaryActive?.purchaseDate) ||
    normalizeDisplayDateTime(primaryPlan?.[13]) ||
    (primarySales
      ? [
          normalizeDisplayDateTime(primarySales.date),
          normalizeDisplayDateTime(primarySales.time),
        ]
          .filter(Boolean)
          .join(' ')
      : '');

  const plannedDeliveryDisplay =
    normalizeDisplayDateTime(primaryPlan?.[0]) ||
    normalizeDisplayDateTime(primaryPod?.planDate) ||
    normalizeDisplayDateTime(primarySales?.deliveryDate);

  const deliveredAtDisplay =
    [primaryPod?.deliveredDateDisplay, primaryPod?.deliveredTimeDisplay].filter(Boolean).join(' ') ||
    normalizeDisplayDateTime(primaryPod?.deliveredAt) ||
    [
      normalizeDisplayDateTime(primaryCompleted?.deliveredDate),
      normalizeDisplayDateTime(primaryCompleted?.deliveredTime),
    ]
      .filter(Boolean)
      .join(' ');

  const updatedAtDisplay =
    normalizeDisplayDateTime(primaryPod?.updatedAt) ||
    normalizeDisplayDateTime(primaryPlan?.[17]) ||
    normalizeDisplayDateTime(primarySales?.updatedAt);

  const routeDisplay = cleanCell(primaryPlan?.[14]) || primaryPod?.assignedRoute || '';
  const driverDisplay = formatDriverDisplay(
    cleanCell(primaryPlan?.[15]) || primaryCompleted?.driver || primaryActive?.driver,
    primaryPod?.driverName || '',
    primaryPod?.vehiclePlate || '',
    driverMap
  );

  // Build safe product item list
  const items: PublicTrackingItem[] = [];

  if (matchedPlanRows.length > 0) {
    for (const r of matchedPlanRows) {
      const sku = cleanCell(r[9]);
      const rawName = cleanCell(r[8]);
      const catalogHit = sku ? productNameMap.get(sku.toUpperCase()) : undefined;
      const qty = Math.max(1, parseInt(cleanCell(r[10]).replace(/[^0-9]/g, ''), 10) || 1);
      items.push({
        name: catalogHit?.name || rawName || sku || 'สินค้า',
        sku: sku || undefined,
        quantity: qty,
        unit: catalogHit?.unit || 'แพ็ค',
      });
    }
  } else if (matchedCompletedJobs.length > 0 || matchedActiveJobs.length > 0) {
    const job = primaryCompleted || primaryActive!;
    if (job.qty350 > 0) items.push({ name: 'น้ำแร่ธรรมชาติ IORA 350 มล.', quantity: job.qty350, unit: 'แพ็ค' });
    if (job.qty600 > 0) items.push({ name: 'น้ำแร่ธรรมชาติ IORA 600 มล.', quantity: job.qty600, unit: 'แพ็ค' });
    if (job.qty1500 > 0) items.push({ name: 'น้ำแร่ธรรมชาติ IORA 1,500 มล.', quantity: job.qty1500, unit: 'แพ็ค' });
    if (items.length === 0 && job.sku) {
      const catalogHit = productNameMap.get(job.sku.toUpperCase());
      items.push({
        name: catalogHit?.name || job.sku,
        sku: job.sku,
        quantity: 1,
        unit: catalogHit?.unit || 'แพ็ค',
      });
    }
  } else if (primaryPod) {
    items.push({
      name: primaryPod.itemsSummary || primaryPod.skuSummary || 'สินค้าตามคำสั่งซื้อ',
      sku: primaryPod.skuSummary || undefined,
      quantity: Math.max(1, primaryPod.totalPacks || 1),
      unit: 'แพ็ค',
    });
  } else if (matchedSalesRows.length > 0) {
    for (const o of matchedSalesRows) {
      if (!o.itemName || o.itemName === '-') continue;
      const isFreebie = o.itemName.includes('แถม');
      const cleanedItemName = o.itemName
        .replace(/^(\[แถมฟรี\]|\(แถมฟรี\)|\[แถม\]|\(แถม\)|แถมฟรี:\s*|ของแถม:\s*)/i, '')
        .trim();
      items.push({
        name: cleanedItemName || o.itemName,
        quantity: o.quantity,
        unit: 'แพ็ค',
        isFreebie,
      });
    }
  }

  const totalQuantity = items.reduce((sum, it) => sum + (it.quantity || 0), 0);

  // Instant POD photos ONLY (direct URLs or warm cache) — never block main response on Drive path scan!
  let photos: PublicTrackingPhoto[] = [];
  let hasPendingPhotos = false;
  if (bestStatus.status === 'completed') {
    const photoProduct = primaryPod?.photoProductUrl || primaryCompleted?.photoProduct || '';
    const photoReceipt = primaryPod?.photoReceiptUrl || primaryCompleted?.photoReceipt || '';
    const photoLocation = primaryPod?.photoLocationUrl || primaryCompleted?.photoLocation || '';

    const instant = getInstantPublicPodPhotos(targets, [
      { key: 'product', label: 'ภาพสินค้าที่จัดส่ง', value: photoProduct },
      { key: 'receipt', label: 'ภาพใบรับสินค้า / บิล', value: photoReceipt },
      { key: 'location', label: 'ภาพจุดรับมอบสินค้า', value: photoLocation },
    ]);
    photos = instant.photos;
    hasPendingPhotos = instant.hasPendingPhotos;
  }

  const timeline = buildTimeline(bestStatus.status, {
    hasRouteOrDriver: Boolean(routeDisplay || driverDisplay),
    orderedAtDisplay,
    plannedDeliveryDisplay,
    deliveredAtDisplay,
    updatedAtDisplay,
  });

  return {
    success: true,
    data: {
      orderNumber: displayOrderNumber,
      channelLabel,
      sourceType: isPreOrderOnly ? 'preorder' : 'online',
      status: bestStatus.status,
      statusLabel: bestStatus.label,
      customerDisplayName: maskCustomerName(rawCustomerName),
      destinationSummary,
      orderedAtDisplay,
      plannedDeliveryDisplay,
      deliveredAtDisplay,
      updatedAtDisplay,
      routeDisplay,
      driverDisplay,
      items,
      totalQuantity,
      timeline,
      photos,
      hasPendingPhotos,
    },
  };
}

/**
 * Decoupled endpoint helper: resolves Drive-path POD photos ONLY after re-verifying
 * the caller's orderNumber + phone/postal/signed-token on the server.
 */
export async function lookupPublicTrackingPhotos(
  rawOrderNumber: string,
  rawVerifyCode: string,
  rawToken: string,
  clientIp = 'unknown'
): Promise<PublicTrackPhotosResponse> {
  const verifiedRes = await resolveVerifiedOrderBundle(
    rawOrderNumber,
    rawVerifyCode,
    rawToken,
    clientIp
  );
  if (!('bundle' in verifiedRes)) {
    return {
      success: false,
      code: verifiedRes.code,
      error: verifiedRes.error,
    };
  }

  const { targets, matchedCompletedJobs, matchedPods, bestStatus } = verifiedRes.bundle;
  if (bestStatus.status !== 'completed') {
    return { success: true, photos: [] };
  }

  const primaryPod = matchedPods[0];
  const primaryCompleted = matchedCompletedJobs[0];
  const photoProduct = primaryPod?.photoProductUrl || primaryCompleted?.photoProduct || '';
  const photoReceipt = primaryPod?.photoReceiptUrl || primaryCompleted?.photoReceipt || '';
  const photoLocation = primaryPod?.photoLocationUrl || primaryCompleted?.photoLocation || '';

  const photos = await resolvePublicPodPhotos(targets, [
    { key: 'product', label: 'ภาพสินค้าที่จัดส่ง', value: photoProduct },
    { key: 'receipt', label: 'ภาพใบรับสินค้า / บิล', value: photoReceipt },
    { key: 'location', label: 'ภาพจุดรับมอบสินค้า', value: photoLocation },
  ]);

  return { success: true, photos };
}

/**
 * Mints an HMAC-signed 1-click tracking token ONLY if the caller proves knowledge
 * of the order's actual phone last-4 (or 5-digit postal code for masked phones).
 */
export async function mintPublicTrackingToken(
  rawOrderNumber: string,
  rawVerifyCode: string,
  clientIp = 'unknown'
): Promise<PublicTrackLinkResponse> {
  const verifiedRes = await resolveVerifiedOrderBundle(
    rawOrderNumber,
    rawVerifyCode,
    '',
    clientIp
  );
  if (!('bundle' in verifiedRes)) {
    return {
      success: false,
      code: verifiedRes.code,
      error: verifiedRes.error,
    };
  }
  const token = signTrackingToken(verifiedRes.bundle.orderQuery);
  return { success: true, token };
}

// ============================================================================
// Unified Self-Contained Vercel Serverless Handler (ZERO relative imports!)
// Handles:
//   - GET  /api/public/track?orderNumber=...&phoneLast4=...&k=...
//   - POST /api/public/track?action=photos  (and rewrite from /api/public/track-photos)
//   - POST /api/public/track?action=link    (and rewrite from /api/public/track-link)
// ============================================================================
interface VercelApiRequest {
  method?: string;
  url?: string;
  query?: Record<string, string | string[] | undefined>;
  body?: unknown;
  headers?: Record<string, string | string[] | undefined>;
}

interface VercelApiResponse {
  statusCode?: number;
  setHeader?: (name: string, value: string) => void;
  status?: (code: number) => VercelApiResponse;
  json?: (body: unknown) => void;
  end?: (chunk?: string) => void;
}

function sendVercelJson(res: VercelApiResponse, statusCode: number, body: unknown) {
  res.setHeader?.("Content-Type", "application/json; charset=utf-8");
  res.setHeader?.("Cache-Control", "no-store");
  if (typeof res.status === "function" && typeof res.json === "function") {
    res.status(statusCode).json(body);
    return;
  }
  res.statusCode = statusCode;
  res.end?.(JSON.stringify(body));
}

function pickVercelQueryParam(
  query: Record<string, string | string[] | undefined> | undefined,
  key: string
): string {
  const val = query?.[key];
  if (Array.isArray(val)) return String(val[0] || "");
  return typeof val === "string" ? val : "";
}

function parseVercelBody(raw: unknown): Record<string, any> {
  if (!raw) return {};
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw) || {};
    } catch {
      return {};
    }
  }
  if (typeof raw === "object") return raw as Record<string, any>;
  return {};
}

function getVercelClientIp(req: VercelApiRequest): string {
  const fwd = req.headers?.["x-forwarded-for"];
  const first = Array.isArray(fwd) ? fwd[0] : fwd;
  if (first) return String(first).split(",")[0].trim();
  const realIp = req.headers?.["x-real-ip"];
  return (Array.isArray(realIp) ? realIp[0] : realIp) || "unknown";
}

function statusCodeForError(code?: string): number {
  if (code === "RATE_LIMITED") return 429;
  if (code === "INVALID_INPUT") return 400;
  if (code === "SERVER_ERROR") return 500;
  return 404;
}

export default async function handler(req: VercelApiRequest, res: VercelApiResponse) {
  if (req.method === "OPTIONS") {
    return sendVercelJson(res, 200, { ok: true });
  }

  const clientIp = getVercelClientIp(req);

  try {
    if (req.method === "POST") {
      const body = parseVercelBody(req.body);
      const queryAction = pickVercelQueryParam(req.query, "action").toLowerCase();
      const bodyAction = typeof body.action === "string" ? body.action.toLowerCase() : "";
      const urlStr = String(req.url || "").toLowerCase();
      const mode =
        queryAction ||
        bodyAction ||
        (urlStr.includes("track-photos") ? "photos" : urlStr.includes("track-link") ? "link" : "");

      if (mode === "photos") {
        const orderNumber = typeof body.orderNumber === "string" ? body.orderNumber : "";
        const phoneLast4 = typeof body.phoneLast4 === "string" ? body.phoneLast4 : "";
        const token =
          typeof body.token === "string"
            ? body.token
            : typeof body.k === "string"
              ? body.k
              : "";
        const result = await lookupPublicTrackingPhotos(orderNumber, phoneLast4, token, clientIp);
        if (!result.success) {
          return sendVercelJson(res, statusCodeForError(result.code), result);
        }
        return sendVercelJson(res, 200, result);
      }

      if (mode === "link") {
        const orderNumber = typeof body.orderNumber === "string" ? body.orderNumber : "";
        const verifyCode = typeof body.verifyCode === "string" ? body.verifyCode : "";
        const result = await mintPublicTrackingToken(orderNumber, verifyCode, clientIp);
        if (!result.success) {
          return sendVercelJson(res, statusCodeForError(result.code), result);
        }
        return sendVercelJson(res, 200, result);
      }

      return sendVercelJson(res, 400, {
        success: false,
        code: "INVALID_INPUT",
        error: "Invalid POST action",
      });
    }

    if (req.method && req.method !== "GET") {
      return sendVercelJson(res, 405, { success: false, error: "Method Not Allowed" });
    }

    const orderNumber = pickVercelQueryParam(req.query, "orderNumber");
    const phoneLast4 = pickVercelQueryParam(req.query, "phoneLast4");
    const token = pickVercelQueryParam(req.query, "k");

    const result = await lookupPublicTracking(orderNumber, phoneLast4, clientIp, token);
    if (!result.success) {
      return sendVercelJson(res, statusCodeForError(result.code), result);
    }
    return sendVercelJson(res, 200, result);
  } catch (err: any) {
    return sendVercelJson(res, 500, {
      success: false,
      code: "SERVER_ERROR",
      error:
        typeof err?.message === "string" && err.message.trim()
          ? err.message
          : "ไม่สามารถเชื่อมต่อข้อมูลติดตามพัสดุได้ชั่วคราว กรุณาลองใหม่อีกครั้ง",
    });
  }
}
