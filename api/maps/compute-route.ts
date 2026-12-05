import { computeOsrmRouteDirect, isValidLatLng } from '../../src/utils/freeMapsCore';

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

const ROUTE_CACHE_MAX = 300;
const ROUTE_CACHE_TTL_MS = 30 * 60 * 1000;
const routeCache = new Map<string, { payload: Record<string, any>; cachedAt: number }>();

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method === 'OPTIONS') {
    return sendJson(res, 200, { ok: true });
  }
  if (req.method !== 'POST') {
    return sendJson(res, 405, { success: false, error: 'Method Not Allowed' });
  }

  try {
    const body = parseBody(req.body);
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
