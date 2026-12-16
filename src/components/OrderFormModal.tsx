import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Order, OrderItem, Product, StaffUser, Customer, FreebieItem, TaxInvoiceDetails, Route, SalesDivision, MultiDropPaymentMode } from '../types';
import { toTelHref } from '../utils/phoneUtils';
import { compareProductDisplayOrder } from '../utils/productSortUtils';
import {
  getOffsetThailandDateIso,
  getTodayThailandDateIso,
  parseDateRobust,
} from '../utils/dateUtils';
import {
  getActiveStaffRegistry,
  getDataScope,
  getRoleShortDisplayName,
  getScopedTeamMembers,
  getUserSalesDivisionsLabel,
  isDualSalesDivisionUser,
  userHasSalesDivision,
} from '../services/permissions';
import {
  doesRouteBelongToUser,
  formatNowUtcPlus7Iso,
  isCustomerBelongingToUser,
} from '../utils/callPlanUtils';
import {
  extractThaiDistrictFromText,
  extractThaiPostalCodeFromText,
  isSalesMotocycleOrderNumber,
} from '../utils/onlineOrderCsv';
import {
  X,
  Plus,
  Minus,
  Trash2,
  MapPin,
  Phone,
  Users,
  Calendar,
  Package,
  Banknote,
  Send,
  Loader2,
  CheckCircle2,
  Search,
  Clock,
  CalendarDays,
  RefreshCw,
  Check,
  Lock,
  Gift,
  Receipt,
  Truck,
  History,
  RotateCcw,
} from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import {
  MultiDropStopDraft,
  MultiDropStopsEditor,
  buildOrderDeliveryStopsFromDrafts,
  hydrateMultiDropDraftsFromOrder,
  validateMultiDropDrafts,
} from './MultiDropStopsEditor';

interface OrderFormModalProps {
  isOpen: boolean;
  currentUser: StaffUser;
  products: Product[];
  customers?: Customer[];
  routes?: Route[];
  staffList?: StaffUser[];
  existingOrders?: Order[];
  initialCustomer?: Customer | null;
  editingOrder?: Order | null;
  onClose: () => void;
  onSubmitOrder: (orderData: Omit<Order, 'id' | 'orderNumber' | 'syncedToSheets'>) => Promise<void>;
  onUpdateOrder?: ((order: Order) => Promise<void>) | ((orderId: string, orderData: Partial<Order>) => Promise<void>);
  onRefreshProducts?: () => Promise<void>;
  onRefreshCustomers?: () => Promise<void>;
  sheetsConnected?: boolean;
}

interface PrePullOrderSnapshot {
  selectedItems: OrderItem[];
  freebieItems: FreebieItem[];
  customProductRowIds: string[];
  customFreebieRowIds: string[];
  priceDrafts: Record<string, string>;
  requestedDeliveryDate: string;
  deliveryTimeSlot: 'anytime' | 'morning' | 'afternoon' | 'custom';
  customDeliveryTime: string;
  deliveryMode: 'single' | 'multi_drop';
  paymentCollectionMode: MultiDropPaymentMode;
  lumpSumStopNumber: number;
  multiDropStops: MultiDropStopDraft[];
  note: string;
  billNumber: string;
  paymentMethod: 'transfer' | 'cash';
  discount: number;
  address: string;
  deliveryCity: string;
  deliveryPostalCode: string;
  latitude: number | undefined;
  longitude: number | undefined;
  mapsUrl: string;
  requireTaxInvoice: boolean;
  taxCompanyName: string;
  taxId: string;
  taxBranchType: 'headquarters' | 'branch';
  taxBranchNumber: string;
  taxAddress: string;
  taxPhone: string;
  taxEmail: string;
  taxNote: string;
  orderSalesChannel: SalesDivision;
  customerName: string;
  customerPhone: string;
}

function normalizeCustomerNameKey(name?: string): string {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function normalizePhoneDigitsKey(phone?: string): string {
  const digits = String(phone || '').replace(/[^0-9]/g, '');
  if (digits.startsWith('66') && digits.length >= 11) {
    return `0${digits.slice(2)}`;
  }
  return digits;
}

function formatShortThaiOrderDate(rawDate?: string): string {
  if (!rawDate) return '';
  try {
    const parsed = parseDateRobust(rawDate);
    if (isNaN(parsed.getTime())) return '';
    return parsed.toLocaleDateString('th-TH', {
      day: 'numeric',
      month: 'short',
      year: '2-digit',
    });
  } catch {
    return '';
  }
}

function stripPaymentNotePrefix(rawNote?: string): string {
  return String(rawNote || '')
    .trim()
    .replace(/^(?:โอนเงินเข้าบัญชี|โอนเงินแล้ว|เก็บเงินสดหน้างาน|เงินสด)(?:\s*[·\-:|]\s*|\s+|$)/, '')
    .trim();
}

function buildNoteWithPaymentLabel(rawNote: string, paymentMethod: 'transfer' | 'cash'): string {
  const paymentLabel = paymentMethod === 'cash' ? 'เงินสด' : 'โอนเงินเข้าบัญชี';
  const cleanedUserNote = stripPaymentNotePrefix(rawNote);
  return cleanedUserNote ? `${paymentLabel} · ${cleanedUserNote}` : paymentLabel;
}

export const OrderFormModal: React.FC<OrderFormModalProps> = ({
  isOpen,
  currentUser,
  products,
  customers = [],
  routes = [],
  staffList = [],
  existingOrders = [],
  initialCustomer,
  editingOrder,
  onClose,
  onSubmitOrder,
  onUpdateOrder,
  onRefreshProducts,
  onRefreshCustomers,
  sheetsConnected = true,
}) => {
  // 1. Salesperson: Auto loaded from login
  const [salespersonName, setSalespersonName] = useState(currentUser.name);
  const [isRefreshingCatalog, setIsRefreshingCatalog] = useState(false);
  const isDualSalesUser = isDualSalesDivisionUser(currentUser);
  const [orderSalesChannel, setOrderSalesChannel] = useState<SalesDivision>(() => {
    if (editingOrder) {
      return isSalesMotocycleOrderNumber(editingOrder.orderNumber) ||
        String(editingOrder.id || '').startsWith('online-')
        ? 'motorcycle'
        : 'preorder';
    }
    // Dual-division user defaults to Pre-Order (user-confirmed)
    if (isDualSalesUser) return 'preorder';
    if (userHasSalesDivision(currentUser, 'motorcycle')) return 'motorcycle';
    return 'preorder';
  });

  useEffect(() => {
    if (editingOrder) {
      setOrderSalesChannel(
        isSalesMotocycleOrderNumber(editingOrder.orderNumber) ||
          String(editingOrder.id || '').startsWith('online-')
          ? 'motorcycle'
          : 'preorder'
      );
    }
  }, [editingOrder]);

  const isSalesMotocycleOrder = editingOrder
    ? isSalesMotocycleOrderNumber(editingOrder.orderNumber) ||
      String(editingOrder.id || '').startsWith('online-')
    : isDualSalesUser
      ? orderSalesChannel === 'motorcycle'
      : userHasSalesDivision(currentUser, 'motorcycle');
  const isSalesPreorderOrder =
    !isSalesMotocycleOrder && userHasSalesDivision(currentUser, 'preorder');
  const isPiggybackDeliveryOrder = isSalesMotocycleOrder || isSalesPreorderOrder;

  // 2. Order Date & Time: Auto-filled with current Thailand (UTC+7) date/time
  const getNowFormatted = (dateInput: Date = new Date()) => {
    const bkk = new Date(dateInput.getTime() + 7 * 60 * 60 * 1000);
    const yyyy = bkk.getUTCFullYear();
    const mm = String(bkk.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(bkk.getUTCDate()).padStart(2, '0');
    const hh = String(bkk.getUTCHours()).padStart(2, '0');
    const min = String(bkk.getUTCMinutes()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}T${hh}:${min}`;
  };
  const [orderDateTime, setOrderDateTime] = useState(() => getNowFormatted());

  // 3. Customer Info (scoped: salesperson sees own customers only; team supervisor sees their team; company-wide sees all)
  const effectiveStaffList = useMemo(
    () => (staffList && staffList.length > 0 ? staffList : getActiveStaffRegistry()),
    [staffList]
  );
  const salesScope = getDataScope(currentUser, 'sales');
  const isTeamScope = salesScope === 'team';
  const salesDivisionLabel = getUserSalesDivisionsLabel(currentUser);

  const scopedTeamMembers = useMemo(() => {
    if (!isTeamScope) return [];
    return getScopedTeamMembers(currentUser, effectiveStaffList, 'sales');
  }, [isTeamScope, currentUser, effectiveStaffList]);

  const scopedRoutes = useMemo(() => {
    if (salesScope === 'all') return routes;
    if (isTeamScope) {
      return routes.filter((r) =>
        scopedTeamMembers.some((member) => doesRouteBelongToUser(r, member))
      );
    }
    return routes.filter((r) => doesRouteBelongToUser(r, currentUser));
  }, [salesScope, isTeamScope, scopedTeamMembers, routes, currentUser]);

  const scopedCustomers = useMemo(() => {
    if (!customers || customers.length === 0) return [];
    if (salesScope === 'all') return customers;
    if (isTeamScope) {
      return customers.filter((c) =>
        scopedTeamMembers.some((member) =>
          isCustomerBelongingToUser(c, member, scopedRoutes, routes)
        )
      );
    }
    return customers.filter((c) =>
      isCustomerBelongingToUser(c, currentUser, scopedRoutes, routes)
    );
  }, [customers, salesScope, isTeamScope, scopedTeamMembers, scopedRoutes, routes, currentUser]);

  const customerScopeLabel =
    salesScope === 'all'
      ? 'ลูกค้าทั้งหมด'
      : isTeamScope
        ? `ลูกค้าทีม ${salesDivisionLabel}`
        : 'ลูกค้าของคุณ';

  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [isRefreshingCustomers, setIsRefreshingCustomers] = useState(false);
  const [showNameSuggestions, setShowNameSuggestions] = useState(false);
  const [lastSelectedCustomer, setLastSelectedCustomer] = useState<Customer | null>(null);
  const customerInputContainerRef = useRef<HTMLDivElement>(null);

  // Click outside to close customer name suggestions
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        customerInputContainerRef.current &&
        !customerInputContainerRef.current.contains(event.target as Node)
      ) {
        setShowNameSuggestions(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, []);

  // Real-time matching customers (strictly within user's authorized scope) as user types in customerName
  const matchingCustomers = useMemo(() => {
    if (!scopedCustomers || scopedCustomers.length === 0) return [];
    const q = customerName.trim().toLowerCase();
    if (!q) return [];
    const cleanQ = q.replace(/[^0-9]/g, '');
    return scopedCustomers
      .filter((c) => {
        const nameMatch = c?.name ? String(c.name).toLowerCase().includes(q) : false;
        const addrMatch = c.address ? String(c.address).toLowerCase().includes(q) : false;
        const phoneMatch = c.phone ? String(c.phone).toLowerCase().includes(q) : false;
        const cleanPhone = c.phone ? String(c.phone).replace(/[^0-9]/g, '') : '';
        const numMatch = cleanQ.length >= 2 && cleanPhone.includes(cleanQ);
        return nameMatch || addrMatch || phoneMatch || numMatch;
      })
      .slice(0, 8); // Top 8 matching customers
  }, [scopedCustomers, customerName]);

  const handleSelectCustomer = (c: Customer) => {
    setCustomerName(c.name ? String(c.name) : '');
    setCustomerPhone(c.phone !== undefined && c.phone !== null ? String(c.phone) : '');
    if (c.address) {
      const addrStr = String(c.address);
      setAddress(addrStr);
      const extractedZip = extractThaiPostalCodeFromText(addrStr);
      if (extractedZip) setDeliveryPostalCode(extractedZip);
      const extractedCity = extractThaiDistrictFromText(addrStr);
      if (extractedCity) setDeliveryCity(extractedCity);
    }
    if (typeof c.latitude === 'number' && typeof c.longitude === 'number') {
      setLatitude(c.latitude);
      setLongitude(c.longitude);
    }
    if (c.mapsUrl) {
      setMapsUrl(String(c.mapsUrl));
      try {
        const urlObj = new URL(c.mapsUrl);
        const qParam = urlObj.searchParams.get('q');
        if (qParam && qParam.includes(',')) {
          const [lat, lng] = qParam.split(',');
          const pLat = parseFloat(lat);
          const pLng = parseFloat(lng);
          if (!isNaN(pLat) && !isNaN(pLng)) {
            setLatitude(pLat);
            setLongitude(pLng);
          }
        }
      } catch {
        // ignore
      }
    }
    setLastSelectedCustomer(c);
    setShowNameSuggestions(false);
    if (!taxCompanyName || taxCompanyName === customerName) {
      setTaxCompanyName(c.name ? String(c.name) : '');
    }
    if (!taxAddress || taxAddress === address) {
      setTaxAddress(c.address ? String(c.address) : '');
    }
    if (!taxPhone || taxPhone === customerPhone) {
      setTaxPhone(c.phone ? String(c.phone) : '');
    }
  };

  useEffect(() => {
    if (initialCustomer && isOpen) {
      handleSelectCustomer(initialCustomer);
    }
  }, [initialCustomer, isOpen]);

  const handleRefreshCustomerList = async () => {
    if (!onRefreshCustomers) return;
    setIsRefreshingCustomers(true);
    try {
      await onRefreshCustomers();
    } finally {
      setIsRefreshingCustomers(false);
    }
  };

  // 4. Products & Items
  const [selectedItems, setSelectedItems] = useState<OrderItem[]>([]);
  const [freebieItems, setFreebieItems] = useState<FreebieItem[]>([]);
  const [customProductRowIds, setCustomProductRowIds] = useState<string[]>([]);
  const [customFreebieRowIds, setCustomFreebieRowIds] = useState<string[]>([]);
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});

  // 5. Requested Delivery Date (วันที่ต้องการสินค้า)
  const getTomorrowDate = () => getOffsetThailandDateIso(1);
  const [requestedDeliveryDate, setRequestedDeliveryDate] = useState(() => getTomorrowDate());
  const [deliveryTimeSlot, setDeliveryTimeSlot] = useState<'anytime' | 'morning' | 'afternoon' | 'custom'>('anytime');
  const [customDeliveryTime, setCustomDeliveryTime] = useState('');

  const getFormattedDeliveryDate = () => {
    if (!requestedDeliveryDate) return 'ตามรอบปกติ';
    let slotText = '';
    if (deliveryTimeSlot === 'morning') slotText = ' (ช่วงเช้า 08:30 - 12:00)';
    else if (deliveryTimeSlot === 'afternoon') slotText = ' (ช่วงบ่าย 13:00 - 17:00)';
    else if (deliveryTimeSlot === 'custom' && customDeliveryTime) slotText = ` (เวลา ${customDeliveryTime} น.)`;
    return `${requestedDeliveryDate}${slotText}`;
  };

  // 5b. Multi-Drop Delivery Configuration (ส่งมากกว่า 1 จุด)
  const [deliveryMode, setDeliveryMode] = useState<'single' | 'multi_drop'>('single');
  const [paymentCollectionMode, setPaymentCollectionMode] = useState<MultiDropPaymentMode>('split');
  const [lumpSumStopNumber, setLumpSumStopNumber] = useState<number>(1);
  const [multiDropStops, setMultiDropStops] = useState<MultiDropStopDraft[]>([]);

  // 6. Notes, Bill Number & Payment
  const [note, setNote] = useState('');
  const [billNumber, setBillNumber] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'transfer' | 'cash'>('transfer');

  // Discount
  const [discount, setDiscount] = useState<number>(0);

  // 7. ติ๊กเลือกออกใบกำกับภาษี (Tax Invoice)
  const [requireTaxInvoice, setRequireTaxInvoice] = useState<boolean>(false);
  const [taxCompanyName, setTaxCompanyName] = useState<string>('');
  const [taxId, setTaxId] = useState<string>('');
  const [taxBranchType, setTaxBranchType] = useState<'headquarters' | 'branch'>('headquarters');
  const [taxBranchNumber, setTaxBranchNumber] = useState<string>('');
  const [taxAddress, setTaxAddress] = useState<string>('');
  const [taxPhone, setTaxPhone] = useState<string>('');
  const [taxEmail, setTaxEmail] = useState<string>('');
  const [taxNote, setTaxNote] = useState<string>('');

  // Customer Location (Auto filled from selected customer)
  const [address, setAddress] = useState('');
  const [deliveryCity, setDeliveryCity] = useState('');
  const [deliveryPostalCode, setDeliveryPostalCode] = useState('');
  const [latitude, setLatitude] = useState<number | undefined>(undefined);
  const [longitude, setLongitude] = useState<number | undefined>(undefined);
  const [mapsUrl, setMapsUrl] = useState('');

  // Submission state
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Pull latest order state (new-order mode only)
  const [pulledFromOrder, setPulledFromOrder] = useState<{ id: string; orderNumber: string } | null>(null);
  const [prePullSnapshot, setPrePullSnapshot] = useState<PrePullOrderSnapshot | null>(null);

  useEffect(() => {
    setSalespersonName(currentUser.name);
  }, [currentUser]);

  // Pre-fill form when editing an existing order or reset when opening fresh
  useEffect(() => {
    if (!isOpen) return;

    if (editingOrder) {
      setSalespersonName(editingOrder.salespersonName || currentUser.name);
      if (editingOrder.createdAt) {
        try {
          const d = parseDateRobust(editingOrder.createdAt);
          setOrderDateTime(getNowFormatted(d));
        } catch {
          // ignore
        }
      }
      setCustomerName(editingOrder.customerName ? String(editingOrder.customerName) : '');
      setCustomerPhone(editingOrder.customerPhone !== undefined && editingOrder.customerPhone !== null ? String(editingOrder.customerPhone) : '');
      const hydratedItems: OrderItem[] = (editingOrder.items || []).map((it, idx) => ({
        ...it,
        id: it.id || `edit-item-${idx}-${Date.now()}`,
      }));
      const hydratedFreebies: FreebieItem[] = (editingOrder.freebies || []).map((fb, idx) => ({
        ...fb,
        id: fb.id || `edit-fb-${idx}-${Date.now()}`,
      }));
      setSelectedItems(hydratedItems);
      setFreebieItems(hydratedFreebies);
      setCustomProductRowIds(
        hydratedItems
          .filter(
            (it) =>
              it.name &&
              !products.some((p) => (it.productId && p.id === it.productId) || p.name === it.name)
          )
          .map((it) => it.id)
      );
      setCustomFreebieRowIds(
        hydratedFreebies
          .filter(
            (fb) =>
              fb.name &&
              !products.some((p) => (fb.productId && p.id === fb.productId) || p.name === fb.name)
          )
          .map((fb) => fb.id)
      );
      setPriceDrafts({});

      if (editingOrder.requestedDeliveryDate) {
        const match = editingOrder.requestedDeliveryDate.match(/^\d{4}-\d{2}-\d{2}/);
        if (match) {
          setRequestedDeliveryDate(match[0]);
        }
        if (editingOrder.requestedDeliveryDate.includes('ช่วงเช้า')) {
          setDeliveryTimeSlot('morning');
        } else if (editingOrder.requestedDeliveryDate.includes('ช่วงบ่าย')) {
          setDeliveryTimeSlot('afternoon');
        } else if (editingOrder.requestedDeliveryDate.includes('เวลา')) {
          setDeliveryTimeSlot('custom');
          const timeMatch = editingOrder.requestedDeliveryDate.match(/เวลา\s*([\d:]+)/);
          if (timeMatch) setCustomDeliveryTime(timeMatch[1]);
        } else {
          setDeliveryTimeSlot('anytime');
        }
      }

      setNote(stripPaymentNotePrefix(editingOrder.note || ''));
      setBillNumber(editingOrder.billNumber || '');
      setPaymentMethod(editingOrder.paymentMethod === 'cash' ? 'cash' : 'transfer');
      setDiscount(editingOrder.discount || 0);
      const editAddr = editingOrder.location?.address || '';
      setAddress(editAddr);
      setDeliveryPostalCode(extractThaiPostalCodeFromText(editAddr));
      setDeliveryCity(extractThaiDistrictFromText(editAddr));
      setLatitude(editingOrder.location?.latitude);
      setLongitude(editingOrder.location?.longitude);
      setMapsUrl(editingOrder.location?.mapsUrl || '');

      // Multi-Drop prefill
      if (
        editingOrder.deliveryMode === 'multi_drop' &&
        Array.isArray(editingOrder.deliveryStops) &&
        editingOrder.deliveryStops.length >= 2
      ) {
        setDeliveryMode('multi_drop');
        setPaymentCollectionMode(editingOrder.paymentCollectionMode || 'split');
        setLumpSumStopNumber(editingOrder.lumpSumStopNumber || 1);
        setMultiDropStops(
          hydrateMultiDropDraftsFromOrder(
            editingOrder,
            hydratedItems,
            hydratedFreebies,
            getTomorrowDate()
          )
        );
      } else {
        setDeliveryMode('single');
        setPaymentCollectionMode('split');
        setLumpSumStopNumber(1);
        setMultiDropStops([]);
      }

      // Tax Invoice prefill
      setRequireTaxInvoice(!!editingOrder.requireTaxInvoice);
      setTaxCompanyName(editingOrder.taxInvoiceDetails?.companyName || editingOrder.customerName || '');
      setTaxId(editingOrder.taxInvoiceDetails?.taxId || '');
      setTaxBranchType(editingOrder.taxInvoiceDetails?.branchType || 'headquarters');
      setTaxBranchNumber(editingOrder.taxInvoiceDetails?.branchNumber || '');
      setTaxAddress(editingOrder.taxInvoiceDetails?.address || editingOrder.location?.address || '');
      setTaxPhone(editingOrder.taxInvoiceDetails?.phone || editingOrder.customerPhone || '');
      setTaxEmail(editingOrder.taxInvoiceDetails?.email || '');
      setTaxNote(editingOrder.taxInvoiceDetails?.note || '');
    } else if (!initialCustomer) {
      // Clean slate for new order
      setCustomerName('');
      setCustomerPhone('');
      setAddress('');
      setDeliveryCity('');
      setDeliveryPostalCode('');
      setLatitude(undefined);
      setLongitude(undefined);
      setMapsUrl('');
      setSelectedItems([]);
      setFreebieItems([]);
      setCustomProductRowIds([]);
      setCustomFreebieRowIds([]);
      setPriceDrafts({});
      setNote('');
      setBillNumber('');
      setDiscount(0);
      setPaymentMethod('transfer');
      setOrderDateTime(getNowFormatted());
      setRequestedDeliveryDate(getTomorrowDate());
      setDeliveryTimeSlot('anytime');
      setCustomDeliveryTime('');
      setDeliveryMode('single');
      setPaymentCollectionMode('split');
      setLumpSumStopNumber(1);
      setMultiDropStops([]);

      // Tax Invoice reset
      setRequireTaxInvoice(false);
      setTaxCompanyName('');
      setTaxId('');
      setTaxBranchType('headquarters');
      setTaxBranchNumber('');
      setTaxAddress('');
      setTaxPhone('');
      setTaxEmail('');
      setTaxNote('');
    } else {
      // Opened from a preselected customer: still refresh current timestamp and default delivery date
      setOrderDateTime(getNowFormatted());
      setRequestedDeliveryDate(getTomorrowDate());
      setDeliveryMode('single');
      setPaymentCollectionMode('split');
      setLumpSumStopNumber(1);
      setMultiDropStops([]);
    }
    setPulledFromOrder(null);
    setPrePullSnapshot(null);
  }, [editingOrder, isOpen, initialCustomer]);

  // Resolve latest non-cancelled order across ALL company orders for the currently selected/entered customer
  const latestCustomerOrder = useMemo<Order | null>(() => {
    if (editingOrder || !existingOrders || existingOrders.length === 0) return null;

    const targetNameKey =
      normalizeCustomerNameKey(customerName) ||
      normalizeCustomerNameKey(lastSelectedCustomer?.name);
    const targetPhoneKey =
      normalizePhoneDigitsKey(customerPhone) ||
      normalizePhoneDigitsKey(lastSelectedCustomer?.phone);

    if (!targetNameKey && targetPhoneKey.length < 9) return null;

    const matchingOrders = existingOrders.filter((ord) => {
      if (!ord) return false;
      if (String(ord.status || '').toLowerCase() === 'cancelled') return false;

      const ordNameKey = normalizeCustomerNameKey(ord.customerName);
      const ordPhoneKey = normalizePhoneDigitsKey(ord.customerPhone);

      const nameMatches = Boolean(targetNameKey && ordNameKey && ordNameKey === targetNameKey);
      const phoneMatches = Boolean(
        targetPhoneKey.length >= 9 && ordPhoneKey.length >= 9 && ordPhoneKey === targetPhoneKey
      );

      return nameMatches || phoneMatches;
    });

    if (matchingOrders.length === 0) return null;

    const sorted = [...matchingOrders].sort((a, b) => {
      const timeA = a.createdAt ? parseDateRobust(a.createdAt).getTime() : 0;
      const timeB = b.createdAt ? parseDateRobust(b.createdAt).getTime() : 0;
      const safeA = Number.isFinite(timeA) ? timeA : 0;
      const safeB = Number.isFinite(timeB) ? timeB : 0;
      if (safeB !== safeA) return safeB - safeA;
      return String(b.orderNumber || '').localeCompare(String(a.orderNumber || ''));
    });

    return sorted[0] || null;
  }, [editingOrder, existingOrders, customerName, customerPhone, lastSelectedCustomer]);

  // Reset pulled confirmation if user switches to another customer with a different latest order
  useEffect(() => {
    if (pulledFromOrder && latestCustomerOrder?.id !== pulledFromOrder.id) {
      setPulledFromOrder(null);
      setPrePullSnapshot(null);
    }
  }, [latestCustomerOrder?.id, pulledFromOrder]);

  const handlePullLatestOrder = () => {
    if (!latestCustomerOrder || editingOrder) return;

    // Save current form snapshot so user can undo in 1 click
    setPrePullSnapshot({
      selectedItems: selectedItems.map((it) => ({ ...it })),
      freebieItems: freebieItems.map((fb) => ({ ...fb })),
      customProductRowIds: [...customProductRowIds],
      customFreebieRowIds: [...customFreebieRowIds],
      priceDrafts: { ...priceDrafts },
      requestedDeliveryDate,
      deliveryTimeSlot,
      customDeliveryTime,
      deliveryMode,
      paymentCollectionMode,
      lumpSumStopNumber,
      multiDropStops: multiDropStops.map((st) => ({
        ...st,
        itemQtyById: { ...st.itemQtyById },
        freebieQtyById: { ...st.freebieQtyById },
      })),
      note,
      billNumber,
      paymentMethod,
      discount,
      address,
      deliveryCity,
      deliveryPostalCode,
      latitude,
      longitude,
      mapsUrl,
      requireTaxInvoice,
      taxCompanyName,
      taxId,
      taxBranchType,
      taxBranchNumber,
      taxAddress,
      taxPhone,
      taxEmail,
      taxNote,
      orderSalesChannel,
      customerName,
      customerPhone,
    });

    // 0. Auto-fill customer name or phone if one of them was left blank while matching by the other
    if (!String(customerName || '').trim() && latestCustomerOrder.customerName) {
      setCustomerName(String(latestCustomerOrder.customerName));
    }
    if (!String(customerPhone || '').trim() && latestCustomerOrder.customerPhone) {
      setCustomerPhone(String(latestCustomerOrder.customerPhone));
    }

    const baseTs = Date.now();
    const tomorrow = getTomorrowDate();

    // 1. Hydrate products preserving exact historical unitPrice & subtotal
    const hydratedItems: OrderItem[] = (latestCustomerOrder.items || []).map((it, idx) => {
      const qty = Math.max(1, Number(it.quantity) || 1);
      const unitPrice = Number(it.unitPrice) || 0;
      const subtotal =
        typeof it.subtotal === 'number' && Number.isFinite(it.subtotal)
          ? it.subtotal
          : qty * unitPrice;
      return {
        ...it,
        id: `repeat-item-${idx}-${baseTs}`,
        quantity: qty,
        unitPrice,
        subtotal,
      };
    });

    // 2. Hydrate freebies
    const hydratedFreebies: FreebieItem[] = (latestCustomerOrder.freebies || []).map((fb, idx) => ({
      ...fb,
      id: `repeat-fb-${idx}-${baseTs}`,
      quantity: Math.max(1, Number(fb.quantity) || 1),
    }));

    setSelectedItems(hydratedItems);
    setFreebieItems(hydratedFreebies);
    setCustomProductRowIds(
      hydratedItems
        .filter(
          (it) =>
            it.name &&
            !products.some((p) => (it.productId && p.id === it.productId) || p.name === it.name)
        )
        .map((it) => it.id)
    );
    setCustomFreebieRowIds(
      hydratedFreebies
        .filter(
          (fb) =>
            fb.name &&
            !products.some((p) => (fb.productId && p.id === fb.productId) || p.name === fb.name)
        )
        .map((fb) => fb.id)
    );
    setPriceDrafts({});

    // 3. Always set delivery date to tomorrow, billNumber empty, orderDateTime now; keep prior time slot
    setOrderDateTime(getNowFormatted());
    setRequestedDeliveryDate(tomorrow);
    setBillNumber('');

    const prevReqDate = String(latestCustomerOrder.requestedDeliveryDate || '');
    if (prevReqDate.includes('ช่วงเช้า')) {
      setDeliveryTimeSlot('morning');
      setCustomDeliveryTime('');
    } else if (prevReqDate.includes('ช่วงบ่าย')) {
      setDeliveryTimeSlot('afternoon');
      setCustomDeliveryTime('');
    } else if (prevReqDate.includes('เวลา')) {
      setDeliveryTimeSlot('custom');
      const timeMatch = prevReqDate.match(/เวลา\s*([\d:]+)/);
      setCustomDeliveryTime(timeMatch ? timeMatch[1] : '');
    } else {
      setDeliveryTimeSlot('anytime');
      setCustomDeliveryTime('');
    }

    // 4. Financial & note fields
    setDiscount(Number(latestCustomerOrder.discount) || 0);
    setPaymentMethod(latestCustomerOrder.paymentMethod === 'cash' ? 'cash' : 'transfer');
    setNote(stripPaymentNotePrefix(latestCustomerOrder.note || ''));

    // 5. Location (only overwrite fields that exist in latest order to preserve customer profile data)
    const prevAddr = String(latestCustomerOrder.location?.address || '').trim();
    if (prevAddr) {
      setAddress(prevAddr);
      const extractedZip = extractThaiPostalCodeFromText(prevAddr);
      if (extractedZip) setDeliveryPostalCode(extractedZip);
      const extractedCity = extractThaiDistrictFromText(prevAddr);
      if (extractedCity) setDeliveryCity(extractedCity);
    }
    if (
      typeof latestCustomerOrder.location?.latitude === 'number' &&
      typeof latestCustomerOrder.location?.longitude === 'number'
    ) {
      setLatitude(latestCustomerOrder.location.latitude);
      setLongitude(latestCustomerOrder.location.longitude);
    }
    if (latestCustomerOrder.location?.mapsUrl) {
      setMapsUrl(String(latestCustomerOrder.location.mapsUrl));
    }

    // 6. Multi-drop configuration (force every stop's deliveryDate to tomorrow & strip old delivery metadata)
    if (
      latestCustomerOrder.deliveryMode === 'multi_drop' &&
      Array.isArray(latestCustomerOrder.deliveryStops) &&
      latestCustomerOrder.deliveryStops.length >= 2
    ) {
      setDeliveryMode('multi_drop');
      setPaymentCollectionMode(latestCustomerOrder.paymentCollectionMode || 'split');
      setLumpSumStopNumber(latestCustomerOrder.lumpSumStopNumber || 1);
      const freshStops = hydrateMultiDropDraftsFromOrder(
        latestCustomerOrder,
        hydratedItems,
        hydratedFreebies,
        tomorrow
      ).map((stop, idx) => ({
        ...stop,
        id: `repeat-stop-${idx + 1}-${baseTs}`,
        deliveryDate: tomorrow,
        existingStopOrderNumber: undefined,
        existingStatus: undefined,
        existingDriver: undefined,
        existingVehicle: undefined,
        existingPlanDate: undefined,
      }));
      setMultiDropStops(freshStops);
    } else {
      setDeliveryMode('single');
      setPaymentCollectionMode('split');
      setLumpSumStopNumber(1);
      setMultiDropStops([]);
    }

    // 7. Tax Invoice details
    const wantsTax = !!latestCustomerOrder.requireTaxInvoice;
    setRequireTaxInvoice(wantsTax);
    if (latestCustomerOrder.taxInvoiceDetails) {
      setTaxCompanyName(
        latestCustomerOrder.taxInvoiceDetails.companyName ||
          customerName ||
          latestCustomerOrder.customerName ||
          ''
      );
      setTaxId(latestCustomerOrder.taxInvoiceDetails.taxId || '');
      setTaxBranchType(latestCustomerOrder.taxInvoiceDetails.branchType || 'headquarters');
      setTaxBranchNumber(latestCustomerOrder.taxInvoiceDetails.branchNumber || '');
      setTaxAddress(
        latestCustomerOrder.taxInvoiceDetails.address ||
          prevAddr ||
          address ||
          ''
      );
      setTaxPhone(
        latestCustomerOrder.taxInvoiceDetails.phone ||
          customerPhone ||
          latestCustomerOrder.customerPhone ||
          ''
      );
      setTaxEmail(latestCustomerOrder.taxInvoiceDetails.email || '');
      setTaxNote(latestCustomerOrder.taxInvoiceDetails.note || '');
    } else if (!wantsTax) {
      setTaxId('');
      setTaxBranchType('headquarters');
      setTaxBranchNumber('');
      setTaxEmail('');
      setTaxNote('');
    }

    // 8. Dual sales division user channel sync
    if (isDualSalesUser) {
      setOrderSalesChannel(
        isSalesMotocycleOrderNumber(latestCustomerOrder.orderNumber) ||
          String(latestCustomerOrder.id || '').startsWith('online-')
          ? 'motorcycle'
          : 'preorder'
      );
    }

    setErrorMessage(null);
    setPulledFromOrder({
      id: latestCustomerOrder.id,
      orderNumber: latestCustomerOrder.orderNumber || 'ออเดอร์ล่าสุด',
    });
  };

  const handleUndoPullLatestOrder = () => {
    if (!prePullSnapshot) return;
    setSelectedItems(prePullSnapshot.selectedItems);
    setFreebieItems(prePullSnapshot.freebieItems);
    setCustomProductRowIds(prePullSnapshot.customProductRowIds);
    setCustomFreebieRowIds(prePullSnapshot.customFreebieRowIds);
    setPriceDrafts(prePullSnapshot.priceDrafts);
    setRequestedDeliveryDate(prePullSnapshot.requestedDeliveryDate);
    setDeliveryTimeSlot(prePullSnapshot.deliveryTimeSlot);
    setCustomDeliveryTime(prePullSnapshot.customDeliveryTime);
    setDeliveryMode(prePullSnapshot.deliveryMode);
    setPaymentCollectionMode(prePullSnapshot.paymentCollectionMode);
    setLumpSumStopNumber(prePullSnapshot.lumpSumStopNumber);
    setMultiDropStops(prePullSnapshot.multiDropStops);
    setNote(prePullSnapshot.note);
    setBillNumber(prePullSnapshot.billNumber);
    setPaymentMethod(prePullSnapshot.paymentMethod);
    setDiscount(prePullSnapshot.discount);
    setAddress(prePullSnapshot.address);
    setDeliveryCity(prePullSnapshot.deliveryCity);
    setDeliveryPostalCode(prePullSnapshot.deliveryPostalCode);
    setLatitude(prePullSnapshot.latitude);
    setLongitude(prePullSnapshot.longitude);
    setMapsUrl(prePullSnapshot.mapsUrl);
    setRequireTaxInvoice(prePullSnapshot.requireTaxInvoice);
    setTaxCompanyName(prePullSnapshot.taxCompanyName);
    setTaxId(prePullSnapshot.taxId);
    setTaxBranchType(prePullSnapshot.taxBranchType);
    setTaxBranchNumber(prePullSnapshot.taxBranchNumber);
    setTaxAddress(prePullSnapshot.taxAddress);
    setTaxPhone(prePullSnapshot.taxPhone);
    setTaxEmail(prePullSnapshot.taxEmail);
    setTaxNote(prePullSnapshot.taxNote);
    if (isDualSalesUser) {
      setOrderSalesChannel(prePullSnapshot.orderSalesChannel);
    }
    setCustomerName(prePullSnapshot.customerName);
    setCustomerPhone(prePullSnapshot.customerPhone);
    setPulledFromOrder(null);
    setPrePullSnapshot(null);
  };

  // Deduplicated product list sorted strictly: ไอโอร่า (350,600,1500) -> ฮาวาย (350,600,1500) -> Momo -> Crystal -> อื่นๆ -> เกรดบี
  const uniqueProducts = useMemo(() => {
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

  // Resolve dropdown value for a product/freebie row
  const getCatalogSelectValue = (
    row: { id: string; productId?: string; name: string },
    customRowIds: string[]
  ) => {
    if (customRowIds.includes(row.id)) return '__custom__';
    if (row.productId && uniqueProducts.some((p) => p.id === row.productId)) return row.productId;
    if (row.name) {
      const normName = String(row.name || '').replace(/\s+/g, ' ').trim().toLowerCase();
      const matchedByName = uniqueProducts.find(
        (p) => String(p.name || '').replace(/\s+/g, ' ').trim().toLowerCase() === normName
      );
      return matchedByName ? matchedByName.id : '__custom__';
    }
    return '';
  };

  // Refresh Catalog from Google Sheets
  const handleRefreshCatalog = async () => {
    if (!onRefreshProducts) return;
    setIsRefreshingCatalog(true);
    try {
      await onRefreshProducts();
    } catch (e) {
      console.warn('Refresh products error:', e);
    } finally {
      setIsRefreshingCatalog(false);
    }
  };

  // --- Product Items (รายการสินค้า) Row Handlers ---
  const handleAddProductRow = () => {
    const newId = `item-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    setSelectedItems((prev) => [
      ...prev,
      {
        id: newId,
        productId: undefined,
        name: '',
        quantity: 1,
        unitPrice: 0,
        subtotal: 0,
        unit: 'ชิ้น',
      },
    ]);
  };

  const handleSelectProductForRow = (index: number, selectedValue: string) => {
    const targetItem = selectedItems[index];
    if (!targetItem) return;

    if (selectedValue === '__custom__') {
      setCustomProductRowIds((prev) => (prev.includes(targetItem.id) ? prev : [...prev, targetItem.id]));
      setSelectedItems((prev) =>
        prev.map((it, idx) =>
          idx === index
            ? {
                ...it,
                productId: undefined,
                unit: it.unit || 'ชิ้น',
              }
            : it
        )
      );
      return;
    }

    setCustomProductRowIds((prev) => prev.filter((id) => id !== targetItem.id));
    setPriceDrafts((prev) => {
      const next = { ...prev };
      delete next[targetItem.id];
      return next;
    });

    if (!selectedValue) {
      setSelectedItems((prev) =>
        prev.map((it, idx) =>
          idx === index
            ? {
                ...it,
                productId: undefined,
                name: '',
                unitPrice: 0,
                subtotal: 0,
                unit: 'ชิ้น',
              }
            : it
        )
      );
      return;
    }

    const prod = uniqueProducts.find((p) => p.id === selectedValue) || products.find((p) => p.id === selectedValue);
    if (!prod) return;
    const price = Math.max(0, Number(prod.price) || 0);
    setSelectedItems((prev) =>
      prev.map((it, idx) =>
        idx === index
          ? {
              ...it,
              productId: prod.id,
              name: prod.name,
              unit: prod.unit || 'ชิ้น',
              unitPrice: price,
              subtotal: (it.quantity || 0) * price,
            }
          : it
      )
    );
  };

  const handleUpdateQty = (index: number, newQty: number) => {
    const safeQty = Math.max(0, Math.floor(Number.isFinite(newQty) ? newQty : 0));
    setSelectedItems((prev) =>
      prev.map((it, idx) =>
        idx === index
          ? {
              ...it,
              quantity: safeQty,
              subtotal: safeQty * it.unitPrice,
            }
          : it
      )
    );
  };

  const handleStepQty = (index: number, delta: number) => {
    setSelectedItems((prev) =>
      prev.map((it, idx) => {
        if (idx !== index) return it;
        const nextQty = Math.max(1, (it.quantity || 0) + delta);
        return {
          ...it,
          quantity: nextQty,
          subtotal: nextQty * it.unitPrice,
        };
      })
    );
  };

  const handleUpdatePriceInput = (index: number, rawValue: string) => {
    const targetItem = selectedItems[index];
    if (!targetItem) return;
    setPriceDrafts((prev) => ({ ...prev, [targetItem.id]: rawValue }));
    const parsed = rawValue.trim() === '' ? 0 : Math.max(0, parseFloat(rawValue) || 0);
    setSelectedItems((prev) =>
      prev.map((it, idx) =>
        idx === index
          ? {
              ...it,
              unitPrice: parsed,
              subtotal: it.quantity * parsed,
            }
          : it
      )
    );
  };

  const handleUpdateName = (index: number, newName: string) => {
    setSelectedItems((prev) =>
      prev.map((it, idx) => (idx === index ? { ...it, name: newName } : it))
    );
  };

  const handleUpdateUnit = (index: number, newUnit: string) => {
    setSelectedItems((prev) =>
      prev.map((it, idx) => (idx === index ? { ...it, unit: newUnit } : it))
    );
  };

  const handleRemoveItem = (index: number) => {
    const targetItem = selectedItems[index];
    if (targetItem) {
      setCustomProductRowIds((prev) => prev.filter((id) => id !== targetItem.id));
      setPriceDrafts((prev) => {
        const next = { ...prev };
        delete next[targetItem.id];
        return next;
      });
    }
    setSelectedItems((prev) => prev.filter((_, i) => i !== index));
  };

  // --- Complimentary Items (รายการสินค้าแถมฟรี) Row Handlers (ไม่ล๊อคราคา) ---
  const handleAddFreebieRow = () => {
    const newId = `fb-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    setFreebieItems((prev) => [
      ...prev,
      {
        id: newId,
        productId: undefined,
        name: '',
        quantity: 1,
        unit: 'ชิ้น',
        note: '',
      },
    ]);
  };

  const handleSelectFreebieProductForRow = (index: number, selectedValue: string) => {
    const targetRow = freebieItems[index];
    if (!targetRow) return;

    if (selectedValue === '__custom__') {
      setCustomFreebieRowIds((prev) => (prev.includes(targetRow.id) ? prev : [...prev, targetRow.id]));
      setFreebieItems((prev) =>
        prev.map((fb, idx) =>
          idx === index
            ? {
                ...fb,
                productId: undefined,
                unit: fb.unit || 'ชิ้น',
              }
            : fb
        )
      );
      return;
    }

    setCustomFreebieRowIds((prev) => prev.filter((id) => id !== targetRow.id));

    if (!selectedValue) {
      setFreebieItems((prev) =>
        prev.map((fb, idx) =>
          idx === index
            ? {
                ...fb,
                productId: undefined,
                name: '',
                unit: 'ชิ้น',
              }
            : fb
        )
      );
      return;
    }

    const prod = uniqueProducts.find((p) => p.id === selectedValue) || products.find((p) => p.id === selectedValue);
    if (!prod) return;
    setFreebieItems((prev) =>
      prev.map((fb, idx) =>
        idx === index
          ? {
              ...fb,
              productId: prod.id,
              name: prod.name,
              unit: prod.unit || 'ชิ้น',
            }
          : fb
      )
    );
  };

  const handleUpdateFreebieQty = (index: number, newQty: number) => {
    const safeQty = Math.max(0, Math.floor(Number.isFinite(newQty) ? newQty : 0));
    setFreebieItems((prev) =>
      prev.map((fb, idx) => (idx === index ? { ...fb, quantity: safeQty } : fb))
    );
  };

  const handleStepFreebieQty = (index: number, delta: number) => {
    setFreebieItems((prev) =>
      prev.map((fb, idx) =>
        idx === index ? { ...fb, quantity: Math.max(1, (fb.quantity || 0) + delta) } : fb
      )
    );
  };

  const handleUpdateFreebieName = (index: number, newName: string) => {
    setFreebieItems((prev) =>
      prev.map((fb, idx) => (idx === index ? { ...fb, name: newName } : fb))
    );
  };

  const handleUpdateFreebieUnit = (index: number, newUnit: string) => {
    setFreebieItems((prev) =>
      prev.map((fb, idx) => (idx === index ? { ...fb, unit: newUnit } : fb))
    );
  };

  const handleUpdateFreebieNote = (index: number, newNote: string) => {
    setFreebieItems((prev) =>
      prev.map((fb, idx) => (idx === index ? { ...fb, note: newNote } : fb))
    );
  };

  const handleRemoveFreebie = (index: number) => {
    const targetRow = freebieItems[index];
    if (targetRow) {
      setCustomFreebieRowIds((prev) => prev.filter((id) => id !== targetRow.id));
    }
    setFreebieItems((prev) => prev.filter((_, i) => i !== index));
  };

  // Auto-calculated totals
  const validFreebiesForSummary = useMemo(
    () => freebieItems.filter((item) => String(item.name || '').trim().length > 0 && item.quantity > 0),
    [freebieItems]
  );
  const totalQuantity = selectedItems.reduce((acc, item) => acc + (item.quantity || 0), 0);
  const totalFreebieQuantity = validFreebiesForSummary.reduce((acc, item) => acc + (item.quantity || 0), 0);
  const overallTotalQuantity = totalQuantity + totalFreebieQuantity;
  const totalAmount = selectedItems.reduce((acc, item) => acc + (item.subtotal || 0), 0);
  const netAmount = Math.max(0, totalAmount - (discount || 0));

  // Form Submission
  const handlePreSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    const cleanCustName = String(customerName || '').trim();
    const cleanCustPhone = String(customerPhone || '').trim();

    if (!cleanCustName) {
      setErrorMessage('กรุณาระบุชื่อลูกค้า');
      return;
    }
    if (!cleanCustPhone) {
      setErrorMessage('กรุณาระบุเบอร์ติดต่อลูกค้า');
      return;
    }
    if (selectedItems.length === 0) {
      setErrorMessage('กรุณาเพิ่มรายการสินค้าอย่างน้อย 1 รายการ');
      return;
    }
    const hasEmptyProduct = selectedItems.some((item) => !String(item.name || '').trim());
    if (hasEmptyProduct) {
      setErrorMessage('กรุณาเลือกสินค้าให้ครบทุกรายการ หรือลบแถวที่ไม่ได้ใช้งาน');
      return;
    }
    const hasInvalidProductQty = selectedItems.some((item) => !item.quantity || item.quantity <= 0);
    if (hasInvalidProductQty) {
      setErrorMessage('กรุณาระบุจำนวนสินค้าให้มากกว่า 0 ทุกรายการ');
      return;
    }
    const hasInvalidFreebieQty = freebieItems.some(
      (fb) => String(fb.name || '').trim().length > 0 && (!fb.quantity || fb.quantity <= 0)
    );
    if (hasInvalidFreebieQty) {
      setErrorMessage('กรุณาระบุจำนวนสินค้าแถมให้มากกว่า 0');
      return;
    }
    if (deliveryMode === 'multi_drop') {
      const multiDropValidation = validateMultiDropDrafts(
        multiDropStops,
        selectedItems,
        freebieItems,
        isSalesMotocycleOrder
      );
      if (!multiDropValidation.valid) {
        setErrorMessage(multiDropValidation.error || 'กรุณาตรวจสอบข้อมูลจุดจัดส่งให้ครบถ้วน');
        return;
      }
    } else if (isSalesMotocycleOrder) {
      const cleanZip = String(deliveryPostalCode || '').replace(/\D/g, '');
      if (!/^[1-9]\d{4}$/.test(cleanZip)) {
        setErrorMessage('กรุณาระบุรหัสไปรษณีย์จัดส่ง 5 หลักให้ถูกต้อง เพื่อให้ระบบจัดแผนออนไลน์จับสายรถให้อัตโนมัติ');
        return;
      }
      if (!String(address || '').trim()) {
        setErrorMessage('กรุณาระบุที่อยู่จัดส่งสำหรับส่งเข้าแผนจัดส่งออนไลน์');
        return;
      }
    }

    if (editingOrder && onUpdateOrder) {
      if (editingOrder.status === 'delivering' || editingOrder.status === 'completed') {
        setErrorMessage('ไม่สามารถบันทึกการแก้ไขได้ เนื่องจากออเดอร์นี้อยู่ในสถานะกำลังจัดส่งหรือส่งมอบสำเร็จแล้ว');
        return;
      }
    }
    
    setShowConfirmModal(true);
  };

  const executeSubmit = async () => {
    setIsSubmitting(true);
    try {
      const cleanCustName = String(customerName || '').trim();
      const cleanCustPhone = String(customerPhone || '').trim();
      const cleanSalesperson = String(salespersonName || '').trim() || currentUser.name;
      const rawAddress = String(address || '').trim();
      const cleanCity = String(deliveryCity || '').trim();
      const cleanZip = String(deliveryPostalCode || '').replace(/\D/g, '').slice(0, 5);
      const addressParts = [rawAddress];
      if (cleanCity && !rawAddress.includes(cleanCity)) addressParts.push(cleanCity);
      if (cleanZip && !rawAddress.includes(cleanZip)) addressParts.push(cleanZip);
      const cleanAddress = addressParts.filter(Boolean).join(' ').trim();
      const cleanNote = buildNoteWithPaymentLabel(note, paymentMethod);

      const cleanedItems: OrderItem[] = selectedItems.map((it) => {
        const qty = Math.max(1, Math.floor(it.quantity || 1));
        const unitPrice = Math.max(0, Number(it.unitPrice) || 0);
        return {
          ...it,
          name: String(it.name || '').trim(),
          unit: String(it.unit || 'ชิ้น').trim() || 'ชิ้น',
          quantity: qty,
          unitPrice,
          subtotal: qty * unitPrice,
        };
      });

      const cleanedFreebies: FreebieItem[] = freebieItems
        .filter((fb) => String(fb.name || '').trim().length > 0 && fb.quantity > 0)
        .map((fb) => ({
          ...fb,
          name: String(fb.name || '').trim(),
          unit: String(fb.unit || 'ชิ้น').trim() || 'ชิ้น',
          quantity: Math.max(1, Math.floor(fb.quantity || 1)),
          note: String(fb.note || '').trim() || 'แถมฟรี',
        }));

      const finalTotalAmount = cleanedItems.reduce((acc, it) => acc + it.subtotal, 0);
      const finalNetAmount = Math.max(0, finalTotalAmount - (Number(discount) || 0));

      // Ensure mapsUrl is constructed if not set
      let finalMapsUrl = String(mapsUrl || '').trim();
      if (!finalMapsUrl && latitude && longitude) {
        finalMapsUrl = `https://maps.google.com/?q=${latitude},${longitude}`;
      } else if (!finalMapsUrl && cleanAddress) {
        finalMapsUrl = `https://maps.google.com/?q=${encodeURIComponent(cleanAddress)}`;
      }

      const taxInvoiceDetailsObj: TaxInvoiceDetails | undefined = requireTaxInvoice ? {
        companyName: taxCompanyName.trim() || cleanCustName,
        taxId: taxId.trim(),
        branchType: taxBranchType,
        branchNumber: taxBranchType === 'branch' ? (taxBranchNumber.trim() || '00001') : '00000',
        address: taxAddress.trim() || cleanAddress,
        phone: taxPhone.trim() || cleanCustPhone,
        email: taxEmail.trim(),
        note: taxNote.trim(),
      } : undefined;

      const isMultiDrop = deliveryMode === 'multi_drop' && multiDropStops.length >= 2;
      const finalDeliveryStops = isMultiDrop
        ? buildOrderDeliveryStopsFromDrafts(
            multiDropStops,
            editingOrder?.orderNumber || '',
            cleanedItems,
            cleanedFreebies,
            Number(discount) || 0,
            paymentCollectionMode,
            lumpSumStopNumber
          )
        : undefined;

      // For multi-drop orders, use the earliest stop delivery date as parent requestedDeliveryDate
      let resolvedRequestedDeliveryDate = getFormattedDeliveryDate();
      if (isMultiDrop && finalDeliveryStops && finalDeliveryStops.length > 0) {
        const sortedStops = [...finalDeliveryStops].sort((a, b) =>
          String(a.deliveryPlanDate || a.requestedDeliveryDate || '').localeCompare(
            String(b.deliveryPlanDate || b.requestedDeliveryDate || '')
          )
        );
        resolvedRequestedDeliveryDate =
          sortedStops[0]?.requestedDeliveryDate || getFormattedDeliveryDate();
      }

      const effectiveAddress =
        cleanAddress || (isMultiDrop && finalDeliveryStops?.[0]?.address ? finalDeliveryStops[0].address : '');
      const effectiveLat = latitude ?? (isMultiDrop ? finalDeliveryStops?.[0]?.latitude : undefined);
      const effectiveLng = longitude ?? (isMultiDrop ? finalDeliveryStops?.[0]?.longitude : undefined);
      const effectiveMapsUrl =
        finalMapsUrl || (isMultiDrop && finalDeliveryStops?.[0]?.mapsUrl ? finalDeliveryStops[0].mapsUrl : '');

      if (editingOrder && onUpdateOrder) {
        const updatedFullOrder: Order = {
          ...editingOrder,
          customerName: cleanCustName,
          customerPhone: cleanCustPhone,
          salespersonName: cleanSalesperson,
          requestedDeliveryDate: resolvedRequestedDeliveryDate,
          items: cleanedItems,
          freebies: cleanedFreebies,
          totalAmount: finalTotalAmount,
          discount: Number(discount) || 0,
          netAmount: finalNetAmount,
          note: cleanNote,
          billNumber: billNumber.trim(),
          paymentMethod,
          requireTaxInvoice,
          taxInvoiceDetails: taxInvoiceDetailsObj,
          location: {
            address: effectiveAddress,
            latitude: effectiveLat,
            longitude: effectiveLng,
            mapsUrl: effectiveMapsUrl,
          },
          deliveryMode: isMultiDrop ? 'multi_drop' : 'single',
          paymentCollectionMode: isMultiDrop ? paymentCollectionMode : undefined,
          lumpSumStopNumber:
            isMultiDrop && paymentCollectionMode === 'lump_sum' ? lumpSumStopNumber : undefined,
          deliveryStops: finalDeliveryStops,
          updatedAt: new Date().toISOString(),
        };

        if ((onUpdateOrder as any).length === 2) {
          await (onUpdateOrder as any)(editingOrder.id, updatedFullOrder);
        } else {
          await (onUpdateOrder as any)(updatedFullOrder);
        }
        onClose();
        return;
      }

      await onSubmitOrder({
        createdAt: formatNowUtcPlus7Iso(new Date()),
        requestedDeliveryDate: resolvedRequestedDeliveryDate,
        salespersonId: currentUser.id,
        salespersonEmail: currentUser.email,
        salespersonName: cleanSalesperson,
        customerName: cleanCustName,
        customerPhone: cleanCustPhone,
        items: cleanedItems,
        freebies: cleanedFreebies,
        totalAmount: finalTotalAmount,
        discount: Number(discount) || 0,
        netAmount: finalNetAmount,
        note: cleanNote,
        billNumber: billNumber.trim() || undefined,
        paymentMethod,
        requireTaxInvoice,
        taxInvoiceDetails: taxInvoiceDetailsObj,
        location: {
          address: effectiveAddress,
          latitude: effectiveLat,
          longitude: effectiveLng,
          mapsUrl: effectiveMapsUrl,
        },
        deliveryMode: isMultiDrop ? 'multi_drop' : 'single',
        paymentCollectionMode: isMultiDrop ? paymentCollectionMode : undefined,
        lumpSumStopNumber:
          isMultiDrop && paymentCollectionMode === 'lump_sum' ? lumpSumStopNumber : undefined,
        deliveryStops: finalDeliveryStops,
        status: 'pending',
        salesChannel: isSalesMotocycleOrder ? 'motorcycle' : 'preorder',
      });
      onClose();
    } catch (err: any) {
      setErrorMessage(err.message || 'เกิดข้อผิดพลาดในการบันทึกออเดอร์');
      setShowConfirmModal(false);
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div id="new-order-page-card" className="w-full max-w-5xl mx-auto pb-10 animate-in fade-in slide-in-from-bottom-4 duration-300">
      <form onSubmit={handlePreSubmit} className="space-y-4">
        {/* Top Standalone Header Card */}
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs px-4 py-3.5 sm:px-5 sm:py-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl page-header-icon flex items-center justify-center shrink-0">
              <Plus className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-bold text-[#0F172A] tracking-tight truncate">
                {editingOrder ? `แก้ไขรายการออเดอร์ (${editingOrder.orderNumber})` : 'ลงออเดอร์ใหม่'}
              </h2>
              <p className="text-xs text-slate-500 truncate">
                {editingOrder
                  ? 'ตรวจสอบและแก้ไขรายละเอียดออเดอร์ก่อนบันทึกการเปลี่ยนแปลง'
                  : 'กรอกข้อมูลลูกค้า เลือกสินค้า และกำหนดวันจัดส่งเพื่อสร้างรายการใหม่'}
              </p>
            </div>
          </div>
          <button
            id="btn-close-order-modal"
            type="button"
            onClick={onClose}
            className="px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 hover:text-[#0F172A] transition-colors cursor-pointer flex items-center gap-1.5 font-semibold text-xs sm:text-sm shrink-0"
          >
            <X className="w-4 h-4" />
            <span>ยกเลิก</span>
          </button>
        </div>

        {/* Error Alert Card */}
        {errorMessage && (
          <div className="p-3.5 sm:p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs sm:text-sm font-medium flex items-center gap-2.5 shadow-xs">
            <span className="w-2 h-2 rounded-full bg-rose-500 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* Dual-Division Channel Switcher (for users holding both Pre-Order and Motocycle roles) */}
        {isDualSalesUser && !editingOrder && (
          <section className="bg-white p-4 sm:p-5 rounded-2xl border border-blue-200/80 shadow-xs space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-[#0F172A]">ช่องทางเปิดออเดอร์ (บัญชี 2 บทบาท)</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  ค่าเริ่มต้นเป็น Pre-Order — สามารถสลับเป็น Motocycle ได้ก่อนกดบันทึกออเดอร์
                </p>
              </div>
              <div className="grid grid-cols-2 gap-1.5 bg-slate-100 p-1 rounded-xl border border-slate-200/80 shrink-0">
                <button
                  id="btn-channel-preorder"
                  type="button"
                  onClick={() => setOrderSalesChannel('preorder')}
                  className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    orderSalesChannel === 'preorder'
                      ? 'bg-[#2563EB] text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Pre-Order (ORD-)
                </button>
                <button
                  id="btn-channel-motorcycle"
                  type="button"
                  onClick={() => setOrderSalesChannel('motorcycle')}
                  className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    orderSalesChannel === 'motorcycle'
                      ? 'bg-cyan-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Motocycle (MC-)
                </button>
              </div>
            </div>
          </section>
        )}

        {/* Card 1 & Card 2: Salesperson and Order Date (Separate Cards) */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Card 1: Salesperson Name */}
          <section className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-[#0F172A] flex items-center gap-2">
                <span className="w-6 h-6 rounded-lg bg-[#2563EB]/10 text-[#2563EB] flex items-center justify-center text-xs font-bold shrink-0">
                  1
                </span>
                <span>ชื่อเซลล์</span>
              </h3>
              <span className="text-[11px] text-[#2563EB] bg-blue-50 border border-blue-200/70 px-2 py-0.5 rounded-full font-semibold">
                ดึงตามการล็อกอิน
              </span>
            </div>
            <div className="relative">
              <input
                id="order-salesperson-name"
                type="text"
                value={salespersonName}
                onChange={(e) => setSalespersonName(e.target.value)}
                required
                placeholder="ชื่อ-นามสกุล เซลล์ผู้รับออเดอร์"
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB] font-medium text-[#0F172A] transition-colors"
              />
            </div>
            <span className="text-[11px] text-slate-500 block">
              ล็อกอินในนาม: <strong className="text-slate-700">{currentUser.name}</strong> ({getRoleShortDisplayName(currentUser.role)})
            </span>
          </section>

          {/* Card 2: Order Date & Time */}
          <section className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-[#0F172A] flex items-center gap-2">
                <span className="w-6 h-6 rounded-lg bg-[#2563EB]/10 text-[#2563EB] flex items-center justify-center text-xs font-bold shrink-0">
                  2
                </span>
                <span>วันที่ลงออเดอร์</span>
              </h3>
              <span className="text-[11px] text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full font-medium inline-flex items-center gap-1">
                <Lock className="w-3 h-3" />
                อัตโนมัติ
              </span>
            </div>
            <div className="relative">
              <input
                id="order-datetime"
                type="datetime-local"
                value={orderDateTime}
                readOnly
                disabled
                tabIndex={-1}
                className="w-full px-3.5 py-2.5 text-sm bg-slate-100/90 border border-slate-200 rounded-xl text-slate-600 font-semibold tabular-nums cursor-not-allowed select-none"
                title="วันที่ลงออเดอร์จะถูกบันทึกอัตโนมัติตามเวลาปัจจุบัน และไม่สามารถแก้ไขได้"
              />
            </div>
            <span className="text-[11px] text-slate-500 block tabular-nums">
              บันทึกเวลา: <strong className="text-slate-700 font-semibold">{orderDateTime ? new Date(orderDateTime).toLocaleString('th-TH') : '-'}</strong>
            </span>
          </section>
        </div>

        {/* Card 3: Customer Information */}
        <section className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm font-bold text-[#0F172A] flex items-center gap-2">
                <span className="w-6 h-6 rounded-lg bg-[#2563EB]/10 text-[#2563EB] flex items-center justify-center text-xs font-bold shrink-0">
                  3
                </span>
                <span>ข้อมูลลูกค้าและเบอร์ติดต่อ</span>
              </h3>
              <span className="text-[11px] text-[#1D4ED8] bg-blue-50 border border-blue-200/80 px-2.5 py-0.5 rounded-lg font-semibold flex items-center gap-1.5 tabular-nums">
                <span className="w-1.5 h-1.5 rounded-full bg-[#2563EB]" />
                {customerScopeLabel}: {scopedCustomers.length.toLocaleString()} ราย
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div ref={customerInputContainerRef} className="relative">
              <label className="block text-xs font-semibold text-slate-700 mb-1.5 flex items-center justify-between flex-wrap gap-1">
                <span className="flex items-center gap-1">
                  <span>ชื่อลูกค้า / บริษัท / ร้านค้า</span>
                  <span className="text-rose-500">*</span>
                </span>
                {lastSelectedCustomer && lastSelectedCustomer.name === customerName ? (
                  <span className="text-[11px] text-[#1D4ED8] bg-blue-50 px-2 py-0.5 rounded-full border border-blue-200 font-semibold flex items-center gap-1">
                    <CheckCircle2 className="w-3 h-3 text-[#2563EB]" /> ลูกค้าเดิมจาก Sheets
                  </span>
                ) : (
                  <span className="text-[10px] text-slate-500 font-normal">
                    (พิมพ์เพื่อค้นหาลูกค้าเดิมอัตโนมัติ)
                  </span>
                )}
              </label>
              <div className="relative">
                <input
                  id="order-customer-name"
                  type="text"
                  value={customerName}
                  onChange={(e) => {
                    setCustomerName(e.target.value);
                    setShowNameSuggestions(true);
                  }}
                  onFocus={() => {
                    if (String(customerName || '').trim().length > 0) {
                      setShowNameSuggestions(true);
                    }
                  }}
                  required
                  autoComplete="off"
                  placeholder="พิมพ์ชื่อลูกค้า หรือเบอร์โทร..."
                  className="w-full pl-9 pr-8 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB] bg-white text-[#0F172A] transition-colors"
                />
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
                {customerName && (
                  <button
                    type="button"
                    onClick={() => {
                      setCustomerName('');
                      setShowNameSuggestions(false);
                      setLastSelectedCustomer(null);
                    }}
                    className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600 p-0.5 rounded-full cursor-pointer"
                    title="ล้างข้อความ"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* Auto-suggest dropdown when typing */}
              {showNameSuggestions && String(customerName || '').trim().length > 0 && (
                <div className="absolute left-0 right-0 top-full mt-1.5 z-40 bg-white rounded-xl shadow-2xl border border-blue-200/90 overflow-hidden divide-y divide-slate-100 max-h-64 overflow-y-auto animate-in fade-in zoom-in-95 duration-100">
                  <div className="p-2.5 bg-blue-50/80 border-b border-blue-100 flex items-center justify-between text-[11px]">
                    <span className="font-bold text-blue-900 flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5 text-blue-700" />
                      ลูกค้าเดิมที่ตรงกับการค้นหา ({matchingCustomers.length})
                    </span>
                    <span className="text-slate-500 text-[10px]">
                      คลิกเพื่อเลือกลงฟอร์มทันที
                    </span>
                  </div>

                  {matchingCustomers.length === 0 ? (
                    <div className="p-3.5 text-center text-xs text-slate-500">
                      <p className="font-semibold text-slate-700">ไม่พบลูกค้าเดิมที่ตรงกับ &ldquo;{customerName}&rdquo;</p>
                      <p className="text-[11px] text-slate-500 mt-1">
                        คุณสามารถพิมพ์ต่อเพื่อบันทึกเป็นลูกค้าใหม่ได้ทันที
                      </p>
                    </div>
                  ) : (
                    matchingCustomers.map((c, idx) => (
                      <div
                        key={`${c.id || c.name || 'cust'}-${c.phone || ''}-${idx}`}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          handleSelectCustomer(c);
                        }}
                        className="p-3 hover:bg-blue-50/90 transition-colors cursor-pointer flex items-center justify-between gap-2.5 group"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-bold text-slate-900 group-hover:text-blue-800">
                              {c.name}
                            </span>
                            {c.phone && (
                              <span className="text-[11px] font-semibold text-blue-700 bg-blue-100/80 px-1.5 py-0.2 rounded border border-blue-200/60 flex items-center gap-0.5 tabular-nums">
                                <Phone className="w-2.5 h-2.5" />
                                {c.phone}
                              </span>
                            )}
                          </div>
                          {c.address && (
                            <p className="text-[11px] text-slate-500 truncate mt-0.5 flex items-center gap-1">
                              <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                              <span className="truncate">{c.address}</span>
                            </p>
                          )}
                        </div>

                        <div className="shrink-0 flex items-center gap-1.5">
                          {c.mapsUrl && (
                            <span className="text-[10px] text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded border border-indigo-200/60 flex items-center gap-0.5">
                              มี GPS
                            </span>
                          )}
                          <span className="text-[11px] font-bold text-blue-700 bg-blue-100 group-hover:bg-[#2563EB] group-hover:text-white px-2.5 py-1 rounded-lg transition-colors">
                            เลือกลูกค้าคนนี้
                          </span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5 flex items-center justify-between">
                <span>เบอร์โทรติดต่อลูกค้า <span className="text-rose-500">*</span></span>
                {customerPhone && toTelHref(customerPhone) && (
                  <a
                    href={toTelHref(customerPhone)}
                    className="text-[11px] text-[#2563EB] hover:text-[#1D4ED8] font-semibold flex items-center gap-1"
                  >
                    <Phone className="w-3 h-3" /> โทรออก
                  </a>
                )}
              </label>
              <div className="relative">
                <input
                  id="order-customer-phone"
                  type="tel"
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  required
                  placeholder="เช่น 081-234-5678"
                  className="w-full pl-9 pr-3.5 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB] text-[#0F172A] tabular-nums transition-colors"
                />
                <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
              </div>
            </div>
          </div>

          {!editingOrder && latestCustomerOrder && (() => {
            const isPulled = pulledFromOrder?.id === latestCustomerOrder.id;
            const summaryDate = formatShortThaiOrderDate(latestCustomerOrder.createdAt);
            const itemCount = (latestCustomerOrder.items || []).length;
            const freebieCount = (latestCustomerOrder.freebies || []).filter((fb) =>
              String(fb?.name || '').trim()
            ).length;
            const isMultiDropPrev =
              latestCustomerOrder.deliveryMode === 'multi_drop' &&
              Array.isArray(latestCustomerOrder.deliveryStops) &&
              latestCustomerOrder.deliveryStops.length >= 2;
            const totalAmountFormatted = `฿${Number(latestCustomerOrder.totalAmount || 0).toLocaleString('th-TH', {
              maximumFractionDigits: 2,
            })}`;

            const summaryParts = [
              summaryDate || null,
              `${itemCount} รายการ${freebieCount > 0 ? ` (+${freebieCount} ของแถม)` : ''}`,
              isMultiDropPrev ? `ส่ง ${latestCustomerOrder.deliveryStops!.length} จุด` : null,
              totalAmountFormatted,
            ].filter(Boolean);

            return (
              <div
                className={`mt-3 px-3.5 py-2.5 rounded-xl border flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 animate-in fade-in duration-150 ${
                  isPulled
                    ? 'bg-emerald-50/70 border-emerald-200'
                    : 'bg-blue-50/60 border-blue-200/80'
                }`}
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  {isPulled ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  ) : (
                    <History className="w-4 h-4 text-[#2563EB] shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0">
                    {isPulled ? (
                      <>
                        <p className="text-xs font-bold text-emerald-900">
                          ดึงข้อมูลจาก{' '}
                          <span className="font-mono tabular-nums">
                            {pulledFromOrder?.orderNumber}
                          </span>{' '}
                          เรียบร้อยแล้ว
                        </p>
                        <p className="text-[11px] text-emerald-800/80 mt-0.5 tabular-nums">
                          ใช้ราคาเดิมจากออเดอร์ล่าสุด · วันที่ส่งตั้งเป็นวันพรุ่งนี้ · เว้นว่างเลขที่บิล
                        </p>
                      </>
                    ) : (
                      <>
                        <p className="text-xs font-bold text-slate-800">
                          พบประวัติสั่งซื้อล่าสุด{' '}
                          <span className="font-mono text-[#2563EB] tabular-nums">
                            {latestCustomerOrder.orderNumber || 'ออเดอร์เดิม'}
                          </span>
                        </p>
                        <p className="text-[11px] text-slate-600 mt-0.5 tabular-nums truncate">
                          {summaryParts.join(' · ')}
                        </p>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                  {isPulled ? (
                    <button
                      type="button"
                      onClick={handleUndoPullLatestOrder}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-white hover:bg-emerald-100/70 border border-emerald-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      ย้อนกลับ
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handlePullLatestOrder}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg shadow-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <History className="w-3.5 h-3.5" />
                      ดึงออเดอร์ล่าสุด
                    </button>
                  )}
                </div>
              </div>
            );
          })()}

          {isPiggybackDeliveryOrder && (
            <div className="mt-3 pt-3.5 border-t border-cyan-100 space-y-3 bg-cyan-50/40 -mx-4 sm:-mx-5 px-4 sm:px-5 pb-1 rounded-b-xl">
              <div className="flex items-start gap-2 text-xs text-cyan-900">
                <Truck className="w-4 h-4 text-cyan-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold">
                    ส่งเข้าแถบ &ldquo;งานพ่วง&rdquo; ในแผนงานจัดส่ง ({isSalesPreorderOrder ? 'เซลล์ Preorder' : 'เซลล์มอเตอร์ไซค์'})
                  </p>
                  <p className="text-[11px] text-cyan-800/80 mt-0.5">
                    ออเดอร์จะถูกพักไว้ในแถบงานพ่วงก่อนเพื่อให้ฝ่ายจัดส่งกดดึงเข้า &ldquo;รอจัดแผน&rdquo; และจับคู่ลงรถ โดยข้อมูลยังคงแสดงในรายการออเดอร์และภาพรวมยอดขายของเซลล์ทันที
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <div className="sm:col-span-6">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    ที่อยู่จัดส่ง {isSalesMotocycleOrder && <span className="text-rose-500">*</span>}
                  </label>
                  <input
                    id="order-delivery-address"
                    type="text"
                    value={address}
                    onChange={(e) => {
                      const val = e.target.value;
                      setAddress(val);
                      const autoZip = extractThaiPostalCodeFromText(val);
                      if (autoZip && !deliveryPostalCode) setDeliveryPostalCode(autoZip);
                      const autoCity = extractThaiDistrictFromText(val);
                      if (autoCity && !deliveryCity) setDeliveryCity(autoCity);
                    }}
                    placeholder="บ้านเลขที่ ถนน แขวง/ตำบล เขต/อำเภอ จังหวัด"
                    className="w-full px-3 py-2 text-xs sm:text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-cyan-500/20 focus:border-cyan-500 text-[#0F172A] bg-white"
                  />
                </div>

                <div className="sm:col-span-3">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    เขต / อำเภอ
                  </label>
                  <input
                    id="order-delivery-city"
                    type="text"
                    value={deliveryCity}
                    onChange={(e) => setDeliveryCity(e.target.value)}
                    placeholder="เช่น เขตบางนา"
                    className="w-full px-3 py-2 text-xs sm:text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-cyan-500/20 focus:border-cyan-500 text-[#0F172A] bg-white"
                  />
                </div>

                <div className="sm:col-span-3">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    รหัสไปรษณีย์ (5 หลัก) {isSalesMotocycleOrder && <span className="text-rose-500">*</span>}
                  </label>
                  <input
                    id="order-delivery-postal"
                    type="text"
                    inputMode="numeric"
                    maxLength={5}
                    value={deliveryPostalCode}
                    onChange={(e) => setDeliveryPostalCode(e.target.value.replace(/\D/g, '').slice(0, 5))}
                    placeholder="เช่น 10260"
                    className={`w-full px-3 py-2 text-xs sm:text-sm border rounded-xl focus:outline-none focus:ring-2 font-semibold tabular-nums bg-white ${
                      deliveryPostalCode.length === 5
                        ? 'border-emerald-300 focus:ring-emerald-500/20 focus:border-emerald-500 text-emerald-900'
                        : 'border-amber-300 focus:ring-cyan-500/20 focus:border-cyan-500 text-[#0F172A]'
                    }`}
                  />
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Card 4: Product Items & Quantities */}
        <section className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-[#0F172A] flex items-center gap-2">
                <span className="w-6 h-6 rounded-lg bg-[#2563EB]/10 text-[#2563EB] flex items-center justify-center text-xs font-bold shrink-0">
                  4
                </span>
                <span>รายการสินค้าและจำนวน</span>
              </h3>
              <p className="text-xs text-slate-500 mt-1 tabular-nums">
                {selectedItems.length > 0
                  ? `${selectedItems.length} รายการ · รวม ${totalQuantity.toLocaleString()} ชิ้น · ฿${totalAmount.toLocaleString()}`
                  : `พร้อมเลือกจากแคตตาล็อก ${uniqueProducts.length.toLocaleString()} รายการ`}
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {onRefreshProducts && (
                <button
                  type="button"
                  onClick={handleRefreshCatalog}
                  disabled={isRefreshingCatalog}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
                  title="ซิงค์รายการสินค้าล่าสุดจาก Google Sheets"
                >
                  {isRefreshingCatalog ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#2563EB]" />
                  ) : (
                    <BrandLogo brand="google-sheets" className="w-3.5 h-3.5 text-[#34A853] shrink-0" />
                  )}
                  <span className="hidden sm:inline">ซิงค์สินค้า</span>
                </button>
              )}
              <button
                id="btn-add-order-product"
                type="button"
                onClick={handleAddProductRow}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs sm:text-sm font-semibold shadow-2xs active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>เพิ่มสินค้า</span>
              </button>
            </div>
          </div>

          {selectedItems.length === 0 ? (
            <div className="p-6 rounded-xl bg-[#F8FAFC] border border-dashed border-slate-300 text-center space-y-2.5">
              <Package className="w-6 h-6 text-slate-400 mx-auto" />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-slate-700">ยังไม่มีรายการสินค้าในออเดอร์</p>
                <p className="text-xs text-slate-500">
                  กดปุ่ม &ldquo;เพิ่มสินค้า&rdquo; เพื่อเลือกสินค้าและกรอกจำนวนที่ต้องการ สามารถเพิ่มได้หลายรายการ
                </p>
              </div>
              <div className="pt-1">
                <button
                  type="button"
                  onClick={handleAddProductRow}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-4 h-4 shrink-0" />
                  <span>เพิ่มสินค้า</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="rounded-xl border border-slate-200 overflow-hidden bg-white divide-y divide-slate-200/80">
                {/* Desktop Column Headers */}
                <div className="hidden md:grid md:grid-cols-12 gap-3 px-3.5 py-2.5 bg-slate-50/90 text-[11px] font-semibold text-slate-500">
                  <div className="col-span-5">รายการสินค้า</div>
                  <div className="col-span-3 text-center">จำนวน</div>
                  <div className="col-span-2 text-right">ราคา/หน่วย (฿)</div>
                  <div className="col-span-2 text-right">รวมย่อย</div>
                </div>

                {selectedItems.map((item, index) => {
                  const selectVal = getCatalogSelectValue(item, customProductRowIds);
                  const isCustomRow = selectVal === '__custom__';
                  const priceInputVal =
                    priceDrafts[item.id] !== undefined ? priceDrafts[item.id] : String(item.unitPrice ?? 0);

                  return (
                    <div
                      key={item.id}
                      id={`order-item-row-${index}`}
                      className="p-3 sm:p-3.5 hover:bg-slate-50/50 transition-colors"
                    >
                      <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-start md:items-center">
                        {/* Product Selector */}
                        <div className="md:col-span-5 space-y-2 min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold text-slate-400 tabular-nums w-5 shrink-0">
                              {index + 1}.
                            </span>
                            <select
                              aria-label={`เลือกสินค้ารายการที่ ${index + 1}`}
                              value={selectVal}
                              onChange={(e) => handleSelectProductForRow(index, e.target.value)}
                              className="w-full min-w-0 px-3 py-2 text-xs sm:text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB] text-[#0F172A] font-medium transition-colors cursor-pointer"
                            >
                              <option value="">-- เลือกสินค้า --</option>
                              {uniqueProducts.map((prod) => (
                                <option key={prod.id} value={prod.id}>
                                  {prod.name}
                                </option>
                              ))}
                              <option value="__custom__">+ กำหนดชื่อสินค้าเอง...</option>
                            </select>
                          </div>

                          {isCustomRow && (
                            <div className="pl-7 grid grid-cols-12 gap-2">
                              <input
                                type="text"
                                value={item.name}
                                onChange={(e) => handleUpdateName(index, e.target.value)}
                                placeholder="พิมพ์ชื่อสินค้าที่ต้องการ..."
                                className="col-span-8 px-3 py-1.5 text-xs sm:text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB] text-[#0F172A]"
                              />
                              <input
                                type="text"
                                value={item.unit || ''}
                                onChange={(e) => handleUpdateUnit(index, e.target.value)}
                                placeholder="หน่วย (เช่น แพ็ค)"
                                className="col-span-4 px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB] text-slate-700"
                              />
                            </div>
                          )}
                        </div>

                        {/* Quantity Input (Manual typing + Stepper) */}
                        <div className="md:col-span-3 pl-7 md:pl-0 flex items-center justify-between md:justify-center gap-2">
                          <span className="text-xs font-medium text-slate-500 md:hidden">จำนวน</span>
                          <div className="flex items-center gap-1.5">
                            <div className="flex items-center border border-slate-200 rounded-xl bg-white overflow-hidden focus-within:border-[#2563EB] focus-within:ring-2 focus-within:ring-[#2563EB]/20">
                              <button
                                type="button"
                                onClick={() => handleStepQty(index, -1)}
                                className="w-8 h-9 flex items-center justify-center hover:bg-slate-100 text-slate-600 transition-colors cursor-pointer"
                                title="ลดจำนวน"
                              >
                                <Minus className="w-3.5 h-3.5" />
                              </button>
                              <input
                                type="text"
                                inputMode="numeric"
                                aria-label={`จำนวนสินค้ารายการที่ ${index + 1}`}
                                value={item.quantity > 0 ? String(item.quantity) : ''}
                                placeholder="0"
                                onChange={(e) => {
                                  const digits = e.target.value.replace(/\D/g, '');
                                  handleUpdateQty(index, digits === '' ? 0 : parseInt(digits, 10));
                                }}
                                className="w-16 h-9 text-center text-sm font-bold text-[#0F172A] tabular-nums bg-transparent focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => handleStepQty(index, 1)}
                                className="w-8 h-9 flex items-center justify-center hover:bg-slate-100 text-slate-600 transition-colors cursor-pointer"
                                title="เพิ่มจำนวน"
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                            </div>
                            <span className="text-xs font-medium text-slate-500 min-w-[28px] truncate">
                              {item.unit || 'ชิ้น'}
                            </span>
                          </div>
                        </div>

                        {/* Unit Price */}
                        <div className="md:col-span-2 pl-7 md:pl-0 flex items-center justify-between md:justify-end gap-2">
                          <span className="text-xs font-medium text-slate-500 md:hidden">ราคา/หน่วย</span>
                          <div className="relative w-28 md:w-full max-w-[116px]">
                            <input
                              type="number"
                              min="0"
                              step="any"
                              aria-label={`ราคาต่อหน่วยรายการที่ ${index + 1}`}
                              value={priceInputVal}
                              onChange={(e) => handleUpdatePriceInput(index, e.target.value)}
                              className="w-full h-9 pl-2.5 pr-6 text-right text-xs sm:text-sm bg-white border border-slate-200 rounded-xl font-semibold text-[#0F172A] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB]"
                            />
                            <span className="text-xs text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none">
                              ฿
                            </span>
                          </div>
                        </div>

                        {/* Subtotal + Remove */}
                        <div className="md:col-span-2 pl-7 md:pl-0 flex items-center justify-between md:justify-end gap-2 pt-2 md:pt-0 border-t border-slate-100 md:border-t-0">
                          <span className="text-xs font-medium text-slate-500 md:hidden">รวมย่อย</span>
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-bold text-[#1D4ED8] tabular-nums">
                              ฿{(item.subtotal ?? 0).toLocaleString()}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleRemoveItem(index)}
                              className="w-9 h-9 flex items-center justify-center text-slate-400 hover:text-rose-600 rounded-xl hover:bg-rose-50 transition-colors cursor-pointer shrink-0"
                              title="ลบรายการสินค้า"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Footer Row: Quick Add Another Product + Subtotal */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={handleAddProductRow}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-dashed border-[#2563EB]/50 bg-blue-50/40 hover:bg-blue-50 text-[#1D4ED8] text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-4 h-4 shrink-0" />
                  <span>เพิ่มสินค้าอีกรายการ</span>
                </button>
                <div className="text-xs sm:text-sm text-slate-600 tabular-nums text-right">
                  รวมสินค้า {totalQuantity.toLocaleString()} ชิ้น ·{' '}
                  <strong className="text-[#0F172A] font-extrabold">
                    ฿{(totalAmount ?? 0).toLocaleString()}
                  </strong>
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Card: Complimentary / Free Items (ไม่ล๊อคราคา) */}
        <section className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-[#0F172A] flex items-center gap-2">
                <span className="w-6 h-6 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200/70 flex items-center justify-center shrink-0">
                  <Gift className="w-3.5 h-3.5" />
                </span>
                <span>รายการสินค้าแถม (แถมฟรี)</span>
              </h3>
              <p className="text-xs text-slate-500 mt-1 tabular-nums">
                {freebieItems.length > 0
                  ? `${freebieItems.length} รายการ · รวมของแถม ${totalFreebieQuantity.toLocaleString()} ชิ้น · ไม่คิดราคา`
                  : 'เลือกสินค้าแถมและกรอกจำนวนเองได้โดยไม่ล๊อคราคา (ไม่บังคับ)'}
              </p>
            </div>

            <button
              id="btn-add-order-freebie"
              type="button"
              onClick={handleAddFreebieRow}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-semibold shadow-2xs active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>เพิ่มสินค้าแถม</span>
            </button>
          </div>

          {freebieItems.length === 0 ? (
            <div className="p-5 rounded-xl bg-[#F8FAFC] border border-dashed border-emerald-200 text-center space-y-2.5">
              <Gift className="w-5 h-5 text-emerald-500 mx-auto" />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-slate-700">ยังไม่มีรายการสินค้าแถม</p>
                <p className="text-xs text-slate-500">
                  หากออเดอร์นี้มีของแถม กดปุ่ม &ldquo;เพิ่มสินค้าแถม&rdquo; เพื่อเลือกสินค้าและระบุจำนวนได้ทันที
                </p>
              </div>
              <div className="pt-0.5">
                <button
                  type="button"
                  onClick={handleAddFreebieRow}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-emerald-300 bg-white hover:bg-emerald-50 text-emerald-700 text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-4 h-4 shrink-0" />
                  <span>เพิ่มสินค้าแถม</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="rounded-xl border border-emerald-200/80 overflow-hidden bg-white divide-y divide-emerald-100">
                {/* Desktop Column Headers */}
                <div className="hidden md:grid md:grid-cols-12 gap-3 px-3.5 py-2.5 bg-emerald-50/60 text-[11px] font-semibold text-emerald-800">
                  <div className="col-span-5">รายการสินค้าแถม</div>
                  <div className="col-span-3 text-center">จำนวน</div>
                  <div className="col-span-4">หมายเหตุ (ไม่บังคับ)</div>
                </div>

                {freebieItems.map((fb, idx) => {
                  const selectVal = getCatalogSelectValue(fb, customFreebieRowIds);
                  const isCustomRow = selectVal === '__custom__';

                  return (
                    <div
                      key={fb.id}
                      id={`freebie-item-row-${idx}`}
                      className="p-3 sm:p-3.5 hover:bg-emerald-50/20 transition-colors"
                    >
                      <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-start md:items-center">
                        {/* Freebie Product Selector (No price lock) */}
                        <div className="md:col-span-5 space-y-2 min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold text-emerald-600 tabular-nums w-5 shrink-0">
                              {idx + 1}.
                            </span>
                            <select
                              aria-label={`เลือกสินค้าแถมรายการที่ ${idx + 1}`}
                              value={selectVal}
                              onChange={(e) => handleSelectFreebieProductForRow(idx, e.target.value)}
                              className="w-full min-w-0 px-3 py-2 text-xs sm:text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 text-[#0F172A] font-medium transition-colors cursor-pointer"
                            >
                              <option value="">-- เลือกสินค้าแถม --</option>
                              {uniqueProducts.map((prod) => (
                                <option key={prod.id} value={prod.id}>
                                  {prod.name}
                                </option>
                              ))}
                              <option value="__custom__">+ กำหนดชื่อสินค้าแถมเอง...</option>
                            </select>
                          </div>

                          {isCustomRow && (
                            <div className="pl-7 grid grid-cols-12 gap-2">
                              <input
                                type="text"
                                value={fb.name}
                                onChange={(e) => handleUpdateFreebieName(idx, e.target.value)}
                                placeholder="พิมพ์ชื่อสินค้าแถม..."
                                className="col-span-8 px-3 py-1.5 text-xs sm:text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 text-[#0F172A]"
                              />
                              <input
                                type="text"
                                value={fb.unit || ''}
                                onChange={(e) => handleUpdateFreebieUnit(idx, e.target.value)}
                                placeholder="หน่วย (เช่น แพ็ค)"
                                className="col-span-4 px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 text-slate-700"
                              />
                            </div>
                          )}
                        </div>

                        {/* Freebie Quantity Input (Manual typing + Stepper) */}
                        <div className="md:col-span-3 pl-7 md:pl-0 flex items-center justify-between md:justify-center gap-2">
                          <span className="text-xs font-medium text-slate-500 md:hidden">จำนวน</span>
                          <div className="flex items-center gap-1.5">
                            <div className="flex items-center border border-emerald-200 rounded-xl bg-white overflow-hidden focus-within:border-emerald-500 focus-within:ring-2 focus-within:ring-emerald-500/20">
                              <button
                                type="button"
                                onClick={() => handleStepFreebieQty(idx, -1)}
                                className="w-8 h-9 flex items-center justify-center hover:bg-emerald-50 text-emerald-700 transition-colors cursor-pointer"
                                title="ลดจำนวนของแถม"
                              >
                                <Minus className="w-3.5 h-3.5" />
                              </button>
                              <input
                                type="text"
                                inputMode="numeric"
                                aria-label={`จำนวนสินค้าแถมรายการที่ ${idx + 1}`}
                                value={fb.quantity > 0 ? String(fb.quantity) : ''}
                                placeholder="0"
                                onChange={(e) => {
                                  const digits = e.target.value.replace(/\D/g, '');
                                  handleUpdateFreebieQty(idx, digits === '' ? 0 : parseInt(digits, 10));
                                }}
                                className="w-16 h-9 text-center text-sm font-bold text-emerald-950 tabular-nums bg-transparent focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => handleStepFreebieQty(idx, 1)}
                                className="w-8 h-9 flex items-center justify-center hover:bg-emerald-50 text-emerald-700 transition-colors cursor-pointer"
                                title="เพิ่มจำนวนของแถม"
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                            </div>
                            <span className="text-xs font-medium text-slate-500 min-w-[28px] truncate">
                              {fb.unit || 'ชิ้น'}
                            </span>
                          </div>
                        </div>

                        {/* Optional Note + Delete */}
                        <div className="md:col-span-4 pl-7 md:pl-0 flex items-center gap-2">
                          <input
                            type="text"
                            placeholder="เหตุผล เช่น โปร 10 แถม 1, แถมชิม"
                            value={fb.note || ''}
                            onChange={(e) => handleUpdateFreebieNote(idx, e.target.value)}
                            className="flex-1 min-w-0 h-9 px-3 text-xs bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 text-slate-700 placeholder:text-slate-400"
                          />
                          <button
                            type="button"
                            onClick={() => handleRemoveFreebie(idx)}
                            className="w-9 h-9 flex items-center justify-center text-slate-400 hover:text-rose-600 rounded-xl hover:bg-rose-50 transition-colors cursor-pointer shrink-0"
                            title="ลบรายการของแถมนี้"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Footer Row: Quick Add Another Freebie */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={handleAddFreebieRow}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-dashed border-emerald-400 bg-emerald-50/40 hover:bg-emerald-50 text-emerald-700 text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-4 h-4 shrink-0" />
                  <span>เพิ่มสินค้าแถมอีกรายการ</span>
                </button>
                <div className="text-xs sm:text-sm text-emerald-700 font-semibold tabular-nums text-right">
                  รวมของแถม {totalFreebieQuantity.toLocaleString()} ชิ้น · แถมฟรี
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Card 5: Price Summary & Payment Method */}
        <section className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-[#0F172A] flex items-center gap-2">
              <span className="w-6 h-6 rounded-lg bg-[#2563EB] text-white flex items-center justify-center text-xs font-bold shrink-0">
                5
              </span>
              <span>ราคารวมและสรุปยอดทั้งหมด</span>
            </h3>
            <span className="text-[11px] text-slate-500">คำนวณอัตโนมัติ</span>
          </div>

          <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
            <div className="bg-[#F8FAFC] p-3 rounded-xl border border-slate-200/80 text-center">
              <span className="text-[11px] text-slate-500 block mb-0.5">สินค้าที่ขาย</span>
              <span className="text-sm sm:text-base font-bold text-[#1D4ED8] tabular-nums">{totalQuantity.toLocaleString()} ชิ้น</span>
            </div>
            <div className="bg-emerald-50/60 p-3 rounded-xl border border-emerald-200/70 text-center">
              <span className="text-[11px] text-slate-500 block mb-0.5">สินค้าของแถม</span>
              <span className="text-sm sm:text-base font-bold text-emerald-700 tabular-nums">{totalFreebieQuantity.toLocaleString()} ชิ้น</span>
            </div>
            <div className="bg-blue-50/70 p-3 rounded-xl border border-blue-200/80 text-center">
              <span className="text-[11px] text-[#1D4ED8] font-semibold block mb-0.5">รวมทั้งหมด</span>
              <span className="text-sm sm:text-base font-extrabold text-[#0F172A] tabular-nums">{overallTotalQuantity.toLocaleString()} ชิ้น</span>
            </div>
          </div>

          <div className="bg-[#0F172A] text-white px-4 py-3.5 sm:px-5 sm:py-4 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
            <span className="text-xs sm:text-sm text-slate-300 font-medium">ยอดเงินสุทธิที่ต้องชำระ</span>
            <span className="text-2xl sm:text-3xl font-black tracking-tight tabular-nums text-white">
              ฿{(netAmount ?? 0).toLocaleString()}
            </span>
          </div>

          {/* Payment Method */}
          <div className="pt-3 border-t border-slate-100">
            <label className="block text-xs font-semibold text-slate-700 mb-2">
              วิธีชำระเงิน
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <label
                className={`flex items-center gap-2.5 p-3 rounded-xl border cursor-pointer transition-all text-xs sm:text-sm font-medium ${
                  paymentMethod === 'transfer'
                    ? 'bg-blue-50/80 border-[#2563EB] text-[#0F172A] ring-1 ring-[#2563EB]/20 font-semibold'
                    : 'border-slate-200 hover:bg-slate-50 text-slate-600 bg-white'
                }`}
              >
                <input
                  type="radio"
                  name="paymentMethod"
                  value="transfer"
                  checked={paymentMethod === 'transfer'}
                  onChange={() => setPaymentMethod('transfer')}
                  className="accent-[#2563EB]"
                />
                <Banknote className="w-4 h-4 text-[#2563EB] shrink-0" />
                <span>โอนเงินเข้าบัญชี</span>
              </label>
              <label
                className={`flex items-center gap-2.5 p-3 rounded-xl border cursor-pointer transition-all text-xs sm:text-sm font-medium ${
                  paymentMethod === 'cash'
                    ? 'bg-blue-50/80 border-[#2563EB] text-[#0F172A] ring-1 ring-[#2563EB]/20 font-semibold'
                    : 'border-slate-200 hover:bg-slate-50 text-slate-600 bg-white'
                }`}
              >
                <input
                  type="radio"
                  name="paymentMethod"
                  value="cash"
                  checked={paymentMethod === 'cash'}
                  onChange={() => setPaymentMethod('cash')}
                  className="accent-[#2563EB]"
                />
                <Banknote className="w-4 h-4 text-slate-600 shrink-0" />
                <span>เงินสด (ชำระปลายทาง)</span>
              </label>
            </div>
          </div>
        </section>

        {/* Card 6: Requested Delivery Date & Notes */}
        <section className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h3 className="text-sm font-bold text-[#0F172A] flex items-center gap-2">
              <span className="w-6 h-6 rounded-lg bg-[#2563EB]/10 text-[#2563EB] flex items-center justify-center text-xs font-bold shrink-0">
                6
              </span>
              <span>วันที่ต้องการสินค้า (กำหนดวันจัดส่ง)</span>
            </h3>
            <span className="text-[11px] font-semibold text-[#1D4ED8] bg-blue-50 px-2.5 py-0.5 rounded-full border border-blue-200/80 flex items-center gap-1">
              <CalendarDays className="w-3.5 h-3.5" />
              กำหนดวันรับสินค้า
            </span>
          </div>

          <MultiDropStopsEditor
            deliveryMode={deliveryMode}
            onDeliveryModeChange={setDeliveryMode}
            paymentCollectionMode={paymentCollectionMode}
            onPaymentCollectionModeChange={setPaymentCollectionMode}
            lumpSumStopNumber={lumpSumStopNumber}
            onLumpSumStopNumberChange={setLumpSumStopNumber}
            stops={multiDropStops}
            onStopsChange={setMultiDropStops}
            parentItems={selectedItems}
            parentFreebies={freebieItems}
            parentDiscount={Number(discount) || 0}
            paymentMethod={paymentMethod}
            primaryCustomer={{
              name: customerName,
              phone: customerPhone,
              address: [
                String(address || '').trim(),
                deliveryCity && !String(address || '').includes(deliveryCity) ? deliveryCity : '',
                deliveryPostalCode && !String(address || '').includes(deliveryPostalCode) ? deliveryPostalCode : '',
              ]
                .filter(Boolean)
                .join(' '),
              latitude,
              longitude,
              mapsUrl,
            }}
            defaultDeliveryDate={requestedDeliveryDate}
            customers={customers}
            requirePostalCode={isSalesMotocycleOrder}
          />

          {deliveryMode === 'single' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                เลือกวันที่ต้องการสินค้า <span className="text-rose-500">*</span>
              </label>
              <div className="relative">
                <Calendar className="w-4 h-4 text-[#2563EB] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="order-requested-delivery-date"
                  type="date"
                  required
                  value={requestedDeliveryDate}
                  onChange={(e) => setRequestedDeliveryDate(e.target.value)}
                  className="w-full pl-9 pr-3 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB] font-medium text-[#0F172A] tabular-nums cursor-pointer transition-colors"
                />
              </div>

              {/* Quick Date Presets */}
              <div className="flex items-center gap-1.5 mt-2 flex-wrap text-xs">
                <button
                  type="button"
                  onClick={() => setRequestedDeliveryDate(getTodayThailandDateIso())}
                  className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-blue-50 hover:text-[#1D4ED8] border border-slate-200/80 text-slate-600 font-medium transition-colors cursor-pointer"
                >
                  วันนี้
                </button>
                <button
                  type="button"
                  onClick={() => setRequestedDeliveryDate(getOffsetThailandDateIso(1))}
                  className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-blue-50 hover:text-[#1D4ED8] border border-slate-200/80 text-slate-600 font-medium transition-colors cursor-pointer"
                >
                  พรุ่งนี้
                </button>
                <button
                  type="button"
                  onClick={() => setRequestedDeliveryDate(getOffsetThailandDateIso(2))}
                  className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-blue-50 hover:text-[#1D4ED8] border border-slate-200/80 text-slate-600 font-medium transition-colors cursor-pointer"
                >
                  อีก 2 วัน
                </button>
                <button
                  type="button"
                  onClick={() => setRequestedDeliveryDate(getOffsetThailandDateIso(7))}
                  className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-blue-50 hover:text-[#1D4ED8] border border-slate-200/80 text-slate-600 font-medium transition-colors cursor-pointer"
                >
                  อีก 1 สัปดาห์
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                ช่วงเวลาจัดส่งที่สะดวก
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className={`p-2.5 rounded-xl border text-xs font-medium cursor-pointer flex items-center gap-1.5 transition-all ${deliveryTimeSlot === 'anytime' ? 'bg-blue-50 border-[#2563EB] text-[#1D4ED8] font-semibold' : 'border-slate-200 hover:bg-slate-50 text-slate-700'}`}>
                  <input
                    type="radio"
                    name="deliveryTimeSlot"
                    value="anytime"
                    checked={deliveryTimeSlot === 'anytime'}
                    onChange={() => setDeliveryTimeSlot('anytime')}
                    className="accent-[#2563EB]"
                  />
                  <span className="truncate">ตามรอบปกติ</span>
                </label>
                <label className={`p-2.5 rounded-xl border text-xs font-medium cursor-pointer flex items-center gap-1.5 transition-all ${deliveryTimeSlot === 'morning' ? 'bg-blue-50 border-[#2563EB] text-[#1D4ED8] font-semibold' : 'border-slate-200 hover:bg-slate-50 text-slate-700'}`}>
                  <input
                    type="radio"
                    name="deliveryTimeSlot"
                    value="morning"
                    checked={deliveryTimeSlot === 'morning'}
                    onChange={() => setDeliveryTimeSlot('morning')}
                    className="accent-[#2563EB]"
                  />
                  <span className="truncate">ช่วงเช้า (ก่อนเที่ยง)</span>
                </label>
                <label className={`p-2.5 rounded-xl border text-xs font-medium cursor-pointer flex items-center gap-1.5 transition-all ${deliveryTimeSlot === 'afternoon' ? 'bg-blue-50 border-[#2563EB] text-[#1D4ED8] font-semibold' : 'border-slate-200 hover:bg-slate-50 text-slate-700'}`}>
                  <input
                    type="radio"
                    name="deliveryTimeSlot"
                    value="afternoon"
                    checked={deliveryTimeSlot === 'afternoon'}
                    onChange={() => setDeliveryTimeSlot('afternoon')}
                    className="accent-[#2563EB]"
                  />
                  <span className="truncate">ช่วงบ่าย (13-17 น.)</span>
                </label>
                <label className={`p-2.5 rounded-xl border text-xs font-medium cursor-pointer flex items-center gap-1.5 transition-all ${deliveryTimeSlot === 'custom' ? 'bg-blue-50 border-[#2563EB] text-[#1D4ED8] font-semibold' : 'border-slate-200 hover:bg-slate-50 text-slate-700'}`}>
                  <input
                    type="radio"
                    name="deliveryTimeSlot"
                    value="custom"
                    checked={deliveryTimeSlot === 'custom'}
                    onChange={() => setDeliveryTimeSlot('custom')}
                    className="accent-[#2563EB]"
                  />
                  <span className="truncate">ระบุเวลาเฉพาะ</span>
                </label>
              </div>

              {deliveryTimeSlot === 'custom' && (
                <div className="mt-2 flex items-center gap-2">
                  <Clock className="w-4 h-4 text-slate-400" />
                  <input
                    type="time"
                    value={customDeliveryTime}
                    onChange={(e) => setCustomDeliveryTime(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-blue-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB] font-medium tabular-nums"
                    placeholder="เช่น 10:30"
                  />
                </div>
              )}
            </div>
          </div>
          )}

          {/* Bill Number (หมายเลขบิลสำหรับงานเซลล์และงานพ่วง) & Additional Notes */}
          <div className="pt-3.5 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label
                htmlFor="order-bill-number-input"
                className="block text-xs font-semibold text-slate-700 mb-1.5 flex items-center justify-between gap-2"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Receipt className="w-3.5 h-3.5 text-teal-600" />
                  <span>หมายเลขบิล (ถ้าออกบิลแล้ว)</span>
                </span>
                <span className="text-[11px] font-normal text-slate-400">
                  เว้นว่างเพื่อลงภายหลังได้
                </span>
              </label>
              <input
                id="order-bill-number-input"
                type="text"
                value={billNumber}
                onChange={(e) => setBillNumber(e.target.value)}
                placeholder="เช่น IV-6912001, INV-0045"
                className="w-full px-3.5 py-2.5 text-sm font-mono font-semibold border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-600 text-[#0F172A] transition-colors placeholder:font-sans placeholder:font-normal placeholder:text-slate-400"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                หากยังไม่เปิดบิล สามารถมาเพิ่มหมายเลขบิลภายหลังได้ที่ปุ่ม &ldquo;ออเดอร์ที่ต้องเปิดบิล&rdquo;
              </p>
            </div>

            <div>
              <label
                htmlFor="order-note-input"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                หมายเหตุ / เงื่อนไขจัดส่ง / รายละเอียดพิเศษ
              </label>
              <textarea
                id="order-note-input"
                rows={2}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="เช่น ส่งก่อนเที่ยง, วางสินค้าที่ป้อมรปภ., ขอใบกำกับภาษีเต็มรูป..."
                className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB] text-[#0F172A] transition-colors"
              />
            </div>
          </div>
        </section>

        {/* Card 7: Tax Invoice */}
        <section className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h3 className="text-sm font-bold text-[#0F172A] flex items-center gap-2">
              <span className="w-6 h-6 rounded-lg bg-[#2563EB]/10 text-[#2563EB] flex items-center justify-center text-xs font-bold shrink-0">
                7
              </span>
              <span>ติ๊กเลือกออกใบกำกับภาษี</span>
            </h3>
            {requireTaxInvoice && (
              <span className="text-xs font-semibold text-[#1D4ED8] bg-blue-50 px-2.5 py-0.5 rounded-full border border-blue-200 flex items-center gap-1">
                <Receipt className="w-3.5 h-3.5 text-[#2563EB]" />
                ขอใบกำกับภาษีเต็มรูป
              </span>
            )}
          </div>

          {/* Checkbox Row */}
          <div
            onClick={() => {
              const nextVal = !requireTaxInvoice;
              setRequireTaxInvoice(nextVal);
              if (nextVal) {
                if (!taxCompanyName) setTaxCompanyName(customerName);
                if (!taxAddress) setTaxAddress(address);
                if (!taxPhone) setTaxPhone(customerPhone);
              }
            }}
            className={`p-3.5 rounded-xl border transition-all cursor-pointer flex items-start gap-3 select-none ${
              requireTaxInvoice
                ? 'bg-blue-50/70 border-[#2563EB] ring-1 ring-[#2563EB]/20'
                : 'bg-[#F8FAFC] border-slate-200 hover:border-slate-300 hover:bg-slate-100/70'
            }`}
          >
            <div className="pt-0.5 shrink-0">
              <input
                type="checkbox"
                id="order-require-tax-invoice"
                checked={requireTaxInvoice}
                onChange={(e) => {
                  const nextVal = e.target.checked;
                  setRequireTaxInvoice(nextVal);
                  if (nextVal) {
                    if (!taxCompanyName) setTaxCompanyName(customerName);
                    if (!taxAddress) setTaxAddress(address);
                    if (!taxPhone) setTaxPhone(customerPhone);
                  }
                }}
                className="w-5 h-5 rounded-md border-slate-300 cursor-pointer accent-[#2563EB]"
                onClick={(e) => e.stopPropagation()}
              />
            </div>
            <div className="flex-1 min-w-0">
              <label
                htmlFor="order-require-tax-invoice"
                className="text-sm font-bold text-[#0F172A] cursor-pointer flex items-center gap-2 flex-wrap"
              >
                <span>ต้องการให้ออกใบกำกับภาษี (Tax Invoice)</span>
                {requireTaxInvoice && (
                  <span className="text-[10px] text-emerald-700 bg-emerald-100/80 px-2 py-0.2 rounded-full font-bold">
                    เลือกแล้ว
                  </span>
                )}
              </label>
              <p className="text-xs text-slate-500 mt-0.5">
                ทำเครื่องหมายถูกที่ช่องนี้หากลูกค้าต้องการใบกำกับภาษีเต็มรูป เพื่อให้ฝ่ายบัญชีและคลังสินค้าออกเอกสารพร้อมสินค้า
              </p>
            </div>
          </div>

          {/* Additional Tax Details Fields when Checked */}
          {requireTaxInvoice && (
            <div className="pt-3.5 border-t border-slate-100 space-y-3.5 animate-in fade-in duration-150">
              <div className="p-3 rounded-xl bg-blue-50/60 border border-blue-100 flex items-center gap-2 text-xs text-slate-700">
                <Receipt className="w-4 h-4 text-[#2563EB] shrink-0" />
                <span>
                  กรุณากรอกข้อมูลสำหรับออกใบกำกับภาษีให้ครบถ้วนถูกต้อง เพื่อความถูกต้องตามกฎหมายสรรพากร
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    ชื่อบริษัท / ผู้เสียภาษี / ร้านค้า <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={taxCompanyName}
                    onChange={(e) => setTaxCompanyName(e.target.value)}
                    placeholder="เช่น บจก. พลังงานไทย หรือ นายสมชาย ร่ำรวย"
                    className="w-full px-3.5 py-2.5 text-xs sm:text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB] font-medium text-[#0F172A]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    เลขประจำตัวผู้เสียภาษีอากร (13 หลัก)
                  </label>
                  <input
                    type="text"
                    maxLength={13}
                    value={taxId}
                    onChange={(e) => {
                      const digits = e.target.value.replace(/[^0-9]/g, '');
                      setTaxId(digits);
                    }}
                    placeholder="เช่น 0105558012345"
                    className="w-full px-3.5 py-2.5 text-xs sm:text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB] font-mono tabular-nums font-medium text-[#0F172A]"
                  />
                  {taxId && taxId.length !== 13 && (
                    <span className="text-[11px] text-amber-600 mt-1 block tabular-nums">
                      ระบุแล้ว {taxId.length}/13 หลัก
                    </span>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    ประเภทสาขา
                  </label>
                  <div className="flex items-center gap-4 pt-1">
                    <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer">
                      <input
                        type="radio"
                        name="taxBranchType"
                        value="headquarters"
                        checked={taxBranchType === 'headquarters'}
                        onChange={() => setTaxBranchType('headquarters')}
                        className="accent-[#2563EB]"
                      />
                      <span>สำนักงานใหญ่ (Head Office)</span>
                    </label>
                    <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer">
                      <input
                        type="radio"
                        name="taxBranchType"
                        value="branch"
                        checked={taxBranchType === 'branch'}
                        onChange={() => setTaxBranchType('branch')}
                        className="accent-[#2563EB]"
                      />
                      <span>สาขา</span>
                    </label>
                  </div>
                </div>

                {taxBranchType === 'branch' && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      รหัสสาขา / เลขที่สาขา
                    </label>
                    <input
                      type="text"
                      value={taxBranchNumber}
                      onChange={(e) => setTaxBranchNumber(e.target.value)}
                      placeholder="เช่น 00001 หรือ สาขาบางนา"
                      className="w-full px-3.5 py-2.5 text-xs sm:text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB] font-medium text-[#0F172A]"
                    />
                  </div>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5 flex-wrap gap-1">
                  <label className="block text-xs font-semibold text-slate-700">
                    ที่อยู่สำหรับออกใบกำกับภาษี
                  </label>
                  {address && (
                    <button
                      type="button"
                      onClick={() => setTaxAddress(address)}
                      className="text-[11px] text-[#2563EB] hover:text-[#1D4ED8] font-semibold cursor-pointer underline flex items-center gap-1"
                    >
                      <span>คัดลอกจากสถานที่จัดส่ง</span>
                    </button>
                  )}
                </div>
                <textarea
                  rows={2}
                  value={taxAddress}
                  onChange={(e) => setTaxAddress(e.target.value)}
                  placeholder="เลขที่ หมู่บ้าน/อาคาร ถนน แขวง/ตำบล เขต/อำเภอ จังหวัด รหัสไปรษณีย์"
                  className="w-full px-3.5 py-2.5 text-xs sm:text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB] text-[#0F172A]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    อีเมลสำหรับรับ e-Tax Invoice (ถ้ามี)
                  </label>
                  <input
                    type="email"
                    value={taxEmail}
                    onChange={(e) => setTaxEmail(e.target.value)}
                    placeholder="accountant@company.com"
                    className="w-full px-3.5 py-2.5 text-xs sm:text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB] text-[#0F172A]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    เบอร์โทรติดต่อสำหรับใบกำกับภาษี
                  </label>
                  <input
                    type="tel"
                    value={taxPhone}
                    onChange={(e) => setTaxPhone(e.target.value)}
                    placeholder="เช่น 02-123-4567 หรือ 081-234-5678"
                    className="w-full px-3.5 py-2.5 text-xs sm:text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB] text-[#0F172A] tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  หมายเหตุเพิ่มเติมสำหรับใบกำกับภาษี
                </label>
                <input
                  type="text"
                  value={taxNote}
                  onChange={(e) => setTaxNote(e.target.value)}
                  placeholder="เช่น ส่งใบกำกับภาษีพร้อมสินค้า, แนบใบเสนอราคาด้วย"
                  className="w-full px-3.5 py-2.5 text-xs sm:text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB] text-[#0F172A]"
                />
              </div>
            </div>
          )}
        </section>

        {/* Standalone Bottom Submit Action Card */}
        <div className="bg-white p-4 sm:px-5 sm:py-4 rounded-2xl border border-slate-200/80 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center justify-between sm:block">
            <span className="text-xs text-slate-500 block">
              ยอดสุทธิ ({overallTotalQuantity.toLocaleString()} ชิ้น)
            </span>
            <span className="text-lg sm:text-xl font-extrabold text-[#0F172A] tabular-nums">
              ฿{(netAmount ?? 0).toLocaleString()}
            </span>
          </div>

          <div className="flex flex-col-reverse sm:flex-row items-center gap-2 sm:gap-3">
            <button
              id="btn-cancel-new-order"
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="w-full sm:w-auto px-5 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 font-semibold text-sm transition-colors cursor-pointer"
            >
              ยกเลิก
            </button>

            <button
              id="btn-submit-new-order"
              type="submit"
              disabled={isSubmitting}
              className="w-full sm:w-auto px-6 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold text-sm shadow-xs active:scale-[0.98] transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>กำลังบันทึกข้อมูล...</span>
                </>
              ) : editingOrder ? (
                <>
                  <Check className="w-4 h-4" />
                  <span>บันทึกออเดอร์</span>
                </>
              ) : (
                <>
                  <Send className="w-4 h-4" />
                  <span>บันทึกออเดอร์</span>
                </>
              )}
            </button>
          </div>
        </div>
      </form>

      {/* Confirmation Modal */}
      {showConfirmModal && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-900/70 gpu-layer animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden flex flex-col max-h-[90vh]" onClick={(e) => e.stopPropagation()}>
            <div className="p-4 border-b border-slate-100 bg-[#0F172A] text-white flex justify-between items-center shrink-0">
              <h3 className="font-bold flex items-center gap-2">
                <CheckCircle2 className="w-5 h-5" />
                ยืนยันการบันทึกออเดอร์
              </h3>
              <button
                onClick={() => setShowConfirmModal(false)}
                className="text-white/80 hover:text-white p-1 rounded-lg hover:bg-white/10"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            
            <div className="p-5 overflow-y-auto space-y-4">
              <div className="space-y-1">
                <span className="text-xs font-semibold text-slate-500">ชื่อลูกค้า</span>
                <p className="text-sm font-bold text-slate-800">{String(customerName || '').trim()}</p>
              </div>
              
              <div>
                <span className="text-xs font-semibold text-slate-500 mb-1 block">รายการสินค้า ({overallTotalQuantity} ชิ้น)</span>
                <div className="bg-slate-50 rounded-lg p-2.5 border border-slate-200 text-sm space-y-2">
                  {selectedItems.map((item, idx) => (
                    <div key={idx} className="flex justify-between items-start gap-2">
                      <span className="text-slate-700 leading-tight">
                        {item.name} <span className="text-xs text-blue-600">x{item.quantity} {item.unit || 'ชิ้น'}</span>
                      </span>
                      <span className="font-semibold text-slate-800 shrink-0">฿{(item.subtotal ?? 0).toLocaleString()}</span>
                    </div>
                  ))}
                  {validFreebiesForSummary.map((item, idx) => (
                    <div key={`free-${idx}`} className="flex justify-between items-start gap-2">
                      <span className="text-emerald-700 leading-tight flex items-center gap-1">
                        <Gift className="w-3 h-3" /> {item.name} <span className="text-xs font-bold bg-emerald-100 px-1 rounded-sm">x{item.quantity} {item.unit || 'ชิ้น'}</span>
                      </span>
                      <span className="font-semibold text-emerald-700 shrink-0">ฟรี</span>
                    </div>
                  ))}
                </div>
              </div>
              
              <div className="flex justify-between items-center p-3 rounded-lg bg-blue-50 border border-blue-100">
                <span className="text-sm font-bold text-blue-900">ยอดเงินรวมสุทธิ</span>
                <span className="text-xl font-black text-blue-700">฿{(netAmount ?? 0).toLocaleString()}</span>
              </div>
              
              {deliveryMode === 'multi_drop' && multiDropStops.length >= 2 ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-indigo-900 flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-indigo-600" />
                      <span>ส่งหลายจุด ({multiDropStops.length} จุด)</span>
                    </span>
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200">
                      {paymentCollectionMode === 'split'
                        ? 'แยกเก็บเงินแต่ละจุด'
                        : `เก็บเงินรวมที่จุด ${lumpSumStopNumber}`}
                    </span>
                  </div>
                  <div className="space-y-1.5 max-h-40 overflow-y-auto pr-0.5">
                    {buildOrderDeliveryStopsFromDrafts(
                      multiDropStops,
                      editingOrder?.orderNumber || '',
                      selectedItems,
                      validFreebiesForSummary,
                      Number(discount) || 0,
                      paymentCollectionMode,
                      lumpSumStopNumber
                    ).map((st) => (
                      <div
                        key={st.id}
                        className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-slate-800">
                            จุดที่ {st.stopNumber}: {st.recipientName || customerName}
                          </span>
                          <span className="text-[11px] font-semibold text-blue-700 tabular-nums">
                            {st.deliveryPlanDate
                              ? new Date(st.deliveryPlanDate).toLocaleDateString('th-TH')
                              : '-'}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 line-clamp-1">{st.address}</p>
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="text-slate-600">
                            {st.items.reduce((s, it) => s + it.quantity, 0) +
                              (st.freebies || []).reduce((s, fb) => s + fb.quantity, 0)}{' '}
                            หน่วย
                          </span>
                          <span className="font-bold text-emerald-700 tabular-nums">
                            {paymentCollectionMode === 'lump_sum' && !st.isPaymentCollector
                              ? `฿0 (เก็บรวมที่จุด ${lumpSumStopNumber})`
                              : `เก็บ ฿${st.collectAmount.toLocaleString()}`}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <span className="text-xs font-semibold text-slate-500">วันที่จัดส่ง</span>
                    <p className="text-sm font-semibold text-slate-800 flex items-center gap-1">
                      <CalendarDays className="w-3.5 h-3.5 text-blue-600" />
                      {requestedDeliveryDate ? new Date(requestedDeliveryDate).toLocaleDateString('th-TH') : '-'}
                    </p>
                  </div>
                  <div className="space-y-1">
                    <span className="text-xs font-semibold text-slate-500">รอบการจัดส่ง / หมายเหตุ</span>
                    <p className="text-sm text-slate-800 line-clamp-2">
                      {buildNoteWithPaymentLabel(note, paymentMethod)}
                    </p>
                  </div>
                </div>
              )}

              {/* Bill Number Info in Confirmation */}
              <div className="p-2.5 rounded-lg border text-xs flex items-center justify-between gap-2 bg-slate-50 border-slate-200">
                <span className="font-semibold text-slate-600 flex items-center gap-1.5">
                  <Receipt className="w-4 h-4 text-teal-600" />
                  <span>หมายเลขบิล:</span>
                </span>
                {billNumber.trim() ? (
                  <span className="font-mono font-bold text-teal-800 bg-teal-50 border border-teal-200 px-2 py-0.5 rounded-md">
                    {billNumber.trim()}
                  </span>
                ) : (
                  <span className="text-amber-700 font-medium">รอเปิดบิล (เพิ่มภายหลังได้)</span>
                )}
              </div>

              {/* Tax Invoice Info in Confirmation */}
              <div className="p-2.5 rounded-lg border text-xs flex items-center justify-between gap-2 bg-slate-50 border-slate-200">
                <span className="font-semibold text-slate-600 flex items-center gap-1.5">
                  <Receipt className="w-4 h-4 text-slate-500" />
                  <span>การออกใบกำกับภาษี:</span>
                </span>
                {requireTaxInvoice ? (
                  <span className="font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-md text-right">
                    ต้องการ ({taxCompanyName || customerName}{taxId ? ` • ${taxId}` : ''})
                  </span>
                ) : (
                  <span className="text-slate-500">
                    ไม่ออกใบกำกับภาษี
                  </span>
                )}
              </div>
            </div>
            
            <div className="p-4 border-t border-slate-100 bg-slate-50 flex gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowConfirmModal(false)}
                disabled={isSubmitting}
                className="flex-1 px-4 py-2 bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 font-medium transition-colors cursor-pointer"
              >
                แก้ไข
              </button>
              <button
                type="button"
                onClick={executeSubmit}
                disabled={isSubmitting}
                className="flex-[2] px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 font-bold flex justify-center items-center gap-2 transition-colors shadow-sm cursor-pointer"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    กำลังบันทึก...
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    ยืนยันบันทึกออเดอร์
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
