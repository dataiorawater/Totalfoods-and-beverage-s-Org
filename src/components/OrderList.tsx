import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { OnlineDeliveryPodRecord, Order, OrderStatus, StaffUser } from '../types';
import {
  formatThaiDateShort,
  getOffsetThailandDateIso,
  getThailandDateIso,
  getTodayThailandDateIso,
} from '../utils/dateUtils';
import {
  getDataScope,
  getUserSalesDivisionsLabel,
  hasPermission,
  isOrderInUserSalesScope,
  matchesStaffRecordIdentity,
  userHasSalesDivision,
} from '../services/permissions';
import {
  SalesOrderReceivable,
  extractParentOrderNumber,
  fetchAllReceivables,
  loadLocalReceivablesCache,
  normalizeReceivableOrderKey,
  subscribeReceivablesRealtime,
} from '../services/salesReceivablesService';
import { loadLocalOnlineDeliveryPods } from '../services/googleSheets';
import {
  AlertCircle,
  Search,
  CheckCircle2,
  Clock,
  Truck,
  XCircle,
  Calendar,
  User,
  Users,
  Package,
  MapPin,
  Banknote,
  Plus,
  X,
  Store,
  ChevronRight,
  Receipt,
  ListOrdered,
} from 'lucide-react';
import { BrandLogo } from './BrandLogo';

interface OrderListProps {
  orders: Order[];
  currentUser: StaffUser;
  onSelectOrder: (order: Order) => void;
  onUpdateStatus: (orderId: string, newStatus: OrderStatus) => void;
  onOpenNewOrder: () => void;
  onOpenBillingQueue?: () => void;
  pendingBillCount?: number;
}


interface DeliveredOrderPaymentSummary {
  bucket: 'unpaid' | 'paid';
  subStatus: 'unpaid' | 'partial' | 'paid';
  expectedAmount: number;
  paidAmount: number;
  remainingAmount: number;
  unpaidReason: string;
  lastPaymentMethod: '' | 'cash' | 'transfer';
}

const roundCurrency = (val: number): number =>
  Math.round((Number.isFinite(val) ? val : 0) * 100) / 100;

export const OrderList: React.FC<OrderListProps> = React.memo(({
  orders,
  currentUser,
  onSelectOrder,
  onOpenNewOrder,
  onOpenBillingQueue,
  pendingBillCount,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [dateFilter, setDateFilter] = useState<string>('all');
  const [salespersonFilter, setSalespersonFilter] = useState<string>('all');
  const [ownerViewMode, setOwnerViewMode] = useState<'team' | 'mine'>('mine');
  const [visibleCount, setVisibleCount] = useState<number>(25);
  const [receivables, setReceivables] = useState<SalesOrderReceivable[]>(() =>
    loadLocalReceivablesCache()
  );
  const [localPods] = useState<OnlineDeliveryPodRecord[]>(() =>
    loadLocalOnlineDeliveryPods()
  );

  // Load & subscribe to real-time payment receivables for delivered sales orders
  const loadReceivables = useCallback(async () => {
    try {
      const res = await fetchAllReceivables();
      if (!res.schemaMissing && Array.isArray(res.items)) {
        setReceivables(res.items);
      }
    } catch {
      // keep cached receivables on transient network errors
    }
  }, []);

  useEffect(() => {
    void loadReceivables();
    const unsub = subscribeReceivablesRealtime(() => {
      void loadReceivables();
    });
    return unsub;
  }, [loadReceivables]);

  // Lock default order list view to logged-in user's own orders when switching user/role
  useEffect(() => {
    setOwnerViewMode('mine');
    setSalespersonFilter('all');
  }, [currentUser.id, currentUser.name]);

  // Reset pagination when filters change
  useEffect(() => {
    setVisibleCount(25);
  }, [searchTerm, statusFilter, dateFilter, salespersonFilter, ownerViewMode]);

  // 1. Scope orders strictly according to user's sales data scope ('own' | 'team' | 'all')
  const salesScope = getDataScope(currentUser, 'sales');
  const isOwnScope = salesScope === 'own';
  const isTeamScope = salesScope === 'team';
  const isSalesMotocycleRole =
    userHasSalesDivision(currentUser, 'motorcycle') &&
    !userHasSalesDivision(currentUser, 'preorder');
  const divisionLabel = getUserSalesDivisionsLabel(currentUser);

  const scopeAuthorizedOrders = useMemo(() => {
    if (salesScope === 'all') return orders;
    return orders.filter((ord) => isOrderInUserSalesScope(currentUser, ord));
  }, [orders, currentUser, salesScope]);

  const myOwnOrders = useMemo(() => {
    return scopeAuthorizedOrders.filter((ord) =>
      matchesStaffRecordIdentity(currentUser, {
        id: ord.salespersonId,
        name: ord.salespersonName,
        email: ord.salespersonEmail,
      })
    );
  }, [scopeAuthorizedOrders, currentUser]);

  const baseOrders = useMemo(() => {
    if (isOwnScope || ownerViewMode === 'mine') {
      return myOwnOrders;
    }
    return scopeAuthorizedOrders;
  }, [isOwnScope, ownerViewMode, myOwnOrders, scopeAuthorizedOrders]);

  // Orders scoped to the currently active salesperson selection (used for consistent tab counts)
  const salespersonScopedOrders = useMemo(() => {
    if (!isOwnScope && ownerViewMode !== 'mine' && salespersonFilter !== 'all') {
      return baseOrders.filter((ord) => {
        const ordKey = String(ord.salespersonId || ord.salespersonName || '').trim();
        return ordKey === salespersonFilter || ord.salespersonName === salespersonFilter;
      });
    }
    return baseOrders;
  }, [baseOrders, isOwnScope, ownerViewMode, salespersonFilter]);

  // Index active receivables and POD payment outcomes by orderNumber & parentOrderNumber
  const orderPaymentSummaryMap = useMemo(() => {
    const recByKey = new Map<string, SalesOrderReceivable[]>();
    for (const rec of receivables) {
      if (rec.paymentStatus === 'voided') continue;
      const keys = new Set<string>();
      const k1 = normalizeReceivableOrderKey(rec.orderKey);
      const k2 = normalizeReceivableOrderKey(rec.parentOrderNumber);
      if (k1) keys.add(k1);
      if (k2) keys.add(k2);
      keys.forEach((k) => {
        const list = recByKey.get(k);
        if (list) {
          if (!list.some((existing) => existing.orderKey === rec.orderKey)) {
            list.push(rec);
          }
        } else {
          recByKey.set(k, [rec]);
        }
      });
    }

    const podByKey = new Map<string, OnlineDeliveryPodRecord[]>();
    for (const pod of localPods) {
      if (pod.status !== 'completed') continue;
      if (pod.paymentCollectionStatus !== 'collected' && pod.paymentCollectionStatus !== 'unpaid') {
        continue;
      }
      const keys = new Set<string>();
      const k1 = normalizeReceivableOrderKey(pod.orderNumber);
      const k2 = normalizeReceivableOrderKey(extractParentOrderNumber(pod.orderNumber));
      if (k1) keys.add(k1);
      if (k2) keys.add(k2);
      keys.forEach((k) => {
        const list = podByKey.get(k);
        if (list) list.push(pod);
        else podByKey.set(k, [pod]);
      });
    }

    const map = new Map<string, DeliveredOrderPaymentSummary>();

    for (const ord of scopeAuthorizedOrders) {
      if (ord.status === 'cancelled') continue;

      const lookupKeys = [
        normalizeReceivableOrderKey(ord.orderNumber),
        normalizeReceivableOrderKey(ord.id),
      ].filter(Boolean);

      const matchedRecMap = new Map<string, SalesOrderReceivable>();
      for (const k of lookupKeys) {
        const list = recByKey.get(k);
        if (list) {
          for (const rec of list) {
            matchedRecMap.set(rec.orderKey, rec);
          }
        }
      }
      const matchedRecs = Array.from(matchedRecMap.values());

      // Require that the order has actually been delivered (completed or has a recorded delivery receivable)
      const isDelivered = ord.status === 'completed' || matchedRecs.length > 0;
      if (!isDelivered) continue;

      if (matchedRecs.length > 0) {
        const expectedAmount = roundCurrency(
          matchedRecs.reduce((sum, r) => sum + Number(r.expectedAmount || 0), 0)
        );
        const paidAmount = roundCurrency(
          matchedRecs.reduce((sum, r) => sum + Number(r.paidAmount || 0), 0)
        );
        const remainingAmount = roundCurrency(
          matchedRecs.reduce((sum, r) => sum + Number(r.remainingAmount || 0), 0)
        );
        const hasUnpaid =
          matchedRecs.some((r) => r.paymentStatus === 'unpaid' || r.paymentStatus === 'partial') ||
          remainingAmount > 0.005;

        const unpaidReason =
          matchedRecs.map((r) => String(r.unpaidReason || '').trim()).find(Boolean) || '';
        const lastPaymentMethod =
          matchedRecs.map((r) => r.lastPaymentMethod).find((m) => m === 'cash' || m === 'transfer') ||
          '';

        map.set(ord.id, {
          bucket: hasUnpaid ? 'unpaid' : 'paid',
          subStatus: hasUnpaid ? (paidAmount > 0.005 ? 'partial' : 'unpaid') : 'paid',
          expectedAmount: expectedAmount > 0 ? expectedAmount : roundCurrency(ord.netAmount ?? 0),
          paidAmount,
          remainingAmount: hasUnpaid ? remainingAmount : 0,
          unpaidReason,
          lastPaymentMethod,
        });
        continue;
      }

      // Secondary fallback from completed POD records (when receivable table isn't synced yet)
      const matchedPods: OnlineDeliveryPodRecord[] = [];
      for (const k of lookupKeys) {
        const list = podByKey.get(k);
        if (list) matchedPods.push(...list);
      }

      if (matchedPods.length > 0) {
        const unpaidPod = matchedPods.find((p) => p.paymentCollectionStatus === 'unpaid');
        const netAmt = roundCurrency(ord.netAmount ?? 0);
        if (unpaidPod) {
          map.set(ord.id, {
            bucket: 'unpaid',
            subStatus: 'unpaid',
            expectedAmount: netAmt,
            paidAmount: 0,
            remainingAmount: netAmt,
            unpaidReason: String(unpaidPod.paymentUnpaidReason || '').trim(),
            lastPaymentMethod: '',
          });
        } else {
          const collectedPod = matchedPods.find((p) => p.paymentCollectionStatus === 'collected');
          map.set(ord.id, {
            bucket: 'paid',
            subStatus: 'paid',
            expectedAmount: netAmt,
            paidAmount: netAmt,
            remainingAmount: 0,
            unpaidReason: '',
            lastPaymentMethod:
              collectedPod?.paymentCollectedMethod === 'cash' ||
              collectedPod?.paymentCollectedMethod === 'transfer'
                ? collectedPod.paymentCollectedMethod
                : '',
          });
        }
      }
    }

    return map;
  }, [receivables, localPods, scopeAuthorizedOrders]);

  // Extract distinct salespersons strictly within authorized scope
  const distinctSalespersons = useMemo(() => {
    const map = new Map<string, string>();
    scopeAuthorizedOrders.forEach((o) => {
      const key = String(o.salespersonId || o.salespersonName || '').trim();
      const label = String(o.salespersonName || o.salespersonId || '').trim();
      if (key && label) {
        map.set(key, label);
      }
    });
    return Array.from(map.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'th'));
  }, [scopeAuthorizedOrders]);

  // 2. Filter by search, status / payment tab, and date
  const filteredOrders = useMemo(() => {
    return salespersonScopedOrders.filter((ord) => {
      // Status / Delivered payment filter
      if (statusFilter === 'payment_unpaid') {
        const summary = orderPaymentSummaryMap.get(ord.id);
        if (!summary || summary.bucket !== 'unpaid') return false;
      } else if (statusFilter === 'payment_paid') {
        const summary = orderPaymentSummaryMap.get(ord.id);
        if (!summary || summary.bucket !== 'paid') return false;
      } else if (statusFilter !== 'all' && ord.status !== statusFilter) {
        return false;
      }

      // Date filter (strict Thailand UTC+7 calendar date comparison)
      if (dateFilter !== 'all') {
        const ordIso = getThailandDateIso(ord.createdAt);
        if (!ordIso) return false;
        const todayIso = getTodayThailandDateIso();
        if (dateFilter === 'today') {
          if (ordIso !== todayIso) return false;
        } else if (dateFilter === 'yesterday') {
          const yesterdayIso = getOffsetThailandDateIso(-1);
          if (ordIso !== yesterdayIso) return false;
        } else if (dateFilter === 'this_month') {
          if (!ordIso.startsWith(todayIso.slice(0, 7))) return false;
        }
      }

      // Search query (order number, bill number, customer name, phone, items)
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase().trim();
        const matchNumber = String(ord.orderNumber || '').toLowerCase().includes(q);
        const matchBill = String(ord.billNumber || '').toLowerCase().includes(q);
        const matchCust = String(ord.customerName || '').toLowerCase().includes(q);
        const matchPhone = String(ord.customerPhone || '').includes(q);
        const matchSales = String(ord.salespersonName || '').toLowerCase().includes(q);
        const matchItem = (ord.items || []).some((it) => String(it.name || '').toLowerCase().includes(q));
        if (!matchNumber && !matchBill && !matchCust && !matchPhone && !matchSales && !matchItem) return false;
      }

      return true;
    });
  }, [salespersonScopedOrders, statusFilter, orderPaymentSummaryMap, dateFilter, searchTerm]);

  // Status Badge Component
  const getStatusBadge = (status: OrderStatus, size: 'sm' | 'base' = 'sm') => {
    const sizeClasses =
      size === 'base'
        ? 'px-3 py-1 text-xs sm:text-sm gap-1.5'
        : 'px-2.5 py-0.5 text-xs gap-1';

    switch (status) {
      case 'pending':
        return (
          <span
            className={`inline-flex items-center font-bold rounded-full bg-amber-500 text-white shadow-sm shrink-0 whitespace-nowrap ${sizeClasses}`}
          >
            <Clock className="w-3.5 h-3.5 text-amber-50 shrink-0" />
            <span>รอจัดส่ง</span>
          </span>
        );
      case 'confirmed':
        return (
          <span
            className={`inline-flex items-center font-bold rounded-full bg-blue-600 text-white shadow-sm shrink-0 whitespace-nowrap ${sizeClasses}`}
          >
            <CheckCircle2 className="w-3.5 h-3.5 text-blue-100 shrink-0" />
            <span>ยืนยันแล้ว</span>
          </span>
        );
      case 'delivering':
        return (
          <span
            className={`inline-flex items-center font-bold rounded-full bg-blue-500 text-white shadow-sm shrink-0 whitespace-nowrap ${sizeClasses}`}
          >
            <Truck className="w-3.5 h-3.5 text-blue-50 shrink-0 animate-pulse" />
            <span>กำลังจัดส่ง</span>
          </span>
        );
      case 'completed':
        return (
          <span
            className={`inline-flex items-center font-bold rounded-full bg-emerald-500 text-white shadow-sm shrink-0 whitespace-nowrap ${sizeClasses}`}
          >
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-50 shrink-0" />
            <span>ส่งมอบสำเร็จ</span>
          </span>
        );
      case 'cancelled':
        return (
          <span
            className={`inline-flex items-center font-bold rounded-full bg-rose-500 text-white shadow-sm shrink-0 whitespace-nowrap ${sizeClasses}`}
          >
            <XCircle className="w-3.5 h-3.5 text-rose-50 shrink-0" />
            <span>ยกเลิก</span>
          </span>
        );
    }
  };

  // Status & delivered payment counts (strictly scoped to active salesperson / scope)
  const pendingCount = useMemo(
    () => salespersonScopedOrders.filter((o) => o.status === 'pending').length,
    [salespersonScopedOrders]
  );
  const deliveringCount = useMemo(
    () => salespersonScopedOrders.filter((o) => o.status === 'delivering').length,
    [salespersonScopedOrders]
  );
  const completedCount = useMemo(
    () => salespersonScopedOrders.filter((o) => o.status === 'completed').length,
    [salespersonScopedOrders]
  );
  const unpaidDeliveredCount = useMemo(
    () =>
      salespersonScopedOrders.filter(
        (o) => orderPaymentSummaryMap.get(o.id)?.bucket === 'unpaid'
      ).length,
    [salespersonScopedOrders, orderPaymentSummaryMap]
  );
  const paidDeliveredCount = useMemo(
    () =>
      salespersonScopedOrders.filter(
        (o) => orderPaymentSummaryMap.get(o.id)?.bucket === 'paid'
      ).length,
    [salespersonScopedOrders, orderPaymentSummaryMap]
  );
  const cancelledCount = useMemo(
    () => salespersonScopedOrders.filter((o) => o.status === 'cancelled').length,
    [salespersonScopedOrders]
  );

  // Financial summary for active unpaid/paid tab
  const paymentTabTotals = useMemo(() => {
    if (statusFilter !== 'payment_unpaid' && statusFilter !== 'payment_paid') {
      return null;
    }
    let totalRemaining = 0;
    let totalPaid = 0;
    let totalExpected = 0;
    for (const ord of filteredOrders) {
      const info = orderPaymentSummaryMap.get(ord.id);
      if (!info) continue;
      totalRemaining += info.remainingAmount;
      totalPaid += info.paidAmount;
      totalExpected += info.expectedAmount;
    }
    return {
      count: filteredOrders.length,
      totalRemaining: roundCurrency(totalRemaining),
      totalPaid: roundCurrency(totalPaid),
      totalExpected: roundCurrency(totalExpected),
    };
  }, [statusFilter, filteredOrders, orderPaymentSummaryMap]);

  const canCreateOrder = hasPermission(currentUser, 'orders:create');

  return (
    <div className="space-y-4 max-w-full overflow-hidden">
      {/* Page Header & New Order Button */}
      <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/80 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl page-header-icon flex items-center justify-center shrink-0">
            <ListOrdered className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900 leading-tight">
              รายการออเดอร์
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              {isOwnScope || ownerViewMode === 'mine'
                ? `แสดง ${filteredOrders.length.toLocaleString()} จาก ${baseOrders.length.toLocaleString()} รายการเฉพาะของคุณ (${currentUser.name})${isSalesMotocycleRole ? ' (Total_DB_Online)' : ''}`
                : isTeamScope
                  ? `แสดง ${filteredOrders.length.toLocaleString()} จาก ${baseOrders.length.toLocaleString()} รายการทั้งหมดในทีม${divisionLabel ? ` ${divisionLabel}` : ''}${isSalesMotocycleRole ? ' (Total_DB_Online)' : ''}`
                  : isSalesMotocycleRole
                    ? `แสดง ${filteredOrders.length.toLocaleString()} จาก ${baseOrders.length.toLocaleString()} รายการ (ดึงข้อมูลจาก Total_DB_Online)`
                    : `แสดง ${filteredOrders.length.toLocaleString()} จาก ${baseOrders.length.toLocaleString()} รายการทั้งหมดในระบบ`}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          {onOpenBillingQueue && (
            <button
              id="btn-orders-pending-bills"
              type="button"
              onClick={onOpenBillingQueue}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 bg-white hover:bg-teal-50 text-[#0F766E] border border-teal-300 text-xs sm:text-sm font-bold rounded-xl transition-all cursor-pointer shrink-0 tabular-nums"
            >
              <Receipt className="w-4 h-4 shrink-0" />
              <span>ออเดอร์ที่ต้องเปิดบิล</span>
              {typeof pendingBillCount === 'number' && pendingBillCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-md bg-amber-500 text-white text-[10px] font-extrabold leading-none">
                  {pendingBillCount.toLocaleString()}
                </span>
              )}
            </button>
          )}

          {canCreateOrder && (
            <button
              id="btn-orders-top-new-order"
              type="button"
              onClick={onOpenNewOrder}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-bold rounded-xl shadow-md shadow-blue-600/20 transition-all cursor-pointer shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>ลงออเดอร์ใหม่</span>
            </button>
          )}
        </div>
      </div>

      {/* Top Filter & Search Controls */}
      <div className="bg-white p-2.5 sm:p-4 rounded-2xl border border-slate-200/80 shadow-xs space-y-2.5">
        {/* My Orders vs Team/All Orders Switcher */}
        {!isOwnScope && (
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
            <div className="grid grid-cols-2 sm:inline-flex items-center p-1 bg-slate-100 rounded-xl gap-1 w-full sm:w-auto max-w-full">
              <button
                type="button"
                onClick={() => setOwnerViewMode('team')}
                className={`min-w-0 flex-1 sm:flex-none inline-flex items-center justify-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1.5 rounded-lg text-[11px] sm:text-xs font-bold transition-all cursor-pointer ${
                  ownerViewMode === 'team'
                    ? 'bg-white text-blue-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Users className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">
                  {isTeamScope
                    ? divisionLabel
                      ? `ทีม ${divisionLabel}`
                      : 'ออเดอร์ทั้งทีม'
                    : 'ออเดอร์ทั้งหมด'}
                </span>
                <span
                  className={`text-[10px] px-1.5 py-0.5 rounded-full font-extrabold tabular-nums shrink-0 ${
                    ownerViewMode === 'team'
                      ? 'bg-blue-50 text-blue-700'
                      : 'bg-slate-200/80 text-slate-600'
                  }`}
                >
                  {scopeAuthorizedOrders.length.toLocaleString()}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOwnerViewMode('mine');
                  setSalespersonFilter('all');
                }}
                className={`min-w-0 flex-1 sm:flex-none inline-flex items-center justify-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1.5 rounded-lg text-[11px] sm:text-xs font-bold transition-all cursor-pointer ${
                  ownerViewMode === 'mine'
                    ? 'bg-white text-blue-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <User className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">ของฉัน</span>
                <span
                  className={`text-[10px] px-1.5 py-0.5 rounded-full font-extrabold tabular-nums shrink-0 ${
                    ownerViewMode === 'mine'
                      ? 'bg-blue-50 text-blue-700'
                      : 'bg-slate-200/80 text-slate-600'
                  }`}
                >
                  {myOwnOrders.length.toLocaleString()}
                </span>
              </button>
            </div>
            {isTeamScope && (
              <span className="text-[11px] font-semibold text-slate-500">
                ขอบเขตข้อมูล: เฉพาะทีม{divisionLabel ? ` ${divisionLabel}` : 'ของคุณ'}
              </span>
            )}
          </div>
        )}

        {/* Search Bar & Dropdowns Row */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          {/* Search Bar */}
          <div className="relative flex-1 min-w-0">
            <input
              id="search-orders-input"
              type="text"
              placeholder="ค้นหาชื่อลูกค้า, เบอร์โทร, เลขออเดอร์, หมายเลขบิล..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-8 sm:pl-9 pr-8 py-1.5 sm:py-2 text-xs sm:text-sm bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-colors shadow-2xs placeholder:text-slate-400"
            />
            <Search className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-slate-400 absolute left-2.5 sm:left-3 top-2.5 sm:top-2.5 pointer-events-none" />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                className="absolute right-2 top-2 sm:top-2 p-0.5 text-slate-400 hover:text-slate-600 rounded-md cursor-pointer transition-colors"
                title="ล้างคำค้นหา"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Filter Dropdowns (Date & Salesperson) */}
          <div className="flex items-center gap-1.5 w-full sm:w-auto min-w-0 shrink-0">
            {/* Date Filter */}
            <div className="relative flex-1 min-w-0 sm:w-40">
              <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <select
                id="filter-date-select"
                value={dateFilter}
                onChange={(e) => setDateFilter(e.target.value)}
                className="w-full min-w-0 pl-8 pr-2.5 py-1.5 sm:py-2 text-xs sm:text-sm bg-slate-50 border border-slate-200 rounded-xl text-slate-700 font-medium cursor-pointer focus:ring-2 focus:ring-blue-500 focus:bg-white shadow-2xs truncate"
              >
                <option value="all">ทุกช่วงเวลา</option>
                <option value="today">วันนี้</option>
                <option value="yesterday">เมื่อวาน</option>
                <option value="this_month">เดือนนี้</option>
              </select>
            </div>

            {/* Team / Company Salesperson Filter */}
            {!isOwnScope && ownerViewMode !== 'mine' && (
              <div className="relative flex-1 min-w-0 sm:w-48">
                <User className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <select
                  id="filter-sales-select"
                  value={salespersonFilter}
                  onChange={(e) => setSalespersonFilter(e.target.value)}
                  className="w-full min-w-0 pl-8 pr-2.5 py-1.5 sm:py-2 text-xs sm:text-sm bg-slate-50 border border-slate-200 rounded-xl text-slate-700 font-medium cursor-pointer focus:ring-2 focus:ring-blue-500 focus:bg-white shadow-2xs truncate"
                >
                  <option value="all">
                    {isTeamScope
                      ? `ทุกคนในทีม (${scopeAuthorizedOrders.length})`
                      : `เซลล์ทุกคน (${scopeAuthorizedOrders.length})`}
                  </option>
                  {distinctSalespersons.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </div>

        {/* Status Filter: Compact, horizontally scrollable on mobile (no wrapping/truncation), flex on desktop */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar p-1 bg-slate-100/90 rounded-xl sm:bg-transparent sm:p-0 sm:gap-2 sm:flex-wrap text-xs">
          {/* All Orders */}
          <button
            id="status-filter-all"
            type="button"
            onClick={() => setStatusFilter('all')}
            className={`flex items-center gap-1.5 py-1.5 px-3 rounded-lg sm:rounded-xl font-bold transition-all cursor-pointer select-none text-xs shrink-0 whitespace-nowrap ${
              statusFilter === 'all'
                ? 'bg-blue-600 text-white shadow-2xs'
                : 'bg-white sm:bg-slate-100 text-slate-600 hover:bg-slate-200/80 border border-slate-200/80 sm:border-transparent'
            }`}
          >
            <span>ทั้งหมด</span>
            <span
              className={`text-[10px] px-1.5 py-0.2 rounded-full font-extrabold ${
                statusFilter === 'all'
                  ? 'bg-blue-700 text-blue-100'
                  : 'bg-slate-200 text-slate-700'
              }`}
            >
              {salespersonScopedOrders.length}
            </span>
          </button>

          {/* Pending */}
          <button
            id="status-filter-pending"
            type="button"
            onClick={() => setStatusFilter('pending')}
            className={`flex items-center gap-1.5 py-1.5 px-3 rounded-lg sm:rounded-xl font-bold transition-all cursor-pointer select-none text-xs shrink-0 whitespace-nowrap ${
              statusFilter === 'pending'
                ? 'bg-amber-600 text-white shadow-2xs'
                : 'bg-white sm:bg-amber-50 text-amber-800 hover:bg-amber-100 border border-amber-200/90 sm:border-amber-200/60'
            }`}
          >
            <Clock className="w-3.5 h-3.5 shrink-0" />
            <span>รอจัดส่ง</span>
            <span
              className={`text-[10px] px-1.5 py-0.2 rounded-full font-extrabold ${
                statusFilter === 'pending'
                  ? 'bg-amber-700 text-amber-100'
                  : 'bg-amber-100 text-amber-800'
              }`}
            >
              {pendingCount}
            </span>
          </button>

          {/* Delivering */}
          <button
            id="status-filter-delivering"
            type="button"
            onClick={() => setStatusFilter('delivering')}
            className={`flex items-center gap-1.5 py-1.5 px-3 rounded-lg sm:rounded-xl font-bold transition-all cursor-pointer select-none text-xs shrink-0 whitespace-nowrap ${
              statusFilter === 'delivering'
                ? 'bg-blue-600 text-white shadow-2xs'
                : 'bg-white sm:bg-blue-50 text-blue-800 hover:bg-blue-100 border border-blue-200/90 sm:border-blue-200/60'
            }`}
          >
            <Truck className="w-3.5 h-3.5 shrink-0" />
            <span>กำลังจัดส่ง</span>
            <span
              className={`text-[10px] px-1.5 py-0.2 rounded-full font-extrabold ${
                statusFilter === 'delivering'
                  ? 'bg-blue-700 text-blue-100'
                  : 'bg-blue-100 text-blue-800'
              }`}
            >
              {deliveringCount}
            </span>
          </button>

          {/* Completed */}
          <button
            id="status-filter-completed"
            type="button"
            onClick={() => setStatusFilter('completed')}
            className={`flex items-center gap-1.5 py-1.5 px-3 rounded-lg sm:rounded-xl font-bold transition-all cursor-pointer select-none text-xs shrink-0 whitespace-nowrap ${
              statusFilter === 'completed'
                ? 'bg-emerald-600 text-white shadow-2xs'
                : 'bg-white sm:bg-emerald-50 text-emerald-800 hover:bg-emerald-100 border border-emerald-200/90 sm:border-emerald-200/60'
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span>ส่งมอบสำเร็จ</span>
            <span
              className={`text-[10px] px-1.5 py-0.2 rounded-full font-extrabold ${
                statusFilter === 'completed'
                  ? 'bg-emerald-700 text-emerald-100'
                  : 'bg-emerald-100 text-emerald-800'
              }`}
            >
              {completedCount}
            </span>
          </button>

          {/* Delivered & Unpaid (ค้างชำระ) */}
          <button
            id="status-filter-payment-unpaid"
            type="button"
            onClick={() => setStatusFilter('payment_unpaid')}
            className={`flex items-center gap-1.5 py-1.5 px-3 rounded-lg sm:rounded-xl font-bold transition-all cursor-pointer select-none text-xs shrink-0 whitespace-nowrap ${
              statusFilter === 'payment_unpaid'
                ? 'bg-orange-600 text-white shadow-2xs'
                : 'bg-white sm:bg-orange-50 text-orange-800 hover:bg-orange-100 border border-orange-200/90 sm:border-orange-200/60'
            }`}
          >
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span>ค้างชำระ</span>
            <span
              className={`text-[10px] px-1.5 py-0.2 rounded-full font-extrabold tabular-nums ${
                statusFilter === 'payment_unpaid'
                  ? 'bg-orange-700 text-orange-100'
                  : 'bg-orange-100 text-orange-800'
              }`}
            >
              {unpaidDeliveredCount}
            </span>
          </button>

          {/* Delivered & Paid (ชำระแล้ว) */}
          <button
            id="status-filter-payment-paid"
            type="button"
            onClick={() => setStatusFilter('payment_paid')}
            className={`flex items-center gap-1.5 py-1.5 px-3 rounded-lg sm:rounded-xl font-bold transition-all cursor-pointer select-none text-xs shrink-0 whitespace-nowrap ${
              statusFilter === 'payment_paid'
                ? 'bg-teal-600 text-white shadow-2xs'
                : 'bg-white sm:bg-teal-50 text-teal-800 hover:bg-teal-100 border border-teal-200/90 sm:border-teal-200/60'
            }`}
          >
            <Banknote className="w-3.5 h-3.5 shrink-0" />
            <span>ชำระแล้ว</span>
            <span
              className={`text-[10px] px-1.5 py-0.2 rounded-full font-extrabold tabular-nums ${
                statusFilter === 'payment_paid'
                  ? 'bg-teal-700 text-teal-100'
                  : 'bg-teal-100 text-teal-800'
              }`}
            >
              {paidDeliveredCount}
            </span>
          </button>

          {/* Cancelled */}
          <button
            id="status-filter-cancelled"
            type="button"
            onClick={() => setStatusFilter('cancelled')}
            className={`flex items-center gap-1.5 py-1.5 px-3 rounded-lg sm:rounded-xl font-bold transition-all cursor-pointer select-none text-xs shrink-0 whitespace-nowrap ${
              statusFilter === 'cancelled'
                ? 'bg-rose-600 text-white shadow-2xs'
                : 'bg-white sm:bg-rose-50 text-rose-800 hover:bg-rose-100 border border-rose-200/90 sm:border-rose-200/60'
            }`}
          >
            <XCircle className="w-3.5 h-3.5 shrink-0" />
            <span>ยกเลิก</span>
            <span
              className={`text-[10px] px-1.5 py-0.2 rounded-full font-extrabold ${
                statusFilter === 'cancelled'
                  ? 'bg-rose-700 text-rose-100'
                  : 'bg-rose-100 text-rose-800'
              }`}
            >
              {cancelledCount}
            </span>
          </button>
        </div>
      </div>

      {/* Compact Financial Summary Strip for ค้างชำระ / ชำระแล้ว Tabs */}
      {paymentTabTotals && (
        <div
          className={`rounded-2xl border px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs tabular-nums ${
            statusFilter === 'payment_unpaid'
              ? 'bg-orange-50/80 border-orange-200/80 text-orange-950'
              : 'bg-teal-50/80 border-teal-200/80 text-teal-950'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {statusFilter === 'payment_unpaid' ? (
              <AlertCircle className="w-4 h-4 text-orange-600 shrink-0" />
            ) : (
              <Banknote className="w-4 h-4 text-teal-600 shrink-0" />
            )}
            <span className="font-bold truncate">
              {statusFilter === 'payment_unpaid'
                ? `สรุปรายการค้างชำระที่จัดส่งแล้ว (${paymentTabTotals.count.toLocaleString()} รายการ)`
                : `สรุปรายการชำระเงินแล้วที่จัดส่งแล้ว (${paymentTabTotals.count.toLocaleString()} รายการ)`}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {statusFilter === 'payment_unpaid' ? (
              <>
                {paymentTabTotals.totalPaid > 0 && (
                  <span className="text-orange-800 font-semibold">
                    ชำระแล้วบางส่วน:{' '}
                    <span className="font-extrabold">
                      ฿{paymentTabTotals.totalPaid.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </span>
                  </span>
                )}
                <span className="font-bold text-orange-900">
                  ยอดค้างชำระรวม:{' '}
                  <span className="text-sm font-extrabold text-orange-700">
                    ฿{paymentTabTotals.totalRemaining.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </span>
              </>
            ) : (
              <span className="font-bold text-teal-900">
                ยอดรับชำระรวม:{' '}
                <span className="text-sm font-extrabold text-teal-700">
                  ฿{paymentTabTotals.totalPaid.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </span>
            )}
          </div>
        </div>
      )}

      {/* Orders List Content */}
      {filteredOrders.length === 0 ? (
        <div className="bg-white rounded-2xl p-8 sm:p-12 text-center border border-slate-200/80 shadow-xs">
          <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto mb-3">
            <Package className="w-7 h-7 sm:w-8 sm:h-8" />
          </div>
          <h3 className="text-base font-bold text-slate-800">
            {statusFilter === 'payment_unpaid'
              ? 'ไม่มีรายการค้างชำระ'
              : statusFilter === 'payment_paid'
                ? 'ยังไม่มีรายการที่ชำระแล้ว'
                : isOwnScope || ownerViewMode === 'mine'
                  ? 'ไม่พบออเดอร์ของคุณ'
                  : 'ไม่พบรายการออเดอร์ที่ค้นหา'}
          </h3>
          <p className="text-xs sm:text-sm text-slate-500 mt-1 max-w-sm mx-auto leading-relaxed">
            {statusFilter === 'payment_unpaid'
              ? 'ไม่พบออเดอร์ที่จัดส่งแล้วและยังมียอดค้างชำระในเงื่อนไขที่เลือก'
              : statusFilter === 'payment_paid'
                ? 'ไม่พบออเดอร์ที่จัดส่งแล้วและบันทึกการชำระเงินเรียบร้อยในเงื่อนไขที่เลือก'
                : isOwnScope || ownerViewMode === 'mine'
                  ? 'คุณยังไม่มีออเดอร์ในเงื่อนไขการค้นหานี้ สามารถกดปุ่มลงออเดอร์ใหม่ด้านบนเพื่อสร้างรายการได้ทันที'
                  : 'ลองปรับเปลี่ยนตัวกรองค้นหา หรือกดปุ่มลงออเดอร์ใหม่ด้านบน'}
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredOrders.slice(0, visibleCount).map((order, idx) => {
            const totalItemQty = (order.items || []).reduce((sum, it) => sum + (it.quantity || 1), 0);
            const itemsText = (order.items || []).map((it) => `${it.name} (x${it.quantity})`).join(', ');
            const freebiesText = (order.freebies || []).map((fb) => `${fb.name} (x${fb.quantity})`).join(', ');
            const paymentInfo = orderPaymentSummaryMap.get(order.id);

            return (
              <div
                key={order.id + '-' + idx}
                id={`order-item-${order.orderNumber}`}
                onClick={() => onSelectOrder(order)}
                className="content-auto group bg-white rounded-2xl border border-slate-200/90 hover:border-blue-400 hover:shadow-md hover:bg-blue-50/20 active:scale-[0.995] p-3.5 sm:p-4.5 transition-all cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4"
              >
                {/* Left: Store Icon & Store Name (Primary) + Subtle Order Meta */}
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-blue-50 group-hover:bg-blue-100 text-blue-600 flex items-center justify-center shrink-0 border border-blue-100/80 transition-colors">
                    <Store className="w-5 h-5 text-blue-600" />
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-base sm:text-lg font-bold text-slate-900 group-hover:text-blue-600 transition-colors truncate">
                        {order.customerName}
                      </h3>
                      {order.syncedToSheets && (
                        <span
                          title="บันทึกลง Google Sheets แล้ว"
                          className="inline-flex items-center gap-1 text-[10px] font-semibold text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded border border-blue-200 shrink-0"
                        >
                          <BrandLogo brand="google-sheets" className="w-3 h-3 text-[#34A853]" /> Sheets
                        </span>
                      )}
                      {order.requireTaxInvoice && (
                        <span
                          title="ต้องการให้ออกใบกำกับภาษี"
                          className="inline-flex items-center text-[10px] font-bold text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded border border-indigo-200 shrink-0 shadow-2xs"
                        >
                          <Receipt className="w-3 h-3 mr-0.5 text-indigo-600" /> ใบกำกับภาษี
                        </span>
                      )}
                      {order.deliveryMode === 'multi_drop' &&
                        Array.isArray(order.deliveryStops) &&
                        order.deliveryStops.length >= 2 && (
                          <span
                            title={`ส่งหลายจุด ${order.deliveryStops.length} จุด (${
                              order.paymentCollectionMode === 'lump_sum'
                                ? `เก็บเงินรวมจุดที่ ${order.lumpSumStopNumber || 1}`
                                : 'แยกเก็บเงินแต่ละจุด'
                            })`}
                            className="inline-flex items-center gap-1 text-[10px] font-bold text-violet-800 bg-violet-50 px-1.5 py-0.5 rounded border border-violet-200 shrink-0 tabular-nums"
                          >
                            <MapPin className="w-3 h-3 text-violet-600" />
                            <span>
                              ส่ง {order.deliveryStops.length} จุด
                              {order.deliveryStops.some((s) => s.status === 'completed')
                                ? ` · ส่งแล้ว ${order.deliveryStops.filter((s) => s.status === 'completed').length}/${order.deliveryStops.length}`
                                : ''}
                            </span>
                            <span className="text-violet-600 font-semibold">
                              ·{' '}
                              {order.paymentCollectionMode === 'lump_sum'
                                ? `เก็บรวมจุด ${order.lumpSumStopNumber || 1}`
                                : 'แยกเก็บ'}
                            </span>
                          </span>
                        )}
                      {order.billNumber ? (
                        <span
                          title={`หมายเลขบิล: ${order.billNumber}`}
                          className="inline-flex items-center font-mono text-[10px] font-bold text-teal-800 bg-teal-50 px-1.5 py-0.5 rounded border border-teal-200 shrink-0"
                        >
                          บิล: {order.billNumber}
                        </span>
                      ) : order.status !== 'cancelled' ? (
                        <span
                          title="ยังไม่ได้ระบุหมายเลขบิล"
                          className="inline-flex items-center text-[10px] font-semibold text-amber-800 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200 shrink-0"
                        >
                          รอเปิดบิล
                        </span>
                      ) : null}
                    </div>

                    <div className="flex items-center gap-2 text-xs text-slate-500 mt-0.5 flex-wrap">
                      <span className="font-semibold text-slate-700">
                        {order.orderNumber}
                      </span>
                      <span>•</span>
                      <span className="tabular-nums">
                        {formatThaiDateShort(order.createdAt, { shortYear: true })}
                      </span>
                      <span>•</span>
                      <span className="text-slate-600 font-medium">
                        {order.items?.length || 0} รายการ ({totalItemQty} ชิ้น)
                      </span>
                      {order.freebies && order.freebies.length > 0 && (
                        <span className="inline-flex items-center text-[10px] font-bold bg-emerald-50 text-emerald-700 px-1.5 py-0.2 rounded border border-emerald-200">
                          + แถม {order.freebies.length}
                        </span>
                      )}
                    </div>

                    {/* Accurate items preview */}
                    {itemsText && (
                      <p className="text-xs text-slate-600 mt-1.5 truncate max-w-xs sm:max-w-md">
                        <span className="font-semibold text-slate-700">สินค้า: </span>
                        <span>{itemsText}</span>
                        {freebiesText && (
                          <span className="text-emerald-600 font-medium ml-1.5">
                            [แถม: {freebiesText}]
                          </span>
                        )}
                      </p>
                    )}
                    {/* Unpaid reason note when available */}
                    {paymentInfo?.bucket === 'unpaid' && paymentInfo.unpaidReason && (
                      <p className="text-[11px] text-orange-700 font-medium mt-1 truncate max-w-xs sm:max-w-md">
                        หมายเหตุค้างชำระ: {paymentInfo.unpaidReason}
                      </p>
                    )}
                  </div>
                </div>

                {/* Right: Delivery status badge, Payment status badge, Net amount & Chevron */}
                <div className="flex items-center justify-between sm:justify-end gap-3 sm:gap-4 shrink-0 pt-2 sm:pt-0 border-t border-slate-100 sm:border-t-0">
                  <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                    {getStatusBadge(order.status, 'sm')}
                    {paymentInfo && (
                      paymentInfo.bucket === 'unpaid' ? (
                        <span
                          className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-orange-50 text-orange-800 border border-orange-200 shrink-0 whitespace-nowrap tabular-nums"
                          title={
                            paymentInfo.subStatus === 'partial'
                              ? `ชำระแล้ว ฿${paymentInfo.paidAmount.toLocaleString()} / ค้าง ฿${paymentInfo.remainingAmount.toLocaleString()}`
                              : `ยอดค้างชำระ ฿${paymentInfo.remainingAmount.toLocaleString()}`
                          }
                        >
                          <AlertCircle className="w-3.5 h-3.5 text-orange-600 shrink-0" />
                          <span>
                            {paymentInfo.subStatus === 'partial'
                              ? `จ่ายบางส่วน · ค้าง ฿${paymentInfo.remainingAmount.toLocaleString()}`
                              : `ค้างชำระ ฿${paymentInfo.remainingAmount.toLocaleString()}`}
                          </span>
                        </span>
                      ) : (
                        <span
                          className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-teal-50 text-teal-800 border border-teal-200 shrink-0 whitespace-nowrap"
                        >
                          <Banknote className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                          <span>
                            ชำระแล้ว
                            {paymentInfo.lastPaymentMethod === 'cash'
                              ? ' (เงินสด)'
                              : paymentInfo.lastPaymentMethod === 'transfer'
                                ? ' (โอน)'
                                : ''}
                          </span>
                        </span>
                      )
                    )}
                  </div>

                  <div className="text-right shrink-0">
                    <span className="text-[10px] text-slate-400 block leading-tight">
                      {statusFilter === 'payment_unpaid' && paymentInfo
                        ? 'ยอดค้างชำระ'
                        : 'ยอดสุทธิ'}
                    </span>
                    <span
                      className={`text-base sm:text-lg font-extrabold tracking-tight tabular-nums ${
                        statusFilter === 'payment_unpaid' && paymentInfo
                          ? 'text-orange-700'
                          : 'text-blue-700'
                      }`}
                    >
                      ฿
                      {(statusFilter === 'payment_unpaid' && paymentInfo
                        ? paymentInfo.remainingAmount
                        : order.netAmount ?? 0
                      ).toLocaleString()}
                    </span>
                  </div>

                  <div className="p-1 rounded-lg text-slate-400 group-hover:text-blue-600 group-hover:bg-blue-50 transition-colors shrink-0">
                    <ChevronRight className="w-5 h-5 group-hover:translate-x-0.5 transition-transform" />
                  </div>
                </div>
              </div>
            );
          })}

          {filteredOrders.length > visibleCount && (
            <button
              type="button"
              onClick={() => setVisibleCount((prev) => prev + 25)}
              className="w-full py-3 px-4 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 font-bold rounded-xl text-xs sm:text-sm transition-colors shadow-2xs flex items-center justify-center gap-2 cursor-pointer mt-3"
            >
              <span>แสดงรายการเพิ่มเติม (+25 จากทั้งหมด {filteredOrders.length} รายการ)</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
});
