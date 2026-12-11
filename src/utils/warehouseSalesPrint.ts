import type { WarehouseSaleRecord } from '../types';
import { extractDriveFileId, getDriveImageDisplayUrl } from '../services/googleDrive';

const FONT_LINK_TAG =
  '<link href="https://fonts.googleapis.com/css2?family=Prompt:wght@500;600;700&family=Sarabun:wght@400;500;600;700&display=swap" rel="stylesheet">';

export interface ProductSalesSummaryRow {
  key: string;
  productName: string;
  unit: string;
  totalQty: number;
  totalAmount: number;
  billCount: number;
}

export interface PaymentMethodSummaryRow {
  paymentMethod: string;
  billCount: number;
  totalAmount: number;
}

function escapeHtml(val: unknown): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatThaiFullDate(isoDate: string): string {
  const m = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return isoDate || '-';
  const year = Number(m[1]);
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
  return `${day} ${months[monthIdx] || ''} ${year + 543}`;
}

export function formatTimeHHMM(isoOrText?: string): string {
  if (!isoOrText) return '-';
  const d = new Date(isoOrText);
  if (!Number.isNaN(d.getTime())) {
    return d.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
  }
  const match = String(isoOrText).match(/(\d{2}:\d{2})/);
  return match ? match[1] : '-';
}

/**
 * Aggregates counter sales strictly by product name (same product name sums quantity & amount together).
 */
export function aggregateWarehouseSalesByProduct(
  bills: WarehouseSaleRecord[]
): ProductSalesSummaryRow[] {
  const map = new Map<string, ProductSalesSummaryRow & { billIds: Set<string> }>();

  for (const bill of bills) {
    const billKey = bill.id || bill.billNumber;
    for (const item of bill.items || []) {
      const displayName = String(item.productName || 'สินค้า').replace(/\s+/g, ' ').trim();
      if (!displayName) continue;
      const key = displayName.toLowerCase();
      const qty = Math.max(0, Number(item.quantity) || 0);
      const amount =
        Number.isFinite(Number(item.subtotal)) && Number(item.subtotal) >= 0
          ? Number(item.subtotal)
          : Math.round(qty * (Number(item.unitPrice) || 0) * 100) / 100;

      const existing = map.get(key);
      if (existing) {
        existing.totalQty += qty;
        existing.totalAmount = Math.round((existing.totalAmount + amount) * 100) / 100;
        existing.billIds.add(billKey);
        existing.billCount = existing.billIds.size;
      } else {
        const billIds = new Set<string>([billKey]);
        map.set(key, {
          key,
          productName: displayName,
          unit: String(item.unit || 'แพค').trim() || 'แพค',
          totalQty: qty,
          totalAmount: Math.round(amount * 100) / 100,
          billCount: 1,
          billIds,
        });
      }
    }
  }

  return Array.from(map.values())
    .map(({ billIds: _ignored, ...rest }) => rest)
    .sort((a, b) => {
      if (b.totalAmount !== a.totalAmount) return b.totalAmount - a.totalAmount;
      if (b.totalQty !== a.totalQty) return b.totalQty - a.totalQty;
      return a.productName.localeCompare(b.productName, 'th');
    });
}

export function aggregateWarehouseSalesByPayment(
  bills: WarehouseSaleRecord[]
): PaymentMethodSummaryRow[] {
  const map = new Map<string, PaymentMethodSummaryRow>();
  for (const bill of bills) {
    const method = String(bill.paymentMethod || 'เงินสด').trim() || 'เงินสด';
    const existing = map.get(method);
    const net = Math.max(0, Number(bill.netAmount) || 0);
    if (existing) {
      existing.billCount += 1;
      existing.totalAmount = Math.round((existing.totalAmount + net) * 100) / 100;
    } else {
      map.set(method, {
        paymentMethod: method,
        billCount: 1,
        totalAmount: Math.round(net * 100) / 100,
      });
    }
  }
  return Array.from(map.values()).sort((a, b) => b.totalAmount - a.totalAmount);
}

function chunkIntoPages<T>(items: T[], perPage = 4): T[][] {
  const pages: T[][] = [];
  for (let i = 0; i < items.length; i += perPage) {
    pages.push(items.slice(i, i + perPage));
  }
  return pages;
}

function resolveSlipPrintUrls(rawUrl: string): { primary: string; fallback: string } {
  const clean = String(rawUrl || '').trim();
  if (!clean) return { primary: '', fallback: '' };
  const primary = getDriveImageDisplayUrl(clean, 1400) || clean;
  const fileId = extractDriveFileId(clean);
  const fallback = fileId ? `https://lh3.googleusercontent.com/d/${fileId}=w1400` : '';
  return { primary, fallback };
}

async function waitForDocImages(doc: Document): Promise<void> {
  const imgs = Array.from(doc.querySelectorAll('img'));
  if (imgs.length === 0) return;

  await Promise.all(
    imgs.map(
      (img) =>
        new Promise<void>((resolve) => {
          if (img.complete && img.naturalWidth > 0) {
            resolve();
            return;
          }
          let triedFallback = false;
          let finished = false;
          const finish = () => {
            if (finished) return;
            finished = true;
            resolve();
          };
          const handleError = () => {
            const fallbackUrl = img.getAttribute('data-fallback') || '';
            if (!triedFallback && fallbackUrl && img.src !== fallbackUrl) {
              triedFallback = true;
              img.src = fallbackUrl;
              return;
            }
            finish();
          };
          img.addEventListener('load', finish, { once: true });
          img.addEventListener('error', handleError);
          window.setTimeout(finish, 7000);
        })
    )
  );
}

async function printHtmlViaHiddenIframe(html: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.getElementById('warehouse-sales-print-iframe');
    if (existing) existing.remove();

    const iframe = document.createElement('iframe');
    iframe.id = 'warehouse-sales-print-iframe';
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

    void Promise.all([fontWait, waitForDocImages(doc)]).then(() => {
      window.setTimeout(triggerPrint, 200);
    });
  });
}

export async function printWarehouseDailySummaryReport(params: {
  saleDate: string;
  bills: WarehouseSaleRecord[];
  printedBy?: string;
  includeBillList?: boolean;
}): Promise<void> {
  const { saleDate, bills, printedBy = '-', includeBillList = true } = params;
  const productRows = aggregateWarehouseSalesByProduct(bills);
  const paymentRows = aggregateWarehouseSalesByPayment(bills);

  const totalQty = productRows.reduce((s, r) => s + r.totalQty, 0);
  const totalProductAmount = Math.round(productRows.reduce((s, r) => s + r.totalAmount, 0) * 100) / 100;
  const totalDiscount = Math.round(bills.reduce((s, b) => s + (Number(b.discount) || 0), 0) * 100) / 100;
  const totalNetAmount = Math.round(bills.reduce((s, b) => s + (Number(b.netAmount) || 0), 0) * 100) / 100;
  const printedAt = new Date().toLocaleString('th-TH');

  // Collect all bills with attached slips in chronological order (4 slips per A4 page)
  const billsWithSlips = [...bills]
    .filter((b) => Boolean(String(b.slipPhotoUrl || '').trim()))
    .sort((a, b) => {
      const ta = Date.parse(a.soldAt || '') || 0;
      const tb = Date.parse(b.soldAt || '') || 0;
      if (ta !== tb) return ta - tb;
      return String(a.billNumber || '').localeCompare(String(b.billNumber || ''), 'th');
    });
  const slipPages = chunkIntoPages(billsWithSlips, 4);

  const productTableRowsHtml =
    productRows.length > 0
      ? productRows
          .map(
            (row, idx) => `
          <tr>
            <td class="num center">${idx + 1}</td>
            <td>${escapeHtml(row.productName)}</td>
            <td class="num right">${row.totalQty.toLocaleString()} ${escapeHtml(row.unit)}</td>
            <td class="num right bold">฿${row.totalAmount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
          </tr>`
          )
          .join('')
      : `<tr><td colspan="4" class="center muted">ไม่มีรายการขายในวันที่เลือก</td></tr>`;

  const paymentTableRowsHtml =
    paymentRows.length > 0
      ? paymentRows
          .map(
            (row) => `
          <tr>
            <td>${escapeHtml(row.paymentMethod)}</td>
            <td class="num right">${row.billCount.toLocaleString()} บิล</td>
            <td class="num right bold">฿${row.totalAmount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
          </tr>`
          )
          .join('')
      : `<tr><td colspan="3" class="center muted">-</td></tr>`;

  const billListSectionHtml =
    includeBillList && bills.length > 0
      ? `
      <h2>3. รายละเอียดบิลขายประจำวัน (${bills.length.toLocaleString()} บิล)</h2>
      <table>
        <thead>
          <tr>
            <th style="width:110px;">เลขที่บิล</th>
            <th style="width:55px;" class="center">เวลา</th>
            <th style="width:120px;">ลูกค้า</th>
            <th>รายการสินค้า</th>
            <th style="width:105px;">วิธีชำระเงิน</th>
            <th style="width:95px;" class="right">ยอดสุทธิ (บาท)</th>
          </tr>
        </thead>
        <tbody>
          ${bills
            .map((bill) => {
              const itemsHtml = (bill.items || [])
                .map((it) => {
                  const qty = Math.max(0, Number(it.quantity) || 0);
                  const unitPrice = Math.max(0, Number(it.unitPrice) || 0);
                  const lineTotal =
                    Number.isFinite(Number(it.subtotal)) && Number(it.subtotal) >= 0
                      ? Number(it.subtotal)
                      : Math.round(unitPrice * qty * 100) / 100;
                  const unitPriceText = unitPrice.toLocaleString('th-TH', {
                    minimumFractionDigits: unitPrice % 1 === 0 ? 0 : 2,
                    maximumFractionDigits: 2,
                  });
                  const lineTotalText = lineTotal.toLocaleString('th-TH', {
                    minimumFractionDigits: lineTotal % 1 === 0 ? 0 : 2,
                    maximumFractionDigits: 2,
                  });
                  const unitLabel = String(it.unit || '').trim();
                  return `<div class="bill-item-line"><span>${escapeHtml(it.productName)}</span> <span class="num muted">(฿${unitPriceText} × ${qty.toLocaleString()}${unitLabel ? ` ${escapeHtml(unitLabel)}` : ''} = ฿${lineTotalText})</span></div>`;
                })
                .join('');
              return `
              <tr>
                <td class="num">${escapeHtml(bill.billNumber)}</td>
                <td class="num center">${escapeHtml(formatTimeHHMM(bill.soldAt))}</td>
                <td>${escapeHtml(bill.customerName || 'ลูกค้าหน้าโกดัง')}</td>
                <td>${itemsHtml || '<span class="muted">-</span>'}${bill.note ? `<div class="subnote">หมายเหตุ: ${escapeHtml(bill.note)}</div>` : ''}</td>
                <td>${escapeHtml(bill.paymentMethod || 'เงินสด')}${bill.slipPhotoUrl ? ' (แนบสลิป)' : ''}</td>
                <td class="num right bold">฿${(Number(bill.netAmount) || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
              </tr>`;
            })
            .join('')}
        </tbody>
      </table>`
      : '';

  const slipPagesHtml =
    slipPages.length > 0
      ? slipPages
          .map((pageBills, pageIdx) => {
            const startIndex = pageIdx * 4;
            const slotsHtml = Array.from({ length: 4 }, (_, slotIdx) => {
              const bill = pageBills[slotIdx];
              if (!bill) {
                return `<div class="slip-slot slip-slot-empty"></div>`;
              }
              const seq = startIndex + slotIdx + 1;
              const { primary, fallback } = resolveSlipPrintUrls(bill.slipPhotoUrl || '');
              const amountText = `฿${(Number(bill.netAmount) || 0).toLocaleString('th-TH', {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}`;
              const subMeta = [
                bill.customerName || 'ลูกค้าหน้าโกดัง',
                bill.paymentMethod || 'โอนเงิน',
                formatTimeHHMM(bill.soldAt),
              ]
                .filter(Boolean)
                .join(' · ');

              return `
              <div class="slip-slot">
                <div class="slip-img-wrap">
                  <img
                    src="${escapeHtml(primary)}"
                    ${fallback ? `data-fallback="${escapeHtml(fallback)}"` : ''}
                    alt="สลิป ${escapeHtml(bill.billNumber)}"
                    referrerpolicy="no-referrer"
                    loading="eager"
                  />
                </div>
                <div class="slip-caption">
                  <div class="slip-caption-top">
                    <span class="slip-title">#${seq} · ${escapeHtml(bill.billNumber)}</span>
                    <span class="slip-amount num">${escapeHtml(amountText)}</span>
                  </div>
                  <div class="slip-sub">${escapeHtml(subMeta)}</div>
                </div>
              </div>`;
            }).join('');

            return `
            <section class="slip-a4-page">
              <div class="slip-page-header">
                <div>
                  <div class="slip-doc-title">หลักฐานสลิปการโอนเงินแนบท้าย — ขายหน้าโกดัง</div>
                  <div class="slip-doc-sub">
                    วันที่ขาย: <strong>${escapeHtml(formatThaiFullDate(saleDate))}</strong> (${escapeHtml(saleDate)})
                  </div>
                </div>
                <div class="slip-doc-meta">
                  <div class="slip-doc-page">หน้าสลิป ${pageIdx + 1} / ${slipPages.length}</div>
                  <div>รวมทั้งหมด ${billsWithSlips.length.toLocaleString('th-TH')} สลิป (จัดหน้า 4 รูป / แผ่น A4)</div>
                </div>
              </div>
              <div class="slips-grid">
                ${slotsHtml}
              </div>
            </section>`;
          })
          .join('')
      : '';

  const html = `<!doctype html>
<html lang="th">
<head>
  <meta charset="utf-8" />
  <title>รายงานสรุปยอดขายหน้าโกดัง ${escapeHtml(saleDate)}</title>
  ${FONT_LINK_TAG}
  <style>
    @page { size: A4 portrait; margin: 10mm; }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    body {
      font-family: 'Sarabun', 'Prompt', 'Noto Sans Thai', -apple-system, BlinkMacSystemFont, sans-serif;
      color: #0f172a;
      font-size: 12px;
      line-height: 1.45;
      margin: 0;
      background: #ffffff;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid #0f172a;
      padding-bottom: 10px;
      margin-bottom: 14px;
    }
    .header h1 {
      font-size: 18px;
      margin: 0 0 4px 0;
      font-weight: 700;
    }
    .meta {
      font-size: 11px;
      color: #475569;
    }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 8px;
      margin-bottom: 16px;
    }
    .kpi {
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      padding: 8px 10px;
    }
    .kpi-label {
      font-size: 10px;
      color: #475569;
      margin-bottom: 2px;
    }
    .kpi-value {
      font-size: 15px;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
    }
    h2 {
      font-size: 13px;
      font-weight: 700;
      margin: 14px 0 6px 0;
      padding-left: 8px;
      border-left: 3px solid #1d4ed8;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 12px;
    }
    th, td {
      border: 1px solid #cbd5e1;
      padding: 6px 8px;
      vertical-align: top;
    }
    th {
      background: #f8fafc;
      font-weight: 700;
      font-size: 11px;
      text-align: left;
    }
    tfoot td {
      background: #f1f5f9;
      font-weight: 700;
    }
    .num { font-variant-numeric: tabular-nums; }
    .right { text-align: right; }
    .center { text-align: center; }
    .bold { font-weight: 700; }
    .muted { color: #64748b; }
    .subnote { font-size: 10px; color: #475569; margin-top: 2px; }
    .bill-item-line { line-height: 1.4; }
    .bill-item-line + .bill-item-line { margin-top: 2px; }
    .signatures {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 32px;
      margin-top: 28px;
      page-break-inside: avoid;
    }
    .sig-box {
      text-align: center;
      padding-top: 28px;
    }
    .sig-line {
      border-top: 1px solid #475569;
      margin: 0 24px 6px 24px;
    }
    /* Attached Slip Pages (Exact 4-up A4 Portrait Layout) */
    .slip-a4-page {
      width: 100%;
      height: 274mm;
      display: flex;
      flex-direction: column;
      page-break-before: always;
      break-before: page;
      page-break-inside: avoid;
      break-inside: avoid;
      overflow: hidden;
    }
    .slip-page-header {
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      border-bottom: 1.5px solid #0f172a;
      padding-bottom: 3mm;
      margin-bottom: 4mm;
      flex-shrink: 0;
    }
    .slip-doc-title {
      font-family: 'Prompt', 'Sarabun', sans-serif;
      font-size: 14px;
      font-weight: 700;
      color: #0f172a;
      line-height: 1.25;
    }
    .slip-doc-sub {
      font-size: 11px;
      color: #334155;
      margin-top: 1px;
    }
    .slip-doc-meta {
      text-align: right;
      font-size: 10px;
      color: #475569;
      font-variant-numeric: tabular-nums;
    }
    .slip-doc-page {
      font-family: 'Prompt', 'Sarabun', sans-serif;
      font-size: 11.5px;
      font-weight: 700;
      color: #0f172a;
    }
    .slips-grid {
      flex: 1;
      min-height: 0;
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      grid-template-rows: repeat(2, 1fr);
      gap: 4mm;
    }
    .slip-slot {
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      padding: 2.5mm;
      display: flex;
      flex-direction: column;
      min-height: 0;
      overflow: hidden;
      background: #ffffff;
    }
    .slip-slot-empty {
      border-color: transparent;
      background: transparent;
    }
    .slip-img-wrap {
      flex: 1;
      min-height: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      background: #f8fafc;
      border-radius: 4px;
      overflow: hidden;
      padding: 1.5mm;
    }
    .slip-img-wrap img {
      max-width: 100%;
      max-height: 100%;
      width: auto;
      height: auto;
      object-fit: contain;
      display: block;
    }
    .slip-caption {
      margin-top: 2mm;
      padding-top: 1.8mm;
      border-top: 1px solid #e2e8f0;
      flex-shrink: 0;
    }
    .slip-caption-top {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 6px;
    }
    .slip-title {
      font-size: 11px;
      font-weight: 700;
      color: #0f172a;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .slip-amount {
      font-size: 11px;
      font-weight: 700;
      color: #1d4ed8;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .slip-sub {
      font-size: 10px;
      color: #475569;
      margin-top: 1px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <h1>รายงานสรุปยอดขายหน้าโกดังประจำวัน</h1>
      <div class="meta">วันที่ขาย: <strong>${escapeHtml(formatThaiFullDate(saleDate))}</strong> (${escapeHtml(saleDate)})</div>
    </div>
    <div class="meta right">
      <div>ผู้จัดทำรายงาน: ${escapeHtml(printedBy)}</div>
      <div>พิมพ์เมื่อ: ${escapeHtml(printedAt)}</div>
      ${
        billsWithSlips.length > 0
          ? `<div>แนบสลิปโอนเงิน: <strong>${billsWithSlips.length.toLocaleString('th-TH')} ใบ</strong> (${slipPages.length} แผ่น A4)</div>`
          : ''
      }
    </div>
  </div>

  <div class="kpi-grid">
    <div class="kpi">
      <div class="kpi-label">ยอดขายสุทธิประจำวัน</div>
      <div class="kpi-value">฿${totalNetAmount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">จำนวนบิลทั้งหมด</div>
      <div class="kpi-value">${bills.length.toLocaleString()} บิล</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">จำนวนสินค้าขายรวม</div>
      <div class="kpi-value">${totalQty.toLocaleString()} หน่วย</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">ส่วนลดรวม</div>
      <div class="kpi-value">฿${totalDiscount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
    </div>
  </div>

  <h2>1. สรุปยอดขายแยกตามชื่อสินค้า</h2>
  <table>
    <thead>
      <tr>
        <th style="width:48px;" class="center">ลำดับ</th>
        <th>ชื่อสินค้า</th>
        <th style="width:120px;" class="right">จำนวน</th>
        <th style="width:140px;" class="right">ยอดขาย (บาท)</th>
      </tr>
    </thead>
    <tbody>
      ${productTableRowsHtml}
    </tbody>
    <tfoot>
      <tr>
        <td colspan="2" class="right">รวมยอดขายตามสินค้า</td>
        <td class="num right">${totalQty.toLocaleString()} หน่วย</td>
        <td class="num right">฿${totalProductAmount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
      </tr>
      ${
        totalDiscount > 0
          ? `<tr>
              <td colspan="3" class="right">หัก ส่วนลดรวม</td>
              <td class="num right">-฿${totalDiscount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
            </tr>
            <tr>
              <td colspan="3" class="right">ยอดรับสุทธิประจำวัน</td>
              <td class="num right">฿${totalNetAmount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
            </tr>`
          : ''
      }
    </tfoot>
  </table>

  <h2>2. สรุปยอดขายแยกตามวิธีชำระเงิน</h2>
  <table>
    <thead>
      <tr>
        <th>วิธีชำระเงิน</th>
        <th style="width:120px;" class="right">จำนวนบิล</th>
        <th style="width:140px;" class="right">ยอดเงิน (บาท)</th>
      </tr>
    </thead>
    <tbody>
      ${paymentTableRowsHtml}
    </tbody>
    <tfoot>
      <tr>
        <td class="right">รวมทั้งหมด</td>
        <td class="num right">${bills.length.toLocaleString()} บิล</td>
        <td class="num right">฿${totalNetAmount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
      </tr>
    </tfoot>
  </table>

  ${billListSectionHtml}

  <div class="signatures">
    <div class="sig-box">
      <div class="sig-line"></div>
      <div>ผู้จัดทำรายงาน (${escapeHtml(printedBy)})</div>
      <div class="meta">วันที่ ....../....../......</div>
    </div>
    <div class="sig-box">
      <div class="sig-line"></div>
      <div>ผู้ตรวจสอบ / ฝ่ายบัญชี</div>
      <div class="meta">วันที่ ....../....../......</div>
    </div>
  </div>

  ${slipPagesHtml}
</body>
</html>`;

  await printHtmlViaHiddenIframe(html);
}

export function printWarehouseBillReceipt(bill: WarehouseSaleRecord): void {
  const rowsHtml = (bill.items || [])
    .map(
      (it, idx) => `
      <tr>
        <td class="num center">${idx + 1}</td>
        <td>${escapeHtml(it.productName)}</td>
        <td class="num right">${it.quantity.toLocaleString()} ${escapeHtml(it.unit || 'แพค')}</td>
        <td class="num right">฿${(Number(it.unitPrice) || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
        <td class="num right bold">฿${(Number(it.subtotal) || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
      </tr>`
    )
    .join('');

  const html = `<!doctype html>
<html lang="th">
<head>
  <meta charset="utf-8" />
  <title>ใบเสร็จขายหน้าโกดัง ${escapeHtml(bill.billNumber)}</title>
  <style>
    @page { size: A5 portrait; margin: 10mm; }
    * { box-sizing: border-box; }
    body {
      font-family: 'Sarabun', 'Noto Sans Thai', -apple-system, sans-serif;
      color: #0f172a;
      font-size: 12px;
      margin: 0;
    }
    .head { border-bottom: 2px solid #0f172a; padding-bottom: 8px; margin-bottom: 12px; display: flex; justify-content: space-between; }
    h1 { font-size: 16px; margin: 0 0 2px 0; }
    .meta { font-size: 11px; color: #475569; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 12px; }
    th, td { border: 1px solid #cbd5e1; padding: 5px 7px; }
    th { background: #f8fafc; font-size: 11px; text-align: left; }
    tfoot td { background: #f1f5f9; font-weight: 700; }
    .num { font-variant-numeric: tabular-nums; }
    .right { text-align: right; }
    .center { text-align: center; }
    .bold { font-weight: 700; }
  </style>
</head>
<body>
  <div class="head">
    <div>
      <h1>ใบรับเงิน / บิลขายหน้าโกดัง</h1>
      <div class="meta">เลขที่บิล: <strong class="num">${escapeHtml(bill.billNumber)}</strong></div>
      <div class="meta">ลูกค้า: ${escapeHtml(bill.customerName || 'ลูกค้าหน้าโกดัง')}${bill.customerPhone ? ` · ${escapeHtml(bill.customerPhone)}` : ''}</div>
    </div>
    <div class="meta right">
      <div>วันที่: ${escapeHtml(formatThaiFullDate(bill.saleDate))}</div>
      <div>เวลา: ${escapeHtml(formatTimeHHMM(bill.soldAt))}</div>
      <div>ชำระโดย: <strong>${escapeHtml(bill.paymentMethod || 'เงินสด')}</strong></div>
    </div>
  </div>
  <table>
    <thead>
      <tr>
        <th style="width:36px;" class="center">#</th>
        <th>ชื่อสินค้า</th>
        <th style="width:76px;" class="right">จำนวน</th>
        <th style="width:82px;" class="right">ราคา/หน่วย</th>
        <th style="width:92px;" class="right">รวม (บาท)</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
    <tfoot>
      <tr>
        <td colspan="4" class="right">รวมเงิน</td>
        <td class="num right">฿${(Number(bill.subtotal) || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
      </tr>
      ${
        (Number(bill.discount) || 0) > 0
          ? `<tr><td colspan="4" class="right">ส่วนลด</td><td class="num right">-฿${Number(bill.discount).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td></tr>`
          : ''
      }
      <tr>
        <td colspan="4" class="right">ยอดสุทธิ</td>
        <td class="num right">฿${(Number(bill.netAmount) || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
      </tr>
    </tfoot>
  </table>
  ${bill.note ? `<div class="meta">หมายเหตุ: ${escapeHtml(bill.note)}</div>` : ''}
  <div class="meta" style="margin-top:10px;">ผู้รับเงิน: ${escapeHtml(bill.recordedBy || '-')}</div>
</body>
</html>`;

  void printHtmlViaHiddenIframe(html);
}
