export interface PrintableSkuSummaryItem {
  sku: string;
  displayName: string;
  units: number;
  packs: number;
}

export interface PrintableOrderLineItem {
  sku: string;
  displayName: string;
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
  recipientName: string;
  phone: string;
  districtLabel?: string;
  address: string;
  taxInvoiceSummary?: string;
  weekdayOfficeHoursOnly: boolean;
  combinedNote?: string;
  items: PrintableOrderLineItem[];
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
  stopCount: number;
  maxStops?: number;
  totalPacks: number;
  maxPacks?: number;
  totalUnits: number;
  taxInvoiceCount: number;
  skuSummary: PrintableSkuSummaryItem[];
  orders: PrintableDispatchOrderRow[];
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getSlaColor(priority: PrintableDispatchOrderRow['slaPriority']): string {
  switch (priority) {
    case 'critical':
      return '#DC2626';
    case 'due_soon':
      return '#D97706';
    case 'normal':
      return '#16A34A';
    default:
      return '#64748B';
  }
}

function buildOnlineDispatchLandscapeHtml(params: OnlineDispatchLandscapePrintParams): string {
  const printedAt = new Date().toLocaleString('th-TH', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const skuCardsHtml = params.skuSummary
    .map(
      (s) => `
      <div class="sku-item">
        <div class="sku-left">
          <span class="check-box check-box-sm"></span>
          <span class="sku-code">${escapeHtml(s.sku || '-')}</span>
          <span class="sku-name">${escapeHtml(s.displayName)}</span>
        </div>
        <div class="sku-qty">
          <strong>${s.packs.toLocaleString()} แพค</strong>
          <span class="muted">(${s.units} ชุด)</span>
        </div>
      </div>`
    )
    .join('');

  const rowsHtml = params.orders
    .map((ord, idx) => {
      const slaColor = getSlaColor(ord.slaPriority);
      const itemsHtml = ord.items
        .map(
          (it) => `
          <div class="prod-row">
            <div class="prod-left">
              <span class="prod-sku">${escapeHtml(it.sku || '-')}</span>
              <span class="prod-name">${escapeHtml(it.displayName)}</span>
            </div>
            <span class="prod-qty">×${it.quantity}</span>
          </div>`
        )
        .join('');

      const metaTags: string[] = [];
      if (ord.taxInvoiceSummary) {
        metaTags.push(`<span class="tag-tax">${escapeHtml(ord.taxInvoiceSummary)}</span>`);
      }
      if (ord.weekdayOfficeHoursOnly) {
        metaTags.push(`<span class="tag-office">[ส่ง จ.–ศ./เวลาราชการ]</span>`);
      }
      if (ord.combinedNote) {
        metaTags.push(`<span class="tag-note">หมายเหตุ: ${escapeHtml(ord.combinedNote)}</span>`);
      }

      return `
      <tr>
        <td class="col-idx">${idx + 1}</td>
        <td class="col-zip">${escapeHtml(ord.postalCode || '-')}</td>
        <td class="col-order">
          <div class="order-no">${escapeHtml(ord.orderNumber)}</div>
          <div class="order-sub">
            <span>${escapeHtml(ord.platform)}</span>
            <span class="sep">·</span>
            <span style="color:${slaColor};font-weight:700;">${escapeHtml(ord.slaShortLabel)}</span>
          </div>
          <div class="order-meta">
            <span>${escapeHtml(ord.compactOrderTime)}</span>
            ${
              ord.carryoverLabel
                ? `<span class="sep">·</span><span style="color:${
                    ord.carryoverRepeated ? '#DC2626' : '#4338CA'
                  };font-weight:700;">${escapeHtml(ord.carryoverLabel)}</span>`
                : ''
            }
          </div>
        </td>
        <td class="col-recipient">
          <div class="rec-line">
            <span class="rec-name">${escapeHtml(ord.recipientName || '-')}</span>
            <span class="rec-phone">${escapeHtml(ord.phone || '-')}</span>
            ${
              ord.districtLabel
                ? `<span class="rec-district">${escapeHtml(ord.districtLabel)}</span>`
                : ''
            }
          </div>
          <div class="rec-addr">${escapeHtml(ord.address || '-')}</div>
          ${metaTags.length > 0 ? `<div class="rec-tags">${metaTags.join(' ')}</div>` : ''}
        </td>
        <td class="col-items">${itemsHtml || '-'}</td>
        <td class="col-packs">
          <div class="packs-main">${ord.totalPacks.toLocaleString()} แพค</div>
          <div class="packs-sub">${ord.totalQuantity} ชุด</div>
        </td>
        <td class="col-done">
          <span class="check-box">${ord.isCompleted ? '✓' : ''}</span>
        </td>
      </tr>`;
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="th">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(params.title)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Prompt:wght@400;500;600;700&display=swap" rel="stylesheet" />
  <style>
    @page {
      size: A4 landscape;
      margin: 8mm 10mm;
    }

    * {
      box-sizing: border-box;
    }

    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #0F172A;
      font-family: 'Prompt', 'Sarabun', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      font-size: 10.5px;
      line-height: 1.32;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }

    .doc-header {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 12px;
      border-bottom: 1.5px solid #0F172A;
      padding-bottom: 6px;
      margin-bottom: 8px;
    }

    .doc-title {
      font-size: 14px;
      font-weight: 700;
      color: #0F172A;
      line-height: 1.25;
    }

    .doc-sub {
      font-size: 10.5px;
      color: #475569;
      margin-top: 2px;
    }

    .doc-vehicle {
      font-size: 10.5px;
      font-weight: 600;
      color: #1E293B;
      margin-top: 2px;
    }

    .doc-metrics {
      text-align: right;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      font-size: 10.5px;
      color: #334155;
    }

    .doc-metrics strong {
      color: #0F172A;
    }

    .doc-metrics .accent {
      color: #1D4ED8;
      font-size: 11.5px;
    }

    .doc-metrics .tax-alert {
      color: #1D4ED8;
      font-weight: 700;
      margin-top: 1px;
    }

    .sku-box {
      background: #F8FAFC;
      border: 1px solid #CBD5E1;
      border-radius: 6px;
      padding: 6px 8px;
      margin-bottom: 8px;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .sku-box-title {
      font-size: 10.5px;
      font-weight: 700;
      color: #1E293B;
      margin-bottom: 5px;
      display: flex;
      justify-content: space-between;
      align-items: center;
    }

    .sku-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 4px 8px;
    }

    .sku-item {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      background: #FFFFFF;
      border: 1px solid #E2E8F0;
      border-radius: 4px;
      padding: 3px 6px;
      min-width: 0;
    }

    .sku-left {
      display: flex;
      align-items: center;
      gap: 4px;
      min-width: 0;
      flex: 1;
    }

    .sku-code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 9.5px;
      font-weight: 700;
      color: #0F172A;
      flex-shrink: 0;
    }

    .sku-name {
      font-size: 10px;
      color: #334155;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .sku-qty {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      flex-shrink: 0;
      font-size: 10px;
      color: #1D4ED8;
    }

    .sku-qty .muted {
      color: #64748B;
      font-weight: 400;
      font-size: 9px;
      margin-left: 2px;
    }

    table.dispatch-table {
      width: 100%;
      border-collapse: collapse;
      border: 1px solid #CBD5E1;
      table-layout: fixed;
      font-variant-numeric: tabular-nums;
    }

    table.dispatch-table thead {
      display: table-header-group;
    }

    table.dispatch-table th {
      background: #F1F5F9;
      color: #334155;
      font-size: 10px;
      font-weight: 700;
      text-align: left;
      padding: 4.5px 5px;
      border-bottom: 1px solid #94A3B8;
      border-right: 1px solid #CBD5E1;
      white-space: nowrap;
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
      padding: 4px 5px;
      border-bottom: 1px solid #E2E8F0;
      border-right: 1px solid #E2E8F0;
      vertical-align: top;
      word-wrap: break-word;
      overflow-wrap: anywhere;
    }

    table.dispatch-table tbody tr:nth-child(even) {
      background: #FAFAFC;
    }

    .col-idx {
      width: 24px;
      text-align: center !important;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      color: #64748B;
      font-size: 10px;
    }

    .col-zip {
      width: 44px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-weight: 700;
      color: #1D4ED8;
      white-space: nowrap;
    }

    .col-order {
      width: 132px;
    }

    .order-no {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 10px;
      font-weight: 700;
      color: #0F172A;
      line-height: 1.2;
    }

    .order-sub {
      font-size: 9.5px;
      color: #475569;
      margin-top: 1px;
      line-height: 1.2;
    }

    .order-meta {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 9px;
      color: #64748B;
      margin-top: 1px;
      line-height: 1.2;
    }

    .sep {
      color: #CBD5E1;
      margin: 0 2px;
    }

    .col-recipient {
      width: 36%;
    }

    .rec-line {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: 2px 6px;
      line-height: 1.22;
    }

    .rec-name {
      font-weight: 700;
      color: #0F172A;
    }

    .rec-phone {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 10px;
      font-weight: 600;
      color: #1D4ED8;
      white-space: nowrap;
    }

    .rec-district {
      font-size: 9.5px;
      color: #64748B;
    }

    .rec-addr {
      font-size: 9.8px;
      color: #334155;
      margin-top: 1.5px;
      line-height: 1.28;
    }

    .rec-tags {
      margin-top: 2px;
      display: flex;
      flex-wrap: wrap;
      gap: 2px 6px;
      font-size: 9.2px;
      line-height: 1.25;
    }

    .tag-tax {
      color: #1D4ED8;
      font-weight: 700;
    }

    .tag-office {
      color: #B45309;
      font-weight: 700;
    }

    .tag-note {
      color: #92400E;
      background: #FFFBEB;
      padding: 0 4px;
      border-radius: 3px;
    }

    .col-items {
      width: 26%;
    }

    .prod-row {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 6px;
      line-height: 1.28;
      margin-bottom: 1.5px;
    }

    .prod-row:last-child {
      margin-bottom: 0;
    }

    .prod-left {
      display: flex;
      align-items: baseline;
      gap: 4px;
      min-width: 0;
      flex: 1;
    }

    .prod-sku {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 9px;
      font-weight: 600;
      color: #64748B;
      flex-shrink: 0;
    }

    .prod-name {
      font-size: 10px;
      font-weight: 500;
      color: #0F172A;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .prod-qty {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 10px;
      font-weight: 700;
      color: #1E293B;
      flex-shrink: 0;
      white-space: nowrap;
    }

    .col-packs {
      width: 58px;
      text-align: right !important;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      white-space: nowrap;
    }

    .packs-main {
      font-weight: 700;
      color: #1D4ED8;
      font-size: 10.5px;
      line-height: 1.2;
    }

    .packs-sub {
      font-size: 9px;
      color: #64748B;
      margin-top: 1px;
    }

    .col-done {
      width: 40px;
      text-align: center !important;
      vertical-align: middle !important;
    }

    .check-box {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 14px;
      height: 14px;
      border: 1.2px solid #64748B;
      border-radius: 3px;
      font-size: 10px;
      font-weight: 700;
      color: #16A34A;
      background: #FFFFFF;
    }

    .check-box-sm {
      width: 11px;
      height: 11px;
      border-color: #94A3B8;
      flex-shrink: 0;
    }

    .doc-footer {
      margin-top: 14px;
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 24px;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .sig-col {
      text-align: center;
      padding-top: 22px;
    }

    .sig-line {
      border-top: 1px solid #94A3B8;
      padding-top: 4px;
      font-size: 10px;
      font-weight: 600;
      color: #334155;
    }

    .sig-meta {
      font-size: 9px;
      color: #64748B;
      margin-top: 2px;
    }

    .print-stamp {
      margin-top: 8px;
      text-align: right;
      font-size: 8.8px;
      color: #94A3B8;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
  </style>
</head>
<body>
  <div class="doc-header">
    <div>
      <div class="doc-title">${escapeHtml(params.title)}</div>
      <div class="doc-sub">รอบวันที่: ${escapeHtml(params.planDateLabel)} · ${escapeHtml(params.subtitle)}</div>
      ${
        params.vehiclePlate || params.driverName
          ? `<div class="doc-vehicle">รถจัดส่ง: ${escapeHtml(params.vehiclePlate || '-')} · พนักงานขับรถ: ${escapeHtml(params.driverName || '-')}</div>`
          : ''
      }
    </div>
    <div class="doc-metrics">
      <div>จุดส่ง: <strong>${params.stopCount}${params.maxStops ? ` / ${params.maxStops}` : ''}</strong> จุด</div>
      <div>รวมแพคจริง: <strong class="accent">${params.totalPacks.toLocaleString()}${params.maxPacks ? ` / ${params.maxPacks.toLocaleString()}` : ''}</strong> แพค (${params.totalUnits} ชุด)</div>
      ${
        params.taxInvoiceCount > 0
          ? `<div class="tax-alert">ต้องแนบใบกำกับภาษี ${params.taxInvoiceCount} ชุด</div>`
          : ''
      }
    </div>
  </div>

  <div class="sku-box">
    <div class="sku-box-title">
      <span>ใบเบิกสินค้าขึ้นรถรวมตาม SKU (ยอดแพคจริง)</span>
      <span style="font-weight:500;color:#64748B;font-size:9.5px;">ติ๊กช่องหน้ารหัสเมื่อขึ้นของครบ</span>
    </div>
    <div class="sku-grid">${skuCardsHtml}</div>
  </div>

  <table class="dispatch-table">
    <thead>
      <tr>
        <th class="col-idx">#</th>
        <th class="col-zip">ปณ.</th>
        <th class="col-order">ออเดอร์ / SLA</th>
        <th class="col-recipient">ผู้รับ / ที่อยู่จัดส่ง</th>
        <th class="col-items">สินค้า</th>
        <th class="col-packs">แพค</th>
        <th class="col-done">ส่งแล้ว</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
    </tbody>
  </table>

  <div class="doc-footer">
    <div class="sig-col">
      <div class="sig-line">ผู้เบิกสินค้า / พนักงานขับรถ</div>
      <div class="sig-meta">วันที่ ......../......../........</div>
    </div>
    <div class="sig-col">
      <div class="sig-line">ผู้จัดเตรียม / จ่ายสินค้า (คลัง)</div>
      <div class="sig-meta">วันที่ ......../......../........</div>
    </div>
    <div class="sig-col">
      <div class="sig-line">ผู้ตรวจสอบ / ปล่อยรถ</div>
      <div class="sig-meta">วันที่ ......../......../........</div>
    </div>
  </div>

  <div class="print-stamp">พิมพ์เมื่อ ${escapeHtml(printedAt)} · A4 แนวนอน</div>
</body>
</html>`;
}

/**
 * Prints the online warehouse pick-list & truck dispatch sheet in A4 Landscape
 * using an isolated hidden iframe so only the document prints (safe inside sandboxed iframes).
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
