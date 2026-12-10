import React, { useState, useMemo } from 'react';
import { Order, StaffUser, Customer, Route } from '../types';
import {
  TrendingUp,
  TrendingDown,
  Minus,
  DollarSign,
  Package,
  Truck,
  CheckCircle2,
  Calendar,
  Users,
  UserPlus,
  Award,
  ArrowUpRight,
  ArrowRight,
  BarChart3,
} from 'lucide-react';
import { doesRouteBelongToUser, isCustomerBelongingToUser } from '../utils/callPlanUtils';
import { parseDateRobust, THAI_SHORT_MONTHS } from '../utils/dateUtils';
import {
  getDataScope,
  getSalesDivisionLabel,
  getScopedTeamMembers,
  getUserSalesDivision,
  isMotorcycleSalesRole,
  isOwnerInUserScope,
  matchesStaffRecordIdentity,
} from '../services/permissions';

interface DashboardViewProps {
  orders: Order[];
  customers?: Customer[];
  routes?: Route[];
  currentUser: StaffUser;
  onOpenExportExcel?: () => void;
  onOpenNewOrder: () => void;
  onNavigateToLogistics?: () => void;
  onNavigateToCustomers?: () => void;
}




// Extract the earliest reliable acquisition/registration date of a customer
function resolveCustomerAcquiredDate(
  customer: Customer,
  earliestOrderByCustomerName: Map<string, Date>
): Date | null {
  const minValidMs = new Date(2020, 0, 1).getTime();
  const maxValidMs = Date.now() + 24 * 60 * 60 * 1000;

  // 1. Check creation timestamp embedded in customer ID (e.g., "CUST-1731234567890" or "1731234567890")
  const idStr = String(customer.id || '').trim();
  const tsMatch = idStr.match(/(?:^|-)(\d{13})$/);
  if (tsMatch) {
    const ms = Number(tsMatch[1]);
    if (Number.isFinite(ms) && ms >= minValidMs && ms <= maxValidMs) {
      return new Date(ms);
    }
  }

  // 2. Check customer.updatedAt if valid
  if (customer.updatedAt && String(customer.updatedAt).trim()) {
    const parsed = parseDateRobust(String(customer.updatedAt).trim());
    const ms = parsed.getTime();
    if (!isNaN(ms) && ms >= minValidMs && ms <= maxValidMs) {
      return parsed;
    }
  }

  // 3. Fallback: earliest order placed by this customer
  const cleanName = String(customer.name || '').trim().toLowerCase();
  if (cleanName && earliestOrderByCustomerName.has(cleanName)) {
    return earliestOrderByCustomerName.get(cleanName) || null;
  }

  return null;
}

export const DashboardView: React.FC<DashboardViewProps> = React.memo(({
  orders,
  customers = [],
  routes = [],
  currentUser,
  onNavigateToLogistics,
  onNavigateToCustomers,
}) => {
  const [period, setPeriod] = useState<'today' | '7days' | 'month' | 'all'>('7days');
  const [ownerViewMode, setOwnerViewMode] = useState<'team' | 'mine'>('team');
  const [customerChartMonths, setCustomerChartMonths] = useState<6 | 12>(6);
  const [activeCustomerMonthKey, setActiveCustomerMonthKey] = useState<string | null>(null);

  // Scope orders & customers according to user's effective sales data scope ('own' | 'team' | 'all')
  const salesScope = getDataScope(currentUser, 'sales');
  const isOwnScope = salesScope === 'own';
  const isTeamScope = salesScope === 'team';
  const isSalesMotocycleRole = isMotorcycleSalesRole(currentUser.role);
  const divisionLabel = getSalesDivisionLabel(getUserSalesDivision(currentUser));
  const isViewingMineOnly = isOwnScope || ownerViewMode === 'mine';

  const scopeAuthorizedOrders = useMemo(() => {
    if (salesScope === 'all') return orders;
    return orders.filter((ord) =>
      isOwnerInUserScope(currentUser, 'sales', {
        id: ord.salespersonId,
        name: ord.salespersonName,
        email: ord.salespersonEmail,
      })
    );
  }, [orders, currentUser, salesScope]);

  const scopedOrders = useMemo(() => {
    if (isViewingMineOnly) {
      return scopeAuthorizedOrders.filter((ord) =>
        matchesStaffRecordIdentity(currentUser, {
          id: ord.salespersonId,
          name: ord.salespersonName,
          email: ord.salespersonEmail,
        })
      );
    }
    return scopeAuthorizedOrders;
  }, [scopeAuthorizedOrders, isViewingMineOnly, currentUser]);

  // Valid (non-cancelled) orders for revenue & sales analytics
  const validOrders = scopedOrders.filter((ord) => ord.status !== 'cancelled');

  // Filter orders by selected period
  const filteredOrders = scopedOrders.filter((ord) => {
    const ordDate = parseDateRobust(ord.createdAt);
    const now = new Date();

    if (period === 'today') {
      return (
        ordDate.getDate() === now.getDate() &&
        ordDate.getMonth() === now.getMonth() &&
        ordDate.getFullYear() === now.getFullYear()
      );
    }
    if (period === '7days') {
      const past7 = new Date(now);
      past7.setDate(now.getDate() - 7);
      return ordDate >= past7;
    }
    if (period === 'month') {
      return (
        ordDate.getMonth() === now.getMonth() &&
        ordDate.getFullYear() === now.getFullYear()
      );
    }
    return true;
  });

  const validFilteredOrders = filteredOrders.filter((ord) => ord.status !== 'cancelled');

  // Calculate Today's specific metrics (excluding cancelled)
  const today = new Date();
  const todayOrders = validOrders.filter((ord) => {
    const d = parseDateRobust(ord.createdAt);
    return (
      d.getDate() === today.getDate() &&
      d.getMonth() === today.getMonth() &&
      d.getFullYear() === today.getFullYear()
    );
  });
  const todaySales = todayOrders.reduce((sum, ord) => sum + (ord.netAmount || 0), 0);

  // Period Metrics (excluding cancelled from sales/units/order count)
  const totalSales = validFilteredOrders.reduce((sum, ord) => sum + (ord.netAmount || 0), 0);
  const totalOrdersCount = validFilteredOrders.length;
  const avgOrderValue = totalOrdersCount > 0 ? Math.round(totalSales / totalOrdersCount) : 0;
  const totalUnitsSold = validFilteredOrders.reduce(
    (sum, ord) => sum + (ord.items || []).reduce((iSum, it) => iSum + (it.quantity || 0), 0),
    0
  );
  const pendingDeliveries = filteredOrders.filter((ord) => ord.status === 'pending' || ord.status === 'delivering').length;
  const completedOrders = filteredOrders.filter((ord) => ord.status === 'completed').length;

  // 1. Group sales by day (for bar chart)
  const salesByDayMap: Record<string, { label: string; amount: number; count: number }> = {};
  // Prepare last 7 days keys
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const key = `${year}-${month}-${day}`;
    const label = d.toLocaleDateString('th-TH', { weekday: 'short', day: 'numeric', month: 'short' });
    salesByDayMap[key] = { label, amount: 0, count: 0 };
  }

  validOrders.forEach((ord) => {
    const d = parseDateRobust(ord.createdAt);
    // Format to YYYY-MM-DD (local time)
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const key = `${year}-${month}-${day}`;
    
    if (salesByDayMap[key]) {
      salesByDayMap[key].amount += (ord.netAmount || 0);
      salesByDayMap[key].count += 1;
    }
  });

  const dailyChartData = Object.values(salesByDayMap);
  const maxDayAmount = Math.max(...dailyChartData.map((d) => d.amount), 1);

  // 2. Sales by Salesperson
  const salesByPersonMap: Record<string, { name: string; revenue: number; ordersCount: number }> = {};
  validFilteredOrders.forEach((ord) => {
    const name = ord.salespersonName;
    if (!salesByPersonMap[name]) {
      salesByPersonMap[name] = { name, revenue: 0, ordersCount: 0 };
    }
    salesByPersonMap[name].revenue += (ord.netAmount || 0);
    salesByPersonMap[name].ordersCount += 1;
  });

  const salespersonData = Object.values(salesByPersonMap).sort((a, b) => b.revenue - a.revenue);
  const maxSalespersonRevenue = Math.max(...salespersonData.map((s) => s.revenue), 1);

  // 3. Top Products
  const productSalesMap: Record<string, { name: string; quantity: number; revenue: number }> = {};
  validFilteredOrders.forEach((ord) => {
    (ord.items || []).forEach((it) => {
      if (!productSalesMap[it.name]) {
        productSalesMap[it.name] = { name: it.name, quantity: 0, revenue: 0 };
      }
      productSalesMap[it.name].quantity += (it.quantity || 0);
      productSalesMap[it.name].revenue += (it.subtotal || 0);
    });
  });

  const topProducts = Object.values(productSalesMap)
    .sort((a, b) => b.quantity - a.quantity)
    .slice(0, 5);
  const maxProductQty = Math.max(...topProducts.map((p) => p.quantity), 1);

  // 4. Monthly New Customers Growth Analytics (Role & team-scoped)
  const customerGrowthStats = useMemo(() => {
    const teamMembers = isTeamScope ? getScopedTeamMembers(currentUser, undefined, 'sales') : [];
    const userOwnedRoutes = isViewingMineOnly
      ? routes.filter((r) => doesRouteBelongToUser(r, currentUser))
      : isTeamScope
        ? routes.filter((r) => teamMembers.some((member) => doesRouteBelongToUser(r, member)))
        : routes;

    const scopedCustomers = isViewingMineOnly
      ? customers.filter((c) => isCustomerBelongingToUser(c, currentUser, userOwnedRoutes, routes))
      : isTeamScope
        ? customers.filter((c) =>
            teamMembers.some((member) =>
              isCustomerBelongingToUser(c, member, userOwnedRoutes, routes)
            )
          )
        : customers;

    // Earliest order date per customer name as fallback for legacy rows without timestamp
    const earliestOrderByCustomerName = new Map<string, Date>();
    validOrders.forEach((ord) => {
      const key = String(ord.customerName || '').trim().toLowerCase();
      if (!key || !ord.createdAt) return;
      const d = parseDateRobust(ord.createdAt);
      if (isNaN(d.getTime())) return;
      const prev = earliestOrderByCustomerName.get(key);
      if (!prev || d.getTime() < prev.getTime()) {
        earliestOrderByCustomerName.set(key, d);
      }
    });

    const now = new Date();
    const monthsList: Array<{
      key: string;
      shortLabel: string;
      fullLabel: string;
      year: number;
      monthIndex: number;
      newCount: number;
      cumulativeCount: number;
      isCurrentMonth: boolean;
    }> = [];

    for (let i = customerChartMonths - 1; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const y = d.getFullYear();
      const m = d.getMonth();
      const thaiYearShort = String((y + 543) % 100).padStart(2, '0');
      const thaiYearFull = y + 543;
      const key = `${y}-${String(m + 1).padStart(2, '0')}`;
      monthsList.push({
        key,
        shortLabel: `${THAI_SHORT_MONTHS[m]} ${thaiYearShort}`,
        fullLabel: `${THAI_SHORT_MONTHS[m]} ${thaiYearFull}`,
        year: y,
        monthIndex: m,
        newCount: 0,
        cumulativeCount: 0,
        isCurrentMonth: i === 0,
      });
    }

    const monthBucketByKey = new Map(monthsList.map((m) => [m.key, m]));
    const firstWindowDate = new Date(monthsList[0].year, monthsList[0].monthIndex, 1);

    let baselineBeforeWindow = 0;
    let undatedCount = 0;

    scopedCustomers.forEach((cust) => {
      const acquiredDate = resolveCustomerAcquiredDate(cust, earliestOrderByCustomerName);
      if (!acquiredDate) {
        undatedCount += 1;
        return;
      }
      if (acquiredDate < firstWindowDate) {
        baselineBeforeWindow += 1;
        return;
      }
      const key = `${acquiredDate.getFullYear()}-${String(acquiredDate.getMonth() + 1).padStart(2, '0')}`;
      const bucket = monthBucketByKey.get(key);
      if (bucket) {
        bucket.newCount += 1;
      }
    });

    // Build running cumulative customer base across months
    let runningTotal = baselineBeforeWindow + undatedCount;
    monthsList.forEach((m) => {
      runningTotal += m.newCount;
      m.cumulativeCount = runningTotal;
    });

    const totalNewInWindow = monthsList.reduce((sum, m) => sum + m.newCount, 0);
    const currentMonthCount = monthsList[monthsList.length - 1]?.newCount || 0;
    const prevMonthCount = monthsList.length >= 2 ? monthsList[monthsList.length - 2].newCount : 0;
    const momDiff = currentMonthCount - prevMonthCount;
    const momPercent =
      prevMonthCount > 0
        ? Math.round((momDiff / prevMonthCount) * 100)
        : currentMonthCount > 0
        ? 100
        : 0;
    const avgPerMonth =
      monthsList.length > 0 ? Math.round((totalNewInWindow / monthsList.length) * 10) / 10 : 0;
    const maxMonthNewCount = Math.max(...monthsList.map((m) => m.newCount), 1);
    const peakMonth = monthsList.reduce(
      (best, cur) => (cur.newCount > best.newCount ? cur : best),
      monthsList[0]
    );

    return {
      monthsList,
      totalCustomers: scopedCustomers.length,
      totalNewInWindow,
      currentMonthCount,
      prevMonthCount,
      momDiff,
      momPercent,
      avgPerMonth,
      maxMonthNewCount,
      peakMonth,
    };
  }, [customers, routes, currentUser, isViewingMineOnly, isTeamScope, scopedOrders, customerChartMonths]);

  return (
    <div className="space-y-4 sm:space-y-5 pb-8">
      {/* Page Header & Period Filter */}
      <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/80 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center shadow-sm shadow-blue-600/20 shrink-0">
            <BarChart3 className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900 leading-tight">
              สรุปภาพรวมยอดขาย
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              {isViewingMineOnly
                ? `แสดง ${filteredOrders.length.toLocaleString()} จาก ${scopedOrders.length.toLocaleString()} รายการเฉพาะของคุณ${isSalesMotocycleRole ? ' (Total_DB_Online)' : ''}`
                : isTeamScope
                  ? `แสดง ${filteredOrders.length.toLocaleString()} จาก ${scopedOrders.length.toLocaleString()} รายการทั้งหมดในทีม${divisionLabel ? ` ${divisionLabel}` : ''}${isSalesMotocycleRole ? ' (Total_DB_Online)' : ''}`
                  : isSalesMotocycleRole
                    ? `แสดง ${filteredOrders.length.toLocaleString()} จาก ${scopedOrders.length.toLocaleString()} รายการ (ดึงยอดขายจาก Total_DB_Online)`
                    : `แสดง ${filteredOrders.length.toLocaleString()} จาก ${scopedOrders.length.toLocaleString()} รายการทั้งหมดในระบบ`}
            </p>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
          {!isOwnScope && (
            <div className="inline-flex nordic-segmented text-xs w-full sm:w-auto shrink-0">
              <button
                type="button"
                onClick={() => setOwnerViewMode('team')}
                className={`flex-1 sm:flex-none text-center px-3 py-1.5 rounded-lg font-medium transition-all cursor-pointer whitespace-nowrap ${
                  ownerViewMode === 'team'
                    ? 'bg-white text-blue-700 shadow-xs font-semibold'
                    : 'text-slate-500 hover:text-[#0F172A]'
                }`}
              >
                {isTeamScope
                  ? divisionLabel
                    ? `ทีม ${divisionLabel}`
                    : 'ทั้งทีม'
                  : 'ทั้งบริษัท'}
              </button>
              <button
                type="button"
                onClick={() => setOwnerViewMode('mine')}
                className={`flex-1 sm:flex-none text-center px-3 py-1.5 rounded-lg font-medium transition-all cursor-pointer whitespace-nowrap ${
                  ownerViewMode === 'mine'
                    ? 'bg-white text-blue-700 shadow-xs font-semibold'
                    : 'text-slate-500 hover:text-[#0F172A]'
                }`}
              >
                เฉพาะของฉัน
              </button>
            </div>
          )}

          <div className="inline-flex nordic-segmented text-xs w-full sm:w-auto shrink-0">
            {(
              [
                { id: 'today', label: 'วันนี้' },
                { id: '7days', label: '7 วันล่าสุด' },
                { id: 'month', label: 'เดือนนี้' },
                { id: 'all', label: 'ทั้งหมด' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setPeriod(item.id)}
                className={`flex-1 sm:flex-none text-center px-3.5 py-1.5 rounded-lg font-medium transition-all cursor-pointer whitespace-nowrap ${
                  period === item.id
                    ? 'bg-white text-[#0F172A] shadow-xs font-semibold'
                    : 'text-slate-500 hover:text-[#0F172A]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* =========================================================================
          BENTO ROW 1: 2-Column Focal Split (Sales Trend + Salesperson Progress)
         ========================================================================= */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left Focal Bento Tile (7 cols): 7-Day Sales Trend */}
        <div className="lg:col-span-7 nordic-card p-5 sm:p-6 flex flex-col justify-between w-full overflow-hidden">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-5">
            <div>
              <h3 className="text-[15px] font-semibold text-[#0F172A] tracking-tight">
                แนวโน้มยอดขายรายวัน (7 วันล่าสุด)
              </h3>
              <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
                ยอดรวม 7 วัน · ฿{dailyChartData.reduce((s, d) => s + (d.amount || 0), 0).toLocaleString()}
              </p>
            </div>
          </div>

          <div className="h-52 flex items-end gap-2 sm:gap-3.5 justify-between border-b border-slate-100 pb-2.5 pt-6 w-full">
            {dailyChartData.map((d, idx) => {
              const heightPercent = Math.max(8, Math.round((d.amount / maxDayAmount) * 100));
              const isToday = idx === dailyChartData.length - 1;

              return (
                <div key={idx} className="flex-1 min-w-0 flex flex-col items-center gap-2 group h-full justify-end relative">
                  <div className="opacity-0 group-hover:opacity-100 transition-opacity bg-[#0F172A] text-white text-[10px] px-2.5 py-1.5 rounded-lg shadow-md pointer-events-none whitespace-nowrap absolute -top-9 left-1/2 -translate-x-1/2 z-20 tabular-nums">
                    ฿{(d.amount ?? 0).toLocaleString()} ({d.count} ออเดอร์)
                  </div>

                  <div className="w-full flex justify-center items-end h-full">
                    <div
                      style={{ height: `${heightPercent}%` }}
                      className={`w-full max-w-[36px] sm:max-w-[46px] rounded-t-xl transition-all duration-200 relative ${
                        d.amount === 0
                          ? 'bg-slate-100'
                          : isToday
                          ? 'bg-[#2563EB]'
                          : 'bg-blue-200 group-hover:bg-[#2563EB]/75'
                      }`}
                    >
                      {d.amount > 0 && (
                        <span className="absolute -top-5 left-1/2 -translate-x-1/2 text-[10px] font-semibold text-slate-600 tabular-nums">
                          ฿{d.amount >= 1000 ? `${Math.round(d.amount / 1000)}k` : d.amount}
                        </span>
                      )}
                    </div>
                  </div>

                  <span className={`text-[11px] text-center truncate w-full ${isToday ? 'font-semibold text-[#0F172A]' : 'text-slate-400'}`}>
                    {d.label.split(' ')[0]}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Right Focal Bento Tile (5 cols): Sales by Salesperson */}
        <div className="lg:col-span-5 nordic-card p-5 sm:p-6 flex flex-col w-full overflow-hidden">
          <div>
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-[15px] font-semibold text-[#0F172A] tracking-tight">
                ยอดขายแยกตามพนักงานขาย
              </h3>
              <span className="text-xs text-slate-400">ผลงานตามช่วงเวลา</span>
            </div>

            <div className="space-y-4 tabular-nums">
              {salespersonData.length === 0 ? (
                <p className="text-xs text-slate-400 text-center py-8">ยังไม่มีข้อมูลยอดขาย</p>
              ) : (
                salespersonData.map((staff, idx) => {
                  const percent = Math.round((staff.revenue / maxSalespersonRevenue) * 100);
                  return (
                    <div key={idx} className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs gap-2">
                        <span className="font-medium text-[#0F172A] truncate">
                          {idx + 1}. {staff.name}
                        </span>
                        <span className="font-semibold text-[#0F172A] shrink-0">
                          ฿{(staff.revenue ?? 0).toLocaleString()}
                        </span>
                      </div>

                      <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          style={{ width: `${percent}%` }}
                          className={`h-full rounded-full ${idx === 0 ? 'bg-[#0F172A]' : 'bg-[#2563EB]'}`}
                        />
                      </div>

                      <div className="text-[11px] text-slate-400 text-right">
                        {staff.ordersCount} ออเดอร์สำเร็จ
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>

      {/* =========================================================================
          BENTO ROW 2: 4-Column Crisp KPI Strip
         ========================================================================= */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 tabular-nums">
        <div className="nordic-card p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>ยอดขายวันนี้</span>
            <DollarSign className="w-4 h-4 text-[#2563EB]" />
          </div>
          <div className="mt-3">
            <div className="text-2xl sm:text-[26px] font-semibold text-[#0F172A] tracking-tight leading-none">
              ฿{(todaySales ?? 0).toLocaleString()}
            </div>
            <p className="text-[11px] text-slate-400 mt-2">
              ออเดอร์วันนี้ {todayOrders.length} รายการ
            </p>
          </div>
        </div>

        <div className="nordic-card p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>
              ยอดขายรวม ({period === '7days' ? '7 วัน' : period === 'month' ? 'เดือนนี้' : period === 'today' ? 'วันนี้' : 'ทั้งหมด'})
            </span>
            <TrendingUp className="w-4 h-4 text-slate-400" />
          </div>
          <div className="mt-3">
            <div className="text-2xl sm:text-[26px] font-semibold text-[#0F172A] tracking-tight leading-none">
              ฿{(totalSales ?? 0).toLocaleString()}
            </div>
            <p className="text-[11px] text-slate-400 mt-2">
              เฉลี่ย ฿{(avgOrderValue ?? 0).toLocaleString()} / ออเดอร์
            </p>
          </div>
        </div>

        <div className="nordic-card p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>จำนวนออเดอร์ &amp; สินค้า</span>
            <Package className="w-4 h-4 text-slate-400" />
          </div>
          <div className="mt-3">
            <div className="text-2xl sm:text-[26px] font-semibold text-[#0F172A] tracking-tight leading-none">
              {totalOrdersCount.toLocaleString()}
            </div>
            <p className="text-[11px] text-slate-400 mt-2">
              ขายได้ทั้งหมด {(totalUnitsSold ?? 0).toLocaleString()} ชิ้น
            </p>
          </div>
        </div>

        <div
          onClick={onNavigateToLogistics}
          className={`p-5 flex flex-col justify-between ${
            onNavigateToLogistics ? 'nordic-card-interactive cursor-pointer' : 'nordic-card'
          }`}
          title={onNavigateToLogistics ? 'คลิกเพื่อไปที่เมนูโลจิสติกส์ จัดการแผนงานจัดส่ง' : undefined}
        >
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>สถานะการจัดส่ง</span>
            <Truck className="w-4 h-4 text-slate-400" />
          </div>
          <div className="mt-3">
            <div className="flex items-baseline gap-2">
              <span className="text-2xl sm:text-[26px] font-semibold text-[#0F172A] tracking-tight leading-none">
                {pendingDeliveries.toLocaleString()}
              </span>
              <span className="text-xs font-medium text-amber-600">รอจัดส่ง</span>
            </div>
            <p className="text-[11px] text-emerald-600 mt-2">
              ส่งมอบสำเร็จ {completedOrders.toLocaleString()} รายการ
            </p>
          </div>
        </div>
      </div>

      {/* =========================================================================
          BENTO ROW 3: Monthly New Customers Growth Card (Single Elevation)
         ========================================================================= */}
      <div className="nordic-card overflow-hidden w-full">
        <div className="px-5 sm:px-6 py-4 sm:py-5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-[15px] font-semibold text-[#0F172A] tracking-tight">
              แนวโน้มลูกค้าใหม่รายเดือน
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {isViewingMineOnly
                ? 'จำนวนร้านค้าใหม่ในสายงานของคุณแยกตามเดือน'
                : isTeamScope
                  ? `จำนวนร้านค้าใหม่ในทีม${divisionLabel ? ` ${divisionLabel}` : ''}แยกตามเดือน`
                  : 'จำนวนร้านค้าใหม่ที่เพิ่มเข้าระบบแยกตามเดือน'}
            </p>
          </div>

          <div className="flex items-center gap-2.5 self-start sm:self-auto flex-wrap">
            <div className="inline-flex nordic-segmented text-xs">
              <button
                type="button"
                onClick={() => {
                  setCustomerChartMonths(6);
                  setActiveCustomerMonthKey(null);
                }}
                className={`px-3 py-1 rounded-lg font-medium transition-all cursor-pointer ${
                  customerChartMonths === 6
                    ? 'bg-white text-[#0F172A] shadow-xs font-semibold'
                    : 'text-slate-500 hover:text-[#0F172A]'
                }`}
              >
                6 เดือน
              </button>
              <button
                type="button"
                onClick={() => {
                  setCustomerChartMonths(12);
                  setActiveCustomerMonthKey(null);
                }}
                className={`px-3 py-1 rounded-lg font-medium transition-all cursor-pointer ${
                  customerChartMonths === 12
                    ? 'bg-white text-[#0F172A] shadow-xs font-semibold'
                    : 'text-slate-500 hover:text-[#0F172A]'
                }`}
              >
                12 เดือน
              </button>
            </div>

            {onNavigateToCustomers && (
              <button
                type="button"
                onClick={onNavigateToCustomers}
                className="inline-flex items-center gap-1 px-3 py-1.5 nordic-btn-soft text-xs font-medium cursor-pointer"
              >
                <span>ดูลูกค้าทั้งหมด</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Clean Divided Stat Strip (No Nested Boxes) */}
        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-100 border-b border-slate-100 tabular-nums">
          <div className="p-4 sm:p-5">
            <div className="text-xs text-slate-400">ลูกค้าใหม่เดือนนี้</div>
            <div className="mt-1.5 flex items-baseline gap-2 flex-wrap">
              <span className="text-xl font-semibold text-[#0F172A]">
                {customerGrowthStats.currentMonthCount.toLocaleString()}
              </span>
              <span className="text-xs text-slate-400">ราย</span>
              <span
                className={`inline-flex items-center gap-0.5 text-xs font-medium ${
                  customerGrowthStats.momDiff > 0
                    ? 'text-emerald-600'
                    : customerGrowthStats.momDiff < 0
                    ? 'text-rose-600'
                    : 'text-slate-400'
                }`}
              >
                {customerGrowthStats.momDiff > 0 ? (
                  <TrendingUp className="w-3 h-3" />
                ) : customerGrowthStats.momDiff < 0 ? (
                  <TrendingDown className="w-3 h-3" />
                ) : (
                  <Minus className="w-3 h-3" />
                )}
                <span>
                  {customerGrowthStats.momDiff > 0 ? '+' : ''}
                  {customerGrowthStats.momPercent}%
                </span>
              </span>
            </div>
          </div>

          <div className="p-4 sm:p-5">
            <div className="text-xs text-slate-400">เดือนก่อนหน้า</div>
            <div className="mt-1.5 flex items-baseline gap-1.5">
              <span className="text-xl font-semibold text-[#0F172A]">
                {customerGrowthStats.prevMonthCount.toLocaleString()}
              </span>
              <span className="text-xs text-slate-400">ราย</span>
            </div>
          </div>

          <div className="p-4 sm:p-5">
            <div className="text-xs text-slate-400">เฉลี่ย ({customerChartMonths} เดือน)</div>
            <div className="mt-1.5 flex items-baseline gap-1.5">
              <span className="text-xl font-semibold text-[#0F172A]">
                {customerGrowthStats.avgPerMonth.toLocaleString()}
              </span>
              <span className="text-xs text-slate-400">ราย/เดือน</span>
            </div>
          </div>

          <div className="p-4 sm:p-5">
            <div className="text-xs text-slate-400">ฐานลูกค้าทั้งหมด</div>
            <div className="mt-1.5 flex items-baseline gap-1.5">
              <span className="text-xl font-semibold text-[#0F172A]">
                {customerGrowthStats.totalCustomers.toLocaleString()}
              </span>
              <span className="text-xs text-slate-400">ราย</span>
            </div>
          </div>
        </div>

        {/* Monthly Bar Chart */}
        <div className="p-5 sm:p-6 space-y-4">
          <div className="overflow-x-auto">
            <div className={`relative pt-7 pb-2 ${customerChartMonths === 12 ? 'min-w-[540px]' : 'w-full'}`}>
              <div className="absolute inset-x-0 top-7 bottom-9 pointer-events-none flex flex-col justify-between">
                <div className="border-t border-dashed border-slate-100 w-full" />
                <div className="border-t border-dashed border-slate-100 w-full" />
                <div className="border-t border-slate-100 w-full" />
              </div>

              <div className="h-48 flex items-end gap-2 sm:gap-3 justify-between relative z-10">
                {customerGrowthStats.monthsList.map((m) => {
                  const heightPercent =
                    m.newCount > 0
                      ? Math.max(12, Math.round((m.newCount / customerGrowthStats.maxMonthNewCount) * 100))
                      : 4;
                  const isSelected = activeCustomerMonthKey === m.key;
                  const isPeak =
                    customerGrowthStats.peakMonth &&
                    customerGrowthStats.peakMonth.newCount > 0 &&
                    m.key === customerGrowthStats.peakMonth.key;

                  return (
                    <button
                      key={m.key}
                      type="button"
                      onMouseEnter={() => setActiveCustomerMonthKey(m.key)}
                      onMouseLeave={() => setActiveCustomerMonthKey(null)}
                      onClick={() => setActiveCustomerMonthKey((prev) => (prev === m.key ? null : m.key))}
                      className="flex-1 min-w-0 flex flex-col items-center gap-2 group h-full justify-end relative cursor-pointer focus:outline-none"
                    >
                      <div
                        className={`transition-opacity bg-[#0F172A] text-white text-[10px] px-2.5 py-1.5 rounded-lg shadow-md pointer-events-none whitespace-nowrap absolute -top-9 left-1/2 -translate-x-1/2 z-20 tabular-nums ${
                          isSelected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                        }`}
                      >
                        <span className="font-semibold">{m.fullLabel}:</span> +{m.newCount} ราย (สะสม {m.cumulativeCount.toLocaleString()})
                      </div>

                      <div className="w-full flex justify-center items-end h-full">
                        <div
                          style={{ height: `${heightPercent}%` }}
                          className={`w-full ${
                            customerChartMonths === 12
                              ? 'max-w-[28px] sm:max-w-[36px]'
                              : 'max-w-[38px] sm:max-w-[50px]'
                          } rounded-t-xl transition-all duration-200 relative ${
                            m.newCount === 0
                              ? 'bg-slate-100'
                              : m.isCurrentMonth
                              ? 'bg-[#2563EB]'
                              : isPeak
                              ? 'bg-[#0F172A]'
                              : isSelected
                              ? 'bg-[#2563EB]/80'
                              : 'bg-blue-200 group-hover:bg-[#2563EB]/70'
                          }`}
                        >
                          <span
                            className={`absolute -top-5 left-1/2 -translate-x-1/2 text-[10px] font-semibold tabular-nums block ${
                              m.newCount > 0
                                ? m.isCurrentMonth
                                  ? 'text-[#2563EB]'
                                  : 'text-slate-600'
                                : 'text-slate-300'
                            }`}
                          >
                            {m.newCount}
                          </span>
                        </div>
                      </div>

                      <span
                        className={`text-[11px] text-center truncate w-full block ${
                          m.isCurrentMonth ? 'text-[#0F172A] font-semibold' : 'text-slate-400'
                        }`}
                      >
                        {m.shortLabel}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-500">
            <div className="flex items-center gap-4 flex-wrap">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#2563EB] inline-block" />
                <span>เดือนปัจจุบัน</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-blue-200 inline-block" />
                <span>เดือนที่ผ่านมา</span>
              </span>
            </div>

            <div className="tabular-nums">
              {customerGrowthStats.totalNewInWindow > 0 && customerGrowthStats.peakMonth ? (
                <span>
                  เพิ่มใหม่รวม{' '}
                  <strong className="text-[#0F172A] font-semibold">{customerGrowthStats.totalNewInWindow.toLocaleString()} ราย</strong>{' '}
                  · สูงสุด {customerGrowthStats.peakMonth.fullLabel} ({customerGrowthStats.peakMonth.newCount} ราย)
                </span>
              ) : (
                <span>ยังไม่มีลูกค้าใหม่ในช่วง {customerChartMonths} เดือนล่าสุด</span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* =========================================================================
          BENTO ROW 4: Top 5 Products Table
         ========================================================================= */}
      <div className="nordic-card overflow-hidden w-full">
        <div className="px-5 sm:px-6 py-4 sm:py-5 border-b border-slate-100 flex items-center justify-between gap-2">
          <div>
            <h3 className="text-[15px] font-semibold text-[#0F172A] tracking-tight">
              สินค้าขายดี 5 อันดับแรก
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">เรียงตามจำนวนชิ้นที่จำหน่ายได้</p>
          </div>
          <span className="text-xs text-slate-400 tabular-nums">{topProducts.length} รายการ</span>
        </div>

        <div className="divide-y divide-slate-100 px-5 sm:px-6 tabular-nums">
          {topProducts.map((prod, idx) => {
            const barWidth = Math.round((prod.quantity / maxProductQty) * 100);
            return (
              <div key={idx} className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-3.5 min-w-0 flex-1">
                  <span className="w-6 text-center font-semibold text-slate-400 shrink-0">
                    0{idx + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-[#0F172A] text-[13px] truncate">{prod.name}</div>
                    <div className="w-full max-w-[180px] h-1.5 bg-slate-100 rounded-full mt-1.5 overflow-hidden">
                      <div style={{ width: `${barWidth}%` }} className="h-full bg-[#2563EB] rounded-full" />
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-6 shrink-0 pl-9 sm:pl-0">
                  <div className="text-left sm:text-right">
                    <span className="text-slate-400 block text-[11px]">จำนวนขาย</span>
                    <span className="font-medium text-[#0F172A]">{(prod.quantity ?? 0).toLocaleString()} ชิ้น</span>
                  </div>

                  <div className="text-right min-w-[96px]">
                    <span className="text-slate-400 block text-[11px]">ยอดขายรวม</span>
                    <span className="font-semibold text-[#0F172A] text-[13px]">
                      ฿{(prod.revenue ?? 0).toLocaleString()}
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
});
