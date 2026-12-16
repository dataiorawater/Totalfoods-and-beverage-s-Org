/**
 * Shared UI, formatting, clipboard, map, and printing helpers consolidated
 * across views and document exporters to avoid duplicate implementations.
 */

export function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function getTodayBangkokIso(): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Bangkok',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const pick = (t: string) => parts.find((p) => p.type === t)?.value || '';
    const y = pick('year');
    const m = pick('month');
    const d = pick('day');
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // Fallback below
  }
  const now = new Date();
  const utc = now.getTime() + now.getTimezoneOffset() * 60000;
  const bkk = new Date(utc + 7 * 3600000);
  const y = bkk.getFullYear();
  const m = String(bkk.getMonth() + 1).padStart(2, '0');
  const d = String(bkk.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function normalizeMatchToken(raw?: string | null): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export async function printHtmlViaHiddenIframe(
  html: string,
  options?: {
    iframeId?: string;
    beforePrint?: (doc: Document) => Promise<void>;
    delayMs?: number;
  }
): Promise<void> {
  const iframeId = options?.iframeId || 'app-hidden-print-iframe';
  const delayMs = options?.delayMs ?? 180;

  return new Promise((resolve, reject) => {
    const existing = document.getElementById(iframeId);
    if (existing) existing.remove();

    const iframe = document.createElement('iframe');
    iframe.id = iframeId;
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.style.visibility = 'hidden';
    document.body.appendChild(iframe);

    const cleanup = () => {
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
    };

    const doc = iframe.contentDocument || iframe.contentWindow?.document;
    const win = iframe.contentWindow;
    if (!doc || !win) {
      cleanup();
      reject(new Error('ไม่สามารถเปิดหน้าต่างสำหรับสั่งพิมพ์ได้'));
      return;
    }

    doc.open();
    doc.write(html);
    doc.close();

    const triggerPrint = () => {
      try {
        const handleAfterPrint = () => {
          win.removeEventListener('afterprint', handleAfterPrint);
          window.setTimeout(cleanup, 300);
        };
        win.addEventListener('afterprint', handleAfterPrint);
        window.setTimeout(cleanup, 60000);

        win.focus();
        win.print();
        resolve();
      } catch (err) {
        cleanup();
        try {
          window.print();
          resolve();
        } catch {
          reject(err);
        }
      }
    };

    const fontWait = doc.fonts?.ready
      ? Promise.race([
          doc.fonts.ready,
          new Promise<void>((r) => window.setTimeout(r, 1500)),
        ])
      : Promise.resolve();

    const extraWait = options?.beforePrint ? options.beforePrint(doc) : Promise.resolve();

    void Promise.all([fontWait, extraWait]).then(() => {
      window.setTimeout(triggerPrint, delayMs);
    });
  });
}

export type SharedMapTileStyle = 'carto_light' | 'osm' | 'satellite';

export function loadMapTileStyle(storageKey: string): SharedMapTileStyle {
  try {
    const raw = localStorage.getItem(storageKey);
    if (raw === 'osm' || raw === 'carto_light' || raw === 'satellite') return raw;
  } catch {
    // ignore storage errors
  }
  return 'osm';
}

export function formatDistanceKm(
  meters: number,
  options?: { showMetersUnderKm?: boolean }
): string {
  if (!meters || meters <= 0) return '0.0 กม.';
  if (options?.showMetersUnderKm && meters < 1000) {
    return `${Math.round(meters)} ม.`;
  }
  return `${(meters / 1000).toFixed(1)} กม.`;
}

export function formatDurationThai(seconds: number): string {
  if (!seconds || seconds <= 0) return '0 นาที';
  const totalMins = Math.round(seconds / 60);
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hrs <= 0) return `${mins} นาที`;
  if (mins === 0) return `${hrs} ชม.`;
  return `${hrs} ชม. ${mins} นาที`;
}
