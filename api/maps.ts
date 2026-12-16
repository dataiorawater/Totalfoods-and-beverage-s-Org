// Unified Vercel Serverless Function & Express handler for Maps (Geocode + Route):
//   - POST /api/maps?action=geocode
//   - POST /api/maps?action=compute-route
import {
  computeOsrmRouteDirect,
  geocodeThaiAddressDirect,
  isValidLatLng,
} from '../src/utils/freeMapsCore.ts';

interface ApiRequest {
  method?: string;
  query?: Record<string, unknown>;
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

function resolveAction(req: ApiRequest, body: Record<string, any>): string {
  const rawQuery = req.query?.action;
  const queryAction = Array.isArray(rawQuery)
    ? String(rawQuery[0] ?? '').trim()
    : typeof rawQuery === 'string'
      ? rawQuery.trim()
      : '';
  const bodyAction = typeof body.action === 'string' ? body.action.trim() : '';
  return (queryAction || bodyAction).toLowerCase();
}

const GEOCODE_CACHE_MAX = 2000;
const GEOCODE_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const geocodeCache = new Map<
  string,
  { lat: number; lng: number; formattedAddress: string; approximate: boolean; provider: string; cachedAt: number }
>();

const ROUTE_CACHE_MAX = 300;
const ROUTE_CACHE_TTL_MS = 30 * 60 * 1000;
const routeCache = new Map<string, { payload: Record<string, any>; cachedAt: number }>();

async function handleGeocode(body: Record<string, any>, res: ApiResponse) {
  try {
    const rawItems = Array.isArray(body?.addresses)
      ? body.addresses
      : Array.isArray(body?.items)
        ? body.items
        : [];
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
          if (cached && Date.now() - cached.cachedAt < GEOCODE_CACHE_TTL_MS) {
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
            if (geocodeCache.size >= GEOCODE_CACHE_MAX) {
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

async function handleComputeRoute(body: Record<string, any>, res: ApiResponse) {
  try {
    const {
      origin,
      destination,
      intermediates = [],
      optimizeWaypointOrder = false,
    } = body;

    if (!isValidLatLng(origin) || !isValidLatLng(destination)) {
      return sendJson(res, 400, {
        success: false,
        error: 'พิกัดจุดเริ่มต้นหรือจุดหมายปลายทางไม่ถูกต้อง',
      });
    }

    const safeIntermediates = Array.isArray(intermediates)
      ? intermediates.filter(isValidLatLng).slice(0, 80)
      : [];

    const routeCacheKey = JSON.stringify({
      v: 'dist-v2',
      o: [origin.lat.toFixed(5), origin.lng.toFixed(5)],
      d: [destination.lat.toFixed(5), destination.lng.toFixed(5)],
      m: safeIntermediates.map((p) => [p.lat.toFixed(5), p.lng.toFixed(5)]),
      opt: Boolean(optimizeWaypointOrder),
    });

    const cached = routeCache.get(routeCacheKey);
    if (cached && Date.now() - cached.cachedAt < ROUTE_CACHE_TTL_MS) {
      return sendJson(res, 200, cached.payload);
    }

    const payload = await computeOsrmRouteDirect(
      origin,
      destination,
      safeIntermediates,
      Boolean(optimizeWaypointOrder),
      { isServer: true }
    );

    if (!payload.isFallbackStraightLine) {
      if (routeCache.size >= ROUTE_CACHE_MAX) {
        const oldest = routeCache.keys().next().value;
        if (oldest) routeCache.delete(oldest);
      }
      routeCache.set(routeCacheKey, { payload, cachedAt: Date.now() });
    }

    return sendJson(res, 200, payload);
  } catch (err: any) {
    return sendJson(res, 500, {
      success: false,
      error: err?.message || 'เกิดข้อผิดพลาดในการคำนวณเส้นทาง',
    });
  }
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method === 'OPTIONS') {
    return sendJson(res, 200, { ok: true });
  }
  if (req.method !== 'POST') {
    return sendJson(res, 405, { success: false, error: 'Method Not Allowed' });
  }

  const body = parseBody(req.body);
  const action = resolveAction(req, body);

  if (action === 'geocode') {
    return handleGeocode(body, res);
  }
  if (action === 'compute-route') {
    return handleComputeRoute(body, res);
  }

  return sendJson(res, 400, {
    success: false,
    error: 'Invalid maps action (expected geocode or compute-route)',
  });
}
