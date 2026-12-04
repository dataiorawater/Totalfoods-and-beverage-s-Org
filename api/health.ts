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

export default function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method && req.method !== 'GET' && req.method !== 'HEAD') {
    return sendJson(res, 405, { success: false, error: 'Method Not Allowed' });
  }
  return sendJson(res, 200, {
    status: 'ok',
    runtime: 'vercel',
    timestamp: new Date().toISOString(),
    routes: ['read-odometer', 'read-maintenance-quote', 'line-notify', 'maps/geocode', 'maps/compute-route'],
  });
}
