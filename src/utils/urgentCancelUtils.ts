import type { OnlineDeliveryStatus } from './onlineOrderCsv';

export const URGENT_CANCEL_REASON_PRESETS = [
  'ลูกค้าขอยกเลิกด่วน',
  'ลูกค้าสั่งซ้ำ / สั่งผิดรายการ',
  'ลูกค้าไม่อยู่รับสินค้า / ปิดร้านกะทันหัน',
  'เปลี่ยนที่อยู่จัดส่งนอกเส้นทาง',
  'แอดมินยกเลิกตามคำสั่งงาน',
] as const;

export interface UrgentCancelMeta {
  isUrgentCancel: boolean;
  cancelledAt?: string;
  cancelledTimeLabel?: string;
  cancelledBy?: string;
  reason?: string;
  routeLabel?: string;
  driverLabel?: string;
  acknowledgedAt?: string;
  acknowledgedTimeLabel?: string;
  acknowledgedBy?: string;
  isAcknowledged: boolean;
  needsDriverAlert: boolean;
  cleanSellerNote: string;
}

const URGENT_CANCEL_TAG_REGEX = /\[ยกเลิกด่วน\|([^\]]*)\]/g;

function sanitizeFieldValue(val?: string): string {
  return String(val || '')
    .replace(/[\[\]|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function formatThaiClockTime(isoOrDate?: string): string {
  if (!isoOrDate) return '';
  const dt = new Date(isoOrDate);
  if (Number.isNaN(dt.getTime())) {
    const hm = String(isoOrDate).match(/(\d{2}:\d{2})/);
    return hm ? hm[1] : '';
  }
  return dt.toLocaleTimeString('th-TH', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function stripUrgentCancelTag(raw?: string): string {
  return String(raw || '')
    .replace(URGENT_CANCEL_TAG_REGEX, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function parseUrgentCancelMeta(
  sellerNote?: string,
  deliveryStatus?: OnlineDeliveryStatus
): UrgentCancelMeta {
  const raw = String(sellerNote || '');
  const matches = Array.from(raw.matchAll(URGENT_CANCEL_TAG_REGEX));
  const cleanSellerNote = stripUrgentCancelTag(raw);

  if (matches.length === 0) {
    const isCancelled = deliveryStatus === 'cancelled';
    return {
      isUrgentCancel: false,
      isAcknowledged: !isCancelled,
      needsDriverAlert: false,
      cleanSellerNote,
    };
  }

  const lastBody = matches[matches.length - 1][1] || '';
  const fields: Record<string, string> = {};
  for (const part of lastBody.split('|')) {
    const colonIdx = part.indexOf(':');
    if (colonIdx <= 0) continue;
    const key = part.slice(0, colonIdx).trim();
    const value = part.slice(colonIdx + 1).trim();
    if (key) fields[key] = value;
  }

  const cancelledAt = fields.at || undefined;
  const cancelledBy = fields.by || undefined;
  const reason = fields.reason || undefined;
  const routeLabel = fields.route || undefined;
  const driverLabel = fields.driver || undefined;
  const acknowledgedAt = fields.ackAt || undefined;
  const acknowledgedBy = fields.ackBy || undefined;

  const isAcknowledged = Boolean(acknowledgedAt);
  const isUrgentCancel = deliveryStatus === 'cancelled' || Boolean(cancelledAt);
  const needsDriverAlert =
    deliveryStatus === 'cancelled' && isUrgentCancel && !isAcknowledged;

  return {
    isUrgentCancel,
    cancelledAt,
    cancelledTimeLabel: formatThaiClockTime(cancelledAt),
    cancelledBy,
    reason,
    routeLabel,
    driverLabel,
    acknowledgedAt,
    acknowledgedTimeLabel: formatThaiClockTime(acknowledgedAt),
    acknowledgedBy,
    isAcknowledged,
    needsDriverAlert,
    cleanSellerNote,
  };
}

export interface StampUrgentCancelOptions {
  cancelledBy?: string;
  reason?: string;
  routeLabel?: string;
  driverLabel?: string;
  cancelledAt?: string;
}

export function stampUrgentCancelSellerNote(
  existingSellerNote: string | undefined,
  options: StampUrgentCancelOptions
): string {
  const cleanBase = stripUrgentCancelTag(existingSellerNote);
  const nowIso = options.cancelledAt || new Date().toISOString();
  const pairs: string[] = [`at:${sanitizeFieldValue(nowIso)}`];

  const by = sanitizeFieldValue(options.cancelledBy);
  if (by) pairs.push(`by:${by}`);

  const reason = sanitizeFieldValue(options.reason);
  if (reason) pairs.push(`reason:${reason}`);

  const route = sanitizeFieldValue(options.routeLabel);
  if (route) pairs.push(`route:${route}`);

  const driver = sanitizeFieldValue(options.driverLabel);
  if (driver) pairs.push(`driver:${driver}`);

  const tag = `[ยกเลิกด่วน|${pairs.join('|')}]`;
  return cleanBase ? `${cleanBase} ${tag}` : tag;
}

export function stampDriverAckUrgentCancelSellerNote(
  existingSellerNote: string | undefined,
  options: { acknowledgedBy?: string; acknowledgedAt?: string; routeLabel?: string; driverLabel?: string }
): string {
  const meta = parseUrgentCancelMeta(existingSellerNote, 'cancelled');
  const cleanBase = meta.cleanSellerNote;
  const ackIso = options.acknowledgedAt || new Date().toISOString();

  const pairs: string[] = [
    `at:${sanitizeFieldValue(meta.cancelledAt || ackIso)}`,
  ];
  if (meta.cancelledBy) pairs.push(`by:${sanitizeFieldValue(meta.cancelledBy)}`);
  if (meta.reason) pairs.push(`reason:${sanitizeFieldValue(meta.reason)}`);
  const route = sanitizeFieldValue(meta.routeLabel || options.routeLabel);
  if (route) pairs.push(`route:${route}`);
  const driver = sanitizeFieldValue(meta.driverLabel || options.driverLabel);
  if (driver) pairs.push(`driver:${driver}`);
  pairs.push(`ackAt:${sanitizeFieldValue(ackIso)}`);
  const ackBy = sanitizeFieldValue(options.acknowledgedBy);
  if (ackBy) pairs.push(`ackBy:${ackBy}`);

  const tag = `[ยกเลิกด่วน|${pairs.join('|')}]`;
  return cleanBase ? `${cleanBase} ${tag}` : tag;
}

export function fireDriverUrgentCancelBrowserNotification(
  count: number,
  firstOrderNumber: string,
  firstRecipientName: string,
  totalPacks: number
): void {
  try {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (Notification.permission !== 'granted') return;
    const title =
      count === 1
        ? `ยกเลิกด่วน! ออเดอร์ ${firstOrderNumber}`
        : `ยกเลิกด่วน ${count} ออเดอร์!`;
    const body =
      count === 1
        ? `${firstRecipientName || 'ลูกค้า'} (${totalPacks} แพค) · ไม่ต้องวิ่งส่งจุดนี้ กรุณากดรับทราบและนำสินค้าคืนคลัง`
        : `รวม ${totalPacks} แพค · กรุณาเปิดแอปเพื่อกดรับทราบและนำสินค้าคืนคลัง`;

    new Notification(title, {
      body,
      tag: `iora-urgent-cancel-${firstOrderNumber}`,
      requireInteraction: true,
    });
  } catch {
    // Ignore browser notification restrictions
  }
}
