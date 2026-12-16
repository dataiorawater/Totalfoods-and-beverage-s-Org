import net from 'node:net';
import dns from 'node:dns/promises';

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

function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.trim().toLowerCase();
  if (!normalized) return true;
  if (normalized.startsWith('::ffff:')) {
    return isPrivateOrReservedIp(normalized.slice(7));
  }
  const version = net.isIP(normalized);
  if (version === 4) {
    const parts = normalized.split('.').map((p) => Number(p));
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (version === 6) {
    if (normalized === '::' || normalized === '::1') return true;
    if (/^fe[89ab][0-9a-f]:/i.test(normalized)) return true;
    if (/^f[cd][0-9a-f]{2}:/i.test(normalized)) return true;
    if (/^ff[0-9a-f]{2}:/i.test(normalized)) return true;
    return false;
  }
  return true;
}

async function isSafeExternalWebhookUrl(rawUrl: string): Promise<string | null> {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (!host || !host.includes('.')) return null;
    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host.endsWith('.arpa')
    ) {
      return null;
    }
    if (net.isIP(host)) {
      return isPrivateOrReservedIp(host) ? null : parsed.toString();
    }
    const resolved = await dns.lookup(host, { all: true });
    if (!Array.isArray(resolved) || resolved.length === 0) return null;
    if (resolved.some((entry) => isPrivateOrReservedIp(entry.address))) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { success: false, error: 'Method Not Allowed' });
  }

  try {
    const { token, message, webhookUrl } = parseBody(req.body);

    if (!message || typeof message !== 'string') {
      return sendJson(res, 400, { success: false, error: 'Message is required' });
    }

    const candidateWebhook =
      typeof webhookUrl === 'string' && webhookUrl.trim().startsWith('http')
        ? webhookUrl.trim()
        : typeof token === 'string' &&
            (token.trim().startsWith('http://') || token.trim().startsWith('https://'))
          ? token.trim()
          : null;

    if (candidateWebhook) {
      const safeUrl = await isSafeExternalWebhookUrl(candidateWebhook);
      if (!safeUrl) {
        return sendJson(res, 400, {
          success: false,
          error: 'Webhook URL ไม่ถูกต้อง (ต้องเป็นลิงก์ https สาธารณะที่ตรวจสอบได้เท่านั้น)',
        });
      }
      try {
        const whRes = await fetch(safeUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message, event: 'order_notification' }),
          redirect: 'error',
          signal: AbortSignal.timeout(8000),
        });
        if (whRes.ok) {
          return sendJson(res, 200, { success: true, message: 'ส่งข้อความผ่าน Webhook สำเร็จ' });
        }
        let errorMsg = `Webhook ตอบกลับสถานะ HTTP ${whRes.status}`;
        if (whRes.status === 404) {
          errorMsg =
            'Webhook ตอบกลับ 404 (Not Found) - โปรดตรวจสอบว่า URL ถูกต้อง, หากเป็น Google Apps Script ต้องมี doPost(e) และ Deploy ใหม่, หากใช้ Make.com ต้องกดเปิด ON';
        } else if (whRes.status === 405) {
          errorMsg = 'Webhook ตอบกลับ 405 (Method Not Allowed) - URL นี้ไม่รองรับการส่ง POST';
        }
        return sendJson(res, 200, {
          success: false,
          error: errorMsg,
        });
      } catch (whErr: any) {
        return sendJson(res, 200, {
          success: false,
          error: `ไม่สามารถเชื่อมต่อ Webhook URL ได้ (${whErr?.message || 'timeout'})`,
        });
      }
    }

    if (!token || typeof token !== 'string' || !token.trim()) {
      return sendJson(res, 400, {
        success: false,
        error: 'กรุณาระบุ LINE Channel Access Token หรือ Webhook URL',
      });
    }

    const trimmedToken = token.trim();
    const lineApiRes = await fetch('https://api.line.me/v2/bot/message/broadcast', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${trimmedToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messages: [{ type: 'text', text: message }],
      }),
      signal: AbortSignal.timeout(8000),
    });

    const lineApiData = (await lineApiRes.json().catch(() => ({}))) as Record<string, any>;
    if (lineApiRes.ok) {
      return sendJson(res, 200, { success: true, data: lineApiData });
    }

    if (lineApiRes.status === 401) {
      return sendJson(res, 200, {
        success: false,
        error:
          trimmedToken.length < 60
            ? 'บริการ LINE Notify ยุติให้บริการแล้ว กรุณาเปลี่ยนมาใช้ LINE Messaging API Channel Access Token หรือ Webhook URL แทน'
            : 'LINE Token ไม่ถูกต้อง (กรุณาตรวจสอบ Channel Access Token)',
      });
    }

    return sendJson(res, 200, {
      success: false,
      error: lineApiData?.message || `LINE API ตอบกลับสถานะ ${lineApiRes.status}`,
    });
  } catch {
    return sendJson(res, 200, {
      success: false,
      error: 'ระบบไม่สามารถส่งการแจ้งเตือนได้ (แนะนำให้ใช้ Webhook หรือ LINE Messaging API)',
    });
  }
}
