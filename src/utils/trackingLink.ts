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

/**
 * Generates a direct 1-click customer tracking link (`?track=...`) using the order number only.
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
  const built = buildPublicTrackingUrl(cleanOrder, { baseUrl: params.baseUrl });
  return {
    ...built,
    isSigned: Boolean(cleanOrder),
  };
}
