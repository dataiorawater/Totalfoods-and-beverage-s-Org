/**
 * Client-side Screenshot Capture Utilities
 * Uses `html2canvas-pro` (full Tailwind CSS v4 oklch/oklab/color-mix support)
 * plus optional Web Display Media capture and Clipboard/Download/Share helpers.
 */

export type ScreenCaptureMode = 'viewport' | 'fullpage';

export interface CapturedScreenResult {
  dataUrl: string;
  width: number;
  height: number;
  mode: ScreenCaptureMode | 'display';
  capturedAtIso: string;
}

const MAX_FULLPAGE_HEIGHT = 12000;

function sanitizeFilenameSegment(input: string): string {
  const cleaned = String(input || '')
    .trim()
    .replace(/[\\/:*?"<>|\r\n]+/g, ' ')
    .replace(/\s+/g, '_')
    .slice(0, 48);
  return cleaned || 'screen';
}

export function buildScreenshotFilename(pageTitle?: string): string {
  const bkk = new Date(Date.now() + 7 * 60 * 60 * 1000);
  const yyyy = bkk.getUTCFullYear();
  const mm = String(bkk.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(bkk.getUTCDate()).padStart(2, '0');
  const hh = String(bkk.getUTCHours()).padStart(2, '0');
  const mi = String(bkk.getUTCMinutes()).padStart(2, '0');
  const ss = String(bkk.getUTCSeconds()).padStart(2, '0');
  const safeTitle = sanitizeFilenameSegment(pageTitle || 'app');
  return `IORA_${safeTitle}_${yyyy}${mm}${dd}_${hh}${mi}${ss}.png`;
}

export async function captureAppScreen(options?: {
  mode?: ScreenCaptureMode;
  backgroundColor?: string | null;
}): Promise<CapturedScreenResult> {
  const mode: ScreenCaptureMode = options?.mode || 'viewport';
  const { default: html2canvas } = await import('html2canvas-pro');

  const isDark =
    typeof document !== 'undefined' &&
    document.documentElement.classList.contains('dark');
  const bg =
    options?.backgroundColor !== undefined
      ? options.backgroundColor
      : isDark
      ? '#0B1120'
      : '#F8FAFC';

  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1.5 : 1.5;
  const targetScale = mode === 'fullpage' ? Math.min(dpr, 1.5) : Math.min(dpr, 2);

  const ignoreElements = (el: Element): boolean => {
    if (el instanceof HTMLElement && el.dataset.screenshotIgnore === 'true') {
      return true;
    }
    return false;
  };

  let canvas: HTMLCanvasElement;

  if (mode === 'fullpage') {
    const docEl = document.documentElement;
    const body = document.body;
    const fullWidth = Math.max(docEl.scrollWidth, body.scrollWidth, window.innerWidth);
    const fullHeight = Math.min(
      MAX_FULLPAGE_HEIGHT,
      Math.max(docEl.scrollHeight, body.scrollHeight, window.innerHeight)
    );
    canvas = await html2canvas(docEl, {
      scale: targetScale,
      useCORS: true,
      allowTaint: false,
      logging: false,
      backgroundColor: bg,
      x: 0,
      y: 0,
      width: fullWidth,
      height: fullHeight,
      windowWidth: fullWidth,
      windowHeight: fullHeight,
      scrollX: 0,
      scrollY: 0,
      ignoreElements,
    });
  } else {
    const scrollX = window.scrollX || window.pageXOffset || 0;
    const scrollY = window.scrollY || window.pageYOffset || 0;
    const viewWidth = window.innerWidth;
    const viewHeight = window.innerHeight;
    canvas = await html2canvas(document.documentElement, {
      scale: targetScale,
      useCORS: true,
      allowTaint: false,
      logging: false,
      backgroundColor: bg,
      x: scrollX,
      y: scrollY,
      width: viewWidth,
      height: viewHeight,
      windowWidth: viewWidth,
      windowHeight: viewHeight,
      scrollX: -scrollX,
      scrollY: -scrollY,
      ignoreElements,
    });
  }

  const dataUrl = canvas.toDataURL('image/png');
  return {
    dataUrl,
    width: canvas.width,
    height: canvas.height,
    mode,
    capturedAtIso: new Date().toISOString(),
  };
}

export function supportsNativeDisplayCapture(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function')
  );
}

export async function captureNativeDisplayScreen(): Promise<CapturedScreenResult> {
  if (!supportsNativeDisplayCapture()) {
    throw new Error('เบราว์เซอร์นี้ไม่รองรับการแคปหน้าจอเต็มระบบ');
  }
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: {
      cursor: 'never',
    } as MediaTrackConstraints,
    audio: false,
  });

  try {
    const video = document.createElement('video');
    video.srcObject = stream;
    video.muted = true;
    video.playsInline = true;

    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => {
        void video.play().then(() => resolve()).catch(reject);
      };
      video.onerror = () => reject(new Error('ไม่สามารถอ่านภาพจากหน้าจอได้'));
    });

    // Wait one animation frame for crisp first frame
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

    const width = video.videoWidth || window.innerWidth;
    const height = video.videoHeight || window.innerHeight;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('ไม่สามารถสร้างแคนวาสสำหรับแคปภาพได้');
    ctx.drawImage(video, 0, 0, width, height);

    const dataUrl = canvas.toDataURL('image/png');
    return {
      dataUrl,
      width,
      height,
      mode: 'display',
      capturedAtIso: new Date().toISOString(),
    };
  } finally {
    stream.getTracks().forEach((track) => track.stop());
  }
}

export async function dataUrlToPngBlob(dataUrl: string): Promise<Blob> {
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  if (blob.type === 'image/png') return blob;
  return new Blob([await blob.arrayBuffer()], { type: 'image/png' });
}

export async function copyImageDataUrlToClipboard(dataUrl: string): Promise<boolean> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.clipboard ||
    typeof navigator.clipboard.write !== 'function' ||
    typeof ClipboardItem === 'undefined'
  ) {
    return false;
  }
  const blob = await dataUrlToPngBlob(dataUrl);
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
  return true;
}

export function downloadImageDataUrl(dataUrl: string, filename: string): void {
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export function canShareImageFiles(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function'
  );
}

export async function shareImageDataUrl(
  dataUrl: string,
  filename: string,
  title: string
): Promise<boolean> {
  if (!canShareImageFiles()) return false;
  const blob = await dataUrlToPngBlob(dataUrl);
  const file = new File([blob], filename, { type: 'image/png' });
  if (!navigator.canShare({ files: [file] })) return false;
  await navigator.share({
    title,
    files: [file],
  });
  return true;
}
