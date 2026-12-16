import React, { useCallback, useMemo, useState } from 'react';
import { AlertTriangle, Receipt, Truck } from 'lucide-react';
import { FleetVehicle, Order, Product, Route, StaffUser } from '../types';
import { getTodayThailandDateIso } from '../utils/dateUtils';
import { getOrderDeliveryDateIso, isOrderAssignedToTruck } from '../utils/onlineOrderCsv';
import { OnlineLogisticsPlanTab } from './OnlineLogisticsPlanTab';

interface LogisticsManagementViewProps {
  planMode?: 'online' | 'sales';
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

export const LogisticsManagementView: React.FC<LogisticsManagementViewProps> = ({
  planMode = 'sales',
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
  const [activePlanDate, setActivePlanDate] = useState<string>(getTodayThailandDateIso);
  const [refreshSignal, setRefreshSignal] = useState<number>(0);

  const handleCrossTabTransferred = useCallback(() => {
    setRefreshSignal((prev) => prev + 1);
    onSalesOrdersMutated?.();
  }, [onSalesOrdersMutated]);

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

  return (
    <div className="space-y-3">
      {/* Unified Menu Header Card: Title + Routing Rule + Billing Queue Action */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs px-4 py-3.5 sm:px-5 sm:py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 tabular-nums">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl page-header-icon flex items-center justify-center shrink-0">
            <Truck className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-extrabold text-slate-900 leading-tight truncate">
              {planMode === 'online' ? 'แผนจัดส่งออนไลน์' : 'แผนจัดส่งงานเซลล์'}
            </h1>
            <div className="text-[11px] sm:text-xs text-slate-500 mt-0.5 flex items-center gap-1.5 flex-wrap">
              <span>
                เกณฑ์อัตโนมัติ: สินค้าหลัก{' '}
                <strong className="font-mono font-bold text-[#0F766E]">≥ 400 แพค</strong> →
                แผนจัดส่งงานเซลล์
              </span>
              <span className="text-slate-300">|</span>
              <span>
                <strong className="font-mono font-semibold text-slate-700">&lt; 400 แพค</strong> →
                งานพ่วง (แผนจัดส่งออนไลน์)
              </span>
            </div>
          </div>
        </div>

        {onOpenBillingQueue && (
          <button
            id="btn-logistics-pending-bills"
            type="button"
            onClick={() => onOpenBillingQueue(activePlanDate)}
            title="ดูเฉพาะออเดอร์ที่จัดลงรถแล้วของวันที่เลือก พร้อมแจ้งเตือนใบกำกับภาษี"
            className="h-9 px-3.5 rounded-xl bg-teal-50 hover:bg-teal-100 text-[#0F766E] border border-teal-300 text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums self-start sm:self-auto"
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

      <OnlineLogisticsPlanTab
        key={planMode}
        planMode={planMode}
        refreshSignal={refreshSignal + externalRefreshSignal}
        onCrossTabTransferred={handleCrossTabTransferred}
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
