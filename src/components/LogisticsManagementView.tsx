import React, { useCallback, useMemo, useState } from 'react';
import { AlertTriangle, Briefcase, Receipt, Truck } from 'lucide-react';
import { FleetVehicle, Order, Product, Route, StaffUser } from '../types';
import { getTodayThailandDateIso } from '../utils/dateUtils';
import { getOrderDeliveryDateIso, isOrderAssignedToTruck } from '../utils/onlineOrderCsv';
import { OnlineLogisticsPlanTab } from './OnlineLogisticsPlanTab';

interface LogisticsManagementViewProps {
  routes: Route[];
  staffList: StaffUser[];
  fleetVehicles?: FleetVehicle[];
  products?: Product[];
  salesOrders?: Order[];
  currentUser?: StaffUser;
  spreadsheetId?: string;
  coreSpreadsheetId?: string;
  salesSpreadsheetId?: string;
  publicTrackingBaseUrl?: string;
  onSalesOrderStatusSynced?: (orderNumber: string, newStatus: import('../types').OrderStatus) => void;
  onSalesOrderBillNumberSynced?: (orderNumber: string, billNumber: string) => void;
  onSalesOrdersMutated?: () => void;
  sheetsConnected?: boolean;
  onShowToast?: (type: 'success' | 'error' | 'info', title: string, message: string) => void;
  externalRefreshSignal?: number;
  onEditSalesOrder?: (order: Order) => void;
  onOpenBillingQueue?: (initialDate?: string) => void;
}

interface PlanTabSummaryCounts {
  unassignedCount: number;
  tripCount: number;
  piggybackCount: number;
}

export const LogisticsManagementView: React.FC<LogisticsManagementViewProps> = ({
  routes,
  staffList,
  fleetVehicles = [],
  products = [],
  salesOrders = [],
  currentUser,
  spreadsheetId,
  coreSpreadsheetId,
  salesSpreadsheetId,
  publicTrackingBaseUrl,
  onSalesOrderStatusSynced,
  onSalesOrderBillNumberSynced,
  onSalesOrdersMutated,
  sheetsConnected = false,
  onShowToast,
  externalRefreshSignal = 0,
  onEditSalesOrder,
  onOpenBillingQueue,
}) => {
  const [activePlanTab, setActivePlanTab] = useState<'online' | 'sales'>('online');
  const [activePlanDate, setActivePlanDate] = useState<string>(getTodayThailandDateIso);
  const [refreshSignal, setRefreshSignal] = useState<number>(0);
  const [tabCounts, setTabCounts] = useState<Record<'online' | 'sales', PlanTabSummaryCounts | null>>({
    online: null,
    sales: null,
  });

  const handleCrossTabTransferred = useCallback(() => {
    setRefreshSignal((prev) => prev + 1);
    onSalesOrdersMutated?.();
  }, [onSalesOrdersMutated]);

  const handleSummaryCountsChange = useCallback(
    (counts: PlanTabSummaryCounts) => {
      setTabCounts((prev) => {
        const current = prev[activePlanTab];
        if (
          current &&
          current.unassignedCount === counts.unassignedCount &&
          current.tripCount === counts.tripCount &&
          current.piggybackCount === counts.piggybackCount
        ) {
          return prev;
        }
        return {
          ...prev,
          [activePlanTab]: counts,
        };
      });
    },
    [activePlanTab]
  );

  // Count ONLY assigned-to-truck orders for the currently viewed plan date
  const dailyBillingStats = useMemo(() => {
    let pendingBillCount = 0;
    let taxInvoiceCount = 0;
    for (const o of salesOrders || []) {
      if (!isOrderAssignedToTruck(o)) continue;
      if (getOrderDeliveryDateIso(o) !== activePlanDate) continue;
      if (!String(o.billNumber || '').trim()) pendingBillCount++;
      if (o.requireTaxInvoice) taxInvoiceCount++;
    }
    return { pendingBillCount, taxInvoiceCount };
  }, [salesOrders, activePlanDate]);

  const onlineCounts = tabCounts.online;
  const salesCounts = tabCounts.sales;

  return (
    <div className="space-y-3">
      {/* Top-level Delivery Plan Mode Switcher: Online vs Sales (>= 400 paid main packs) */}
      <div className="bg-white rounded-xl border border-slate-200 px-2.5 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="เลือกประเภทแผนงานจัดส่ง"
          className="inline-flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg overflow-x-auto no-scrollbar"
        >
          <button
            id="tab-delivery-plan-online"
            role="tab"
            aria-selected={activePlanTab === 'online'}
            type="button"
            onClick={() => setActivePlanTab('online')}
            className={`h-8 px-3 rounded-md text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
              activePlanTab === 'online'
                ? 'bg-white text-[#1D4ED8] shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Truck className="w-3.5 h-3.5 shrink-0" />
            <span>แผนจัดส่งออนไลน์</span>
            {onlineCounts && (onlineCounts.unassignedCount > 0 || onlineCounts.piggybackCount > 0) && (
              <span className="text-[11px] font-mono font-semibold text-slate-500">
                · รอ {onlineCounts.unassignedCount}
                {onlineCounts.piggybackCount > 0 ? ` / พ่วง ${onlineCounts.piggybackCount}` : ''}
              </span>
            )}
          </button>

          <button
            id="tab-delivery-plan-sales"
            role="tab"
            aria-selected={activePlanTab === 'sales'}
            type="button"
            onClick={() => setActivePlanTab('sales')}
            className={`h-8 px-3 rounded-md text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
              activePlanTab === 'sales'
                ? 'bg-white text-[#0F766E] shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Briefcase className="w-3.5 h-3.5 shrink-0" />
            <span>แผนจัดส่งงานเซลล์</span>
            {salesCounts && (salesCounts.unassignedCount > 0 || salesCounts.tripCount > 0) && (
              <span className="text-[11px] font-mono font-semibold text-slate-500">
                · รอ {salesCounts.unassignedCount}
                {salesCounts.tripCount > 0 ? ` / ${salesCounts.tripCount} คัน` : ''}
              </span>
            )}
          </button>
        </div>

        <div className="flex items-center justify-between sm:justify-end gap-2.5 flex-wrap tabular-nums">
          <div className="text-[11px] text-slate-500 hidden xl:flex items-center gap-2">
            <span>
              เกณฑ์อัตโนมัติ: สินค้าหลัก{' '}
              <strong className="font-mono font-bold text-[#0F766E]">≥ 400 แพค</strong> →
              แผนจัดส่งงานเซลล์
            </span>
            <span className="text-slate-300">|</span>
            <span>
              <strong className="font-mono font-semibold text-slate-700">&lt; 400 แพค</strong> →
              งานพ่วง (แผนออนไลน์)
            </span>
          </div>

          {onOpenBillingQueue && (
            <button
              id="btn-logistics-pending-bills"
              type="button"
              onClick={() => onOpenBillingQueue(activePlanDate)}
              title="ดูเฉพาะออเดอร์ที่จัดลงรถแล้วของวันที่เลือก พร้อมแจ้งเตือนใบกำกับภาษี"
              className="h-8 px-3 rounded-lg bg-teal-50 hover:bg-teal-100 text-[#0F766E] border border-teal-300 text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums"
            >
              <Receipt className="w-3.5 h-3.5 shrink-0" />
              <span>ออเดอร์ที่ต้องเปิดบิล</span>
              {dailyBillingStats.pendingBillCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-md bg-amber-500 text-white text-[10px] font-extrabold leading-none">
                  {dailyBillingStats.pendingBillCount.toLocaleString()}
                </span>
              )}
              {dailyBillingStats.taxInvoiceCount > 0 && (
                <span
                  title={`มีออเดอร์ขอใบกำกับภาษี ${dailyBillingStats.taxInvoiceCount} รายการในวันนี้`}
                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-extrabold leading-none"
                >
                  <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
                  <span>ภาษี {dailyBillingStats.taxInvoiceCount}</span>
                </span>
              )}
            </button>
          )}
        </div>
      </div>

      <OnlineLogisticsPlanTab
        key={activePlanTab}
        planMode={activePlanTab}
        refreshSignal={refreshSignal + externalRefreshSignal}
        onCrossTabTransferred={handleCrossTabTransferred}
        onSummaryCountsChange={handleSummaryCountsChange}
        onPlanDateChange={setActivePlanDate}
        onEditSalesOrder={onEditSalesOrder}
        onSalesOrderBillNumberSynced={onSalesOrderBillNumberSynced}
        onSalesOrdersMutated={onSalesOrdersMutated}
        routes={routes}
        staffList={staffList}
        fleetVehicles={fleetVehicles}
        products={products}
        salesOrders={salesOrders}
        currentUser={currentUser}
        spreadsheetId={spreadsheetId}
        coreSpreadsheetId={coreSpreadsheetId}
        salesSpreadsheetId={salesSpreadsheetId}
        publicTrackingBaseUrl={publicTrackingBaseUrl}
        onSalesOrderStatusSynced={onSalesOrderStatusSynced}
        sheetsConnected={sheetsConnected}
        onShowToast={onShowToast}
      />
    </div>
  );
};
