// Client helper for building safe Public Parcel Tracking URLs & requesting signed 1-click tokens

export function normalizePublicTrackingBaseUrl(raw?: string | null): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  try {
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withProto);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    // Strip trailing slashes and query/hash
    return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function isPrivatePreviewOrigin(urlOrOrigin: string): boolean {
  const lower = String(urlOrOrigin || '').toLowerCase();
  return (
    lower.includes('ais-dev-') ||
    lower.includes('ais-pre-') ||
    lower.includes('localhost') ||
    lower.includes('127.0.0.1')
  );
}

export function resolveEffectiveTrackingBaseUrl(configuredBaseUrl?: string | null): {
  baseUrl: string;
  isConfigured: boolean;
  isPrivatePreview: boolean;
} {
  const cleanConfigured = normalizePublicTrackingBaseUrl(configuredBaseUrl);
  if (cleanConfigured) {
    return {
      baseUrl: cleanConfigured,
      isConfigured: true,
      isPrivatePreview: isPrivatePreviewOrigin(cleanConfigured),
    };
  }
  const fallbackOrigin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin.replace(/\/+$/, '')
      : '';
  return {
    baseUrl: fallbackOrigin,
    isConfigured: false,
    isPrivatePreview: isPrivatePreviewOrigin(fallbackOrigin),
  };
}

export function buildPublicTrackingUrl(
  orderNumber: string,
  options?: { baseUrl?: string | null; token?: string | null }
): {
  url: string;
  isSigned: boolean;
  isConfiguredBase: boolean;
  isPrivatePreview: boolean;
} {
  const { baseUrl, isConfigured, isPrivatePreview } = resolveEffectiveTrackingBaseUrl(
    options?.baseUrl
  );
  const cleanOrder = String(orderNumber || '').trim();
  const params = new URLSearchParams();
  if (cleanOrder) params.set('track', cleanOrder);
  if (options?.token) params.set('k', options.token);
  const query = params.toString();
  return {
    url: `${baseUrl}/${query ? `?${query}` : ''}`,
    isSigned: Boolean(options?.token),
    isConfiguredBase: isConfigured,
    isPrivatePreview,
  };
}

function extractVerifyCodeForLink(phone?: string | null, postalCode?: string | null): string {
  const cleanPhone = String(phone || '').trim();
  if (cleanPhone && !/^\*+$/.test(cleanPhone) && !cleanPhone.includes('****')) {
    const tokens = cleanPhone.split(/[,/;\n|]+/);
    for (const token of tokens) {
      const digits = token.replace(/\D/g, '');
      if (digits.length >= 4) {
        return digits.slice(-4);
      }
    }
  }
  const cleanZip = String(postalCode || '').replace(/\D/g, '');
  if (cleanZip.length === 5) {
    return cleanZip;
  }
  return '';
}

/**
 * Generates a customer tracking link. When a phone last-4 (or postal code for masked phones)
 * is known by staff, requests a server-signed 1-click token (`?track=...&k=...`) so the customer
 * can open the link directly without typing their phone number. Falls back cleanly to a plain
 * `?track=...` link if offline or if the order has not yet synced to Google Sheets.
 */
export async function createCustomerTrackingLink(params: {
  orderNumber: string;
  phone?: string | null;
  postalCode?: string | null;
  baseUrl?: string | null;
}): Promise<{
  url: string;
  isSigned: boolean;
  isConfiguredBase: boolean;
  isPrivatePreview: boolean;
}> {
  const cleanOrder = String(params.orderNumber || '').trim();
  const verifyCode = extractVerifyCodeForLink(params.phone, params.postalCode);

  if (cleanOrder && verifyCode) {
    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 8000);
      const res = await fetch('/api/public/track?action=link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ action: 'link', orderNumber: cleanOrder, verifyCode }),
        signal: controller.signal,
      });
      window.clearTimeout(timer);
      if (res.ok) {
        const payload = await res.json().catch(() => null);
        if (payload?.success && typeof payload.token === 'string' && payload.token) {
          return buildPublicTrackingUrl(cleanOrder, {
            baseUrl: params.baseUrl,
            token: payload.token,
          });
        }
      }
    } catch {
      // Graceful fallback to unsigned ?track= link
    }
  }

  return buildPublicTrackingUrl(cleanOrder, { baseUrl: params.baseUrl });
}
