export interface OdometerOcrResult {
  success: boolean;
  mileage?: number;
  mileageStr?: string;
  rawText?: string;
  note?: string;
  confidence?: 'high' | 'medium' | 'low' | 'none';
  error?: string;
}

/**
 * Call server-side Gemini API endpoint to read vehicle odometer numbers from photo.
 */
export async function readOdometerFromImage(
  imageBase64: string,
  mileageType: 'start' | 'end' = 'start'
): Promise<OdometerOcrResult> {
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 25000);

    const res = await fetch('/api/gemini/read-odometer', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        image: imageBase64,
        mileageType,
      }),
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    const data = await res.json().catch(() => null);

    if (!res.ok) {
      return {
        success: false,
        error: data?.error || `เซิร์ฟเวอร์ตอบกลับสถานะ ${res.status}`,
      };
    }

    return data as OdometerOcrResult;
  } catch (err: any) {
    if (err.name === 'AbortError') {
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

function compressDocumentImage(dataUrl: string, maxDimension = 1800, quality = 0.88): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const { width, height } = img;
      if (width <= maxDimension && height <= maxDimension && dataUrl.length < 1.8 * 1024 * 1024) {
        resolve(dataUrl);
        return;
      }
      const scale = Math.min(1, maxDimension / Math.max(width, height));
      const targetW = Math.max(1, Math.round(width * scale));
      const targetH = Math.max(1, Math.round(height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.drawImage(img, 0, 0, targetW, targetH);
      resolve(canvas.toDataURL('image/jpeg', quality));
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
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 90000);

    const res = await fetch('/api/gemini/read-maintenance-quote', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        fileDataUrl,
        fileName: options?.fileName,
        knownPlates: options?.knownPlates,
      }),
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    const data = await res.json().catch(() => null);

    if (!res.ok) {
      let friendlyError = data?.error || `เซิร์ฟเวอร์ตอบกลับสถานะ ${res.status}`;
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
        error: friendlyError,
        retryable: Boolean(data?.retryable ?? (res.status >= 500 || res.status === 429)),
      };
    }

    return data as MaintenanceQuoteOcrResult;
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

