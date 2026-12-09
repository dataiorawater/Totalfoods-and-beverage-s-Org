import type { WarehouseSaleRecord } from '../types';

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

function printHtmlViaHiddenIframe(html: string): void {
  const existing = document.getElementById('warehouse-sales-print-iframe');
  if (existing) existing.remove();

  const iframe = document.createElement('iframe');
  iframe.id = 'warehouse-sales-print-iframe';
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.visibility = 'hidden';
  document.body.appendChild(iframe);

  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (!doc) {
    iframe.remove();
    return;
  }

  doc.open();
  doc.write(html);
  doc.close();

  const triggerPrint = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } catch {
      window.print();
    } finally {
      window.setTimeout(() => {
        iframe.remove();
      }, 2500);
    }
  };

  window.setTimeout(triggerPrint, 280);
}

export function printWarehouseDailySummaryReport(params: {
  saleDate: string;
  bills: WarehouseSaleRecord[];
  printedBy?: string;
  includeBillList?: boolean;
}): void {
  const { saleDate, bills, printedBy = '-', includeBillList = true } = params;
  const productRows = aggregateWarehouseSalesByProduct(bills);
  const paymentRows = aggregateWarehouseSalesByPayment(bills);

  const totalQty = productRows.reduce((s, r) => s + r.totalQty, 0);
  const totalProductAmount = Math.round(productRows.reduce((s, r) => s + r.totalAmount, 0) * 100) / 100;
  const totalDiscount = Math.round(bills.reduce((s, b) => s + (Number(b.discount) || 0), 0) * 100) / 100;
  const totalNetAmount = Math.round(bills.reduce((s, b) => s + (Number(b.netAmount) || 0), 0) * 100) / 100;
  const printedAt = new Date().toLocaleString('th-TH');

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
              const itemsText = (bill.items || [])
                .map((it) => `${it.productName} ×${it.quantity}`)
                .join(', ');
              return `
              <tr>
                <td class="num">${escapeHtml(bill.billNumber)}</td>
                <td class="num center">${escapeHtml(formatTimeHHMM(bill.soldAt))}</td>
                <td>${escapeHtml(bill.customerName || 'ลูกค้าหน้าโกดัง')}</td>
                <td>${escapeHtml(itemsText)}${bill.note ? `<div class="subnote">หมายเหตุ: ${escapeHtml(bill.note)}</div>` : ''}</td>
                <td>${escapeHtml(bill.paymentMethod || 'เงินสด')}${bill.slipPhotoUrl ? ' (แนบสลิป)' : ''}</td>
                <td class="num right bold">฿${(Number(bill.netAmount) || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
              </tr>`;
            })
            .join('')}
        </tbody>
      </table>`
      : '';

  const html = `<!doctype html>
<html lang="th">
<head>
  <meta charset="utf-8" />
  <title>รายงานสรุปยอดขายหน้าโกดัง ${escapeHtml(saleDate)}</title>
  <style>
    @page { size: A4 portrait; margin: 12mm; }
    * { box-sizing: border-box; }
    body {
      font-family: 'Sarabun', 'Noto Sans Thai', -apple-system, BlinkMacSystemFont, sans-serif;
      color: #0f172a;
      font-size: 12px;
      line-height: 1.45;
      margin: 0;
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
</body>
</html>`;

  printHtmlViaHiddenIframe(html);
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

  printHtmlViaHiddenIframe(html);
}
