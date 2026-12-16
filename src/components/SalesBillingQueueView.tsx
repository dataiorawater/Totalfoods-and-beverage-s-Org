import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileText,
  Loader2,
  Package,
  Receipt,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Truck,
  User,
  X,
} from 'lucide-react';
import { Order, Product } from '../types';
import {
  formatThaiDateShort,
  getTodayThailandDateIso,
} from '../utils/dateUtils';
import {
  SALES_DELIVERY_MIN_PAID_PACKS,
  calculateSalesOrderPaidMainPacks,
  getOrderDeliveryDateIso,
  isOrderAssignedToTruck,
  isSalesMotocycleOrderNumber,
  isSalesPreorderOnlinePlanId,
} from '../utils/onlineOrderCsv';

interface SalesBillingQueueViewProps {
  orders: Order[];
  products?: Product[];
  initialDate?: string;
  isRefreshing?: boolean;
  onRefresh?: () => void;
  onSelectOrder?: (order: Order) => void;
  onNavigateToLogistics?: () => void;
  onSaveBillNumber: (order: Order, billNumber: string) => Promise<boolean>;
  onBatchSaveBillNumbers: (
    entries: Array<{ order: Order; billNumber: string }>
  ) => Promise<boolean>;
}

type BillFilterTab = 'pending_bill' | 'billed' | 'all';
type ChannelFilter = 'all' | 'sales' | 'piggyback';

function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const m = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return getTodayThailandDateIso();
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays));
  const y = dt.getUTCFullYear();
  const mo = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${mo}-${d}`;
}

function resolveOrderBillingChannel(
  order: Order,
  products: Product[]
): 'sales' | 'piggyback' {
  if (
    order.salesChannel === 'motorcycle' ||
    isSalesMotocycleOrderNumber(order.orderNumber) ||
    String(order.id || '').startsWith('online-')
  ) {
    return 'piggyback';
  }
  if (
    order.salesChannel === 'preorder' ||
    isSalesPreorderOnlinePlanId(order.id)
  ) {
    return 'sales';
  }
  const paidPacks = calculateSalesOrderPaidMainPacks(order, products);
  if (paidPacks >= SALES_DELIVERY_MIN_PAID_PACKS) return 'sales';
  return paidPacks > 0 && paidPacks < SALES_DELIVERY_MIN_PAID_PACKS ? 'piggyback' : 'sales';
}

function getOrderStatusMeta(status: Order['status']): { label: string; textClass: string } {
  switch (status) {
    case 'completed':
      return { label: 'ส่งสำเร็จ', textClass: 'text-emerald-700' };
    case 'delivering':
      return { label: 'กำลังจัดส่ง', textClass: 'text-blue-700' };
    case 'confirmed':
      return { label: 'ยืนยันแล้ว', textClass: 'text-indigo-700' };
    case 'cancelled':
      return { label: 'ยกเลิก', textClass: 'text-rose-700' };
    default:
      return { label: 'จัดลงรถแล้ว', textClass: 'text-teal-700' };
  }
}

export const SalesBillingQueueView: React.FC<SalesBillingQueueViewProps> = ({
  orders,
  products = [],
  initialDate,
  isRefreshing = false,
  onRefresh,
  onSelectOrder,
  onNavigateToLogistics,
  onSaveBillNumber,
  onBatchSaveBillNumbers,
}) => {
  const [selectedDate, setSelectedDate] = useState<string>(() =>
    initialDate && /^\d{4}-\d{2}-\d{2}$/.test(initialDate)
      ? initialDate
      : getTodayThailandDateIso()
  );
  const [billTab, setBillTab] = useState<BillFilterTab>('pending_bill');
  const [channelFilter, setChannelFilter] = useState<ChannelFilter>('all');
  const [onlyTaxInvoice, setOnlyTaxInvoice] = useState<boolean>(false);
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [draftsByOrderId, setDraftsByOrderId] = useState<Record<string, string>>({});
  const [savingOrderIds, setSavingOrderIds] = useState<Record<string, boolean>>({});
  const [justSavedOrderIds, setJustSavedOrderIds] = useState<Record<string, boolean>>({});
  const [isBatchSaving, setIsBatchSaving] = useState<boolean>(false);
  const [visibleCount, setVisibleCount] = useState<number>(60);
  const inputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  // Sync date when deep-linked from Delivery Plan with a specific date
  useEffect(() => {
    if (initialDate && /^\d{4}-\d{2}-\d{2}$/.test(initialDate)) {
      setSelectedDate(initialDate);
    }
  }, [initialDate]);

  useEffect(() => {
    setVisibleCount(60);
  }, [selectedDate, billTab, channelFilter, onlyTaxInvoice, searchTerm]);

  // 1. Strictly include ONLY orders already assigned to a delivery truck ("จัดลงรถแล้ว")
  const allAssignedOrders = useMemo(() => {
    return (orders || [])
      .filter((order) => isOrderAssignedToTruck(order))
      .map((order) => {
        const channel = resolveOrderBillingChannel(order, products);
        const billNo = String(order.billNumber || '').trim();
        const deliveryDateIso = getOrderDeliveryDateIso(order);
        const needsBill = order.status !== 'cancelled' && !billNo;
        return {
          order,
          channel,
          billNo,
          deliveryDateIso,
          needsBill,
        };
      });
  }, [orders, products]);

  // Quick-jump chips for recent days that have assigned-to-truck orders
  const availableDateSummaries = useMemo(() => {
    const map = new Map<
      string,
      { dateIso: string; total: number; pendingBill: number; taxCount: number }
    >();
    for (const entry of allAssignedOrders) {
      const key = entry.deliveryDateIso;
      if (!key) continue;
      const cur = map.get(key) || { dateIso: key, total: 0, pendingBill: 0, taxCount: 0 };
      cur.total++;
      if (entry.needsBill) cur.pendingBill++;
      if (entry.order.requireTaxInvoice) cur.taxCount++;
      map.set(key, cur);
    }
    return Array.from(map.values())
      .sort((a, b) => b.dateIso.localeCompare(a.dateIso))
      .slice(0, 8);
  }, [allAssignedOrders]);

  // 2. Strictly scope to the selected day (never mix multiple days together)
  const dailyAssignedOrders = useMemo(() => {
    return allAssignedOrders
      .filter((entry) => entry.deliveryDateIso === selectedDate)
      .sort((a, b) => {
        const taxA = a.order.requireTaxInvoice && a.needsBill ? 0 : 1;
        const taxB = b.order.requireTaxInvoice && b.needsBill ? 0 : 1;
        if (taxA !== taxB) return taxA - taxB;
        const routeA = String(a.order.deliveryVehicle || '');
        const routeB = String(b.order.deliveryVehicle || '');
        if (routeA !== routeB) return routeA.localeCompare(routeB, 'th');
        return String(a.order.orderNumber || '').localeCompare(String(b.order.orderNumber || ''), 'th');
      });
  }, [allAssignedOrders, selectedDate]);

  // Daily KPI metrics
  const summaryCounts = useMemo(() => {
    let pendingBillCount = 0;
    let pendingBillAmount = 0;
    let billedCount = 0;
    let pendingSalesCount = 0;
    let pendingPiggybackCount = 0;
    let taxInvoiceTotal = 0;
    let taxInvoicePending = 0;
    const distinctVehicles = new Set<string>();

    for (const entry of dailyAssignedOrders) {
      const vehKey = `${entry.order.deliveryVehicle || ''}|${entry.order.deliveryDriverName || ''}`.trim();
      if (vehKey && vehKey !== '|') distinctVehicles.add(vehKey);

      if (entry.order.requireTaxInvoice) {
        taxInvoiceTotal++;
        if (entry.needsBill) taxInvoicePending++;
      }
      if (entry.needsBill) {
        pendingBillCount++;
        pendingBillAmount += Number(entry.order.netAmount) || 0;
        if (entry.channel === 'sales') pendingSalesCount++;
        else pendingPiggybackCount++;
      } else if (entry.billNo) {
        billedCount++;
      }
    }

    return {
      pendingBillCount,
      pendingBillAmount,
      billedCount,
      totalCount: dailyAssignedOrders.length,
      pendingSalesCount,
      pendingPiggybackCount,
      taxInvoiceTotal,
      taxInvoicePending,
      vehicleCount: distinctVehicles.size,
    };
  }, [dailyAssignedOrders]);

  // Filtered entries within the selected day
  const filteredEntries = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return dailyAssignedOrders.filter((entry) => {
      if (billTab === 'pending_bill' && !entry.needsBill) return false;
      if (billTab === 'billed' && !entry.billNo) return false;
      if (channelFilter !== 'all' && entry.channel !== channelFilter) return false;
      if (onlyTaxInvoice && !entry.order.requireTaxInvoice) return false;

      if (q) {
        const o = entry.order;
        const haystack = [
          o.orderNumber,
          entry.billNo,
          o.customerName,
          o.customerPhone,
          o.salespersonName,
          o.deliveryDriverName,
          o.deliveryVehicle,
          o.taxInvoiceDetails?.companyName,
          o.taxInvoiceDetails?.taxId,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }

      return true;
    });
  }, [dailyAssignedOrders, billTab, channelFilter, onlyTaxInvoice, searchTerm]);

  // Unsaved bill drafts across the selected day
  const dirtyEntries = useMemo(() => {
    const list: Array<{ order: Order; billNumber: string }> = [];
    for (const entry of dailyAssignedOrders) {
      const draft = draftsByOrderId[entry.order.id];
      if (draft === undefined) continue;
      if (draft.trim() !== entry.billNo) {
        list.push({ order: entry.order, billNumber: draft.trim() });
      }
    }
    return list;
  }, [dailyAssignedOrders, draftsByOrderId]);

  const handleSaveSingleRow = async (order: Order, focusNextOrderId?: string) => {
    if (savingOrderIds[order.id] || isBatchSaving) return;
    const currentSaved = String(order.billNumber || '').trim();
    const nextBill = (draftsByOrderId[order.id] ?? currentSaved).trim();
    if (nextBill === currentSaved) return;

    setSavingOrderIds((prev) => ({ ...prev, [order.id]: true }));
    try {
      const ok = await onSaveBillNumber(order, nextBill);
      if (ok) {
        setDraftsByOrderId((prev) => {
          const next = { ...prev };
          delete next[order.id];
          return next;
        });
        setJustSavedOrderIds((prev) => ({ ...prev, [order.id]: true }));
        setTimeout(() => {
          setJustSavedOrderIds((prev) => {
            const next = { ...prev };
            delete next[order.id];
            return next;
          });
        }, 2000);
        if (focusNextOrderId && inputRefs.current[focusNextOrderId]) {
          window.requestAnimationFrame(() => {
            inputRefs.current[focusNextOrderId]?.focus();
          });
        }
      }
    } finally {
      setSavingOrderIds((prev) => {
        const next = { ...prev };
        delete next[order.id];
        return next;
      });
    }
  };

  const handleSaveAllDirty = async () => {
    if (dirtyEntries.length === 0 || isBatchSaving) return;
    setIsBatchSaving(true);
    try {
      const ok = await onBatchSaveBillNumbers(dirtyEntries);
      if (ok) {
        const savedIds = dirtyEntries.map((d) => d.order.id);
        setDraftsByOrderId((prev) => {
          const next = { ...prev };
          for (const id of savedIds) delete next[id];
          return next;
        });
        const flashMap: Record<string, boolean> = {};
        for (const id of savedIds) flashMap[id] = true;
        setJustSavedOrderIds((prev) => ({ ...prev, ...flashMap }));
        setTimeout(() => {
          setJustSavedOrderIds((prev) => {
            const next = { ...prev };
            for (const id of savedIds) delete next[id];
            return next;
          });
        }, 2200);
      }
    } finally {
      setIsBatchSaving(false);
    }
  };

  const todayIso = getTodayThailandDateIso();
  const isTodaySelected = selectedDate === todayIso;
  const visibleEntries = filteredEntries.slice(0, visibleCount);

  return (
    <div className="space-y-4">
      {/* Top Workspace Header Card */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl page-header-icon flex items-center justify-center shrink-0">
            <Receipt className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900 tracking-tight leading-snug truncate">
              ออเดอร์ที่ต้องเปิดบิลรายวัน
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 truncate">
              แสดงเฉพาะงานเซลล์และงานพ่วงที่จัดลงรถแล้วแยกตามแต่ละวัน พร้อมแจ้งเตือนขอใบกำกับภาษี
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          {onRefresh && (
            <button
              id="btn-billing-page-refresh"
              type="button"
              disabled={isRefreshing || isBatchSaving}
              onClick={onRefresh}
              className="h-9 px-3 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin text-[#0F766E]' : 'text-slate-500'}`}
              />
              <span>{isRefreshing ? 'กำลังอัปเดต...' : 'รีเฟรชข้อมูล'}</span>
            </button>
          )}

          {dirtyEntries.length > 0 && (
            <button
              id="btn-billing-page-save-all"
              type="button"
              disabled={isBatchSaving}
              onClick={() => void handleSaveAllDirty()}
              className="h-9 px-4 rounded-xl bg-[#0F766E] hover:bg-teal-800 text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60 tabular-nums"
            >
              {isBatchSaving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              <span>
                {isBatchSaving
                  ? 'กำลังบันทึก...'
                  : `บันทึกทั้งหมด (${dirtyEntries.length})`}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Main Single-Elevation Surface */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        {/* 1. Strict Daily Date Picker & Quick-Jump Strip */}
        <div className="px-4 sm:px-5 py-3 bg-slate-50/70 border-b border-slate-200 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => setSelectedDate((prev) => shiftIsoDate(prev, -1))}
                title="วันก่อนหน้า"
                aria-label="วันก่อนหน้า"
                className="h-8 w-8 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 inline-flex items-center justify-center cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              <div className="relative inline-flex items-center">
                <Calendar className="w-3.5 h-3.5 text-[#0F766E] absolute left-2.5 pointer-events-none" />
                <input
                  id="input-billing-page-date"
                  type="date"
                  value={selectedDate}
                  onChange={(e) => {
                    if (e.target.value) setSelectedDate(e.target.value);
                  }}
                  aria-label="เลือกวันที่จัดส่งเพื่อเปิดบิล"
                  className="h-8 pl-8 pr-2.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-[#0F766E] cursor-pointer"
                />
              </div>

              <button
                type="button"
                onClick={() => setSelectedDate((prev) => shiftIsoDate(prev, 1))}
                title="วันถัดไป"
                aria-label="วันถัดไป"
                className="h-8 w-8 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 inline-flex items-center justify-center cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>

              {!isTodaySelected && (
                <button
                  type="button"
                  onClick={() => setSelectedDate(todayIso)}
                  className="h-8 px-2.5 rounded-lg bg-[#0F766E] hover:bg-teal-800 text-white text-xs font-bold cursor-pointer whitespace-nowrap"
                >
                  วันนี้
                </button>
              )}

              <span className="text-xs sm:text-sm font-bold text-slate-800 ml-1">
                แผนจัดส่งวันที่ {formatThaiDateShort(selectedDate, { shortYear: false })}
              </span>
            </div>

            {onNavigateToLogistics && (
              <button
                type="button"
                onClick={onNavigateToLogistics}
                className="text-xs font-semibold text-[#0F766E] hover:text-teal-900 hover:underline underline-offset-2 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Truck className="w-3.5 h-3.5" />
                <span>ไปหน้าแผนงานจัดส่ง</span>
              </button>
            )}
          </div>

          {availableDateSummaries.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 tabular-nums">
              <span className="text-[11px] font-semibold text-slate-500 whitespace-nowrap shrink-0">
                วันที่มีรถออกวิ่ง:
              </span>
              {availableDateSummaries.map((d) => {
                const isSelected = d.dateIso === selectedDate;
                return (
                  <button
                    key={d.dateIso}
                    type="button"
                    onClick={() => setSelectedDate(d.dateIso)}
                    className={`h-7 px-2.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      isSelected
                        ? 'bg-[#0F766E] text-white border-[#0F766E]'
                        : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
                    }`}
                  >
                    <span>
                      {d.dateIso === todayIso
                        ? `วันนี้ (${formatThaiDateShort(d.dateIso, { shortYear: true })})`
                        : formatThaiDateShort(d.dateIso, { shortYear: true })}
                    </span>
                    <span
                      className={`font-mono font-bold text-[10px] ${
                        isSelected
                          ? 'text-teal-100'
                          : d.pendingBill > 0
                          ? 'text-amber-700'
                          : 'text-emerald-700'
                      }`}
                    >
                      · {d.pendingBill > 0 ? `รอ ${d.pendingBill}` : `ครบ ${d.total}`}
                    </span>
                    {d.taxCount > 0 && (
                      <span
                        title={`มีออเดอร์ขอใบกำกับภาษี ${d.taxCount} รายการ`}
                        className={`text-[10px] font-bold ${
                          isSelected ? 'text-amber-200' : 'text-rose-600'
                        }`}
                      >
                        · ภาษี {d.taxCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* 2. Flat 4-Metric KPI Strip (No nested card shadows) */}
        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 border-b border-slate-200 bg-white tabular-nums">
          <div className="px-4 sm:px-5 py-3">
            <div className="text-[11px] font-semibold text-amber-800 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
              <span>รอเปิดบิลวันนี้</span>
            </div>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="text-xl font-extrabold text-slate-900 font-mono">
                {summaryCounts.pendingBillCount.toLocaleString()}
              </span>
              <span className="text-xs font-medium text-slate-500">รายการ</span>
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              งานเซลล์ {summaryCounts.pendingSalesCount} · งานพ่วง {summaryCounts.pendingPiggybackCount}
            </div>
          </div>

          <div
            className={`px-4 sm:px-5 py-3 ${
              summaryCounts.taxInvoicePending > 0 ? 'bg-rose-50/50' : ''
            }`}
          >
            <div
              className={`text-[11px] font-bold flex items-center gap-1.5 ${
                summaryCounts.taxInvoiceTotal > 0 ? 'text-rose-700' : 'text-slate-600'
              }`}
            >
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>ขอใบกำกับภาษี</span>
            </div>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span
                className={`text-xl font-extrabold font-mono ${
                  summaryCounts.taxInvoiceTotal > 0 ? 'text-rose-700' : 'text-slate-500'
                }`}
              >
                {summaryCounts.taxInvoiceTotal.toLocaleString()}
              </span>
              <span className="text-xs font-medium text-slate-500">รายการ</span>
            </div>
            <div
              className={`text-[11px] mt-0.5 font-medium ${
                summaryCounts.taxInvoicePending > 0 ? 'text-rose-700' : 'text-slate-500'
              }`}
            >
              {summaryCounts.taxInvoicePending > 0
                ? `ยังรอออกบิล ${summaryCounts.taxInvoicePending} รายการ`
                : summaryCounts.taxInvoiceTotal > 0
                ? 'ออกบิลครบแล้ว'
                : 'ไม่มีรายการขอใบกำกับ'}
            </div>
          </div>

          <div className="px-4 sm:px-5 py-3">
            <div className="text-[11px] font-semibold text-emerald-800 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span>เปิดบิลแล้ว</span>
            </div>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="text-xl font-extrabold text-emerald-700 font-mono">
                {summaryCounts.billedCount.toLocaleString()}
              </span>
              <span className="text-xs font-medium text-slate-500 font-mono">
                / {summaryCounts.totalCount.toLocaleString()}
              </span>
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              จัดลงรถแล้ว {summaryCounts.vehicleCount.toLocaleString()} คัน/สาย
            </div>
          </div>

          <div className="px-4 sm:px-5 py-3">
            <div className="text-[11px] font-semibold text-slate-600 flex items-center gap-1.5">
              <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span>มูลค่ารอเปิดบิล</span>
            </div>
            <div className="mt-1 text-xl font-extrabold text-slate-900 font-mono truncate">
              ฿{summaryCounts.pendingBillAmount.toLocaleString()}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              เฉพาะรายการที่ยังไม่กรอกเลขบิล
            </div>
          </div>
        </div>

        {/* 3. Tax Invoice Alert Banner */}
        {summaryCounts.taxInvoiceTotal > 0 && (
          <div className="px-4 sm:px-5 py-2.5 bg-rose-50 border-b border-rose-200 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 text-xs text-rose-950 min-w-0">
              <div className="w-7 h-7 rounded-lg bg-rose-600 text-white flex items-center justify-center shrink-0">
                <AlertTriangle className="w-4 h-4" />
              </div>
              <div className="min-w-0 leading-relaxed">
                <span className="font-extrabold text-rose-800">แจ้งเตือนใบกำกับภาษี:</span>{' '}
                <span>
                  วันที่ {formatThaiDateShort(selectedDate, { shortYear: true })} มีออเดอร์ขอ{' '}
                  <strong className="underline">ใบกำกับภาษีเต็มรูป</strong>{' '}
                  <strong className="font-mono text-rose-700">
                    {summaryCounts.taxInvoiceTotal} รายการ
                  </strong>
                  {summaryCounts.taxInvoicePending > 0 && (
                    <span className="ml-1 font-bold text-rose-700">
                      (ยังรอเปิดบิล {summaryCounts.taxInvoicePending} รายการ — กรุณาตรวจสอบข้อมูลออกใบกำกับให้ครบถ้วน)
                    </span>
                  )}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setOnlyTaxInvoice((prev) => !prev)}
              className={`h-8 px-3 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                onlyTaxInvoice
                  ? 'bg-rose-700 text-white'
                  : 'bg-white hover:bg-rose-100 text-rose-700 border border-rose-300'
              }`}
            >
              {onlyTaxInvoice
                ? 'แสดงออเดอร์ทั้งหมดวันนั้น'
                : `กรองเฉพาะขอใบกำกับภาษี (${summaryCounts.taxInvoiceTotal})`}
            </button>
          </div>
        )}

        {/* 4. Filter & Search Toolbar */}
        <div className="px-4 sm:px-5 py-3 bg-slate-50/50 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center p-0.5 bg-slate-200/70 rounded-xl gap-0.5 tabular-nums">
              <button
                type="button"
                onClick={() => setBillTab('pending_bill')}
                className={`h-8 px-3 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                  billTab === 'pending_bill'
                    ? 'bg-amber-600 text-white'
                    : 'text-slate-700 hover:bg-white/70'
                }`}
              >
                รอเปิดบิล ({summaryCounts.pendingBillCount})
              </button>
              <button
                type="button"
                onClick={() => setBillTab('billed')}
                className={`h-8 px-3 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                  billTab === 'billed'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-700 hover:bg-white/70'
                }`}
              >
                เปิดบิลแล้ว ({summaryCounts.billedCount})
              </button>
              <button
                type="button"
                onClick={() => setBillTab('all')}
                className={`h-8 px-3 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                  billTab === 'all'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-700 hover:bg-white/70'
                }`}
              >
                จัดลงรถทั้งหมด ({summaryCounts.totalCount})
              </button>
            </div>

            <div className="inline-flex items-center p-0.5 bg-white border border-slate-200 rounded-lg text-[11px] font-bold">
              {(
                [
                  { id: 'all', label: 'ทั้งหมด' },
                  { id: 'sales', label: 'งานเซลล์' },
                  { id: 'piggyback', label: 'งานพ่วง' },
                ] as const
              ).map((ch) => (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => setChannelFilter(ch.id)}
                  className={`h-7 px-2.5 rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    channelFilter === ch.id
                      ? ch.id === 'sales'
                        ? 'bg-[#0F766E] text-white'
                        : ch.id === 'piggyback'
                        ? 'bg-cyan-700 text-white'
                        : 'bg-slate-800 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {ch.label}
                </button>
              ))}
            </div>

            <label className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-white border border-slate-200 text-[11px] font-semibold text-slate-700 cursor-pointer select-none whitespace-nowrap">
              <input
                type="checkbox"
                checked={onlyTaxInvoice}
                onChange={(e) => setOnlyTaxInvoice(e.target.checked)}
                className="rounded accent-rose-600"
              />
              <span>เฉพาะขอใบกำกับภาษี</span>
            </label>
          </div>

          <div className="relative w-full lg:w-80 shrink-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="ค้นหาเลขออเดอร์, เลขบิล, ชื่อร้าน, ทะเบียนรถ..."
              className="w-full h-9 pl-9 pr-8 rounded-xl border border-slate-200 bg-white text-xs sm:text-[13px] text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-[#0F766E]"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                aria-label="ล้างคำค้นหา"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* 5. Data Table (Desktop) / Compact List (Mobile) */}
        {filteredEntries.length === 0 ? (
          <div className="px-6 py-14 text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
              <Truck className="w-6 h-6" />
            </div>
            <div className="text-sm font-bold text-slate-800">
              {dailyAssignedOrders.length === 0
                ? `ยังไม่มีออเดอร์ที่จัดลงรถแล้วในวันที่ ${formatThaiDateShort(selectedDate, { shortYear: false })}`
                : billTab === 'pending_bill'
                ? `เปิดบิลครบแล้ว ไม่มีรายการรอเปิดบิลในวันที่ ${formatThaiDateShort(selectedDate, { shortYear: true })}`
                : 'ไม่พบรายการออเดอร์ตามเงื่อนไขที่ค้นหา'}
            </div>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              {dailyAssignedOrders.length === 0
                ? 'หน้านี้แสดงเฉพาะออเดอร์งานเซลล์และงานพ่วงที่จัดลงรถขนส่งแล้วในแต่ละวัน สามารถเลือกวันที่มีรถออกวิ่งจากแถบด้านบน หรือไปจัดแผนจัดส่งก่อน'
                : 'ลองสลับแท็บ "เปิดบิลแล้ว" / "จัดลงรถทั้งหมด" หรือล้างตัวกรองด้านบน'}
            </p>
            <div className="flex items-center justify-center gap-2 pt-1 flex-wrap">
              {dailyAssignedOrders.length === 0 && availableDateSummaries.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedDate(availableDateSummaries[0].dateIso)}
                  className="h-9 px-3.5 rounded-xl bg-[#0F766E] hover:bg-teal-800 text-white text-xs font-bold cursor-pointer"
                >
                  ดูวันที่ล่าสุดที่มีรถวิ่ง ({formatThaiDateShort(availableDateSummaries[0].dateIso, { shortYear: true })})
                </button>
              )}
              {onNavigateToLogistics && (
                <button
                  type="button"
                  onClick={onNavigateToLogistics}
                  className="h-9 px-3.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
                >
                  เปิดหน้าแผนงานจัดส่ง
                </button>
              )}
            </div>
          </div>
        ) : (
          <>
            {/* Desktop High-Density Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full border-collapse text-left tabular-nums">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                    <th className="py-2.5 pl-5 pr-3 w-[170px]">เลขออเดอร์ / ช่องทาง</th>
                    <th className="py-2.5 px-3">ลูกค้า &amp; รายการสินค้า</th>
                    <th className="py-2.5 px-3 w-[210px]">รถจัดส่ง / สถานะ</th>
                    <th className="py-2.5 px-3 text-right w-[115px]">ยอดสุทธิ</th>
                    <th className="py-2.5 pl-3 pr-5 w-[285px]">หมายเลขบิล</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-xs">
                  {visibleEntries.map((entry, idx) => {
                    const { order, channel, billNo, needsBill } = entry;
                    const statusMeta = getOrderStatusMeta(order.status);
                    const draftVal =
                      draftsByOrderId[order.id] !== undefined ? draftsByOrderId[order.id] : billNo;
                    const isDirty = draftVal.trim() !== billNo;
                    const isSavingRow = Boolean(savingOrderIds[order.id]);
                    const isJustSaved = Boolean(justSavedOrderIds[order.id]);
                    const itemsPreview = (order.items || [])
                      .map((it) => `${it.name} ×${it.quantity}`)
                      .join(', ');
                    const taxInfo = order.taxInvoiceDetails;
                    const nextOrderId = visibleEntries[idx + 1]?.order.id;

                    return (
                      <tr
                        key={order.id}
                        className={`align-top transition-colors ${
                          isDirty
                            ? 'bg-teal-50/40'
                            : isJustSaved
                            ? 'bg-emerald-50/40'
                            : order.requireTaxInvoice
                            ? 'bg-rose-50/45 hover:bg-rose-50/75'
                            : 'bg-white hover:bg-slate-50/70'
                        }`}
                      >
                        {/* Order Number & Channel */}
                        <td className="py-3 pl-5 pr-3">
                          <div className="flex flex-col gap-1">
                            <button
                              type="button"
                              onClick={() => onSelectOrder?.(order)}
                              title="คลิกเพื่อดูรายละเอียดหรือแก้ไขออเดอร์"
                              className="text-left font-mono text-[13px] font-extrabold text-[#0F766E] hover:text-teal-900 hover:underline underline-offset-2 cursor-pointer w-fit"
                            >
                              #{order.orderNumber}
                            </button>
                            <div className="text-[11px] font-semibold text-slate-600 flex items-center gap-1.5 flex-wrap">
                              <span
                                className={
                                  channel === 'sales' ? 'text-teal-800' : 'text-cyan-800'
                                }
                              >
                                {channel === 'sales' ? 'งานเซลล์' : 'งานพ่วง'}
                              </span>
                              <span className="text-slate-300">·</span>
                              <span
                                className={
                                  needsBill
                                    ? 'text-amber-700 font-bold'
                                    : 'text-emerald-700 font-bold'
                                }
                              >
                                {needsBill ? 'รอเปิดบิล' : 'เปิดบิลแล้ว'}
                              </span>
                            </div>
                            {order.requireTaxInvoice && (
                              <span className="inline-flex items-center gap-1 w-fit px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-extrabold whitespace-nowrap">
                                <AlertTriangle className="w-3 h-3 shrink-0" />
                                <span>ขอใบกำกับภาษี</span>
                              </span>
                            )}
                          </div>
                        </td>

                        {/* Customer, Salesperson, Items, Tax Invoice Callout */}
                        <td className="py-3 px-3">
                          <div className="space-y-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-bold text-slate-900 text-[13px]">
                                {order.customerName}
                              </span>
                              <span className="text-slate-300">·</span>
                              <span className="inline-flex items-center gap-1 text-[11px] text-slate-600">
                                <User className="w-3 h-3 text-slate-400 shrink-0" />
                                <span>{order.salespersonName || '-'}</span>
                              </span>
                            </div>

                            {itemsPreview && (
                              <div className="flex items-start gap-1.5 text-[11px] text-slate-500">
                                <Package className="w-3 h-3 text-slate-400 shrink-0 mt-0.5" />
                                <span className="line-clamp-2">{itemsPreview}</span>
                              </div>
                            )}

                            {order.requireTaxInvoice && (
                              <div className="mt-1.5 rounded-lg bg-white/90 border border-rose-200 px-2.5 py-1.5 text-[11px] text-rose-950 space-y-0.5">
                                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                                  <span className="inline-flex items-center gap-1 font-extrabold text-rose-700">
                                    <FileText className="w-3 h-3 shrink-0" />
                                    <span>ออกใบกำกับในนาม:</span>
                                  </span>
                                  <span className="font-bold">
                                    {taxInfo?.companyName || order.customerName}
                                  </span>
                                  {taxInfo?.taxId && (
                                    <span className="font-mono font-bold text-rose-800">
                                      เลขผู้เสียภาษี {taxInfo.taxId}
                                    </span>
                                  )}
                                  <span className="text-rose-800">
                                    ({taxInfo?.branchType === 'branch'
                                      ? `สาขา ${taxInfo.branchNumber || '-'}`
                                      : 'สำนักงานใหญ่'})
                                  </span>
                                </div>
                                {taxInfo?.address && (
                                  <div className="text-rose-900/80 truncate max-w-xl">
                                    ที่อยู่: {taxInfo.address}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        </td>

                        {/* Assigned Vehicle & Order Status */}
                        <td className="py-3 px-3">
                          <div className="space-y-1">
                            {(order.deliveryVehicle || order.deliveryDriverName) ? (
                              <div className="flex items-start gap-1.5 text-slate-800 font-semibold text-xs">
                                <Truck className="w-3.5 h-3.5 text-[#0F766E] shrink-0 mt-0.5" />
                                <div className="min-w-0">
                                  {order.deliveryVehicle && (
                                    <div className="truncate">{order.deliveryVehicle}</div>
                                  )}
                                  {order.deliveryDriverName && (
                                    <div className="text-[11px] font-medium text-slate-500 truncate">
                                      {order.deliveryDriverName}
                                    </div>
                                  )}
                                </div>
                              </div>
                            ) : (
                              <span className="text-slate-400 text-[11px]">จัดลงรถแล้ว</span>
                            )}
                            <div className={`text-[11px] font-semibold ${statusMeta.textClass}`}>
                              {statusMeta.label}
                            </div>
                          </div>
                        </td>

                        {/* Net Amount */}
                        <td className="py-3 px-3 text-right">
                          <div className="font-mono text-[13px] font-extrabold text-[#1D4ED8]">
                            ฿{(order.netAmount ?? 0).toLocaleString()}
                          </div>
                        </td>

                        {/* Inline Bill Number Input & Save */}
                        <td className="py-3 pl-3 pr-5">
                          <div className="flex items-center gap-1.5">
                            <input
                              ref={(el) => {
                                inputRefs.current[order.id] = el;
                              }}
                              type="text"
                              value={draftVal}
                              disabled={isSavingRow || isBatchSaving}
                              onChange={(e) =>
                                setDraftsByOrderId((prev) => ({
                                  ...prev,
                                  [order.id]: e.target.value,
                                }))
                              }
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && isDirty) {
                                  e.preventDefault();
                                  void handleSaveSingleRow(order, nextOrderId);
                                }
                              }}
                              placeholder={
                                order.requireTaxInvoice
                                  ? 'กรอกเลขใบกำกับ/บิล...'
                                  : 'กรอกหมายเลขบิล...'
                              }
                              aria-label={`หมายเลขบิลสำหรับออเดอร์ ${order.orderNumber}`}
                              className={`h-8 flex-1 min-w-[140px] px-2.5 rounded-lg border font-mono text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500/20 transition-colors placeholder:font-sans placeholder:font-normal placeholder:text-slate-400 ${
                                isDirty
                                  ? 'border-teal-500 bg-white'
                                  : billNo
                                  ? 'border-emerald-300 bg-emerald-50/30'
                                  : order.requireTaxInvoice
                                  ? 'border-rose-300 bg-white focus:border-rose-500'
                                  : 'border-slate-200 bg-slate-50 focus:bg-white focus:border-[#0F766E]'
                              }`}
                            />

                            <button
                              type="button"
                              disabled={!isDirty || isSavingRow || isBatchSaving}
                              onClick={() => void handleSaveSingleRow(order, nextOrderId)}
                              className={`h-8 px-2.5 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1 transition-colors whitespace-nowrap shrink-0 ${
                                isJustSaved && !isDirty
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 cursor-default'
                                  : isDirty
                                  ? 'bg-[#0F766E] hover:bg-teal-800 text-white cursor-pointer'
                                  : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                              }`}
                            >
                              {isSavingRow ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : isJustSaved && !isDirty ? (
                                <Check className="w-3.5 h-3.5" />
                              ) : (
                                <Save className="w-3.5 h-3.5" />
                              )}
                              <span>{isJustSaved && !isDirty ? 'แล้ว' : 'บันทึก'}</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Card List */}
            <div className="md:hidden divide-y divide-slate-200">
              {visibleEntries.map((entry) => {
                const { order, channel, billNo, needsBill } = entry;
                const statusMeta = getOrderStatusMeta(order.status);
                const draftVal =
                  draftsByOrderId[order.id] !== undefined ? draftsByOrderId[order.id] : billNo;
                const isDirty = draftVal.trim() !== billNo;
                const isSavingRow = Boolean(savingOrderIds[order.id]);
                const isJustSaved = Boolean(justSavedOrderIds[order.id]);
                const itemsPreview = (order.items || [])
                  .map((it) => `${it.name} ×${it.quantity}`)
                  .join(', ');
                const taxInfo = order.taxInvoiceDetails;

                return (
                  <div
                    key={order.id}
                    className={`p-3.5 space-y-2.5 tabular-nums ${
                      isDirty
                        ? 'bg-teal-50/40'
                        : order.requireTaxInvoice
                        ? 'bg-rose-50/45'
                        : 'bg-white'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() => onSelectOrder?.(order)}
                            className="font-mono text-sm font-extrabold text-[#0F766E] hover:underline cursor-pointer"
                          >
                            #{order.orderNumber}
                          </button>
                          <span className="text-[11px] font-semibold text-slate-500">
                            · {channel === 'sales' ? 'งานเซลล์' : 'งานพ่วง'} ·{' '}
                            <span className={statusMeta.textClass}>{statusMeta.label}</span>
                          </span>
                        </div>
                        <div className="font-bold text-slate-900 text-xs mt-0.5">
                          {order.customerName}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {order.salespersonName || '-'}
                          {(order.deliveryVehicle || order.deliveryDriverName) && (
                            <span>
                              {' '}· {order.deliveryVehicle || ''}
                              {order.deliveryVehicle && order.deliveryDriverName ? ' / ' : ''}
                              {order.deliveryDriverName || ''}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <div className="font-mono text-sm font-extrabold text-[#1D4ED8]">
                          ฿{(order.netAmount ?? 0).toLocaleString()}
                        </div>
                        <div
                          className={`text-[10px] font-bold ${
                            needsBill ? 'text-amber-700' : 'text-emerald-700'
                          }`}
                        >
                          {needsBill ? 'รอเปิดบิล' : 'เปิดบิลแล้ว'}
                        </div>
                      </div>
                    </div>

                    {itemsPreview && (
                      <div className="text-[11px] text-slate-500 line-clamp-2">{itemsPreview}</div>
                    )}

                    {order.requireTaxInvoice && (
                      <div className="rounded-lg bg-white border border-rose-200 px-2.5 py-2 text-[11px] text-rose-950 space-y-0.5">
                        <div className="inline-flex items-center gap-1 font-extrabold text-rose-700">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          <span>แจ้งเตือน: ขอใบกำกับภาษี</span>
                        </div>
                        <div className="font-bold">
                          {taxInfo?.companyName || order.customerName}
                        </div>
                        {taxInfo?.taxId && (
                          <div className="font-mono text-rose-800">
                            เลขผู้เสียภาษี: {taxInfo.taxId} (
                            {taxInfo.branchType === 'branch'
                              ? `สาขา ${taxInfo.branchNumber || '-'}`
                              : 'สำนักงานใหญ่'}
                            )
                          </div>
                        )}
                      </div>
                    )}

                    <div className="flex items-center gap-1.5 pt-0.5">
                      <input
                        type="text"
                        value={draftVal}
                        disabled={isSavingRow || isBatchSaving}
                        onChange={(e) =>
                          setDraftsByOrderId((prev) => ({
                            ...prev,
                            [order.id]: e.target.value,
                          }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && isDirty) {
                            e.preventDefault();
                            void handleSaveSingleRow(order);
                          }
                        }}
                        placeholder={
                          order.requireTaxInvoice ? 'กรอกเลขใบกำกับ/บิล...' : 'กรอกหมายเลขบิล...'
                        }
                        className={`h-9 flex-1 px-3 rounded-lg border font-mono text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500/20 placeholder:font-sans placeholder:font-normal placeholder:text-slate-400 ${
                          isDirty
                            ? 'border-teal-500 bg-white'
                            : billNo
                            ? 'border-emerald-300 bg-emerald-50/30'
                            : order.requireTaxInvoice
                            ? 'border-rose-300 bg-white'
                            : 'border-slate-200 bg-slate-50 focus:bg-white'
                        }`}
                      />
                      <button
                        type="button"
                        disabled={!isDirty || isSavingRow || isBatchSaving}
                        onClick={() => void handleSaveSingleRow(order)}
                        className={`h-9 px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1 whitespace-nowrap shrink-0 ${
                          isJustSaved && !isDirty
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : isDirty
                            ? 'bg-[#0F766E] text-white cursor-pointer'
                            : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                        }`}
                      >
                        {isSavingRow ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : isJustSaved && !isDirty ? (
                          <Check className="w-3.5 h-3.5" />
                        ) : (
                          <Save className="w-3.5 h-3.5" />
                        )}
                        <span>{isJustSaved && !isDirty ? 'แล้ว' : 'บันทึก'}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {filteredEntries.length > visibleCount && (
              <div className="p-3 border-t border-slate-200 bg-slate-50/50 text-center">
                <button
                  type="button"
                  onClick={() => setVisibleCount((prev) => prev + 60)}
                  className="h-9 px-4 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-xs font-bold text-slate-700 cursor-pointer"
                >
                  แสดงเพิ่มเติม (+60 จากทั้งหมด {filteredEntries.length.toLocaleString()} รายการ)
                </button>
              </div>
            )}
          </>
        )}

        {/* 6. Footer Summary & Bulk Save Strip */}
        <div className="px-4 sm:px-5 py-3 bg-slate-50/80 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2.5 tabular-nums">
          <div className="text-xs text-slate-600">
            {dirtyEntries.length > 0 ? (
              <span className="font-bold text-[#0F766E]">
                มีหมายเลขบิลที่แก้ไขรอการบันทึก {dirtyEntries.length} รายการ
              </span>
            ) : (
              <span>
                วันที่ {formatThaiDateShort(selectedDate, { shortYear: true })} · แสดง{' '}
                {visibleEntries.length.toLocaleString()} จาก{' '}
                {filteredEntries.length.toLocaleString()} รายการ (เฉพาะออเดอร์ที่จัดลงรถแล้ว)
              </span>
            )}
          </div>

          {dirtyEntries.length > 0 && (
            <div className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                disabled={isBatchSaving}
                onClick={() => setDraftsByOrderId({})}
                className="h-8 px-3 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-600 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>ล้างค่าที่ยังไม่บันทึก</span>
              </button>
              <button
                type="button"
                disabled={isBatchSaving}
                onClick={() => void handleSaveAllDirty()}
                className="h-8 px-3.5 rounded-lg bg-[#0F766E] hover:bg-teal-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {isBatchSaving ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                <span>
                  {isBatchSaving
                    ? 'กำลังบันทึกทั้งหมด...'
                    : `บันทึกทั้งหมด (${dirtyEntries.length})`}
                </span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
