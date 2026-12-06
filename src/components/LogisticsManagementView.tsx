import React from 'react';
import { FleetVehicle, Product, Route, StaffUser } from '../types';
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
      sheetsConnected={sheetsConnected}
      onShowToast={onShowToast}
    />
  );
};
