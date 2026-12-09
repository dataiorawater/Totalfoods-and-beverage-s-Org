import {
  CompletedJobDriverSummary,
  CompletedJobExpenseRow,
  CompletedJobWhtPercent,
  FleetVehicle,
  HiredVehicleTripRecord,
  Product,
} from '../types';
import {
  computeProductNameSummaryRows,
  ExpandedAccountingLine,
  expandRowToAccountingLines,
  HiredTableViewMode,
  ResolvedHiredSkuMap,
  resolveHiredSkuMap,
} from '../utils/hiredSkuMapping';

export interface VehicleBankInfo {
  plateNumber?: string;
  bankName: string;
  bankAccountNumber: string;
}

function normalizePlateKey(raw?: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/[\s\-_./()[\]]+/g, '')
    .trim();
}

function normalizePersonNameKey(raw?: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/^(นาย|นาง|นางสาว|คุณ)\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizePhoneDigits(raw?: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.startsWith('660') && digits.length >= 12) return '0' + digits.slice(3, 12);
  if (digits.startsWith('66') && digits.length === 11) return '0' + digits.slice(2);
  if (digits.length === 9 && /^[689]/.test(digits)) return '0' + digits;
  return digits;
}

/**
 * Matches a job/trip's vehicle plate, phone, or assignee/driver name against
 * the FleetVehicles database and returns the matching FleetVehicle record.
 */
export function findMatchingFleetVehicle(
  fleetVehicles: FleetVehicle[] | undefined,
  query: { plate?: string; assigneeName?: string; driverName?: string; driverPhone?: string }
): FleetVehicle | null {
  if (!fleetVehicles || fleetVehicles.length === 0) return null;

  const scoreCompleteness = (v: FleetVehicle) =>
    (Boolean((v.bankName || '').trim() || (v.bankAccountNumber || '').trim()) ? 2 : 0) +
    (Boolean((v.driverName || '').trim()) ? 1 : 0);

  // Prefer vehicles that already have bank details & driver full name when resolving ties
  const orderedVehicles = [...fleetVehicles].sort(
    (a, b) => scoreCompleteness(b) - scoreCompleteness(a)
  );

  const plateCandidates = [query.plate, query.assigneeName]
    .map(normalizePlateKey)
    .filter((k) => k.length > 0);

  const phoneCandidate = normalizePhoneDigits(query.driverPhone);

  const nameCandidates = [query.driverName, query.assigneeName]
    .map(normalizePersonNameKey)
    .filter((k) => k.length > 0);

  // 1. Exact normalized license plate match
  if (plateCandidates.length > 0) {
    const exactPlate = orderedVehicles.find((v) => {
      const vp = normalizePlateKey(v.plateNumber);
      return vp.length > 0 && plateCandidates.includes(vp);
    });
    if (exactPlate) return exactPlate;
  }

  // 2. Embedded / partial license plate match (e.g. "สมชาย (1ฒศ-8899)" vs "1ฒศ-8899")
  if (plateCandidates.length > 0) {
    const partialPlate = orderedVehicles.find((v) => {
      const vp = normalizePlateKey(v.plateNumber);
      if (vp.length < 4) return false;
      return plateCandidates.some(
        (cand) => cand.includes(vp) || (cand.length >= 4 && vp.includes(cand))
      );
    });
    if (partialPlate) return partialPlate;
  }

  // 3. Normalized driver phone match
  if (phoneCandidate.length >= 9) {
    const phoneMatch = orderedVehicles.find((v) => {
      const vp = normalizePhoneDigits(v.driverPhone);
      return vp.length >= 9 && vp === phoneCandidate;
    });
    if (phoneMatch) return phoneMatch;
  }

  // 4. Exact normalized driver name match
  if (nameCandidates.length > 0) {
    const exactName = orderedVehicles.find((v) => {
      const vn = normalizePersonNameKey(v.driverName);
      return vn.length > 0 && nameCandidates.includes(vn);
    });
    if (exactName) return exactName;
  }

  // 5. Partial driver name match (e.g. short name/nickname vs full name in Fleet Management)
  if (nameCandidates.length > 0) {
    const partialName = orderedVehicles.find((v) => {
      const vn = normalizePersonNameKey(v.driverName);
      if (vn.length < 3) return false;
      return nameCandidates.some(
        (cand) => cand.includes(vn) || (cand.length >= 3 && vn.includes(cand))
      );
    });
    if (partialName) return partialName;
  }

  return null;
}

/**
 * Matches a payment voucher's vehicle plate or assignee/driver name against the
 * FleetVehicles database and returns its bank name and bank account number.
 */
export function findFleetVehicleBankInfo(
  fleetVehicles: FleetVehicle[] | undefined,
  query: { plate?: string; assigneeName?: string; driverName?: string; driverPhone?: string }
): VehicleBankInfo | null {
  const matched = findMatchingFleetVehicle(fleetVehicles, query);
  if (!matched) return null;
  return {
    plateNumber: (matched.plateNumber || '').trim() || undefined,
    bankName: (matched.bankName || '').trim(),
    bankAccountNumber: (matched.bankAccountNumber || '').trim(),
  };
}

export interface CompletedJobsDocumentParams {
  rows: CompletedJobExpenseRow[];
  driverTarget: CompletedJobDriverSummary | null; // null = full filtered report
  driverBankInfo?: VehicleBankInfo | null;
  periodLabel: string;
  checkedFilterLabel: string;
  preparedBy: string;
  bahtText: (num: number) => string;
  viewMode?: HiredTableViewMode;
  skuMap?: ResolvedHiredSkuMap;
  products?: Product[];
  globalWhtPercent?: CompletedJobWhtPercent;
  totals: {
    qty350ml: number;
    qty600ml: number;
    qty1500ml: number;
    totalPacks: number;
    totalFreight: number;
    whtAmount: number;
    netPayable: number;
  };
}

export function resolveCompletedJobPlatform(row: CompletedJobExpenseRow): string {
  const raw = String(row.record?.jobType || '').trim();
  return raw || '-';
}

export interface LegacyHiredDocumentParams {
  trip: HiredVehicleTripRecord | null; // null = period summary
  vehicleBankInfo?: VehicleBankInfo | null;
  periodLabel: string;
  vehicleScopeLabel: string;
  preparedBy: string;
  bahtText: (num: number) => string;
  metrics: {
    totalTrips: number;
    totalDrops: number;
    totalUnits: number;
    totalBasePay: number;
    totalDropFee: number;
    totalUnitFee: number;
    totalFuel: number;
    totalOt: number;
    totalGross: number;
    totalDeductions: number;
    totalTaxWithheld: number;
    totalNet: number;
    vehicleCount: number;
  };
}

const FONT_LINK_TAG =
  '<link href="https://fonts.googleapis.com/css2?family=Prompt:wght@400;500;600;700&family=Sarabun:wght@400;500;600;700&display=swap" rel="stylesheet">';

function buildTotalEmblemSvgMarkup(sizePx: number, clipId = 'totalEmblemClip'): string {
  return `<svg width="${sizePx}" height="${sizePx}" viewBox="14 14 228 228" fill="none" xmlns="http://www.w3.org/2000/svg" style="display:block;flex-shrink:0;width:${sizePx}px;height:${sizePx}px;">
    <defs>
      <clipPath id="${clipId}">
        <circle cx="128" cy="128" r="95" />
      </clipPath>
    </defs>
    <circle cx="128" cy="128" r="102" fill="#ffffff" stroke="#1D5297" stroke-width="17" />
    <g clip-path="url(#${clipId})">
      <rect x="0" y="0" width="256" height="256" fill="#ffffff" />
      <circle cx="104" cy="85" r="14" fill="#5A88B7" />
      <path d="M 110 100 C 136 68, 174 76, 193 103 C 208 123, 204 156, 189 176 C 174 196, 136 198, 113 186 C 90 175, 94 122, 110 100 Z" fill="#1B75BC" />
      <path d="M 48 110 C 63 99, 86 103, 105 122 C 132 149, 170 145, 185 176 C 166 206, 120 218, 86 210 C 55 202, 40 167, 44 133 C 46 122, 47 114, 48 110 Z" fill="#12376A" />
      <path d="M 105 122 C 124 110, 151 114, 166 133 C 180 151, 185 176, 166 195 C 147 210, 116 206, 105 191 C 86 166, 91 136, 105 122 Z" fill="#174E93" opacity="0.85" />
    </g>
  </svg>`;
}

const TOTAL_EMBLEM_SVG_DATA_URI = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  buildTotalEmblemSvgMarkup(228, 'totalEmblemDataClip')
)}`;

function buildTotalEmblemHtml(sizePx: number, mode: 'svg' | 'img', clipId?: string): string {
  if (mode === 'img') {
    return `<img src="${TOTAL_EMBLEM_SVG_DATA_URI}" width="${sizePx}" height="${sizePx}" alt="TOTAL Foods &amp; Beverage Logo" style="display:block;flex-shrink:0;width:${sizePx}px;height:${sizePx}px;" />`;
  }
  return buildTotalEmblemSvgMarkup(sizePx, clipId || 'totalEmblemPrintClip');
}

async function waitForImages(root: HTMLElement): Promise<void> {
  const imgs = Array.from(root.querySelectorAll('img'));
  await Promise.all(
    imgs.map(
      (img) =>
        new Promise<void>((resolve) => {
          if (img.complete && img.naturalWidth > 0) {
            resolve();
            return;
          }
          const done = () => resolve();
          img.addEventListener('load', done, { once: true });
          img.addEventListener('error', done, { once: true });
          window.setTimeout(done, 1200);
        })
    )
  );
}

function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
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

function formatThaiNow(): string {
  try {
    return new Date().toLocaleString('th-TH', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return new Date().toISOString().slice(0, 16).replace('T', ' ');
  }
}

function sanitizeFileSegment(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/[^\u0E00-\u0E7Fa-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
}

/**
 * Triggers native browser printing using an isolated hidden iframe so ONLY the
 * formatted document is printed (never the app sidebar, header, or modal backdrop),
 * and without calling window.open (safe inside sandboxed iframes).
 */
async function printHtmlInHiddenIframe(fullHtml: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.getElementById('iora-hired-print-iframe');
    if (existing && existing.parentNode) {
      existing.parentNode.removeChild(existing);
    }

    const iframe = document.createElement('iframe');
    iframe.id = 'iora-hired-print-iframe';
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
      reject(new Error('ไม่สามารถสร้างหน้าต่างเอกสารสำหรับสั่งพิมพ์ได้'));
      return;
    }

    doc.open();
    doc.write(fullHtml);
    doc.close();

    const triggerPrint = () => {
      try {
        const handleAfterPrint = () => {
          win.removeEventListener('afterprint', handleAfterPrint);
          window.setTimeout(cleanup, 250);
        };
        win.addEventListener('afterprint', handleAfterPrint);
        // Safety cleanup in case afterprint does not fire on some browsers
        window.setTimeout(cleanup, 60000);

        win.focus();
        win.print();
        resolve();
      } catch (err) {
        cleanup();
        reject(err);
      }
    };

    // Wait briefly for fonts and layout to settle without hanging if offline
    const fontWait = doc.fonts?.ready
      ? Promise.race([
          doc.fonts.ready,
          new Promise<void>((r) => window.setTimeout(r, 1200)),
        ])
      : Promise.resolve();

    void fontWait.then(() => {
      window.setTimeout(triggerPrint, 120);
    });
  });
}

// ============================================================================
// 1. Completed_Jobs 14-Column Document (Print & PDF - A4 Landscape)
// ============================================================================

const COMPLETED_JOBS_14_COL_WIDTHS = [
  '3.0%',  // 1. ลำดับ
  '6.6%',  // 2. วันที่จัดส่ง
  '9.8%',  // 3. ชื่อผู้รับงาน
  '9.2%',  // 4. หมายเลขคำสั่งซื้อ
  '12.0%', // 5. ชื่อลูกค้า
  '15.2%', // 6. สถานที่
  '4.4%',  // 7. ขนาดน้ำ 350ML
  '4.4%',  // 8. ขนาดน้ำ 600ml
  '4.6%',  // 9. ขนาดน้ำ 1500 ml
  '5.0%',  // 10. รวมแพ็ค
  '5.8%',  // 11. ค่าขนส่งต่อแพ็ค
  '6.6%',  // 12. รวมค่าขนส่ง
  '6.4%',  // 13. หัก ณ ที่จ่าย
  '7.0%',  // 14. คงเหลือยอดจ่าย
] as const;

const COMPLETED_JOBS_14_COL_WIDTHS_ACCOUNTING = [
  '2.6%',  // 1. ลำดับ
  '6.0%',  // 2. วันที่จัดส่ง
  '8.4%',  // 3. ชื่อผู้รับงาน
  '6.0%',  // 4. แพลตฟอร์ม
  '8.4%',  // 5. หมายเลขคำสั่งซื้อ
  '9.8%',  // 6. ชื่อลูกค้า
  '9.4%',  // 7. สถานที่
  '7.0%',  // 8. รหัสสินค้า (SKU)
  '12.2%', // 9. ชื่อสินค้า
  '4.6%',  // 10. จำนวน
  '5.6%',  // 11. ค่าขนส่ง/แพ็ค
  '6.6%',  // 12. รวมค่าขนส่ง
  '6.2%',  // 13. หัก ณ ที่จ่าย
  '7.2%',  // 14. คงเหลือยอดจ่าย
] as const;

function buildColGroupHtml(viewMode: HiredTableViewMode = 'size_columns'): string {
  const widths =
    viewMode === 'accounting_sku'
      ? COMPLETED_JOBS_14_COL_WIDTHS_ACCOUNTING
      : COMPLETED_JOBS_14_COL_WIDTHS;
  return `<colgroup>${widths.map((w) => `<col style="width:${w};" />`).join('')}</colgroup>`;
}

function buildSkuSummaryTableHtml(
  rows: CompletedJobExpenseRow[],
  skuMap: ResolvedHiredSkuMap,
  totalPacks: number,
  variant: 'print' | 'pdf',
  products?: Product[]
): string {
  const summaryRows = computeProductNameSummaryRows(rows, skuMap, products);
  if (summaryRows.length === 0) return '';

  if (variant === 'print') {
    const body = summaryRows
      .map(
        (s) => `
        <tr>
          <td class="l bold">${escapeHtml(s.productName)}</td>
          <td class="r num">${fmtInt(s.orderCount)} รายการ</td>
          <td class="r num bold">${fmtInt(s.totalPacks)} ${escapeHtml(s.unit)}</td>
          <td class="r num">${s.percentage.toFixed(1)}%</td>
        </tr>`
      )
      .join('');

    return `
    <div class="sku-summary-box">
      <div class="sku-summary-title">สรุปยอดรวมตามชื่อสินค้า</div>
      <table class="sku-summary-table">
        <colgroup>
          <col style="width:58%;" />
          <col style="width:15%;" />
          <col style="width:16%;" />
          <col style="width:11%;" />
        </colgroup>
        <thead>
          <tr>
            <th class="l">ชื่อสินค้า</th>
            <th class="r">จำนวนออเดอร์</th>
            <th class="r">จำนวนรวม</th>
            <th class="r">สัดส่วน</th>
          </tr>
        </thead>
        <tbody>
          ${body}
          <tr class="sku-total-row">
            <td class="r bold">รวมทั้งหมด (${fmtInt(summaryRows.length)} รายการสินค้า)</td>
            <td class="r num bold">${fmtInt(rows.length)} รายการ</td>
            <td class="r num bold">${fmtInt(totalPacks)} แพ็ค</td>
            <td class="r num bold">100.0%</td>
          </tr>
        </tbody>
      </table>
    </div>`;
  }

  // PDF inline-styled compact Product Name Summary table (no SKU column)
  const body = summaryRows
    .map(
      (s, idx) => `
      <tr style="background-color:${idx % 2 === 1 ? '#F8FAFC' : '#FFFFFF'};height:15px;">
        <td style="border:1px solid #CBD5E1;padding:1.5px 5px;text-align:left;font-weight:600;color:#0F172A;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(s.productName)}</td>
        <td style="border:1px solid #CBD5E1;padding:1.5px 5px;text-align:right;color:#475569;white-space:nowrap;">${fmtInt(s.orderCount)} รายการ</td>
        <td style="border:1px solid #CBD5E1;padding:1.5px 5px;text-align:right;font-weight:700;color:#0F172A;white-space:nowrap;">${fmtInt(s.totalPacks)} ${escapeHtml(s.unit)}</td>
        <td style="border:1px solid #CBD5E1;padding:1.5px 5px;text-align:right;color:#334155;white-space:nowrap;">${s.percentage.toFixed(1)}%</td>
      </tr>`
    )
    .join('');

  return `
    <div style="margin-top:5px;border:1px solid #CBD5E1;border-radius:4px;overflow:hidden;">
      <div style="background-color:#F1F5F9;border-bottom:1px solid #CBD5E1;padding:2.5px 8px;font-size:8.5px;font-weight:700;color:#0F172A;">
        สรุปยอดรวมตามชื่อสินค้า
      </div>
      <table style="width:100%;border-collapse:collapse;table-layout:fixed;font-size:8.2px;">
        <colgroup>
          <col style="width:58%;" />
          <col style="width:15%;" />
          <col style="width:16%;" />
          <col style="width:11%;" />
        </colgroup>
        <thead>
          <tr style="background-color:#E2E8F0;color:#1E293B;height:16px;">
            <th style="border:1px solid #CBD5E1;padding:1.5px 5px;text-align:left;font-weight:700;">ชื่อสินค้า</th>
            <th style="border:1px solid #CBD5E1;padding:1.5px 5px;text-align:right;font-weight:700;">จำนวนออเดอร์</th>
            <th style="border:1px solid #CBD5E1;padding:1.5px 5px;text-align:right;font-weight:700;">จำนวนรวม</th>
            <th style="border:1px solid #CBD5E1;padding:1.5px 5px;text-align:right;font-weight:700;">สัดส่วน</th>
          </tr>
        </thead>
        <tbody>
          ${body}
          <tr style="background-color:#F1F5F9;font-weight:700;height:16px;">
            <td style="border:1px solid #CBD5E1;padding:1.5px 5px;text-align:right;color:#0F172A;">รวมทั้งหมด (${fmtInt(summaryRows.length)} รายการสินค้า)</td>
            <td style="border:1px solid #CBD5E1;padding:1.5px 5px;text-align:right;color:#0F172A;">${fmtInt(rows.length)} รายการ</td>
            <td style="border:1px solid #CBD5E1;padding:1.5px 5px;text-align:right;color:#0F172A;">${fmtInt(totalPacks)} แพ็ค</td>
            <td style="border:1px solid #CBD5E1;padding:1.5px 5px;text-align:right;color:#0F172A;">100.0%</td>
          </tr>
        </tbody>
      </table>
    </div>`;
}

/**
 * Truncates text to a single visual line while treating Thai combining marks
 * (vowels/tone marks above/below base characters) as 0 horizontal width so
 * characters are never cut mid-diacritic inside html2canvas.
 */
function truncateSingleLineVisual(raw: unknown, maxVisualUnits: number): string {
  const clean = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return '-';

  const isCombining = (ch: string) => /[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/.test(ch);
  const chars = Array.from(clean);

  let totalUnits = 0;
  for (const ch of chars) {
    if (!isCombining(ch)) {
      totalUnits += ch === ' ' ? 0.55 : /[A-Z0-9ก-ฮ]/.test(ch) ? 1 : 0.75;
    }
  }
  if (totalUnits <= maxVisualUnits) return clean;

  const limit = Math.max(2, maxVisualUnits - 1.2);
  let units = 0;
  let cutIdx = 0;
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (isCombining(ch)) {
      cutIdx = i + 1;
      continue;
    }
    const w = ch === ' ' ? 0.55 : /[A-Z0-9ก-ฮ]/.test(ch) ? 1 : 0.75;
    if (units + w > limit) break;
    units += w;
    cutIdx = i + 1;
  }
  // Include any trailing combining marks belonging to the last kept base character
  while (cutIdx < chars.length && isCombining(chars[cutIdx])) {
    cutIdx += 1;
  }
  return `${chars.slice(0, cutIdx).join('').trimEnd()}…`;
}

function buildCompletedJobsPrintHtml(params: CompletedJobsDocumentParams): string {
  const {
    rows,
    driverTarget,
    driverBankInfo,
    periodLabel,
    checkedFilterLabel,
    preparedBy,
    bahtText,
    totals,
    viewMode = 'size_columns',
    skuMap,
    products,
  } = params;

  const isAccounting = viewMode === 'accounting_sku';
  const effectiveSkuMap = skuMap || resolveHiredSkuMap(products);

  const isDriverVoucher = Boolean(driverTarget);
  const docTitle = isDriverVoucher
    ? `ใบสำคัญจ่าย / สรุปค่าขนส่งรถเงินสด — ${driverTarget!.assigneeName}`
    : isAccounting
    ? 'รายงานสรุปค่าใช้จ่ายรถเงินสด — รูปแบบบัญชี'
    : 'รายงานสรุปค่าใช้จ่ายรถเงินสด (Completed_Jobs)';
  const docCode = isDriverVoucher
    ? `PAY-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`
    : `RPT-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`;

  const bodyRowsHtml = isAccounting
    ? rows
        .map((r, orderIdx) => {
          const lines = expandRowToAccountingLines(r, effectiveSkuMap, products);
          const rowBgClass = orderIdx % 2 === 1 ? 'order-even' : 'order-odd';
          const rs = lines.length > 1 ? ` rowspan="${lines.length}"` : '';
          const platformLabel = resolveCompletedJobPlatform(r);
          return lines
            .map((line) => {
              if (line.isFirstLine) {
                return `
      <tr class="${rowBgClass}">
        <td${rs} class="c num">${r.seq}</td>
        <td${rs} class="l nowrap num">${escapeHtml(r.deliveredDateDisplay || '-')}</td>
        <td${rs} class="l"><div class="one-line">${escapeHtml(r.assigneeName)}</div></td>
        <td${rs} class="l"><div class="one-line">${escapeHtml(platformLabel)}</div></td>
        <td${rs} class="l mono"><div class="one-line">${escapeHtml(r.orderNumber)}</div></td>
        <td${rs} class="l"><div class="one-line">${escapeHtml(r.customerName)}</div></td>
        <td${rs} class="l"><div class="one-line">${escapeHtml(r.locationText)}</div></td>
        <td class="l mono bold"><div class="one-line">${escapeHtml(line.sku)}</div></td>
        <td class="l"><div class="one-line">${escapeHtml(line.productName)}</div></td>
        <td class="r num">${fmtInt(line.qty)}</td>
        <td${rs} class="r num">${fmtMoney(r.ratePerPack)}</td>
        <td${rs} class="r num">${fmtMoney(r.totalFreight)}</td>
        <td${rs} class="r num amber">${fmtMoney(r.whtAmount)}</td>
        <td${rs} class="r num bold green">${fmtMoney(r.netPayable)}</td>
      </tr>`;
              }
              return `
      <tr class="${rowBgClass}">
        <td class="l mono bold"><div class="one-line">${escapeHtml(line.sku)}</div></td>
        <td class="l"><div class="one-line">${escapeHtml(line.productName)}</div></td>
        <td class="r num">${fmtInt(line.qty)}</td>
      </tr>`;
            })
            .join('');
        })
        .join('')
    : rows
        .map(
          (r, idx) => `
      <tr class="${idx % 2 === 1 ? 'order-even' : 'order-odd'}">
        <td class="c num">${r.seq}</td>
        <td class="l nowrap num">${escapeHtml(r.deliveredDateDisplay || '-')}</td>
        <td class="l"><div class="one-line">${escapeHtml(r.assigneeName)}</div></td>
        <td class="l mono"><div class="one-line">${escapeHtml(r.orderNumber)}</div></td>
        <td class="l"><div class="one-line">${escapeHtml(r.customerName)}</div></td>
        <td class="l"><div class="one-line">${escapeHtml(r.locationText)}</div></td>
        <td class="r num">${fmtInt(r.qty350ml)}</td>
        <td class="r num">${fmtInt(r.qty600ml)}</td>
        <td class="r num">${fmtInt(r.qty1500ml)}</td>
        <td class="r num bold">${fmtInt(r.totalPacks)}</td>
        <td class="r num">${fmtMoney(r.ratePerPack)}</td>
        <td class="r num">${fmtMoney(r.totalFreight)}</td>
        <td class="r num amber">${fmtMoney(r.whtAmount)}</td>
        <td class="r num bold green">${fmtMoney(r.netPayable)}</td>
      </tr>`
        )
        .join('');

  const skuSummaryHtml = isAccounting
    ? buildSkuSummaryTableHtml(rows, effectiveSkuMap, totals.totalPacks, 'print', products)
    : '';

  return `<!doctype html>
<html lang="th">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(docTitle)}</title>
  ${FONT_LINK_TAG}
  <style>
    @page {
      size: A4 landscape;
      margin: 5mm 6mm;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    body {
      margin: 0;
      padding: 0;
      width: 100%;
      font-family: 'Sarabun', 'Prompt', -apple-system, BlinkMacSystemFont, sans-serif;
      color: #0F172A;
      background: #FFFFFF;
      font-size: 9px;
      line-height: 1.15;
    }
    .header {
      border-bottom: 1.5px solid #0F172A;
      padding-bottom: 4px;
      margin-bottom: 0;
    }
    .header-top {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 10px;
    }
    th.doc-header-cell {
      background: #FFFFFF;
      color: #0F172A;
      border: none;
      padding: 0 0 5px 0;
      text-align: left;
      font-weight: 400;
      white-space: normal;
      overflow: visible;
      text-overflow: clip;
    }
    .brand-title {
      font-family: 'Prompt', 'Sarabun', sans-serif;
      font-size: 13px;
      font-weight: 700;
      color: #0F172A;
      margin: 0;
      line-height: 1.2;
    }
    .brand-sub {
      font-size: 9px;
      color: #475569;
      margin: 1px 0 0 0;
      line-height: 1.2;
    }
    .meta-right {
      text-align: right;
      font-size: 8.5px;
      line-height: 1.2;
      color: #334155;
      white-space: nowrap;
    }
    .meta-code {
      font-weight: 700;
      color: #1D4ED8;
      font-size: 9.5px;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
      font-size: 8.5px;
      line-height: 1.15;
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
    th, td {
      border: 1px solid #CBD5E1;
      padding: 1px 3.5px;
      vertical-align: middle;
      overflow: hidden;
    }
    tbody tr {
      height: 15px;
    }
    th {
      background: #0F172A;
      color: #FFFFFF;
      font-weight: 600;
      font-size: 8.5px;
      padding: 2.5px 3px;
      white-space: nowrap;
      text-overflow: ellipsis;
    }
    .one-line {
      display: block;
      width: 100%;
      line-height: 12px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    tbody tr.order-odd {
      background: #FFFFFF;
    }
    tbody tr.order-even {
      background: #F8FAFC;
    }
    tfoot td {
      background: #F1F5F9;
      font-weight: 700;
      border-top: 1.5px solid #0F172A;
      padding: 3px 3.5px;
      white-space: nowrap;
    }
    .sku-summary-box {
      margin-top: 6px;
      border: 1px solid #CBD5E1;
      border-radius: 5px;
      overflow: hidden;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .sku-summary-title {
      background: #F1F5F9;
      border-bottom: 1px solid #CBD5E1;
      padding: 3px 8px;
      font-size: 8.5px;
      font-weight: 700;
      color: #0F172A;
    }
    .sku-summary-table th {
      background: #E2E8F0;
      color: #1E293B;
      font-size: 8px;
      padding: 2px 5px;
    }
    .sku-summary-table td {
      font-size: 8.5px;
      padding: 2px 5px;
    }
    .sku-total-row td {
      background: #F1F5F9;
    }
    .c { text-align: center; }
    .l { text-align: left; }
    .r { text-align: right; }
    .num { font-variant-numeric: tabular-nums; white-space: nowrap; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 8px; }
    .nowrap { white-space: nowrap; }
    .bold { font-weight: 700; }
    .amber { color: #B45309; }
    .green { color: #047857; }
    .summary-strip {
      margin-top: 5px;
      padding: 4px 10px;
      background: #F8FAFC;
      border: 1px solid #CBD5E1;
      border-radius: 5px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      page-break-inside: avoid;
    }
    .summary-baht {
      font-size: 9.5px;
      color: #334155;
    }
    .summary-baht strong {
      color: #0F172A;
    }
    .summary-total {
      font-family: 'Prompt', 'Sarabun', sans-serif;
      font-size: 13px;
      font-weight: 700;
      color: #047857;
      font-variant-numeric: tabular-nums;
    }
    .signatures {
      margin-top: 10px;
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 24px;
      text-align: center;
      font-size: 9.5px;
      color: #334155;
      page-break-inside: avoid;
    }
    .sig-line {
      border-bottom: 1px solid #64748B;
      height: 18px;
      margin-bottom: 3px;
    }
    .sig-role {
      font-weight: 700;
      color: #0F172A;
    }
    .sig-sub {
      font-size: 8.5px;
      color: #64748B;
      margin-top: 1px;
    }
  </style>
</head>
<body>
  <table>
    ${buildColGroupHtml(viewMode)}
    <thead>
      <tr>
        <th colspan="14" class="doc-header-cell">
          <div class="header">
            <div class="header-top">
              <div style="display:flex;align-items:center;gap:10px;">
                ${buildTotalEmblemHtml(34, 'svg', 'totalEmblemCompletedPrintClip')}
                <div>
                  <h1 class="brand-title">${escapeHtml(docTitle)}</h1>
                  <p class="brand-sub">
                    บริษัท โทเทิล ฟู้ดส์ แอนด์ เบฟเวอเรจ จำกัด · แหล่งข้อมูล: Completed_Jobs
                  </p>
                  <p class="brand-sub">
                    ช่วงข้อมูล: ${escapeHtml(periodLabel)} · สถานะตรวจสอบ: ${escapeHtml(checkedFilterLabel)} · ทั้งหมด ${fmtInt(rows.length)} รายการ
                  </p>
                </div>
              </div>
              <div class="meta-right">
                <div class="meta-code">${escapeHtml(docCode)}</div>
                <div>พิมพ์เมื่อ: ${escapeHtml(formatThaiNow())}</div>
                ${
                  driverTarget
                    ? `<div style="font-weight:700;color:#0F172A;margin-top:1px;">ผู้รับงาน: ${escapeHtml(
                        driverTarget.assigneeName
                      )}${
                        driverTarget.driverPlate && driverTarget.driverPlate !== driverTarget.assigneeName
                          ? ` (${escapeHtml(driverTarget.driverPlate)})`
                          : ''
                      }</div>
                      <div style="color:#1E293B;">ธนาคาร: <strong style="color:#0F172A;">${escapeHtml(
                        driverBankInfo?.bankName || '-'
                      )}</strong></div>
                      <div style="color:#1E293B;">เลขที่บัญชี: <strong style="color:#0F172A;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;">${escapeHtml(
                        driverBankInfo?.bankAccountNumber || '-'
                      )}</strong></div>`
                    : ''
                }
              </div>
            </div>
          </div>
        </th>
      </tr>
      <tr>
        <th class="c">ลำดับ</th>
        <th class="l">วันที่จัดส่ง</th>
        <th class="l">ชื่อผู้รับงาน</th>
        ${isAccounting ? `<th class="l">แพลตฟอร์ม</th>` : ''}
        <th class="l">หมายเลขคำสั่งซื้อ</th>
        <th class="l">ชื่อลูกค้า</th>
        <th class="l">สถานที่</th>
        ${
          isAccounting
            ? `<th class="l">รหัสสินค้า</th>
        <th class="l">ชื่อสินค้า</th>
        <th class="r">จำนวน</th>`
            : `<th class="r">350ML</th>
        <th class="r">600ml</th>
        <th class="r">1500 ml</th>
        <th class="r">รวมแพ็ค</th>`
        }
        <th class="r">ค่าขนส่ง/แพ็ค</th>
        <th class="r">รวมค่าขนส่ง</th>
        <th class="r">หัก ณ ที่จ่าย</th>
        <th class="r">คงเหลือยอดจ่าย</th>
      </tr>
    </thead>
    <tbody>
      ${bodyRowsHtml}
    </tbody>
    <tfoot>
      ${
        isAccounting
          ? `<tr>
        <td colspan="9" class="r">รวมทั้งสิ้น (${fmtInt(rows.length)} รายการ)</td>
        <td class="r num">${fmtInt(totals.totalPacks)}</td>
        <td class="r">-</td>
        <td class="r num">${fmtMoney(totals.totalFreight)}</td>
        <td class="r num amber">${fmtMoney(totals.whtAmount)}</td>
        <td class="r num green">${fmtMoney(totals.netPayable)}</td>
      </tr>`
          : `<tr>
        <td colspan="6" class="r">รวมทั้งสิ้น (${fmtInt(rows.length)} รายการ)</td>
        <td class="r num">${fmtInt(totals.qty350ml)}</td>
        <td class="r num">${fmtInt(totals.qty600ml)}</td>
        <td class="r num">${fmtInt(totals.qty1500ml)}</td>
        <td class="r num">${fmtInt(totals.totalPacks)}</td>
        <td class="r">-</td>
        <td class="r num">${fmtMoney(totals.totalFreight)}</td>
        <td class="r num amber">${fmtMoney(totals.whtAmount)}</td>
        <td class="r num green">${fmtMoney(totals.netPayable)}</td>
      </tr>`
      }
    </tfoot>
  </table>

  ${skuSummaryHtml}

  <div class="summary-strip">
    <div class="summary-baht">
      ยอดจ่ายสุทธิ (ตัวอักษร): <strong>(${escapeHtml(bahtText(totals.netPayable))})</strong>
    </div>
    <div class="summary-total">฿${fmtMoney(totals.netPayable)}</div>
  </div>

  <div class="signatures">
    <div>
      <div class="sig-line"></div>
      <div class="sig-role">ผู้จัดทำเอกสาร</div>
      <div class="sig-sub">(${escapeHtml(preparedBy || 'เจ้าหน้าที่')})</div>
    </div>
    <div>
      <div class="sig-line"></div>
      <div class="sig-role">ผู้ตรวจสอบ / ผู้อนุมัติ</div>
      <div class="sig-sub">วันที่ ....... / ....... / .......</div>
    </div>
    <div>
      <div class="sig-line"></div>
      <div class="sig-role">ผู้รับเงิน</div>
      <div class="sig-sub">${
        driverTarget
          ? `(${escapeHtml(driverTarget.assigneeName)})`
          : 'วันที่ ....... / ....... / .......'
      }</div>
    </div>
  </div>
</body>
</html>`;
}

export async function printCompletedJobsHiredDocument(
  params: CompletedJobsDocumentParams
): Promise<void> {
  const html = buildCompletedJobsPrintHtml(params);
  await printHtmlInHiddenIframe(html);
}

/**
 * Exports Completed_Jobs 14-column report or per-driver payout voucher directly as
 * a multi-page full-width A4 Landscape PDF (297mm × 210mm) with strict single-line
 * row truncation on customer/assignee/location columns so every page spans 100% of
 * A4 landscape width with zero horizontal shrinkage and zero split rows.
 */
export async function exportCompletedJobsHiredDocumentPdf(
  params: CompletedJobsDocumentParams
): Promise<void> {
  const {
    rows,
    driverTarget,
    driverBankInfo,
    periodLabel,
    checkedFilterLabel,
    preparedBy,
    bahtText,
    totals,
    viewMode = 'size_columns',
    skuMap,
    products,
  } = params;

  const isAccounting = viewMode === 'accounting_sku';
  const effectiveSkuMap = skuMap || resolveHiredSkuMap(products);

  if (document.fonts?.ready) {
    await document.fonts.ready;
  }

  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
    import('html2canvas'),
    import('jspdf'),
  ]);

  const isDriverVoucher = Boolean(driverTarget);
  const docTitle = isDriverVoucher
    ? `ใบสำคัญจ่าย / สรุปค่าขนส่งรถจ้าง — ${driverTarget!.assigneeName}`
    : isAccounting
    ? 'รายงานสรุปค่าใช้จ่ายรถเงินสด — รูปแบบบัญชี'
    : 'รายงานสรุปค่าใช้จ่ายรถเงินสด (Completed_Jobs)';
  const printedAt = formatThaiNow();

  // Exact A4 landscape pixel canvas (297mm x 210mm ratio = 1122px x 793px at 96dpi)
  const CANVAS_WIDTH_PX = 1122;
  const CANVAS_HEIGHT_PX = 793;

  // With compact 1-line 15px rows: 42 visual lines fit on body pages;
  // final page reserves space for totals + (SKU summary in accounting mode) + Baht text + signatures
  const ROWS_PER_PAGE = 42;
  const MAX_ROWS_ON_FINAL_WITH_FOOTER = isAccounting ? 26 : 35;

  type OrderChunkItem = {
    row: CompletedJobExpenseRow;
    lines: ExpandedAccountingLine[];
  };

  const pageChunks: OrderChunkItem[][] = [];

  if (rows.length === 0) {
    pageChunks.push([]);
  } else if (isAccounting) {
    // Group whole orders by visual line count so a multi-SKU order never splits across pages
    const grouped: OrderChunkItem[] = rows.map((row) => ({
      row,
      lines: expandRowToAccountingLines(row, effectiveSkuMap, products),
    }));

    let currentPageItems: OrderChunkItem[] = [];
    let currentLineCount = 0;

    for (const item of grouped) {
      const itemLines = item.lines.length;
      if (currentPageItems.length > 0 && currentLineCount + itemLines > ROWS_PER_PAGE) {
        pageChunks.push(currentPageItems);
        currentPageItems = [];
        currentLineCount = 0;
      }
      currentPageItems.push(item);
      currentLineCount += itemLines;
    }
    if (currentPageItems.length > 0) {
      pageChunks.push(currentPageItems);
    }

    // Ensure last page has enough vertical space for SKU Summary + Baht text + signatures
    const lastChunk = pageChunks[pageChunks.length - 1];
    const lastChunkLines = lastChunk.reduce((acc, it) => acc + it.lines.length, 0);
    if (lastChunkLines > MAX_ROWS_ON_FINAL_WITH_FOOTER && lastChunk.length > 1) {
      const keep: OrderChunkItem[] = [];
      const overflow: OrderChunkItem[] = [];
      let keptLines = 0;
      for (const item of lastChunk) {
        if (keep.length === 0 || keptLines + item.lines.length <= MAX_ROWS_ON_FINAL_WITH_FOOTER) {
          keep.push(item);
          keptLines += item.lines.length;
        } else {
          overflow.push(item);
        }
      }
      if (overflow.length > 0) {
        pageChunks[pageChunks.length - 1] = keep;
        pageChunks.push(overflow);
      }
    }
  } else {
    for (let i = 0; i < rows.length; i += ROWS_PER_PAGE) {
      pageChunks.push(rows.slice(i, i + ROWS_PER_PAGE).map((row) => ({ row, lines: [] })));
    }
    const lastChunk = pageChunks[pageChunks.length - 1];
    if (lastChunk.length > MAX_ROWS_ON_FINAL_WITH_FOOTER) {
      const keep = lastChunk.slice(0, MAX_ROWS_ON_FINAL_WITH_FOOTER);
      const overflow = lastChunk.slice(MAX_ROWS_ON_FINAL_WITH_FOOTER);
      pageChunks[pageChunks.length - 1] = keep;
      pageChunks.push(overflow);
    }
  }

  const totalPages = pageChunks.length;
  const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageWidthMm = pdf.internal.pageSize.getWidth(); // 297mm
  const pageHeightMm = pdf.internal.pageSize.getHeight(); // 210mm

  const host = document.createElement('div');
  host.style.position = 'fixed';
  host.style.left = '-100000px';
  host.style.top = '0';
  host.style.width = `${CANVAS_WIDTH_PX}px`;
  host.style.backgroundColor = '#FFFFFF';
  host.style.zIndex = '-1';
  document.body.appendChild(host);

  try {
    for (let pIdx = 0; pIdx < totalPages; pIdx++) {
      const chunk = pageChunks[pIdx];
      const isLastPage = pIdx === totalPages - 1;

      const pageEl = document.createElement('div');
      pageEl.style.width = `${CANVAS_WIDTH_PX}px`;
      pageEl.style.height = `${CANVAS_HEIGHT_PX}px`;
      pageEl.style.padding = '10px 16px 10px 16px';
      pageEl.style.backgroundColor = '#FFFFFF';
      pageEl.style.color = '#0F172A';
      pageEl.style.fontFamily = "'Sarabun', 'Prompt', sans-serif";
      pageEl.style.boxSizing = 'border-box';
      pageEl.style.display = 'flex';
      pageEl.style.flexDirection = 'column';
      pageEl.style.overflow = 'hidden';

      const oneLineStyle =
        'display:block;width:100%;height:12px;line-height:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';

      const rowsHtml = isAccounting
        ? chunk
            .map(({ row: r, lines }, orderIdx) => {
              const bg = orderIdx % 2 === 1 ? '#F8FAFC' : '#FFFFFF';
              const safeAssignee = truncateSingleLineVisual(r.assigneeName, 16);
              const safeCustomer = truncateSingleLineVisual(r.customerName, 19);
              const safeOrder = truncateSingleLineVisual(r.orderNumber, 17);
              const safePlatform = truncateSingleLineVisual(resolveCompletedJobPlatform(r), 12);
              const safeLocation = truncateSingleLineVisual(r.locationText, 19);
              const rs = lines.length > 1 ? ` rowspan="${lines.length}"` : '';

              return lines
                .map((line) => {
                  const safeSku = truncateSingleLineVisual(line.sku, 14);
                  const safeProduct = truncateSingleLineVisual(line.productName, 24);
                  if (line.isFirstLine) {
                    return `
          <tr style="background-color:${bg};height:15px;">
            <td${rs} style="border:1px solid #CBD5E1;padding:1px 2px;text-align:center;color:#475569;white-space:nowrap;line-height:12px;vertical-align:middle;">${r.seq}</td>
            <td${rs} style="border:1px solid #CBD5E1;padding:1px 3px;text-align:left;white-space:nowrap;line-height:12px;vertical-align:middle;">${escapeHtml(r.deliveredDateDisplay || '-')}</td>
            <td${rs} style="border:1px solid #CBD5E1;padding:1px 3px;text-align:left;font-weight:600;color:#0F172A;overflow:hidden;vertical-align:middle;"><div style="${oneLineStyle}">${escapeHtml(safeAssignee)}</div></td>
            <td${rs} style="border:1px solid #CBD5E1;padding:1px 3px;text-align:left;font-weight:600;color:#1E293B;overflow:hidden;vertical-align:middle;"><div style="${oneLineStyle}">${escapeHtml(safePlatform)}</div></td>
            <td${rs} style="border:1px solid #CBD5E1;padding:1px 3px;text-align:left;font-family:monospace;font-size:8px;color:#334155;overflow:hidden;vertical-align:middle;"><div style="${oneLineStyle}">${escapeHtml(safeOrder)}</div></td>
            <td${rs} style="border:1px solid #CBD5E1;padding:1px 3px;text-align:left;color:#1E293B;overflow:hidden;vertical-align:middle;"><div style="${oneLineStyle}">${escapeHtml(safeCustomer)}</div></td>
            <td${rs} style="border:1px solid #CBD5E1;padding:1px 3px;text-align:left;color:#475569;overflow:hidden;vertical-align:middle;"><div style="${oneLineStyle}">${escapeHtml(safeLocation)}</div></td>
            <td style="border:1px solid #CBD5E1;padding:1px 3px;text-align:left;font-family:monospace;font-size:8px;font-weight:700;color:#1E293B;overflow:hidden;"><div style="${oneLineStyle}">${escapeHtml(safeSku)}</div></td>
            <td style="border:1px solid #CBD5E1;padding:1px 3px;text-align:left;color:#0F172A;overflow:hidden;"><div style="${oneLineStyle}">${escapeHtml(safeProduct)}</div></td>
            <td style="border:1px solid #CBD5E1;padding:1px 3px;text-align:right;color:#0F172A;white-space:nowrap;line-height:12px;">${fmtInt(line.qty)}</td>
            <td${rs} style="border:1px solid #CBD5E1;padding:1px 3px;text-align:right;color:#334155;white-space:nowrap;line-height:12px;vertical-align:middle;">${fmtMoney(r.ratePerPack)}</td>
            <td${rs} style="border:1px solid #CBD5E1;padding:1px 3px;text-align:right;font-weight:600;color:#0F172A;white-space:nowrap;line-height:12px;vertical-align:middle;">${fmtMoney(r.totalFreight)}</td>
            <td${rs} style="border:1px solid #CBD5E1;padding:1px 3px;text-align:right;color:#B45309;white-space:nowrap;line-height:12px;vertical-align:middle;">${fmtMoney(r.whtAmount)}</td>
            <td${rs} style="border:1px solid #CBD5E1;padding:1px 3px;text-align:right;font-weight:700;color:#047857;white-space:nowrap;line-height:12px;vertical-align:middle;">${fmtMoney(r.netPayable)}</td>
          </tr>`;
                  }
                  return `
          <tr style="background-color:${bg};height:15px;">
            <td style="border:1px solid #CBD5E1;padding:1px 3px;text-align:left;font-family:monospace;font-size:8px;font-weight:700;color:#1E293B;overflow:hidden;"><div style="${oneLineStyle}">${escapeHtml(safeSku)}</div></td>
            <td style="border:1px solid #CBD5E1;padding:1px 3px;text-align:left;color:#0F172A;overflow:hidden;"><div style="${oneLineStyle}">${escapeHtml(safeProduct)}</div></td>
            <td style="border:1px solid #CBD5E1;padding:1px 3px;text-align:right;color:#0F172A;white-space:nowrap;line-height:12px;">${fmtInt(line.qty)}</td>
          </tr>`;
                })
                .join('');
            })
            .join('')
        : chunk
            .map(({ row: r }, idx) => {
              const safeAssignee = truncateSingleLineVisual(r.assigneeName, 19);
              const safeCustomer = truncateSingleLineVisual(r.customerName, 24);
              const safeOrder = truncateSingleLineVisual(r.orderNumber, 19);
              const safeLocation = truncateSingleLineVisual(r.locationText, 30);

              return `
          <tr style="background-color:${idx % 2 === 1 ? '#F8FAFC' : '#FFFFFF'};height:15px;">
            <td style="border:1px solid #CBD5E1;padding:1px 3px;text-align:center;color:#475569;white-space:nowrap;line-height:12px;">${r.seq}</td>
            <td style="border:1px solid #CBD5E1;padding:1px 3px;text-align:left;white-space:nowrap;line-height:12px;">${escapeHtml(r.deliveredDateDisplay || '-')}</td>
            <td style="border:1px solid #CBD5E1;padding:1px 3px;text-align:left;font-weight:600;color:#0F172A;overflow:hidden;"><div style="${oneLineStyle}">${escapeHtml(safeAssignee)}</div></td>
            <td style="border:1px solid #CBD5E1;padding:1px 3px;text-align:left;font-family:monospace;font-size:8px;color:#334155;overflow:hidden;"><div style="${oneLineStyle}">${escapeHtml(safeOrder)}</div></td>
            <td style="border:1px solid #CBD5E1;padding:1px 3px;text-align:left;color:#1E293B;overflow:hidden;"><div style="${oneLineStyle}">${escapeHtml(safeCustomer)}</div></td>
            <td style="border:1px solid #CBD5E1;padding:1px 3px;text-align:left;color:#475569;overflow:hidden;"><div style="${oneLineStyle}">${escapeHtml(safeLocation)}</div></td>
            <td style="border:1px solid #CBD5E1;padding:1px 3px;text-align:right;color:#334155;white-space:nowrap;line-height:12px;">${fmtInt(r.qty350ml)}</td>
            <td style="border:1px solid #CBD5E1;padding:1px 3px;text-align:right;color:#334155;white-space:nowrap;line-height:12px;">${fmtInt(r.qty600ml)}</td>
            <td style="border:1px solid #CBD5E1;padding:1px 3px;text-align:right;color:#334155;white-space:nowrap;line-height:12px;">${fmtInt(r.qty1500ml)}</td>
            <td style="border:1px solid #CBD5E1;padding:1px 3px;text-align:right;font-weight:700;color:#0F172A;white-space:nowrap;line-height:12px;">${fmtInt(r.totalPacks)}</td>
            <td style="border:1px solid #CBD5E1;padding:1px 3px;text-align:right;color:#334155;white-space:nowrap;line-height:12px;">${fmtMoney(r.ratePerPack)}</td>
            <td style="border:1px solid #CBD5E1;padding:1px 3px;text-align:right;font-weight:600;color:#0F172A;white-space:nowrap;line-height:12px;">${fmtMoney(r.totalFreight)}</td>
            <td style="border:1px solid #CBD5E1;padding:1px 3px;text-align:right;color:#B45309;white-space:nowrap;line-height:12px;">${fmtMoney(r.whtAmount)}</td>
            <td style="border:1px solid #CBD5E1;padding:1px 3px;text-align:right;font-weight:700;color:#047857;white-space:nowrap;line-height:12px;">${fmtMoney(r.netPayable)}</td>
          </tr>`;
            })
            .join('');

      const totalsFooterHtml = isLastPage
        ? isAccounting
          ? `
          <tfoot>
            <tr style="background-color:#F1F5F9;font-weight:700;height:20px;">
              <td colspan="9" style="border:1px solid #94A3B8;border-top:1.5px solid #0F172A;padding:2.5px 5px;text-align:right;color:#0F172A;white-space:nowrap;">
                รวมทั้งสิ้น (${fmtInt(rows.length)} รายการ)
              </td>
              <td style="border:1px solid #94A3B8;border-top:1.5px solid #0F172A;padding:2.5px 3px;text-align:right;color:#0F172A;white-space:nowrap;">${fmtInt(totals.totalPacks)}</td>
              <td style="border:1px solid #94A3B8;border-top:1.5px solid #0F172A;padding:2.5px 3px;text-align:right;color:#64748B;white-space:nowrap;">-</td>
              <td style="border:1px solid #94A3B8;border-top:1.5px solid #0F172A;padding:2.5px 3px;text-align:right;color:#0F172A;white-space:nowrap;">${fmtMoney(totals.totalFreight)}</td>
              <td style="border:1px solid #94A3B8;border-top:1.5px solid #0F172A;padding:2.5px 3px;text-align:right;color:#B45309;white-space:nowrap;">${fmtMoney(totals.whtAmount)}</td>
              <td style="border:1px solid #94A3B8;border-top:1.5px solid #0F172A;padding:2.5px 3px;text-align:right;color:#047857;white-space:nowrap;">${fmtMoney(totals.netPayable)}</td>
            </tr>
          </tfoot>`
          : `
          <tfoot>
            <tr style="background-color:#F1F5F9;font-weight:700;height:20px;">
              <td colspan="6" style="border:1px solid #94A3B8;border-top:1.5px solid #0F172A;padding:2.5px 5px;text-align:right;color:#0F172A;white-space:nowrap;">
                รวมทั้งสิ้น (${fmtInt(rows.length)} รายการ)
              </td>
              <td style="border:1px solid #94A3B8;border-top:1.5px solid #0F172A;padding:2.5px 3px;text-align:right;color:#0F172A;white-space:nowrap;">${fmtInt(totals.qty350ml)}</td>
              <td style="border:1px solid #94A3B8;border-top:1.5px solid #0F172A;padding:2.5px 3px;text-align:right;color:#0F172A;white-space:nowrap;">${fmtInt(totals.qty600ml)}</td>
              <td style="border:1px solid #94A3B8;border-top:1.5px solid #0F172A;padding:2.5px 3px;text-align:right;color:#0F172A;white-space:nowrap;">${fmtInt(totals.qty1500ml)}</td>
              <td style="border:1px solid #94A3B8;border-top:1.5px solid #0F172A;padding:2.5px 3px;text-align:right;color:#0F172A;white-space:nowrap;">${fmtInt(totals.totalPacks)}</td>
              <td style="border:1px solid #94A3B8;border-top:1.5px solid #0F172A;padding:2.5px 3px;text-align:right;color:#64748B;white-space:nowrap;">-</td>
              <td style="border:1px solid #94A3B8;border-top:1.5px solid #0F172A;padding:2.5px 3px;text-align:right;color:#0F172A;white-space:nowrap;">${fmtMoney(totals.totalFreight)}</td>
              <td style="border:1px solid #94A3B8;border-top:1.5px solid #0F172A;padding:2.5px 3px;text-align:right;color:#B45309;white-space:nowrap;">${fmtMoney(totals.whtAmount)}</td>
              <td style="border:1px solid #94A3B8;border-top:1.5px solid #0F172A;padding:2.5px 3px;text-align:right;color:#047857;white-space:nowrap;">${fmtMoney(totals.netPayable)}</td>
            </tr>
          </tfoot>`
        : '';

      const lastPageSkuSummaryHtml =
        isLastPage && isAccounting
          ? buildSkuSummaryTableHtml(rows, effectiveSkuMap, totals.totalPacks, 'pdf', products)
          : '';

      const lastPageFooterHtml = isLastPage
        ? `
          ${lastPageSkuSummaryHtml}
          <div style="margin-top:5px;padding:4px 10px;background-color:#F8FAFC;border:1px solid #CBD5E1;border-radius:5px;display:flex;justify-content:space-between;align-items:center;">
            <div style="font-size:10px;color:#334155;">
              ยอดจ่ายสุทธิ (ตัวอักษร): <strong style="color:#0F172A;">(${escapeHtml(bahtText(totals.netPayable))})</strong>
            </div>
            <div style="font-family:'Prompt','Sarabun',sans-serif;font-size:13.5px;font-weight:700;color:#047857;">
              ฿${fmtMoney(totals.netPayable)}
            </div>
          </div>

          <div style="margin-top:8px;display:grid;grid-template-columns:1fr 1fr 1fr;gap:28px;text-align:center;font-size:9.5px;color:#334155;">
            <div>
              <div style="border-bottom:1px solid #64748B;height:18px;margin-bottom:3px;"></div>
              <div style="font-weight:700;color:#0F172A;">ผู้จัดทำเอกสาร</div>
              <div style="font-size:8.5px;color:#64748B;margin-top:1px;">(${escapeHtml(preparedBy || 'เจ้าหน้าที่')})</div>
            </div>
            <div>
              <div style="border-bottom:1px solid #64748B;height:18px;margin-bottom:3px;"></div>
              <div style="font-weight:700;color:#0F172A;">ผู้ตรวจสอบ / ผู้อนุมัติ</div>
              <div style="font-size:8.5px;color:#64748B;margin-top:1px;">วันที่ ....... / ....... / .......</div>
            </div>
            <div>
              <div style="border-bottom:1px solid #64748B;height:18px;margin-bottom:3px;"></div>
              <div style="font-weight:700;color:#0F172A;">ผู้รับเงิน</div>
              <div style="font-size:8.5px;color:#64748B;margin-top:1px;">${
                driverTarget
                  ? `(${escapeHtml(driverTarget.assigneeName)})`
                  : 'วันที่ ....... / ....... / .......'
              }</div>
            </div>
          </div>`
        : '';

      pageEl.innerHTML = `
        <div style="border-bottom:1.5px solid #0F172A;padding-bottom:4px;margin-bottom:5px;">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;">
            <div style="display:flex;align-items:center;gap:10px;">
              ${buildTotalEmblemHtml(34, 'img')}
              <div>
                <div style="font-family:'Prompt','Sarabun',sans-serif;font-size:13.5px;font-weight:700;color:#0F172A;line-height:1.2;">
                  ${escapeHtml(docTitle)}
                </div>
                <div style="font-size:9.5px;color:#475569;margin-top:1px;line-height:1.2;">
                  บริษัท โทเทิล ฟู้ดส์ แอนด์ เบฟเวอเรจ จำกัด · ช่วงข้อมูล: ${escapeHtml(periodLabel)} · สถานะเช็ค: ${escapeHtml(checkedFilterLabel)}
                </div>
              </div>
            </div>
            <div style="text-align:right;font-size:8.5px;line-height:1.2;color:#334155;white-space:nowrap;">
              <div style="font-weight:700;color:#1D4ED8;">หน้า ${pIdx + 1} / ${totalPages}</div>
              <div>วันที่ออกเอกสาร: ${escapeHtml(printedAt)}</div>
              ${
                driverTarget
                  ? `<div style="font-weight:700;color:#0F172A;">ผู้รับงาน: ${escapeHtml(
                      driverTarget.assigneeName
                    )}${
                      driverTarget.driverPlate && driverTarget.driverPlate !== driverTarget.assigneeName
                        ? ` (${escapeHtml(driverTarget.driverPlate)})`
                        : ''
                    }</div>
                    <div style="color:#1E293B;">ธนาคาร: <strong style="color:#0F172A;">${escapeHtml(
                      driverBankInfo?.bankName || '-'
                    )}</strong></div>
                    <div style="color:#1E293B;">เลขที่บัญชี: <strong style="color:#0F172A;font-family:monospace;">${escapeHtml(
                      driverBankInfo?.bankAccountNumber || '-'
                    )}</strong></div>`
                  : `<div style="color:#475569;">จำนวนรายการทั้งหมด: ${fmtInt(rows.length)} รายการ</div>`
              }
            </div>
          </div>
        </div>

        <table style="width:100%;border-collapse:collapse;table-layout:fixed;font-size:8.5px;">
          ${buildColGroupHtml(viewMode)}
          <thead>
            <tr style="background-color:#0F172A;color:#FFFFFF;height:20px;">
              <th style="border:1px solid #334155;padding:2px 2px;text-align:center;font-weight:600;white-space:nowrap;">ลำดับ</th>
              <th style="border:1px solid #334155;padding:2px 3px;text-align:left;font-weight:600;white-space:nowrap;">วันที่จัดส่ง</th>
              <th style="border:1px solid #334155;padding:2px 3px;text-align:left;font-weight:600;white-space:nowrap;">ชื่อผู้รับงาน</th>
              ${
                isAccounting
                  ? `<th style="border:1px solid #334155;padding:2px 3px;text-align:left;font-weight:600;white-space:nowrap;">แพลตฟอร์ม</th>`
                  : ''
              }
              <th style="border:1px solid #334155;padding:2px 3px;text-align:left;font-weight:600;white-space:nowrap;">หมายเลขคำสั่งซื้อ</th>
              <th style="border:1px solid #334155;padding:2px 3px;text-align:left;font-weight:600;white-space:nowrap;">ชื่อลูกค้า</th>
              <th style="border:1px solid #334155;padding:2px 3px;text-align:left;font-weight:600;white-space:nowrap;">สถานที่</th>
              ${
                isAccounting
                  ? `<th style="border:1px solid #334155;padding:2px 3px;text-align:left;font-weight:600;white-space:nowrap;">รหัสสินค้า</th>
              <th style="border:1px solid #334155;padding:2px 3px;text-align:left;font-weight:600;white-space:nowrap;">ชื่อสินค้า</th>
              <th style="border:1px solid #334155;padding:2px 2px;text-align:right;font-weight:600;white-space:nowrap;">จำนวน</th>`
                  : `<th style="border:1px solid #334155;padding:2px 2px;text-align:right;font-weight:600;white-space:nowrap;">350ML</th>
              <th style="border:1px solid #334155;padding:2px 2px;text-align:right;font-weight:600;white-space:nowrap;">600ml</th>
              <th style="border:1px solid #334155;padding:2px 2px;text-align:right;font-weight:600;white-space:nowrap;">1500 ml</th>
              <th style="border:1px solid #334155;padding:2px 2px;text-align:right;font-weight:600;white-space:nowrap;">รวมแพ็ค</th>`
              }
              <th style="border:1px solid #334155;padding:2px 2px;text-align:right;font-weight:600;white-space:nowrap;">ค่าขนส่ง/แพ็ค</th>
              <th style="border:1px solid #334155;padding:2px 3px;text-align:right;font-weight:600;white-space:nowrap;">รวมค่าขนส่ง</th>
              <th style="border:1px solid #334155;padding:2px 3px;text-align:right;font-weight:600;white-space:nowrap;">หัก ณ ที่จ่าย</th>
              <th style="border:1px solid #334155;padding:2px 3px;text-align:right;font-weight:600;white-space:nowrap;">คงเหลือยอดจ่าย</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
          </tbody>
          ${totalsFooterHtml}
        </table>

        ${lastPageFooterHtml}
      `;

      host.innerHTML = '';
      host.appendChild(pageEl);
      await waitForImages(pageEl);

      const canvas = await html2canvas(pageEl, {
        width: CANVAS_WIDTH_PX,
        height: CANVAS_HEIGHT_PX,
        windowWidth: CANVAS_WIDTH_PX,
        windowHeight: CANVAS_HEIGHT_PX,
        scale: 2,
        backgroundColor: '#FFFFFF',
        useCORS: true,
        logging: false,
      });

      const imgData = canvas.toDataURL('image/png');
      if (pIdx > 0) {
        pdf.addPage('a4', 'landscape');
      }
      // Exact 1:1 full A4 landscape fit (297mm x 210mm) — zero horizontal shrinking
      pdf.addImage(imgData, 'PNG', 0, 0, pageWidthMm, pageHeightMm);
    }

    const today = new Date().toISOString().slice(0, 10);
    const scopeTag = driverTarget
      ? sanitizeFileSegment(driverTarget.assigneeName)
      : sanitizeFileSegment(periodLabel) || 'ทั้งหมด';
    const modeTag = isAccounting ? '_SKU' : '';
    const fileName = driverTarget
      ? `ใบสรุปจ่ายรถจ้าง${modeTag}_${scopeTag}_${today}.pdf`
      : `รายงานค่าใช้จ่ายรถเงินสด${modeTag}_${scopeTag}_${today}.pdf`;

    pdf.save(fileName);
  } finally {
    if (host.parentNode) {
      host.parentNode.removeChild(host);
    }
  }
}

// ============================================================================
// 2. Legacy Hired Vehicle Voucher / Period Summary (Print & PDF - A4 Portrait)
// ============================================================================

function buildLegacyHiredInnerHtml(
  params: LegacyHiredDocumentParams,
  logoMode: 'svg' | 'img' = 'svg'
): string {
  const { trip, vehicleBankInfo, periodLabel, vehicleScopeLabel, preparedBy, bahtText, metrics } =
    params;
  const docCode = trip
    ? `DOC-${trip.id.slice(-8).toUpperCase()}`
    : `SUM-${new Date().toISOString().slice(0, 10)}`;
  const printedAt = formatThaiNow();
  const netValue = trip ? trip.netPayout : metrics.totalNet;

  const infoBoxHtml = trip
    ? `
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px 16px;padding:12px 14px;background-color:#F8FAFC;border:1px solid #CBD5E1;border-radius:8px;font-size:12px;margin-bottom:16px;">
        <div><span style="color:#64748B;">ทะเบียนรถ:</span> <strong style="color:#0F172A;">${escapeHtml(trip.vehiclePlate)}</strong> <span style="color:#64748B;">(${escapeHtml(trip.vehicleType || 'รถร่วม')})</span></div>
        <div><span style="color:#64748B;">พนักงานขับรถ/ผู้รับเงิน:</span> <strong style="color:#0F172A;">${escapeHtml(trip.driverName)}</strong>${trip.driverPhone ? ` (${escapeHtml(trip.driverPhone)})` : ''}</div>
        <div><span style="color:#64748B;">สายส่งที่วิ่ง:</span> <strong style="color:#0F172A;">${escapeHtml(trip.routeName || 'สายส่งประจำ')}</strong></div>
        <div><span style="color:#64748B;">สถานะการจ่ายเงิน:</span> <strong style="color:#0F172A;">${
          trip.payoutStatus === 'paid'
            ? `จ่ายแล้ว (${trip.paymentMethod === 'cash' ? 'เงินสด' : 'โอนเงิน'})`
            : 'รอทำจ่าย'
        }</strong></div>
      </div>`
    : `
      <div style="display:flex;justify-content:space-between;gap:12px;padding:12px 14px;background-color:#F8FAFC;border:1px solid #CBD5E1;border-radius:8px;font-size:12px;margin-bottom:16px;">
        <div><span style="color:#64748B;">รถที่วิ่งงาน:</span> <strong style="color:#0F172A;">${escapeHtml(vehicleScopeLabel)}</strong></div>
        <div><span style="color:#64748B;">จำนวนรอบวิ่งรวม:</span> <strong style="color:#0F172A;">${fmtInt(metrics.totalTrips)} เที่ยว</strong></div>
        <div><span style="color:#64748B;">ยอดส่งรวม:</span> <strong style="color:#0F172A;">${fmtInt(metrics.totalUnits)} ถัง/หน่วย</strong></div>
      </div>`;

  const rowsHtml = trip
    ? `
      <tr>
        <td style="padding:8px 10px;border:1px solid #CBD5E1;">ค่าเที่ยวพื้นฐาน (Base Trip Rate)</td>
        <td style="padding:8px 10px;border:1px solid #CBD5E1;text-align:center;">1 เที่ยว</td>
        <td style="padding:8px 10px;border:1px solid #CBD5E1;text-align:right;">฿${fmtMoney(trip.baseTripRate)}</td>
        <td style="padding:8px 10px;border:1px solid #CBD5E1;text-align:right;font-weight:600;">฿${fmtMoney(trip.baseTripRate)}</td>
      </tr>
      <tr>
        <td style="padding:8px 10px;border:1px solid #CBD5E1;">ค่าจุดส่ง (Drop Fee)</td>
        <td style="padding:8px 10px;border:1px solid #CBD5E1;text-align:center;">${fmtInt(trip.dropCount)} จุด</td>
        <td style="padding:8px 10px;border:1px solid #CBD5E1;text-align:right;">฿${fmtMoney(trip.dropRate)}</td>
        <td style="padding:8px 10px;border:1px solid #CBD5E1;text-align:right;font-weight:600;">฿${fmtMoney(trip.totalDropFee || 0)}</td>
      </tr>
      <tr>
        <td style="padding:8px 10px;border:1px solid #CBD5E1;">ค่าคอมมิชชั่นตามยอดถัง (Unit Fee)</td>
        <td style="padding:8px 10px;border:1px solid #CBD5E1;text-align:center;">${fmtInt(trip.totalUnitsDelivered)} ถัง</td>
        <td style="padding:8px 10px;border:1px solid #CBD5E1;text-align:right;">฿${fmtMoney(trip.unitRate)}</td>
        <td style="padding:8px 10px;border:1px solid #CBD5E1;text-align:right;font-weight:600;">฿${fmtMoney(trip.totalUnitFee || 0)}</td>
      </tr>
      ${
        trip.fuelAllowance > 0
          ? `<tr>
              <td style="padding:8px 10px;border:1px solid #CBD5E1;">ค่าน้ำมัน / เบี้ยเลี้ยง (Fuel Allowance)</td>
              <td style="padding:8px 10px;border:1px solid #CBD5E1;text-align:center;">-</td>
              <td style="padding:8px 10px;border:1px solid #CBD5E1;text-align:right;">-</td>
              <td style="padding:8px 10px;border:1px solid #CBD5E1;text-align:right;font-weight:600;">฿${fmtMoney(trip.fuelAllowance)}</td>
            </tr>`
          : ''
      }
      ${
        trip.overtimeOrSpecialFee > 0
          ? `<tr>
              <td style="padding:8px 10px;border:1px solid #CBD5E1;">ค่าล่วงเวลา / เที่ยวพิเศษ (Overtime / Special)</td>
              <td style="padding:8px 10px;border:1px solid #CBD5E1;text-align:center;">-</td>
              <td style="padding:8px 10px;border:1px solid #CBD5E1;text-align:right;">-</td>
              <td style="padding:8px 10px;border:1px solid #CBD5E1;text-align:right;font-weight:600;">฿${fmtMoney(trip.overtimeOrSpecialFee)}</td>
            </tr>`
          : ''
      }
      <tr style="background-color:#F8FAFC;font-weight:700;">
        <td colspan="3" style="padding:8px 10px;border:1px solid #CBD5E1;text-align:right;">รวมยอดก่อนหัก (Gross Total):</td>
        <td style="padding:8px 10px;border:1px solid #CBD5E1;text-align:right;">฿${fmtMoney(trip.grossAmount)}</td>
      </tr>
      ${
        trip.deductions > 0
          ? `<tr style="color:#BE123C;">
              <td style="padding:8px 10px;border:1px solid #CBD5E1;">หัก: ค่าปรับ / สินค้าชำรุดเสียหาย (${escapeHtml(trip.deductionReason || 'ชำรุด')})</td>
              <td style="padding:8px 10px;border:1px solid #CBD5E1;text-align:center;">-</td>
              <td style="padding:8px 10px;border:1px solid #CBD5E1;text-align:right;">-</td>
              <td style="padding:8px 10px;border:1px solid #CBD5E1;text-align:right;font-weight:600;">-฿${fmtMoney(trip.deductions)}</td>
            </tr>`
          : ''
      }
      ${
        trip.taxWithholdingAmount > 0
          ? `<tr style="color:#BE123C;">
              <td style="padding:8px 10px;border:1px solid #CBD5E1;">หัก: ภาษี ณ ที่จ่าย (Withholding Tax ${trip.taxWithholdingPercent}%)</td>
              <td style="padding:8px 10px;border:1px solid #CBD5E1;text-align:center;">${trip.taxWithholdingPercent}%</td>
              <td style="padding:8px 10px;border:1px solid #CBD5E1;text-align:right;">-</td>
              <td style="padding:8px 10px;border:1px solid #CBD5E1;text-align:right;font-weight:600;">-฿${fmtMoney(trip.taxWithholdingAmount)}</td>
            </tr>`
          : ''
      }`
    : `
      <tr>
        <td style="padding:8px 10px;border:1px solid #CBD5E1;">รวมค่าเที่ยวพื้นฐาน (${fmtInt(metrics.totalTrips)} เที่ยว)</td>
        <td style="padding:8px 10px;border:1px solid #CBD5E1;text-align:center;">${fmtInt(metrics.totalTrips)}</td>
        <td style="padding:8px 10px;border:1px solid #CBD5E1;text-align:right;">-</td>
        <td style="padding:8px 10px;border:1px solid #CBD5E1;text-align:right;font-weight:600;">฿${fmtMoney(metrics.totalBasePay)}</td>
      </tr>
      <tr>
        <td style="padding:8px 10px;border:1px solid #CBD5E1;">รวมค่าจุดส่ง (${fmtInt(metrics.totalDrops)} จุด)</td>
        <td style="padding:8px 10px;border:1px solid #CBD5E1;text-align:center;">${fmtInt(metrics.totalDrops)}</td>
        <td style="padding:8px 10px;border:1px solid #CBD5E1;text-align:right;">-</td>
        <td style="padding:8px 10px;border:1px solid #CBD5E1;text-align:right;font-weight:600;">฿${fmtMoney(metrics.totalDropFee)}</td>
      </tr>
      <tr>
        <td style="padding:8px 10px;border:1px solid #CBD5E1;">รวมค่าส่งตามยอดถัง (${fmtInt(metrics.totalUnits)} ถัง)</td>
        <td style="padding:8px 10px;border:1px solid #CBD5E1;text-align:center;">${fmtInt(metrics.totalUnits)}</td>
        <td style="padding:8px 10px;border:1px solid #CBD5E1;text-align:right;">-</td>
        <td style="padding:8px 10px;border:1px solid #CBD5E1;text-align:right;font-weight:600;">฿${fmtMoney(metrics.totalUnitFee)}</td>
      </tr>
      <tr>
        <td style="padding:8px 10px;border:1px solid #CBD5E1;">รวมค่าน้ำมัน เบี้ยเลี้ยง และ OT</td>
        <td style="padding:8px 10px;border:1px solid #CBD5E1;text-align:center;">-</td>
        <td style="padding:8px 10px;border:1px solid #CBD5E1;text-align:right;">-</td>
        <td style="padding:8px 10px;border:1px solid #CBD5E1;text-align:right;font-weight:600;">฿${fmtMoney(metrics.totalFuel + metrics.totalOt)}</td>
      </tr>
      <tr style="background-color:#F8FAFC;font-weight:700;">
        <td colspan="3" style="padding:8px 10px;border:1px solid #CBD5E1;text-align:right;">รวมยอดก่อนหัก (Gross Total):</td>
        <td style="padding:8px 10px;border:1px solid #CBD5E1;text-align:right;">฿${fmtMoney(metrics.totalGross)}</td>
      </tr>
      <tr style="color:#BE123C;">
        <td colspan="3" style="padding:8px 10px;border:1px solid #CBD5E1;text-align:right;">รวมรายการหัก & ภาษี ณ ที่จ่าย:</td>
        <td style="padding:8px 10px;border:1px solid #CBD5E1;text-align:right;font-weight:600;">-฿${fmtMoney(metrics.totalDeductions + metrics.totalTaxWithheld)}</td>
      </tr>`;

  return `
    <div style="display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #0F172A;padding-bottom:12px;">
      <div style="display:flex;align-items:center;gap:12px;">
        ${buildTotalEmblemHtml(46, logoMode, 'totalEmblemLegacyPrintClip')}
        <div>
          <div style="font-family:'Prompt','Sarabun',sans-serif;font-size:18px;font-weight:700;color:#0F172A;">TOTAL WATER &amp; LOGISTICS</div>
          <div style="font-size:12px;color:#475569;margin-top:2px;">บริษัท โทเทิล ฟู้ดส์ แอนด์ เบฟเวอเรจ จำกัด</div>
          <div style="font-size:10.5px;color:#64748B;">ระบบบริหารจัดการค่าขนส่งและค่าจ้างรถร่วมบริการ (Delivery Freight Voucher)</div>
        </div>
      </div>
      <div style="text-align:right;">
        <div style="display:inline-block;font-size:11px;font-weight:700;color:#1D4ED8;border:1px solid #1D4ED8;padding:2px 8px;border-radius:4px;">เอกสารทางการเงิน</div>
        <div style="font-family:monospace;font-size:12px;font-weight:700;color:#334155;margin-top:4px;">${escapeHtml(docCode)}</div>
        <div style="font-size:10px;color:#64748B;">พิมพ์เมื่อ: ${escapeHtml(printedAt)}</div>
        ${
          trip
            ? `<div style="font-size:11px;font-weight:700;color:#0F172A;margin-top:4px;">ผู้รับงาน: ${escapeHtml(
                trip.driverName
              )}${trip.vehiclePlate ? ` (${escapeHtml(trip.vehiclePlate)})` : ''}</div>
              <div style="font-size:10.5px;color:#1E293B;margin-top:1px;">ธนาคาร: <strong style="color:#0F172A;">${escapeHtml(
                vehicleBankInfo?.bankName || '-'
              )}</strong></div>
              <div style="font-size:10.5px;color:#1E293B;margin-top:1px;">เลขที่บัญชี: <strong style="color:#0F172A;font-family:monospace;">${escapeHtml(
                vehicleBankInfo?.bankAccountNumber || '-'
              )}</strong></div>`
            : ''
        }
      </div>
    </div>

    <div style="text-align:center;margin:18px 0 14px 0;">
      <div style="font-family:'Prompt','Sarabun',sans-serif;font-size:16px;font-weight:700;color:#0F172A;">
        ${trip ? 'ใบสำคัญจ่ายค่าจ้างขนส่ง (Payment Voucher)' : 'ใบสรุปรายงานค่าจ้างรถจ้าง (Delivery Contractor Statement)'}
      </div>
      <div style="font-size:12px;color:#475569;margin-top:4px;">${escapeHtml(periodLabel)}</div>
    </div>

    ${infoBoxHtml}

    <table style="width:100%;border-collapse:collapse;font-size:12px;margin-bottom:16px;">
      <thead>
        <tr style="background-color:#0F172A;color:#FFFFFF;">
          <th style="padding:8px 10px;border:1px solid #334155;text-align:left;font-weight:600;">รายการค่าใช้จ่าย / การคำนวณ</th>
          <th style="padding:8px 10px;border:1px solid #334155;text-align:center;font-weight:600;width:96px;">จำนวน</th>
          <th style="padding:8px 10px;border:1px solid #334155;text-align:right;font-weight:600;width:104px;">อัตรา</th>
          <th style="padding:8px 10px;border:1px solid #334155;text-align:right;font-weight:600;width:128px;">จำนวนเงิน (บาท)</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml}
        <tr style="background-color:#EFF6FF;font-weight:700;">
          <td colspan="3" style="padding:10px;border:1px solid #94A3B8;border-top:2px solid #0F172A;text-align:right;color:#0F172A;">
            ยอดจ่ายสุทธิทั้งสิ้น (Net Amount Payable):
          </td>
          <td style="padding:10px;border:1px solid #94A3B8;border-top:2px solid #0F172A;text-align:right;font-size:15px;color:#1D4ED8;">
            ฿${fmtMoney(netValue)}
          </td>
        </tr>
      </tbody>
    </table>

    <div style="padding:10px 14px;background-color:#F8FAFC;border:1px solid #CBD5E1;border-radius:8px;font-size:12px;margin-bottom:32px;">
      <span style="color:#64748B;font-weight:600;">จำนวนเงินตัวอักษร:</span>
      <strong style="color:#0F172A;margin-left:6px;">(${escapeHtml(bahtText(netValue))})</strong>
    </div>

    <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:28px;text-align:center;font-size:11.5px;color:#334155;margin-top:24px;">
      <div>
        <div style="border-bottom:1px solid #64748B;height:36px;margin-bottom:6px;"></div>
        <div style="font-weight:700;color:#0F172A;">ผู้จัดทำ / ผู้จ่ายเงิน</div>
        <div style="font-size:10.5px;color:#64748B;margin-top:2px;">(${escapeHtml(preparedBy || 'เจ้าหน้าที่การเงิน')})</div>
        <div style="font-size:10px;color:#94A3B8;margin-top:2px;">วันที่ ....... / ....... / .......</div>
      </div>
      <div>
        <div style="border-bottom:1px solid #64748B;height:36px;margin-bottom:6px;"></div>
        <div style="font-weight:700;color:#0F172A;">ผู้ตรวจสอบ / ผู้อนุมัติ</div>
        <div style="font-size:10.5px;color:#64748B;margin-top:2px;">(ผู้จัดการฝ่ายจัดส่ง / บัญชี)</div>
        <div style="font-size:10px;color:#94A3B8;margin-top:2px;">วันที่ ....... / ....... / .......</div>
      </div>
      <div>
        <div style="border-bottom:1px solid #64748B;height:36px;margin-bottom:6px;"></div>
        <div style="font-weight:700;color:#0F172A;">ผู้รับเงิน (Payee)</div>
        <div style="font-size:10.5px;color:#64748B;margin-top:2px;">(${escapeHtml(trip ? trip.driverName : 'ตัวแทนรถจ้าง')})</div>
        <div style="font-size:10px;color:#94A3B8;margin-top:2px;">วันที่ ....... / ....... / .......</div>
      </div>
    </div>
  `;
}

export async function printLegacyHiredDocument(params: LegacyHiredDocumentParams): Promise<void> {
  const title = params.trip
    ? `ใบสำคัญจ่ายค่าจ้างรถจ้าง - ${params.trip.vehiclePlate}`
    : 'ใบสรุปค่าใช้จ่ายรถเงินสดตามงวด';
  const html = `<!doctype html>
<html lang="th">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  ${FONT_LINK_TAG}
  <style>
    @page { size: A4 portrait; margin: 12mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body {
      margin: 0;
      padding: 0;
      font-family: 'Sarabun', 'Prompt', -apple-system, BlinkMacSystemFont, sans-serif;
      color: #0F172A;
      background: #FFFFFF;
    }
  </style>
</head>
<body>
  ${buildLegacyHiredInnerHtml(params, 'svg')}
</body>
</html>`;
  await printHtmlInHiddenIframe(html);
}

export async function exportLegacyHiredDocumentPdf(
  params: LegacyHiredDocumentParams
): Promise<void> {
  if (document.fonts?.ready) {
    await document.fonts.ready;
  }

  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
    import('html2canvas'),
    import('jspdf'),
  ]);

  const container = document.createElement('div');
  container.style.position = 'fixed';
  container.style.left = '-100000px';
  container.style.top = '0';
  container.style.width = '794px'; // A4 portrait width at 96dpi
  container.style.padding = '36px 40px';
  container.style.backgroundColor = '#FFFFFF';
  container.style.color = '#0F172A';
  container.style.fontFamily = "'Sarabun', 'Prompt', sans-serif";
  container.style.boxSizing = 'border-box';
  container.innerHTML = buildLegacyHiredInnerHtml(params, 'img');

  document.body.appendChild(container);
  try {
    await waitForImages(container);
    const canvas = await html2canvas(container, {
      scale: 2,
      backgroundColor: '#FFFFFF',
      useCORS: true,
      logging: false,
    });

    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pageWidthMm = pdf.internal.pageSize.getWidth();
    const pageHeightMm = pdf.internal.pageSize.getHeight();
    const imgWidthMm = pageWidthMm;
    const imgHeightMm = (canvas.height * imgWidthMm) / canvas.width;
    const imgData = canvas.toDataURL('image/png');

    let heightLeft = imgHeightMm;
    let position = 0;

    pdf.addImage(imgData, 'PNG', 0, position, imgWidthMm, imgHeightMm);
    heightLeft -= pageHeightMm;

    while (heightLeft > 0) {
      position -= pageHeightMm;
      pdf.addPage();
      pdf.addImage(imgData, 'PNG', 0, position, imgWidthMm, imgHeightMm);
      heightLeft -= pageHeightMm;
    }

    const today = new Date().toISOString().slice(0, 10);
    const fileName = params.trip
      ? `ใบสำคัญจ่ายรถจ้าง_${sanitizeFileSegment(params.trip.vehiclePlate)}_${params.trip.date}.pdf`
      : `ใบสรุปค่าใช้จ่ายรถเงินสด_${today}.pdf`;
    pdf.save(fileName);
  } finally {
    if (container.parentNode) {
      container.parentNode.removeChild(container);
    }
  }
}

// ============================================================================
// 3. Cover Summary Voucher (ใบสำคัญ จ่าย — AC.01_041202)
// ============================================================================

export interface CoverSummaryVoucherItem {
  description: string; // e.g. "นายสมชาย ใจดี (15/02/2026)" หรือบรรทัดหัวข้อแรก
  amount: number | null; // null สำหรับบรรทัดหัวข้อ (ไม่แสดงจำนวนเงิน) หรือ คงเหลือยอดจ่ายของผู้รับงานแต่ละคน
  isHeader?: boolean; // true สำหรับบรรทัดหัวข้อแรกของรายละเอียดรายการ
}

export interface CoverSummaryVoucherParams {
  companyName?: string;
  forText?: string;
  voucherNo?: string;
  printDateText?: string; // วันที่ปัจจุบันที่สั่งพิมพ์เอกสาร (DD/MM/YYYY พ.ศ.)
  items: CoverSummaryVoucherItem[];
  grandTotal: number;
  bahtText: (num: number) => string;
}

export function formatThaiCurrentDate(): string {
  try {
    return new Date().toLocaleDateString('th-TH', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  } catch {
    const d = new Date();
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yyyy = d.getFullYear() + 543;
    return `${dd}/${mm}/${yyyy}`;
  }
}

export function splitBahtSatang(amount: number): { baht: string; satang: string } {
  const safe = Number.isFinite(amount) ? amount : 0;
  const fixed = safe.toFixed(2);
  const [intPart, decPart] = fixed.split('.');
  const formattedInt = Number(intPart).toLocaleString('th-TH');
  return {
    baht: formattedInt,
    satang: decPart || '00',
  };
}

function buildCoverSummaryVoucherInnerHtml(params: CoverSummaryVoucherParams): string {
  const companyName = params.companyName || 'บริษัท โทเทิล ฟู้ดส์ แอนด์ เบฟเวอเรจ จำกัด';
  const forText = (params.forText ?? 'วงเงินทดลอง ( นิวตั้น )').trim();
  const voucherNo = (params.voucherNo || '').trim();
  const printDateText = params.printDateText || formatThaiCurrentDate();
  const grandTotal = Number(params.grandTotal) || 0;
  const totalParts = splitBahtSatang(grandTotal);
  const thaiTotalText = params.bahtText(grandTotal);

  const MIN_ROWS = 10;
  const rowCount = Math.max(MIN_ROWS, params.items.length);
  // Fit strictly within Half-A4 height (~133mm ≈ 505px at 96dpi; fixed header/footer chrome ≈ 253px)
  const rowHeightPx = Math.min(22, Math.max(14, Math.floor(252 / rowCount)));
  const itemFontSizePx = rowHeightPx <= 16 ? 10 : 11;

  const itemRowsHtml = Array.from({ length: rowCount }, (_, idx) => {
    const item = params.items[idx];
    if (!item) {
      return `
        <tr style="height:${rowHeightPx}px;">
          <td style="border:1px solid #000000;padding:1.5px 7px;line-height:1.15;">&nbsp;</td>
          <td style="border:1px solid #000000;padding:1.5px 6px;text-align:right;line-height:1.15;">&nbsp;</td>
          <td style="border:1px solid #000000;padding:1.5px 4px;text-align:center;line-height:1.15;">&nbsp;</td>
        </tr>`;
    }
    const hasAmount = item.amount !== null && item.amount !== undefined && Number.isFinite(item.amount);
    const parts = hasAmount ? splitBahtSatang(item.amount as number) : null;
    const descWeight = item.isHeader ? 'font-weight:700;' : '';
    return `
      <tr style="height:${rowHeightPx}px;">
        <td style="border:1px solid #000000;padding:1.5px 7px;text-align:left;color:#000000;font-size:${itemFontSizePx}px;line-height:1.15;${descWeight}white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
          ${escapeHtml(item.description)}
        </td>
        <td style="border:1px solid #000000;padding:1.5px 6px;text-align:right;color:#000000;font-size:${itemFontSizePx}px;line-height:1.15;font-variant-numeric:tabular-nums;white-space:nowrap;">
          ${parts ? escapeHtml(parts.baht) : '&nbsp;'}
        </td>
        <td style="border:1px solid #000000;padding:1.5px 4px;text-align:center;color:#000000;font-size:${itemFontSizePx}px;line-height:1.15;font-variant-numeric:tabular-nums;white-space:nowrap;">
          ${parts ? escapeHtml(parts.satang) : '&nbsp;'}
        </td>
      </tr>`;
  }).join('');

  const sigCell = (label: string) => `
    <td style="border:1px solid #000000;padding:6px 8px 5px 8px;vertical-align:bottom;height:52px;width:33.333%;">
      <div style="display:flex;align-items:flex-end;gap:3px;font-size:10.5px;font-weight:700;color:#000000;margin-bottom:6px;">
        <span style="white-space:nowrap;">${label}</span>
        <span style="flex:1;border-bottom:1px dotted #000000;margin-bottom:2px;"></span>
      </div>
      <div style="text-align:center;font-size:9.5px;color:#000000;letter-spacing:0.3px;">
        ............/............/............
      </div>
    </td>`;

  return `
    <div style="width:100%;font-family:'Sarabun','Prompt',sans-serif;color:#000000;background:#FFFFFF;">
      <div style="text-align:right;font-size:9.5px;font-weight:700;color:#000000;margin-bottom:2px;letter-spacing:0.2px;">
        AC.01_041202
      </div>

      <div style="border:1.5px solid #000000;">
        <table style="width:100%;border-collapse:collapse;table-layout:fixed;">
          <colgroup>
            <col style="width:72%;" />
            <col style="width:21%;" />
            <col style="width:7%;" />
          </colgroup>
          <tbody>
            <!-- Row 1: บริษัท / ใบสำคัญ / [ ] รับ / [✓] จ่าย -->
            <tr>
              <td colspan="3" style="border-bottom:1px solid #000000;padding:4px 8px;">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                  <div style="display:flex;align-items:baseline;gap:5px;min-width:0;flex:1;">
                    <span style="font-size:11.5px;font-weight:700;white-space:nowrap;">บริษัท :</span>
                    <span style="font-size:12px;font-weight:700;color:#000000;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(companyName)}</span>
                  </div>

                  <div style="display:flex;align-items:center;gap:16px;flex-shrink:0;padding-right:16px;">
                    <span style="font-size:14px;font-weight:700;letter-spacing:0.2px;">ใบสำคัญ</span>

                    <div style="display:flex;flex-direction:column;gap:2.5px;">
                      <div style="display:flex;align-items:center;gap:6px;">
                        <span style="display:inline-flex;align-items:center;justify-content:center;width:18px;height:13px;border:1px solid #000000;background:#FFFFFF;"></span>
                        <span style="font-size:11px;font-weight:700;line-height:1;">รับ</span>
                      </div>
                      <div style="display:flex;align-items:center;gap:6px;">
                        <span style="display:inline-flex;align-items:center;justify-content:center;width:18px;height:13px;border:1px solid #000000;background:#FFFFFF;font-size:11.5px;font-weight:800;line-height:1;">&#10003;</span>
                        <span style="font-size:11px;font-weight:700;line-height:1;">จ่าย</span>
                      </div>
                    </div>
                  </div>
                </div>
              </td>
            </tr>

            <!-- Row 2: สำหรับ : | เลขที่................ -->
            <tr style="height:23px;">
              <td style="border-right:1px solid #000000;border-bottom:1px solid #000000;padding:2px 8px;font-size:11px;font-weight:700;">
                <span>สำหรับ :</span>
                ${forText ? `<span style="font-weight:600;margin-left:6px;">${escapeHtml(forText)}</span>` : ''}
              </td>
              <td colspan="2" style="border-bottom:1px solid #000000;padding:2px 8px;font-size:11px;font-weight:700;">
                <div style="display:flex;align-items:flex-end;gap:4px;">
                  <span style="white-space:nowrap;">เลขที่</span>
                  <span style="flex:1;border-bottom:1px dotted #000000;text-align:center;font-weight:600;min-height:14px;line-height:13px;">${escapeHtml(voucherNo)}</span>
                </div>
              </td>
            </tr>

            <!-- Row 3: การเงิน | วันที่................ -->
            <tr style="height:23px;">
              <td style="border-right:1px solid #000000;border-bottom:1px solid #000000;padding:2px 8px;text-align:center;font-size:11.5px;font-weight:700;">
                การเงิน
              </td>
              <td colspan="2" style="border-bottom:1px solid #000000;padding:2px 8px;font-size:11px;font-weight:700;">
                <div style="display:flex;align-items:flex-end;gap:4px;">
                  <span style="white-space:nowrap;">วันที่</span>
                  <span style="flex:1;border-bottom:1px dotted #000000;text-align:center;font-weight:700;min-height:14px;line-height:13px;font-variant-numeric:tabular-nums;">${escapeHtml(printDateText)}</span>
                </div>
              </td>
            </tr>

            <!-- Row 4: รายการ | จำนวนเงิน -->
            <tr style="height:23px;">
              <td style="border-right:1px solid #000000;border-bottom:1px solid #000000;padding:2px 8px;text-align:center;font-size:11.5px;font-weight:700;">
                รายการ
              </td>
              <td colspan="2" style="border-bottom:1px solid #000000;padding:2px 8px;text-align:center;font-size:11.5px;font-weight:700;">
                จำนวนเงิน
              </td>
            </tr>

            <!-- Item Rows (min 10 rows) -->
            ${itemRowsHtml}

            <!-- Total Row: รวมเงิน (ข้อความภาษาไทย) | ยอดรวมบาท | สตางค์ -->
            <tr style="height:25px;">
              <td style="border:1px solid #000000;padding:2.5px 7px;font-size:11px;font-weight:700;">
                <div style="display:flex;align-items:flex-end;gap:3px;">
                  <span style="white-space:nowrap;">รวมเงิน (</span>
                  <span style="flex:1;border-bottom:1px dotted #000000;text-align:center;font-weight:700;padding:0 4px;line-height:14px;">${escapeHtml(thaiTotalText)}</span>
                  <span style="white-space:nowrap;">)</span>
                </div>
              </td>
              <td style="border:1px solid #000000;padding:2.5px 6px;text-align:right;font-size:11.5px;font-weight:700;font-variant-numeric:tabular-nums;white-space:nowrap;">
                ${escapeHtml(totalParts.baht)}
              </td>
              <td style="border:1px solid #000000;padding:2.5px 4px;text-align:center;font-size:11.5px;font-weight:700;font-variant-numeric:tabular-nums;white-space:nowrap;">
                ${escapeHtml(totalParts.satang)}
              </td>
            </tr>
          </tbody>
        </table>

        <!-- Bottom 2x3 Signature Grid -->
        <table style="width:100%;border-collapse:collapse;table-layout:fixed;margin-top:-1px;">
          <tbody>
            <tr>
              ${sigCell('ผู้เตรียมเอกสาร')}
              ${sigCell('ผู้ตรวจจ่าย')}
              ${sigCell('ผู้รับเงิน')}
            </tr>
            <tr>
              ${sigCell('ผู้ตรวจสอบ')}
              ${sigCell('ผู้จ่ายเงิน')}
              ${sigCell('ผู้อนุมัติ')}
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  `;
}

export async function printCoverSummaryVoucher(
  params: CoverSummaryVoucherParams
): Promise<void> {
  const html = `<!doctype html>
<html lang="th">
<head>
  <meta charset="utf-8" />
  <title>ใบสำคัญจ่าย สรุปปะหน้า (AC.01_041202)</title>
  ${FONT_LINK_TAG}
  <style>
    @page {
      size: A4 portrait;
      margin: 8mm 10mm;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    body {
      margin: 0;
      padding: 0;
      width: 100%;
      font-family: 'Sarabun', 'Prompt', -apple-system, BlinkMacSystemFont, sans-serif;
      color: #000000;
      background: #FFFFFF;
    }
    .half-a4-sheet {
      width: 190mm;
      max-width: 100%;
    }
    tr {
      page-break-inside: avoid;
      break-inside: avoid;
    }
  </style>
</head>
<body>
  <div class="half-a4-sheet">
    ${buildCoverSummaryVoucherInnerHtml(params)}
  </div>
</body>
</html>`;
  await printHtmlInHiddenIframe(html);
}

export async function exportCoverSummaryVoucherPdf(
  params: CoverSummaryVoucherParams
): Promise<void> {
  if (document.fonts?.ready) {
    await document.fonts.ready;
  }

  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
    import('html2canvas'),
    import('jspdf'),
  ]);

  // A4 portrait printable width (190mm at ~96dpi ≈ 720px) rendered at 2x scale
  const CANVAS_WIDTH_PX = 720;
  const host = document.createElement('div');
  host.style.position = 'fixed';
  host.style.left = '-100000px';
  host.style.top = '0';
  host.style.width = `${CANVAS_WIDTH_PX}px`;
  host.style.padding = '4px 0';
  host.style.backgroundColor = '#FFFFFF';
  host.style.color = '#000000';
  host.style.fontFamily = "'Sarabun', 'Prompt', sans-serif";
  host.style.boxSizing = 'border-box';
  host.innerHTML = buildCoverSummaryVoucherInnerHtml(params);

  document.body.appendChild(host);
  try {
    const canvas = await html2canvas(host, {
      scale: 2,
      backgroundColor: '#FFFFFF',
      useCORS: true,
      logging: false,
    });

    // A4 Portrait (210mm × 297mm), printing strictly in the top half-A4 zone (max height ~135mm)
    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pageWidthMm = pdf.internal.pageSize.getWidth(); // 210mm
    const pageHeightMm = pdf.internal.pageSize.getHeight(); // 297mm
    const marginX = 10;
    const marginY = 8;
    const availW = pageWidthMm - marginX * 2; // 190mm
    const halfA4MaxH = pageHeightMm / 2 - marginY - 5; // 135.5mm (top half of A4 portrait)

    const imgW = availW;
    const imgH = (canvas.height * imgW) / canvas.width;
    const imgData = canvas.toDataURL('image/png');

    if (imgH <= halfA4MaxH) {
      pdf.addImage(imgData, 'PNG', marginX, marginY, imgW, imgH);
    } else {
      // Scale proportionally to stay within the top half of A4 portrait
      const scale = halfA4MaxH / imgH;
      const fittedW = imgW * scale;
      const fittedH = halfA4MaxH;
      const offsetX = (pageWidthMm - fittedW) / 2;
      pdf.addImage(imgData, 'PNG', offsetX, marginY, fittedW, fittedH);
    }

    const today = new Date().toISOString().slice(0, 10);
    pdf.save(`ใบสำคัญจ่าย_สรุปปะหน้า_${today}.pdf`);
  } finally {
    if (host.parentNode) {
      host.parentNode.removeChild(host);
    }
  }
}

