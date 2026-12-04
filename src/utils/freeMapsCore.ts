// ============================================================================
// SHARED FREE GEOCODING (ARCGIS + OSM) & OSRM ROUTING CORE
// Used by:
//   1. server.ts (Dev / Cloud Run)
//   2. api/maps/geocode.ts & api/maps/compute-route.ts (Vercel Serverless)
//   3. OnlineRouteMapView.tsx (Automatic direct browser CORS fallback)
// 100% Free, Zero API Key, No Daily Quota Limits
// ============================================================================

export interface LatLngPoint {
  lat: number;
  lng: number;
}

export interface GeocodeHit {
  lat: number;
  lng: number;
  formattedAddress: string;
  approximate: boolean;
  provider: string;
}

export interface ComputedRoutePayload {
  success: true;
  provider: string;
  isFallbackStraightLine: boolean;
  distanceMeters: number;
  durationSeconds: number;
  coordinates: Array<[number, number]>;
  legs: Array<{ distanceMeters: number; durationSeconds: number }>;
  optimizedIntermediateWaypointIndex: number[] | null;
}

export function isValidLatLng(pt: unknown): pt is LatLngPoint {
  if (!pt || typeof pt !== 'object') return false;
  const p = pt as Record<string, unknown>;
  return (
    typeof p.lat === 'number' &&
    typeof p.lng === 'number' &&
    Number.isFinite(p.lat) &&
    Number.isFinite(p.lng) &&
    p.lat >= -90 &&
    p.lat <= 90 &&
    p.lng >= -180 &&
    p.lng <= 180
  );
}

export function isInThailandBounds(lat: number, lng: number): boolean {
  return lat >= 5.5 && lat <= 20.6 && lng >= 97.2 && lng <= 105.7;
}

export function haversineMeters(a: LatLngPoint, b: LatLngPoint): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Build progressive, deduplicated Thai address search queries.
 * Handles common Thai e-commerce quirks: duplicate subdistrict/district/zip tokens,
 * missing spaces between Thai words and numbers (e.g. "ซอยลาดพร้าว144", "กทม.10240"),
 * stray punctuation (e.g. "ซอย .รามคำแหง 162", "ถนน นน.รามคำแหง", "ซ.สองพี่น้อง ถ.ปู่เจ้าสมิงพราย"),
 * and noisy room/floor/phone/landmark annotations in parentheses.
 */
export function buildThaiAddressQueries(
  rawAddress: string,
  postalCode?: string
): Array<{ q: string; approx: boolean; tier: 'exact' | 'area' | 'zip' }> {
  const zipFromParam = (postalCode || '').replace(/\D/g, '').slice(0, 5);
  const zipFromRaw = (rawAddress.match(/\b(\d{5})\b/) || [])[1] || '';
  const zip = zipFromParam.length === 5 ? zipFromParam : zipFromRaw;

  const normalized = rawAddress
    .replace(/\*+/g, ' ')
    .replace(/\bThailand\b/gi, ' ')
    .replace(/ประเทศไทย/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/(?:โทร|tel|phone|เบอร์)[\s.:]*[\d\-\s]+/gi, ' ')
    .replace(/(?:ชั้น|ห้อง|room|floor|fl\.?|บิล|หมายเหตุ)\s*[:.]?\s*[a-zA-Z0-9ก-๙\-/]+/gi, ' ')
    .replace(/กทม\.?/g, ' กรุงเทพมหานคร ')
    .replace(/กรุงเทพฯ/g, ' กรุงเทพมหานคร ')
    .replace(/(^|\s)ถ\.\s*/g, '$1ถนน')
    .replace(/(^|\s)นน\.\s*/g, '$1ถนน')
    .replace(/(^|\s)ซ\.\s*/g, '$1ซอย')
    .replace(/(^|\s)ต\.\s*/g, '$1ตำบล')
    .replace(/(^|\s)อ\.\s*/g, '$1อำเภอ')
    .replace(/(^|\s)จ\.\s*/g, '$1จังหวัด')
    .replace(/ซอย[\s.]+/g, 'ซอย')
    .replace(/ถนน[\s.]+(?:ถนน|นน\.?)?\s*/g, 'ถนน')
    .replace(/[,()]+/g, ' ')
    .replace(/(แขวง|เขต|ตำบล|อำเภอ|จังหวัด)\s+/g, '$1')
    .replace(/([\u0E00-\u0E7F])(\d)/g, '$1 $2')
    .replace(/(\d)([\u0E00-\u0E7F])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();

  // Deduplicate repeated tokens (e.g. "ตำบลบางหัวเสือ อำเภอพระประแดง ตำบลบางหัวเสือ อำเภอพระประแดง 10130 10130")
  const rawTokens = normalized.split(' ').filter(Boolean);
  const dedupTokens: string[] = [];
  const seenTok = new Set<string>();
  for (const tok of rawTokens) {
    const canonical = tok.replace(/^จังหวัด/, '').toLowerCase();
    if (seenTok.has(canonical)) continue;
    seenTok.add(canonical);
    dedupTokens.push(tok);
  }
  const cleaned = dedupTokens.join(' ').trim();

  const queries: Array<{ q: string; approx: boolean; tier: 'exact' | 'area' | 'zip' }> = [];
  const seen = new Set<string>();
  const addQ = (q: string, approx: boolean, tier: 'exact' | 'area' | 'zip') => {
    const norm = q.replace(/\s+/g, ' ').trim();
    if (!norm || norm.length < 3) return;
    const key = norm.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    queries.push({ q: norm, approx, tier });
  };

  const isMaskedRaw = rawAddress.includes('****');

  const subdistrict = (cleaned.match(/(?:แขวง|ตำบล)[\u0E00-\u0E7F]+/) || [])[0] || '';
  const district = (cleaned.match(/(?:เขต|อำเภอ)[\u0E00-\u0E7F]+/) || [])[0] || '';
  const province =
    (cleaned.match(/(?:จังหวัด[\u0E00-\u0E7F]+|กรุงเทพมหานคร)/) || [])[0] || '';

  const soiMatch = cleaned.match(/ซอย[\u0E00-\u0E7F0-9\-]+(?:\s+\d+(?:\/\d+)?)?/);
  const roadMatch = cleaned.match(/ถนน[\u0E00-\u0E7F0-9\-]+(?:\s+[\u0E00-\u0E7F0-9\-]+)?/);
  const villageMatch = cleaned.match(
    /(?:หมู่บ้าน|คอนโด|อาคาร)[\u0E00-\u0E7F0-9a-zA-Z\-]+(?:\s+[\u0E00-\u0E7F0-9a-zA-Z\-]+)?/
  );

  const subdistrictShort = subdistrict.replace(/^(?:แขวง|ตำบล)/, '');
  const areaTokens = [subdistrict, district, province, zip].filter(Boolean).join(' ');

  if (!isMaskedRaw && cleaned.length >= 4) {
    if (soiMatch) {
      addQ(`${soiMatch[0]} ${subdistrict} ${district} ${province} ${zip}`, false, 'exact');
      if (district) addQ(`${soiMatch[0]} ${district}`, false, 'exact');
    }

    if (roadMatch) {
      const roadName = roadMatch[0].replace(/\s+(?:แขวง|เขต|ตำบล|อำเภอ|จังหวัด).*$/, '').trim();
      if (roadName.length >= 4) {
        addQ(`${roadName} ${subdistrict} ${district} ${province} ${zip}`, false, 'exact');
      }
    }

    if (villageMatch && (district || province)) {
      addQ(`${villageMatch[0]} ${district} ${province} ${zip}`, false, 'exact');
    }

    const withoutHouseNo = cleaned
      .replace(/^(?:เลขที่|บ้านเลขที่)?\s*\d+(?:\/\d+)?(?:\s+หมู่(?:ที่)?\s*\d+)?\s*/i, '')
      .trim();
    if (cleaned.length >= 6) {
      addQ(cleaned, false, 'exact');
    }
    if (withoutHouseNo.length >= 5 && withoutHouseNo !== cleaned) {
      addQ(withoutHouseNo, false, 'exact');
    }
  }

  if (subdistrict && district) {
    addQ(`${subdistrict} ${district} ${province} ${zip}`, true, 'area');
  } else if (subdistrictShort && province) {
    addQ(`${subdistrict} ${province} ${zip}`, true, 'area');
  }
  if (district) {
    addQ(`${district} ${province} ${zip}`, true, 'area');
  } else if (areaTokens) {
    addQ(areaTokens, true, 'area');
  }

  if (zip && /^\d{5}$/.test(zip)) {
    addQ(`${zip} Thailand`, true, 'zip');
    addQ(zip, true, 'zip');
  }

  return queries;
}

const PRECISE_ARCGIS_TYPES = new Set([
  'pointaddress',
  'subaddress',
  'streetaddress',
  'streetaddressext',
  'streetint',
  'streetname',
  'poi',
  'distancemarker',
]);

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 6500): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function queryArcGisThailand(
  q: string,
  approxDefault = false
): Promise<GeocodeHit | null> {
  try {
    const url = new URL(
      'https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates'
    );
    url.searchParams.set('f', 'json');
    url.searchParams.set('SingleLine', q);
    url.searchParams.set('countryCode', 'THA');
    url.searchParams.set('maxLocations', '1');
    url.searchParams.set('outFields', 'Match_addr,Addr_type');

    const aRes = await fetchWithTimeout(url.toString(), { method: 'GET' }, 6500);
    if (!aRes.ok) return null;
    const aJson = (await aRes.json()) as any;
    const cand = Array.isArray(aJson?.candidates) ? aJson.candidates[0] : null;
    if (!cand || !cand.location) return null;

    const lat = Number(cand.location.y);
    const lng = Number(cand.location.x);
    const score = Number(cand.score || 0);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !isInThailandBounds(lat, lng)) {
      return null;
    }
    if (score < 60) return null;

    const addrType = String(cand.attributes?.Addr_type || '').toLowerCase();
    const isPrecise = PRECISE_ARCGIS_TYPES.has(addrType) && score >= 75;
    return {
      lat,
      lng,
      formattedAddress: String(cand.attributes?.Match_addr || cand.address || q),
      approximate: approxDefault || !isPrecise,
      provider: 'arcgis',
    };
  } catch {
    return null;
  }
}

export async function queryNominatimThailand(
  q: string,
  approxDefault = false,
  isServer = false
): Promise<GeocodeHit | null> {
  try {
    const url = new URL('https://nominatim.openstreetmap.org/search');
    url.searchParams.set('format', 'json');
    url.searchParams.set('countrycodes', 'th');
    url.searchParams.set('accept-language', 'th');
    url.searchParams.set('limit', '1');
    url.searchParams.set('q', q);

    const headers: Record<string, string> = isServer
      ? { 'User-Agent': 'IORA-Delivery-Route-Planner/1.0 (logistics-planning)' }
      : {};

    const nRes = await fetchWithTimeout(url.toString(), { method: 'GET', headers }, 4500);
    if (!nRes.ok) return null;
    const nJson = (await nRes.json()) as any[];
    if (!Array.isArray(nJson) || nJson.length === 0) return null;
    const first = nJson[0];
    const lat = Number(first.lat);
    const lng = Number(first.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !isInThailandBounds(lat, lng)) {
      return null;
    }
    const addType = String(first.addresstype || first.type || '').toLowerCase();
    const isBroad =
      approxDefault ||
      ['postcode', 'city', 'province', 'state', 'county', 'administrative'].includes(addType);
    return {
      lat,
      lng,
      formattedAddress: String(first.display_name || q),
      approximate: isBroad,
      provider: 'nominatim',
    };
  } catch {
    return null;
  }
}

/**
 * Resolves a single Thai address to coordinates using ArcGIS World Geocoder (primary, zero-key, CORS-safe)
 * with progressive Soi -> Road -> Village -> Subdistrict -> District -> PostalCode cascade
 * and OSM Nominatim backup.
 */
export async function geocodeThaiAddressDirect(
  rawAddress: string,
  postalCode?: string,
  options?: { isServer?: boolean }
): Promise<GeocodeHit | null> {
  const candidates = buildThaiAddressQueries(rawAddress, postalCode);
  const exactCands = candidates.filter((c) => c.tier === 'exact');
  const areaCands = candidates.filter((c) => c.tier === 'area');
  const zipCands = candidates.filter((c) => c.tier === 'zip');

  let hit: GeocodeHit | null = null;
  let broadFallbackHit: GeocodeHit | null = null;

  // Tier 1: Exact Soi / Road / Village / Clean full address via ArcGIS
  for (const cand of exactCands.slice(0, 4)) {
    const aHit = await queryArcGisThailand(cand.q, false);
    if (aHit && !aHit.approximate) {
      hit = aHit;
      break;
    }
    if (aHit && !broadFallbackHit) broadFallbackHit = aHit;
  }

  // Tier 2: Subdistrict / District fallback via ArcGIS
  if (!hit && !broadFallbackHit) {
    for (const cand of areaCands.slice(0, 2)) {
      const aHit = await queryArcGisThailand(cand.q, true);
      if (aHit) {
        hit = aHit;
        break;
      }
    }
  }

  // Tier 3: Broad ArcGIS hit collected earlier, or Postal Code via ArcGIS
  if (!hit && broadFallbackHit) {
    hit = broadFallbackHit;
  }
  if (!hit) {
    for (const cand of zipCands) {
      const aHit = await queryArcGisThailand(cand.q, true);
      if (aHit) {
        hit = aHit;
        break;
      }
    }
  }

  // Tier 4: Nominatim backup if ArcGIS returned nothing
  if (!hit && candidates.length > 0) {
    hit = await queryNominatimThailand(candidates[0].q, candidates[0].approx, Boolean(options?.isServer));
    if (!hit && candidates.length > 1) {
      hit = await queryNominatimThailand(
        candidates[candidates.length - 1].q,
        true,
        Boolean(options?.isServer)
      );
    }
  }

  return hit;
}

/**
 * Computes road route & optional round-trip TSP stop optimization via free public OSRM
 * (supports both server-side fetch and direct browser CORS fetch), with a guaranteed
 * local Nearest-Neighbor + 2-opt Haversine fallback if OSRM is temporarily unreachable.
 */
export async function computeOsrmRouteDirect(
  origin: LatLngPoint,
  destination: LatLngPoint,
  intermediates: LatLngPoint[],
  optimizeWaypointOrder = false,
  options?: { isServer?: boolean }
): Promise<ComputedRoutePayload> {
  const safeIntermediates = intermediates.filter(isValidLatLng).slice(0, 80);

  const isRoundTrip =
    Math.abs(origin.lat - destination.lat) < 0.0005 &&
    Math.abs(origin.lng - destination.lng) < 0.0005;

  const headers: Record<string, string> = options?.isServer
    ? { 'User-Agent': 'IORA-Delivery-Route-Planner/1.0' }
    : {};

  // 1. OSRM Trip API (Round-trip TSP optimization returning to Depot)
  if (optimizeWaypointOrder && isRoundTrip && safeIntermediates.length >= 2) {
    try {
      const tripPts = [origin, ...safeIntermediates];
      const coordStr = tripPts.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
      const tripUrl = `https://router.project-osrm.org/trip/v1/driving/${coordStr}?source=first&roundtrip=true&overview=full&geometries=geojson`;

      const tRes = await fetchWithTimeout(tripUrl, { method: 'GET', headers }, 14000);
      if (tRes.ok) {
        const tJson = (await tRes.json()) as any;
        const trip = Array.isArray(tJson?.trips) ? tJson.trips[0] : null;
        const waypoints = Array.isArray(tJson?.waypoints) ? tJson.waypoints : [];
        if (trip && Array.isArray(trip.geometry?.coordinates) && waypoints.length === tripPts.length) {
          const orderedStops = waypoints
            .map((wp: any, origIdx: number) => ({
              origIdx,
              tripIdx: Number(wp?.waypoint_index ?? origIdx),
            }))
            .filter((x: { origIdx: number }) => x.origIdx > 0)
            .sort((a: { tripIdx: number }, b: { tripIdx: number }) => a.tripIdx - b.tripIdx)
            .map((x: { origIdx: number }) => x.origIdx - 1);

          const coordinates: Array<[number, number]> = trip.geometry.coordinates.map(
            (c: [number, number]) => [Number(c[1]), Number(c[0])]
          );
          const legs = Array.isArray(trip.legs)
            ? trip.legs.map((leg: any) => ({
                distanceMeters: Math.round(Number(leg?.distance || 0)),
                durationSeconds: Math.round(Number(leg?.duration || 0)),
              }))
            : [];

          return {
            success: true,
            provider: 'osrm-trip',
            isFallbackStraightLine: false,
            distanceMeters: Math.round(Number(trip.distance || 0)),
            durationSeconds: Math.round(Number(trip.duration || 0)),
            coordinates,
            legs,
            optimizedIntermediateWaypointIndex:
              orderedStops.length === safeIntermediates.length ? orderedStops : null,
          };
        }
      }
    } catch {
      // fall through to OSRM route or local fallback
    }
  }

  // 2. OSRM Route API (Follows exact stop sequence)
  try {
    const routePts = [origin, ...safeIntermediates, destination];
    const coordStr = routePts.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
    const routeUrl = `https://router.project-osrm.org/route/v1/driving/${coordStr}?overview=full&geometries=geojson&steps=false`;

    const rRes = await fetchWithTimeout(routeUrl, { method: 'GET', headers }, 14000);
    if (rRes.ok) {
      const rJson = (await rRes.json()) as any;
      const route = Array.isArray(rJson?.routes) ? rJson.routes[0] : null;
      if (route && Array.isArray(route.geometry?.coordinates)) {
        const coordinates: Array<[number, number]> = route.geometry.coordinates.map(
          (c: [number, number]) => [Number(c[1]), Number(c[0])]
        );
        const legs = Array.isArray(route.legs)
          ? route.legs.map((leg: any) => ({
              distanceMeters: Math.round(Number(leg?.distance || 0)),
              durationSeconds: Math.round(Number(leg?.duration || 0)),
            }))
          : [];

        return {
          success: true,
          provider: 'osrm-route',
          isFallbackStraightLine: false,
          distanceMeters: Math.round(Number(route.distance || 0)),
          durationSeconds: Math.round(Number(route.duration || 0)),
          coordinates,
          legs,
          optimizedIntermediateWaypointIndex: null,
        };
      }
    }
  } catch {
    // fall through to local Haversine fallback
  }

  // 3. Resilient Local Fallback (Nearest-Neighbor + 2-opt TSP + Haversine road factor 1.32x)
  let orderIndices = safeIntermediates.map((_, idx) => idx);
  if (optimizeWaypointOrder && safeIntermediates.length >= 2) {
    const remaining = new Set(orderIndices);
    const ordered: number[] = [];
    let current = origin;
    while (remaining.size > 0) {
      let bestIdx = -1;
      let bestDist = Infinity;
      for (const idx of remaining) {
        const d = haversineMeters(current, safeIntermediates[idx]);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = idx;
        }
      }
      ordered.push(bestIdx);
      remaining.delete(bestIdx);
      current = safeIntermediates[bestIdx];
    }

    // 2-opt local improvement for round-trip
    let improved = true;
    let guard = 0;
    while (improved && guard < 40) {
      improved = false;
      guard++;
      for (let i = 0; i < ordered.length - 1; i++) {
        for (let k = i + 1; k < ordered.length; k++) {
          const prevPt = i === 0 ? origin : safeIntermediates[ordered[i - 1]];
          const nextPt =
            k === ordered.length - 1 ? destination : safeIntermediates[ordered[k + 1]];
          const currDist =
            haversineMeters(prevPt, safeIntermediates[ordered[i]]) +
            haversineMeters(safeIntermediates[ordered[k]], nextPt);
          const swapDist =
            haversineMeters(prevPt, safeIntermediates[ordered[k]]) +
            haversineMeters(safeIntermediates[ordered[i]], nextPt);
          if (swapDist + 50 < currDist) {
            const rev = ordered.slice(i, k + 1).reverse();
            ordered.splice(i, k - i + 1, ...rev);
            improved = true;
          }
        }
      }
    }
    orderIndices = ordered;
  }

  const orderedPts = [origin, ...orderIndices.map((i) => safeIntermediates[i]), destination];
  const ROAD_FACTOR = 1.32;
  const AVG_SPEED_MPS = 8.33; // ~30 km/h urban Thai traffic
  const legs: Array<{ distanceMeters: number; durationSeconds: number }> = [];
  let totalDist = 0;
  let totalDur = 0;

  for (let i = 0; i < orderedPts.length - 1; i++) {
    const d = Math.round(haversineMeters(orderedPts[i], orderedPts[i + 1]) * ROAD_FACTOR);
    const dur = Math.round(d / AVG_SPEED_MPS);
    legs.push({ distanceMeters: d, durationSeconds: dur });
    totalDist += d;
    totalDur += dur;
  }

  return {
    success: true,
    provider: 'local-haversine-fallback',
    isFallbackStraightLine: true,
    distanceMeters: totalDist,
    durationSeconds: totalDur,
    coordinates: orderedPts.map((p) => [p.lat, p.lng]),
    legs,
    optimizedIntermediateWaypointIndex: optimizeWaypointOrder ? orderIndices : null,
  };
}
