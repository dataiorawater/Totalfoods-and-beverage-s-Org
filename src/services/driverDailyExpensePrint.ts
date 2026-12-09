import { DriverDailyDeliveryRow, DriverDailyExpenseLogRecord } from '../types';

const FONT_LINK_TAG =
  '<link href="https://fonts.googleapis.com/css2?family=Sarabun:wght@400;500;600;700;800&display=swap" rel="stylesheet">';

function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function parseDatePartsThai(isoDate?: string): { day: string; month: string; yearBeShort: string; yearBeFull: string } {
  const clean = String(isoDate || '').trim();
  const m = clean.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) {
    return { day: '', month: '', yearBeShort: '', yearBeFull: '' };
  }
  const yearCe = Number(m[1]);
  const month = String(Number(m[2]));
  const day = String(Number(m[3]));
  const yearBe = yearCe < 2400 ? yearCe + 543 : yearCe;
  return {
    day,
    month,
    yearBeShort: String(yearBe).slice(-2),
    yearBeFull: String(yearBe),
  };
}

function formatNumberOrBlank(value?: number | string | null): string {
  if (value === null || value === undefined || value === '') return '';
  const num = Number(value);
  if (!Number.isFinite(num) || num === 0) return '';
  return num.toLocaleString('th-TH', { maximumFractionDigits: 2 });
}

function formatPackOrBlank(value?: number | null): string {
  if (value === null || value === undefined) return '';
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return '';
  return Math.round(num).toLocaleString('th-TH');
}

// Inline print-ready TOTAL Foods & Beverage monochrome emblem matching the official paper form
const TOTAL_PRINT_LOGO_SVG = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 205" width="76" height="72" aria-label="TOTAL Foods & Beverage">
  <defs>
    <clipPath id="totalPrintClip">
      <circle cx="110" cy="68" r="46" />
    </clipPath>
  </defs>
  <circle cx="110" cy="68" r="52" fill="#ffffff" stroke="#1f2937" stroke-width="7.5" />
  <g clip-path="url(#totalPrintClip)">
    <rect x="55" y="15" width="110" height="110" fill="#ffffff" />
    <circle cx="98" cy="46" r="7.5" fill="#4b5563" />
    <path d="M 102 54 C 115 38, 134 42, 144 55 C 152 65, 150 82, 142 92 C 134 102, 115 103, 103 97 C 92 91, 94 64, 102 54 Z" fill="#374151" />
    <path d="M 70 59 C 78 53, 90 55, 99 65 C 113 78, 132 76, 140 91 C 130 107, 107 112, 90 108 C 74 104, 67 87, 69 70 C 70 65, 70 61, 70 59 Z" fill="#111827" />
  </g>
  <text x="110" y="160" text-anchor="middle" font-family="'Sarabun', Arial, sans-serif" font-size="40" font-weight="800" letter-spacing="1.5" fill="#1f2937">TOTAL</text>
  <text x="110" y="182" text-anchor="middle" font-family="'Sarabun', Arial, sans-serif" font-size="13.5" font-weight="700" letter-spacing="1.2" fill="#374151">Foods &amp; Beverage</text>
</svg>
`;

export function buildDriverDailyExpensePrintHtml(record: DriverDailyExpenseLogRecord): string {
  const dateParts = parseDatePartsThai(record.logDate);
  const driverAndHelper = [record.driverName?.trim(), record.helperName?.trim()]
    .filter(Boolean)
    .join(' / ');

  // Normalize exactly 7 fixed rows matching the paper form
  const normalizedRows: Array<DriverDailyDeliveryRow | null> = Array.from({ length: 7 }, (_, idx) => {
    const found = record.deliveryRows?.[idx];
    if (!found) return null;
    const hasContent = Boolean(
      found.startMileage?.trim() ||
        found.endMileage?.trim() ||
        found.docNo?.trim() ||
        found.customerRoute?.trim() ||
        Number(found.qty350ml || 0) > 0 ||
        Number(found.qty600ml || 0) > 0 ||
        Number(found.qty1500ml || 0) > 0
    );
    return hasContent ? found : null;
  });

  const deliveryRowsHtml = normalizedRows
    .map((row, idx) => {
      const seqCell = row ? String(idx + 1) : '';
      const signatureCell =
        idx === 0
          ? `<td class="sig-cell" rowspan="7">&nbsp;</td>`
          : '';
      return `
        <tr class="data-row">
          <td class="center">${escapeHtml(seqCell)}</td>
          <td class="center num">${escapeHtml(row?.startMileage || '')}</td>
          <td class="center num">${escapeHtml(row?.endMileage || '')}</td>
          <td class="center">${escapeHtml(row?.docNo || '')}</td>
          <td class="left" colspan="2">${escapeHtml(row?.customerRoute || '')}</td>
          <td class="center num">${escapeHtml(formatPackOrBlank(row?.qty350ml))}</td>
          <td class="center num">${escapeHtml(formatPackOrBlank(row?.qty600ml))}</td>
          <td class="center num">${escapeHtml(formatPackOrBlank(row?.qty1500ml))}</td>
          ${signatureCell}
        </tr>
      `;
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="th">
<head>
  <meta charset="UTF-8" />
  <title>ใบตรวจสอบการรับ-ส่งสินค้าประจำวัน - ${escapeHtml(record.vehiclePlate || record.driverName || record.logDate)}</title>
  ${FONT_LINK_TAG}
  <style>
    @page {
      size: A4 portrait;
      margin: 0;
    }

    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }

    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #111827;
      font-family: 'Sarabun', 'Tahoma', sans-serif;
      font-size: 11.5px;
      line-height: 1.25;
    }

    /* Exact A4 Portrait Sheet (210mm x 297mm) — Slip fits strictly in the top half (0..148.5mm) */
    .a4-page {
      width: 210mm;
      height: 297mm;
      margin: 0 auto;
      background: #ffffff;
      padding: 6mm 8mm 0 8mm;
      position: relative;
      overflow: hidden;
    }

    .slip-sheet {
      width: 194mm;
      height: 136.5mm;
      display: flex;
      flex-direction: column;
      justify-content: flex-start;
    }

    /* Screen-only subtle midpoint guide showing exact half of A4 (148.5mm); hidden when printing */
    .a4-half-guide {
      display: none;
    }

    /* Official Company Header (~24.5mm height) */
    .company-header {
      display: flex;
      align-items: center;
      gap: 10px;
      height: 24.5mm;
      margin-bottom: 2mm;
      padding: 0 2px;
      flex-shrink: 0;
    }

    .logo-box {
      width: 78px;
      flex-shrink: 0;
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .company-info {
      flex: 1;
      min-width: 0;
    }

    .company-en {
      font-size: 15px;
      font-weight: 800;
      letter-spacing: 0.4px;
      color: #111827;
      line-height: 1.15;
    }

    .company-th {
      font-size: 13.5px;
      font-weight: 700;
      color: #111827;
      line-height: 1.2;
      margin-bottom: 3px;
    }

    .company-meta-grid {
      display: flex;
      justify-content: space-between;
      gap: 12px;
      font-size: 8.8px;
      line-height: 1.3;
      color: #1f2937;
    }

    .addr-block {
      flex: 1.25;
    }

    .contact-block {
      flex: 0.95;
    }

    .contact-row {
      display: flex;
      align-items: baseline;
      gap: 4px;
    }

    .contact-badge {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 12px;
      height: 12px;
      border-radius: 50%;
      background: #1f2937;
      color: #ffffff;
      font-size: 7.5px;
      font-weight: 700;
      flex-shrink: 0;
    }

    /* Single Unified 10-Column Table: guarantees 100% continuous straight vertical & horizontal lines with zero breaks */
    table.unified-form-table {
      width: 100%;
      height: 110mm;
      border-collapse: collapse;
      table-layout: fixed;
      border: 1.5px solid #111827;
      background: #ffffff;
    }

    table.unified-form-table th,
    table.unified-form-table td {
      border: 1px solid #111827;
      padding: 1.5px 4px;
      vertical-align: middle;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    /* Row 0: Form Title & Vehicle/Driver/Date Strip */
    table.unified-form-table tr.meta-row td {
      height: 9mm;
      padding: 0 8px 3px 8px;
      vertical-align: bottom;
    }

    .form-meta-bar {
      display: flex;
      align-items: flex-end;
      justify-content: space-between;
      gap: 6px;
      width: 100%;
      font-size: 11.5px;
      font-weight: 700;
      white-space: nowrap;
    }

    .form-title-text {
      font-size: 12px;
      font-weight: 800;
      flex-shrink: 0;
    }

    .meta-field {
      display: inline-flex;
      align-items: baseline;
      gap: 4px;
      min-width: 0;
    }

    .meta-line {
      display: inline-block;
      border-bottom: 1px dotted #111827;
      padding: 0 4px 1px 4px;
      font-weight: 700;
      color: #0f172a;
      text-align: center;
      line-height: 1.1;
    }

    .meta-line.plate {
      min-width: 72px;
    }

    .meta-line.driver {
      min-width: 138px;
      max-width: 190px;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .meta-line.date-seg {
      min-width: 18px;
      padding: 0 2px 1px 2px;
    }

    .meta-line.date-year {
      min-width: 24px;
      padding: 0 2px 1px 2px;
    }

    /* Row 1: Column Headers */
    table.unified-form-table tr.header-row th {
      height: 8mm;
      font-size: 11px;
      font-weight: 800;
      text-align: center;
      background: #ffffff;
      white-space: nowrap;
      padding: 1px 2px;
    }

    table.unified-form-table tr.header-row th.pack-hdr {
      font-size: 9.2px;
      letter-spacing: -0.2px;
    }

    /* Rows 2..8: 7 Delivery Rows (7 x 9.85mm = ~69mm) */
    table.unified-form-table tr.data-row td {
      height: 9.85mm;
      font-size: 11.2px;
      font-weight: 600;
    }

    .center { text-align: center; }
    .left { text-align: left; }
    .num { font-variant-numeric: tabular-nums; }

    table.unified-form-table td.sig-cell {
      vertical-align: bottom;
      text-align: center;
      padding: 4px;
    }

    /* Rows 9..10: Transport Expense Section (8.5mm header + 15.5mm values = 24mm) */
    table.unified-form-table th.exp-title-cell {
      font-size: 10.5px;
      font-weight: 800;
      text-align: center;
      line-height: 1.25;
      padding: 2px 3px;
      white-space: normal;
    }

    table.unified-form-table tr.exp-header-row th.exp-hdr {
      height: 8.5mm;
      font-size: 10.6px;
      font-weight: 800;
      text-align: center;
      white-space: nowrap;
      padding: 1px 2px;
    }

    table.unified-form-table tr.exp-value-row td.exp-val {
      height: 15.5mm;
      font-size: 12px;
      font-weight: 700;
      text-align: center;
      font-variant-numeric: tabular-nums;
    }

    @media screen {
      body {
        background: #e2e8f0;
        padding: 14px;
      }
      .a4-page {
        box-shadow: 0 6px 24px rgba(15, 23, 42, 0.14);
      }
      .a4-half-guide {
        display: flex;
        align-items: center;
        justify-content: center;
        position: absolute;
        left: 0;
        right: 0;
        top: 148.5mm;
        border-top: 1px dashed #94a3b8;
        color: #64748b;
        font-size: 10px;
        padding-top: 3px;
        pointer-events: none;
      }
    }

    @media print {
      .a4-page {
        height: 148mm;
        page-break-after: avoid;
      }
      .a4-half-guide {
        display: none !important;
      }
    }
  </style>
</head>
<body>
  <div class="a4-page">
    <div class="slip-sheet">
      <!-- Company Header -->
      <div class="company-header">
        <div class="logo-box">${TOTAL_PRINT_LOGO_SVG}</div>
        <div class="company-info">
          <div class="company-en">TOTAL FOODS &amp; BEVERAGE CO., LTD.</div>
          <div class="company-th">บริษัท โทเทิล ฟู้ดส์ แอนด์ เบฟเวอเรจ จำกัด</div>
          <div class="company-meta-grid">
            <div class="addr-block">
              <div>1129/1 Moo 3 Soi Tanpuying, Teparak Road,</div>
              <div>Ampur Muang, Samutprakarn 10270, (Thailand)</div>
              <div>1129/1 หมู่ 3 ซอย ท่านผู้หญิง ถนน เทพารักษ์ อำเภอ เมือง</div>
              <div>สมุทรปราการ 10270 (ประเทศไทย)</div>
            </div>
            <div class="contact-block">
              <div class="contact-row">
                <span class="contact-badge">T</span>
                <span>(662)-059-7599</span>
              </div>
              <div class="contact-row" style="margin-top:2px;">
                <span class="contact-badge">F</span>
                <span>(662)-013-1480, (662)-116-7174, (662)-116-7175</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Unified 10-Column Table (exact column alignment between delivery rows and expense rows) -->
      <table class="unified-form-table">
        <colgroup>
          <col style="width: 11%;" />
          <col style="width: 9.5%;" />
          <col style="width: 9.5%;" />
          <col style="width: 10%;" />
          <col style="width: 10.5%;" />
          <col style="width: 10.5%;" />
          <col style="width: 9%;" />
          <col style="width: 9%;" />
          <col style="width: 9%;" />
          <col style="width: 12%;" />
        </colgroup>
        <tbody>
          <!-- Title & Metadata Row -->
          <tr class="meta-row">
            <td colspan="10">
              <div class="form-meta-bar">
                <span class="form-title-text">ใบตรวจสอบการรับ-ส่งสินค้าประจำวัน</span>
                <span class="meta-field">
                  <span>ทะเบียนรถ</span>
                  <span class="meta-line plate">${escapeHtml(record.vehiclePlate || '')}</span>
                </span>
                <span class="meta-field">
                  <span>พนักงานขับรถ/เด็กติดรถ</span>
                  <span class="meta-line driver">${escapeHtml(driverAndHelper)}</span>
                </span>
                <span class="meta-field">
                  <span>วันที่</span>
                  <span class="meta-line date-seg">${escapeHtml(dateParts.day)}</span>
                  <span>/</span>
                  <span class="meta-line date-seg">${escapeHtml(dateParts.month)}</span>
                  <span>/</span>
                  <span class="meta-line date-year">${escapeHtml(dateParts.yearBeShort)}</span>
                </span>
              </div>
            </td>
          </tr>

          <!-- Delivery Table Headers -->
          <tr class="header-row">
            <th>ลำดับ</th>
            <th>เลขไมล์ไป</th>
            <th>เลขไมล์กลับ</th>
            <th>เลขที่เอกสาร</th>
            <th colspan="2">ชื่อลูกค้า</th>
            <th class="pack-hdr">IORA350 ML</th>
            <th class="pack-hdr">IORA600 ML</th>
            <th class="pack-hdr">IORA1500 ML</th>
            <th>พนักงานจัดส่ง</th>
          </tr>

          <!-- 7 Delivery Data Rows -->
          ${deliveryRowsHtml}

          <!-- Bottom 8-Column Transport Expenses Section (aligned straight with upper grid lines) -->
          <tr class="exp-header-row">
            <th class="exp-title-cell" rowspan="2">คิดค่าใช้จ่าย<br/>ขนส่ง</th>
            <th class="exp-hdr">เบิกเงินไป</th>
            <th class="exp-hdr">เติมน้ำมัน</th>
            <th class="exp-hdr">เลขไมล์เติม</th>
            <th class="exp-hdr">ค่าทางด่วน</th>
            <th class="exp-hdr">ค่าที่จอดรถ</th>
            <th class="exp-hdr">เบี้ยเลี้ยง</th>
            <th class="exp-hdr">เบิกเพิ่ม</th>
            <th class="exp-hdr" colspan="2">อื่นๆ</th>
          </tr>
          <tr class="exp-value-row">
            <td class="exp-val">${escapeHtml(formatNumberOrBlank(record.cashAdvance))}</td>
            <td class="exp-val">${escapeHtml(formatNumberOrBlank(record.fuelCost))}</td>
            <td class="exp-val">${escapeHtml(record.fuelMileage || '')}</td>
            <td class="exp-val">${escapeHtml(formatNumberOrBlank(record.tollFee))}</td>
            <td class="exp-val">${escapeHtml(formatNumberOrBlank(record.parkingFee))}</td>
            <td class="exp-val">${escapeHtml(formatNumberOrBlank(record.allowanceFee))}</td>
            <td class="exp-val">${escapeHtml(formatNumberOrBlank(record.extraAdvance))}</td>
            <td class="exp-val" colspan="2">${escapeHtml(formatNumberOrBlank(record.otherExpense))}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <div class="a4-half-guide">เส้นแบ่งกึ่งกลางกระดาษ A4 (148.5 มม. · ไม่แสดงขณะพิมพ์)</div>
  </div>
</body>
</html>`;
}

export function printDriverDailyExpenseForm(record: DriverDailyExpenseLogRecord): Promise<void> {
  return new Promise((resolve, reject) => {
    if (typeof document === 'undefined') {
      reject(new Error('ไม่รองรับการสั่งพิมพ์ในสภาพแวดล้อมนี้'));
      return;
    }

    const existing = document.getElementById('iora-driver-expense-print-iframe');
    if (existing && existing.parentNode) {
      existing.parentNode.removeChild(existing);
    }

    const iframe = document.createElement('iframe');
    iframe.id = 'iora-driver-expense-print-iframe';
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

    const fullHtml = buildDriverDailyExpensePrintHtml(record);
    doc.open();
    doc.write(fullHtml);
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
        reject(err);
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
