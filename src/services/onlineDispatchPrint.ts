export interface PrintableProductSummaryItem {
  displayName: string;
  skus: string[];
  units: number;
  packs: number;
}

export interface PrintableOrderProductLine {
  displayName: string;
  skus: string[];
  quantity: number;
  totalPacks: number;
}

export interface PrintableDispatchOrderRow {
  postalCode: string;
  orderNumber: string;
  platform: string;
  slaShortLabel: string;
  slaPriority: 'critical' | 'due_soon' | 'normal' | 'unknown';
  compactOrderTime: string;
  carryoverLabel?: string;
  carryoverRepeated?: boolean;
  carryoverReason?: string;
  recipientName: string;
  phone: string;
  districtLabel?: string;
  address: string;
  taxInvoiceSummary?: string;
  weekdayOfficeHoursOnly: boolean;
  combinedNote?: string;
  items: PrintableOrderProductLine[];
  totalPacks: number;
  totalQuantity: number;
  isCompleted: boolean;
}

export interface OnlineDispatchLandscapePrintParams {
  title: string;
  planDateLabel: string;
  subtitle: string;
  vehiclePlate?: string;
  driverName?: string;
  preparerName?: string;
  stopCount: number;
  maxStops?: number;
  totalPacks: number;
  maxPacks?: number;
  totalUnits: number;
  taxInvoiceCount: number;
  productSummary: PrintableProductSummaryItem[];
  orders: PrintableDispatchOrderRow[];
}

/**
 * Compacts verbose Thai shipping addresses into a concise, 100% legible format
 * without cutting off house numbers, buildings, sois, or streets.
 */
export function compactThaiAddress(
  address?: string,
  districtLabel?: string,
  postalCode?: string
): string {
  let text = String(address || '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/,+/g, ' ')
    .trim();

  if (!text || text === '-') {
    return [districtLabel, postalCode && postalCode !== 'MASKED' ? postalCode : '']
      .filter(Boolean)
      .join(' ') || '-';
  }

  // Strip country boilerplate
  text = text
    .replace(/\bThailand\b/gi, '')
    .replace(/ประเทศไทย/g, '')
    // Unambiguous standard Thai address abbreviations
    .replace(/กรุงเทพมหานคร/g, 'กทม.')
    .replace(/กรุงเทพฯ/g, 'กทม.')
    .replace(/จังหวัด\s*/g, 'จ.')
    .replace(/อำเภอ\s*/g, 'อ.')
    .replace(/ตำบล\s*/g, 'ต.')
    .replace(/ถนน\s*/g, 'ถ.')
    .replace(/ซอย\s*/g, 'ซ.')
    .replace(/หมู่บ้าน\s*/g, 'มบ.')
    .replace(/หมู่ที่\s*/g, 'ม.')
    .replace(/อาคาร\s*/g, 'อาค.')
    .replace(/คอนโดมิเนียม\s*/g, 'คอนโด')
    .replace(/\s+/g, ' ')
    .trim();

  const cleanDistrict = String(districtLabel || '')
    .replace(/กรุงเทพมหานคร/g, 'กทม.')
    .replace(/อำเภอ\s*/g, 'อ.')
    .replace(/เขต\s*/g, '')
    .trim();

  if (cleanDistrict && !text.includes(cleanDistrict)) {
    text = `${text} ${cleanDistrict}`;
  }

  const cleanZip = String(postalCode || '').trim();
  if (cleanZip && cleanZip !== 'MASKED' && /^\d{5}$/.test(cleanZip) && !text.includes(cleanZip)) {
    text = `${text} ${cleanZip}`;
  }

  return text.replace(/\s+/g, ' ').trim();
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getDensityTier(orderCount: number): 'comfort' | 'compact' | 'ultra' {
  if (orderCount >= 31) return 'ultra';
  if (orderCount >= 23) return 'compact';
  return 'comfort';
}

const TOTAL_EMBLEM_SVG = `<svg viewBox="14 14 228 228" class="doc-logo" fill="none" xmlns="http://www.w3.org/2000/svg" aria-label="TOTAL Foods &amp; Beverage Logo">
  <defs>
    <clipPath id="dispatch-total-clip">
      <circle cx="128" cy="128" r="95" />
    </clipPath>
  </defs>
  <circle cx="128" cy="128" r="102" fill="#ffffff" stroke="#1D5297" stroke-width="17" />
  <g clip-path="url(#dispatch-total-clip)">
    <rect x="0" y="0" width="256" height="256" fill="#ffffff" />
    <circle cx="104" cy="85" r="14" fill="#5A88B7" />
    <path d="M 110 100 C 136 68, 174 76, 193 103 C 208 123, 204 156, 189 176 C 174 196, 136 198, 113 186 C 90 175, 94 122, 110 100 Z" fill="#1B75BC" />
    <path d="M 48 110 C 63 99, 86 103, 105 122 C 132 149, 170 145, 185 176 C 166 206, 120 218, 86 210 C 55 202, 40 167, 44 133 C 46 122, 47 114, 48 110 Z" fill="#12376A" />
    <path d="M 105 122 C 124 110, 151 114, 166 133 C 180 151, 185 176, 166 195 C 147 210, 116 206, 105 191 C 86 166, 91 136, 105 122 Z" fill="#174E93" opacity="0.85" />
  </g>
</svg>`;

function measureVisualChars(text: string): number {
  return String(text || '')
    .replace(/[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/g, '')
    .trim().length;
}

function clampNum(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function computeFittedColumnWidths(
  orders: PrintableDispatchOrderRow[],
  density: 'comfort' | 'compact' | 'ultra'
) {
  const pagePx = 1075;
  const monoCharPx = density === 'ultra' ? 5.25 : density === 'compact' ? 5.7 : 6.2;
  const textCharPx = density === 'ultra' ? 5.25 : density === 'compact' ? 5.7 : 6.2;
  const cellPadPx = density === 'ultra' ? 7 : density === 'compact' ? 8 : 10;

  let maxOrderChars = 9; // 'เลขออเดอร์'
  let maxPhoneChars = 8; // 'เบอร์โทร'
  let maxItemChars = 8; // 'ชื่อสินค้า'
  let maxPackChars = 3; // 'แพค'

  for (const ord of orders) {
    const orderLen =
      measureVisualChars(ord.orderNumber) + (ord.slaPriority === 'critical' ? 3.5 : 0);
    if (orderLen > maxOrderChars) maxOrderChars = orderLen;

    const phoneLen = measureVisualChars(ord.phone || '-');
    if (phoneLen > maxPhoneChars) maxPhoneChars = phoneLen;

    const multi = ord.items.length > 1;
    for (const it of ord.items) {
      const itemLen = measureVisualChars(it.displayName) + (multi ? 2 : 0);
      if (itemLen > maxItemChars) maxItemChars = itemLen;
      const packLen = String(it.totalPacks.toLocaleString()).length;
      if (packLen > maxPackChars) maxPackChars = packLen;
    }
    const totalPackLen = String(ord.totalPacks.toLocaleString()).length;
    if (totalPackLen > maxPackChars) maxPackChars = totalPackLen;
  }

  const idxPct = 2.4;
  const orderPct = Number(
    clampNum(((maxOrderChars * monoCharPx + cellPadPx + 6) / pagePx) * 100, 8.2, 17.5).toFixed(2)
  );
  const phonePct = Number(
    clampNum(((maxPhoneChars * monoCharPx + cellPadPx + 6) / pagePx) * 100, 6.0, 9.8).toFixed(2)
  );
  const itemsPct = Number(
    clampNum(((maxItemChars * textCharPx + cellPadPx + 8) / pagePx) * 100, 8.2, 23.5).toFixed(2)
  );
  const packsPct = Number(
    clampNum(((Math.max(34, maxPackChars * monoCharPx + cellPadPx + 8)) / pagePx) * 100, 3.4, 5.0).toFixed(2)
  );
  const donePct = 3.2;
  const recipientPct = 10.2;
  let notesPct = 12.5;
  let addressPct = Number(
    (100 - idxPct - orderPct - recipientPct - phonePct - itemsPct - packsPct - notesPct - donePct).toFixed(2)
  );
  if (addressPct < 22.0) {
    const deficit = 22.0 - addressPct;
    notesPct = Math.max(9.5, Number((notesPct - deficit).toFixed(2)));
    addressPct = Number(
      (100 - idxPct - orderPct - recipientPct - phonePct - itemsPct - packsPct - notesPct - donePct).toFixed(2)
    );
  }

  return {
    idxPct,
    orderPct,
    recipientPct,
    phonePct,
    addressPct,
    itemsPct,
    packsPct,
    notesPct,
    donePct,
  };
}

function buildOnlineDispatchLandscapeHtml(params: OnlineDispatchLandscapePrintParams): string {
  const printedAt = new Date().toLocaleString('th-TH', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });

  const density = getDensityTier(params.orders.length);
  const colWidths = computeFittedColumnWidths(params.orders, density);

  // Ultra-compact inline pick-list chips (grouped by product name)
  const productChipsHtml = params.productSummary
    .map(
      (p) => `
      <span class="sku-chip">
        <span class="check-box check-box-xs"></span>
        <span class="sku-name">${escapeHtml(p.displayName)}</span>
        <strong class="sku-packs">${p.packs.toLocaleString()} แพค</strong>
      </span>`
    )
    .join('');

  const rowsHtml = params.orders
    .map((ord, idx) => {
      // Multi-SKU orders render each SKU on its own clearly separated line, aligned 1-to-1 with pack counts
      const multiProduct = ord.items.length > 1;
      const itemsHtml =
        ord.items.length > 0
          ? multiProduct
            ? `<div class="prod-stack">${ord.items
                .map(
                  (it) =>
                    `<div class="prod-line" title="${escapeHtml(it.displayName)}"><span class="prod-bullet">•</span> ${escapeHtml(
                      it.displayName
                    )}</div>`
                )
                .join('')}</div>`
            : `<div class="prod-line" title="${escapeHtml(ord.items[0].displayName)}">${escapeHtml(
                ord.items[0].displayName
              )}</div>`
          : '<span class="muted-dash">-</span>';

      const packsHtml =
        multiProduct && ord.items.length > 0
          ? `<div class="pack-stack">${ord.items
              .map((it) => `<div class="pack-line">${it.totalPacks.toLocaleString()}</div>`)
              .join('')}</div>`
          : ord.totalPacks.toLocaleString();

      // Single-line flowing inline notes + tax invoice + carryover count only (no route/reason details)
      const noteSpans: string[] = [];
      if (ord.taxInvoiceSummary) {
        noteSpans.push(`<span class="tag-tax">${escapeHtml(ord.taxInvoiceSummary)}</span>`);
      }
      if (ord.carryoverLabel) {
        noteSpans.push(
          `<span class="${ord.carryoverRepeated ? 'flag-crit' : 'tag-carry'}">[${escapeHtml(
            ord.carryoverLabel
          )}]</span>`
        );
      }
      if (ord.weekdayOfficeHoursOnly) {
        noteSpans.push(`<span class="tag-office">[จ-ศ]</span>`);
      }
      if (ord.combinedNote) {
        noteSpans.push(`<span class="tag-note">${escapeHtml(ord.combinedNote)}</span>`);
      }

      // Concise inline urgency tag next to order number (carryover moved to notes column)
      const orderFlags: string[] = [];
      if (ord.slaPriority === 'critical') {
        orderFlags.push(`<span class="flag-crit">ด่วน</span>`);
      }

      const compactAddr = compactThaiAddress(ord.address, ord.districtLabel, ord.postalCode);

      return `
      <tr class="${multiProduct ? 'row-multi-sku' : ''}">
        <td class="col-idx">${idx + 1}</td>
        <td class="col-order">
          <span class="order-no">${escapeHtml(ord.orderNumber)}</span>${
            orderFlags.length > 0 ? ` ${orderFlags.join(' ')}` : ''
          }
        </td>
        <td class="col-recipient">${escapeHtml(ord.recipientName || '-')}</td>
        <td class="col-phone">${escapeHtml(ord.phone || '-')}</td>
        <td class="col-address" title="${escapeHtml(compactAddr)}">${escapeHtml(compactAddr)}</td>
        <td class="col-items">${itemsHtml}</td>
        <td class="col-packs">${packsHtml}</td>
        <td class="col-notes">${
          noteSpans.length > 0 ? noteSpans.join('<span class="sep"> · </span>') : '<span class="muted-dash">-</span>'
        }</td>
        <td class="col-done"><span class="check-box">${ord.isCompleted ? '✓' : ''}</span></td>
      </tr>`;
    })
    .join('');

  // Dynamic density tokens calibrated for high legibility while fitting up to 35 orders on 1 A4 landscape page (297x210mm)
  const densityCss =
    density === 'ultra'
      ? `
      @page { size: A4 landscape; margin: 4.5mm 5mm; }
      html, body { font-size: 8.7px; line-height: 1.13; }
      .doc-header { padding-bottom: 4px; margin-bottom: 4px; }
      .doc-logo { width: 31px; height: 31px; }
      .doc-title { font-size: 14px; }
      .doc-meta-line { font-size: 9.8px; }
      .doc-date-right { font-size: 10.8px; }
      .sku-strip { padding: 3.5px 6px; margin-top: 4.5px; gap: 2.5px 7px; }
      .sku-strip-label, .sku-chip { font-size: 9px; }
      table.dispatch-table th { font-size: 8.6px; padding: 2.3px 3px; }
      table.dispatch-table td { font-size: 8.7px; padding: 1.6px 3px; line-height: 1.13; }
      .order-no, .col-phone { font-size: 8.5px; }
      .col-packs { font-size: 9.4px; }
      .check-box { width: 11px; height: 11px; font-size: 8.5px; }
      .check-box-xs { width: 9.5px; height: 9.5px; }
      .doc-footer { margin-top: 8px; padding-top: 10px; font-size: 9.8px; }
      .sig-role { font-size: 10.5px; }
    `
      : density === 'compact'
      ? `
      @page { size: A4 landscape; margin: 5mm 5.5mm; }
      html, body { font-size: 9.5px; line-height: 1.16; }
      .doc-header { padding-bottom: 4.5px; margin-bottom: 5px; }
      .doc-logo { width: 34px; height: 34px; }
      .doc-title { font-size: 15px; }
      .doc-meta-line { font-size: 10.5px; }
      .doc-date-right { font-size: 11.5px; }
      .sku-strip { padding: 4px 7px; margin-top: 5px; gap: 3px 8px; }
      .sku-strip-label, .sku-chip { font-size: 9.8px; }
      table.dispatch-table th { font-size: 9.3px; padding: 2.8px 3.5px; }
      table.dispatch-table td { font-size: 9.4px; padding: 2.2px 3.5px; line-height: 1.16; }
      .order-no, .col-phone { font-size: 9.2px; }
      .col-packs { font-size: 10.2px; }
      .check-box { width: 12px; height: 12px; font-size: 9px; }
      .check-box-xs { width: 10px; height: 10px; }
      .doc-footer { margin-top: 10px; padding-top: 12px; font-size: 10.6px; }
      .sig-role { font-size: 11.4px; }
    `
      : `
      @page { size: A4 landscape; margin: 5.5mm 6mm; }
      html, body { font-size: 10.4px; line-height: 1.22; }
      .doc-header { padding-bottom: 5px; margin-bottom: 6px; }
      .doc-logo { width: 38px; height: 38px; }
      .doc-title { font-size: 16.5px; }
      .doc-meta-line { font-size: 11.5px; }
      .doc-date-right { font-size: 12.5px; }
      .sku-strip { padding: 5px 8px; margin-top: 6px; gap: 4px 10px; }
      .sku-strip-label, .sku-chip { font-size: 10.6px; }
      table.dispatch-table th { font-size: 10px; padding: 3.5px 4px; }
      table.dispatch-table td { font-size: 10.2px; padding: 2.8px 4px; line-height: 1.22; }
      .order-no, .col-phone { font-size: 10px; }
      .col-packs { font-size: 11px; }
      .check-box { width: 13px; height: 13px; font-size: 9.5px; }
      .check-box-xs { width: 11px; height: 11px; }
      .doc-footer { margin-top: 12px; padding-top: 14px; font-size: 11.6px; }
      .sig-role { font-size: 12.5px; }
    `;

  const vehicleInfoParts: string[] = [];
  if (params.vehiclePlate) vehicleInfoParts.push(`รถ: ${params.vehiclePlate}`);
  if (params.driverName) vehicleInfoParts.push(`คนขับ: ${params.driverName}`);
  const cleanPreparerName = String(params.preparerName || '').trim();
  const cleanDriverName = String(params.driverName || '').trim();

  return `<!DOCTYPE html>
<html lang="th">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(params.title)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Prompt:wght@500;600;700;800&display=swap" rel="stylesheet" />
  <style>
    * {
      box-sizing: border-box;
    }

    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #000000;
      font-weight: 600;
      font-family: 'Prompt', 'Sarabun', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }

    /* Compact 2-Row Document Header (Logo + Title/Details left, Date top-right) */
    .doc-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      border-bottom: 1.6px solid #000000;
    }

    .doc-brand-group {
      display: flex;
      align-items: center;
      gap: 7px;
      min-width: 0;
    }

    .doc-logo {
      flex-shrink: 0;
      display: block;
    }

    .doc-left {
      display: flex;
      flex-direction: column;
      gap: 2px;
      min-width: 0;
    }

    .doc-title {
      font-weight: 800;
      color: #000000;
      line-height: 1.2;
    }

    .doc-meta-line {
      color: #000000;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      line-height: 1.25;
    }

    .doc-meta-line strong {
      color: #000000;
      font-weight: 800;
    }

    .doc-meta-line .accent {
      color: #000000;
      font-weight: 800;
    }

    .doc-meta-line .tax-alert {
      color: #000000;
      font-weight: 800;
    }

    .doc-date-right {
      white-space: nowrap;
      font-weight: 800;
      color: #000000;
      font-variant-numeric: tabular-nums;
      flex-shrink: 0;
      text-align: right;
      align-self: flex-start;
    }

    /* Compact Inline Pick-List Summary Strip (Below Table) */
    .sku-strip {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      background: #F1F5F9;
      border: 1.2px solid #000000;
      border-radius: 4px;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .sku-strip-label {
      font-weight: 800;
      color: #000000;
      white-space: nowrap;
      margin-right: 2px;
    }

    .sku-chip {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      white-space: nowrap;
      font-variant-numeric: tabular-nums;
    }

    .sku-name {
      color: #000000;
      font-weight: 700;
    }

    .sku-packs {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      color: #000000;
      font-weight: 800;
    }

    /* High-Density Single-Line Dispatch Table */
    table.dispatch-table {
      width: 100%;
      border-collapse: collapse;
      border: 1.2px solid #000000;
      table-layout: fixed;
      font-variant-numeric: tabular-nums;
    }

    table.dispatch-table thead {
      display: table-header-group;
    }

    table.dispatch-table th {
      background: #E2E8F0;
      color: #000000;
      font-weight: 800;
      text-align: left;
      border-bottom: 1.2px solid #000000;
      border-right: 1px solid #475569;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    table.dispatch-table th:last-child,
    table.dispatch-table td:last-child {
      border-right: none;
    }

    table.dispatch-table tbody tr {
      break-inside: avoid;
      page-break-inside: avoid;
    }

    table.dispatch-table td {
      border-bottom: 1px solid #64748B;
      border-right: 1px solid #64748B;
      vertical-align: middle;
      color: #000000;
      font-weight: 600;
    }

    table.dispatch-table tbody tr:nth-child(even) {
      background: #F8FAFC;
    }

    /* Dynamically Fitted 9-Column Proportions = 100% of A4 Landscape printable width */
    .col-idx {
      width: ${colWidths.idxPct}%;
      text-align: center !important;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-weight: 700 !important;
      color: #000000 !important;
    }

    .col-order {
      width: ${colWidths.orderPct}%;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .order-no {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-weight: 800;
      color: #000000;
    }

    .flag-crit {
      color: #000000;
      font-weight: 800;
      font-size: 0.92em;
    }

    .flag-carry {
      color: #000000;
      font-weight: 800;
      font-size: 0.92em;
    }

    .col-recipient {
      width: ${colWidths.recipientPct}%;
      font-weight: 700 !important;
      color: #000000 !important;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .col-phone {
      width: ${colWidths.phonePct}%;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-weight: 700 !important;
      color: #000000 !important;
      white-space: nowrap;
      overflow: hidden;
    }

    .col-address {
      width: ${colWidths.addressPct}%;
      color: #000000 !important;
      font-weight: 600;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .col-items {
      width: ${colWidths.itemsPct}%;
      overflow: hidden;
    }

    .prod-stack,
    .pack-stack {
      display: flex;
      flex-direction: column;
    }

    .prod-line {
      font-weight: 700;
      color: #000000;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      line-height: 1.28;
    }

    .prod-stack .prod-line {
      padding: 1px 0;
    }

    .prod-stack .prod-line + .prod-line {
      border-top: 1px dashed #475569;
      margin-top: 1px;
      padding-top: 2px;
    }

    .prod-bullet {
      color: #000000;
      font-weight: 800;
    }

    .col-packs {
      width: ${colWidths.packsPct}%;
      text-align: right !important;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-weight: 800 !important;
      color: #000000 !important;
      white-space: nowrap;
    }

    .pack-stack .pack-line {
      font-size: 0.94em;
      line-height: 1.28;
      padding: 1px 0;
    }

    .pack-stack .pack-line + .pack-line {
      border-top: 1px dashed #475569;
      margin-top: 1px;
      padding-top: 2px;
    }

    .col-notes {
      width: ${colWidths.notesPct}%;
      color: #000000 !important;
      font-weight: 600;
      word-wrap: break-word;
      overflow-wrap: anywhere;
    }

    .tag-tax {
      color: #000000;
      font-weight: 800;
    }

    .tag-office {
      color: #000000;
      font-weight: 800;
    }

    .tag-carry {
      color: #000000;
      font-weight: 800;
    }

    .tag-note {
      color: #000000;
      font-weight: 600;
    }

    .sep {
      color: #000000;
      font-weight: 700;
    }

    .muted-dash {
      color: #000000;
    }

    .col-done {
      width: ${colWidths.donePct}%;
      text-align: center !important;
      vertical-align: middle !important;
    }

    .check-box {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      border: 1.3px solid #000000;
      border-radius: 2px;
      font-weight: 800;
      color: #000000;
      background: #FFFFFF;
      vertical-align: middle;
    }

    .check-box-xs {
      border-color: #000000;
      flex-shrink: 0;
    }

    /* 3-Column Formal Signature Footer */
    .doc-footer {
      color: #000000;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .sig-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 16px;
      align-items: start;
    }

    .sig-box {
      text-align: center;
      line-height: 1.45;
    }

    .sig-line {
      color: #000000;
      font-weight: 600;
      white-space: nowrap;
    }

    .sig-role {
      font-weight: 800;
      color: #000000;
      margin-top: 2px;
    }

    .sig-sub {
      color: #000000;
      font-weight: 700;
    }

    .print-stamp-row {
      margin-top: 4px;
      text-align: right;
      color: #000000;
      font-weight: 600;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 0.88em;
    }

    ${densityCss}
  </style>
</head>
<body>
  <div class="doc-header">
    <div class="doc-brand-group">
      ${TOTAL_EMBLEM_SVG}
      <div class="doc-left">
        <div class="doc-title">${escapeHtml(params.title)}</div>
        <div class="doc-meta-line">
          ${escapeHtml(params.subtitle)}${
            vehicleInfoParts.length > 0 ? ` · ${escapeHtml(vehicleInfoParts.join(' · '))}` : ''
          } · จุดส่ง <strong>${params.stopCount}${params.maxStops ? `/${params.maxStops}` : ''}</strong> · แพคจริง <strong class="accent">${params.totalPacks.toLocaleString()}${
            params.maxPacks ? `/${params.maxPacks.toLocaleString()}` : ''
          }</strong>${
            params.taxInvoiceCount > 0
              ? ` · <span class="tax-alert">ใบกำกับ ${params.taxInvoiceCount} ชุด</span>`
              : ''
          }
        </div>
      </div>
    </div>
    <div class="doc-date-right doc-meta-line">วันที่ ${escapeHtml(params.planDateLabel)}</div>
  </div>

  <table class="dispatch-table">
    <thead>
      <tr>
        <th class="col-idx">#</th>
        <th class="col-order">เลขออเดอร์</th>
        <th class="col-recipient">ผู้รับ</th>
        <th class="col-phone">เบอร์โทร</th>
        <th class="col-address">ที่อยู่จัดส่ง</th>
        <th class="col-items">ชื่อสินค้า</th>
        <th class="col-packs">แพค</th>
        <th class="col-notes">หมายเหตุ / ใบกำกับภาษี</th>
        <th class="col-done">สำเร็จ</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
    </tbody>
  </table>

  <div class="sku-strip">
    <span class="sku-strip-label">ใบเบิกขึ้นรถ:</span>
    ${productChipsHtml}
  </div>

  <div class="doc-footer">
    <div class="sig-grid">
      <div class="sig-box">
        <div class="sig-line">ลงชื่อ ..................................................</div>
        <div class="sig-role">ผู้จัดทำเอกสาร</div>
        <div class="sig-sub">(${escapeHtml(cleanPreparerName || '........................................')})</div>
      </div>
      <div class="sig-box">
        <div class="sig-line">ลงชื่อ ..................................................</div>
        <div class="sig-role">ผู้จ่ายสินค้า/ผู้ตรวจสอบ</div>
        <div class="sig-sub">(วันที่ ....... / ....... / .......)</div>
      </div>
      <div class="sig-box">
        <div class="sig-line">ลงชื่อ ..................................................</div>
        <div class="sig-role">ผู้เบิก/พนักงานขนส่ง</div>
        <div class="sig-sub">(${escapeHtml(cleanDriverName || '........................................')})</div>
      </div>
    </div>
    <div class="print-stamp-row">พิมพ์ ${escapeHtml(printedAt)} · A4 แนวนอน</div>
  </div>
</body>
</html>`;
}

/**
 * Prints the online warehouse pick-list & truck dispatch sheet in A4 Landscape
 * calibrated to fit up to 35 orders on a single A4 page cleanly via hidden iframe.
 */
export async function printOnlineDispatchSheetLandscape(
  params: OnlineDispatchLandscapePrintParams
): Promise<void> {
  const fullHtml = buildOnlineDispatchLandscapeHtml(params);

  return new Promise((resolve, reject) => {
    const iframeId = 'iora-online-dispatch-print-iframe';
    const existing = document.getElementById(iframeId);
    if (existing && existing.parentNode) {
      existing.parentNode.removeChild(existing);
    }

    const iframe = document.createElement('iframe');
    iframe.id = iframeId;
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
          new Promise<void>((r) => window.setTimeout(r, 1200)),
        ])
      : Promise.resolve();

    void fontWait.then(() => {
      window.setTimeout(triggerPrint, 120);
    });
  });
}
