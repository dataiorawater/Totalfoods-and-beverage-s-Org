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

const ROAD_DISTANCE_FALLBACK_FACTOR = 1.32;
const AVG_URBAN_SPEED_MPS = 8.33; // ~30 km/h urban Thai traffic

/**
 * Evaluates exact total trip distance for a permutation `order` (indices into `0..n-1`)
 * using a full pairwise distance matrix where:
 *   - index 0 = origin
 *   - indices 1..n = intermediates (intermediate k is matrix index k + 1)
 *   - index destIdx = destination (0 if round-trip, n + 1 if one-way)
 */
function computeTripMatrixDistance(
  order: number[],
  distMatrix: number[][],
  destIdx: number
): number {
  if (order.length === 0) return distMatrix[0][destIdx];
  let total = distMatrix[0][order[0] + 1];
  for (let i = 0; i < order.length - 1; i++) {
    total += distMatrix[order[i] + 1][order[i + 1] + 1];
  }
  total += distMatrix[order[order.length - 1] + 1][destIdx];
  return total;
}

/**
 * Exact Held-Karp Dynamic Programming solver for Asymmetric Open/Closed TSP
 * minimizing total trip distance: origin -> stops[p_0] -> ... -> stops[p_{n-1}] -> destination.
 * Optimal for n <= 12 (12 * 4096 = 49,152 states, < 5ms in JS).
 */
function solveHeldKarpShortestDistance(
  n: number,
  distMatrix: number[][],
  destIdx: number
): number[] {
  const numMasks = 1 << n;
  const dp = new Float64Array(numMasks * n);
  dp.fill(Number.POSITIVE_INFINITY);
  const parent = new Int16Array(numMasks * n);
  parent.fill(-1);

  for (let i = 0; i < n; i++) {
    dp[(1 << i) * n + i] = distMatrix[0][i + 1];
  }

  for (let mask = 1; mask < numMasks; mask++) {
    for (let last = 0; last < n; last++) {
      if ((mask & (1 << last)) === 0) continue;
      const curCost = dp[mask * n + last];
      if (!Number.isFinite(curCost)) continue;
      const row = distMatrix[last + 1];

      for (let next = 0; next < n; next++) {
        if (mask & (1 << next)) continue;
        const nextMask = mask | (1 << next);
        const nextIdx = nextMask * n + next;
        const candCost = curCost + row[next + 1];
        if (candCost < dp[nextIdx]) {
          dp[nextIdx] = candCost;
          parent[nextIdx] = last;
        }
      }
    }
  }

  const fullMask = numMasks - 1;
  let bestLast = 0;
  let bestTotal = Number.POSITIVE_INFINITY;
  for (let last = 0; last < n; last++) {
    const total = dp[fullMask * n + last] + distMatrix[last + 1][destIdx];
    if (total < bestTotal) {
      bestTotal = total;
      bestLast = last;
    }
  }

  const order = new Array<number>(n);
  let curMask = fullMask;
  let cur = bestLast;
  for (let pos = n - 1; pos >= 0; pos--) {
    order[pos] = cur;
    const prev = parent[curMask * n + cur];
    curMask ^= 1 << cur;
    cur = prev;
  }
  return order;
}

/**
 * Builds a Nearest-Neighbor tour starting from origin (optionally forcing a specific first stop).
 */
function buildNearestNeighborOrder(
  n: number,
  distMatrix: number[][],
  forcedFirst?: number
): number[] {
  const used = new Uint8Array(n);
  const order: number[] = [];
  let curNode = 0; // origin

  if (forcedFirst !== undefined && forcedFirst >= 0 && forcedFirst < n) {
    order.push(forcedFirst);
    used[forcedFirst] = 1;
    curNode = forcedFirst + 1;
  }

  while (order.length < n) {
    let bestStop = -1;
    let bestDist = Number.POSITIVE_INFINITY;
    const row = distMatrix[curNode];
    for (let s = 0; s < n; s++) {
      if (used[s]) continue;
      const d = row[s + 1];
      if (d < bestDist) {
        bestDist = d;
        bestStop = s;
      }
    }
    if (bestStop === -1) break;
    order.push(bestStop);
    used[bestStop] = 1;
    curNode = bestStop + 1;
  }
  return order;
}

/**
 * Builds a Cheapest-Insertion tour minimizing total trip distance delta at every insertion.
 * Significantly better than greedy Nearest Neighbor for global round-trip & corridor tours.
 */
function buildCheapestInsertionOrder(
  n: number,
  distMatrix: number[][],
  destIdx: number,
  seedStop: number
): number[] {
  const used = new Uint8Array(n);
  const order: number[] = [seedStop];
  used[seedStop] = 1;

  while (order.length < n) {
    let bestStop = -1;
    let bestPos = 0;
    let bestDelta = Number.POSITIVE_INFINITY;

    for (let s = 0; s < n; s++) {
      if (used[s]) continue;
      const sNode = s + 1;
      for (let pos = 0; pos <= order.length; pos++) {
        const prevNode = pos === 0 ? 0 : order[pos - 1] + 1;
        const nextNode = pos === order.length ? destIdx : order[pos] + 1;
        const delta =
          distMatrix[prevNode][sNode] +
          distMatrix[sNode][nextNode] -
          distMatrix[prevNode][nextNode];
        if (delta < bestDelta) {
          bestDelta = delta;
          bestStop = s;
          bestPos = pos;
        }
      }
    }

    if (bestStop === -1) break;
    order.splice(bestPos, 0, bestStop);
    used[bestStop] = 1;
  }

  return order;
}

/**
 * Asymmetric shortest-distance local search combining:
 *  - 2-opt segment reversals (with exact asymmetric full-path evaluation)
 *  - Or-opt block relocations (block sizes 1, 2, 3 — ideal for asymmetric city road networks)
 *  - Pairwise 2-swap
 */
function improveOrderLocalSearch(
  initialOrder: number[],
  distMatrix: number[][],
  destIdx: number
): { order: number[]; cost: number } {
  let order = [...initialOrder];
  const n = order.length;
  let bestCost = computeTripMatrixDistance(order, distMatrix, destIdx);
  const EPS = 0.5; // 0.5 meter minimum improvement to avoid floating-point cycling

  let improved = true;
  let iterations = 0;
  const maxIterations = 60;

  while (improved && iterations < maxIterations) {
    improved = false;
    iterations++;

    // 1. 2-opt (asymmetric-safe full-segment delta)
    for (let i = 0; i < n - 1; i++) {
      for (let k = i + 1; k < n; k++) {
        const candidate = [...order];
        let l = i;
        let r = k;
        while (l < r) {
          const tmp = candidate[l];
          candidate[l] = candidate[r];
          candidate[r] = tmp;
          l++;
          r--;
        }
        const candCost = computeTripMatrixDistance(candidate, distMatrix, destIdx);
        if (candCost + EPS < bestCost) {
          order = candidate;
          bestCost = candCost;
          improved = true;
        }
      }
    }

    // 2. Or-opt (relocate contiguous block of size 1, 2, or 3 to best slot)
    for (const blockLen of [1, 2, 3]) {
      if (n <= blockLen) continue;
      for (let i = 0; i <= n - blockLen; i++) {
        const prevBefore = i === 0 ? 0 : order[i - 1] + 1;
        const firstInBlock = order[i] + 1;
        const lastInBlock = order[i + blockLen - 1] + 1;
        const nextAfter = i + blockLen === n ? destIdx : order[i + blockLen] + 1;

        const removeDelta =
          distMatrix[prevBefore][nextAfter] -
          distMatrix[prevBefore][firstInBlock] -
          distMatrix[lastInBlock][nextAfter];

        let bestInsertPos = -1;
        let bestNetDelta = -EPS;

        // Remaining array length after removing block is (n - blockLen)
        // We scan insertion positions relative to original array indices outside [i, i + blockLen]
        for (let j = 0; j <= n; j++) {
          if (j >= i && j <= i + blockLen) continue;
          const insPrev = j === 0 ? 0 : order[j - 1] + 1;
          const insNext = j === n ? destIdx : order[j] + 1;
          const insertDelta =
            distMatrix[insPrev][firstInBlock] +
            distMatrix[lastInBlock][insNext] -
            distMatrix[insPrev][insNext];
          const netDelta = removeDelta + insertDelta;
          if (netDelta < bestNetDelta) {
            bestNetDelta = netDelta;
            bestInsertPos = j;
          }
        }

        if (bestInsertPos !== -1) {
          const block = order.slice(i, i + blockLen);
          const remaining = [...order.slice(0, i), ...order.slice(i + blockLen)];
          const adjustedPos = bestInsertPos > i ? bestInsertPos - blockLen : bestInsertPos;
          remaining.splice(adjustedPos, 0, ...block);
          const newCost = computeTripMatrixDistance(remaining, distMatrix, destIdx);
          if (newCost + EPS < bestCost) {
            order = remaining;
            bestCost = newCost;
            improved = true;
            break;
          }
        }
      }
    }

    // 3. Pairwise swap
    for (let i = 0; i < n - 1; i++) {
      for (let j = i + 1; j < n; j++) {
        const tmp = order[i];
        order[i] = order[j];
        order[j] = tmp;
        const candCost = computeTripMatrixDistance(order, distMatrix, destIdx);
        if (candCost + EPS < bestCost) {
          bestCost = candCost;
          improved = true;
        } else {
          // revert swap
          order[j] = order[i];
          order[i] = tmp;
        }
      }
    }
  }

  return { order, cost: bestCost };
}

/**
 * Solves for the stop sequence minimizing total trip distance:
 *   origin -> stops[order[0]] -> ... -> stops[order[n-1]] -> destination
 * Uses Exact Held-Karp DP for <= 12 stops and Multi-Start Cheapest Insertion +
 * Nearest Neighbor + Asymmetric 2-opt / Or-opt / Swap local search for > 12 stops.
 */
export function solveShortestTripDistanceOrder(
  n: number,
  distMatrix: number[][],
  destIdx: number
): number[] {
  if (n <= 1) return n === 1 ? [0] : [];

  if (n <= 12) {
    return solveHeldKarpShortestDistance(n, distMatrix, destIdx);
  }

  // Build diverse candidate starting orders
  const baseline = Array.from({ length: n }, (_, i) => i);
  const candidates: number[][] = [baseline];

  // Nearest-neighbor from origin
  candidates.push(buildNearestNeighborOrder(n, distMatrix));

  // Pick representative seeds (closest to origin, farthest from origin, spread by distance)
  const stopsByOriginDist = baseline
    .map((s) => ({ s, d: distMatrix[0][s + 1] }))
    .sort((a, b) => a.d - b.d);

  const seedIndices = new Set<number>();
  seedIndices.add(stopsByOriginDist[0].s);
  seedIndices.add(stopsByOriginDist[n - 1].s);
  const sampleCount = Math.min(8, n);
  for (let k = 0; k < sampleCount; k++) {
    const pickIdx = Math.floor((k * (n - 1)) / Math.max(1, sampleCount - 1));
    seedIndices.add(stopsByOriginDist[pickIdx].s);
  }

  for (const seed of seedIndices) {
    candidates.push(buildCheapestInsertionOrder(n, distMatrix, destIdx, seed));
  }

  // Multi-start Nearest-Neighbor for medium-sized trips
  const nnStarts = Math.min(n, 16);
  for (let k = 0; k < nnStarts; k++) {
    const pickIdx = Math.floor((k * (n - 1)) / Math.max(1, nnStarts - 1));
    candidates.push(buildNearestNeighborOrder(n, distMatrix, stopsByOriginDist[pickIdx].s));
  }

  let bestOrder = baseline;
  let bestCost = computeTripMatrixDistance(baseline, distMatrix, destIdx);

  for (const cand of candidates) {
    const refined = improveOrderLocalSearch(cand, distMatrix, destIdx);
    if (refined.cost < bestCost) {
      bestCost = refined.cost;
      bestOrder = refined.order;
    }
  }

  return bestOrder;
}

/**
 * Fetches an exact pairwise road-distance matrix (in meters) via free OSRM Table API.
 * Falls back per-cell (or entirely) to Haversine * 1.32 if OSRM Table is unavailable.
 */
async function buildRoadDistanceMatrix(
  nodes: LatLngPoint[],
  headers: Record<string, string>
): Promise<{ matrix: number[][]; usedRoadNetwork: boolean }> {
  const count = nodes.length;
  const fallbackMatrix: number[][] = Array.from({ length: count }, (_, i) =>
    Array.from({ length: count }, (_, j) =>
      i === j ? 0 : haversineMeters(nodes[i], nodes[j]) * ROAD_DISTANCE_FALLBACK_FACTOR
    )
  );

  // Public OSRM Table API supports up to 100 coordinates per request
  if (count > 95 || count < 2) {
    return { matrix: fallbackMatrix, usedRoadNetwork: false };
  }

  try {
    const coordStr = nodes.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
    const tableUrl = `https://router.project-osrm.org/table/v1/driving/${coordStr}?annotations=distance`;
    const res = await fetchWithTimeout(tableUrl, { method: 'GET', headers }, 12000);
    if (!res.ok) {
      return { matrix: fallbackMatrix, usedRoadNetwork: false };
    }
    const json = (await res.json()) as any;
    const rawDistances = json?.distances;
    if (!Array.isArray(rawDistances) || rawDistances.length !== count) {
      return { matrix: fallbackMatrix, usedRoadNetwork: false };
    }

    let validCells = 0;
    const matrix: number[][] = Array.from({ length: count }, (_, i) => {
      const row = Array.isArray(rawDistances[i]) ? rawDistances[i] : [];
      return Array.from({ length: count }, (_, j) => {
        if (i === j) return 0;
        const val = row[j];
        if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
          validCells++;
          return val;
        }
        return fallbackMatrix[i][j];
      });
    });

    const totalOffDiag = count * (count - 1);
    return {
      matrix,
      usedRoadNetwork: validCells >= totalOffDiag * 0.5,
    };
  } catch {
    return { matrix: fallbackMatrix, usedRoadNetwork: false };
  }
}

/**
 * Computes road route & optional shortest-total-trip-distance TSP optimization via free public OSRM
 * (supports both server-side fetch and direct browser CORS fetch).
 *
 * When `optimizeWaypointOrder = true`:
 *   1. Builds real pairwise road-distance matrix via OSRM Table API (`annotations=distance`)
 *      with automatic Haversine fallback.
 *   2. Solves for the stop sequence minimizing total trip distance (origin -> stops -> destination)
 *      using Exact Held-Karp DP (<= 12 stops) or Multi-start Cheapest Insertion + Asymmetric
 *      2-opt / Or-opt / Swap (> 12 stops).
 *   3. Fetches exact road geometry & leg distances for that shortest-distance sequence via OSRM Route.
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

  let orderIndices = safeIntermediates.map((_, idx) => idx);
  let usedRoadDistanceMatrix = false;

  // 1. Shortest-Total-Trip-Distance Optimization (works for both round-trip and one-way trips!)
  if (optimizeWaypointOrder && safeIntermediates.length >= 2) {
    const nodes: LatLngPoint[] = isRoundTrip
      ? [origin, ...safeIntermediates]
      : [origin, ...safeIntermediates, destination];
    const destIdx = isRoundTrip ? 0 : nodes.length - 1;

    const { matrix, usedRoadNetwork } = await buildRoadDistanceMatrix(nodes, headers);
    usedRoadDistanceMatrix = usedRoadNetwork;
    orderIndices = solveShortestTripDistanceOrder(safeIntermediates.length, matrix, destIdx);
  }

  const orderedIntermediates = orderIndices.map((i) => safeIntermediates[i]);

  // 2. OSRM Route API (Exact road geometry, distance & duration for the chosen sequence)
  try {
    const routePts = [origin, ...orderedIntermediates, destination];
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
          provider: optimizeWaypointOrder
            ? usedRoadDistanceMatrix
              ? 'osrm-distance-tsp'
              : 'osrm-route-haversine-tsp'
            : 'osrm-route',
          isFallbackStraightLine: false,
          distanceMeters: Math.round(Number(route.distance || 0)),
          durationSeconds: Math.round(Number(route.duration || 0)),
          coordinates,
          legs,
          optimizedIntermediateWaypointIndex: optimizeWaypointOrder ? orderIndices : null,
        };
      }
    }
  } catch {
    // fall through to local Haversine fallback
  }

  // 3. Resilient Local Fallback (using already-optimized shortest-distance orderIndices)
  const orderedPts = [origin, ...orderedIntermediates, destination];
  const legs: Array<{ distanceMeters: number; durationSeconds: number }> = [];
  let totalDist = 0;
  let totalDur = 0;

  for (let i = 0; i < orderedPts.length - 1; i++) {
    const d = Math.round(
      haversineMeters(orderedPts[i], orderedPts[i + 1]) * ROAD_DISTANCE_FALLBACK_FACTOR
    );
    const dur = Math.round(d / AVG_URBAN_SPEED_MPS);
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
