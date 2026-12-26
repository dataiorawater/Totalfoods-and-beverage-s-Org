import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Download,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Loader2,
  Minus,
  Package,
  Pencil,
  Plus,
  Printer,
  QrCode,
  Receipt,
  RefreshCw,
  ScanBarcode,
  Search,
  ShoppingCart,
  Store,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { Product, StaffUser, WarehouseSaleItem, WarehouseSaleRecord } from '../types';
import {
  ALL_WAREHOUSES_SCOPE,
  DEFAULT_WAREHOUSE_ID,
  matchesWarehouseScope,
  normalizeWarehouseId,
} from '../services/warehouseService';
import { compareProductDisplayOrder } from '../utils/productSortUtils';
import { logAuditEvent } from '../services/auditLogger';
import {
  deleteWarehouseSaleFromSheet,
  fetchWarehouseSalesFromSheet,
  loadLocalWarehouseSales,
  mergeWarehouseSalesRecords,
  saveLocalWarehouseSales,
  saveWarehouseSaleToSheet,
} from '../services/googleSheets';
import {
  getDriveImageDisplayUrl,
  getDriveViewUrl,
  uploadWarehouseSaleSlipToDrive,
} from '../services/googleDrive';
import {
  WarehouseBarcodeScannerModal,
  resolveProductByBarcode,
} from './WarehouseBarcodeScannerModal';
import {
  aggregateWarehouseSalesByPayment,
  aggregateWarehouseSalesByProduct,
  formatThaiFullDate,
  formatTimeHHMM,
  printWarehouseBillReceipt,
  printWarehouseDailySummaryReport,
} from '../utils/warehouseSalesPrint';

interface WarehouseCounterSalesViewProps {
  products: Product[];
  currentUser: StaffUser | null;
  coreSpreadsheetId?: string;
  canEdit?: boolean;
  activeWarehouseScope?: string;
  writeWarehouseId?: string;
  onRefreshProducts?: () => Promise<void> | void;
  onShowToast?: (
    type: 'success' | 'error' | 'info' | 'warning',
    title: string,
    message?: string
  ) => void;
}

const DEFAULT_PAYMENT_METHODS = [
  'เงินสด',
  'โอนเงินเข้าบัญชี',
] as const;

const CUSTOM_PAYMENT_METHODS_KEY = 'iora_warehouse_payment_methods_v1';
const CUSTOM_BARCODE_MAP_KEY = 'iora_warehouse_barcode_map_v1';
const WAREHOUSE_PAYMENT_QR_IMAGE_URL = '/assets/aistudio/S__123068439_9fd01b36.jpg';

function isCashPaymentMethod(method?: string): boolean {
  const clean = String(method || '').trim();
  return clean === 'เงินสด' || clean.includes('เงินสด');
}

function isTransferSlipRequiredPaymentMethod(method?: string): boolean {
  const clean = String(method || '').trim();
  if (!clean || isCashPaymentMethod(clean)) return false;
  const lower = clean.toLowerCase();
  return (
    clean === 'โอนเงินเข้าบัญชี' ||
    clean.includes('โอน') ||
    lower.includes('qr') ||
    lower.includes('promptpay')
  );
}

function getTodayIsoLocal(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const m = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return getTodayIsoLocal();
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays);
  const y = dt.getFullYear();
  const mo = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${mo}-${d}`;
}

function loadCustomPaymentMethods(): string[] {
  try {
    const raw = localStorage.getItem(CUSTOM_PAYMENT_METHODS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((s) => String(s || '').trim())
      .filter((s) => s.length > 0 && !DEFAULT_PAYMENT_METHODS.includes(s as any));
  } catch {
    return [];
  }
}

function saveCustomPaymentMethods(methods: string[]): void {
  try {
    localStorage.setItem(CUSTOM_PAYMENT_METHODS_KEY, JSON.stringify(methods));
  } catch {
    // Ignore
  }
}

function loadCustomBarcodeMap(): Record<string, string> {
  try {
    const raw = localStorage.getItem(CUSTOM_BARCODE_MAP_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as Record<string, string>;
  } catch {
    return {};
  }
}

function saveCustomBarcodeMap(map: Record<string, string>): void {
  try {
    localStorage.setItem(CUSTOM_BARCODE_MAP_KEY, JSON.stringify(map));
  } catch {
    // Ignore
  }
}

function generateNextBillNumber(saleDate: string, existingBills: WarehouseSaleRecord[]): string {
  const compactDate = saleDate.replace(/-/g, '');
  const prefix = `WH-${compactDate}-`;
  let maxSeq = 0;
  for (const b of existingBills) {
    if (String(b.billNumber || '').startsWith(prefix)) {
      const tail = Number(String(b.billNumber).slice(prefix.length));
      if (Number.isFinite(tail) && tail > maxSeq) maxSeq = tail;
    }
  }
  return `${prefix}${String(maxSeq + 1).padStart(3, '0')}`;
}

export const WarehouseCounterSalesView: React.FC<WarehouseCounterSalesViewProps> = ({
  products,
  currentUser,
  coreSpreadsheetId,
  canEdit = true,
  activeWarehouseScope,
  writeWarehouseId,
  onRefreshProducts,
  onShowToast,
}) => {
  const [activeSubTab, setActiveSubTab] = useState<'pos' | 'summary'>(canEdit ? 'pos' : 'summary');
  const [selectedDate, setSelectedDate] = useState<string>(() => getTodayIsoLocal());
  const [allBills, setAllBills] = useState<WarehouseSaleRecord[]>(() => loadLocalWarehouseSales());
  const [isLoadingBills, setIsLoadingBills] = useState(false);

  // POS Cart State
  const [productSearch, setProductSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [cartItems, setCartItems] = useState<WarehouseSaleItem[]>([]);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [discountInput, setDiscountInput] = useState<string>('');
  const [note, setNote] = useState('');

  // Payment Method State
  const [customPaymentMethods, setCustomPaymentMethods] = useState<string[]>(() =>
    loadCustomPaymentMethods()
  );
  const [paymentMethod, setPaymentMethod] = useState<string>('เงินสด');
  const [isAddingPaymentMethod, setIsAddingPaymentMethod] = useState(false);
  const [newPaymentMethodText, setNewPaymentMethodText] = useState('');

  // Slip Photo State (Draft Bill)
  const [slipPreviewUrl, setSlipPreviewUrl] = useState<string>('');
  const [slipRemoteUrl, setSlipRemoteUrl] = useState<string>('');
  const [isUploadingSlip, setIsUploadingSlip] = useState(false);
  const [slipUploadError, setSlipUploadError] = useState<string>('');
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const cartSectionRef = useRef<HTMLDivElement>(null);

  // Attach slip to existing saved bill
  const [uploadingSlipBillId, setUploadingSlipBillId] = useState<string | null>(null);
  const existingBillSlipInputRef = useRef<HTMLInputElement>(null);
  const targetBillForSlipRef = useRef<WarehouseSaleRecord | null>(null);

  // Barcode Scanner State
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [customBarcodeMap, setCustomBarcodeMap] = useState<Record<string, string>>(() =>
    loadCustomBarcodeMap()
  );

  // Save, Edit & Delete & Modals
  const [editingBill, setEditingBill] = useState<WarehouseSaleRecord | null>(null);
  const [editingSaleDate, setEditingSaleDate] = useState<string>('');
  const [isSavingBill, setIsSavingBill] = useState(false);
  const [lastSavedBill, setLastSavedBill] = useState<WarehouseSaleRecord | null>(null);
  const [summaryPaymentFilter, setSummaryPaymentFilter] = useState<string>('ALL');
  const [summaryBillSearch, setSummaryBillSearch] = useState<string>('');
  const [includeBillsInPrint, setIncludeBillsInPrint] = useState<boolean>(true);
  const [isPrintingSummary, setIsPrintingSummary] = useState<boolean>(false);
  const [lightboxSlip, setLightboxSlip] = useState<{
    billNumber: string;
    url: string;
    paymentMethod: string;
    netAmount: number;
  } | null>(null);
  const [pendingDeleteBill, setPendingDeleteBill] = useState<WarehouseSaleRecord | null>(null);
  const [isDeletingBill, setIsDeletingBill] = useState(false);
  const [isQrPaymentModalOpen, setIsQrPaymentModalOpen] = useState(false);
  const [isFullHistoryLoaded, setIsFullHistoryLoaded] = useState(false);
  const isFullHistoryLoadedRef = useRef<boolean>(false);

  useEffect(() => {
    if (!isQrPaymentModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsQrPaymentModalOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isQrPaymentModalOpen]);

  const allPaymentMethods = useMemo(
    () => [...DEFAULT_PAYMENT_METHODS, ...customPaymentMethods],
    [customPaymentMethods]
  );

  const selectablePaymentMethods = useMemo(() => {
    const cleanCurrent = String(paymentMethod || '').trim();
    if (cleanCurrent && !allPaymentMethods.includes(cleanCurrent)) {
      return [...allPaymentMethods, cleanCurrent];
    }
    return allPaymentMethods;
  }, [allPaymentMethods, paymentMethod]);

  const isCashSelected = isCashPaymentMethod(paymentMethod);
  const isTransferSlipRequired = isTransferSlipRequiredPaymentMethod(paymentMethod);
  const isTransferSlipMissing = isTransferSlipRequired && !String(slipRemoteUrl || '').trim();

  // Fetch WarehouseSales from Supabase / Google Sheets (defaults to 14 days for Free-Tier efficiency)
  const loadBillsFromCloud = useCallback(
    async (silent = false, includeAllHistory = false) => {
      if (!coreSpreadsheetId) return;
      const shouldLoadAll = includeAllHistory || isFullHistoryLoadedRef.current;
      if (!silent) setIsLoadingBills(true);
      try {
        const remote = await fetchWarehouseSalesFromSheet(coreSpreadsheetId, {
          includeAllHistory: shouldLoadAll,
        });
        setAllBills((prev) => {
          const merged = mergeWarehouseSalesRecords(prev, remote);
          saveLocalWarehouseSales(merged);
          return merged;
        });
        if (includeAllHistory) {
          isFullHistoryLoadedRef.current = true;
          setIsFullHistoryLoaded(true);
          onShowToast?.(
            'success',
            'โหลดประวัติทั้งหมดสำเร็จ',
            `โหลดบิลขายหน้าโกดังย้อนหลังทั้งหมด (${remote.length.toLocaleString('th-TH')} บิล) แล้ว`
          );
        }
      } catch (err) {
        if (!silent) {
          console.warn('Fetch warehouse sales failed:', err);
          onShowToast?.('warning', 'โหลดข้อมูลจากคลาวด์ไม่สำเร็จ', 'แสดงข้อมูลล่าสุดที่บันทึกในเครื่อง');
        }
      } finally {
        if (!silent) setIsLoadingBills(false);
      }
    },
    [coreSpreadsheetId, onShowToast]
  );

  useEffect(() => {
    void loadBillsFromCloud(true);
  }, [loadBillsFromCloud]);

  // Deduplicated & searchable product catalog (unique product names only)
  const activeProducts = useMemo(() => {
    const byName = new Map<string, Product>();
    const scoreProduct = (p: Product) =>
      (Number(p.price) > 0 ? 4 : 0) +
      (String(p.sku || '').trim() ? 2 : 0) +
      (String(p.category || '').trim() ? 1 : 0);

    for (const p of products || []) {
      if (!p || p.isActive === false) continue;
      const cleanName = String(p.name || '').replace(/\s+/g, ' ').trim();
      if (!cleanName) continue;
      const key = cleanName.toLowerCase();
      const existing = byName.get(key);
      if (!existing || scoreProduct(p) > scoreProduct(existing)) {
        byName.set(key, { ...p, name: cleanName });
      }
    }

    return Array.from(byName.values()).sort(compareProductDisplayOrder);
  }, [products]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    activeProducts.forEach((p) => {
      const cat = String(p.category || '').trim();
      if (cat) set.add(cat);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'th'));
  }, [activeProducts]);

  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    return activeProducts.filter((p) => {
      if (selectedCategory !== 'ALL' && String(p.category || '').trim() !== selectedCategory) {
        return false;
      }
      if (!q) return true;
      return (
        String(p.name || '').toLowerCase().includes(q) ||
        String(p.sku || '').toLowerCase().includes(q) ||
        String(p.category || '').toLowerCase().includes(q)
      );
    });
  }, [activeProducts, productSearch, selectedCategory]);

  // Add product to POS cart
  const addProductToCart = useCallback(
    (product: Product, qtyToAdd = 1) => {
      if (!canEdit) return;
      const unitPrice = Math.max(0, Number(product.price) || 0);
      setCartItems((prev) => {
        const idx = prev.findIndex(
          (it) =>
            (it.productId && it.productId === product.id) ||
            it.productName.trim().toLowerCase() === product.name.trim().toLowerCase()
        );
        if (idx >= 0) {
          const next = [...prev];
          const updatedQty = next[idx].quantity + qtyToAdd;
          next[idx] = {
            ...next[idx],
            quantity: updatedQty,
            subtotal: Math.round(updatedQty * next[idx].unitPrice * 100) / 100,
          };
          return next;
        }
        return [
          ...prev,
          {
            id: `wh-item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            productId: product.id,
            sku: product.sku || '',
            productName: product.name,
            quantity: qtyToAdd,
            unitPrice,
            subtotal: Math.round(qtyToAdd * unitPrice * 100) / 100,
            unit: product.unit || 'แพค',
          },
        ];
      });
    },
    [canEdit]
  );

  const handleUpdateCartQty = (itemId: string, nextQty: number) => {
    if (nextQty <= 0) {
      setCartItems((prev) => prev.filter((it) => it.id !== itemId));
      return;
    }
    setCartItems((prev) =>
      prev.map((it) =>
        it.id === itemId
          ? {
              ...it,
              quantity: nextQty,
              subtotal: Math.round(nextQty * it.unitPrice * 100) / 100,
            }
          : it
      )
    );
  };

  const handleUpdateCartPrice = (itemId: string, nextPrice: number) => {
    const cleanPrice = Math.max(0, Number.isFinite(nextPrice) ? nextPrice : 0);
    setCartItems((prev) =>
      prev.map((it) =>
        it.id === itemId
          ? {
              ...it,
              unitPrice: cleanPrice,
              subtotal: Math.round(it.quantity * cleanPrice * 100) / 100,
            }
          : it
      )
    );
  };

  const handleBarcodeSearchEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    const raw = productSearch.trim();
    if (!raw) return;
    const matched =
      resolveProductByBarcode(raw, activeProducts, customBarcodeMap) ||
      (filteredProducts.length === 1 ? filteredProducts[0] : undefined);
    if (matched) {
      e.preventDefault();
      addProductToCart(matched, 1);
      setProductSearch('');
      onShowToast?.('success', 'เพิ่มสินค้าแล้ว', `${matched.name} (+1 ${matched.unit || 'แพค'})`);
    }
  };

  const handleBindCustomBarcode = (code: string, productId: string) => {
    const key = String(code || '').trim().toUpperCase();
    if (!key || !productId) return;
    setCustomBarcodeMap((prev) => {
      const next = { ...prev, [key]: productId };
      saveCustomBarcodeMap(next);
      return next;
    });
    onShowToast?.('info', 'ผูกบาร์โค้ดเรียบร้อย', `บันทึกรหัส ${key} ไว้ในอุปกรณ์นี้แล้ว`);
  };

  // Cart totals
  const cartTotalQty = useMemo(
    () => cartItems.reduce((sum, it) => sum + (Number(it.quantity) || 0), 0),
    [cartItems]
  );
  const cartSubtotal = useMemo(
    () => Math.round(cartItems.reduce((sum, it) => sum + (Number(it.subtotal) || 0), 0) * 100) / 100,
    [cartItems]
  );
  const cartDiscount = useMemo(() => {
    const parsed = Number(String(discountInput || '').replace(/,/g, ''));
    if (!Number.isFinite(parsed) || parsed <= 0) return 0;
    return Math.min(cartSubtotal, Math.round(parsed * 100) / 100);
  }, [discountInput, cartSubtotal]);
  const cartNetTotal = useMemo(
    () => Math.max(0, Math.round((cartSubtotal - cartDiscount) * 100) / 100),
    [cartSubtotal, cartDiscount]
  );

  // Add / Remove Custom Payment Method
  const handleAddCustomPaymentMethod = () => {
    const clean = newPaymentMethodText.trim();
    if (!clean) return;
    if (!allPaymentMethods.includes(clean)) {
      const next = [...customPaymentMethods, clean];
      setCustomPaymentMethods(next);
      saveCustomPaymentMethods(next);
    }
    setPaymentMethod(clean);
    setNewPaymentMethodText('');
    setIsAddingPaymentMethod(false);
    onShowToast?.('success', 'เพิ่มตัวเลือกการชำระเงินแล้ว', clean);
  };

  const handleRemoveCustomPaymentMethod = (method: string) => {
    const next = customPaymentMethods.filter((m) => m !== method);
    setCustomPaymentMethods(next);
    saveCustomPaymentMethods(next);
    if (paymentMethod === method) setPaymentMethod('เงินสด');
  };

  // Slip Photo Capture & Instant Upload (for Draft Bill)
  const handleDraftSlipFileSelected = async (file?: File | null) => {
    if (!file) return;
    setSlipUploadError('');
    setIsUploadingSlip(true);

    // Show immediate local preview
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setSlipPreviewUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);

    try {
      const targetSaleDate = editingBill
        ? editingSaleDate || String(editingBill.saleDate || selectedDate).slice(0, 10)
        : selectedDate;
      const previewBillNo = editingBill
        ? editingBill.billNumber
        : generateNextBillNumber(selectedDate, allBills);
      const uploaded = await uploadWarehouseSaleSlipToDrive(file, {
        saleDate: targetSaleDate,
        billNumber: previewBillNo,
        recordedBy: currentUser?.name || 'store',
      });
      setSlipRemoteUrl(uploaded.webViewLink || uploaded.thumbnailUrl);
      if (uploaded.localDataUrl) {
        setSlipPreviewUrl(uploaded.localDataUrl);
      }
      onShowToast?.('success', 'อัปโหลดรูปสลิปเรียบร้อย', 'แนบสลิปเข้าบิลพร้อมบันทึกแล้ว');
    } catch (err: any) {
      setSlipUploadError(err?.message || 'อัปโหลดสลิปไม่สำเร็จ กรุณาลองถ่ายใหม่');
      onShowToast?.('error', 'อัปโหลดสลิปไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      setIsUploadingSlip(false);
      if (cameraInputRef.current) cameraInputRef.current.value = '';
      if (galleryInputRef.current) galleryInputRef.current.value = '';
    }
  };

  const clearDraftForm = () => {
    setCartItems([]);
    setCustomerName('');
    setCustomerPhone('');
    setDiscountInput('');
    setNote('');
    setSlipPreviewUrl('');
    setSlipRemoteUrl('');
    setSlipUploadError('');
  };

  // Start Editing an Existing Bill from History
  const handleStartEditBill = (bill: WarehouseSaleRecord) => {
    if (!canEdit) return;
    const clonedItems: WarehouseSaleItem[] = (bill.items || []).map((it, idx) => ({
      id: it.id || `wh-edit-item-${Date.now()}-${idx}`,
      productId: it.productId,
      sku: it.sku || '',
      productName: it.productName,
      quantity: Math.max(1, Number(it.quantity) || 1),
      unitPrice: Math.max(0, Number(it.unitPrice) || 0),
      subtotal:
        Number.isFinite(Number(it.subtotal)) && Number(it.subtotal) >= 0
          ? Math.round(Number(it.subtotal) * 100) / 100
          : Math.round((Number(it.quantity) || 1) * (Number(it.unitPrice) || 0) * 100) / 100,
      unit: it.unit || 'แพค',
    }));

    const billDate = String(bill.saleDate || selectedDate).slice(0, 10);
    const existingSlip = String(bill.slipPhotoUrl || '').trim();

    setEditingBill(bill);
    setEditingSaleDate(billDate);
    setCartItems(clonedItems);
    setCustomerName(bill.customerName || '');
    setCustomerPhone(bill.customerPhone || '');
    setDiscountInput(bill.discount > 0 ? String(bill.discount) : '');
    setNote(bill.note || '');
    setPaymentMethod(bill.paymentMethod || 'เงินสด');
    setSlipRemoteUrl(existingSlip);
    setSlipPreviewUrl(existingSlip ? getDriveImageDisplayUrl(existingSlip, 600) || existingSlip : '');
    setSlipUploadError('');
    setLastSavedBill(null);
    setActiveSubTab('pos');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleCancelEditBill = (returnToSummary = true) => {
    setEditingBill(null);
    setEditingSaleDate('');
    clearDraftForm();
    if (returnToSummary) {
      setActiveSubTab('summary');
    }
  };

  // Save Counter Sale Bill (Create New OR Update Existing Bill)
  const handleSaveBill = async () => {
    if (!canEdit) return;
    if (cartItems.length === 0) {
      onShowToast?.('warning', 'ยังไม่มีรายการสินค้า', 'กรุณาเลือกสินค้าหรือสแกนบาร์โค้ดอย่างน้อย 1 รายการ');
      return;
    }
    if (isUploadingSlip) {
      onShowToast?.('info', 'กำลังอัปโหลดรูปสลิป', 'กรุณารอสักครู่ให้อัปโหลดสลิปเสร็จสิ้นก่อนบันทึกบิล');
      return;
    }
    if (isTransferSlipRequired && !String(slipRemoteUrl || '').trim()) {
      setSlipUploadError('กรุณาแนบรูปสลิปการโอนเงินก่อนบันทึกบิล');
      onShowToast?.(
        'warning',
        'กรุณาแนบรูปสลิปการโอนเงิน',
        `การชำระเงินแบบ "${paymentMethod}" จำเป็นต้องแนบรูปสลิปทุกครั้งก่อนบันทึกบิล`
      );
      return;
    }

    const effectiveSlipPhotoUrl = isCashSelected ? '' : slipRemoteUrl || '';

    setIsSavingBill(true);
    const nowIso = new Date().toISOString();

    if (editingBill) {
      const targetSaleDate = editingSaleDate || String(editingBill.saleDate || selectedDate).slice(0, 10);
      const updatedBill: WarehouseSaleRecord = {
        ...editingBill,
        saleDate: targetSaleDate,
        customerName: customerName.trim() || 'ลูกค้าหน้าโกดัง',
        customerPhone: customerPhone.trim(),
        items: cartItems.map((it) => ({ ...it })),
        totalQty: cartTotalQty,
        subtotal: cartSubtotal,
        discount: cartDiscount,
        netAmount: cartNetTotal,
        paymentMethod: paymentMethod || 'เงินสด',
        slipPhotoUrl: effectiveSlipPhotoUrl,
        note: note.trim(),
        updatedAt: nowIso,
      };

      const prevNetAmount = Number(editingBill.netAmount) || 0;

      // Optimistic local update
      setAllBills((prev) => {
        const next = prev.map((b) => (b.id === editingBill.id ? updatedBill : b));
        saveLocalWarehouseSales(next);
        return next;
      });
      setSelectedDate(targetSaleDate);
      setEditingBill(null);
      setEditingSaleDate('');
      clearDraftForm();
      setActiveSubTab('summary');

      try {
        if (coreSpreadsheetId) {
          await saveWarehouseSaleToSheet(coreSpreadsheetId, updatedBill);
        }
        onShowToast?.(
          'success',
          `แก้ไขบิล ${updatedBill.billNumber} สำเร็จ`,
          `ยอดสุทธิ ฿${updatedBill.netAmount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (${updatedBill.paymentMethod})`
        );
        logAuditEvent({
          module: 'store',
          action: 'UPDATE',
          entityType: 'warehouse_sale',
          entityId: updatedBill.billNumber,
          entityLabel: `${updatedBill.billNumber} (${updatedBill.paymentMethod})`,
          summary: `แก้ไขบิลขายหน้าโกดัง ${updatedBill.billNumber} จำนวน ${updatedBill.items.length} รายการ ยอดสุทธิ ฿${prevNetAmount.toLocaleString('th-TH')} → ฿${updatedBill.netAmount.toLocaleString('th-TH')} (${updatedBill.paymentMethod})`,
          source: 'WarehouseCounterSalesView',
        });
      } catch (err: any) {
        console.warn('Update warehouse sale failed:', err);
        onShowToast?.(
          'warning',
          `บันทึกการแก้ไขบิล ${updatedBill.billNumber} ในเครื่องแล้ว`,
          'แต่ยังไม่สามารถซิงค์ขึ้นคลาวด์ได้ กรุณาลองรีเฟรชอีกครั้ง'
        );
      } finally {
        setIsSavingBill(false);
      }
      return;
    }

    const billNumber = generateNextBillNumber(selectedDate, allBills);
    const newBill: WarehouseSaleRecord = {
      id: `wh-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      billNumber,
      saleDate: selectedDate,
      soldAt: nowIso,
      customerName: customerName.trim() || 'ลูกค้าหน้าโกดัง',
      customerPhone: customerPhone.trim(),
      items: cartItems.map((it) => ({ ...it })),
      totalQty: cartTotalQty,
      subtotal: cartSubtotal,
      discount: cartDiscount,
      netAmount: cartNetTotal,
      paymentMethod: paymentMethod || 'เงินสด',
      slipPhotoUrl: effectiveSlipPhotoUrl,
      note: note.trim(),
      recordedBy: currentUser?.name || 'พนักงานสโตร์',
      recordedById: currentUser?.id || '',
      updatedAt: nowIso,
      warehouseId: normalizeWarehouseId(writeWarehouseId || currentUser?.warehouseId || DEFAULT_WAREHOUSE_ID),
    };

    // Optimistic local save
    setAllBills((prev) => {
      const next = [newBill, ...prev];
      saveLocalWarehouseSales(next);
      return next;
    });
    setLastSavedBill(newBill);
    clearDraftForm();

    try {
      if (coreSpreadsheetId) {
        await saveWarehouseSaleToSheet(coreSpreadsheetId, newBill);
      }
      onShowToast?.(
        'success',
        `บันทึกบิล ${billNumber} สำเร็จ`,
        `ยอดสุทธิ ฿${newBill.netAmount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (${newBill.paymentMethod})`
      );
      logAuditEvent({
        module: 'store',
        action: 'CREATE',
        entityType: 'warehouse_sale',
        entityId: billNumber,
        entityLabel: `${billNumber} (${newBill.paymentMethod})`,
        summary: `บันทึกขายหน้าโกดัง ${billNumber} จำนวน ${newBill.items.length} รายการ ยอดสุทธิ ฿${newBill.netAmount.toLocaleString('th-TH')} (${newBill.paymentMethod})`,
        source: 'WarehouseCounterSalesView',
      });
    } catch (err: any) {
      console.warn('Save warehouse sale to sheet failed:', err);
      onShowToast?.(
        'warning',
        `บันทึกบิล ${billNumber} ในเครื่องแล้ว`,
        'แต่ยังไม่สามารถซิงค์ขึ้น Google Sheets ได้ กรุณาลองรีเฟรชอีกครั้ง'
      );
    } finally {
      setIsSavingBill(false);
    }
  };

  // Attach / Replace Slip on Existing Saved Bill
  const handleAttachSlipToExistingBill = async (file?: File | null) => {
    const targetBill = targetBillForSlipRef.current;
    if (!file || !targetBill) return;
    setUploadingSlipBillId(targetBill.id);
    try {
      const uploaded = await uploadWarehouseSaleSlipToDrive(file, {
        saleDate: targetBill.saleDate,
        billNumber: targetBill.billNumber,
        recordedBy: currentUser?.name || targetBill.recordedBy || 'store',
      });
      const updatedBill: WarehouseSaleRecord = {
        ...targetBill,
        slipPhotoUrl: uploaded.webViewLink || uploaded.thumbnailUrl,
        updatedAt: new Date().toISOString(),
      };
      setAllBills((prev) => {
        const next = prev.map((b) => (b.id === targetBill.id ? updatedBill : b));
        saveLocalWarehouseSales(next);
        return next;
      });
      if (coreSpreadsheetId) {
        await saveWarehouseSaleToSheet(coreSpreadsheetId, updatedBill);
      }
      onShowToast?.('success', 'แนบสลิปเข้าบิลเรียบร้อย', `อัปเดตสลิปบิล ${targetBill.billNumber} แล้ว`);
      logAuditEvent({
        module: 'store',
        action: 'UPDATE',
        entityType: 'warehouse_sale',
        entityId: targetBill.billNumber,
        entityLabel: targetBill.billNumber,
        summary: `แนบ/อัปเดตสลิปการโอนเงินให้บิลขายหน้าโกดัง ${targetBill.billNumber}`,
        source: 'WarehouseCounterSalesView',
      });
    } catch (err: any) {
      onShowToast?.('error', 'อัปโหลดสลิปไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      setUploadingSlipBillId(null);
      targetBillForSlipRef.current = null;
      if (existingBillSlipInputRef.current) existingBillSlipInputRef.current.value = '';
    }
  };

  // Delete Saved Bill
  const handleConfirmDeleteBill = async () => {
    if (!pendingDeleteBill) return;
    setIsDeletingBill(true);
    const target = pendingDeleteBill;
    if (editingBill?.id === target.id) {
      setEditingBill(null);
      setEditingSaleDate('');
      clearDraftForm();
    }
    setAllBills((prev) => {
      const next = prev.filter((b) => b.id !== target.id);
      saveLocalWarehouseSales(next);
      return next;
    });
    try {
      if (coreSpreadsheetId) {
        await deleteWarehouseSaleFromSheet(coreSpreadsheetId, target.id);
      }
      onShowToast?.('info', 'ลบบิลขายแล้ว', `ลบบิล ${target.billNumber} เรียบร้อย`);
      logAuditEvent({
        module: 'store',
        action: 'DELETE',
        entityType: 'warehouse_sale',
        entityId: target.billNumber,
        entityLabel: target.billNumber,
        summary: `ลบบิลขายหน้าโกดัง ${target.billNumber} (ยอดสุทธิ ฿${target.netAmount.toLocaleString('th-TH')})`,
        source: 'WarehouseCounterSalesView',
      });
    } catch (err: any) {
      onShowToast?.('warning', 'ลบในเครื่องแล้ว', 'ไม่สามารถลบแถวบน Google Sheets ได้');
    } finally {
      setIsDeletingBill(false);
      setPendingDeleteBill(null);
    }
  };

  // Daily filtered data (scoped by active warehouse)
  const billsForSelectedDate = useMemo(
    () =>
      allBills
        .filter(
          (b) =>
            String(b.saleDate || '').slice(0, 10) === selectedDate &&
            matchesWarehouseScope(b.warehouseId, activeWarehouseScope || ALL_WAREHOUSES_SCOPE)
        )
        .sort((a, b) => (Date.parse(b.soldAt || '') || 0) - (Date.parse(a.soldAt || '') || 0)),
    [allBills, selectedDate, activeWarehouseScope]
  );

  const visibleSummaryBills = useMemo(() => {
    const q = summaryBillSearch.trim().toLowerCase();
    return billsForSelectedDate.filter((b) => {
      if (summaryPaymentFilter !== 'ALL' && b.paymentMethod !== summaryPaymentFilter) return false;
      if (!q) return true;
      return (
        String(b.billNumber || '').toLowerCase().includes(q) ||
        String(b.customerName || '').toLowerCase().includes(q) ||
        String(b.paymentMethod || '').toLowerCase().includes(q) ||
        String(b.note || '').toLowerCase().includes(q) ||
        (b.items || []).some((it) => String(it.productName || '').toLowerCase().includes(q))
      );
    });
  }, [billsForSelectedDate, summaryPaymentFilter, summaryBillSearch]);

  const dailyProductSummary = useMemo(
    () => aggregateWarehouseSalesByProduct(billsForSelectedDate),
    [billsForSelectedDate]
  );

  const dailyPaymentSummary = useMemo(
    () => aggregateWarehouseSalesByPayment(billsForSelectedDate),
    [billsForSelectedDate]
  );

  const dailyTotals = useMemo(() => {
    const netAmount = Math.round(
      billsForSelectedDate.reduce((s, b) => s + (Number(b.netAmount) || 0), 0) * 100
    ) / 100;
    const totalQty = dailyProductSummary.reduce((s, r) => s + r.totalQty, 0);
    const totalDiscount = Math.round(
      billsForSelectedDate.reduce((s, b) => s + (Number(b.discount) || 0), 0) * 100
    ) / 100;
    const slipCount = billsForSelectedDate.filter((b) => Boolean(b.slipPhotoUrl)).length;
    return {
      billCount: billsForSelectedDate.length,
      netAmount,
      totalQty,
      totalDiscount,
      slipCount,
    };
  }, [billsForSelectedDate, dailyProductSummary]);

  const handleExportDailyCsv = () => {
    if (dailyProductSummary.length === 0) {
      onShowToast?.('info', 'ยังไม่มีข้อมูลส่งออก', 'ไม่มีรายการขายในวันที่เลือก');
      return;
    }
    const lines = [
      ['วันที่ขาย', 'ชื่อสินค้า', 'จำนวน', 'หน่วย', 'ยอดขาย (บาท)'].join(','),
      ...dailyProductSummary.map((row) =>
        [
          selectedDate,
          `"${row.productName.replace(/"/g, '""')}"`,
          row.totalQty,
          `"${row.unit.replace(/"/g, '""')}"`,
          row.totalAmount.toFixed(2),
        ].join(',')
      ),
    ];
    const bom = '\uFEFF';
    const blob = new Blob([bom + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `สรุปยอดขายหน้าโกดัง_${selectedDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4 pb-20 lg:pb-6">
      {/* Hidden input for attaching slip to existing bill */}
      <input
        ref={existingBillSlipInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => void handleAttachSlipToExistingBill(e.target.files?.[0])}
      />

      {/* Top Workspace Header */}
      <div className="bg-white rounded-2xl border border-slate-200 px-4 sm:px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-start sm:items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl page-header-icon flex items-center justify-center shrink-0">
            <Store className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-bold text-slate-900 tracking-tight truncate">
              ขายหน้าโกดัง
            </h1>
            <p className="text-xs text-slate-500 mt-0.5 truncate">
              บันทึกขายหน้าร้าน สแกนบาร์โค้ด แนบสลิปโอนเงิน และสรุปยอดขายประจำวัน
            </p>
            {!isFullHistoryLoaded && (
              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                <span>แสดงประวัติ 14 วันล่าสุด</span>
                <button
                  type="button"
                  onClick={() => void loadBillsFromCloud(false, true)}
                  disabled={isLoadingBills}
                  className="inline-flex items-center gap-1 rounded-md bg-[#1D5297] hover:bg-[#12376A] disabled:opacity-50 px-2 py-0.5 text-[11px] font-semibold text-white transition-colors cursor-pointer"
                >
                  <RefreshCw className={`w-3 h-3 ${isLoadingBills ? 'animate-spin' : ''}`} />
                  <span>{isLoadingBills ? 'กำลังโหลด...' : 'โหลดประวัติทั้งหมด'}</span>
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {/* Date Selector */}
          <div className="inline-flex items-center bg-slate-50 border border-slate-200 rounded-xl p-0.5">
            <button
              type="button"
              onClick={() => setSelectedDate((d) => shiftIsoDate(d, -1))}
              className="w-8 h-8 rounded-lg hover:bg-white text-slate-600 flex items-center justify-center cursor-pointer"
              title="วันก่อนหน้า"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => e.target.value && setSelectedDate(e.target.value)}
              className="bg-transparent px-2 h-8 text-xs font-semibold text-slate-800 focus:outline-none tabular-nums"
            />
            <button
              type="button"
              onClick={() => setSelectedDate((d) => shiftIsoDate(d, 1))}
              className="w-8 h-8 rounded-lg hover:bg-white text-slate-600 flex items-center justify-center cursor-pointer"
              title="วันถัดไป"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            {selectedDate !== getTodayIsoLocal() && (
              <button
                type="button"
                onClick={() => setSelectedDate(getTodayIsoLocal())}
                className="px-2 h-8 text-[11px] font-bold text-[#1D4ED8] hover:underline cursor-pointer whitespace-nowrap"
              >
                วันนี้
              </button>
            )}
          </div>

          {/* Sub-tab Switcher */}
          <div className="inline-flex items-center p-0.5 rounded-xl bg-slate-100 border border-slate-200 max-w-full overflow-x-auto no-scrollbar">
            {canEdit && (
              <button
                type="button"
                onClick={() => setActiveSubTab('pos')}
                className={`h-8 px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                  activeSubTab === 'pos'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <ShoppingCart className="w-3.5 h-3.5" />
                <span>{editingBill ? 'แก้ไขบิล' : 'บันทึกขาย'}</span>
                {cartTotalQty > 0 && (
                  <span className="font-mono tabular-nums text-[#1D4ED8]">({cartTotalQty})</span>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={() => setActiveSubTab('summary')}
              className={`h-8 px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                activeSubTab === 'summary'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>สรุปยอดประจำวัน</span>
              <span className="font-mono tabular-nums text-slate-500">
                ({dailyTotals.billCount})
              </span>
            </button>
          </div>

          {/* Show Payment QR Code */}
          <button
            id="btn-warehouse-show-qr-header"
            type="button"
            onClick={() => setIsQrPaymentModalOpen(true)}
            className="h-9 px-3 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            title="แสดง QR Code สำหรับให้ลูกค้าสแกนโอนเงิน"
          >
            <QrCode className="w-4 h-4 text-emerald-700" />
            <span>QR รับโอน</span>
          </button>

          {/* Refresh */}
          <button
            type="button"
            disabled={isLoadingBills}
            onClick={() => {
              void loadBillsFromCloud(false);
              void onRefreshProducts?.();
            }}
            className="h-9 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoadingBills ? 'animate-spin text-[#1D4ED8]' : ''}`} />
            <span className="hidden sm:inline">รีเฟรช</span>
          </button>
        </div>
      </div>

      {/* Active Bill Edit Mode Banner */}
      {editingBill && (
        <div className="bg-amber-50 border border-amber-300 rounded-2xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-amber-100 border border-amber-300 text-amber-800 flex items-center justify-center shrink-0">
              <Pencil className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs sm:text-sm font-bold text-amber-950 truncate">
                กำลังแก้ไขบิล <span className="font-mono">{editingBill.billNumber}</span>
              </div>
              <div className="text-[11px] text-amber-800 truncate">
                บันทึกเดิมเวลา {formatTimeHHMM(editingBill.soldAt)} · ผู้บันทึกเดิม:{' '}
                {editingBill.recordedBy || '-'} · ยอดเดิม ฿
                {(Number(editingBill.netAmount) || 0).toLocaleString('th-TH', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <label className="inline-flex items-center gap-1.5 bg-white border border-amber-300 rounded-lg px-2.5 h-8 text-xs font-semibold text-amber-950">
              <span className="text-amber-700 whitespace-nowrap">วันที่บิล:</span>
              <input
                type="date"
                value={editingSaleDate || String(editingBill.saleDate || selectedDate).slice(0, 10)}
                onChange={(e) => e.target.value && setEditingSaleDate(e.target.value)}
                className="bg-transparent font-mono text-xs font-bold text-slate-900 focus:outline-none tabular-nums"
              />
            </label>
            {activeSubTab !== 'pos' && (
              <button
                type="button"
                onClick={() => setActiveSubTab('pos')}
                className="h-8 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>กลับไปแก้ไขบิล</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => handleCancelEditBill(true)}
              className="h-8 px-3 rounded-lg bg-white border border-amber-300 hover:bg-amber-100/70 text-amber-900 text-xs font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <X className="w-3.5 h-3.5" />
              <span>ยกเลิกการแก้ไข</span>
            </button>
          </div>
        </div>
      )}

      {/* Last Saved Bill Quick Banner */}
      {lastSavedBill && activeSubTab === 'pos' && !editingBill && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-2xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            <div className="min-w-0">
              <div className="text-xs sm:text-sm font-bold text-emerald-950 truncate">
                บันทึกบิล <span className="font-mono">{lastSavedBill.billNumber}</span> เรียบร้อย ·
                ยอดสุทธิ{' '}
                <span className="font-mono tabular-nums">
                  ฿{lastSavedBill.netAmount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
              <div className="text-[11px] text-emerald-800 truncate">
                {lastSavedBill.customerName} · ชำระโดย {lastSavedBill.paymentMethod}
                {lastSavedBill.slipPhotoUrl ? ' · แนบสลิปแล้ว' : ''}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => printWarehouseBillReceipt(lastSavedBill)}
              className="h-8 px-3 rounded-lg bg-white border border-emerald-300 hover:bg-emerald-100/60 text-emerald-900 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>พิมพ์บิล</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveSubTab('summary')}
              className="h-8 px-3 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>ดูสรุปวันนี้</span>
            </button>
            <button
              type="button"
              onClick={() => setLastSavedBill(null)}
              className="w-8 h-8 rounded-lg text-emerald-700 hover:bg-emerald-100 flex items-center justify-center cursor-pointer"
              aria-label="ปิดแจ้งเตือน"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* ====================================================================
          TAB 1: POS COUNTER SALE ENTRY
         ==================================================================== */}
      {activeSubTab === 'pos' && canEdit && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* LEFT: Product Picker & Mobile Barcode Scanner */}
          <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="p-4 border-b border-slate-200 space-y-3">
              {/* Search + Mobile Camera Barcode Scan Button */}
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={productSearch}
                    onChange={(e) => setProductSearch(e.target.value)}
                    onKeyDown={handleBarcodeSearchEnter}
                    placeholder="ค้นหาชื่อสินค้า รหัส SKU หรือยิงบาร์โค้ดแล้วกด Enter..."
                    className="w-full h-11 pl-9 pr-9 rounded-xl border border-slate-200 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#1D4ED8]"
                  />
                  {productSearch && (
                    <button
                      type="button"
                      onClick={() => setProductSearch('')}
                      className="w-7 h-7 rounded-lg text-slate-400 hover:text-slate-700 absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center justify-center cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>

                <button
                  id="btn-warehouse-scan-barcode"
                  type="button"
                  onClick={() => setIsScannerOpen(true)}
                  className="h-11 px-3.5 sm:px-4 rounded-xl bg-[#1D4ED8] hover:bg-blue-700 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 shrink-0 cursor-pointer transition-colors whitespace-nowrap"
                >
                  <ScanBarcode className="w-4 h-4" />
                  <span>สแกนบาร์โค้ด</span>
                </button>
              </div>

              {/* Category Filter Strip */}
              {categories.length > 0 && (
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  <button
                    type="button"
                    onClick={() => setSelectedCategory('ALL')}
                    className={`h-8 px-3 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap cursor-pointer ${
                      selectedCategory === 'ALL'
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    ทั้งหมด ({activeProducts.length})
                  </button>
                  {categories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setSelectedCategory(cat)}
                      className={`h-8 px-3 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap cursor-pointer ${
                        selectedCategory === cat
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Product List */}
            {filteredProducts.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <Package className="w-8 h-8 text-slate-300 mx-auto" />
                <div className="text-sm font-bold text-slate-700">ไม่พบสินค้าที่ค้นหา</div>
                <p className="text-xs text-slate-500">
                  ลองค้นหาด้วยชื่อสินค้าอื่น หรือกดปุ่ม &ldquo;สแกนบาร์โค้ด&rdquo; เพื่อผูกบาร์โค้ดใหม่
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 max-h-[560px] overflow-y-auto">
                {filteredProducts.map((product) => {
                  const inCart = cartItems.find(
                    (it) =>
                      (it.productId && it.productId === product.id) ||
                      it.productName.trim().toLowerCase() === product.name.trim().toLowerCase()
                  );
                  return (
                    <div
                      key={product.id}
                      className={`px-4 py-3 flex items-center justify-between gap-3 transition-colors ${
                        inCart ? 'bg-blue-50/40' : 'hover:bg-slate-50/80'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => addProductToCart(product, 1)}
                        className="flex-1 min-w-0 text-left cursor-pointer"
                      >
                        <div className="text-sm font-semibold text-slate-900 leading-snug">
                          {product.name}
                        </div>
                        <div className="mt-0.5 flex items-center gap-2 text-xs text-slate-500 font-mono tabular-nums">
                          <span>{product.sku || '-'}</span>
                          <span>·</span>
                          <span className="font-sans text-slate-500">
                            {product.unit || 'แพค'}
                          </span>
                          {product.category && (
                            <>
                              <span>·</span>
                              <span className="font-sans text-slate-500 truncate">
                                {product.category}
                              </span>
                            </>
                          )}
                        </div>
                      </button>

                      <div className="flex items-center gap-3 shrink-0">
                        <div className="text-right font-mono tabular-nums">
                          <div className="text-sm font-bold text-slate-900">
                            ฿{(Number(product.price) || 0).toLocaleString('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                          </div>
                          {inCart && (
                            <div className="text-[11px] font-bold text-[#1D4ED8]">
                              ในบิล {inCart.quantity}
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => addProductToCart(product, 1)}
                          className="h-10 px-3 rounded-xl border border-blue-200 bg-blue-50 hover:bg-[#1D4ED8] text-[#1D4ED8] hover:text-white text-xs font-bold inline-flex items-center gap-1 transition-colors cursor-pointer"
                        >
                          <Plus className="w-4 h-4" />
                          <span>เพิ่ม</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* RIGHT: Active Bill Checkout, Payment Method & Slip Photo */}
          <div
            ref={cartSectionRef}
            className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 overflow-hidden"
          >
            {/* Cart Header */}
            <div
              className={`px-4 py-3.5 border-b flex items-center justify-between gap-2 ${
                editingBill
                  ? 'border-amber-200 bg-amber-50/80'
                  : 'border-slate-200 bg-slate-50/70'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                {editingBill ? (
                  <Pencil className="w-4 h-4 text-amber-700 shrink-0" />
                ) : (
                  <Receipt className="w-4 h-4 text-[#1D4ED8] shrink-0" />
                )}
                <h2 className="text-sm font-bold text-slate-900 truncate">
                  {editingBill ? (
                    <>
                      แก้ไขบิล <span className="font-mono">{editingBill.billNumber}</span> ({cartItems.length} รายการ ·{' '}
                      <span className="font-mono tabular-nums">{cartTotalQty}</span> หน่วย)
                    </>
                  ) : (
                    <>
                      บิลขายหน้าโกดัง ({cartItems.length} รายการ ·{' '}
                      <span className="font-mono tabular-nums">{cartTotalQty}</span> หน่วย)
                    </>
                  )}
                </h2>
              </div>
              {editingBill ? (
                <button
                  type="button"
                  onClick={() => handleCancelEditBill(true)}
                  className="text-xs font-semibold text-amber-800 hover:text-amber-950 cursor-pointer whitespace-nowrap"
                >
                  ยกเลิกแก้ไข
                </button>
              ) : (
                cartItems.length > 0 && (
                  <button
                    type="button"
                    onClick={clearDraftForm}
                    className="text-xs font-semibold text-rose-600 hover:text-rose-700 cursor-pointer whitespace-nowrap"
                  >
                    ล้างบิล
                  </button>
                )
              )}
            </div>

            {/* Cart Items List */}
            <div className="p-4 space-y-4">
              {cartItems.length === 0 ? (
                <div className="py-8 px-4 rounded-xl border border-dashed border-slate-200 text-center space-y-1.5">
                  <ShoppingCart className="w-7 h-7 text-slate-300 mx-auto" />
                  <div className="text-xs font-bold text-slate-700">ยังไม่ได้เลือกสินค้า</div>
                  <p className="text-[11px] text-slate-500">
                    แตะเลือกสินค้าจากรายการด้านซ้าย หรือกดปุ่ม &ldquo;สแกนบาร์โค้ด&rdquo;
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                  {cartItems.map((item) => (
                    <div key={item.id} className="p-3 space-y-2 bg-white">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs sm:text-sm font-bold text-slate-900 leading-snug">
                            {item.productName}
                          </div>
                          {item.sku && (
                            <div className="text-[11px] font-mono text-slate-400">{item.sku}</div>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleUpdateCartQty(item.id, 0)}
                          className="w-7 h-7 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 flex items-center justify-center shrink-0 cursor-pointer"
                          aria-label="ลบรายการ"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        {/* Qty Controls */}
                        <div className="inline-flex items-center border border-slate-200 rounded-lg overflow-hidden bg-slate-50">
                          <button
                            type="button"
                            onClick={() => handleUpdateCartQty(item.id, item.quantity - 1)}
                            className="w-8 h-8 hover:bg-slate-200/70 text-slate-700 flex items-center justify-center cursor-pointer"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <input
                            type="number"
                            min={1}
                            value={item.quantity}
                            onChange={(e) =>
                              handleUpdateCartQty(item.id, Math.max(1, Number(e.target.value) || 1))
                            }
                            className="w-12 h-8 text-center text-xs font-mono font-bold text-slate-900 bg-white border-x border-slate-200 focus:outline-none tabular-nums"
                          />
                          <button
                            type="button"
                            onClick={() => handleUpdateCartQty(item.id, item.quantity + 1)}
                            className="w-8 h-8 hover:bg-slate-200/70 text-slate-700 flex items-center justify-center cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        {/* Unit Price Editable */}
                        <div className="flex items-center gap-1 text-xs text-slate-500">
                          <span>×</span>
                          <div className="relative">
                            <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[11px] text-slate-400">
                              ฿
                            </span>
                            <input
                              type="number"
                              min={0}
                              step="any"
                              value={item.unitPrice}
                              onChange={(e) =>
                                handleUpdateCartPrice(item.id, Number(e.target.value))
                              }
                              className="w-20 h-8 pl-5 pr-2 rounded-lg border border-slate-200 text-right text-xs font-mono font-semibold text-slate-900 focus:outline-none focus:border-[#1D4ED8] tabular-nums"
                            />
                          </div>
                        </div>

                        {/* Line Subtotal */}
                        <div className="text-right font-mono font-bold text-sm text-slate-900 tabular-nums min-w-[78px]">
                          ฿{item.subtotal.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Customer & Discount */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    ชื่อลูกค้า (ไม่บังคับ)
                  </label>
                  <input
                    type="text"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="ลูกค้าหน้าโกดัง"
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 text-xs sm:text-sm text-slate-900 focus:outline-none focus:border-[#1D4ED8]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    เบอร์โทร / ส่วนลด (บาท)
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      type="tel"
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                      placeholder="เบอร์โทร"
                      className="w-full h-10 px-2.5 rounded-xl border border-slate-200 text-xs text-slate-900 focus:outline-none focus:border-[#1D4ED8]"
                    />
                    <input
                      type="number"
                      min={0}
                      step="any"
                      value={discountInput}
                      onChange={(e) => setDiscountInput(e.target.value)}
                      placeholder="ส่วนลด ฿"
                      className="w-full h-10 px-2.5 rounded-xl border border-slate-200 text-xs font-mono text-right text-slate-900 focus:outline-none focus:border-[#1D4ED8] tabular-nums"
                    />
                  </div>
                </div>
              </div>

              {/* Payment Method Selector + Add Custom Option */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <CreditCard className="w-3.5 h-3.5 text-slate-500" />
                    <span>วิธีชำระเงินลูกค้า</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setIsAddingPaymentMethod((v) => !v)}
                    className="text-[11px] font-bold text-[#1D4ED8] hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>เพิ่มตัวเลือกชำระเงิน</span>
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  {selectablePaymentMethods.map((method) => {
                    const isSelected = paymentMethod === method;
                    const isCustom = customPaymentMethods.includes(method);
                    return (
                      <div key={method} className="relative flex items-center">
                        <button
                          type="button"
                          onClick={() => setPaymentMethod(method)}
                          className={`w-full h-10 px-3 rounded-xl border text-xs font-bold text-left flex items-center justify-between gap-1 transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-blue-50 border-[#1D4ED8] text-[#1D4ED8]'
                              : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <span className="truncate">{method}</span>
                          {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
                        </button>
                        {isCustom && (
                          <button
                            type="button"
                            onClick={() => handleRemoveCustomPaymentMethod(method)}
                            className="w-6 h-6 rounded-md text-slate-400 hover:text-rose-600 absolute -top-1.5 -right-1.5 bg-white border border-slate-200 flex items-center justify-center cursor-pointer"
                            title={`ลบตัวเลือก "${method}"`}
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>

                {isAddingPaymentMethod && (
                  <div className="flex items-center gap-1.5 pt-1">
                    <input
                      type="text"
                      value={newPaymentMethodText}
                      onChange={(e) => setNewPaymentMethodText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddCustomPaymentMethod();
                        }
                      }}
                      placeholder="เช่น เครดิต 7 วัน, โอนกสิกร, เช็ค..."
                      className="flex-1 h-9 px-3 rounded-lg border border-blue-300 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                    />
                    <button
                      type="button"
                      onClick={handleAddCustomPaymentMethod}
                      className="h-9 px-3 rounded-lg bg-[#1D4ED8] hover:bg-blue-700 text-white text-xs font-bold cursor-pointer whitespace-nowrap"
                    >
                      บันทึกตัวเลือก
                    </button>
                  </div>
                )}

                <button
                  id="btn-warehouse-show-qr-pos"
                  type="button"
                  onClick={() => setIsQrPaymentModalOpen(true)}
                  className={`w-full h-10 px-3 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                    paymentMethod.includes('โอน')
                      ? 'bg-emerald-600 hover:bg-emerald-700 border-emerald-600 text-white shadow-xs'
                      : 'bg-emerald-50 hover:bg-emerald-100 border-emerald-200 text-emerald-800'
                  }`}
                >
                  <QrCode className="w-4 h-4 shrink-0" />
                  <span>แสดง QR Code ให้ลูกค้าสแกนโอนเงิน</span>
                </button>
              </div>

              {/* Payment Slip Camera Capture & Instant Upload (Hidden for Cash; Mandatory for Bank Transfer) */}
              {!isCashSelected && (
                <div
                  className={`p-3 rounded-xl border space-y-2.5 transition-colors ${
                    isTransferSlipMissing
                      ? 'border-rose-300 bg-rose-50/40'
                      : slipRemoteUrl
                      ? 'border-emerald-200 bg-emerald-50/40'
                      : 'border-slate-200 bg-slate-50/60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                      <ImageIcon className="w-3.5 h-3.5 text-slate-500" />
                      <span>แนบรูปสลิปการชำระเงิน</span>
                      {isTransferSlipRequired && (
                        <span className="text-[11px] font-bold text-rose-600">* บังคับ</span>
                      )}
                    </div>
                    {isUploadingSlip && (
                      <span className="text-[11px] font-semibold text-[#1D4ED8] inline-flex items-center gap-1">
                        <Loader2 className="w-3 h-3 animate-spin" />
                        กำลังอัปโหลด...
                      </span>
                    )}
                    {!isUploadingSlip && slipRemoteUrl && (
                      <span className="text-[11px] font-bold text-emerald-700 inline-flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        อัปโหลดแล้ว
                      </span>
                    )}
                  </div>

                  <input
                    ref={cameraInputRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    onChange={(e) => void handleDraftSlipFileSelected(e.target.files?.[0])}
                  />
                  <input
                    ref={galleryInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => void handleDraftSlipFileSelected(e.target.files?.[0])}
                  />

                  {slipPreviewUrl ? (
                    <div className="flex items-center gap-3">
                      <img
                        src={slipPreviewUrl}
                        alt="ตัวอย่างสลิป"
                        className="w-16 h-16 rounded-lg object-cover border border-slate-200 bg-white shrink-0"
                      />
                      <div className="flex-1 min-w-0 space-y-1.5">
                        <div className="text-xs font-semibold text-slate-800 truncate">
                          {isUploadingSlip
                            ? 'กำลังบันทึกรูปสลิปขึ้น Google Drive...'
                            : slipRemoteUrl
                            ? 'พร้อมแนบเข้าบิลขายทันที'
                            : 'มีข้อผิดพลาดในการอัปโหลด'}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isUploadingSlip}
                            onClick={() => cameraInputRef.current?.click()}
                            className="h-8 px-2.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Camera className="w-3.5 h-3.5" />
                            <span>ถ่ายใหม่</span>
                          </button>
                          <button
                            type="button"
                            disabled={isUploadingSlip}
                            onClick={() => {
                              setSlipPreviewUrl('');
                              setSlipRemoteUrl('');
                              setSlipUploadError('');
                            }}
                            className="h-8 px-2.5 rounded-lg bg-white border border-rose-200 hover:bg-rose-50 text-xs font-semibold text-rose-600 cursor-pointer"
                          >
                            ลบรูป
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={isUploadingSlip}
                        onClick={() => cameraInputRef.current?.click()}
                        className="h-10 px-3 rounded-xl bg-white border border-slate-200 hover:border-[#1D4ED8] hover:text-[#1D4ED8] text-slate-700 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <Camera className="w-4 h-4" />
                        <span>ถ่ายรูปสลิป</span>
                      </button>
                      <button
                        type="button"
                        disabled={isUploadingSlip}
                        onClick={() => galleryInputRef.current?.click()}
                        className="h-10 px-3 rounded-xl bg-white border border-slate-200 hover:border-[#1D4ED8] hover:text-[#1D4ED8] text-slate-700 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <Upload className="w-4 h-4" />
                        <span>เลือกรูปสลิป</span>
                      </button>
                    </div>
                  )}

                  {slipUploadError ? (
                    <p className="text-[11px] font-semibold text-rose-600">{slipUploadError}</p>
                  ) : isTransferSlipMissing ? (
                    <p className="text-[11px] font-semibold text-rose-600">
                      กรุณาถ่ายรูปหรือเลือกรูปสลิปการโอนเงินทุกครั้งก่อนบันทึกบิล
                    </p>
                  ) : null}
                </div>
              )}

              {/* Note */}
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  หมายเหตุเพิ่มเติม
                </label>
                <input
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="ระบุรายละเอียดเพิ่มเติม (ถ้ามี)"
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 text-xs sm:text-sm text-slate-900 focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>

              {/* Totals & Save CTA */}
              <div className="pt-3 border-t border-slate-200 space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-600">
                  <span>ยอดรวมสินค้า</span>
                  <span className="font-mono tabular-nums font-semibold">
                    ฿{cartSubtotal.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
                {cartDiscount > 0 && (
                  <div className="flex items-center justify-between text-xs text-rose-600">
                    <span>ส่วนลด</span>
                    <span className="font-mono tabular-nums font-semibold">
                      -฿{cartDiscount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </span>
                  </div>
                )}
                <div className="flex items-baseline justify-between pt-1">
                  <span className="text-sm font-bold text-slate-900">ยอดสุทธิที่ต้องชำระ</span>
                  <span className="text-2xl font-extrabold font-mono tabular-nums text-[#1D4ED8]">
                    ฿{cartNetTotal.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>

                {cartItems.length > 0 && isTransferSlipMissing && (
                  <p className="text-[11px] font-semibold text-rose-600 text-center pt-1">
                    ต้องแนบรูปสลิปการโอนเงินก่อนจึงจะบันทึกบิลได้
                  </p>
                )}

                <div className="flex items-center gap-2 mt-2">
                  {editingBill && (
                    <button
                      type="button"
                      disabled={isSavingBill}
                      onClick={() => handleCancelEditBill(true)}
                      className="h-12 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-sm font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      ยกเลิก
                    </button>
                  )}
                  <button
                    id="btn-save-warehouse-bill"
                    type="button"
                    disabled={
                      cartItems.length === 0 ||
                      isSavingBill ||
                      isUploadingSlip ||
                      isTransferSlipMissing
                    }
                    onClick={() => void handleSaveBill()}
                    className={`flex-1 h-12 rounded-xl disabled:bg-slate-200 disabled:text-slate-400 text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                      editingBill
                        ? 'bg-amber-600 hover:bg-amber-700'
                        : 'bg-[#1D4ED8] hover:bg-blue-700'
                    }`}
                  >
                    {isSavingBill ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>{editingBill ? 'กำลังบันทึกการแก้ไข...' : 'กำลังบันทึกบิล...'}</span>
                      </>
                    ) : editingBill ? (
                      <>
                        <CheckCircle2 className="w-4 h-4" />
                        <span>บันทึกการแก้ไขบิล {editingBill.billNumber}</span>
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="w-4 h-4" />
                        <span>บันทึกบิลขาย ({paymentMethod})</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Mobile Sticky Cart Bar */}
          {cartItems.length > 0 && (
            <div className="lg:hidden fixed bottom-[max(0.75rem,env(safe-area-inset-bottom))] left-3 right-3 z-30">
              <button
                type="button"
                onClick={() =>
                  cartSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                }
                className="w-full h-12 px-4 rounded-xl bg-slate-900 text-white shadow-lg flex items-center justify-between gap-2 cursor-pointer"
              >
                <span className="text-xs font-bold flex items-center gap-2">
                  <ShoppingCart className="w-4 h-4 text-blue-300" />
                  <span>
                    ตะกร้า {cartItems.length} รายการ ({cartTotalQty} หน่วย)
                  </span>
                </span>
                <span className="text-sm font-extrabold font-mono tabular-nums text-emerald-300">
                  ฿{cartNetTotal.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} · ชำระเงิน ↓
                </span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* ====================================================================
          TAB 2: DAILY SUMMARY REPORT & BILL HISTORY
         ==================================================================== */}
      {activeSubTab === 'summary' && (
        <div className="space-y-4">
          {/* KPI Bar */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <div className="text-xs font-medium text-slate-500">ยอดขายสุทธิประจำวัน</div>
              <div className="mt-1 text-xl sm:text-2xl font-extrabold font-mono tabular-nums text-[#1D4ED8]">
                ฿{dailyTotals.netAmount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-400 truncate">
                {formatThaiFullDate(selectedDate)}
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <div className="text-xs font-medium text-slate-500">จำนวนบิลขาย</div>
              <div className="mt-1 text-xl sm:text-2xl font-extrabold font-mono tabular-nums text-slate-900">
                {dailyTotals.billCount.toLocaleString()} <span className="text-sm font-semibold text-slate-500">บิล</span>
              </div>
              <div className="mt-0.5 text-[11px] text-slate-400">
                แนบสลิปแล้ว {dailyTotals.slipCount} บิล
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <div className="text-xs font-medium text-slate-500">จำนวนสินค้าที่ขายรวม</div>
              <div className="mt-1 text-xl sm:text-2xl font-extrabold font-mono tabular-nums text-slate-900">
                {dailyTotals.totalQty.toLocaleString()} <span className="text-sm font-semibold text-slate-500">หน่วย</span>
              </div>
              <div className="mt-0.5 text-[11px] text-slate-400">
                {dailyProductSummary.length} รายการสินค้า
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <div className="text-xs font-medium text-slate-500">สรุปตามวิธีชำระเงิน</div>
              {dailyPaymentSummary.length === 0 ? (
                <div className="mt-2 text-xs text-slate-400">ยังไม่มีรายการ</div>
              ) : (
                <div className="mt-1.5 space-y-1 max-h-20 overflow-y-auto">
                  {dailyPaymentSummary.map((row) => (
                    <div
                      key={row.paymentMethod}
                      className="flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="text-slate-600 truncate">{row.paymentMethod}</span>
                      <span className="font-mono font-bold text-slate-900 tabular-nums shrink-0">
                        ฿{row.totalAmount.toLocaleString('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Product Summary Report Card (Printable) */}
          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  สรุปยอดขายแยกตามชื่อสินค้า — {formatThaiFullDate(selectedDate)}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  รวมจำนวนและยอดขายตามจำนวนเงินของสินค้าแต่ละรายการประจำวัน
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer select-none mr-1">
                  <input
                    type="checkbox"
                    checked={includeBillsInPrint}
                    onChange={(e) => setIncludeBillsInPrint(e.target.checked)}
                    className="w-3.5 h-3.5 rounded border-slate-300 text-[#1D4ED8]"
                  />
                  <span>พิมพ์รายละเอียดบิลด้วย</span>
                </label>
                <button
                  type="button"
                  onClick={handleExportDailyCsv}
                  disabled={dailyProductSummary.length === 0}
                  className="h-9 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>ส่งออก CSV</span>
                </button>
                <button
                  id="btn-print-warehouse-daily-summary"
                  type="button"
                  onClick={async () => {
                    if (isPrintingSummary) return;
                    setIsPrintingSummary(true);
                    try {
                      await printWarehouseDailySummaryReport({
                        saleDate: selectedDate,
                        bills: billsForSelectedDate,
                        printedBy: currentUser?.name || '-',
                        includeBillList: includeBillsInPrint,
                      });
                      logAuditEvent({
                        module: 'store',
                        action: 'PRINT',
                        entityType: 'warehouse_daily_summary',
                        entityId: selectedDate,
                        entityLabel: `รายงานขายหน้าโกดัง ${selectedDate}`,
                        summary: `พิมพ์รายงานสรุปขายหน้าโกดังประจำวัน ${selectedDate} (${billsForSelectedDate.length} บิล)`,
                        source: 'WarehouseCounterSalesView',
                      });
                    } catch (err: any) {
                      onShowToast?.(
                        'error',
                        'สั่งพิมพ์ไม่สำเร็จ',
                        err?.message || 'กรุณาลองใหม่อีกครั้ง'
                      );
                    } finally {
                      setIsPrintingSummary(false);
                    }
                  }}
                  disabled={billsForSelectedDate.length === 0 || isPrintingSummary}
                  className="h-9 px-3.5 rounded-xl bg-[#1D4ED8] hover:bg-blue-700 disabled:bg-slate-200 disabled:text-slate-400 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  {isPrintingSummary ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Printer className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {isPrintingSummary
                      ? dailyTotals.slipCount > 0
                        ? `กำลังเตรียมสลิป (${dailyTotals.slipCount} ใบ)...`
                        : 'กำลังเตรียมพิมพ์...'
                      : dailyTotals.slipCount > 0
                      ? `พิมพ์รายงานสรุปประจำวัน (+สลิป ${dailyTotals.slipCount} ใบ)`
                      : 'พิมพ์รายงานสรุปประจำวัน'}
                  </span>
                </button>
              </div>
            </div>

            {dailyProductSummary.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <Store className="w-8 h-8 text-slate-300 mx-auto" />
                <div className="text-sm font-bold text-slate-700">
                  ยังไม่มีรายการขายหน้าโกดังในวันที่ {formatThaiFullDate(selectedDate)}
                </div>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => setActiveSubTab('pos')}
                    className="mt-1 h-9 px-4 rounded-xl bg-[#1D4ED8] hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>เริ่มบันทึกขายบิลแรก</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs sm:text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-bold text-slate-500">
                      <th className="py-2.5 pl-4 pr-2 w-12 text-center">#</th>
                      <th className="py-2.5 px-3">ชื่อสินค้า</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">จำนวน</th>
                      <th className="py-2.5 pl-3 pr-4 text-right whitespace-nowrap">
                        ยอดขาย (บาท)
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {dailyProductSummary.map((row, idx) => (
                      <tr key={row.key} className="hover:bg-slate-50/70">
                        <td className="py-2.5 pl-4 pr-2 text-center font-mono tabular-nums text-slate-400">
                          {idx + 1}
                        </td>
                        <td className="py-2.5 px-3 font-semibold text-slate-900">
                          {row.productName}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-800 whitespace-nowrap">
                          {row.totalQty.toLocaleString()}{' '}
                          <span className="font-sans font-normal text-slate-500">{row.unit}</span>
                        </td>
                        <td className="py-2.5 pl-3 pr-4 text-right font-mono tabular-nums font-bold text-slate-900 whitespace-nowrap">
                          ฿{row.totalAmount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-slate-200 bg-slate-50 font-bold text-slate-900">
                      <td colSpan={2} className="py-3 pl-4 pr-3 text-right">
                        รวมยอดขายประจำวัน
                        {dailyTotals.totalDiscount > 0 && (
                          <span className="text-xs font-normal text-slate-500 ml-2">
                            (หักส่วนลดรวม ฿{dailyTotals.totalDiscount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        {dailyTotals.totalQty.toLocaleString()} หน่วย
                      </td>
                      <td className="py-3 pl-3 pr-4 text-right font-mono tabular-nums text-[#1D4ED8] text-base whitespace-nowrap">
                        ฿{dailyTotals.netAmount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>

          {/* Daily Bill History */}
          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <h2 className="text-sm font-bold text-slate-900">
                รายการบิลขายประจำวัน ({visibleSummaryBills.length} บิล)
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={summaryBillSearch}
                    onChange={(e) => setSummaryBillSearch(e.target.value)}
                    placeholder="ค้นหาเลขบิล / ลูกค้า / สินค้า..."
                    className="h-8 pl-8 pr-3 rounded-lg border border-slate-200 text-xs text-slate-900 focus:outline-none focus:border-[#1D4ED8] w-48"
                  />
                </div>
                <select
                  value={summaryPaymentFilter}
                  onChange={(e) => setSummaryPaymentFilter(e.target.value)}
                  className="h-8 px-2.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 bg-white focus:outline-none focus:border-[#1D4ED8]"
                >
                  <option value="ALL">ทุกวิธีชำระเงิน</option>
                  {Array.from(
                    new Set([
                      ...allPaymentMethods,
                      ...billsForSelectedDate.map((b) => b.paymentMethod).filter(Boolean),
                    ])
                  ).map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {visibleSummaryBills.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                ไม่พบบิลขายตามเงื่อนไขที่เลือก
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {visibleSummaryBills.map((bill) => {
                  const isUploadingThisBill = uploadingSlipBillId === bill.id;
                  return (
                    <div
                      key={bill.id}
                      className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/60"
                    >
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                          <span className="font-mono font-bold text-xs sm:text-sm text-slate-900">
                            {bill.billNumber}
                          </span>
                          <span className="font-mono text-xs text-slate-400 tabular-nums">
                            {formatTimeHHMM(bill.soldAt)}
                          </span>
                          <span className="text-xs font-semibold text-slate-700">
                            {bill.customerName || 'ลูกค้าหน้าโกดัง'}
                          </span>
                          <span className="text-xs font-semibold text-blue-700">
                            · {bill.paymentMethod}
                          </span>
                        </div>
                        <div className="text-xs text-slate-600 leading-relaxed">
                          {(bill.items || [])
                            .map(
                              (it) =>
                                `${it.productName} ×${it.quantity} ${it.unit || 'แพค'} (฿${(it.subtotal || 0).toLocaleString()})`
                            )
                            .join(' · ')}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          ผู้บันทึก: {bill.recordedBy || '-'}
                          {bill.note ? ` · หมายเหตุ: ${bill.note}` : ''}
                        </div>
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0">
                        <div className="text-right font-mono tabular-nums mr-1">
                          <div className="text-sm sm:text-base font-extrabold text-slate-900">
                            ฿{(Number(bill.netAmount) || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </div>
                          {bill.discount > 0 && (
                            <div className="text-[10px] text-rose-600">
                              ส่วนลด -฿{bill.discount.toLocaleString()}
                            </div>
                          )}
                        </div>

                        {bill.slipPhotoUrl ? (
                          <button
                            type="button"
                            onClick={() =>
                              setLightboxSlip({
                                billNumber: bill.billNumber,
                                url: bill.slipPhotoUrl || '',
                                paymentMethod: bill.paymentMethod,
                                netAmount: bill.netAmount,
                              })
                            }
                            className="h-8 px-2.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                          >
                            <ImageIcon className="w-3.5 h-3.5" />
                            <span>ดูสลิป</span>
                          </button>
                        ) : (
                          canEdit &&
                          !isCashPaymentMethod(bill.paymentMethod) && (
                            <button
                              type="button"
                              disabled={isUploadingThisBill}
                              onClick={() => {
                                targetBillForSlipRef.current = bill;
                                existingBillSlipInputRef.current?.click();
                              }}
                              className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap disabled:opacity-50"
                            >
                              {isUploadingThisBill ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1D4ED8]" />
                              ) : (
                                <Camera className="w-3.5 h-3.5" />
                              )}
                              <span>แนบสลิป</span>
                            </button>
                          )
                        )}

                        <button
                          type="button"
                          onClick={() => printWarehouseBillReceipt(bill)}
                          className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                          title="พิมพ์ใบเสร็จ"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">พิมพ์</span>
                        </button>

                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => handleStartEditBill(bill)}
                            className={`h-8 px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap transition-colors ${
                              editingBill?.id === bill.id
                                ? 'border-amber-400 bg-amber-50 text-amber-800'
                                : 'border-slate-200 bg-white hover:bg-amber-50 hover:border-amber-300 text-slate-700 hover:text-amber-800'
                            }`}
                            title="แก้ไขบิล"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            <span>แก้ไข</span>
                          </button>
                        )}

                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => setPendingDeleteBill(bill)}
                            className="w-8 h-8 rounded-lg border border-slate-200 bg-white hover:bg-rose-50 hover:border-rose-200 text-slate-400 hover:text-rose-600 flex items-center justify-center cursor-pointer"
                            title="ลบบิล"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Mobile Camera Barcode Scanner Modal */}
      <WarehouseBarcodeScannerModal
        isOpen={isScannerOpen}
        products={activeProducts}
        customBarcodeMap={customBarcodeMap}
        onBindCustomBarcode={handleBindCustomBarcode}
        onProductScanned={(product) => {
          addProductToCart(product, 1);
          onShowToast?.(
            'success',
            'สแกนเพิ่มสินค้าแล้ว',
            `${product.name} (+1 ${product.unit || 'แพค'})`
          );
        }}
        onClose={() => setIsScannerOpen(false)}
      />

      {/* Slip Photo Lightbox Modal */}
      {lightboxSlip && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setLightboxSlip(null)}
        >
          <div
            className="w-full max-w-md bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-sm font-bold text-slate-900 font-mono truncate">
                  สลิปบิล {lightboxSlip.billNumber}
                </div>
                <div className="text-xs text-slate-500">
                  {lightboxSlip.paymentMethod} ·{' '}
                  <span className="font-mono font-bold text-slate-800">
                    ฿{lightboxSlip.netAmount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {getDriveViewUrl(lightboxSlip.url) && (
                  <a
                    href={getDriveViewUrl(lightboxSlip.url)}
                    target="_blank"
                    rel="noreferrer"
                    className="h-8 px-2.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>เปิดไฟล์เต็ม</span>
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => setLightboxSlip(null)}
                  className="w-8 h-8 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-4 bg-slate-950 flex items-center justify-center min-h-[280px] max-h-[72vh] overflow-auto">
              <img
                src={getDriveImageDisplayUrl(lightboxSlip.url, 1200) || lightboxSlip.url}
                alt={`สลิป ${lightboxSlip.billNumber}`}
                className="max-w-full max-h-[66vh] rounded-lg object-contain"
              />
            </div>
          </div>
        </div>
      )}

      {/* Confirm Delete Bill Modal */}
      {pendingDeleteBill && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white rounded-2xl border border-slate-200 p-5 space-y-4 shadow-xl">
            <div className="space-y-1">
              <h3 className="text-sm font-bold text-slate-900">ยืนยันการลบบิลขายหน้าโกดัง</h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                ต้องการลบบิล <strong className="font-mono">{pendingDeleteBill.billNumber}</strong>{' '}
                ยอดสุทธิ{' '}
                <strong className="font-mono">
                  ฿{pendingDeleteBill.netAmount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </strong>{' '}
                ใช่หรือไม่? การดำเนินการนี้ไม่สามารถย้อนกลับได้
              </p>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={isDeletingBill}
                onClick={() => setPendingDeleteBill(null)}
                className="h-9 px-4 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={isDeletingBill}
                onClick={() => void handleConfirmDeleteBill()}
                className="h-9 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isDeletingBill && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>ยืนยันลบบิล</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Customer Payment QR Code Modal */}
      {isQrPaymentModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
          onClick={() => setIsQrPaymentModalOpen(false)}
        >
          <div
            className="w-full max-w-sm sm:max-w-md bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-2xl flex flex-col max-h-[92vh]"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2 bg-white shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0">
                  <QrCode className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-slate-900 truncate">
                    QR Code สำหรับสแกนโอนเงิน
                  </h3>
                  <p className="text-[11px] text-slate-500 truncate">
                    บัญชี: บจก. โทเทิล ฟู้ดส์ แอนด์ เบฟเวอเรจ
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsQrPaymentModalOpen(false)}
                className="w-8 h-8 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 flex items-center justify-center cursor-pointer shrink-0"
                aria-label="ปิดหน้าต่าง QR Code"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Active Cart Net Amount Banner (if items in cart) */}
            {cartItems.length > 0 && (
              <div className="px-4 py-2.5 bg-emerald-50/90 border-b border-emerald-200/80 flex items-center justify-between gap-3 shrink-0">
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold text-emerald-800">
                    ยอดที่ต้องโอนชำระ ({cartTotalQty.toLocaleString('th-TH')} หน่วย)
                  </div>
                  {canEdit && activeSubTab === 'pos' && paymentMethod !== 'โอนเงินเข้าบัญชี' && (
                    <button
                      type="button"
                      onClick={() => setPaymentMethod('โอนเงินเข้าบัญชี')}
                      className="text-[11px] font-bold text-emerald-700 hover:text-emerald-900 underline cursor-pointer mt-0.5"
                    >
                      สลับวิธีชำระเป็น &quot;โอนเงินเข้าบัญชี&quot;
                    </button>
                  )}
                </div>
                <div className="text-xl sm:text-2xl font-extrabold font-mono tabular-nums text-emerald-700 shrink-0">
                  ฿
                  {cartNetTotal.toLocaleString('th-TH', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </div>
              </div>
            )}

            {/* QR Code Image Body */}
            <div className="p-3 sm:p-4 bg-slate-50 flex items-center justify-center overflow-auto flex-1">
              <img
                src={WAREHOUSE_PAYMENT_QR_IMAGE_URL}
                alt="Thai QR Payment บจก. โทเทิล ฟู้ดส์ แอนด์ เบฟเวอเรจ"
                className="w-full max-w-[360px] max-h-[64vh] object-contain rounded-xl shadow-sm bg-white"
              />
            </div>

            {/* Modal Footer */}
            <div className="px-4 py-3 border-t border-slate-200 bg-white flex items-center justify-between gap-2 shrink-0">
              <a
                href={WAREHOUSE_PAYMENT_QR_IMAGE_URL}
                download="QR_รับโอนเงิน_โทเทิลฟู้ดส์.jpg"
                className="h-9 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>บันทึกรูป QR</span>
              </a>
              <button
                type="button"
                onClick={() => setIsQrPaymentModalOpen(false)}
                className="h-9 px-5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                ปิดหน้าต่าง
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
