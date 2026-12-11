import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  Clock,
  Copy,
  FileText,
  Link2,
  MapPin,
  Package,
  Pencil,
  Phone,
  Receipt,
  Truck,
  User,
  Wallet,
  X,
} from 'lucide-react';
import { Order } from '../types';
import {
  OnlineGroupedOrder,
  PlannedTruckTrip,
  extractSalesPreferredTimeSlot,
  isSalesMotocycleRow,
  isSalesPreorderRow,
  stripMcPulledTag,
} from '../utils/onlineOrderCsv';
import { ShopeeTaxInvoiceRecord } from '../utils/shopeeTaxInvoice';
import { parseUrgentCancelMeta, stripUrgentCancelTag } from '../utils/urgentCancelUtils';

interface DeliveryPlanOrderDetailModalProps {
  order: OnlineGroupedOrder;
  matchedSalesOrder?: Order | null;
  matchedTaxInvoice?: ShopeeTaxInvoiceRecord | null;
  trip?: PlannedTruckTrip | null;
  zoneName?: string;
  planMode: 'online' | 'sales';
  planDate: string;
  formatThaiShortDate: (isoDate: string) => string;
  resolveProductName: (sku: string, rawName: string) => { displayName: string; rawName: string };
  onClose: () => void;
  onEditNote?: (order: OnlineGroupedOrder) => void;
  onCopyTrackingLink?: (order: OnlineGroupedOrder) => void;
}

function getDeliveryStatusMeta(status?: string): {
  label: string;
  className: string;
} {
  switch (status) {
    case 'completed':
      return {
        label: 'จัดส่งสำเร็จ',
        className: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      };
    case 'delivering':
      return {
        label: 'กำลังจัดส่ง',
        className: 'bg-blue-50 text-[#1D4ED8] border-blue-200',
      };
    case 'pending':
      return {
        label: 'จัดลงรถแล้ว',
        className: 'bg-indigo-50 text-indigo-700 border-indigo-200',
      };
    case 'unassigned':
      return {
        label: 'รอจัดแผน',
        className: 'bg-amber-50 text-amber-700 border-amber-200',
      };
    case 'mc_inbox':
      return {
        label: 'รอดึงเข้าแผน (งานพ่วง)',
        className: 'bg-cyan-50 text-cyan-700 border-cyan-200',
      };
    case 'carryover':
      return {
        label: 'ค้างส่ง / รอบถัดไป',
        className: 'bg-orange-50 text-orange-700 border-orange-200',
      };
    case 'deferred':
      return {
        label: 'เลื่อนส่ง (งานค้าง)',
        className: 'bg-rose-50 text-rose-700 border-rose-200',
      };
    case 'cancelled':
      return {
        label: 'ยกเลิกแล้ว',
        className: 'bg-rose-100 text-rose-800 border-rose-300',
      };
    default:
      return {
        label: status || 'รอดำเนินการ',
        className: 'bg-slate-100 text-slate-700 border-slate-200',
      };
  }
}

function buildGoogleMapsUrl(order: OnlineGroupedOrder): string {
  const query = [order.address, order.city, order.postalCode && order.postalCode !== 'MASKED' ? order.postalCode : '']
    .map((s) => String(s || '').trim())
    .filter(Boolean)
    .join(' ');
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query || order.recipientName || order.orderNumber)}`;
}

function toTelHref(phone: string): string {
  const digits = String(phone || '').replace(/[^0-9+]/g, '');
  return digits ? `tel:${digits}` : '#';
}

function cleanSellerNoteForDetail(raw?: string): string {
  return stripMcPulledTag(stripUrgentCancelTag(raw))
    .replace(/\[ยกยอด[^\]]*\]/g, '')
    .replace(/\[เลื่อนส่ง[^\]]*\]/g, '')
    .replace(/(?:^|[·/|]\s*)(?:สายรถ|สาย)\s*[^·/|\n]+(?:\s*·\s*คันที่\s*\d+)?/g, '')
    .replace(/(?:^|[·/|]\s*)[^·/|\n]*คันที่\s*\d+/g, '')
    .replace(/^\s*[·/|]\s*/, '')
    .replace(/\s*[·/|]\s*$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function extractSalespersonFromSellerNote(sellerNote?: string): string {
  const match = String(sellerNote || '').match(/เซลล์:\s*([^·\[\n]+)/);
  return match?.[1]?.trim() || '';
}

function extractPaymentTagFromNotes(buyerNote?: string, sellerNote?: string): {
  label: string;
} | null {
  const raw = `${String(buyerNote || '')} ${String(sellerNote || '')}`;
  const cashMatch = raw.match(/\[((?:เก็บเงินสดหน้างาน|เงินสด)[^\]]*)\]/);
  if (cashMatch?.[1]) return { label: cashMatch[1].trim() };
  const transferMatch = raw.match(/\[((?:โอนเงินเข้าบัญชี|โอนเงินแล้ว)[^\]]*)\]/);
  if (transferMatch?.[1]) return { label: transferMatch[1].trim() };
  const creditMatch = raw.match(/\[(เครดิต[^\]]*)\]/);
  if (creditMatch?.[1]) return { label: creditMatch[1].trim() };
  return null;
}

export const DeliveryPlanOrderDetailModal: React.FC<DeliveryPlanOrderDetailModalProps> = ({
  order,
  matchedSalesOrder,
  matchedTaxInvoice,
  trip,
  zoneName,
  planMode,
  planDate,
  formatThaiShortDate,
  resolveProductName,
  onClose,
  onEditNote,
  onCopyTrackingLink,
}) => {
  const [copiedOrderNo, setCopiedOrderNo] = useState(false);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const handleCopyOrderNo = () => {
    if (!order.orderNumber) return;
    void navigator.clipboard?.writeText(order.orderNumber).then(() => {
      setCopiedOrderNo(true);
      setTimeout(() => setCopiedOrderNo(false), 1800);
    });
  };

  const isSalesPreorder = isSalesPreorderRow(order);
  const isSalesMc = isSalesMotocycleRow(order);
  const isSalesOrder = isSalesPreorder || isSalesMc || planMode === 'sales';

  const statusMeta = getDeliveryStatusMeta(order.deliveryStatus);
  const preferredTimeSlot = extractSalesPreferredTimeSlot(order);
  const customSellerNote = cleanSellerNoteForDetail(
    order.carryoverMeta?.cleanSellerNote ?? order.sellerNote
  );
  const cleanSellerNote = stripUrgentCancelTag(order.sellerNote || '').trim();
  const urgentCancelMeta = parseUrgentCancelMeta(order.sellerNote, order.deliveryStatus);
  const salespersonName =
    matchedSalesOrder?.salespersonName || extractSalespersonFromSellerNote(order.sellerNote || '');
  const paymentTag = extractPaymentTagFromNotes(order.buyerNote || '', order.sellerNote || '');

  const assignedRouteLabel = trip?.routeName || order.assignedRoute || '';
  const assignedDriverLabel = trip?.driverName || order.assignedDriver || '';
  const assignedVehicleLabel = trip?.vehicleLabel || '';

  const hasTaxInvoice = Boolean(
    matchedTaxInvoice ||
      matchedSalesOrder?.requireTaxInvoice ||
      order.noteFlags?.needsTaxInvoice ||
      (order.sellerNote || '').includes('ขอใบกำกับภาษี')
  );

  // Build map from SKU/productName -> matched sales order item price if available
  const salesItems = matchedSalesOrder?.items || [];
  const resolveMatchedUnitPrice = (sku: string, productName: string): number | null => {
    if (salesItems.length === 0) return null;
    const normSku = String(sku || '').trim().toLowerCase();
    const normName = String(productName || '').trim().toLowerCase();
    const match = salesItems.find((it) => {
      const itName = String(it.productName || '').trim().toLowerCase();
      const itId = String(it.productId || '').trim().toLowerCase();
      if (normSku && (itId === normSku || itName.includes(normSku))) return true;
      if (normName && (itName === normName || itName.includes(normName) || normName.includes(itName))) {
        return true;
      }
      return false;
    });
    return match ? match.unitPrice : null;
  };

  const totalWaterPacks = order.items
    .filter((it) => !it.isNonWater)
    .reduce((sum, it) => sum + (it.totalPacks || 0), 0);

  return (
    <div
      className="fixed inset-0 z-[55] bg-slate-900/55 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`รายละเอียดออเดอร์ ${order.orderNumber}`}
    >
      <div
        className="bg-white rounded-t-2xl sm:rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 bg-slate-50/90 flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-mono font-extrabold text-base sm:text-lg text-slate-900 tracking-tight tabular-nums break-all">
                #{order.orderNumber}
              </span>
              <button
                type="button"
                onClick={handleCopyOrderNo}
                title="คัดลอกหมายเลขออเดอร์"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-[11px] font-semibold text-slate-600 transition-colors cursor-pointer shrink-0"
              >
                {copiedOrderNo ? (
                  <>
                    <Check className="w-3 h-3 text-emerald-600" />
                    <span className="text-emerald-700">คัดลอกแล้ว</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" />
                    <span>คัดลอก</span>
                  </>
                )}
              </button>
              <span
                className={`inline-flex items-center px-2 py-0.5 rounded-lg border text-[11px] font-bold shrink-0 ${statusMeta.className}`}
              >
                {statusMeta.label}
              </span>
            </div>

            <div className="flex items-center gap-2 flex-wrap text-xs text-slate-600">
              <span
                className={`font-bold ${
                  isSalesPreorder
                    ? 'text-indigo-700'
                    : isSalesMc
                    ? 'text-cyan-700'
                    : 'text-[#1D4ED8]'
                }`}
              >
                {order.platform || (planMode === 'sales' ? 'Sales Preorder' : 'ออนไลน์')}
              </span>
              {salespersonName && (
                <>
                  <span className="text-slate-300" aria-hidden="true">
                    ·
                  </span>
                  <span className="inline-flex items-center gap-1 font-medium text-slate-700">
                    <User className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    {salespersonName}
                  </span>
                </>
              )}
              {order.orderTime && (
                <>
                  <span className="text-slate-300" aria-hidden="true">
                    ·
                  </span>
                  <span className="inline-flex items-center gap-1 text-slate-500 font-mono text-[11px] tabular-nums">
                    <Clock className="w-3 h-3 shrink-0" />
                    สั่งซื้อ {order.orderTime}
                  </span>
                </>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="ปิดหน้ารายละเอียดออเดอร์"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 text-xs">
          {/* Urgent Cancel Banner */}
          {(order.deliveryStatus === 'cancelled' || urgentCancelMeta.isUrgentCancel) && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 flex items-start gap-2.5 text-rose-900">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <div className="min-w-0 space-y-0.5">
                <div className="font-bold">ออเดอร์ถูกยกเลิกการจัดส่ง</div>
                {urgentCancelMeta.reason && (
                  <div className="text-rose-800">เหตุผล: {urgentCancelMeta.reason}</div>
                )}
                {(urgentCancelMeta.cancelledBy || urgentCancelMeta.cancelledTimeLabel) && (
                  <div className="text-[11px] text-rose-700">
                    {urgentCancelMeta.cancelledBy ? `แจ้งโดย: ${urgentCancelMeta.cancelledBy}` : ''}
                    {urgentCancelMeta.cancelledTimeLabel
                      ? `${urgentCancelMeta.cancelledBy ? ' · ' : ''}เวลา ${urgentCancelMeta.cancelledTimeLabel} น.`
                      : ''}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Delivery Plan & Dispatch Summary Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3 py-2.5">
              <div className="text-[10px] font-semibold text-slate-500 flex items-center gap-1">
                <Calendar className="w-3 h-3" />
                วันที่แผนจัดส่ง
              </div>
              <div className="mt-1 font-bold text-slate-900 tabular-nums">
                {planDate ? formatThaiShortDate(planDate) : '-'}
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3 py-2.5">
              <div className="text-[10px] font-semibold text-slate-500 flex items-center gap-1">
                <Truck className="w-3 h-3" />
                {planMode === 'sales' ? 'รอบจัดส่ง / รถ' : 'สายรถ / เที่ยวรถ'}
              </div>
              <div className="mt-1 font-bold text-slate-900 truncate" title={assignedRouteLabel || zoneName || '-'}>
                {assignedRouteLabel || (trip?.tripId ? trip.tripId : 'ยังไม่จัดลงรถ')}
              </div>
              {(assignedDriverLabel || assignedVehicleLabel) && (
                <div className="text-[10.5px] text-slate-500 truncate mt-0.5">
                  {[assignedVehicleLabel, assignedDriverLabel].filter(Boolean).join(' · ')}
                </div>
              )}
            </div>

            <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3 py-2.5">
              <div className="text-[10px] font-semibold text-slate-500 flex items-center gap-1">
                <Clock className="w-3 h-3" />
                {isSalesOrder ? 'ช่วงเวลาที่สะดวก' : 'SLA (จ.–ส.)'}
              </div>
              <div
                className={`mt-1 font-bold truncate ${
                  isSalesOrder
                    ? 'text-[#0F766E]'
                    : order.sla.priority === 'critical'
                    ? 'text-[#DC2626]'
                    : order.sla.priority === 'due_soon'
                    ? 'text-[#D97706]'
                    : 'text-slate-800'
                }`}
                title={isSalesOrder ? preferredTimeSlot.timeSlotLabel : order.sla.detailLabel}
              >
                {isSalesOrder ? preferredTimeSlot.timeSlotLabel : order.sla.shortLabel}
              </div>
              {order.carryoverMeta?.isCarryover && (
                <div className="text-[10px] font-semibold text-amber-700 mt-0.5 truncate">
                  เลื่อนส่งรอบที่ {Math.max(1, order.carryoverMeta.deferRound || 1)}
                </div>
              )}
            </div>

            <div className="rounded-xl bg-blue-50/60 border border-blue-200/80 px-3 py-2.5">
              <div className="text-[10px] font-semibold text-blue-700 flex items-center gap-1">
                <Package className="w-3 h-3" />
                ปริมาณสินค้า
              </div>
              <div className="mt-1 font-mono font-extrabold text-[#1D4ED8] text-sm tabular-nums">
                {order.totalPacks.toLocaleString()} แพค
              </div>
              <div className="text-[10.5px] text-slate-600 font-mono tabular-nums">
                {order.totalQuantity.toLocaleString()} หน่วย ({order.items.length} รายการ)
              </div>
            </div>
          </div>

          {/* Recipient & Address Card */}
          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-3.5 py-2 bg-slate-50/80 border-b border-slate-200/80 flex items-center justify-between gap-2">
              <div className="font-bold text-slate-800 flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-[#1D4ED8]" />
                <span>ข้อมูลผู้รับ &amp; สถานที่จัดส่ง</span>
              </div>
              {order.address && !order.isMasked && (
                <a
                  href={buildGoogleMapsUrl(order)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1D4ED8] hover:underline"
                >
                  <MapPin className="w-3 h-3" />
                  <span>เปิดแผนที่</span>
                </a>
              )}
            </div>
            <div className="p-3.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-bold text-sm text-slate-900">
                  {order.recipientName || '-'}
                </div>
                {order.phone && (
                  <a
                    href={toTelHref(order.phone)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-blue-50 text-slate-800 hover:text-[#1D4ED8] font-mono font-semibold text-xs transition-colors"
                  >
                    <Phone className="w-3.5 h-3.5 shrink-0" />
                    <span>{order.phone}</span>
                  </a>
                )}
              </div>

              <div className="text-slate-700 leading-relaxed break-words">
                {order.isMasked ? (
                  <span className="text-amber-700 font-semibold">
                    ที่อยู่ถูกปกปิด (รอเปิดที่อยู่จากระบบแพลตฟอร์ม)
                  </span>
                ) : (
                  order.address || '-'
                )}
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 pt-0.5">
                <span>
                  รหัสไปรษณีย์:{' '}
                  <strong className="font-mono text-slate-800">
                    {order.isMasked ? '****' : order.postalCode || '-'}
                  </strong>
                </span>
                {order.city && (
                  <span>
                    เขต/จังหวัด: <strong className="text-slate-700">{order.city}</strong>
                  </span>
                )}
                {zoneName && (
                  <span>
                    โซน/สายประจำ: <strong className="text-slate-700">{zoneName}</strong>
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Items Table */}
          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-3.5 py-2 bg-slate-50/80 border-b border-slate-200/80 flex items-center justify-between gap-2">
              <div className="font-bold text-slate-800 flex items-center gap-1.5">
                <Package className="w-3.5 h-3.5 text-[#1D4ED8]" />
                <span>รายการสินค้า ({order.items.length} รายการ)</span>
              </div>
              <span className="font-mono text-[11px] font-bold text-[#1D4ED8] tabular-nums">
                รวมน้ำดื่ม {totalWaterPacks.toLocaleString()} แพค
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/50 text-[11px] font-semibold text-slate-500">
                    <th className="py-2 pl-3.5 pr-2 w-8 text-center">#</th>
                    <th className="py-2 px-2">SKU / สินค้า</th>
                    <th className="py-2 px-2 text-right whitespace-nowrap">จำนวน</th>
                    <th className="py-2 px-2 text-right whitespace-nowrap">แพคจริง</th>
                    {matchedSalesOrder && (
                      <th className="py-2 pl-2 pr-3.5 text-right whitespace-nowrap">ราคา/หน่วย</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {order.items.map((it, idx) => {
                    const prodInfo = resolveProductName(it.sku, it.productName);
                    const matchedPrice = matchedSalesOrder
                      ? resolveMatchedUnitPrice(it.sku, it.productName)
                      : null;
                    return (
                      <tr key={`${it.sku || it.productName}-${idx}`} className="align-top">
                        <td className="py-2 pl-3.5 pr-2 text-center font-mono text-slate-400 tabular-nums">
                          {idx + 1}
                        </td>
                        <td className="py-2 px-2 min-w-[160px]">
                          <div className="font-semibold text-slate-900 leading-snug break-words">
                            {prodInfo.displayName}
                          </div>
                          <div className="flex items-center gap-1.5 flex-wrap mt-0.5 text-[10.5px] text-slate-500">
                            {it.sku && (
                              <span className="font-mono font-semibold text-slate-600">
                                {it.sku}
                              </span>
                            )}
                            {it.isNonWater && (
                              <span className="px-1.5 py-0.2 rounded bg-slate-100 text-slate-600 font-semibold">
                                ไม่ใช่น้ำดื่ม
                              </span>
                            )}
                            {!it.isNonWater && it.packsPerUnit > 1 && (
                              <span className="font-mono">({it.packsPerUnit} แพค/ชุด)</span>
                            )}
                          </div>
                        </td>
                        <td className="py-2 px-2 text-right font-mono font-semibold text-slate-800 whitespace-nowrap tabular-nums">
                          ×{it.quantity.toLocaleString()}
                        </td>
                        <td className="py-2 px-2 text-right font-mono font-bold text-[#1D4ED8] whitespace-nowrap tabular-nums">
                          {it.isNonWater ? '-' : `${it.totalPacks.toLocaleString()} แพค`}
                        </td>
                        {matchedSalesOrder && (
                          <td className="py-2 pl-2 pr-3.5 text-right font-mono text-slate-700 whitespace-nowrap tabular-nums">
                            {matchedPrice !== null
                              ? matchedPrice === 0
                                ? 'แถมฟรี'
                                : `฿${matchedPrice.toLocaleString()}`
                              : '-'}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Financial summary if matched with a Sales Order */}
            {matchedSalesOrder && (
              <div className="px-3.5 py-2.5 bg-slate-50/80 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 text-slate-600 flex-wrap">
                  <Wallet className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span>
                    ชำระเงิน:{' '}
                    <strong className="text-slate-800">
                      {matchedSalesOrder.paymentMethod === 'cash'
                        ? 'เงินสด'
                        : matchedSalesOrder.paymentMethod === 'transfer'
                        ? 'โอนเงิน'
                        : matchedSalesOrder.paymentMethod === 'credit'
                        ? `เครดิต ${matchedSalesOrder.creditDays || 0} วัน`
                        : paymentTag?.label || '-'}
                    </strong>
                  </span>
                </div>
                <div className="flex items-center gap-3 font-mono tabular-nums">
                  {matchedSalesOrder.discount > 0 && (
                    <span className="text-rose-600 font-semibold">
                      ส่วนลด -฿{matchedSalesOrder.discount.toLocaleString()}
                    </span>
                  )}
                  <span className="text-sm font-extrabold text-slate-900">
                    ยอดสุทธิ ฿{(matchedSalesOrder.netAmount || 0).toLocaleString()}
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Notes & Payment Info */}
          {(order.buyerNote || customSellerNote || cleanSellerNote || paymentTag) && (
            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="px-3.5 py-2 bg-slate-50/80 border-b border-slate-200/80 flex items-center justify-between gap-2">
                <div className="font-bold text-slate-800 flex items-center gap-1.5">
                  <FileText className="w-3.5 h-3.5 text-amber-600" />
                  <span>หมายเหตุ &amp; ข้อมูลเพิ่มเติม</span>
                </div>
                {onEditNote && (
                  <button
                    type="button"
                    onClick={() => onEditNote(order)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1D4ED8] hover:underline cursor-pointer"
                  >
                    <Pencil className="w-3 h-3" />
                    <span>แก้ไขหมายเหตุ</span>
                  </button>
                )}
              </div>
              <div className="p-3.5 space-y-2.5">
                {!matchedSalesOrder && paymentTag && (
                  <div className="flex items-center gap-1.5 text-xs">
                    <Wallet className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span className="text-slate-500">การชำระเงิน:</span>
                    <span className="font-bold text-slate-800">{paymentTag.label}</span>
                  </div>
                )}

                {order.buyerNote && (
                  <div className="rounded-lg bg-amber-50/70 border border-amber-200/80 px-3 py-2">
                    <div className="text-[10.5px] font-bold text-amber-800">
                      หมายเหตุจากผู้ซื้อ / เซลล์:
                    </div>
                    <div className="text-slate-800 mt-0.5 whitespace-pre-wrap break-words">
                      {order.buyerNote}
                    </div>
                  </div>
                )}

                {customSellerNote && (
                  <div className="rounded-lg bg-blue-50/70 border border-blue-200/80 px-3 py-2">
                    <div className="text-[10.5px] font-bold text-[#1D4ED8]">
                      หมายเหตุจัดส่งเพิ่มเติม:
                    </div>
                    <div className="text-slate-800 mt-0.5 whitespace-pre-wrap break-words">
                      {customSellerNote}
                    </div>
                  </div>
                )}

                {cleanSellerNote && cleanSellerNote !== customSellerNote && (
                  <div className="text-[11px] text-slate-500 break-words">
                    <span className="font-semibold text-slate-600">บันทึกผู้ขาย:</span>{' '}
                    {cleanSellerNote}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Tax Invoice Info */}
          {hasTaxInvoice && (
            <div className="rounded-xl border border-blue-200 bg-blue-50/40 overflow-hidden">
              <div className="px-3.5 py-2 bg-blue-50 border-b border-blue-200/80 font-bold text-blue-900 flex items-center gap-1.5">
                <Receipt className="w-3.5 h-3.5 text-[#1D4ED8]" />
                <span>ข้อมูลขอใบกำกับภาษี</span>
              </div>
              <div className="p-3.5 space-y-1 text-slate-800">
                {matchedTaxInvoice ? (
                  <>
                    <div className="font-bold">
                      {matchedTaxInvoice.taxpayerName || order.recipientName || '-'}
                    </div>
                    {matchedTaxInvoice.taxId && (
                      <div className="font-mono text-xs">
                        เลขประจำตัวผู้เสียภาษี: <strong>{matchedTaxInvoice.taxId}</strong>
                      </div>
                    )}
                    {(matchedTaxInvoice.branchType || matchedTaxInvoice.branchCode) && (
                      <div className="text-slate-700">
                        สาขา:{' '}
                        {[matchedTaxInvoice.branchType, matchedTaxInvoice.branchName, matchedTaxInvoice.branchCode]
                          .filter(Boolean)
                          .join(' ')}
                      </div>
                    )}
                    {matchedTaxInvoice.taxAddress && (
                      <div className="text-slate-600 break-words">
                        ที่อยู่: {matchedTaxInvoice.taxAddress}
                      </div>
                    )}
                    {matchedTaxInvoice.email && (
                      <div className="text-slate-600">อีเมล: {matchedTaxInvoice.email}</div>
                    )}
                  </>
                ) : matchedSalesOrder?.taxInvoiceDetails ? (
                  <>
                    <div className="font-bold">
                      {matchedSalesOrder.taxInvoiceDetails.companyName || order.recipientName || '-'}
                    </div>
                    {matchedSalesOrder.taxInvoiceDetails.taxId && (
                      <div className="font-mono text-xs">
                        เลขประจำตัวผู้เสียภาษี:{' '}
                        <strong>{matchedSalesOrder.taxInvoiceDetails.taxId}</strong>
                      </div>
                    )}
                    <div className="text-slate-700">
                      ประเภท:{' '}
                      {matchedSalesOrder.taxInvoiceDetails.branchType === 'branch'
                        ? `สาขา ${matchedSalesOrder.taxInvoiceDetails.branchNumber || '-'}`
                        : 'สำนักงานใหญ่'}
                    </div>
                    {matchedSalesOrder.taxInvoiceDetails.address && (
                      <div className="text-slate-600 break-words">
                        ที่อยู่: {matchedSalesOrder.taxInvoiceDetails.address}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="text-blue-800 font-medium">
                    ออเดอร์นี้มีการระบุขอใบกำกับภาษี (ดูรายละเอียดเพิ่มเติมในหมายเหตุ)
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-5 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 flex-wrap">
            {onEditNote && (
              <button
                type="button"
                onClick={() => onEditNote(order)}
                className="h-9 px-3 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5 text-[#1D4ED8]" />
                <span>แก้ไขหมายเหตุ</span>
              </button>
            )}
            {onCopyTrackingLink && (
              <button
                type="button"
                onClick={() => onCopyTrackingLink(order)}
                className="h-9 px-3 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Link2 className="w-3.5 h-3.5 text-teal-600" />
                <span>คัดลอกลิงก์ติดตาม</span>
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            className="h-9 px-5 rounded-xl bg-[#1D4ED8] hover:bg-blue-700 text-white text-xs font-bold transition-colors cursor-pointer ml-auto"
          >
            ปิดหน้าต่าง
          </button>
        </div>
      </div>
    </div>
  );
};
