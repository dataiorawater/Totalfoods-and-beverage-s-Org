// Supabase Edge Function: voice-ice
// Returns WebRTC STUN + TURN ICE servers for realtime voice meetings.
// Stores any private TURN provider credentials strictly in Supabase Secrets (Deno.env).
//
// Deploy via Supabase CLI:
//   supabase functions deploy voice-ice --no-verify-jwt
// Or paste directly in Supabase Dashboard > Edge Functions > Deploy via Editor (name: voice-ice)
//
// Optional Supabase Secrets (Project Settings > Edge Functions > Secrets):
//   - CLOUDFLARE_TURN_KEY_ID & CLOUDFLARE_TURN_API_TOKEN
//   - METERED_TURN_DOMAIN & METERED_TURN_API_KEY
//   - CUSTOM_TURN_URLS (& optional CUSTOM_TURN_USERNAME, CUSTOM_TURN_CREDENTIAL)

interface IceServerEntry {
  urls: string | string[];
  username?: string;
  credential?: string;
}

const PUBLIC_STUN_SERVERS: IceServerEntry[] = [
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:openrelay.metered.ca:80' },
];

// Out-of-the-box community Open Relay TURN over ports 80/443 (UDP + TCP)
// used automatically if no private TURN secrets are configured yet.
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

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Cache-Control': 'no-store',
  'Content-Type': 'application/json; charset=utf-8',
};

let cachedIce: { iceServers: IceServerEntry[]; provider: string; expiresAt: number } | null = null;

function isValidIceUrl(url: unknown): url is string {
  return typeof url === 'string' && /^(turns?|stuns?):/i.test(url.trim());
}

function sanitizeIceList(entries: unknown): IceServerEntry[] {
  if (!Array.isArray(entries)) return [];
  const safe: IceServerEntry[] = [];
  for (const item of entries) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, unknown>;
    let urls: string | string[] | null = null;
    if (isValidIceUrl(raw.urls)) {
      urls = raw.urls.trim();
    } else if (Array.isArray(raw.urls)) {
      const filtered = raw.urls.filter(isValidIceUrl).map((u) => u.trim());
      if (filtered.length > 0) urls = filtered;
    }
    if (!urls) continue;
    const entry: IceServerEntry = { urls };
    if (typeof raw.username === 'string' && raw.username.trim()) {
      entry.username = raw.username.trim();
    }
    if (typeof raw.credential === 'string' && raw.credential.trim()) {
      entry.credential = raw.credential.trim();
    }
    safe.push(entry);
  }
  return safe;
}

async function resolveVoiceIceServers(): Promise<{
  iceServers: IceServerEntry[];
  provider: string;
  hasTurnRelay: boolean;
}> {
  if (cachedIce && Date.now() < cachedIce.expiresAt) {
    return {
      iceServers: cachedIce.iceServers,
      provider: cachedIce.provider,
      hasTurnRelay: true,
    };
  }

  // 1. Cloudflare Calls / Realtime TURN (ephemeral short-lived credentials)
  const cfKeyId = (Deno.env.get('CLOUDFLARE_TURN_KEY_ID') || '').trim();
  const cfApiToken = (Deno.env.get('CLOUDFLARE_TURN_API_TOKEN') || '').trim();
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
        const cfJson = (await cfRes.json()) as { iceServers?: unknown };
        const rawList = Array.isArray(cfJson.iceServers)
          ? cfJson.iceServers
          : cfJson.iceServers
            ? [cfJson.iceServers]
            : [];
        const cfList = sanitizeIceList(rawList);
        if (cfList.length > 0) {
          const iceServers = [...PUBLIC_STUN_SERVERS, ...cfList];
          cachedIce = {
            iceServers,
            provider: 'supabase-cloudflare-turn',
            expiresAt: Date.now() + 10 * 60 * 1000,
          };
          return { iceServers, provider: 'supabase-cloudflare-turn', hasTurnRelay: true };
        }
      }
    } catch {
      // Fall through to next provider
    }
  }

  // 2. Metered Managed TURN (from Supabase Secrets)
  const meteredDomain = (Deno.env.get('METERED_TURN_DOMAIN') || '')
    .trim()
    .replace(/\.metered\.live$/i, '');
  const meteredKey = (Deno.env.get('METERED_TURN_API_KEY') || '').trim();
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
        const mList = sanitizeIceList(await mRes.json());
        if (mList.length > 0) {
          const iceServers = [...PUBLIC_STUN_SERVERS, ...mList];
          cachedIce = {
            iceServers,
            provider: 'supabase-metered-turn',
            expiresAt: Date.now() + 10 * 60 * 1000,
          };
          return { iceServers, provider: 'supabase-metered-turn', hasTurnRelay: true };
        }
      }
    } catch {
      // Fall through to next provider
    }
  }

  // 3. Custom self-hosted TURN (e.g. Coturn)
  const customUrlsRaw = (Deno.env.get('CUSTOM_TURN_URLS') || '').trim();
  if (customUrlsRaw) {
    const urls = customUrlsRaw
      .split(',')
      .map((u) => u.trim())
      .filter((u) => /^(turns?|stuns?):/i.test(u));
    if (urls.length > 0) {
      const customEntry: IceServerEntry = { urls };
      const customUser = (Deno.env.get('CUSTOM_TURN_USERNAME') || '').trim();
      const customCred = (Deno.env.get('CUSTOM_TURN_CREDENTIAL') || '').trim();
      if (customUser) customEntry.username = customUser;
      if (customCred) customEntry.credential = customCred;
      return {
        iceServers: [...PUBLIC_STUN_SERVERS, customEntry],
        provider: 'supabase-custom-turn',
        hasTurnRelay: true,
      };
    }
  }

  // 4. Built-in STUN + Community Open Relay TURN (ports 80/443 TCP+UDP)
  return {
    iceServers: [...PUBLIC_STUN_SERVERS, ...COMMUNITY_OPEN_RELAY_TURN],
    provider: 'supabase-openrelay-fallback',
    hasTurnRelay: true,
  };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { status: 200, headers: CORS_HEADERS });
  }

  if (req.method !== 'GET' && req.method !== 'POST') {
    return new Response(
      JSON.stringify({ success: false, error: 'Method Not Allowed' }),
      { status: 405, headers: CORS_HEADERS }
    );
  }

  try {
    const result = await resolveVoiceIceServers();
    return new Response(
      JSON.stringify({
        success: true,
        iceServers: result.iceServers,
        provider: result.provider,
        hasTurnRelay: result.hasTurnRelay,
      }),
      { status: 200, headers: CORS_HEADERS }
    );
  } catch {
    return new Response(
      JSON.stringify({
        success: true,
        iceServers: [...PUBLIC_STUN_SERVERS, ...COMMUNITY_OPEN_RELAY_TURN],
        provider: 'supabase-openrelay-fallback',
        hasTurnRelay: true,
      }),
      { status: 200, headers: CORS_HEADERS }
    );
  }
});
