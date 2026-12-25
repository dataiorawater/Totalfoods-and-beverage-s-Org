import type {
  CashvanReturnRecord,
  CashvanSaleRecord,
  CashvanTripRecord,
  CashvanVanStockRow,
} from '../types';
import { escapeHtmlForPrint } from '../services/warehouseService';

function formatMoney(val: number): string {
  return Number(val || 0).toLocaleString('th-TH', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

function formatThaiDateTime(iso: string): string {
  try {
    const dt = new Date(iso);
    return dt.toLocaleString('th-TH', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

/**
 * Generates compact 80mm thermal receipt HTML and prints via hidden iframe (no popup blocking)
 */
export function printCashvanThermalReceipt(
  sale: CashvanSaleRecord,
  warehouseName?: string
): void {
  const rowsHtml = sale.items
    .map((item) => {
      const badge =
        item.lineType === 'freebie'
          ? ' [ฟรี]'
          : item.lineType === 'bundle'
          ? ' [เซ็ต]'
          : '';
      const subComp =
        item.lineType === 'bundle' && item.bundleComponents?.length
          ? `<div class="sub">${item.bundleComponents
              .map((c) => `• ${escapeHtmlForPrint(c.productName)} ×${c.totalQty} ${escapeHtmlForPrint(c.unit)}`)
              .join('<br/>')}</div>`
          : '';
      const priceText =
        item.lineType === 'freebie' ? 'ฟรี' : `฿${formatMoney(item.lineTotal)}`;
      return `
        <tr>
          <td class="item-name">
            ${escapeHtmlForPrint(item.productName)}${badge}
            <div class="meta">${item.qty} ${escapeHtmlForPrint(item.unit)} × ฿${formatMoney(item.unitPrice)}</div>
            ${subComp}
          </td>
          <td class="item-total">${priceText}</td>
        </tr>
      `;
    })
    .join('');

  const html = `<!doctype html>
<html lang="th">
<head>
<meta charset="utf-8" />
<title>ใบเสร็จรับเงิน ${escapeHtmlForPrint(sale.receiptNumber)}</title>
<style>
  @page { size: 80mm auto; margin: 4mm; }
  body {
    font-family: 'Sarabun', 'Prompt', sans-serif;
    width: 72mm;
    margin: 0 auto;
    color: #0f172a;
    font-size: 12px;
    line-height: 1.45;
  }
  .center { text-align: center; }
  .brand { font-size: 15px; font-weight: 700; margin-bottom: 2px; }
  .muted { color: #475569; font-size: 11px; }
  .divider { border-top: 1px dashed #64748b; margin: 8px 0; }
  table { width: 100%; border-collapse: collapse; }
  td { vertical-align: top; padding: 3px 0; }
  .item-name { padding-right: 6px; }
  .item-total { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; font-weight: 600; }
  .meta { font-size: 10.5px; color: #475569; }
  .sub { font-size: 10px; color: #334155; padding-left: 6px; margin-top: 2px; }
  .summary td { padding: 2px 0; }
  .summary .net { font-size: 15px; font-weight: 700; border-top: 1px solid #0f172a; padding-top: 5px; }
  .void-banner { border: 2px solid #dc2626; color: #dc2626; font-weight: 700; text-align: center; padding: 4px; margin: 6px 0; }
</style>
</head>
<body>
  <div class="center">
    <div class="brand">ใบเสร็จรับเงินอย่างย่อ</div>
    <div class="muted">หน่วยรถขายเงินสด (Cashvan)${warehouseName ? ` · ${escapeHtmlForPrint(warehouseName)}` : ''}</div>
  </div>
  ${sale.status === 'voided' ? '<div class="void-banner">ยกเลิกบิล (VOIDED)</div>' : ''}
  <div class="divider"></div>
  <div><strong>เลขที่:</strong> ${escapeHtmlForPrint(sale.receiptNumber)}</div>
  <div><strong>วันที่:</strong> ${escapeHtmlForPrint(formatThaiDateTime(sale.createdAt))}</div>
  <div><strong>ลูกค้า:</strong> ${escapeHtmlForPrint(sale.customerName)}${sale.customerPhone ? ` (${escapeHtmlForPrint(sale.customerPhone)})` : ''}</div>
  <div><strong>รถ / พนักงาน:</strong> ${escapeHtmlForPrint(sale.vehiclePlate)} · ${escapeHtmlForPrint(sale.salespersonName)}</div>
  <div class="divider"></div>
  <table>
    <tbody>${rowsHtml}</tbody>
  </table>
  <div class="divider"></div>
  <table class="summary">
    <tr>
      <td>รวมมูลค่าสินค้า</td>
      <td class="item-total">฿${formatMoney(sale.subtotalBeforeDiscount)}</td>
    </tr>
    ${
      sale.promoDiscountTotal > 0
        ? `<tr><td>ส่วนลดโปรโมชั่น</td><td class="item-total">-฿${formatMoney(sale.promoDiscountTotal)}</td></tr>`
        : ''
    }
    ${
      sale.manualBillDiscount > 0
        ? `<tr><td>ส่วนลดท้ายบิล</td><td class="item-total">-฿${formatMoney(sale.manualBillDiscount)}</td></tr>`
        : ''
    }
    <tr>
      <td class="net">ยอดสุทธิ</td>
      <td class="item-total net">฿${formatMoney(sale.netTotal)}</td>
    </tr>
    <tr>
      <td>ชำระโดย</td>
      <td class="item-total">${sale.paymentMethod === 'cash' ? 'เงินสด' : 'โอนเงิน'}</td>
    </tr>
    ${
      sale.paymentMethod === 'cash' && sale.cashReceived !== undefined
        ? `<tr><td>รับเงินมา / เงินทอน</td><td class="item-total">฿${formatMoney(sale.cashReceived)} / ฿${formatMoney(sale.cashChange || 0)}</td></tr>`
        : ''
    }
  </table>
  <div class="divider"></div>
  <div class="center muted">ขอบคุณที่ใช้บริการครับ</div>
</body>
</html>`;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);
  const doc = iframe.contentWindow?.document;
  if (!doc) {
    document.body.removeChild(iframe);
    return;
  }
  doc.open();
  doc.write(html);
  doc.close();
  setTimeout(() => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      setTimeout(() => {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      }, 1500);
    }
  }, 250);
}

/**
 * Renders a crisp high-DPI PNG Blob of the Cashvan receipt for saving or sharing via LINE / Web Share API
 */
export async function renderCashvanReceiptPngBlob(
  sale: CashvanSaleRecord,
  warehouseName?: string
): Promise<Blob> {
  const width = 760;
  const padX = 44;
  const lineH = 34;

  // Estimate height cleanly
  let extraLines = 0;
  for (const item of sale.items) {
    extraLines += 2;
    if (item.lineType === 'bundle' && item.bundleComponents?.length) {
      extraLines += item.bundleComponents.length;
    }
  }
  const height = Math.max(660, 420 + extraLines * 28 + (sale.promoDiscountTotal > 0 ? 34 : 0) + (sale.manualBillDiscount > 0 ? 34 : 0));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('ไม่สามารถสร้างรูปภาพใบเสร็จได้');

  // Background
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  // Header band (Heritage Navy)
  ctx.fillStyle = '#12376A';
  ctx.fillRect(0, 0, width, 118);

  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'center';
  ctx.font = '700 30px "Prompt", "Sarabun", sans-serif';
  ctx.fillText('ใบเสร็จรับเงินอย่างย่อ', width / 2, 54);
  ctx.fillStyle = '#CBD5E1';
  ctx.font = '500 18px "Prompt", "Sarabun", sans-serif';
  ctx.fillText(
    `หน่วยรถขายเงินสด (Cashvan)${warehouseName ? ` · ${warehouseName}` : ''}`,
    width / 2,
    88
  );

  let y = 158;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#0F2747';
  ctx.font = '600 20px "Prompt", "Sarabun", sans-serif';
  ctx.fillText(`เลขที่บิล: ${sale.receiptNumber}`, padX, y);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#475569';
  ctx.font = '500 18px "Sarabun", sans-serif';
  ctx.fillText(formatThaiDateTime(sale.createdAt), width - padX, y);
  y += lineH;

  ctx.textAlign = 'left';
  ctx.fillStyle = '#334155';
  ctx.font = '500 19px "Sarabun", sans-serif';
  ctx.fillText(
    `ลูกค้า: ${sale.customerName}${sale.customerPhone ? ` (${sale.customerPhone})` : ''}`,
    padX,
    y
  );
  y += 30;
  ctx.fillText(
    `รถ: ${sale.vehiclePlate} · พนักงานขาย: ${sale.salespersonName}`,
    padX,
    y
  );
  y += 24;

  // Dashed divider
  const drawDashed = (yy: number) => {
    ctx.save();
    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.moveTo(padX, yy);
    ctx.lineTo(width - padX, yy);
    ctx.stroke();
    ctx.restore();
  };

  drawDashed(y);
  y += 36;

  // Items
  for (const item of sale.items) {
    const tag =
      item.lineType === 'freebie'
        ? ' [แถมฟรี]'
        : item.lineType === 'bundle'
        ? ' [เซ็ตโปร]'
        : '';
    ctx.textAlign = 'left';
    ctx.fillStyle = item.lineType === 'freebie' ? '#047857' : '#0F2747';
    ctx.font = '600 20px "Prompt", "Sarabun", sans-serif';
    const title = `${item.productName}${tag}`;
    ctx.fillText(title.length > 36 ? `${title.slice(0, 35)}…` : title, padX, y);

    ctx.textAlign = 'right';
    ctx.fillStyle = item.lineType === 'freebie' ? '#047857' : '#0F2747';
    ctx.font = '700 20px "IBM Plex Mono", monospace';
    ctx.fillText(
      item.lineType === 'freebie' ? 'ฟรี' : `฿${formatMoney(item.lineTotal)}`,
      width - padX,
      y
    );
    y += 26;

    ctx.textAlign = 'left';
    ctx.fillStyle = '#64748B';
    ctx.font = '400 17px "Sarabun", sans-serif';
    ctx.fillText(
      `${item.qty} ${item.unit} × ฿${formatMoney(item.unitPrice)}`,
      padX + 8,
      y
    );
    y += 26;

    if (item.lineType === 'bundle' && item.bundleComponents?.length) {
      ctx.fillStyle = '#475569';
      ctx.font = '400 16px "Sarabun", sans-serif';
      for (const comp of item.bundleComponents) {
        ctx.fillText(`• ${comp.productName} ×${comp.totalQty} ${comp.unit}`, padX + 18, y);
        y += 24;
      }
    }
  }

  y += 6;
  drawDashed(y);
  y += 36;

  const drawSummaryRow = (label: string, value: string, bold = false, accent = false) => {
    ctx.textAlign = 'left';
    ctx.fillStyle = accent ? '#12376A' : '#334155';
    ctx.font = `${bold ? '700 24px' : '500 19px'} "Prompt", "Sarabun", sans-serif`;
    ctx.fillText(label, padX, y);
    ctx.textAlign = 'right';
    ctx.fillStyle = accent ? '#12376A' : '#0F2747';
    ctx.font = `${bold ? '700 26px' : '600 19px'} "IBM Plex Mono", monospace`;
    ctx.fillText(value, width - padX, y);
    y += bold ? 42 : 32;
  };

  drawSummaryRow('รวมมูลค่าสินค้า', `฿${formatMoney(sale.subtotalBeforeDiscount)}`);
  if (sale.promoDiscountTotal > 0) {
    drawSummaryRow('ส่วนลดโปรโมชั่น', `-฿${formatMoney(sale.promoDiscountTotal)}`);
  }
  if (sale.manualBillDiscount > 0) {
    drawSummaryRow('ส่วนลดท้ายบิล', `-฿${formatMoney(sale.manualBillDiscount)}`);
  }
  drawSummaryRow('ยอดชำระสุทธิ', `฿${formatMoney(sale.netTotal)}`, true, true);

  ctx.textAlign = 'left';
  ctx.fillStyle = '#475569';
  ctx.font = '500 18px "Sarabun", sans-serif';
  const payText =
    sale.paymentMethod === 'cash'
      ? `ชำระเงินสด${sale.cashReceived !== undefined ? ` (รับ ฿${formatMoney(sale.cashReceived)} / ทอน ฿${formatMoney(sale.cashChange || 0)})` : ''}`
      : `โอนเงินเข้าบัญชี${sale.transferRef ? ` · อ้างอิง ${sale.transferRef}` : ''}`;
  ctx.fillText(payText, padX, y);
  y += 40;

  ctx.textAlign = 'center';
  ctx.fillStyle = '#94A3B8';
  ctx.font = '500 16px "Prompt", "Sarabun", sans-serif';
  ctx.fillText('ขอบคุณที่อุดหนุนครับ', width / 2, Math.min(height - 24, y));

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('สร้างไฟล์ PNG ไม่สำเร็จ'));
    }, 'image/png');
  });
}

export async function shareOrDownloadCashvanReceiptImage(
  sale: CashvanSaleRecord,
  warehouseName?: string,
  preferShare = true
): Promise<'shared' | 'downloaded'> {
  const blob = await renderCashvanReceiptPngBlob(sale, warehouseName);
  const fileName = `Receipt_${sale.receiptNumber}.png`;
  const file = new File([blob], fileName, { type: 'image/png' });

  if (
    preferShare &&
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function' &&
    navigator.canShare({ files: [file] })
  ) {
    try {
      await navigator.share({
        title: `ใบเสร็จรับเงิน ${sale.receiptNumber}`,
        text: `ใบเสร็จ ${sale.receiptNumber} · ${sale.customerName} ยอดสุทธิ ฿${formatMoney(sale.netTotal)}`,
        files: [file],
      });
      return 'shared';
    } catch {
      // Fall back to direct image download if user dismisses or browser rejects share
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  return 'downloaded';
}

/**
 * Prints an A4 End-of-Day Cashvan Closing & Reconciliation Sheet
 */
export function printCashvanTripClosingSummary(params: {
  trip: CashvanTripRecord;
  ledger: CashvanVanStockRow[];
  sales: CashvanSaleRecord[];
  returnRecord?: CashvanReturnRecord;
  warehouseName?: string;
}): void {
  const { trip, ledger, sales, returnRecord, warehouseName } = params;
  const activeSales = sales.filter((s) => s.tripId === trip.id && s.status !== 'voided');
  const totalCash = activeSales
    .filter((s) => s.paymentMethod === 'cash')
    .reduce((sum, s) => sum + s.netTotal, 0);
  const totalTransfer = activeSales
    .filter((s) => s.paymentMethod === 'transfer')
    .reduce((sum, s) => sum + s.netTotal, 0);
  const totalNet = totalCash + totalTransfer;

  const lines = returnRecord?.lines || [];
  const lineMap = new Map(lines.map((l) => [l.productKey, l]));

  const rowsHtml = ledger
    .map((r) => {
      const rl = lineMap.get(r.productKey);
      return `<tr>
        <td>${escapeHtmlForPrint(r.productName)}</td>
        <td class="num">${r.openingCarryOverQty}</td>
        <td class="num">${r.approvedLoadQty}</td>
        <td class="num">${r.soldNormalQty + r.soldBundleQty}</td>
        <td class="num">${r.freebieQty}</td>
        <td class="num"><strong>${r.systemRemainingQty}</strong></td>
        <td class="num">${rl?.goodReturnQty ?? '-'}</td>
        <td class="num">${rl?.damagedQty ?? '-'}</td>
        <td class="num">${rl?.carryOverQty ?? '-'}</td>
        <td class="num">${rl ? rl.varianceQty : '-'}</td>
      </tr>`;
    })
    .join('');

  const html = `<!doctype html>
<html lang="th">
<head>
<meta charset="utf-8" />
<title>ใบสรุปปิดรอบ Cashvan ${escapeHtmlForPrint(trip.tripCode)}</title>
<style>
  @page { size: A4 portrait; margin: 12mm; }
  body { font-family: 'Sarabun', 'Prompt', sans-serif; color: #0f172a; font-size: 12px; }
  h1 { font-size: 18px; margin: 0 0 4px 0; color: #12376A; }
  .meta { display: flex; justify-content: space-between; border-bottom: 2px solid #12376A; padding-bottom: 8px; margin-bottom: 12px; }
  table { width: 100%; border-collapse: collapse; margin-top: 10px; }
  th, td { border: 1px solid #cbd5e1; padding: 6px 8px; }
  th { background: #f1f5f9; text-align: left; font-weight: 700; }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  .kpi-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin: 12px 0; }
  .kpi { border: 1px solid #cbd5e1; border-radius: 6px; padding: 8px; }
  .kpi-label { font-size: 11px; color: #475569; }
  .kpi-val { font-size: 16px; font-weight: 700; color: #12376A; font-variant-numeric: tabular-nums; }
  .signs { display: grid; grid-template-columns: repeat(3, 1fr); gap: 24px; margin-top: 32px; text-align: center; }
  .sign-line { border-top: 1px solid #475569; margin-top: 40px; padding-top: 6px; }
</style>
</head>
<body>
  <div class="meta">
    <div>
      <h1>ใบสรุปยอดขายและกระทบสต็อกปิดรอบ Cashvan</h1>
      <div>รหัสรอบ: <strong>${escapeHtmlForPrint(trip.tripCode)}</strong> · วันที่: ${escapeHtmlForPrint(trip.tripDate)} · คลัง: ${escapeHtmlForPrint(warehouseName || trip.warehouseId)}</div>
    </div>
    <div style="text-align:right">
      <div>ทะเบียนรถ: <strong>${escapeHtmlForPrint(trip.vehiclePlate)}</strong></div>
      <div>พนักงานขาย: ${escapeHtmlForPrint(trip.salespersonName)}${trip.routeName ? ` · สาย: ${escapeHtmlForPrint(trip.routeName)}` : ''}</div>
    </div>
  </div>
  <div class="kpi-grid">
    <div class="kpi"><div class="kpi-label">ยอดขายรวม (${activeSales.length} บิล)</div><div class="kpi-val">฿${formatMoney(totalNet)}</div></div>
    <div class="kpi"><div class="kpi-label">ยอดเงินสดตามระบบ</div><div class="kpi-val">฿${formatMoney(totalCash)}</div></div>
    <div class="kpi"><div class="kpi-label">ยอดโอนตามระบบ</div><div class="kpi-val">฿${formatMoney(totalTransfer)}</div></div>
    <div class="kpi"><div class="kpi-label">เงินสดนำส่งจริง / ผลต่าง</div><div class="kpi-val">฿${formatMoney(trip.settlement?.actualCashHanded ?? 0)} (${trip.settlement ? (trip.settlement.cashVariance >= 0 ? '+' : '') + formatMoney(trip.settlement.cashVariance) : '-'})</div></div>
  </div>
  <table>
    <thead>
      <tr>
        <th>รายการสินค้า</th>
        <th class="num">ยกมา</th>
        <th class="num">เบิกขึ้นรถ</th>
        <th class="num">ขาย</th>
        <th class="num">แถม</th>
        <th class="num">เหลือระบบ</th>
        <th class="num">คืนของดี</th>
        <th class="num">ชำรุด</th>
        <th class="num">ยกค้างรถ</th>
        <th class="num">ผลต่าง</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
  <div class="signs">
    <div><div class="sign-line">พนักงานขาย (${escapeHtmlForPrint(trip.salespersonName)})</div></div>
    <div><div class="sign-line">สโตร์ผู้ตรวจรับคืน (${escapeHtmlForPrint(returnRecord?.storeApprovedBy || '........................')})</div></div>
    <div><div class="sign-line">หัวหน้า/บัญชีผู้รับเงิน (${escapeHtmlForPrint(trip.settlement?.approvedBy || '........................')})</div></div>
  </div>
</body>
</html>`;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);
  const doc = iframe.contentWindow?.document;
  if (!doc) {
    document.body.removeChild(iframe);
    return;
  }
  doc.open();
  doc.write(html);
  doc.close();
  setTimeout(() => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      setTimeout(() => {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      }, 1500);
    }
  }, 250);
}
