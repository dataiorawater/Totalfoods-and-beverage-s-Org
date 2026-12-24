import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Camera,
  ChevronDown,
  ChevronUp,
  Loader2,
  Package,
  Plus,
  ScanBarcode,
  Tag,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import type {
  FleetVehicle,
  Product,
  StaffUser,
  WarehouseMovementDirection,
  WarehouseMovementSourceType,
  WarehouseMovementType,
  WarehouseRecord,
  WarehouseStockMovementItem,
} from '../types';
import {
  decomposeQtyToPallets,
  getDefaultPerPalletForProduct,
  getSourceTypeLabel,
  getTodayYmdLocal,
  INBOUND_TYPE_OPTIONS,
  normalizeInventoryProductKey,
  OUTBOUND_TYPE_OPTIONS,
  PALLET_PRESET_SIZES,
  resolveDefaultUnitForProduct,
} from '../services/warehouseInventoryService';
import { getDriveImageDisplayUrl, uploadWarehouseSaleSlipToDrive } from '../services/googleDrive';
import { compareProductDisplayOrder } from '../utils/productSortUtils';
import { WarehouseBarcodeScannerModal } from './WarehouseBarcodeScannerModal';

const CUSTOM_BARCODE_STORAGE_KEY = 'warehouse_pos_custom_barcodes_v1';

function loadCustomBarcodeMap(): Record<string, string> {
  try {
    const raw = localStorage.getItem(CUSTOM_BARCODE_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export interface MovementModalInitialDraft {
  direction: WarehouseMovementDirection;
  movementType?: WarehouseMovementType;
  movementDate?: string;
  warehouseId?: string;
  counterpartyName?: string;
  vehiclePlate?: string;
  driverName?: string;
  referenceCode?: string;
  sourceType?: WarehouseMovementSourceType;
  sourceRefKey?: string;
  sourceLabel?: string;
  items?: WarehouseStockMovementItem[];
  note?: string;
}

interface DraftLineItem {
  rowId: string;
  productId?: string;
  sku?: string;
  productName: string;
  unit: string;
  pallets: number;
  perPallet: number;
  looseQty: number;
  totalQty: number;
  lotNumber: string;
  mfgDate: string;
  expDate: string;
  note: string;
  showLotFields: boolean;
}

export interface MovementSubmitPayload {
  direction: WarehouseMovementDirection;
  movementType: WarehouseMovementType;
  movementDate: string;
  warehouseId: string;
  counterpartyName?: string;
  vehiclePlate?: string;
  driverName?: string;
  referenceCode?: string;
  sourceType: WarehouseMovementSourceType;
  sourceRefKey?: string;
  items: WarehouseStockMovementItem[];
  photoUrls: string[];
  note?: string;
}

interface WarehouseMovementEntryModalProps {
  isOpen: boolean;
  initialDraft: MovementModalInitialDraft | null;
  warehouses: WarehouseRecord[];
  defaultWarehouseId: string;
  canSwitchAll: boolean;
  products: Product[];
  fleetVehicles: FleetVehicle[];
  currentUser: StaffUser;
  isSaving: boolean;
  onClose: () => void;
  onSubmit: (payload: MovementSubmitPayload) => Promise<void> | void;
  onShowToast?: (
    type: 'success' | 'error' | 'info' | 'warning',
    title: string,
    message?: string
  ) => void;
}

function makeDraftRowFromItem(item: WarehouseStockMovementItem): DraftLineItem {
  const perPallet = Math.max(1, Math.round(Number(item.perPallet) || getDefaultPerPalletForProduct(item.productName, item.sku)));
  const totalQty = Math.max(0, Math.round(Number(item.totalQty) || 0));
  const computed =
    item.pallets > 0 || item.looseQty > 0
      ? { pallets: Math.max(0, Math.round(item.pallets)), looseQty: Math.max(0, Math.round(item.looseQty)) }
      : decomposeQtyToPallets(totalQty, perPallet);
  return {
    rowId: `row_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    productId: item.productId,
    sku: item.sku,
    productName: item.productName,
    unit: resolveDefaultUnitForProduct(item.productName, item.unit),
    pallets: computed.pallets,
    perPallet,
    looseQty: computed.looseQty,
    totalQty: computed.pallets * perPallet + computed.looseQty,
    lotNumber: item.lotNumber || '',
    mfgDate: item.mfgDate || '',
    expDate: item.expDate || '',
    note: item.note || '',
    showLotFields: Boolean(item.lotNumber || item.mfgDate || item.expDate),
  };
}

export const WarehouseMovementEntryModal: React.FC<WarehouseMovementEntryModalProps> = ({
  isOpen,
  initialDraft,
  warehouses,
  defaultWarehouseId,
  canSwitchAll,
  products,
  fleetVehicles,
  currentUser,
  isSaving,
  onClose,
  onSubmit,
  onShowToast,
}) => {
  const [direction, setDirection] = useState<WarehouseMovementDirection>('inbound');
  const [movementType, setMovementType] = useState<WarehouseMovementType>('factory_in');
  const [movementDate, setMovementDate] = useState<string>(getTodayYmdLocal());
  const [warehouseId, setWarehouseId] = useState<string>(defaultWarehouseId);
  const [counterpartyName, setCounterpartyName] = useState<string>('');
  const [vehiclePlate, setVehiclePlate] = useState<string>('');
  const [driverName, setDriverName] = useState<string>('');
  const [referenceCode, setReferenceCode] = useState<string>('');
  const [sourceType, setSourceType] = useState<WarehouseMovementSourceType>('manual');
  const [sourceRefKey, setSourceRefKey] = useState<string>('');
  const [note, setNote] = useState<string>('');
  const [lines, setLines] = useState<DraftLineItem[]>([]);
  const [photoUrls, setPhotoUrls] = useState<string[]>([]);
  const [isUploadingPhoto, setIsUploadingPhoto] = useState<boolean>(false);

  // Quick add product selector
  const [selectedAddProductKey, setSelectedAddProductKey] = useState<string>('');
  const [isScannerOpen, setIsScannerOpen] = useState<boolean>(false);
  const [customBarcodeMap, setCustomBarcodeMap] = useState<Record<string, string>>(loadCustomBarcodeMap);
  const [errorMessage, setErrorMessage] = useState<string>('');
  const photoInputRef = useRef<HTMLInputElement>(null);

  // Deduplicated active product list
  const catalogProducts = useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of products || []) {
      if (!p) continue;
      const cleanName = String(p.name || '').replace(/\s+/g, ' ').trim();
      if (!cleanName) continue;
      const key = normalizeInventoryProductKey(cleanName);
      if (!map.has(key)) {
        map.set(key, { ...p, name: cleanName });
      }
    }
    return Array.from(map.values()).sort(compareProductDisplayOrder);
  }, [products]);

  const activeWarehouses = useMemo(
    () => warehouses.filter((w) => w.isActive !== false),
    [warehouses]
  );

  // Initialize form whenever opened
  useEffect(() => {
    if (!isOpen || !initialDraft) return;
    const dir = initialDraft.direction;
    setDirection(dir);
    setMovementType(
      initialDraft.movementType || (dir === 'inbound' ? 'factory_in' : 'truck_dispatch')
    );
    setMovementDate(initialDraft.movementDate || getTodayYmdLocal());
    setWarehouseId(initialDraft.warehouseId || defaultWarehouseId);
    setCounterpartyName(initialDraft.counterpartyName || '');
    setVehiclePlate(initialDraft.vehiclePlate || '');
    setDriverName(initialDraft.driverName || '');
    setReferenceCode(initialDraft.referenceCode || '');
    setSourceType(initialDraft.sourceType || 'manual');
    setSourceRefKey(initialDraft.sourceRefKey || '');
    setNote(initialDraft.note || '');
    setPhotoUrls([]);
    setErrorMessage('');
    setSelectedAddProductKey('');

    if (initialDraft.items && initialDraft.items.length > 0) {
      setLines(initialDraft.items.map(makeDraftRowFromItem));
    } else {
      setLines([]);
    }
  }, [isOpen, initialDraft, defaultWarehouseId]);

  const typeOptions = direction === 'inbound' ? INBOUND_TYPE_OPTIONS : OUTBOUND_TYPE_OPTIONS;

  const totalSummary = useMemo(() => {
    let totalPallets = 0;
    let totalLoose = 0;
    let totalQty = 0;
    for (const l of lines) {
      totalPallets += l.pallets;
      totalLoose += l.looseQty;
      totalQty += l.totalQty;
    }
    return { totalPallets, totalLoose, totalQty };
  }, [lines]);

  const handleAddProductToLines = (product: Product, addLooseQty = 0) => {
    const cleanName = String(product.name || '').replace(/\s+/g, ' ').trim();
    if (!cleanName) return;
    const key = normalizeInventoryProductKey(cleanName);
    const perPallet = getDefaultPerPalletForProduct(cleanName, product.sku);
    const unit = resolveDefaultUnitForProduct(cleanName, product.unit);

    setLines((prev) => {
      const idx = prev.findIndex((r) => normalizeInventoryProductKey(r.productName) === key);
      if (idx >= 0 && addLooseQty > 0) {
        const next = [...prev];
        const cur = next[idx];
        const nextTotal = cur.totalQty + addLooseQty;
        const decomposed = decomposeQtyToPallets(nextTotal, cur.perPallet);
        next[idx] = {
          ...cur,
          pallets: decomposed.pallets,
          looseQty: decomposed.looseQty,
          totalQty: nextTotal,
        };
        return next;
      }
      if (idx >= 0) {
        onShowToast?.('info', 'สินค้านี้อยู่ในรายการแล้ว', 'สามารถปรับจำนวนพาเลทหรือเศษในแถวเดิมได้ทันที');
        return prev;
      }
      const startQty = addLooseQty > 0 ? addLooseQty : perPallet;
      const decomposed = decomposeQtyToPallets(startQty, perPallet);
      return [
        ...prev,
        {
          rowId: `row_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          productId: product.id,
          sku: product.sku,
          productName: cleanName,
          unit,
          pallets: decomposed.pallets,
          perPallet,
          looseQty: decomposed.looseQty,
          totalQty: startQty,
          lotNumber: '',
          mfgDate: '',
          expDate: '',
          note: '',
          showLotFields: false,
        },
      ];
    });
    setErrorMessage('');
  };

  const handleBindCustomBarcode = (code: string, productId: string) => {
    setCustomBarcodeMap((prev) => {
      const next = { ...prev, [code]: productId };
      try {
        localStorage.setItem(CUSTOM_BARCODE_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const updateLine = (rowId: string, updater: (cur: DraftLineItem) => DraftLineItem) => {
    setLines((prev) => prev.map((r) => (r.rowId === rowId ? updater(r) : r)));
  };

  const handleLinePalletChange = (
    rowId: string,
    field: 'pallets' | 'perPallet' | 'looseQty',
    rawVal: string
  ) => {
    const num = Math.max(0, parseInt(rawVal.replace(/[^0-9]/g, ''), 10) || 0);
    updateLine(rowId, (cur) => {
      const pallets = field === 'pallets' ? num : cur.pallets;
      const perPallet = field === 'perPallet' ? Math.max(1, num || 1) : cur.perPallet;
      const looseQty = field === 'looseQty' ? num : cur.looseQty;
      return {
        ...cur,
        pallets,
        perPallet,
        looseQty,
        totalQty: pallets * perPallet + looseQty,
      };
    });
  };

  const handleLineTotalDirectChange = (rowId: string, rawVal: string) => {
    const num = Math.max(0, parseInt(rawVal.replace(/[^0-9]/g, ''), 10) || 0);
    updateLine(rowId, (cur) => {
      const { pallets, looseQty } = decomposeQtyToPallets(num, cur.perPallet);
      return {
        ...cur,
        pallets,
        looseQty,
        totalQty: num,
      };
    });
  };

  const handlePhotoUpload = async (file?: File | null) => {
    if (!file) return;
    setIsUploadingPhoto(true);
    try {
      const uploaded = await uploadWarehouseSaleSlipToDrive(file, {
        saleDate: movementDate,
        billNumber: referenceCode || (direction === 'inbound' ? 'IN' : 'OUT'),
        recordedBy: currentUser.name || currentUser.email,
      });
      const finalUrl = uploaded.webViewLink || uploaded.thumbnailUrl || uploaded.localDataUrl;
      if (finalUrl) {
        setPhotoUrls((prev) => [...prev, finalUrl].slice(0, 6));
        onShowToast?.('success', 'แนบรูปหลักฐานเรียบร้อย', 'อัปโหลดและบีบอัดภาพสำเร็จ');
      }
    } catch (err: any) {
      onShowToast?.('error', 'อัปโหลดรูปไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      setIsUploadingPhoto(false);
      if (photoInputRef.current) photoInputRef.current.value = '';
    }
  };

  const handleSelectFleetVehicle = (plate: string) => {
    setVehiclePlate(plate);
    const matched = fleetVehicles.find((v) => v.plateNumber === plate);
    if (matched?.driverName) {
      setDriverName(matched.driverName);
    }
  };

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    const validItems: WarehouseStockMovementItem[] = lines
      .filter((l) => l.productName.trim() && l.totalQty > 0)
      .map((l) => ({
        productId: l.productId,
        sku: l.sku,
        productName: l.productName.trim(),
        unit: l.unit,
        pallets: l.pallets,
        perPallet: l.perPallet,
        looseQty: l.looseQty,
        totalQty: l.totalQty,
        lotNumber: l.lotNumber.trim() || undefined,
        mfgDate: l.mfgDate.trim() || undefined,
        expDate: l.expDate.trim() || undefined,
        note: l.note.trim() || undefined,
      }));

    if (validItems.length === 0) {
      setErrorMessage('กรุณาเพิ่มรายการสินค้าอย่างน้อย 1 รายการที่มีจำนวนมากกว่า 0');
      return;
    }

    setErrorMessage('');
    await onSubmit({
      direction,
      movementType,
      movementDate,
      warehouseId,
      counterpartyName: counterpartyName.trim() || undefined,
      vehiclePlate: vehiclePlate.trim() || undefined,
      driverName: driverName.trim() || undefined,
      referenceCode: referenceCode.trim() || undefined,
      sourceType,
      sourceRefKey: sourceRefKey || undefined,
      items: validItems,
      photoUrls,
      note: note.trim() || undefined,
    });
  };

  if (!isOpen) return null;

  const isInbound = direction === 'inbound';

  return (
    <>
      <div
        className="fixed inset-0 lg:left-[var(--app-sidebar-width,0px)] lg:w-[calc(100vw-var(--app-sidebar-width,0px))] z-[3500] bg-slate-900/50 backdrop-blur-[2px] flex items-center justify-center p-2.5 sm:p-5 overflow-y-auto"
        onClick={(e) => {
          if (e.target === e.currentTarget && !isSaving) onClose();
        }}
      >
        <div className="bg-white dark:bg-[#0F213B] border border-slate-200 dark:border-[#1E3658] rounded-2xl shadow-xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden">
          {/* Header */}
          <div className="px-4 sm:px-6 py-4 border-b border-slate-200 dark:border-[#1E3658] flex items-center justify-between gap-3 shrink-0 bg-slate-50/70 dark:bg-[#132744]">
            <div className="flex items-center gap-3 min-w-0">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                  isInbound
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : 'bg-blue-50 text-[#1D5297] border border-blue-200'
                }`}
              >
                {isInbound ? (
                  <ArrowDownToLine className="w-5 h-5" />
                ) : (
                  <ArrowUpFromLine className="w-5 h-5" />
                )}
              </div>
              <div className="min-w-0">
                <h2 className="text-base sm:text-lg font-bold text-[#0F2747] dark:text-slate-100 leading-tight">
                  {isInbound ? 'บันทึกรับสินค้าเข้าคลัง (Inbound / GRN)' : 'บันทึกจ่ายสินค้าออกคลัง (Outbound / GI)'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                  {initialDraft?.sourceLabel
                    ? `ยืนยันจากคิว: ${initialDraft.sourceLabel} · ตรวจสอบและแก้ไขยอดจริงได้ก่อนบันทึก`
                    : `แหล่งข้อมูล: ${getSourceTypeLabel(sourceType)} · รองรับพาเลท + เศษ และเลขล็อต`}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="w-9 h-9 rounded-xl border border-slate-200 dark:border-[#1E3658] bg-white dark:bg-[#0F213B] hover:bg-slate-100 text-slate-600 flex items-center justify-center shrink-0 cursor-pointer"
              aria-label="ปิดหน้าต่าง"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Form Body */}
          <form onSubmit={handleSubmitForm} className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
            {errorMessage && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
                {errorMessage}
              </div>
            )}

            {/* 1. Document Metadata Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  ประเภทการเคลื่อนไหว
                </label>
                <select
                  value={movementType}
                  onChange={(e) => setMovementType(e.target.value as WarehouseMovementType)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-[#1E3658] bg-white dark:bg-[#132744] text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D5297]"
                >
                  {typeOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  คลังสินค้า
                </label>
                <select
                  value={warehouseId}
                  onChange={(e) => setWarehouseId(e.target.value)}
                  disabled={!canSwitchAll}
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-[#1E3658] bg-white dark:bg-[#132744] text-sm text-slate-900 dark:text-slate-100 disabled:bg-slate-100 disabled:text-slate-500 focus:outline-none focus:border-[#1D5297]"
                >
                  {activeWarehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} ({w.code})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  วันที่เอกสาร
                </label>
                <input
                  type="date"
                  value={movementDate}
                  onChange={(e) => setMovementDate(e.target.value)}
                  required
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-[#1E3658] bg-white dark:bg-[#132744] text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D5297]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  {isInbound ? 'ผู้ส่ง / โรงงาน / แหล่งที่มา' : 'ปลายทาง / สายรถ / ลูกค้า'}
                </label>
                <input
                  type="text"
                  value={counterpartyName}
                  onChange={(e) => setCounterpartyName(e.target.value)}
                  placeholder={isInbound ? 'เช่น โรงงานน้ำดื่ม IORA / รถคืนสินค้า' : 'เช่น สายรถออนไลน์ / ชื่อร้านค้า'}
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-[#1E3658] bg-white dark:bg-[#132744] text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D5297]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  เลขที่เอกสารอ้างอิง (ถ้ามี)
                </label>
                <input
                  type="text"
                  value={referenceCode}
                  onChange={(e) => setReferenceCode(e.target.value)}
                  placeholder="เช่น ใบส่งของโรงงาน / เลขออเดอร์"
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-[#1E3658] bg-white dark:bg-[#132744] text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D5297]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  ทะเบียนรถขนส่ง (เลือกหรือพิมพ์เอง)
                </label>
                <div className="relative flex items-center gap-1.5">
                  <input
                    type="text"
                    list="wh-movement-fleet-plates"
                    value={vehiclePlate}
                    onChange={(e) => handleSelectFleetVehicle(e.target.value)}
                    placeholder="เช่น 3ฒก-1234"
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-[#1E3658] bg-white dark:bg-[#132744] text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D5297]"
                  />
                  <datalist id="wh-movement-fleet-plates">
                    {fleetVehicles.map((v) => (
                      <option key={v.id} value={v.plateNumber}>
                        {v.plateNumber} {v.driverName ? `(${v.driverName})` : ''}
                      </option>
                    ))}
                  </datalist>
                </div>
              </div>
            </div>

            {vehiclePlate && (
              <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                <Truck className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span>คนขับ:</span>
                <input
                  type="text"
                  value={driverName}
                  onChange={(e) => setDriverName(e.target.value)}
                  placeholder="ระบุชื่อคนขับ (ถ้ามี)"
                  className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-[#1E3658] bg-slate-50 dark:bg-[#132744] text-xs text-slate-800 dark:text-slate-100 w-56"
                />
              </div>
            )}

            {/* 2. Add Item Toolbar (Catalog Picker + Barcode Scanner) */}
            <div className="pt-3 border-t border-slate-200 dark:border-[#1E3658] space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-[#0F2747] dark:text-slate-100">
                  รายการสินค้า ({lines.length} รายการ)
                </h3>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={selectedAddProductKey}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSelectedAddProductKey('');
                      const found = catalogProducts.find(
                        (p) => normalizeInventoryProductKey(p.name) === val
                      );
                      if (found) handleAddProductToLines(found);
                    }}
                    className="h-10 sm:h-9 px-3 rounded-xl border border-slate-300 dark:border-[#1E3658] bg-white dark:bg-[#132744] text-xs font-medium text-slate-800 dark:text-slate-100 min-w-[200px] flex-1 sm:flex-initial"
                  >
                    <option value="">+ เลือกเพิ่มสินค้าจากรายการ...</option>
                    {catalogProducts.map((p) => (
                      <option key={p.id} value={normalizeInventoryProductKey(p.name)}>
                        {p.name} {p.sku ? `(${p.sku})` : ''}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    onClick={() => setIsScannerOpen(true)}
                    className="h-10 sm:h-9 px-3 rounded-xl border border-slate-300 dark:border-[#1E3658] bg-white dark:bg-[#132744] hover:bg-slate-50 text-slate-800 dark:text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <ScanBarcode className="w-4 h-4 text-[#1D5297]" />
                    <span>สแกนบาร์โค้ด</span>
                  </button>
                </div>
              </div>

              {/* Item Rows */}
              {lines.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 dark:border-[#1E3658] bg-slate-50/70 dark:bg-[#132744]/50 p-6 text-center space-y-2">
                  <Package className="w-7 h-7 text-slate-400 mx-auto" />
                  <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    ยังไม่มีรายการสินค้าในเอกสารนี้
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    เลือกสินค้าจากช่องด้านบน หรือกด “สแกนบาร์โค้ด” เพื่อเพิ่มรายการได้อย่างรวดเร็ว
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-[#1E3658] border border-slate-200 dark:border-[#1E3658] rounded-xl overflow-hidden">
                  {lines.map((line, index) => (
                    <div key={line.rowId} className="p-3 sm:p-3.5 bg-white dark:bg-[#0F213B] space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-mono text-slate-400 tabular-nums">
                              {index + 1}.
                            </span>
                            <span className="text-sm font-semibold text-[#0F2747] dark:text-slate-100 truncate">
                              {line.productName}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            {line.sku ? `SKU: ${line.sku} · ` : ''}
                            หน่วย: {line.unit}
                            {line.lotNumber ? ` · Lot: ${line.lotNumber}` : ''}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              updateLine(line.rowId, (cur) => ({
                                ...cur,
                                showLotFields: !cur.showLotFields,
                              }))
                            }
                            className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-[#1E3658] bg-slate-50 dark:bg-[#132744] hover:bg-slate-100 text-[11px] font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                          >
                            <Tag className="w-3 h-3 text-[#1D5297]" />
                            <span>ล็อต/วันผลิต</span>
                            {line.showLotFields ? (
                              <ChevronUp className="w-3 h-3" />
                            ) : (
                              <ChevronDown className="w-3 h-3" />
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              setLines((prev) => prev.filter((r) => r.rowId !== line.rowId))
                            }
                            className="w-8 h-8 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-600 flex items-center justify-center cursor-pointer"
                            title="ลบรายการนี้"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Pallet × PerPallet + Loose = Total Row */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-end">
                        <div>
                          <label className="block text-[11px] text-slate-500 mb-1">พาเลท</label>
                          <input
                            type="number"
                            min={0}
                            inputMode="numeric"
                            value={line.pallets}
                            onChange={(e) =>
                              handleLinePalletChange(line.rowId, 'pallets', e.target.value)
                            }
                            className="w-full h-9 px-2.5 rounded-lg border border-slate-300 dark:border-[#1E3658] bg-white dark:bg-[#132744] text-sm font-mono tabular-nums text-right"
                          />
                        </div>

                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label className="text-[11px] text-slate-500">แพค/พาเลท</label>
                            <div className="flex items-center gap-1">
                              {PALLET_PRESET_SIZES.map((preset) => (
                                <button
                                  key={preset}
                                  type="button"
                                  onClick={() =>
                                    handleLinePalletChange(line.rowId, 'perPallet', String(preset))
                                  }
                                  className={`px-1 py-0.2 rounded text-[10px] font-mono cursor-pointer ${
                                    line.perPallet === preset
                                      ? 'bg-[#1D5297] text-white'
                                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                                  }`}
                                >
                                  {preset}
                                </button>
                              ))}
                            </div>
                          </div>
                          <input
                            type="number"
                            min={1}
                            inputMode="numeric"
                            value={line.perPallet}
                            onChange={(e) =>
                              handleLinePalletChange(line.rowId, 'perPallet', e.target.value)
                            }
                            className="w-full h-9 px-2.5 rounded-lg border border-slate-300 dark:border-[#1E3658] bg-white dark:bg-[#132744] text-sm font-mono tabular-nums text-right"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] text-slate-500 mb-1">
                            เศษ ({line.unit})
                          </label>
                          <input
                            type="number"
                            min={0}
                            inputMode="numeric"
                            value={line.looseQty}
                            onChange={(e) =>
                              handleLinePalletChange(line.rowId, 'looseQty', e.target.value)
                            }
                            className="w-full h-9 px-2.5 rounded-lg border border-slate-300 dark:border-[#1E3658] bg-white dark:bg-[#132744] text-sm font-mono tabular-nums text-right"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] font-semibold text-[#12376A] dark:text-blue-300 mb-1">
                            รวมทั้งหมด ({line.unit})
                          </label>
                          <input
                            type="number"
                            min={0}
                            inputMode="numeric"
                            value={line.totalQty}
                            onChange={(e) => handleLineTotalDirectChange(line.rowId, e.target.value)}
                            className="w-full h-9 px-2.5 rounded-lg border-2 border-[#1D5297]/40 bg-blue-50/40 dark:bg-[#132744] text-sm font-bold font-mono tabular-nums text-right text-[#0F2747] dark:text-white"
                          />
                        </div>
                      </div>

                      {/* Optional Lot / MFG / EXP / Row Note */}
                      {line.showLotFields && (
                        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-2 border-t border-slate-100 dark:border-[#1E3658]">
                          <div>
                            <label className="block text-[11px] text-slate-500 mb-1">
                              เลขล็อต (ไม่บังคับ)
                            </label>
                            <input
                              type="text"
                              value={line.lotNumber}
                              onChange={(e) =>
                                updateLine(line.rowId, (cur) => ({
                                  ...cur,
                                  lotNumber: e.target.value,
                                }))
                              }
                              placeholder="เช่น LOT-2612"
                              className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-[#1E3658] bg-slate-50 dark:bg-[#132744] text-xs font-mono"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] text-slate-500 mb-1">
                              วันผลิต (MFG)
                            </label>
                            <input
                              type="date"
                              value={line.mfgDate}
                              onChange={(e) =>
                                updateLine(line.rowId, (cur) => ({
                                  ...cur,
                                  mfgDate: e.target.value,
                                }))
                              }
                              className="w-full h-8 px-2 rounded-lg border border-slate-200 dark:border-[#1E3658] bg-slate-50 dark:bg-[#132744] text-xs font-mono"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] text-slate-500 mb-1">
                              วันหมดอายุ (EXP)
                            </label>
                            <input
                              type="date"
                              value={line.expDate}
                              onChange={(e) =>
                                updateLine(line.rowId, (cur) => ({
                                  ...cur,
                                  expDate: e.target.value,
                                }))
                              }
                              className="w-full h-8 px-2 rounded-lg border border-slate-200 dark:border-[#1E3658] bg-slate-50 dark:bg-[#132744] text-xs font-mono"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] text-slate-500 mb-1">
                              หมายเหตุแถวนี้
                            </label>
                            <input
                              type="text"
                              value={line.note}
                              onChange={(e) =>
                                updateLine(line.rowId, (cur) => ({
                                  ...cur,
                                  note: e.target.value,
                                }))
                              }
                              placeholder="เช่น ชำรุด 2 แพค"
                              className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-[#1E3658] bg-slate-50 dark:bg-[#132744] text-xs"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 3. Photos & Note */}
            <div className="pt-3 border-t border-slate-200 dark:border-[#1E3658] grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  แนบรูปหลักฐาน / ใบส่งของ (ไม่บังคับ · สูงสุด 6 รูป)
                </label>
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => void handlePhotoUpload(e.target.files?.[0])}
                />
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => photoInputRef.current?.click()}
                    disabled={isUploadingPhoto || photoUrls.length >= 6}
                    className="h-9 px-3 rounded-xl border border-slate-300 dark:border-[#1E3658] bg-white dark:bg-[#132744] hover:bg-slate-50 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {isUploadingPhoto ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1D5297]" />
                    ) : (
                      <Camera className="w-3.5 h-3.5 text-[#1D5297]" />
                    )}
                    <span>{isUploadingPhoto ? 'กำลังอัปโหลด...' : 'ถ่ายรูป / แนบใบส่งของ'}</span>
                  </button>
                  {photoUrls.map((url, idx) => (
                    <div
                      key={`${url}_${idx}`}
                      className="relative w-12 h-12 rounded-lg overflow-hidden border border-slate-200"
                    >
                      <img
                        src={getDriveImageDisplayUrl(url, 240)}
                        alt={`หลักฐาน ${idx + 1}`}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                      <button
                        type="button"
                        onClick={() => setPhotoUrls((prev) => prev.filter((_, i) => i !== idx))}
                        className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-slate-900/75 text-white flex items-center justify-center cursor-pointer"
                        aria-label="ลบรูป"
                      >
                        <X className="w-2.5 h-2.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  หมายเหตุเอกสาร
                </label>
                <textarea
                  rows={2}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="ระบุรายละเอียดเพิ่มเติม เช่น รับครบตามใบส่งของ / ของแตก 1 แพค"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-[#1E3658] bg-white dark:bg-[#132744] text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D5297]"
                />
              </div>
            </div>
          </form>

          {/* Footer Summary & Submit */}
          <div className="px-4 sm:px-6 py-3.5 border-t border-slate-200 dark:border-[#1E3658] bg-slate-50/80 dark:bg-[#132744] flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
              <span>
                รวม <strong className="text-[#0F2747] dark:text-white">{lines.length}</strong> รายการ
              </span>
              <span aria-hidden="true">·</span>
              <span>
                พาเลท <strong className="font-mono">{totalSummary.totalPallets}</strong> + เศษ{' '}
                <strong className="font-mono">{totalSummary.totalLoose}</strong>
              </span>
              <span aria-hidden="true">·</span>
              <span className="text-sm font-bold text-[#12376A] dark:text-blue-300 font-mono">
                ยอดรวม {totalSummary.totalQty.toLocaleString('th-TH')} หน่วย
              </span>
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                disabled={isSaving}
                className="h-10 px-4 rounded-xl border border-slate-300 dark:border-[#1E3658] bg-white dark:bg-[#0F213B] hover:bg-slate-50 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                onClick={(e) => void handleSubmitForm(e)}
                disabled={isSaving || totalSummary.totalQty <= 0}
                className={`h-10 px-5 rounded-xl text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap transition-colors ${
                  isInbound
                    ? 'bg-emerald-700 hover:bg-emerald-800'
                    : 'bg-[#1D5297] hover:bg-[#12376A]'
                }`}
              >
                {isSaving ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Plus className="w-4 h-4" />
                )}
                <span>
                  {isSaving
                    ? 'กำลังบันทึก...'
                    : isInbound
                    ? 'ยืนยันบันทึกรับเข้า (GRN)'
                    : 'ยืนยันบันทึกจ่ายออก (GI)'}
                </span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <WarehouseBarcodeScannerModal
        isOpen={isScannerOpen}
        products={catalogProducts}
        customBarcodeMap={customBarcodeMap}
        onBindCustomBarcode={handleBindCustomBarcode}
        onProductScanned={(product) => {
          handleAddProductToLines(product, 1);
          onShowToast?.('success', 'สแกนสินค้าแล้ว', `เพิ่ม ${product.name} +1`);
        }}
        onClose={() => setIsScannerOpen(false)}
      />
    </>
  );
};
