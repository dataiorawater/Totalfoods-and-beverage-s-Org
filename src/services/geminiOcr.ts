export interface OdometerOcrResult {
  success: boolean;
  mileage?: number;
  mileageStr?: string;
  rawText?: string;
  note?: string;
  confidence?: 'high' | 'medium' | 'low' | 'none';
  error?: string;
}

const TRANSIENT_PROXY_STATUSES = new Set([404, 502, 503, 504]);

async function postGeminiJsonWithRetry(
  endpoint: string,
  payload: Record<string, unknown>,
  timeoutMs: number
): Promise<{ ok: boolean; status: number; isJson: boolean; data: any }> {
  const maxAttempts = 2;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      const isJson = contentType.includes('application/json');
      const data = isJson ? await res.json().catch(() => null) : null;

      // Retry once if reverse proxy / cold-starting server returned a non-JSON 404/502/503/504
      if (!res.ok && !isJson && TRANSIENT_PROXY_STATUSES.has(res.status) && attempt < maxAttempts - 1) {
        await new Promise((resolve) => setTimeout(resolve, 1200));
        continue;
      }

      return { ok: res.ok, status: res.status, isJson, data };
    } catch (err: any) {
      clearTimeout(timeoutId);
      if (err?.name === 'AbortError' || attempt >= maxAttempts - 1) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }

  return { ok: false, status: 500, isJson: false, data: null };
}

function formatBackendStatusError(status: number, isJson: boolean, serverError?: string): string {
  if (serverError && typeof serverError === 'string' && serverError.trim()) {
    return serverError.trim();
  }
  if (status === 404) {
    return isJson
      ? 'ไม่พบเส้นทางบริการ AI บนเซิร์ฟเวอร์ (404) กรุณารีเฟรชหน้าเว็บหรือ Deploy แอปเวอร์ชันล่าสุดใหม่'
      : 'ไม่พบบริการ AI บนเซิร์ฟเวอร์ (404) — หากเปิดผ่านลิงก์ Shared App หรือลิงก์ที่ Deploy ไว้ กรุณากด Deploy เวอร์ชันล่าสุดใหม่ หรือรีเฟรชหน้าเว็บ (ยังสามารถแนบรูปและกรอกข้อมูลบันทึกได้ตามปกติ)';
  }
  if (status === 413) {
    return 'ขนาดไฟล์ใหญ่เกินที่เซิร์ฟเวอร์รองรับ (จำกัด ~4 MB บน Vercel) กรุณาย่อขนาดไฟล์หรือถ่ายรูปใหม่';
  }
  if (status === 502 || status === 503 || status === 504) {
    return `เซิร์ฟเวอร์กำลังประมวลผลหนักหรือกำลังเริ่มต้นระบบใหม่ (${status}) กรุณารอสักครู่แล้วกดลองใหม่อีกครั้ง`;
  }
  return `เซิร์ฟเวอร์ตอบกลับสถานะ ${status}`;
}

/**
 * Call server-side Gemini API endpoint to read vehicle odometer numbers from photo.
 */
export async function readOdometerFromImage(
  imageBase64: string,
  mileageType: 'start' | 'end' = 'start'
): Promise<OdometerOcrResult> {
  try {
    const result = await postGeminiJsonWithRetry(
      '/api/gemini?action=read-odometer',
      {
        image: imageBase64,
        mileageType,
      },
      25000
    );

    if (!result.ok || !result.data) {
      return {
        success: false,
        error: formatBackendStatusError(result.status, result.isJson, result.data?.error),
      };
    }

    return result.data as OdometerOcrResult;
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      return {
        success: false,
        error: 'หมดเวลาการเชื่อมต่อ AI (Timeout) กรุณาลองใหม่อีกครั้ง หรือระบุตัวเลขด้วยตนเอง',
      };
    }
    return {
      success: false,
      error: err?.message || 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อประมวลผลรูปภาพได้',
    };
  }
}

export interface MaintenanceQuotePartItem {
  name: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
}

export interface MaintenanceQuoteOcrData {
  date: string;
  vehiclePlate: string;
  vehicleType: string;
  driverName: string;
  currentMileage: number;
  serviceCategory:
    | 'oil_change'
    | 'periodic_service'
    | 'tires_brakes'
    | 'battery_electrical'
    | 'suspension_chassis'
    | 'cooling_aircon'
    | 'emergency_repair'
    | 'inspection_tax'
    | 'other';
  title: string;
  serviceCenter: string;
  invoiceNumber: string;
  documentType: string;
  partsList: MaintenanceQuotePartItem[];
  costParts: number;
  costLabor: number;
  costOther: number;
  vatAmount: number;
  discountAmount: number;
  totalCost: number;
  notes: string;
  confidence: 'high' | 'medium' | 'low';
  warnings: string[];
}

export interface MaintenanceQuoteOcrResult {
  success: boolean;
  data?: MaintenanceQuoteOcrData;
  error?: string;
  retryable?: boolean;
  statusCode?: number;
}

const MAX_QUOTE_FILE_BYTES = 18 * 1024 * 1024;

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('ไม่สามารถอ่านไฟล์ได้'));
      }
    };
    reader.onerror = () => reject(new Error('เกิดข้อผิดพลาดในการอ่านไฟล์'));
    reader.readAsDataURL(file);
  });
}

function compressDocumentImage(dataUrl: string, maxDimension = 1800, quality = 0.86): Promise<string> {
  const MAX_SAFE_DATA_URL_CHARS = 2.6 * 1024 * 1024; // Keep well below Vercel's 4.5 MB request body limit
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const { width, height } = img;
      if (width <= maxDimension && height <= maxDimension && dataUrl.length <= 1.6 * 1024 * 1024) {
        resolve(dataUrl);
        return;
      }

      const renderAt = (dim: number, q: number): string => {
        const scale = Math.min(1, dim / Math.max(width, height));
        const targetW = Math.max(1, Math.round(width * scale));
        const targetH = Math.max(1, Math.round(height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) return dataUrl;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, targetW, targetH);
        ctx.drawImage(img, 0, 0, targetW, targetH);
        return canvas.toDataURL('image/jpeg', q);
      };

      let result = renderAt(maxDimension, quality);
      if (result.length > MAX_SAFE_DATA_URL_CHARS) {
        result = renderAt(1400, 0.78);
      }
      if (result.length > MAX_SAFE_DATA_URL_CHARS) {
        result = renderAt(1100, 0.7);
      }
      resolve(result);
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

/**
 * Prepare an uploaded repair quotation / invoice file (Image or PDF) for Gemini OCR.
 */
export async function prepareQuoteFileForOcr(
  file: File
): Promise<{ dataUrl: string; isPdf: boolean; fileName: string }> {
  if (file.size > MAX_QUOTE_FILE_BYTES) {
    throw new Error('ขนาดไฟล์เกิน 18 MB กรุณาย่อขนาดไฟล์หรือถ่ายรูปใหม่');
  }

  const isPdf =
    file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
  const isImage = file.type.startsWith('image/');

  if (!isPdf && !isImage) {
    throw new Error('รองรับเฉพาะไฟล์รูปภาพ (JPG, PNG, WebP) หรือไฟล์ PDF เท่านั้น');
  }

  const rawDataUrl = await readFileAsDataUrl(file);
  if (isPdf) {
    const normalizedPdf = rawDataUrl.startsWith('data:application/pdf;base64,')
      ? rawDataUrl
      : rawDataUrl.replace(/^data:[^;]+;base64,/, 'data:application/pdf;base64,');
    return { dataUrl: normalizedPdf, isPdf: true, fileName: file.name };
  }

  const optimizedImage = await compressDocumentImage(rawDataUrl);
  return { dataUrl: optimizedImage, isPdf: false, fileName: file.name };
}

/**
 * Call server-side Gemini API endpoint to extract repair quotation / invoice fields.
 */
export async function readMaintenanceQuoteFromFile(
  fileDataUrl: string,
  options?: { fileName?: string; knownPlates?: string[] }
): Promise<MaintenanceQuoteOcrResult> {
  try {
    const result = await postGeminiJsonWithRetry(
      '/api/gemini?action=read-maintenance-quote',
      {
        fileDataUrl,
        fileName: options?.fileName,
        knownPlates: options?.knownPlates,
      },
      90000
    );

    if (!result.ok || !result.data) {
      let friendlyError = formatBackendStatusError(
        result.status,
        result.isJson,
        result.data?.error
      );
      if (
        typeof friendlyError === 'string' &&
        (friendlyError.includes('"code":503') ||
          friendlyError.toUpperCase().includes('UNAVAILABLE') ||
          friendlyError.toLowerCase().includes('high demand'))
      ) {
        friendlyError =
          'ระบบ AI กำลังมีผู้ใช้งานหนาแน่นชั่วคราว (503) กรุณารอสักครู่แล้วกด "ลองสแกนใหม่"';
      }
      return {
        success: false,
        statusCode: result.status,
        error: friendlyError,
        retryable: Boolean(
          result.data?.retryable ??
            (result.status >= 500 || result.status === 429 || result.status === 404)
        ),
      };
    }

    return result.data as MaintenanceQuoteOcrResult;
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      return {
        success: false,
        retryable: true,
        error: 'หมดเวลาการอ่านเอกสารด้วย AI (Timeout) กรุณากด "ลองสแกนใหม่" หรือลดขนาดไฟล์',
      };
    }
    return {
      success: false,
      retryable: true,
      error: err?.message || 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่ออ่านใบเสนอซ่อมได้',
    };
  }
}
