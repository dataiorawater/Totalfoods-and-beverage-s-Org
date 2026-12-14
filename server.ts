import express from 'express';
import http from 'http';
import path from 'path';
import crypto from 'crypto';
import net from 'net';
import dns from 'dns/promises';
import 'dotenv/config';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  geocodeThaiAddressDirect,
  computeOsrmRouteDirect,
  isValidLatLng,
} from './src/utils/freeMapsCore.ts';
import {
  lookupPublicTracking,
  lookupPublicTrackingPhotos,
  mintPublicTrackingToken,
} from './src/utils/publicTrackingCore.ts';
import { searchYouTubeVideosDirect } from './src/utils/youtubeSearchCore.ts';
import pushConfigHandler from './api/push/config.ts';
import pushSendHandler from './api/push/send.ts';
import voiceIceHandler from './api/chat/voice-ice.ts';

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

function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.trim().toLowerCase();
  if (!normalized) return true;

  // Handle IPv4-mapped IPv6 addresses (e.g. ::ffff:127.0.0.1)
  if (normalized.startsWith('::ffff:')) {
    return isPrivateOrReservedIp(normalized.slice(7));
  }

  const version = net.isIP(normalized);
  if (version === 4) {
    const parts = normalized.split('.').map((p) => Number(p));
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // Multicast & reserved
    return false;
  }

  if (version === 6) {
    if (normalized === '::' || normalized === '::1') return true;
    if (/^fe[89ab][0-9a-f]:/i.test(normalized)) return true; // Link-local fe80::/10
    if (/^f[cd][0-9a-f]{2}:/i.test(normalized)) return true; // ULA fc00::/7
    if (/^ff[0-9a-f]{2}:/i.test(normalized)) return true; // Multicast
    return false;
  }

  return true;
}

async function validateSafeExternalWebhookUrl(rawUrl: string): Promise<string | null> {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;

    const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (!host || !host.includes('.')) return null;
    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host.endsWith('.arpa')
    ) {
      return null;
    }

    if (net.isIP(host)) {
      if (isPrivateOrReservedIp(host)) return null;
      return parsed.toString();
    }

    const resolved = await dns.lookup(host, { all: true });
    if (!Array.isArray(resolved) || resolved.length === 0) return null;
    if (resolved.some((entry) => isPrivateOrReservedIp(entry.address))) {
      return null;
    }

    return parsed.toString();
  } catch {
    return null;
  }
}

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
    try {
      const { token, message, webhookUrl } = req.body;

      if (!message) {
        return res.status(400).json({ success: false, error: 'Message is required' });
      }

      // 1. If webhookUrl is provided directly or in token field
      const candidateWebhook = (webhookUrl && typeof webhookUrl === 'string' && webhookUrl.trim().startsWith('http'))
        ? webhookUrl.trim()
        : (token && typeof token === 'string' && (token.trim().startsWith('http://') || token.trim().startsWith('https://')))
          ? token.trim()
          : null;

      if (candidateWebhook) {
        const safeWebhookUrl = await validateSafeExternalWebhookUrl(candidateWebhook);
        if (!safeWebhookUrl) {
          return res.status(400).json({
            success: false,
            error: 'Webhook URL ไม่ถูกต้อง (ต้องเป็นลิงก์ https สาธารณะที่ตรวจสอบได้เท่านั้น)',
          });
        }
        try {
          const whRes = await fetch(safeWebhookUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ message, event: 'order_notification' }),
            redirect: 'error',
            signal: AbortSignal.timeout(8000),
          });

          if (whRes.ok) {
            return res.json({ success: true, message: 'ส่งข้อความผ่าน Webhook สำเร็จ' });
          } else {
            let errorMsg = `Webhook ตอบกลับสถานะ HTTP ${whRes.status}`;
            if (whRes.status === 404) {
              errorMsg = 'Webhook ตอบกลับ 404 (Not Found) - โปรดตรวจสอบว่า URL ถูกต้อง, หากเป็น Google Apps Script ต้องมี doPost(e) และ Deploy ใหม่, หากใช้ Make.com ต้องกดเปิด ON';
            } else if (whRes.status === 405) {
              errorMsg = 'Webhook ตอบกลับ 405 (Method Not Allowed) - URL นี้ไม่รองรับการส่ง POST';
            }
            return res.json({
              success: false,
              error: errorMsg,
            });
          }
        } catch (whErr: any) {
          console.warn('Webhook delivery notice:', whErr?.message);
          return res.json({
            success: false,
            error: `ไม่สามารถเชื่อมต่อ Webhook URL ได้ (${whErr?.message || 'timeout'})`,
          });
        }
      }

      if (!token || typeof token !== 'string' || !token.trim()) {
        return res.status(400).json({
          success: false,
          error: 'กรุณาระบุ LINE Channel Access Token หรือ Webhook URL',
        });
      }

      const trimmedToken = token.trim();

      // 2. Try LINE Messaging API Broadcast endpoint (standard official LINE replacement)
      try {
        const lineApiRes = await fetch('https://api.line.me/v2/bot/message/broadcast', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${trimmedToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            messages: [
              {
                type: 'text',
                text: message,
              },
            ],
          }),
          signal: AbortSignal.timeout(8000),
        });

        const lineApiData = (await lineApiRes.json().catch(() => ({}))) as Record<string, any>;
        if (lineApiRes.ok) {
          return res.json({ success: true, data: lineApiData });
        }

        // If rejected due to authentication, provide a clear explanation
        if (lineApiRes.status === 401) {
          if (trimmedToken.length < 60) {
            return res.json({
              success: false,
              error:
                'บริการ LINE Notify ได้ยุติให้บริการอย่างเป็นทางการแล้ว (ตั้งแต่ 31 มี.ค. 2025) กรุณาเปลี่ยนมาใช้ LINE Messaging API Channel Access Token หรือ Webhook URL แทน',
            });
          }
          return res.json({
            success: false,
            error: 'LINE Token ไม่ถูกต้อง (ยืนยันว่าใช้ Channel Access Token ที่ยังไม่หมดอายุ)',
          });
        }

        return res.json({
          success: false,
          error: lineApiData?.message || `LINE API ตอบกลับสถานะ ${lineApiRes.status}`,
        });
      } catch (messagingErr: any) {
        console.warn('LINE Messaging API notice:', messagingErr?.message);
        return res.json({
          success: false,
          error:
            'ไม่สามารถเชื่อมต่อบริการแจ้งเตือน LINE ได้ในขณะนี้ กรุณาใช้ Webhook หรือกดปุ่ม "แชร์เข้า LINE" โดยตรง',
        });
      }
    } catch (err: any) {
      console.warn('Line Notify handler notice:', err?.message || err);
      return res.status(200).json({
        success: false,
        error: 'ระบบไม่สามารถส่งการแจ้งเตือนได้ (แนะนำให้ใช้ Webhook หรือ LINE Messaging API)',
      });
    }
  });

  // Gemini Odometer / Mileage reader endpoint
  app.post('/api/gemini/read-odometer', async (req, res) => {
    try {
      const { image, mileageType } = req.body;

      if (!image || typeof image !== 'string') {
        return res.status(400).json({
          success: false,
          error: 'กรุณาส่งรูปภาพหน้าปัดไมล์รถ (Base64)',
        });
      }

      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        return res.status(503).json({
          success: false,
          error: 'ยังไม่ได้ตั้งค่า GEMINI_API_KEY บนเซิร์ฟเวอร์ กรุณาระบุตัวเลขไมล์ด้วยตนเอง',
        });
      }

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const mimeMatch = image.match(/^data:([a-zA-Z0-9]+\/[a-zA-Z0-9-.+]+);base64,/);
      const mimeType = mimeMatch ? mimeMatch[1].toLowerCase() : 'image/jpeg';
      if (!ALLOWED_IMAGE_MIMES.has(mimeType)) {
        return res.status(400).json({
          success: false,
          error: `ไม่รองรับชนิดไฟล์รูปภาพ (${mimeType})`,
        });
      }
      const base64Data = image.replace(/^data:[a-zA-Z0-9]+\/[a-zA-Z0-9-.+]+;base64,/, '');
      if (base64Data.length > 20 * 1024 * 1024) {
        return res.status(413).json({
          success: false,
          error: 'ไฟล์รูปภาพมีขนาดใหญ่เกิน 15 MB',
        });
      }

      const typeHint = mileageType === 'end' ? 'ไมล์กลับ (ไมล์สิ้นสุดการเดินทาง)' : 'ไมล์ไป (ไมล์เริ่มต้นการเดินทาง)';

      const prompt = `คุณคือระบบ AI OCR อัจฉริยะสำหรับอ่านตัวเลขบนหน้าปัดไมล์รถยนต์ รถกระบะ หรือรถจักรยานยนต์ (Vehicle Dashboard & Odometer OCR).
ภาพนี้คือรูปถ่าย${typeHint}
หน้าที่ของคุณ:
1. วิเคราะห์หน้าปัดและค้นหาตัวเลข "ระยะทางสะสมรวม" (Total Mileage / Odometer / ODO) หรือตัวเลขระยะทางสะสมของรถ
2. คำแนะนำในการแยกแยะ:
   - เลข ODO หรือระยะทางสะสม มักมีป้ายกำกับคำว่า ODO, ODOMETER, TOTAL หรือหน่วย km กำกับอยู่ และมักมี 4-7 หลัก เช่น 045210, 45210, 125890, 45210.5
   - หากไม่พบ ODO ชัดเจน แต่มีเลข TRIP A หรือ TRIP B ให้ใช้ตัวเลขนั้นแทน
   - ห้ามสับสนกับ: ความเร็วขณะขับขี่ (speed km/h), นาฬิกาบอกเวลา (เช่น 08:30, 12:45), อุณหภูมิภายนอก (เช่น 32°C), เกียร์ (P, R, N, D), หรือรอบเครื่องยนต์ (x1000 RPM)
3. ส่งคืนค่า:
   - mileage: ตัวเลขระยะทาง (number) เช่น 45210 หรือ 45210.5
   - mileageStr: สตริงตัวเลขล้วน (เช่น "45210" หรือ "045210")
   - confidence: ระดับความมั่นใจ (high, medium, low, none)
   - rawText: ข้อความและตัวเลขที่อ่านพบบนหน้าปัด
   - note: คำอธิบายสั้นๆ ภาษาไทย เช่น "ตรวจพบเลข ODO 45,210 กม."`;

      // Candidate models with fallback for high resilience
      const candidateModels = [
        'gemini-4-hydrogen',
        'gemini-3.1-flash-lite',
      ];

      let lastError: any = null;
      let response: any = null;

      for (const model of candidateModels) {
        try {
          response = await ai.models.generateContent({
            model,
            contents: {
              parts: [
                {
                  inlineData: {
                    mimeType,
                    data: base64Data,
                  },
                },
                {
                  text: prompt,
                },
              ],
            },
            config: {
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  mileage: {
                    type: Type.NUMBER,
                    description: 'Detected odometer number in kilometers. If not readable, return 0.',
                  },
                  mileageStr: {
                    type: Type.STRING,
                    description: 'Digits string of the detected odometer number without formatting, e.g. "45210" or "045210"',
                  },
                  confidence: {
                    type: Type.STRING,
                    description: 'high, medium, low, or none',
                  },
                  rawText: {
                    type: Type.STRING,
                    description: 'The raw text or digits detected on the odometer (e.g. "045210 km")',
                  },
                  note: {
                    type: Type.STRING,
                    description: 'Brief explanation in Thai of what was detected',
                  },
                },
                required: ['mileage', 'confidence', 'rawText', 'note'],
              },
            },
          });
          if (response && response.text) {
            break; // Success
          }
        } catch (modelErr: any) {
          lastError = modelErr;
          console.warn(`Model ${model} OCR failed, trying fallback:`, modelErr?.message || modelErr);
        }
      }

      if (!response || !response.text) {
        throw lastError || new Error('ไม่สามารถเชื่อมต่อโมเดล AI ได้');
      }

      const responseText = response.text?.trim() || '{}';
      let parsedData: any = {};
      try {
        parsedData = JSON.parse(responseText);
      } catch (parseErr) {
        console.warn('Gemini JSON parse fallback:', responseText);
        const numMatch = responseText.match(/"mileage"\s*:\s*([0-9.]+)/);
        const strMatch = responseText.match(/"mileageStr"\s*:\s*"([0-9.]+)"/);
        parsedData = {
          mileage: numMatch ? parseFloat(numMatch[1]) : 0,
          mileageStr: strMatch ? strMatch[1] : (numMatch ? numMatch[1] : ''),
          confidence: 'medium',
          rawText: responseText.slice(0, 100),
          note: 'อ่านตัวเลขสำเร็จ',
        };
      }

      // Extract & clean mileage numbers
      let mileageNum: number | undefined = undefined;
      let mileageStr: string = '';

      if (typeof parsedData.mileage === 'number' && !isNaN(parsedData.mileage) && parsedData.mileage > 0) {
        mileageNum = parsedData.mileage;
        mileageStr = String(parsedData.mileage);
      } else if (typeof parsedData.mileage === 'string' && parsedData.mileage.trim()) {
        const cleanStr = parsedData.mileage.replace(/,/g, '').trim();
        const n = parseFloat(cleanStr);
        if (!isNaN(n) && n > 0) {
          mileageNum = n;
          mileageStr = cleanStr;
        }
      }

      if (parsedData.mileageStr && typeof parsedData.mileageStr === 'string') {
        const cleanStr = parsedData.mileageStr.replace(/[^0-9.]/g, '');
        if (cleanStr) {
          mileageStr = cleanStr;
          if (!mileageNum) {
            const n = parseFloat(cleanStr);
            if (!isNaN(n) && n > 0) mileageNum = n;
          }
        }
      }

      // Fallback regex detection from text if mileage was missing or 0
      if (!mileageNum || mileageNum <= 0) {
        const combinedText = `${parsedData.rawText || ''} ${parsedData.note || ''} ${responseText}`;
        const odoMatch = combinedText.match(/(?:ODO|ODOMETER|TOTAL|ไมล์|ระยะทาง)\s*[:=]?\s*([0-9,.]+)/i);
        if (odoMatch && odoMatch[1]) {
          const num = parseFloat(odoMatch[1].replace(/,/g, ''));
          if (!isNaN(num) && num > 0) {
            mileageNum = num;
            mileageStr = String(num);
          }
        }
        if (!mileageNum || mileageNum <= 0) {
          const anyDigits = combinedText.match(/\b\d{3,7}(?:\.\d+)?\b/g);
          if (anyDigits && anyDigits.length > 0) {
            const filtered = anyDigits.filter(d => !['2024', '2025', '2026', '2027'].includes(d));
            const pick = filtered.length > 0 ? filtered[0] : anyDigits[0];
            const num = parseFloat(pick);
            if (!isNaN(num) && num > 0) {
              mileageNum = num;
              mileageStr = pick;
            }
          }
        }
      }

      if (!mileageNum || mileageNum <= 0) {
        return res.json({
          success: false,
          error: 'ไม่สามารถระบุตัวเลขไมล์จากภาพนี้ได้ชัดเจน กรุณาถ่ายภาพหน้าปัดให้ชัดขึ้น หรือระบุตัวเลขด้วยตนเอง',
          rawText: parsedData.rawText || '',
          note: parsedData.note || '',
        });
      }

      return res.json({
        success: true,
        mileage: mileageNum,
        mileageStr: mileageStr || String(mileageNum),
        confidence: parsedData.confidence || 'medium',
        rawText: parsedData.rawText || '',
        note: parsedData.note || `ตรวจพบเลขไมล์ ${mileageNum.toLocaleString()} กม.`,
      });
    } catch (err: any) {
      console.error('Gemini Odometer OCR error:', err);
      return res.status(500).json({
        success: false,
        error: err?.message || 'เกิดข้อผิดพลาดในการประมวลผลรูปภาพด้วย AI',
      });
    }
  });

  // Gemini Maintenance Quotation / Invoice / Receipt OCR endpoint (supports Image & PDF)
  app.post('/api/gemini/read-maintenance-quote', async (req, res) => {
    try {
      const { fileDataUrl, fileName, knownPlates } = req.body || {};

      if (!fileDataUrl || typeof fileDataUrl !== 'string') {
        return res.status(400).json({
          success: false,
          error: 'กรุณาแนบไฟล์ใบเสนอซ่อมหรือใบเสร็จ (รูปภาพหรือ PDF)',
        });
      }

      const mimeMatch = fileDataUrl.match(/^data:([a-zA-Z0-9]+\/[a-zA-Z0-9-.+]+);base64,/);
      if (!mimeMatch) {
        return res.status(400).json({
          success: false,
          error: 'รูปแบบไฟล์ไม่ถูกต้อง กรุณาอัปโหลดไฟล์รูปภาพ (JPG, PNG, WebP) หรือ PDF',
        });
      }

      const rawMimeType = mimeMatch[1].toLowerCase();
      const allowedQuoteMimes = new Set([
        'image/jpeg',
        'image/jpg',
        'image/png',
        'image/webp',
        'image/gif',
        'application/pdf',
      ]);
      if (!allowedQuoteMimes.has(rawMimeType)) {
        return res.status(400).json({
          success: false,
          error: `ไม่รองรับไฟล์ชนิด ${rawMimeType} กรุณาใช้รูปภาพ (JPG, PNG, WebP) หรือไฟล์ PDF`,
        });
      }
      const mimeType = rawMimeType === 'image/jpg' ? 'image/jpeg' : rawMimeType;

      const base64Data = fileDataUrl.slice(mimeMatch[0].length);
      if (!base64Data || base64Data.length > 28 * 1024 * 1024) {
        return res.status(413).json({
          success: false,
          error: 'ขนาดไฟล์ใหญ่เกินไป (แนะนำไม่เกิน 20 MB) กรุณาย่อขนาดไฟล์หรือถ่ายรูปใหม่',
        });
      }

      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        return res.status(503).json({
          success: false,
          error: 'ยังไม่ได้ตั้งค่า GEMINI_API_KEY บนเซิร์ฟเวอร์ กรุณาตรวจสอบที่ Settings > Secrets',
        });
      }

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const plateHints = Array.isArray(knownPlates)
        ? knownPlates
            .map((p: unknown) => String(p || '').trim())
            .filter(Boolean)
            .slice(0, 80)
        : [];

      const prompt = `คุณคือผู้เชี่ยวชาญด้านบัญชีซ่อมบำรุงยานพาหนะและระบบ OCR สำหรับเอกสารภาษาไทยและอังกฤษ
จงวิเคราะห์เอกสารที่แนบมา (${fileName || 'ใบเสนอซ่อม / ใบแจ้งหนี้ / ใบเสร็จ'}) และสกัดข้อมูลลง JSON ตาม schema อย่างแม่นยำ

คำแนะนำสำคัญ:
1. วันที่เอกสาร (date): แปลงเป็นรูปแบบ ค.ศ. YYYY-MM-DD เสมอ (หากเอกสารเป็น พ.ศ. เช่น 2569 หรือ 69 ให้ลบ 543 เป็น 2026 หากไม่พบให้คืนค่าว่าง "")
2. ทะเบียนรถ (vehiclePlate): อ่านทะเบียนรถให้ครบถ้วน เช่น "1ฒศ-8899" หรือ "บฉ 1234"${
        plateHints.length > 0
          ? ` หากใกล้เคียงกับทะเบียนในระบบต่อไปนี้ให้เลือกใช้รูปแบบตรงกัน: [${plateHints.join(', ')}]`
          : ''
      }
3. เลขไมล์ (currentMileage): อ่านเลขกิโลเมตร/เลขไมล์รถเป็นตัวเลขล้วน (เช่น 125400) หากไม่ระบุให้เป็น 0
4. หมวดหมู่งานซ่อม (serviceCategory): เลือก 1 ค่าที่ตรงที่สุดจาก:
   - "oil_change": เปลี่ยนถ่ายน้ำมันเครื่อง/ไส้กรอง/ของเหลว
   - "periodic_service": เช็คระยะตามรอบ กม.
   - "tires_brakes": ยางรถยนต์/ผ้าเบรก/จานเบรก/ตั้งศูนย์ถ่วงล้อ
   - "battery_electrical": แบตเตอรี่/ไดชาร์จ/ไดสตาร์ท/ระบบไฟ
   - "suspension_chassis": ช่วงล่าง/แหนบ/โช้คอัพ/ลูกหมาก/คลัตช์/เกียร์
   - "cooling_aircon": หม้อน้ำ/พัดลม/ระบบแอร์
   - "emergency_repair": ซ่อมฉุกเฉิน/รถยก/เครื่องยนต์เสีย
   - "inspection_tax": ตรวจ ตรอ./ต่อภาษี/พ.ร.บ.
   - "other": อื่นๆ
5. รายการอะไหล่ (partsList): แยกรายการอะไหล่/วัสดุทีละบรรทัด (ชื่อรายการ, จำนวน quantity, ราคาต่อหน่วย unitPrice, ราคารวมบรรทัด totalPrice) ไม่ต้องนำรายการ "ค่าแรง/ค่าบริการ" ไปปนใน partsList
6. สรุปค่าใช้จ่าย:
   - costParts: ยอดรวมค่าอะไหล่/วัสดุทั้งหมด (บาท)
   - costLabor: ยอดรวมค่าแรงช่าง/ค่าบริการซ่อมทั้งหมด (บาท)
   - costOther: ค่าใช้จ่ายอื่นๆ เช่น ภาษีมูลค่าเพิ่ม (VAT 7%), ค่าบริการเบ็ดเตล็ด, ค่ารถยก หรือส่วนลด (ใส่เป็นค่าติดลบได้หากเป็นส่วนลดท้ายบิลเพื่อให้ costParts + costLabor + costOther = totalCost)
   - vatAmount: ยอด VAT 7% หากแยกแสดงในเอกสาร (บาท) ถ้าไม่มีให้เป็น 0
   - discountAmount: ยอดส่วนลดรวม หากระบุในเอกสาร (บาท, ค่าบวก) ถ้าไม่มีให้เป็น 0
   - totalCost: ยอดรวมสุทธิที่ต้องชำระทั้งสิ้น (Grand Total / Net Total)
7. documentType: ระบุชนิดเอกสาร เช่น "ใบเสนอราคาซ่อม", "ใบแจ้งหนี้", "ใบเสร็จรับเงิน", หรือ "ใบกำกับภาษี"
8. title: สรุปชื่องานซ่อมสั้นกระชับภาษาไทย (ไม่เกิน 80 ตัวอักษร) เช่น "เปลี่ยนผ้าเบรกหน้า-หลัง และเจียรจานเบรก"
9. notes: สรุปข้อมูลเสริมที่เป็นประโยชน์ เช่น เงื่อนไขรับประกัน, ยอด VAT/ส่วนลด, หรือรายละเอียดอาการที่แจ้งในเอกสาร
10. warnings: แจ้งเตือนเป็นข้อสั้นๆ ภาษาไทยหากมีตัวเลขไม่ชัด ลายมืออ่านยาก หรือยอดรวม/VAT ที่ผู้ใช้ควรตรวจซ้ำ`;

      const responseSchema = {
        type: Type.OBJECT,
        properties: {
          date: { type: Type.STRING, description: 'Document date in YYYY-MM-DD (Christian Era), or empty string if missing.' },
          vehiclePlate: { type: Type.STRING, description: 'Vehicle license plate number.' },
          vehicleType: { type: Type.STRING, description: 'Vehicle model/type if shown, e.g. Toyota Hilux Revo.' },
          driverName: { type: Type.STRING, description: 'Driver or contact person name if shown.' },
          currentMileage: { type: Type.NUMBER, description: 'Odometer mileage in km, or 0 if not shown.' },
          serviceCategory: { type: Type.STRING, description: 'One of oil_change, periodic_service, tires_brakes, battery_electrical, suspension_chassis, cooling_aircon, emergency_repair, inspection_tax, other.' },
          title: { type: Type.STRING, description: 'Short Thai summary title of the repair/maintenance work.' },
          serviceCenter: { type: Type.STRING, description: 'Garage, workshop, or service center name.' },
          invoiceNumber: { type: Type.STRING, description: 'Quotation, invoice, tax invoice, or receipt number.' },
          documentType: { type: Type.STRING, description: 'Type of document in Thai (e.g. ใบเสนอราคาซ่อม, ใบแจ้งหนี้, ใบเสร็จรับเงิน).' },
          partsList: {
            type: Type.ARRAY,
            description: 'Itemized spare parts and materials.',
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING, description: 'Part or material name.' },
                quantity: { type: Type.NUMBER, description: 'Quantity.' },
                unitPrice: { type: Type.NUMBER, description: 'Price per unit in THB.' },
                totalPrice: { type: Type.NUMBER, description: 'Line total in THB.' },
              },
              required: ['name', 'quantity', 'unitPrice', 'totalPrice'],
            },
          },
          costParts: { type: Type.NUMBER, description: 'Total cost of spare parts in THB.' },
          costLabor: { type: Type.NUMBER, description: 'Total labor/service charge in THB.' },
          costOther: { type: Type.NUMBER, description: 'Other charges including VAT or negative discount so costParts + costLabor + costOther = totalCost.' },
          vatAmount: { type: Type.NUMBER, description: 'VAT amount if shown separately, else 0.' },
          discountAmount: { type: Type.NUMBER, description: 'Total discount amount (positive number) if shown, else 0.' },
          totalCost: { type: Type.NUMBER, description: 'Grand total payable in THB.' },
          notes: { type: Type.STRING, description: 'Additional notes, warranty terms, or VAT/discount details in Thai.' },
          confidence: { type: Type.STRING, description: 'high, medium, or low.' },
          warnings: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Short Thai warnings for fields the user should double-check.',
          },
        },
        required: [
          'date',
          'vehiclePlate',
          'serviceCategory',
          'title',
          'serviceCenter',
          'partsList',
          'costParts',
          'costLabor',
          'costOther',
          'totalCost',
          'confidence',
        ],
      };

      const parseGeminiError = (err: any): { code: number; status: string; message: string } => {
        let code = Number(err?.status || err?.code || 0);
        let status = '';
        let message = String(err?.message || '');

        if (message.trim().startsWith('{')) {
          try {
            const parsedErr = JSON.parse(message);
            const inner = parsedErr?.error || parsedErr;
            if (!code && inner?.code) code = Number(inner.code) || 0;
            if (inner?.status) status = String(inner.status);
            if (inner?.message) message = String(inner.message);
          } catch {
            // Keep original message
          }
        }
        return { code, status, message };
      };

      const isTransientError = (info: { code: number; status: string; message: string }) => {
        if ([408, 500, 502, 503, 504].includes(info.code)) return true;
        const combined = `${info.status} ${info.message}`.toUpperCase();
        return (
          combined.includes('UNAVAILABLE') ||
          combined.includes('HIGH DEMAND') ||
          combined.includes('OVERLOADED') ||
          combined.includes('TEMPORARILY') ||
          combined.includes('INTERNAL') ||
          combined.includes('DEADLINE_EXCEEDED') ||
          combined.includes('ETIMEDOUT') ||
          combined.includes('ECONNRESET') ||
          combined.includes('FETCH FAILED')
        );
      };

      const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

      const candidateModels: Array<{ model: string; useThinkingLow: boolean }> = [
        { model: 'gemini-4-hydrogen', useThinkingLow: true },
        { model: 'gemini-3.1-flash-lite', useThinkingLow: false },
      ];

      // Round 0 (immediate) + up to 3 backoff rounds for transient 503/UNAVAILABLE spikes
      const roundDelaysMs = [0, 1500, 3500, 6000];
      const disabledModels = new Set<string>();

      let response: any = null;
      let lastError: any = null;
      let lastErrorInfo: { code: number; status: string; message: string } = {
        code: 0,
        status: '',
        message: '',
      };

      for (let round = 0; round < roundDelaysMs.length; round++) {
        if (round > 0) {
          const jitter = Math.floor(Math.random() * 500);
          await sleep(roundDelaysMs[round] + jitter);
        }

        let roundHadRetryableError = false;
        let stopImmediately = false;

        for (const candidate of candidateModels) {
          if (disabledModels.has(candidate.model)) continue;

          try {
            response = await ai.models.generateContent({
              model: candidate.model,
              contents: {
                parts: [
                  {
                    inlineData: {
                      mimeType,
                      data: base64Data,
                    },
                  },
                  { text: prompt },
                ],
              },
              config: {
                responseMimeType: 'application/json',
                responseSchema,
                ...(candidate.useThinkingLow
                  ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
                  : {}),
              },
            });
            if (response && response.text) {
              break;
            }
          } catch (modelErr: any) {
            lastError = modelErr;
            lastErrorInfo = parseGeminiError(modelErr);
            console.warn(
              `[Round ${round + 1}/${roundDelaysMs.length}] Model ${candidate.model} maintenance quote OCR failed (${lastErrorInfo.code || lastErrorInfo.status || 'ERR'}):`,
              lastErrorInfo.message
            );

            const combinedUpper = `${lastErrorInfo.status} ${lastErrorInfo.message}`.toUpperCase();
            if (
              lastErrorInfo.code === 403 ||
              combinedUpper.includes('PERMISSION_DENIED') ||
              combinedUpper.includes('API_KEY_INVALID')
            ) {
              stopImmediately = true;
              break;
            }

            if (lastErrorInfo.code === 404 || lastErrorInfo.code === 400) {
              disabledModels.add(candidate.model);
              continue;
            }

            if (
              isTransientError(lastErrorInfo) ||
              lastErrorInfo.code === 429 ||
              combinedUpper.includes('RESOURCE_EXHAUSTED')
            ) {
              roundHadRetryableError = true;
            }
          }
        }

        if (response && response.text) break;
        if (stopImmediately || !roundHadRetryableError) break;
        if (disabledModels.size >= candidateModels.length) break;
      }

      if (!response || !response.text) {
        const combinedUpper = `${lastErrorInfo.status} ${lastErrorInfo.message}`.toUpperCase();
        if (
          lastErrorInfo.code === 403 ||
          combinedUpper.includes('PERMISSION_DENIED') ||
          combinedUpper.includes('API_KEY_INVALID')
        ) {
          return res.status(403).json({
            success: false,
            error: 'API Key ไม่ถูกต้องหรือไม่มีสิทธิ์ใช้งาน กรุณาตรวจสอบคีย์ใน Settings > Secrets',
          });
        }
        if (lastErrorInfo.code === 429 || combinedUpper.includes('RESOURCE_EXHAUSTED')) {
          return res.status(429).json({
            success: false,
            retryable: true,
            error: 'โควต้าการใช้งาน AI เต็มชั่วคราว (429) กรุณารอสักครู่แล้วกด "ลองสแกนใหม่" หรือตรวจสอบคีย์ใน Settings > Secrets',
          });
        }
        if (isTransientError(lastErrorInfo)) {
          return res.status(503).json({
            success: false,
            retryable: true,
            error: 'ระบบ AI กำลังมีผู้ใช้งานหนาแน่นชั่วคราว (503) ระบบได้ลองเชื่อมต่อซ้ำอัตโนมัติแล้วแต่ยังไม่สำเร็จ กรุณารอ 5–10 วินาทีแล้วกด "ลองสแกนใหม่"',
          });
        }
        if (lastErrorInfo.code === 404) {
          return res.status(503).json({
            success: false,
            retryable: true,
            error: 'โมเดล AI ไม่พร้อมใช้งานชั่วคราว กรุณาลองสแกนใหม่อีกครั้งหรือกรอกข้อมูลด้วยตนเอง',
          });
        }
        return res.status(500).json({
          success: false,
          retryable: true,
          error: lastErrorInfo.message || 'ไม่สามารถเชื่อมต่อโมเดล AI ได้ กรุณาลองใหม่อีกครั้ง',
        });
      }

      const rawJsonText = response.text.trim();
      let parsed: any = {};
      try {
        parsed = JSON.parse(rawJsonText);
      } catch {
        const jsonMatch = rawJsonText.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          parsed = JSON.parse(jsonMatch[0]);
        } else {
          throw new Error('AI ส่งคืนข้อมูลในรูปแบบที่ไม่สามารถแปลงได้ กรุณาลองใหม่อีกครั้ง');
        }
      }

      const round2 = (n: number) => Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
      const toNum = (v: unknown) => {
        if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
        const cleaned = String(v ?? '').replace(/,/g, '').trim();
        const n = parseFloat(cleaned);
        return Number.isFinite(n) ? n : 0;
      };

      // Normalize date (convert Buddhist Era -> Christian Era if needed)
      let normalizedDate = '';
      if (typeof parsed.date === 'string' && parsed.date.trim()) {
        const m = parsed.date.trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
        if (m) {
          let year = parseInt(m[1], 10);
          if (year >= 2400) year -= 543;
          const month = m[2].padStart(2, '0');
          const day = m[3].padStart(2, '0');
          if (year >= 2000 && year <= 2100) {
            normalizedDate = `${year}-${month}-${day}`;
          }
        }
      }

      const validCategories = new Set([
        'oil_change',
        'periodic_service',
        'tires_brakes',
        'battery_electrical',
        'suspension_chassis',
        'cooling_aircon',
        'emergency_repair',
        'inspection_tax',
        'other',
      ]);
      const serviceCategory = validCategories.has(String(parsed.serviceCategory || '').trim())
        ? String(parsed.serviceCategory).trim()
        : 'other';

      const partsList = Array.isArray(parsed.partsList)
        ? parsed.partsList
            .map((p: any) => {
              const name = String(p?.name || '').trim();
              if (!name) return null;
              const qtyRaw = toNum(p?.quantity);
              const quantity = qtyRaw > 0 ? round2(qtyRaw) : 1;
              let unitPrice = round2(Math.max(0, toNum(p?.unitPrice)));
              let totalPrice = round2(Math.max(0, toNum(p?.totalPrice)));
              if (totalPrice === 0 && unitPrice > 0) {
                totalPrice = round2(quantity * unitPrice);
              } else if (unitPrice === 0 && totalPrice > 0 && quantity > 0) {
                unitPrice = round2(totalPrice / quantity);
              }
              return { name, quantity, unitPrice, totalPrice };
            })
            .filter(Boolean)
        : [];

      const partsSum = round2(partsList.reduce((sum: number, p: any) => sum + p.totalPrice, 0));
      let costParts = round2(Math.max(0, toNum(parsed.costParts)));
      if (costParts === 0 && partsSum > 0) {
        costParts = partsSum;
      }
      const costLabor = round2(Math.max(0, toNum(parsed.costLabor)));
      let costOther = round2(toNum(parsed.costOther));
      const vatAmount = round2(Math.max(0, toNum(parsed.vatAmount)));
      const discountAmount = round2(Math.max(0, toNum(parsed.discountAmount)));
      let totalCost = round2(Math.max(0, toNum(parsed.totalCost)));

      const warnings: string[] = Array.isArray(parsed.warnings)
        ? parsed.warnings.map((w: unknown) => String(w || '').trim()).filter(Boolean)
        : [];

      if (totalCost > 0) {
        const currentSum = round2(costParts + costLabor + costOther);
        const diff = round2(totalCost - currentSum);
        if (Math.abs(diff) > 0.5 && costOther === 0) {
          costOther = diff;
        } else if (Math.abs(diff) > 1) {
          warnings.push(
            `ยอดรวมย่อย (${currentSum.toLocaleString()} บ.) ต่างจากยอดสุทธิในเอกสาร (${totalCost.toLocaleString()} บ.) กรุณาตรวจยอด VAT/ส่วนลดอีกครั้ง`
          );
        }
      } else {
        totalCost = round2(Math.max(0, costParts + costLabor + costOther));
      }

      const confidenceRaw = String(parsed.confidence || 'medium').toLowerCase();
      const confidence =
        confidenceRaw === 'high' || confidenceRaw === 'low' ? confidenceRaw : 'medium';

      return res.json({
        success: true,
        data: {
          date: normalizedDate,
          vehiclePlate: String(parsed.vehiclePlate || '').trim(),
          vehicleType: String(parsed.vehicleType || '').trim(),
          driverName: String(parsed.driverName || '').trim(),
          currentMileage: Math.max(0, Math.round(toNum(parsed.currentMileage))),
          serviceCategory,
          title: String(parsed.title || '').trim(),
          serviceCenter: String(parsed.serviceCenter || '').trim(),
          invoiceNumber: String(parsed.invoiceNumber || '').trim(),
          documentType: String(parsed.documentType || 'ใบเสนอซ่อม').trim(),
          partsList,
          costParts,
          costLabor,
          costOther,
          vatAmount,
          discountAmount,
          totalCost,
          notes: String(parsed.notes || '').trim(),
          confidence,
          warnings,
        },
      });
    } catch (err: any) {
      console.error('Gemini Maintenance Quote OCR error:', err);
      const errMsg = String(err?.message || '');
      const upperMsg = errMsg.toUpperCase();
      if (upperMsg.includes('RESOURCE_EXHAUSTED') || err?.status === 429) {
        return res.status(429).json({
          success: false,
          retryable: true,
          error: 'โควต้าการใช้งาน AI เต็มชั่วคราว (429) กรุณารอสักครู่แล้วลองใหม่อีกครั้ง',
        });
      }
      if (
        upperMsg.includes('UNAVAILABLE') ||
        upperMsg.includes('HIGH DEMAND') ||
        upperMsg.includes('OVERLOADED') ||
        err?.status === 503
      ) {
        return res.status(503).json({
          success: false,
          retryable: true,
          error: 'ระบบ AI กำลังมีผู้ใช้งานหนาแน่นชั่วคราว (503) กรุณารอสักครู่แล้วกด "ลองสแกนใหม่"',
        });
      }
      return res.status(500).json({
        success: false,
        retryable: true,
        error: errMsg && !errMsg.trim().startsWith('{')
          ? errMsg
          : 'เกิดข้อผิดพลาดในการอ่านใบเสนอซ่อมด้วย AI กรุณาลองใหม่อีกครั้ง',
      });
    }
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
    const phoneLast4 = typeof req.query.phoneLast4 === 'string' ? req.query.phoneLast4 : '';
    const token = typeof req.query.k === 'string' ? req.query.k : '';
    const clientIp = getRequestClientIp(req);

    const result = await lookupPublicTracking(orderNumber, phoneLast4, clientIp, token);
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

  // Unified POST /api/public/track?action=photos|link (matches self-contained Vercel function)
  app.post('/api/public/track', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const queryAction = typeof req.query.action === 'string' ? req.query.action.toLowerCase() : '';
    const bodyAction = typeof req.body?.action === 'string' ? req.body.action.toLowerCase() : '';
    const mode = queryAction || bodyAction;
    const clientIp = getRequestClientIp(req);

    if (mode === 'photos') {
      const orderNumber = typeof req.body?.orderNumber === 'string' ? req.body.orderNumber : '';
      const phoneLast4 = typeof req.body?.phoneLast4 === 'string' ? req.body.phoneLast4 : '';
      const token =
        typeof req.body?.token === 'string'
          ? req.body.token
          : typeof req.body?.k === 'string'
            ? req.body.k
            : '';
      const result = await lookupPublicTrackingPhotos(orderNumber, phoneLast4, token, clientIp);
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

    if (mode === 'link') {
      const orderNumber = typeof req.body?.orderNumber === 'string' ? req.body.orderNumber : '';
      const verifyCode = typeof req.body?.verifyCode === 'string' ? req.body.verifyCode : '';
      const result = await mintPublicTrackingToken(orderNumber, verifyCode, clientIp);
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

  // Decoupled Lazy POD Photo Loader (re-verifies order + phone/postal/token on server)
  app.post('/api/public/track-photos', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const orderNumber = typeof req.body?.orderNumber === 'string' ? req.body.orderNumber : '';
    const phoneLast4 = typeof req.body?.phoneLast4 === 'string' ? req.body.phoneLast4 : '';
    const token =
      typeof req.body?.token === 'string'
        ? req.body.token
        : typeof req.body?.k === 'string'
          ? req.body.k
          : '';
    const clientIp = getRequestClientIp(req);

    const result = await lookupPublicTrackingPhotos(orderNumber, phoneLast4, token, clientIp);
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

  // Signed 1-click Tracking Link Token Generator (requires verified phone last-4 or masked postal code)
  app.post('/api/public/track-link', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const orderNumber = typeof req.body?.orderNumber === 'string' ? req.body.orderNumber : '';
    const verifyCode = typeof req.body?.verifyCode === 'string' ? req.body.verifyCode : '';
    const clientIp = getRequestClientIp(req);

    const result = await mintPublicTrackingToken(orderNumber, verifyCode, clientIp);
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

  // Safe YouTube oEmbed metadata lookup for Team Chat Lounge music queue (strict 11-char ID allowlist)
  app.get('/api/chat/youtube-meta', async (req, res) => {
    const rawId = typeof req.query.videoId === 'string' ? req.query.videoId.trim() : '';
    if (!/^[A-Za-z0-9_-]{11}$/.test(rawId)) {
      return res.status(400).json({
        success: false,
        error: 'รหัสวิดีโอ YouTube ไม่ถูกต้อง',
      });
    }

    const fallbackThumb = `https://i.ytimg.com/vi/${rawId}/hqdefault.jpg`;
    try {
      const watchUrl = `https://www.youtube.com/watch?v=${rawId}`;
      const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`;
      const response = await fetch(oembedUrl, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(7000),
      });

      if (!response.ok) {
        return res.json({
          success: true,
          videoId: rawId,
          title: `YouTube (${rawId})`,
          authorName: '',
          thumbnailUrl: fallbackThumb,
        });
      }

      const data = (await response.json()) as {
        title?: string;
        author_name?: string;
        thumbnail_url?: string;
      };

      const safeThumb =
        typeof data.thumbnail_url === 'string' && data.thumbnail_url.startsWith('https://')
          ? data.thumbnail_url
          : fallbackThumb;

      return res.json({
        success: true,
        videoId: rawId,
        title: String(data.title || '').trim().slice(0, 220) || `YouTube (${rawId})`,
        authorName: String(data.author_name || '').trim().slice(0, 120),
        thumbnailUrl: safeThumb,
      });
    } catch {
      return res.json({
        success: true,
        videoId: rawId,
        title: `YouTube (${rawId})`,
        authorName: '',
        thumbnailUrl: fallbackThumb,
      });
    }
  });

  // Safe YouTube search endpoint by song title or artist name
  app.get('/api/chat/youtube-search', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 8;
    if (!q) {
      return res.status(400).json({
        success: false,
        items: [],
        error: 'กรุณาพิมพ์ชื่อเพลงหรือศิลปินที่ต้องการค้นหา',
      });
    }

    const result = await searchYouTubeVideosDirect(q, Number.isFinite(limit) ? limit : 8);
    return res.status(result.success ? 200 : 502).json(result);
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
