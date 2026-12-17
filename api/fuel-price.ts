// Unified Vercel Serverless Function & Express handler for daily PTT Diesel retail price
// GET /api/fuel-price?force=0|1
// Uses hardcoded allowlisted HTTPS upstream sources only (no user-supplied URLs).

interface ApiRequest {
  method?: string;
  query?: Record<string, unknown>;
}

interface ApiResponse {
  statusCode?: number;
  setHeader?: (name: string, value: string) => void;
  status?: (code: number) => ApiResponse;
  json?: (body: unknown) => void;
  end?: (chunk?: string) => void;
}

interface FuelPriceSnapshot {
  date: string;
  fuelType: string;
  price: number;
  source: string;
  fetchedAt: string;
  allDieselVariants?: Array<{ name: string; price: number }>;
}

const THAILAND_OFFSET_MS = 7 * 60 * 60 * 1000;
const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes

const CHNWT_OIL_URL = 'https://api.chnwt.dev/thai-oil-api/latest';
const PTTOR_SOAP_URL = 'https://orapiweb.pttor.com/oilservice/OilPrice.asmx';

let cachedEntry: { key: string; snapshot: FuelPriceSnapshot; cachedAt: number } | null = null;

function getTodayBangkokDateIso(): string {
  const bkk = new Date(Date.now() + THAILAND_OFFSET_MS);
  const y = bkk.getUTCFullYear();
  const m = String(bkk.getUTCMonth() + 1).padStart(2, '0');
  const d = String(bkk.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function sendJson(res: ApiResponse, statusCode: number, body: unknown) {
  res.setHeader?.('Content-Type', 'application/json; charset=utf-8');
  res.setHeader?.('Cache-Control', 'no-store');
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    res.status(statusCode).json(body);
    return;
  }
  res.statusCode = statusCode;
  res.end?.(JSON.stringify(body));
}

function parseValidFuelPrice(raw: unknown): number | null {
  const num = Number(String(raw ?? '').replace(/,/g, '').trim());
  if (!Number.isFinite(num)) return null;
  // Reasonable retail fuel price guard (THB/L)
  if (num < 15 || num > 120) return null;
  return Math.round(num * 100) / 100;
}

async function fetchFromChnwtApi(todayIso: string): Promise<FuelPriceSnapshot | null> {
  try {
    const response = await fetch(CHNWT_OIL_URL, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return null;
    const json = (await response.json()) as Record<string, any>;
    const ptt = json?.response?.stations?.ptt;
    if (!ptt || typeof ptt !== 'object') return null;

    const variants: Array<{ name: string; price: number }> = [];
    for (const [k, v] of Object.entries(ptt as Record<string, any>)) {
      const keyLower = k.toLowerCase();
      if (!keyLower.includes('diesel')) continue;
      const p = parseValidFuelPrice(v?.price);
      if (p !== null) {
        variants.push({
          name: typeof v?.name === 'string' && v.name.trim() ? v.name.trim() : k,
          price: p,
        });
      }
    }

    // Prefer standard PTT Diesel / Diesel B7 over premium diesel
    const preferred =
      parseValidFuelPrice(ptt?.diesel?.price) ??
      parseValidFuelPrice(ptt?.diesel_b7?.price) ??
      parseValidFuelPrice(ptt?.diesel_b10?.price) ??
      variants[0]?.price ??
      null;

    if (preferred === null) return null;

    const preferredName =
      (typeof ptt?.diesel?.name === 'string' && ptt.diesel.name.trim()) ||
      (typeof ptt?.diesel_b7?.name === 'string' && ptt.diesel_b7.name.trim()) ||
      'ดีเซล (ปตท.)';

    return {
      date: todayIso,
      fuelType: preferredName,
      price: preferred,
      source: 'ปตท. (PTT Retail Oil Price)',
      fetchedAt: new Date().toISOString(),
      allDieselVariants: variants,
    };
  } catch {
    return null;
  }
}

async function fetchFromPttOrSoap(todayIso: string): Promise<FuelPriceSnapshot | null> {
  try {
    const soapBody = `<?xml version="1.0" encoding="utf-8"?>
<soap:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">
  <soap:Body>
    <CurrentOilPrice xmlns="http://www.pttor.com">
      <Language>TH</Language>
    </CurrentOilPrice>
  </soap:Body>
</soap:Envelope>`;

    const response = await fetch(PTTOR_SOAP_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/xml; charset=utf-8',
        SOAPAction: '"http://www.pttor.com/CurrentOilPrice"',
      },
      body: soapBody,
      signal: AbortSignal.timeout(9000),
    });

    if (!response.ok) return null;
    const xml = await response.text();
    const unescaped = xml
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&');

    const blockRegex = /<DataAccess>([\s\S]*?)<\/DataAccess>/gi;
    const variants: Array<{ name: string; price: number }> = [];
    let standardDiesel: { name: string; price: number } | null = null;
    let match: RegExpExecArray | null = null;

    while ((match = blockRegex.exec(unescaped)) !== null) {
      const block = match[1];
      const prodMatch = block.match(/<PRODUCT>([\s\S]*?)<\/PRODUCT>/i);
      const priceMatch = block.match(/<PRICE>([\s\S]*?)<\/PRICE>/i);
      const productName = (prodMatch?.[1] || '').trim();
      const price = parseValidFuelPrice(priceMatch?.[1]);
      if (!productName || price === null) continue;

      const lower = productName.toLowerCase();
      const isDiesel = lower.includes('ดีเซล') || lower.includes('diesel');
      if (!isDiesel) continue;

      variants.push({ name: productName, price });

      const isPremium = lower.includes('พรีเมี่ยม') || lower.includes('premium') || lower.includes('super');
      if (!isPremium && !standardDiesel) {
        standardDiesel = { name: productName, price };
      }
    }

    const chosen = standardDiesel || variants[0];
    if (!chosen) return null;

    return {
      date: todayIso,
      fuelType: chosen.name,
      price: chosen.price,
      source: 'PTT OR Official',
      fetchedAt: new Date().toISOString(),
      allDieselVariants: variants,
    };
  } catch {
    return null;
  }
}

export default async function fuelPriceHandler(req: ApiRequest, res: ApiResponse) {
  const method = String(req.method || 'GET').toUpperCase();
  if (method !== 'GET') {
    return sendJson(res, 405, { success: false, error: 'Method not allowed' });
  }

  const todayIso = getTodayBangkokDateIso();
  const forceRaw = req.query?.force;
  const forceRefresh =
    forceRaw === '1' || forceRaw === 'true' || (Array.isArray(forceRaw) && forceRaw[0] === '1');

  if (
    !forceRefresh &&
    cachedEntry &&
    cachedEntry.key === todayIso &&
    Date.now() - cachedEntry.cachedAt < CACHE_TTL_MS
  ) {
    return sendJson(res, 200, {
      success: true,
      cached: true,
      ...cachedEntry.snapshot,
    });
  }

  const snapshot =
    (await fetchFromChnwtApi(todayIso)) || (await fetchFromPttOrSoap(todayIso));

  if (!snapshot) {
    return sendJson(res, 502, {
      success: false,
      date: todayIso,
      error: 'ไม่สามารถเชื่อมต่อดึงราคาน้ำมันดีเซล ปตท. ได้ในขณะนี้ กรุณาลองใหม่หรือกรอกราคาด้วยตนเอง',
    });
  }

  cachedEntry = {
    key: todayIso,
    snapshot,
    cachedAt: Date.now(),
  };

  return sendJson(res, 200, {
    success: true,
    cached: false,
    ...snapshot,
  });
}
