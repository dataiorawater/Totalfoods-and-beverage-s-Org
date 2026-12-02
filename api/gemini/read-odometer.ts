import { GoogleGenAI, Type } from '@google/genai';

interface ApiRequest {
  method?: string;
  body?: unknown;
}

interface ApiResponse {
  statusCode?: number;
  setHeader?: (name: string, value: string) => void;
  status?: (code: number) => ApiResponse;
  json?: (body: unknown) => void;
  end?: (chunk?: string) => void;
}

function sendJson(res: ApiResponse, statusCode: number, body: unknown) {
  res.setHeader?.('Content-Type', 'application/json; charset=utf-8');
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    res.status(statusCode).json(body);
    return;
  }
  res.statusCode = statusCode;
  res.end?.(JSON.stringify(body));
}

function parseBody(raw: unknown): Record<string, any> {
  if (!raw) return {};
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) || {};
    } catch {
      return {};
    }
  }
  if (typeof raw === 'object') return raw as Record<string, any>;
  return {};
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, {
      success: false,
      error: 'Method Not Allowed (รองรับเฉพาะ POST)',
    });
  }

  try {
    const { image, mileageType } = parseBody(req.body);

    if (!image || typeof image !== 'string') {
      return sendJson(res, 400, {
        success: false,
        error: 'กรุณาส่งรูปภาพหน้าปัดไมล์รถ (Base64)',
      });
    }

    const mimeMatch = image.match(/^data:([a-zA-Z0-9]+\/[a-zA-Z0-9-.+]+);base64,/);
    const rawMime = mimeMatch ? mimeMatch[1].toLowerCase() : 'image/jpeg';
    const allowedMimes = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif']);
    if (!allowedMimes.has(rawMime)) {
      return sendJson(res, 400, {
        success: false,
        error: 'รองรับเฉพาะไฟล์รูปภาพ (JPG, PNG, WebP) เท่านั้น',
      });
    }
    const mimeType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
    const base64Data = image.replace(/^data:[a-zA-Z0-9]+\/[a-zA-Z0-9-.+]+;base64,/, '');
    if (!base64Data || base64Data.length > 15 * 1024 * 1024) {
      return sendJson(res, 413, {
        success: false,
        error: 'ขนาดรูปภาพใหญ่เกินกำหนด กรุณาถ่ายรูปใหม่',
      });
    }

    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      return sendJson(res, 503, {
        success: false,
        error:
          'ยังไม่ได้ตั้งค่า GEMINI_API_KEY บนเซิร์ฟเวอร์ — หากใช้ Vercel กรุณาเพิ่มตัวแปร GEMINI_API_KEY ใน Project Settings > Environment Variables แล้วกด Redeploy',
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

    const typeHint =
      mileageType === 'end'
        ? 'ไมล์กลับ (ไมล์สิ้นสุดการเดินทาง)'
        : 'ไมล์ไป (ไมล์เริ่มต้นการเดินทาง)';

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

    const candidateModels = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'];
    let response: any = null;
    let lastError: any = null;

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
              { text: prompt },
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
                  description: 'Digits string of the detected odometer number without formatting.',
                },
                confidence: {
                  type: Type.STRING,
                  description: 'high, medium, low, or none',
                },
                rawText: {
                  type: Type.STRING,
                  description: 'The raw text or digits detected on the odometer.',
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
        if (response && response.text) break;
      } catch (modelErr: any) {
        lastError = modelErr;
      }
    }

    if (!response || !response.text) {
      throw lastError || new Error('ไม่สามารถเชื่อมต่อโมเดล AI ได้');
    }

    const responseText = response.text.trim() || '{}';
    let parsedData: any = {};
    try {
      parsedData = JSON.parse(responseText);
    } catch {
      const numMatch = responseText.match(/"mileage"\s*:\s*([0-9.]+)/);
      const strMatch = responseText.match(/"mileageStr"\s*:\s*"([0-9.]+)"/);
      parsedData = {
        mileage: numMatch ? parseFloat(numMatch[1]) : 0,
        mileageStr: strMatch ? strMatch[1] : numMatch ? numMatch[1] : '',
        confidence: 'medium',
        rawText: responseText.slice(0, 100),
        note: 'อ่านตัวเลขสำเร็จ',
      };
    }

    let mileageNum: number | undefined;
    let mileageStr = '';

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

    if (!mileageNum || mileageNum <= 0) {
      const combinedText = `${parsedData.rawText || ''} ${parsedData.note || ''} ${responseText}`;
      const odoMatch = combinedText.match(/(?:ODO|ODOMETER|TOTAL|ไมล์|ระยะทาง)\s*[:=]?\s*([0-9,.]+)/i);
      if (odoMatch?.[1]) {
        const num = parseFloat(odoMatch[1].replace(/,/g, ''));
        if (!isNaN(num) && num > 0) {
          mileageNum = num;
          mileageStr = String(num);
        }
      }
      if (!mileageNum || mileageNum <= 0) {
        const anyDigits = combinedText.match(/\b\d{3,7}(?:\.\d+)?\b/g);
        if (anyDigits && anyDigits.length > 0) {
          const filtered = anyDigits.filter((d) => !['2024', '2025', '2026', '2027'].includes(d));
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
      return sendJson(res, 200, {
        success: false,
        error:
          'ไม่สามารถระบุตัวเลขไมล์จากภาพนี้ได้ชัดเจน กรุณาถ่ายภาพหน้าปัดให้ชัดขึ้น หรือระบุตัวเลขด้วยตนเอง',
        rawText: parsedData.rawText || '',
        note: parsedData.note || '',
      });
    }

    return sendJson(res, 200, {
      success: true,
      mileage: mileageNum,
      mileageStr: mileageStr || String(mileageNum),
      confidence: parsedData.confidence || 'medium',
      rawText: parsedData.rawText || '',
      note: parsedData.note || `ตรวจพบเลขไมล์ ${mileageNum.toLocaleString()} กม.`,
    });
  } catch (err: any) {
    console.error('Vercel odometer OCR error:', err);
    return sendJson(res, 500, {
      success: false,
      error: 'เกิดข้อผิดพลาดในการประมวลผลรูปภาพด้วย AI กรุณาลองใหม่อีกครั้ง',
    });
  }
}
