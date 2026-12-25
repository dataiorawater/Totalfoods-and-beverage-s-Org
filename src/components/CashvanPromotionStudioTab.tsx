import React, { useMemo, useState } from 'react';
import {
  Calendar,
  Copy,
  Gift,
  Layers,
  Pencil,
  Percent,
  Plus,
  Search,
  Sparkles,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import type {
  CashvanPromotion,
  CashvanPromotionBundleComponent,
  CashvanPromotionType,
  CashvanTierRule,
  Product,
  Route,
  StaffUser,
  WarehouseRecord,
} from '../types';
import {
  formatPromotionSummaryRule,
  getBundleRegularPrice,
  getPromotionTypeLabel,
} from '../services/cashvanPromotionEngine';
import { getTodayYmdLocal } from '../services/warehouseInventoryService';

interface CashvanPromotionStudioTabProps {
  promotions: CashvanPromotion[];
  products: Product[];
  warehouses: WarehouseRecord[];
  routes: Route[];
  currentUser: StaffUser;
  canManage: boolean;
  onSavePromotion: (promo: CashvanPromotion) => Promise<void> | void;
  onDeletePromotion: (promoId: string) => Promise<void> | void;
  onToggleActive: (promoId: string, nextActive: boolean) => Promise<void> | void;
}

const PROMO_TYPE_TABS: Array<{
  type: CashvanPromotionType;
  label: string;
  desc: string;
}> = [
  { type: 'bundle', label: 'จัดเซ็ตคละราคาเหมา', desc: 'รวมหลายสินค้าขายเป็นชุดในราคาพิเศษ' },
  { type: 'buy_x_get_y', label: 'ซื้อครบแถมฟรี', desc: 'ซื้อสินค้าครบจำนวน แถมสินค้าฟรีอัตโนมัติ' },
  { type: 'tiered_price', label: 'ราคาขั้นบันได', desc: 'ซื้อยิ่งเยอะ ราคาต่อหน่วยยิ่งถูกลง' },
  { type: 'bill_discount', label: 'ส่วนลดท้ายบิล', desc: 'ลดเป็นบาทหรือเปอร์เซ็นต์เมื่อซื้อครบยอด' },
];

function getDefaultEndDate(): string {
  const dt = new Date();
  dt.setDate(dt.getDate() + 30);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export const CashvanPromotionStudioTab: React.FC<CashvanPromotionStudioTabProps> = ({
  promotions,
  products,
  warehouses,
  routes,
  currentUser,
  canManage,
  onSavePromotion,
  onDeletePromotion,
  onToggleActive,
}) => {
  const today = getTodayYmdLocal();
  const [search, setSearch] = useState('');
  const [filterType, setFilterType] = useState<'all' | CashvanPromotionType>('all');
  const [filterStatus, setFilterStatus] = useState<'all' | 'active' | 'inactive' | 'expired'>('all');

  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  // Editor state
  const [promoType, setPromoType] = useState<CashvanPromotionType>('bundle');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(getDefaultEndDate());
  const [warehouseIds, setWarehouseIds] = useState<string[]>([]);
  const [routeIds, setRouteIds] = useState<string[]>([]);
  const [maxPerBill, setMaxPerBill] = useState<string>('');

  // Type-specific fields
  const [bundleItems, setBundleItems] = useState<CashvanPromotionBundleComponent[]>([]);
  const [bundlePrice, setBundlePrice] = useState<string>('');

  const [buyProductName, setBuyProductName] = useState('');
  const [buyQty, setBuyQty] = useState<string>('10');
  const [freeProductName, setFreeProductName] = useState('');
  const [freeQty, setFreeQty] = useState<string>('1');

  const [tierProductName, setTierProductName] = useState('');
  const [tiers, setTiers] = useState<CashvanTierRule[]>([
    { minQty: 10, unitPrice: 0 },
    { minQty: 30, unitPrice: 0 },
  ]);

  const [minBillAmount, setMinBillAmount] = useState<string>('1000');
  const [discountMode, setDiscountMode] = useState<'amount' | 'percent'>('amount');
  const [discountValue, setDiscountValue] = useState<string>('50');
  const [maxDiscountAmount, setMaxDiscountAmount] = useState<string>('');

  // Simulator preview input inside editor
  const [simQty, setSimQty] = useState<string>('12');
  const [simBillAmt, setSimBillAmt] = useState<string>('1500');
  const [formError, setFormError] = useState<string | null>(null);

  const sortedProducts = useMemo(
    () => [...products].sort((a, b) => a.name.localeCompare(b.name, 'th')),
    [products]
  );

  const filteredPromos = useMemo(() => {
    const q = search.trim().toLowerCase();
    return promotions.filter((p) => {
      if (filterType !== 'all' && p.type !== filterType) return false;
      const isExpired = Boolean(p.endDate && p.endDate < today);
      if (filterStatus === 'active' && (!p.isActive || isExpired)) return false;
      if (filterStatus === 'inactive' && p.isActive) return false;
      if (filterStatus === 'expired' && !isExpired) return false;
      if (q) {
        const hay = `${p.code} ${p.name} ${p.description || ''} ${formatPromotionSummaryRule(p)}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [promotions, search, filterType, filterStatus, today]);

  const openCreateModal = (initialType: CashvanPromotionType = 'bundle') => {
    setEditingId(null);
    setPromoType(initialType);
    setCode(`PRO-${String(promotions.length + 1).padStart(3, '0')}`);
    setName('');
    setDescription('');
    setIsActive(true);
    setStartDate(today);
    setEndDate(getDefaultEndDate());
    setWarehouseIds([]);
    setRouteIds([]);
    setMaxPerBill('');

    const firstProd = sortedProducts[0];
    setBundleItems(
      firstProd
        ? [
            {
              productId: firstProd.id,
              sku: firstProd.sku,
              productName: firstProd.name,
              unit: firstProd.unit || 'แพค',
              qty: 5,
              regularUnitPrice: firstProd.price || 0,
            },
          ]
        : []
    );
    setBundlePrice(firstProd ? String(Math.max(0, (firstProd.price || 0) * 5 - 20)) : '');
    setBuyProductName(firstProd?.name || '');
    setBuyQty('10');
    setFreeProductName(firstProd?.name || '');
    setFreeQty('1');
    setTierProductName(firstProd?.name || '');
    setTiers([
      { minQty: 10, unitPrice: Math.max(0, (firstProd?.price || 45) - 2) },
      { minQty: 30, unitPrice: Math.max(0, (firstProd?.price || 45) - 5) },
    ]);
    setMinBillAmount('1000');
    setDiscountMode('amount');
    setDiscountValue('50');
    setMaxDiscountAmount('');
    setFormError(null);
    setIsEditorOpen(true);
  };

  const openEditModal = (promo: CashvanPromotion, asDuplicate = false) => {
    setEditingId(asDuplicate ? null : promo.id);
    setPromoType(promo.type);
    setCode(asDuplicate ? `${promo.code}-COPY` : promo.code);
    setName(asDuplicate ? `${promo.name} (สำเนา)` : promo.name);
    setDescription(promo.description || '');
    setIsActive(promo.isActive);
    setStartDate(promo.startDate || today);
    setEndDate(promo.endDate || getDefaultEndDate());
    setWarehouseIds(Array.isArray(promo.warehouseIds) ? [...promo.warehouseIds] : []);
    setRouteIds(Array.isArray(promo.routeIds) ? [...promo.routeIds] : []);
    setMaxPerBill(promo.maxPerBill ? String(promo.maxPerBill) : '');

    setBundleItems(promo.bundleItems ? promo.bundleItems.map((x) => ({ ...x })) : []);
    setBundlePrice(promo.bundlePrice !== undefined ? String(promo.bundlePrice) : '');
    setBuyProductName(promo.buyProductName || '');
    setBuyQty(promo.buyQty ? String(promo.buyQty) : '10');
    setFreeProductName(promo.freeProductName || '');
    setFreeQty(promo.freeQty ? String(promo.freeQty) : '1');
    setTierProductName(promo.tierProductName || '');
    setTiers(
      promo.tiers && promo.tiers.length > 0
        ? promo.tiers.map((t) => ({ ...t }))
        : [{ minQty: 10, unitPrice: 0 }]
    );
    setMinBillAmount(promo.minBillAmount !== undefined ? String(promo.minBillAmount) : '0');
    setDiscountMode(promo.discountMode || 'amount');
    setDiscountValue(promo.discountValue !== undefined ? String(promo.discountValue) : '0');
    setMaxDiscountAmount(promo.maxDiscountAmount ? String(promo.maxDiscountAmount) : '');
    setFormError(null);
    setIsEditorOpen(true);
  };

  const handleAddBundleComponent = () => {
    const nextProd =
      sortedProducts.find((p) => !bundleItems.some((b) => b.productName === p.name)) ||
      sortedProducts[0];
    if (!nextProd) return;
    setBundleItems((prev) => [
      ...prev,
      {
        productId: nextProd.id,
        sku: nextProd.sku,
        productName: nextProd.name,
        unit: nextProd.unit || 'แพค',
        qty: 1,
        regularUnitPrice: nextProd.price || 0,
      },
    ]);
  };

  const bundleRegularTotal = useMemo(
    () =>
      bundleItems.reduce(
        (sum, it) => sum + (Number(it.qty) || 0) * (Number(it.regularUnitPrice) || 0),
        0
      ),
    [bundleItems]
  );

  // Live Simulator output
  const simulatorText = useMemo(() => {
    const q = Math.max(1, Math.floor(Number(simQty) || 1));
    if (promoType === 'bundle') {
      const bp = Math.max(0, Number(bundlePrice) || 0);
      const reg = bundleRegularTotal * q;
      const net = bp * q;
      const save = Math.max(0, reg - net);
      return `ซื้อ ${q} เซ็ต · ราคาปกติ ฿${reg.toLocaleString('th-TH')} → ราคาโปร ฿${net.toLocaleString('th-TH')} (ประหยัด ฿${save.toLocaleString('th-TH')})`;
    }
    if (promoType === 'buy_x_get_y') {
      const bq = Math.max(1, Math.floor(Number(buyQty) || 1));
      const fq = Math.max(1, Math.floor(Number(freeQty) || 1));
      const maxCap = Math.max(0, Math.floor(Number(maxPerBill) || 0));
      let times = Math.floor(q / bq);
      if (maxCap > 0) times = Math.min(times, maxCap);
      const totalFree = times * fq;
      return times > 0
        ? `ซื้อ ${buyProductName || 'สินค้า'} ${q} หน่วย → ได้สิทธิ์ ${times} ครั้ง แถมฟรี ${freeProductName || 'สินค้า'} ${totalFree} หน่วย`
        : `ซื้อ ${q} หน่วย ยังไม่ถึงเกณฑ์ขั้นต่ำ ${bq} หน่วย (ขาดอีก ${bq - q} หน่วย)`;
    }
    if (promoType === 'tiered_price') {
      const matchedProd = sortedProducts.find((p) => p.name === tierProductName);
      const regUnit = matchedProd?.price || 0;
      const matchedTier = [...tiers]
        .filter((t) => t.minQty > 0 && q >= t.minQty)
        .sort((a, b) => b.minQty - a.minQty)[0];
      const finalUnit = matchedTier ? matchedTier.unitPrice : regUnit;
      const save = Math.max(0, (regUnit - finalUnit) * q);
      return `ซื้อ ${q} หน่วย → ราคา ฿${finalUnit.toLocaleString('th-TH')}/หน่วย รวม ฿${(finalUnit * q).toLocaleString('th-TH')}${save > 0 ? ` (ลดจากปกติ ฿${save.toLocaleString('th-TH')})` : ''}`;
    }
    const bill = Math.max(0, Number(simBillAmt) || 0);
    const minAmt = Math.max(0, Number(minBillAmount) || 0);
    if (bill < minAmt) {
      return `ยอดบิล ฿${bill.toLocaleString('th-TH')} ยังไม่ถึงขั้นต่ำ ฿${minAmt.toLocaleString('th-TH')}`;
    }
    const val = Math.max(0, Number(discountValue) || 0);
    let disc = discountMode === 'percent' ? Math.round((bill * val) / 100) : val;
    const cap = Math.max(0, Number(maxDiscountAmount) || 0);
    if (cap > 0) disc = Math.min(disc, cap);
    disc = Math.min(disc, bill);
    return `ยอดบิล ฿${bill.toLocaleString('th-TH')} → ลด ฿${disc.toLocaleString('th-TH')} เหลือสุทธิ ฿${(bill - disc).toLocaleString('th-TH')}`;
  }, [
    promoType,
    simQty,
    simBillAmt,
    bundlePrice,
    bundleRegularTotal,
    buyQty,
    freeQty,
    maxPerBill,
    buyProductName,
    freeProductName,
    tierProductName,
    tiers,
    sortedProducts,
    minBillAmount,
    discountMode,
    discountValue,
    maxDiscountAmount,
  ]);

  const handleSave = async () => {
    setFormError(null);
    const cleanName = name.trim();
    if (!cleanName) {
      setFormError('กรุณาระบุชื่อโปรโมชั่น');
      return;
    }
    if (startDate && endDate && endDate < startDate) {
      setFormError('วันสิ้นสุดโปรโมชั่นต้องไม่ก่อนวันเริ่มต้น');
      return;
    }

    if (promoType === 'bundle') {
      const validItems = bundleItems.filter((i) => i.productName && i.qty > 0);
      if (validItems.length === 0) {
        setFormError('กรุณาเพิ่มสินค้าในเซ็ตอย่างน้อย 1 รายการ');
        return;
      }
      if (Number(bundlePrice) <= 0) {
        setFormError('กรุณาระบุราคาเหมาของเซ็ตมากกว่า 0 บาท');
        return;
      }
    } else if (promoType === 'buy_x_get_y') {
      if (!buyProductName || !freeProductName || Number(buyQty) <= 0 || Number(freeQty) <= 0) {
        setFormError('กรุณาเลือกสินค้าที่ซื้อ สินค้าที่แถม และระบุจำนวนให้ครบถ้วน');
        return;
      }
    } else if (promoType === 'tiered_price') {
      const validTiers = tiers.filter((t) => t.minQty > 0 && t.unitPrice >= 0);
      if (!tierProductName || validTiers.length === 0) {
        setFormError('กรุณาเลือกสินค้าและกำหนดขั้นบันไดอย่างน้อย 1 ระดับ');
        return;
      }
    } else if (promoType === 'bill_discount') {
      if (Number(discountValue) <= 0) {
        setFormError('กรุณาระบุมูลค่าส่วนลดมากกว่า 0');
        return;
      }
    }

    const nowIso = new Date().toISOString();
    const existing = editingId ? promotions.find((p) => p.id === editingId) : undefined;
    const buyProd = sortedProducts.find((p) => p.name === buyProductName);
    const freeProd = sortedProducts.find((p) => p.name === freeProductName);
    const tierProd = sortedProducts.find((p) => p.name === tierProductName);

    const record: CashvanPromotion = {
      id: existing?.id || `cvpromo_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      code: code.trim() || `PRO-${Date.now().toString().slice(-4)}`,
      name: cleanName,
      description: description.trim() || undefined,
      type: promoType,
      isActive,
      startDate: startDate || today,
      endDate: endDate || getDefaultEndDate(),
      warehouseIds,
      routeIds,
      maxPerBill: Number(maxPerBill) > 0 ? Math.floor(Number(maxPerBill)) : undefined,
      bundleItems:
        promoType === 'bundle'
          ? bundleItems.filter((i) => i.productName && i.qty > 0)
          : undefined,
      bundlePrice: promoType === 'bundle' ? Math.max(0, Number(bundlePrice) || 0) : undefined,
      buyProductId: promoType === 'buy_x_get_y' ? buyProd?.id : undefined,
      buyProductName: promoType === 'buy_x_get_y' ? buyProductName : undefined,
      buyUnit: promoType === 'buy_x_get_y' ? buyProd?.unit || 'แพค' : undefined,
      buyQty: promoType === 'buy_x_get_y' ? Math.max(1, Math.floor(Number(buyQty) || 1)) : undefined,
      freeProductId: promoType === 'buy_x_get_y' ? freeProd?.id : undefined,
      freeProductName: promoType === 'buy_x_get_y' ? freeProductName : undefined,
      freeUnit: promoType === 'buy_x_get_y' ? freeProd?.unit || 'แพค' : undefined,
      freeQty: promoType === 'buy_x_get_y' ? Math.max(1, Math.floor(Number(freeQty) || 1)) : undefined,
      tierProductId: promoType === 'tiered_price' ? tierProd?.id : undefined,
      tierProductName: promoType === 'tiered_price' ? tierProductName : undefined,
      tierUnit: promoType === 'tiered_price' ? tierProd?.unit || 'แพค' : undefined,
      tiers:
        promoType === 'tiered_price'
          ? tiers
              .filter((t) => t.minQty > 0 && t.unitPrice >= 0)
              .sort((a, b) => a.minQty - b.minQty)
          : undefined,
      minBillAmount:
        promoType === 'bill_discount' ? Math.max(0, Number(minBillAmount) || 0) : undefined,
      discountMode: promoType === 'bill_discount' ? discountMode : undefined,
      discountValue:
        promoType === 'bill_discount' ? Math.max(0, Number(discountValue) || 0) : undefined,
      maxDiscountAmount:
        promoType === 'bill_discount' && Number(maxDiscountAmount) > 0
          ? Number(maxDiscountAmount)
          : undefined,
      createdBy: existing?.createdBy || currentUser.name || currentUser.email,
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso,
    };

    await onSavePromotion(record);
    setIsEditorOpen(false);
  };

  const toggleIdInList = (list: string[], id: string, setter: (next: string[]) => void) => {
    if (list.includes(id)) setter(list.filter((x) => x !== id));
    else setter([...list, id]);
  };

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="nordic-card p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 flex-1">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ค้นหาชื่อโปรโมชั่น รหัส หรือสินค้า..."
              className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 bg-white"
            />
          </div>
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto no-scrollbar">
            {[
              { id: 'all', label: 'ทั้งหมด' },
              { id: 'bundle', label: 'เซ็ตคละ' },
              { id: 'buy_x_get_y', label: 'ซื้อแถมฟรี' },
              { id: 'tiered_price', label: 'ขั้นบันได' },
              { id: 'bill_discount', label: 'ลดท้ายบิล' },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setFilterType(t.id as any)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 transition-colors ${
                  filterType === t.id
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value as any)}
            className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-white"
          >
            <option value="all">สถานะ: ทั้งหมด</option>
            <option value="active">กำลังใช้งาน</option>
            <option value="inactive">ปิดชั่วคราว</option>
            <option value="expired">หมดอายุแล้ว</option>
          </select>
        </div>

        {canManage && (
          <button
            type="button"
            onClick={() => openCreateModal('bundle')}
            className="nordic-btn-dark px-4 py-2.5 text-sm font-medium inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 min-h-[44px]"
          >
            <Plus className="w-4 h-4" />
            สร้างโปรโมชั่นใหม่
          </button>
        )}
      </div>

      {/* Quick Create Shortcuts for Empty State */}
      {filteredPromos.length === 0 ? (
        <div className="nordic-card p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-xl bg-slate-100 text-[#12376A] mx-auto flex items-center justify-center">
            <Tag className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h3 className="text-base font-semibold text-slate-900">
              {promotions.length === 0
                ? 'ยังไม่มีเซ็ตโปรโมชั่นสำหรับหน่วยรถขายเงินสด'
                : 'ไม่พบโปรโมชั่นตามเงื่อนไขที่ค้นหา'}
            </h3>
            <p className="text-sm text-slate-500 max-w-md mx-auto">
              สร้างโปรโมชั่นจัดเซ็ตคละสินค้า ซื้อครบแถมฟรี ราคาขั้นบันได หรือส่วนลดท้ายบิล เพื่อให้หน้าขายหน้ารถคำนวณให้อัตโนมัติ
            </p>
          </div>
          {canManage && (
            <div className="flex flex-wrap justify-center gap-2 pt-2">
              {PROMO_TYPE_TABS.map((pt) => (
                <button
                  key={pt.type}
                  type="button"
                  onClick={() => openCreateModal(pt.type)}
                  className="nordic-btn-soft px-3.5 py-2 text-xs font-medium whitespace-nowrap"
                >
                  + {pt.label}
                </button>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredPromos.map((promo) => {
            const isExpired = Boolean(promo.endDate && promo.endDate < today);
            const isUpcoming = Boolean(promo.startDate && promo.startDate > today);
            const statusText = isExpired
              ? 'หมดอายุ'
              : !promo.isActive
              ? 'ปิดชั่วคราว'
              : isUpcoming
              ? 'รอเริ่มใช้งาน'
              : 'เปิดใช้งาน';
            const statusColor = isExpired
              ? 'text-rose-700'
              : !promo.isActive
              ? 'text-slate-500'
              : isUpcoming
              ? 'text-amber-700'
              : 'text-emerald-700';

            const whScopeText =
              !promo.warehouseIds || promo.warehouseIds.length === 0
                ? 'ทุกคลัง'
                : promo.warehouseIds
                    .map((id) => warehouses.find((w) => w.id === id)?.name || id)
                    .join(', ');

            const routeScopeText =
              !promo.routeIds || promo.routeIds.length === 0
                ? 'ทุกสายรถ'
                : promo.routeIds
                    .map((id) => routes.find((r) => r.id === id)?.name || id)
                    .join(', ');

            return (
              <div
                key={promo.id}
                className="nordic-card p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs text-slate-500 flex items-center gap-1.5 flex-wrap">
                        <span className="font-mono font-medium text-slate-700">{promo.code}</span>
                        <span aria-hidden="true">·</span>
                        <span>{getPromotionTypeLabel(promo.type)}</span>
                        <span aria-hidden="true">·</span>
                        <span className={`font-semibold ${statusColor}`}>{statusText}</span>
                      </div>
                      <h4 className="text-base font-semibold text-slate-900 mt-1 truncate">
                        {promo.name}
                      </h4>
                    </div>
                    {canManage && (
                      <label className="inline-flex items-center cursor-pointer shrink-0">
                        <input
                          type="checkbox"
                          checked={promo.isActive}
                          onChange={(e) => onToggleActive(promo.id, e.target.checked)}
                          className="w-4 h-4 accent-[#1D5297]"
                          aria-label={`เปิดหรือปิดโปรโมชั่น ${promo.name}`}
                        />
                      </label>
                    )}
                  </div>

                  <p className="text-sm text-slate-700 leading-relaxed">
                    {formatPromotionSummaryRule(promo)}
                  </p>

                  {promo.description && (
                    <p className="text-xs text-slate-500">{promo.description}</p>
                  )}

                  <div className="pt-2 border-t border-slate-100 space-y-1 text-xs text-slate-500">
                    <div className="flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                      <span className="font-mono">
                        {promo.startDate} – {promo.endDate}
                      </span>
                      {promo.maxPerBill ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>จำกัด {promo.maxPerBill} สิทธิ์/บิล</span>
                        </>
                      ) : null}
                    </div>
                    <div className="truncate">
                      คลัง: <span className="text-slate-700">{whScopeText}</span> · สายรถ:{' '}
                      <span className="text-slate-700">{routeScopeText}</span>
                    </div>
                  </div>
                </div>

                {canManage && (
                  <div className="flex items-center justify-end gap-1.5 pt-2 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => openEditModal(promo, true)}
                      className="px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg inline-flex items-center gap-1"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      คัดลอก
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditModal(promo, false)}
                      className="px-2.5 py-1.5 text-xs font-medium text-[#1D5297] hover:bg-blue-50 rounded-lg inline-flex items-center gap-1"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      แก้ไข
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeletePromotion(promo.id)}
                      className="px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 rounded-lg inline-flex items-center gap-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      ลบ
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Promotion Modal */}
      {isEditorOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {editingId ? 'แก้ไขเซ็ตโปรโมชั่น' : 'สร้างเซ็ตโปรโมชั่นใหม่'}
                </h3>
                <p className="text-xs text-slate-500">
                  กำหนดเงื่อนไขและช่วงเวลาใช้งานสำหรับหน่วยรถขายเงินสด
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsEditorOpen(false)}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 min-h-[40px] min-w-[40px] flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-5 flex-1">
              {/* Step 1: Promotion Type */}
              <div className="space-y-2">
                <label className="text-xs font-semibold text-slate-700">
                  1. เลือกรูปแบบโปรโมชั่น
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {PROMO_TYPE_TABS.map((t) => {
                    const active = promoType === t.type;
                    return (
                      <button
                        key={t.type}
                        type="button"
                        onClick={() => setPromoType(t.type)}
                        className={`p-3 rounded-xl border text-left transition-colors ${
                          active
                            ? 'border-[#1D5297] bg-blue-50/70 text-[#12376A]'
                            : 'border-slate-200 hover:border-slate-300 text-slate-700'
                        }`}
                      >
                        <div className="text-xs font-semibold">{t.label}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                          {t.desc}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Step 2: Basic Details */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    รหัสโปรโมชั่น
                  </label>
                  <input
                    type="text"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder="PRO-001"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 font-mono"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    ชื่อโปรโมชั่น *
                  </label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="เช่น เซ็ตน้ำดื่มคละไซส์สุดคุ้ม หรือ ซื้อ 10 แถม 1"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    รายละเอียดเพิ่มเติม (แสดงบนหน้าขาย)
                  </label>
                  <input
                    type="text"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="หมายเหตุเงื่อนไขสั้นๆ ให้พนักงานขายเข้าใจทันที"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200"
                  />
                </div>
              </div>

              {/* Step 3: Rule Configuration */}
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-4">
                <div className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                  {promoType === 'bundle' && <Layers className="w-4 h-4 text-[#1D5297]" />}
                  {promoType === 'buy_x_get_y' && <Gift className="w-4 h-4 text-[#1D5297]" />}
                  {promoType === 'tiered_price' && <Tag className="w-4 h-4 text-[#1D5297]" />}
                  {promoType === 'bill_discount' && <Percent className="w-4 h-4 text-[#1D5297]" />}
                  <span>2. ตั้งค่าเงื่อนไข: {getPromotionTypeLabel(promoType)}</span>
                </div>

                {promoType === 'bundle' && (
                  <div className="space-y-3">
                    {bundleItems.map((comp, idx) => (
                      <div
                        key={idx}
                        className="grid grid-cols-12 gap-2 items-center bg-white p-2.5 rounded-lg border border-slate-200"
                      >
                        <div className="col-span-6">
                          <select
                            value={comp.productName}
                            onChange={(e) => {
                              const prod = sortedProducts.find((p) => p.name === e.target.value);
                              setBundleItems((prev) =>
                                prev.map((it, i) =>
                                  i === idx
                                    ? {
                                        ...it,
                                        productId: prod?.id,
                                        sku: prod?.sku,
                                        productName: e.target.value,
                                        unit: prod?.unit || 'แพค',
                                        regularUnitPrice: prod?.price || 0,
                                      }
                                    : it
                                )
                              );
                            }}
                            className="w-full px-2.5 py-1.5 text-sm rounded-md border border-slate-200"
                          >
                            {sortedProducts.map((p) => (
                              <option key={p.id || p.name} value={p.name}>
                                {p.name} (฿{p.price}/{p.unit || 'แพค'})
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="col-span-3">
                          <input
                            type="number"
                            min={1}
                            value={comp.qty}
                            onChange={(e) =>
                              setBundleItems((prev) =>
                                prev.map((it, i) =>
                                  i === idx
                                    ? { ...it, qty: Math.max(1, Number(e.target.value) || 1) }
                                    : it
                                )
                              )
                            }
                            className="w-full px-2.5 py-1.5 text-sm rounded-md border border-slate-200 text-right font-mono"
                            placeholder="จำนวน"
                          />
                        </div>
                        <div className="col-span-2 text-xs text-right font-mono text-slate-600">
                          ฿{((comp.qty || 0) * (comp.regularUnitPrice || 0)).toLocaleString('th-TH')}
                        </div>
                        <div className="col-span-1 flex justify-end">
                          <button
                            type="button"
                            onClick={() =>
                              setBundleItems((prev) => prev.filter((_, i) => i !== idx))
                            }
                            className="p-1.5 text-rose-600 hover:bg-rose-50 rounded"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}

                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <button
                        type="button"
                        onClick={handleAddBundleComponent}
                        className="nordic-btn-soft px-3 py-1.5 text-xs font-medium"
                      >
                        + เพิ่มสินค้าในเซ็ต
                      </button>
                      <div className="flex items-center gap-3">
                        <span className="text-xs text-slate-600">
                          มูลค่าปกติรวม:{' '}
                          <strong className="font-mono text-slate-900">
                            ฿{bundleRegularTotal.toLocaleString('th-TH')}
                          </strong>
                        </span>
                        <div className="flex items-center gap-1.5">
                          <label className="text-xs font-semibold text-slate-800">ราคาขายเซ็ต:</label>
                          <input
                            type="number"
                            min={0}
                            value={bundlePrice}
                            onChange={(e) => setBundlePrice(e.target.value)}
                            className="w-28 px-2.5 py-1.5 text-sm font-mono font-bold text-[#12376A] rounded-lg border border-slate-300 text-right bg-white"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {promoType === 'buy_x_get_y' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="bg-white p-3 rounded-lg border border-slate-200 space-y-2">
                      <div className="text-xs font-semibold text-slate-700">เงื่อนไขการซื้อ</div>
                      <select
                        value={buyProductName}
                        onChange={(e) => setBuyProductName(e.target.value)}
                        className="w-full px-2.5 py-2 text-sm rounded-lg border border-slate-200"
                      >
                        <option value="">-- เลือกสินค้าที่ซื้อ --</option>
                        {sortedProducts.map((p) => (
                          <option key={p.id || p.name} value={p.name}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-slate-600">ซื้อครบ</span>
                        <input
                          type="number"
                          min={1}
                          value={buyQty}
                          onChange={(e) => setBuyQty(e.target.value)}
                          className="w-24 px-2.5 py-1.5 text-sm font-mono rounded-lg border border-slate-200 text-right"
                        />
                        <span className="text-xs text-slate-600">หน่วย</span>
                      </div>
                    </div>

                    <div className="bg-white p-3 rounded-lg border border-slate-200 space-y-2">
                      <div className="text-xs font-semibold text-emerald-700">ของแถมที่ได้รับฟรี</div>
                      <select
                        value={freeProductName}
                        onChange={(e) => setFreeProductName(e.target.value)}
                        className="w-full px-2.5 py-2 text-sm rounded-lg border border-slate-200"
                      >
                        <option value="">-- เลือกสินค้าที่แถม --</option>
                        {sortedProducts.map((p) => (
                          <option key={p.id || p.name} value={p.name}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-slate-600">แถมฟรี</span>
                        <input
                          type="number"
                          min={1}
                          value={freeQty}
                          onChange={(e) => setFreeQty(e.target.value)}
                          className="w-24 px-2.5 py-1.5 text-sm font-mono rounded-lg border border-slate-200 text-right"
                        />
                        <span className="text-xs text-slate-600">หน่วย</span>
                      </div>
                    </div>
                  </div>
                )}

                {promoType === 'tiered_price' && (
                  <div className="space-y-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        เลือกสินค้าที่ใช้ราคาขั้นบันได
                      </label>
                      <select
                        value={tierProductName}
                        onChange={(e) => setTierProductName(e.target.value)}
                        className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 bg-white"
                      >
                        <option value="">-- เลือกสินค้า --</option>
                        {sortedProducts.map((p) => (
                          <option key={p.id || p.name} value={p.name}>
                            {p.name} (ราคาปกติ ฿{p.price}/{p.unit || 'แพค'})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-2">
                      {tiers.map((t, idx) => (
                        <div key={idx} className="flex items-center gap-2">
                          <span className="text-xs text-slate-600 w-16">ซื้อตั้งแต่</span>
                          <input
                            type="number"
                            min={1}
                            value={t.minQty}
                            onChange={(e) =>
                              setTiers((prev) =>
                                prev.map((r, i) =>
                                  i === idx ? { ...r, minQty: Math.max(1, Number(e.target.value) || 1) } : r
                                )
                              )
                            }
                            className="w-24 px-2.5 py-1.5 text-sm font-mono rounded-lg border border-slate-200 bg-white text-right"
                          />
                          <span className="text-xs text-slate-600">หน่วยขึ้นไป → ราคาหน่วยละ</span>
                          <input
                            type="number"
                            min={0}
                            value={t.unitPrice}
                            onChange={(e) =>
                              setTiers((prev) =>
                                prev.map((r, i) =>
                                  i === idx
                                    ? { ...r, unitPrice: Math.max(0, Number(e.target.value) || 0) }
                                    : r
                                )
                              )
                            }
                            className="w-28 px-2.5 py-1.5 text-sm font-mono rounded-lg border border-slate-200 bg-white text-right"
                          />
                          <span className="text-xs text-slate-600">บาท</span>
                          {tiers.length > 1 && (
                            <button
                              type="button"
                              onClick={() => setTiers((prev) => prev.filter((_, i) => i !== idx))}
                              className="p-1.5 text-rose-600 hover:bg-rose-50 rounded"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      ))}
                      <button
                        type="button"
                        onClick={() =>
                          setTiers((prev) => [
                            ...prev,
                            {
                              minQty: (prev[prev.length - 1]?.minQty || 10) + 10,
                              unitPrice: Math.max(0, (prev[prev.length - 1]?.unitPrice || 40) - 2),
                            },
                          ])
                        }
                        className="nordic-btn-soft px-3 py-1.5 text-xs font-medium"
                      >
                        + เพิ่มระดับขั้นบันได
                      </button>
                    </div>
                  </div>
                )}

                {promoType === 'bill_discount' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        ยอดซื้อขั้นต่ำต่อบิล (บาท)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={minBillAmount}
                        onChange={(e) => setMinBillAmount(e.target.value)}
                        className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 bg-white text-right"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        รูปแบบส่วนลด
                      </label>
                      <div className="flex gap-2">
                        <select
                          value={discountMode}
                          onChange={(e) => setDiscountMode(e.target.value as 'amount' | 'percent')}
                          className="px-3 py-2 text-sm rounded-lg border border-slate-200 bg-white"
                        >
                          <option value="amount">ลดเป็นบาท (฿)</option>
                          <option value="percent">ลดเป็นเปอร์เซ็นต์ (%)</option>
                        </select>
                        <input
                          type="number"
                          min={0}
                          value={discountValue}
                          onChange={(e) => setDiscountValue(e.target.value)}
                          className="flex-1 px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 bg-white text-right"
                        />
                      </div>
                    </div>
                    {discountMode === 'percent' && (
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          ลดสูงสุดไม่เกิน (บาท · เว้นว่างหากไม่จำกัด)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={maxDiscountAmount}
                          onChange={(e) => setMaxDiscountAmount(e.target.value)}
                          className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 bg-white text-right"
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Step 4: Validity & Scope */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    วันเริ่มต้น
                  </label>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    วันสิ้นสุด
                  </label>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    จำกัดสิทธิ์ต่อบิล (0 = ไม่จำกัด)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={maxPerBill}
                    onChange={(e) => setMaxPerBill(e.target.value)}
                    placeholder="ไม่จำกัด"
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 text-right"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-slate-700">
                    คลังสินค้าที่ใช้ได้ (ไม่เลือก = ทุกคลัง)
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {warehouses.map((wh) => {
                      const selected = warehouseIds.includes(wh.id);
                      return (
                        <button
                          key={wh.id}
                          type="button"
                          onClick={() => toggleIdInList(warehouseIds, wh.id, setWarehouseIds)}
                          className={`px-2.5 py-1 text-xs rounded-lg border transition-colors ${
                            selected
                              ? 'border-[#1D5297] bg-blue-50 text-[#12376A] font-semibold'
                              : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          {wh.name}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-slate-700">
                    สายรถที่ใช้ได้ (ไม่เลือก = ทุกสายรถ)
                  </div>
                  <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                    {routes.length === 0 ? (
                      <span className="text-xs text-slate-400">ใช้ได้กับทุกสายรถ</span>
                    ) : (
                      routes.map((r) => {
                        const selected = routeIds.includes(r.id);
                        return (
                          <button
                            key={r.id}
                            type="button"
                            onClick={() => toggleIdInList(routeIds, r.id, setRouteIds)}
                            className={`px-2.5 py-1 text-xs rounded-lg border transition-colors ${
                              selected
                                ? 'border-[#1D5297] bg-blue-50 text-[#12376A] font-semibold'
                                : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                            }`}
                          >
                            {r.name}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>

              {/* Live Simulator Preview */}
              <div className="p-3.5 rounded-xl bg-blue-50/70 border border-blue-200/80 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-[#12376A] inline-flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5" />
                    ทดลองคำนวณโปรโมชั่นสด
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    {promoType === 'bill_discount' ? (
                      <>
                        <span className="text-slate-600">จำลองยอดบิล (฿):</span>
                        <input
                          type="number"
                          min={0}
                          value={simBillAmt}
                          onChange={(e) => setSimBillAmt(e.target.value)}
                          className="w-24 px-2 py-1 text-xs font-mono rounded border border-blue-200 bg-white text-right"
                        />
                      </>
                    ) : (
                      <>
                        <span className="text-slate-600">
                          จำลองจำนวนซื้อ ({promoType === 'bundle' ? 'เซ็ต' : 'หน่วย'}):
                        </span>
                        <input
                          type="number"
                          min={1}
                          value={simQty}
                          onChange={(e) => setSimQty(e.target.value)}
                          className="w-20 px-2 py-1 text-xs font-mono rounded border border-blue-200 bg-white text-right"
                        />
                      </>
                    )}
                  </div>
                </div>
                <div className="text-xs font-medium text-[#0F2747] font-mono">{simulatorText}</div>
              </div>

              {formError && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs font-medium text-rose-700">
                  {formError}
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 flex items-center justify-between gap-3 bg-slate-50/80">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                  className="w-4 h-4 accent-[#1D5297]"
                />
                เปิดใช้งานโปรโมชั่นทันที
              </label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsEditorOpen(false)}
                  className="nordic-btn-soft px-4 py-2 text-sm font-medium"
                >
                  ยกเลิก
                </button>
                <button
                  type="button"
                  onClick={handleSave}
                  className="nordic-btn-dark px-5 py-2 text-sm font-medium"
                >
                  บันทึกโปรโมชั่น
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
