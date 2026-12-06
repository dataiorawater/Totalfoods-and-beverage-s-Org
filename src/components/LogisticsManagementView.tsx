import React from 'react';
import { FleetVehicle, OrderStatus, Product, Route, StaffUser } from '../types';
import { OnlineLogisticsPlanTab } from './OnlineLogisticsPlanTab';

interface LogisticsManagementViewProps {
  products?: Product[];
  currentUser: StaffUser;
  staffList: StaffUser[];
  routes: Route[];
  fleetVehicles?: FleetVehicle[];
  sheetsConnected: boolean;
  spreadsheetId?: string;
  coreSpreadsheetId?: string;
  salesSpreadsheetId?: string;
  onSalesOrderStatusSynced?: (orderNumber: string, newStatus: OrderStatus) => void;
  onShowToast?: (type: 'success' | 'error' | 'info', title: string, message: string) => void;
}

export const LogisticsManagementView: React.FC<LogisticsManagementViewProps> = ({
  products = [],
  currentUser,
  staffList,
  routes,
  fleetVehicles = [],
  sheetsConnected,
  spreadsheetId,
  coreSpreadsheetId,
  salesSpreadsheetId,
  onSalesOrderStatusSynced,
  onShowToast,
}) => {
  return (
    <OnlineLogisticsPlanTab
      routes={routes}
      staffList={staffList}
      fleetVehicles={fleetVehicles}
      products={products}
      currentUser={currentUser}
      spreadsheetId={spreadsheetId}
      coreSpreadsheetId={coreSpreadsheetId}
      salesSpreadsheetId={salesSpreadsheetId}
      onSalesOrderStatusSynced={onSalesOrderStatusSynced}
      sheetsConnected={sheetsConnected}
      onShowToast={onShowToast}
    />
  );
};
