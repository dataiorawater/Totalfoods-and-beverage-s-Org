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
        let width = img.naturalWidth || img.width;
        let height = img.naturalHeight || img.height;

        if (width > maxWidth || height > maxHeight) {
          if (width > height) {
            height = Math.round((height * maxWidth) / width);
            width = maxWidth;
          } else {
            width = Math.round((width * maxHeight) / height);
            height = maxHeight;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d', { alpha: false }); // alpha: false improves rendering speed

        if (!ctx) {
          cleanup();
          resolve(typeof fileOrBlobOrUrl === 'string' ? fileOrBlobOrUrl : '');
          return;
        }

        // Draw background white for transparent png/jpeg fallback
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        const dataUrl = canvas.toDataURL('image/jpeg', quality);

        // Immediate memory release for low-spec mobile devices
        canvas.width = 0;
        canvas.height = 0;
        cleanup();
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
