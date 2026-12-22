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

const SHORT_URL_CACHE_MAX = 2000;
const SHORT_URL_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const shortUrlCache = new Map<
  string,
  { found: boolean; lat?: number; lng?: number; resolvedUrl?: string; cachedAt: number }
>();

const ALLOWED_MAPS_SHORT_HOSTS = new Set([
  'maps.app.goo.gl',
  'goo.gl',
  'g.co',
  'maps.google.com',
  'maps.google.co.th',
  'www.google.com',
  'www.google.co.th',
  'google.com',
  'google.co.th',
  'consent.google.com',
]);

function isAllowedGoogleMapsUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const host = parsed.hostname.toLowerCase();
    if (!ALLOWED_MAPS_SHORT_HOSTS.has(host)) return null;
    if (parsed.username || parsed.password) return null;
    if (parsed.port && parsed.port !== '443' && parsed.port !== '80') return null;
    return parsed;
  } catch {
    return null;
  }
}

function extractLatLngFromString(input: string): { lat: number; lng: number } | null {
  if (!input) return null;
  let decoded = input;
  try {
    decoded = decodeURIComponent(input);
  } catch {
    decoded = input;
  }

  const bangMatches = Array.from(
    decoded.matchAll(/!3d([+-]?\d+(?:\.\d+)?)!4d([+-]?\d+(?:\.\d+)?)/g)
  );
  for (let i = bangMatches.length - 1; i >= 0; i--) {
    const lat = parseFloat(bangMatches[i][1]);
    const lng = parseFloat(bangMatches[i][2]);
    if (isValidLatLng({ lat, lng }) && !(lat === 0 && lng === 0)) return { lat, lng };
  }

  const qMatch = decoded.match(
    /[?&](?:q|query|ll|destination|daddr|sll|center)=(?:loc:)?([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)/i
  );
  if (qMatch) {
    const lat = parseFloat(qMatch[1]);
    const lng = parseFloat(qMatch[2]);
    if (isValidLatLng({ lat, lng }) && !(lat === 0 && lng === 0)) return { lat, lng };
  }

  const atMatch = decoded.match(/@([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)/);
  if (atMatch) {
    const lat = parseFloat(atMatch[1]);
    const lng = parseFloat(atMatch[2]);
    if (isValidLatLng({ lat, lng }) && !(lat === 0 && lng === 0)) return { lat, lng };
  }

  const staticCenterMatch = decoded.match(
    /staticmap\?[^"'\s]*?center=([+-]?\d+(?:\.\d+)?)(?:%2C|,)([+-]?\d+(?:\.\d+)?)/i
  );
  if (staticCenterMatch) {
    const lat = parseFloat(staticCenterMatch[1]);
    const lng = parseFloat(staticCenterMatch[2]);
    if (isValidLatLng({ lat, lng }) && !(lat === 0 && lng === 0)) return { lat, lng };
  }

  return null;
}

async function resolveSingleGoogleMapsShortUrl(
  rawUrl: string
): Promise<{ found: boolean; lat?: number; lng?: number; resolvedUrl?: string }> {
  const initialParsed = isAllowedGoogleMapsUrl(rawUrl);
  if (!initialParsed) {
    return { found: false };
  }

  // Fast path: coordinates already exist in the URL itself
  const directCoords = extractLatLngFromString(initialParsed.toString());
  if (directCoords) {
    return { found: true, lat: directCoords.lat, lng: directCoords.lng, resolvedUrl: initialParsed.toString() };
  }

  let currentUrl = initialParsed.toString();
  const maxHops = 5;

  for (let hop = 0; hop < maxHops; hop++) {
    const parsedHop = isAllowedGoogleMapsUrl(currentUrl);
    if (!parsedHop) break;

    // Enforce HTTPS for outbound fetches to Google Maps hosts
    if (parsedHop.protocol === 'http:') {
      parsedHop.protocol = 'https:';
      currentUrl = parsedHop.toString();
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    try {
      const response = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; TotalSolutionMapResolver/1.0)',
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
        },
      });

      const locationHeader = response.headers.get('location');
      if (locationHeader && response.status >= 300 && response.status < 400) {
        let nextUrl = '';
        try {
          nextUrl = new URL(locationHeader, currentUrl).toString();
        } catch {
          break;
        }
        const hopCoords = extractLatLngFromString(nextUrl);
        if (hopCoords) {
          return { found: true, lat: hopCoords.lat, lng: hopCoords.lng, resolvedUrl: nextUrl };
        }
        if (!isAllowedGoogleMapsUrl(nextUrl)) {
          break;
        }
        currentUrl = nextUrl;
        continue;
      }

      // Final 200 response: check response URL or bounded HTML snippet for embedded Google Maps coordinates
      const finalCoords = extractLatLngFromString(currentUrl);
      if (finalCoords) {
        return { found: true, lat: finalCoords.lat, lng: finalCoords.lng, resolvedUrl: currentUrl };
      }

      if (response.ok) {
        const text = (await response.text()).slice(0, 65536);
        const bodyCoords = extractLatLngFromString(text);
        if (bodyCoords) {
          return { found: true, lat: bodyCoords.lat, lng: bodyCoords.lng, resolvedUrl: currentUrl };
        }
      }
      break;
    } catch {
      break;
    } finally {
      clearTimeout(timer);
    }
  }

  return { found: false };
}

async function handleResolveShortUrls(body: Record<string, any>, res: ApiResponse) {
  try {
    const rawUrls = Array.isArray(body?.urls) ? body.urls : [];
    if (rawUrls.length === 0) {
      return sendJson(res, 200, { success: true, results: {} });
    }

    const uniqueUrls = Array.from(
      new Set(
        rawUrls
          .map((u: unknown) => String(u || '').trim().slice(0, 512))
          .filter((u: string) => Boolean(u && isAllowedGoogleMapsUrl(u)))
      )
    ).slice(0, 30);

    const results: Record<string, { found: boolean; lat?: number; lng?: number }> = {};

    for (let i = 0; i < uniqueUrls.length; i += 5) {
      const chunk = uniqueUrls.slice(i, i + 5);
      await Promise.all(
        chunk.map(async (url) => {
          const cached = shortUrlCache.get(url);
          if (cached && Date.now() - cached.cachedAt < SHORT_URL_CACHE_TTL_MS) {
            results[url] = cached.found
              ? { found: true, lat: cached.lat, lng: cached.lng }
              : { found: false };
            return;
          }

          const resolved = await resolveSingleGoogleMapsShortUrl(url);
          if (shortUrlCache.size >= SHORT_URL_CACHE_MAX) {
            const oldest = shortUrlCache.keys().next().value;
            if (oldest) shortUrlCache.delete(oldest);
          }
          shortUrlCache.set(url, { ...resolved, cachedAt: Date.now() });
          results[url] = resolved.found
            ? { found: true, lat: resolved.lat, lng: resolved.lng }
            : { found: false };
        })
      );
    }

    return sendJson(res, 200, { success: true, results });
  } catch {
    return sendJson(res, 500, {
      success: false,
      error: 'ไม่สามารถถอดพิกัดจากลิงก์แผนที่ได้ในขณะนี้',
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
  if (action === 'resolve-short-url') {
    return handleResolveShortUrls(body, res);
  }

  return sendJson(res, 400, {
    success: false,
    error: 'Invalid maps action (expected geocode, compute-route, or resolve-short-url)',
  });
}
