// Self-contained Vercel Serverless Function & Express handler: GET /api/push/config
// Returns ONLY the public VAPID key and configuration status (VAPID_PRIVATE_KEY stays strictly server-side).

interface ApiRequest {
  method?: string;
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

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== 'GET') {
    return sendJson(res, 405, { configured: false, error: 'Method not allowed' });
  }

  const publicKey = (process.env.VAPID_PUBLIC_KEY || process.env.VITE_VAPID_PUBLIC_KEY || '').trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const configured = Boolean(publicKey && privateKey);

  return sendJson(res, 200, {
    configured,
    publicKey: configured ? publicKey : null,
  });
}
