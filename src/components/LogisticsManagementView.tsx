import React, { useCallback, useState } from 'react';
import { Briefcase, Truck } from 'lucide-react';
import { FleetVehicle, Order, Product, Route, StaffUser } from '../types';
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
  sheetsConnected?: boolean;
  onShowToast?: (type: 'success' | 'error' | 'info', title: string, message: string) => void;
  externalRefreshSignal?: number;
  onEditSalesOrder?: (order: Order) => void;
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
  sheetsConnected = false,
  onShowToast,
  externalRefreshSignal = 0,
  onEditSalesOrder,
}) => {
  const [activePlanTab, setActivePlanTab] = useState<'online' | 'sales'>('online');
  const [refreshSignal, setRefreshSignal] = useState<number>(0);
  const [tabCounts, setTabCounts] = useState<Record<'online' | 'sales', PlanTabSummaryCounts | null>>({
    online: null,
    sales: null,
  });

  const handleCrossTabTransferred = useCallback(() => {
    setRefreshSignal((prev) => prev + 1);
  }, []);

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

        <div className="text-[11px] text-slate-500 flex items-center gap-2 flex-wrap tabular-nums">
          <span>
            เกณฑ์อัตโนมัติ: สินค้าหลัก{' '}
            <strong className="font-mono font-bold text-[#0F766E]">≥ 400 แพค</strong> →
            แผนจัดส่งงานเซลล์
          </span>
          <span className="text-slate-300 hidden md:inline">|</span>
          <span className="hidden md:inline">
            <strong className="font-mono font-semibold text-slate-700">&lt; 400 แพค</strong> →
            งานพ่วง (แผนออนไลน์)
          </span>
        </div>
      </div>

      <OnlineLogisticsPlanTab
        key={activePlanTab}
        planMode={activePlanTab}
        refreshSignal={refreshSignal + externalRefreshSignal}
        onCrossTabTransferred={handleCrossTabTransferred}
        onSummaryCountsChange={handleSummaryCountsChange}
        onEditSalesOrder={onEditSalesOrder}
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
