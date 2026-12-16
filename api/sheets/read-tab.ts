interface ApiRequest {
  method?: string;
  body?: Record<string, any> | string;
  query?: Record<string, unknown>;
}

interface ApiResponse {
  statusCode?: number;
  setHeader?: (name: string, value: string) => void;
  status?: (code: number) => ApiResponse;
  json?: (body: unknown) => void;
  end?: (chunk?: string) => void;
}

const SHEET_ID_REGEX = /^[a-zA-Z0-9_-]{15,120}$/;

function sendJson(res: ApiResponse, statusCode: number, body: unknown) {
  res.setHeader?.('Content-Type', 'application/json; charset=utf-8');
  res.setHeader?.('Cache-Control', 'no-store');
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    res.status(statusCode).json(body);
    return;
  }
  res.statusCode = statusCode;
  res.end?.(JSON.stringify(body));
}

export function extractValidSpreadsheetId(raw?: unknown): string {
  const str = String(raw ?? '').trim();
  if (!str) return '';
  const dMatch = str.match(/\/d\/([a-zA-Z0-9_-]{15,120})/);
  if (dMatch?.[1] && SHEET_ID_REGEX.test(dMatch[1])) return dMatch[1];
  const idMatch = str.match(/[?&]id=([a-zA-Z0-9_-]{15,120})/);
  if (idMatch?.[1] && SHEET_ID_REGEX.test(idMatch[1])) return idMatch[1];
  if (SHEET_ID_REGEX.test(str) && !str.includes('http')) return str;
  return '';
}

/**
 * RFC-4180 CSV parser supporting quoted fields, escaped quotes (""),
 * and embedded newlines inside quoted cells.
 */
export function parseCsvToRows(csvText: string): string[][] {
  const text = csvText.charCodeAt(0) === 0xfeff ? csvText.slice(1) : csvText;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  const len = text.length;
  for (let i = 0; i < len; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < len && text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      row.push(field);
      field = '';
      rows.push(row);
      row = [];
      if (i + 1 < len && text[i + 1] === '\n') {
        i++;
      }
    } else if (ch === '\n') {
      row.push(field);
      field = '';
      rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

export interface GvizTabFetchResult {
  success: boolean;
  values: string[][];
  notFound?: boolean;
  statusCode: number;
  error?: string;
}

/**
 * Reads a Google Sheets tab directly via Google Visualization CSV endpoint (`gviz/tq`)
 * without requiring a Google Apps Script deployment. Works for spreadsheets shared as
 * "Anyone with the link can view".
 */
export async function fetchGoogleSheetTabViaGviz(
  spreadsheetIdOrUrl: string,
  sheetName: string,
  timeoutMs = 25000
): Promise<GvizTabFetchResult> {
  const spreadsheetId = extractValidSpreadsheetId(spreadsheetIdOrUrl);
  const cleanSheet = String(sheetName || '').trim();

  if (!spreadsheetId) {
    return {
      success: false,
      values: [],
      statusCode: 400,
      error: 'รหัส Google Spreadsheet ID ไม่ถูกต้อง',
    };
  }
  if (!cleanSheet || cleanSheet.length > 120) {
    return {
      success: false,
      values: [],
      statusCode: 400,
      error: 'ชื่อแท็บ (sheet) ไม่ถูกต้อง',
    };
  }

  const url = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(
    spreadsheetId
  )}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(cleanSheet)}&headers=1`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        Accept: 'text/csv,text/plain,*/*',
      },
    });

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    const rawText = await response.text();

    const looksLikeHtml =
      contentType.includes('text/html') ||
      rawText.trimStart().startsWith('<!DOCTYPE html') ||
      rawText.trimStart().startsWith('<html');

    if (!response.ok || looksLikeHtml) {
      const lower = rawText.toLowerCase();
      if (
        response.status === 404 ||
        lower.includes('has been deleted') ||
        lower.includes('page not found')
      ) {
        return {
          success: false,
          values: [],
          notFound: true,
          statusCode: 404,
          error: `ไม่พบไฟล์ Google Sheet รหัส ${spreadsheetId} หรือไฟล์ถูกลบไปแล้ว`,
        };
      }
      return {
        success: false,
        values: [],
        statusCode: 403,
        error:
          'ไม่สามารถเข้าถึงไฟล์ Google Sheet นี้ได้ กรุณาตรวจสอบว่าแชร์สิทธิ์เป็น "ทุกคนที่มีลิงก์ดูได้" หรืออัปเดต Google Apps Script URL ใหม่ในหน้าตั้งค่า',
      };
    }

    const values = parseCsvToRows(rawText);
    return {
      success: true,
      values,
      statusCode: 200,
    };
  } catch (err: any) {
    const isTimeout = err?.name === 'AbortError';
    return {
      success: false,
      values: [],
      statusCode: isTimeout ? 504 : 502,
      error: isTimeout
        ? `เชื่อมต่อ Google Sheets เกินเวลาที่กำหนด (${Math.round(timeoutMs / 1000)} วินาที)`
        : err?.message || 'ไม่สามารถเชื่อมต่อ Google Sheets ได้',
    };
  } finally {
    clearTimeout(timer);
  }
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== 'POST' && req.method !== 'GET') {
    return sendJson(res, 405, { success: false, error: 'Method Not Allowed' });
  }

  let parsedBody: Record<string, any> = {};
  if (req.method === 'POST') {
    if (typeof req.body === 'string') {
      try {
        parsedBody = JSON.parse(req.body);
      } catch {
        return sendJson(res, 400, { success: false, error: 'Invalid JSON body' });
      }
    } else if (req.body && typeof req.body === 'object') {
      parsedBody = req.body;
    }
  }

  const pickQuery = (key: string): string => {
    const val = req.query?.[key];
    if (Array.isArray(val)) return String(val[0] || '');
    return typeof val === 'string' ? val : '';
  };

  const spreadsheetId = String(parsedBody.spreadsheetId ?? pickQuery('spreadsheetId') ?? '').trim();
  const sheet = String(parsedBody.sheet ?? pickQuery('sheet') ?? '').trim();

  const result = await fetchGoogleSheetTabViaGviz(spreadsheetId, sheet);
  if (!result.success) {
    return sendJson(res, result.statusCode, {
      success: false,
      notFound: result.notFound || false,
      error: result.error,
    });
  }

  return sendJson(res, 200, {
    success: true,
    source: 'gviz_csv',
    sheet,
    rowCount: result.values.length,
    values: result.values,
  });
}
