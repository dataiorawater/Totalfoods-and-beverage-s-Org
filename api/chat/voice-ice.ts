// Dynamic WebRTC ICE/TURN server configuration endpoint (Vercel Serverless + Express server.ts)
// Supports Cloudflare Calls TURN, Metered TURN, Custom TURN (via server-side env vars),
// plus public STUN & Open Relay TURN over ports 80/443 for reliable NAT/4G/5G traversal.

export interface IceServerEntry {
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

  // 1. Cloudflare Calls / Realtime TURN (ephemeral short-lived credentials)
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

  // 2. Metered Managed TURN (server-side API key)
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

  // 4. Default out-of-the-box STUN + Community Open Relay TURN (ports 80/443 TCP+UDP)
  return {
    iceServers: [...PUBLIC_STUN_SERVERS, ...COMMUNITY_OPEN_RELAY_TURN],
    provider: 'openrelay-fallback',
    hasTurnRelay: true,
  };
}

export default async function handler(req: any, res: any) {
  if (req.method && req.method !== 'GET') {
    return res.status(405).json({ success: false, error: 'Method Not Allowed' });
  }
  try {
    const result = await resolveVoiceIceServers();
    res.setHeader?.('Cache-Control', 'no-store');
    return res.status(200).json({
      success: true,
      iceServers: result.iceServers,
      provider: result.provider,
      hasTurnRelay: result.hasTurnRelay,
    });
  } catch {
    return res.status(200).json({
      success: true,
      iceServers: [...PUBLIC_STUN_SERVERS, ...COMMUNITY_OPEN_RELAY_TURN],
      provider: 'openrelay-fallback',
      hasTurnRelay: true,
    });
  }
}
