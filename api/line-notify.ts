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

function isSafeExternalWebhookUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    const rawHost = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    const host = rawHost.startsWith('::ffff:') ? rawHost.slice(7) : rawHost;
    if (!host || !host.includes('.')) return null;
    if (
      host === 'localhost' ||
      host === '0.0.0.0' ||
      host === '::' ||
      host === '::1' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host.endsWith('.arpa') ||
      /^0\./.test(host) ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host) ||
      /^fe[89ab][0-9a-f]:/i.test(host) ||
      /^f[cd][0-9a-f]{2}:/i.test(host) ||
      /^ff[0-9a-f]{2}:/i.test(host)
    ) {
      return null;
    }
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
      const safeUrl = isSafeExternalWebhookUrl(candidateWebhook);
      if (!safeUrl) {
        return sendJson(res, 400, {
          success: false,
          error: 'Webhook URL ไม่ถูกต้อง (ต้องเป็นลิงก์ https สาธารณะเท่านั้น)',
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
        return sendJson(res, 200, {
          success: false,
          error: `Webhook ตอบกลับสถานะ HTTP ${whRes.status}`,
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
