import express from 'express';
import http from 'http';
import path from 'path';
import crypto from 'crypto';
import 'dotenv/config';
import {
  geocodeThaiAddressDirect,
  computeOsrmRouteDirect,
  isValidLatLng,
} from './src/utils/freeMapsCore.ts';
import {
  lookupPublicTracking,
  lookupPublicTrackingPhotos,
} from './src/utils/publicTrackingCore.ts';
import lineNotifyHandler from './api/line-notify.ts';
import readOdometerHandler from './api/gemini/read-odometer.ts';
import readMaintenanceQuoteHandler from './api/gemini/read-maintenance-quote.ts';
import youtubeMetaHandler from './api/chat/youtube-meta.ts';
import youtubeSearchHandler from './api/chat/youtube-search.ts';
import pushConfigHandler from './api/push/config.ts';
import pushSendHandler from './api/push/send.ts';
import voiceIceHandler from './api/chat/voice-ice.ts';
import readSheetTabHandler from './api/sheets/read-tab.ts';

const PARENT_DRIVE_FOLDER_ID = '1OMgGdY7DM78UviFNLJ-Wi_t_ayjsH5V4';
const DEFAULT_CHECKIN_PHOTO_FOLDER_ID = '1pxTvmm0S2VJru-yP7yomVNUom7g9MX2m';
const DEFAULT_USER_AVATAR_FOLDER_ID = '1LebjSvqY9dB9RU6jSswTRoiYMQ3uLG8_';
const DEFAULT_ONLINE_PHOTO_FOLDER_ID = '1SQdt2sYvVfwzFqlu8j-fGJ87t2YlXv_m';
const DEFAULT_SPREADSHEET_ID = '1a4fKQhjvqwg486PXTO7VRPU65IPaUW_gEARl9Ky7USA';
const LEGACY_DEFAULT_GAS_URL =
  'https://script.google.com/macros/s/AKfycbzfqWujgz3EhJJ4fJ6DEf6J6RibJvyp_b8QA2OwVAhN1WG4gVEr2OnrOXtqvJnJqMU9/exec';
const DEFAULT_GAS_URL =
  'https://script.google.com/macros/s/AKfycbzlUqmp9Qf4MT4t_m74j26IEU_wOMv3t41mVIJp3ZL8-4e4KqZgjOPE1rucgi6Feg/exec';

let cachedServiceAccountToken: { token: string; expiresAt: number } | null = null;

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function getServiceAccountDriveToken(): Promise<string | null> {
  const clientEmail = process.env.GOOGLE_CLIENT_EMAIL?.trim();
  const rawPrivateKey = process.env.GOOGLE_PRIVATE_KEY;
  if (!clientEmail || !rawPrivateKey) return null;

  if (cachedServiceAccountToken && Date.now() < cachedServiceAccountToken.expiresAt - 60000) {
    return cachedServiceAccountToken.token;
  }

  const privateKey = rawPrivateKey.replace(/\\n/g, '\n');
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claimSet = base64UrlEncode(
    JSON.stringify({
      iss: clientEmail,
      scope: 'https://www.googleapis.com/auth/drive',
      aud: 'https://oauth2.googleapis.com/token',
      exp: nowSec + 3600,
      iat: nowSec,
    })
  );

  const unsignedJwt = `${header}.${claimSet}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsignedJwt);
  signer.end();
  const signature = base64UrlEncode(signer.sign(privateKey));
  const assertion = `${unsignedJwt}.${signature}`;

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });

  if (!tokenRes.ok) {
    const errText = await tokenRes.text();
    throw new Error(`Service Account token error (${tokenRes.status}): ${errText}`);
  }

  const tokenJson = (await tokenRes.json()) as { access_token?: string; expires_in?: number };
  if (!tokenJson.access_token) {
    throw new Error('Service Account did not return an access_token');
  }

  cachedServiceAccountToken = {
    token: tokenJson.access_token,
    expiresAt: Date.now() + (tokenJson.expires_in || 3600) * 1000,
  };
  return cachedServiceAccountToken.token;
}

function sanitizeDriveName(name: unknown, fallback = 'ร้านค้าใหม่'): string {
  const cleaned = String(name || '')
    .trim()
    .replace(/[\\/:*?"<>|\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || fallback;
}

function validateDriveId(id: unknown): string | null {
  if (typeof id !== 'string') return null;
  const trimmed = id.trim();
  if (!trimmed) return null;
  return /^[a-zA-Z0-9_-]{10,120}$/.test(trimmed) ? trimmed : null;
}

const ALLOWED_GAS_HOSTS = new Set(['script.google.com', 'script.googleusercontent.com']);

function resolveValidatedGasUrl(candidate: unknown): string | null {
  const candidateStr = typeof candidate === 'string' ? candidate.trim() : '';
  const raw =
    (candidateStr && candidateStr !== LEGACY_DEFAULT_GAS_URL ? candidateStr : '') ||
    process.env.GAS_URL?.trim() ||
    DEFAULT_GAS_URL;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' || !ALLOWED_GAS_HOSTS.has(parsed.hostname.toLowerCase())) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif']);

async function ensureSubfolderWithToken(
  accessToken: string,
  parentFolderId: string,
  folderName: string
): Promise<string> {
  const safeName = sanitizeDriveName(folderName, 'อื่นๆ');
  const escaped = safeName.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const q = encodeURIComponent(
    `name='${escaped}' and mimeType='application/vnd.google-apps.folder' and '${parentFolderId}' in parents and trashed=false`
  );

  const searchRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)&spaces=drive&supportsAllDrives=true&includeItemsFromAllDrives=true`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );

  if (searchRes.ok) {
    const data = (await searchRes.json()) as { files?: Array<{ id?: string }> };
    if (Array.isArray(data.files) && data.files[0]?.id) {
      return data.files[0].id;
    }
  }

  const createRes = await fetch(
    'https://www.googleapis.com/drive/v3/files?fields=id,name&supportsAllDrives=true',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: safeName,
        mimeType: 'application/vnd.google-apps.folder',
        parents: [parentFolderId],
      }),
    }
  );

  if (!createRes.ok) {
    const errText = await createRes.text();
    throw new Error(`ไม่สามารถสร้างโฟลเดอร์ "${safeName}" ใน Google Drive ได้ (${createRes.status}): ${errText}`);
  }

  const created = (await createRes.json()) as { id: string };
  return created.id;
}


async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(express.json({ limit: '50mb' }));
  app.use(express.urlencoded({ limit: '50mb', extended: true }));

  // Health check
  app.get('/api/health', (req, res) => {
    res.json({
      status: 'ok',
      timestamp: new Date().toISOString(),
      routes: ['drive-upload', 'read-odometer', 'read-maintenance-quote', 'session-time'],
    });
  });

  // Authoritative server clock for cross-device timestamp alignment (concurrent-login ordering & media sync)
  app.get('/api/session/time', (_req, res) => {
    const THAILAND_OFFSET_MS = 7 * 60 * 60 * 1000;
    const DAY_MS = 24 * 60 * 60 * 1000;
    const serverTimeMs = Date.now();
    const shifted = serverTimeMs + THAILAND_OFFSET_MS;
    const bkk = new Date(shifted);
    const bangkokDateKey = `${bkk.getUTCFullYear()}-${String(bkk.getUTCMonth() + 1).padStart(2, '0')}-${String(bkk.getUTCDate()).padStart(2, '0')}`;
    const nextMidnightMs = Math.floor(shifted / DAY_MS) * DAY_MS + DAY_MS - THAILAND_OFFSET_MS;

    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.json({
      serverTimeMs,
      bangkokDateKey,
      nextMidnightMs,
      timezone: 'Asia/Bangkok',
    });
  });

  // Backend Google Drive upload for storefront & check-in photos (no client sign-in required)
  app.post('/api/drive/upload-store-photo', async (req, res) => {
    try {
      const {
        storeName,
        slotNumber,
        imageDataUrl,
        gasUrl,
        spreadsheetId,
        parentFolderId,
        category,
        subFolderName,
        customFileName,
        useCheckInRootSubfolder,
      } = req.body || {};

      if (!imageDataUrl || typeof imageDataUrl !== 'string') {
        return res.status(400).json({ success: false, error: 'ไม่พบข้อมูลรูปภาพสำหรับอัปโหลด' });
      }

      const mimeMatch = imageDataUrl.match(/^data:([a-zA-Z0-9]+\/[a-zA-Z0-9-.+]+);base64,/);
      const rawMime = mimeMatch ? mimeMatch[1].toLowerCase() : 'image/jpeg';
      if (!ALLOWED_IMAGE_MIMES.has(rawMime)) {
        return res.status(400).json({
          success: false,
          error: 'รองรับเฉพาะไฟล์รูปภาพ (.jpg, .png, .webp, .gif) เท่านั้น',
        });
      }
      const mimeType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
      const base64Data = imageDataUrl.replace(/^data:[a-zA-Z0-9]+\/[a-zA-Z0-9-.+]+;base64,/, '');
      if (!base64Data || base64Data.length > 15 * 1024 * 1024) {
        return res.status(400).json({
          success: false,
          error: 'ขนาดไฟล์รูปภาพไม่ถูกต้องหรือใหญ่เกินกำหนด',
        });
      }

      const photoCategory =
        category === 'checkin' ? 'checkin' : category === 'avatar' ? 'avatar' : 'storefront';
      const defaultFolderForCategory =
        photoCategory === 'checkin'
          ? DEFAULT_CHECKIN_PHOTO_FOLDER_ID
          : photoCategory === 'avatar'
            ? DEFAULT_USER_AVATAR_FOLDER_ID
            : PARENT_DRIVE_FOLDER_ID;
      const targetParentFolderId =
        (parentFolderId ? validateDriveId(parentFolderId) : null) || defaultFolderForCategory;
      if (parentFolderId && !validateDriveId(parentFolderId)) {
        return res.status(400).json({
          success: false,
          error: 'รหัสโฟลเดอร์ Google Drive (Folder ID) ไม่ถูกต้อง',
        });
      }
      const cleanStoreName = sanitizeDriveName(storeName, 'ร้านค้าใหม่');
      const slot = Number(slotNumber) || 1;
      const cleanSubFolderName =
        typeof subFolderName === 'string' && subFolderName.trim()
          ? sanitizeDriveName(subFolderName, '')
          : '';
      const cleanCustomFileName =
        typeof customFileName === 'string' && customFileName.trim()
          ? sanitizeDriveName(customFileName, '')
          : '';
      const fileName =
        cleanCustomFileName ||
        (photoCategory === 'checkin'
          ? `${cleanStoreName}_checkin.jpg`
          : photoCategory === 'avatar'
            ? `avatar_${cleanStoreName}.jpg`
            : `${cleanStoreName} รูปที่ ${slot}.jpg`);

      // 1. Try Google Service Account if configured on backend
      const saToken = await getServiceAccountDriveToken();
      if (saToken) {
        let folderId = targetParentFolderId;
        let folderName = cleanStoreName;

        if (photoCategory === 'checkin' || photoCategory === 'avatar') {
          if (photoCategory === 'checkin' && useCheckInRootSubfolder) {
            folderId = await ensureSubfolderWithToken(saToken, folderId, 'รูปการเช็คอิน');
            folderName = 'รูปการเช็คอิน';
          }
          if (cleanSubFolderName) {
            folderId = await ensureSubfolderWithToken(saToken, folderId, cleanSubFolderName);
            folderName = cleanSubFolderName;
          }
        } else {
          folderId = await ensureSubfolderWithToken(saToken, folderId, cleanStoreName);
          folderName = cleanStoreName;
        }

        const imageBuffer = Buffer.from(base64Data, 'base64');
        const boundary = `----storephoto${Date.now().toString(16)}`;
        const metadataJson = JSON.stringify({
          name: fileName,
          mimeType,
          parents: [folderId],
          description:
            photoCategory === 'checkin'
              ? `รูปเช็คอินร้านค้า ${cleanStoreName}`
              : `รูปถ่ายร้านค้า ${cleanStoreName} รูปที่ ${slot}`,
        });

        const multipartBody = Buffer.concat([
          Buffer.from(
            `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadataJson}\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
            'utf8'
          ),
          imageBuffer,
          Buffer.from(`\r\n--${boundary}--`, 'utf8'),
        ]);

        const uploadRes = await fetch(
          'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,name,webViewLink',
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${saToken}`,
              'Content-Type': `multipart/related; boundary=${boundary}`,
            },
            body: multipartBody,
          }
        );

        if (!uploadRes.ok) {
          const errText = await uploadRes.text();
          return res.status(uploadRes.status).json({
            success: false,
            error: `อัปโหลดรูปลง Google Drive ไม่สำเร็จ (${uploadRes.status}): ${errText}`,
          });
        }

        const uploaded = (await uploadRes.json()) as { id: string; name?: string; webViewLink?: string };
        try {
          await fetch(`https://www.googleapis.com/drive/v3/files/${uploaded.id}/permissions?supportsAllDrives=true`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${saToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ role: 'reader', type: 'anyone' }),
          });
        } catch {
          // Ignore org sharing restriction
        }

        return res.json({
          success: true,
          fileId: uploaded.id,
          fileName: uploaded.name || fileName,
          folderId,
          folderName,
          webViewLink: uploaded.webViewLink || `https://drive.google.com/file/d/${uploaded.id}/view`,
        });
      }

      // 2. Fallback to Google Apps Script backend
      const targetGasUrl = resolveValidatedGasUrl(gasUrl);
      if (!targetGasUrl) {
        return res.status(400).json({
          success: false,
          error: 'Google Apps Script URL ไม่ถูกต้อง (ต้องเป็น https://script.google.com/...)',
        });
      }

      const targetSpreadsheetId =
        (typeof spreadsheetId === 'string' && spreadsheetId.trim()) ||
        process.env.SPREADSHEET_ID?.trim() ||
        DEFAULT_SPREADSHEET_ID;

      const gasRes = await fetch(targetGasUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'uploadDrivePhoto',
          spreadsheetId: targetSpreadsheetId,
          parentFolderId: targetParentFolderId,
          category: photoCategory === 'storefront' ? 'storefront' : 'checkin',
          storeName: cleanStoreName,
          slotNumber: slot,
          subFolderName: cleanSubFolderName || undefined,
          customFileName: cleanCustomFileName || undefined,
          useCheckInRootSubfolder: photoCategory === 'checkin' && Boolean(useCheckInRootSubfolder),
          base64Data,
          mimeType,
        }),
        signal: AbortSignal.timeout(25000),
      });

      const rawText = await gasRes.text();
      if (rawText.includes('<!DOCTYPE html>') || rawText.includes('<html')) {
        return res.status(200).json({
          success: false,
          error:
            'ระบบหลังบ้าน Google Apps Script ยังไม่ได้เปิดสิทธิ์ Anyone หรือยังไม่ได้อนุญาตสิทธิ์ DriveApp กรุณา Deploy Apps Script ใหม่',
        });
      }

      let gasJson: Record<string, any> = {};
      try {
        gasJson = JSON.parse(rawText);
      } catch {
        return res.status(200).json({
          success: false,
          error: `การตอบกลับจากระบบหลังบ้านไม่ถูกต้อง: ${rawText.slice(0, 120)}`,
        });
      }

      if (gasJson.error) {
        const errStr = String(gasJson.error);
        if (errStr === 'Invalid action') {
          return res.status(200).json({
            success: false,
            error:
              'กรุณาอัปเดตโค้ด Apps Script (Code.gs v4) ที่เมนูตั้งค่า > Google Drive รูปภาพ และ Deploy เวอร์ชันใหม่ เพื่อเปิดใช้งานการอัปโหลดรูปลง Google Drive',
          });
        }
        if (errStr.includes('DriveApp') && (errStr.includes('permission') || errStr.includes('auth/drive'))) {
          const shortUrl = targetGasUrl.slice(-22);
          return res.status(200).json({
            success: false,
            error:
              `Apps Script (...${shortUrl}) ยังไม่มีสิทธิ์ Google Drive — จุดสำคัญที่มักพลาด: ในหน้าขอสิทธิ์ของ Google ต้อง "ติ๊กถูกช่องสี่เหลี่ยม Google Drive (หรือ เลือกทั้งหมด)" ก่อนกด "ดำเนินการต่อ (Continue)" (Google ไม่ติ๊กให้อัตโนมัติ) แล้วรัน authorizeDrive ให้ขึ้นสำเร็จ จากนั้นสร้าง New deployment (ดำเนินการในฐานะ: ฉัน / ผู้มีสิทธิ์เข้าถึง: ทุกคน)\n[รายละเอียดจาก Google: ${errStr}]`,
          });
        }
        return res.status(200).json({ success: false, error: errStr });
      }

      return res.json({
        success: true,
        fileId: gasJson.fileId,
        fileName: gasJson.fileName || fileName,
        folderId: gasJson.folderId,
        folderName: gasJson.folderName || cleanSubFolderName || cleanStoreName,
        webViewLink: gasJson.webViewLink || `https://drive.google.com/file/d/${gasJson.fileId}/view`,
      });
    } catch (err: any) {
      console.error('/api/drive/upload-store-photo error:', err);
      return res.status(500).json({
        success: false,
        error: err?.message || 'เกิดข้อผิดพลาดในการบันทึกรูปลง Google Drive ผ่านระบบหลังบ้าน',
      });
    }
  });

  // Backend Google Drive Folder connection test endpoint
  app.post('/api/drive/test-folder', async (req, res) => {
    try {
      const { folderId, gasUrl, spreadsheetId } = req.body || {};
      const validFolderId = validateDriveId(folderId);
      if (!validFolderId) {
        return res.status(400).json({
          success: false,
          error: 'รหัสโฟลเดอร์ Google Drive (Folder ID) ไม่ถูกต้อง กรุณาคัดลอก ID หรือ URL ของโฟลเดอร์อีกครั้ง',
        });
      }

      const saToken = await getServiceAccountDriveToken();
      if (saToken) {
        const checkRes = await fetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(validFolderId)}?fields=id,name,mimeType,webViewLink&supportsAllDrives=true`,
          {
            headers: { Authorization: `Bearer ${saToken}` },
          }
        );
        if (!checkRes.ok) {
          return res.status(400).json({
            success: false,
            error: `ไม่พบโฟลเดอร์หรือไม่มีสิทธิ์เข้าถึง (${checkRes.status})`,
          });
        }
        const meta = (await checkRes.json()) as { id: string; name: string; mimeType?: string; webViewLink?: string };
        if (meta.mimeType && meta.mimeType !== 'application/vnd.google-apps.folder') {
          return res.status(400).json({
            success: false,
            error: 'รหัสที่ระบุไม่ใช่โฟลเดอร์ Google Drive',
          });
        }
        return res.json({
          success: true,
          folderId: meta.id,
          folderName: meta.name,
          folderUrl: meta.webViewLink || `https://drive.google.com/drive/folders/${meta.id}`,
        });
      }

      const targetGasUrl = resolveValidatedGasUrl(gasUrl);
      if (!targetGasUrl) {
        return res.status(400).json({
          success: false,
          error: 'Google Apps Script URL ไม่ถูกต้อง (ต้องเป็น https://script.google.com/...)',
        });
      }

      const targetSpreadsheetId =
        (typeof spreadsheetId === 'string' && spreadsheetId.trim()) ||
        process.env.SPREADSHEET_ID?.trim() ||
        DEFAULT_SPREADSHEET_ID;

      const gasRes = await fetch(targetGasUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'testDriveFolder',
          spreadsheetId: targetSpreadsheetId,
          folderId: validFolderId,
        }),
        signal: AbortSignal.timeout(15000),
      });

      const rawText = await gasRes.text();
      if (rawText.includes('<!DOCTYPE html>') || rawText.includes('<html')) {
        return res.status(200).json({
          success: false,
          error:
            'Google Apps Script ยังไม่ได้เปิดสิทธิ์ Anyone หรือยังไม่ได้อนุญาตสิทธิ์ DriveApp กรุณา Deploy ใหม่',
        });
      }

      let gasJson: Record<string, any> = {};
      try {
        gasJson = JSON.parse(rawText);
      } catch {
        return res.status(200).json({
          success: false,
          error: 'การตอบกลับจาก Apps Script ไม่ถูกต้อง',
        });
      }

      if (gasJson.error) {
        const errStr = String(gasJson.error);
        if (errStr === 'Invalid action') {
          return res.status(200).json({
            success: false,
            error:
              'Apps Script เดิมยังไม่รองรับการทดสอบโฟลเดอร์ กรุณาคัดลอกโค้ด Apps Script เวอร์ชันล่าสุด (v4) ไปวางและกด Deploy เวอร์ชันใหม่',
          });
        }
        if (errStr.includes('DriveApp') && (errStr.includes('permission') || errStr.includes('auth/drive'))) {
          const shortUrl = targetGasUrl.slice(-22);
          return res.status(200).json({
            success: false,
            error:
              `Apps Script (...${shortUrl}) ยังไม่มีสิทธิ์ Google Drive — ในหน้าขอสิทธิ์ของ Google ต้อง "ติ๊กถูกช่อง Google Drive (เลือกทั้งหมด)" ก่อนกดดำเนินการต่อ แล้วรัน authorizeDrive ให้สำเร็จ จากนั้นสร้าง New deployment (ดำเนินการในฐานะ: ฉัน / ทุกคน)\n[รายละเอียดจาก Google: ${errStr}]`,
          });
        }
        return res.status(200).json({ success: false, error: errStr });
      }

      return res.json({
        success: true,
        folderId: gasJson.folderId || validFolderId,
        folderName: gasJson.folderName || 'Google Drive Folder',
        folderUrl: gasJson.folderUrl || `https://drive.google.com/drive/folders/${validFolderId}`,
      });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        error: err?.message || 'เกิดข้อผิดพลาดในการทดสอบโฟลเดอร์ Google Drive',
      });
    }
  });

  // Shared server-side LRU cache for online delivery photo metadata (fileId only, shared across all staff)
  const ONLINE_PHOTO_SERVER_CACHE_MAX = 2000;
  const ONLINE_PHOTO_SERVER_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
  const onlinePhotoPathCache = new Map<string, { item: Record<string, any>; cachedAt: number }>();

  const normalizePhotoPathKey = (rootFolderId: string, rawPath: string): string =>
    `${rootFolderId}::${rawPath.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').toLowerCase()}`;

  const getCachedPhotoMeta = (rootFolderId: string, rawPath: string): Record<string, any> | null => {
    const key = normalizePhotoPathKey(rootFolderId, rawPath);
    const entry = onlinePhotoPathCache.get(key);
    if (!entry) return null;
    if (Date.now() - entry.cachedAt > ONLINE_PHOTO_SERVER_CACHE_TTL_MS) {
      onlinePhotoPathCache.delete(key);
      return null;
    }
    // Refresh LRU order
    onlinePhotoPathCache.delete(key);
    onlinePhotoPathCache.set(key, entry);
    return entry.item;
  };

  const setCachedPhotoMeta = (rootFolderId: string, rawPath: string, item: Record<string, any>): void => {
    if (!item || !item.found) return;
    const key = normalizePhotoPathKey(rootFolderId, rawPath);
    const lightweight: Record<string, any> = {
      found: true,
      ...(item.directUrl ? { directUrl: item.directUrl } : {}),
      ...(item.fileId ? { fileId: item.fileId } : {}),
      ...(item.fileName ? { fileName: item.fileName } : {}),
      ...(item.mimeType ? { mimeType: item.mimeType } : {}),
      ...(item.webViewLink ? { webViewLink: item.webViewLink } : {}),
      ...(item.fileId
        ? {
            previewUrl: `https://drive.google.com/thumbnail?id=${item.fileId}&sz=w480`,
            thumbnailUrl: `https://drive.google.com/thumbnail?id=${item.fileId}&sz=w1200`,
            fullUrl: `https://drive.google.com/thumbnail?id=${item.fileId}&sz=w1600`,
          }
        : item.thumbnailUrl
          ? { thumbnailUrl: item.thumbnailUrl }
          : {}),
    };
    if (onlinePhotoPathCache.has(key)) {
      onlinePhotoPathCache.delete(key);
    } else if (onlinePhotoPathCache.size >= ONLINE_PHOTO_SERVER_CACHE_MAX) {
      const oldestKey = onlinePhotoPathCache.keys().next().value;
      if (oldestKey) onlinePhotoPathCache.delete(oldestKey);
    }
    onlinePhotoPathCache.set(key, { item: lightweight, cachedAt: Date.now() });
  };

  const evictCachedPhotoMeta = (rootFolderId: string, rawPath: string): void => {
    onlinePhotoPathCache.delete(normalizePhotoPathKey(rootFolderId, rawPath));
  };

  const enrichResolvedPhotoItem = (item: Record<string, any>): Record<string, any> => {
    if (!item || !item.found || !item.fileId) return item;
    return {
      ...item,
      previewUrl: item.previewUrl || `https://drive.google.com/thumbnail?id=${item.fileId}&sz=w480`,
      thumbnailUrl: item.thumbnailUrl || `https://drive.google.com/thumbnail?id=${item.fileId}&sz=w1200`,
      fullUrl: item.fullUrl || `https://drive.google.com/thumbnail?id=${item.fileId}&sz=w1600`,
    };
  };

  const resolvePathsWithServiceAccount = async (
    saToken: string,
    validRootFolderId: string,
    safePaths: Record<string, string>,
    includeDataUrl: boolean
  ): Promise<{ rootFolderName: string; photos: Record<string, any>; error?: string }> => {
    const escapeQ = (s: string) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    const rootMetaRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(validRootFolderId)}?fields=id,name&supportsAllDrives=true`,
      { headers: { Authorization: `Bearer ${saToken}` } }
    );
    if (!rootMetaRes.ok) {
      return {
        rootFolderName: 'Delivered_Picture',
        photos: {},
        error: `ไม่สามารถเข้าถึงโฟลเดอร์รูปจัดส่งงานออนไลน์ได้ (${rootMetaRes.status})`,
      };
    }
    const rootMeta = (await rootMetaRes.json()) as { id: string; name?: string };
    const rootNameLower = String(rootMeta.name || '').trim().toLowerCase();
    const folderIdCache = new Map<string, string | null>();
    const folderFilesCache = new Map<
      string,
      Map<string, { id: string; name: string; mimeType?: string; size?: string }>
    >();

    const findChildFolder = async (parentId: string, seg: string): Promise<string | null> => {
      const cacheKey = `${parentId}::${seg}`;
      if (folderIdCache.has(cacheKey)) return folderIdCache.get(cacheKey) || null;
      const q = `name = '${escapeQ(seg)}' and '${escapeQ(parentId)}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
      const fRes = await fetch(
        `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name)&supportsAllDrives=true&includeItemsFromAllDrives=true&pageSize=1`,
        { headers: { Authorization: `Bearer ${saToken}` } }
      );
      if (!fRes.ok) {
        folderIdCache.set(cacheKey, null);
        return null;
      }
      const fJson = (await fRes.json()) as { files?: Array<{ id: string }> };
      const foundId = fJson.files?.[0]?.id || null;
      folderIdCache.set(cacheKey, foundId);
      return foundId;
    };

    const listFolderFilesOnce = async (
      folderId: string
    ): Promise<Map<string, { id: string; name: string; mimeType?: string; size?: string }>> => {
      const existing = folderFilesCache.get(folderId);
      if (existing) return existing;
      const fq = `'${escapeQ(folderId)}' in parents and trashed = false`;
      const fileRes = await fetch(
        `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(fq)}&fields=files(id,name,mimeType,size)&supportsAllDrives=true&includeItemsFromAllDrives=true&pageSize=100`,
        { headers: { Authorization: `Bearer ${saToken}` } }
      );
      const map = new Map<string, { id: string; name: string; mimeType?: string; size?: string }>();
      if (fileRes.ok) {
        const fileJson = (await fileRes.json()) as {
          files?: Array<{ id: string; name: string; mimeType?: string; size?: string }>;
        };
        for (const f of fileJson.files || []) {
          if (f.name) map.set(f.name.toLowerCase(), f);
        }
      }
      folderFilesCache.set(folderId, map);
      return map;
    };

    const photos: Record<string, any> = {};
    for (const [key, rawPath] of Object.entries(safePaths)) {
      if (/^https?:\/\//i.test(rawPath)) {
        photos[key] = { found: true, directUrl: rawPath };
        continue;
      }
      const normalized = rawPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
      const segments = normalized.split('/').filter((s) => s && s !== '.' && s !== '..');
      if (segments.length === 0) {
        photos[key] = { found: false, reason: 'invalid_path' };
        continue;
      }
      let startIdx = 0;
      if (segments.length > 1 && segments[0].toLowerCase() === rootNameLower) {
        startIdx = 1;
      }
      let currentParent = validRootFolderId;
      let missing = false;
      for (let i = startIdx; i < segments.length - 1; i++) {
        const nextId = await findChildFolder(currentParent, segments[i]);
        if (!nextId) {
          photos[key] = { found: false, reason: 'folder_not_found', missingSegment: segments[i] };
          missing = true;
          break;
        }
        currentParent = nextId;
      }
      if (missing) continue;

      const fileName = segments[segments.length - 1];
      const filesMap = await listFolderFilesOnce(currentParent);
      const matched = filesMap.get(fileName.toLowerCase());
      if (!matched) {
        photos[key] = { found: false, reason: 'file_not_found', fileName };
        continue;
      }
      const mimeType = matched.mimeType || 'image/jpeg';
      const item: Record<string, any> = {
        found: true,
        fileId: matched.id,
        fileName: matched.name,
        mimeType,
        webViewLink: `https://drive.google.com/file/d/${matched.id}/view`,
        previewUrl: `https://drive.google.com/thumbnail?id=${matched.id}&sz=w480`,
        thumbnailUrl: `https://drive.google.com/thumbnail?id=${matched.id}&sz=w1200`,
        fullUrl: `https://drive.google.com/thumbnail?id=${matched.id}&sz=w1600`,
      };
      if (includeDataUrl && Number(matched.size || 0) <= 4 * 1024 * 1024) {
        const mediaRes = await fetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(matched.id)}?alt=media&supportsAllDrives=true`,
          { headers: { Authorization: `Bearer ${saToken}` } }
        );
        if (mediaRes.ok) {
          const buf = Buffer.from(await mediaRes.arrayBuffer());
          item.dataUrl = `data:${mimeType};base64,${buf.toString('base64')}`;
        }
      }
      setCachedPhotoMeta(validRootFolderId, rawPath, item);
      photos[key] = item;
    }

    return {
      rootFolderName: rootMeta.name || 'Delivered_Picture',
      photos,
    };
  };

  // Backend Google Drive on-demand photo resolver (Light-first CDN metadata + Shared RAM LRU Cache)
  app.post('/api/drive/resolve-online-photos', async (req, res) => {
    try {
      const {
        rootFolderId,
        paths,
        gasUrl,
        spreadsheetId,
        includeDataUrl = false,
        forceRefresh = false,
      } = req.body || {};
      const validRootFolderId = validateDriveId(rootFolderId) || DEFAULT_ONLINE_PHOTO_FOLDER_ID;
      const wantDataUrl = includeDataUrl === true;
      const wantForceRefresh = forceRefresh === true;

      const safePaths: Record<string, string> = {};
      if (paths && typeof paths === 'object') {
        for (const key of ['receipt', 'product', 'location']) {
          const val = (paths as Record<string, unknown>)[key];
          if (typeof val === 'string' && val.trim().length > 0 && val.trim().length <= 500) {
            safePaths[key] = val.trim();
          }
        }
      }

      if (Object.keys(safePaths).length === 0) {
        return res.json({ success: true, rootFolderId: validRootFolderId, photos: {} });
      }

      // Check shared server RAM cache first when light metadata is requested
      const mergedPhotos: Record<string, any> = {};
      const missingPaths: Record<string, string> = {};

      for (const [key, rawPath] of Object.entries(safePaths)) {
        if (wantForceRefresh) {
          evictCachedPhotoMeta(validRootFolderId, rawPath);
          missingPaths[key] = rawPath;
          continue;
        }
        if (!wantDataUrl) {
          const hit = getCachedPhotoMeta(validRootFolderId, rawPath);
          if (hit) {
            mergedPhotos[key] = hit;
            continue;
          }
        }
        missingPaths[key] = rawPath;
      }

      if (Object.keys(missingPaths).length === 0) {
        return res.json({
          success: true,
          cached: true,
          rootFolderId: validRootFolderId,
          rootFolderName: 'Delivered_Picture',
          photos: mergedPhotos,
        });
      }

      // Path 1: Service Account Drive v3 API if configured on server
      const saToken = await getServiceAccountDriveToken();
      if (saToken) {
        const saRes = await resolvePathsWithServiceAccount(
          saToken,
          validRootFolderId,
          missingPaths,
          wantDataUrl
        );
        if (saRes.error) {
          return res.status(200).json({ success: false, error: saRes.error });
        }
        return res.json({
          success: true,
          rootFolderId: validRootFolderId,
          rootFolderName: saRes.rootFolderName,
          photos: { ...mergedPhotos, ...saRes.photos },
        });
      }

      // Path 2: Proxy to Google Apps Script (works with both v5 and v6)
      const targetGasUrl = resolveValidatedGasUrl(gasUrl);
      if (!targetGasUrl) {
        return res.status(400).json({
          success: false,
          error: 'Google Apps Script URL ไม่ถูกต้อง (ต้องเป็น https://script.google.com/...)',
        });
      }

      const targetSpreadsheetId =
        (typeof spreadsheetId === 'string' && spreadsheetId.trim()) ||
        process.env.SPREADSHEET_ID?.trim() ||
        DEFAULT_SPREADSHEET_ID;

      const gasRes = await fetch(targetGasUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'resolveDrivePhotosByPath',
          spreadsheetId: targetSpreadsheetId,
          rootFolderId: validRootFolderId,
          paths: missingPaths,
          includeDataUrl: wantDataUrl,
          forceRefresh: wantForceRefresh,
        }),
        signal: AbortSignal.timeout(25000),
      });

      const rawText = await gasRes.text();
      if (rawText.includes('<!DOCTYPE html>') || rawText.includes('<html')) {
        return res.status(200).json({
          success: false,
          error:
            'Google Apps Script ยังไม่ได้เปิดสิทธิ์ Anyone หรือยังไม่ได้อนุญาตสิทธิ์ DriveApp กรุณา Deploy ใหม่',
        });
      }

      let gasJson: Record<string, any> = {};
      try {
        gasJson = JSON.parse(rawText);
      } catch {
        return res.status(200).json({
          success: false,
          error: 'การตอบกลับจาก Apps Script ไม่ถูกต้อง',
        });
      }

      if (gasJson.error) {
        const errStr = String(gasJson.error);
        if (errStr === 'Invalid action' || errStr.includes('Invalid action')) {
          return res.status(200).json({
            success: false,
            needsGasUpdate: true,
            error:
              'Google Apps Script เวอร์ชันเดิมยังไม่รองรับการดึงรูปจากโฟลเดอร์ Delivered_Picture — กรุณาคัดลอกโค้ด Apps Script เวอร์ชันใหม่ (v6) ไปวางและกด Deploy เวอร์ชันใหม่',
          });
        }
        return res.status(200).json({ success: false, error: errStr });
      }

      const freshPhotos: Record<string, any> = {};
      const gasPhotos = (gasJson.photos || {}) as Record<string, any>;
      for (const [key, rawPath] of Object.entries(missingPaths)) {
        const item = enrichResolvedPhotoItem(gasPhotos[key]);
        if (item?.found) {
          setCachedPhotoMeta(validRootFolderId, rawPath, item);
        }
        freshPhotos[key] = item;
      }

      return res.json({
        success: true,
        rootFolderId: gasJson.rootFolderId || validRootFolderId,
        rootFolderName: gasJson.rootFolderName || 'Delivered_Picture',
        photos: { ...mergedPhotos, ...freshPhotos },
      });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        error: err?.message || 'เกิดข้อผิดพลาดในการโหลดรูปภาพจัดส่งงานออนไลน์',
      });
    }
  });

  // Batch photo File ID prefetcher (up to 15 jobs per round-trip, shared server cache + GAS v6 batchResolveDrivePhotos)
  app.post('/api/drive/batch-resolve-online-photos', async (req, res) => {
    try {
      const { rootFolderId, items, gasUrl, spreadsheetId, forceRefresh = false } = req.body || {};
      const validRootFolderId = validateDriveId(rootFolderId) || DEFAULT_ONLINE_PHOTO_FOLDER_ID;
      const wantForceRefresh = forceRefresh === true;

      if (!Array.isArray(items) || items.length === 0) {
        return res.json({ success: true, rootFolderId: validRootFolderId, results: {} });
      }

      const sanitizedItems: Array<{ id: string; paths: Record<string, string> }> = [];
      for (const rawItem of items.slice(0, 15)) {
        if (!rawItem || typeof rawItem.id !== 'string' || !rawItem.id.trim() || !rawItem.paths) {
          continue;
        }
        const safePaths: Record<string, string> = {};
        for (const key of ['receipt', 'product', 'location']) {
          const val = rawItem.paths[key];
          if (typeof val === 'string' && val.trim().length > 0 && val.trim().length <= 500) {
            safePaths[key] = val.trim();
          }
        }
        if (Object.keys(safePaths).length > 0) {
          sanitizedItems.push({ id: rawItem.id.trim(), paths: safePaths });
        }
      }

      if (sanitizedItems.length === 0) {
        return res.json({ success: true, rootFolderId: validRootFolderId, results: {} });
      }

      const finalResults: Record<string, Record<string, any>> = {};
      const uncachedItems: Array<{ id: string; paths: Record<string, string> }> = [];

      for (const item of sanitizedItems) {
        const cachedSlots: Record<string, any> = {};
        const missingSlots: Record<string, string> = {};
        for (const [slotKey, rawPath] of Object.entries(item.paths)) {
          if (wantForceRefresh) {
            evictCachedPhotoMeta(validRootFolderId, rawPath);
            missingSlots[slotKey] = rawPath;
            continue;
          }
          const hit = getCachedPhotoMeta(validRootFolderId, rawPath);
          if (hit) {
            cachedSlots[slotKey] = hit;
          } else {
            missingSlots[slotKey] = rawPath;
          }
        }
        if (Object.keys(cachedSlots).length > 0) {
          finalResults[item.id] = cachedSlots;
        }
        if (Object.keys(missingSlots).length > 0) {
          uncachedItems.push({ id: item.id, paths: missingSlots });
        }
      }

      if (uncachedItems.length === 0) {
        return res.json({
          success: true,
          cached: true,
          rootFolderId: validRootFolderId,
          results: finalResults,
        });
      }

      // Path 1: Service Account Drive v3 API
      const saToken = await getServiceAccountDriveToken();
      if (saToken) {
        await Promise.all(
          uncachedItems.map(async (item) => {
            const saRes = await resolvePathsWithServiceAccount(
              saToken,
              validRootFolderId,
              item.paths,
              false
            );
            if (!saRes.error) {
              finalResults[item.id] = { ...(finalResults[item.id] || {}), ...saRes.photos };
            }
          })
        );
        return res.json({
          success: true,
          rootFolderId: validRootFolderId,
          results: finalResults,
        });
      }

      // Path 2: Google Apps Script v6 batchResolveDrivePhotos
      const targetGasUrl = resolveValidatedGasUrl(gasUrl);
      if (!targetGasUrl) {
        return res.status(400).json({
          success: false,
          error: 'Google Apps Script URL ไม่ถูกต้อง',
        });
      }

      const targetSpreadsheetId =
        (typeof spreadsheetId === 'string' && spreadsheetId.trim()) ||
        process.env.SPREADSHEET_ID?.trim() ||
        DEFAULT_SPREADSHEET_ID;

      const gasRes = await fetch(targetGasUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'batchResolveDrivePhotos',
          spreadsheetId: targetSpreadsheetId,
          rootFolderId: validRootFolderId,
          items: uncachedItems,
          includeDataUrl: false,
          forceRefresh: wantForceRefresh,
        }),
        signal: AbortSignal.timeout(25000),
      });

      const rawText = await gasRes.text();
      if (rawText.includes('<!DOCTYPE html>') || rawText.includes('<html')) {
        return res.status(200).json({
          success: false,
          error: 'Google Apps Script ยังไม่ได้เปิดสิทธิ์ Anyone',
          results: finalResults,
        });
      }

      let gasJson: Record<string, any> = {};
      try {
        gasJson = JSON.parse(rawText);
      } catch {
        return res.status(200).json({
          success: false,
          error: 'การตอบกลับจาก Apps Script ไม่ถูกต้อง',
          results: finalResults,
        });
      }

      if (gasJson.error) {
        const errStr = String(gasJson.error);
        if (errStr === 'Invalid action' || errStr.includes('Invalid action')) {
          // Deployed GAS is still on v5 (no batch action yet) — signal graceful fallback without failing UI
          return res.status(200).json({
            success: false,
            batchUnsupported: true,
            rootFolderId: validRootFolderId,
            results: finalResults,
          });
        }
        return res.status(200).json({ success: false, error: errStr, results: finalResults });
      }

      const batchResults = (gasJson.results || {}) as Record<string, Record<string, any>>;
      for (const item of uncachedItems) {
        const resolvedSlots = batchResults[item.id] || {};
        const enriched: Record<string, any> = {};
        for (const [slotKey, rawPath] of Object.entries(item.paths)) {
          const slotObj = enrichResolvedPhotoItem(resolvedSlots[slotKey]);
          if (slotObj?.found) {
            setCachedPhotoMeta(validRootFolderId, rawPath, slotObj);
          }
          enriched[slotKey] = slotObj;
        }
        finalResults[item.id] = { ...(finalResults[item.id] || {}), ...enriched };
      }

      return res.json({
        success: true,
        rootFolderId: gasJson.rootFolderId || validRootFolderId,
        results: finalResults,
      });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        error: err?.message || 'เกิดข้อผิดพลาดในการโหลดรูปภาพแบบกลุ่ม',
      });
    }
  });

  // Backend Google Drive delete endpoint
  app.post('/api/drive/delete-store-photo', async (req, res) => {
    try {
      const { fileId, gasUrl, spreadsheetId } = req.body || {};
      const validFileId = validateDriveId(fileId);
      if (!validFileId) {
        return res.status(400).json({ success: false, error: 'รหัสไฟล์ที่ต้องการลบไม่ถูกต้อง' });
      }

      const saToken = await getServiceAccountDriveToken();
      if (saToken) {
        const delRes = await fetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(validFileId)}?supportsAllDrives=true`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${saToken}` },
          }
        );
        if (!delRes.ok && delRes.status !== 404) {
          const errText = await delRes.text();
          return res.status(delRes.status).json({ success: false, error: errText });
        }
        return res.json({ success: true });
      }

      const targetGasUrl = resolveValidatedGasUrl(gasUrl);
      if (!targetGasUrl) {
        return res.status(400).json({
          success: false,
          error: 'Google Apps Script URL ไม่ถูกต้อง (ต้องเป็น https://script.google.com/...)',
        });
      }

      const targetSpreadsheetId =
        (typeof spreadsheetId === 'string' && spreadsheetId.trim()) ||
        process.env.SPREADSHEET_ID?.trim() ||
        DEFAULT_SPREADSHEET_ID;

      const gasRes = await fetch(targetGasUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'deleteDrivePhoto',
          spreadsheetId: targetSpreadsheetId,
          fileId: validFileId,
        }),
        signal: AbortSignal.timeout(15000),
      });

      const gasJson = (await gasRes.json().catch(() => ({}))) as Record<string, any>;
      if (gasJson.error) {
        return res.status(500).json({ success: false, error: String(gasJson.error) });
      }
      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        error: err?.message || 'เกิดข้อผิดพลาดในการลบไฟล์บน Google Drive',
      });
    }
  });

  // LINE Notification Proxy endpoint (supports LINE Messaging API, Webhooks, and legacy Notify handling)
  app.post('/api/line-notify', async (req, res) => {
    await lineNotifyHandler(req, res);
  });

  // Gemini Odometer / Mileage reader endpoint (shared with Vercel /api/gemini/read-odometer)
  app.post('/api/gemini/read-odometer', async (req, res) => {
    await readOdometerHandler(req, res);
  });

  // Gemini Maintenance Quotation / Invoice / Receipt OCR endpoint (shared with Vercel)
  app.post('/api/gemini/read-maintenance-quote', async (req, res) => {
    await readMaintenanceQuoteHandler(req, res);
  });

  // ============================================================================
  // FREE ZERO-KEY GEOCODING (ARCGIS + OSM) & OSRM ROUTING PROXY
  // Uses shared src/utils/freeMapsCore (identical to Vercel api/maps/*)
  // ============================================================================
  const GEOCODE_CACHE_MAX = 4000;
  const GEOCODE_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
  const geocodeCache = new Map<
    string,
    {
      lat: number;
      lng: number;
      formattedAddress: string;
      approximate: boolean;
      provider: string;
      cachedAt: number;
    }
  >();

  const ROUTE_CACHE_MAX = 400;
  const ROUTE_CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
  const routeCache = new Map<string, { payload: Record<string, any>; cachedAt: number }>();

  app.post('/api/maps/geocode', async (req, res) => {
    try {
      const rawItems = Array.isArray(req.body?.addresses) ? req.body.addresses : [];
      if (rawItems.length === 0) {
        return res.json({ success: true, results: {} });
      }

      const items: Array<{ key: string; address: string; postalCode?: string }> = rawItems
        .slice(0, 60)
        .map((it: any) => ({
          key: String(it?.key || '').trim(),
          address: String(it?.address || '').trim().slice(0, 400),
          postalCode: String(it?.postalCode || '').trim().slice(0, 20),
        }))
        .filter((it: { key: string; address: string }) => it.key && it.address);

      const results: Record<string, any> = {};

      for (let i = 0; i < items.length; i += 6) {
        const chunk = items.slice(i, i + 6);
        await Promise.all(
          chunk.map(async (item) => {
            const cacheKey = `v3::${item.address.toLowerCase().replace(/\s+/g, ' ').trim()}::${(item.postalCode || '').trim()}`;
            const cached = geocodeCache.get(cacheKey);
            if (cached && Date.now() - cached.cachedAt < GEOCODE_CACHE_TTL_MS) {
              results[item.key] = {
                found: true,
                lat: cached.lat,
                lng: cached.lng,
                formattedAddress: cached.formattedAddress,
                approximate: cached.approximate || item.address.includes('****'),
                provider: cached.provider,
              };
              return;
            }

            const hit = await geocodeThaiAddressDirect(item.address, item.postalCode, { isServer: true });
            if (hit) {
              if (geocodeCache.size >= GEOCODE_CACHE_MAX) {
                const oldest = geocodeCache.keys().next().value;
                if (oldest) geocodeCache.delete(oldest);
              }
              geocodeCache.set(cacheKey, { ...hit, cachedAt: Date.now() });
              results[item.key] = {
                found: true,
                lat: hit.lat,
                lng: hit.lng,
                formattedAddress: hit.formattedAddress,
                approximate: hit.approximate || item.address.includes('****'),
                provider: hit.provider,
              };
            } else {
              results[item.key] = { found: false, error: 'NOT_FOUND' };
            }
          })
        );
      }

      return res.json({ success: true, results });
    } catch (err: any) {
      console.error('/api/maps/geocode error:', err);
      return res.status(500).json({
        success: false,
        error: err?.message || 'เกิดข้อผิดพลาดในการแปลงพิกัดที่อยู่',
      });
    }
  });

  app.post('/api/maps/compute-route', async (req, res) => {
    try {
      const {
        origin,
        destination,
        intermediates = [],
        optimizeWaypointOrder = false,
      } = req.body || {};

      if (!isValidLatLng(origin) || !isValidLatLng(destination)) {
        return res.status(400).json({
          success: false,
          error: 'พิกัดจุดเริ่มต้นหรือปลายทางไม่ถูกต้อง',
        });
      }

      const validIntermediates = Array.isArray(intermediates)
        ? intermediates.filter(isValidLatLng).slice(0, 80)
        : [];
      const wantOptimize = Boolean(optimizeWaypointOrder) && validIntermediates.length >= 2;

      const cacheSig = JSON.stringify({
        v: 'dist-v2',
        o: [Number(origin.lat.toFixed(5)), Number(origin.lng.toFixed(5))],
        d: [Number(destination.lat.toFixed(5)), Number(destination.lng.toFixed(5))],
        i: validIntermediates.map((p) => [Number(p.lat.toFixed(5)), Number(p.lng.toFixed(5))]),
        opt: wantOptimize,
      });

      const cachedRoute = routeCache.get(cacheSig);
      if (cachedRoute && Date.now() - cachedRoute.cachedAt < ROUTE_CACHE_TTL_MS) {
        return res.json({ ...cachedRoute.payload, cached: true });
      }

      const payload = await computeOsrmRouteDirect(
        origin,
        destination,
        validIntermediates,
        wantOptimize,
        { isServer: true }
      );

      if (!payload.isFallbackStraightLine) {
        if (routeCache.size >= ROUTE_CACHE_MAX) {
          const oldest = routeCache.keys().next().value;
          if (oldest) routeCache.delete(oldest);
        }
        routeCache.set(cacheSig, { payload, cachedAt: Date.now() });
      }

      return res.json(payload);
    } catch (err: any) {
      console.error('/api/maps/compute-route error:', err);
      return res.status(500).json({
        success: false,
        error: err?.message || 'เกิดข้อผิดพลาดในการคำนวณเส้นทาง',
      });
    }
  });

  // Public Customer Parcel Tracking (Read-only, Phone Last-4 / Signed Token Verified, Rate Limited)
  const getRequestClientIp = (req: express.Request): string => {
    const fwd = req.headers['x-forwarded-for'];
    return (
      (Array.isArray(fwd) ? fwd[0] : fwd)?.split(',')[0]?.trim() ||
      req.ip ||
      req.socket?.remoteAddress ||
      'unknown'
    );
  };

  app.get('/api/public/track', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const orderNumber = typeof req.query.orderNumber === 'string' ? req.query.orderNumber : '';
    const clientIp = getRequestClientIp(req);

    const result = await lookupPublicTracking(orderNumber, '', clientIp, '');
    if (!result.success) {
      const status =
        result.code === 'RATE_LIMITED'
          ? 429
          : result.code === 'INVALID_INPUT'
            ? 400
            : result.code === 'SERVER_ERROR'
              ? 500
              : 404;
      return res.status(status).json(result);
    }
    return res.json(result);
  });

  // Unified POST /api/public/track?action=photos (matches self-contained Vercel function)
  app.post('/api/public/track', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const queryAction = typeof req.query.action === 'string' ? req.query.action.toLowerCase() : '';
    const bodyAction = typeof req.body?.action === 'string' ? req.body.action.toLowerCase() : '';
    const mode = queryAction || bodyAction;
    const clientIp = getRequestClientIp(req);

    if (mode === 'photos') {
      const orderNumber = typeof req.body?.orderNumber === 'string' ? req.body.orderNumber : '';
      const result = await lookupPublicTrackingPhotos(orderNumber, '', '', clientIp);
      if (!result.success) {
        const status =
          result.code === 'RATE_LIMITED'
            ? 429
            : result.code === 'INVALID_INPUT'
              ? 400
              : result.code === 'SERVER_ERROR'
                ? 500
                : 404;
        return res.status(status).json(result);
      }
      return res.json(result);
    }

    return res.status(400).json({
      success: false,
      code: 'INVALID_INPUT',
      error: 'Invalid POST action',
    });
  });

  // Safe YouTube oEmbed metadata & search endpoints (shared with Vercel /api/chat/*)
  app.get('/api/chat/youtube-meta', async (req, res) => {
    await youtubeMetaHandler(req, res);
  });

  app.get('/api/chat/youtube-search', async (req, res) => {
    await youtubeSearchHandler(req, res);
  });

  // WebRTC Voice Meeting ICE / TURN configuration endpoint
  app.get('/api/chat/voice-ice', async (req, res) => {
    await voiceIceHandler(req, res);
  });

  // Web Push (VAPID) public config & background delivery endpoints
  app.get('/api/push/config', async (req, res) => {
    await pushConfigHandler(req, res);
  });

  app.post('/api/push/send', async (req, res) => {
    await pushSendHandler(req, res);
  });

  // Direct Google Sheets tab reader fallback (bypasses dead/deleted GAS deployments for read-only tabs)
  app.get('/api/sheets/read-tab', async (req, res) => {
    await readSheetTabHandler(req, res);
  });

  app.post('/api/sheets/read-tab', async (req, res) => {
    await readSheetTabHandler(req, res);
  });

  // Ensure unmatched /api/* endpoints always return JSON instead of HTML
  app.use('/api', (req, res) => {
    res.status(404).json({
      success: false,
      error: `ไม่พบเส้นทาง API ที่ร้องขอ (${req.method} ${req.originalUrl})`,
    });
  });

  const httpServer = http.createServer(app);

  // Vite middleware for development
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : { server: httpServer },
      },
      plugins: hmrDisabled
        ? [
            {
              name: 'disable-hmr-client-websocket',
              enforce: 'post',
              transform(code, id) {
                if (id.includes('vite/dist/client/client.mjs') || id === '/@vite/client') {
                  return code
                    .replace(
                      /transport\.connect\s*\(\s*createHMRHandler\s*\(\s*handleMessage\s*\)\s*\)\s*;?/,
                      '/* WebSocket HMR disabled via DISABLE_HMR */'
                    )
                    .replace(
                      /throw\s+new\s+Error\s*\(\s*["']send was called before connect["']\s*\)\s*;?/,
                      'return;'
                    )
                    .replace(
                      /throw\s+new\s+Error\s*\(\s*["']invoke was called before connect["']\s*\)\s*;?/,
                      'return;'
                    );
                }
                return null;
              },
            },
          ]
        : [],
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
