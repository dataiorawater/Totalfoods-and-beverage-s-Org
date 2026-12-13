import { Customer } from '../types';

/**
 * Calculates great-circle distance between two points in meters using Haversine formula
 */
export function calculateDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371e3; // Earth radius in meters
  const toRad = (deg: number) => (deg * Math.PI) / 180;

  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const deltaPhi = toRad(lat2 - lat1);
  const deltaLambda = toRad(lon2 - lon1);

  const a =
    Math.sin(deltaPhi / 2) * Math.sin(deltaPhi / 2) +
    Math.cos(phi1) * Math.cos(phi2) * Math.sin(deltaLambda / 2) * Math.sin(deltaLambda / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return Math.round(R * c);
}

/**
 * Formats distance in meters or kilometers nicely for Thai UI
 */
export function formatDistance(meters?: number): string {
  if (meters === undefined || meters === null || isNaN(meters)) return '-';
  if (meters < 1000) {
    return `${meters} ม.`;
  }
  const km = meters / 1000;
  return `${km < 10 ? km.toFixed(1) : Math.round(km)} กม.`;
}

/**
 * Extracts latitude and longitude from a customer object or their Google Maps URL
 */
export function extractCustomerCoords(customer: Customer): { lat: number; lng: number } | null {
  if (
    customer.latitude !== undefined &&
    customer.longitude !== undefined &&
    !isNaN(customer.latitude) &&
    !isNaN(customer.longitude) &&
    customer.latitude !== 0 &&
    customer.longitude !== 0
  ) {
    return { lat: customer.latitude, lng: customer.longitude };
  }

  if (!customer.mapsUrl) return null;

  // Try matching ?q=lat,lng or @lat,lng or ll=lat,lng
  const qMatch = customer.mapsUrl.match(/[?&](?:q|ll)=([+-]?\d+(?:\.\d+)?),([+-]?\d+(?:\.\d+)?)/i);
  if (qMatch) {
    const lat = parseFloat(qMatch[1]);
    const lng = parseFloat(qMatch[2]);
    if (!isNaN(lat) && !isNaN(lng)) return { lat, lng };
  }

  const atMatch = customer.mapsUrl.match(/@([+-]?\d+(?:\.\d+)?),([+-]?\d+(?:\.\d+)?)/);
  if (atMatch) {
    const lat = parseFloat(atMatch[1]);
    const lng = parseFloat(atMatch[2]);
    if (!isNaN(lat) && !isNaN(lng)) return { lat, lng };
  }

  // Try matching raw coordinates in string like 13.7153,100.5925
  const rawMatch = customer.mapsUrl.match(/([+-]?\d{1,2}\.\d+),\s*([+-]?\d{1,3}\.\d+)/);
  if (rawMatch) {
    const lat = parseFloat(rawMatch[1]);
    const lng = parseFloat(rawMatch[2]);
    if (!isNaN(lat) && !isNaN(lng)) return { lat, lng };
  }

  return null;
}

/**
 * Compresses an image file (e.g. storefront photo, odometer, receipt)
 * Optimized for low-spec mobile phone browsers to prevent high memory usage and browser crashes.
 */
export function compressImageFile(
  fileOrBlobOrUrl: File | Blob | string,
  maxWidth = 960,
  maxHeight = 960,
  quality = 0.7
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (typeof fileOrBlobOrUrl === 'string') {
      // If it's already a non-data URL (e.g., Google Drive / HTTPS URL), return immediately
      if (!fileOrBlobOrUrl.startsWith('data:image')) {
        return resolve(fileOrBlobOrUrl);
      }
      // Skip redundant re-compression when already compressed to a mobile-sized JPEG (~<=180KB)
      if (
        fileOrBlobOrUrl.length < 240_000 &&
        /^data:image\/jpe?g;base64,/i.test(fileOrBlobOrUrl)
      ) {
        return resolve(fileOrBlobOrUrl);
      }
      if (fileOrBlobOrUrl.length < 60_000) {
        return resolve(fileOrBlobOrUrl);
      }
    }

    let objectUrl: string | null = null;
    const img = new Image();

    const cleanup = () => {
      if (objectUrl) {
        try {
          URL.revokeObjectURL(objectUrl);
        } catch {
          // ignore
        }
        objectUrl = null;
      }
    };

    img.onload = () => {
      try {
        const safeMaxWidth = Math.max(64, Math.round(Number(maxWidth) || 960));
        const safeMaxHeight = Math.max(64, Math.round(Number(maxHeight) || 960));
        const safeQuality =
          Number.isFinite(quality) && quality > 0.05 && quality <= 1 ? quality : 0.75;

        let width = img.naturalWidth || img.width;
        let height = img.naturalHeight || img.height;

        if (!width || !height) {
          cleanup();
          reject(new Error('ไม่สามารถอ่านขนาดไฟล์รูปภาพได้'));
          return;
        }

        if (width > safeMaxWidth || height > safeMaxHeight) {
          const scale = Math.min(safeMaxWidth / width, safeMaxHeight / height);
          width = Math.max(1, Math.round(width * scale));
          height = Math.max(1, Math.round(height * scale));
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d', { alpha: false }); // alpha: false improves rendering speed

        if (!ctx) {
          cleanup();
          reject(new Error('เบราว์เซอร์ไม่รองรับการประมวลผลรูปภาพ'));
          return;
        }

        // Draw background white for transparent png/jpeg fallback
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        const dataUrl = canvas.toDataURL('image/jpeg', safeQuality);

        // Immediate memory release for low-spec mobile devices
        canvas.width = 0;
        canvas.height = 0;
        cleanup();

        if (!dataUrl || !/^data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]+$/.test(dataUrl)) {
          reject(new Error('ไม่สามารถเข้ารหัสไฟล์รูปภาพได้ กรุณาลองเลือกไฟล์ใหม่อีกครั้ง'));
          return;
        }
        resolve(dataUrl);
      } catch (err) {
        cleanup();
        reject(err || new Error('การบีบอัดรูปภาพล้มเหลว'));
      }
    };

    img.onerror = () => {
      cleanup();
      reject(new Error('ไม่สามารถอ่านไฟล์รูปภาพได้'));
    };

    if (typeof fileOrBlobOrUrl === 'string') {
      img.src = fileOrBlobOrUrl;
    } else {
      try {
        objectUrl = URL.createObjectURL(fileOrBlobOrUrl);
        img.src = objectUrl;
      } catch {
        // Fallback to FileReader if createObjectURL fails
        const reader = new FileReader();
        reader.onload = (e) => {
          img.src = e.target?.result as string;
        };
        reader.onerror = () => reject(new Error('เกิดข้อผิดพลาดในการโหลดรูปภาพ'));
        reader.readAsDataURL(fileOrBlobOrUrl);
      }
    }
  });
}

const ALLOWED_AVATAR_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
const MAX_AVATAR_INPUT_BYTES = 10 * 1024 * 1024; // 10 MB

/**
 * Validate, center-crop to 1:1 square, and compress a user profile avatar image.
 * Produces a crisp, lightweight JPEG Data URL suitable for circular avatar display and Google Drive upload.
 */
export function compressAvatarImageFile(
  fileOrBlobOrUrl: File | Blob | string,
  size = 320,
  quality = 0.82
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (typeof fileOrBlobOrUrl !== 'string') {
      const mime = (fileOrBlobOrUrl.type || '').toLowerCase();
      if (mime && !ALLOWED_AVATAR_MIMES.has(mime)) {
        reject(new Error('รองรับเฉพาะไฟล์รูปภาพ JPG, PNG หรือ WebP เท่านั้น'));
        return;
      }
      if (fileOrBlobOrUrl.size > MAX_AVATAR_INPUT_BYTES) {
        reject(new Error('ขนาดไฟล์รูปภาพต้องไม่เกิน 10 MB'));
        return;
      }
    } else if (
      fileOrBlobOrUrl.startsWith('data:') &&
      !/^data:image\/(jpeg|jpg|png|webp);base64,/i.test(fileOrBlobOrUrl)
    ) {
      reject(new Error('รูปแบบไฟล์รูปภาพไม่รองรับ'));
      return;
    }

    const img = new Image();
    let objectUrl: string | null = null;

    const cleanup = () => {
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
        objectUrl = null;
      }
    };

    img.onload = () => {
      try {
        const srcWidth = img.naturalWidth || img.width;
        const srcHeight = img.naturalHeight || img.height;
        if (!srcWidth || !srcHeight) {
          cleanup();
          reject(new Error('ไม่สามารถอ่านขนาดรูปภาพได้'));
          return;
        }

        const cropSize = Math.min(srcWidth, srcHeight);
        const sx = Math.floor((srcWidth - cropSize) / 2);
        const sy = Math.floor((srcHeight - cropSize) / 2);

        const targetSize = Math.max(64, Math.min(size, cropSize));
        const canvas = document.createElement('canvas');
        canvas.width = targetSize;
        canvas.height = targetSize;
        const ctx = canvas.getContext('2d', { alpha: false });

        if (!ctx) {
          cleanup();
          reject(new Error('เบราว์เซอร์ไม่รองรับการประมวลผลรูปภาพ'));
          return;
        }

        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, targetSize, targetSize);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, sx, sy, cropSize, cropSize, 0, 0, targetSize, targetSize);

        const dataUrl = canvas.toDataURL('image/jpeg', quality);

        canvas.width = 0;
        canvas.height = 0;
        cleanup();
        resolve(dataUrl);
      } catch (err) {
        cleanup();
        reject(err instanceof Error ? err : new Error('ไม่สามารถประมวลผลรูปโปรไฟล์ได้'));
      }
    };

    img.onerror = () => {
      cleanup();
      reject(new Error('ไม่สามารถอ่านไฟล์รูปภาพได้ กรุณาเลือกไฟล์อื่น'));
    };

    if (typeof fileOrBlobOrUrl === 'string') {
      img.src = fileOrBlobOrUrl;
    } else {
      try {
        objectUrl = URL.createObjectURL(fileOrBlobOrUrl);
        img.src = objectUrl;
      } catch {
        const reader = new FileReader();
        reader.onload = (e) => {
          img.src = e.target?.result as string;
        };
        reader.onerror = () => reject(new Error('เกิดข้อผิดพลาดในการโหลดรูปภาพ'));
        reader.readAsDataURL(fileOrBlobOrUrl);
      }
    }
  });
}

const reverseGeocodeCache = new Map<string, string>();

/**
 * Resolves a concise human-readable Thai place name for GPS coordinates using
 * CORS-enabled public geocoders (ArcGIS World GeocodeServer -> BigDataCloud fallback).
 * Cached by ~11m grid key and strictly time-bounded so it never slows down POD saving.
 */
export async function reverseGeocodeThaiCoords(
  lat: number,
  lng: number,
  timeoutMs = 2500
): Promise<string> {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return '';
  const cacheKey = `${lat.toFixed(4)},${lng.toFixed(4)}`;
  const cached = reverseGeocodeCache.get(cacheKey);
  if (cached !== undefined) return cached;

  const fetchWithTimeout = async (url: string): Promise<Response> => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, { signal: controller.signal });
    } finally {
      window.clearTimeout(timer);
    }
  };

  // Primary: ArcGIS World Reverse Geocode (fast, accurate Thai street/district/province)
  try {
    const arcUrl = `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/reverseGeocode?f=json&location=${encodeURIComponent(
      `${lng},${lat}`
    )}&langCode=TH`;
    const res = await fetchWithTimeout(arcUrl);
    if (res.ok) {
      const data = await res.json();
      const addr = data?.address;
      if (addr) {
        const parts = [
          addr.Address || addr.PlaceName || '',
          addr.Neighborhood || addr.District || '',
          addr.Subregion || addr.City || '',
          addr.Region || '',
        ]
          .map((s) => String(s || '').trim())
          .filter(Boolean);
        const deduped: string[] = [];
        for (const p of parts) {
          if (!deduped.some((existing) => existing.includes(p) || p.includes(existing))) {
            deduped.push(p);
          }
        }
        const label = deduped.join(', ') || String(addr.LongLabel || addr.Match_addr || '').trim();
        if (label) {
          reverseGeocodeCache.set(cacheKey, label);
          return label;
        }
      }
    }
  } catch {
    // fall through to secondary provider
  }

  // Fallback: BigDataCloud client reverse geocoder
  try {
    const bdcUrl = `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${encodeURIComponent(
      String(lat)
    )}&longitude=${encodeURIComponent(String(lng))}&localityLanguage=th`;
    const res = await fetchWithTimeout(bdcUrl);
    if (res.ok) {
      const data = await res.json();
      const parts = [
        data?.locality || '',
        data?.city || '',
        data?.principalSubdivision || '',
      ]
        .map((s) => String(s || '').trim())
        .filter(Boolean);
      const deduped: string[] = [];
      for (const p of parts) {
        if (!deduped.some((existing) => existing.includes(p) || p.includes(existing))) {
          deduped.push(p);
        }
      }
      const label = deduped.join(', ');
      if (label) {
        reverseGeocodeCache.set(cacheKey, label);
        return label;
      }
    }
  } catch {
    // ignore offline/network error
  }

  return '';
}

export interface DeliveryPhotoWatermarkOptions {
  dateDisplay: string;
  timeDisplay: string;
  latitude?: number;
  longitude?: number;
  locationName?: string;
  orderNumber?: string;
  slotLabel?: string;
  quality?: number;
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const clean = String(text || '').trim();
  if (!clean) return [];
  if (ctx.measureText(clean).width <= maxWidth) return [clean];

  const lines: string[] = [];
  let current = '';
  // Split smoothly on spaces or character-by-character for Thai text without spaces
  const tokens = clean.includes(' ') ? clean.split(/(\s+)/) : Array.from(clean);

  for (const token of tokens) {
    const candidate = current + token;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
      continue;
    }
    if (current.trim()) {
      lines.push(current.trim());
      if (lines.length >= maxLines) break;
      current = token.trimStart();
    } else {
      // Single long token wider than maxWidth -> split by char
      let chunk = '';
      for (const ch of Array.from(token)) {
        if (ctx.measureText(chunk + ch).width <= maxWidth) {
          chunk += ch;
        } else {
          lines.push(chunk);
          if (lines.length >= maxLines) break;
          chunk = ch;
        }
      }
      if (lines.length >= maxLines) {
        current = '';
        break;
      }
      current = chunk;
    }
  }

  if (current.trim() && lines.length < maxLines) {
    lines.push(current.trim());
  }

  // Ellipsize last line if still exceeding maxWidth
  if (lines.length === maxLines) {
    let last = lines[maxLines - 1];
    while (last.length > 3 && ctx.measureText(`${last}…`).width > maxWidth) {
      last = last.slice(0, -1);
    }
    if (last !== lines[maxLines - 1]) {
      lines[maxLines - 1] = `${last}…`;
    }
  }

  return lines;
}

/**
 * Burns an official, high-legibility Timestamp + Location watermark onto the bottom
 * of a delivery proof photo (JPEG Data URL). Remote URLs are returned unchanged.
 */
export function stampDeliveryPhotoWatermark(
  imageDataUrl: string,
  options: DeliveryPhotoWatermarkOptions
): Promise<string> {
  if (!imageDataUrl || !imageDataUrl.startsWith('data:image')) {
    return Promise.resolve(imageDataUrl);
  }

  return new Promise((resolve) => {
    const img = new Image();

    img.onload = () => {
      try {
        const width = img.naturalWidth || img.width;
        const height = img.naturalHeight || img.height;
        if (!width || !height) {
          resolve(imageDataUrl);
          return;
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx) {
          resolve(imageDataUrl);
          return;
        }

        ctx.drawImage(img, 0, 0, width, height);

        const padX = Math.max(14, Math.round(width * 0.028));
        const padY = Math.max(12, Math.round(height * 0.02));
        const accentW = Math.max(4, Math.round(width * 0.006));
        const accentGap = Math.max(10, Math.round(width * 0.015));
        const textStartX = padX + accentW + accentGap;
        const maxTextW = Math.max(160, width - textStartX - padX);

        const titleSize = Math.max(15, Math.min(28, Math.round(width * 0.03)));
        const bodySize = Math.max(12, Math.min(22, Math.round(width * 0.023)));
        const metaSize = Math.max(11, Math.min(18, Math.round(width * 0.019)));
        const fontFamily =
          "'Sarabun', 'Noto Sans Thai', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";

        const dateLine = `วันที่ ${options.dateDisplay}  เวลา ${options.timeDisplay} น.`;

        const hasCoords =
          typeof options.latitude === 'number' &&
          typeof options.longitude === 'number' &&
          Number.isFinite(options.latitude) &&
          Number.isFinite(options.longitude);
        const coordsText = hasCoords
          ? `${options.latitude!.toFixed(6)}, ${options.longitude!.toFixed(6)}`
          : '';
        const cleanLocationName = String(options.locationName || '').trim();
        const rawLocationLine =
          cleanLocationName && coordsText
            ? `สถานที่: ${cleanLocationName} (${coordsText})`
            : cleanLocationName
            ? `สถานที่: ${cleanLocationName}`
            : coordsText
            ? `พิกัด GPS: ${coordsText}`
            : 'พิกัด GPS: ไม่สามารถระบุตำแหน่งได้';

        const metaParts = [
          options.orderNumber ? `ออเดอร์ #${options.orderNumber}` : '',
          options.slotLabel || '',
        ].filter(Boolean);
        const metaLine = metaParts.join('  |  ');

        ctx.font = `600 ${bodySize}px ${fontFamily}`;
        const locationLines = wrapCanvasText(ctx, rawLocationLine, maxTextW, 2);

        const titleLineH = Math.round(titleSize * 1.32);
        const bodyLineH = Math.round(bodySize * 1.35);
        const metaLineH = metaLine ? Math.round(metaSize * 1.35) : 0;

        const contentHeight =
          titleLineH + locationLines.length * bodyLineH + (metaLine ? metaLineH + 2 : 0);
        const barHeight = contentHeight + padY * 2;
        const barTop = Math.max(0, height - barHeight);

        // Sleek dark gradient backdrop so watermark is readable on bright or dark backgrounds
        const grad = ctx.createLinearGradient(0, Math.max(0, barTop - 28), 0, height);
        grad.addColorStop(0, 'rgba(15, 23, 42, 0)');
        grad.addColorStop(0.2, 'rgba(15, 23, 42, 0.72)');
        grad.addColorStop(1, 'rgba(15, 23, 42, 0.88)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, Math.max(0, barTop - 28), width, height - Math.max(0, barTop - 28));

        // Left vertical accent stripe
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(padX, barTop + padY + 2, accentW, Math.max(16, contentHeight - 4));

        ctx.textBaseline = 'top';
        ctx.shadowColor = 'rgba(0, 0, 0, 0.75)';
        ctx.shadowBlur = 3;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 1;

        let cursorY = barTop + padY;

        // Line 1: Date & Time
        ctx.font = `700 ${titleSize}px ${fontFamily}`;
        ctx.fillStyle = '#fde68a'; // Warm amber-200 for high-contrast timestamp
        ctx.fillText(dateLine, textStartX, cursorY, maxTextW);
        cursorY += titleLineH;

        // Line 2(+3): Location & GPS
        ctx.font = `600 ${bodySize}px ${fontFamily}`;
        ctx.fillStyle = '#ffffff';
        for (const locLine of locationLines) {
          ctx.fillText(locLine, textStartX, cursorY, maxTextW);
          cursorY += bodyLineH;
        }

        // Bottom meta line: Order # + Photo type
        if (metaLine) {
          cursorY += 2;
          ctx.font = `500 ${metaSize}px ${fontFamily}`;
          ctx.fillStyle = '#cbd5e1';
          ctx.fillText(metaLine, textStartX, cursorY, maxTextW);
        }

        const stamped = canvas.toDataURL('image/jpeg', options.quality ?? 0.72);
        canvas.width = 0;
        canvas.height = 0;
        resolve(stamped);
      } catch {
        resolve(imageDataUrl);
      }
    };

    img.onerror = () => resolve(imageDataUrl);
    img.src = imageDataUrl;
  });
}
