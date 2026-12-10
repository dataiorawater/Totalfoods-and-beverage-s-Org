import React from 'react';
import { FleetVehicle, Order, OrderStatus, Product, Route, StaffUser } from '../types';
import { OnlineLogisticsPlanTab } from './OnlineLogisticsPlanTab';

interface LogisticsManagementViewProps {
  products?: Product[];
  salesOrders?: Order[];
  currentUser: StaffUser;
  staffList: StaffUser[];
  routes: Route[];
  fleetVehicles?: FleetVehicle[];
  sheetsConnected: boolean;
  spreadsheetId?: string;
  coreSpreadsheetId?: string;
  salesSpreadsheetId?: string;
  publicTrackingBaseUrl?: string;
  onSalesOrderStatusSynced?: (orderNumber: string, newStatus: OrderStatus) => void;
  onShowToast?: (type: 'success' | 'error' | 'info', title: string, message: string) => void;
}

export const LogisticsManagementView: React.FC<LogisticsManagementViewProps> = ({
  products = [],
  salesOrders = [],
  currentUser,
  staffList,
  routes,
  fleetVehicles = [],
  sheetsConnected,
  spreadsheetId,
  coreSpreadsheetId,
  salesSpreadsheetId,
  publicTrackingBaseUrl,
  onSalesOrderStatusSynced,
  onShowToast,
}) => {
  return (
    <OnlineLogisticsPlanTab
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
  );
};
