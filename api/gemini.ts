// Unified self-contained Vercel Serverless Function & Express handler for Gemini OCR:
//   - POST /api/gemini?action=read-odometer
//   - POST /api/gemini?action=read-maintenance-quote
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

interface ApiRequest {
  method?: string;
  query?: Record<string, unknown>;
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

function resolveAction(req: ApiRequest, body: Record<string, any>): string {
  const rawQuery = req.query?.action;
  const queryAction = Array.isArray(rawQuery)
    ? String(rawQuery[0] ?? '').trim()
    : typeof rawQuery === 'string'
      ? rawQuery.trim()
      : '';
  const bodyAction = typeof body.action === 'string' ? body.action.trim() : '';
  return (queryAction || bodyAction).toLowerCase();
}

async function handleReadOdometer(body: Record<string, any>, res: ApiResponse) {
  try {
    const { image, mileageType } = body;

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
    console.error('Gemini odometer OCR error:', err);
    return sendJson(res, 500, {
      success: false,
      error: 'เกิดข้อผิดพลาดในการประมวลผลรูปภาพด้วย AI กรุณาลองใหม่อีกครั้ง',
    });
  }
}

async function handleReadMaintenanceQuote(body: Record<string, any>, res: ApiResponse) {
  try {
    const { fileDataUrl, fileName, knownPlates } = body;

    if (!fileDataUrl || typeof fileDataUrl !== 'string') {
      return sendJson(res, 400, {
        success: false,
        error: 'กรุณาแนบไฟล์ใบเสนอซ่อมหรือใบเสร็จ (รูปภาพหรือ PDF)',
      });
    }

    const mimeMatch = fileDataUrl.match(/^data:([a-zA-Z0-9]+\/[a-zA-Z0-9-.+]+);base64,/);
    if (!mimeMatch) {
      return sendJson(res, 400, {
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
      return sendJson(res, 400, {
        success: false,
        error: `ไม่รองรับไฟล์ชนิด ${rawMimeType} กรุณาใช้รูปภาพ (JPG, PNG, WebP) หรือไฟล์ PDF`,
      });
    }
    const mimeType = rawMimeType === 'image/jpg' ? 'image/jpeg' : rawMimeType;

    const base64Data = fileDataUrl.slice(mimeMatch[0].length);
    if (!base64Data || base64Data.length > 28 * 1024 * 1024) {
      return sendJson(res, 413, {
        success: false,
        error: 'ขนาดไฟล์ใหญ่เกินไป กรุณาย่อขนาดไฟล์หรือถ่ายรูปใหม่',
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

    const plateHints = Array.isArray(knownPlates)
      ? knownPlates
          .map((p: unknown) => String(p || '').trim())
          .filter(Boolean)
          .slice(0, 80)
      : [];

    const safeFileName = typeof fileName === 'string' ? fileName.slice(0, 120) : '';

    const prompt = `คุณคือผู้เชี่ยวชาญด้านบัญชีซ่อมบำรุงยานพาหนะและระบบ OCR สำหรับเอกสารภาษาไทยและอังกฤษ
จงวิเคราะห์เอกสารที่แนบมา (${safeFileName || 'ใบเสนอซ่อม / ใบแจ้งหนี้ / ใบเสร็จ'}) และสกัดข้อมูลลง JSON ตาม schema อย่างแม่นยำ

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

    const roundDelaysMs = [0, 1500, 3000];
    const disabledModels = new Set<string>();

    let response: any = null;
    let lastErrorInfo: { code: number; status: string; message: string } = {
      code: 0,
      status: '',
      message: '',
    };

    for (let round = 0; round < roundDelaysMs.length; round++) {
      if (round > 0) {
        const jitter = Math.floor(Math.random() * 400);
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
          lastErrorInfo = parseGeminiError(modelErr);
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
        return sendJson(res, 403, {
          success: false,
          error:
            'GEMINI_API_KEY ไม่ถูกต้องหรือไม่มีสิทธิ์ใช้งาน กรุณาตรวจสอบค่าคีย์ใน Environment Variables บน Vercel',
        });
      }
      if (lastErrorInfo.code === 429 || combinedUpper.includes('RESOURCE_EXHAUSTED')) {
        return sendJson(res, 429, {
          success: false,
          retryable: true,
          error: 'โควต้าการใช้งาน AI เต็มชั่วคราว (429) กรุณารอสักครู่แล้วกด "ลองสแกนใหม่"',
        });
      }
      if (isTransientError(lastErrorInfo) || lastErrorInfo.code === 404) {
        return sendJson(res, 503, {
          success: false,
          retryable: true,
          error: 'ระบบ AI กำลังมีผู้ใช้งานหนาแน่นชั่วคราว กรุณารอสักครู่แล้วกด "ลองสแกนใหม่"',
        });
      }
      return sendJson(res, 500, {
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

    return sendJson(res, 200, {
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
      return sendJson(res, 429, {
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
      return sendJson(res, 503, {
        success: false,
        retryable: true,
        error: 'ระบบ AI กำลังมีผู้ใช้งานหนาแน่นชั่วคราว (503) กรุณารอสักครู่แล้วกด "ลองสแกนใหม่"',
      });
    }
    return sendJson(res, 500, {
      success: false,
      retryable: true,
      error:
        errMsg && !errMsg.trim().startsWith('{')
          ? errMsg
          : 'เกิดข้อผิดพลาดในการอ่านใบเสนอซ่อมด้วย AI กรุณาลองใหม่อีกครั้ง',
    });
  }
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, {
      success: false,
      error: 'Method Not Allowed (รองรับเฉพาะ POST)',
    });
  }

  const body = parseBody(req.body);
  const action = resolveAction(req, body);

  if (action === 'read-odometer') {
    return handleReadOdometer(body, res);
  }
  if (action === 'read-maintenance-quote') {
    return handleReadMaintenanceQuote(body, res);
  }

  return sendJson(res, 400, {
    success: false,
    error: 'Invalid Gemini action (expected read-odometer or read-maintenance-quote)',
  });
}
