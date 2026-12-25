import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  Camera,
  CheckCircle2,
  Download,
  Gift,
  Layers,
  Minus,
  Plus,
  Printer,
  QrCode,
  Receipt,
  Search,
  Share2,
  ShoppingCart,
  Sparkles,
  Trash2,
  User,
  X,
  XCircle,
} from 'lucide-react';
import type {
  CashvanPaymentMethod,
  CashvanPromotion,
  CashvanSaleRecord,
  CashvanTripRecord,
  CashvanVanStockRow,
  Customer,
  Product,
  StaffUser,
} from '../types';
import {
  computeMaxBundlesFromVanStock,
  evaluateCashvanCart,
  getBundleRegularPrice,
  isPromotionEligibleForContext,
} from '../services/cashvanPromotionEngine';
import {
  printCashvanThermalReceipt,
  shareOrDownloadCashvanReceiptImage,
} from '../utils/cashvanReceipt';
import { uploadWarehouseSaleSlipToDrive } from '../services/googleDrive';
import { normalizeInventoryProductKey } from '../services/warehouseInventoryService';

interface CashvanPosTabProps {
  activeTrip: CashvanTripRecord | null;
  activeTripLedger: CashvanVanStockRow[];
  activeTripSales: CashvanSaleRecord[];
  promotions: CashvanPromotion[];
  products: Product[];
  customers: Customer[];
  warehouseName?: string;
  currentUser: StaffUser;
  canSell: boolean;
  onCompleteSale: (saleInput: Omit<CashvanSaleRecord, 'id' | 'receiptNumber' | 'createdAt' | 'status'>) => Promise<CashvanSaleRecord>;
  onVoidSale: (saleId: string, reason: string) => Promise<void>;
  onGoToLoadTab: () => void;
  onShowToast?: (type: 'success' | 'error' | 'info' | 'warning', title: string, message?: string) => void;
}

async function compressImageFileToDataUrl(file: File, maxDim = 960): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('อ่านไฟล์รูปไม่สำเร็จ'));
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve(String(reader.result || ''));
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.72));
      };
      img.onerror = () => resolve(String(reader.result || ''));
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

export const CashvanPosTab: React.FC<CashvanPosTabProps> = ({
  activeTrip,
  activeTripLedger,
  activeTripSales,
  promotions,
  products,
  customers,
  warehouseName,
  currentUser,
  canSell,
  onCompleteSale,
  onVoidSale,
  onGoToLoadTab,
  onShowToast,
}) => {
  const [catalogMode, setCatalogMode] = useState<'products' | 'bundles' | 'history'>('products');
  const [search, setSearch] = useState('');

  // Cart state
  const [productQtyByKey, setProductQtyByKey] = useState<Record<string, number>>({});
  const [bundleQtyByPromoId, setBundleQtyByPromoId] = useState<Record<string, number>>({});
  const [manualDiscountMode, setManualDiscountMode] = useState<'amount' | 'percent'>('amount');
  const [manualDiscountInput, setManualDiscountInput] = useState<string>('');

  // Customer & Payment state
  const [isWalkIn, setIsWalkIn] = useState(true);
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [customerSearch, setCustomerSearch] = useState('');
  const [walkInName, setWalkInName] = useState('');
  const [walkInPhone, setWalkInPhone] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<CashvanPaymentMethod>('cash');
  const [cashReceivedInput, setCashReceivedInput] = useState<string>('');
  const [transferRef, setTransferRef] = useState('');
  const [transferSlipUrl, setTransferSlipUrl] = useState<string>('');
  const [isUploadingSlip, setIsUploadingSlip] = useState(false);
  const [saleNote, setSaleNote] = useState('');
  const [isSavingSale, setIsSavingSale] = useState(false);

  // Mobile checkout sheet & Receipt modal
  const [isMobileCheckoutOpen, setIsMobileCheckoutOpen] = useState(false);
  const [receiptSale, setReceiptSale] = useState<CashvanSaleRecord | null>(null);
  const [isSharingImage, setIsSharingImage] = useState(false);
  const [voidTargetSale, setVoidTargetSale] = useState<CashvanSaleRecord | null>(null);
  const [voidReason, setVoidReason] = useState('');

  const slipInputRef = useRef<HTMLInputElement | null>(null);

  const vanStockByKey = useMemo(() => {
    const m = new Map<string, CashvanVanStockRow>();
    activeTripLedger.forEach((r) => m.set(r.productKey, r));
    return m;
  }, [activeTripLedger]);

  const eligiblePromotions = useMemo(() => {
    if (!activeTrip) return [];
    return promotions.filter((p) =>
      isPromotionEligibleForContext(p, {
        dateYmd: activeTrip.tripDate,
        warehouseId: activeTrip.warehouseId,
        routeId: activeTrip.routeId,
      })
    );
  }, [promotions, activeTrip]);

  const eligibleBundles = useMemo(
    () => eligiblePromotions.filter((p) => p.type === 'bundle' && (p.bundleItems?.length || 0) > 0),
    [eligiblePromotions]
  );

  const cartEval = useMemo(() => {
    const prodInputs = activeTripLedger
      .filter((r) => (productQtyByKey[r.productKey] || 0) > 0)
      .map((r) => ({
        productKey: r.productKey,
        productId: r.productId,
        sku: r.sku,
        productName: r.productName,
        unit: r.unit,
        qty: productQtyByKey[r.productKey] || 0,
        regularUnitPrice: r.unitPrice,
      }));

    const bundleInputs = Object.entries(bundleQtyByPromoId)
      .filter(([, qty]) => Number(qty) > 0)
      .map(([promotionId, qty]) => ({ promotionId, qty: Number(qty) }));

    return evaluateCashvanCart({
      productsInCart: prodInputs,
      bundlesInCart: bundleInputs,
      eligiblePromotions,
      vanStockByKey,
      allProducts: products,
      manualDiscountMode,
      manualDiscountInput: Number(manualDiscountInput) || 0,
    });
  }, [
    activeTripLedger,
    productQtyByKey,
    bundleQtyByPromoId,
    eligiblePromotions,
    vanStockByKey,
    products,
    manualDiscountMode,
    manualDiscountInput,
  ]);

  const filteredVanStock = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activeTripLedger.filter((r) => {
      if (r.systemRemainingQty <= 0 && !(productQtyByKey[r.productKey] > 0)) return false;
      if (!q) return true;
      return `${r.productName} ${r.sku || ''}`.toLowerCase().includes(q);
    });
  }, [activeTripLedger, search, productQtyByKey]);

  const filteredCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    const list = customers.filter((c) => {
      if (!q) return true;
      return `${c.name} ${c.phone || ''} ${c.routeName || ''}`.toLowerCase().includes(q);
    });
    return list.slice(0, 60);
  }, [customers, customerSearch]);

  const selectedCustomer = useMemo(
    () => customers.find((c) => (c.id || c.name) === selectedCustomerId),
    [customers, selectedCustomerId]
  );

  const totalCartUnits = useMemo(
    () => cartEval.items.reduce((sum, l) => sum + l.qty, 0),
    [cartEval.items]
  );

  const cashReceivedNum = Number(cashReceivedInput) || 0;
  const cashChange =
    paymentMethod === 'cash' && cashReceivedNum > 0
      ? Math.max(0, cashReceivedNum - cartEval.netTotal)
      : 0;

  const canSellOnThisTrip =
    canSell &&
    activeTrip &&
    (activeTrip.status === 'active' ||
      (activeTrip.status === 'draft' && activeTripLedger.some((r) => r.systemRemainingQty > 0)));

  const handleAdjustProductQty = (productKey: string, delta: number) => {
    const row = vanStockByKey.get(productKey);
    if (!row) return;
    setProductQtyByKey((prev) => {
      const nextQty = Math.max(0, (prev[productKey] || 0) + delta);
      if (nextQty > row.systemRemainingQty) {
        onShowToast?.(
          'warning',
          'สต็อกบนรถไม่พอ',
          `${row.productName} เหลือบนรถ ${row.systemRemainingQty} ${row.unit}`
        );
        return prev;
      }
      const next = { ...prev };
      if (nextQty === 0) delete next[productKey];
      else next[productKey] = nextQty;
      return next;
    });
  };

  const handleAdjustBundleQty = (promo: CashvanPromotion, delta: number) => {
    const maxSets = computeMaxBundlesFromVanStock(promo, vanStockByKey);
    setBundleQtyByPromoId((prev) => {
      const nextQty = Math.max(0, (prev[promo.id] || 0) + delta);
      if (nextQty > maxSets) {
        onShowToast?.(
          'warning',
          'สต็อกสินค้าในเซ็ตไม่พอ',
          `จัดเซ็ต "${promo.name}" ได้สูงสุด ${maxSets} เซ็ตจากของคงเหลือบนรถ`
        );
        return prev;
      }
      const next = { ...prev };
      if (nextQty === 0) delete next[promo.id];
      else next[promo.id] = nextQty;
      return next;
    });
  };

  const handleUploadSlip = async (file?: File | null) => {
    if (!file) return;
    setIsUploadingSlip(true);
    try {
      const compressed = await compressImageFileToDataUrl(file);
      try {
        const uploaded = await uploadWarehouseSaleSlipToDrive(compressed, {
          saleDate: activeTrip?.tripDate || new Date().toISOString().slice(0, 10),
          billNumber: activeTrip?.tripCode,
          recordedBy: currentUser.name || currentUser.email,
        });
        setTransferSlipUrl(uploaded?.webViewLink || uploaded?.localDataUrl || compressed);
      } catch {
        setTransferSlipUrl(compressed);
      }
      onShowToast?.('success', 'แนบสลิปโอนเงินแล้ว');
    } catch {
      onShowToast?.('error', 'อัปโหลดสลิปไม่สำเร็จ');
    } finally {
      setIsUploadingSlip(false);
    }
  };

  const resetCart = () => {
    setProductQtyByKey({});
    setBundleQtyByPromoId({});
    setManualDiscountInput('');
    setCashReceivedInput('');
    setTransferRef('');
    setTransferSlipUrl('');
    setSaleNote('');
    setWalkInName('');
    setWalkInPhone('');
    setIsMobileCheckoutOpen(false);
  };

  const handleCheckout = async () => {
    if (!activeTrip || !canSellOnThisTrip) return;
    if (cartEval.items.length === 0) return;
    if (cartEval.stockShortages.length > 0) {
      onShowToast?.(
        'error',
        'สต็อกบนรถไม่เพียงพอ',
        cartEval.stockShortages
          .map((s) => `${s.productName} ต้องการ ${s.requiredQty} แต่เหลือ ${s.availableQty}`)
          .join(', ')
      );
      return;
    }

    const finalCustomerName = isWalkIn
      ? walkInName.trim() || 'ลูกค้าขาจร (เงินสดหน้ารถ)'
      : selectedCustomer?.name || 'ลูกค้าทั่วไป';
    const finalCustomerPhone = isWalkIn
      ? walkInPhone.trim() || undefined
      : selectedCustomer?.phone || undefined;

    setIsSavingSale(true);
    try {
      const saved = await onCompleteSale({
        tripId: activeTrip.id,
        warehouseId: activeTrip.warehouseId,
        saleDate: activeTrip.tripDate,
        vehiclePlate: activeTrip.vehiclePlate,
        routeName: activeTrip.routeName,
        salespersonId: activeTrip.salespersonId || currentUser.id,
        salespersonName: activeTrip.salespersonName || currentUser.name,
        customerId: isWalkIn ? undefined : selectedCustomer?.id,
        customerName: finalCustomerName,
        customerPhone: finalCustomerPhone,
        isWalkIn,
        items: cartEval.items,
        appliedPromotions: cartEval.appliedPromotions,
        subtotalBeforeDiscount: cartEval.subtotalBeforeDiscount,
        promoDiscountTotal: cartEval.promoDiscountTotal,
        manualBillDiscount: cartEval.manualBillDiscount,
        manualBillDiscountMode: manualDiscountMode,
        manualBillDiscountInput: Number(manualDiscountInput) || 0,
        netTotal: cartEval.netTotal,
        paymentMethod,
        cashReceived:
          paymentMethod === 'cash'
            ? cashReceivedNum > 0
              ? cashReceivedNum
              : cartEval.netTotal
            : undefined,
        cashChange: paymentMethod === 'cash' ? cashChange : undefined,
        transferSlipUrl: paymentMethod === 'transfer' ? transferSlipUrl || undefined : undefined,
        transferRef: paymentMethod === 'transfer' ? transferRef.trim() || undefined : undefined,
        note: saleNote.trim() || undefined,
      });
      resetCart();
      setReceiptSale(saved);
    } finally {
      setIsSavingSale(false);
    }
  };

  const handleShareReceipt = async (sale: CashvanSaleRecord, preferShare: boolean) => {
    setIsSharingImage(true);
    try {
      const mode = await shareOrDownloadCashvanReceiptImage(sale, warehouseName, preferShare);
      onShowToast?.(
        'success',
        mode === 'shared' ? 'เปิดหน้าต่างแชร์รูปใบเสร็จแล้ว' : 'บันทึกรูปใบเสร็จ PNG แล้ว',
        sale.receiptNumber
      );
    } catch {
      onShowToast?.('error', 'ไม่สามารถสร้างรูปใบเสร็จได้');
    } finally {
      setIsSharingImage(false);
    }
  };

  if (!activeTrip) {
    return (
      <div className="nordic-card p-8 text-center space-y-3">
        <ShoppingCart className="w-10 h-10 text-slate-400 mx-auto" />
        <h3 className="text-base font-semibold text-slate-900">ยังไม่มีรอบวิ่งที่เปิดใช้งาน</h3>
        <p className="text-sm text-slate-500">
          กรุณาเปิดรอบวิ่งและเบิกสินค้าขึ้นรถก่อนเริ่มบันทึกการขายหน้ารถ
        </p>
        <button
          type="button"
          onClick={onGoToLoadTab}
          className="nordic-btn-dark px-5 py-2.5 text-sm font-medium"
        >
          ไปหน้าเบิกสินค้าขึ้นรถ
        </button>
      </div>
    );
  }

  if (activeTripLedger.length === 0) {
    return (
      <div className="nordic-card p-8 text-center space-y-3">
        <AlertTriangle className="w-10 h-10 text-amber-500 mx-auto" />
        <h3 className="text-base font-semibold text-slate-900">
          ยังไม่มีสินค้าพร้อมขายบนรถ {activeTrip.vehiclePlate}
        </h3>
        <p className="text-sm text-slate-500">
          ส่งใบขอเบิกสินค้าขึ้นรถและให้สโตร์กดอนุมัติจ่ายคลังก่อน ระบบจะเติมสต็อกพร้อมขายทันที
        </p>
        <button
          type="button"
          onClick={onGoToLoadTab}
          className="nordic-btn-dark px-5 py-2.5 text-sm font-medium"
        >
          เบิกสินค้าขึ้นรถเลย
        </button>
      </div>
    );
  }

  // Reusable Checkout Panel (used on Desktop right column & Mobile sheet)
  const renderCartPanel = () => (
    <div className="space-y-4">
      {/* Customer Selection */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5">
            <User className="w-3.5 h-3.5 text-[#1D5297]" />
            ลูกค้า
          </span>
          <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setIsWalkIn(true)}
              className={`px-2.5 py-1 text-xs font-medium rounded-md ${
                isWalkIn ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              ลูกค้าขาจร
            </button>
            <button
              type="button"
              onClick={() => setIsWalkIn(false)}
              className={`px-2.5 py-1 text-xs font-medium rounded-md ${
                !isWalkIn ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              ลูกค้าในระบบ
            </button>
          </div>
        </div>

        {isWalkIn ? (
          <div className="grid grid-cols-2 gap-2">
            <input
              type="text"
              value={walkInName}
              onChange={(e) => setWalkInName(e.target.value)}
              placeholder="ชื่อร้าน / ลูกค้า (ไม่บังคับ)"
              className="px-3 py-2 text-xs rounded-lg border border-slate-200 bg-white"
            />
            <input
              type="tel"
              value={walkInPhone}
              onChange={(e) => setWalkInPhone(e.target.value)}
              placeholder="เบอร์โทร (ไม่บังคับ)"
              className="px-3 py-2 text-xs rounded-lg border border-slate-200 bg-white"
            />
          </div>
        ) : (
          <div className="space-y-1.5">
            <input
              type="text"
              value={customerSearch}
              onChange={(e) => setCustomerSearch(e.target.value)}
              placeholder="พิมพ์ชื่อร้านหรือเบอร์โทรเพื่อค้นหา..."
              className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200 bg-white"
            />
            <select
              value={selectedCustomerId}
              onChange={(e) => setSelectedCustomerId(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 bg-white"
            >
              <option value="">-- เลือกร้านค้าในระบบ ({filteredCustomers.length}) --</option>
              {filteredCustomers.map((c) => (
                <option key={c.id || c.name} value={c.id || c.name}>
                  {c.name}
                  {c.routeName ? ` (${c.routeName})` : ''}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Cart Lines */}
      <div className="border-t border-slate-200 pt-3 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-700">
            รายการในตะกร้า ({cartEval.items.length})
          </span>
          {cartEval.items.length > 0 && (
            <button
              type="button"
              onClick={resetCart}
              className="text-xs text-rose-600 hover:underline inline-flex items-center gap-1"
            >
              <Trash2 className="w-3 h-3" />
              ล้างตะกร้า
            </button>
          )}
        </div>

        {cartEval.items.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-400 bg-slate-50 rounded-xl border border-dashed border-slate-200">
            แตะสินค้าหรือเซ็ตโปรโมชั่นทางซ้ายเพื่อเพิ่มลงตะกร้า
          </div>
        ) : (
          <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 pr-1">
            {cartEval.items.map((line) => (
              <div key={line.id} className="py-2 flex items-start justify-between gap-2 text-xs">
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-slate-900 flex items-center gap-1.5 flex-wrap">
                    <span className="truncate">{line.productName}</span>
                    {line.lineType === 'freebie' && (
                      <span className="text-[11px] font-semibold text-emerald-700">· แถมฟรี</span>
                    )}
                    {line.lineType === 'bundle' && (
                      <span className="text-[11px] font-semibold text-[#C98A2E]">· เซ็ตโปร</span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-500 font-mono">
                    {line.qty} {line.unit} × ฿{line.unitPrice.toLocaleString('th-TH')}
                    {line.discountAmount > 0 && line.lineType !== 'freebie' && (
                      <span className="text-emerald-700 ml-1.5">
                        (ประหยัด ฿{line.discountAmount.toLocaleString('th-TH')})
                      </span>
                    )}
                  </div>
                </div>
                <div className="text-right font-mono font-bold text-slate-900 shrink-0">
                  {line.lineType === 'freebie' ? (
                    <span className="text-emerald-700">ฟรี</span>
                  ) : (
                    `฿${line.lineTotal.toLocaleString('th-TH')}`
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Smart Upsell Hints */}
      {cartEval.upsellHints.length > 0 && (
        <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 space-y-1">
          <div className="text-[11px] font-semibold text-amber-900 inline-flex items-center gap-1">
            <Sparkles className="w-3.5 h-3.5 text-amber-600" />
            แนะนำโปรโมชั่นใกล้ถึงเกณฑ์
          </div>
          {cartEval.upsellHints.map((h) => (
            <div key={h.promotionId + h.message} className="text-[11px] text-amber-800">
              • {h.message}
            </div>
          ))}
        </div>
      )}

      {/* Stock Shortage Alert */}
      {cartEval.stockShortages.length > 0 && (
        <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 space-y-1">
          <div className="font-semibold inline-flex items-center gap-1">
            <AlertTriangle className="w-3.5 h-3.5" />
            สต็อกบนรถไม่พอสำหรับรายการนี้ (รวมของแถม/เซ็ต)
          </div>
          {cartEval.stockShortages.map((s) => (
            <div key={s.productKey} className="font-mono text-[11px]">
              • {s.productName}: ต้องการ {s.requiredQty} / เหลือ {s.availableQty} {s.unit}
            </div>
          ))}
        </div>
      )}

      {/* Manual Bill Discount */}
      {cartEval.items.length > 0 && (
        <div className="flex items-center gap-2 pt-1">
          <span className="text-xs text-slate-600 whitespace-nowrap">ส่วนลดท้ายบิล:</span>
          <select
            value={manualDiscountMode}
            onChange={(e) => setManualDiscountMode(e.target.value as 'amount' | 'percent')}
            className="px-2 py-1.5 text-xs rounded-lg border border-slate-200 bg-white"
          >
            <option value="amount">บาท (฿)</option>
            <option value="percent">%</option>
          </select>
          <input
            type="number"
            min={0}
            value={manualDiscountInput}
            onChange={(e) => setManualDiscountInput(e.target.value)}
            placeholder="0"
            className="w-24 px-2.5 py-1.5 text-xs font-mono text-right rounded-lg border border-slate-200 bg-white"
          />
        </div>
      )}

      {/* Totals Breakdown */}
      <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5 text-xs">
        <div className="flex justify-between text-slate-600">
          <span>รวมมูลค่าสินค้า</span>
          <span className="font-mono">฿{cartEval.subtotalBeforeDiscount.toLocaleString('th-TH')}</span>
        </div>
        {cartEval.promoDiscountTotal > 0 && (
          <div className="flex justify-between text-emerald-700 font-medium">
            <span>ส่วนลดโปรโมชั่นอัตโนมัติ</span>
            <span className="font-mono">-฿{cartEval.promoDiscountTotal.toLocaleString('th-TH')}</span>
          </div>
        )}
        {cartEval.manualBillDiscount > 0 && (
          <div className="flex justify-between text-emerald-700 font-medium">
            <span>ส่วนลดท้ายบิลเพิ่มเติม</span>
            <span className="font-mono">-฿{cartEval.manualBillDiscount.toLocaleString('th-TH')}</span>
          </div>
        )}
        <div className="flex justify-between items-baseline pt-2 border-t border-slate-200">
          <span className="text-sm font-bold text-slate-900">ยอดชำระสุทธิ</span>
          <span className="text-xl font-bold font-mono text-[#12376A]">
            ฿{cartEval.netTotal.toLocaleString('th-TH')}
          </span>
        </div>
      </div>

      {/* Payment Method: Cash / Transfer + Slip */}
      <div className="space-y-2.5">
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setPaymentMethod('cash')}
            className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
              paymentMethod === 'cash'
                ? 'border-[#1D5297] bg-blue-50 text-[#12376A]'
                : 'border-slate-200 bg-white text-slate-600'
            }`}
          >
            <Banknote className="w-4 h-4" />
            เงินสด
          </button>
          <button
            type="button"
            onClick={() => setPaymentMethod('transfer')}
            className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
              paymentMethod === 'transfer'
                ? 'border-[#1D5297] bg-blue-50 text-[#12376A]'
                : 'border-slate-200 bg-white text-slate-600'
            }`}
          >
            <QrCode className="w-4 h-4" />
            โอนเงิน / สลิป
          </button>
        </div>

        {paymentMethod === 'cash' ? (
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-600 whitespace-nowrap">รับเงินมา:</span>
              <input
                type="number"
                min={0}
                value={cashReceivedInput}
                onChange={(e) => setCashReceivedInput(e.target.value)}
                placeholder={String(cartEval.netTotal || 0)}
                className="flex-1 px-3 py-2 text-sm font-mono font-bold text-right rounded-lg border border-slate-200 bg-white"
              />
            </div>
            {cartEval.netTotal > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {[cartEval.netTotal, 100, 500, 1000].map((amt, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => setCashReceivedInput(String(amt))}
                    className="px-2.5 py-1 text-xs font-mono rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
                  >
                    {i === 0 ? 'พอดี' : `฿${amt.toLocaleString('th-TH')}`}
                  </button>
                ))}
              </div>
            )}
            {cashReceivedNum > 0 && (
              <div className="flex justify-between text-xs px-2">
                <span className="text-slate-600">เงินทอน</span>
                <span
                  className={`font-mono font-bold ${
                    cashReceivedNum < cartEval.netTotal ? 'text-rose-600' : 'text-emerald-700'
                  }`}
                >
                  {cashReceivedNum < cartEval.netTotal
                    ? `ขาด ฿${(cartEval.netTotal - cashReceivedNum).toLocaleString('th-TH')}`
                    : `฿${cashChange.toLocaleString('th-TH')}`}
                </span>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-2">
            <input
              type="text"
              value={transferRef}
              onChange={(e) => setTransferRef(e.target.value)}
              placeholder="เลขอ้างอิงสลิป / ธนาคาร (ไม่บังคับ)"
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 bg-white"
            />
            <input
              ref={slipInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => void handleUploadSlip(e.target.files?.[0])}
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={isUploadingSlip}
                onClick={() => slipInputRef.current?.click()}
                className="flex-1 nordic-btn-soft min-h-[44px] px-3 py-2 text-xs font-medium inline-flex items-center justify-center gap-1.5"
              >
                <Camera className="w-4 h-4" />
                {isUploadingSlip
                  ? 'กำลังอัปโหลดสลิป...'
                  : transferSlipUrl
                  ? 'เปลี่ยนรูปสลิปโอนเงิน'
                  : 'ถ่ายรูป / แนบสลิปโอนเงิน'}
              </button>
              {transferSlipUrl && (
                <img
                  src={transferSlipUrl}
                  alt="สลิปโอนเงิน"
                  referrerPolicy="no-referrer"
                  className="w-11 h-11 rounded-lg object-cover border border-slate-200 shrink-0"
                />
              )}
            </div>
          </div>
        )}

        <input
          type="text"
          value={saleNote}
          onChange={(e) => setSaleNote(e.target.value)}
          placeholder="หมายเหตุบิล (ไม่บังคับ)"
          className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 bg-white"
        />
      </div>

      {/* Confirm Sale CTA */}
      <button
        type="button"
        disabled={
          !canSellOnThisTrip ||
          cartEval.items.length === 0 ||
          cartEval.stockShortages.length > 0 ||
          isSavingSale
        }
        onClick={handleCheckout}
        className="w-full nordic-btn-dark min-h-[48px] px-4 py-3 text-sm font-bold disabled:opacity-50 inline-flex items-center justify-center gap-2"
      >
        <CheckCircle2 className="w-5 h-5" />
        {isSavingSale
          ? 'กำลังบันทึกบิล...'
          : `ยืนยันการขาย · ฿${cartEval.netTotal.toLocaleString('th-TH')}`}
      </button>
    </div>
  );

  return (
    <div className="pb-20 lg:pb-0">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left 7 cols: Product & Bundle Catalog + Bill History */}
        <div className="lg:col-span-7 space-y-4">
          <div className="nordic-card p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => setCatalogMode('products')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap ${
                    catalogMode === 'products'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600'
                  }`}
                >
                  สินค้าบนรถ ({filteredVanStock.length})
                </button>
                <button
                  type="button"
                  onClick={() => setCatalogMode('bundles')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap inline-flex items-center gap-1 ${
                    catalogMode === 'bundles'
                      ? 'bg-white text-[#12376A] shadow-sm'
                      : 'text-slate-600'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5 text-[#C98A2E]" />
                  เซ็ตโปรโมชั่น ({eligibleBundles.length})
                </button>
                <button
                  type="button"
                  onClick={() => setCatalogMode('history')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap ${
                    catalogMode === 'history'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600'
                  }`}
                >
                  บิลรอบนี้ ({activeTripSales.length})
                </button>
              </div>

              {catalogMode === 'products' && (
                <div className="relative flex-1 max-w-xs">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="ค้นหาสินค้าบนรถ..."
                    className="w-full pl-9 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 bg-white"
                  />
                </div>
              )}
            </div>

            {eligiblePromotions.length > 0 && catalogMode !== 'history' && (
              <div className="text-xs text-slate-600 flex items-center gap-1.5 flex-wrap">
                <Gift className="w-3.5 h-3.5 text-[#C98A2E] shrink-0" />
                <span>โปรโมชั่นที่เปิดใช้วันนี้:</span>
                <span className="font-medium text-slate-800">
                  {eligiblePromotions
                    .slice(0, 4)
                    .map((p) => p.name)
                    .join(' · ')}
                  {eligiblePromotions.length > 4 ? ` (+${eligiblePromotions.length - 4})` : ''}
                </span>
              </div>
            )}
          </div>

          {catalogMode === 'products' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {filteredVanStock.length === 0 ? (
                <div className="sm:col-span-2 nordic-card p-8 text-center text-sm text-slate-500">
                  ไม่พบสินค้าที่พร้อมขายบนรถ
                </div>
              ) : (
                filteredVanStock.map((row) => {
                  const inCart = productQtyByKey[row.productKey] || 0;
                  const usedTotal = cartEval.requiredQtyByProductKey[row.productKey] || 0;
                  const remainAfterCart = Math.max(0, row.systemRemainingQty - usedTotal);

                  // Check if any Buy X Get Y or Tier promo applies to this product
                  const matchingPromo = eligiblePromotions.find(
                    (p) =>
                      (p.type === 'buy_x_get_y' &&
                        normalizeInventoryProductKey(p.buyProductName) === row.productKey) ||
                      (p.type === 'tiered_price' &&
                        normalizeInventoryProductKey(p.tierProductName) === row.productKey)
                  );

                  return (
                    <div
                      key={row.productKey}
                      className={`nordic-card p-4 flex flex-col justify-between gap-3 transition-colors ${
                        inCart > 0 ? 'border-[#1D5297] bg-blue-50/20' : ''
                      }`}
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <h4 className="text-sm font-semibold text-slate-900 leading-snug">
                            {row.productName}
                          </h4>
                          <span className="font-mono text-sm font-bold text-[#12376A] shrink-0">
                            ฿{row.unitPrice.toLocaleString('th-TH')}
                          </span>
                        </div>
                        <div className="text-xs text-slate-500 mt-1 flex items-center gap-1.5 flex-wrap">
                          <span>หน่วย: {row.unit}</span>
                          <span aria-hidden="true">·</span>
                          <span
                            className={`font-mono font-semibold ${
                              remainAfterCart <= 5 ? 'text-amber-700' : 'text-slate-700'
                            }`}
                          >
                            เหลือบนรถ {remainAfterCart}
                          </span>
                        </div>
                        {matchingPromo && (
                          <div className="text-[11px] font-medium text-[#C98A2E] mt-1">
                            โปร: {matchingPromo.name}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-1">
                        {inCart === 0 ? (
                          <button
                            type="button"
                            disabled={!canSellOnThisTrip || remainAfterCart <= 0}
                            onClick={() => handleAdjustProductQty(row.productKey, 1)}
                            className="w-full nordic-btn-soft min-h-[44px] px-3 py-2 text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-40"
                          >
                            <Plus className="w-4 h-4" />
                            เพิ่มลงตะกร้า
                          </button>
                        ) : (
                          <div className="w-full flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => handleAdjustProductQty(row.productKey, -1)}
                              className="min-w-[44px] min-h-[44px] rounded-xl border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-center text-slate-700"
                            >
                              <Minus className="w-4 h-4" />
                            </button>
                            <input
                              type="number"
                              min={0}
                              max={row.systemRemainingQty}
                              value={inCart}
                              onChange={(e) => {
                                const val = Math.max(
                                  0,
                                  Math.min(
                                    row.systemRemainingQty,
                                    Math.floor(Number(e.target.value) || 0)
                                  )
                                );
                                setProductQtyByKey((prev) => {
                                  const next = { ...prev };
                                  if (val === 0) delete next[row.productKey];
                                  else next[row.productKey] = val;
                                  return next;
                                });
                              }}
                              className="w-20 min-h-[44px] text-center font-mono text-base font-bold rounded-xl border border-[#1D5297] bg-white text-[#12376A]"
                            />
                            <button
                              type="button"
                              disabled={remainAfterCart <= 0}
                              onClick={() => handleAdjustProductQty(row.productKey, 1)}
                              className="min-w-[44px] min-h-[44px] rounded-xl bg-[#1D5297] text-white hover:bg-[#12376A] disabled:opacity-40 flex items-center justify-center"
                            >
                              <Plus className="w-4 h-4" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {catalogMode === 'bundles' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {eligibleBundles.length === 0 ? (
                <div className="sm:col-span-2 nordic-card p-8 text-center text-sm text-slate-500">
                  ยังไม่มีเซ็ตโปรโมชั่นที่เปิดใช้งานสำหรับรอบวิ่งนี้
                </div>
              ) : (
                eligibleBundles.map((promo) => {
                  const maxSets = computeMaxBundlesFromVanStock(promo, vanStockByKey);
                  const inCart = bundleQtyByPromoId[promo.id] || 0;
                  const regPrice = getBundleRegularPrice(promo);
                  const save = Math.max(0, regPrice - (promo.bundlePrice || 0));

                  return (
                    <div
                      key={promo.id}
                      className={`nordic-card p-4 flex flex-col justify-between gap-3 ${
                        inCart > 0 ? 'border-[#C98A2E] bg-amber-50/20' : ''
                      }`}
                    >
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-mono text-slate-500">
                          {promo.code} · จัดได้สูงสุด {maxSets} เซ็ตจากของบนรถ
                        </div>
                        <h4 className="text-sm font-bold text-slate-900">{promo.name}</h4>
                        <div className="text-xs text-slate-600 space-y-0.5">
                          {(promo.bundleItems || []).map((c, idx) => (
                            <div key={idx}>
                              • {c.productName} × {c.qty} {c.unit}
                            </div>
                          ))}
                        </div>
                        <div className="pt-1 flex items-baseline gap-2">
                          <span className="font-mono text-base font-bold text-[#12376A]">
                            ฿{(promo.bundlePrice || 0).toLocaleString('th-TH')}
                          </span>
                          {save > 0 && (
                            <span className="text-xs font-mono text-slate-400 line-through">
                              ฿{regPrice.toLocaleString('th-TH')}
                            </span>
                          )}
                          {save > 0 && (
                            <span className="text-xs font-semibold text-emerald-700">
                              ประหยัด ฿{save.toLocaleString('th-TH')}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        {inCart === 0 ? (
                          <button
                            type="button"
                            disabled={!canSellOnThisTrip || maxSets <= 0}
                            onClick={() => handleAdjustBundleQty(promo, 1)}
                            className="w-full nordic-btn-dark min-h-[44px] px-3 py-2 text-xs font-semibold disabled:opacity-40"
                          >
                            {maxSets > 0 ? '+ เพิ่มเซ็ตนี้ลงตะกร้า' : 'ของบนรถไม่พอจัดเซ็ต'}
                          </button>
                        ) : (
                          <div className="w-full flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => handleAdjustBundleQty(promo, -1)}
                              className="min-w-[44px] min-h-[44px] rounded-xl border border-slate-200 bg-white flex items-center justify-center"
                            >
                              <Minus className="w-4 h-4" />
                            </button>
                            <span className="font-mono text-base font-bold text-[#12376A]">
                              {inCart} เซ็ต
                            </span>
                            <button
                              type="button"
                              disabled={inCart >= maxSets}
                              onClick={() => handleAdjustBundleQty(promo, 1)}
                              className="min-w-[44px] min-h-[44px] rounded-xl bg-[#1D5297] text-white disabled:opacity-40 flex items-center justify-center"
                            >
                              <Plus className="w-4 h-4" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {catalogMode === 'history' && (
            <div className="nordic-card divide-y divide-slate-100">
              {activeTripSales.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">
                  ยังไม่มีบิลขายในรอบวิ่งนี้
                </div>
              ) : (
                activeTripSales.map((sale) => (
                  <div
                    key={sale.id}
                    className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="text-sm font-semibold text-slate-900 flex items-center gap-2 flex-wrap">
                        <span className="font-mono">{sale.receiptNumber}</span>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span className="truncate">{sale.customerName}</span>
                        {sale.status === 'voided' && (
                          <span className="text-xs font-bold text-rose-600">· ยกเลิกแล้ว</span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500">
                        {new Date(sale.createdAt).toLocaleTimeString('th-TH', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}{' '}
                        · {sale.paymentMethod === 'cash' ? 'เงินสด' : 'โอนเงิน'} ·{' '}
                        {sale.items.length} รายการ
                      </div>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                      <span
                        className={`font-mono text-base font-bold ${
                          sale.status === 'voided'
                            ? 'line-through text-slate-400'
                            : 'text-[#12376A]'
                        }`}
                      >
                        ฿{sale.netTotal.toLocaleString('th-TH')}
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setReceiptSale(sale)}
                          className="nordic-btn-soft px-2.5 py-1.5 text-xs font-medium inline-flex items-center gap-1"
                        >
                          <Receipt className="w-3.5 h-3.5" />
                          ใบเสร็จ
                        </button>
                        {sale.status !== 'voided' && canSellOnThisTrip && (
                          <button
                            type="button"
                            onClick={() => {
                              setVoidTargetSale(sale);
                              setVoidReason('');
                            }}
                            className="px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 rounded-lg"
                          >
                            ยกเลิก
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>

        {/* Right 5 cols (Desktop): Sticky Live Cart & Payment */}
        <div className="hidden lg:block lg:col-span-5 sticky top-4">
          <div className="nordic-card p-5">{renderCartPanel()}</div>
        </div>
      </div>

      {/* Mobile Sticky Bottom Checkout Bar (<=15% viewport height) */}
      <div className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 border-t border-slate-200 px-4 py-2.5 shadow-lg">
        <button
          type="button"
          onClick={() => setIsMobileCheckoutOpen(true)}
          className="w-full nordic-btn-dark min-h-[48px] px-4 py-2.5 flex items-center justify-between gap-3"
        >
          <span className="inline-flex items-center gap-2 text-sm font-semibold">
            <ShoppingCart className="w-4 h-4" />
            ตะกร้า ({totalCartUnits} ชิ้น)
          </span>
          <span className="font-mono text-base font-bold">
            ฿{cartEval.netTotal.toLocaleString('th-TH')} →
          </span>
        </button>
      </div>

      {/* Mobile Checkout Modal */}
      {isMobileCheckoutOpen && (
        <div className="lg:hidden fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3">
          <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">สรุปตะกร้าและรับชำระเงิน</h3>
              <button
                type="button"
                onClick={() => setIsMobileCheckoutOpen(false)}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 overflow-y-auto flex-1">{renderCartPanel()}</div>
          </div>
        </div>
      )}

      {/* Receipt Preview & Print / Share Modal */}
      {receiptSale && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Receipt className="w-4 h-4 text-[#1D5297]" />
                <span className="text-sm font-bold text-slate-900">
                  ใบเสร็จรับเงิน {receiptSale.receiptNumber}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setReceiptSale(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-3 text-xs flex-1">
              <div className="text-center pb-3 border-b border-dashed border-slate-300">
                <div className="text-base font-bold text-[#12376A]">ใบเสร็จรับเงินอย่างย่อ</div>
                <div className="text-slate-500">
                  หน่วยรถขายเงินสด{warehouseName ? ` · ${warehouseName}` : ''}
                </div>
              </div>

              <div className="space-y-1 text-slate-700">
                <div className="flex justify-between">
                  <span className="text-slate-500">เลขที่บิล</span>
                  <span className="font-mono font-semibold">{receiptSale.receiptNumber}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">ลูกค้า</span>
                  <span className="font-medium">{receiptSale.customerName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">รถ / ผู้ขาย</span>
                  <span>
                    {receiptSale.vehiclePlate} · {receiptSale.salespersonName}
                  </span>
                </div>
              </div>

              <div className="border-t border-b border-dashed border-slate-300 py-2.5 space-y-2">
                {receiptSale.items.map((it) => (
                  <div key={it.id} className="flex justify-between gap-2">
                    <div>
                      <div className="font-medium text-slate-900">
                        {it.productName}
                        {it.lineType === 'freebie' && (
                          <span className="text-emerald-700"> [แถมฟรี]</span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono">
                        {it.qty} {it.unit} × ฿{it.unitPrice.toLocaleString('th-TH')}
                      </div>
                    </div>
                    <div className="font-mono font-semibold text-slate-900">
                      {it.lineType === 'freebie'
                        ? 'ฟรี'
                        : `฿${it.lineTotal.toLocaleString('th-TH')}`}
                    </div>
                  </div>
                ))}
              </div>

              <div className="space-y-1">
                <div className="flex justify-between text-slate-600">
                  <span>รวมมูลค่า</span>
                  <span className="font-mono">
                    ฿{receiptSale.subtotalBeforeDiscount.toLocaleString('th-TH')}
                  </span>
                </div>
                {receiptSale.promoDiscountTotal > 0 && (
                  <div className="flex justify-between text-emerald-700">
                    <span>ส่วนลดโปรโมชั่น</span>
                    <span className="font-mono">
                      -฿{receiptSale.promoDiscountTotal.toLocaleString('th-TH')}
                    </span>
                  </div>
                )}
                {receiptSale.manualBillDiscount > 0 && (
                  <div className="flex justify-between text-emerald-700">
                    <span>ส่วนลดท้ายบิล</span>
                    <span className="font-mono">
                      -฿{receiptSale.manualBillDiscount.toLocaleString('th-TH')}
                    </span>
                  </div>
                )}
                <div className="flex justify-between text-base font-bold text-[#12376A] pt-1 border-t border-slate-200">
                  <span>ยอดชำระสุทธิ</span>
                  <span className="font-mono">
                    ฿{receiptSale.netTotal.toLocaleString('th-TH')}
                  </span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>ชำระโดย</span>
                  <span>
                    {receiptSale.paymentMethod === 'cash'
                      ? `เงินสด (รับ ฿${(receiptSale.cashReceived ?? receiptSale.netTotal).toLocaleString('th-TH')} / ทอน ฿${(receiptSale.cashChange ?? 0).toLocaleString('th-TH')})`
                      : 'โอนเงินเข้าบัญชี'}
                  </span>
                </div>
              </div>

              {receiptSale.transferSlipUrl && (
                <div className="pt-2">
                  <div className="text-[11px] text-slate-500 mb-1">สลิปโอนเงินแนบ</div>
                  <img
                    src={receiptSale.transferSlipUrl}
                    alt="สลิปโอนเงิน"
                    referrerPolicy="no-referrer"
                    className="w-full max-h-44 object-contain rounded-lg border border-slate-200 bg-slate-50"
                  />
                </div>
              )}
            </div>

            <div className="p-4 border-t border-slate-200 bg-slate-50 grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => printCashvanThermalReceipt(receiptSale, warehouseName)}
                className="nordic-btn-soft min-h-[44px] px-2 py-2 text-xs font-semibold inline-flex items-center justify-center gap-1"
              >
                <Printer className="w-4 h-4" />
                พิมพ์สลิป
              </button>
              <button
                type="button"
                disabled={isSharingImage}
                onClick={() => void handleShareReceipt(receiptSale, true)}
                className="nordic-btn-dark min-h-[44px] px-2 py-2 text-xs font-semibold inline-flex items-center justify-center gap-1"
              >
                <Share2 className="w-4 h-4" />
                แชร์รูป
              </button>
              <button
                type="button"
                disabled={isSharingImage}
                onClick={() => void handleShareReceipt(receiptSale, false)}
                className="nordic-btn-soft min-h-[44px] px-2 py-2 text-xs font-semibold inline-flex items-center justify-center gap-1"
              >
                <Download className="w-4 h-4" />
                บันทึก PNG
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Void Bill Confirmation Modal */}
      {voidTargetSale && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md p-5 space-y-4">
            <div className="flex items-center gap-2 text-rose-700 font-bold text-sm">
              <XCircle className="w-5 h-5" />
              ยืนยันยกเลิกบิล {voidTargetSale.receiptNumber}
            </div>
            <p className="text-xs text-slate-600">
              เมื่อยกเลิกบิล ระบบจะคืนสต็อกสินค้า (รวมสินค้าในเซ็ตและของแถม) กลับเข้ายอดคงเหลือบนรถอัตโนมัติ
            </p>
            <input
              type="text"
              value={voidReason}
              onChange={(e) => setVoidReason(e.target.value)}
              placeholder="ระบุเหตุผลการยกเลิกบิล..."
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setVoidTargetSale(null)}
                className="nordic-btn-soft px-4 py-2 text-xs font-medium"
              >
                ปิด
              </button>
              <button
                type="button"
                onClick={async () => {
                  await onVoidSale(voidTargetSale.id, voidReason.trim() || 'ยกเลิกโดยผู้ขาย');
                  setVoidTargetSale(null);
                }}
                className="px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg"
              >
                ยืนยันยกเลิกและคืนสต็อกรถ
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
