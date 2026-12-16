// Unified self-contained Vercel Serverless Function & Express handler for Web Push:
//   - GET  /api/push -> Returns public VAPID key and configuration status
//   - POST /api/push -> Reads subscribed devices from Supabase `app_push_subscriptions` and sends Web Push
import * as webpush from 'web-push';

interface ApiRequest {
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
  body?: any;
}

interface ApiResponse {
  statusCode?: number;
  setHeader?: (name: string, value: string) => void;
  status?: (code: number) => ApiResponse;
  json?: (body: unknown) => void;
  end?: (chunk?: string) => void;
}

interface PushSubscriptionRow {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  user_id: string;
  watch_orders: boolean;
  watch_deliveries: boolean;
  watch_checkins: boolean;
  watch_tax_invoices: boolean;
  watch_transfer_slips: boolean;
  watch_chat: boolean;
}

const ALLOWED_EVENT_TYPES = new Set([
  'new_order',
  'sales_order_completed',
  'online_pod_completed',
  'online_pod_issue',
  'new_checkin',
  'tax_invoice_request',
  'transfer_slip_uploaded',
  'chat_message',
]);

const ALLOWED_TARGET_TABS = new Set([
  'orders',
  'online_delivery',
  'checkin',
  'sales_billing',
  'hired_transfer_slips',
  'chat_lounge',
]);

const MAX_RECIPIENTS_PER_PUSH = 200;

function sendJson(res: ApiResponse, statusCode: number, body: unknown) {
  res.setHeader?.('Content-Type', 'application/json; charset=utf-8');
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    res.status(statusCode).json(body);
    return;
  }
  res.statusCode = statusCode;
  res.end?.(JSON.stringify(body));
}

function getHeader(req: ApiRequest, name: string): string {
  const val = req.headers?.[name] ?? req.headers?.[name.toLowerCase()];
  if (Array.isArray(val)) return String(val[0] || '');
  return String(val || '');
}

/**
 * Validate that a stored Web Push endpoint is strictly HTTPS and not targeting private/loopback networks.
 */
function isSafePushEndpoint(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      !host ||
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      host.endsWith('.local')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function getWatchColumnForEvent(eventType: string): keyof PushSubscriptionRow | null {
  switch (eventType) {
    case 'new_order':
      return 'watch_orders';
    case 'sales_order_completed':
    case 'online_pod_completed':
    case 'online_pod_issue':
      return 'watch_deliveries';
    case 'new_checkin':
      return 'watch_checkins';
    case 'tax_invoice_request':
      return 'watch_tax_invoices';
    case 'transfer_slip_uploaded':
      return 'watch_transfer_slips';
    case 'chat_message':
      return 'watch_chat';
    default:
      return null;
  }
}

function handlePushConfig(res: ApiResponse) {
  const publicKey = (process.env.VAPID_PUBLIC_KEY || process.env.VITE_VAPID_PUBLIC_KEY || '').trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const configured = Boolean(publicKey && privateKey);

  return sendJson(res, 200, {
    configured,
    publicKey: configured ? publicKey : null,
  });
}

async function handlePushSend(req: ApiRequest, res: ApiResponse) {
  // Basic same-origin / XHR header check
  const xhrHeader = getHeader(req, 'x-requested-with');
  const originHeader = getHeader(req, 'origin');
  const hostHeader = getHeader(req, 'x-forwarded-host') || getHeader(req, 'host');
  const hasMatchingOrigin = (() => {
    if (!originHeader || !hostHeader) return false;
    try {
      return new URL(originHeader).host.toLowerCase() === hostHeader.toLowerCase();
    } catch {
      return false;
    }
  })();

  if (xhrHeader !== 'XMLHttpRequest' && !hasMatchingOrigin) {
    return sendJson(res, 403, { success: false, error: 'Forbidden origin' });
  }

  const publicKey = (process.env.VAPID_PUBLIC_KEY || process.env.VITE_VAPID_PUBLIC_KEY || '').trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const vapidSubject = (process.env.VAPID_SUBJECT || 'mailto:admin@iorawater.com').trim();

  if (!publicKey || !privateKey) {
    return sendJson(res, 200, {
      success: false,
      skipped: 'vapid_unconfigured',
      sent: 0,
    });
  }

  const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const supabaseKey = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    ''
  ).trim();

  if (!supabaseUrl || !supabaseKey) {
    return sendJson(res, 200, {
      success: false,
      skipped: 'supabase_unconfigured',
      sent: 0,
    });
  }

  const body =
    typeof req.body === 'string'
      ? (() => {
          try {
            return JSON.parse(req.body);
          } catch {
            return {};
          }
        })()
      : req.body || {};

  const eventType = String(body.type || '').trim();
  const title = String(body.title || '').trim().slice(0, 180);
  const subtitle = String(body.subtitle || '').trim().slice(0, 320);
  const actorId = typeof body.actorId === 'string' ? body.actorId.trim() : '';
  const targetTab = ALLOWED_TARGET_TABS.has(String(body.targetTab || ''))
    ? String(body.targetTab)
    : 'orders';
  const referenceId =
    typeof body.referenceId === 'string' ? body.referenceId.trim().slice(0, 120) : '';
  const eventKey =
    typeof body.eventKey === 'string' && body.eventKey.trim()
      ? body.eventKey.trim().slice(0, 140)
      : `iora-push-${Date.now()}`;
  const targetUserIds: string[] = Array.isArray(body.targetUserIds)
    ? Array.from(
        new Set(
          body.targetUserIds
            .map((id: unknown) => String(id || '').trim())
            .filter((id: string) => id.length > 0 && id.length <= 120)
        )
      )
    : [];
  const metadata = body.metadata && typeof body.metadata === 'object' ? body.metadata : {};

  if (!ALLOWED_EVENT_TYPES.has(eventType) || !title) {
    return sendJson(res, 400, { success: false, error: 'Invalid push notification payload' });
  }

  if (eventType === 'chat_message') {
    const isQualifyingChat = Boolean(
      metadata.isDirectMessage ||
        metadata.isMention ||
        metadata.isMentionAll ||
        metadata.isPinned ||
        targetUserIds.length > 0
    );
    if (!isQualifyingChat) {
      return sendJson(res, 200, { success: true, skipped: 'chat_regular_message', sent: 0 });
    }
  }

  const watchCol = getWatchColumnForEvent(eventType);
  if (!watchCol) {
    return sendJson(res, 200, { success: true, skipped: 'unsupported_type', sent: 0 });
  }

  try {
    const queryUrl = new URL(`${supabaseUrl}/rest/v1/app_push_subscriptions`);
    queryUrl.searchParams.set(
      'select',
      'id,endpoint,p256dh,auth,user_id,watch_orders,watch_deliveries,watch_checkins,watch_tax_invoices,watch_transfer_slips,watch_chat'
    );
    queryUrl.searchParams.set(watchCol, 'eq.true');
    queryUrl.searchParams.set('limit', String(MAX_RECIPIENTS_PER_PUSH));

    const fetchRes = await fetch(queryUrl.toString(), {
      method: 'GET',
      headers: {
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(8000),
    });

    if (!fetchRes.ok) {
      return sendJson(res, 200, {
        success: false,
        skipped: 'supabase_query_failed',
        sent: 0,
      });
    }

    const rows = (await fetchRes.json()) as PushSubscriptionRow[];
    if (!Array.isArray(rows) || rows.length === 0) {
      return sendJson(res, 200, { success: true, sent: 0 });
    }

    const targetSet = targetUserIds.length > 0 ? new Set(targetUserIds) : null;
    const recipients = rows.filter((row) => {
      if (!row?.endpoint || !row.p256dh || !row.auth) return false;
      if (!isSafePushEndpoint(row.endpoint)) return false;
      if (actorId && row.user_id === actorId) return false;
      if (targetSet && !targetSet.has(row.user_id)) return false;
      return true;
    });

    if (recipients.length === 0) {
      return sendJson(res, 200, { success: true, sent: 0 });
    }

    webpush.setVapidDetails(vapidSubject, publicKey, privateKey);

    const pushPayload = JSON.stringify({
      title,
      body: subtitle,
      tag: eventKey,
      targetTab,
      referenceId,
      url: `/?notifTab=${encodeURIComponent(targetTab)}${
        referenceId ? `&notifRef=${encodeURIComponent(referenceId)}` : ''
      }`,
    });

    const expiredIds: string[] = [];
    let sentCount = 0;

    await Promise.allSettled(
      recipients.map(async (sub) => {
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: {
                p256dh: sub.p256dh,
                auth: sub.auth,
              },
            },
            pushPayload,
            { TTL: 60 * 60 * 6 }
          );
          sentCount += 1;
        } catch (err: any) {
          const statusCode = Number(err?.statusCode || 0);
          if (statusCode === 404 || statusCode === 410) {
            expiredIds.push(sub.id);
          }
        }
      })
    );

    if (expiredIds.length > 0) {
      const cleanIds = expiredIds.filter((id) => /^[0-9a-f-]{36}$/i.test(id));
      if (cleanIds.length > 0) {
        const deleteUrl = new URL(`${supabaseUrl}/rest/v1/app_push_subscriptions`);
        deleteUrl.searchParams.set('id', `in.(${cleanIds.join(',')})`);
        await fetch(deleteUrl.toString(), {
          method: 'DELETE',
          headers: {
            apikey: supabaseKey,
            Authorization: `Bearer ${supabaseKey}`,
          },
          signal: AbortSignal.timeout(6000),
        }).catch(() => {
          // ignore cleanup failure
        });
      }
    }

    return sendJson(res, 200, {
      success: true,
      sent: sentCount,
      cleanedExpired: expiredIds.length,
    });
  } catch (err: any) {
    return sendJson(res, 500, {
      success: false,
      error: typeof err?.message === 'string' ? err.message : 'Push delivery failed',
    });
  }
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method === 'GET') {
    return handlePushConfig(res);
  }
  if (req.method === 'POST') {
    return handlePushSend(req, res);
  }
  return sendJson(res, 405, { success: false, error: 'Method not allowed' });
}
