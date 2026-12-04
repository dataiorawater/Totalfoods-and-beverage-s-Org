import { geocodeThaiAddressDirect } from '../../src/utils/freeMapsCore';

interface ApiRequest {
  method?: string;
  body?: unknown;
}

interface ApiResponse {
  statusCode?: number;
  setHeader?: (name: string, value: string) => void;
  status?: (code: number) => ApiResponse;
  json?: (body: unknown) => void;
  end?: (chunk?: string) => void;
}

function sendJson(res: ApiResponse, statusCode: number, body: unknown) {
  res.setHeader?.('Content-Type', 'application/json; charset=utf-8');
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    res.status(statusCode).json(body);
    return;
  }
  res.statusCode = statusCode;
  res.end?.(JSON.stringify(body));
}

function parseBody(raw: unknown): Record<string, any> {
  if (!raw) return {};
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) || {};
    } catch {
      return {};
    }
  }
  if (typeof raw === 'object') return raw as Record<string, any>;
  return {};
}

// Warm-instance in-memory LRU cache on Vercel serverless
const CACHE_MAX = 2000;
const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const geocodeCache = new Map<
  string,
  { lat: number; lng: number; formattedAddress: string; approximate: boolean; provider: string; cachedAt: number }
>();

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method === 'OPTIONS') {
    return sendJson(res, 200, { ok: true });
  }
  if (req.method !== 'POST') {
    return sendJson(res, 405, { success: false, error: 'Method Not Allowed' });
  }

  try {
    const body = parseBody(req.body);
    const rawItems = Array.isArray(body?.addresses) ? body.addresses : [];
    if (rawItems.length === 0) {
      return sendJson(res, 200, { success: true, results: {} });
    }

    const items: Array<{ key: string; address: string; postalCode?: string }> = rawItems
      .slice(0, 60)
      .map((it: any) => ({
        key: String(it?.key || '').trim(),
        address: String(it?.address || '').trim().slice(0, 400),
        postalCode: String(it?.postalCode || '').trim().slice(0, 20),
      }))
      .filter((it: { key: string; address: string }) => it.key && it.address);

    const results: Record<string, any> = {};

    for (let i = 0; i < items.length; i += 6) {
      const chunk = items.slice(i, i + 6);
      await Promise.all(
        chunk.map(async (item) => {
          const cacheKey = `v3::${item.address.toLowerCase().replace(/\s+/g, ' ').trim()}::${(item.postalCode || '').trim()}`;
          const cached = geocodeCache.get(cacheKey);
          if (cached && Date.now() - cached.cachedAt < CACHE_TTL_MS) {
            results[item.key] = {
              found: true,
              lat: cached.lat,
              lng: cached.lng,
              formattedAddress: cached.formattedAddress,
              approximate: cached.approximate || item.address.includes('****'),
              provider: cached.provider,
            };
            return;
          }

          const hit = await geocodeThaiAddressDirect(item.address, item.postalCode, { isServer: true });
          if (hit) {
            if (geocodeCache.size >= CACHE_MAX) {
              const oldest = geocodeCache.keys().next().value;
              if (oldest) geocodeCache.delete(oldest);
            }
            geocodeCache.set(cacheKey, { ...hit, cachedAt: Date.now() });
            results[item.key] = {
              found: true,
              lat: hit.lat,
              lng: hit.lng,
              formattedAddress: hit.formattedAddress,
              approximate: hit.approximate || item.address.includes('****'),
              provider: hit.provider,
            };
          } else {
            results[item.key] = { found: false, error: 'NOT_FOUND' };
          }
        })
      );
    }

    return sendJson(res, 200, { success: true, results });
  } catch (err: any) {
    return sendJson(res, 500, {
      success: false,
      error: err?.message || 'เกิดข้อผิดพลาดในการแปลงพิกัดที่อยู่',
    });
  }
}
