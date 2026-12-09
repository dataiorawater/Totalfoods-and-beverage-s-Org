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
          ? `<td class="sig-cell" rowspan="7"><div class="sig-space"></div></td>`
          : '';
      return `
        <tr class="data-row">
          <td class="col-seq center">${escapeHtml(seqCell)}</td>
          <td class="col-mile center num">${escapeHtml(row?.startMileage || '')}</td>
          <td class="col-mile center num">${escapeHtml(row?.endMileage || '')}</td>
          <td class="col-doc center">${escapeHtml(row?.docNo || '')}</td>
          <td class="col-customer left">${escapeHtml(row?.customerRoute || '')}</td>
          <td class="col-pack center num">${escapeHtml(formatPackOrBlank(row?.qty350ml))}</td>
          <td class="col-pack center num">${escapeHtml(formatPackOrBlank(row?.qty600ml))}</td>
          <td class="col-pack center num">${escapeHtml(formatPackOrBlank(row?.qty1500ml))}</td>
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
      overflow: hidden;
    }

    /* Screen-only subtle midpoint guide showing exact half of A4 (148.5mm); hidden when printing */
    .a4-half-guide {
      display: none;
    }

    /* Official Company Header (~25mm height) */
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

    /* Outer Box matching original printed sheet (~110mm height) */
    .form-frame {
      border: 1.5px solid #111827;
      width: 100%;
      flex: 1;
      display: flex;
      flex-direction: column;
      min-height: 0;
    }

    /* Top Title & Vehicle/Driver/Date Strip */
    .form-meta-bar {
      display: flex;
      align-items: flex-end;
      justify-content: space-between;
      gap: 6px;
      height: 9mm;
      padding: 0 8px 4px 8px;
      border-bottom: 1.2px solid #111827;
      font-size: 11.5px;
      font-weight: 700;
      white-space: nowrap;
      flex-shrink: 0;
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

    /* Main Delivery Table (~76.5mm height: 7.5mm header + 7 rows x ~9.8mm) */
    table.delivery-table {
      width: 100%;
      flex: 1;
      border-collapse: collapse;
      table-layout: fixed;
    }

    table.delivery-table th,
    table.delivery-table td {
      border-right: 1px solid #111827;
      border-bottom: 1px solid #111827;
      padding: 1.5px 4px;
      vertical-align: middle;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    table.delivery-table th:last-child,
    table.delivery-table td:last-child {
      border-right: none;
    }

    table.delivery-table thead th {
      height: 7.5mm;
      font-size: 11px;
      font-weight: 800;
      text-align: center;
      background: #ffffff;
      white-space: nowrap;
      padding: 1px 2px;
    }

    table.delivery-table thead th.pack-hdr {
      font-size: 9.2px;
      letter-spacing: -0.2px;
    }

    table.delivery-table tbody tr.data-row td {
      height: 9.75mm;
      font-size: 11.2px;
      font-weight: 600;
    }

    .col-seq { width: 5.5%; }
    .col-mile { width: 10%; }
    .col-doc { width: 11%; }
    .col-customer { width: 25.5%; }
    .col-pack { width: 8.5%; }
    .col-sig { width: 12.5%; }

    .center { text-align: center; }
    .left { text-align: left; }
    .num { font-variant-numeric: tabular-nums; }

    .sig-cell {
      vertical-align: bottom !important;
      text-align: center;
      padding: 4px !important;
    }

    .sig-space {
      height: 100%;
    }

    /* Bottom Expense Table (~24mm height: 8.5mm header + 15.5mm value) */
    table.expense-table {
      width: 100%;
      height: 24mm;
      border-collapse: collapse;
      table-layout: fixed;
      flex-shrink: 0;
    }

    table.expense-table th,
    table.expense-table td {
      border-right: 1px solid #111827;
      border-bottom: 1px solid #111827;
      padding: 2px 4px;
      vertical-align: middle;
      text-align: center;
    }

    table.expense-table tr:last-child td,
    table.expense-table tr:last-child th {
      border-bottom: none;
    }

    table.expense-table th:last-child,
    table.expense-table td:last-child {
      border-right: none;
    }

    .exp-title-cell {
      width: 15.5%;
      font-size: 11px;
      font-weight: 800;
      text-align: center;
      border-bottom: none !important;
    }

    .exp-hdr {
      height: 8.5mm;
      font-size: 10.6px;
      font-weight: 800;
      white-space: nowrap;
    }

    .exp-val {
      height: 15.5mm;
      font-size: 12px;
      font-weight: 700;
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

      <!-- Bordered Form Frame -->
      <div class="form-frame">
        <!-- Title & Metadata Row -->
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

        <!-- Main 7-Row Delivery Table -->
        <table class="delivery-table">
          <thead>
            <tr>
              <th class="col-seq">ลำดับ</th>
              <th class="col-mile">เลขไมล์ไป</th>
              <th class="col-mile">เลขไมล์กลับ</th>
              <th class="col-doc">เลขที่เอกสาร</th>
              <th class="col-customer">ชื่อลูกค้า</th>
              <th class="col-pack pack-hdr">IORA350 ML</th>
              <th class="col-pack pack-hdr">IORA600 ML</th>
              <th class="col-pack pack-hdr">IORA1500 ML</th>
              <th class="col-sig">พนักงานจัดส่ง</th>
            </tr>
          </thead>
          <tbody>
            ${deliveryRowsHtml}
          </tbody>
        </table>

        <!-- Bottom 8-Column Transport Expenses Table -->
        <table class="expense-table">
          <tbody>
            <tr>
              <th class="exp-title-cell" rowspan="2">คิดค่าใช้จ่ายขนส่ง</th>
              <th class="exp-hdr" style="width:10.5%;">เบิกเงินไป</th>
              <th class="exp-hdr" style="width:10.5%;">เติมน้ำมัน</th>
              <th class="exp-hdr" style="width:11%;">เลขไมล์เติม</th>
              <th class="exp-hdr" style="width:10.5%;">ค่าทางด่วน</th>
              <th class="exp-hdr" style="width:10.5%;">ค่าที่จอดรถ</th>
              <th class="exp-hdr" style="width:10%;">เบี้ยเลี้ยง</th>
              <th class="exp-hdr" style="width:10%;">เบิกเพิ่ม</th>
              <th class="exp-hdr" style="width:11.5%;">อื่นๆ</th>
            </tr>
            <tr>
              <td class="exp-val">${escapeHtml(formatNumberOrBlank(record.cashAdvance))}</td>
              <td class="exp-val">${escapeHtml(formatNumberOrBlank(record.fuelCost))}</td>
              <td class="exp-val">${escapeHtml(record.fuelMileage || '')}</td>
              <td class="exp-val">${escapeHtml(formatNumberOrBlank(record.tollFee))}</td>
              <td class="exp-val">${escapeHtml(formatNumberOrBlank(record.parkingFee))}</td>
              <td class="exp-val">${escapeHtml(formatNumberOrBlank(record.allowanceFee))}</td>
              <td class="exp-val">${escapeHtml(formatNumberOrBlank(record.extraAdvance))}</td>
              <td class="exp-val">${escapeHtml(formatNumberOrBlank(record.otherExpense))}</td>
            </tr>
          </tbody>
        </table>
      </div>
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
