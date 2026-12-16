// Unified self-contained Vercel Serverless Function & Express handler for Chat Lounge & Voice Meeting:
//   - GET /api/chat?action=youtube-meta&videoId=...
//   - GET /api/chat?action=youtube-search&q=...&limit=...
//   - GET /api/chat?action=voice-ice

interface ApiRequest {
  method?: string;
  query?: Record<string, unknown>;
}

interface ApiResponse {
  statusCode?: number;
  setHeader?: (name: string, value: any) => any;
  status?: (code: number) => any;
  json?: (body: unknown) => any;
  end?: (chunk?: string) => any;
}

interface YouTubeSearchResultItem {
  videoId: string;
  title: string;
  channelName: string;
  durationText: string;
  thumbnailUrl: string;
}

export interface IceServerEntry {
  urls: string | string[];
  username?: string;
  credential?: string;
}

const YOUTUBE_ID_REGEX = /^[A-Za-z0-9_-]{11}$/;
const SEARCH_CACHE_TTL_MS = 10 * 60 * 1000;
const SEARCH_CACHE_MAX = 150;
const searchCache = new Map<string, { items: YouTubeSearchResultItem[]; cachedAt: number }>();

const PUBLIC_STUN_SERVERS: IceServerEntry[] = [
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:openrelay.metered.ca:80' },
];

// Metered Open Relay community TURN (ports 80 & 443 UDP/TCP) for NAT/4G/5G firewall traversal
// when no private TURN provider is configured yet.
const COMMUNITY_OPEN_RELAY_TURN: IceServerEntry[] = [
  {
    urls: [
      'turn:openrelay.metered.ca:80',
      'turn:openrelay.metered.ca:443',
      'turn:openrelay.metered.ca:443?transport=tcp',
    ],
    username: 'openrelayproject',
    credential: 'openrelayproject',
  },
];

let cachedDynamicIce: { iceServers: IceServerEntry[]; provider: string; expiresAt: number } | null = null;

function sendJson(res: ApiResponse, statusCode: number, body: unknown) {
  res.setHeader?.('Content-Type', 'application/json; charset=utf-8');
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    res.status(statusCode).json(body);
    return;
  }
  res.statusCode = statusCode;
  res.end?.(JSON.stringify(body));
}

function pickQueryParam(req: ApiRequest, key: string): string {
  const raw = req.query?.[key];
  if (Array.isArray(raw)) return String(raw[0] ?? '').trim();
  return typeof raw === 'string' ? raw.trim() : '';
}

function getCachedSearch(key: string): YouTubeSearchResultItem[] | null {
  const hit = searchCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.cachedAt > SEARCH_CACHE_TTL_MS) {
    searchCache.delete(key);
    return null;
  }
  return hit.items;
}

function setCachedSearch(key: string, items: YouTubeSearchResultItem[]): void {
  if (items.length === 0) return;
  if (searchCache.size >= SEARCH_CACHE_MAX) {
    const oldest = searchCache.keys().next().value;
    if (oldest) searchCache.delete(oldest);
  }
  searchCache.set(key, { items, cachedAt: Date.now() });
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'");
}

function extractVideoRenderers(data: any, limit: number): YouTubeSearchResultItem[] {
  const sections =
    data?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents;
  if (!Array.isArray(sections)) return [];

  const results: YouTubeSearchResultItem[] = [];
  const seen = new Set<string>();

  const pushVideo = (video: any): boolean => {
    if (!video) return false;
    const videoId = typeof video.videoId === 'string' ? video.videoId.trim() : '';
    if (!YOUTUBE_ID_REGEX.test(videoId) || seen.has(videoId)) return false;

    const titleRuns = Array.isArray(video?.title?.runs) ? video.title.runs : [];
    const title =
      titleRuns.map((r: any) => String(r?.text || '')).join('').trim() ||
      String(video?.title?.simpleText || '').trim();
    if (!title) return false;

    const channelRuns = Array.isArray(video?.ownerText?.runs)
      ? video.ownerText.runs
      : Array.isArray(video?.longBylineText?.runs)
        ? video.longBylineText.runs
        : Array.isArray(video?.shortBylineText?.runs)
          ? video.shortBylineText.runs
          : [];
    const channelName = channelRuns.map((r: any) => String(r?.text || '')).join('').trim();
    const durationText = String(
      video?.lengthText?.simpleText ||
        (Array.isArray(video?.lengthText?.runs)
          ? video.lengthText.runs.map((r: any) => String(r?.text || '')).join('')
          : '')
    ).trim();

    seen.add(videoId);
    results.push({
      videoId,
      title: title.slice(0, 220),
      channelName: channelName.slice(0, 120),
      durationText: durationText.slice(0, 24),
      thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    });
    return results.length >= limit;
  };

  for (const section of sections) {
    const contents = section?.itemSectionRenderer?.contents;
    if (!Array.isArray(contents)) continue;

    for (const entry of contents) {
      if (entry?.videoRenderer && pushVideo(entry.videoRenderer)) return results;
      if (entry?.shelfRenderer?.content?.verticalListRenderer?.items) {
        for (const shelfItem of entry.shelfRenderer.content.verticalListRenderer.items) {
          if (shelfItem?.videoRenderer && pushVideo(shelfItem.videoRenderer)) return results;
        }
      }
    }
  }

  return results;
}

async function handleYoutubeMeta(req: ApiRequest, res: ApiResponse) {
  const rawId = pickQueryParam(req, 'videoId');
  if (!YOUTUBE_ID_REGEX.test(rawId)) {
    return sendJson(res, 400, {
      success: false,
      error: 'รหัสวิดีโอ YouTube ไม่ถูกต้อง',
    });
  }

  const fallbackThumb = `https://i.ytimg.com/vi/${rawId}/hqdefault.jpg`;
  try {
    const watchUrl = `https://www.youtube.com/watch?v=${rawId}`;
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`;
    const response = await fetch(oembedUrl, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(7000),
    });

    if (!response.ok) {
      return sendJson(res, 200, {
        success: true,
        videoId: rawId,
        title: `YouTube (${rawId})`,
        authorName: '',
        thumbnailUrl: fallbackThumb,
      });
    }

    const data = (await response.json()) as {
      title?: string;
      author_name?: string;
      thumbnail_url?: string;
    };

    const safeThumb =
      typeof data.thumbnail_url === 'string' && data.thumbnail_url.startsWith('https://')
        ? data.thumbnail_url
        : fallbackThumb;

    return sendJson(res, 200, {
      success: true,
      videoId: rawId,
      title: String(data.title || '').trim().slice(0, 220) || `YouTube (${rawId})`,
      authorName: String(data.author_name || '').trim().slice(0, 120),
      thumbnailUrl: safeThumb,
    });
  } catch {
    return sendJson(res, 200, {
      success: true,
      videoId: rawId,
      title: `YouTube (${rawId})`,
      authorName: '',
      thumbnailUrl: fallbackThumb,
    });
  }
}

async function handleYoutubeSearch(req: ApiRequest, res: ApiResponse) {
  const query = pickQueryParam(req, 'q').slice(0, 120);
  const parsedLimit = Number(pickQueryParam(req, 'limit'));
  const clampedLimit = Math.max(
    1,
    Math.min(12, Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.floor(parsedLimit) : 8)
  );

  if (!query) {
    return sendJson(res, 400, {
      success: false,
      items: [],
      error: 'กรุณาพิมพ์ชื่อเพลงหรือศิลปินที่ต้องการค้นหา',
    });
  }

  const cacheKey = `${query.toLowerCase()}::${clampedLimit}`;
  const cached = getCachedSearch(cacheKey);
  if (cached) {
    return sendJson(res, 200, { success: true, items: cached, source: 'cache' });
  }

  // 1. Optional official YouTube Data API v3
  const apiKey = process.env.YOUTUBE_API_KEY?.trim();
  if (apiKey) {
    try {
      const apiUrl = new URL('https://www.googleapis.com/youtube/v3/search');
      apiUrl.searchParams.set('part', 'snippet');
      apiUrl.searchParams.set('type', 'video');
      apiUrl.searchParams.set('videoEmbeddable', 'true');
      apiUrl.searchParams.set('maxResults', String(clampedLimit));
      apiUrl.searchParams.set('q', query);
      apiUrl.searchParams.set('key', apiKey);

      const apiRes = await fetch(apiUrl.toString(), {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(8000),
      });

      if (apiRes.ok) {
        const json = (await apiRes.json()) as { items?: any[] };
        const items: YouTubeSearchResultItem[] = [];
        for (const row of json.items || []) {
          const videoId = String(row?.id?.videoId || '').trim();
          if (!YOUTUBE_ID_REGEX.test(videoId)) continue;
          items.push({
            videoId,
            title: decodeHtmlEntities(String(row?.snippet?.title || '')).trim().slice(0, 220),
            channelName: decodeHtmlEntities(String(row?.snippet?.channelTitle || ''))
              .trim()
              .slice(0, 120),
            durationText: '',
            thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
          });
        }
        if (items.length > 0) {
          setCachedSearch(cacheKey, items);
          return sendJson(res, 200, { success: true, items, source: 'youtube_api' });
        }
      }
    } catch {
      // Fall through to InnerTube
    }
  }

  // 2. YouTube InnerTube JSON Search
  try {
    const innerRes = await fetch('https://www.youtube.com/youtubei/v1/search?prettyPrint=false', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'Accept-Language': 'th-TH,th;q=0.9,en;q=0.8',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      },
      body: JSON.stringify({
        context: {
          client: {
            clientName: 'WEB',
            clientVersion: '2.20241126.01.00',
            hl: 'th',
            gl: 'TH',
          },
        },
        query,
        params: 'EgIQAQ%3D%3D',
      }),
      signal: AbortSignal.timeout(9000),
    });

    if (innerRes.ok) {
      const data = await innerRes.json();
      const items = extractVideoRenderers(data, clampedLimit);
      if (items.length > 0) {
        setCachedSearch(cacheKey, items);
        return sendJson(res, 200, { success: true, items, source: 'youtube_innertube' });
      }
    }
  } catch {
    // Fall through to HTML fallback
  }

  // 3. YouTube Web Search HTML fallback
  try {
    const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&hl=th&gl=TH`;
    const webRes = await fetch(searchUrl, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'Accept-Language': 'th-TH,th;q=0.9,en;q=0.8',
        Cookie: 'CONSENT=YES+cb; SOCS=CAESEwgDEgk2NDY2NDY2NDYaAnRoIAEaBgiA_LyaBg',
      },
      signal: AbortSignal.timeout(9000),
    });

    if (!webRes.ok) {
      return sendJson(res, 502, {
        success: false,
        items: [],
        error: `ไม่สามารถค้นหาเพลงจาก YouTube ได้ (${webRes.status})`,
      });
    }

    const html = await webRes.text();
    const match = html.match(/var ytInitialData = (\{[\s\S]*?\});<\/script>/);
    if (!match?.[1]) {
      return sendJson(res, 502, {
        success: false,
        items: [],
        error: 'ไม่พบข้อมูลผลการค้นหาจาก YouTube กรุณาลองค้นหาใหม่หรือวางลิงก์โดยตรง',
      });
    }

    const parsed = JSON.parse(match[1]);
    const items = extractVideoRenderers(parsed, clampedLimit);
    setCachedSearch(cacheKey, items);
    return sendJson(res, 200, { success: true, items, source: 'youtube_web' });
  } catch (err: any) {
    return sendJson(res, 502, {
      success: false,
      items: [],
      error:
        typeof err?.message === 'string' && err.message.trim()
          ? err.message
          : 'เกิดข้อผิดพลาดระหว่างค้นหาเพลง กรุณาลองใหม่อีกครั้ง',
    });
  }
}

export async function resolveVoiceIceServers(): Promise<{
  iceServers: IceServerEntry[];
  provider: string;
  hasTurnRelay: boolean;
}> {
  if (cachedDynamicIce && Date.now() < cachedDynamicIce.expiresAt) {
    return {
      iceServers: cachedDynamicIce.iceServers,
      provider: cachedDynamicIce.provider,
      hasTurnRelay: true,
    };
  }

  // 1. Cloudflare Calls / Realtime TURN
  const cfKeyId = process.env.CLOUDFLARE_TURN_KEY_ID?.trim();
  const cfApiToken = process.env.CLOUDFLARE_TURN_API_TOKEN?.trim();
  if (cfKeyId && cfApiToken && /^[A-Za-z0-9_-]{8,120}$/.test(cfKeyId)) {
    try {
      const cfRes = await fetch(
        `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(cfKeyId)}/credentials/generate-ice-servers`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cfApiToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ ttl: 3600 }),
          signal: AbortSignal.timeout(5000),
        }
      );
      if (cfRes.ok) {
        const cfJson = (await cfRes.json()) as { iceServers?: IceServerEntry | IceServerEntry[] };
        const cfList = Array.isArray(cfJson.iceServers)
          ? cfJson.iceServers
          : cfJson.iceServers
            ? [cfJson.iceServers]
            : [];
        if (cfList.length > 0) {
          const iceServers = [...PUBLIC_STUN_SERVERS, ...cfList];
          cachedDynamicIce = {
            iceServers,
            provider: 'cloudflare-turn',
            expiresAt: Date.now() + 10 * 60 * 1000,
          };
          return { iceServers, provider: 'cloudflare-turn', hasTurnRelay: true };
        }
      }
    } catch {
      // Fall through to next provider
    }
  }

  // 2. Metered Managed TURN
  const meteredDomain = process.env.METERED_TURN_DOMAIN?.trim().replace(/\.metered\.live$/i, '');
  const meteredKey = process.env.METERED_TURN_API_KEY?.trim();
  if (meteredDomain && meteredKey && /^[a-zA-Z0-9-]{2,64}$/.test(meteredDomain)) {
    try {
      const mRes = await fetch(
        `https://${meteredDomain}.metered.live/api/v1/turn/credentials?apiKey=${encodeURIComponent(meteredKey)}`,
        {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(5000),
        }
      );
      if (mRes.ok) {
        const mList = (await mRes.json()) as IceServerEntry[];
        if (Array.isArray(mList) && mList.length > 0) {
          const iceServers = [...PUBLIC_STUN_SERVERS, ...mList];
          cachedDynamicIce = {
            iceServers,
            provider: 'metered-turn',
            expiresAt: Date.now() + 10 * 60 * 1000,
          };
          return { iceServers, provider: 'metered-turn', hasTurnRelay: true };
        }
      }
    } catch {
      // Fall through to next provider
    }
  }

  // 3. Custom self-hosted TURN (e.g. Coturn)
  const customUrlsRaw = process.env.CUSTOM_TURN_URLS?.trim();
  if (customUrlsRaw) {
    const urls = customUrlsRaw
      .split(',')
      .map((u) => u.trim())
      .filter((u) => /^(turns?|stuns?):/i.test(u));
    if (urls.length > 0) {
      const customEntry: IceServerEntry = {
        urls,
        ...(process.env.CUSTOM_TURN_USERNAME?.trim()
          ? { username: process.env.CUSTOM_TURN_USERNAME.trim() }
          : {}),
        ...(process.env.CUSTOM_TURN_CREDENTIAL?.trim()
          ? { credential: process.env.CUSTOM_TURN_CREDENTIAL.trim() }
          : {}),
      };
      return {
        iceServers: [...PUBLIC_STUN_SERVERS, customEntry],
        provider: 'custom-turn',
        hasTurnRelay: true,
      };
    }
  }

  // 4. Default STUN + Community Open Relay TURN
  return {
    iceServers: [...PUBLIC_STUN_SERVERS, ...COMMUNITY_OPEN_RELAY_TURN],
    provider: 'openrelay-fallback',
    hasTurnRelay: true,
  };
}

async function handleVoiceIce(res: ApiResponse) {
  try {
    const result = await resolveVoiceIceServers();
    res.setHeader?.('Cache-Control', 'no-store');
    return sendJson(res, 200, {
      success: true,
      iceServers: result.iceServers,
      provider: result.provider,
      hasTurnRelay: result.hasTurnRelay,
    });
  } catch {
    return sendJson(res, 200, {
      success: true,
      iceServers: [...PUBLIC_STUN_SERVERS, ...COMMUNITY_OPEN_RELAY_TURN],
      provider: 'openrelay-fallback',
      hasTurnRelay: true,
    });
  }
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method && req.method !== 'GET') {
    return sendJson(res, 405, { success: false, error: 'Method Not Allowed' });
  }

  const action = pickQueryParam(req, 'action').toLowerCase();
  if (action === 'youtube-meta') {
    return handleYoutubeMeta(req, res);
  }
  if (action === 'youtube-search') {
    return handleYoutubeSearch(req, res);
  }
  if (action === 'voice-ice') {
    return handleVoiceIce(res);
  }

  return sendJson(res, 400, {
    success: false,
    error: 'Invalid chat action (expected youtube-meta, youtube-search, or voice-ice)',
  });
}
