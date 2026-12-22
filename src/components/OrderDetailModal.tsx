import React, { useMemo, useState } from 'react';
import { StaffUser, Order, OrderItem, FreebieItem, Product, Customer, Route } from '../types';
import { parseDateRobust } from '../utils/dateUtils';
import {
  X,
  Phone,
  Calendar,
  User,
  MapPin,
  CheckCircle2,
  Clock,
  Truck,
  XCircle,
  Pencil,
  Lock,
  Gift,
  RotateCcw,
  Compass,
  Receipt,
  Check,
  Trash2,
  Link2,
  Save,
  Loader2,
} from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import { getLineShareUrl } from '../services/lineNotify';
import { normalizeThaiPhone, toTelHref } from '../utils/phoneUtils';
import { hasPermission } from '../services/permissions';
import { createCustomerTrackingLink } from '../utils/trackingLink';

interface OrderDetailModalProps {
  order: Order | null;
  onClose: () => void;
  onUpdateStatus: (orderId: string, newStatus: Order['status']) => void;
  onEditOrder?: (order: Order) => void;
  onDeleteOrder?: (order: Order) => void;
  onQuickSaveBillNumber?: (order: Order, billNumber: string) => Promise<boolean>;
  currentUser?: StaffUser;
  products?: Product[];
  customers?: Customer[];
  routes?: Route[];
  publicTrackingBaseUrl?: string;
}



// Format Thai Date & Time cleanly
function formatThaiDateTimeFull(dateStr: string): string {
  if (!dateStr) return '-';
  try {
    const d = parseDateRobust(dateStr);
    if (isNaN(d.getTime())) return String(dateStr);

    const day = d.getDate();
    const thaiMonths = [
      'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
      'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม',
    ];
    const month = thaiMonths[d.getMonth()];
    const year = d.getFullYear() + 543;
    const hours = String(d.getHours()).padStart(2, '0');
    const minutes = String(d.getMinutes()).padStart(2, '0');

    const hasTime = dateStr.includes(':') || dateStr.includes('T');
    if (hasTime && (d.getHours() > 0 || d.getMinutes() > 0)) {
      return `${day} ${month} ${year} เวลา ${hours}:${minutes} น.`;
    }
    return `${day} ${month} ${year}`;
  } catch {
    return String(dateStr);
  }
}

// Format Delivery Date
function formatDeliveryDate(dateStr: string): string {
  if (!dateStr || dateStr === '-') return 'จัดส่งตามรอบปกติ';
  try {
    const d = parseDateRobust(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    const thaiShortMonths = [
      'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
      'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.',
    ];
    return `${d.getDate()} ${thaiShortMonths[d.getMonth()]} ${d.getFullYear() + 543}`;
  } catch {
    return dateStr;
  }
}

// Clean phone format
function formatPhoneNumber(phone: string): string {
  const normalized = normalizeThaiPhone(phone);
  if (!normalized || normalized === '-') return '';
  const digits = normalized.replace(/[^0-9]/g, '');
  if (digits.length === 10 && digits.startsWith('0')) {
    return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
  }
  if (digits.length === 9 && digits.startsWith('0')) {
    return `${digits.slice(0, 2)}-${digits.slice(2, 5)}-${digits.slice(5)}`;
  }
  return normalized;
}

// Payment method label
function getPaymentMethodLabel(method: string): string {
  const m = String(method || '').toLowerCase();
  if (m === 'transfer' || m.includes('โอน')) return 'โอนเงินเข้าบัญชี';
  if (m === 'credit' || m.includes('เครดิต')) return 'เครดิตเทอม 30 วัน';
  return 'เงินสด';
}

// Intelligent product matching helper that prevents mismatching different bottle sizes or dummy IDs
function findBestProductMatch(itName: string, itProductId?: string, catalog: Product[] = []): Product | null {
  if (!catalog || catalog.length === 0) return null;
  const cleanName = itName.trim().toLowerCase();

  // 1. Check genuine productId match (ignore dummy IDs like 'p0', 'p1', 'item-0')
  if (itProductId && !itProductId.match(/^p\d+$/i) && !itProductId.match(/^item-\d+$/i)) {
    const byId = catalog.find((p) => p.id === itProductId);
    if (byId) return byId;
  }

  // 2. Exact name match
  const exact = catalog.find((p) => p.name.trim().toLowerCase() === cleanName);
  if (exact) return exact;

  // 3. Normalized name match (ignore spaces, dots, dashes, brackets)
  const norm = (s: string) => s.toLowerCase().replace(/[\s\-_().\[\]]/g, '');
  const cleanNorm = norm(cleanName);
  const normMatch = catalog.find((p) => norm(p.name) === cleanNorm);
  if (normMatch) return normMatch;

  // 4. Match SKU if provided
  const bySku = catalog.find((p) => p.sku && p.sku.trim().toLowerCase() === cleanName);
  if (bySku) return bySku;

  // 5. Volume/number numbers matching (e.g. 600, 1500, 350, 18.9)
  const numbersInItem = cleanName.match(/\b\d+(\.\d+)?\b/g) || [];
  if (numbersInItem.length > 0) {
    const candidates = catalog.filter((p) => {
      const pNorm = p.name.toLowerCase();
      return numbersInItem.every((num) => pNorm.includes(num));
    });
    if (candidates.length === 1) return candidates[0];
  }

  // 6. Substring match ONLY if one contains the other AND numbers don't conflict
  const subMatch = catalog.find((p) => {
    const pNorm = norm(p.name);
    const itemNumbers = cleanName.match(/\d+/g) || [];
    const prodNumbers = p.name.match(/\d+/g) || [];
    // If both have numbers and numbers differ, do NOT match!
    if (itemNumbers.length > 0 && prodNumbers.length > 0) {
      if (itemNumbers.join('') !== prodNumbers.join('')) return false;
    }
    return pNorm.includes(cleanNorm) || cleanNorm.includes(pNorm);
  });
  if (subMatch) return subMatch;

  return null;
}

export const OrderDetailModal: React.FC<OrderDetailModalProps> = ({
  order,
  onClose,
  onUpdateStatus,
  onEditOrder,
  onDeleteOrder,
  onQuickSaveBillNumber,
  currentUser,
  products = [],
  customers = [],
  publicTrackingBaseUrl,
}) => {
  const [copiedTrackLink, setCopiedTrackLink] = useState(false);
  const [isCopyingTrackLink, setIsCopyingTrackLink] = useState(false);
  const [billDraft, setBillDraft] = useState<string>(order?.billNumber || '');
  const [isEditingBill, setIsEditingBill] = useState<boolean>(false);
  const [isSavingBill, setIsSavingBill] = useState<boolean>(false);
  const canEditOrderPerm = !currentUser || hasPermission(currentUser, 'orders:edit');
  const canUpdateStatusPerm = !currentUser || hasPermission(currentUser, 'orders:update_status');
  const canDeleteOrderPerm = !currentUser || hasPermission(currentUser, 'orders:delete');

  React.useEffect(() => {
    setBillDraft(order?.billNumber || '');
    setIsEditingBill(false);
  }, [order?.id, order?.billNumber]);

  const handleSaveInlineBill = async () => {
    if (!order || !onQuickSaveBillNumber || isSavingBill) return;
    setIsSavingBill(true);
    try {
      const ok = await onQuickSaveBillNumber(order, billDraft.trim());
      if (ok) {
        setIsEditingBill(false);
      }
    } finally {
      setIsSavingBill(false);
    }
  };

  // 1. Resolve Customer Data
  const matchedCustomer = useMemo(() => {
    if (!order || !customers || customers.length === 0) return null;
    const cleanOrderName = String(order.customerName || '').trim().toLowerCase();
    const cleanOrderPhone = String(order.customerPhone || '').replace(/[^0-9]/g, '');

    return (
      customers.find((c) => {
        const cName = String(c.name || '').trim().toLowerCase();
        if (cleanOrderName && cName === cleanOrderName) return true;
        const cPhone = String(c.phone || '').replace(/[^0-9]/g, '');
        if (cleanOrderPhone && cPhone && cPhone === cleanOrderPhone) return true;
        return false;
      }) || null
    );
  }, [customers, order]);

  // Phone resolution
  const resolvedPhone = order?.customerPhone?.trim() || matchedCustomer?.phone?.trim() || '';
  const displayPhone = formatPhoneNumber(resolvedPhone);

  // Address resolution (Fixing raw URL being shown as address)
  const resolvedAddress = useMemo(() => {
    const rawOrderAddr = order?.location?.address?.trim() || '';
    // If order address is present and NOT a URL
    if (rawOrderAddr && !rawOrderAddr.startsWith('http://') && !rawOrderAddr.startsWith('https://') && !rawOrderAddr.startsWith('maps.')) {
      return rawOrderAddr;
    }
    // Check matched customer address
    if (matchedCustomer?.address?.trim()) {
      return matchedCustomer.address.trim();
    }
    // If only mapsUrl exists
    const hasMapsUrl = order?.location?.mapsUrl || matchedCustomer?.mapsUrl;
    if (hasMapsUrl) {
      return 'มีพิกัดแผนที่หมุดส่งของ';
    }
    return 'ไม่ได้ระบุที่อยู่จัดส่ง';
  }, [order?.location, matchedCustomer]);

  // Route Name
  const resolvedRouteName = matchedCustomer?.routeName || '';

  // 2. Resolve Items, Freebies & Pricing (Handling ฿0, multi-items, and product catalog reconciliation)
  const { resolvedItems, resolvedFreebies } = useMemo(() => {
    const rawItems = order?.items || [];
    const rawFreebies = order?.freebies || [];

    const parsedRegularItems: OrderItem[] = [];
    const parsedFreebieItems: FreebieItem[] = [...rawFreebies];

    rawItems.forEach((it, idx) => {
      const itName = String(it.name || '').trim();
      if (!itName || itName === '-') return;

      const isFreebie =
        itName.startsWith('[แถมฟรี]') ||
        itName.startsWith('(แถมฟรี)') ||
        itName.startsWith('[แถม]') ||
        itName.startsWith('(แถม)') ||
        itName.startsWith('แถมฟรี:') ||
        itName.startsWith('ของแถม:') ||
        itName.endsWith('(แถมฟรี)') ||
        itName.endsWith('[แถมฟรี]') ||
        itName.endsWith('(แถม)') ||
        itName.toLowerCase().includes('แถมฟรี');

      let cleanName = itName
        .replace(/^(\[แถมฟรี\]|\(แถมฟรี\)|\[แถม\]|\(แถม\)|แถมฟรี:\s*|ของแถม:\s*)/i, '')
        .replace(/(\(แถมฟรี\)|\[แถมฟรี\]|\(แถม\))$/i, '')
        .replace(/^[\d]+[\.\)]\s*/, '')
        .replace(/^[-•*]\s*/, '')
        .trim();

      // Extract unit or quantity if embedded in name
      let parsedUnit = it.unit;
      const bracketMatch = cleanName.match(/\((\d+)\s*(แพ็ค|ขวด|ถัง|ลัง|กล่อง|ชิ้น|โหล)?\)$/);
      if (bracketMatch) {
        if (bracketMatch[2] && (!parsedUnit || parsedUnit === 'ชิ้น')) {
          parsedUnit = bracketMatch[2];
        }
        cleanName = cleanName.replace(/\((\d+)\s*(แพ็ค|ขวด|ถัง|ลัง|กล่อง|ชิ้น|โหล)?\)$/, '').trim();
      }

      if (isFreebie) {
        parsedFreebieItems.push({
          id: it.id || `freebie-auto-${idx}`,
          name: cleanName || 'ของแถม',
          quantity: it.quantity || 1,
          unit: parsedUnit || 'ชิ้น',
        });
      } else {
        parsedRegularItems.push({
          ...it,
          id: it.id || `item-${idx}`,
          name: cleanName,
          unit: parsedUnit || 'ชิ้น',
        });
      }
    });

    // Match each regular item against products catalog
    const resolved = parsedRegularItems.map((it, idx) => {
      const pMatch = findBestProductMatch(it.name, it.productId, products);
      const resolvedUnit = it.unit && it.unit !== 'ชิ้น' ? it.unit : (pMatch?.unit || 'ชิ้น');
      let unitPrice = typeof it.unitPrice === 'number' && it.unitPrice > 0 ? it.unitPrice : (pMatch?.price || 0);
      let subtotal = typeof it.subtotal === 'number' && it.subtotal > 0 ? it.subtotal : 0;

      if (subtotal === 0 && unitPrice > 0) {
        subtotal = unitPrice * (it.quantity || 1);
      }

      return {
        ...it,
        id: it.id || `item-${idx}`,
        productId: pMatch?.id || it.productId,
        name: it.name || 'สินค้า',
        quantity: it.quantity || 1,
        unit: resolvedUnit,
        unitPrice,
        subtotal,
      };
    });

    // Reconcile amounts if order.totalAmount is present
    const orderTotal = order?.totalAmount || 0;
    if (resolved.length === 1 && resolved[0].subtotal === 0 && orderTotal > 0) {
      resolved[0].subtotal = orderTotal;
      resolved[0].unitPrice =
        resolved[0].quantity > 0
          ? Math.round((orderTotal / resolved[0].quantity) * 100) / 100
          : orderTotal;
    } else if (resolved.length > 1 && orderTotal > 0) {
      const knownSum = resolved.reduce((sum, item) => sum + (item.subtotal || 0), 0);
      const zeroItems = resolved.filter((item) => !item.subtotal || item.subtotal === 0);
      if (zeroItems.length === 1 && knownSum < orderTotal) {
        const remaining = orderTotal - knownSum;
        zeroItems[0].subtotal = remaining;
        zeroItems[0].unitPrice =
          zeroItems[0].quantity > 0
            ? Math.round((remaining / zeroItems[0].quantity) * 100) / 100
            : remaining;
      }
    }

    return {
      resolvedItems: resolved,
      resolvedFreebies: parsedFreebieItems,
    };
  }, [order?.items, order?.freebies, order?.totalAmount, products]);

  // Recalculated total if totalAmount was 0 but items have subtotal
  const resolvedTotalAmount = useMemo(() => {
    if (order?.totalAmount && order.totalAmount > 0) return order.totalAmount;
    const sum = resolvedItems.reduce((acc, it) => acc + (it.subtotal || 0), 0);
    return sum > 0 ? sum : 0;
  }, [order?.totalAmount, resolvedItems]);

  const resolvedNetAmount = useMemo(() => {
    if (order?.netAmount && order.netAmount > 0) return order.netAmount;
    const net = resolvedTotalAmount - (order?.discount || 0);
    return net > 0 ? net : 0;
  }, [order?.netAmount, resolvedTotalAmount, order?.discount]);

  if (!order) return null;

  const lineShareUrl = getLineShareUrl({
    ...order,
    items: resolvedItems,
    freebies: resolvedFreebies,
    totalAmount: resolvedTotalAmount,
    netAmount: resolvedNetAmount,
    customerPhone: resolvedPhone,
  });

  const isEditable =
    order.status !== 'delivering' &&
    order.status !== 'completed' &&
    order.status !== 'cancelled';

  const handleCopyTrackingLink = async () => {
    if (!order?.orderNumber || typeof window === 'undefined' || isCopyingTrackLink) return;
    setIsCopyingTrackLink(true);
    try {
      const link = await createCustomerTrackingLink({
        orderNumber: order.orderNumber,
        phone: resolvedPhone,
        baseUrl: publicTrackingBaseUrl,
      });
      await navigator.clipboard.writeText(link.url);
      setCopiedTrackLink(true);
      setTimeout(() => setCopiedTrackLink(false), 2200);
    } catch {
      // ignore clipboard errors
    } finally {
      setIsCopyingTrackLink(false);
    }
  };

  return (
    <div
      id="order-detail-modal-overlay"
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/70 backdrop-blur-[1px] gpu-layer overflow-y-auto animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        id="order-detail-card"
        className="w-full max-w-2xl bg-white rounded-2xl shadow-2xl border border-slate-100 overflow-hidden flex flex-col my-auto max-h-[calc(100dvh-2rem)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-slate-100 flex items-center justify-between gap-2 bg-slate-50 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base sm:text-lg font-extrabold text-slate-900 tracking-tight break-words">
                  {order.orderNumber}
                </h2>
                {order.requireTaxInvoice && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-indigo-50 text-indigo-700 border border-indigo-200 shadow-2xs whitespace-nowrap">
                    <Receipt className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                    <span>ออกใบกำกับภาษี</span>
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 mt-0.5 break-words">
                ลงออเดอร์เมื่อ: {formatThaiDateTimeFull(order.createdAt)}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {onEditOrder && canEditOrderPerm && isEditable && (
              <button
                id="btn-edit-order-detail-header"
                type="button"
                onClick={() => onEditOrder(order)}
                title="แก้ไขออเดอร์"
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 active:bg-amber-700 text-white text-xs font-bold transition-all cursor-pointer shadow-xs active:scale-95 whitespace-nowrap"
              >
                <Pencil className="w-3.5 h-3.5 shrink-0" />
                <span>แก้ไขออเดอร์</span>
              </button>
            )}
            <button
              onClick={onClose}
              className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-200/60 rounded-lg transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Content Body */}
        <div className="p-4 sm:p-6 overflow-y-auto space-y-4 sm:space-y-5">
          {/* Notice if order is delivering, completed or cancelled */}
          {!isEditable && (
            <div className="flex items-center gap-2.5 p-3 rounded-xl bg-slate-100 border border-slate-200 text-slate-700 text-xs font-medium">
              <Lock className="w-4 h-4 text-slate-500 shrink-0" />
              <span>
                ออเดอร์นี้อยู่ในสถานะ{' '}
                <strong>
                  {order.status === 'delivering'
                    ? 'กำลังจัดส่ง'
                    : order.status === 'completed'
                    ? 'จัดส่งแล้ว'
                    : 'ยกเลิก'}
                </strong>{' '}
                แล้ว ข้อมูลถูกบันทึกสมบูรณ์
              </span>
            </div>
          )}

          {/* Order Status Progress Bar (รอจัดส่ง -> กำลังจัดส่ง -> จัดส่งแล้ว) */}
          {(() => {
            const isCancelled = order.status === 'cancelled';
            const stepIndex =
              order.status === 'completed'
                ? 2
                : order.status === 'delivering'
                ? 1
                : isCancelled
                ? -1
                : 0;
            const steps = [
              { key: 'pending', label: 'รอจัดส่ง', Icon: Clock },
              { key: 'delivering', label: 'กำลังจัดส่ง', Icon: Truck },
              { key: 'completed', label: 'จัดส่งแล้ว', Icon: CheckCircle2 },
            ] as const;

            return (
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3 text-xs">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-slate-700">สถานะออเดอร์</span>
                    {isCancelled && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-bold">
                        <XCircle className="w-3 h-3" />
                        <span>ยกเลิก</span>
                      </span>
                    )}
                  </div>

                  {/* Quick Status Control Buttons (without เริ่มจัดส่ง) */}
                  {canUpdateStatusPerm && (
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {order.status === 'pending' && (
                        <button
                          type="button"
                          onClick={() => onUpdateStatus(order.id, 'confirmed')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 font-bold text-[11px] border border-blue-200 transition-colors cursor-pointer"
                        >
                          <Check className="w-3 h-3" />
                          <span>ยืนยัน</span>
                        </button>
                      )}

                      {order.status === 'delivering' && (
                        <>
                          <button
                            type="button"
                            onClick={() => onUpdateStatus(order.id, 'completed')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] transition-colors cursor-pointer"
                          >
                            <CheckCircle2 className="w-3 h-3" />
                            <span>จัดส่งแล้ว</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onUpdateStatus(order.id, 'pending')}
                            title="ย้อนกลับไปรอจัดส่ง"
                            className="px-2 py-1 rounded-lg bg-slate-200/80 hover:bg-slate-300/80 text-slate-600 font-medium text-[11px] transition-colors cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                          </button>
                        </>
                      )}

                      {order.status !== 'cancelled' && order.status !== 'completed' && (
                        <button
                          type="button"
                          onClick={() => onUpdateStatus(order.id, 'cancelled')}
                          className="px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 font-medium text-[11px] border border-rose-200 transition-colors cursor-pointer"
                        >
                          ยกเลิก
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* 3-Step Visual Status Bar */}
                <div className="grid grid-cols-[auto_1fr_auto_1fr_auto] items-center gap-1.5 sm:gap-2">
                  {steps.map((step, idx) => {
                    const isDone = !isCancelled && stepIndex > idx;
                    const isCurrent = !isCancelled && stepIndex === idx;
                    const StepIcon = step.Icon;
                    const pillClass = isCancelled
                      ? 'bg-white text-slate-400 border-slate-200'
                      : isCurrent
                      ? idx === 0
                        ? 'bg-amber-50 text-amber-800 border-amber-400 ring-2 ring-amber-200/70 font-bold'
                        : idx === 1
                        ? 'bg-indigo-50 text-indigo-800 border-indigo-400 ring-2 ring-indigo-200/70 font-bold'
                        : 'bg-emerald-50 text-emerald-800 border-emerald-400 ring-2 ring-emerald-200/70 font-bold'
                      : isDone
                      ? 'bg-emerald-600 text-white border-emerald-600 font-bold'
                      : 'bg-white text-slate-400 border-slate-200 font-medium';

                    const connectorActive = !isCancelled && stepIndex > idx;

                    return (
                      <React.Fragment key={step.key}>
                        <div
                          className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg border text-[11px] sm:text-xs transition-all whitespace-nowrap ${pillClass}`}
                        >
                          {isDone ? (
                            <Check className="w-3.5 h-3.5 shrink-0" />
                          ) : (
                            <StepIcon className="w-3.5 h-3.5 shrink-0" />
                          )}
                          <span>{step.label}</span>
                        </div>
                        {idx < steps.length - 1 && (
                          <div
                            className={`h-1 rounded-full transition-colors ${
                              connectorActive ? 'bg-emerald-500' : 'bg-slate-200'
                            }`}
                          />
                        )}
                      </React.Fragment>
                    );
                  })}
                </div>
              </div>
            );
          })()}

          {/* Customer & Location Info Card */}
          <div className="p-4 rounded-xl border border-slate-200 bg-white space-y-3.5 shadow-2xs">
            <div className="flex items-start justify-between flex-wrap gap-2.5">
              <div className="space-y-1">
                <span className="text-[11px] text-slate-400 font-semibold uppercase tracking-wider block">
                  ลูกค้า / ร้านค้า
                </span>
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-base sm:text-lg font-bold text-slate-900">
                    {order.customerName || 'ไม่ระบุชื่อลูกค้า'}
                  </h3>
                  {resolvedRouteName && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
                      <Compass className="w-3 h-3 text-blue-600" />
                      <span>{resolvedRouteName}</span>
                    </span>
                  )}
                </div>

                {displayPhone ? (
                  <div className="flex items-center gap-2 pt-0.5">
                    <span className="text-xs font-semibold text-slate-700">{displayPhone}</span>
                    {toTelHref(resolvedPhone) && (
                      <a
                        href={toTelHref(resolvedPhone)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 font-bold text-xs transition-colors"
                      >
                        <Phone className="w-3 h-3" />
                        <span>โทรหาลูกค้า</span>
                      </a>
                    )}
                  </div>
                ) : (
                  <span className="text-xs text-slate-400 italic">ไม่ได้ระบุเบอร์ติดต่อ</span>
                )}
              </div>

              <div className="text-left sm:text-right">
                <span className="text-[11px] text-slate-400 font-semibold uppercase tracking-wider block">
                  พนักงานขาย (เซลล์)
                </span>
                <div className="text-sm font-bold text-slate-800 flex items-center gap-1.5 sm:justify-end mt-0.5">
                  <User className="w-3.5 h-3.5 text-blue-600" />
                  <span>{order.salespersonName || order.salespersonId || 'ไม่ระบุพนักงานขาย'}</span>
                </div>
                {order.salespersonId && order.salespersonName && order.salespersonId !== order.salespersonName && (
                  <span className="text-[11px] text-slate-500 block">
                    รหัส: {order.salespersonId}
                  </span>
                )}
              </div>
            </div>

            {/* Delivery Address */}
            <div className="pt-3 border-t border-slate-100">
              <div className="flex items-start gap-2 min-w-0">
                <MapPin className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                <div className="text-xs text-slate-700 leading-relaxed break-words">
                  <span className="font-semibold text-slate-800">สถานที่ส่งของ: </span>
                  <span>{resolvedAddress}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Items & Freebies List */}
          <div className="p-4 rounded-xl border border-slate-200 bg-white shadow-2xs">
            <div className="flex items-center justify-between mb-3">
              <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                รายการสินค้า ({resolvedItems.length} รายการ)
              </h4>
            </div>

            <div className="divide-y divide-slate-100">
              {resolvedItems.length === 0 ? (
                <div className="py-3 text-center text-xs text-slate-400">
                  ไม่มีรายการสินค้า
                </div>
              ) : (
                resolvedItems.map((it, idx) => (
                  <div key={idx} className="py-2.5 flex items-center justify-between text-sm gap-2.5">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <span className="w-5 h-5 rounded-md bg-slate-100 text-slate-600 font-bold text-[11px] flex items-center justify-center shrink-0">
                        {idx + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="font-bold text-slate-800 truncate">{it.name}</div>
                        <div className="text-xs text-slate-500 mt-0.5 flex items-center gap-1.5 flex-wrap">
                          <span>
                            จำนวน <strong className="text-slate-800">{it.quantity}</strong> {it.unit || 'ชิ้น'}
                          </span>
                          {it.unitPrice > 0 && (
                            <span className="text-slate-400 text-[11px]">
                              (@ ฿{it.unitPrice.toLocaleString()})
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                    <div className="font-extrabold text-slate-900 text-right shrink-0">
                      {it.subtotal > 0 ? (
                        <span>฿{it.subtotal.toLocaleString()}</span>
                      ) : (
                        <span className="text-slate-400 font-normal">-</span>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Freebies Section */}
            {resolvedFreebies && resolvedFreebies.length > 0 && (
              <div className="mt-3 pt-3 border-t border-emerald-100 bg-emerald-50/50 -mx-4 -mb-4 p-4 rounded-b-xl">
                <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-800 mb-2">
                  <Gift className="w-3.5 h-3.5 text-emerald-600" />
                  <span>ของแถมพิเศษ ({resolvedFreebies.length} รายการ)</span>
                </div>
                <div className="space-y-1.5 divide-y divide-emerald-100">
                  {resolvedFreebies.map((fb, idx) => (
                    <div key={idx} className="pt-1.5 first:pt-0 flex items-center justify-between text-xs">
                      <div className="flex items-center gap-1.5">
                        <span className="font-bold text-slate-800">{fb.name}</span>
                        <span className="text-[10px] bg-emerald-100 text-emerald-800 px-1.5 py-0.2 rounded font-bold">
                          แถมฟรี
                        </span>
                        {fb.note && (
                          <span className="text-[11px] text-emerald-700 italic">
                            ({fb.note})
                          </span>
                        )}
                      </div>
                      <div className="font-extrabold text-emerald-800">
                        {fb.quantity} {fb.unit || 'ชิ้น'}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Financial Summary */}
            <div className="pt-3.5 border-t border-slate-200 space-y-1.5 text-xs mt-3">
              <div className="flex justify-between text-slate-600">
                <span>ยอดรวมสินค้า:</span>
                <span className="font-semibold">฿{resolvedTotalAmount.toLocaleString()}</span>
              </div>
              {order.discount ? (
                <div className="flex justify-between text-rose-600 font-medium">
                  <span>ส่วนลดพิเศษ:</span>
                  <span>-฿{order.discount.toLocaleString()}</span>
                </div>
              ) : null}
              <div className="flex justify-between text-slate-900 font-extrabold text-base pt-2 border-t border-slate-200">
                <span>ยอดสุทธิที่ต้องชำระ:</span>
                <span className="text-blue-700 text-lg">฿{resolvedNetAmount.toLocaleString()}</span>
              </div>
            </div>
          </div>

          {/* Delivery Date, Payment Method & Notes */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-blue-50/80 border border-blue-200">
              <span className="text-blue-700 font-semibold block mb-1 flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 text-blue-600" /> วันที่ต้องการให้ส่ง:
              </span>
              <span className="font-extrabold text-slate-900 text-sm block">
                {formatDeliveryDate(order.requestedDeliveryDate)}
              </span>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <span className="text-slate-400 font-medium block mb-1">วิธีชำระเงิน:</span>
              <span className="font-bold text-slate-800 text-sm block">
                {getPaymentMethodLabel(order.paymentMethod)}
              </span>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <span className="text-slate-400 font-medium block mb-1">หมายเหตุเพิ่มเติม:</span>
              <span className="font-medium text-slate-800 block line-clamp-2">
                {order.note && order.note !== '-' ? order.note : 'ไม่มีหมายเหตุ'}
              </span>
            </div>
          </div>

          {/* Multi-Drop Delivery Stops Breakdown */}
          {order.deliveryMode === 'multi_drop' &&
            Array.isArray(order.deliveryStops) &&
            order.deliveryStops.length >= 2 && (
              <div className="p-4 rounded-xl border border-violet-200 bg-violet-50/40 space-y-3">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <h4 className="text-xs font-bold text-violet-950 flex items-center gap-1.5">
                    <MapPin className="w-4 h-4 text-violet-600" />
                    <span>รายการจุดจัดส่งทั้งหมด ({order.deliveryStops.length} จุด)</span>
                  </h4>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-white text-violet-800 border border-violet-200">
                      {order.paymentCollectionMode === 'lump_sum'
                        ? `เก็บเงินรวมทั้งบิลที่จุดที่ ${order.lumpSumStopNumber || 1}`
                        : 'แยกเก็บเงินแต่ละจุด'}
                    </span>
                    <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 tabular-nums">
                      ส่งแล้ว{' '}
                      {order.deliveryStops.filter((s) => s.status === 'completed').length}/
                      {order.deliveryStops.length} จุด
                    </span>
                  </div>
                </div>

                <div className="space-y-2.5">
                  {order.deliveryStops.map((stop) => {
                    const stopStatusBadge =
                      stop.status === 'completed'
                        ? { label: 'ส่งสำเร็จ', cls: 'bg-emerald-100 text-emerald-800 border-emerald-200' }
                        : stop.status === 'delivering'
                          ? { label: 'กำลังจัดส่ง', cls: 'bg-blue-100 text-blue-800 border-blue-200' }
                          : stop.status === 'cancelled'
                            ? { label: 'ยกเลิก', cls: 'bg-rose-100 text-rose-800 border-rose-200' }
                            : { label: 'รอดำเนินการ', cls: 'bg-amber-100 text-amber-800 border-amber-200' };

                    const stopMapsHref =
                      stop.mapsUrl ||
                      (typeof stop.latitude === 'number' && typeof stop.longitude === 'number'
                        ? `https://maps.google.com/?q=${stop.latitude},${stop.longitude}`
                        : stop.address
                          ? `https://maps.google.com/?q=${encodeURIComponent(stop.address)}`
                          : '');

                    return (
                      <div
                        key={stop.id || stop.stopOrderNumber}
                        className="p-3 rounded-xl bg-white border border-slate-200/90 space-y-2 text-xs shadow-2xs"
                      >
                        <div className="flex items-center justify-between flex-wrap gap-2">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="px-2 py-0.5 rounded-md bg-[#0F172A] text-white font-bold text-[11px]">
                              จุดที่ {stop.stopNumber}
                            </span>
                            <span className="font-mono text-[11px] font-bold text-slate-600">
                              {stop.stopOrderNumber}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${stopStatusBadge.cls}`}
                            >
                              {stopStatusBadge.label}
                            </span>
                          </div>

                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-700 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded-md tabular-nums">
                              <Calendar className="w-3 h-3" />
                              {formatDeliveryDate(stop.requestedDeliveryDate || stop.deliveryPlanDate)}
                            </span>
                            {order.paymentCollectionMode === 'lump_sum' && !stop.isPaymentCollector ? (
                              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 border border-slate-200">
                                ฿0 (เก็บรวมจุด {order.lumpSumStopNumber || 1})
                              </span>
                            ) : (
                              <span className="text-[11px] font-extrabold px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 tabular-nums">
                                เก็บ ฿{(stop.collectAmount ?? 0).toLocaleString()}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] text-slate-700">
                          <div className="flex items-center gap-1.5">
                            <User className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span className="font-bold text-slate-900">
                              {stop.recipientName || order.customerName}
                            </span>
                            {stop.recipientPhone && (
                              <a
                                href={toTelHref(stop.recipientPhone)}
                                className="text-blue-600 hover:underline font-mono tabular-nums"
                              >
                                ({stop.recipientPhone})
                              </a>
                            )}
                          </div>

                          {(stop.deliveryVehicle || stop.deliveryDriverName) && (
                            <div className="flex items-center gap-1.5 text-slate-600">
                              <Truck className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                              <span className="font-semibold">
                                {[stop.deliveryVehicle, stop.deliveryDriverName].filter(Boolean).join(' · ')}
                              </span>
                            </div>
                          )}
                        </div>

                        <div className="flex items-start justify-between gap-2 text-[11px] text-slate-600 bg-slate-50 rounded-lg p-2 border border-slate-100">
                          <span className="leading-relaxed">{stop.address || '-'}</span>
                          {stopMapsHref && (
                            <a
                              href={stopMapsHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-blue-600 hover:text-blue-800 font-bold shrink-0"
                            >
                              <Compass className="w-3.5 h-3.5" />
                              <span>แผนที่</span>
                            </a>
                          )}
                        </div>

                        <div className="flex flex-wrap gap-1.5 pt-0.5">
                          {(stop.items || []).map((it, itemIdx) => (
                            <span
                              key={`${stop.id}-it-${itemIdx}`}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50/70 text-slate-800 border border-blue-100 text-[11px] font-medium"
                            >
                              <span>{it.name}</span>
                              <strong className="text-blue-700 tabular-nums">
                                x{it.quantity} {it.unit || 'แพค'}
                              </strong>
                            </span>
                          ))}
                          {(stop.freebies || []).map((fb, fbIdx) => (
                            <span
                              key={`${stop.id}-fb-${fbIdx}`}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 text-[11px] font-semibold"
                            >
                              <Gift className="w-3 h-3" />
                              <span>{fb.name}</span>
                              <strong className="tabular-nums">
                                x{fb.quantity} {fb.unit || 'แพค'}
                              </strong>
                            </span>
                          ))}
                        </div>

                        {stop.note && (
                          <p className="text-[11px] text-slate-500 italic">หมายเหตุจุดนี้: {stop.note}</p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

          {/* Bill Number (หมายเลขบิล) Section with Inline Quick Edit */}
          <div className="p-3.5 rounded-xl border border-teal-200 bg-teal-50/40 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-teal-100 text-teal-700 flex items-center justify-center shrink-0">
                <Receipt className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <span className="text-[11px] font-semibold text-teal-800 block">
                  หมายเลขบิล (งานเซลล์ / งานพ่วง)
                </span>
                {!isEditingBill ? (
                  order.billNumber ? (
                    <span className="font-mono font-extrabold text-sm text-slate-900">
                      {order.billNumber}
                    </span>
                  ) : (
                    <span className="text-xs font-semibold text-amber-700">
                      ยังไม่ได้ระบุหมายเลขบิล (รอเปิดบิล)
                    </span>
                  )
                ) : null}
              </div>
            </div>

            {onQuickSaveBillNumber && (
              isEditingBill ? (
                <div className="flex items-center gap-1.5 flex-wrap sm:flex-nowrap w-full sm:w-auto">
                  <input
                    type="text"
                    value={billDraft}
                    disabled={isSavingBill}
                    onChange={(e) => setBillDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleSaveInlineBill();
                      } else if (e.key === 'Escape') {
                        setBillDraft(order.billNumber || '');
                        setIsEditingBill(false);
                      }
                    }}
                    placeholder="กรอกหมายเลขบิล..."
                    autoFocus
                    className="h-8 flex-1 sm:w-44 px-2.5 rounded-lg border border-teal-300 bg-white font-mono text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-600"
                  />
                  <button
                    type="button"
                    disabled={isSavingBill}
                    onClick={() => void handleSaveInlineBill()}
                    className="h-8 px-3 rounded-lg bg-[#0F766E] hover:bg-teal-800 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60 whitespace-nowrap"
                  >
                    {isSavingBill ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Save className="w-3.5 h-3.5" />
                    )}
                    <span>บันทึก</span>
                  </button>
                  <button
                    type="button"
                    disabled={isSavingBill}
                    onClick={() => {
                      setBillDraft(order.billNumber || '');
                      setIsEditingBill(false);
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
                    setBillDraft(order.billNumber || '');
                    setIsEditingBill(true);
                  }}
                  className="h-8 px-3 rounded-lg bg-white hover:bg-teal-100/70 border border-teal-300 text-teal-800 text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 self-start sm:self-center"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>{order.billNumber ? 'แก้ไขหมายเลขบิล' : 'เพิ่มหมายเลขบิล'}</span>
                </button>
              )
            )}
          </div>

          {/* Tax Invoice Details Section if requested */}
          {order.requireTaxInvoice && (
            <div className="p-4 rounded-xl border border-indigo-200 bg-indigo-50/40 space-y-2.5">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <h4 className="text-xs font-bold text-indigo-900 flex items-center gap-1.5 uppercase tracking-wide">
                  <Receipt className="w-4 h-4 text-indigo-600" />
                  <span>ข้อมูลสำหรับการออกใบกำกับภาษีเต็มรูป (Tax Invoice)</span>
                </h4>
                <span className="text-[11px] font-bold text-indigo-700 bg-indigo-100/80 px-2 py-0.5 rounded-full border border-indigo-200">
                  {order.taxInvoiceDetails?.branchType === 'branch'
                    ? `สาขาที่ ${order.taxInvoiceDetails.branchNumber || '-'}`
                    : 'สำนักงานใหญ่'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div>
                  <span className="text-slate-500 block">ชื่อผู้เสียภาษี / บริษัท:</span>
                  <strong className="text-slate-900 text-sm">
                    {order.taxInvoiceDetails?.companyName || order.customerName}
                  </strong>
                </div>

                <div>
                  <span className="text-slate-500 block">เลขประจำตัวผู้เสียภาษี (Tax ID):</span>
                  <strong className="text-slate-900 font-mono text-sm">
                    {order.taxInvoiceDetails?.taxId || '-'}
                  </strong>
                </div>

                <div className="sm:col-span-2">
                  <span className="text-slate-500 block">ที่อยู่ตามใบกำกับภาษี:</span>
                  <span className="text-slate-800">
                    {order.taxInvoiceDetails?.address || order.location?.address || '-'}
                  </span>
                </div>

                {order.taxInvoiceDetails?.email && (
                  <div>
                    <span className="text-slate-500 block">อีเมล e-Tax Invoice:</span>
                    <span className="text-slate-800 font-medium">
                      {order.taxInvoiceDetails.email}
                    </span>
                  </div>
                )}

                {order.taxInvoiceDetails?.phone && (
                  <div>
                    <span className="text-slate-500 block">เบอร์ติดต่อฝ่ายบัญชี:</span>
                    <span className="text-slate-800 font-medium">
                      {order.taxInvoiceDetails.phone}
                    </span>
                  </div>
                )}

                {order.taxInvoiceDetails?.note && (
                  <div className="sm:col-span-2">
                    <span className="text-slate-500 block">หมายเหตุภาษี:</span>
                    <span className="text-indigo-800 italic">
                      {order.taxInvoiceDetails.note}
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2 shrink-0 flex-wrap">
          <div className="flex items-center gap-2 flex-wrap">
            <button
              id="btn-copy-order-track-link"
              type="button"
              disabled={isCopyingTrackLink}
              onClick={() => void handleCopyTrackingLink()}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-bold transition-colors cursor-pointer disabled:opacity-60 ${
                copiedTrackLink
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                  : 'bg-white border-slate-300 hover:bg-slate-100 text-slate-700'
              }`}
            >
              {copiedTrackLink ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>คัดลอกลิงก์ติดตามแล้ว</span>
                </>
              ) : (
                <>
                  <Link2 className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                  <span>{isCopyingTrackLink ? 'กำลังสร้างลิงก์...' : 'คัดลอกลิงก์ติดตาม'}</span>
                </>
              )}
            </button>

            <a
              href={lineShareUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#06C755] hover:bg-[#05b04c] text-white text-xs font-bold transition-colors shadow-xs"
            >
              <BrandLogo brand="line" className="w-3.5 h-3.5 shrink-0" />
              <span>แชร์ LINE</span>
            </a>

            {/* Permission-based Delivery Status Controls */}
            {canUpdateStatusPerm && order.status === 'delivering' && (
              <button
                id="btn-update-completed-footer"
                onClick={() => onUpdateStatus(order.id, 'completed')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-colors shadow-xs cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>จัดส่งแล้ว</span>
              </button>
            )}

            {onDeleteOrder && canDeleteOrderPerm && (
              <button
                id="btn-delete-order-detail-footer"
                type="button"
                onClick={() => onDeleteOrder(order)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>ลบออเดอร์</span>
              </button>
            )}
          </div>

          <button
            onClick={onClose}
            className="px-5 py-2 rounded-xl bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 text-xs font-semibold transition-colors cursor-pointer"
          >
            ปิดหน้าต่าง
          </button>
        </div>
      </div>
    </div>
  );
};
