import type { OnlineDeliveryStatus } from './onlineOrderCsv';
import { stripUrgentCancelTag } from './urgentCancelUtils';

export const CARRYOVER_REASON_PRESETS = [
  'ส่งไม่ทันเวลา / มืดค่ำ',
  'รถติด / ฝนตกหนัก',
  'ร้านปิด / ติดต่อลูกค้าไม่ได้',
  'พื้นที่รถเต็ม / งานล้นรอบ',
  'รถเสีย / เหตุฉุกเฉิน',
] as const;

export interface CarryoverMeta {
  round: number;
  isCarryover: boolean;
  isRepeated: boolean;
  fromDateLabel?: string;
  fromRouteLabel?: string;
  reason?: string;
  deferredReason?: string;
  rawTag?: string;
  cleanSellerNote: string;
  shortBadgeLabel: string;
  detailLabel: string;
}

const CARRYOVER_TAG_REGEX = /\[ยกยอด#(\d+)([^\]]*)\]/g;
const DEFERRED_TAG_REGEX = /\[เลื่อนส่ง:\s*([^\]]+)\]/g;
const SALES_PRICE_TAG_REGEX = /\[ราคา@[^\]]+\]/g;
const SALES_DISCOUNT_TAG_REGEX = /\[ส่วนลด@[^\]]+\]/g;
const MC_PULLED_TAG_REGEX = /\[ดึงเข้าแผนแล้ว\]/g;

function extractSalesPricingTags(raw?: string): string[] {
  const str = String(raw || '');
  const priceTags = str.match(SALES_PRICE_TAG_REGEX) || [];
  const discountTags = str.match(SALES_DISCOUNT_TAG_REGEX) || [];
  const mcPulledTags = str.match(MC_PULLED_TAG_REGEX) || [];
  return [...priceTags, ...discountTags, ...mcPulledTags];
}

function formatCompactDayMonth(isoDate?: string): string {
  if (!isoDate) return '';
  const match = String(isoDate).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return String(isoDate).trim();
  return `${match[3]}/${match[2]}`;
}

export function isUnfinishedOnlineStatus(status?: OnlineDeliveryStatus): boolean {
  return (
    status !== 'completed' &&
    status !== 'cancelled' &&
    status !== 'mc_inbox' &&
    status !== 'unassigned'
  );
}

export function isPriorDateWithinWindow(
  rowPlanDate: string | undefined,
  selectedPlanDate: string,
  lookbackDays = 7
): boolean {
  if (!rowPlanDate || !selectedPlanDate) return false;
  const rowMatch = String(rowPlanDate).trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const selMatch = String(selectedPlanDate).trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!rowMatch || !selMatch) return false;

  const rowTime = Date.UTC(Number(rowMatch[1]), Number(rowMatch[2]) - 1, Number(rowMatch[3]));
  const selTime = Date.UTC(Number(selMatch[1]), Number(selMatch[2]) - 1, Number(selMatch[3]));
  if (rowTime >= selTime) return false;

  const diffDays = Math.round((selTime - rowTime) / (24 * 60 * 60 * 1000));
  return diffDays >= 1 && diffDays <= lookbackDays;
}

export function parseCarryoverMeta(
  sellerNote?: string,
  deliveryStatus?: OnlineDeliveryStatus
): CarryoverMeta {
  const raw = String(sellerNote || '');
  let round = 0;
  let fromDateLabel: string | undefined;
  let fromRouteLabel: string | undefined;
  let reason: string | undefined;
  let rawTag: string | undefined;

  const matches = Array.from(raw.matchAll(CARRYOVER_TAG_REGEX));
  if (matches.length > 0) {
    const last = matches[matches.length - 1];
    round = Math.max(1, Number(last[1]) || 1);
    rawTag = last[0];
    const body = String(last[2] || '').trim();
    const parts = body
      .split('·')
      .map((p) => p.trim())
      .filter(Boolean);

    for (const part of parts) {
      if (part.startsWith('จาก ')) {
        fromDateLabel = part.replace(/^จาก\s+/, '').trim();
      } else if (part.startsWith('สาย ') || part.includes('คันที่') || part.startsWith('รถ ')) {
        fromRouteLabel = part.replace(/^สาย\s+/, '').trim();
      } else if (!reason) {
        reason = part;
      } else {
        reason = `${reason} / ${part}`;
      }
    }
  }

  let deferredReason: string | undefined;
  const defMatches = Array.from(raw.matchAll(DEFERRED_TAG_REGEX));
  if (defMatches.length > 0) {
    deferredReason = String(defMatches[defMatches.length - 1][1] || '').trim() || undefined;
  }

  // Legacy carryover rows saved before 3A still count as round 1
  if (round === 0 && deliveryStatus === 'carryover') {
    round = 1;
  }

  const cleanSellerNote = stripUrgentCancelTag(
    raw
      .replace(CARRYOVER_TAG_REGEX, '')
      .replace(DEFERRED_TAG_REGEX, '')
      .replace(SALES_PRICE_TAG_REGEX, '')
      .replace(SALES_DISCOUNT_TAG_REGEX, '')
      .replace(MC_PULLED_TAG_REGEX, '')
  )
    .replace(/\s{2,}/g, ' ')
    .trim();

  const isCarryover = round > 0 || deliveryStatus === 'carryover';
  const isRepeated = round >= 2;

  const shortBadgeLabel = !isCarryover
    ? ''
    : isRepeated
    ? `ยกยอดครั้งที่ ${round} (เร่งด่วน)`
    : fromDateLabel
    ? `ยกยอดครั้งที่ 1 (จาก ${fromDateLabel})`
    : 'ยกยอดครั้งที่ 1';

  const detailParts: string[] = [];
  if (isCarryover) {
    detailParts.push(`ยกยอดครั้งที่ ${Math.max(1, round)}`);
    if (fromDateLabel) detailParts.push(`จาก ${fromDateLabel}`);
    if (fromRouteLabel) detailParts.push(fromRouteLabel);
    if (reason) detailParts.push(reason);
  }
  if (deferredReason && deferredReason !== reason) {
    detailParts.push(`เลื่อนส่ง: ${deferredReason}`);
  }

  return {
    round,
    isCarryover,
    isRepeated,
    fromDateLabel,
    fromRouteLabel,
    reason,
    deferredReason,
    rawTag,
    cleanSellerNote,
    shortBadgeLabel,
    detailLabel: detailParts.join(' · '),
  };
}

export interface StampCarryoverNoteOptions {
  fromDateIso?: string;
  fromRoute?: string;
  fromDriver?: string;
  reason?: string;
  deliveryStatus?: OnlineDeliveryStatus;
}

export function stampCarryoverSellerNote(
  existingSellerNote: string | undefined,
  options: StampCarryoverNoteOptions
): string {
  const prev = parseCarryoverMeta(existingSellerNote, options.deliveryStatus);
  const preservedPricingTags = extractSalesPricingTags(existingSellerNote);
  const nextRound = Math.max(1, prev.round + 1);
  const fromDateStr = formatCompactDayMonth(options.fromDateIso);
  const effectiveReason = (options.reason || '').trim() || prev.deferredReason || '';
  const routeSnippet = (options.fromRoute || '').trim();
  const driverSnippet = (options.fromDriver || '').trim();

  const segments: string[] = [];
  if (fromDateStr) segments.push(`จาก ${fromDateStr}`);
  if (routeSnippet) {
    segments.push(routeSnippet.includes('คันที่') ? routeSnippet : `สาย ${routeSnippet}`);
  } else if (driverSnippet) {
    segments.push(`รถ ${driverSnippet}`);
  }
  if (effectiveReason) segments.push(effectiveReason);

  const tag =
    segments.length > 0
      ? `[ยกยอด#${nextRound} ${segments.join(' · ')}]`
      : `[ยกยอด#${nextRound}]`;

  const baseParts = [prev.cleanSellerNote, ...preservedPricingTags, tag].filter(Boolean);
  return baseParts.join(' ');
}

export function stampDeferredReasonSellerNote(
  existingSellerNote: string | undefined,
  reason: string
): string {
  const cleanReason = String(reason || '').trim();
  if (!cleanReason) return String(existingSellerNote || '').trim();

  const raw = String(existingSellerNote || '');
  const withoutOldDeferred = raw.replace(DEFERRED_TAG_REGEX, '').replace(/\s{2,}/g, ' ').trim();
  const tag = `[เลื่อนส่ง: ${cleanReason}]`;
  return withoutOldDeferred ? `${withoutOldDeferred} ${tag}` : tag;
}

const URGENT_CANCEL_PRESERVE_REGEX = /\[ยกเลิกด่วน\|[^\]]*\]/g;

export function replaceManualSellerNote(
  existingSellerNote: string | undefined,
  manualNote: string
): string {
  const raw = String(existingSellerNote || '');
  const preservedTags: string[] = [
    ...extractSalesPricingTags(raw),
    ...(raw.match(CARRYOVER_TAG_REGEX) || []),
    ...(raw.match(DEFERRED_TAG_REGEX) || []),
    ...(raw.match(URGENT_CANCEL_PRESERVE_REGEX) || []),
  ];

  const cleanManual = String(manualNote || '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();

  return [cleanManual, ...preservedTags].filter(Boolean).join(' ');
}
