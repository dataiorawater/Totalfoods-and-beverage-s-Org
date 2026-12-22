import React, { useState, useMemo } from 'react';
import {
  Order,
  VehicleMaintenanceRecord,
  HiredVehicleTripRecord,
  DepositRecord,
  FleetVehicle,
  PartnerDepositVehicle,
  PartnerDepositDeduction,
  PartnerDepositWithdrawal,
} from '../types';
import {
  Truck,
  Car,
  CheckCircle2,
  Clock,
  Wrench,
  CircleDollarSign,
  ShieldCheck,
  ArrowRight,
  BarChart3,
  Calendar,
  Package,
  AlertTriangle,
} from 'lucide-react';
import { parseDateRobust, formatThaiDateShort, THAI_SHORT_MONTHS } from '../utils/dateUtils';
import { getVehicleComplianceAlerts, EXPIRY_WARNING_DAYS } from '../utils/fleetUtils';

interface LogisticsDashboardViewProps {
  orders: Order[];
  maintenanceRecords: VehicleMaintenanceRecord[];
  hiredVehicles: HiredVehicleTripRecord[];
  deposits: DepositRecord[];
  partnerDepositVehicles?: PartnerDepositVehicle[];
  partnerDepositDeductions?: PartnerDepositDeduction[];
  partnerDepositWithdrawals?: PartnerDepositWithdrawal[];
  fleetVehicles: FleetVehicle[];
  onNavigateToLogistics: () => void;
  onNavigateToMaintenance: () => void;
  onNavigateToHiredVehicles: () => void;
  onNavigateToDeposits: () => void;
  onNavigateToFleet: () => void;
}

export const LogisticsDashboardView: React.FC<LogisticsDashboardViewProps> = React.memo(({
  orders,
  maintenanceRecords,
  hiredVehicles,
  deposits,
  partnerDepositVehicles = [],
  partnerDepositDeductions = [],
  partnerDepositWithdrawals = [],
  fleetVehicles,
  onNavigateToLogistics,
  onNavigateToMaintenance,
  onNavigateToHiredVehicles,
  onNavigateToDeposits,
  onNavigateToFleet,
}) => {
  const [period, setPeriod] = useState<'today' | '7days' | 'month' | 'all'>('month');

  // Helper to check if a date matches the selected period
  const matchesPeriod = (dateStr?: string) => {
    if (period === 'all') return true;
    if (!dateStr) return false;
    const d = parseDateRobust(dateStr);
    if (isNaN(d.getTime())) return false;
    const now = new Date();
    if (period === 'today') {
      return (
        d.getDate() === now.getDate() &&
        d.getMonth() === now.getMonth() &&
        d.getFullYear() === now.getFullYear()
      );
    }
    if (period === '7days') {
      const past7 = new Date(now);
      past7.setDate(now.getDate() - 7);
      past7.setHours(0, 0, 0, 0);
      return d >= past7;
    }
    // month
    return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
  };

  // 1. Delivery & Orders Metrics
  const deliveryStats = useMemo(() => {
    const validOrders = orders.filter((o) => o.status !== 'cancelled');
    const scoped = validOrders.filter((o) => matchesPeriod(o.requestedDeliveryDate || o.createdAt));

    const pendingCount = scoped.filter((o) => o.status === 'pending').length;
    const confirmedCount = scoped.filter((o) => o.status === 'confirmed').length;
    const deliveringCount = scoped.filter((o) => o.status === 'delivering').length;
    const completedOrders = scoped.filter((o) => o.status === 'completed');
    const completedCount = completedOrders.length;
    const totalActiveQueue = pendingCount + confirmedCount + deliveringCount;
    const totalScoped = scoped.length;
    const completionRate = totalScoped > 0 ? Math.round((completedCount / totalScoped) * 100) : 0;
    const completedValue = completedOrders.reduce((sum, o) => sum + (o.netAmount || 0), 0);

    // Last 7 days delivery count trend
    const dailyMap: Record<string, { label: string; total: number; completed: number; amount: number }> = {};
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const label = d.toLocaleDateString('th-TH', { weekday: 'short', day: 'numeric', month: 'short' });
      dailyMap[key] = { label, total: 0, completed: 0, amount: 0 };
    }

    validOrders.forEach((o) => {
      const d = parseDateRobust(o.requestedDeliveryDate || o.createdAt);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      if (dailyMap[key]) {
        dailyMap[key].total += 1;
        dailyMap[key].amount += o.netAmount || 0;
        if (o.status === 'completed') dailyMap[key].completed += 1;
      }
    });

    const dailyTrend = Object.values(dailyMap);
    const maxDailyCount = Math.max(...dailyTrend.map((d) => d.total), 1);

    return {
      totalScoped,
      totalActiveQueue,
      pendingCount,
      confirmedCount,
      deliveringCount,
      completedCount,
      completionRate,
      completedValue,
      dailyTrend,
      maxDailyCount,
    };
  }, [orders, period]);

  // 2. Hired Vehicles & Deposits Metrics
  const logisticsFinanceStats = useMemo(() => {
    const scopedTrips = hiredVehicles.filter((t) => matchesPeriod(t.date));
    const hiredTotalNet = scopedTrips.reduce((sum, t) => sum + (t.netPayout || 0), 0);
    const hiredPendingCount = hiredVehicles.filter((t) => t.payoutStatus === 'pending').length;

    const totalPartnerDeductions = partnerDepositDeductions.reduce(
      (sum, d) => sum + (Number(d.amount) || 0),
      0
    );
    const totalPartnerWithdrawals = partnerDepositWithdrawals.reduce(
      (sum, w) => sum + (Number(w.amount) || 0),
      0
    );
    const heldDepositAmount = totalPartnerDeductions - totalPartnerWithdrawals;
    const activeDepositCount = partnerDepositVehicles.filter(
      (v) => v.status === 'กำลังหักเงิน'
    ).length;
    const totalPartnerDepositVehicles = partnerDepositVehicles.length;

    return {
      hiredTripCount: scopedTrips.length,
      hiredTotalNet,
      hiredPendingCount,
      activeDepositCount,
      totalPartnerDepositVehicles,
      heldDepositAmount,
    };
  }, [
    hiredVehicles,
    partnerDepositVehicles,
    partnerDepositDeductions,
    partnerDepositWithdrawals,
    deposits,
    period,
  ]);

  // 3. Vehicle Maintenance Budget Analytics (Moved & Expanded from Sales Dashboard)
  const maintenanceStats = useMemo(() => {
    const scoped = maintenanceRecords.filter((r) => matchesPeriod(r.date));
    const totalBudget = scoped.reduce((sum, r) => sum + (r.totalCost || 0), 0);
    const totalParts = scoped.reduce((sum, r) => sum + (r.costParts || 0), 0);
    const totalLaborAndOther = scoped.reduce(
      (sum, r) => sum + (r.costLabor || 0) + (r.costOther || 0),
      0
    );
    const avgCost = scoped.length > 0 ? Math.round(totalBudget / scoped.length) : 0;
    const partsPercent = totalBudget > 0 ? Math.round((totalParts / totalBudget) * 100) : 0;
    const laborPercent = totalBudget > 0 ? Math.max(0, 100 - partsPercent) : 0;

    const inProgressCount = maintenanceRecords.filter((r) => r.status === 'in_progress').length;
    const scheduledCount = maintenanceRecords.filter((r) => r.status === 'scheduled').length;

    // 6-Month Maintenance Budget Trend (always last 6 months from all records)
    const now = new Date();
    const monthsList: Array<{
      key: string;
      shortLabel: string;
      fullLabel: string;
      parts: number;
      labor: number;
      total: number;
      count: number;
      isCurrentMonth: boolean;
    }> = [];

    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const y = d.getFullYear();
      const m = d.getMonth();
      const key = `${y}-${String(m + 1).padStart(2, '0')}`;
      monthsList.push({
        key,
        shortLabel: `${THAI_SHORT_MONTHS[m]} ${String((y + 543) % 100).padStart(2, '0')}`,
        fullLabel: `${THAI_SHORT_MONTHS[m]} ${y + 543}`,
        parts: 0,
        labor: 0,
        total: 0,
        count: 0,
        isCurrentMonth: i === 0,
      });
    }

    const monthByKey = new Map(monthsList.map((m) => [m.key, m]));
    maintenanceRecords.forEach((rec) => {
      if (!rec.date) return;
      const d = parseDateRobust(rec.date);
      if (isNaN(d.getTime())) return;
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const bucket = monthByKey.get(key);
      if (bucket) {
        bucket.parts += rec.costParts || 0;
        bucket.labor += (rec.costLabor || 0) + (rec.costOther || 0);
        bucket.total += rec.totalCost || 0;
        bucket.count += 1;
      }
    });

    const maxMonthBudget = Math.max(...monthsList.map((m) => m.total), 1);
    const totalSixMonthBudget = monthsList.reduce((sum, m) => sum + m.total, 0);

    // Budget per vehicle plate (in selected period, fallback to all if period empty)
    const vehicleMap = new Map<
      string,
      { plate: string; vehicleType: string; totalCost: number; count: number }
    >();
    scoped.forEach((rec) => {
      const plate = rec.vehiclePlate || 'ไม่ระบุทะเบียน';
      const existing = vehicleMap.get(plate);
      if (existing) {
        existing.totalCost += rec.totalCost || 0;
        existing.count += 1;
      } else {
        vehicleMap.set(plate, {
          plate,
          vehicleType: rec.vehicleType || 'รถขนส่ง',
          totalCost: rec.totalCost || 0,
          count: 1,
        });
      }
    });

    const byVehicle = Array.from(vehicleMap.values())
      .sort((a, b) => b.totalCost - a.totalCost)
      .slice(0, 6);
    const maxVehicleCost = Math.max(...byVehicle.map((v) => v.totalCost), 1);

    return {
      scopedCount: scoped.length,
      totalBudget,
      totalParts,
      totalLaborAndOther,
      avgCost,
      partsPercent,
      laborPercent,
      inProgressCount,
      scheduledCount,
      monthsList,
      maxMonthBudget,
      totalSixMonthBudget,
      byVehicle,
      maxVehicleCost,
    };
  }, [maintenanceRecords, period]);

  // 4. Fleet Compliance Alerts (Tax / PRB / Insurance <= 30 days)
  const fleetStats = useMemo(() => {
    const summary = getVehicleComplianceAlerts(fleetVehicles, EXPIRY_WARNING_DAYS);
    const companyCount = fleetVehicles.filter((v) => v.ownershipType === 'company').length;
    const hiredCount = fleetVehicles.filter((v) => v.ownershipType === 'hired').length;
    return {
      total: fleetVehicles.length,
      companyCount,
      hiredCount,
      ...summary,
    };
  }, [fleetVehicles]);

  const periodLabel =
    period === 'today'
      ? 'วันนี้'
      : period === '7days'
      ? '7 วันล่าสุด'
      : period === 'month'
      ? 'เดือนนี้'
      : 'ทั้งหมด';

  return (
    <div className="space-y-6 pb-8 min-w-0 max-w-full">
      {/* Top Bar: Unified Menu Header Card & Period Filter */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl page-header-icon flex items-center justify-center shrink-0">
            <BarChart3 className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-extrabold text-[#0F172A] tracking-tight truncate">
              ภาพรวมงานจัดส่งและกองรถ
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 truncate">
              ติดตามสถานะการจัดส่ง เงินประกันรถร่วม และงบประมาณบำรุงรักษา
            </p>
          </div>
        </div>

        <div className="grid grid-cols-4 sm:inline-flex nordic-segmented text-[11px] sm:text-xs w-full sm:w-auto max-w-full shrink-0">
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
              className={`flex-1 sm:flex-none text-center px-1.5 sm:px-3.5 py-1.5 rounded-lg font-medium transition-all cursor-pointer truncate ${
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

      {/* =========================================================================
          BENTO ROW 1: 2-Column Focal Split (Delivery Trend + Partner Deposit & Status)
         ========================================================================= */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left Focal Bento Tile (7 cols): 7-Day Delivery Trend */}
        <div className="lg:col-span-7 nordic-card p-5 sm:p-6 flex flex-col justify-between">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-5">
            <div>
              <h3 className="text-[15px] font-semibold text-[#0F172A] tracking-tight">
                แนวโน้มปริมาณงานจัดส่ง (7 วันล่าสุด)
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                จำนวนออเดอร์รายวัน · รวม {deliveryStats.dailyTrend.reduce((s, d) => s + d.total, 0).toLocaleString()} รายการ
              </p>
            </div>
            <button
              type="button"
              onClick={onNavigateToLogistics}
              className="self-start sm:self-auto inline-flex items-center gap-1 text-xs font-medium text-[#2563EB] hover:text-[#1D4ED8] transition-colors cursor-pointer"
            >
              <span>ดูแผนจัดส่ง</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="h-48 flex items-end gap-2 sm:gap-3.5 justify-between border-b border-slate-100 pb-2.5 pt-6">
            {deliveryStats.dailyTrend.map((d, idx) => {
              const heightPercent =
                d.total > 0 ? Math.max(12, Math.round((d.total / deliveryStats.maxDailyCount) * 100)) : 4;
              const isToday = idx === deliveryStats.dailyTrend.length - 1;
              return (
                <div
                  key={idx}
                  className="flex-1 min-w-0 flex flex-col items-center gap-2 group h-full justify-end relative"
                >
                  <div
                    className={`opacity-0 group-hover:opacity-100 transition-opacity bg-[#0F172A] text-white text-[10px] px-2.5 py-1.5 rounded-lg shadow-md pointer-events-none whitespace-nowrap absolute -top-9 z-20 tabular-nums ${
                      idx === 0
                        ? 'left-0'
                        : idx === deliveryStats.dailyTrend.length - 1
                        ? 'right-0'
                        : 'left-1/2 -translate-x-1/2'
                    }`}
                  >
                    {d.total} ออเดอร์ (ส่งแล้ว {d.completed}) · ฿{d.amount.toLocaleString()}
                  </div>
                  <div className="w-full flex justify-center items-end h-full">
                    <div
                      style={{ height: `${heightPercent}%` }}
                      className={`w-full max-w-[36px] sm:max-w-[44px] rounded-t-xl transition-all duration-200 relative ${
                        d.total === 0
                          ? 'bg-slate-100'
                          : isToday
                          ? 'bg-[#2563EB]'
                          : 'bg-blue-200 group-hover:bg-[#2563EB]/75'
                      }`}
                    >
                      {d.total > 0 && (
                        <span className="absolute -top-5 left-1/2 -translate-x-1/2 text-[10px] font-semibold text-slate-600 tabular-nums">
                          {d.total}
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

        {/* Right Focal Bento Tile (5 cols): Partner Deposits & Delivery Progress */}
        <div className="lg:col-span-5 nordic-card p-5 sm:p-6 flex flex-col justify-between space-y-5">
          <div>
            <div className="flex items-center justify-between gap-2 mb-4">
              <h3 className="text-[15px] font-semibold text-[#0F172A] tracking-tight">
                สถานะงานจัดส่ง &amp; กองทุนเงินประกัน
              </h3>
              <span className="text-xs text-slate-400">{periodLabel}</span>
            </div>

            <div className="space-y-4">
              {/* Partner Deposit Progress */}
              <div
                onClick={onNavigateToDeposits}
                className="space-y-1.5 cursor-pointer group"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-700 group-hover:text-[#2563EB] transition-colors">
                    กองทุนเงินประกันรถร่วม ({logisticsFinanceStats.totalPartnerDepositVehicles} คัน)
                  </span>
                  <span className="font-semibold text-[#0F172A] tabular-nums">
                    ฿{logisticsFinanceStats.heldDepositAmount.toLocaleString()}
                  </span>
                </div>
                <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    style={{
                      width: `${
                        logisticsFinanceStats.totalPartnerDepositVehicles > 0
                          ? Math.min(
                              100,
                              Math.max(
                                8,
                                Math.round(
                                  ((logisticsFinanceStats.totalPartnerDepositVehicles -
                                    logisticsFinanceStats.activeDepositCount) /
                                    logisticsFinanceStats.totalPartnerDepositVehicles) *
                                    100
                                )
                              )
                            )
                          : 0
                      }%`,
                    }}
                    className="h-full bg-[#0F172A] rounded-full transition-all duration-300"
                  />
                </div>
                <div className="text-[11px] text-slate-400 tabular-nums">
                  กำลังหักสะสม {logisticsFinanceStats.activeDepositCount} คัน
                </div>
              </div>

              <div className="border-t border-slate-100 pt-3.5 space-y-3">
                {[
                  { label: 'จัดส่งสำเร็จ', count: deliveryStats.completedCount, barClass: 'bg-[#2563EB]' },
                  { label: 'กำลังจัดส่ง', count: deliveryStats.deliveringCount, barClass: 'bg-blue-400' },
                  {
                    label: 'รอดำเนินการ / เตรียมส่ง',
                    count: deliveryStats.pendingCount + deliveryStats.confirmedCount,
                    barClass: 'bg-slate-400',
                  },
                ].map((row) => {
                  const pct =
                    deliveryStats.totalScoped > 0
                      ? Math.round((row.count / deliveryStats.totalScoped) * 100)
                      : 0;
                  return (
                    <div key={row.label} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-600">{row.label}</span>
                        <span className="font-medium text-[#0F172A] tabular-nums">
                          {row.count.toLocaleString()} <span className="text-slate-400">({pct}%)</span>
                        </span>
                      </div>
                      <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                        <div style={{ width: `${pct}%` }} className={`h-full rounded-full ${row.barClass}`} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onNavigateToLogistics}
            className="w-full py-2.5 px-4 nordic-btn-dark text-xs font-medium flex items-center justify-center gap-2 cursor-pointer"
          >
            <span>จัดการแผนงานจัดส่ง</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* =========================================================================
          BENTO ROW 2: 4-Column Compact Operational KPI Strip
         ========================================================================= */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div
          onClick={onNavigateToLogistics}
          className="nordic-card-interactive p-5 flex flex-col justify-between cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>รอจัดส่ง / กำลังส่ง</span>
            <Truck className="w-4 h-4 text-slate-400" />
          </div>
          <div className="mt-3">
            <div className="text-2xl sm:text-[26px] font-semibold text-[#0F172A] tracking-tight tabular-nums leading-none">
              {deliveryStats.totalActiveQueue.toLocaleString()}
            </div>
            <p className="text-[11px] text-slate-400 mt-2 tabular-nums">
              กำลังวิ่ง {deliveryStats.deliveringCount} · รอคิว {deliveryStats.pendingCount + deliveryStats.confirmedCount}
            </p>
          </div>
        </div>

        <div
          onClick={onNavigateToLogistics}
          className="nordic-card-interactive p-5 flex flex-col justify-between cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>จัดส่งสำเร็จ ({periodLabel})</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="mt-3">
            <div className="flex items-baseline gap-2">
              <span className="text-2xl sm:text-[26px] font-semibold text-[#0F172A] tracking-tight tabular-nums leading-none">
                {deliveryStats.completedCount.toLocaleString()}
              </span>
              <span className="text-xs font-medium text-emerald-600 tabular-nums">
                {deliveryStats.completionRate}%
              </span>
            </div>
            <p className="text-[11px] text-slate-400 mt-2 tabular-nums">
              มูลค่า ฿{deliveryStats.completedValue.toLocaleString()}
            </p>
          </div>
        </div>

        <div
          onClick={onNavigateToHiredVehicles}
          className="nordic-card-interactive p-5 flex flex-col justify-between cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>ค่าใช้จ่ายรถเงินสด ({periodLabel})</span>
            <CircleDollarSign className="w-4 h-4 text-slate-400" />
          </div>
          <div className="mt-3">
            <div className="text-2xl sm:text-[26px] font-semibold text-[#0F172A] tracking-tight tabular-nums leading-none">
              ฿{logisticsFinanceStats.hiredTotalNet.toLocaleString()}
            </div>
            <p className="text-[11px] text-slate-400 mt-2 tabular-nums">
              {logisticsFinanceStats.hiredTripCount} เที่ยว · รอจ่าย {logisticsFinanceStats.hiredPendingCount}
            </p>
          </div>
        </div>

        <div
          onClick={onNavigateToDeposits}
          className="nordic-card-interactive p-5 flex flex-col justify-between cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>กองทุนเงินประกันรถร่วม</span>
            <ShieldCheck className="w-4 h-4 text-[#2563EB]" />
          </div>
          <div className="mt-3">
            <div className="text-2xl sm:text-[26px] font-semibold text-[#0F172A] tracking-tight tabular-nums leading-none">
              ฿{logisticsFinanceStats.heldDepositAmount.toLocaleString()}
            </div>
            <p className="text-[11px] text-slate-400 mt-2 tabular-nums">
              กำลังหัก {logisticsFinanceStats.activeDepositCount} คัน · ทั้งหมด {logisticsFinanceStats.totalPartnerDepositVehicles} คัน
            </p>
          </div>
        </div>
      </div>

      {/* =========================================================================
          BENTO ROW 3: Fleet Expiry Alerts (Single-Elevation Clean Table/List)
         ========================================================================= */}
      <section className="nordic-card overflow-hidden">
        <div className="px-5 sm:px-6 py-4 sm:py-5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-[15px] font-semibold text-[#0F172A] tracking-tight">
              แจ้งเตือนภาษี พ.ร.บ. และประกันภัยกองรถ
            </h3>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              รถทั้งหมด {fleetStats.total} คัน (รถบริษัท {fleetStats.companyCount} · รถร่วม {fleetStats.hiredCount}) · ล่วงหน้า {EXPIRY_WARNING_DAYS} วัน
              {fleetStats.expiredCount > 0 && (
                <>
                  {' · '}
                  <span className="font-semibold text-rose-600">เลยกำหนด {fleetStats.expiredCount}</span>
                </>
              )}
              {fleetStats.warningCount > 0 && (
                <>
                  {' · '}
                  <span className="font-semibold text-amber-600">ใกล้ครบกำหนด {fleetStats.warningCount}</span>
                </>
              )}
            </p>
          </div>

          <button
            type="button"
            onClick={onNavigateToFleet}
            className="self-start sm:self-auto inline-flex items-center gap-1.5 px-3.5 py-2 nordic-btn-soft text-xs font-medium cursor-pointer shrink-0"
          >
            <span>จัดการรถทั้งหมด</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="px-5 sm:px-6 py-4">
          {fleetStats.alerts.length === 0 ? (
            <div className="flex items-center gap-2.5 py-2 text-xs text-emerald-700 font-medium">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-500" />
              <span>ภาษี พ.ร.บ. และประกันภัยของรถทุกคันอยู่ในเกณฑ์ปกติ (ไม่มีรายการครบกำหนดภายใน 30 วัน)</span>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 tabular-nums">
              {fleetStats.alerts.slice(0, 6).map((alert) => {
                const isExpired = alert.severity === 'expired';
                return (
                  <div
                    key={alert.id}
                    onClick={onNavigateToFleet}
                    className="py-3 flex items-center justify-between gap-4 cursor-pointer hover:bg-slate-50/70 -mx-2 px-2 rounded-xl transition-colors"
                  >
                    <div className="min-w-0 flex items-center gap-3">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          isExpired ? 'bg-rose-500' : 'bg-amber-500'
                        }`}
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-[13px] font-semibold text-[#0F172A]">
                          <span className="truncate">{alert.plateNumber}</span>
                          <span className="text-slate-300 font-normal">·</span>
                          <span className="text-xs font-normal text-slate-500">
                            {alert.ownershipType === 'company' ? 'รถบริษัท' : 'รถร่วม'}
                          </span>
                        </div>
                        <div className="text-xs text-slate-400 truncate">
                          {alert.docLabel} · ครบกำหนด {formatThaiDateShort(alert.expiryDate)}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`text-xs font-semibold shrink-0 ${
                        isExpired ? 'text-rose-600' : 'text-amber-600'
                      }`}
                    >
                      {alert.statusLabel}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* =========================================================================
          BENTO ROW 4: Vehicle Maintenance Budget Analytics (Single Elevation)
         ========================================================================= */}
      <section className="nordic-card overflow-hidden">
        <div className="px-5 sm:px-6 py-4 sm:py-5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-[15px] font-semibold text-[#0F172A] tracking-tight">
              งบประมาณบำรุงรักษารถยนต์
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              สรุปค่าอะไหล่ ค่าแรง และแนวโน้มการซ่อมบำรุงรายเดือน
            </p>
          </div>
          <button
            type="button"
            onClick={onNavigateToMaintenance}
            className="self-start sm:self-auto inline-flex items-center gap-1.5 px-3.5 py-2 nordic-btn-soft text-xs font-medium cursor-pointer shrink-0"
          >
            <Wrench className="w-3.5 h-3.5 text-slate-500" />
            <span>เปิดหน้าบำรุงรักษา</span>
          </button>
        </div>

        {/* Divided Inline Metric Strip (Zero Nested Boxes) */}
        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-100 border-b border-slate-100 tabular-nums">
          <div className="p-5">
            <div className="text-xs text-slate-400">งบประมาณรวม ({periodLabel})</div>
            <div className="mt-1.5 text-xl font-semibold text-[#0F172A]">
              ฿{maintenanceStats.totalBudget.toLocaleString()}
            </div>
            <div className="text-[11px] text-slate-400 mt-1">
              {maintenanceStats.scopedCount} รายการ · เฉลี่ย ฿{maintenanceStats.avgCost.toLocaleString()}
            </div>
          </div>

          <div className="p-5">
            <div className="text-xs text-slate-400">ค่าอะไหล่</div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="text-xl font-semibold text-[#0F172A]">
                ฿{maintenanceStats.totalParts.toLocaleString()}
              </span>
              <span className="text-xs font-medium text-[#2563EB]">{maintenanceStats.partsPercent}%</span>
            </div>
            <div className="w-full h-1.5 bg-slate-100 rounded-full mt-2.5 overflow-hidden">
              <div style={{ width: `${maintenanceStats.partsPercent}%` }} className="h-full bg-[#2563EB] rounded-full" />
            </div>
          </div>

          <div className="p-5">
            <div className="text-xs text-slate-400">ค่าแรง &amp; อื่นๆ</div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="text-xl font-semibold text-[#0F172A]">
                ฿{maintenanceStats.totalLaborAndOther.toLocaleString()}
              </span>
              <span className="text-xs font-medium text-slate-500">{maintenanceStats.laborPercent}%</span>
            </div>
            <div className="w-full h-1.5 bg-slate-100 rounded-full mt-2.5 overflow-hidden">
              <div style={{ width: `${maintenanceStats.laborPercent}%` }} className="h-full bg-blue-300 rounded-full" />
            </div>
          </div>

          <div className="p-5">
            <div className="text-xs text-slate-400">งานซ่อมที่กำลังติดตาม</div>
            <div className="mt-1.5 text-xl font-semibold text-[#0F172A]">
              {maintenanceStats.inProgressCount + maintenanceStats.scheduledCount}{' '}
              <span className="text-xs font-normal text-slate-400">รายการ</span>
            </div>
            <div className="text-[11px] text-slate-400 mt-1">
              กำลังซ่อม {maintenanceStats.inProgressCount} · นัดล่วงหน้า {maintenanceStats.scheduledCount}
            </div>
          </div>
        </div>

        {/* 2-Column Clean Maintenance Chart & Vehicle List */}
        <div className="p-5 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-[13px] font-semibold text-[#0F172A]">
                แนวโน้มรายเดือน (6 เดือนล่าสุด)
              </h4>
              <span className="text-xs font-medium text-slate-500 tabular-nums">
                รวม ฿{maintenanceStats.totalSixMonthBudget.toLocaleString()}
              </span>
            </div>

            <div className="h-44 flex items-end gap-2.5 sm:gap-4 justify-between border-b border-slate-100 pb-2 pt-5">
              {maintenanceStats.monthsList.map((m, mIdx) => {
                const totalH =
                  m.total > 0
                    ? Math.max(12, Math.round((m.total / maintenanceStats.maxMonthBudget) * 100))
                    : 4;
                const partsRatio = m.total > 0 ? Math.round((m.parts / m.total) * 100) : 0;

                return (
                  <div
                    key={m.key}
                    className="flex-1 min-w-0 flex flex-col items-center gap-1.5 group h-full justify-end relative"
                  >
                    <div
                      className={`opacity-0 group-hover:opacity-100 transition-opacity bg-[#0F172A] text-white text-[10px] px-2.5 py-1.5 rounded-lg shadow-md pointer-events-none whitespace-nowrap absolute -top-9 z-20 tabular-nums ${
                        mIdx === 0
                          ? 'left-0'
                          : mIdx === maintenanceStats.monthsList.length - 1
                          ? 'right-0'
                          : 'left-1/2 -translate-x-1/2'
                      }`}
                    >
                      {m.fullLabel}: ฿{m.total.toLocaleString()} ({m.count} ครั้ง)
                    </div>

                    <div className="w-full flex justify-center items-end h-full">
                      <div
                        style={{ height: `${totalH}%` }}
                        className={`w-full max-w-[40px] rounded-t-xl overflow-hidden flex flex-col justify-end relative transition-all ${
                          m.total === 0 ? 'bg-slate-100' : 'bg-blue-200'
                        }`}
                      >
                        {m.total > 0 && (
                          <div style={{ height: `${partsRatio}%` }} className="w-full bg-[#2563EB]" />
                        )}
                      </div>
                    </div>

                    <div className="text-center w-full tabular-nums">
                      {m.total > 0 && (
                        <span className="text-[10px] font-medium text-slate-600 block leading-tight">
                          ฿{m.total >= 1000 ? `${(m.total / 1000).toFixed(1)}k` : m.total}
                        </span>
                      )}
                      <span
                        className={`text-[11px] truncate block ${
                          m.isCurrentMonth ? 'text-[#0F172A] font-semibold' : 'text-slate-400'
                        }`}
                      >
                        {m.shortLabel}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex items-center gap-4 text-[11px] text-slate-500">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#2563EB] inline-block" />
                <span>ค่าอะไหล่</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-blue-200 inline-block" />
                <span>ค่าแรง &amp; อื่นๆ</span>
              </span>
            </div>
          </div>

          <div className="lg:col-span-4 lg:border-l lg:border-slate-100 lg:pl-6 flex flex-col justify-between space-y-4">
            <div>
              <h4 className="text-[13px] font-semibold text-[#0F172A] mb-3.5">
                แยกตามทะเบียนรถ ({periodLabel})
              </h4>

              {maintenanceStats.byVehicle.length === 0 ? (
                <p className="text-xs text-slate-400 py-8 text-center">
                  ยังไม่มีรายการซ่อมบำรุงในช่วงเวลาที่เลือก
                </p>
              ) : (
                <div className="space-y-3.5 tabular-nums">
                  {maintenanceStats.byVehicle.map((v, idx) => {
                    const pct = Math.round((v.totalCost / maintenanceStats.maxVehicleCost) * 100);
                    return (
                      <div key={v.plate} className="space-y-1">
                        <div className="flex items-center justify-between text-xs gap-2">
                          <span className="font-medium text-[#0F172A] truncate">
                            {idx + 1}. {v.plate}
                          </span>
                          <span className="font-semibold text-[#0F172A] shrink-0">
                            ฿{v.totalCost.toLocaleString()}
                          </span>
                        </div>
                        <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                          <div style={{ width: `${pct}%` }} className="h-full bg-[#2563EB] rounded-full" />
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-slate-400">
                          <span className="truncate">{v.vehicleType}</span>
                          <span>{v.count} รายการ</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
});
