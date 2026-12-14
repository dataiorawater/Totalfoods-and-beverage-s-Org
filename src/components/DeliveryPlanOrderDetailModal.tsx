import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  Clock,
  Copy,
  Edit3,
  FileText,
  GitBranch,
  Link2,
  Loader2,
  MapPin,
  Package,
  Pencil,
  Phone,
  Receipt,
  Save,
  Truck,
  User,
  Wallet,
  X,
} from 'lucide-react';
import { Order } from '../types';
import {
  OnlineGroupedOrder,
  PlannedTruckTrip,
  SALES_TRUCK_SPLIT_THRESHOLD_PACKS,
  extractSalesPreferredTimeSlot,
  isSalesMotocycleRow,
  isSalesPreorderRow,
  parseMultiDropMeta,
  stripMcPulledTag,
} from '../utils/onlineOrderCsv';
import { ShopeeTaxInvoiceRecord } from '../utils/shopeeTaxInvoice';
import { parseUrgentCancelMeta, stripUrgentCancelTag } from '../utils/urgentCancelUtils';

export interface OnlineOrderEditItemDraft {
  itemIndex: number;
  sheetsRowIndex?: number;
  sku: string;
  productName: string;
  quantity: number;
  packsPerUnit: number;
  isNonWater: boolean;
}

export interface OnlineOrderEditPayload {
  planDate: string;
  recipientName: string;
  phone: string;
  address: string;
  city: string;
  postalCode: string;
  buyerNote: string;
  customSellerNote: string;
  billNumber?: string;
  items: OnlineOrderEditItemDraft[];
}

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
  canEditOrder?: boolean;
  onEditSalesOrder?: (salesOrder: Order) => void;
  onSaveOnlineOrderEdit?: (
    order: OnlineGroupedOrder,
    payload: OnlineOrderEditPayload
  ) => Promise<boolean>;
  onSaveBillNumber?: (order: OnlineGroupedOrder, billNumber: string) => Promise<boolean>;
  onSplitSalesOrder?: (order: OnlineGroupedOrder) => void;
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
  const query = [
    order.address,
    order.city,
    order.postalCode && order.postalCode !== 'MASKED' ? order.postalCode : '',
  ]
    .map((s) => String(s || '').trim())
    .filter(Boolean)
    .join(' ');
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
    query || order.recipientName || order.orderNumber
  )}`;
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

function extractPaymentTagFromNotes(
  buyerNote?: string,
  sellerNote?: string
): {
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
  canEditOrder = false,
  onEditSalesOrder,
  onSaveOnlineOrderEdit,
  onSaveBillNumber,
  onSplitSalesOrder,
}) => {
  const [copiedOrderNo, setCopiedOrderNo] = useState(false);
  const [isEditingOnline, setIsEditingOnline] = useState(false);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const resolvedBillNumber = String(
    order.billNumber || matchedSalesOrder?.billNumber || ''
  ).trim();
  const [billDraft, setBillDraft] = useState(resolvedBillNumber);
  const [isEditingBillInline, setIsEditingBillInline] = useState(false);
  const [isSavingBillInline, setIsSavingBillInline] = useState(false);

  useEffect(() => {
    setBillDraft(resolvedBillNumber);
    setIsEditingBillInline(false);
  }, [order.orderGroupKey, resolvedBillNumber]);

  const handleSaveInlineBill = async () => {
    if (!onSaveBillNumber || isSavingBillInline) return;
    setIsSavingBillInline(true);
    try {
      const ok = await onSaveBillNumber(order, billDraft.trim());
      if (ok) {
        setIsEditingBillInline(false);
      }
    } finally {
      setIsSavingBillInline(false);
    }
  };

  // Inline edit form state (for Online orders or fallback when no matchedSalesOrder exists)
  const [editPlanDate, setEditPlanDate] = useState(planDate || '');
  const [editRecipientName, setEditRecipientName] = useState(order.recipientName || '');
  const [editPhone, setEditPhone] = useState(order.phone || '');
  const [editAddress, setEditAddress] = useState(order.address || '');
  const [editCity, setEditCity] = useState(order.city || '');
  const [editPostalCode, setEditPostalCode] = useState(
    order.isMasked || order.postalCode === 'MASKED' ? '' : order.postalCode || ''
  );
  const [editBuyerNote, setEditBuyerNote] = useState(order.buyerNote || '');
  const [editCustomSellerNote, setEditCustomSellerNote] = useState(
    cleanSellerNoteForDetail(order.carryoverMeta?.cleanSellerNote ?? order.sellerNote)
  );
  const [editBillNumber, setEditBillNumber] = useState(resolvedBillNumber);
  const [editItems, setEditItems] = useState<OnlineOrderEditItemDraft[]>([]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSavingEdit) {
        if (isEditingOnline) {
          setIsEditingOnline(false);
          setEditError(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, isEditingOnline, isSavingEdit]);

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

  const isLockedStatus =
    order.deliveryStatus === 'completed' || order.deliveryStatus === 'cancelled';
  const showEditButton =
    canEditOrder &&
    !isLockedStatus &&
    ((Boolean(matchedSalesOrder) && Boolean(onEditSalesOrder)) || Boolean(onSaveOnlineOrderEdit));

  const enterInlineEditMode = () => {
    setEditPlanDate(planDate || '');
    setEditRecipientName(order.recipientName || '');
    setEditPhone(order.phone || '');
    setEditAddress(order.address || '');
    setEditCity(order.city || '');
    setEditPostalCode(
      order.isMasked || order.postalCode === 'MASKED' ? '' : order.postalCode || ''
    );
    setEditBuyerNote(order.buyerNote || '');
    setEditCustomSellerNote(
      cleanSellerNoteForDetail(order.carryoverMeta?.cleanSellerNote ?? order.sellerNote)
    );
    setEditBillNumber(resolvedBillNumber);
    setEditItems(
      order.items.map((it, idx) => ({
        itemIndex: idx,
        sheetsRowIndex: it.sheetsRowIndex,
        sku: it.sku || '',
        productName: it.productName || '',
        quantity: Math.max(1, Number(it.quantity) || 1),
        packsPerUnit: Math.max(0, Number(it.packsPerUnit) || 0),
        isNonWater: Boolean(it.isNonWater),
      }))
    );
    setEditError(null);
    setIsEditingOnline(true);
  };

  const handleClickEditOrder = () => {
    if (matchedSalesOrder && onEditSalesOrder) {
      onClose();
      onEditSalesOrder(matchedSalesOrder);
      return;
    }
    if (onSaveOnlineOrderEdit) {
      enterInlineEditMode();
    }
  };

  const handleSubmitInlineEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onSaveOnlineOrderEdit || isSavingEdit) return;

    const cleanName = editRecipientName.trim();
    if (!cleanName) {
      setEditError('กรุณาระบุชื่อผู้รับ');
      return;
    }
    const cleanPostal = editPostalCode.replace(/\D/g, '').slice(0, 5);
    if (editPostalCode.trim() && cleanPostal.length !== 5) {
      setEditError('รหัสไปรษณีย์ต้องเป็นตัวเลข 5 หลัก (หรือเว้นว่างหากยังไม่ทราบ)');
      return;
    }
    const invalidItem = editItems.find((it) => !Number.isFinite(it.quantity) || it.quantity <= 0);
    if (invalidItem) {
      setEditError('จำนวนสินค้าต้องมากกว่า 0 ทุกรายการ');
      return;
    }

    setEditError(null);
    setIsSavingEdit(true);
    try {
      const ok = await onSaveOnlineOrderEdit(order, {
        planDate: editPlanDate || planDate,
        recipientName: cleanName,
        phone: editPhone.trim(),
        address: editAddress.trim(),
        city: editCity.trim(),
        postalCode: cleanPostal,
        buyerNote: editBuyerNote.trim(),
        customSellerNote: editCustomSellerNote.trim(),
        billNumber: editBillNumber.trim(),
        items: editItems,
      });
      if (ok) {
        setIsEditingOnline(false);
      }
    } finally {
      setIsSavingEdit(false);
    }
  };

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
      if (
        normName &&
        (itName === normName || itName.includes(normName) || normName.includes(itName))
      ) {
        return true;
      }
      return false;
    });
    return match ? match.unitPrice : null;
  };

  const totalWaterPacks = order.items
    .filter((it) => !it.isNonWater)
    .reduce((sum, it) => sum + (it.totalPacks || 0), 0);

  const editPreviewTotalPacks = editItems
    .filter((it) => !it.isNonWater)
    .reduce((sum, it) => sum + (Number(it.quantity) || 0) * (Number(it.packsPerUnit) || 0), 0);

  return (
    <div
      className="fixed inset-0 z-[55] bg-slate-900/55 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={() => {
        if (!isSavingEdit) onClose();
      }}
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
              {!isEditingOnline && (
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
              )}
              <span
                className={`inline-flex items-center px-2 py-0.5 rounded-lg border text-[11px] font-bold shrink-0 ${
                  isEditingOnline
                    ? 'bg-amber-50 text-amber-800 border-amber-300'
                    : statusMeta.className
                }`}
              >
                {isEditingOnline ? 'กำลังแก้ไขข้อมูลออเดอร์' : statusMeta.label}
              </span>
              {(() => {
                const md = parseMultiDropMeta(order.sellerNote);
                if (!md) return null;
                const isCollector =
                  md.paymentCollectionMode === 'split' || md.stopNumber === md.lumpSumStopNumber;
                return (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border bg-violet-50 text-violet-800 border-violet-200 text-[11px] font-bold shrink-0">
                    <MapPin className="w-3 h-3 text-violet-600" />
                    <span>
                      ส่งหลายจุด ({md.stopNumber}/{md.totalStops}) · บิลแม่ {md.parentOrderNumber} ·{' '}
                      {md.paymentCollectionMode === 'lump_sum'
                        ? isCollector
                          ? 'เก็บเงินรวมทั้งบิลที่จุดนี้'
                          : `เก็บเงินรวมที่จุด ${md.lumpSumStopNumber} แล้ว (฿0)`
                        : 'แยกเก็บเงินจุดนี้'}
                    </span>
                  </span>
                );
              })()}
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
            disabled={isSavingEdit}
            onClick={onClose}
            aria-label="ปิดหน้ารายละเอียดออเดอร์"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition-colors cursor-pointer shrink-0 disabled:opacity-50"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body: Inline Edit Mode vs View Mode */}
        {isEditingOnline ? (
          <form onSubmit={handleSubmitInlineEdit} className="flex-1 flex flex-col min-h-0">
            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 text-xs">
              {editError && (
                <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-rose-800 font-semibold flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{editError}</span>
                </div>
              )}

              {/* Plan Date & Recipient / Phone */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    วันที่แผนจัดส่ง
                  </label>
                  <input
                    type="date"
                    value={editPlanDate}
                    onChange={(e) => setEditPlanDate(e.target.value)}
                    disabled={isSavingEdit}
                    className="w-full h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#1D4ED8]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    ชื่อผู้รับ <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={editRecipientName}
                    onChange={(e) => setEditRecipientName(e.target.value)}
                    disabled={isSavingEdit}
                    required
                    placeholder="ชื่อ-นามสกุล หรือ ชื่อร้าน"
                    className="w-full h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#1D4ED8]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    เบอร์โทรศัพท์
                  </label>
                  <input
                    type="tel"
                    value={editPhone}
                    onChange={(e) => setEditPhone(e.target.value)}
                    disabled={isSavingEdit}
                    placeholder="08x-xxx-xxxx"
                    className="w-full h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#1D4ED8]"
                  />
                </div>
              </div>

              {/* Address / City / Postal Code */}
              <div className="space-y-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    ที่อยู่จัดส่ง
                  </label>
                  <textarea
                    rows={2}
                    value={editAddress}
                    onChange={(e) => setEditAddress(e.target.value)}
                    disabled={isSavingEdit}
                    placeholder="บ้านเลขที่ ซอย ถนน แขวง/ตำบล เขต/อำเภอ จังหวัด"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#1D4ED8] resize-none"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      เขต / อำเภอ / จังหวัด
                    </label>
                    <input
                      type="text"
                      value={editCity}
                      onChange={(e) => setEditCity(e.target.value)}
                      disabled={isSavingEdit}
                      placeholder="เช่น บางกะปิ กรุงเทพมหานคร"
                      className="w-full h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#1D4ED8]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      รหัสไปรษณีย์ (5 หลัก)
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={5}
                      value={editPostalCode}
                      onChange={(e) => setEditPostalCode(e.target.value.replace(/\D/g, '').slice(0, 5))}
                      disabled={isSavingEdit}
                      placeholder="เช่น 10240"
                      className="w-full h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#1D4ED8]"
                    />
                  </div>
                </div>
              </div>

              {/* Editable Line Items */}
              <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="px-3.5 py-2 bg-slate-50/80 border-b border-slate-200/80 flex items-center justify-between gap-2">
                  <div className="font-bold text-slate-800 flex items-center gap-1.5">
                    <Package className="w-3.5 h-3.5 text-[#1D4ED8]" />
                    <span>รายการสินค้า ({editItems.length} รายการ)</span>
                  </div>
                  <span className="font-mono text-[11px] font-bold text-[#1D4ED8] tabular-nums">
                    รวมใหม่ {editPreviewTotalPacks.toLocaleString()} แพค
                  </span>
                </div>
                <div className="divide-y divide-slate-100">
                  {editItems.map((it, idx) => {
                    const prodInfo = resolveProductName(it.sku, it.productName);
                    const rowPacks = it.isNonWater
                      ? 0
                      : (Number(it.quantity) || 0) * (Number(it.packsPerUnit) || 0);
                    return (
                      <div
                        key={`${it.sku || it.productName}-${idx}`}
                        className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-semibold text-slate-900 leading-snug break-words">
                            {prodInfo.displayName}
                          </div>
                          <div className="text-[10.5px] text-slate-500 font-mono mt-0.5">
                            SKU: {it.sku || '-'}
                            {it.isNonWater ? ' · ไม่ใช่น้ำดื่ม' : ''}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0 flex-wrap">
                          <label className="inline-flex items-center gap-1 text-[11px] text-slate-600">
                            <span>จำนวน</span>
                            <input
                              type="number"
                              min={1}
                              step={1}
                              value={it.quantity}
                              disabled={isSavingEdit}
                              onChange={(e) => {
                                const val = Math.max(1, parseInt(e.target.value || '1', 10) || 1);
                                setEditItems((prev) =>
                                  prev.map((row, i) => (i === idx ? { ...row, quantity: val } : row))
                                );
                              }}
                              className="w-16 h-8 px-2 rounded-lg border border-slate-200 font-mono font-bold text-right text-slate-900 focus:outline-none focus:border-[#1D4ED8]"
                            />
                          </label>
                          {!it.isNonWater && (
                            <label className="inline-flex items-center gap-1 text-[11px] text-slate-600">
                              <span>แพค/ชุด</span>
                              <input
                                type="number"
                                min={1}
                                step={1}
                                value={it.packsPerUnit}
                                disabled={isSavingEdit}
                                onChange={(e) => {
                                  const val = Math.max(1, parseInt(e.target.value || '1', 10) || 1);
                                  setEditItems((prev) =>
                                    prev.map((row, i) =>
                                      i === idx ? { ...row, packsPerUnit: val } : row
                                    )
                                  );
                                }}
                                className="w-16 h-8 px-2 rounded-lg border border-slate-200 font-mono font-semibold text-right text-slate-800 focus:outline-none focus:border-[#1D4ED8]"
                              />
                            </label>
                          )}
                          <span className="font-mono font-bold text-[#1D4ED8] min-w-[64px] text-right tabular-nums">
                            {it.isNonWater ? '-' : `${rowPacks.toLocaleString()} แพค`}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Notes */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    หมายเหตุผู้ซื้อ / ข้อมูลเวลาส่ง
                  </label>
                  <textarea
                    rows={2}
                    value={editBuyerNote}
                    onChange={(e) => setEditBuyerNote(e.target.value)}
                    disabled={isSavingEdit}
                    placeholder="หมายเหตุจากลูกค้า หรือช่วงเวลาจัดส่ง"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#1D4ED8] resize-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    หมายเหตุจัดส่งเพิ่มเติม
                  </label>
                  <textarea
                    rows={2}
                    value={editCustomSellerNote}
                    onChange={(e) => setEditCustomSellerNote(e.target.value)}
                    disabled={isSavingEdit}
                    placeholder="เช่น โทรแจ้งก่อนเข้าส่ง, ฝากนิติบุคคล"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#1D4ED8] resize-none"
                  />
                </div>
              </div>

              {isSalesOrder && (
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    หมายเลขบิล (งานเซลล์ / งานพ่วง)
                  </label>
                  <input
                    type="text"
                    value={editBillNumber}
                    onChange={(e) => setEditBillNumber(e.target.value)}
                    disabled={isSavingEdit}
                    placeholder="เช่น IV-6912001 หรือเว้นว่างหากรอเปิดบิล"
                    className="w-full h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-600"
                  />
                </div>
              )}
            </div>

            {/* Edit Mode Footer */}
            <div className="px-4 sm:px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                disabled={isSavingEdit}
                onClick={() => {
                  setIsEditingOnline(false);
                  setEditError(null);
                }}
                className="h-9 px-4 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={isSavingEdit}
                className="h-9 px-5 rounded-xl bg-[#1D4ED8] hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
              >
                {isSavingEdit ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                <span>{isSavingEdit ? 'กำลังบันทึก...' : 'บันทึกการแก้ไข'}</span>
              </button>
            </div>
          </form>
        ) : (
          <>
            {/* Scrollable View Body */}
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
                  <div
                    className="mt-1 font-bold text-slate-900 truncate"
                    title={assignedRouteLabel || zoneName || '-'}
                  >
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

              {/* Bill Number (หมายเลขบิล) Card for Sales & Piggyback Orders */}
              {isSalesOrder && (
                <div className="rounded-xl border border-teal-200 bg-teal-50/40 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="w-7 h-7 rounded-lg bg-teal-100 text-teal-700 flex items-center justify-center shrink-0">
                      <Receipt className="w-3.5 h-3.5" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-[10.5px] font-semibold text-teal-800">
                        หมายเลขบิล ({isSalesMc ? 'งานพ่วง' : 'งานเซลล์'})
                      </div>
                      {!isEditingBillInline && (
                        resolvedBillNumber ? (
                          <div className="font-mono font-extrabold text-sm text-slate-900">
                            {resolvedBillNumber}
                          </div>
                        ) : (
                          <div className="text-xs font-semibold text-amber-700">
                            ยังไม่ได้ระบุหมายเลขบิล (รอเปิดบิล)
                          </div>
                        )
                      )}
                    </div>
                  </div>

                  {onSaveBillNumber && (
                    isEditingBillInline ? (
                      <div className="flex items-center gap-1.5 flex-wrap sm:flex-nowrap w-full sm:w-auto">
                        <input
                          type="text"
                          value={billDraft}
                          disabled={isSavingBillInline}
                          onChange={(e) => setBillDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void handleSaveInlineBill();
                            } else if (e.key === 'Escape') {
                              setBillDraft(resolvedBillNumber);
                              setIsEditingBillInline(false);
                            }
                          }}
                          placeholder="กรอกหมายเลขบิล..."
                          autoFocus
                          className="h-8 flex-1 sm:w-44 px-2.5 rounded-lg border border-teal-300 bg-white font-mono text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-600"
                        />
                        <button
                          type="button"
                          disabled={isSavingBillInline}
                          onClick={() => void handleSaveInlineBill()}
                          className="h-8 px-3 rounded-lg bg-[#0F766E] hover:bg-teal-800 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60 whitespace-nowrap"
                        >
                          {isSavingBillInline ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Save className="w-3.5 h-3.5" />
                          )}
                          <span>บันทึก</span>
                        </button>
                        <button
                          type="button"
                          disabled={isSavingBillInline}
                          onClick={() => {
                            setBillDraft(resolvedBillNumber);
                            setIsEditingBillInline(false);
                          }}
                          className="h-8 px-2.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-600 text-xs font-semibold cursor-pointer"
                        >
                          ยกเลิก
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setBillDraft(resolvedBillNumber);
                          setIsEditingBillInline(true);
                        }}
                        className="h-8 px-3 rounded-lg bg-white hover:bg-teal-100/70 border border-teal-300 text-teal-800 text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 self-start sm:self-center"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>{resolvedBillNumber ? 'แก้ไขหมายเลขบิล' : 'เพิ่มหมายเลขบิล'}</span>
                      </button>
                    )
                  )}
                </div>
              )}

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
                            {[
                              matchedTaxInvoice.branchType,
                              matchedTaxInvoice.branchName,
                              matchedTaxInvoice.branchCode,
                            ]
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
                          {matchedSalesOrder.taxInvoiceDetails.companyName ||
                            order.recipientName ||
                            '-'}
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

            {/* View Mode Footer */}
            <div className="px-4 sm:px-5 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 flex-wrap">
                {showEditButton && (
                  <button
                    id="btn-edit-delivery-plan-order"
                    type="button"
                    onClick={handleClickEditOrder}
                    className="h-9 px-3.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>แก้ไขออเดอร์</span>
                  </button>
                )}
                {planMode === 'sales' &&
                  onSplitSalesOrder &&
                  order.deliveryStatus !== 'completed' &&
                  order.deliveryStatus !== 'cancelled' &&
                  order.totalPacks > SALES_TRUCK_SPLIT_THRESHOLD_PACKS && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onSplitSalesOrder(order);
                      }}
                      className="h-9 px-3.5 rounded-xl bg-[#0F766E] hover:bg-teal-800 text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs"
                    >
                      <GitBranch className="w-3.5 h-3.5" />
                      <span>
                        แตกออเดอร์ ({Math.ceil(order.totalPacks / SALES_TRUCK_SPLIT_THRESHOLD_PACKS)} คัน)
                      </span>
                    </button>
                  )}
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
          </>
        )}
      </div>
    </div>
  );
};
