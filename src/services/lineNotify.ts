import { Order } from '../types';
import { getStatusLabelThai } from './googleSheets';

export interface LineNotifyPayload {
  message: string;
  order: Order;
  token?: string;
  webhookUrl?: string;
}

export const formatLineOrderMessage = (order: Order): string => {
  let dateFormatted = '-';
  if (order.createdAt) {
    try {
      const trimmed = String(order.createdAt).trim();
      let d = new Date(trimmed);
      if (isNaN(d.getTime())) {
        const parts = trimmed.replace('T', ' ').split(' ');
        if (parts[0].includes('/')) {
          const [day, month, year] = parts[0].split('/');
          let y = parseInt(year, 10);
          if (y > 2400) y -= 543;
          const [h, m] = (parts[1] || '00:00').split(':');
          d = new Date(y, parseInt(month, 10) - 1, parseInt(day, 10), parseInt(h || '0', 10), parseInt(m || '0', 10));
        }
      }
      if (!isNaN(d.getTime())) {
        dateFormatted = d.toLocaleString('th-TH', {
          year: 'numeric',
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        });
      } else {
        dateFormatted = trimmed;
      }
    } catch {
      dateFormatted = String(order.createdAt);
    }
  }

  const paymentText =
    order.paymentMethod === 'transfer' ? 'โอนเงินเข้าบัญชี' : order.paymentMethod === 'credit' ? 'เครดิต' : 'เงินสด';

  const itemsText = (order.items || [])
    .map((item, idx) => {
      const pricePart = item.subtotal && item.subtotal > 0 ? ` = ${item.subtotal.toLocaleString()} ฿` : '';
      return `  ${idx + 1}. ${item.name} x${item.quantity} ${item.unit || 'ชิ้น'}${pricePart}`;
    })
    .join('\n');

  const freebiesText = order.freebies && order.freebies.length > 0
    ? `\n🎁 รายการสินค้าแถม (${order.freebies.length} รายการ):\n` +
      order.freebies.map((fb, idx) => `  ${idx + 1}. [แถมฟรี] ${fb.name} x${fb.quantity} ${fb.unit || 'ชิ้น'}${fb.note ? ` (${fb.note})` : ''}`).join('\n')
    : '';

  const taxInvoiceLine = order.requireTaxInvoice
    ? `\n📄 ใบกำกับภาษี: ขอใบกำกับภาษีเต็มรูป (${order.taxInvoiceDetails?.companyName || order.customerName}${order.taxInvoiceDetails?.taxId ? ` / Tax ID: ${order.taxInvoiceDetails.taxId}` : ''})`
    : '';

  return `
🔔 [ออเดอร์ใหม่] ${order.orderNumber}
━━━━━━━━━━━━━━━━━━
📅 วันที่ลงออเดอร์: ${dateFormatted}
🚚 วันที่ต้องการสินค้า: ${order.requestedDeliveryDate || 'จัดส่งตามรอบปกติ'}
👤 เซลล์: ${order.salespersonName}
🏢 ลูกค้า: ${order.customerName}
📞 โทร: ${order.customerPhone}
📦 รายการสินค้า (${order.items?.length || 0} รายการ):
${itemsText}${freebiesText}
💰 ยอดรวม: ${(order.totalAmount ?? 0).toLocaleString()} ฿
🏷️ ส่วนลด: ${order.discount ? `${(order.discount ?? 0).toLocaleString()} ฿` : '0 ฿'}
💵 ยอดสุทธิ: ${(order.netAmount ?? 0).toLocaleString()} ฿
💳 ชำระโดย: ${paymentText}${taxInvoiceLine}
📝 หมายเหตุ: ${order.note || '-'}
📍 พิกัดนำทาง: ${order.location?.mapsUrl || 'ไม่ได้ระบุ'}
📌 สถานะ: ${getStatusLabelThai(order.status)}
━━━━━━━━━━━━━━━━━━`.trim();
};

/**
 * Generates direct LINE App Share URL (works on all mobile/desktop devices without any token!)
 */
export const getLineShareUrl = (order: Order): string => {
  const text = formatLineOrderMessage(order);
  return `https://line.me/R/msg/text/?${encodeURIComponent(text)}`;
};
