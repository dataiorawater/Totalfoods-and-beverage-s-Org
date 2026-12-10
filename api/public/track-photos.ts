import { lookupPublicTrackingPhotos } from '../../src/utils/publicTrackingCore';

interface ApiRequest {
  method?: string;
  body?: unknown;
  headers?: Record<string, string | string[] | undefined>;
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
  res.setHeader?.('Cache-Control', 'no-store');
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

function getClientIp(req: ApiRequest): string {
  const fwd = req.headers?.['x-forwarded-for'];
  const first = Array.isArray(fwd) ? fwd[0] : fwd;
  if (first) return String(first).split(',')[0].trim();
  const realIp = req.headers?.['x-real-ip'];
  return (Array.isArray(realIp) ? realIp[0] : realIp) || 'unknown';
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method === 'OPTIONS') {
    return sendJson(res, 200, { ok: true });
  }
  if (req.method !== 'POST') {
    return sendJson(res, 405, { success: false, error: 'Method Not Allowed' });
  }

  const body = parseBody(req.body);
  const orderNumber = typeof body.orderNumber === 'string' ? body.orderNumber : '';
  const phoneLast4 = typeof body.phoneLast4 === 'string' ? body.phoneLast4 : '';
  const token =
    typeof body.token === 'string'
      ? body.token
      : typeof body.k === 'string'
        ? body.k
        : '';
  const clientIp = getClientIp(req);

  try {
    const result = await lookupPublicTrackingPhotos(orderNumber, phoneLast4, token, clientIp);
    if (!result.success) {
      const status =
        result.code === 'RATE_LIMITED'
          ? 429
          : result.code === 'INVALID_INPUT'
            ? 400
            : result.code === 'SERVER_ERROR'
              ? 500
              : 404;
      return sendJson(res, status, result);
    }
    return sendJson(res, 200, result);
  } catch (err: any) {
    return sendJson(res, 500, {
      success: false,
      code: 'SERVER_ERROR',
      error:
        typeof err?.message === 'string' && err.message.trim()
          ? err.message
          : 'ไม่สามารถโหลดภาพหลักฐานการจัดส่งได้ชั่วคราว',
    });
  }
}
