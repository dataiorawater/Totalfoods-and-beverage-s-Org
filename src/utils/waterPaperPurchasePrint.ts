import type { WaterPaperPurchaseRecord } from '../types';

const FONT_LINK_TAG =
  '<link href="https://fonts.googleapis.com/css2?family=Prompt:wght@500;600;700&family=Sarabun:wght@400;500;600;700&display=swap" rel="stylesheet">';

function escapeHtml(val: unknown): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtMoney(n: number): string {
  return (Number(n) || 0).toLocaleString('th-TH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function fmtInt(n: number): string {
  return (Number(n) || 0).toLocaleString('th-TH');
}

export function formatThaiShortDateBE(isoDate: string): string {
  const m = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return isoDate || '-';
  const yearBE = Number(m[1]) + 543;
  return `${m[3]}/${m[2]}/${yearBE}`;
}

export function formatThaiFullDateBE(isoDate: string): string {
  const m = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return isoDate || '-';
  const yearBE = Number(m[1]) + 543;
  const monthIdx = Number(m[2]) - 1;
  const day = Number(m[3]);
  const months = [
    'มกราคม',
    'กุมภาพันธ์',
    'มีนาคม',
    'เมษายน',
    'พฤษภาคม',
    'มิถุนายน',
    'กรกฎาคม',
    'สิงหาคม',
    'กันยายน',
    'ตุลาคม',
    'พฤศจิกายน',
    'ธันวาคม',
  ];
  return `${day} ${months[monthIdx] || ''} ${yearBE}`;
}

export function thaiBahtText(num: number): string {
  const val = Math.round((Number(num) || 0) * 100) / 100;
  if (val === 0) return 'ศูนย์บาทถ้วน';
  const negative = val < 0;
  const absVal = Math.abs(val);
  const [intStr, decStr] = absVal.toFixed(2).split('.');

  const digits = ['ศูนย์', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า'];
  const units = ['', 'สิบ', 'ร้อย', 'พัน', 'หมื่น', 'แสน', 'ล้าน'];

  const readChunk = (chunk: string): string => {
    let out = '';
    const len = chunk.length;
    for (let i = 0; i < len; i++) {
      const d = Number(chunk[i]);
      if (d === 0) continue;
      const pos = len - i - 1;
      if (pos === 1 && d === 1) {
        out += 'สิบ';
      } else if (pos === 1 && d === 2) {
        out += 'ยี่สิบ';
      } else if (pos === 0 && d === 1 && len > 1 && Number(chunk.slice(0, len - 1)) > 0) {
        out += 'เอ็ด';
      } else {
        out += digits[d] + units[pos];
      }
    }
    return out;
  };

  const readInteger = (str: string): string => {
    const clean = str.replace(/^0+/, '');
    if (!clean) return '';
    if (clean.length <= 6) return readChunk(clean);
    const left = clean.slice(0, clean.length - 6);
    const right = clean.slice(clean.length - 6);
    return `${readInteger(left)}ล้าน${readChunk(right)}`;
  };

  const bahtPart = readInteger(intStr);
  const satangNum = Number(decStr);
  let result = '';
  if (bahtPart) result += `${bahtPart}บาท`;
  if (satangNum > 0) {
    result += `${readChunk(String(satangNum))}สตางค์`;
  } else {
    result += 'ถ้วน';
  }
  return negative ? `ลบ${result}` : result;
}

function buildTotalEmblemSvgMarkup(sizePx: number): string {
  return `<svg width="${sizePx}" height="${sizePx}" viewBox="14 14 228 228" fill="none" xmlns="http://www.w3.org/2000/svg" style="display:block;flex-shrink:0;width:${sizePx}px;height:${sizePx}px;">
    <defs>
      <clipPath id="totalPaperPurchaseClip">
        <circle cx="128" cy="128" r="95" />
      </clipPath>
    </defs>
    <circle cx="128" cy="128" r="102" fill="#ffffff" stroke="#1D5297" stroke-width="17" />
    <g clip-path="url(#totalPaperPurchaseClip)">
      <rect x="0" y="0" width="256" height="256" fill="#ffffff" />
      <circle cx="104" cy="85" r="14" fill="#5A88B7" />
      <path d="M 110 100 C 136 68, 174 76, 193 103 C 208 123, 204 156, 189 176 C 174 196, 136 198, 113 186 C 90 175, 94 122, 110 100 Z" fill="#1B75BC" />
      <path d="M 48 110 C 63 99, 86 103, 105 122 C 132 149, 170 145, 185 176 C 166 206, 120 218, 86 210 C 55 202, 40 167, 44 133 C 46 122, 47 114, 48 110 Z" fill="#12376A" />
      <path d="M 105 122 C 124 110, 151 114, 166 133 C 180 151, 185 176, 166 195 C 147 210, 116 206, 105 191 C 86 166, 91 136, 105 122 Z" fill="#174E93" opacity="0.85" />
    </g>
  </svg>`;
}

async function printHtmlViaHiddenIframe(html: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.getElementById('water-paper-purchase-print-iframe');
    if (existing) existing.remove();

    const iframe = document.createElement('iframe');
    iframe.id = 'water-paper-purchase-print-iframe';
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.style.visibility = 'hidden';
    document.body.appendChild(iframe);

    const cleanup = () => {
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
    };

    const doc = iframe.contentDocument || iframe.contentWindow?.document;
    const win = iframe.contentWindow;
    if (!doc || !win) {
      cleanup();
      reject(new Error('ไม่สามารถเปิดหน้าต่างสำหรับสั่งพิมพ์ได้'));
      return;
    }

    doc.open();
    doc.write(html);
    doc.close();

    const triggerPrint = () => {
      try {
        const handleAfterPrint = () => {
          win.removeEventListener('afterprint', handleAfterPrint);
          window.setTimeout(cleanup, 300);
        };
        win.addEventListener('afterprint', handleAfterPrint);
        window.setTimeout(cleanup, 60000);

        win.focus();
        win.print();
        resolve();
      } catch (err) {
        cleanup();
        try {
          window.print();
          resolve();
        } catch {
          reject(err);
        }
      }
    };

    const fontWait = doc.fonts?.ready
      ? Promise.race([
          doc.fonts.ready,
          new Promise<void>((r) => window.setTimeout(r, 1500)),
        ])
      : Promise.resolve();

    void fontWait.then(() => {
      window.setTimeout(triggerPrint, 180);
    });
  });
}

export async function printWaterPaperPurchaseReport(params: {
  records: WaterPaperPurchaseRecord[];
  periodLabel: string;
  sellerFilterLabel?: string;
  printedBy?: string;
}): Promise<void> {
  const { records, periodLabel, sellerFilterLabel, printedBy = '-' } = params;

  const totalSheets = records.reduce((sum, r) => sum + (Number(r.sheetCount) || 0), 0);
  const totalPayable =
    Math.round(records.reduce((sum, r) => sum + (Number(r.totalAmount) || 0), 0) * 100) / 100;
  const printedAt = new Date().toLocaleString('th-TH');

  const bodyRowsHtml =
    records.length > 0
      ? records
          .map((item, idx) => {
            const sellerText =
              item.plateNumber && !item.sellerName.includes(item.plateNumber)
                ? `${item.sellerName} (${item.plateNumber})`
                : item.sellerName;
            return `
            <tr>
              <td class="c num">${idx + 1}</td>
              <td class="c num">${escapeHtml(formatThaiShortDateBE(item.purchaseDate))}</td>
              <td class="l bold">${escapeHtml(sellerText || '-')}</td>
              <td class="l">${escapeHtml(item.bankName || '-')}</td>
              <td class="l mono num">${escapeHtml(item.bankAccountNumber || '-')}</td>
              <td class="r num">${fmtInt(item.sheetCount)}</td>
              <td class="r num">${fmtMoney(item.pricePerSheet)}</td>
              <td class="r num bold amount">${fmtMoney(item.totalAmount)}</td>
            </tr>`;
          })
          .join('')
      : `<tr><td colspan="8" class="c muted" style="padding:18px;">ไม่มีรายการรับซื้อกระดาษรองน้ำในช่วงข้อมูลที่เลือก</td></tr>`;

  const html = `<!doctype html>
<html lang="th">
<head>
  <meta charset="utf-8" />
  <title>ใบสรุปการรับซื้อกระดาษรองน้ำ</title>
  ${FONT_LINK_TAG}
  <style>
    @page {
      size: A4 landscape;
      margin: 10mm;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    body {
      font-family: 'Sarabun', 'Prompt', 'Noto Sans Thai', -apple-system, BlinkMacSystemFont, sans-serif;
      color: #0f172a;
      font-size: 11.5px;
      line-height: 1.4;
      margin: 0;
      background: #ffffff;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
    }
    thead {
      display: table-header-group;
    }
    tfoot {
      display: table-row-group;
    }
    tr {
      page-break-inside: avoid;
      break-inside: avoid;
    }
    th.doc-header-cell {
      border: none !important;
      background: transparent !important;
      padding: 0 0 10px 0 !important;
      text-align: left;
      font-weight: 400;
    }
    .header-box {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid #0f172a;
      padding-bottom: 8px;
      gap: 16px;
    }
    .brand-wrap {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .doc-title {
      font-family: 'Prompt', 'Sarabun', sans-serif;
      font-size: 16px;
      font-weight: 700;
      color: #0f172a;
      margin: 0 0 2px 0;
      line-height: 1.25;
    }
    .doc-sub {
      font-size: 10.5px;
      color: #475569;
      margin: 1px 0 0 0;
    }
    .meta-right {
      text-align: right;
      font-size: 10.5px;
      color: #334155;
      line-height: 1.45;
      flex-shrink: 0;
    }
    .meta-badge {
      font-family: 'Prompt', 'Sarabun', sans-serif;
      font-size: 11.5px;
      font-weight: 700;
      color: #1d4ed8;
    }
    th, td {
      border: 1px solid #94a3b8;
      padding: 6px 8px;
      vertical-align: middle;
      word-wrap: break-word;
      overflow-wrap: break-word;
    }
    thead tr.col-head th {
      background: #f1f5f9;
      color: #0f172a;
      font-family: 'Prompt', 'Sarabun', sans-serif;
      font-weight: 700;
      font-size: 11px;
      padding: 7px 8px;
    }
    tbody tr:nth-child(even) {
      background: #f8fafc;
    }
    tfoot td {
      background: #e2e8f0;
      font-weight: 700;
      font-size: 11.5px;
      color: #0f172a;
      padding: 7px 8px;
    }
    .c { text-align: center; }
    .l { text-align: left; }
    .r { text-align: right; }
    .num { font-variant-numeric: tabular-nums; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 11px; }
    .bold { font-weight: 700; }
    .muted { color: #64748b; }
    .amount { color: #047857; }
    .baht-text-bar {
      margin-top: 8px;
      padding: 6px 10px;
      border: 1px solid #cbd5e1;
      background: #f8fafc;
      border-radius: 4px;
      font-size: 11px;
      color: #334155;
      display: flex;
      justify-content: space-between;
      align-items: center;
      page-break-inside: avoid;
    }
    .baht-text-bar strong {
      color: #0f172a;
    }
    .signatures {
      margin-top: 22px;
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 32px;
      text-align: center;
      font-size: 10.5px;
      color: #334155;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .sig-line {
      border-bottom: 1px solid #475569;
      height: 28px;
      margin: 0 18px 5px 18px;
    }
    .sig-role {
      font-weight: 700;
      color: #0f172a;
    }
    .sig-date {
      font-size: 9.5px;
      color: #64748b;
      margin-top: 2px;
    }
  </style>
</head>
<body>
  <table>
    <colgroup>
      <col style="width: 6%;" />
      <col style="width: 11%;" />
      <col style="width: 24%;" />
      <col style="width: 15%;" />
      <col style="width: 15%;" />
      <col style="width: 9%;" />
      <col style="width: 9%;" />
      <col style="width: 11%;" />
    </colgroup>
    <thead>
      <tr>
        <th colspan="8" class="doc-header-cell">
          <div class="header-box">
            <div class="brand-wrap">
              ${buildTotalEmblemSvgMarkup(36)}
              <div>
                <h1 class="doc-title">ใบสรุปรายการรับซื้อกระดาษรองน้ำ</h1>
                <p class="doc-sub">บริษัท โทเทิล ฟู้ดส์ แอนด์ เบฟเวอเรจ จำกัด · ฝ่ายสโตร์ / คลังสินค้า</p>
                <p class="doc-sub">
                  ช่วงข้อมูล: <strong>${escapeHtml(periodLabel)}</strong>${
                    sellerFilterLabel ? ` · ผู้ขาย: <strong>${escapeHtml(sellerFilterLabel)}</strong>` : ''
                  } · จำนวน ${fmtInt(records.length)} รายการ
                </p>
              </div>
            </div>
            <div class="meta-right">
              <div class="meta-badge">เอกสารเบิกจ่ายค่ารับซื้อกระดาษรองน้ำ</div>
              <div>ผู้จัดทำ: ${escapeHtml(printedBy)}</div>
              <div>พิมพ์เมื่อ: ${escapeHtml(printedAt)}</div>
            </div>
          </div>
        </th>
      </tr>
      <tr class="col-head">
        <th class="c">ลำดับ</th>
        <th class="c">วันที่</th>
        <th class="l">ชื่อผู้ขายกระดาษ</th>
        <th class="l">บัญชีธนาคาร</th>
        <th class="l">เลขที่บัญชี</th>
        <th class="r">จำนวนแผ่น</th>
        <th class="r">ราคา / แผ่น</th>
        <th class="r">ยอดที่ต้องจ่าย</th>
      </tr>
    </thead>
    <tbody>
      ${bodyRowsHtml}
    </tbody>
    <tfoot>
      <tr>
        <td colspan="5" class="r">รวมทั้งสิ้น (${fmtInt(records.length)} รายการ)</td>
        <td class="r num">${fmtInt(totalSheets)}</td>
        <td class="r">-</td>
        <td class="r num amount">${fmtMoney(totalPayable)}</td>
      </tr>
    </tfoot>
  </table>

  <div class="baht-text-bar">
    <span>ยอดที่ต้องจ่ายรวม (ตัวอักษร): <strong>(${escapeHtml(thaiBahtText(totalPayable))})</strong></span>
    <span class="num">รวมจำนวนแผ่น: <strong>${fmtInt(totalSheets)} แผ่น</strong> · รวมเป็นเงิน: <strong class="amount">฿${fmtMoney(totalPayable)}</strong></span>
  </div>

  <div class="signatures">
    <div>
      <div class="sig-line"></div>
      <div class="sig-role">ผู้จัดทำ / เจ้าหน้าที่สโตร์</div>
      <div class="sig-date">(${escapeHtml(printedBy)}) · วันที่ ....../....../......</div>
    </div>
    <div>
      <div class="sig-line"></div>
      <div class="sig-role">ผู้ตรวจสอบ / ฝ่ายบัญชี</div>
      <div class="sig-date">วันที่ ....../....../......</div>
    </div>
    <div>
      <div class="sig-line"></div>
      <div class="sig-role">ผู้อนุมัติจ่ายเงิน</div>
      <div class="sig-date">วันที่ ....../....../......</div>
    </div>
  </div>
</body>
</html>`;

  await printHtmlViaHiddenIframe(html);
}
