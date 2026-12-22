import { compressImageFile, compressAvatarImageFile } from '../utils/geoUtils';
import {
  DEFAULT_GAS_URL as SHEETS_DEFAULT_GAS_URL,
  LEGACY_DEFAULT_GAS_URL,
  fetchSharedSystemConfig,
  isKnownDeadGasUrl,
} from './googleSheets';

export const PARENT_DRIVE_FOLDER_ID = '1OMgGdY7DM78UviFNLJ-Wi_t_ayjsH5V4';
export const DEFAULT_STORE_PHOTO_FOLDER_ID = PARENT_DRIVE_FOLDER_ID;
export const DEFAULT_CHECKIN_PHOTO_FOLDER_ID = '1pxTvmm0S2VJru-yP7yomVNUom7g9MX2m';
export const DEFAULT_USER_AVATAR_FOLDER_ID = '1LebjSvqY9dB9RU6jSswTRoiYMQ3uLG8_';
export const DEFAULT_ONLINE_PHOTO_FOLDER_ID = '1SQdt2sYvVfwzFqlu8j-fGJ87t2YlXv_m';
export const DEFAULT_CUSTOMER_CASE_PHOTO_FOLDER_ID = '1i2-u5g7NLH-vfL7d0bVcB2bQLU_FD9s_';
export const CUSTOMER_CASE_PHOTO_FOLDER_URL = `https://drive.google.com/drive/folders/${DEFAULT_CUSTOMER_CASE_PHOTO_FOLDER_ID}`;
export const SLIP_DRIVE_FOLDER_ID = '19M6rMtOH3gp8auYoEQwCEojYTbwk2XqX';
export const SLIP_DRIVE_FOLDER_URL = `https://drive.google.com/drive/folders/${SLIP_DRIVE_FOLDER_ID}`;
export const HIRED_TRANSFER_SLIP_SUBFOLDER_NAME = 'ใบโอนรถจ้าง';
export const WAREHOUSE_SALE_SLIP_SUBFOLDER_NAME = 'ขายหน้าโกดัง';

export interface DriveUploadResult {
  fileId: string;
  fileName: string;
  folderId?: string;
  folderName?: string;
  webViewLink: string;
  thumbnailUrl: string;
}

export interface DriveFolderTestResult {
  success: boolean;
  folderId?: string;
  folderName?: string;
  folderUrl?: string;
  message: string;
}

const DEFAULT_SPREADSHEET_ID = '1a4fKQhjvqwg486PXTO7VRPU65IPaUW_gEARl9Ky7USA';

export function extractDriveFolderId(input?: string | null): string {
  if (!input) return '';
  const str = String(input).trim();
  if (!str) return '';

  const folderMatch = str.match(/\/folders\/([a-zA-Z0-9_-]{10,})/);
  if (folderMatch) return folderMatch[1];

  const idMatch = str.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
  if (idMatch) return idMatch[1];

  if (/^[a-zA-Z0-9_-]{10,120}$/.test(str) && !str.includes('http')) {
    return str;
  }
  return '';
}

export function getDriveFolderUrl(folderIdOrUrl?: string | null): string {
  const id = extractDriveFolderId(folderIdOrUrl);
  return id ? `https://drive.google.com/drive/folders/${id}` : '';
}

function getConfiguredSheetsSettings(): {
  gasUrl?: string;
  spreadsheetId: string;
  storePhotoFolderId: string;
  checkInPhotoFolderId: string;
  onlinePhotoFolderId: string;
  paymentProofPhotoFolderId: string;
} {
  try {
    const savedConfig = localStorage.getItem('iora_sheets_config');
    if (savedConfig) {
      const parsed = JSON.parse(savedConfig);
      const storeFolder = extractDriveFolderId(parsed?.storePhotoFolderId);
      const checkInFolder = extractDriveFolderId(parsed?.checkInPhotoFolderId);
      const onlineFolder = extractDriveFolderId(parsed?.onlinePhotoFolderId);
      const paymentProofFolder = extractDriveFolderId(parsed?.paymentProofPhotoFolderId);
      const rawGas =
        parsed?.gasUrl && typeof parsed.gasUrl === 'string' && parsed.gasUrl.trim()
          ? parsed.gasUrl.trim()
          : '';
      const resolvedGasUrl =
        !rawGas || rawGas === LEGACY_DEFAULT_GAS_URL ? DEFAULT_GAS_URL : rawGas;
      return {
        gasUrl: resolvedGasUrl,
        spreadsheetId:
          parsed?.spreadsheetId && typeof parsed.spreadsheetId === 'string' && parsed.spreadsheetId.trim()
            ? parsed.spreadsheetId.trim()
            : DEFAULT_SPREADSHEET_ID,
        storePhotoFolderId: storeFolder || DEFAULT_STORE_PHOTO_FOLDER_ID,
        checkInPhotoFolderId: checkInFolder || DEFAULT_CHECKIN_PHOTO_FOLDER_ID,
        onlinePhotoFolderId: onlineFolder || DEFAULT_ONLINE_PHOTO_FOLDER_ID,
        paymentProofPhotoFolderId: paymentProofFolder || '',
      };
    }
  } catch {
    // ignore storage errors
  }
  return {
    gasUrl: DEFAULT_GAS_URL,
    spreadsheetId: DEFAULT_SPREADSHEET_ID,
    storePhotoFolderId: DEFAULT_STORE_PHOTO_FOLDER_ID,
    checkInPhotoFolderId: DEFAULT_CHECKIN_PHOTO_FOLDER_ID,
    onlinePhotoFolderId: DEFAULT_ONLINE_PHOTO_FOLDER_ID,
    paymentProofPhotoFolderId: '',
  };
}

function getBangkokDateParts(date: Date): { year: string; month: string; day: string; hour: string; minute: string } {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);

  const pick = (type: string) => parts.find((p) => p.type === type)?.value || '00';
  return {
    year: pick('year'),
    month: pick('month'),
    day: pick('day'),
    hour: pick('hour'),
    minute: pick('minute'),
  };
}

function sanitizeFilenamePart(val: string, fallback: string): string {
  const clean = String(val || '')
    .trim()
    .replace(/[\\/:*?"<>|\r\n]+/g, ' ')
    .replace(/\s+/g, '_')
    .slice(0, 60);
  return clean || fallback;
}

const DEFAULT_GAS_URL = SHEETS_DEFAULT_GAS_URL;

function isValidGasUrl(url?: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url.trim());
    return (
      parsed.protocol === 'https:' &&
      (parsed.hostname === 'script.google.com' || parsed.hostname === 'script.googleusercontent.com')
    );
  } catch {
    return false;
  }
}

function isStaleGasActionError(rawError?: string): boolean {
  if (!rawError) return false;
  return (
    rawError === 'Invalid action' ||
    rawError.includes('Invalid action') ||
    rawError.includes('กรุณาอัปเดตโค้ด Apps Script') ||
    rawError.includes('อุปกรณ์นี้ยังใช้ลิงก์ Apps Script เวอร์ชันเก่า')
  );
}

function formatGasDriveError(rawError: string, gasUrl?: string): string {
  if (
    rawError === 'Invalid action' ||
    rawError.includes('Invalid action') ||
    rawError.includes('กรุณาอัปเดตโค้ด Apps Script')
  ) {
    return 'อุปกรณ์นี้ยังใช้ลิงก์ Apps Script เวอร์ชันเก่า — กรุณาเปิดแอปบนเครื่องที่ตั้งค่าไว้แล้วกด "บันทึกการตั้งค่า" ในหน้าตั้งค่า 1 ครั้ง (เพื่อให้ซิงค์ไปทุกเครื่องอัตโนมัติ) หรือวางลิงก์ Apps Script (v4) ที่เมนูตั้งค่า > Google Sheets';
  }
  if (rawError.includes('DriveApp') && (rawError.includes('permission') || rawError.includes('auth/drive'))) {
    const shortUrl = (gasUrl || DEFAULT_GAS_URL).slice(-22);
    return `Apps Script (...${shortUrl}) ยังไม่มีสิทธิ์ Google Drive — จุดสำคัญ: ในหน้าขอสิทธิ์ของ Google ต้อง "ติ๊กถูกช่องสี่เหลี่ยม Google Drive (หรือ เลือกทั้งหมด)" ก่อนกด "ดำเนินการต่อ" แล้วรัน authorizeDrive ให้ผ่าน จากนั้นสร้าง New deployment (ดำเนินการในฐานะ: ฉัน / ทุกคน)\n[รายละเอียดจาก Google: ${rawError}]`;
  }
  return rawError;
}

async function trySelfHealDriveSettingsFromCloud(
  spreadsheetId: string,
  failedGasUrl?: string
): Promise<{
  gasUrl?: string;
  spreadsheetId: string;
  storePhotoFolderId: string;
  checkInPhotoFolderId: string;
} | null> {
  try {
    const cloud = await fetchSharedSystemConfig(spreadsheetId, failedGasUrl);
    if (!cloud?.gasUrl) return null;
    const currentEffective = (failedGasUrl || DEFAULT_GAS_URL).trim();
    if (cloud.gasUrl.trim() === currentEffective) return null;

    let merged: Record<string, any> = {};
    try {
      const saved = localStorage.getItem('iora_sheets_config');
      if (saved) merged = JSON.parse(saved) || {};
    } catch {
      merged = {};
    }

    const updated = {
      ...merged,
      spreadsheetId: merged.spreadsheetId || spreadsheetId,
      gasUrl: cloud.gasUrl.trim(),
      storePhotoFolderId:
        extractDriveFolderId(cloud.storePhotoFolderId) ||
        extractDriveFolderId(merged.storePhotoFolderId) ||
        '',
      checkInPhotoFolderId:
        extractDriveFolderId(cloud.checkInPhotoFolderId) ||
        extractDriveFolderId(merged.checkInPhotoFolderId) ||
        '',
    };

    try {
      localStorage.setItem('iora_sheets_config', JSON.stringify(updated));
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('iora_sheets_config_synced', { detail: updated }));
      }
    } catch {
      // ignore storage errors
    }

    return {
      gasUrl: updated.gasUrl,
      spreadsheetId: updated.spreadsheetId || spreadsheetId,
      storePhotoFolderId: updated.storePhotoFolderId || DEFAULT_STORE_PHOTO_FOLDER_ID,
      checkInPhotoFolderId: updated.checkInPhotoFolderId || DEFAULT_CHECKIN_PHOTO_FOLDER_ID,
    };
  } catch {
    return null;
  }
}

async function postDirectToGas(
  gasUrl: string | undefined,
  gasPayload: Record<string, any>
): Promise<Record<string, any>> {
  const targetUrl = isValidGasUrl(gasUrl) ? gasUrl!.trim() : DEFAULT_GAS_URL;
  let res: Response;
  try {
    res = await fetch(targetUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(gasPayload),
    });
  } catch (err: any) {
    if (isKnownDeadGasUrl(targetUrl)) {
      return {
        success: false,
        error:
          'ลิงก์ Google Apps Script เดิมถูกลบไปแล้ว (HTTP 404) เนื่องจากไฟล์ Google Sheet เดิมถูกลบ — กรุณาสร้าง Standalone Apps Script ใหม่ที่ script.google.com แล้ววางลิงก์ /exec ใหม่ในหน้าตั้งค่า > Google Drive รูปภาพ',
      };
    }
    return {
      success: false,
      error:
        'ไม่สามารถติดต่อ Google Apps Script URL นี้ได้ (Failed to fetch) — กรุณาตรวจสอบว่า URL ถูกต้อง (ลงท้ายด้วย /exec) และ Deploy ตั้งค่า Who has access = Anyone แล้ว',
    };
  }
  if (res.status === 404) {
    return {
      success: false,
      error:
        'ไม่พบลิงก์ Google Apps Script นี้ (HTTP 404) — สคริปต์เดิมอาจถูกลบไปพร้อมกับ Google Sheet เดิม กรุณาสร้าง Standalone Apps Script ใหม่ที่ script.google.com แล้วนำลิงก์ /exec ใหม่มาวาง',
    };
  }
  const text = await res.text();
  if (text.includes('<!DOCTYPE html>') || text.includes('<html')) {
    return {
      success: false,
      error:
        'ระบบหลังบ้าน Google Apps Script ยังไม่ได้เปิดสิทธิ์ Anyone หรือยังไม่ได้อนุญาตสิทธิ์ DriveApp กรุณาตั้งค่า Who has access = Anyone แล้ว Deploy ใหม่',
    };
  }
  let json: Record<string, any> = {};
  try {
    json = JSON.parse(text);
  } catch {
    return {
      success: false,
      error: `การตอบกลับจาก Apps Script ไม่ถูกต้อง (${res.status})`,
    };
  }
  if (json.error) {
    return { success: false, error: formatGasDriveError(String(json.error), targetUrl) };
  }
  return { success: true, ...json };
}

async function callDriveApiWithFallback(
  apiPath: string,
  apiPayload: Record<string, any>,
  gasFallbackPayload: Record<string, any>,
  gasUrl?: string
): Promise<Record<string, any>> {
  try {
    const res = await fetch(apiPath, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(apiPayload),
    });
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const data = (await res.json().catch(() => null)) as Record<string, any> | null;
      if (data && typeof data === 'object' && ('success' in data || 'error' in data)) {
        if (!data.success && data.error) {
          return { ...data, error: formatGasDriveError(String(data.error), gasUrl) };
        }
        return data;
      }
    }
    // Non-JSON response (e.g. reverse proxy 403/404/502 page) -> fall back directly to Apps Script
    return await postDirectToGas(gasUrl, gasFallbackPayload);
  } catch {
    // Network/proxy failure on local API route -> fall back directly to Apps Script
    return await postDirectToGas(gasUrl, gasFallbackPayload);
  }
}

export async function uploadStorePhotoToDrive(
  fileOrDataUrl: File | Blob | string,
  storeName: string,
  slotNumber: number
): Promise<DriveUploadResult> {
  const compressedDataUrl = await compressImageFile(fileOrDataUrl, 960, 960, 0.7);
  const { gasUrl, spreadsheetId, storePhotoFolderId } = getConfiguredSheetsSettings();
  const cleanStoreName = String(storeName || '').trim() || 'ร้านค้าใหม่';
  const mimeMatch = compressedDataUrl.match(/^data:([a-zA-Z0-9]+\/[a-zA-Z0-9-.+]+);base64,/);
  const mimeType = mimeMatch ? mimeMatch[1] : 'image/jpeg';
  const base64Data = compressedDataUrl.replace(/^data:[a-zA-Z0-9]+\/[a-zA-Z0-9-.+]+;base64,/, '');

  const performUpload = (cfg: { gasUrl?: string; spreadsheetId: string; storePhotoFolderId: string }) =>
    callDriveApiWithFallback(
      '/api/drive/upload-store-photo',
      {
        category: 'storefront',
        parentFolderId: cfg.storePhotoFolderId,
        storeName: cleanStoreName,
        slotNumber,
        imageDataUrl: compressedDataUrl,
        gasUrl: cfg.gasUrl,
        spreadsheetId: cfg.spreadsheetId,
      },
      {
        action: 'uploadDrivePhoto',
        spreadsheetId: cfg.spreadsheetId,
        parentFolderId: cfg.storePhotoFolderId,
        category: 'storefront',
        storeName: cleanStoreName,
        slotNumber,
        base64Data,
        mimeType,
      },
      cfg.gasUrl
    );

  let data = await performUpload({ gasUrl, spreadsheetId, storePhotoFolderId });

  if (!data?.success && isStaleGasActionError(data?.error)) {
    const healed = await trySelfHealDriveSettingsFromCloud(spreadsheetId, gasUrl);
    if (healed) {
      data = await performUpload(healed);
    }
  }

  if (!data?.success) {
    throw new Error(data?.error || 'บันทึกรูปถ่ายร้านค้าลง Google Drive ไม่สำเร็จ');
  }

  const fileId = String(data.fileId || '');
  const webViewLink =
    data.webViewLink || (fileId ? `https://drive.google.com/file/d/${fileId}/view` : '');

  return {
    fileId,
    fileName: String(data.fileName || `${cleanStoreName} รูปที่ ${slotNumber}.jpg`),
    folderId: data.folderId ? String(data.folderId) : undefined,
    folderName: data.folderName ? String(data.folderName) : undefined,
    webViewLink,
    thumbnailUrl: getDriveImageDisplayUrl(fileId || webViewLink),
  };
}

export async function uploadFleetPhotoToDrive(
  fileOrDataUrl: File | Blob | string,
  plateNumber: string,
  slotNumber: number
): Promise<DriveUploadResult> {
  const cleanPlate = String(plateNumber || '').trim() || 'รถใหม่';
  return uploadStorePhotoToDrive(fileOrDataUrl, `รถ_${cleanPlate}`, slotNumber);
}

export async function uploadMaintenancePhotoToDrive(
  fileOrDataUrl: File | Blob | string,
  plateNumber: string,
  slotNumber = 1
): Promise<DriveUploadResult> {
  const cleanPlate = String(plateNumber || '').trim() || 'ซ่อมบำรุง';
  return uploadStorePhotoToDrive(fileOrDataUrl, `ซ่อมบำรุง_${cleanPlate}`, slotNumber);
}

export async function uploadCheckInPhotoToDrive(
  fileOrDataUrl: File | Blob | string,
  options: {
    storeName: string;
    salespersonName?: string;
    date?: Date;
  }
): Promise<DriveUploadResult> {
  const compressedDataUrl = await compressImageFile(fileOrDataUrl, 960, 960, 0.7);
  const { gasUrl, spreadsheetId, storePhotoFolderId, checkInPhotoFolderId } =
    getConfiguredSheetsSettings();

  const targetDate = options.date || new Date();
  const { year, month, day, hour, minute } = getBangkokDateParts(targetDate);
  const subFolderName = `${year}-${month}`;
  const safeStore = sanitizeFilenamePart(options.storeName, 'ร้านค้า');
  const safeSales = sanitizeFilenamePart(options.salespersonName || '', 'พนักงาน');
  const customFileName = `${year}-${month}-${day}_${hour}${minute}_${safeStore}_${safeSales}.jpg`;

  const cleanStoreName = String(options.storeName || '').trim() || 'ร้านค้า';
  const mimeMatch = compressedDataUrl.match(/^data:([a-zA-Z0-9]+\/[a-zA-Z0-9-.+]+);base64,/);
  const mimeType = mimeMatch ? mimeMatch[1] : 'image/jpeg';
  const base64Data = compressedDataUrl.replace(/^data:[a-zA-Z0-9]+\/[a-zA-Z0-9-.+]+;base64,/, '');

  const performCheckInUpload = (cfg: {
    gasUrl?: string;
    spreadsheetId: string;
    storePhotoFolderId: string;
    checkInPhotoFolderId: string;
  }) => {
    const hasDedicated = Boolean(cfg.checkInPhotoFolderId);
    const parentId = cfg.checkInPhotoFolderId || cfg.storePhotoFolderId;
    return callDriveApiWithFallback(
      '/api/drive/upload-store-photo',
      {
        category: 'checkin',
        parentFolderId: parentId,
        useCheckInRootSubfolder: !hasDedicated,
        subFolderName,
        customFileName,
        storeName: cleanStoreName,
        imageDataUrl: compressedDataUrl,
        gasUrl: cfg.gasUrl,
        spreadsheetId: cfg.spreadsheetId,
      },
      {
        action: 'uploadDrivePhoto',
        spreadsheetId: cfg.spreadsheetId,
        parentFolderId: parentId,
        category: 'checkin',
        useCheckInRootSubfolder: !hasDedicated,
        subFolderName,
        customFileName,
        storeName: cleanStoreName,
        base64Data,
        mimeType,
      },
      cfg.gasUrl
    );
  };

  let data = await performCheckInUpload({
    gasUrl,
    spreadsheetId,
    storePhotoFolderId,
    checkInPhotoFolderId,
  });

  if (!data?.success && isStaleGasActionError(data?.error)) {
    const healed = await trySelfHealDriveSettingsFromCloud(spreadsheetId, gasUrl);
    if (healed) {
      data = await performCheckInUpload(healed);
    }
  }

  if (!data?.success) {
    throw new Error(data?.error || 'บันทึกรูปเช็คอินลง Google Drive ไม่สำเร็จ');
  }

  const fileId = String(data.fileId || '');
  const webViewLink =
    data.webViewLink || (fileId ? `https://drive.google.com/file/d/${fileId}/view` : '');

  return {
    fileId,
    fileName: String(data.fileName || customFileName),
    folderId: data.folderId ? String(data.folderId) : undefined,
    folderName: data.folderName ? String(data.folderName) : subFolderName,
    webViewLink,
    thumbnailUrl: getDriveImageDisplayUrl(fileId || webViewLink),
  };
}

export async function uploadHiredTransferSlipToDrive(
  fileOrDataUrl: File | Blob | string,
  options: {
    workDate: string; // YYYY-MM-DD
    driverName?: string;
    sequenceNumber?: number;
  }
): Promise<DriveUploadResult & { localDataUrl: string }> {
  // High clarity for A4 2x2 printing while staying compact (~150-320KB)
  const compressedDataUrl = await compressImageFile(fileOrDataUrl, 1400, 1400, 0.82);
  const { gasUrl, spreadsheetId } = getConfiguredSheetsSettings();

  const cleanWorkDate = /^\d{4}-\d{2}-\d{2}$/.test(options.workDate)
    ? options.workDate
    : new Date().toISOString().slice(0, 10);
  const subFolderName = HIRED_TRANSFER_SLIP_SUBFOLDER_NAME;
  const safeDriver = sanitizeFilenamePart(options.driverName || '', 'slip');
  const seq = options.sequenceNumber || 1;
  const customFileName = `slip_${cleanWorkDate}_${safeDriver}_${Date.now()}_${seq}.jpg`;

  const mimeMatch = compressedDataUrl.match(/^data:([a-zA-Z0-9]+\/[a-zA-Z0-9-.+]+);base64,/);
  const mimeType = mimeMatch ? mimeMatch[1] : 'image/jpeg';
  const base64Data = compressedDataUrl.replace(/^data:[a-zA-Z0-9]+\/[a-zA-Z0-9-.+]+;base64,/, '');

  // Strictly save all new hired transfer slips ONLY inside SLIP_DRIVE_FOLDER_ID / "ใบโอนรถจ้าง"
  const performSlipUpload = (cfg: {
    gasUrl?: string;
    spreadsheetId: string;
  }) => {
    const parentId = SLIP_DRIVE_FOLDER_ID;
    return callDriveApiWithFallback(
      '/api/drive/upload-store-photo',
      {
        category: 'checkin',
        parentFolderId: parentId,
        useCheckInRootSubfolder: false,
        subFolderName,
        customFileName,
        storeName: subFolderName,
        slotNumber: seq,
        imageDataUrl: compressedDataUrl,
        gasUrl: cfg.gasUrl,
        spreadsheetId: cfg.spreadsheetId,
      },
      {
        action: 'uploadDrivePhoto',
        spreadsheetId: cfg.spreadsheetId,
        parentFolderId: parentId,
        category: 'checkin',
        useCheckInRootSubfolder: false,
        subFolderName,
        customFileName,
        storeName: subFolderName,
        slotNumber: seq,
        base64Data,
        mimeType,
      },
      cfg.gasUrl
    );
  };

  let data = await performSlipUpload({ gasUrl, spreadsheetId });

  if (!data?.success && isStaleGasActionError(data?.error)) {
    const healed = await trySelfHealDriveSettingsFromCloud(spreadsheetId, gasUrl);
    if (healed) {
      data = await performSlipUpload(healed);
    }
  }

  if (!data?.success) {
    throw new Error(data?.error || 'อัพโหลดรูปสลิปขึ้น Google Drive ไม่สำเร็จ');
  }

  const fileId = String(data.fileId || '');
  const webViewLink =
    data.webViewLink || (fileId ? `https://drive.google.com/file/d/${fileId}/view` : '');

  return {
    fileId,
    fileName: String(data.fileName || customFileName),
    folderId: data.folderId ? String(data.folderId) : undefined,
    folderName: data.folderName ? String(data.folderName) : subFolderName,
    webViewLink,
    thumbnailUrl: getDriveImageDisplayUrl(fileId || webViewLink, 1400),
    localDataUrl: compressedDataUrl,
  };
}

export async function uploadWarehouseSaleSlipToDrive(
  fileOrDataUrl: File | Blob | string,
  options: {
    saleDate: string; // YYYY-MM-DD
    billNumber?: string;
    recordedBy?: string;
  }
): Promise<DriveUploadResult & { localDataUrl: string }> {
  const compressedDataUrl = await compressImageFile(fileOrDataUrl, 1280, 1280, 0.78);
  const { gasUrl, spreadsheetId } = getConfiguredSheetsSettings();

  const cleanSaleDate = /^\d{4}-\d{2}-\d{2}$/.test(options.saleDate)
    ? options.saleDate
    : new Date().toISOString().slice(0, 10);
  const subFolderName = WAREHOUSE_SALE_SLIP_SUBFOLDER_NAME;
  const safeBill = sanitizeFilenamePart(options.billNumber || '', 'WH');
  const safeStaff = sanitizeFilenamePart(options.recordedBy || '', 'store');
  const customFileName = `wh_slip_${cleanSaleDate}_${safeBill}_${safeStaff}_${Date.now()}.jpg`;

  const mimeMatch = compressedDataUrl.match(/^data:([a-zA-Z0-9]+\/[a-zA-Z0-9-.+]+);base64,/);
  const mimeType = mimeMatch ? mimeMatch[1] : 'image/jpeg';
  const base64Data = compressedDataUrl.replace(/^data:[a-zA-Z0-9]+\/[a-zA-Z0-9-.+]+;base64,/, '');

  // Strictly save all new warehouse counter sale slips ONLY inside SLIP_DRIVE_FOLDER_ID / "ขายหน้าโกดัง"
  const performSlipUpload = (cfg: {
    gasUrl?: string;
    spreadsheetId: string;
  }) => {
    const parentId = SLIP_DRIVE_FOLDER_ID;
    return callDriveApiWithFallback(
      '/api/drive/upload-store-photo',
      {
        category: 'checkin',
        parentFolderId: parentId,
        useCheckInRootSubfolder: false,
        subFolderName,
        customFileName,
        storeName: subFolderName,
        slotNumber: 1,
        imageDataUrl: compressedDataUrl,
        gasUrl: cfg.gasUrl,
        spreadsheetId: cfg.spreadsheetId,
      },
      {
        action: 'uploadDrivePhoto',
        spreadsheetId: cfg.spreadsheetId,
        parentFolderId: parentId,
        category: 'checkin',
        useCheckInRootSubfolder: false,
        subFolderName,
        customFileName,
        storeName: subFolderName,
        slotNumber: 1,
        base64Data,
        mimeType,
      },
      cfg.gasUrl
    );
  };

  let data = await performSlipUpload({ gasUrl, spreadsheetId });

  if (!data?.success && isStaleGasActionError(data?.error)) {
    const healed = await trySelfHealDriveSettingsFromCloud(spreadsheetId, gasUrl);
    if (healed) {
      data = await performSlipUpload(healed);
    }
  }

  if (!data?.success) {
    throw new Error(data?.error || 'อัปโหลดรูปสลิปขายหน้าโกดังขึ้น Google Drive ไม่สำเร็จ');
  }

  const fileId = String(data.fileId || '');
  const webViewLink =
    data.webViewLink || (fileId ? `https://drive.google.com/file/d/${fileId}/view` : '');

  return {
    fileId,
    fileName: String(data.fileName || customFileName),
    folderId: data.folderId ? String(data.folderId) : undefined,
    folderName: data.folderName ? String(data.folderName) : subFolderName,
    webViewLink,
    thumbnailUrl: getDriveImageDisplayUrl(fileId || webViewLink, 1280),
    localDataUrl: compressedDataUrl,
  };
}

export async function uploadOnlineDeliveryPhotoToDrive(
  fileOrDataUrl: File | Blob | string,
  options: {
    orderNumber: string;
    planDate: string; // YYYY-MM-DD
    slot: 'product' | 'receipt' | 'location' | 'odometer_start' | 'odometer_end';
    driverName?: string;
    customFolderId?: string;
  }
): Promise<DriveUploadResult> {
  // Compress to ~55-95KB for fast mobile uploads on 4G/5G while preserving legibility
  const compressedDataUrl = await compressImageFile(fileOrDataUrl, 960, 960, 0.68);
  const { gasUrl, spreadsheetId, storePhotoFolderId } = getConfiguredSheetsSettings();

  const cleanPlanDate = /^\d{4}-\d{2}-\d{2}$/.test(options.planDate)
    ? options.planDate
    : new Date().toISOString().slice(0, 10);
  const yearMonth = cleanPlanDate.slice(0, 7);
  const subFolderName = `POD_${yearMonth}`;
  const safeOrder = sanitizeFilenamePart(options.orderNumber || '', 'ORDER');
  const safeDriver = sanitizeFilenamePart(options.driverName || '', 'driver');
  const slotMap: Record<'product' | 'receipt' | 'location' | 'odometer_start' | 'odometer_end', string> = {
    product: 'product',
    receipt: 'receipt',
    location: 'location',
    odometer_start: 'odometer_start',
    odometer_end: 'odometer_end',
  };
  const slotLabel = slotMap[options.slot] || 'photo';
  const customFileName = `${cleanPlanDate}_${safeOrder}_${slotLabel}_${safeDriver}_${Date.now()}.jpg`;

  const targetParentFolderId =
    extractDriveFolderId(options.customFolderId) ||
    DEFAULT_ONLINE_PHOTO_FOLDER_ID ||
    storePhotoFolderId;

  const mimeMatch = compressedDataUrl.match(/^data:([a-zA-Z0-9]+\/[a-zA-Z0-9-.+]+);base64,/);
  const mimeType = mimeMatch ? mimeMatch[1] : 'image/jpeg';
  const base64Data = compressedDataUrl.replace(/^data:[a-zA-Z0-9]+\/[a-zA-Z0-9-.+]+;base64,/, '');

  const performPodUpload = (cfg: { gasUrl?: string; spreadsheetId: string }) =>
    callDriveApiWithFallback(
      '/api/drive/upload-store-photo',
      {
        category: 'checkin',
        parentFolderId: targetParentFolderId,
        useCheckInRootSubfolder: false,
        subFolderName,
        customFileName,
        storeName: subFolderName,
        imageDataUrl: compressedDataUrl,
        gasUrl: cfg.gasUrl,
        spreadsheetId: cfg.spreadsheetId,
      },
      {
        action: 'uploadDrivePhoto',
        spreadsheetId: cfg.spreadsheetId,
        parentFolderId: targetParentFolderId,
        category: 'checkin',
        useCheckInRootSubfolder: false,
        subFolderName,
        customFileName,
        storeName: subFolderName,
        base64Data,
        mimeType,
      },
      cfg.gasUrl
    );

  let data = await performPodUpload({ gasUrl, spreadsheetId });

  if (!data?.success && isStaleGasActionError(data?.error)) {
    const healed = await trySelfHealDriveSettingsFromCloud(spreadsheetId, gasUrl);
    if (healed) {
      data = await performPodUpload(healed);
    }
  }

  if (!data?.success) {
    throw new Error(data?.error || 'อัปโหลดรูปยืนยันการจัดส่งขึ้น Google Drive ไม่สำเร็จ');
  }

  const fileId = String(data.fileId || '');
  const webViewLink =
    data.webViewLink || (fileId ? `https://drive.google.com/file/d/${fileId}/view` : '');

  return {
    fileId,
    fileName: String(data.fileName || customFileName),
    folderId: data.folderId ? String(data.folderId) : undefined,
    folderName: data.folderName ? String(data.folderName) : subFolderName,
    webViewLink,
    thumbnailUrl: getDriveImageDisplayUrl(fileId || webViewLink, 1200),
  };
}

/**
 * อัปโหลดรูปภาพแนบเคสลูกค้าลง Google Drive โดยสร้างโฟลเดอร์ซ้อน 2 ชั้นอัตโนมัติ:
 * `<DEFAULT_CUSTOMER_CASE_PHOTO_FOLDER_ID> / YYYY-MM / CASEYYYYMM####`
 */
export async function uploadCustomerCasePhotoToDrive(
  fileOrDataUrl: File | Blob | string,
  options: {
    caseNumber: string;
    caseDate: string;
    slotNumber: number;
    recordedBy?: string;
    customFolderId?: string;
  }
): Promise<DriveUploadResult> {
  // บีบอัดฝั่งเบราว์เซอร์ ≤ 1280px (JPEG 0.78) เพื่อความคมชัดของข้อความแชท/เอกสารและอัปโหลดไว
  const compressedDataUrl = await compressImageFile(fileOrDataUrl, 1280, 1280, 0.78);
  const { gasUrl, spreadsheetId } = getConfiguredSheetsSettings();

  const bkkNow = new Date(Date.now() + 7 * 60 * 60 * 1000);
  const fallbackDate = bkkNow.toISOString().slice(0, 10);
  const cleanCaseDate = /^\d{4}-\d{2}-\d{2}$/.test(options.caseDate)
    ? options.caseDate
    : fallbackDate;
  const yearMonthFolder = cleanCaseDate.slice(0, 7);
  const safeCaseNumber = sanitizeFilenamePart(options.caseNumber || '', `CASE_${cleanCaseDate.replace(/-/g, '')}`);
  const subFolderPath = [yearMonthFolder, safeCaseNumber];
  const fallbackFlatSubFolder = `${yearMonthFolder} - ${safeCaseNumber}`;

  const compactStamp = bkkNow.toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const slot = Math.max(1, Math.min(3, Math.round(Number(options.slotNumber) || 1)));
  const customFileName = `${safeCaseNumber}_img${slot}_${compactStamp}.jpg`;

  const targetParentFolderId =
    extractDriveFolderId(options.customFolderId) || DEFAULT_CUSTOMER_CASE_PHOTO_FOLDER_ID;

  const mimeMatch = compressedDataUrl.match(/^data:([a-zA-Z0-9]+\/[a-zA-Z0-9-.+]+);base64,/);
  const mimeType = mimeMatch ? mimeMatch[1] : 'image/jpeg';
  const base64Data = compressedDataUrl.replace(/^data:[a-zA-Z0-9]+\/[a-zA-Z0-9-.+]+;base64,/, '');

  const performUpload = (cfg: { gasUrl?: string; spreadsheetId: string }) =>
    callDriveApiWithFallback(
      '/api/drive/upload-store-photo',
      {
        category: 'checkin',
        parentFolderId: targetParentFolderId,
        useCheckInRootSubfolder: false,
        subFolderPath,
        subFolderName: fallbackFlatSubFolder,
        customFileName,
        storeName: safeCaseNumber,
        slotNumber: slot,
        imageDataUrl: compressedDataUrl,
        gasUrl: cfg.gasUrl,
        spreadsheetId: cfg.spreadsheetId,
      },
      {
        action: 'uploadDrivePhoto',
        spreadsheetId: cfg.spreadsheetId,
        parentFolderId: targetParentFolderId,
        category: 'checkin',
        useCheckInRootSubfolder: false,
        subFolderPath,
        subFolderName: fallbackFlatSubFolder,
        customFileName,
        storeName: safeCaseNumber,
        slotNumber: slot,
        base64Data,
        mimeType,
      },
      cfg.gasUrl
    );

  let data = await performUpload({ gasUrl, spreadsheetId });

  if (!data?.success && isStaleGasActionError(data?.error)) {
    const healed = await trySelfHealDriveSettingsFromCloud(spreadsheetId, gasUrl);
    if (healed) {
      data = await performUpload(healed);
    }
  }

  if (!data?.success) {
    throw new Error(data?.error || 'อัปโหลดรูปภาพเคสลูกค้าลง Google Drive ไม่สำเร็จ');
  }

  const fileId = String(data.fileId || '');
  const webViewLink =
    data.webViewLink || (fileId ? `https://drive.google.com/file/d/${fileId}/view` : '');

  return {
    fileId,
    fileName: String(data.fileName || customFileName),
    folderId: data.folderId ? String(data.folderId) : undefined,
    folderName: data.folderName ? String(data.folderName) : safeCaseNumber,
    webViewLink,
    thumbnailUrl: getDriveImageDisplayUrl(fileId || webViewLink, 1200),
  };
}



export async function uploadUserAvatarToDrive(
  fileOrDataUrl: File | Blob | string,
  user: { id: string; name?: string }
): Promise<DriveUploadResult> {
  const compressedDataUrl = await compressAvatarImageFile(fileOrDataUrl, 320, 0.82);
  const { gasUrl, spreadsheetId } = getConfiguredSheetsSettings();

  const avatarFolderId = DEFAULT_USER_AVATAR_FOLDER_ID;
  const safeName = sanitizeFilenamePart(user.name || '', 'user');
  const safeId = sanitizeFilenamePart(user.id || '', 'id').slice(0, 24);
  const customFileName = `avatar_${safeName}_${safeId}_${Date.now()}.jpg`;

  const mimeMatch = compressedDataUrl.match(/^data:([a-zA-Z0-9]+\/[a-zA-Z0-9-.+]+);base64,/);
  const mimeType = mimeMatch ? mimeMatch[1] : 'image/jpeg';
  const base64Data = compressedDataUrl.replace(/^data:[a-zA-Z0-9]+\/[a-zA-Z0-9-.+]+;base64,/, '');

  const performAvatarUpload = (cfg: {
    gasUrl?: string;
    spreadsheetId: string;
  }) =>
    callDriveApiWithFallback(
      '/api/drive/upload-store-photo',
      {
        category: 'checkin',
        parentFolderId: avatarFolderId,
        useCheckInRootSubfolder: false,
        subFolderName: '',
        customFileName,
        storeName: safeName,
        imageDataUrl: compressedDataUrl,
        gasUrl: cfg.gasUrl,
        spreadsheetId: cfg.spreadsheetId,
      },
      {
        action: 'uploadDrivePhoto',
        spreadsheetId: cfg.spreadsheetId,
        parentFolderId: avatarFolderId,
        category: 'checkin',
        useCheckInRootSubfolder: false,
        subFolderName: '',
        customFileName,
        storeName: safeName,
        base64Data,
        mimeType,
      },
      cfg.gasUrl
    );

  let data = await performAvatarUpload({ gasUrl, spreadsheetId });

  if (!data?.success && isStaleGasActionError(data?.error)) {
    const healed = await trySelfHealDriveSettingsFromCloud(spreadsheetId, gasUrl);
    if (healed) {
      data = await performAvatarUpload(healed);
    }
  }

  if (!data?.success) {
    throw new Error(data?.error || 'อัปโหลดรูปโปรไฟล์ขึ้น Google Drive ไม่สำเร็จ');
  }

  const fileId = String(data.fileId || '');
  const webViewLink =
    data.webViewLink || (fileId ? `https://drive.google.com/file/d/${fileId}/view` : '');

  return {
    fileId,
    fileName: String(data.fileName || customFileName),
    folderId: data.folderId ? String(data.folderId) : avatarFolderId,
    folderName: data.folderName ? String(data.folderName) : 'Profile images',
    webViewLink,
    thumbnailUrl: getDriveImageDisplayUrl(fileId || webViewLink, 320),
  };
}

export async function testDriveFolderConnection(
  folderIdOrUrl: string,
  overrideGasUrl?: string,
  overrideSpreadsheetId?: string
): Promise<DriveFolderTestResult> {
  const folderId = extractDriveFolderId(folderIdOrUrl);
  if (!folderId) {
    return {
      success: false,
      message: 'กรุณาระบุ Google Drive Folder ID หรือ URL โฟลเดอร์ที่ถูกต้อง',
    };
  }

  const configured = getConfiguredSheetsSettings();
  const effectiveGasUrl = overrideGasUrl?.trim() || configured.gasUrl;
  const effectiveSpreadsheetId = overrideSpreadsheetId?.trim() || configured.spreadsheetId;

  const runFolderTest = (targetGasUrl?: string) =>
    callDriveApiWithFallback(
      '/api/drive/test-folder',
      {
        folderId,
        gasUrl: targetGasUrl,
        spreadsheetId: effectiveSpreadsheetId,
      },
      {
        action: 'testDriveFolder',
        spreadsheetId: effectiveSpreadsheetId,
        folderId,
      },
      targetGasUrl
    );

  let data = await runFolderTest(effectiveGasUrl);

  if (!data?.success && !overrideGasUrl && isStaleGasActionError(data?.error)) {
    const healed = await trySelfHealDriveSettingsFromCloud(effectiveSpreadsheetId, effectiveGasUrl);
    if (healed?.gasUrl) {
      data = await runFolderTest(healed.gasUrl);
    }
  }

  if (!data?.success) {
    return {
      success: false,
      message: data?.error || 'ไม่สามารถเชื่อมต่อโฟลเดอร์ได้',
    };
  }

  return {
    success: true,
    folderId: String(data.folderId || folderId),
    folderName: String(data.folderName || 'Google Drive Folder'),
    folderUrl: String(data.folderUrl || `https://drive.google.com/drive/folders/${folderId}`),
    message: `เชื่อมต่อโฟลเดอร์ "${data.folderName || folderId}" สำเร็จ!`,
  };
}

export async function deleteStorePhotoFromDrive(urlOrId: string): Promise<void> {
  const fileId = extractDriveFileId(urlOrId);
  if (!fileId) return;

  const { gasUrl, spreadsheetId } = getConfiguredSheetsSettings();
  const data = await callDriveApiWithFallback(
    '/api/drive/delete-store-photo',
    {
      fileId,
      gasUrl,
      spreadsheetId,
    },
    {
      action: 'deleteDrivePhoto',
      spreadsheetId,
      fileId,
    },
    gasUrl
  );

  if (data?.success === false) {
    throw new Error(data?.error || 'ไม่สามารถลบไฟล์รูปภาพได้');
  }
}

export function extractDriveFileId(urlOrId: string): string | null {
  if (!urlOrId) return null;
  const str = String(urlOrId).trim();
  if (str.startsWith('data:')) return null;

  const dMatch = str.match(/\/d\/([a-zA-Z0-9_-]{10,})/);
  if (dMatch) return dMatch[1];

  const idMatch = str.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
  if (idMatch) return idMatch[1];

  if (/^[a-zA-Z0-9_-]{15,}$/.test(str) && !str.includes('http')) {
    return str;
  }
  return null;
}

export function isGoogleDriveUrl(url: string): boolean {
  return Boolean(extractDriveFileId(url)) || /drive\.google\.com/i.test(String(url || ''));
}

export function getDriveImageDisplayUrl(urlOrId: string, width = 800): string {
  const str = String(urlOrId || '').trim();
  if (!str) return '';
  const fileId = extractDriveFileId(str);
  if (fileId) {
    return `https://drive.google.com/thumbnail?id=${fileId}&sz=w${width}`;
  }
  if (/^data:image\/(jpeg|jpg|png|webp|gif);base64,/i.test(str) || /^https?:\/\//i.test(str)) {
    return str;
  }
  return '';
}

export function getDriveViewUrl(urlOrId: string): string {
  const str = String(urlOrId || '').trim();
  if (!str) return '';
  const fileId = extractDriveFileId(str);
  if (fileId) {
    return `https://drive.google.com/file/d/${fileId}/view`;
  }
  if (/^https?:\/\//i.test(str)) {
    return str;
  }
  return '';
}

// ============================================================
// Background Pre-Upload & Deduplication Cache (Store & Check-In)
// ============================================================
const preUploadInFlightMap = new Map<string, Promise<DriveUploadResult>>();
const preUploadResolvedMap = new Map<string, string>();
const MAX_PREUPLOAD_CACHE_ENTRIES = 40;

function getDataUrlFingerprint(dataUrl: string): string {
  const len = dataUrl.length;
  const head = dataUrl.slice(0, 80);
  const mid = dataUrl.slice(Math.floor(len / 2), Math.floor(len / 2) + 40);
  const tail = dataUrl.slice(-80);
  return `${len}:${head}:${mid}:${tail}`;
}

function prunePreUploadCaches() {
  if (preUploadResolvedMap.size > MAX_PREUPLOAD_CACHE_ENTRIES) {
    const oldestKey = preUploadResolvedMap.keys().next().value;
    if (oldestKey) preUploadResolvedMap.delete(oldestKey);
  }
  if (preUploadInFlightMap.size > MAX_PREUPLOAD_CACHE_ENTRIES) {
    const oldestKey = preUploadInFlightMap.keys().next().value;
    if (oldestKey) preUploadInFlightMap.delete(oldestKey);
  }
}

export function getCachedPreUploadedUrl(urlOrDataUrl: string): string | null {
  if (!urlOrDataUrl || !urlOrDataUrl.startsWith('data:')) return urlOrDataUrl || null;
  const key = getDataUrlFingerprint(urlOrDataUrl);
  return preUploadResolvedMap.get(key) || null;
}

export function preUploadStorePhoto(
  dataUrl: string,
  storeName: string,
  slotNumber: number
): Promise<DriveUploadResult> {
  const key = getDataUrlFingerprint(dataUrl);
  const resolvedUrl = preUploadResolvedMap.get(key);
  if (resolvedUrl) {
    return Promise.resolve({
      fileId: extractDriveFileId(resolvedUrl) || '',
      fileName: `${storeName || 'ร้านค้าใหม่'} รูปที่ ${slotNumber}.jpg`,
      webViewLink: resolvedUrl,
      thumbnailUrl: getDriveImageDisplayUrl(resolvedUrl),
    });
  }

  const existing = preUploadInFlightMap.get(key);
  if (existing) return existing;

  prunePreUploadCaches();
  const promise = uploadStorePhotoToDrive(dataUrl, storeName, slotNumber)
    .then((result) => {
      if (result.webViewLink) {
        preUploadResolvedMap.set(key, result.webViewLink);
      }
      preUploadInFlightMap.delete(key);
      return result;
    })
    .catch((err) => {
      preUploadInFlightMap.delete(key);
      throw err;
    });

  preUploadInFlightMap.set(key, promise);
  return promise;
}

export async function resolveStorePhotoUrl(
  urlOrDataUrl: string,
  storeName: string,
  slotNumber: number
): Promise<string> {
  if (!urlOrDataUrl || !urlOrDataUrl.startsWith('data:')) {
    return urlOrDataUrl;
  }
  const uploaded = await preUploadStorePhoto(urlOrDataUrl, storeName, slotNumber);
  return uploaded.webViewLink;
}

export function preUploadCheckInPhoto(
  dataUrl: string,
  options: {
    storeName: string;
    salespersonName?: string;
    date?: Date;
  }
): Promise<DriveUploadResult> {
  const key = getDataUrlFingerprint(dataUrl);
  const resolvedUrl = preUploadResolvedMap.get(key);
  if (resolvedUrl) {
    return Promise.resolve({
      fileId: extractDriveFileId(resolvedUrl) || '',
      fileName: `${options.storeName || 'ร้านค้า'}.jpg`,
      webViewLink: resolvedUrl,
      thumbnailUrl: getDriveImageDisplayUrl(resolvedUrl),
    });
  }

  const existing = preUploadInFlightMap.get(key);
  if (existing) return existing;

  prunePreUploadCaches();
  const promise = uploadCheckInPhotoToDrive(dataUrl, options)
    .then((result) => {
      if (result.webViewLink) {
        preUploadResolvedMap.set(key, result.webViewLink);
      }
      preUploadInFlightMap.delete(key);
      return result;
    })
    .catch((err) => {
      preUploadInFlightMap.delete(key);
      throw err;
    });

  preUploadInFlightMap.set(key, promise);
  return promise;
}

export async function resolveCheckInPhotoUrl(
  urlOrDataUrl: string,
  options: {
    storeName: string;
    salespersonName?: string;
    date?: Date;
  }
): Promise<string> {
  if (!urlOrDataUrl || !urlOrDataUrl.startsWith('data:')) {
    return urlOrDataUrl;
  }
  const uploaded = await preUploadCheckInPhoto(urlOrDataUrl, options);
  return uploaded.webViewLink;
}

export function preUploadOnlineDeliveryPhoto(
  dataUrl: string,
  options: {
    orderNumber: string;
    planDate: string;
    slot: 'product' | 'receipt' | 'location';
    driverName?: string;
    customFolderId?: string;
  }
): Promise<DriveUploadResult> {
  const key = getDataUrlFingerprint(dataUrl);
  const resolvedUrl = preUploadResolvedMap.get(key);
  if (resolvedUrl) {
    return Promise.resolve({
      fileId: extractDriveFileId(resolvedUrl) || '',
      fileName: `${options.planDate}_${options.orderNumber}_${options.slot}.jpg`,
      webViewLink: resolvedUrl,
      thumbnailUrl: getDriveImageDisplayUrl(resolvedUrl, 1200),
    });
  }

  const existing = preUploadInFlightMap.get(key);
  if (existing) return existing;

  prunePreUploadCaches();
  const promise = uploadOnlineDeliveryPhotoToDrive(dataUrl, options)
    .then((result) => {
      const url = result.webViewLink || result.thumbnailUrl;
      if (url) {
        preUploadResolvedMap.set(key, url);
      }
      preUploadInFlightMap.delete(key);
      return result;
    })
    .catch((err) => {
      preUploadInFlightMap.delete(key);
      throw err;
    });

  preUploadInFlightMap.set(key, promise);
  return promise;
}

export async function resolveOnlineDeliveryPhotoUrl(
  urlOrDataUrl: string,
  options: {
    orderNumber: string;
    planDate: string;
    slot: 'product' | 'receipt' | 'location';
    driverName?: string;
    customFolderId?: string;
  }
): Promise<string> {
  if (!urlOrDataUrl || !urlOrDataUrl.startsWith('data:')) {
    return urlOrDataUrl;
  }
  const uploaded = await preUploadOnlineDeliveryPhoto(urlOrDataUrl, options);
  return uploaded.webViewLink || uploaded.thumbnailUrl;
}

export async function uploadPaymentProofPhotoToDrive(
  fileOrDataUrl: File | Blob | string,
  options: {
    orderNumber: string;
    dateIso?: string;
    paymentMethod: 'cash' | 'transfer';
    stage?: 'driver_pod' | 'settlement';
    collectorName?: string;
    customFolderId?: string;
  }
): Promise<DriveUploadResult> {
  const compressedDataUrl =
    typeof fileOrDataUrl === 'string' && fileOrDataUrl.startsWith('data:')
      ? fileOrDataUrl
      : await compressImageFile(fileOrDataUrl, 1280, 1280, 0.8);

  const cfgSettings = getConfiguredSheetsSettings();
  const targetParentFolderId =
    extractDriveFolderId(options.customFolderId) ||
    cfgSettings.paymentProofPhotoFolderId ||
    cfgSettings.onlinePhotoFolderId ||
    DEFAULT_ONLINE_PHOTO_FOLDER_ID;

  const { year, month, day, hour, minute } = getBangkokDateParts(new Date());
  const datePart =
    options.dateIso && /^\d{4}-\d{2}-\d{2}$/.test(options.dateIso)
      ? options.dateIso
      : `${year}-${month}-${day}`;
  const subFolderName = `หลักฐานรับเงิน_${datePart}`;
  const safeOrder = sanitizeFilenamePart(options.orderNumber, 'ORDER');
  const methodPart = options.paymentMethod === 'transfer' ? 'TRANSFER' : 'CASH';
  const stagePart = options.stage === 'settlement' ? 'SETTLE' : 'POD';
  const safeCollector = sanitizeFilenamePart(options.collectorName || '', 'staff').slice(0, 24);
  const customFileName = `${datePart}_${safeOrder}_${stagePart}_${methodPart}_${hour}${minute}_${safeCollector}.jpg`;

  const mimeMatch = compressedDataUrl.match(/^data:([a-zA-Z0-9]+\/[a-zA-Z0-9-.+]+);base64,/);
  if (!mimeMatch) {
    throw new Error('ไฟล์รูปหลักฐานการเก็บเงินไม่ถูกต้อง กรุณาลองเลือกไฟล์ใหม่อีกครั้ง');
  }
  const mimeType = mimeMatch[1];
  const base64Data = compressedDataUrl.slice(mimeMatch[0].length).replace(/\s+/g, '');

  const performUpload = (cfg: { gasUrl?: string; spreadsheetId: string }) =>
    callDriveApiWithFallback(
      '/api/drive/upload-store-photo',
      {
        category: 'checkin',
        parentFolderId: targetParentFolderId,
        useCheckInRootSubfolder: false,
        subFolderName,
        customFileName,
        storeName: subFolderName,
        imageDataUrl: compressedDataUrl,
        gasUrl: cfg.gasUrl,
        spreadsheetId: cfg.spreadsheetId,
      },
      {
        action: 'uploadDrivePhoto',
        spreadsheetId: cfg.spreadsheetId,
        parentFolderId: targetParentFolderId,
        category: 'checkin',
        useCheckInRootSubfolder: false,
        subFolderName,
        customFileName,
        storeName: subFolderName,
        base64Data,
        mimeType,
      },
      cfg.gasUrl
    );

  let data = await performUpload({ gasUrl: cfgSettings.gasUrl, spreadsheetId: cfgSettings.spreadsheetId });
  if (!data?.success && isStaleGasActionError(data?.error)) {
    const healed = await trySelfHealDriveSettingsFromCloud(
      cfgSettings.spreadsheetId,
      cfgSettings.gasUrl
    );
    if (healed) {
      data = await performUpload(healed);
    }
  }

  if (!data?.success) {
    throw new Error(data?.error || 'อัปโหลดรูปหลักฐานการเก็บเงินขึ้น Google Drive ไม่สำเร็จ');
  }

  const fileId = String(data.fileId || '');
  const webViewLink =
    data.webViewLink || (fileId ? `https://drive.google.com/file/d/${fileId}/view` : '');

  return {
    fileId,
    fileName: String(data.fileName || customFileName),
    folderId: data.folderId ? String(data.folderId) : targetParentFolderId,
    folderName: data.folderName ? String(data.folderName) : subFolderName,
    webViewLink,
    thumbnailUrl: getDriveImageDisplayUrl(fileId || webViewLink, 1200),
  };
}

export function preUploadPaymentProofPhoto(
  dataUrl: string,
  options: {
    orderNumber: string;
    dateIso?: string;
    paymentMethod: 'cash' | 'transfer';
    stage?: 'driver_pod' | 'settlement';
    collectorName?: string;
    customFolderId?: string;
  }
): Promise<DriveUploadResult> {
  const key = getDataUrlFingerprint(dataUrl);
  const resolvedUrl = preUploadResolvedMap.get(key);
  if (resolvedUrl) {
    return Promise.resolve({
      fileId: extractDriveFileId(resolvedUrl) || '',
      fileName: `${options.orderNumber}_payment_proof.jpg`,
      webViewLink: resolvedUrl,
      thumbnailUrl: getDriveImageDisplayUrl(resolvedUrl, 1200),
    });
  }

  const existing = preUploadInFlightMap.get(key);
  if (existing) return existing;

  prunePreUploadCaches();
  const promise = uploadPaymentProofPhotoToDrive(dataUrl, options)
    .then((result) => {
      const url = result.webViewLink || result.thumbnailUrl;
      if (url) {
        preUploadResolvedMap.set(key, url);
      }
      preUploadInFlightMap.delete(key);
      return result;
    })
    .catch((err) => {
      preUploadInFlightMap.delete(key);
      throw err;
    });

  preUploadInFlightMap.set(key, promise);
  return promise;
}

export async function resolvePaymentProofPhotoUrl(
  urlOrDataUrl: string,
  options: {
    orderNumber: string;
    dateIso?: string;
    paymentMethod: 'cash' | 'transfer';
    stage?: 'driver_pod' | 'settlement';
    collectorName?: string;
    customFolderId?: string;
  }
): Promise<string> {
  if (!urlOrDataUrl || !urlOrDataUrl.startsWith('data:')) {
    return urlOrDataUrl;
  }
  const uploaded = await preUploadPaymentProofPhoto(urlOrDataUrl, options);
  return uploaded.webViewLink || uploaded.thumbnailUrl;
}

export async function uploadChatImageToDrive(
  file: File,
  senderName: string
): Promise<DriveUploadResult> {
  const compressedDataUrl = await compressImageFile(file, 1400, 1400, 0.82);
  const { gasUrl, spreadsheetId, checkInPhotoFolderId } = getConfiguredSheetsSettings();
  const targetFolderId = checkInPhotoFolderId || DEFAULT_CHECKIN_PHOTO_FOLDER_ID;

  const { year, month, day, hour, minute } = getBangkokDateParts(new Date());
  const safeSender = sanitizeFilenamePart(senderName, 'staff');
  const randomSuffix = Math.random().toString(36).slice(2, 6);
  const customFileName = `chat_${year}${month}${day}_${hour}${minute}_${safeSender}_${randomSuffix}.jpg`;

  const mimeMatch = compressedDataUrl.match(/^data:([a-zA-Z0-9]+\/[a-zA-Z0-9-.+]+);base64,/);
  if (!mimeMatch) {
    throw new Error('ไฟล์รูปภาพไม่ถูกต้องหรือไม่สามารถแปลงเป็นข้อมูลรูปภาพได้ กรุณาลองเลือกไฟล์อื่น');
  }
  const mimeType = mimeMatch[1];
  const base64Data = compressedDataUrl
    .slice(mimeMatch[0].length)
    .replace(/\s+/g, '');

  if (!base64Data || base64Data.length < 32) {
    throw new Error('ข้อมูลรูปภาพว่างเปล่า กรุณาลองเลือกรูปภาพใหม่อีกครั้ง');
  }

  const performUpload = (cfg: { gasUrl?: string; spreadsheetId: string }) =>
    callDriveApiWithFallback(
      '/api/drive/upload-store-photo',
      {
        category: 'checkin',
        parentFolderId: targetFolderId,
        useCheckInRootSubfolder: false,
        subFolderName: 'ห้องแชททีม',
        customFileName,
        storeName: safeSender,
        imageDataUrl: compressedDataUrl,
        gasUrl: cfg.gasUrl,
        spreadsheetId: cfg.spreadsheetId,
      },
      {
        action: 'uploadDrivePhoto',
        spreadsheetId: cfg.spreadsheetId,
        parentFolderId: targetFolderId,
        category: 'checkin',
        useCheckInRootSubfolder: false,
        subFolderName: 'ห้องแชททีม',
        customFileName,
        storeName: safeSender,
        base64Data,
        mimeType,
      },
      cfg.gasUrl
    );

  let data = await performUpload({ gasUrl, spreadsheetId });
  if (!data?.success && isStaleGasActionError(data?.error)) {
    const healed = await trySelfHealDriveSettingsFromCloud(spreadsheetId, gasUrl);
    if (healed) {
      data = await performUpload(healed);
    }
  }

  if (!data?.success) {
    throw new Error(data?.error || 'อัปโหลดรูปภาพในห้องแชทขึ้น Google Drive ไม่สำเร็จ');
  }

  const fileId = String(data.fileId || '');
  const webViewLink =
    data.webViewLink || (fileId ? `https://drive.google.com/file/d/${fileId}/view` : '');

  return {
    fileId,
    fileName: String(data.fileName || customFileName),
    folderId: data.folderId ? String(data.folderId) : targetFolderId,
    folderName: data.folderName ? String(data.folderName) : 'ห้องแชททีม',
    webViewLink,
    thumbnailUrl: getDriveImageDisplayUrl(fileId || webViewLink, 1200),
  };
}



