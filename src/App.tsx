import React, { useState, useEffect, useCallback, useMemo, useRef, lazy, Suspense } from 'react';
import {
  Order,
  OrderStatus,
  StaffUser,
  Product,
  Customer,
  CustomerLogisticsMeta,
  SheetsConfig,
  StoreCheckIn,
  Route,
  Expense,
  DepositRecord,
  HiredVehicleTripRecord,
  VehicleMaintenanceRecord,
  FleetVehicle,
  DailyRouteSchedule,
  RouteScheduleHistoryEntry,
  RouteScheduleActionType,
  PartnerDepositVehicle,
  PartnerDepositDeduction,
  PartnerDepositWithdrawal,
  PartnerDepositStatus,
  PartnerCompanyLoan,
  PartnerLoanRepayment,
  RoleDefinition,
  WarehouseRecord,
  StockTransferRecord,
} from './types';
import {
  ALL_WAREHOUSES_SCOPE,
  DEFAULT_WAREHOUSE_ID,
  fetchStockTransfersFromSupabase,
  fetchWarehousesFromSupabase,
  filterByWarehouseScope,
  loadLocalStockTransfers,
  loadLocalWarehouses,
  loadSavedWarehouseScope,
  normalizeWarehouseId,
  resolveUserWarehouseWithFallback,
  resolveWriteWarehouseId,
  saveWarehouseScopePreference,
  setActiveAllowedWarehouseIds,
  subscribeWarehousesRealtime,
} from './services/warehouseService';
import {
  applyCustomerLogisticsMeta,
  loadCustomerLogisticsDirectory,
  loadLocalCustomerLogisticsMap,
  upsertCustomerLogisticsEntry,
} from './services/partnerTripFeeService';
import {
  canAccessTab,
  getDataScope,
  getDefaultLandingTab,
  getRoleShortDisplayName,
  getUserWarehouseAccess,
  hasAnyPermission,
  hasPermission,
  isMotorcycleSalesRole,
  isOrderInUserSalesScope,
  isOwnerInUserScope,
  isPreorderSalesRole,
  matchesStaffRecordIdentity,
  mergeRolesWithDefaults,
  setActiveRolesRegistry,
  setActiveStaffRegistry,
  userHasSalesDivision,
} from './services/permissions';
import { isSalesMileageRecord } from './utils/salesMileageUtils';
import {
  INITIAL_ORDERS,
  INITIAL_STAFF_USERS,
  INITIAL_PRODUCTS,
  INITIAL_CUSTOMERS,
  DEFAULT_SHEETS_CONFIG,
  INITIAL_HIRED_VEHICLES,
  INITIAL_MAINTENANCE_RECORDS,
  INITIAL_FLEET_VEHICLES,
  INITIAL_ROUTES,
} from './data/mockData';
import { formatNowUtcPlus7Iso } from './utils/callPlanUtils';
import { normalizeThaiPhone } from './utils/phoneUtils';
import { findCustomerDuplicates } from './utils/customerDuplicateUtils';
import { parseDateRobust, formatThaiDateTime, getTodayThailandDateIso } from './utils/dateUtils';
import { getRoleShortLabel } from './utils/roleUtils';
import { getVehicleComplianceAlerts, EXPIRY_WARNING_DAYS } from './utils/fleetUtils';
import {
  SALES_MOTOCYCLE_ORDER_PREFIX,
  SALES_PREORDER_ONLINE_ID_PREFIX,
  SALES_PREORDER_PLATFORM,
  buildMultiDropStopOrderNumber,
  buildSalesOrdersFromOnlineDeliveryPlanRows,
  extractParentOrderNumberFromStop,
  getOrderDeliveryDateIso,
  isOrderAssignedToTruck,
  isSalesMotocycleOrderNumber,
  isStoredInOnlinePlanOrder,
} from './utils/onlineOrderCsv';
import {
  ActiveLoginSession,
  DAILY_SESSION_STORAGE_KEY,
  LOGGED_IN_STORAGE_KEY,
  MAX_CONCURRENT_SESSIONS,
  clearActiveSessionStorage,
  createActiveSessionRecord,
  fetchAuthoritativeServerTime,
  getCriticalStorageItem,
  mergeActiveSessionTokens,
  parseActiveSessionTokens,
  readActiveSession,
  readPersistedAuthUser,
  removeCriticalStorageItem,
  saveActiveSession,
  savePersistedAuthUser,
  setCriticalStorageItem,
  validateActiveSession,
} from './utils/dailySession';
import {
  ConcurrentSessionDisplacement,
  broadcastFreshLoginClaim,
  evaluateRemoteSessionToken,
  subscribeConcurrentLoginGuard,
} from './services/sessionGuardService';

import {
  appendOrderToSheet,
  updateOrderInSheet,
  deleteOrderFromSheet,
  fetchOrdersFromSheet,
  fetchPiggybackSalesDeliveryPlanFromSheet,
  SALES_DELIVERY_PLAN_TAB_NAME,
  fetchRoutesFromSheet,
  saveRouteToSheet,
  deleteRouteFromSheet,
  updateOrderStatusInSheet,
  getStatusLabelThai,
  upsertSalesMotocycleOrderToOnlinePlanSheet,
  syncOnlineDeliveryPlanStatusFromSalesOrder,
  updateSalesOrderBillNumberInSheet,
  batchUpdateSalesOrderBillNumbersInSheet,
  fetchAllDataBulk,
  fetchUsersFromSheets,
  fetchRolesFromSheets,
  saveUserToSheet,
  recordUserLoginInSheet,
  removeUserLoginSessionInSheet,
  fetchProductsFromSheet,
  fetchCustomersFromSheet,
  saveCustomerToSheet,
  deleteCustomerFromSheet,
  setUserPasswordInSheet,
  syncCheckInToSheets,
  fetchCheckInsFromSheet,
  syncExpenseToSheets,
  updateExpenseInSheet,
  deleteExpenseFromSheet,
  fetchExpensesFromSheet,
  fetchDepositsFromSheet,
  syncHiredVehicleTripToSheets,
  updateHiredVehicleTripInSheet,
  deleteHiredVehicleTripFromSheet,
  fetchHiredVehicleTripsFromSheet,
  syncMaintenanceToSheets,
  updateMaintenanceInSheet,
  deleteMaintenanceFromSheet,
  fetchMaintenanceFromSheet,
  syncFleetVehicleToSheets,
  updateFleetVehicleInSheet,
  deleteFleetVehicleFromSheet,
  fetchFleetVehiclesFromSheet,
  DEFAULT_GAS_URL,
  LEGACY_DEFAULT_GAS_URL,
  fetchSharedSystemConfig,
  saveSharedSystemConfig,
  fetchDailyRouteSchedulesFromSheet,
  fetchRouteScheduleHistoryFromSheet,
  upsertDailyRouteScheduleToSheet,
  upsertBatchDailyRouteSchedulesToSheet,
  deleteDailyRouteScheduleFromSheet,
  appendRouteScheduleHistoryToSheet,
  fetchPartnerDepositDataFromSheet,
  deletePartnerDepositHistoryForVehicleFromSheet,
  appendPartnerDepositDeductionToSheet,
  deletePartnerDepositDeductionFromSheet,
  appendPartnerDepositWithdrawalToSheet,
  deletePartnerDepositWithdrawalFromSheet,
  savePartnerCompanyLoanToSheet,
  deletePartnerCompanyLoanFromSheet,
  appendPartnerLoanRepaymentsBatchToSheet,
  deletePartnerLoanRepaymentFromSheet,
  resolveDomainSpreadsheetId,
} from './services/googleSheets';
import {
  configureAuditLogger,
  computeAuditDiff,
  logAuditEvent,
  flushAuditLogQueue,
} from './services/auditLogger';
import {
  changeStaffPasswordViaSupabase,
  fetchProductsFromSupabase,
  fetchRolesFromSupabase,
  fetchRoutesFromSupabase,
  fetchUserSessionTokenFromSupabase,
  fetchUsersFromSupabase,
  isSupabaseCorePrimaryActive,
  verifyStaffLoginViaSupabase,
} from './services/coreSupabaseService';
import {
  DEFAULT_SALES_HISTORY_DAYS,
  fetchCheckInsFromSupabase,
  fetchCustomersFromSupabase,
  fetchDepositsFromSupabase,
  fetchExistingCustomerIdsFromSupabase,
  fetchExpensesFromSupabase,
  fetchOrdersFromSupabase,
  isSupabaseSalesPrimaryActive,
  subscribeSalesRealtime,
} from './services/salesSupabaseService';
import {
  fetchDailyRouteSchedulesFromSupabase,
  fetchFleetVehiclesFromSupabase,
  fetchHiredVehicleTripsFromSupabase,
  fetchMaintenanceFromSupabase,
  fetchPartnerDepositDataFromSupabase,
  fetchRouteScheduleHistoryFromSupabase,
  isSupabaseLogisticsPrimaryActive,
  subscribeLogisticsRealtime,
} from './services/logisticsSupabaseService';
import {
  invalidateOnlineOpsReadCache,
  isSupabaseOnlineOpsPrimaryActive,
} from './services/onlineOpsSupabaseService';
import { isSupabaseConfigured } from './services/supabaseClient';
import { playNotificationChime } from './utils/audio';
import { extractCustomerCoords } from './utils/geoUtils';
import {
  getDriveImageDisplayUrl,
  resolveStorePhotoUrl,
  resolveCheckInPhotoUrl,
} from './services/googleDrive';

// Eager Core Components (always needed on initial load)
import { Navbar } from './components/Navbar';
import { TotalEmblem } from './components/TotalLogo';
import { LoginScreen } from './components/LoginScreen';
import { ConfirmModal } from './components/ConfirmModal';
import {
  SaveSuccessModal,
  SaveSuccessPopupPayload,
  SAVE_SUCCESS_EVENT_NAME,
  dispatchCloseGlobalPopups,
  formatThaiSaveTimestamp,
  shouldTriggerSaveSuccessPopup,
} from './components/SaveSuccessModal';
import { UserAvatar } from './components/UserAvatar';
import { NotificationBellPanel } from './components/NotificationBellPanel';
import { useRealtimeNotifications } from './hooks/useRealtimeNotifications';
import {
  AppNotificationItem,
  buildCheckInNotificationPayload,
  buildNewOrderNotificationPayload,
  buildOrderTaxInvoiceNotificationPayload,
  buildSalesOrderCompletedNotificationPayload,
} from './utils/realtimeNotifications';
import { publishNotificationToSupabase } from './services/notificationService';
import { ChatLoungeProvider } from './contexts/ChatLoungeContext';
import { ChatMiniPlayerBar } from './components/ChatMiniPlayerBar';
import { FloatingMessengerDock } from './components/FloatingMessengerDock';
import { PWAInstallButton } from './components/PWAInstallButton';
import {
  ScreenCaptureHeaderButton,
  ScreenCaptureWidget,
} from './components/ScreenCaptureTool';

// Resilient lazy loader: retries once on transient network/Vite dep re-opt error,
// and reloads the page once (guarded by sessionStorage) if a stale chunk hash fails to load.
const lazyWithRetry = <T extends React.ComponentType<any>>(
  importer: () => Promise<{ default: T }>,
  chunkName: string
) =>
  lazy(async () => {
    try {
      const mod = await importer();
      try {
        sessionStorage.removeItem(`iora_chunk_retry_${chunkName}`);
      } catch {
        // ignore storage errors
      }
      return mod;
    } catch (firstErr) {
      await new Promise((r) => setTimeout(r, 350));
      try {
        return await importer();
      } catch (secondErr) {
        const key = `iora_chunk_retry_${chunkName}`;
        let alreadyRetried = false;
        try {
          alreadyRetried = sessionStorage.getItem(key) === '1';
          if (!alreadyRetried) sessionStorage.setItem(key, '1');
        } catch {
          // ignore storage errors
        }
        if (!alreadyRetried && typeof window !== 'undefined') {
          window.location.reload();
          return new Promise<{ default: T }>(() => {});
        }
        throw secondErr;
      }
    }
  });

// Lazy-Loaded Views & Modals (code-split into separate chunks)
const OrderList = lazyWithRetry(() => import('./components/OrderList').then((m) => ({ default: m.OrderList })), 'OrderList');
const DashboardView = lazyWithRetry(() => import('./components/DashboardView').then((m) => ({ default: m.DashboardView })), 'DashboardView');
const CustomerManagementView = lazyWithRetry(() => import('./components/CustomerManagementView').then((m) => ({ default: m.CustomerManagementView })), 'CustomerManagementView');
const CustomerMapView = lazyWithRetry(() => import('./components/CustomerMapView').then((m) => ({ default: m.CustomerMapView })), 'CustomerMapView');
const StoreCheckInView = lazyWithRetry(() => import('./components/StoreCheckInView').then((m) => ({ default: m.StoreCheckInView })), 'StoreCheckInView');
const SalesMileageView = lazyWithRetry(() => import('./components/SalesMileageView').then((m) => ({ default: m.SalesMileageView })), 'SalesMileageView');
const ExpenseManagementView = lazyWithRetry(() => import('./components/ExpenseManagementView').then((m) => ({ default: m.ExpenseManagementView })), 'ExpenseManagementView');
const NewCustomerModal = lazyWithRetry(() => import('./components/NewCustomerModal').then((m) => ({ default: m.NewCustomerModal })), 'NewCustomerModal');
const RouteManagementView = lazyWithRetry(() => import('./components/RouteManagementView').then((m) => ({ default: m.RouteManagementView })), 'RouteManagementView');
const OrderFormModal = lazyWithRetry(() => import('./components/OrderFormModal').then((m) => ({ default: m.OrderFormModal })), 'OrderFormModal');
const OrderDetailModal = lazyWithRetry(() => import('./components/OrderDetailModal').then((m) => ({ default: m.OrderDetailModal })), 'OrderDetailModal');
const SalesBillingQueueView = lazyWithRetry(() => import('./components/SalesBillingQueueView').then((m) => ({ default: m.SalesBillingQueueView })), 'SalesBillingQueueView');
const ExportReportView = lazyWithRetry(() => import('./components/ExportReportView').then((m) => ({ default: m.ExportReportView })), 'ExportReportView');
const SettingsModal = lazyWithRetry(() => import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal })), 'SettingsModal');
const RoleSwitcherModal = lazyWithRetry(() => import('./components/RoleSwitcherModal').then((m) => ({ default: m.RoleSwitcherModal })), 'RoleSwitcherModal');
const UserManagementView = lazyWithRetry(() => import('./components/UserManagementView').then((m) => ({ default: m.UserManagementView })), 'UserManagementView');
const LogisticsDashboardView = lazyWithRetry(() => import('./components/LogisticsDashboardView').then((m) => ({ default: m.LogisticsDashboardView })), 'LogisticsDashboardView');
const LogisticsManagementView = lazyWithRetry(() => import('./components/LogisticsManagementView').then((m) => ({ default: m.LogisticsManagementView })), 'LogisticsManagementView');
const DepositManagementView = lazyWithRetry(() => import('./components/DepositManagementView').then((m) => ({ default: m.DepositManagementView })), 'DepositManagementView');
const CompanyTripFeesView = lazyWithRetry(() => import('./components/CompanyTripFeesView').then((m) => ({ default: m.CompanyTripFeesView })), 'CompanyTripFeesView');
const PartnerTripFeesView = lazyWithRetry(() => import('./components/PartnerTripFeesView').then((m) => ({ default: m.PartnerTripFeesView })), 'PartnerTripFeesView');
const HiredVehicleExpensesView = lazyWithRetry(() => import('./components/HiredVehicleExpensesView').then((m) => ({ default: m.HiredVehicleExpensesView })), 'HiredVehicleExpensesView');
const HiredTransferSlipsView = lazyWithRetry(() => import('./components/HiredTransferSlipsView').then((m) => ({ default: m.HiredTransferSlipsView })), 'HiredTransferSlipsView');
const FleetManagementView = lazyWithRetry(() => import('./components/FleetManagementView').then((m) => ({ default: m.FleetManagementView })), 'FleetManagementView');
const VehicleMaintenanceView = lazyWithRetry(() => import('./components/VehicleMaintenanceView').then((m) => ({ default: m.VehicleMaintenanceView })), 'VehicleMaintenanceView');
const OnlineDeliveryView = lazyWithRetry(() => import('./components/OnlineDeliveryView').then((m) => ({ default: m.OnlineDeliveryView })), 'OnlineDeliveryView');
const OnlineCustomerCasesView = lazyWithRetry(() => import('./components/OnlineCustomerCasesView').then((m) => ({ default: m.OnlineCustomerCasesView })), 'OnlineCustomerCasesView');
const DriverOnlineDeliveryView = lazyWithRetry(() => import('./components/DriverOnlineDeliveryView').then((m) => ({ default: m.DriverOnlineDeliveryView })), 'DriverOnlineDeliveryView');
const DriverDeliveryMapView = lazyWithRetry(() => import('./components/DriverDeliveryMapView').then((m) => ({ default: m.DriverDeliveryMapView })), 'DriverDeliveryMapView');
const DriverDeliverySummaryView = lazyWithRetry(() => import('./components/DriverDeliverySummaryView').then((m) => ({ default: m.DriverDeliverySummaryView })), 'DriverDeliverySummaryView');
const DriverExpenseView = lazyWithRetry(() => import('./components/DriverExpenseView').then((m) => ({ default: m.DriverExpenseView })), 'DriverExpenseView');
const DailyStockCountView = lazyWithRetry(() => import('./components/DailyStockCountView').then((m) => ({ default: m.DailyStockCountView })), 'DailyStockCountView');
const WarehouseCounterSalesView = lazyWithRetry(() => import('./components/WarehouseCounterSalesView').then((m) => ({ default: m.WarehouseCounterSalesView })), 'WarehouseCounterSalesView');
const WaterPaperPurchaseView = lazyWithRetry(() => import('./components/WaterPaperPurchaseView').then((m) => ({ default: m.WaterPaperPurchaseView })), 'WaterPaperPurchaseView');
const WarehouseManagementView = lazyWithRetry(() => import('./components/WarehouseManagementView').then((m) => ({ default: m.WarehouseManagementView })), 'WarehouseManagementView');
const StockTransferView = lazyWithRetry(() => import('./components/StockTransferView').then((m) => ({ default: m.StockTransferView })), 'StockTransferView');
const WarehouseInboundOutboundView = lazyWithRetry(() => import('./components/WarehouseInboundOutboundView').then((m) => ({ default: m.WarehouseInboundOutboundView })), 'WarehouseInboundOutboundView');
const CashvanManagementView = lazyWithRetry(() => import('./components/CashvanManagementView').then((m) => ({ default: m.CashvanManagementView })), 'CashvanManagementView');
const CashvanPromotionManagementView = lazyWithRetry(() => import('./components/CashvanPromotionManagementView').then((m) => ({ default: m.CashvanPromotionManagementView })), 'CashvanPromotionManagementView');
const AuditLogView = lazyWithRetry(() => import('./components/AuditLogView').then((m) => ({ default: m.AuditLogView })), 'AuditLogView');
const ChatLoungeView = lazyWithRetry(() => import('./components/ChatLoungeView').then((m) => ({ default: m.ChatLoungeView })), 'ChatLoungeView');
const LocationTrackingView = lazyWithRetry(() => import('./components/LocationTrackingView').then((m) => ({ default: m.LocationTrackingView })), 'LocationTrackingView');
const CustomerReceivablesView = lazyWithRetry(() => import('./components/CustomerReceivablesView').then((m) => ({ default: m.CustomerReceivablesView })), 'CustomerReceivablesView');
import { PublicTrackingView } from './components/PublicTrackingView';
import { useStaffLocationReporter } from './hooks/useStaffLocationReporter';

import {
  CheckCircle2,
  AlertCircle,
  X,
  ChevronDown,
  MapPin,
  Phone,
  Store,
  Loader2,
  RefreshCw,
  Truck,
  History,
} from 'lucide-react';

// Re-export shared date utilities for backwards compatibility with any child modules
export { parseDateRobust, formatThaiDateTime };

type PendingSyncJob =
  | {
      jobId: string;
      kind: 'customer';
      label: string;
      isNew: boolean;
      payload: Customer;
      originalName?: string;
      originalPhone?: string;
      status: 'pending' | 'syncing' | 'failed';
      error?: string;
      createdAt: number;
    }
  | {
      jobId: string;
      kind: 'checkin';
      label: string;
      payload: StoreCheckIn;
      status: 'pending' | 'syncing' | 'failed';
      error?: string;
      createdAt: number;
    };

const PENDING_SYNC_QUEUE_KEY = 'iora_pending_sync_queue';
const SALES_DELTA_WATERMARK_KEY = 'iora_sales_delta_watermark_v1';
const SALES_DELTA_WATERMARK_MAX_AGE_MS = 12 * 60 * 60_000; // 12 hours

type LazyLogisticsDomain =
  | 'fleet'
  | 'maintenance'
  | 'hiredTrips'
  | 'partnerDeposits'
  | 'routeHistory';

const SALES_HISTORY_BANNER_TABS = new Set<string>([
  'orders',
  'dashboard',
  'checkin',
  'expenses',
  'sales_mileage',
  'deposits',
  'sales_billing',
  'export',
]);

function readFreshSalesDeltaWatermark(): string | null {
  try {
    const raw = localStorage.getItem(SALES_DELTA_WATERMARK_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { iso?: string; savedAt?: number };
    if (
      parsed?.iso &&
      typeof parsed.savedAt === 'number' &&
      Date.now() - parsed.savedAt < SALES_DELTA_WATERMARK_MAX_AGE_MS
    ) {
      return parsed.iso;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function writeSalesDeltaWatermark(iso: string): void {
  try {
    localStorage.setItem(
      SALES_DELTA_WATERMARK_KEY,
      JSON.stringify({ iso, savedAt: Date.now() })
    );
  } catch {
    // ignore storage errors
  }
}

function clearSalesDeltaWatermark(): void {
  try {
    localStorage.removeItem(SALES_DELTA_WATERMARK_KEY);
  } catch {
    // ignore storage errors
  }
}

const LOCAL_SESSION_DATA_CACHE_KEYS: readonly string[] = [
  'iora_orders',
  'iora_customers',
  'iora_checkins',
  'iora_expenses',
  'iora_deposits',
  'iora_online_local_carryover_rows_v1',
  'iora_sales_local_carryover_rows_v1',
  'iora_online_delivery_cache',
  'iora_online_delivery_cache_v2',
  'iora_online_delivery_cache_v3',
];

function readPendingOfflineJobs(): PendingSyncJob[] {
  try {
    const raw = localStorage.getItem(PENDING_SYNC_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PendingSyncJob[]) : [];
  } catch {
    return [];
  }
}

function mergeRecordsByKey<T>(
  existing: T[],
  incoming: T[],
  getKey: (item: T) => string,
  sortFn?: (a: T, b: T) => number
): T[] {
  if (!incoming || incoming.length === 0) return existing;
  const map = new Map<string, T>();
  for (const item of existing) {
    const k = getKey(item);
    if (k) map.set(k, item);
  }
  for (const item of incoming) {
    const k = getKey(item);
    if (k) map.set(k, item);
  }
  const merged = Array.from(map.values());
  return sortFn ? merged.sort(sortFn) : merged;
}

function getTabRequiredLazyDomains(tab: string): LazyLogisticsDomain[] {
  switch (tab) {
    case 'logistics_dashboard':
      return ['fleet', 'maintenance', 'hiredTrips', 'partnerDeposits'];
    case 'fleet_vehicles':
    case 'company_trip_fees':
    case 'store_inventory':
    case 'store_transfers':
    case 'cashvan':
    case 'warehouses':
    case 'water_paper_purchases':
      return ['fleet'];
    case 'maintenance':
      return ['fleet', 'maintenance'];
    case 'hired_vehicles':
    case 'hired_transfer_slips':
      return ['fleet', 'hiredTrips'];
    case 'partner_deposits':
    case 'partner_trip_fees':
      return ['fleet', 'partnerDeposits'];
    case 'routes':
    case 'checkin':
    case 'customers':
      return ['routeHistory'];
    default:
      return [];
  }
}

type AppTab =
  | 'orders'
  | 'sales_billing'
  | 'customer_receivables'
  | 'dashboard'
  | 'customers'
  | 'customer_map'
  | 'checkin'
  | 'sales_mileage'
  | 'expenses'
  | 'users'
  | 'warehouses'
  | 'routes'
  | 'export'
  | 'new_order'
  | 'logistics_dashboard'
  | 'logistics'
  | 'logistics_sales'
  | 'logistics_online'
  | 'driver_jobs'
  | 'driver_map'
  | 'driver_summary'
  | 'driver_expenses'
  | 'store_inventory'
  | 'store_daily_stock'
  | 'store_warehouse_sales'
  | 'store_paper_purchase'
  | 'store_transfers'
  | 'cashvan'
  | 'cashvan_promotions'
  | 'deposits'
  | 'hired_vehicles'
  | 'partner_trip_fees'
  | 'company_trip_fees'
  | 'hired_transfer_slips'
  | 'fleet_vehicles'
  | 'maintenance'
  | 'online_delivery'
  | 'online_customer_cases'
  | 'chat_lounge'
  | 'location_tracking'
  | 'audit_log'
  | 'settings';

const ACTIVE_TAB_STORAGE_KEY = 'iora_active_tab';

const VALID_APP_TABS: readonly AppTab[] = [
  'orders',
  'sales_billing',
  'customer_receivables',
  'dashboard',
  'customers',
  'customer_map',
  'checkin',
  'sales_mileage',
  'expenses',
  'users',
  'warehouses',
  'routes',
  'export',
  'new_order',
  'logistics_dashboard',
  'logistics',
  'logistics_sales',
  'logistics_online',
  'driver_jobs',
  'driver_map',
  'driver_summary',
  'driver_expenses',
  'store_inventory',
  'store_daily_stock',
  'store_warehouse_sales',
  'store_paper_purchase',
  'store_transfers',
  'cashvan',
  'cashvan_promotions',
  'deposits',
  'hired_vehicles',
  'partner_trip_fees',
  'company_trip_fees',
  'hired_transfer_slips',
  'fleet_vehicles',
  'maintenance',
  'online_delivery',
  'online_customer_cases',
  'chat_lounge',
  'location_tracking',
  'audit_log',
  'settings',
];

// Lightweight fallback shown briefly while a lazy tab chunk loads
const ViewLoadingFallback: React.FC = () => (
  <div className="flex flex-col items-center justify-center py-20 text-slate-500 gap-3">
    <div className="w-11 h-11 rounded-2xl bg-[#F1F5F9] border border-slate-200 flex items-center justify-center shadow-2xs">
      <Loader2 className="w-5 h-5 text-[#1D4ED8] animate-spin" />
    </div>
    <p className="text-xs font-semibold text-slate-500">กำลังโหลดหน้าจอ...</p>
  </div>
);

// Safe immediate write to localStorage
function safeSave(key: string, value: unknown) {
  try {
    localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
  } catch (e) {
    console.warn(`[Storage] Safe save skipped for ${key}:`, e);
  }
}

// Debounced & idle-scheduled localStorage writer to prevent main-thread jank on large collections
const pendingStorageWrites = new Map<string, unknown>();
const pendingStorageTimers = new Map<string, ReturnType<typeof setTimeout>>();

function flushStorageKey(key: string) {
  const timer = pendingStorageTimers.get(key);
  if (timer) {
    clearTimeout(timer);
    pendingStorageTimers.delete(key);
  }
  if (pendingStorageWrites.has(key)) {
    const val = pendingStorageWrites.get(key);
    pendingStorageWrites.delete(key);
    safeSave(key, val);
  }
}

function flushAllPendingStorageWrites() {
  for (const key of Array.from(pendingStorageWrites.keys())) {
    flushStorageKey(key);
  }
}

function cancelPendingStorageWrite(key: string) {
  const timer = pendingStorageTimers.get(key);
  if (timer) {
    clearTimeout(timer);
    pendingStorageTimers.delete(key);
  }
  pendingStorageWrites.delete(key);
}

function scheduleStorageSave(key: string, value: unknown, delayMs = 350) {
  pendingStorageWrites.set(key, value);
  const existing = pendingStorageTimers.get(key);
  if (existing) clearTimeout(existing);

  const timer = setTimeout(() => {
    pendingStorageTimers.delete(key);
    const performWrite = () => {
      if (pendingStorageWrites.has(key)) {
        const latest = pendingStorageWrites.get(key);
        pendingStorageWrites.delete(key);
        safeSave(key, latest);
      }
    };
    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      (window as Window & { requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => number })
        .requestIdleCallback(performWrite, { timeout: 1000 });
    } else {
      performWrite();
    }
  }, delayMs);

  pendingStorageTimers.set(key, timer);
}



export function sanitizeOrderData(orderList: Order[]): Order[] {
  if (!Array.isArray(orderList)) return [];
  return orderList.map((o: Order) => ({
    ...o,
    id: String(o.id || ''),
    orderNumber: o.orderNumber !== undefined && o.orderNumber !== null ? String(o.orderNumber) : '',
    createdAt: String(o.createdAt || ''),
    salespersonId: String(o.salespersonId || ''),
    salespersonName: String(o.salespersonName || ''),
    customerName: String(o.customerName || ''),
    customerPhone: normalizeThaiPhone(o.customerPhone),
    requestedDeliveryDate: String(o.requestedDeliveryDate || ''),
    note: String(o.note || ''),
    totalAmount: typeof o.totalAmount === 'number' && !isNaN(o.totalAmount) ? o.totalAmount : parseFloat(String(o.totalAmount || 0)) || 0,
    discount: typeof o.discount === 'number' && !isNaN(o.discount) ? o.discount : parseFloat(String(o.discount || 0)) || 0,
    netAmount: typeof o.netAmount === 'number' && !isNaN(o.netAmount) ? o.netAmount : parseFloat(String(o.netAmount || 0)) || 0,
    items: Array.isArray(o.items)
      ? o.items.map((it: any) => ({
          ...it,
          quantity: Number(it.quantity) || 0,
          unitPrice: typeof it.unitPrice === 'number' && !isNaN(it.unitPrice) ? it.unitPrice : parseFloat(String(it.unitPrice || it.price || 0)) || 0,
          subtotal: typeof it.subtotal === 'number' && !isNaN(it.subtotal) ? it.subtotal : parseFloat(String(it.subtotal || 0)) || 0,
          unit: it.unit || 'ชิ้น',
        }))
      : [],
    freebies: Array.isArray(o.freebies) ? o.freebies : [],
    location: o.location ? {
      address: String(o.location.address || ''),
      latitude: typeof o.location.latitude === 'number' ? o.location.latitude : undefined,
      longitude: typeof o.location.longitude === 'number' ? o.location.longitude : undefined,
      mapsUrl: String(o.location.mapsUrl || ''),
    } : { mapsUrl: '' },
  }));
}

export function sanitizeCustomerData(customerList: Customer[]): Customer[] {
  if (!Array.isArray(customerList)) return [];
  return customerList.map((c: Customer) => ({
    ...c,
    id: String(c.id || ''),
    name: String(c.name || ''),
    phone: normalizeThaiPhone(c.phone),
    address: String(c.address || ''),
    mapsUrl: String(c.mapsUrl || ''),
    routeName: String(c.routeName || ''),
    updatedAt: String(c.updatedAt || ''),
    photoUrls: Array.isArray(c.photoUrls)
      ? c.photoUrls.map((u) => String(u || '').trim()).filter(Boolean).slice(0, 3)
      : [],
  }));
}

export default function App() {
  // 1. Core State (initialized with empty mock data, removing any previous cached mock data)
  const [orders, setOrders] = useState<Order[]>(() => {
    const saved = localStorage.getItem('iora_orders');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          // Filter out mock orders (e.g. ord-101..105, or demo customers)
          const nonMock = parsed.filter(
            (o: Order) =>
              !['ord-101', 'ord-102', 'ord-103', 'ord-104', 'ord-105'].includes(o.id) &&
              !o.customerName?.includes('คอฟฟี่คอร์เนอร์') &&
              !o.customerName?.includes('สยามซอฟต์') &&
              !o.customerName?.includes('ลัดดาวัลย์') &&
              !o.customerName?.includes('สไมล์พลัส') &&
              !o.customerName?.includes('ชาบูหม้อไฟทอง')
          );
          return sanitizeOrderData(nonMock);
        }
      } catch (e) {
        console.error('Error parsing saved orders:', e);
      }
    }
    return INITIAL_ORDERS;
  });

  const [isDarkMode, setIsDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('iora_theme_mode') === 'dark';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      document.documentElement.classList.toggle('theme-dark', isDarkMode);
      localStorage.setItem('iora_theme_mode', isDarkMode ? 'dark' : 'light');
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) {
        meta.setAttribute('content', isDarkMode ? '#0A1A32' : '#12376A');
      }
    } catch {
      // ignore storage errors
    }
  }, [isDarkMode]);

  const [staffList, setStaffList] = useState<StaffUser[]>(() => {
    let initialStaff: StaffUser[] = INITIAL_STAFF_USERS;
    const saved = localStorage.getItem('iora_staff_list');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          const mockEmails = [
            'somchai.sales@iorawater.com',
            'naphaporn.sales@iorawater.com',
            'surachai.manager@iorawater.com',
            'wichai.delivery@iorawater.com',
            'auditor.view@iorawater.com',
          ];
          const nonMock = parsed.filter(
            (u: StaffUser) => !mockEmails.includes(u.email?.toLowerCase())
          );
          if (nonMock.length > 0) initialStaff = nonMock;
        }
      } catch (e) {}
    }
    setActiveStaffRegistry(initialStaff);
    return initialStaff;
  });

  const [currentUser, setCurrentUser] = useState<StaffUser>(() => {
    const mockEmails = [
      'somchai.sales@iorawater.com',
      'naphaporn.sales@iorawater.com',
      'surachai.manager@iorawater.com',
      'wichai.delivery@iorawater.com',
      'auditor.view@iorawater.com',
    ];
    const savedUser = readPersistedAuthUser<StaffUser>();
    if (savedUser?.email && !mockEmails.includes(String(savedUser.email).trim().toLowerCase())) {
      return savedUser;
    }
    const existingSession = readActiveSession();
    if (existingSession?.email) {
      const matchedFromStaff = staffList.find(
        (u) => String(u?.email || '').trim().toLowerCase() === existingSession.email
      );
      if (matchedFromStaff) {
        return matchedFromStaff;
      }
    }
    return INITIAL_STAFF_USERS[0];
  });

  // Dynamic RBAC Role Templates (persisted locally + synced with Google Sheets "ระดับสิทธิ์ (Roles)")
  const [roleList, setRoleList] = useState<RoleDefinition[]>(() => {
    let initial = mergeRolesWithDefaults(null);
    const saved = localStorage.getItem('iora_role_list');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          initial = mergeRolesWithDefaults(parsed);
        }
      } catch (e) {}
    }
    setActiveRolesRegistry(initial);
    return initial;
  });

  // Keep global permission registry synced immediately so deep components always reflect live edits
  useEffect(() => {
    setActiveRolesRegistry(roleList);
    safeSave('iora_role_list', roleList);
  }, [roleList]);

  const handleUpdateRoleList = useCallback((nextRoles: RoleDefinition[]) => {
    const merged = mergeRolesWithDefaults(nextRoles);
    setActiveRolesRegistry(merged);
    setRoleList(merged);
  }, []);

  const handleUpdateStaffList = useCallback(
    (nextStaff: StaffUser[]) => {
      setActiveStaffRegistry(nextStaff);
      setStaffList(nextStaff);
      // Immediately reflect edits to the currently logged-in user (role, overrides, teamGroup, profile)
      setCurrentUser((prev) => {
        const matched = nextStaff.find(
          (u) =>
            (prev.id && u.id === prev.id) ||
            (prev.email && u.email?.toLowerCase() === prev.email.toLowerCase())
        );
        if (!matched) return prev;
        return {
          ...prev,
          ...matched,
        };
      });
    },
    []
  );

  // Single-session (concurrent login) state — no midnight auto-logout
  const serverClockOffsetRef = useRef<number>(0);
  const serverClockSyncedAtRef = useRef<number>(0);
  const pendingLoginUserRef = useRef<StaffUser | null>(null);
  const pendingLoginSessionRef = useRef<ActiveLoginSession | null>(null);
  const concurrentLogoutInProgressRef = useRef<boolean>(false);

  const [initialAuthBoot] = useState<{
    loggedIn: boolean;
    notice: string | null;
    session: ActiveLoginSession | null;
  }>(() => {
    const loggedInRaw = getCriticalStorageItem(LOGGED_IN_STORAGE_KEY);
    if (loggedInRaw === 'false') {
      return { loggedIn: false, notice: null, session: null };
    }

    const wasLoggedIn = loggedInRaw === 'true';
    const existingSession = readActiveSession();
    const persistedUser = readPersistedAuthUser<StaffUser>();
    const hasSavedUser = Boolean(
      persistedUser?.email ||
        (existingSession?.email &&
          currentUser?.email &&
          String(currentUser.email).trim().toLowerCase() === existingSession.email)
    );

    if ((!wasLoggedIn && !existingSession) || !hasSavedUser) {
      return { loggedIn: false, notice: null, session: null };
    }

    // Seamlessly keep existing logged-in sessions active across page refreshes
    if (existingSession) {
      saveActiveSession(existingSession);
      if (currentUser?.email) {
        savePersistedAuthUser(currentUser);
      }
      return { loggedIn: true, notice: null, session: existingSession };
    }

    if (currentUser?.email) {
      const upgradedSession = createActiveSessionRecord(currentUser, Date.now());
      saveActiveSession(upgradedSession);
      savePersistedAuthUser(currentUser);
      return { loggedIn: true, notice: null, session: upgradedSession };
    }

    clearActiveSessionStorage();
    return { loggedIn: false, notice: null, session: null };
  });

  const [isLoadingData, setIsLoadingData] = useState(false);
  const [isLoggedIn, setIsLoggedIn] = useState<boolean>(initialAuthBoot.loggedIn);
  const [activeSession, setActiveSession] = useState<ActiveLoginSession | null>(
    initialAuthBoot.session
  );
  const [sessionNotice, setSessionNotice] = useState<string | null>(initialAuthBoot.notice);
  const [publicTrackingState, setPublicTrackingState] = useState<{
    active: boolean;
    orderNumber: string;
    token: string;
  }>(() => {
    if (typeof window === 'undefined') return { active: false, orderNumber: '', token: '' };
    try {
      const params = new URLSearchParams(window.location.search);
      const trackParam = params.get('track');
      const tokenParam = (params.get('k') || '').trim();
      const isTrackPath = /^\/track\/?$/i.test(window.location.pathname);
      if (trackParam !== null || isTrackPath) {
        return { active: true, orderNumber: (trackParam || '').trim(), token: tokenParam };
      }
    } catch {
      // ignore URL parse errors
    }
    return { active: false, orderNumber: '', token: '' };
  });

  const handleOpenPublicTracking = useCallback((orderNumber = '', token = '') => {
    setPublicTrackingState({ active: true, orderNumber, token });
    if (typeof window !== 'undefined') {
      try {
        const url = new URL(window.location.href);
        url.searchParams.set('track', orderNumber);
        if (token) url.searchParams.set('k', token);
        else url.searchParams.delete('k');
        window.history.replaceState({}, '', url.toString());
      } catch {
        // ignore history errors
      }
    }
  }, []);

  const handleClosePublicTracking = useCallback(() => {
    setPublicTrackingState({ active: false, orderNumber: '', token: '' });
    if (typeof window !== 'undefined') {
      try {
        const url = new URL(window.location.href);
        url.searchParams.delete('track');
        url.searchParams.delete('k');
        if (/^\/track\/?$/i.test(url.pathname)) {
          url.pathname = '/';
        }
        window.history.replaceState({}, '', url.toString());
      } catch {
        // ignore history errors
      }
    }
  }, []);

  const [products, setProducts] = useState<Product[]>(() => {
    const saved = localStorage.getItem('iora_products');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          const mockSkus = [
            'WTR-600-12',
            'WTR-1500-6',
            'WTR-189L',
            'MNR-500-12',
            'PUMP-USB-01',
            'DSP-HOTCOLD',
            'CPN-189L-20',
            'ICE-BAG-10K',
          ];
          const nonMock = parsed.filter(
            (p: Product) =>
              !mockSkus.includes(p.sku) &&
              !['prod-1', 'prod-2', 'prod-3', 'prod-4', 'prod-5', 'prod-6', 'prod-7', 'prod-8'].includes(p.id)
          );
          return nonMock;
        }
      } catch (e) {}
    }
    return INITIAL_PRODUCTS;
  });

  const [routes, setRoutes] = useState<Route[]>(() => {
    try {
      const purgeKey = 'iora_route_cache_purged_v2';
      if (!localStorage.getItem(purgeKey)) {
        localStorage.removeItem('iora_routes');
        localStorage.removeItem('iora_call_plan_daily_schedule');
        localStorage.removeItem('iora_route_schedule_history');
        localStorage.setItem(purgeKey, new Date().toISOString());
        return [];
      }
      const saved = localStorage.getItem('iora_routes');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          const mockRouteIds = new Set(['R-S01', 'R-S02', 'R-S03', 'R-S04', 'R-S05']);
          return parsed.filter((r: Route) => !mockRouteIds.has(r?.id));
        }
      }
    } catch (e) {}
    return INITIAL_ROUTES;
  });

  const [dailySchedules, setDailySchedules] = useState<Record<string, DailyRouteSchedule>>(() => {
    const saved = localStorage.getItem('iora_call_plan_daily_schedule');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object') return parsed;
      } catch (e) {}
    }
    return {};
  });
  const [routeScheduleHistory, setRouteScheduleHistory] = useState<RouteScheduleHistoryEntry[]>(() => {
    const saved = localStorage.getItem('iora_route_schedule_history');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      } catch (e) {}
    }
    return [];
  });
  const [checkIns, setCheckIns] = useState<import('./types').StoreCheckIn[]>(() => {
    const saved = localStorage.getItem('iora_checkins');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      } catch (e) {}
    }
    return [];
  });
  const [expenses, setExpenses] = useState<import('./types').Expense[]>(() => {
    const saved = localStorage.getItem('iora_expenses');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return parsed.map((e: import('./types').Expense) => ({
            ...e,
            amount: typeof e.amount === 'number' ? e.amount : parseFloat(String(e.amount || 0)) || 0,
            distance: e.distance !== undefined ? (typeof e.distance === 'number' ? e.distance : parseFloat(String(e.distance || 0)) || 0) : undefined,
          }));
        }
      } catch (e) {}
    }
    return [];
  });
  const [customers, setCustomers] = useState<Customer[]>(() => {
    const saved = localStorage.getItem('iora_customers');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          const mockIds = new Set([
            'CUST-001',
            'CUST-002',
            'CUST-003',
            'CUST-004',
            'CUST-005',
            'CUST-006',
            'CUST-007',
            'CUST-008',
          ]);
          const mockNames = [
            'คอฟฟี่คอร์เนอร์',
            'สยามซอฟต์',
            'สหปัญญา',
            'สมศักดิ์ ภักดี',
            'ชาบูหม้อไฟทอง',
            'ปรีชา ลัดดาวัลย์',
            'สไมล์พลัส',
            'ร้านเจ๊พร มินิมาร์ท',
            'บิ๊กเกอร์ มาร์เก็ต',
            'ร้านโกรเซอรี่ 24',
            'ร้านกาแฟชาวดอย แยกลำสาลี',
            'สหฟู้ดส์ ตลาดไท',
            'ร้านป้าแมว ของชำ',
            'มหาชัยซีฟู้ดแอนด์มาร์ท',
            'ร้านค้าชุมชนศาลายา',
          ];
          const nonMock = parsed.filter(
            (c: Customer) =>
              !mockIds.has(String(c?.id || '')) &&
              !mockNames.some((m) => c.name?.includes(m))
          );
          return sanitizeCustomerData(nonMock);
        }
      } catch (e) {}
    }
    return sanitizeCustomerData(INITIAL_CUSTOMERS);
  });

  const [deposits, setDeposits] = useState<DepositRecord[]>(() => {
    const saved = localStorage.getItem('iora_deposits');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      } catch (e) {}
    }
    return [];
  });

  const [customerLogisticsMap, setCustomerLogisticsMap] = useState<
    Record<string, CustomerLogisticsMeta>
  >(() => loadLocalCustomerLogisticsMap());

  useEffect(() => {
    let active = true;
    loadCustomerLogisticsDirectory()
      .then((map) => {
        if (active) setCustomerLogisticsMap(map);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const enrichedCustomers = useMemo(
    () => applyCustomerLogisticsMeta(customers, customerLogisticsMap),
    [customers, customerLogisticsMap]
  );

  const [partnerDepositDeductions, setPartnerDepositDeductions] = useState<PartnerDepositDeduction[]>(() => {
    const saved = localStorage.getItem('iora_partner_deposit_deductions');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      } catch (e) {}
    }
    return [];
  });

  const [partnerDepositWithdrawals, setPartnerDepositWithdrawals] = useState<PartnerDepositWithdrawal[]>(() => {
    const saved = localStorage.getItem('iora_partner_deposit_withdrawals');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      } catch (e) {}
    }
    return [];
  });

  const [partnerCompanyLoans, setPartnerCompanyLoans] = useState<PartnerCompanyLoan[]>(() => {
    const saved = localStorage.getItem('iora_partner_company_loans');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      } catch (e) {}
    }
    return [];
  });

  const [partnerLoanRepayments, setPartnerLoanRepayments] = useState<PartnerLoanRepayment[]>(() => {
    const saved = localStorage.getItem('iora_partner_loan_repayments');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      } catch (e) {}
    }
    return [];
  });

  const [partnerLoanTablesMissing, setPartnerLoanTablesMissing] = useState<boolean>(false);

  const [hiredVehicles, setHiredVehicles] = useState<HiredVehicleTripRecord[]>(() => {
    const saved = localStorage.getItem('iora_hired_vehicles');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return parsed.filter(
            (t: HiredVehicleTripRecord) => !String(t?.id || '').startsWith('trip-demo-')
          );
        }
      } catch (e) {}
    }
    return INITIAL_HIRED_VEHICLES;
  });

  const [maintenanceRecords, setMaintenanceRecords] = useState<VehicleMaintenanceRecord[]>(() => {
    const saved = localStorage.getItem('iora_vehicle_maintenance');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          const mockMaintenanceIds = new Set([
            'mnt-2026-001',
            'mnt-2026-002',
            'mnt-2026-003',
            'mnt-2026-004',
            'mnt-2026-005',
            'mnt-2026-006',
            'mnt-2026-007',
            'mnt-2026-008',
            'mnt-2026-009',
            'mnt-2026-010',
            'mnt-2026-011',
            'mnt-2026-012',
          ]);
          return parsed.filter(
            (m: VehicleMaintenanceRecord) => !mockMaintenanceIds.has(String(m?.id || ''))
          );
        }
      } catch (e) {}
    }
    return INITIAL_MAINTENANCE_RECORDS;
  });

  const [fleetVehicles, setFleetVehicles] = useState<FleetVehicle[]>(() => {
    const saved = localStorage.getItem('iora_fleet_vehicles');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          const mockFleetIds = new Set(['veh-001', 'veh-002', 'veh-003', 'veh-004', 'veh-005']);
          return parsed.filter((v: FleetVehicle) => !mockFleetIds.has(String(v?.id || '')));
        }
      } catch (e) {}
    }
    return INITIAL_FLEET_VEHICLES;
  });

  const [activeTab, setActiveTab] = useState<AppTab>(() => {
    try {
      const rawSaved = getCriticalStorageItem(ACTIVE_TAB_STORAGE_KEY) as AppTab | null;
      const saved: AppTab | null = rawSaved === 'logistics' ? 'logistics_sales' : rawSaved;
      if (saved && VALID_APP_TABS.includes(saved) && canAccessTab(currentUser, saved, roleList)) {
        return saved;
      }
    } catch {
      // Ignore storage read errors
    }
    return getDefaultLandingTab(currentUser, roleList);
  });
  const [checkInEntryCount, setCheckInEntryCount] = useState<number>(0);
  const mainContentRef = useRef<HTMLElement | null>(null);

  const scrollViewportToTop = useCallback(() => {
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    }
    if (typeof document !== 'undefined') {
      document.documentElement.scrollTop = 0;
      document.body.scrollTop = 0;
    }
    if (mainContentRef.current) {
      mainContentRef.current.scrollTop = 0;
    }
  }, []);

  const handleSelectTab = useCallback(
    (tab: AppTab) => {
      const resolvedTab: AppTab = tab === 'logistics' ? 'logistics_sales' : tab;
      if (!canAccessTab(currentUser, resolvedTab, roleList)) {
        return;
      }
      // Auto-close all open global popups when navigating via Sidebar
      setIsNewCustomerOpen(false);
      setIsNewOrderOpen(false);
      setEditingOrder(null);
      setPreselectedCustomerForOrder(null);
      setSelectedOrderForDetail(null);
      setIsRoleSwitcherOpen(false);
      setConfirmDialog((prev) => (prev.isOpen ? { ...prev, isOpen: false } : prev));
      setSavedCustomerSuccessPopup(null);
      setSaveSuccessPopup(null);
      dispatchCloseGlobalPopups();

      if (resolvedTab === 'checkin') {
        setCheckInEntryCount((prev) => prev + 1);
      }
      setActiveTab(resolvedTab);
      scrollViewportToTop();
    },
    [currentUser, roleList, scrollViewportToTop]
  );

  // Persist last active menu across page refreshes
  useEffect(() => {
    setCriticalStorageItem(ACTIVE_TAB_STORAGE_KEY, activeTab);
  }, [activeTab]);

  // Always reset viewport scroll to top whenever the active menu changes
  useEffect(() => {
    scrollViewportToTop();
    const rafId = window.requestAnimationFrame(() => {
      scrollViewportToTop();
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [activeTab, scrollViewportToTop]);

  useEffect(() => {
    if (!canAccessTab(currentUser, activeTab, roleList)) {
      setActiveTab(getDefaultLandingTab(currentUser, roleList));
    }
  }, [currentUser, roleList, activeTab]);

  // 2. Integration Configs
  const [sheetsConfig, setSheetsConfig] = useState<SheetsConfig>(() => {
    const saved = localStorage.getItem('iora_sheets_config');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object') {
          const parsedGasUrl = typeof parsed.gasUrl === 'string' ? parsed.gasUrl.trim() : '';
          const resolvedGasUrl =
            !parsedGasUrl || parsedGasUrl === LEGACY_DEFAULT_GAS_URL
              ? DEFAULT_SHEETS_CONFIG.gasUrl
              : parsedGasUrl;
          return { 
            ...DEFAULT_SHEETS_CONFIG, 
            ...parsed,
            spreadsheetId: parsed.spreadsheetId || DEFAULT_SHEETS_CONFIG.spreadsheetId,
            salesSpreadsheetId:
              parsed.salesSpreadsheetId || DEFAULT_SHEETS_CONFIG.salesSpreadsheetId,
            logisticsSpreadsheetId:
              parsed.logisticsSpreadsheetId || DEFAULT_SHEETS_CONFIG.logisticsSpreadsheetId,
            onlineOpsSpreadsheetId:
              parsed.onlineOpsSpreadsheetId || DEFAULT_SHEETS_CONFIG.onlineOpsSpreadsheetId,
            auditLogSpreadsheetId:
              parsed.auditLogSpreadsheetId || DEFAULT_SHEETS_CONFIG.auditLogSpreadsheetId,
            onlineSpreadsheetId:
              parsed.onlineSpreadsheetId || DEFAULT_SHEETS_CONFIG.onlineSpreadsheetId,
            onlinePhotoFolderId:
              parsed.onlinePhotoFolderId || DEFAULT_SHEETS_CONFIG.onlinePhotoFolderId,
            paymentProofPhotoFolderId:
              parsed.paymentProofPhotoFolderId || '',
            spreadsheetUrl: parsed.spreadsheetUrl || DEFAULT_SHEETS_CONFIG.spreadsheetUrl,
            gasUrl: resolvedGasUrl,
            storePhotoFolderId:
              parsed.storePhotoFolderId || DEFAULT_SHEETS_CONFIG.storePhotoFolderId,
            checkInPhotoFolderId:
              parsed.checkInPhotoFolderId || DEFAULT_SHEETS_CONFIG.checkInPhotoFolderId,
          };
        }
      } catch (e) {}
    }
    return DEFAULT_SHEETS_CONFIG;
  });

  // 3. Google Authentication
  
  

  // 4. Modals State
  const [isNewOrderOpen, setIsNewOrderOpen] = useState(false);
  const [editingOrder, setEditingOrder] = useState<Order | null>(null);
  const [logisticsRefreshSignal, setLogisticsRefreshSignal] = useState(0);
  const [isNewCustomerOpen, setIsNewCustomerOpen] = useState(false);
  const [preselectedCustomerForOrder, setPreselectedCustomerForOrder] = useState<Customer | null>(null);
  const [preselectedCustomerForCheckIn, setPreselectedCustomerForCheckIn] = useState<Customer | null>(null);
  const [isRoleSwitcherOpen, setIsRoleSwitcherOpen] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [selectedOrderForDetail, setSelectedOrderForDetail] = useState<Order | null>(null);
  const [billingQueueInitialDate, setBillingQueueInitialDate] = useState<string>(() =>
    getTodayThailandDateIso()
  );
  const [isRefreshingBillingOrders, setIsRefreshingBillingOrders] = useState(false);

  // Supabase Free-Tier Quota Optimization: 14-day default window + Delta Sync + Lazy Back-Office Loading
  const [salesHistoryMode, setSalesHistoryMode] = useState<'14_days' | 'all_history'>('14_days');
  const [isLoadingFullSalesHistory, setIsLoadingFullSalesHistory] = useState(false);
  const [loadingLazyDomain, setLoadingLazyDomain] = useState<string | null>(null);
  const loadedLazyDomainsRef = useRef<Set<LazyLogisticsDomain>>(new Set());
  const inFlightLazyDomainsRef = useRef<Set<LazyLogisticsDomain>>(new Set());
  const lastSalesSyncIsoRef = useRef<string | null>(readFreshSalesDeltaWatermark());
  const ordersSnapshotRef = useRef<Order[]>(orders);
  const customersSnapshotRef = useRef<Customer[]>(customers);
  useEffect(() => {
    ordersSnapshotRef.current = orders;
  }, [orders]);
  useEffect(() => {
    customersSnapshotRef.current = customers;
  }, [customers]);

  const [savedCustomerSuccessPopup, setSavedCustomerSuccessPopup] = useState<{
    customer: Customer;
    isEdit: boolean;
  } | null>(null);
  const savedCustomerSuccessPopupRef = useRef(savedCustomerSuccessPopup);
  useEffect(() => {
    savedCustomerSuccessPopupRef.current = savedCustomerSuccessPopup;
  }, [savedCustomerSuccessPopup]);

  const [saveSuccessPopup, setSaveSuccessPopup] = useState<SaveSuccessPopupPayload | null>(null);
  useEffect(() => {
    const handleSaveSuccessEvent = (e: Event) => {
      const custom = e as CustomEvent<SaveSuccessPopupPayload>;
      if (!custom.detail || savedCustomerSuccessPopupRef.current) return;
      setSaveSuccessPopup({
        title: custom.detail.title || 'บันทึกข้อมูลสำเร็จ',
        message: custom.detail.message || '',
        savedAt: custom.detail.savedAt || formatThaiSaveTimestamp(),
      });
    };
    window.addEventListener(SAVE_SUCCESS_EVENT_NAME, handleSaveSuccessEvent);
    return () => window.removeEventListener(SAVE_SUCCESS_EVENT_NAME, handleSaveSuccessEvent);
  }, []);

  // Confirmation dialog
  const [confirmDialog, setConfirmDialog] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    confirmText?: string;
    isDestructive?: boolean;
    onConfirm: () => void;
  }>({
    isOpen: false,
    title: '',
    message: '',
    onConfirm: () => {},
  });

  // Toast Notification
  const [toast, setToast] = useState<{
    id: string;
    type: 'success' | 'error' | 'info';
    title: string;
    message: string;
  } | null>(null);

  const showToast = useCallback((type: 'success' | 'error' | 'info', title: string, message: string) => {
    if (
      type === 'success' &&
      !savedCustomerSuccessPopupRef.current &&
      shouldTriggerSaveSuccessPopup(title, message)
    ) {
      setToast(null);
      setSaveSuccessPopup({
        title: title?.trim() || 'บันทึกข้อมูลสำเร็จ',
        message: message?.trim() || '',
        savedAt: formatThaiSaveTimestamp(),
      });
      return;
    }

    const id = Date.now().toString();
    setToast({ id, type, title, message });
    setTimeout(() => {
      setToast((prev) => (prev?.id === id ? null : prev));
    }, 5000);
  }, []);

  const showToastFromMessage = useCallback(
    (message: string, type: 'success' | 'error' | 'info' = 'info') => {
      const title =
        type === 'success' ? 'บันทึกข้อมูลสำเร็จ' : type === 'error' ? 'เกิดข้อผิดพลาด' : 'แจ้งเตือน';
      showToast(type, title, message);
    },
    [showToast]
  );

  const mergeOrdersWithOnlineMotocycle = useCallback(
    (
      salesOrders: Order[] | null,
      onlinePlanSalesOrders: Order[] | null,
      userRole?: StaffUser['role']
    ): Order[] | null => {
      if (userRole === 'sales_motorcycle') {
        if (onlinePlanSalesOrders === null) return null;
        return sanitizeOrderData(
          onlinePlanSalesOrders.filter(
            (o) =>
              isSalesMotocycleOrderNumber(o.orderNumber) ||
              String(o.id || '').startsWith('online-')
          )
        );
      }
      if (salesOrders === null && onlinePlanSalesOrders === null) return null;
      const onlinePlanList = Array.isArray(onlinePlanSalesOrders) ? onlinePlanSalesOrders : [];
      const legacySalesList = Array.isArray(salesOrders) ? salesOrders : [];
      const onlineOrderNos = new Set(
        onlinePlanList
          .map((o) => String(o.orderNumber || '').trim().toUpperCase())
          .filter(Boolean)
      );
      // Prefer Total_DB_Online (SalesDeliveryPlan + OnlineDeliveryPlan) as single source of truth for ALL Sales Motocycle & Sales Preorder orders;
      // keep legacy Total_DB_Sales (Orders) rows strictly as read-only historical archive when not present in Total_DB_Online
      const nonDupLegacySales = legacySalesList.filter((o) => {
        const key = String(o.orderNumber || '').trim().toUpperCase();
        if (!key) return true;
        return !onlineOrderNos.has(key);
      });
      const merged = [...onlinePlanList, ...nonDupLegacySales];
      merged.sort((a, b) => {
        const tA = parseDateRobust(a.createdAt).getTime() || 0;
        const tB = parseDateRobust(b.createdAt).getTime() || 0;
        return tB - tA;
      });
      return sanitizeOrderData(merged);
    },
    []
  );

  // Keep in-memory Sales Order list synced when Logistics or Driver updates an order in Total_DB_Online
  const handleSalesOrderStatusSyncedFromOnline = useCallback(
    (orderNumber: string, newStatus: OrderStatus) => {
      const targetKey = String(orderNumber || '').trim().toUpperCase();
      if (!targetKey) return;
      setOrders((prev) =>
        prev.map((o) =>
          String(o.orderNumber || '').trim().toUpperCase() === targetKey
            ? { ...o, status: newStatus, updatedAt: new Date().toISOString() }
            : o
        )
      );
      setSelectedOrderForDetail((prev) =>
        prev && String(prev.orderNumber || '').trim().toUpperCase() === targetKey
          ? { ...prev, status: newStatus, updatedAt: new Date().toISOString() }
          : prev
      );
    },
    []
  );

  const realtimeNotifications = useRealtimeNotifications({
    isLoggedIn,
    currentUser,
    roleList,
    activeTab,
    onOnlineOrderStatusSynced: handleSalesOrderStatusSyncedFromOnline,
    onShowToast: showToast,
  });

  // Live GPS & daily route history reporter for the 6 tracked field positions
  const staffLocationReporter = useStaffLocationReporter(
    isLoggedIn ? currentUser : null,
    roleList
  );

  // =========================================================================
  // Multi-Warehouse Registry, 2-Step Stock Transfers & Global Scope Context
  // =========================================================================
  const [warehouses, setWarehouses] = useState<WarehouseRecord[]>(() => loadLocalWarehouses());
  const [stockTransfers, setStockTransfers] = useState<StockTransferRecord[]>(() =>
    loadLocalStockTransfers()
  );
  const [selectedWarehouseScope, setSelectedWarehouseScope] = useState<string>(
    () => loadSavedWarehouseScope() || ALL_WAREHOUSES_SCOPE
  );

  const userAssignedWarehouseId = useMemo(
    () => resolveUserWarehouseWithFallback(currentUser),
    [currentUser]
  );

  const warehouseAccess = useMemo(() => {
    const resolvedUser: StaffUser = {
      ...currentUser,
      warehouseId: userAssignedWarehouseId,
    };
    const info = getUserWarehouseAccess(
      resolvedUser,
      roleList,
      warehouses.map((w) => w.id)
    );
    // Sync module-level registry immediately so all downstream views filter accurately on first render
    setActiveAllowedWarehouseIds(info.allowedIds);
    return info;
  }, [currentUser, userAssignedWarehouseId, roleList, warehouses]);

  useEffect(() => {
    setActiveAllowedWarehouseIds(warehouseAccess.allowedIds);
  }, [warehouseAccess.allowedIds]);

  const canSwitchWarehouses = warehouseAccess.canSwitchAll;
  const canSwitchMultipleWarehouses = warehouseAccess.canSwitchMultiple;

  const accessibleWarehouses = useMemo(() => {
    if (warehouseAccess.allowedIds === null) return warehouses;
    const allowedSet = new Set(warehouseAccess.allowedIds.map((id) => normalizeWarehouseId(id)));
    return warehouses.filter((w) => allowedSet.has(w.id));
  }, [warehouses, warehouseAccess.allowedIds]);

  // Regular staff are locked to their assigned warehouse; multi-warehouse supervisors switch within their permitted subset; Admin/Manager switch all
  const activeWarehouseScope = useMemo(() => {
    if (!canSwitchMultipleWarehouses) return userAssignedWarehouseId;
    if (selectedWarehouseScope === ALL_WAREHOUSES_SCOPE) return ALL_WAREHOUSES_SCOPE;
    const existsInAllowed = accessibleWarehouses.some((w) => w.id === selectedWarehouseScope);
    return existsInAllowed ? selectedWarehouseScope : ALL_WAREHOUSES_SCOPE;
  }, [
    canSwitchMultipleWarehouses,
    userAssignedWarehouseId,
    selectedWarehouseScope,
    accessibleWarehouses,
  ]);

  const activeWriteWarehouseId = useMemo(
    () => resolveWriteWarehouseId(activeWarehouseScope, currentUser),
    [activeWarehouseScope, currentUser]
  );

  const handleSelectWarehouseScope = useCallback(
    (nextScope: string) => {
      if (!canSwitchMultipleWarehouses) return;
      if (nextScope === ALL_WAREHOUSES_SCOPE) {
        setSelectedWarehouseScope(ALL_WAREHOUSES_SCOPE);
        saveWarehouseScopePreference(ALL_WAREHOUSES_SCOPE);
        return;
      }
      const clean = normalizeWarehouseId(nextScope);
      if (
        warehouseAccess.allowedIds !== null &&
        !warehouseAccess.allowedIds.includes(clean)
      ) {
        return;
      }
      setSelectedWarehouseScope(clean);
      saveWarehouseScopePreference(clean);
    },
    [canSwitchMultipleWarehouses, warehouseAccess.allowedIds]
  );

  const refreshWarehousesAndTransfers = useCallback(async () => {
    const [whRes, trfRes] = await Promise.all([
      fetchWarehousesFromSupabase(),
      fetchStockTransfersFromSupabase(),
    ]);
    setWarehouses(whRes.warehouses);
    setStockTransfers(trfRes.transfers);
    // Re-hydrate staff warehouse assignments once cloud map is loaded
    setStaffList((prev) => {
      let changed = false;
      const next = prev.map((u) => {
        const resolvedWh = resolveUserWarehouseWithFallback(u);
        if (resolvedWh !== normalizeWarehouseId(u.warehouseId)) {
          changed = true;
          return { ...u, warehouseId: resolvedWh };
        }
        return u;
      });
      return changed ? next : prev;
    });
  }, []);

  useEffect(() => {
    if (!isLoggedIn) return;
    void refreshWarehousesAndTransfers();
    const unsubscribeRealtime = subscribeWarehousesRealtime((nextWarehouses) => {
      setWarehouses(nextWarehouses);
    });
    let lastVisRefresh = Date.now();
    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastVisRefresh > 60_000) {
        lastVisRefresh = Date.now();
        void refreshWarehousesAndTransfers();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      unsubscribeRealtime();
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [isLoggedIn, refreshWarehousesAndTransfers]);

  // Full-system warehouse-scoped collections (existing data without warehouseId defaults to WH-MAIN)
  const allowedWarehouseIds = warehouseAccess.allowedIds;
  const warehouseOrders = useMemo(
    () => filterByWarehouseScope(orders, activeWarehouseScope, allowedWarehouseIds),
    [orders, activeWarehouseScope, allowedWarehouseIds]
  );
  const warehouseCustomers = useMemo(
    () => filterByWarehouseScope(customers, activeWarehouseScope, allowedWarehouseIds),
    [customers, activeWarehouseScope, allowedWarehouseIds]
  );
  const warehouseEnrichedCustomers = useMemo(
    () => filterByWarehouseScope(enrichedCustomers, activeWarehouseScope, allowedWarehouseIds),
    [enrichedCustomers, activeWarehouseScope, allowedWarehouseIds]
  );
  const warehouseRoutes = useMemo(
    () => filterByWarehouseScope(routes, activeWarehouseScope, allowedWarehouseIds),
    [routes, activeWarehouseScope, allowedWarehouseIds]
  );
  const warehouseCheckIns = useMemo(
    () => filterByWarehouseScope(checkIns, activeWarehouseScope, allowedWarehouseIds),
    [checkIns, activeWarehouseScope, allowedWarehouseIds]
  );
  const warehouseExpenses = useMemo(
    () => filterByWarehouseScope(expenses, activeWarehouseScope, allowedWarehouseIds),
    [expenses, activeWarehouseScope, allowedWarehouseIds]
  );
  const warehouseDeposits = useMemo(
    () => filterByWarehouseScope(deposits, activeWarehouseScope, allowedWarehouseIds),
    [deposits, activeWarehouseScope, allowedWarehouseIds]
  );
  const warehouseHiredVehicles = useMemo(
    () => filterByWarehouseScope(hiredVehicles, activeWarehouseScope, allowedWarehouseIds),
    [hiredVehicles, activeWarehouseScope, allowedWarehouseIds]
  );
  const warehouseFleetVehicles = useMemo(
    () => filterByWarehouseScope(fleetVehicles, activeWarehouseScope, allowedWarehouseIds),
    [fleetVehicles, activeWarehouseScope, allowedWarehouseIds]
  );
  const warehouseMaintenanceRecords = useMemo(
    () => filterByWarehouseScope(maintenanceRecords, activeWarehouseScope, allowedWarehouseIds),
    [maintenanceRecords, activeWarehouseScope, allowedWarehouseIds]
  );
  const warehouseStaffList = useMemo(() => {
    if (activeWarehouseScope === ALL_WAREHOUSES_SCOPE) {
      if (allowedWarehouseIds === null) return staffList;
      const allowedSet = new Set(allowedWarehouseIds.map((id) => normalizeWarehouseId(id)));
      return staffList.filter((u) => allowedSet.has(resolveUserWarehouseWithFallback(u)));
    }
    return staffList.filter(
      (u) => resolveUserWarehouseWithFallback(u) === activeWarehouseScope
    );
  }, [staffList, activeWarehouseScope, allowedWarehouseIds]);

  const pendingIncomingTransfersCount = useMemo(() => {
    return stockTransfers.filter((t) => {
      if (t.status !== 'in_transit') return false;
      const toWh = normalizeWarehouseId(t.toWarehouseId);
      if (activeWarehouseScope === ALL_WAREHOUSES_SCOPE) {
        if (canSwitchWarehouses) return true;
        if (allowedWarehouseIds) {
          return allowedWarehouseIds.map((id) => normalizeWarehouseId(id)).includes(toWh);
        }
      }
      return (
        toWh ===
        normalizeWarehouseId(
          activeWarehouseScope === ALL_WAREHOUSES_SCOPE
            ? userAssignedWarehouseId
            : activeWarehouseScope
        )
      );
    }).length;
  }, [
    stockTransfers,
    activeWarehouseScope,
    canSwitchWarehouses,
    allowedWarehouseIds,
    userAssignedWarehouseId,
  ]);

  // Division & team-scoped orders exposed to Sales views (OrderList, DashboardView, ExportReportView, Navbar)
  // Supports dual-role users (e.g. supervisor_motorcycle + secondary sales_preorder):
  // - Motocycle division orders are scoped to 'team', while Pre-Order orders are scoped to 'own'
  // - supervisor_preorder sees all Pre-Order orders of Pre-Order team members (including dual-role users), never MC- orders
  const ordersForCurrentView = useMemo(() => {
    const salesScope = getDataScope(currentUser, 'sales', roleList);
    if (salesScope === 'all') return warehouseOrders;
    return warehouseOrders.filter((o) =>
      isOrderInUserSalesScope(currentUser, o, staffList, roleList)
    );
  }, [warehouseOrders, currentUser, staffList, roleList]);

  const handleSelectNotification = useCallback(
    (item: AppNotificationItem) => {
      realtimeNotifications.markAsRead(item.id);
      if (item.targetTab === 'orders') {
        handleSelectTab('orders');
        if (item.referenceId) {
          const refKey = item.referenceId.trim().toUpperCase();
          const matched = orders.find(
            (o) =>
              o.id === item.referenceId ||
              String(o.orderNumber || '').trim().toUpperCase() === refKey
          );
          if (matched) {
            setSelectedOrderForDetail(matched);
          }
        }
        return;
      }
      if (item.targetTab === 'online_delivery') {
        if (canAccessTab(currentUser, 'online_delivery', roleList)) {
          handleSelectTab('online_delivery');
        } else if (canAccessTab(currentUser, 'driver_jobs', roleList)) {
          handleSelectTab('driver_jobs');
        }
        return;
      }
      if (item.targetTab === 'checkin') {
        handleSelectTab('checkin');
        return;
      }
      if (item.targetTab === 'sales_billing') {
        if (canAccessTab(currentUser, 'sales_billing', roleList)) {
          handleSelectTab('sales_billing');
        } else {
          handleSelectTab('orders');
        }
        return;
      }
      if (item.targetTab === 'hired_transfer_slips') {
        if (canAccessTab(currentUser, 'hired_transfer_slips', roleList)) {
          handleSelectTab('hired_transfer_slips');
        }
        return;
      }
      if (item.targetTab === 'chat_lounge') {
        if (canAccessTab(currentUser, 'chat_lounge', roleList)) {
          handleSelectTab('chat_lounge');
        }
      }
    },
    [realtimeNotifications, handleSelectTab, orders, currentUser, roleList]
  );

  // Navigate to target tab when user clicks a background/lock-screen Web Push notification
  useEffect(() => {
    if (!isLoggedIn || !currentUser) return;

    const navigateToPushTarget = (targetTab?: string, referenceId?: string) => {
      if (!targetTab) return;
      if (targetTab === 'orders') {
        handleSelectTab('orders');
        if (referenceId) {
          const refKey = referenceId.trim().toUpperCase();
          const matched = orders.find(
            (o) =>
              o.id === referenceId ||
              String(o.orderNumber || '').trim().toUpperCase() === refKey
          );
          if (matched) setSelectedOrderForDetail(matched);
        }
        return;
      }
      if (targetTab === 'online_delivery') {
        if (canAccessTab(currentUser, 'online_delivery', roleList)) {
          handleSelectTab('online_delivery');
        } else if (canAccessTab(currentUser, 'driver_jobs', roleList)) {
          handleSelectTab('driver_jobs');
        }
        return;
      }
      if (
        (targetTab === 'checkin' ||
          targetTab === 'sales_billing' ||
          targetTab === 'hired_transfer_slips' ||
          targetTab === 'chat_lounge') &&
        canAccessTab(currentUser, targetTab, roleList)
      ) {
        handleSelectTab(targetTab);
      }
    };

    // Check URL params if app was cold-launched from a Web Push notification click
    try {
      const url = new URL(window.location.href);
      const notifTab = url.searchParams.get('notifTab') || '';
      const notifRef = url.searchParams.get('notifRef') || '';
      if (notifTab) {
        navigateToPushTarget(notifTab, notifRef);
        url.searchParams.delete('notifTab');
        url.searchParams.delete('notifRef');
        window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
      }
    } catch {
      // ignore URL parsing errors
    }

    const handleSwMessage = (event: MessageEvent) => {
      if (event.data?.type === 'IORA_PUSH_NAVIGATE') {
        navigateToPushTarget(
          typeof event.data.targetTab === 'string' ? event.data.targetTab : '',
          typeof event.data.referenceId === 'string' ? event.data.referenceId : ''
        );
      }
    };

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', handleSwMessage);
      return () => {
        navigator.serviceWorker.removeEventListener('message', handleSwMessage);
      };
    }
  }, [isLoggedIn, currentUser, roleList, orders, handleSelectTab]);

  // Skip initial mount re-serialization; flush pending debounced writes before page unload
  const hasMountedRef = useRef(false);
  useEffect(() => {
    hasMountedRef.current = true;
    const handleBeforeUnload = () => flushAllPendingStorageWrites();
    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('pagehide', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('pagehide', handleBeforeUnload);
      flushAllPendingStorageWrites();
    };
  }, []);

  // Debounced / idle-scheduled LocalStorage persistence for large data collections
  useEffect(() => {
    if (!hasMountedRef.current) return;
    scheduleStorageSave('iora_orders', orders);
  }, [orders]);

  useEffect(() => {
    setActiveStaffRegistry(staffList);
    if (!hasMountedRef.current) return;
    scheduleStorageSave('iora_staff_list', staffList);
  }, [staffList]);

  useEffect(() => {
    if (!hasMountedRef.current) return;
    scheduleStorageSave('iora_products', products);
  }, [products]);

  useEffect(() => {
    if (!hasMountedRef.current) return;
    scheduleStorageSave('iora_customers', customers);
  }, [customers]);

  useEffect(() => {
    if (!hasMountedRef.current) return;
    scheduleStorageSave('iora_checkins', checkIns);
  }, [checkIns]);

  useEffect(() => {
    if (!hasMountedRef.current) return;
    scheduleStorageSave('iora_expenses', expenses);
  }, [expenses]);

  useEffect(() => {
    if (!hasMountedRef.current) return;
    scheduleStorageSave('iora_deposits', deposits);
  }, [deposits]);

  useEffect(() => {
    if (!hasMountedRef.current) return;
    scheduleStorageSave('iora_partner_deposit_deductions', partnerDepositDeductions);
  }, [partnerDepositDeductions]);

  useEffect(() => {
    if (!hasMountedRef.current) return;
    scheduleStorageSave('iora_partner_deposit_withdrawals', partnerDepositWithdrawals);
  }, [partnerDepositWithdrawals]);

  useEffect(() => {
    if (!hasMountedRef.current) return;
    scheduleStorageSave('iora_partner_company_loans', partnerCompanyLoans);
  }, [partnerCompanyLoans]);

  useEffect(() => {
    if (!hasMountedRef.current) return;
    scheduleStorageSave('iora_partner_loan_repayments', partnerLoanRepayments);
  }, [partnerLoanRepayments]);

  useEffect(() => {
    if (!hasMountedRef.current) return;
    scheduleStorageSave('iora_hired_vehicles', hiredVehicles);
  }, [hiredVehicles]);

  useEffect(() => {
    if (!hasMountedRef.current) return;
    scheduleStorageSave('iora_vehicle_maintenance', maintenanceRecords);
  }, [maintenanceRecords]);

  useEffect(() => {
    if (!hasMountedRef.current) return;
    scheduleStorageSave('iora_fleet_vehicles', fleetVehicles);
  }, [fleetVehicles]);

  useEffect(() => {
    if (!hasMountedRef.current) return;
    scheduleStorageSave('iora_routes', routes);
  }, [routes]);

  useEffect(() => {
    if (!hasMountedRef.current) return;
    scheduleStorageSave('iora_call_plan_daily_schedule', dailySchedules);
  }, [dailySchedules]);

  useEffect(() => {
    if (!hasMountedRef.current) return;
    scheduleStorageSave('iora_route_schedule_history', routeScheduleHistory);
  }, [routeScheduleHistory]);

  // Immediate quota-resilient persistence for tiny critical auth/config keys
  useEffect(() => {
    if (!hasMountedRef.current) return;
    if (isLoggedIn && currentUser) {
      savePersistedAuthUser(currentUser);
    } else if (!isLoggedIn && !pendingLoginUserRef.current) {
      removeCriticalStorageItem('iora_current_user');
    }
  }, [currentUser, isLoggedIn]);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.appLoggedIn = isLoggedIn ? 'true' : 'false';
    }
    if (!hasMountedRef.current) return;
    if (!isLoggedIn && pendingLoginSessionRef.current) return;
    setCriticalStorageItem(LOGGED_IN_STORAGE_KEY, isLoggedIn ? 'true' : 'false');
  }, [isLoggedIn]);

  useEffect(() => {
    if (!hasMountedRef.current) return;
    safeSave('iora_sheets_config', sheetsConfig);
  }, [sheetsConfig]);

  // Keep central Audit Logger bound to the active Audit Log Google Sheet and signed-in user
  useEffect(() => {
    configureAuditLogger({
      spreadsheetId: resolveDomainSpreadsheetId(sheetsConfig, 'auditLog'),
      actor: isLoggedIn ? currentUser : null,
    });
  }, [sheetsConfig, currentUser, isLoggedIn]);

  const syncedConfigSpreadsheetRef = useRef<string>('');

  const syncSharedConfigFromCloud = useCallback(async (config: SheetsConfig) => {
    try {
      const cloud = await fetchSharedSystemConfig(config?.spreadsheetId || '', config?.gasUrl);
      if (
        cloud &&
        (cloud.gasUrl ||
          cloud.onlineSpreadsheetId !== undefined ||
          cloud.salesSpreadsheetId !== undefined ||
          cloud.logisticsSpreadsheetId !== undefined ||
          cloud.onlineOpsSpreadsheetId !== undefined ||
          cloud.auditLogSpreadsheetId !== undefined ||
          cloud.onlinePhotoFolderId ||
          cloud.paymentProofPhotoFolderId !== undefined ||
          cloud.storePhotoFolderId ||
          cloud.checkInPhotoFolderId ||
          cloud.publicTrackingBaseUrl !== undefined ||
          cloud.requireDriverDailyMileage !== undefined)
      ) {
        setSheetsConfig((prev) => {
          const nextGasUrl = cloud.gasUrl || prev.gasUrl || DEFAULT_GAS_URL;
          const nextOnlineSheetId =
            cloud.onlineSpreadsheetId !== undefined && cloud.onlineSpreadsheetId !== ''
              ? cloud.onlineSpreadsheetId
              : prev.onlineSpreadsheetId || DEFAULT_SHEETS_CONFIG.onlineSpreadsheetId || '';
          const nextSalesSheetId =
            cloud.salesSpreadsheetId !== undefined
              ? cloud.salesSpreadsheetId
              : prev.salesSpreadsheetId || '';
          const nextLogisticsSheetId =
            cloud.logisticsSpreadsheetId !== undefined
              ? cloud.logisticsSpreadsheetId
              : prev.logisticsSpreadsheetId || '';
          const nextOnlineOpsSheetId =
            cloud.onlineOpsSpreadsheetId !== undefined
              ? cloud.onlineOpsSpreadsheetId
              : prev.onlineOpsSpreadsheetId || '';
          const nextAuditLogSheetId =
            cloud.auditLogSpreadsheetId !== undefined
              ? cloud.auditLogSpreadsheetId
              : prev.auditLogSpreadsheetId || '';
          const nextOnlinePhotoFolder =
            cloud.onlinePhotoFolderId !== undefined && cloud.onlinePhotoFolderId !== ''
              ? cloud.onlinePhotoFolderId
              : prev.onlinePhotoFolderId || DEFAULT_SHEETS_CONFIG.onlinePhotoFolderId || '';
          const nextPaymentProofFolder =
            cloud.paymentProofPhotoFolderId !== undefined
              ? cloud.paymentProofPhotoFolderId
              : prev.paymentProofPhotoFolderId || '';
          const nextStoreFolder =
            cloud.storePhotoFolderId !== undefined && cloud.storePhotoFolderId !== ''
              ? cloud.storePhotoFolderId
              : prev.storePhotoFolderId || '';
          const nextCheckInFolder =
            cloud.checkInPhotoFolderId !== undefined && cloud.checkInPhotoFolderId !== ''
              ? cloud.checkInPhotoFolderId
              : prev.checkInPhotoFolderId || '';
          const nextPublicTrackingBaseUrl =
            cloud.publicTrackingBaseUrl !== undefined
              ? cloud.publicTrackingBaseUrl
              : prev.publicTrackingBaseUrl || '';
          const nextRequireDriverDailyMileage =
            cloud.requireDriverDailyMileage !== undefined
              ? cloud.requireDriverDailyMileage
              : prev.requireDriverDailyMileage ?? true;

          if (
            nextGasUrl === (prev.gasUrl || '') &&
            nextOnlineSheetId === (prev.onlineSpreadsheetId || '') &&
            nextSalesSheetId === (prev.salesSpreadsheetId || '') &&
            nextLogisticsSheetId === (prev.logisticsSpreadsheetId || '') &&
            nextOnlineOpsSheetId === (prev.onlineOpsSpreadsheetId || '') &&
            nextAuditLogSheetId === (prev.auditLogSpreadsheetId || '') &&
            nextOnlinePhotoFolder === (prev.onlinePhotoFolderId || '') &&
            nextPaymentProofFolder === (prev.paymentProofPhotoFolderId || '') &&
            nextStoreFolder === (prev.storePhotoFolderId || '') &&
            nextCheckInFolder === (prev.checkInPhotoFolderId || '') &&
            nextPublicTrackingBaseUrl === (prev.publicTrackingBaseUrl || '') &&
            nextRequireDriverDailyMileage === (prev.requireDriverDailyMileage ?? true)
          ) {
            return prev;
          }

          const merged: SheetsConfig = {
            ...prev,
            gasUrl: nextGasUrl,
            onlineSpreadsheetId: nextOnlineSheetId,
            salesSpreadsheetId: nextSalesSheetId,
            logisticsSpreadsheetId: nextLogisticsSheetId,
            onlineOpsSpreadsheetId: nextOnlineOpsSheetId,
            auditLogSpreadsheetId: nextAuditLogSheetId,
            onlinePhotoFolderId: nextOnlinePhotoFolder,
            paymentProofPhotoFolderId: nextPaymentProofFolder,
            storePhotoFolderId: nextStoreFolder,
            checkInPhotoFolderId: nextCheckInFolder,
            publicTrackingBaseUrl: nextPublicTrackingBaseUrl,
            requireDriverDailyMileage: nextRequireDriverDailyMileage,
          };
          return merged;
        });
      } else {
        // Cloud SystemConfig does not exist yet: if THIS device already has a custom v4/v5 GAS URL
        // or Drive folder / domain sheet IDs configured locally, automatically publish them to Google Sheets
        // so all other devices receive them without manual setup.
        const hasCustomGasUrl = Boolean(config.gasUrl && config.gasUrl.trim() !== DEFAULT_GAS_URL);
        const hasCustomFolders = Boolean(
          (config.storePhotoFolderId && config.storePhotoFolderId.trim()) ||
            (config.checkInPhotoFolderId && config.checkInPhotoFolderId.trim()) ||
            (config.onlineSpreadsheetId && config.onlineSpreadsheetId.trim()) ||
            (config.salesSpreadsheetId && config.salesSpreadsheetId.trim()) ||
            (config.logisticsSpreadsheetId && config.logisticsSpreadsheetId.trim()) ||
            (config.onlineOpsSpreadsheetId && config.onlineOpsSpreadsheetId.trim()) ||
            (config.auditLogSpreadsheetId && config.auditLogSpreadsheetId.trim()) ||
            (config.onlinePhotoFolderId && config.onlinePhotoFolderId.trim()) ||
            (config.paymentProofPhotoFolderId && config.paymentProofPhotoFolderId.trim()) ||
            (config.publicTrackingBaseUrl && config.publicTrackingBaseUrl.trim())
        );
        if (hasCustomGasUrl || hasCustomFolders) {
          await saveSharedSystemConfig(
            config.spreadsheetId,
            {
              gasUrl: config.gasUrl,
              onlineSpreadsheetId: config.onlineSpreadsheetId,
              salesSpreadsheetId: config.salesSpreadsheetId,
              logisticsSpreadsheetId: config.logisticsSpreadsheetId,
              onlineOpsSpreadsheetId: config.onlineOpsSpreadsheetId,
              auditLogSpreadsheetId: config.auditLogSpreadsheetId,
              onlinePhotoFolderId: config.onlinePhotoFolderId,
              paymentProofPhotoFolderId: config.paymentProofPhotoFolderId,
              storePhotoFolderId: config.storePhotoFolderId,
              checkInPhotoFolderId: config.checkInPhotoFolderId,
              publicTrackingBaseUrl: config.publicTrackingBaseUrl,
            },
            config.gasUrl
          );
        }
      }
    } catch (err) {
      console.warn('[SystemConfig Sync] Notice:', err);
    }
  }, []);

  // Auto-sync shared GAS URL & Drive folders with Supabase / Cloud on startup
  useEffect(() => {
    if (publicTrackingState.active && !isLoggedIn) return;
    const syncKey = sheetsConfig?.spreadsheetId || '__supabase_system_config__';
    if (syncedConfigSpreadsheetRef.current === syncKey) return;
    syncedConfigSpreadsheetRef.current = syncKey;
    syncSharedConfigFromCloud(sheetsConfig);
  }, [sheetsConfig, syncSharedConfigFromCloud, publicTrackingState.active, isLoggedIn]);

  // Listen for self-healed config updates dispatched by googleDrive service
  useEffect(() => {
    const handleSyncedEvent = (event: Event) => {
      const detail = (event as CustomEvent)?.detail;
      if (!detail || typeof detail !== 'object') return;
      setSheetsConfig((prev) => {
        const nextGasUrl = detail.gasUrl || prev.gasUrl;
        const nextStoreFolder =
          detail.storePhotoFolderId !== undefined
            ? detail.storePhotoFolderId
            : prev.storePhotoFolderId;
        const nextCheckInFolder =
          detail.checkInPhotoFolderId !== undefined
            ? detail.checkInPhotoFolderId
            : prev.checkInPhotoFolderId;
        if (
          nextGasUrl === prev.gasUrl &&
          nextStoreFolder === prev.storePhotoFolderId &&
          nextCheckInFolder === prev.checkInPhotoFolderId
        ) {
          return prev;
        }
        return {
          ...prev,
          gasUrl: nextGasUrl,
          storePhotoFolderId: nextStoreFolder,
          checkInPhotoFolderId: nextCheckInFolder,
        };
      });
    };
    window.addEventListener('iora_sheets_config_synced', handleSyncedEvent);
    return () => window.removeEventListener('iora_sheets_config_synced', handleSyncedEvent);
  }, []);

  const handleUpdateSheetsConfig = useCallback((updated: SheetsConfig) => {
    setSheetsConfig((prev) => {
      const diff = computeAuditDiff(prev as any, updated as any, [
        'spreadsheetId',
        'salesSpreadsheetId',
        'logisticsSpreadsheetId',
        'onlineOpsSpreadsheetId',
        'auditLogSpreadsheetId',
        'gasUrl',
        'autoSync',
        'requireDriverDailyMileage',
      ]);
      logAuditEvent({
        module: 'system',
        action: 'SETTING',
        entityType: 'sheets_config',
        entityId: updated.spreadsheetId || 'system_config',
        entityLabel: 'ตั้งค่า Google Sheets & ฐานข้อมูล',
        summary: 'อัปเดตการตั้งค่าเชื่อมต่อฐานข้อมูลและเงื่อนไขระบบ',
        changes: diff,
        source: 'SettingsModal',
      });
      return updated;
    });
    saveSharedSystemConfig(
      updated?.spreadsheetId || '',
      {
        gasUrl: updated.gasUrl,
        onlineSpreadsheetId: updated.onlineSpreadsheetId,
        salesSpreadsheetId: updated.salesSpreadsheetId ?? '',
        logisticsSpreadsheetId: updated.logisticsSpreadsheetId ?? '',
        onlineOpsSpreadsheetId: updated.onlineOpsSpreadsheetId ?? '',
        auditLogSpreadsheetId: updated.auditLogSpreadsheetId ?? '',
        onlinePhotoFolderId: updated.onlinePhotoFolderId,
        paymentProofPhotoFolderId: updated.paymentProofPhotoFolderId ?? '',
        storePhotoFolderId: updated.storePhotoFolderId,
        checkInPhotoFolderId: updated.checkInPhotoFolderId,
        publicTrackingBaseUrl: updated.publicTrackingBaseUrl ?? '',
        requireDriverDailyMileage: updated.requireDriverDailyMileage ?? true,
      },
      updated.gasUrl
    )
      .then((ok) => {
        if (ok) {
          showToast(
            'success',
            'ซิงค์การตั้งค่าไปทุกเครื่องแล้ว',
            'บันทึกการตั้งค่าระบบ ลิงก์ Apps Script และโฟลเดอร์ Google Drive ลงฐานข้อมูลเรียบร้อย เครื่องอื่นจะได้รับค่าล่าสุดอัตโนมัติ'
          );
        }
      })
      .catch((err) => console.warn('[handleUpdateSheetsConfig] Cloud sync error:', err));
  }, [showToast]);

  // Live refs so sync callbacks stay stable across user/data updates without triggering duplicate syncs
  const currentUserRef = useRef<StaffUser | null>(currentUser);
  const roleListRef = useRef<RoleDefinition[]>(roleList);
  const staffListRef = useRef<StaffUser[]>(staffList);
  const productsRef = useRef<Product[]>(products);
  const inFlightLoadRef = useRef<Promise<{ success: boolean; message: string }> | null>(null);
  const lastLoginSyncTsRef = useRef<number>(0);
  currentUserRef.current = currentUser;
  roleListRef.current = roleList;
  staffListRef.current = staffList;
  productsRef.current = products;

  // Lightweight pre-warm on Login screen: ONLY non-sensitive readiness flags & server clock (zero PII / business data)
  useEffect(() => {
    if (isLoggedIn || publicTrackingState.active) {
      return;
    }
    void Promise.allSettled([
      isSupabaseCorePrimaryActive(),
      isSupabaseSalesPrimaryActive(),
      isSupabaseLogisticsPrimaryActive(),
      isSupabaseOnlineOpsPrimaryActive(),
      fetchAuthoritativeServerTime(1500).then((serverTime) => {
        if (serverTime) {
          serverClockOffsetRef.current = serverTime.clockOffsetMs;
          serverClockSyncedAtRef.current = Date.now();
        }
      }),
    ]);
  }, [isLoggedIn, publicTrackingState.active]);

  // Master function: Load all data from database (Supabase primary / Google Sheets fallback)
  const loadAllDataFromDatabase = useCallback(async (options?: {
    isLogin?: boolean;
    userOverride?: StaffUser | null;
    rolesOverride?: RoleDefinition[];
    force?: boolean;
    onProgress?: (message: string, progressPercent?: number) => void;
  }): Promise<{ success: boolean; message: string }> => {
    if (!sheetsConfig?.spreadsheetId) {
      options?.onProgress?.('พร้อมใช้งาน (โหมดออฟไลน์)', 100);
      return { success: true, message: 'Offline mode active' };
    }

    if (options?.isLogin) {
      lastLoginSyncTsRef.current = Date.now();
    }

    // Deduplicate concurrent sync calls unless explicitly forced
    if (!options?.force && inFlightLoadRef.current) {
      options?.onProgress?.('กำลังซิงก์ข้อมูลล่าสุด...', 60);
      const existingResult = await inFlightLoadRef.current;
      options?.onProgress?.('ข้อมูลทั้งหมดพร้อมใช้งานเรียบร้อยแล้ว!', 100);
      return existingResult;
    }

    const runSync = async (): Promise<{ success: boolean; message: string }> => {
      setIsLoadingData(true);
      options?.onProgress?.('กำลังเชื่อมต่อฐานข้อมูล...', 20);

      try {
        options?.onProgress?.('กำลังดึงข้อมูลตามสิทธิ์การใช้งานจากฐานข้อมูล...', 40);

        const coreId = resolveDomainSpreadsheetId(sheetsConfig, 'core');
        const salesId = resolveDomainSpreadsheetId(sheetsConfig, 'sales');
        const logisticsId = resolveDomainSpreadsheetId(sheetsConfig, 'logistics');
        const onlineOpsId = resolveDomainSpreadsheetId(sheetsConfig, 'onlineOps');

        const effectiveUser =
          options?.userOverride || pendingLoginUserRef.current || currentUserRef.current;
        const effectiveRoles =
          options?.rolesOverride && options.rolesOverride.length > 0
            ? options.rolesOverride
            : roleListRef.current;
        const hasKnownRole =
          !effectiveUser || effectiveRoles.some((r) => r.id === effectiveUser.role);

        const canAccessSalesTables =
          !effectiveUser ||
          !hasKnownRole ||
          hasAnyPermission(
            effectiveUser,
            [
              'dashboard:view',
              'orders:view',
              'logistics:view',
              'customers:view',
              'checkin:view',
              'expenses:view',
              'hired_vehicles:view',
            ],
            effectiveRoles
          );
        const canAccessLogisticsTables =
          !effectiveUser ||
          !hasKnownRole ||
          hasAnyPermission(
            effectiveUser,
            [
              'logistics_dashboard:view',
              'logistics:view',
              'fleet_vehicles:view',
              'deposits:view',
              'hired_vehicles:view',
              'hired_transfer_slips:view',
              'maintenance:view',
              'driver_jobs:view',
            ],
            effectiveRoles
          );
        const canAccessCallPlanSchedules =
          canAccessLogisticsTables ||
          hasPermission(effectiveUser, 'customers:view', effectiveRoles);

        // 2. Domain-aware parallel bulk fetch (fetches distinct domains concurrently, strictly scoped to user permissions)
        let sheetOrders: Order[] | null = null;
        let sheetUsers: StaffUser[] | null = null;
        let sheetRoles: RoleDefinition[] | null = null;
        let sheetProducts: Product[] | null = null;
        let sheetCustomers: Customer[] | null = null;
        let sheetRoutes: Route[] | null = null;
        let sheetCheckIns: StoreCheckIn[] | null = null;
        let sheetExpenses: Expense[] | null = null;
        let sheetDeposits: DepositRecord[] | null = null;
        let sheetHiredVehicles: HiredVehicleTripRecord[] | null = null;
        let sheetMaintenance: VehicleMaintenanceRecord[] | null = null;
        let sheetFleetVehicles: FleetVehicle[] | null = null;
        let sheetDailySchedules: Record<string, DailyRouteSchedule> | null = null;
        let sheetRouteHistory: RouteScheduleHistoryEntry[] | null = null;
        let sheetPartnerDepositDeductions: PartnerDepositDeduction[] | null = null;
        let sheetPartnerDepositWithdrawals: PartnerDepositWithdrawal[] | null = null;
        let sheetPartnerCompanyLoans: PartnerCompanyLoan[] | null = null;
        let sheetPartnerLoanRepayments: PartnerLoanRepayment[] | null = null;
        let sheetPartnerLoanTablesMissing = false;
        let sheetOnlinePlanRows: any[] | null = null;

        let useSupabaseOnlineOps = false;
        let useSupabaseSalesBoot = false;
        let usedCustomerDeltaBoot = false;
        let existingCustomerIdsBoot: Set<string> | null = null;
        let skipLazyLogisticsFallback = false;
        const isCurrentlySalesMotocycle = effectiveUser?.role === 'sales_motorcycle';

        try {
          const [useSupabaseCore, useSupabaseSales, useSupabaseLogistics, onlineOpsActive] =
            await Promise.all([
              isSupabaseCorePrimaryActive(),
              isSupabaseSalesPrimaryActive(),
              isSupabaseLogisticsPrimaryActive(),
              isSupabaseOnlineOpsPrimaryActive(),
            ]);
          useSupabaseOnlineOps = onlineOpsActive;
          useSupabaseSalesBoot = useSupabaseSales;
          setSalesRealtimeReady(useSupabaseSales && canAccessSalesTables);
          setLogisticsRealtimeReady(
            useSupabaseLogistics && (canAccessLogisticsTables || canAccessCallPlanSchedules)
          );
          const shouldFetchCoreBulkFromSheets =
            !useSupabaseCore ||
            (!useSupabaseSales && canAccessSalesTables && salesId === coreId) ||
            (!useSupabaseLogistics &&
              (canAccessLogisticsTables || canAccessCallPlanSchedules) &&
              logisticsId === coreId);
          const shouldFetchSalesBulk = !useSupabaseSales && canAccessSalesTables && salesId !== coreId;
          const shouldFetchLogisticsBulk =
            !useSupabaseLogistics &&
            (canAccessLogisticsTables || canAccessCallPlanSchedules) &&
            logisticsId !== coreId &&
            logisticsId !== salesId;
          const shouldFetchOnlinePlanInStep2 =
            canAccessSalesTables && (Boolean(onlineOpsId) || useSupabaseOnlineOps);
          const deferredLazyLogistics = useSupabaseLogistics;
          const salesSyncStartIso = new Date().toISOString();
          // Always fetch authoritative window for orders/checkins/expenses/deposits so hard-deleted rows
          // are immediately pruned on every open/mobile resume; keep delta sync for full customer directory
          // paired with a lightweight PK-only snapshot to prune deleted customers.
          const salesAuthoritativeOpts =
            salesHistoryMode === 'all_history'
              ? { includeAllHistory: true }
              : { daysBack: DEFAULT_SALES_HISTORY_DAYS };
          const canRunCustomerDeltaSync =
            useSupabaseSales &&
            Boolean(lastSalesSyncIsoRef.current) &&
            customersSnapshotRef.current.length > 0;

          const [
            coreBulkRes,
            salesBulkRes,
            logisticsBulkRes,
            sbUsersRes,
            sbRolesRes,
            sbProductsRes,
            sbRoutesRes,
            sbOrdersRes,
            sbCustomersRes,
            sbCustomerIdsRes,
            sbCheckInsRes,
            sbExpensesRes,
            sbDepositsRes,
            sbHiredRes,
            sbMaintenanceRes,
            sbFleetRes,
            sbPartnerDepositsRes,
            sbDailySchedulesRes,
            sbRouteHistoryRes,
            onlinePlanStep2Res,
          ] = await Promise.allSettled([
            shouldFetchCoreBulkFromSheets
              ? fetchAllDataBulk(coreId, sheetsConfig.sheetName)
              : Promise.resolve(null),
            shouldFetchSalesBulk
              ? fetchAllDataBulk(salesId, sheetsConfig.sheetName)
              : Promise.resolve(null),
            shouldFetchLogisticsBulk
              ? fetchAllDataBulk(logisticsId)
              : Promise.resolve(null),
            useSupabaseCore ? fetchUsersFromSupabase() : Promise.resolve(null),
            useSupabaseCore ? fetchRolesFromSupabase() : Promise.resolve(null),
            useSupabaseCore ? fetchProductsFromSupabase() : Promise.resolve(null),
            useSupabaseCore ? fetchRoutesFromSupabase() : Promise.resolve(null),
            useSupabaseSales && canAccessSalesTables && !isCurrentlySalesMotocycle
              ? fetchOrdersFromSupabase(salesAuthoritativeOpts)
              : Promise.resolve(null),
            useSupabaseSales && canAccessSalesTables
              ? fetchCustomersFromSupabase(
                  canRunCustomerDeltaSync
                    ? { updatedAfterIso: lastSalesSyncIsoRef.current || undefined }
                    : undefined
                )
              : Promise.resolve(null),
            useSupabaseSales && canAccessSalesTables && canRunCustomerDeltaSync
              ? fetchExistingCustomerIdsFromSupabase()
              : Promise.resolve(null),
            useSupabaseSales && canAccessSalesTables
              ? fetchCheckInsFromSupabase(salesAuthoritativeOpts)
              : Promise.resolve(null),
            useSupabaseSales && canAccessSalesTables
              ? fetchExpensesFromSupabase(salesAuthoritativeOpts)
              : Promise.resolve(null),
            useSupabaseSales && (canAccessSalesTables || canAccessLogisticsTables)
              ? fetchDepositsFromSupabase(salesAuthoritativeOpts)
              : Promise.resolve(null),
            // Heavy back-office logistics tables are Lazy-Loaded on tab visit when Supabase is primary
            useSupabaseLogistics && !deferredLazyLogistics && canAccessLogisticsTables
              ? fetchHiredVehicleTripsFromSupabase()
              : Promise.resolve(null),
            useSupabaseLogistics && !deferredLazyLogistics && canAccessLogisticsTables
              ? fetchMaintenanceFromSupabase()
              : Promise.resolve(null),
            useSupabaseLogistics && !deferredLazyLogistics && canAccessLogisticsTables
              ? fetchFleetVehiclesFromSupabase()
              : Promise.resolve(null),
            useSupabaseLogistics && !deferredLazyLogistics && canAccessLogisticsTables
              ? fetchPartnerDepositDataFromSupabase()
              : Promise.resolve(null),
            useSupabaseLogistics && canAccessCallPlanSchedules
              ? fetchDailyRouteSchedulesFromSupabase()
              : Promise.resolve(null),
            useSupabaseLogistics && !deferredLazyLogistics && canAccessCallPlanSchedules
              ? fetchRouteScheduleHistoryFromSupabase()
              : Promise.resolve(null),
            shouldFetchOnlinePlanInStep2
              ? fetchPiggybackSalesDeliveryPlanFromSheet(onlineOpsId, {
                  bypassCache: true,
                  includeAllHistory: salesHistoryMode === 'all_history',
                  daysBack: salesHistoryMode === 'all_history' ? undefined : DEFAULT_SALES_HISTORY_DAYS,
                })
              : Promise.resolve(null),
          ]);

          if (useSupabaseSales && canAccessSalesTables) {
            if (canRunCustomerDeltaSync) {
              usedCustomerDeltaBoot = true;
              if (sbCustomerIdsRes.status === 'fulfilled' && sbCustomerIdsRes.value instanceof Set) {
                existingCustomerIdsBoot = sbCustomerIdsRes.value;
              }
            }
            const salesSucceeded =
              (sbOrdersRes.status === 'fulfilled' && Array.isArray(sbOrdersRes.value)) ||
              (sbCustomersRes.status === 'fulfilled' && Array.isArray(sbCustomersRes.value));
            if (salesSucceeded) {
              lastSalesSyncIsoRef.current = salesSyncStartIso;
              writeSalesDeltaWatermark(salesSyncStartIso);
            }
          }
          if (deferredLazyLogistics) {
            skipLazyLogisticsFallback = true;
          }

          if (onlinePlanStep2Res.status === 'fulfilled' && Array.isArray(onlinePlanStep2Res.value)) {
            sheetOnlinePlanRows = onlinePlanStep2Res.value;
          }

          const coreBulk = coreBulkRes.status === 'fulfilled' ? coreBulkRes.value : null;
          const salesBulk =
            salesId === coreId
              ? coreBulk
              : salesBulkRes.status === 'fulfilled'
                ? salesBulkRes.value
                : null;
          const logisticsBulk =
            logisticsId === coreId
              ? coreBulk
              : logisticsId === salesId
                ? salesBulk
                : logisticsBulkRes.status === 'fulfilled'
                  ? logisticsBulkRes.value
                  : null;

          // Core Master tables (Supabase primary when migrated; Google Sheets fallback otherwise)
          if (useSupabaseCore) {
            if (sbUsersRes.status === 'fulfilled' && Array.isArray(sbUsersRes.value)) {
              sheetUsers = sbUsersRes.value;
            }
            if (sbRolesRes.status === 'fulfilled' && Array.isArray(sbRolesRes.value)) {
              sheetRoles = sbRolesRes.value;
            }
            if (sbProductsRes.status === 'fulfilled' && Array.isArray(sbProductsRes.value)) {
              sheetProducts = sbProductsRes.value;
            }
            if (sbRoutesRes.status === 'fulfilled' && Array.isArray(sbRoutesRes.value)) {
              sheetRoutes = sbRoutesRes.value;
            }
          } else if (coreBulk) {
            if (coreBulk.hasUsers) sheetUsers = coreBulk.users;
            if (Array.isArray(coreBulk.roles)) sheetRoles = coreBulk.roles;
            if (coreBulk.hasProducts) sheetProducts = coreBulk.products;
            if (coreBulk.hasRoutes) sheetRoutes = coreBulk.routes;
          }

          // Sales DB tables (Supabase primary when migrated; Google Sheets fallback otherwise)
          if (useSupabaseSales) {
            if (sbOrdersRes.status === 'fulfilled' && Array.isArray(sbOrdersRes.value)) {
              sheetOrders = sbOrdersRes.value;
            }
            if (sbCustomersRes.status === 'fulfilled' && Array.isArray(sbCustomersRes.value)) {
              sheetCustomers = sbCustomersRes.value;
            }
            if (sbCheckInsRes.status === 'fulfilled' && Array.isArray(sbCheckInsRes.value)) {
              sheetCheckIns = sbCheckInsRes.value;
            }
            if (sbExpensesRes.status === 'fulfilled' && Array.isArray(sbExpensesRes.value)) {
              sheetExpenses = sbExpensesRes.value;
            }
            if (sbDepositsRes.status === 'fulfilled' && Array.isArray(sbDepositsRes.value)) {
              sheetDeposits = sbDepositsRes.value;
            }
          } else if (canAccessSalesTables) {
            if (salesBulk?.hasOrders) sheetOrders = salesBulk.orders;
            else if (coreBulk?.hasOrders) sheetOrders = coreBulk.orders;

            if (salesBulk?.hasCustomers) sheetCustomers = salesBulk.customers;
            else if (coreBulk?.hasCustomers) sheetCustomers = coreBulk.customers;

            if (Array.isArray(salesBulk?.checkIns)) sheetCheckIns = salesBulk.checkIns;
            else if (Array.isArray(coreBulk?.checkIns)) sheetCheckIns = coreBulk.checkIns;

            if (Array.isArray(salesBulk?.expenses)) sheetExpenses = salesBulk.expenses;
            else if (Array.isArray(coreBulk?.expenses)) sheetExpenses = coreBulk.expenses;

            if (Array.isArray(salesBulk?.deposits)) sheetDeposits = salesBulk.deposits;
            else if (Array.isArray(coreBulk?.deposits)) sheetDeposits = coreBulk.deposits;
          }

          // Logistics DB tables (Supabase primary when migrated; Google Sheets fallback otherwise)
          if (useSupabaseLogistics) {
            if (sbHiredRes.status === 'fulfilled' && Array.isArray(sbHiredRes.value)) {
              sheetHiredVehicles = sbHiredRes.value;
            }
            if (sbMaintenanceRes.status === 'fulfilled' && Array.isArray(sbMaintenanceRes.value)) {
              sheetMaintenance = sbMaintenanceRes.value;
            }
            if (sbFleetRes.status === 'fulfilled' && Array.isArray(sbFleetRes.value)) {
              sheetFleetVehicles = sbFleetRes.value;
            }
            if (sbPartnerDepositsRes.status === 'fulfilled' && sbPartnerDepositsRes.value) {
              sheetPartnerDepositDeductions = sbPartnerDepositsRes.value.deductions;
              sheetPartnerDepositWithdrawals = sbPartnerDepositsRes.value.withdrawals;
              sheetPartnerLoanTablesMissing = Boolean(sbPartnerDepositsRes.value.loanTablesMissing);
              if (!sbPartnerDepositsRes.value.loanTablesMissing) {
                sheetPartnerCompanyLoans = sbPartnerDepositsRes.value.loans || [];
                sheetPartnerLoanRepayments = sbPartnerDepositsRes.value.loanRepayments || [];
              }
            }
            if (
              sbDailySchedulesRes.status === 'fulfilled' &&
              sbDailySchedulesRes.value &&
              typeof sbDailySchedulesRes.value === 'object'
            ) {
              sheetDailySchedules = sbDailySchedulesRes.value;
            }
            if (sbRouteHistoryRes.status === 'fulfilled' && Array.isArray(sbRouteHistoryRes.value)) {
              sheetRouteHistory = sbRouteHistoryRes.value;
            }
          } else {
            if (canAccessLogisticsTables) {
              if (Array.isArray(logisticsBulk?.hiredVehicles)) sheetHiredVehicles = logisticsBulk.hiredVehicles;
              else if (Array.isArray(coreBulk?.hiredVehicles)) sheetHiredVehicles = coreBulk.hiredVehicles;

              if (Array.isArray(logisticsBulk?.maintenanceRecords)) sheetMaintenance = logisticsBulk.maintenanceRecords;
              else if (Array.isArray(coreBulk?.maintenanceRecords)) sheetMaintenance = coreBulk.maintenanceRecords;

              if (Array.isArray(logisticsBulk?.fleetVehicles)) sheetFleetVehicles = logisticsBulk.fleetVehicles;
              else if (Array.isArray(coreBulk?.fleetVehicles)) sheetFleetVehicles = coreBulk.fleetVehicles;

              if (Array.isArray(logisticsBulk?.partnerDepositDeductions)) {
                sheetPartnerDepositDeductions = logisticsBulk.partnerDepositDeductions;
              } else if (Array.isArray(coreBulk?.partnerDepositDeductions)) {
                sheetPartnerDepositDeductions = coreBulk.partnerDepositDeductions;
              }

              if (Array.isArray(logisticsBulk?.partnerDepositWithdrawals)) {
                sheetPartnerDepositWithdrawals = logisticsBulk.partnerDepositWithdrawals;
              } else if (Array.isArray(coreBulk?.partnerDepositWithdrawals)) {
                sheetPartnerDepositWithdrawals = coreBulk.partnerDepositWithdrawals;
              }
            }

            if (canAccessCallPlanSchedules) {
              if (logisticsBulk?.dailySchedules && typeof logisticsBulk.dailySchedules === 'object') {
                sheetDailySchedules = logisticsBulk.dailySchedules;
              } else if (coreBulk?.dailySchedules && typeof coreBulk.dailySchedules === 'object') {
                sheetDailySchedules = coreBulk.dailySchedules;
              }

              if (Array.isArray(logisticsBulk?.routeScheduleHistory)) {
                sheetRouteHistory = logisticsBulk.routeScheduleHistory;
              } else if (Array.isArray(coreBulk?.routeScheduleHistory)) {
                sheetRouteHistory = coreBulk.routeScheduleHistory;
              }
            }
          }
        } catch (bulkErr: any) {
          console.warn('Bulk fetch not supported or failed, falling back to parallel fetch:', bulkErr?.message || bulkErr);
        }

        options?.onProgress?.('กำลังตรวจสอบและอัปเดตข้อมูล...', 70);

        // 3. Fallback: fetch any remaining tables missing from Step 2 in parallel
        const needsOrders = canAccessSalesTables && !isCurrentlySalesMotocycle && !sheetOrders;
        const needsOnlinePlanForSales =
          canAccessSalesTables &&
          !sheetOnlinePlanRows &&
          (Boolean(onlineOpsId) || useSupabaseOnlineOps);
        const needsUsers = !sheetUsers;
        const needsRoles = !sheetRoles;
        const needsProducts = !sheetProducts;
        const needsCustomers = canAccessSalesTables && !sheetCustomers;
        const needsRoutes = !sheetRoutes;
        const needsCheckIns = canAccessSalesTables && !sheetCheckIns;
        const needsExpenses = canAccessSalesTables && !sheetExpenses;
        const needsDeposits = (canAccessSalesTables || canAccessLogisticsTables) && !sheetDeposits;
        const needsHiredVehicles =
          !skipLazyLogisticsFallback && canAccessLogisticsTables && !sheetHiredVehicles;
        const needsMaintenance =
          !skipLazyLogisticsFallback && canAccessLogisticsTables && !sheetMaintenance;
        const needsFleetVehicles =
          !skipLazyLogisticsFallback && canAccessLogisticsTables && !sheetFleetVehicles;
        const needsDailySchedules = canAccessCallPlanSchedules && !sheetDailySchedules;
        const needsRouteHistory =
          !skipLazyLogisticsFallback && canAccessCallPlanSchedules && !sheetRouteHistory;
        const needsPartnerDeposits =
          !skipLazyLogisticsFallback &&
          canAccessLogisticsTables &&
          (!sheetPartnerDepositDeductions || !sheetPartnerDepositWithdrawals);

        const [
          ordersRes,
          onlinePlanRes,
          usersRes,
          rolesRes,
          productsRes,
          customersRes,
          routesRes,
          checkInsRes,
          expensesRes,
          depositsRes,
          hiredRes,
          mntRes,
          fleetRes,
          dailySchedulesRes,
          routeHistoryRes,
          partnerDepositsRes,
        ] = await Promise.allSettled([
          needsOrders ? fetchOrdersFromSheet(sheetsConfig) : Promise.resolve(sheetOrders),
          needsOnlinePlanForSales
            ? fetchPiggybackSalesDeliveryPlanFromSheet(onlineOpsId, {
                bypassCache: true,
                includeAllHistory: salesHistoryMode === 'all_history',
                daysBack: salesHistoryMode === 'all_history' ? undefined : DEFAULT_SALES_HISTORY_DAYS,
              })
            : Promise.resolve(sheetOnlinePlanRows),
          needsUsers ? fetchUsersFromSheets(coreId) : Promise.resolve(sheetUsers),
          needsRoles ? fetchRolesFromSheets(coreId) : Promise.resolve(sheetRoles),
          needsProducts ? fetchProductsFromSheet(coreId) : Promise.resolve(sheetProducts),
          needsCustomers ? fetchCustomersFromSheet(salesId) : Promise.resolve(sheetCustomers),
          needsRoutes ? fetchRoutesFromSheet(coreId) : Promise.resolve(sheetRoutes),
          needsCheckIns ? fetchCheckInsFromSheet(salesId) : Promise.resolve(sheetCheckIns),
          needsExpenses ? fetchExpensesFromSheet(salesId) : Promise.resolve(sheetExpenses),
          needsDeposits ? fetchDepositsFromSheet(salesId) : Promise.resolve(sheetDeposits),
          needsHiredVehicles ? fetchHiredVehicleTripsFromSheet(logisticsId) : Promise.resolve(sheetHiredVehicles),
          needsMaintenance ? fetchMaintenanceFromSheet(logisticsId) : Promise.resolve(sheetMaintenance),
          needsFleetVehicles ? fetchFleetVehiclesFromSheet(logisticsId) : Promise.resolve(sheetFleetVehicles),
          needsDailySchedules ? fetchDailyRouteSchedulesFromSheet(logisticsId) : Promise.resolve(sheetDailySchedules),
          needsRouteHistory ? fetchRouteScheduleHistoryFromSheet(logisticsId) : Promise.resolve(sheetRouteHistory),
          needsPartnerDeposits
            ? fetchPartnerDepositDataFromSheet(logisticsId)
            : skipLazyLogisticsFallback
              ? Promise.resolve(null)
              : Promise.resolve({
                  vehicles: [],
                  deductions: sheetPartnerDepositDeductions || [],
                  withdrawals: sheetPartnerDepositWithdrawals || [],
                  loans: sheetPartnerCompanyLoans,
                  loanRepayments: sheetPartnerLoanRepayments,
                  loanTablesMissing: sheetPartnerLoanTablesMissing,
                }),
        ]);

        options?.onProgress?.('กำลังประมวลผลข้อมูลและเตรียมระบบ...', 88);

        if (rolesRes.status === 'fulfilled' && Array.isArray(rolesRes.value) && rolesRes.value.length > 0) {
          const mergedRoles = mergeRolesWithDefaults(rolesRes.value);
          roleListRef.current = mergedRoles;
          setActiveRolesRegistry(mergedRoles);
          setRoleList(mergedRoles);
        }

        const resolvedUsersList =
          usersRes.status === 'fulfilled' && Array.isArray(usersRes.value) && usersRes.value.length > 0
            ? usersRes.value
            : staffListRef.current;
        const resolvedProductsList =
          productsRes.status === 'fulfilled' && Array.isArray(productsRes.value)
            ? productsRes.value
            : productsRef.current;

        if (usersRes.status === 'fulfilled' && Array.isArray(usersRes.value) && usersRes.value.length > 0) {
          setStaffList(usersRes.value);
          const activeEmail = effectiveUser?.email?.toLowerCase();
          const matched = activeEmail
            ? usersRes.value.find((u: StaffUser) => u?.email?.toLowerCase() === activeEmail)
            : undefined;
          if (
            matched &&
            effectiveUser &&
            (matched.role !== effectiveUser.role ||
              matched.name !== effectiveUser.name ||
              (matched.avatar || '') !== (effectiveUser.avatar || '') ||
              (matched.position || '') !== (effectiveUser.position || '') ||
              (matched.phone || '') !== (effectiveUser.phone || '') ||
              (matched.teamGroup || '') !== (effectiveUser.teamGroup || '') ||
              JSON.stringify(matched.permissionOverrides || null) !==
                JSON.stringify(effectiveUser.permissionOverrides || null))
          ) {
            setCurrentUser((prev) => ({
              ...prev,
              id: matched.id || prev.id,
              role: matched.role,
              name: matched.name,
              avatar: matched.avatar || '',
              position: matched.position || '',
              phone: matched.phone || '',
              teamGroup: matched.teamGroup,
              permissionOverrides: matched.permissionOverrides,
            }));
          }
        }

        const matchedStaffForRole = effectiveUser?.email
          ? resolvedUsersList.find(
              (u: StaffUser) => u?.email?.toLowerCase() === effectiveUser.email.toLowerCase()
            )
          : undefined;
        const effectiveRole = matchedStaffForRole?.role || effectiveUser?.role;
        const rawSalesOrders =
          ordersRes.status === 'fulfilled' && Array.isArray(ordersRes.value) ? ordersRes.value : null;
        const onlineMcOrders =
          onlinePlanRes.status === 'fulfilled' && Array.isArray(onlinePlanRes.value)
            ? buildSalesOrdersFromOnlineDeliveryPlanRows(
                onlinePlanRes.value,
                resolvedProductsList,
                resolvedUsersList
              )
            : null;
        const pendingOfflineJobs = readPendingOfflineJobs();
        const pendingCustomerJobs = pendingOfflineJobs
          .filter((j): j is Extract<PendingSyncJob, { kind: 'customer' }> => j.kind === 'customer')
          .map((j) => j.payload);
        const pendingCheckInJobs = pendingOfflineJobs
          .filter((j): j is Extract<PendingSyncJob, { kind: 'checkin' }> => j.kind === 'checkin')
          .map((j) => j.payload);

        const mergedInitialOrders = mergeOrdersWithOnlineMotocycle(
          rawSalesOrders,
          onlineMcOrders,
          effectiveRole
        );
        if (mergedInitialOrders !== null) {
          // Guard against partial network failure: if sales_orders failed (null) while online plan succeeded,
          // preserve non-online legacy orders from prev; otherwise replace authoritatively so deleted orders vanish.
          if (useSupabaseSalesBoot && !isCurrentlySalesMotocycle && rawSalesOrders === null && onlineMcOrders !== null) {
            setOrders((prev) => {
              const legacyOnly = prev.filter((o) => !isStoredInOnlinePlanOrder(o));
              return mergeOrdersWithOnlineMotocycle(legacyOnly, onlineMcOrders, effectiveRole) || prev;
            });
          } else {
            setOrders(mergedInitialOrders);
          }
        }

        if (productsRes.status === 'fulfilled' && Array.isArray(productsRes.value)) {
          setProducts(productsRes.value);
        }
        if (customersRes.status === 'fulfilled' && Array.isArray(customersRes.value)) {
          const incomingCusts = customersRes.value;
          if (usedCustomerDeltaBoot) {
            setCustomers((prev) => {
              const prunedPrev = existingCustomerIdsBoot
                ? prev.filter((c) => {
                    const id = String(c.id || '').trim();
                    return !id || existingCustomerIdsBoot!.has(id);
                  })
                : prev;
              const merged = mergeRecordsByKey(
                prunedPrev,
                [...incomingCusts, ...pendingCustomerJobs],
                (c) => String(c.id || c.name || '').trim()
              );
              return sanitizeCustomerData(merged);
            });
          } else {
            const combined =
              pendingCustomerJobs.length > 0
                ? mergeRecordsByKey(
                    incomingCusts,
                    pendingCustomerJobs,
                    (c) => String(c.id || c.name || '').trim()
                  )
                : incomingCusts;
            setCustomers(sanitizeCustomerData(combined));
          }
        }
        if (routesRes.status === 'fulfilled' && Array.isArray(routesRes.value)) {
          setRoutes(routesRes.value);
        }
        if (checkInsRes.status === 'fulfilled' && Array.isArray(checkInsRes.value)) {
          const incomingCi = checkInsRes.value;
          if (pendingCheckInJobs.length > 0) {
            setCheckIns(
              mergeRecordsByKey(
                incomingCi,
                pendingCheckInJobs,
                (c) => String(c.id || '').trim(),
                (a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
              )
            );
          } else {
            setCheckIns(incomingCi);
          }
        }
        if (expensesRes.status === 'fulfilled' && Array.isArray(expensesRes.value)) {
          setExpenses(expensesRes.value);
        }
        if (depositsRes.status === 'fulfilled' && Array.isArray(depositsRes.value)) {
          setDeposits(depositsRes.value);
        }
        if (hiredRes.status === 'fulfilled' && Array.isArray(hiredRes.value)) {
          setHiredVehicles(hiredRes.value);
        }
        if (mntRes.status === 'fulfilled' && Array.isArray(mntRes.value)) {
          setMaintenanceRecords(mntRes.value);
        }
        if (fleetRes.status === 'fulfilled' && Array.isArray(fleetRes.value)) {
          setFleetVehicles(fleetRes.value);
        }
        if (dailySchedulesRes.status === 'fulfilled' && dailySchedulesRes.value && typeof dailySchedulesRes.value === 'object') {
          setDailySchedules(dailySchedulesRes.value);
        }
        if (routeHistoryRes.status === 'fulfilled' && Array.isArray(routeHistoryRes.value)) {
          setRouteScheduleHistory(routeHistoryRes.value);
        }
        if (partnerDepositsRes.status === 'fulfilled' && partnerDepositsRes.value) {
          if (Array.isArray(partnerDepositsRes.value.deductions)) {
            setPartnerDepositDeductions(partnerDepositsRes.value.deductions);
          }
          if (Array.isArray(partnerDepositsRes.value.withdrawals)) {
            setPartnerDepositWithdrawals(partnerDepositsRes.value.withdrawals);
          }
          setPartnerLoanTablesMissing(Boolean(partnerDepositsRes.value.loanTablesMissing));
          if (!partnerDepositsRes.value.loanTablesMissing) {
            if (Array.isArray(partnerDepositsRes.value.loans)) {
              setPartnerCompanyLoans(partnerDepositsRes.value.loans);
            }
            if (Array.isArray(partnerDepositsRes.value.loanRepayments)) {
              setPartnerLoanRepayments(partnerDepositsRes.value.loanRepayments);
            }
          }
        }

        options?.onProgress?.('ข้อมูลทั้งหมดพร้อมใช้งานเรียบร้อยแล้ว!', 100);
        return { success: true, message: 'Sync completed' };
      } catch (err: any) {
        if (err.message === 'GAS_HTML_LOGIN_REQUIRED' || err.message === 'HTML_RESPONSE') {
          console.warn('[Auto-sync] GAS returned HTML login page. Set "Who has access" to "Anyone" in Apps Script.');
        } else if (err.message === 'UNAUTHENTICATED') {
          console.warn('Session expired. Logging out.');
          localStorage.removeItem('app_user_login');
          setCurrentUser(null);
        } else {
          console.warn('[Auto-sync notice]', err?.message || err);
        }
        options?.onProgress?.('ใช้ข้อมูลที่บันทึกล่าสุดในเครื่อง', 100);
        return { success: false, message: err?.message || 'Sync failed' };
      } finally {
        setIsLoadingData(false);
      }
    };

    const promise = runSync().finally(() => {
      if (inFlightLoadRef.current === promise) {
        inFlightLoadRef.current = null;
      }
    });
    inFlightLoadRef.current = promise;
    return promise;
  }, [sheetsConfig, salesHistoryMode]);

  // Lazy-load heavy back-office logistics tables strictly on first visit to their tabs
  const loadLazyLogisticsDomains = useCallback(
    async (domains: LazyLogisticsDomain[], force = false) => {
      if (!isLoggedIn || publicTrackingState.active || domains.length === 0) return;
      const toLoad = domains.filter((d) => {
        if (!force && loadedLazyDomainsRef.current.has(d)) return false;
        if (inFlightLazyDomainsRef.current.has(d)) return false;
        return true;
      });
      if (toLoad.length === 0) return;

      const useSupabaseLogistics = await isSupabaseLogisticsPrimaryActive();
      if (!useSupabaseLogistics) return;

      toLoad.forEach((d) => inFlightLazyDomainsRef.current.add(d));
      setLoadingLazyDomain(toLoad[0]);
      try {
        await Promise.allSettled(
          toLoad.map(async (domain) => {
            try {
              if (domain === 'fleet') {
                const list = await fetchFleetVehiclesFromSupabase();
                if (Array.isArray(list)) setFleetVehicles(list);
              } else if (domain === 'maintenance') {
                const list = await fetchMaintenanceFromSupabase();
                if (Array.isArray(list)) setMaintenanceRecords(list);
              } else if (domain === 'hiredTrips') {
                const list = await fetchHiredVehicleTripsFromSupabase();
                if (Array.isArray(list)) setHiredVehicles(list);
              } else if (domain === 'partnerDeposits') {
                const pd = await fetchPartnerDepositDataFromSupabase();
                if (pd) {
                  if (Array.isArray(pd.deductions)) setPartnerDepositDeductions(pd.deductions);
                  if (Array.isArray(pd.withdrawals)) setPartnerDepositWithdrawals(pd.withdrawals);
                  setPartnerLoanTablesMissing(Boolean(pd.loanTablesMissing));
                  if (!pd.loanTablesMissing) {
                    setPartnerCompanyLoans(pd.loans || []);
                    setPartnerLoanRepayments(pd.loanRepayments || []);
                  }
                }
              } else if (domain === 'routeHistory') {
                const list = await fetchRouteScheduleHistoryFromSupabase();
                if (Array.isArray(list)) setRouteScheduleHistory(list);
              }
              loadedLazyDomainsRef.current.add(domain);
            } catch (err) {
              console.warn(`[LazyLoad:${domain}] fetch failed:`, err);
            }
          })
        );
      } finally {
        toLoad.forEach((d) => inFlightLazyDomainsRef.current.delete(d));
        setLoadingLazyDomain(null);
      }
    },
    [isLoggedIn, publicTrackingState.active]
  );

  useEffect(() => {
    if (!isLoggedIn || publicTrackingState.active) return;
    const needed = getTabRequiredLazyDomains(activeTab);
    if (needed.length > 0) {
      void loadLazyLogisticsDomains(needed, false);
    }
  }, [isLoggedIn, publicTrackingState.active, activeTab, loadLazyLogisticsDomains]);

  // On-demand 1-click Full Sales History loader (when user needs reports older than 14 days)
  const handleLoadFullSalesHistory = useCallback(async () => {
    if (isLoadingFullSalesHistory) return;
    setIsLoadingFullSalesHistory(true);
    try {
      const onlineOpsId = resolveDomainSpreadsheetId(sheetsConfig, 'onlineOps');
      const [useSbSales, useSbOnlineOps] = await Promise.all([
        isSupabaseSalesPrimaryActive(),
        isSupabaseOnlineOpsPrimaryActive(),
      ]);
      if (!useSbSales && !useSbOnlineOps) {
        setSalesHistoryMode('all_history');
        return;
      }

      const [ordersAll, checkInsAll, expensesAll, depositsAll, piggybackAll] =
        await Promise.allSettled([
          useSbSales ? fetchOrdersFromSupabase({ includeAllHistory: true }) : Promise.resolve(null),
          useSbSales ? fetchCheckInsFromSupabase({ includeAllHistory: true }) : Promise.resolve(null),
          useSbSales ? fetchExpensesFromSupabase({ includeAllHistory: true }) : Promise.resolve(null),
          useSbSales ? fetchDepositsFromSupabase({ includeAllHistory: true }) : Promise.resolve(null),
          useSbOnlineOps || onlineOpsId
            ? fetchPiggybackSalesDeliveryPlanFromSheet(onlineOpsId, {
                includeAllHistory: true,
                bypassCache: true,
              })
            : Promise.resolve(null),
        ]);

      const rawOrders =
        ordersAll.status === 'fulfilled' && Array.isArray(ordersAll.value) ? ordersAll.value : null;
      const onlineMcOrders =
        piggybackAll.status === 'fulfilled' && Array.isArray(piggybackAll.value)
          ? buildSalesOrdersFromOnlineDeliveryPlanRows(piggybackAll.value, products, staffList)
          : null;
      const mergedOrders = mergeOrdersWithOnlineMotocycle(
        rawOrders,
        onlineMcOrders,
        currentUser?.role
      );

      if (mergedOrders !== null) setOrders(mergedOrders);
      if (checkInsAll.status === 'fulfilled' && Array.isArray(checkInsAll.value)) {
        setCheckIns(checkInsAll.value);
      }
      if (expensesAll.status === 'fulfilled' && Array.isArray(expensesAll.value)) {
        setExpenses(expensesAll.value);
      }
      if (depositsAll.status === 'fulfilled' && Array.isArray(depositsAll.value)) {
        setDeposits(depositsAll.value);
      }
      setSalesHistoryMode('all_history');
      showToast(
        'success',
        'โหลดประวัติย้อนหลังครบแล้ว',
        `แสดงข้อมูลทั้งหมด (ออเดอร์ ${mergedOrders?.length ?? ordersSnapshotRef.current.length} รายการ)`
      );
    } catch (err: any) {
      showToast('error', 'โหลดประวัติไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      setIsLoadingFullSalesHistory(false);
    }
  }, [
    isLoadingFullSalesHistory,
    sheetsConfig,
    products,
    staffList,
    currentUser?.role,
    mergeOrdersWithOnlineMotocycle,
    showToast,
  ]);

  // Fast post-login bootstrap: resolves any unknown custom role, starts scoped full sync immediately,
  // and enters the workspace within <= 550ms while any slower tables finish seamlessly in the background.
  const preparePostLoginWorkspace = useCallback(async (options?: {
    isLogin?: boolean;
    onProgress?: (message: string, progressPercent?: number) => void;
  }): Promise<{ success: boolean; message: string }> => {
    const signedInUser = pendingLoginUserRef.current || currentUserRef.current;
    let effectiveRoles = roleListRef.current;

    // Only wait for roles if the user has a custom role not yet cached locally
    if (signedInUser && !effectiveRoles.some((r) => r.id === signedInUser.role)) {
      try {
        const useSupabaseCore = await isSupabaseCorePrimaryActive();
        if (useSupabaseCore) {
          const freshRoles = await fetchRolesFromSupabase();
          if (Array.isArray(freshRoles) && freshRoles.length > 0) {
            const merged = mergeRolesWithDefaults(freshRoles);
            roleListRef.current = merged;
            setActiveRolesRegistry(merged);
            setRoleList(merged);
            effectiveRoles = merged;
          }
        }
      } catch {
        // Fallback to full sync below
      }
    }

    lastLoginSyncTsRef.current = Date.now();
    options?.onProgress?.('กำลังเตรียมหน้าจอและข้อมูลล่าสุด...', 55);

    const syncPromise = loadAllDataFromDatabase({
      isLogin: true,
      userOverride: signedInUser,
      rolesOverride: effectiveRoles,
      onProgress: options?.onProgress,
    });

    const fastEntryTimeout = new Promise<{ success: boolean; message: string }>((resolve) => {
      window.setTimeout(() => {
        resolve({ success: true, message: 'Entering workspace while sync completes in background' });
      }, 550);
    });

    const result = await Promise.race([syncPromise, fastEntryTimeout]);
    options?.onProgress?.('พร้อมเข้าสู่ระบบแล้ว', 100);
    return result;
  }, [loadAllDataFromDatabase]);

  const [salesRealtimeReady, setSalesRealtimeReady] = useState(false);
  const [logisticsRealtimeReady, setLogisticsRealtimeReady] = useState(false);

  // Authenticated mount sync: never pre-fetches business tables before login, and skips redundant sync right after login
  useEffect(() => {
    if (!isLoggedIn || publicTrackingState.active) {
      return;
    }
    if (Date.now() - lastLoginSyncTsRef.current < 10_000) {
      return;
    }
    if (sheetsConfig?.spreadsheetId) {
      loadAllDataFromDatabase();
    }
  }, [sheetsConfig?.spreadsheetId, loadAllDataFromDatabase, publicTrackingState.active, isLoggedIn]);

  // Mobile foreground / reconnect reconciliation: when returning from screen-lock or background tab,
  // re-sync authoritative records so any orders deleted from another device while offline/asleep are pruned.
  useEffect(() => {
    if (!isLoggedIn || publicTrackingState.active || !sheetsConfig?.spreadsheetId) {
      return;
    }
    let hiddenSince = 0;
    let lastResumeSyncAt = Date.now();

    const triggerResumeSync = (force: boolean) => {
      if (inFlightLoadRef.current) return;
      const now = Date.now();
      if (!force && now - lastResumeSyncAt < 30_000) return;
      lastResumeSyncAt = now;
      void loadAllDataFromDatabase();
    };

    const handleVisibilityResume = () => {
      if (document.visibilityState === 'hidden') {
        hiddenSince = Date.now();
        return;
      }
      if (document.visibilityState === 'visible') {
        const hiddenDurationMs = hiddenSince > 0 ? Date.now() - hiddenSince : 0;
        hiddenSince = 0;
        if (hiddenDurationMs >= 15_000) {
          triggerResumeSync(false);
        }
      }
    };

    const handleReconnectResume = () => {
      triggerResumeSync(true);
    };

    document.addEventListener('visibilitychange', handleVisibilityResume);
    window.addEventListener('online', handleReconnectResume);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityResume);
      window.removeEventListener('online', handleReconnectResume);
    };
  }, [isLoggedIn, publicTrackingState.active, sheetsConfig?.spreadsheetId, loadAllDataFromDatabase]);

  // Cross-device Supabase Realtime subscription for all 5 Total_DB_Sales tables
  useEffect(() => {
    if (!isLoggedIn || publicTrackingState.active || !salesRealtimeReady) {
      return;
    }

    const unsubscribe = subscribeSalesRealtime({
      onOrderEvent: (type, incomingOrder, deletedOrderNumber) => {
        if (type === 'DELETE' && deletedOrderNumber) {
          const target = deletedOrderNumber.toUpperCase();
          setOrders((prev) =>
            prev.filter((o) => String(o.orderNumber || '').trim().toUpperCase() !== target)
          );
          return;
        }
        if (!incomingOrder) return;
        const target = String(incomingOrder.orderNumber || '').trim().toUpperCase();
        setOrders((prev) => {
          const idx = prev.findIndex(
            (o) => String(o.orderNumber || '').trim().toUpperCase() === target
          );
          if (idx >= 0) {
            const existing = prev[idx];
            const merged: Order = {
              ...existing,
              ...incomingOrder,
              deliveryPlanDate: incomingOrder.deliveryPlanDate || existing.deliveryPlanDate,
              isAssignedToTruck:
                incomingOrder.isAssignedToTruck || existing.isAssignedToTruck,
              deliveryDriverName: incomingOrder.deliveryDriverName || existing.deliveryDriverName,
              deliveryVehicle: incomingOrder.deliveryVehicle || existing.deliveryVehicle,
            };
            const next = [...prev];
            next[idx] = merged;
            return next;
          }
          return [incomingOrder, ...prev];
        });
      },
      onCustomerEvent: (type, incomingCustomer, deletedId) => {
        if (type === 'DELETE' && deletedId) {
          setCustomers((prev) => prev.filter((c) => String(c.id || '') !== deletedId));
          return;
        }
        if (!incomingCustomer) return;
        setCustomers((prev) => {
          const idx = prev.findIndex((c) => String(c.id || '') === String(incomingCustomer.id || ''));
          if (idx >= 0) {
            const next = [...prev];
            next[idx] = incomingCustomer;
            return next;
          }
          return [...prev, incomingCustomer].sort((a, b) =>
            String(a.name || '').localeCompare(String(b.name || ''), 'th')
          );
        });
      },
      onCheckInEvent: (type, incomingCheckIn, deletedId) => {
        if (type === 'DELETE' && deletedId) {
          setCheckIns((prev) => prev.filter((c) => String(c.id || '') !== deletedId));
          return;
        }
        if (!incomingCheckIn) return;
        setCheckIns((prev) => {
          const idx = prev.findIndex((c) => String(c.id || '') === String(incomingCheckIn.id || ''));
          if (idx >= 0) {
            const next = [...prev];
            next[idx] = incomingCheckIn;
            return next;
          }
          return [incomingCheckIn, ...prev];
        });
      },
      onExpenseEvent: (type, incomingExpense, deletedId) => {
        if (type === 'DELETE' && deletedId) {
          setExpenses((prev) => prev.filter((e) => String(e.id || '') !== deletedId));
          return;
        }
        if (!incomingExpense) return;
        setExpenses((prev) => {
          const idx = prev.findIndex((e) => String(e.id || '') === String(incomingExpense.id || ''));
          if (idx >= 0) {
            const next = [...prev];
            next[idx] = incomingExpense;
            return next;
          }
          return [incomingExpense, ...prev];
        });
      },
      onDepositEvent: (type, incomingDeposit, deletedId) => {
        if (type === 'DELETE' && deletedId) {
          setDeposits((prev) => prev.filter((d) => String(d.id || '') !== deletedId));
          return;
        }
        if (!incomingDeposit) return;
        setDeposits((prev) => {
          const idx = prev.findIndex((d) => String(d.id || '') === String(incomingDeposit.id || ''));
          if (idx >= 0) {
            const next = [...prev];
            next[idx] = incomingDeposit;
            return next;
          }
          return [incomingDeposit, ...prev];
        });
      },
    });

    return () => {
      unsubscribe();
    };
  }, [isLoggedIn, publicTrackingState.active, salesRealtimeReady]);

  // Cross-device Supabase Realtime subscription for all Total_DB_Logistics tables
  useEffect(() => {
    if (!isLoggedIn || publicTrackingState.active || !logisticsRealtimeReady) {
      return;
    }

    const unsubscribe = subscribeLogisticsRealtime({
      onFleetVehicleEvent: (type, incomingVehicle, deletedId) => {
        if (type === 'DELETE' && deletedId) {
          setFleetVehicles((prev) => prev.filter((v) => String(v.id || '') !== deletedId));
          return;
        }
        if (!incomingVehicle) return;
        setFleetVehicles((prev) => {
          const idx = prev.findIndex((v) => String(v.id || '') === String(incomingVehicle.id || ''));
          if (idx >= 0) {
            const next = [...prev];
            next[idx] = incomingVehicle;
            return next;
          }
          return [...prev, incomingVehicle];
        });
      },
      onMaintenanceEvent: (type, incomingRecord, deletedId) => {
        if (type === 'DELETE' && deletedId) {
          setMaintenanceRecords((prev) => prev.filter((m) => String(m.id || '') !== deletedId));
          return;
        }
        if (!incomingRecord) return;
        setMaintenanceRecords((prev) => {
          const idx = prev.findIndex((m) => String(m.id || '') === String(incomingRecord.id || ''));
          if (idx >= 0) {
            const next = [...prev];
            next[idx] = incomingRecord;
            return next;
          }
          return [incomingRecord, ...prev];
        });
      },
      onHiredTripEvent: (type, incomingTrip, deletedId) => {
        if (type === 'DELETE' && deletedId) {
          setHiredVehicles((prev) => prev.filter((t) => String(t.id || '') !== deletedId));
          return;
        }
        if (!incomingTrip) return;
        setHiredVehicles((prev) => {
          const idx = prev.findIndex((t) => String(t.id || '') === String(incomingTrip.id || ''));
          if (idx >= 0) {
            const next = [...prev];
            next[idx] = incomingTrip;
            return next;
          }
          return [incomingTrip, ...prev];
        });
      },
      onPartnerDeductionEvent: (type, incomingDeduction, deletedId) => {
        if (type === 'DELETE' && deletedId) {
          setPartnerDepositDeductions((prev) =>
            prev.filter((d) => String(d.deductionId || '') !== deletedId)
          );
          return;
        }
        if (!incomingDeduction) return;
        setPartnerDepositDeductions((prev) => {
          const idx = prev.findIndex(
            (d) => String(d.deductionId || '') === String(incomingDeduction.deductionId || '')
          );
          if (idx >= 0) {
            const next = [...prev];
            next[idx] = incomingDeduction;
            return next;
          }
          return [incomingDeduction, ...prev];
        });
      },
      onPartnerWithdrawalEvent: (type, incomingWithdrawal, deletedId) => {
        if (type === 'DELETE' && deletedId) {
          setPartnerDepositWithdrawals((prev) =>
            prev.filter((w) => String(w.withdrawalId || '') !== deletedId)
          );
          return;
        }
        if (!incomingWithdrawal) return;
        setPartnerDepositWithdrawals((prev) => {
          const idx = prev.findIndex(
            (w) => String(w.withdrawalId || '') === String(incomingWithdrawal.withdrawalId || '')
          );
          if (idx >= 0) {
            const next = [...prev];
            next[idx] = incomingWithdrawal;
            return next;
          }
          return [incomingWithdrawal, ...prev];
        });
      },
      onPartnerLoanEvent: (type, incomingLoan, deletedId) => {
        if (type === 'DELETE' && deletedId) {
          setPartnerCompanyLoans((prev) =>
            prev.filter((l) => String(l.loanId || '') !== deletedId)
          );
          return;
        }
        if (!incomingLoan) return;
        setPartnerCompanyLoans((prev) => {
          const idx = prev.findIndex(
            (l) => String(l.loanId || '') === String(incomingLoan.loanId || '')
          );
          if (idx >= 0) {
            const next = [...prev];
            next[idx] = incomingLoan;
            return next;
          }
          return [incomingLoan, ...prev];
        });
      },
      onPartnerLoanRepaymentEvent: (type, incomingRepayment, deletedId) => {
        if (type === 'DELETE' && deletedId) {
          setPartnerLoanRepayments((prev) =>
            prev.filter((r) => String(r.repaymentId || '') !== deletedId)
          );
          return;
        }
        if (!incomingRepayment) return;
        setPartnerLoanRepayments((prev) => {
          const idx = prev.findIndex(
            (r) => String(r.repaymentId || '') === String(incomingRepayment.repaymentId || '')
          );
          if (idx >= 0) {
            const next = [...prev];
            next[idx] = incomingRepayment;
            return next;
          }
          return [incomingRepayment, ...prev];
        });
      },
      onDailyScheduleEvent: (type, incomingSchedule, deletedDate) => {
        if (type === 'DELETE' && deletedDate) {
          setDailySchedules((prev) => {
            if (!prev[deletedDate]) return prev;
            const next = { ...prev };
            delete next[deletedDate];
            return next;
          });
          return;
        }
        if (!incomingSchedule?.date) return;
        setDailySchedules((prev) => ({
          ...prev,
          [incomingSchedule.date]: incomingSchedule,
        }));
      },
      onScheduleHistoryEvent: (type, incomingEntry, deletedId) => {
        if (type === 'DELETE' && deletedId) {
          setRouteScheduleHistory((prev) => prev.filter((h) => String(h.id || '') !== deletedId));
          return;
        }
        if (!incomingEntry) return;
        setRouteScheduleHistory((prev) => {
          const idx = prev.findIndex((h) => String(h.id || '') === String(incomingEntry.id || ''));
          if (idx >= 0) {
            const next = [...prev];
            next[idx] = incomingEntry;
            return next;
          }
          return [incomingEntry, ...prev].slice(0, 500);
        });
      },
    });

    return () => {
      unsubscribe();
    };
  }, [isLoggedIn, publicTrackingState.active, logisticsRealtimeReady]);

  // Set / Update user password
  const handleUpdateUserPassword = async (email: string, newPass: string): Promise<boolean> => {
    const cleanEmail = email.trim().toLowerCase();
    const useSupabaseCore = await isSupabaseCorePrimaryActive();

    if (useSupabaseCore) {
      try {
        const success = await setUserPasswordInSheet(sheetsConfig?.spreadsheetId || '', cleanEmail, newPass);
        if (success) {
          setStaffList((prev) =>
            prev.map((u) => (u.email.toLowerCase() === cleanEmail ? { ...u, hasPassword: true, password: undefined } : u))
          );
          if (currentUser.email.toLowerCase() === cleanEmail) {
            setCurrentUser((prev) => ({ ...prev, hasPassword: true, password: undefined }));
          }
          showToast('success', 'บันทึกรหัสผ่านแล้ว', `อัปเดตรหัสผ่านของ ${cleanEmail} ลง Supabase (เข้ารหัสแล้ว) เรียบร้อย`);
        }
        return success;
      } catch (err) {
        console.warn('Failed to set user password in Supabase:', err);
        return false;
      }
    }

    setStaffList((prev) =>
      prev.map((u) => (u.email.toLowerCase() === cleanEmail ? { ...u, password: newPass, hasPassword: true } : u))
    );
    if (currentUser.email.toLowerCase() === cleanEmail) {
      setCurrentUser((prev) => ({ ...prev, password: newPass, hasPassword: true }));
    }

    if (sheetsConfig?.spreadsheetId) {
      try {
        const success = await setUserPasswordInSheet(sheetsConfig.spreadsheetId, cleanEmail, newPass);
        if (success) {
          showToast('success', 'บันทึกรหัสผ่านแล้ว', `อัปเดตรหัสผ่านของ ${cleanEmail} ลง Google Sheets เรียบร้อย`);
        }
        return success;
      } catch (err) {
        console.warn('Failed to set user password in sheet:', err);
        return false;
      }
    }
    return true;
  };

  // Self-service profile update: strictly allows editing own personal fields only (never role/status/email)
  const handleUpdateOwnProfile = async (updates: {
    name: string;
    phone: string;
    position: string;
    avatar: string;
  }): Promise<void> => {
    if (!currentUser) return;

    const cleanName = updates.name.trim();
    const cleanPhone = normalizeThaiPhone(updates.phone.trim());
    const cleanPosition = updates.position.trim();
    const cleanAvatar = updates.avatar.trim();

    if (!cleanName) {
      throw new Error('กรุณาระบุชื่อ-นามสกุล');
    }

    const cleanEmail = (currentUser.email || '').trim().toLowerCase();
    const matchedStaff = staffList.find(
      (u) =>
        (currentUser.id && u.id === currentUser.id) ||
        (cleanEmail && u.email.trim().toLowerCase() === cleanEmail)
    );

    const updatedUser: StaffUser = {
      ...(matchedStaff || currentUser),
      id: matchedStaff?.id || currentUser.id,
      email: matchedStaff?.email || currentUser.email,
      role: matchedStaff?.role || currentUser.role,
      status: matchedStaff?.status || currentUser.status || 'active',
      name: cleanName,
      phone: cleanPhone,
      position: cleanPosition,
      avatar: cleanAvatar,
    };

    if (sheetsConfig?.spreadsheetId) {
      await saveUserToSheet(sheetsConfig.spreadsheetId, updatedUser);
    }

    setCurrentUser(updatedUser);
    setStaffList((prev) => {
      const exists = prev.some(
        (u) =>
          u.id === updatedUser.id ||
          (cleanEmail && u.email.trim().toLowerCase() === cleanEmail)
      );
      if (exists) {
        return prev.map((u) =>
          u.id === updatedUser.id || (cleanEmail && u.email.trim().toLowerCase() === cleanEmail)
            ? updatedUser
            : u
        );
      }
      return [...prev, updatedUser];
    });

    logAuditEvent({
      module: 'auth',
      action: 'UPDATE',
      entityType: 'user_profile',
      entityId: updatedUser.id,
      entityLabel: updatedUser.name,
      summary: `อัปเดตข้อมูลโปรไฟล์ส่วนตัว (${updatedUser.name})`,
      changes: computeAuditDiff(matchedStaff || currentUser, updatedUser, ['name', 'phone', 'position']),
      source: 'ProfileModal',
    });

    showToast(
      'success',
      'อัปเดตโปรไฟล์สำเร็จ',
      sheetsConfig?.spreadsheetId
        ? 'บันทึกข้อมูลส่วนตัวและซิงค์ลง Google Sheets เรียบร้อยแล้ว'
        : 'บันทึกข้อมูลส่วนตัวเรียบร้อยแล้ว'
    );
  };

  // Self-service password change with current password verification
  const handleChangeOwnPassword = async (
    currentPasswordInput: string,
    newPasswordInput: string
  ): Promise<{ success: boolean; error?: string }> => {
    if (!currentUser?.email) {
      return { success: false, error: 'ไม่พบข้อมูลบัญชีผู้ใช้งานปัจจุบัน' };
    }
    const cleanNew = newPasswordInput.trim();
    if (cleanNew.length < 6) {
      return { success: false, error: 'รหัสผ่านใหม่ต้องมีความยาวอย่างน้อย 6 ตัวอักษร' };
    }

    const cleanEmail = currentUser.email.trim().toLowerCase();

    // Server-side bcrypt verification & update when Supabase Core is active
    if (await isSupabaseCorePrimaryActive()) {
      try {
        const res = await changeStaffPasswordViaSupabase(cleanEmail, currentPasswordInput, cleanNew);
        if (!res.ok) {
          if (res.reason === 'invalid_current_password') {
            return { success: false, error: 'รหัสผ่านปัจจุบันไม่ถูกต้อง' };
          }
          if (res.reason === 'password_too_short') {
            return { success: false, error: 'รหัสผ่านใหม่ต้องมีความยาวอย่างน้อย 6 ตัวอักษร' };
          }
          return { success: false, error: 'ไม่สามารถเปลี่ยนรหัสผ่านบน Supabase ได้' };
        }
        setStaffList((prev) =>
          prev.map((u) =>
            u.email.toLowerCase() === cleanEmail ? { ...u, hasPassword: true, password: undefined } : u
          )
        );
        setCurrentUser((prev) => ({ ...prev, hasPassword: true, password: undefined }));
        logAuditEvent({
          module: 'auth',
          action: 'UPDATE',
          entityType: 'password',
          entityId: currentUser.id,
          entityLabel: currentUser.name,
          summary: `ผู้ใช้งานเปลี่ยนรหัสผ่านด้วยตนเอง (${cleanEmail})`,
          source: 'ProfileModal',
        });
        showToast('success', 'เปลี่ยนรหัสผ่านสำเร็จ', 'อัปเดตรหัสผ่านใหม่ (เข้ารหัสบน Supabase) เรียบร้อยแล้ว');
        return { success: true };
      } catch (err: any) {
        return { success: false, error: err?.message || 'ไม่สามารถบันทึกรหัสผ่านใหม่ลง Supabase ได้' };
      }
    }

    let authoritativeUser = staffList.find(
      (u) =>
        u.email.trim().toLowerCase() === cleanEmail ||
        (currentUser.id && u.id === currentUser.id)
    );

    // Fetch latest user row from Sheets when connected so password verification uses authoritative state
    if (sheetsConfig?.spreadsheetId) {
      try {
        const freshUsers = await fetchUsersFromSheets(sheetsConfig.spreadsheetId);
        const freshMatch = freshUsers.find(
          (u) => u.email.trim().toLowerCase() === cleanEmail
        );
        if (freshMatch) {
          authoritativeUser = freshMatch;
        }
      } catch (err) {
        console.warn('Could not refresh user before password verification:', err);
      }
    }

    const storedPassword = (authoritativeUser?.password || currentUser.password || '').trim();
    if (storedPassword && currentPasswordInput.trim() !== storedPassword) {
      return { success: false, error: 'รหัสผ่านปัจจุบันไม่ถูกต้อง' };
    }

    const updated = await handleUpdateUserPassword(cleanEmail, cleanNew);
    if (!updated) {
      return { success: false, error: 'ไม่สามารถบันทึกรหัสผ่านใหม่ลง Google Sheets ได้' };
    }
    logAuditEvent({
      module: 'auth',
      action: 'UPDATE',
      entityType: 'password',
      entityId: currentUser.id,
      entityLabel: currentUser.name,
      summary: `ผู้ใช้งานเปลี่ยนรหัสผ่านด้วยตนเอง (${cleanEmail})`,
      source: 'ProfileModal',
    });
    return { success: true };
  };

  // Login Handler
  const handleLoginAttempt = async (email: string, pass: string): Promise<{success: boolean, message?: string}> => {
    try {
      const cleanEmail = email.trim().toLowerCase();
      let matchedUser: StaffUser | undefined;
      const useSupabaseCore = await isSupabaseCorePrimaryActive();

      if (useSupabaseCore) {
        const verifyRes = await verifyStaffLoginViaSupabase(cleanEmail, pass);
        if (verifyRes.reason === 'not_found') {
          return { success: false, message: `ไม่พบอีเมล "${email}" ในระบบ` };
        }
        if (verifyRes.reason === 'no_password') {
          return {
            success: false,
            message: 'บัญชีนี้ยังไม่ได้ตั้งรหัสผ่าน กรุณาติดต่อผู้ดูแลระบบหรือผู้จัดการเพื่อกำหนดรหัสผ่านเริ่มต้น',
          };
        }
        if (verifyRes.reason === 'invalid_password') {
          logAuditEvent({
            module: 'auth',
            action: 'LOGIN',
            entityType: 'session',
            entityId: verifyRes.user?.id || cleanEmail,
            entityLabel: verifyRes.user?.name || cleanEmail,
            summary: `พยายามเข้าสู่ระบบแต่รหัสผ่านไม่ถูกต้อง (${cleanEmail})`,
            status: 'failed',
            actorOverride: verifyRes.user,
            source: 'LoginScreen',
          });
          return { success: false, message: 'รหัสผ่านไม่ถูกต้อง' };
        }
        if (verifyRes.reason === 'inactive') {
          logAuditEvent({
            module: 'auth',
            action: 'LOGIN',
            entityType: 'session',
            entityId: verifyRes.user?.id || cleanEmail,
            entityLabel: verifyRes.user?.name || cleanEmail,
            summary: `พยายามเข้าสู่ระบบด้วยบัญชีที่ถูกระงับ (${cleanEmail})`,
            status: 'failed',
            actorOverride: verifyRes.user,
            source: 'LoginScreen',
          });
          return { success: false, message: 'บัญชีนี้ถูกระงับการใช้งาน กรุณาติดต่อผู้ดูแลระบบ' };
        }
        if (verifyRes.ok && verifyRes.user) {
          matchedUser = verifyRes.user;
        }
      }

      // Fallback: Google Sheets verification when Supabase Core has not been migrated yet
      if (!matchedUser && !useSupabaseCore) {
        let currentStaffList = staffList;
        matchedUser = currentStaffList.find(u => String(u?.email || '').trim().toLowerCase() === cleanEmail);

        if (!matchedUser && sheetsConfig?.spreadsheetId) {
          try {
            const freshUsers = await fetchUsersFromSheets(sheetsConfig.spreadsheetId);
            if (Array.isArray(freshUsers) && freshUsers.length > 0) {
              setStaffList(freshUsers);
              currentStaffList = freshUsers;
              matchedUser = freshUsers.find(u => String(u?.email || '').trim().toLowerCase() === cleanEmail);
            }
          } catch (e) {
            console.warn('Pre-login staff check failed, using local cache:', e);
          }
        }

        if (!matchedUser) {
          return { success: false, message: `ไม่พบอีเมล "${email}" ในระบบ` };
        }
        if (!matchedUser.password) {
          return {
            success: false,
            message: 'บัญชีนี้ยังไม่ได้ตั้งรหัสผ่าน กรุณาติดต่อผู้ดูแลระบบหรือผู้จัดการเพื่อกำหนดรหัสผ่านเริ่มต้น',
          };
        }
        if (String(matchedUser.password).trim() !== String(pass).trim()) {
          logAuditEvent({
            module: 'auth',
            action: 'LOGIN',
            entityType: 'session',
            entityId: matchedUser.id || cleanEmail,
            entityLabel: matchedUser.name || cleanEmail,
            summary: `พยายามเข้าสู่ระบบแต่รหัสผ่านไม่ถูกต้อง (${cleanEmail})`,
            status: 'failed',
            actorOverride: matchedUser,
            source: 'LoginScreen',
          });
          return { success: false, message: 'รหัสผ่านไม่ถูกต้อง' };
        }
        if (matchedUser.status === 'inactive') {
          logAuditEvent({
            module: 'auth',
            action: 'LOGIN',
            entityType: 'session',
            entityId: matchedUser.id || cleanEmail,
            entityLabel: matchedUser.name || cleanEmail,
            summary: `พยายามเข้าสู่ระบบด้วยบัญชีที่ถูกระงับ (${cleanEmail})`,
            status: 'failed',
            actorOverride: matchedUser,
            source: 'LoginScreen',
          });
          return { success: false, message: 'บัญชีนี้ถูกระงับการใช้งาน กรุณาติดต่อผู้ดูแลระบบ' };
        }
      }

      if (!matchedUser) {
        return { success: false, message: 'ไม่สามารถยืนยันตัวตนได้ กรุณาลองใหม่อีกครั้ง' };
      }

      const clockIsWarm =
        serverClockSyncedAtRef.current > 0 &&
        Date.now() - serverClockSyncedAtRef.current < 5 * 60_000;
      if (!clockIsWarm) {
        const serverTime = await fetchAuthoritativeServerTime(450);
        if (serverTime) {
          serverClockOffsetRef.current = serverTime.clockOffsetMs;
          serverClockSyncedAtRef.current = Date.now();
        } else {
          // Refresh clock offset asynchronously if the fast 450ms window expired
          void fetchAuthoritativeServerTime(2000).then((lateServerTime) => {
            if (lateServerTime) {
              serverClockOffsetRef.current = lateServerTime.clockOffsetMs;
              serverClockSyncedAtRef.current = Date.now();
            }
          });
        }
      }
      const authoritativeNowMs = Date.now() + serverClockOffsetRef.current;

      const freshSessionBase = createActiveSessionRecord(matchedUser, authoritativeNowMs);
      const optimisticMerged = mergeActiveSessionTokens(
        matchedUser.activeSessionToken,
        freshSessionBase,
        MAX_CONCURRENT_SESSIONS
      );
      const freshSession: ActiveLoginSession = {
        ...freshSessionBase,
        loggedInAt: optimisticMerged.finalLoggedInAt,
      };
      const optimisticActiveIds = optimisticMerged.tokens.map((t) => t.sessionId);
      const finalUser = {
        ...matchedUser,
        lastLogin: new Date(freshSession.loggedInAt).toISOString(),
        activeSessionToken: optimisticMerged.encoded,
      };
      pendingLoginUserRef.current = finalUser;
      pendingLoginSessionRef.current = freshSession;
      setCurrentUser(finalUser);

      // Notify other devices signed into this account (allows up to 2 simultaneous devices; evicts only 3rd/oldest)
      void broadcastFreshLoginClaim(freshSession, optimisticActiveIds);

      configureAuditLogger({
        spreadsheetId: resolveDomainSpreadsheetId(sheetsConfig, 'auditLog'),
        actor: finalUser,
      });
      logAuditEvent({
        module: 'auth',
        action: 'LOGIN',
        entityType: 'session',
        entityId: finalUser.id || finalUser.email,
        entityLabel: finalUser.name,
        summary: `เข้าสู่ระบบสำเร็จ (${finalUser.email} · ${freshSession.deviceLabel})`,
        actorOverride: finalUser,
        source: 'LoginScreen',
      });

      // Persist login timestamp & monotonic 2-slot activeSessionToken (Supabase primary / Sheets fallback)
      if (useSupabaseCore || sheetsConfig?.spreadsheetId) {
        recordUserLoginInSheet(sheetsConfig?.spreadsheetId || '', finalUser.email, {
          sessionId: freshSession.sessionId,
          loggedInAt: freshSession.loggedInAt,
          deviceLabel: freshSession.deviceLabel,
        })
          .then((saved) => {
            let effectiveSession = freshSession;
            if (
              saved?.loggedInAt &&
              saved.loggedInAt > freshSession.loggedInAt &&
              pendingLoginSessionRef.current?.sessionId === freshSession.sessionId
            ) {
              effectiveSession = {
                ...freshSession,
                loggedInAt: saved.loggedInAt,
              };
              pendingLoginSessionRef.current = effectiveSession;
              saveActiveSession(effectiveSession);
              setActiveSession((prev) =>
                prev && prev.sessionId === freshSession.sessionId ? effectiveSession : prev
              );
            }
            if (
              saved?.activeSessionIds &&
              saved.activeSessionIds.length >= MAX_CONCURRENT_SESSIONS &&
              saved.activeSessionIds.join(',') !== optimisticActiveIds.join(',')
            ) {
              void broadcastFreshLoginClaim(effectiveSession, saved.activeSessionIds);
            }
          })
          .catch(() => {});
      }

      return { success: true };
    } catch(err: any) {
      return { success: false, message: err.message || 'เกิดข้อผิดพลาดในการเชื่อมต่อ' };
    }
  };

  const clearLocalSalesSessionCaches = useCallback(() => {
    for (const key of LOCAL_SESSION_DATA_CACHE_KEYS) {
      cancelPendingStorageWrite(key);
      try {
        localStorage.removeItem(key);
      } catch {
        // ignore storage errors
      }
    }
    clearSalesDeltaWatermark();
    lastSalesSyncIsoRef.current = null;
    invalidateOnlineOpsReadCache();
    setOrders([]);
    setCheckIns([]);
    setExpenses([]);
    setDeposits([]);
    setSelectedOrderForDetail(null);
    setSalesHistoryMode('14_days');
  }, []);

  const handleLogout = useCallback(() => {
    const logoutSession = activeSession || readActiveSession();
    if (logoutSession?.email && logoutSession?.sessionId) {
      void removeUserLoginSessionInSheet(
        sheetsConfig?.spreadsheetId || '',
        logoutSession.email,
        logoutSession.sessionId
      );
    }
    logAuditEvent({
      module: 'auth',
      action: 'LOGOUT',
      entityType: 'session',
      entityId: currentUser?.id || currentUser?.email || '',
      entityLabel: currentUser?.name || '',
      summary: `ออกจากระบบ (${currentUser?.name || currentUser?.email || 'ผู้ใช้งาน'})`,
      actorOverride: currentUser,
      source: 'App',
    });
    void flushAuditLogQueue();
    pendingLoginUserRef.current = null;
    pendingLoginSessionRef.current = null;
    clearLocalSalesSessionCaches();
    clearActiveSessionStorage();
    removeCriticalStorageItem(ACTIVE_TAB_STORAGE_KEY);
    setActiveSession(null);
    setSessionNotice(null);
    setIsLoggedIn(false);
    showToast('info', 'ออกจากระบบเรียบร้อย', 'ท่านสามารถเข้าสู่ระบบด้วยบัญชีอื่นได้');
  }, [activeSession, sheetsConfig?.spreadsheetId, showToast, currentUser, clearLocalSalesSessionCaches]);

  // Enforce up to 2 simultaneous active devices per account: automatically log out the oldest device when a 3rd login occurs
  const triggerConcurrentLoginLogout = useCallback(
    (displacement: ConcurrentSessionDisplacement) => {
      if (concurrentLogoutInProgressRef.current) return;
      concurrentLogoutInProgressRef.current = true;

      const deviceText = displacement.deviceLabel || 'อุปกรณ์อื่น';
      const accountEmail = activeSession?.email || currentUser?.email || 'ผู้ใช้งาน';

      logAuditEvent({
        module: 'auth',
        action: 'LOGOUT',
        entityType: 'session',
        entityId: currentUser?.id || accountEmail,
        entityLabel: currentUser?.name || accountEmail,
        summary: `ออกจากระบบอัตโนมัติเนื่องจากมีการเข้าสู่ระบบเกิน ${MAX_CONCURRENT_SESSIONS} เครื่องพร้อมกัน จาก ${deviceText} (${accountEmail})`,
        actorOverride: currentUser,
        source: 'ConcurrentLoginGuard',
      });
      void flushAuditLogQueue();

      pendingLoginUserRef.current = null;
      pendingLoginSessionRef.current = null;
      const storedNow = readActiveSession();
      const shouldClearSharedStorage =
        displacement.source !== 'local_storage' &&
        (!storedNow || !activeSession?.sessionId || storedNow.sessionId === activeSession.sessionId);
      if (shouldClearSharedStorage) {
        clearLocalSalesSessionCaches();
        clearActiveSessionStorage();
        removeCriticalStorageItem(ACTIVE_TAB_STORAGE_KEY);
      }
      setActiveSession(null);
      setSessionNotice(
        `บัญชีนี้ใช้งานพร้อมกันได้สูงสุด ${MAX_CONCURRENT_SESSIONS} เครื่อง แต่มีการเข้าสู่ระบบเพิ่มจากอุปกรณ์อื่น (${deviceText}) ระบบจึงออกจากระบบบนเครื่องที่เก่าที่สุดโดยอัตโนมัติ`
      );
      setIsLoggedIn(false);
      showToast(
        'info',
        `ออกจากระบบอัตโนมัติ (เกิน ${MAX_CONCURRENT_SESSIONS} เครื่อง)`,
        `บัญชีนี้ถูกเข้าสู่ระบบเพิ่มจาก ${deviceText} แล้ว`
      );
    },
    [activeSession?.email, activeSession?.sessionId, currentUser, showToast, clearLocalSalesSessionCaches]
  );

  // Instant & persistent concurrent-login enforcement (Realtime Broadcast/Presence + Sheets verification + multi-tab sync)
  useEffect(() => {
    if (!isLoggedIn || !activeSession) return;
    concurrentLogoutInProgressRef.current = false;

    let cancelled = false;
    let lastRemoteCheckAt = 0;

    // 1. Instant cross-device Realtime Broadcast & Presence guard
    const unsubscribeRealtime = subscribeConcurrentLoginGuard({
      session: activeSession,
      onDisplaced: (displacement) => {
        if (!cancelled) {
          triggerConcurrentLoginLogout(displacement);
        }
      },
    });

    // 2. Durable cross-device verification (single-row Supabase lookup or Sheets fallback for offline/sleeping devices)
    const verifyRemoteSheetSession = async (force = false) => {
      if (cancelled || !sheetsConfig?.spreadsheetId) return;
      if (!force && typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        return;
      }
      const now = Date.now();
      if (!force && now - lastRemoteCheckAt < 180_000) return;
      lastRemoteCheckAt = now;

      try {
        const cleanEmail = activeSession.email.trim().toLowerCase();
        let rawToken: string | null = null;
        if (await isSupabaseCorePrimaryActive()) {
          rawToken = await fetchUserSessionTokenFromSupabase(cleanEmail);
        } else {
          const freshUsers = await fetchUsersFromSheets(sheetsConfig.spreadsheetId);
          if (cancelled || !Array.isArray(freshUsers) || freshUsers.length === 0) return;
          const matched = freshUsers.find(
            (u) => String(u?.email || '').trim().toLowerCase() === cleanEmail
          );
          rawToken = matched?.activeSessionToken || null;
        }
        if (cancelled || !rawToken) return;
        const remoteTokens = parseActiveSessionTokens(rawToken);
        const displacement = evaluateRemoteSessionToken(
          remoteTokens,
          activeSession,
          MAX_CONCURRENT_SESSIONS
        );
        if (displacement) {
          triggerConcurrentLoginLogout(displacement);
        }
      } catch {
        // Ignore transient network errors; Realtime & next interval will retry
      }
    };

    // Delay initial check briefly so a brand-new login write finishes first
    const initialCheckTimer = window.setTimeout(() => {
      void verifyRemoteSheetSession(true);
    }, 8_000);

    // Periodic durable check every 10 minutes (Realtime Broadcast/Presence already handles instant kickout)
    const sheetPollIntervalId = window.setInterval(() => {
      void verifyRemoteSheetSession(false);
    }, 600_000);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void verifyRemoteSheetSession(false);
      }
    };
    const handleOnline = () => {
      void verifyRemoteSheetSession(true);
    };
    const handleStorageSync = (event: StorageEvent) => {
      if (
        event.key === DAILY_SESSION_STORAGE_KEY ||
        event.key === LOGGED_IN_STORAGE_KEY
      ) {
        const check = validateActiveSession();
        if (!check.valid || !check.session) {
          pendingLoginUserRef.current = null;
          pendingLoginSessionRef.current = null;
          setActiveSession(null);
          setIsLoggedIn(false);
          return;
        }
        if (check.session.sessionId !== activeSession.sessionId) {
          if (check.session.email === activeSession.email) {
            // Another tab in the same browser refreshed/signed in with the same account: adopt its session seamlessly
            setActiveSession(check.session);
          } else {
            pendingLoginUserRef.current = null;
            pendingLoginSessionRef.current = null;
            setActiveSession(null);
            setIsLoggedIn(false);
          }
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('online', handleOnline);
    window.addEventListener('storage', handleStorageSync);

    return () => {
      cancelled = true;
      unsubscribeRealtime();
      window.clearTimeout(initialCheckTimer);
      window.clearInterval(sheetPollIntervalId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('storage', handleStorageSync);
    };
  }, [isLoggedIn, activeSession, sheetsConfig?.spreadsheetId, triggerConcurrentLoginLogout]);

  // Also check whenever staffList refreshes from Google Sheets (zero extra network calls)
  useEffect(() => {
    if (!isLoggedIn || !activeSession || staffList.length === 0) return;
    const cleanEmail = activeSession.email.trim().toLowerCase();
    const matched = staffList.find(
      (u) => String(u?.email || '').trim().toLowerCase() === cleanEmail
    );
    if (!matched?.activeSessionToken) return;
    const remoteTokens = parseActiveSessionTokens(matched.activeSessionToken);
    const displacement = evaluateRemoteSessionToken(
      remoteTokens,
      activeSession,
      MAX_CONCURRENT_SESSIONS
    );
    if (displacement) {
      triggerConcurrentLoginLogout(displacement);
    }
  }, [isLoggedIn, activeSession, staffList, triggerConcurrentLoginLogout]);

  // Handle Switch User / Role (preview locally without displacing another staff member's live session)
  const handleSwitchUser = (user: StaffUser) => {
    setCurrentUser(user);
    showToast(
      'info',
      'เปลี่ยนผู้ใช้งานแล้ว',
      `เข้าใช้งานในฐานะ: ${user.name} (${getRoleShortDisplayName(user.role, roleList)})`
    );
  };

  // Create New Order Handler
  const handleCreateOrder = async (
    orderData: Omit<Order, 'id' | 'orderNumber' | 'syncedToSheets'>
  ) => {
    if (!hasPermission(currentUser, 'orders:create', roleList)) {
      showToast('error', 'ไม่มีสิทธิ์ดำเนินการ', 'บัญชีของคุณไม่มีสิทธิ์สร้างออเดอร์ใหม่');
      return;
    }
    const dateStr = formatNowUtcPlus7Iso().slice(0, 10).replace(/-/g, '');
    const randomSuffix = Math.floor(100 + Math.random() * 900);
    const isSalesMotocycleUser =
      orderData.salesChannel === 'motorcycle'
        ? true
        : orderData.salesChannel === 'preorder'
          ? false
          : userHasSalesDivision(currentUser, 'motorcycle') &&
            !userHasSalesDivision(currentUser, 'preorder');
    const orderNumber = isSalesMotocycleUser
      ? `${SALES_MOTOCYCLE_ORDER_PREFIX}${dateStr}-${randomSuffix}`
      : `ORD-${dateStr}-${randomSuffix}`;
    const newId = isSalesMotocycleUser
      ? `online-${orderNumber.toLowerCase()}`
      : `${SALES_PREORDER_ONLINE_ID_PREFIX}${orderNumber.toLowerCase()}`;

    const newOrder: Order = {
      ...orderData,
      id: newId,
      orderNumber,
      warehouseId: normalizeWarehouseId(orderData.warehouseId || activeWriteWarehouseId),
      deliveryStops:
        orderData.deliveryMode === 'multi_drop' && Array.isArray(orderData.deliveryStops)
          ? orderData.deliveryStops.map((stop, idx) => ({
              ...stop,
              stopNumber: stop.stopNumber || idx + 1,
              stopOrderNumber: buildMultiDropStopOrderNumber(orderNumber, stop.stopNumber || idx + 1),
            }))
          : orderData.deliveryStops,
      syncedToSheets: false,
    };

    // Optimistically add to list first
    setOrders((prev) => [newOrder, ...prev]);

    playNotificationChime('success');

    showToast(
      'success',
      'บันทึกออเดอร์สำเร็จ!',
      isSalesMotocycleUser
        ? `สร้างออเดอร์ ${orderNumber} (Sales Motocycle) ยอดเงิน ฿${(newOrder.netAmount ?? 0).toLocaleString()}`
        : `สร้างออเดอร์ ${orderNumber} ยอดเงิน ฿${(newOrder.netAmount ?? 0).toLocaleString()}`
    );

    logAuditEvent({
      module: 'sales',
      action: 'CREATE',
      entityType: 'order',
      entityId: orderNumber,
      entityLabel: `${orderNumber} · ${newOrder.customerName || '-'}`,
      summary: `สร้างออเดอร์ใหม่ ${orderNumber} ลูกค้า "${newOrder.customerName || '-'}" จำนวน ${newOrder.items?.length || 0} รายการ ยอดสุทธิ ฿${(newOrder.netAmount ?? 0).toLocaleString()}`,
      source: 'OrderFormModal',
    });

    // Publish realtime notification to Supabase
    void publishNotificationToSupabase(buildNewOrderNotificationPayload(newOrder, currentUser));
    if (newOrder.requireTaxInvoice) {
      void publishNotificationToSupabase(
        buildOrderTaxInvoiceNotificationPayload(newOrder, currentUser)
      );
    }

    // Asynchronously sync to Google Sheets if configured
    // Single Source of Truth: BOTH Sales Motocycle AND Sales Preorder write EXCLUSIVELY to Total_DB_Online
    // (SalesDeliveryPlan if >= 400 paid main packs, else OnlineDeliveryPlan "งานพ่วง") — never duplicating into Total_DB_Sales (Orders)
    if (sheetsConfig?.spreadsheetId) {
      const onlineOpsId = resolveDomainSpreadsheetId(sheetsConfig, 'onlineOps');
      if (onlineOpsId) {
        upsertSalesMotocycleOrderToOnlinePlanSheet(
          onlineOpsId,
          newOrder,
          products,
          isSalesMotocycleUser ? undefined : { platformOverride: SALES_PREORDER_PLATFORM }
        )
          .then((res) => {
            if (res.syncedRows > 0) {
              setOrders((current) =>
                current.map((o) => (o.id === newId ? { ...o, syncedToSheets: true } : o))
              );
              const routedToSalesPlan = res.targetSheetTab === SALES_DELIVERY_PLAN_TAB_NAME;
              const channelLabel = isSalesMotocycleUser ? 'Sales Motocycle' : 'Sales Preorder';
              showToast(
                'info',
                routedToSalesPlan ? 'ส่งเข้าแผนจัดส่งงานเซลล์แล้ว' : 'ส่งเข้าแถบงานพ่วงแล้ว',
                routedToSalesPlan
                  ? `${orderNumber} (${channelLabel} · ${res.paidMainPacks.toLocaleString()} แพคหลัก ≥ 400) บันทึกลง SalesDeliveryPlan เรียบร้อย (วันที่ขอส่ง ${res.planDate})`
                  : `${orderNumber} (${channelLabel}) บันทึกลงแถบงานพ่วง (OnlineDeliveryPlan) เรียบร้อย (${res.syncedRows} รายการ · วันที่ขอส่ง ${res.planDate})`
              );
            }
          })
          .catch((err) => {
            console.warn('Sync sales order to Total_DB_Online failed:', err);
            showToast(
              'error',
              'บันทึกเข้า Total_DB_Online ไม่สำเร็จ',
              `ไม่สามารถบันทึก ${orderNumber} ลงแผนจัดส่งได้ กรุณาตรวจสอบการเชื่อมต่อ`
            );
          });
      } else {
        showToast(
          'error',
          'ยังไม่ได้กำหนดฐานข้อมูล Total_DB_Online',
          'กรุณาตั้งค่า Spreadsheet ID ของงานจัดส่งออนไลน์ในเมนูตั้งค่าระบบก่อนลงออเดอร์'
        );
      }
    }
  };

  // Open edit order form modal directly from details popup
  const handleStartEditOrder = (order: Order) => {
    if (!hasPermission(currentUser, 'orders:edit', roleList)) {
      showToast('error', 'ไม่มีสิทธิ์ดำเนินการ', 'บัญชีของคุณไม่มีสิทธิ์แก้ไขออเดอร์');
      return;
    }
    if (order.status === 'delivering' || order.status === 'completed') {
      showToast(
        'error',
        'ไม่สามารถแก้ไขออเดอร์ได้',
        `ออเดอร์ ${order.orderNumber} อยู่ในสถานะ "${order.status === 'delivering' ? 'กำลังจัดส่ง' : 'ส่งมอบสำเร็จ'}" จึงไม่อนุญาตให้แก้ไขข้อมูล`
      );
      return;
    }
    setSelectedOrderForDetail(null);
    setEditingOrder(order);
    handleSelectTab('new_order');
  };

  // Open OrderFormModal as an overlay directly from LogisticsManagementView (keeps tab/date/filter state intact)
  const handleEditOrderFromLogistics = (order: Order) => {
    if (!hasAnyPermission(currentUser, ['orders:edit', 'logistics:edit'], roleList)) {
      showToast('error', 'ไม่มีสิทธิ์ดำเนินการ', 'บัญชีของคุณไม่มีสิทธิ์แก้ไขออเดอร์หรือแผนจัดส่ง');
      return;
    }
    if (order.status === 'completed' || order.status === 'cancelled') {
      showToast(
        'error',
        'ไม่สามารถแก้ไขออเดอร์ได้',
        `ออเดอร์ ${order.orderNumber} อยู่ในสถานะ "${order.status === 'completed' ? 'ส่งมอบสำเร็จ' : 'ยกเลิกแล้ว'}" จึงไม่อนุญาตให้แก้ไขข้อมูล`
      );
      return;
    }
    setSelectedOrderForDetail(null);
    setEditingOrder(order);
    setIsNewOrderOpen(true);
  };

  // Update existing order handler (syncs local state and Google Sheets)
  const handleUpdateOrder = async (updatedOrder: Order) => {
    if (!hasAnyPermission(currentUser, ['orders:edit', 'logistics:edit'], roleList)) {
      showToast('error', 'ไม่มีสิทธิ์ดำเนินการ', 'บัญชีของคุณไม่มีสิทธิ์แก้ไขออเดอร์หรือแผนจัดส่ง');
      return;
    }
    const prevOrderSnapshot = orders.find((o) => o.id === updatedOrder.id);
    // 1. Optimistically update local state
    setOrders((prev) =>
      prev.map((o) => (o.id === updatedOrder.id ? updatedOrder : o))
    );

    setIsNewOrderOpen(false);
    setEditingOrder(null);
    if (
      activeTab !== 'logistics' &&
      activeTab !== 'logistics_sales' &&
      activeTab !== 'logistics_online'
    ) {
      setSelectedOrderForDetail(updatedOrder);
    }

    playNotificationChime('success');
    showToast(
      'success',
      'บันทึกการแก้ไขสำเร็จ!',
      `อัปเดตออเดอร์ ${updatedOrder.orderNumber} ยอดเงิน ฿${(updatedOrder.netAmount ?? 0).toLocaleString()} เรียบร้อยแล้ว`
    );

    logAuditEvent({
      module: 'sales',
      action: 'UPDATE',
      entityType: 'order',
      entityId: updatedOrder.orderNumber || updatedOrder.id,
      entityLabel: `${updatedOrder.orderNumber} · ${updatedOrder.customerName || '-'}`,
      summary: `แก้ไขออเดอร์ ${updatedOrder.orderNumber} ยอดสุทธิ ฿${(updatedOrder.netAmount ?? 0).toLocaleString()}`,
      changes: computeAuditDiff(prevOrderSnapshot as any, updatedOrder as any, [
        'customerName',
        'status',
        'deliveryDate',
        'paymentMethod',
        'paymentStatus',
        'netAmount',
        'discount',
        'notes',
      ]),
      source: 'OrderFormModal',
    });

    if (!prevOrderSnapshot?.requireTaxInvoice && updatedOrder.requireTaxInvoice) {
      void publishNotificationToSupabase(
        buildOrderTaxInvoiceNotificationPayload(updatedOrder, currentUser)
      );
    }

    // 2. Asynchronously sync updated order to Google Sheets if connected
    // Single Source of Truth: Both Sales Motocycle AND Sales Preorder update EXCLUSIVELY in Total_DB_Online
    if (sheetsConfig?.spreadsheetId) {
      const isSalesMotocycleOrder =
        isSalesMotocycleOrderNumber(updatedOrder.orderNumber) ||
        String(updatedOrder.id || '').startsWith('online-');
      const onlineOpsId = resolveDomainSpreadsheetId(sheetsConfig, 'onlineOps');
      if (onlineOpsId) {
        try {
          const res = await upsertSalesMotocycleOrderToOnlinePlanSheet(
            onlineOpsId,
            updatedOrder,
            products,
            isSalesMotocycleOrder ? undefined : { platformOverride: SALES_PREORDER_PLATFORM }
          );
          if (res.syncedRows > 0) {
            setLogisticsRefreshSignal((prev) => prev + 1);
            const targetLabel =
              res.targetSheetTab === SALES_DELIVERY_PLAN_TAB_NAME
                ? 'แผนจัดส่งงานเซลล์ (SalesDeliveryPlan)'
                : 'แผนจัดส่งออนไลน์ (OnlineDeliveryPlan)';
            showToast(
              'success',
              'อัปเดตใน Total_DB_Online เรียบร้อย',
              `อัปเดตแถวข้อมูลของ ${updatedOrder.orderNumber} ใน${targetLabel} (${res.syncedRows} รายการ) แล้ว`
            );
          }
        } catch (err) {
          console.warn('Sync updated sales order to Total_DB_Online failed:', err);
          showToast(
            'error',
            'อัปเดตใน Total_DB_Online ไม่สำเร็จ',
            'ข้อมูลในระบบถูกอัปเดตแล้ว แต่ไม่สามารถบันทึกกลับไปยังแผนจัดส่งได้'
          );
        }
      } else {
        try {
          const success = await updateOrderInSheet(sheetsConfig, updatedOrder);
          if (success) {
            showToast(
              'success',
              'ซิงค์กับ Sheets เรียบร้อย',
              `อัปเดตแถวข้อมูลของ ${updatedOrder.orderNumber} บน Google Sheets แล้ว`
            );
          }
        } catch (err) {
          console.warn('Update order in sheet failed:', err);
          showToast(
            'error',
            'ซิงค์กับ Sheets ไม่สำเร็จ',
            'ข้อมูลในระบบถูกอัปเดตแล้ว แต่ไม่สามารถอัปเดตใน Google Sheets ได้ กรุณาตรวจสอบการเชื่อมต่อ'
          );
        }
      }
    }
  };

  // Sync local orders state when bill number is edited directly inside DeliveryPlanOrderDetailModal
  const handleSalesOrderBillNumberSyncedFromPlan = useCallback(
    (orderNumber: string, billNumber: string) => {
      const targetNorm = extractParentOrderNumberFromStop(String(orderNumber || '').trim()).toUpperCase();
      if (!targetNorm) return;
      const cleanBill = String(billNumber || '').trim() || undefined;
      setOrders((prev) =>
        prev.map((o) =>
          String(o.orderNumber || '').trim().toUpperCase() === targetNorm
            ? { ...o, billNumber: cleanBill, updatedAt: new Date().toISOString() }
            : o
        )
      );
      setSelectedOrderForDetail((prev) =>
        prev && String(prev.orderNumber || '').trim().toUpperCase() === targetNorm
          ? { ...prev, billNumber: cleanBill, updatedAt: new Date().toISOString() }
          : prev
      );
    },
    []
  );

  // Silent lightweight refresh of Sales & Piggyback orders from Total_DB_Online so daily billing queue & split orders stay 100% live
  const refreshSalesOrdersFromOnlineOps = useCallback(async () => {
    const onlineOpsId = resolveDomainSpreadsheetId(sheetsConfig, 'onlineOps');
    if (!onlineOpsId) return;
    setIsRefreshingBillingOrders(true);
    try {
      const planRows = await fetchPiggybackSalesDeliveryPlanFromSheet(onlineOpsId, {
        bypassCache: true,
        includeAllHistory: salesHistoryMode === 'all_history',
        daysBack: salesHistoryMode === 'all_history' ? undefined : DEFAULT_SALES_HISTORY_DAYS,
      });
      if (!Array.isArray(planRows)) return;
      const reconstructed = buildSalesOrdersFromOnlineDeliveryPlanRows(
        planRows,
        products,
        staffList
      );
      setOrders((prev) => {
        const legacyOnly = prev.filter((o) => !isStoredInOnlinePlanOrder(o));
        return mergeOrdersWithOnlineMotocycle(legacyOnly, reconstructed, currentUser?.role) || prev;
      });
    } catch (err) {
      console.warn('Silent refresh of sales orders from Total_DB_Online failed:', err);
    } finally {
      setIsRefreshingBillingOrders(false);
    }
  }, [sheetsConfig, products, staffList, currentUser?.role, salesHistoryMode]);

  useEffect(() => {
    if (activeTab === 'sales_billing') {
      void refreshSalesOrdersFromOnlineOps();
    }
  }, [activeTab, refreshSalesOrdersFromOnlineOps]);

  const handleOpenSalesBillingQueue = useCallback(
    (initialDate?: string) => {
      const targetDate =
        initialDate && /^\d{4}-\d{2}-\d{2}$/.test(initialDate)
          ? initialDate
          : getTodayThailandDateIso();
      setBillingQueueInitialDate(targetDate);
      handleSelectTab('sales_billing');
      if (activeTab === 'sales_billing') {
        void refreshSalesOrdersFromOnlineOps();
      }
    },
    [activeTab, handleSelectTab, refreshSalesOrdersFromOnlineOps]
  );

  // Save bill number (หมายเลขบิล) for a single Sales or Piggyback order
  const handleSaveOrderBillNumber = async (
    targetOrder: Order,
    rawBillNumber: string
  ): Promise<boolean> => {
    if (!hasPermission(currentUser, 'sales_billing:edit', roleList)) {
      showToast('error', 'ไม่มีสิทธิ์แก้ไขหมายเลขบิล', 'บัญชีของคุณมีสิทธิ์เฉพาะดูรายการรอเปิดบิลเท่านั้น');
      return false;
    }
    const cleanBill = String(rawBillNumber || '').trim();
    const nowIso = new Date().toISOString();
    const updatedOrder: Order = {
      ...targetOrder,
      billNumber: cleanBill || undefined,
      updatedAt: nowIso,
    };

    setOrders((prev) => prev.map((o) => (o.id === targetOrder.id ? updatedOrder : o)));
    setSelectedOrderForDetail((prev) =>
      prev && prev.id === targetOrder.id ? updatedOrder : prev
    );

    if (sheetsConfig?.spreadsheetId) {
      const onlineOpsId = resolveDomainSpreadsheetId(sheetsConfig, 'onlineOps');
      try {
        let updatedInOnline = 0;
        if (onlineOpsId) {
          const res = await updateSalesOrderBillNumberInSheet(
            onlineOpsId,
            targetOrder.orderNumber,
            cleanBill
          );
          updatedInOnline = res.updatedRows;
        }
        if (updatedInOnline === 0 && targetOrder.sheetsRowIndex) {
          await updateOrderInSheet(sheetsConfig, updatedOrder);
        }
        setLogisticsRefreshSignal((prev) => prev + 1);
      } catch (err: any) {
        console.warn('Save bill number to Sheets failed:', err);
        showToast(
          'error',
          'บันทึกหมายเลขบิลไม่สำเร็จ',
          err?.message || 'ไม่สามารถบันทึกลง Google Sheets ได้ กรุณาลองใหม่อีกครั้ง'
        );
        return false;
      }
    }

    logAuditEvent({
      module: 'sales',
      action: 'UPDATE',
      entityType: 'order',
      entityId: targetOrder.orderNumber || targetOrder.id,
      entityLabel: `${targetOrder.orderNumber} · ${targetOrder.customerName || '-'}`,
      summary: cleanBill
        ? `บันทึกหมายเลขบิล ${cleanBill} สำหรับออเดอร์ ${targetOrder.orderNumber}`
        : `ล้างหมายเลขบิลของออเดอร์ ${targetOrder.orderNumber}`,
      source: 'SalesBillingQueueModal',
    });

    showToast(
      'success',
      'บันทึกหมายเลขบิลเรียบร้อย',
      cleanBill
        ? `บันทึกหมายเลขบิล ${cleanBill} สำหรับออเดอร์ ${targetOrder.orderNumber} ลงฐานข้อมูลแล้ว`
        : `ล้างหมายเลขบิลของออเดอร์ ${targetOrder.orderNumber} แล้ว`
    );
    return true;
  };

  // Batch-save multiple bill numbers from SalesBillingQueueModal
  const handleBatchSaveOrderBillNumbers = async (
    entries: Array<{ order: Order; billNumber: string }>
  ): Promise<boolean> => {
    if (!hasPermission(currentUser, 'sales_billing:edit', roleList)) {
      showToast('error', 'ไม่มีสิทธิ์แก้ไขหมายเลขบิล', 'บัญชีของคุณมีสิทธิ์เฉพาะดูรายการรอเปิดบิลเท่านั้น');
      return false;
    }
    if (!entries || entries.length === 0) return false;
    const nowIso = new Date().toISOString();
    const byOrderId = new Map<string, string>();
    for (const e of entries) {
      byOrderId.set(e.order.id, String(e.billNumber || '').trim());
    }

    setOrders((prev) =>
      prev.map((o) =>
        byOrderId.has(o.id)
          ? { ...o, billNumber: byOrderId.get(o.id) || undefined, updatedAt: nowIso }
          : o
      )
    );
    setSelectedOrderForDetail((prev) =>
      prev && byOrderId.has(prev.id)
        ? { ...prev, billNumber: byOrderId.get(prev.id) || undefined, updatedAt: nowIso }
        : prev
    );

    if (sheetsConfig?.spreadsheetId) {
      const onlineOpsId = resolveDomainSpreadsheetId(sheetsConfig, 'onlineOps');
      try {
        let updatedOrdersOnline = 0;
        if (onlineOpsId) {
          const res = await batchUpdateSalesOrderBillNumbersInSheet(
            onlineOpsId,
            entries.map((e) => ({
              orderNumber: e.order.orderNumber,
              billNumber: String(e.billNumber || '').trim(),
            }))
          );
          updatedOrdersOnline = res.updatedOrders;
        }
        // Fallback for any legacy orders stored only in Orders tab
        if (updatedOrdersOnline < entries.length) {
          for (const e of entries) {
            if (e.order.sheetsRowIndex && !isStoredInOnlinePlanOrder(e.order)) {
              await updateOrderInSheet(sheetsConfig, {
                ...e.order,
                billNumber: String(e.billNumber || '').trim() || undefined,
                updatedAt: nowIso,
              });
            }
          }
        }
        setLogisticsRefreshSignal((prev) => prev + 1);
      } catch (err: any) {
        console.warn('Batch save bill numbers to Sheets failed:', err);
        showToast(
          'error',
          'บันทึกหมายเลขบิลไม่สำเร็จ',
          err?.message || 'เกิดข้อผิดพลาดขณะบันทึกลง Google Sheets กรุณาลองใหม่อีกครั้ง'
        );
        return false;
      }
    }

    logAuditEvent({
      module: 'sales',
      action: 'UPDATE',
      entityType: 'order',
      entityId: `batch-bill-${entries.length}`,
      entityLabel: `บันทึกหมายเลขบิล ${entries.length} รายการ`,
      summary: `อัปเดตหมายเลขบิลจำนวน ${entries.length} ออเดอร์ลงฐานข้อมูล`,
      source: 'SalesBillingQueueModal',
    });

    showToast(
      'success',
      'บันทึกหมายเลขบิลทั้งหมดเรียบร้อย',
      `อัปเดตหมายเลขบิลจำนวน ${entries.length} ออเดอร์ลงฐานข้อมูลแล้ว`
    );
    return true;
  };

  // Delete Order Handler (with ConfirmModal and Google Sheets sync)
  const handleDeleteOrder = (order: Order) => {
    if (!hasPermission(currentUser, 'orders:delete', roleList)) {
      showToast('error', 'ไม่มีสิทธิ์ดำเนินการ', 'บัญชีของคุณไม่มีสิทธิ์ลบออเดอร์');
      return;
    }

    setConfirmDialog({
      isOpen: true,
      title: `ยืนยันการลบออเดอร์ ${order.orderNumber}`,
      message: `คุณต้องการลบออเดอร์ของ "${order.customerName}" (ยอด ฿${(order.netAmount || 0).toLocaleString()}) ใช่หรือไม่? การกระทำนี้ไม่สามารถกู้คืนได้`,
      confirmText: 'ลบออเดอร์',
      isDestructive: true,
      onConfirm: () => {
        setOrders((prev) => prev.filter((o) => o.id !== order.id));
        if (selectedOrderForDetail?.id === order.id) {
          setSelectedOrderForDetail(null);
        }
        playNotificationChime('success');
        showToast('success', 'ลบออเดอร์สำเร็จ', `ลบออเดอร์ ${order.orderNumber} เรียบร้อยแล้ว`);
        logAuditEvent({
          module: 'sales',
          action: 'DELETE',
          entityType: 'order',
          entityId: order.orderNumber || order.id,
          entityLabel: `${order.orderNumber} · ${order.customerName || '-'}`,
          summary: `ลบออเดอร์ ${order.orderNumber} ของ "${order.customerName || '-'}" (ยอด ฿${(order.netAmount || 0).toLocaleString()})`,
          source: 'OrderDetailModal',
        });
        setConfirmDialog((prev) => ({ ...prev, isOpen: false }));

        if (sheetsConfig?.spreadsheetId) {
          deleteOrderFromSheet(sheetsConfig, order)
            .then((ok) => {
              if (!ok) {
                showToast(
                  'error',
                  'ลบข้อมูลบน Sheets ไม่สำเร็จ',
                  `ไม่พบแถวของออเดอร์ ${order.orderNumber} บน Google Sheets`
                );
              }
            })
            .catch((err) => {
              console.warn('Delete order in sheet failed:', err);
              showToast(
                'error',
                'ซิงค์การลบบน Sheets ไม่สำเร็จ',
                err?.message || 'กรุณาตรวจสอบการเชื่อมต่อแล้วลองรีเฟรชข้อมูล'
              );
            });
        }
      },
    });
  };

  // Handle Save Expense (or Sales Mileage record)
  const handleSaveExpense = async (expense: import('./types').Expense) => {
    const isMileage = isSalesMileageRecord(expense);
    if (!hasPermission(currentUser, 'expenses:create', roleList)) {
      showToast(
        'error',
        'ไม่มีสิทธิ์ดำเนินการ',
        isMileage ? 'บัญชีของคุณไม่มีสิทธิ์บันทึกเลขไมล์' : 'บัญชีของคุณไม่มีสิทธิ์บันทึกค่าใช้จ่าย'
      );
      return false;
    }
    try {
      const taggedExpense: import('./types').Expense = {
        ...expense,
        warehouseId: normalizeWarehouseId(expense.warehouseId || activeWriteWarehouseId),
      };
      const salesSpreadsheetId = resolveDomainSpreadsheetId(sheetsConfig, 'sales');
      await syncExpenseToSheets(salesSpreadsheetId, taggedExpense);
      setExpenses((prev) => [taggedExpense, ...prev]);
      playNotificationChime('success');
      if (isMileage) {
        const distMsg =
          expense.endMileage !== undefined && expense.distance !== undefined
            ? `ไมล์ไป ${expense.startMileage?.toLocaleString() ?? '-'} → กลับ ${expense.endMileage.toLocaleString()} กม. (ระยะทาง ${expense.distance.toLocaleString()} กม.)`
            : `บันทึกเลขไมล์ไป ${expense.startMileage?.toLocaleString() ?? '-'} กม. เรียบร้อยแล้ว`;
        showToast('success', 'บันทึกเลขไมล์สำเร็จ', distMsg);
      } else {
        showToast(
          'success',
          'บันทึกค่าใช้จ่ายสำเร็จ',
          `บันทึก${expense.expenseType} ฿${(expense.amount || 0).toLocaleString()} เรียบร้อยแล้ว`
        );
      }
      logAuditEvent({
        module: 'sales',
        action: 'CREATE',
        entityType: isMileage ? 'sales_mileage' : 'expense',
        entityId: expense.id,
        entityLabel: `${expense.expenseType} (${expense.date || '-'})`,
        summary: isMileage
          ? `บันทึกเลขไมล์ ไป ${expense.startMileage ?? '-'} / กลับ ${expense.endMileage ?? '-'} กม. (${expense.date || '-'})`
          : `บันทึกค่าใช้จ่าย "${expense.expenseType}" จำนวน ฿${(expense.amount || 0).toLocaleString()}`,
        source: isMileage ? 'SalesMileageView' : 'ExpenseManagementView',
      });
      return true;
    } catch (err: any) {
      console.error('Error saving expense:', err);
      showToast(
        'error',
        isMileage ? 'บันทึกเลขไมล์ไม่สำเร็จ' : 'บันทึกค่าใช้จ่ายไม่สำเร็จ',
        err.message || 'เกิดข้อผิดพลาดในการบันทึกข้อมูล'
      );
      return false;
    }
  };

  // Handle Update Expense (or Close/Edit Sales Mileage record)
  const handleUpdateExpense = async (expense: import('./types').Expense) => {
    const isMileage = isSalesMileageRecord(expense);
    const prevExpense = expenses.find((e) => e.id === expense.id);
    const isSelfClosingMileageTrip =
      isMileage &&
      prevExpense !== undefined &&
      prevExpense.endMileage === undefined &&
      expense.endMileage !== undefined &&
      matchesStaffRecordIdentity(currentUser, {
        id: prevExpense.salespersonId,
        name: prevExpense.salespersonName,
      });

    const allowedToUpdate =
      hasPermission(currentUser, 'expenses:edit', roleList) ||
      (isSelfClosingMileageTrip && hasPermission(currentUser, 'expenses:create', roleList));

    if (!allowedToUpdate) {
      showToast(
        'error',
        'ไม่มีสิทธิ์ดำเนินการ',
        isMileage
          ? 'บัญชีของคุณไม่มีสิทธิ์แก้ไขรายการเลขไมล์'
          : 'บัญชีของคุณไม่มีสิทธิ์แก้ไขรายการค่าใช้จ่าย'
      );
      return false;
    }
    try {
      const salesSpreadsheetId = resolveDomainSpreadsheetId(sheetsConfig, 'sales');
      await updateExpenseInSheet(salesSpreadsheetId, expense);
      setExpenses((prev) => prev.map((e) => (e.id === expense.id ? expense : e)));
      playNotificationChime('success');
      if (isMileage) {
        const title = isSelfClosingMileageTrip ? 'บันทึกเลขไมล์กลับสำเร็จ' : 'อัปเดตเลขไมล์สำเร็จ';
        const msg =
          expense.endMileage !== undefined && expense.distance !== undefined
            ? `ไมล์ไป ${expense.startMileage?.toLocaleString() ?? '-'} → กลับ ${expense.endMileage.toLocaleString()} กม. (ระยะทางรวม ${expense.distance.toLocaleString()} กม.)`
            : `อัปเดตเลขไมล์ไป ${expense.startMileage?.toLocaleString() ?? '-'} กม. เรียบร้อยแล้ว`;
        showToast('success', title, msg);
      } else {
        showToast(
          'success',
          'อัปเดตค่าใช้จ่ายสำเร็จ',
          `อัปเดต ${expense.expenseType} ฿${(expense.amount || 0).toLocaleString()} เรียบร้อยแล้ว`
        );
      }
      logAuditEvent({
        module: 'sales',
        action: 'UPDATE',
        entityType: isMileage ? 'sales_mileage' : 'expense',
        entityId: expense.id,
        entityLabel: `${expense.expenseType} (${expense.date || '-'})`,
        summary: isMileage
          ? `อัปเดตเลขไมล์ ไป ${expense.startMileage ?? '-'} → กลับ ${expense.endMileage ?? '-'} กม. (ระยะทาง ${expense.distance ?? 0} กม.)`
          : `แก้ไขค่าใช้จ่าย "${expense.expenseType}" จำนวน ฿${(expense.amount || 0).toLocaleString()}`,
        changes: computeAuditDiff(prevExpense as any, expense as any, [
          'expenseType',
          'amount',
          'date',
          'startMileage',
          'endMileage',
          'distance',
          'note',
        ]),
        source: isMileage ? 'SalesMileageView' : 'ExpenseManagementView',
      });
      return true;
    } catch (err: any) {
      console.error('Error updating expense:', err);
      showToast(
        'error',
        isMileage ? 'อัปเดตเลขไมล์ไม่สำเร็จ' : 'อัปเดตค่าใช้จ่ายไม่สำเร็จ',
        err.message || 'เกิดข้อผิดพลาดในการอัปเดตข้อมูล'
      );
      return false;
    }
  };

  // Handle Delete Expense (or Sales Mileage record)
  const handleDeleteExpense = (expense: import('./types').Expense) => {
    const isMileage = isSalesMileageRecord(expense);
    if (!hasPermission(currentUser, 'expenses:delete', roleList)) {
      showToast(
        'error',
        'ไม่มีสิทธิ์ดำเนินการ',
        isMileage ? 'บัญชีของคุณไม่มีสิทธิ์ลบรายการเลขไมล์' : 'บัญชีของคุณไม่มีสิทธิ์ลบรายการค่าใช้จ่าย'
      );
      return;
    }

    setConfirmDialog({
      isOpen: true,
      title: isMileage ? 'ยืนยันการลบรายการบันทึกเลขไมล์' : 'ยืนยันการลบรายการค่าใช้จ่าย',
      message: isMileage
        ? `คุณต้องการลบบันทึกเลขไมล์วันที่ ${expense.date} (${expense.salespersonName}) ใช่หรือไม่?`
        : `คุณต้องการลบรายการ "${expense.expenseType}" จำนวน ฿${(expense.amount || 0).toLocaleString()} ใช่หรือไม่?`,
      confirmText: isMileage ? 'ลบบันทึกเลขไมล์' : 'ลบค่าใช้จ่าย',
      isDestructive: true,
      onConfirm: () => {
        setExpenses((prev) => prev.filter((e) => e.id !== expense.id));
        playNotificationChime('success');
        showToast(
          'success',
          isMileage ? 'ลบบันทึกเลขไมล์สำเร็จ' : 'ลบค่าใช้จ่ายสำเร็จ',
          isMileage
            ? `ลบบันทึกเลขไมล์วันที่ ${expense.date} เรียบร้อยแล้ว`
            : `ลบรายการ ${expense.expenseType} เรียบร้อยแล้ว`
        );
        logAuditEvent({
          module: 'sales',
          action: 'DELETE',
          entityType: isMileage ? 'sales_mileage' : 'expense',
          entityId: expense.id,
          entityLabel: `${expense.expenseType} (${expense.date || '-'})`,
          summary: isMileage
            ? `ลบบันทึกเลขไมล์วันที่ ${expense.date || '-'}`
            : `ลบค่าใช้จ่าย "${expense.expenseType}" จำนวน ฿${(expense.amount || 0).toLocaleString()}`,
          source: isMileage ? 'SalesMileageView' : 'ExpenseManagementView',
        });
        setConfirmDialog((prev) => ({ ...prev, isOpen: false }));

        const salesSpreadsheetId = resolveDomainSpreadsheetId(sheetsConfig, 'sales');
        deleteExpenseFromSheet(salesSpreadsheetId, expense.id)
          .then((deletedCount) => {
            if (!deletedCount) {
              showToast('error', 'ลบข้อมูลบนระบบไม่สำเร็จ', 'ไม่พบรายการนี้ในฐานข้อมูล');
            }
          })
          .catch((err) => {
            console.warn('Delete expense in sheet failed:', err);
            showToast('error', 'ซิงค์การลบข้อมูลไม่สำเร็จ', err?.message || 'กรุณาตรวจสอบการเชื่อมต่อ');
          });
      },
    });
  };

  // Background Sync Queue for instant optimistic Customer & Check-In saves
  const [pendingSyncJobs, setPendingSyncJobs] = useState<PendingSyncJob[]>(() => {
    try {
      const raw = localStorage.getItem(PENDING_SYNC_QUEUE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return parsed.map((job: PendingSyncJob) =>
            job.status === 'syncing' ? { ...job, status: 'pending' } : job
          );
        }
      }
    } catch {
      // ignore corrupted queue storage
    }
    return [];
  });
  const pendingSyncJobsRef = useRef<PendingSyncJob[]>(pendingSyncJobs);
  const syncWorkerRunningRef = useRef(false);

  const updatePendingSyncJobs = useCallback(
    (updater: (prev: PendingSyncJob[]) => PendingSyncJob[]) => {
      setPendingSyncJobs((prev) => {
        const next = updater(prev);
        pendingSyncJobsRef.current = next;
        return next;
      });
    },
    []
  );

  useEffect(() => {
    pendingSyncJobsRef.current = pendingSyncJobs;
    try {
      if (pendingSyncJobs.length === 0) {
        localStorage.removeItem(PENDING_SYNC_QUEUE_KEY);
      } else {
        localStorage.setItem(PENDING_SYNC_QUEUE_KEY, JSON.stringify(pendingSyncJobs));
      }
    } catch {
      // localStorage quota exceeded (e.g., pending base64 photo) — keep safely in memory queue
    }
  }, [pendingSyncJobs]);

  const enqueueSyncJob = useCallback((job: PendingSyncJob) => {
    updatePendingSyncJobs((prev) => {
      // Coalesce if same customer ID is edited again while still pending
      if (job.kind === 'customer' && job.payload.id) {
        const filtered = prev.filter(
          (item) =>
            !(
              item.kind === 'customer' &&
              item.payload.id === job.payload.id &&
              item.status !== 'syncing'
            )
        );
        return [...filtered, job];
      }
      return [...prev, job];
    });
  }, [updatePendingSyncJobs]);

  const handleRetryFailedSyncJobs = useCallback(() => {
    updatePendingSyncJobs((prev) =>
      prev.map((j) =>
        j.status === 'failed' ? { ...j, status: 'pending', error: undefined } : j
      )
    );
  }, [updatePendingSyncJobs]);

  // Auto-retry failed jobs as soon as network connectivity returns
  useEffect(() => {
    const handleOnline = () => {
      updatePendingSyncJobs((prev) => {
        if (!prev.some((j) => j.status === 'failed')) return prev;
        return prev.map((j) =>
          j.status === 'failed' ? { ...j, status: 'pending', error: undefined } : j
        );
      });
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [updatePendingSyncJobs]);

  // Background queue processor: resolves photos in parallel (reusing pre-uploads) & syncs to Sheets
  useEffect(() => {
    const spreadsheetId = resolveDomainSpreadsheetId(sheetsConfig, 'sales');
    if (!spreadsheetId) return;
    if (syncWorkerRunningRef.current) return;
    const nextPending = pendingSyncJobs.find((j) => j.status === 'pending');
    if (!nextPending) return;

    syncWorkerRunningRef.current = true;
    const attemptedInRun = new Set<string>();

    const runQueue = async () => {
      try {
        while (true) {
          const targetJob = pendingSyncJobsRef.current.find(
            (j) => j.status === 'pending' && !attemptedInRun.has(j.jobId)
          );
          if (!targetJob) break;
          attemptedInRun.add(targetJob.jobId);

          updatePendingSyncJobs((prev) =>
            prev.map((j) =>
              j.jobId === targetJob.jobId ? { ...j, status: 'syncing', error: undefined } : j
            )
          );

          try {
            if (targetJob.kind === 'customer') {
              const rawPhotos = Array.isArray(targetJob.payload.photoUrls)
                ? targetJob.payload.photoUrls.slice(0, 3)
                : [];
              // Resolve/upload all pending storefront photos in PARALLEL (reuses in-flight pre-uploads!)
              const resolvedPhotos = await Promise.all(
                rawPhotos.map((url, idx) =>
                  url && url.startsWith('data:')
                    ? resolveStorePhotoUrl(url, targetJob.payload.name, idx + 1)
                    : Promise.resolve(url)
                )
              );

              const finalCustomer: Customer = {
                ...targetJob.payload,
                photoUrls: resolvedPhotos,
                syncedToSheets: true,
              };

              const savedMeta = await saveCustomerToSheet(spreadsheetId, finalCustomer, {
                isNew: targetJob.isNew,
                originalName: targetJob.originalName,
                originalPhone: targetJob.originalPhone,
              });

              const syncedCustomer: Customer = {
                ...finalCustomer,
                id: savedMeta.id || finalCustomer.id,
                sheetsRowIndex: savedMeta.sheetsRowIndex ?? finalCustomer.sheetsRowIndex,
                syncedToSheets: true,
              };

              // Replace temporary local base64 previews with final Google Drive links & canonical Sheet row index/ID
              setCustomers((prev) => {
                const updated = prev.map((c) =>
                  c.id === targetJob.payload.id || c.id === syncedCustomer.id
                    ? { ...c, ...syncedCustomer }
                    : c
                );
                // Deduplicate in case sheet upsert merged into an already-existing customer ID
                const seen = new Set<string>();
                return updated.filter((c) => {
                  if (!c.id) return true;
                  if (seen.has(c.id)) return false;
                  seen.add(c.id);
                  return true;
                });
              });
              setSavedCustomerSuccessPopup((prev) =>
                prev &&
                (prev.customer.id === targetJob.payload.id || prev.customer.id === syncedCustomer.id)
                  ? { ...prev, customer: syncedCustomer }
                  : prev
              );
            } else if (targetJob.kind === 'checkin') {
              const rawPhoto = targetJob.payload.photoUrl || '';
              const resolvedPhotoUrl =
                rawPhoto && rawPhoto.startsWith('data:')
                  ? await resolveCheckInPhotoUrl(rawPhoto, {
                      storeName: targetJob.payload.storeName,
                      salespersonName: targetJob.payload.salespersonName,
                      date: new Date(targetJob.payload.createdAt || Date.now()),
                    })
                  : rawPhoto;

              const finalCheckIn: StoreCheckIn = {
                ...targetJob.payload,
                photoUrl: resolvedPhotoUrl,
                syncedToSheets: true,
              };

              await syncCheckInToSheets(spreadsheetId, finalCheckIn);

              // Update check-in in state with Drive URL + synced flag
              setCheckIns((prev) =>
                prev.map((ci) => (ci.id === finalCheckIn.id ? finalCheckIn : ci))
              );
            }

            // Job completed -> remove from pending queue
            updatePendingSyncJobs((prev) => prev.filter((j) => j.jobId !== targetJob.jobId));
          } catch (err: any) {
            console.warn(`Background sync failed [${targetJob.kind}]:`, err);
            updatePendingSyncJobs((prev) =>
              prev.map((j) =>
                j.jobId === targetJob.jobId
                  ? {
                      ...j,
                      status: 'failed',
                      error: err?.message || 'การเชื่อมต่อขัดข้อง',
                    }
                  : j
              )
            );
          }
        }
      } finally {
        syncWorkerRunningRef.current = false;
      }
    };

    runQueue();
  }, [pendingSyncJobs, sheetsConfig?.spreadsheetId, sheetsConfig?.salesSpreadsheetId, updatePendingSyncJobs]);

  // Handle Save Check-in (Optimistic instant save + background Drive upload & Sheets sync)
  const handleSaveCheckIn = async (checkIn: StoreCheckIn) => {
    if (!hasPermission(currentUser, 'checkin:create', roleList)) {
      showToast('error', 'ไม่มีสิทธิ์ดำเนินการ', 'บัญชีของคุณไม่มีสิทธิ์บันทึกการเช็คอิน');
      return false;
    }
    const optimisticCheckIn: StoreCheckIn = {
      ...checkIn,
      warehouseId: normalizeWarehouseId(checkIn.warehouseId || activeWriteWarehouseId),
      syncedToSheets: !sheetsConfig?.spreadsheetId,
    };

    setCheckIns((prev) => [optimisticCheckIn, ...prev]);
    void publishNotificationToSupabase(
      buildCheckInNotificationPayload(optimisticCheckIn, currentUser)
    );
    playNotificationChime('success');
    showToast(
      'success',
      'บันทึกการเช็คอินสำเร็จ',
      `เช็คอินร้าน "${checkIn.storeName || checkIn.customerName || 'ร้านค้า'}" เรียบร้อยแล้ว`
    );
    logAuditEvent({
      module: 'sales',
      action: 'CREATE',
      entityType: 'checkin',
      entityId: checkIn.id,
      entityLabel: checkIn.storeName || checkIn.customerName || 'ร้านค้า',
      summary: `เช็คอินร้าน "${checkIn.storeName || checkIn.customerName || 'ร้านค้า'}"${checkIn.routeStatus ? ` (${checkIn.routeStatus})` : ''}`,
      source: 'StoreCheckInView',
    });

    if (sheetsConfig?.spreadsheetId) {
      enqueueSyncJob({
        jobId: `sync-chk-${checkIn.id}-${Date.now()}`,
        kind: 'checkin',
        label: `เช็คอิน: ${checkIn.storeName || 'ร้านค้า'}`,
        payload: optimisticCheckIn,
        status: 'pending',
        createdAt: Date.now(),
      });
    }

    return true;
  };

  // Status Change Handler
  const handleUpdateStatus = (orderId: string, newStatus: OrderStatus) => {
    if (!hasAnyPermission(currentUser, ['orders:update_status', 'logistics:edit'], roleList)) {
      showToast('error', 'ไม่มีสิทธิ์ดำเนินการ', 'บัญชีของคุณไม่มีสิทธิ์เปลี่ยนสถานะออเดอร์');
      return;
    }
    const targetOrder = orders.find((o) => o.id === orderId);
    if (!targetOrder) return;

    if (newStatus === 'cancelled') {
      setConfirmDialog({
        isOpen: true,
        title: 'ยืนยันการยกเลิกออเดอร์',
        message: `คุณต้องการยกเลิกออเดอร์ ${targetOrder.orderNumber} ของลูกค้า ${targetOrder.customerName} หรือไม่?`,
        confirmText: 'ยกเลิกออเดอร์',
        isDestructive: true,
        onConfirm: () => {
          executeStatusUpdate(orderId, 'cancelled');
          setConfirmDialog((prev) => ({ ...prev, isOpen: false }));
        },
      });
      return;
    }

    executeStatusUpdate(orderId, newStatus);
  };

  const executeStatusUpdate = (orderId: string, newStatus: OrderStatus) => {
    setOrders((prev) =>
      prev.map((o) => (o.id === orderId ? { ...o, status: newStatus } : o))
    );

    if (selectedOrderForDetail && selectedOrderForDetail.id === orderId) {
      setSelectedOrderForDetail((prev) => (prev ? { ...prev, status: newStatus } : null));
    }

    playNotificationChime('success');
    showToast('info', 'อัปเดตสถานะสำเร็จ', `เปลี่ยนสถานะเป็น: ${getStatusLabelThai(newStatus)}`);

    // Update in Google Sheets if connected
    const ord = orders.find((o) => o.id === orderId);
    if (ord) {
      logAuditEvent({
        module: 'sales',
        action: 'STATUS_CHANGE',
        entityType: 'order',
        entityId: ord.orderNumber || ord.id,
        entityLabel: `${ord.orderNumber} · ${ord.customerName || '-'}`,
        summary: `เปลี่ยนสถานะออเดอร์ ${ord.orderNumber} จาก "${getStatusLabelThai(ord.status)}" → "${getStatusLabelThai(newStatus)}"`,
        changes: {
          status: {
            before: getStatusLabelThai(ord.status),
            after: getStatusLabelThai(newStatus),
          },
        },
        source: 'OrderList',
      });
    }
    if (ord && newStatus === 'completed') {
      void publishNotificationToSupabase(
        buildSalesOrderCompletedNotificationPayload({ ...ord, status: 'completed' }, currentUser)
      );
    }
    if (ord && sheetsConfig?.spreadsheetId) {
      if (isStoredInOnlinePlanOrder(ord)) {
        // Both Sales Motocycle & Sales Preorder orders stored in Total_DB_Online update exclusively there
        const onlineOpsId = resolveDomainSpreadsheetId(sheetsConfig, 'onlineOps');
        if (onlineOpsId) {
          syncOnlineDeliveryPlanStatusFromSalesOrder(
            onlineOpsId,
            ord,
            newStatus,
            currentUser?.name || 'ทีมขาย'
          ).catch((e) =>
            console.warn('Sync sales order status to Total_DB_Online failed:', e)
          );
        }
      } else {
        // Legacy historical Preorder order that exists only in Total_DB_Sales -> Orders
        updateOrderStatusInSheet(sheetsConfig, ord, newStatus).catch((e) =>
          console.warn('Update legacy order status in sheet failed:', e)
        );
      }
    }
  };

  // Pull orders, catalog products, staff, customers, and logistics tables from their respective domain Google Sheets
  const handleRefreshFromSheets = useCallback(async () => {
    if (!sheetsConfig?.spreadsheetId) {
      throw new Error('ยังไม่ได้กำหนด Google Spreadsheet ID');
    }

    setIsLoadingData(true);
    try {
      // Pull latest shared Apps Script URL, domain Sheet IDs & Drive folder IDs from Google Sheets
      await syncSharedConfigFromCloud(sheetsConfig);

      const coreId = resolveDomainSpreadsheetId(sheetsConfig, 'core');
      const salesId = resolveDomainSpreadsheetId(sheetsConfig, 'sales');
      const logisticsId = resolveDomainSpreadsheetId(sheetsConfig, 'logistics');
      const onlineOpsId = resolveDomainSpreadsheetId(sheetsConfig, 'onlineOps');

      const canAccessSalesTables = hasAnyPermission(
        currentUser,
        [
          'dashboard:view',
          'orders:view',
          'customers:view',
          'checkin:view',
          'expenses:view',
          'hired_vehicles:view',
        ],
        roleList
      );
      const canAccessLogisticsTables = hasAnyPermission(
        currentUser,
        [
          'logistics_dashboard:view',
          'logistics:view',
          'fleet_vehicles:view',
          'deposits:view',
          'hired_vehicles:view',
          'hired_transfer_slips:view',
          'maintenance:view',
          'driver_jobs:view',
        ],
        roleList
      );
      const canAccessCallPlanSchedules =
        canAccessLogisticsTables ||
        hasPermission(currentUser, 'customers:view', roleList);

      let fetchedOrders: Order[] | null = null;
      let fetchedProducts: Product[] | null = null;
      let fetchedUsers: StaffUser[] | null = null;
      let fetchedRoles: RoleDefinition[] | null = null;
      let fetchedCustomers: Customer[] | null = null;
      let fetchedRoutes: Route[] | null = null;
      let fetchedCheckIns: StoreCheckIn[] | null = null;
      let fetchedExpenses: Expense[] | null = null;
      let fetchedDeposits: DepositRecord[] | null = null;
      let fetchedHired: HiredVehicleTripRecord[] | null = null;
      let fetchedMaintenance: VehicleMaintenanceRecord[] | null = null;
      let fetchedFleet: FleetVehicle[] | null = null;
      let fetchedDaily: Record<string, DailyRouteSchedule> | null = null;
      let fetchedHist: RouteScheduleHistoryEntry[] | null = null;
      let fetchedPartnerDeductions: PartnerDepositDeduction[] | null = null;
      let fetchedPartnerWithdrawals: PartnerDepositWithdrawal[] | null = null;
      let fetchedPartnerLoans: PartnerCompanyLoan[] | null = null;
      let fetchedPartnerLoanRepayments: PartnerLoanRepayment[] | null = null;
      let fetchedPartnerLoanTablesMissing = false;

      let useSupabaseOnlineOpsRefresh = false;
      let useSupabaseSalesRefresh = false;
      let usedCustomerDeltaRefresh = false;
      let existingCustomerIdsRefresh: Set<string> | null = null;
      let skipLazyRefreshFallback = false;

      try {
        const [useSupabaseCore, useSupabaseSales, useSupabaseLogistics, onlineOpsActive] =
          await Promise.all([
            isSupabaseCorePrimaryActive(),
            isSupabaseSalesPrimaryActive(),
            isSupabaseLogisticsPrimaryActive(),
            isSupabaseOnlineOpsPrimaryActive(),
          ]);
        useSupabaseOnlineOpsRefresh = onlineOpsActive;
        useSupabaseSalesRefresh = useSupabaseSales;
        setSalesRealtimeReady(useSupabaseSales && canAccessSalesTables);
        setLogisticsRealtimeReady(
          useSupabaseLogistics && (canAccessLogisticsTables || canAccessCallPlanSchedules)
        );
        const shouldFetchCoreBulkFromSheets =
          !useSupabaseCore ||
          (!useSupabaseSales && canAccessSalesTables && salesId === coreId) ||
          (!useSupabaseLogistics &&
            (canAccessLogisticsTables || canAccessCallPlanSchedules) &&
            logisticsId === coreId);
        const shouldFetchSalesBulk = !useSupabaseSales && canAccessSalesTables && salesId !== coreId;
        const shouldFetchLogisticsBulk =
          !useSupabaseLogistics &&
          (canAccessLogisticsTables || canAccessCallPlanSchedules) &&
          logisticsId !== coreId &&
          logisticsId !== salesId;

        const refreshSyncStartIso = new Date().toISOString();
        const refreshAuthoritativeOpts =
          salesHistoryMode === 'all_history'
            ? { includeAllHistory: true }
            : { daysBack: DEFAULT_SALES_HISTORY_DAYS };
        const canDeltaRefreshCustomers =
          useSupabaseSales &&
          Boolean(lastSalesSyncIsoRef.current) &&
          customersSnapshotRef.current.length > 0;
        const loadedLazySet = loadedLazyDomainsRef.current;

        const [
          coreBulk,
          salesBulkRaw,
          logisticsBulkRaw,
          sbUsers,
          sbRoles,
          sbProducts,
          sbRoutes,
          sbOrders,
          sbCustomers,
          sbCustomerIds,
          sbCheckIns,
          sbExpenses,
          sbDeposits,
          sbHired,
          sbMaintenance,
          sbFleet,
          sbPartnerDeposits,
          sbDailySchedules,
          sbRouteHistory,
        ] = await Promise.all([
          shouldFetchCoreBulkFromSheets
            ? fetchAllDataBulk(coreId, sheetsConfig.sheetName)
            : Promise.resolve(null),
          shouldFetchSalesBulk
            ? fetchAllDataBulk(salesId, sheetsConfig.sheetName).catch((err) => {
                console.warn('[Refresh] Sales DB bulk fetch warning:', err);
                return null;
              })
            : Promise.resolve(null),
          shouldFetchLogisticsBulk
            ? fetchAllDataBulk(logisticsId).catch((err) => {
                console.warn('[Refresh] Logistics DB bulk fetch warning:', err);
                return null;
              })
            : Promise.resolve(null),
          useSupabaseCore ? fetchUsersFromSupabase().catch(() => null) : Promise.resolve(null),
          useSupabaseCore ? fetchRolesFromSupabase().catch(() => null) : Promise.resolve(null),
          useSupabaseCore ? fetchProductsFromSupabase().catch(() => null) : Promise.resolve(null),
          useSupabaseCore ? fetchRoutesFromSupabase().catch(() => null) : Promise.resolve(null),
          useSupabaseSales && canAccessSalesTables
            ? fetchOrdersFromSupabase(refreshAuthoritativeOpts).catch(() => null)
            : Promise.resolve(null),
          useSupabaseSales && canAccessSalesTables
            ? fetchCustomersFromSupabase(
                canDeltaRefreshCustomers
                  ? { updatedAfterIso: lastSalesSyncIsoRef.current || undefined }
                  : undefined
              ).catch(() => null)
            : Promise.resolve(null),
          useSupabaseSales && canAccessSalesTables && canDeltaRefreshCustomers
            ? fetchExistingCustomerIdsFromSupabase().catch(() => null)
            : Promise.resolve(null),
          useSupabaseSales && canAccessSalesTables
            ? fetchCheckInsFromSupabase(refreshAuthoritativeOpts).catch(() => null)
            : Promise.resolve(null),
          useSupabaseSales && canAccessSalesTables
            ? fetchExpensesFromSupabase(refreshAuthoritativeOpts).catch(() => null)
            : Promise.resolve(null),
          useSupabaseSales && (canAccessSalesTables || canAccessLogisticsTables)
            ? fetchDepositsFromSupabase(refreshAuthoritativeOpts).catch(() => null)
            : Promise.resolve(null),
          useSupabaseLogistics && canAccessLogisticsTables && loadedLazySet.has('hiredTrips')
            ? fetchHiredVehicleTripsFromSupabase().catch(() => null)
            : Promise.resolve(null),
          useSupabaseLogistics && canAccessLogisticsTables && loadedLazySet.has('maintenance')
            ? fetchMaintenanceFromSupabase().catch(() => null)
            : Promise.resolve(null),
          useSupabaseLogistics && canAccessLogisticsTables && loadedLazySet.has('fleet')
            ? fetchFleetVehiclesFromSupabase().catch(() => null)
            : Promise.resolve(null),
          useSupabaseLogistics && canAccessLogisticsTables && loadedLazySet.has('partnerDeposits')
            ? fetchPartnerDepositDataFromSupabase().catch(() => null)
            : Promise.resolve(null),
          useSupabaseLogistics && canAccessCallPlanSchedules
            ? fetchDailyRouteSchedulesFromSupabase().catch(() => null)
            : Promise.resolve(null),
          useSupabaseLogistics && canAccessCallPlanSchedules && loadedLazySet.has('routeHistory')
            ? fetchRouteScheduleHistoryFromSupabase().catch(() => null)
            : Promise.resolve(null),
        ]);

        if (useSupabaseSales && canAccessSalesTables) {
          if (canDeltaRefreshCustomers) {
            usedCustomerDeltaRefresh = true;
            if (sbCustomerIds instanceof Set) {
              existingCustomerIdsRefresh = sbCustomerIds;
            }
          }
          if (Array.isArray(sbOrders) || Array.isArray(sbCustomers)) {
            lastSalesSyncIsoRef.current = refreshSyncStartIso;
            writeSalesDeltaWatermark(refreshSyncStartIso);
          }
        }
        if (useSupabaseLogistics) {
          skipLazyRefreshFallback = true;
        }

        const salesBulk = salesId === coreId ? coreBulk : salesBulkRaw;
        const logisticsBulk =
          logisticsId === coreId
            ? coreBulk
            : logisticsId === salesId
              ? salesBulk
              : logisticsBulkRaw;

        if (
          !useSupabaseCore &&
          !useSupabaseSales &&
          !useSupabaseLogistics &&
          !coreBulk &&
          !salesBulk &&
          !logisticsBulk
        ) {
          throw new Error('Bulk fetch failed or unsupported');
        }

        if (useSupabaseCore) {
          if (Array.isArray(sbUsers)) fetchedUsers = sbUsers;
          if (Array.isArray(sbRoles)) fetchedRoles = sbRoles;
          if (Array.isArray(sbProducts)) fetchedProducts = sbProducts;
          if (Array.isArray(sbRoutes)) fetchedRoutes = sbRoutes;
        } else if (coreBulk) {
          if (coreBulk.hasUsers) fetchedUsers = coreBulk.users;
          if (Array.isArray(coreBulk.roles)) fetchedRoles = coreBulk.roles;
          if (coreBulk.hasProducts) fetchedProducts = coreBulk.products;
          if (coreBulk.hasRoutes) fetchedRoutes = coreBulk.routes;
        }
        if (useSupabaseSales) {
          if (Array.isArray(sbOrders)) fetchedOrders = sbOrders;
          if (Array.isArray(sbCustomers)) fetchedCustomers = sbCustomers;
          if (Array.isArray(sbCheckIns)) fetchedCheckIns = sbCheckIns;
          if (Array.isArray(sbExpenses)) fetchedExpenses = sbExpenses;
          if (Array.isArray(sbDeposits)) fetchedDeposits = sbDeposits;
        } else if (canAccessSalesTables) {
          if (salesBulk?.hasOrders) fetchedOrders = salesBulk.orders;
          else if (coreBulk?.hasOrders) fetchedOrders = coreBulk.orders;

          if (salesBulk?.hasCustomers) fetchedCustomers = salesBulk.customers;
          else if (coreBulk?.hasCustomers) fetchedCustomers = coreBulk.customers;

          if (Array.isArray(salesBulk?.checkIns)) fetchedCheckIns = salesBulk.checkIns;
          else if (Array.isArray(coreBulk?.checkIns)) fetchedCheckIns = coreBulk.checkIns;

          if (Array.isArray(salesBulk?.expenses)) fetchedExpenses = salesBulk.expenses;
          else if (Array.isArray(coreBulk?.expenses)) fetchedExpenses = coreBulk.expenses;

          if (Array.isArray(salesBulk?.deposits)) fetchedDeposits = salesBulk.deposits;
          else if (Array.isArray(coreBulk?.deposits)) fetchedDeposits = coreBulk.deposits;
        }
        if (useSupabaseLogistics) {
          if (Array.isArray(sbHired)) fetchedHired = sbHired;
          if (Array.isArray(sbMaintenance)) fetchedMaintenance = sbMaintenance;
          if (Array.isArray(sbFleet)) fetchedFleet = sbFleet;
          if (sbPartnerDeposits) {
            fetchedPartnerDeductions = sbPartnerDeposits.deductions;
            fetchedPartnerWithdrawals = sbPartnerDeposits.withdrawals;
            fetchedPartnerLoanTablesMissing = Boolean(sbPartnerDeposits.loanTablesMissing);
            if (!sbPartnerDeposits.loanTablesMissing) {
              fetchedPartnerLoans = sbPartnerDeposits.loans || [];
              fetchedPartnerLoanRepayments = sbPartnerDeposits.loanRepayments || [];
            }
          }
          if (sbDailySchedules && typeof sbDailySchedules === 'object') {
            fetchedDaily = sbDailySchedules;
          }
          if (Array.isArray(sbRouteHistory)) fetchedHist = sbRouteHistory;
        } else {
          if (canAccessLogisticsTables) {
            if (Array.isArray(logisticsBulk?.hiredVehicles)) fetchedHired = logisticsBulk.hiredVehicles;
            else if (Array.isArray(coreBulk?.hiredVehicles)) fetchedHired = coreBulk.hiredVehicles;

            if (Array.isArray(logisticsBulk?.maintenanceRecords)) fetchedMaintenance = logisticsBulk.maintenanceRecords;
            else if (Array.isArray(coreBulk?.maintenanceRecords)) fetchedMaintenance = coreBulk.maintenanceRecords;

            if (Array.isArray(logisticsBulk?.fleetVehicles)) fetchedFleet = logisticsBulk.fleetVehicles;
            else if (Array.isArray(coreBulk?.fleetVehicles)) fetchedFleet = coreBulk.fleetVehicles;

            if (Array.isArray(logisticsBulk?.partnerDepositDeductions)) {
              fetchedPartnerDeductions = logisticsBulk.partnerDepositDeductions;
            } else if (Array.isArray(coreBulk?.partnerDepositDeductions)) {
              fetchedPartnerDeductions = coreBulk.partnerDepositDeductions;
            }

            if (Array.isArray(logisticsBulk?.partnerDepositWithdrawals)) {
              fetchedPartnerWithdrawals = logisticsBulk.partnerDepositWithdrawals;
            } else if (Array.isArray(coreBulk?.partnerDepositWithdrawals)) {
              fetchedPartnerWithdrawals = coreBulk.partnerDepositWithdrawals;
            }
          }
          if (canAccessCallPlanSchedules) {
            if (logisticsBulk?.dailySchedules && typeof logisticsBulk.dailySchedules === 'object') {
              fetchedDaily = logisticsBulk.dailySchedules;
            } else if (coreBulk?.dailySchedules && typeof coreBulk.dailySchedules === 'object') {
              fetchedDaily = coreBulk.dailySchedules;
            }
            if (Array.isArray(logisticsBulk?.routeScheduleHistory)) {
              fetchedHist = logisticsBulk.routeScheduleHistory;
            } else if (Array.isArray(coreBulk?.routeScheduleHistory)) {
              fetchedHist = coreBulk.routeScheduleHistory;
            }
          }
        }
      } catch (bulkErr: any) {
        if (
          bulkErr.message &&
          (bulkErr.message.includes('Failed to fetch') ||
            bulkErr.message === 'HTML_RESPONSE' ||
            bulkErr.message === 'GAS_HTML_LOGIN_REQUIRED' ||
            bulkErr.message === 'GAS_FAILED_TO_FETCH')
        ) {
          throw bulkErr; // Skip fallback if it's a network/CORS/HTML error
        }
      }

      // Per-tab fallback only for missing tables within authorized domains
      const isSalesMotocycleRefresh = currentUser?.role === 'sales_motorcycle';
      const [
        ordersRes,
        onlinePlanRes,
        productsRes,
        usersRes,
        rolesRes,
        customersRes,
        routesRes,
        checkInsRes,
        expensesRes,
        depositsRes,
        partnerDepositsRes,
        hiredRes,
        mntRes,
        fleetRes,
        dailyRes,
        histRes,
      ] = await Promise.allSettled([
        canAccessSalesTables && !isSalesMotocycleRefresh && !fetchedOrders
          ? fetchOrdersFromSheet(sheetsConfig)
          : Promise.resolve(fetchedOrders),
        canAccessSalesTables && (Boolean(onlineOpsId) || useSupabaseOnlineOpsRefresh)
          ? fetchPiggybackSalesDeliveryPlanFromSheet(onlineOpsId, {
              bypassCache: true,
              includeAllHistory: salesHistoryMode === 'all_history',
              daysBack: salesHistoryMode === 'all_history' ? undefined : DEFAULT_SALES_HISTORY_DAYS,
            })
          : Promise.resolve(null),
        !fetchedProducts ? fetchProductsFromSheet(coreId) : Promise.resolve(fetchedProducts),
        !fetchedUsers ? fetchUsersFromSheets(coreId) : Promise.resolve(fetchedUsers),
        !fetchedRoles ? fetchRolesFromSheets(coreId) : Promise.resolve(fetchedRoles),
        canAccessSalesTables && !fetchedCustomers ? fetchCustomersFromSheet(salesId) : Promise.resolve(fetchedCustomers),
        !fetchedRoutes ? fetchRoutesFromSheet(coreId) : Promise.resolve(fetchedRoutes),
        canAccessSalesTables && !fetchedCheckIns ? fetchCheckInsFromSheet(salesId) : Promise.resolve(fetchedCheckIns),
        canAccessSalesTables && !fetchedExpenses ? fetchExpensesFromSheet(salesId) : Promise.resolve(fetchedExpenses),
        (canAccessSalesTables || canAccessLogisticsTables) && !fetchedDeposits
          ? fetchDepositsFromSheet(salesId)
          : Promise.resolve(fetchedDeposits),
        !skipLazyRefreshFallback &&
        canAccessLogisticsTables &&
        (!fetchedPartnerDeductions || !fetchedPartnerWithdrawals)
          ? fetchPartnerDepositDataFromSheet(logisticsId)
          : skipLazyRefreshFallback && !fetchedPartnerDeductions
            ? Promise.resolve(null)
            : Promise.resolve({
                vehicles: [],
                deductions: fetchedPartnerDeductions || [],
                withdrawals: fetchedPartnerWithdrawals || [],
                loans: fetchedPartnerLoans,
                loanRepayments: fetchedPartnerLoanRepayments,
                loanTablesMissing: fetchedPartnerLoanTablesMissing,
              }),
        !skipLazyRefreshFallback && canAccessLogisticsTables && !fetchedHired
          ? fetchHiredVehicleTripsFromSheet(logisticsId)
          : Promise.resolve(fetchedHired),
        !skipLazyRefreshFallback && canAccessLogisticsTables && !fetchedMaintenance
          ? fetchMaintenanceFromSheet(logisticsId)
          : Promise.resolve(fetchedMaintenance),
        !skipLazyRefreshFallback && canAccessLogisticsTables && !fetchedFleet
          ? fetchFleetVehiclesFromSheet(logisticsId)
          : Promise.resolve(fetchedFleet),
        canAccessCallPlanSchedules && !fetchedDaily ? fetchDailyRouteSchedulesFromSheet(logisticsId) : Promise.resolve(fetchedDaily),
        !skipLazyRefreshFallback && canAccessCallPlanSchedules && !fetchedHist
          ? fetchRouteScheduleHistoryFromSheet(logisticsId)
          : Promise.resolve(fetchedHist),
      ]);

      const rawSalesOrders = ordersRes.status === 'fulfilled' && Array.isArray(ordersRes.value) ? ordersRes.value : null;
      const finalProducts = productsRes.status === 'fulfilled' && Array.isArray(productsRes.value) ? productsRes.value : null;
      const finalUsers = usersRes.status === 'fulfilled' && Array.isArray(usersRes.value) ? usersRes.value : null;
      const finalRoles = rolesRes.status === 'fulfilled' && Array.isArray(rolesRes.value) ? rolesRes.value : null;
      const finalCustomers = customersRes.status === 'fulfilled' && Array.isArray(customersRes.value) ? customersRes.value : null;
      const finalRoutes = routesRes.status === 'fulfilled' && Array.isArray(routesRes.value) ? routesRes.value : null;

      const onlineMcOrders =
        onlinePlanRes.status === 'fulfilled' && Array.isArray(onlinePlanRes.value)
          ? buildSalesOrdersFromOnlineDeliveryPlanRows(
              onlinePlanRes.value,
              finalProducts || products,
              finalUsers && finalUsers.length > 0 ? finalUsers : staffList
            )
          : null;
      const finalOrders = mergeOrdersWithOnlineMotocycle(
        rawSalesOrders,
        onlineMcOrders,
        currentUser?.role
      );

      if (finalRoles && finalRoles.length > 0) {
        const mergedRoles = mergeRolesWithDefaults(finalRoles);
        setActiveRolesRegistry(mergedRoles);
        setRoleList(mergedRoles);
      }
      const pendingOfflineRefreshJobs = readPendingOfflineJobs();
      const pendingRefreshCustomers = pendingOfflineRefreshJobs
        .filter((j): j is Extract<PendingSyncJob, { kind: 'customer' }> => j.kind === 'customer')
        .map((j) => j.payload);
      const pendingRefreshCheckIns = pendingOfflineRefreshJobs
        .filter((j): j is Extract<PendingSyncJob, { kind: 'checkin' }> => j.kind === 'checkin')
        .map((j) => j.payload);

      if (finalOrders !== null) {
        if (useSupabaseSalesRefresh && !isSalesMotocycleRefresh && rawSalesOrders === null && onlineMcOrders !== null) {
          setOrders((prev) => {
            const legacyOnly = prev.filter((o) => !isStoredInOnlinePlanOrder(o));
            return mergeOrdersWithOnlineMotocycle(legacyOnly, onlineMcOrders, currentUser?.role) || prev;
          });
        } else {
          setOrders(finalOrders);
        }
      }
      if (finalProducts) setProducts(finalProducts);
      if (finalUsers && finalUsers.length > 0) setStaffList(finalUsers);
      if (finalCustomers) {
        if (usedCustomerDeltaRefresh) {
          setCustomers((prev) => {
            const prunedPrev = existingCustomerIdsRefresh
              ? prev.filter((c) => {
                  const id = String(c.id || '').trim();
                  return !id || existingCustomerIdsRefresh!.has(id);
                })
              : prev;
            return sanitizeCustomerData(
              mergeRecordsByKey(
                prunedPrev,
                [...finalCustomers, ...pendingRefreshCustomers],
                (c) => String(c.id || c.name || '').trim()
              )
            );
          });
        } else {
          const combined =
            pendingRefreshCustomers.length > 0
              ? mergeRecordsByKey(
                  finalCustomers,
                  pendingRefreshCustomers,
                  (c) => String(c.id || c.name || '').trim()
                )
              : finalCustomers;
          setCustomers(sanitizeCustomerData(combined));
        }
      }
      if (finalRoutes) setRoutes(finalRoutes);
      if (checkInsRes.status === 'fulfilled' && Array.isArray(checkInsRes.value)) {
        const incomingCi = checkInsRes.value;
        if (pendingRefreshCheckIns.length > 0) {
          setCheckIns(
            mergeRecordsByKey(
              incomingCi,
              pendingRefreshCheckIns,
              (c) => String(c.id || '').trim(),
              (a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
            )
          );
        } else {
          setCheckIns(incomingCi);
        }
      }
      if (expensesRes.status === 'fulfilled' && Array.isArray(expensesRes.value)) {
        setExpenses(expensesRes.value);
      }
      if (depositsRes.status === 'fulfilled' && Array.isArray(depositsRes.value)) {
        setDeposits(depositsRes.value);
      }
      if (partnerDepositsRes.status === 'fulfilled' && partnerDepositsRes.value) {
        if (Array.isArray(partnerDepositsRes.value.deductions)) {
          setPartnerDepositDeductions(partnerDepositsRes.value.deductions);
        }
        if (Array.isArray(partnerDepositsRes.value.withdrawals)) {
          setPartnerDepositWithdrawals(partnerDepositsRes.value.withdrawals);
        }
        setPartnerLoanTablesMissing(Boolean(partnerDepositsRes.value.loanTablesMissing));
        if (!partnerDepositsRes.value.loanTablesMissing) {
          if (Array.isArray(partnerDepositsRes.value.loans)) {
            setPartnerCompanyLoans(partnerDepositsRes.value.loans);
          }
          if (Array.isArray(partnerDepositsRes.value.loanRepayments)) {
            setPartnerLoanRepayments(partnerDepositsRes.value.loanRepayments);
          }
        }
      }
      if (hiredRes.status === 'fulfilled' && Array.isArray(hiredRes.value)) {
        setHiredVehicles(hiredRes.value);
      }
      if (mntRes.status === 'fulfilled' && Array.isArray(mntRes.value)) {
        setMaintenanceRecords(mntRes.value);
      }
      if (fleetRes.status === 'fulfilled' && Array.isArray(fleetRes.value)) {
        setFleetVehicles(fleetRes.value);
      }
      if (dailyRes.status === 'fulfilled' && dailyRes.value && typeof dailyRes.value === 'object') {
        setDailySchedules(dailyRes.value);
      }
      if (histRes.status === 'fulfilled' && Array.isArray(histRes.value)) {
        setRouteScheduleHistory(histRes.value);
      }

      showToast(
        'success',
        'ซิงค์ข้อมูลสำเร็จ',
        usedCustomerDeltaRefresh
          ? `ออเดอร์ ${finalOrders?.length || 0} รายการ, สินค้า ${finalProducts?.length || 0} รายการ, ลูกค้า ${existingCustomerIdsRefresh?.size ?? customersSnapshotRef.current.length} ราย`
          : `ออเดอร์ ${finalOrders?.length || 0} รายการ, สินค้า ${finalProducts?.length || 0} รายการ, ลูกค้า ${finalCustomers?.length || 0} ราย`
      );
    } catch (err: any) {
      if (err.message === 'HTML_RESPONSE' || err.message === 'GAS_HTML_LOGIN_REQUIRED') {
        showToast('error', 'ตั้งค่าสิทธิ์ GAS ผิดพลาด (ได้หน้าล็อกอินกลับมา)', 'โปรดกลับไปตั้งค่า \'Who has access\' ใน Apps Script ให้เป็น \'Anyone\' (ทุกคน) แล้ว Deploy ใหม่');
      } else if (err.message === 'GAS_FAILED_TO_FETCH') {
        showToast('error', 'ไม่สามารถเชื่อมต่อ GAS ได้', 'โปรดตรวจสอบ Google Apps Script URL ในเมนูตั้งค่า');
      } else {
        showToast('error', 'ข้อผิดพลาด', err.message || 'ไม่สามารถดึงข้อมูลจาก Google Sheets ได้');
      }
      if (err.message === 'UNAUTHENTICATED') {
        localStorage.removeItem('app_user_login');
        setCurrentUser(null);
      }
    } finally {
      setIsLoadingData(false);
    }
  }, [sheetsConfig, currentUser, roleList, syncSharedConfigFromCloud]);

  const handleSaveCustomer = async (custData: {
    id?: string;
    name: string;
    phone: string;
    address: string;
    mapsUrl: string;
    routeName?: string;
    photoUrls?: string[];
    customerCode?: string;
    locationArea?: string;
    oneWayDistanceKm?: number;
  }): Promise<boolean> => {
    const nowUtcPlus7 = formatNowUtcPlus7Iso();
    const rawRoute = String(custData.routeName || '').trim();
    const matchedRoute = routes.find(
      (r) =>
        String(r.id || '').trim().toLowerCase() === rawRoute.toLowerCase() ||
        String(r.name || '').trim().toLowerCase() === rawRoute.toLowerCase()
    );
    const resolvedRouteId = matchedRoute?.id || rawRoute;
    const isEditMode = Boolean(custData.id);
    const existingCustomer = isEditMode
      ? customers.find((c) => c.id === custData.id)
      : undefined;

    // Strict defense-in-depth guard: block creating a new customer if both name & phone already exist
    if (!isEditMode) {
      const dupCheck = findCustomerDuplicates(customers, {
        name: custData.name,
        phone: custData.phone,
      });
      if (dupCheck.hasExactDuplicate) {
        const matched = dupCheck.exactMatches[0];
        showToast(
          'error',
          'พบข้อมูลลูกค้าซ้ำในระบบ',
          `มีลูกค้า "${matched.name}" (${matched.phone || '-'}) อยู่ในระบบแล้ว กรุณาแก้ไขรายการเดิมแทนการเพิ่มใหม่`
        );
        return false;
      }
    }

    const parsedCoords = extractCustomerCoords({
      id: custData.id || '',
      name: custData.name,
      phone: custData.phone,
      address: custData.address,
      mapsUrl: custData.mapsUrl,
    });
    const newCustomer: Customer = {
      id: custData.id || `CUST-${Date.now()}`,
      ...custData,
      phone: normalizeThaiPhone(custData.phone),
      routeName: resolvedRouteId,
      routeId: resolvedRouteId || undefined,
      latitude: parsedCoords?.lat,
      longitude: parsedCoords?.lng,
      photoUrls: Array.isArray(custData.photoUrls) ? custData.photoUrls.slice(0, 3) : [],
      customerCode: custData.customerCode?.trim() || undefined,
      locationArea: custData.locationArea?.trim() || undefined,
      oneWayDistanceKm:
        typeof custData.oneWayDistanceKm === 'number' &&
        Number.isFinite(custData.oneWayDistanceKm) &&
        custData.oneWayDistanceKm >= 0
          ? custData.oneWayDistanceKm
          : undefined,
      updatedAt: nowUtcPlus7,
      warehouseId: normalizeWarehouseId(existingCustomer?.warehouseId || activeWriteWarehouseId),
      sheetsRowIndex: existingCustomer?.sheetsRowIndex,
      syncedToSheets: !sheetsConfig?.spreadsheetId,
    };

    // Optimistic state update (< 0.1s perceived save)
    setCustomers((prev) => {
      const exists = prev.findIndex((c) => c.id === newCustomer.id);
      if (exists > -1) {
        const copy = [...prev];
        copy[exists] = newCustomer;
        return copy;
      }
      return [...prev, newCustomer];
    });

    // Persist logistics metadata (customer code, location area, one-way distance km) to Supabase & localStorage
    if (
      custData.customerCode !== undefined ||
      custData.locationArea !== undefined ||
      custData.oneWayDistanceKm !== undefined
    ) {
      upsertCustomerLogisticsEntry(
        {
          customerId: newCustomer.id,
          customerName: newCustomer.name,
          customerCode: newCustomer.customerCode || '',
          locationArea: newCustomer.locationArea || '',
          oneWayDistanceKm:
            typeof newCustomer.oneWayDistanceKm === 'number' ? newCustomer.oneWayDistanceKm : null,
        },
        currentUser?.fullName || ''
      )
        .then((res) => setCustomerLogisticsMap(res.map))
        .catch(() => {});
    }

    playNotificationChime('success');
    setSavedCustomerSuccessPopup({ customer: newCustomer, isEdit: isEditMode });

    logAuditEvent({
      module: 'sales',
      action: isEditMode ? 'UPDATE' : 'CREATE',
      entityType: 'customer',
      entityId: newCustomer.id,
      entityLabel: newCustomer.name,
      summary: isEditMode
        ? `แก้ไขข้อมูลลูกค้า "${newCustomer.name}"`
        : `เพิ่มลูกค้าใหม่ "${newCustomer.name}" (${newCustomer.phone || '-'})`,
      changes: isEditMode
        ? computeAuditDiff(existingCustomer as any, newCustomer as any, [
            'name',
            'phone',
            'address',
            'routeName',
            'mapsUrl',
          ])
        : undefined,
      source: 'CustomerManagementView',
    });

    if (sheetsConfig?.spreadsheetId) {
      enqueueSyncJob({
        jobId: `sync-cust-${newCustomer.id}-${Date.now()}`,
        kind: 'customer',
        label: `${isEditMode ? 'อัปเดตลูกค้า' : 'ลูกค้าใหม่'}: ${newCustomer.name}`,
        isNew: !isEditMode,
        payload: newCustomer,
        originalName: existingCustomer?.name,
        originalPhone: existingCustomer?.phone,
        status: 'pending',
        createdAt: Date.now(),
      });
    }

    return true;
  };

  const handleDeleteCustomer = async (customer: Customer): Promise<boolean> => {
    if (!currentUser || !hasPermission(currentUser, 'customers:delete', roleList)) {
      showToast(
        'error',
        'ไม่มีสิทธิ์ดำเนินการ',
        'บัญชีของคุณไม่มีสิทธิ์ลบข้อมูลลูกค้า'
      );
      return false;
    }

    setIsLoadingData(true);
    try {
      const salesSpreadsheetId = resolveDomainSpreadsheetId(sheetsConfig, 'sales');
      if (salesSpreadsheetId) {
        await deleteCustomerFromSheet(salesSpreadsheetId, customer);
        const fetched = await fetchCustomersFromSheet(salesSpreadsheetId);
        const cleanCustomers = sanitizeCustomerData(fetched);
        setCustomers(cleanCustomers);
        showToast(
          'success',
          'ลบข้อมูลลูกค้าสำเร็จ',
          `ลบ "${customer.name}" ออกจากระบบและ Google Sheets เรียบร้อยแล้ว`
        );
        logAuditEvent({
          module: 'sales',
          action: 'DELETE',
          entityType: 'customer',
          entityId: customer.id || customer.name,
          entityLabel: customer.name,
          summary: `ลบข้อมูลลูกค้า "${customer.name}" (${customer.phone || '-'})`,
          source: 'CustomerManagementView',
        });
        return true;
      }

      setCustomers((prev) =>
        prev.filter((c) => {
          if (customer.id && c.id) return c.id !== customer.id;
          return !(c.name === customer.name && c.phone === customer.phone);
        })
      );
      showToast('success', 'ลบข้อมูลลูกค้าสำเร็จ', `ลบ "${customer.name}" ออกจากระบบเรียบร้อยแล้ว`);
      logAuditEvent({
        module: 'sales',
        action: 'DELETE',
        entityType: 'customer',
        entityId: customer.id || customer.name,
        entityLabel: customer.name,
        summary: `ลบข้อมูลลูกค้า "${customer.name}" (${customer.phone || '-'})`,
        source: 'CustomerManagementView',
      });
      return true;
    } catch (e: any) {
      console.warn('deleteCustomerFromSheet error:', e);
      showToast(
        'error',
        'ลบข้อมูลลูกค้าไม่สำเร็จ',
        e?.message || 'ไม่สามารถลบข้อมูลลูกค้าจาก Google Sheets ได้'
      );
      return false;
    } finally {
      setIsLoadingData(false);
    }
  };

  const handleSaveRoute = async (routeData: import('./types').Route): Promise<boolean> => {
    if (!hasPermission(currentUser, 'routes:manage', roleList)) {
      showToast('error', 'ไม่มีสิทธิ์ดำเนินการ', 'บัญชีของคุณไม่มีสิทธิ์จัดการสายการเข้าเยี่ยม');
      return false;
    }
    setIsLoadingData(true);
    try {
      const prevRoute = routes.find((r) => r.id === routeData.id);
      const taggedRoute: import('./types').Route = {
        ...routeData,
        warehouseId: normalizeWarehouseId(
          routeData.warehouseId || prevRoute?.warehouseId || activeWriteWarehouseId
        ),
      };
      if (sheetsConfig?.spreadsheetId) {
        await saveRouteToSheet(sheetsConfig.spreadsheetId, taggedRoute);
        const fetched = await fetchRoutesFromSheet(sheetsConfig.spreadsheetId);
        setRoutes(fetched);
        showToast('success', 'บันทึกสำเร็จ', 'อัปเดตข้อมูลสายการเข้าเยี่ยมแล้ว');
      } else {
        setRoutes((prev) => {
          const idx = prev.findIndex((r) => r.id === taggedRoute.id);
          return idx >= 0
            ? prev.map((r, i) => (i === idx ? taggedRoute : r))
            : [...prev, taggedRoute];
        });
        showToast('success', 'บันทึกสำเร็จ', 'บันทึกข้อมูลสายการเข้าเยี่ยมในระบบแล้ว');
      }
      logAuditEvent({
        module: 'sales',
        action: prevRoute ? 'UPDATE' : 'CREATE',
        entityType: 'route',
        entityId: routeData.id,
        entityLabel: routeData.name || routeData.id,
        summary: prevRoute
          ? `แก้ไขสายการเข้าเยี่ยม "${routeData.name || routeData.id}"`
          : `สร้างสายการเข้าเยี่ยมใหม่ "${routeData.name || routeData.id}"`,
        changes: prevRoute ? computeAuditDiff(prevRoute as any, routeData as any) : undefined,
        source: 'RouteManagementView',
      });
      return true;
    } catch (e: any) {
      showToast('error', 'ข้อผิดพลาด', e.message);
      return false;
    } finally {
      setIsLoadingData(false);
    }
  };

  const handleDeleteRoute = async (routeId: string): Promise<boolean> => {
    if (!hasPermission(currentUser, 'routes:manage', roleList)) {
      showToast('error', 'ไม่มีสิทธิ์ดำเนินการ', 'บัญชีของคุณไม่มีสิทธิ์ลบสายการเข้าเยี่ยม');
      return false;
    }
    setIsLoadingData(true);
    try {
      const targetRoute = routes.find((r) => r.id === routeId);
      if (sheetsConfig?.spreadsheetId) {
        await deleteRouteFromSheet(sheetsConfig.spreadsheetId, routeId);
        const fetched = await fetchRoutesFromSheet(sheetsConfig.spreadsheetId);
        setRoutes(fetched);
        showToast('success', 'ลบสำเร็จ', 'ลบข้อมูลสายการเข้าเยี่ยมแล้ว');
      } else {
        setRoutes((prev) => prev.filter((r) => r.id !== routeId));
        showToast('success', 'ลบสำเร็จ', 'ลบข้อมูลสายการเข้าเยี่ยมแล้ว');
      }
      logAuditEvent({
        module: 'sales',
        action: 'DELETE',
        entityType: 'route',
        entityId: routeId,
        entityLabel: targetRoute?.name || routeId,
        summary: `ลบสายการเข้าเยี่ยม "${targetRoute?.name || routeId}"`,
        source: 'RouteManagementView',
      });
      return true;
    } catch (e: any) {
      showToast('error', 'ข้อผิดพลาด', e.message);
      return false;
    } finally {
      setIsLoadingData(false);
    }
  };

  const formatRouteNamesFromIds = useCallback(
    (routeIds: string[]): string => {
      if (!routeIds || routeIds.length === 0) return 'ไม่มีสายที่กำหนด';
      const nameMap = new Map<string, string>();
      routes.forEach((r) => nameMap.set(r.id, r.name || r.id));
      return routeIds.map((id) => nameMap.get(id) || id).join(', ');
    },
    [routes]
  );

  const recordRouteScheduleHistory = useCallback(
    (entryData: Omit<RouteScheduleHistoryEntry, 'id' | 'timestamp' | 'changedBy' | 'changedByRole'>) => {
      const entry: RouteScheduleHistoryEntry = {
        id: `RSH-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        timestamp: formatNowUtcPlus7Iso(),
        changedBy: currentUser?.name || 'ผู้ใช้งาน',
        changedByRole: currentUser?.role || '',
        ...entryData,
      };
      setRouteScheduleHistory((prev) => [entry, ...prev].slice(0, 500));
      const logisticsSpreadsheetId = resolveDomainSpreadsheetId(sheetsConfig, 'logistics');
      if (logisticsSpreadsheetId) {
        appendRouteScheduleHistoryToSheet(logisticsSpreadsheetId, entry).catch((err) => {
          console.warn('[RouteScheduleHistory] Sync error:', err);
        });
      }
    },
    [currentUser, sheetsConfig]
  );

  const handleRefreshRouteSchedules = useCallback(async () => {
    const logisticsSpreadsheetId = resolveDomainSpreadsheetId(sheetsConfig, 'logistics');
    if (!logisticsSpreadsheetId) return;
    try {
      const [fetchedSchedules, fetchedHistory] = await Promise.all([
        fetchDailyRouteSchedulesFromSheet(logisticsSpreadsheetId),
        fetchRouteScheduleHistoryFromSheet(logisticsSpreadsheetId),
      ]);
      if (fetchedSchedules && typeof fetchedSchedules === 'object') {
        setDailySchedules(fetchedSchedules);
      }
      if (Array.isArray(fetchedHistory)) {
        setRouteScheduleHistory(fetchedHistory);
      }
      showToast('success', 'อัปเดตแผนวิ่งสายและประวัติแล้ว', `พบประวัติทั้งหมด ${fetchedHistory.length} รายการ`);
    } catch (e: any) {
      showToast('error', 'ไม่สามารถโหลดประวัติจาก Google Sheets ได้', e?.message || '');
    }
  }, [sheetsConfig, showToast]);

  const handleClearRouteCache = useCallback(async () => {
    try {
      localStorage.removeItem('iora_routes');
      localStorage.removeItem('iora_call_plan_daily_schedule');
      localStorage.removeItem('iora_route_schedule_history');
    } catch (e) {}

    setDailySchedules({});
    setRouteScheduleHistory([]);

    const coreSpreadsheetId = resolveDomainSpreadsheetId(sheetsConfig, 'core');
    const logisticsSpreadsheetId = resolveDomainSpreadsheetId(sheetsConfig, 'logistics');
    if (coreSpreadsheetId) {
      setIsLoadingData(true);
      try {
        const [fetchedRoutes, fetchedSchedules, fetchedHistory] = await Promise.all([
          fetchRoutesFromSheet(coreSpreadsheetId),
          fetchDailyRouteSchedulesFromSheet(logisticsSpreadsheetId),
          fetchRouteScheduleHistoryFromSheet(logisticsSpreadsheetId),
        ]);
        const cleanRoutes = Array.isArray(fetchedRoutes) ? fetchedRoutes : [];
        const cleanSchedules =
          fetchedSchedules && typeof fetchedSchedules === 'object' ? fetchedSchedules : {};
        const cleanHistory = Array.isArray(fetchedHistory) ? fetchedHistory : [];

        setRoutes(cleanRoutes);
        setDailySchedules(cleanSchedules);
        setRouteScheduleHistory(cleanHistory);

        showToast(
          'success',
          'ล้างแคชสายวิ่งและโหลดข้อมูลใหม่แล้ว',
          `สายส่ง ${cleanRoutes.length} สาย | แผนรายวัน ${Object.keys(cleanSchedules).length} วัน | ประวัติ ${cleanHistory.length} รายการ`
        );
      } catch (e: any) {
        setRoutes([]);
        showToast('error', 'ล้างแคชแล้ว แต่โหลดข้อมูลจาก Sheet ไม่สำเร็จ', e?.message || '');
      } finally {
        setIsLoadingData(false);
      }
    } else {
      setRoutes([]);
      showToast('success', 'ล้างแคชข้อมูลสายวิ่งแล้ว', 'ล้างแคชข้อมูลสายวิ่ง แผนรายวัน และประวัติที่เก็บในเครื่องเรียบร้อยแล้ว');
    }
  }, [sheetsConfig]);

  const handleSaveDailySchedule = (
    dateStr: string,
    schedule: DailyRouteSchedule,
    meta?: { actionType?: RouteScheduleActionType; notes?: string }
  ) => {
    const existing = dailySchedules[dateStr];
    const prevRouteIds = existing ? existing.routeIds : [];
    const enrichedSchedule: DailyRouteSchedule = {
      ...schedule,
      updatedBy: schedule.updatedBy || currentUser?.name || 'ผู้ใช้งาน',
      updatedAt: schedule.updatedAt || formatNowUtcPlus7Iso(),
    };

    setDailySchedules((prev) => ({ ...prev, [dateStr]: enrichedSchedule }));

    const actionType: RouteScheduleActionType =
      meta?.actionType || (existing ? 'update_daily' : 'set_daily');
    recordRouteScheduleHistory({
      targetDate: dateStr,
      actionType,
      previousRouteIds: prevRouteIds,
      previousRouteNames: existing ? formatRouteNamesFromIds(prevRouteIds) : 'ยังไม่มีแผน',
      newRouteIds: enrichedSchedule.routeIds,
      newRouteNames: formatRouteNamesFromIds(enrichedSchedule.routeIds),
      notes: meta?.notes || enrichedSchedule.notes,
    });

    const logisticsSpreadsheetId = resolveDomainSpreadsheetId(sheetsConfig, 'logistics');
    if (logisticsSpreadsheetId) {
      upsertDailyRouteScheduleToSheet(logisticsSpreadsheetId, enrichedSchedule, routes).catch((err) => {
        console.warn('[DailyRouteSchedules] Sync error:', err);
      });
    }
  };

  const handleBatchSaveDailySchedules = (
    schedules: Record<string, DailyRouteSchedule>,
    meta?: { actionType?: RouteScheduleActionType; notes?: string; targetDateLabel?: string }
  ) => {
    const nowIso = formatNowUtcPlus7Iso();
    const prevSchedules = dailySchedules;
    const enrichedAll: Record<string, DailyRouteSchedule> = {};
    const changedOnly: Record<string, DailyRouteSchedule> = {};

    for (const [d, s] of Object.entries(schedules)) {
      if (!s) continue;
      const enriched: DailyRouteSchedule = {
        ...s,
        updatedBy: s.updatedBy || currentUser?.name || 'ผู้ใช้งาน',
        updatedAt: s.updatedAt || nowIso,
      };
      enrichedAll[d] = enriched;

      const prev = prevSchedules[d];
      const changed =
        !prev ||
        prev.routeIds.join(',') !== enriched.routeIds.join(',') ||
        (prev.notes || '') !== (enriched.notes || '') ||
        (prev.selfSwitchedRouteIds || []).join(',') !== (enriched.selfSwitchedRouteIds || []).join(',');
      if (changed) {
        changedOnly[d] = enriched;
      }
    }

    const deletedDateStrings = Object.keys(prevSchedules).filter((d) => !enrichedAll[d]);

    setDailySchedules(enrichedAll);

    const changedCount = Object.keys(changedOnly).length;
    const deletedCount = deletedDateStrings.length;
    const actionType: RouteScheduleActionType =
      meta?.actionType || (deletedCount > 0 && changedCount === 0 ? 'clear_monthly' : 'batch_monthly');
    const sampleDate =
      meta?.targetDateLabel ||
      Object.keys(changedOnly)[0]?.slice(0, 7) ||
      deletedDateStrings[0]?.slice(0, 7) ||
      nowIso.slice(0, 7);

    recordRouteScheduleHistory({
      targetDate: sampleDate,
      actionType,
      previousRouteIds: [],
      previousRouteNames:
        deletedCount > 0
          ? `แผนปรับแต่งเดิม ${deletedCount} วัน`
          : `แผนเดิม ${Object.keys(prevSchedules).length} วัน`,
      newRouteIds: [],
      newRouteNames:
        actionType === 'clear_monthly'
          ? `ล้างแผนวิ่งสาย ${deletedCount} วัน`
          : `สร้าง/อัปเดตแผนวิ่งสาย ${changedCount} วัน`,
      notes: meta?.notes,
    });

    const logisticsSpreadsheetId = resolveDomainSpreadsheetId(sheetsConfig, 'logistics');
    if (logisticsSpreadsheetId && (changedCount > 0 || deletedCount > 0)) {
      upsertBatchDailyRouteSchedulesToSheet(
        logisticsSpreadsheetId,
        changedOnly,
        routes,
        deletedDateStrings
      ).catch((err) => {
        console.warn('[DailyRouteSchedules] Batch sync error:', err);
      });
    }
  };

  const handleDeleteDailySchedule = (
    dateStr: string,
    meta?: { actionType?: RouteScheduleActionType; notes?: string }
  ) => {
    const existing = dailySchedules[dateStr];

    setDailySchedules((prev) => {
      const updated = { ...prev };
      delete updated[dateStr];
      return updated;
    });

    recordRouteScheduleHistory({
      targetDate: dateStr,
      actionType: meta?.actionType || 'reset_default',
      previousRouteIds: existing?.routeIds || [],
      previousRouteNames: existing ? formatRouteNamesFromIds(existing.routeIds) : '-',
      newRouteIds: [],
      newRouteNames: 'ยังไม่มีแผน',
      notes: meta?.notes || 'ล้างแผนวิ่งสายประจำวัน',
    });

    const logisticsSpreadsheetId = resolveDomainSpreadsheetId(sheetsConfig, 'logistics');
    if (logisticsSpreadsheetId) {
      deleteDailyRouteScheduleFromSheet(logisticsSpreadsheetId, dateStr).catch((err) => {
        console.warn('[DailyRouteSchedules] Delete sync error:', err);
      });
    }
  };

  const handleRefreshCustomers = async () => {
    const salesSpreadsheetId = resolveDomainSpreadsheetId(sheetsConfig, 'sales');
    if (!salesSpreadsheetId) return;
    setIsLoadingData(true);
    try {
      const fetched = await fetchCustomersFromSheet(salesSpreadsheetId);
      if (Array.isArray(fetched)) {
        setCustomers(sanitizeCustomerData(fetched));
        showToast('success', 'สำเร็จ', 'อัปเดตข้อมูลลูกค้าล่าสุดแล้ว');
      }
    } catch (e: any) {
      showToast('error', 'ข้อผิดพลาด', e.message || 'ไม่สามารถดึงข้อมูลลูกค้าได้');
    } finally {
      setIsLoadingData(false);
    }
  };


  const ordersScopedForNavbar = useMemo(() => {
    const salesScope = getDataScope(currentUser, 'sales', roleList);
    if (salesScope !== 'all') {
      return ordersForCurrentView.filter((ord) =>
        isOwnerInUserScope(
          currentUser,
          'sales',
          {
            id: ord.salespersonId,
            name: ord.salespersonName,
            email: ord.salespersonEmail,
          },
          staffList,
          roleList
        )
      );
    }
    return ordersForCurrentView;
  }, [ordersForCurrentView, currentUser, staffList, roleList]);

  // Today sales amount for Navbar badge
  const todaySalesAmount = useMemo(() => {
    const todayBangkokYmd = formatNowUtcPlus7Iso().slice(0, 10);
    const bangkokFmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Bangkok',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    return ordersScopedForNavbar
      .filter((o) => {
        if (o.status === 'cancelled') return false;
        const d = parseDateRobust(o.createdAt);
        if (isNaN(d.getTime())) return false;
        return bangkokFmt.format(d) === todayBangkokYmd;
      })
      .reduce((sum, o) => sum + (o.netAmount || 0), 0);
  }, [ordersScopedForNavbar]);

  // Orders visible on the full-page Daily Billing Queue (logistics/admin see all assigned trucks; sales see their scope)
  const billingQueueOrders = useMemo(() => {
    return hasPermission(currentUser, 'logistics:view', roleList)
      ? warehouseOrders
      : ordersForCurrentView;
  }, [currentUser, roleList, warehouseOrders, ordersForCurrentView]);

  // Daily pending billing badge count for left sidebar & OrderList (strictly today + already assigned to truck)
  const todayPendingBillingCount = useMemo(() => {
    const todayIso = getTodayThailandDateIso();
    return billingQueueOrders.filter(
      (o) =>
        isOrderAssignedToTruck(o) &&
        getOrderDeliveryDateIso(o) === todayIso &&
        o.status !== 'cancelled' &&
        !String(o.billNumber || '').trim()
    ).length;
  }, [billingQueueOrders]);

  // Derive Partner Deposit Vehicles directly from warehouse-scoped FleetVehicles (Single Source of Truth)
  const partnerDepositVehicles = useMemo<PartnerDepositVehicle[]>(() => {
    return warehouseFleetVehicles
      .filter((fv) => fv.depositEnabled || Boolean(fv.depositCode))
      .map((fv) => ({
        vehicleId: fv.depositCode || fv.id,
        licensePlate: fv.province ? `${fv.plateNumber} ${fv.province}`.trim() : fv.plateNumber,
        driverName: fv.driverName || '',
        phone: fv.driverPhone || '',
        startDate: fv.depositStartDate || '',
        monthlyDeduction: fv.depositMonthlyDeduction ?? 2500,
        targetAmount: fv.depositTargetAmount ?? 30000,
        status: fv.depositStatus || 'กำลังหักเงิน',
        notes: fv.depositNotes || undefined,
        fleetVehicleId: fv.id,
        warehouseId: fv.warehouseId,
        syncedToSheets: fv.syncedToSheets,
        sheetsRowIndex: fv.sheetsRowIndex,
      }))
      .sort((a, b) => a.vehicleId.localeCompare(b.vehicleId, 'en', { numeric: true }));
  }, [warehouseFleetVehicles]);

  // Active partner deposit vehicles count for Navbar badge
  const activeDepositsCount = useMemo(() => {
    return partnerDepositVehicles.filter((v) => v.status === 'กำลังหักเงิน').length;
  }, [partnerDepositVehicles]);

  // Partner Vehicle Security Deposit Handlers (Unified onto FleetVehicles + 2 Ledger Tabs)
  const handleSavePartnerDepositConfig = async (
    fleetVehicleId: string,
    config: {
      depositEnabled: boolean;
      depositCode: string;
      depositStartDate: string;
      depositMonthlyDeduction: number;
      depositTargetAmount: number;
      depositStatus: PartnerDepositStatus;
      depositNotes?: string;
    },
    isNewEnrollment: boolean
  ) => {
    const existing = fleetVehicles.find((fv) => fv.id === fleetVehicleId);
    if (!existing) return;

    const updatedFleetVehicle: FleetVehicle = {
      ...existing,
      depositEnabled: config.depositEnabled,
      depositCode: config.depositCode,
      depositStartDate: config.depositStartDate,
      depositMonthlyDeduction: config.depositMonthlyDeduction,
      depositTargetAmount: config.depositTargetAmount,
      depositStatus: config.depositStatus,
      depositNotes: config.depositNotes,
      updatedAt: new Date().toISOString(),
    };

    setFleetVehicles((prev) =>
      prev.map((fv) => (fv.id === fleetVehicleId ? updatedFleetVehicle : fv))
    );
    showToast(
      'success',
      isNewEnrollment ? 'เปิดบัญชีเงินประกันสำเร็จ' : 'บันทึกเงื่อนไขเงินประกันแล้ว',
      isNewEnrollment
        ? `เปิดบัญชีเงินประกัน ${config.depositCode} ให้รถ ${existing.plateNumber} บนฐานข้อมูล FleetVehicles แล้ว`
        : `อัปเดตเงื่อนไขเงินประกันของรถ ${existing.plateNumber} เรียบร้อยแล้ว`
    );
    logAuditEvent({
      module: 'logistics',
      action: isNewEnrollment ? 'CREATE' : 'UPDATE',
      entityType: 'partner_deposit',
      entityId: config.depositCode || existing.id,
      entityLabel: `${existing.plateNumber} (${config.depositCode})`,
      summary: isNewEnrollment
        ? `เปิดบัญชีเงินประกัน ${config.depositCode} ให้รถ ${existing.plateNumber} (เป้า ฿${config.depositTargetAmount.toLocaleString()})`
        : `อัปเดตเงื่อนไขเงินประกันรถ ${existing.plateNumber}`,
      changes: isNewEnrollment
        ? undefined
        : computeAuditDiff(existing as any, updatedFleetVehicle as any, [
            'depositStatus',
            'depositTargetAmount',
            'depositMonthlyDeduction',
            'depositStartDate',
            'depositNotes',
          ]),
      source: 'DepositManagementView',
    });

    const logisticsSpreadsheetId = resolveDomainSpreadsheetId(sheetsConfig, 'logistics');
    if (logisticsSpreadsheetId) {
      updateFleetVehicleInSheet(logisticsSpreadsheetId, updatedFleetVehicle).catch((e) => {
        console.warn('Update fleet deposit config error:', e);
        showToast('error', 'ซิงก์ชีตไม่สำเร็จ', 'บันทึกในเครื่องแล้ว แต่ไม่สามารถอัปเดตแท็บ FleetVehicles ได้');
      });
    }
  };

  const handleUnenrollPartnerDepositVehicle = async (
    fleetVehicleId: string,
    depositCode: string
  ) => {
    const existing = fleetVehicles.find((fv) => fv.id === fleetVehicleId);
    if (existing) {
      const clearedVehicle: FleetVehicle = {
        ...existing,
        depositEnabled: false,
        depositCode: undefined,
        depositStartDate: undefined,
        depositMonthlyDeduction: undefined,
        depositTargetAmount: undefined,
        depositStatus: undefined,
        depositNotes: undefined,
        updatedAt: new Date().toISOString(),
      };
      setFleetVehicles((prev) =>
        prev.map((fv) => (fv.id === fleetVehicleId ? clearedVehicle : fv))
      );
      const logisticsSpreadsheetId = resolveDomainSpreadsheetId(sheetsConfig, 'logistics');
      if (logisticsSpreadsheetId) {
        updateFleetVehicleInSheet(logisticsSpreadsheetId, clearedVehicle).catch((e) => {
          console.warn('Clear fleet deposit fields error:', e);
        });
      }
    }

    setPartnerDepositDeductions((prev) => prev.filter((d) => d.vehicleId !== depositCode));
    setPartnerDepositWithdrawals((prev) => prev.filter((w) => w.vehicleId !== depositCode));
    setPartnerCompanyLoans((prev) => prev.filter((l) => l.vehicleId !== depositCode));
    setPartnerLoanRepayments((prev) => prev.filter((r) => r.vehicleId !== depositCode));
    showToast(
      'success',
      'ถอดออกจากกองทุนแล้ว',
      `ปิดบัญชีเงินประกัน ${depositCode} แล้ว (ข้อมูลรถยังคงอยู่ในเมนูจัดการรถตามเดิม)`
    );
    logAuditEvent({
      module: 'logistics',
      action: 'DELETE',
      entityType: 'partner_deposit',
      entityId: depositCode,
      entityLabel: `${existing?.plateNumber || depositCode}`,
      summary: `ปิดบัญชีและถอดรถ ${existing?.plateNumber || depositCode} ออกจากกองทุนเงินประกัน`,
      source: 'DepositManagementView',
    });

    const logisticsSpreadsheetId = resolveDomainSpreadsheetId(sheetsConfig, 'logistics');
    if (logisticsSpreadsheetId) {
      deletePartnerDepositHistoryForVehicleFromSheet(logisticsSpreadsheetId, depositCode).catch((e) => {
        console.warn('Delete partner deposit history error:', e);
      });
    }
  };

  const handleAddPartnerDepositDeduction = async (
    newDeduction: PartnerDepositDeduction,
    autoStatusUpdate?: { fleetVehicleId: string; status: PartnerDepositStatus }
  ) => {
    setPartnerDepositDeductions((prev) => [newDeduction, ...prev]);
    let updatedFleetForSheet: FleetVehicle | null = null;

    if (autoStatusUpdate) {
      const existing = fleetVehicles.find((fv) => fv.id === autoStatusUpdate.fleetVehicleId);
      if (existing) {
        updatedFleetForSheet = {
          ...existing,
          depositStatus: autoStatusUpdate.status,
          updatedAt: new Date().toISOString(),
        };
        setFleetVehicles((prev) =>
          prev.map((fv) => (fv.id === autoStatusUpdate.fleetVehicleId ? updatedFleetForSheet! : fv))
        );
        showToast(
          'success',
          'สะสมเงินประกันครบเป้าหมายแล้ว!',
          `บันทึกหักสะสม ${newDeduction.deductionId} (฿${newDeduction.amount.toLocaleString()}) และปรับสถานะ ${existing.plateNumber} เป็น "${autoStatusUpdate.status}" อัตโนมัติ`
        );
      }
    } else {
      showToast(
        'success',
        'บันทึกยอดหักสะสมสำเร็จ',
        `บันทึกรายการ ${newDeduction.deductionId} จำนวน ฿${newDeduction.amount.toLocaleString()} เรียบร้อยแล้ว`
      );
    }

    logAuditEvent({
      module: 'logistics',
      action: 'CREATE',
      entityType: 'deposit_deduction',
      entityId: newDeduction.deductionId,
      entityLabel: `${newDeduction.vehicleId} · ${newDeduction.deductionId}`,
      summary: `บันทึกหักสะสมเงินประกัน ${newDeduction.deductionId} รถ ${newDeduction.vehicleId} จำนวน ฿${newDeduction.amount.toLocaleString()}`,
      source: 'DepositManagementView',
    });

    const logisticsSpreadsheetId = resolveDomainSpreadsheetId(sheetsConfig, 'logistics');
    if (logisticsSpreadsheetId) {
      appendPartnerDepositDeductionToSheet(logisticsSpreadsheetId, newDeduction).catch((e) => {
        console.warn('Append partner deposit deduction error:', e);
      });
      if (updatedFleetForSheet) {
        updateFleetVehicleInSheet(logisticsSpreadsheetId, updatedFleetForSheet).catch((e) => {
          console.warn('Auto-update fleet deposit status error:', e);
        });
      }
    }
  };

  const handleDeletePartnerDepositDeduction = async (deductionId: string) => {
    setPartnerDepositDeductions((prev) => prev.filter((d) => d.deductionId !== deductionId));
    showToast('success', 'ลบรายการสำเร็จ', `ลบรายการหักสะสม ${deductionId} เรียบร้อยแล้ว`);
    logAuditEvent({
      module: 'logistics',
      action: 'DELETE',
      entityType: 'deposit_deduction',
      entityId: deductionId,
      entityLabel: deductionId,
      summary: `ลบรายการหักสะสมเงินประกัน ${deductionId}`,
      source: 'DepositManagementView',
    });

    const logisticsSpreadsheetId = resolveDomainSpreadsheetId(sheetsConfig, 'logistics');
    if (logisticsSpreadsheetId) {
      deletePartnerDepositDeductionFromSheet(logisticsSpreadsheetId, deductionId).catch((e) => {
        console.warn('Delete partner deposit deduction error:', e);
      });
    }
  };

  const handleAddPartnerDepositWithdrawal = async (
    newWithdrawal: PartnerDepositWithdrawal,
    autoStatusUpdate?: { fleetVehicleId: string; status: PartnerDepositStatus }
  ) => {
    setPartnerDepositWithdrawals((prev) => [newWithdrawal, ...prev]);
    let updatedFleetForSheet: FleetVehicle | null = null;

    if (autoStatusUpdate) {
      const existing = fleetVehicles.find((fv) => fv.id === autoStatusUpdate.fleetVehicleId);
      if (existing) {
        updatedFleetForSheet = {
          ...existing,
          depositStatus: autoStatusUpdate.status,
          updatedAt: new Date().toISOString(),
        };
        setFleetVehicles((prev) =>
          prev.map((fv) => (fv.id === autoStatusUpdate.fleetVehicleId ? updatedFleetForSheet! : fv))
        );
        showToast(
          'info',
          'บันทึกการเบิกจ่ายและปรับสถานะแล้ว',
          `เบิกเงินประกัน ${newWithdrawal.withdrawalId} จำนวน ฿${newWithdrawal.amount.toLocaleString()} และปรับสถานะ ${existing.plateNumber} กลับเป็น "${autoStatusUpdate.status}" อัตโนมัติ`
        );
      }
    } else {
      showToast(
        'success',
        'บันทึกการเบิกจ่ายสำเร็จ',
        `บันทึกรายการเบิก ${newWithdrawal.withdrawalId} จำนวน ฿${newWithdrawal.amount.toLocaleString()} เรียบร้อยแล้ว`
      );
    }

    logAuditEvent({
      module: 'logistics',
      action: 'CREATE',
      entityType: 'deposit_withdrawal',
      entityId: newWithdrawal.withdrawalId,
      entityLabel: `${newWithdrawal.vehicleId} · ${newWithdrawal.withdrawalId}`,
      summary: `บันทึกเบิกจ่ายเงินประกัน ${newWithdrawal.withdrawalId} รถ ${newWithdrawal.vehicleId} จำนวน ฿${newWithdrawal.amount.toLocaleString()}`,
      source: 'DepositManagementView',
    });

    const logisticsSpreadsheetId = resolveDomainSpreadsheetId(sheetsConfig, 'logistics');
    if (logisticsSpreadsheetId) {
      appendPartnerDepositWithdrawalToSheet(logisticsSpreadsheetId, newWithdrawal).catch((e) => {
        console.warn('Append partner deposit withdrawal error:', e);
      });
      if (updatedFleetForSheet) {
        updateFleetVehicleInSheet(logisticsSpreadsheetId, updatedFleetForSheet).catch((e) => {
          console.warn('Auto-resume fleet deposit status error:', e);
        });
      }
    }
  };

  const handleDeletePartnerDepositWithdrawal = async (withdrawalId: string) => {
    setPartnerDepositWithdrawals((prev) => prev.filter((w) => w.withdrawalId !== withdrawalId));
    showToast('success', 'ลบรายการสำเร็จ', `ลบรายการเบิกจ่าย ${withdrawalId} เรียบร้อยแล้ว`);
    logAuditEvent({
      module: 'logistics',
      action: 'DELETE',
      entityType: 'deposit_withdrawal',
      entityId: withdrawalId,
      entityLabel: withdrawalId,
      summary: `ลบรายการเบิกจ่ายเงินประกัน ${withdrawalId}`,
      source: 'DepositManagementView',
    });

    const logisticsSpreadsheetId = resolveDomainSpreadsheetId(sheetsConfig, 'logistics');
    if (logisticsSpreadsheetId) {
      deletePartnerDepositWithdrawalFromSheet(logisticsSpreadsheetId, withdrawalId).catch((e) => {
        console.warn('Delete partner deposit withdrawal error:', e);
      });
    }
  };

  const handleSavePartnerCompanyLoan = async (loan: PartnerCompanyLoan, isEdit: boolean) => {
    if (!hasPermission(currentUser, 'deposits:edit', roleList)) {
      showToast('error', 'ไม่มีสิทธิ์ดำเนินการ', 'บัญชีของคุณไม่มีสิทธิ์บันทึกหรือแก้ไขเงินกู้รถร่วม');
      return;
    }
    setPartnerCompanyLoans((prev) => {
      const idx = prev.findIndex((l) => l.loanId === loan.loanId);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = loan;
        return next;
      }
      return [loan, ...prev];
    });
    showToast(
      'success',
      isEdit ? 'แก้ไขสัญญาเงินกู้สำเร็จ' : 'บันทึกสัญญาเงินกู้สำเร็จ',
      `${isEdit ? 'อัปเดต' : 'บันทึก'}สัญญา ${loan.loanId} (ยอดต้องคืนรวม ฿${loan.totalRepayable.toLocaleString()}) เรียบร้อยแล้ว`
    );
    logAuditEvent({
      module: 'logistics',
      action: isEdit ? 'UPDATE' : 'CREATE',
      entityType: 'partner_company_loan',
      entityId: loan.loanId,
      entityLabel: `${loan.vehicleId} · ${loan.loanId}`,
      summary: `${isEdit ? 'แก้ไข' : 'สร้าง'}สัญญาเงินกู้รถร่วม ${loan.loanId} รถ ${loan.vehicleId} เงินต้น ฿${loan.principalAmount.toLocaleString()} ดอกเบี้ย ฿${loan.interestAmount.toLocaleString()} ยอดคืนรวม ฿${loan.totalRepayable.toLocaleString()}`,
      source: 'DepositManagementView',
    });

    const logisticsSpreadsheetId = resolveDomainSpreadsheetId(sheetsConfig, 'logistics');
    savePartnerCompanyLoanToSheet(logisticsSpreadsheetId, loan)
      .then((res) => {
        if (res?.tableMissing) setPartnerLoanTablesMissing(true);
      })
      .catch((e) => {
        console.warn('Save partner company loan error:', e);
      });
  };

  const handleDeletePartnerCompanyLoan = async (loanId: string) => {
    if (!hasPermission(currentUser, 'deposits:edit', roleList)) {
      showToast('error', 'ไม่มีสิทธิ์ดำเนินการ', 'บัญชีของคุณไม่มีสิทธิ์ลบสัญญาเงินกู้รถร่วม');
      return;
    }
    setPartnerCompanyLoans((prev) => prev.filter((l) => l.loanId !== loanId));
    setPartnerLoanRepayments((prev) => prev.filter((r) => r.loanId !== loanId));
    showToast('success', 'ลบสัญญาเงินกู้สำเร็จ', `ลบสัญญา ${loanId} และประวัติชำระที่เกี่ยวข้องเรียบร้อยแล้ว`);
    logAuditEvent({
      module: 'logistics',
      action: 'DELETE',
      entityType: 'partner_company_loan',
      entityId: loanId,
      entityLabel: loanId,
      summary: `ลบสัญญาเงินกู้รถร่วม ${loanId}`,
      source: 'DepositManagementView',
    });

    const logisticsSpreadsheetId = resolveDomainSpreadsheetId(sheetsConfig, 'logistics');
    deletePartnerCompanyLoanFromSheet(logisticsSpreadsheetId, loanId)
      .then((res) => {
        if (res?.tableMissing) setPartnerLoanTablesMissing(true);
      })
      .catch((e) => {
        console.warn('Delete partner company loan error:', e);
      });
  };

  const handleDeletePartnerLoanRepayment = async (repaymentId: string) => {
    if (!hasPermission(currentUser, 'deposits:edit', roleList)) {
      showToast('error', 'ไม่มีสิทธิ์ดำเนินการ', 'บัญชีของคุณไม่มีสิทธิ์ลบรายการชำระเงินกู้');
      return;
    }
    const targetRepayment = partnerLoanRepayments.find((r) => r.repaymentId === repaymentId);
    const nextRepayments = partnerLoanRepayments.filter((r) => r.repaymentId !== repaymentId);
    setPartnerLoanRepayments(nextRepayments);

    let reopenedLoan: PartnerCompanyLoan | null = null;
    if (targetRepayment) {
      const parentLoan = partnerCompanyLoans.find((l) => l.loanId === targetRepayment.loanId);
      if (parentLoan && parentLoan.status === 'ชำระครบแล้ว') {
        const remainingPaid = nextRepayments
          .filter((r) => r.loanId === parentLoan.loanId)
          .reduce((s, r) => s + (Number(r.amount) || 0), 0);
        if (remainingPaid < parentLoan.totalRepayable - 0.005) {
          reopenedLoan = { ...parentLoan, status: 'กำลังผ่อนชำระ' };
          setPartnerCompanyLoans((prev) =>
            prev.map((l) => (l.loanId === reopenedLoan!.loanId ? reopenedLoan! : l))
          );
        }
      }
    }

    showToast(
      'success',
      'ลบรายการชำระเงินกู้สำเร็จ',
      reopenedLoan
        ? `ลบรายการ ${repaymentId} และปรับสถานะสัญญา ${reopenedLoan.loanId} กลับเป็น "กำลังผ่อนชำระ" อัตโนมัติ`
        : `ลบรายการชำระเงินกู้ ${repaymentId} เรียบร้อยแล้ว`
    );
    logAuditEvent({
      module: 'logistics',
      action: 'DELETE',
      entityType: 'partner_loan_repayment',
      entityId: repaymentId,
      entityLabel: targetRepayment ? `${targetRepayment.loanId} · ${repaymentId}` : repaymentId,
      summary: `ลบรายการชำระเงินกู้ ${repaymentId}`,
      source: 'DepositManagementView',
    });

    const logisticsSpreadsheetId = resolveDomainSpreadsheetId(sheetsConfig, 'logistics');
    deletePartnerLoanRepaymentFromSheet(logisticsSpreadsheetId, repaymentId)
      .then((res) => {
        if (res?.tableMissing) setPartnerLoanTablesMissing(true);
      })
      .catch((e) => {
        console.warn('Delete partner loan repayment error:', e);
      });
    if (reopenedLoan) {
      savePartnerCompanyLoanToSheet(logisticsSpreadsheetId, reopenedLoan).catch((e) => {
        console.warn('Reopen parent loan status error:', e);
      });
    }
  };

  const handleRecordUnifiedPeriodicDeduction = async (payload: {
    repayments: PartnerLoanRepayment[];
    closedLoanIds: string[];
    deduction?: PartnerDepositDeduction;
    autoDepositStatusUpdate?: { fleetVehicleId: string; status: PartnerDepositStatus };
  }) => {
    if (!hasPermission(currentUser, 'deposits:edit', roleList)) {
      showToast('error', 'ไม่มีสิทธิ์ดำเนินการ', 'บัญชีของคุณไม่มีสิทธิ์บันทึกหักเงินรถร่วม');
      return;
    }

    const { repayments, closedLoanIds, deduction, autoDepositStatusUpdate } = payload;
    const totalLoanPaid = repayments.reduce((s, r) => s + (Number(r.amount) || 0), 0);
    const depositAmount = deduction ? Number(deduction.amount) || 0 : 0;

    if (repayments.length > 0) {
      setPartnerLoanRepayments((prev) => [...repayments, ...prev]);
    }

    const updatedClosedLoans: PartnerCompanyLoan[] = [];
    if (closedLoanIds.length > 0) {
      setPartnerCompanyLoans((prev) =>
        prev.map((l) => {
          if (closedLoanIds.includes(l.loanId) && l.status !== 'ชำระครบแล้ว') {
            const closed: PartnerCompanyLoan = { ...l, status: 'ชำระครบแล้ว' };
            updatedClosedLoans.push(closed);
            return closed;
          }
          return l;
        })
      );
    }

    if (deduction) {
      setPartnerDepositDeductions((prev) => [deduction, ...prev]);
    }

    let updatedFleetForSheet: FleetVehicle | null = null;
    if (autoDepositStatusUpdate) {
      const existing = fleetVehicles.find((fv) => fv.id === autoDepositStatusUpdate.fleetVehicleId);
      if (existing) {
        updatedFleetForSheet = {
          ...existing,
          depositStatus: autoDepositStatusUpdate.status,
          updatedAt: new Date().toISOString(),
        };
        setFleetVehicles((prev) =>
          prev.map((fv) =>
            fv.id === autoDepositStatusUpdate.fleetVehicleId ? updatedFleetForSheet! : fv
          )
        );
      }
    }

    // Contextual Toast feedback
    if (totalLoanPaid > 0 && depositAmount > 0) {
      showToast(
        'success',
        'ปิดยอดเงินกู้และสมทบเงินประกันสำเร็จ!',
        `หักปิดเงินกู้ ฿${totalLoanPaid.toLocaleString()} และนำส่วนต่าง ฿${depositAmount.toLocaleString()} เข้าเงินประกัน (${deduction?.deductionId}) เรียบร้อยแล้ว`
      );
    } else if (totalLoanPaid > 0) {
      showToast(
        'success',
        closedLoanIds.length > 0 ? 'ชำระปิดสัญญาเงินกู้สำเร็จ!' : 'บันทึกหักชำระเงินกู้สำเร็จ',
        `ตัดชำระเงินกู้รวม ฿${totalLoanPaid.toLocaleString()} (${repayments.map((r) => r.loanId).join(', ')}) เรียบร้อยแล้ว`
      );
    } else if (deduction) {
      showToast(
        'success',
        autoDepositStatusUpdate ? 'สะสมเงินประกันครบเป้าหมายแล้ว!' : 'บันทึกยอดหักสะสมสำเร็จ',
        `บันทึกรายการ ${deduction.deductionId} จำนวน ฿${deduction.amount.toLocaleString()} เรียบร้อยแล้ว`
      );
    }

    const primaryEntityId = deduction?.deductionId || repayments[0]?.repaymentId || 'DED';
    const primaryVehicleId = deduction?.vehicleId || repayments[0]?.vehicleId || '';
    logAuditEvent({
      module: 'logistics',
      action: 'CREATE',
      entityType: totalLoanPaid > 0 ? 'partner_loan_repayment' : 'deposit_deduction',
      entityId: primaryEntityId,
      entityLabel: `${primaryVehicleId} · ${primaryEntityId}`,
      summary:
        totalLoanPaid > 0 && depositAmount > 0
          ? `หักงวดแบบแบ่งยอด รถ ${primaryVehicleId}: ชำระเงินกู้ ฿${totalLoanPaid.toLocaleString()} + สมทบประกัน ฿${depositAmount.toLocaleString()}`
          : totalLoanPaid > 0
            ? `หักชำระเงินกู้ รถ ${primaryVehicleId}: ฿${totalLoanPaid.toLocaleString()} (${repayments.map((r) => r.loanId).join(', ')})`
            : `หักสมทบเงินประกัน รถ ${primaryVehicleId}: ฿${depositAmount.toLocaleString()}`,
      source: 'DepositManagementView',
    });

    const logisticsSpreadsheetId = resolveDomainSpreadsheetId(sheetsConfig, 'logistics');
    if (repayments.length > 0) {
      appendPartnerLoanRepaymentsBatchToSheet(logisticsSpreadsheetId, repayments)
        .then((res) => {
          if (res?.tableMissing) setPartnerLoanTablesMissing(true);
        })
        .catch((e) => {
          console.warn('Append partner loan repayments error:', e);
        });
    }
    for (const closedLoan of updatedClosedLoans) {
      savePartnerCompanyLoanToSheet(logisticsSpreadsheetId, closedLoan)
        .then((res) => {
          if (res?.tableMissing) setPartnerLoanTablesMissing(true);
        })
        .catch((e) => {
          console.warn('Update closed loan status error:', e);
        });
    }
    if (deduction && logisticsSpreadsheetId) {
      appendPartnerDepositDeductionToSheet(logisticsSpreadsheetId, deduction).catch((e) => {
        console.warn('Append partner deposit deduction error:', e);
      });
    } else if (deduction) {
      appendPartnerDepositDeductionToSheet('', deduction).catch((e) => {
        console.warn('Append partner deposit deduction error:', e);
      });
    }
    if (updatedFleetForSheet && logisticsSpreadsheetId) {
      updateFleetVehicleInSheet(logisticsSpreadsheetId, updatedFleetForSheet).catch((e) => {
        console.warn('Auto-update fleet deposit status error:', e);
      });
    }
  };

  // Pending hired payouts count for Navbar badge
  const pendingHiredPayoutsCount = useMemo(() => {
    return warehouseHiredVehicles.filter((h) => h.payoutStatus === 'pending').length;
  }, [warehouseHiredVehicles]);

  // Hired Vehicle Handlers
  const handleSaveHiredTrip = async (newTrip: HiredVehicleTripRecord) => {
    if (!hasPermission(currentUser, 'hired_vehicles:edit', roleList)) {
      showToast('error', 'ไม่มีสิทธิ์ดำเนินการ', 'บัญชีของคุณไม่มีสิทธิ์บันทึกค่าใช้จ่ายรถจ้าง');
      return;
    }
    const taggedTrip: HiredVehicleTripRecord = {
      ...newTrip,
      warehouseId: normalizeWarehouseId(newTrip.warehouseId || activeWriteWarehouseId),
    };
    setHiredVehicles((prev) => [taggedTrip, ...prev]);
    showToast('success', 'บันทึกสำเร็จ', `บันทึกรอบวิ่งของ ${taggedTrip.vehiclePlate} เรียบร้อยแล้ว`);
    logAuditEvent({
      module: 'logistics',
      action: 'CREATE',
      entityType: 'hired_trip',
      entityId: taggedTrip.id,
      entityLabel: `${taggedTrip.vehiclePlate} (${taggedTrip.date || '-'})`,
      summary: `บันทึกรอบวิ่งรถจ้าง ${taggedTrip.vehiclePlate} ยอดสุทธิ ฿${(taggedTrip.netPayout || 0).toLocaleString()}`,
      source: 'HiredVehicleExpensesView',
    });

    const logisticsSpreadsheetId = resolveDomainSpreadsheetId(sheetsConfig, 'logistics');
    if (logisticsSpreadsheetId) {
      syncHiredVehicleTripToSheets(logisticsSpreadsheetId, taggedTrip).catch((e) => {
        console.warn('Sync hired vehicle trip error:', e);
      });
    }
  };

  const handleUpdateHiredTrip = async (updatedTrip: HiredVehicleTripRecord) => {
    if (!hasPermission(currentUser, 'hired_vehicles:edit', roleList)) {
      showToast('error', 'ไม่มีสิทธิ์ดำเนินการ', 'บัญชีของคุณไม่มีสิทธิ์แก้ไขค่าใช้จ่ายรถจ้าง');
      return;
    }
    const prevTrip = hiredVehicles.find((t) => t.id === updatedTrip.id);
    setHiredVehicles((prev) => prev.map((t) => (t.id === updatedTrip.id ? updatedTrip : t)));
    showToast('success', 'อัปเดตสำเร็จ', `บันทึกข้อมูลรถ ${updatedTrip.vehiclePlate} เรียบร้อยแล้ว`);
    logAuditEvent({
      module: 'logistics',
      action: 'UPDATE',
      entityType: 'hired_trip',
      entityId: updatedTrip.id,
      entityLabel: `${updatedTrip.vehiclePlate} (${updatedTrip.date || '-'})`,
      summary: `แก้ไขรอบวิ่งรถจ้าง ${updatedTrip.vehiclePlate} ยอดสุทธิ ฿${(updatedTrip.netPayout || 0).toLocaleString()}`,
      changes: computeAuditDiff(prevTrip as any, updatedTrip as any, [
        'vehiclePlate',
        'driverName',
        'date',
        'netPayout',
        'payoutStatus',
        'notes',
      ]),
      source: 'HiredVehicleExpensesView',
    });

    const logisticsSpreadsheetId = resolveDomainSpreadsheetId(sheetsConfig, 'logistics');
    if (logisticsSpreadsheetId) {
      updateHiredVehicleTripInSheet(logisticsSpreadsheetId, updatedTrip).catch((e) => {
        console.warn('Update hired vehicle trip error:', e);
      });
    }
  };

  const handleDeleteHiredTrip = async (tripId: string) => {
    if (!hasPermission(currentUser, 'hired_vehicles:edit', roleList)) {
      showToast('error', 'ไม่มีสิทธิ์ดำเนินการ', 'บัญชีของคุณไม่มีสิทธิ์ลบรายการรถจ้าง');
      return;
    }
    const targetTrip = hiredVehicles.find((t) => t.id === tripId);
    setHiredVehicles((prev) => prev.filter((t) => t.id !== tripId));
    showToast('success', 'ลบสำเร็จ', 'ลบรายการรอบวิ่งงานเรียบร้อยแล้ว');
    logAuditEvent({
      module: 'logistics',
      action: 'DELETE',
      entityType: 'hired_trip',
      entityId: tripId,
      entityLabel: targetTrip?.vehiclePlate || tripId,
      summary: `ลบรายการรอบวิ่งรถจ้าง ${targetTrip?.vehiclePlate || tripId}`,
      source: 'HiredVehicleExpensesView',
    });

    const logisticsSpreadsheetId = resolveDomainSpreadsheetId(sheetsConfig, 'logistics');
    if (logisticsSpreadsheetId) {
      deleteHiredVehicleTripFromSheet(logisticsSpreadsheetId, tripId).catch((e) => {
        console.warn('Delete hired vehicle trip error:', e);
      });
    }
  };

  // Active / in-progress maintenance count for Navbar badge
  const activeMaintenanceCount = useMemo(() => {
    return warehouseMaintenanceRecords.filter((m) => m.status !== 'completed').length;
  }, [warehouseMaintenanceRecords]);

  // Fleet compliance alerts count (<= 30 days + expired) for Navbar badge
  const fleetAlertCount = useMemo(() => {
    return getVehicleComplianceAlerts(warehouseFleetVehicles, EXPIRY_WARNING_DAYS).alerts.length;
  }, [warehouseFleetVehicles]);

  // Fleet Management Handlers
  const handleSaveFleetVehicle = async (newVehicle: FleetVehicle) => {
    if (!hasPermission(currentUser, 'fleet_vehicles:edit', roleList)) {
      showToast('error', 'ไม่มีสิทธิ์ดำเนินการ', 'บัญชีของคุณไม่มีสิทธิ์เพิ่มข้อมูลรถ');
      return;
    }
    const taggedVehicle: FleetVehicle = {
      ...newVehicle,
      warehouseId: normalizeWarehouseId(newVehicle.warehouseId || activeWriteWarehouseId),
    };
    setFleetVehicles((prev) => [taggedVehicle, ...prev]);
    showToast('success', 'บันทึกข้อมูลรถสำเร็จ', `เพิ่มทะเบียน ${taggedVehicle.plateNumber} เข้าสู่กองรถเรียบร้อยแล้ว`);
    logAuditEvent({
      module: 'logistics',
      action: 'CREATE',
      entityType: 'fleet_vehicle',
      entityId: taggedVehicle.id,
      entityLabel: taggedVehicle.plateNumber,
      summary: `เพิ่มรถเข้ากองรถ ทะเบียน ${taggedVehicle.plateNumber} (${taggedVehicle.driverName || '-'})`,
      source: 'FleetManagementView',
    });

    const logisticsSpreadsheetId = resolveDomainSpreadsheetId(sheetsConfig, 'logistics');
    if (logisticsSpreadsheetId) {
      syncFleetVehicleToSheets(logisticsSpreadsheetId, taggedVehicle).catch((e) => {
        console.warn('Sync fleet vehicle error:', e);
      });
    }
  };

  const handleUpdateFleetVehicle = async (updatedVehicle: FleetVehicle) => {
    if (!hasPermission(currentUser, 'fleet_vehicles:edit', roleList)) {
      showToast('error', 'ไม่มีสิทธิ์ดำเนินการ', 'บัญชีของคุณไม่มีสิทธิ์แก้ไขข้อมูลรถ');
      return;
    }
    const prevVehicle = fleetVehicles.find((v) => v.id === updatedVehicle.id);
    setFleetVehicles((prev) => prev.map((v) => (v.id === updatedVehicle.id ? updatedVehicle : v)));
    showToast('success', 'อัปเดตข้อมูลรถสำเร็จ', `บันทึกข้อมูลรถ ${updatedVehicle.plateNumber} เรียบร้อยแล้ว`);
    logAuditEvent({
      module: 'logistics',
      action: 'UPDATE',
      entityType: 'fleet_vehicle',
      entityId: updatedVehicle.id,
      entityLabel: updatedVehicle.plateNumber,
      summary: `แก้ไขข้อมูลรถทะเบียน ${updatedVehicle.plateNumber}`,
      changes: computeAuditDiff(prevVehicle as any, updatedVehicle as any, [
        'plateNumber',
        'driverName',
        'status',
        'bankName',
        'bankAccountNumber',
        'currentMileage',
        'notes',
      ]),
      source: 'FleetManagementView',
    });

    const logisticsSpreadsheetId = resolveDomainSpreadsheetId(sheetsConfig, 'logistics');
    if (logisticsSpreadsheetId) {
      updateFleetVehicleInSheet(logisticsSpreadsheetId, updatedVehicle).catch((e) => {
        console.warn('Update fleet vehicle error:', e);
      });
    }
  };

  const handleDeleteFleetVehicle = async (vehicleId: string) => {
    if (!hasPermission(currentUser, 'fleet_vehicles:delete', roleList)) {
      showToast('error', 'ไม่มีสิทธิ์ดำเนินการ', 'บัญชีของคุณไม่มีสิทธิ์ลบข้อมูลรถ');
      return;
    }
    const targetVehicle = fleetVehicles.find((v) => v.id === vehicleId);
    setFleetVehicles((prev) => prev.filter((v) => v.id !== vehicleId));
    showToast('success', 'ลบข้อมูลรถสำเร็จ', 'ลบทะเบียนรถออกจากกองรถเรียบร้อยแล้ว');
    logAuditEvent({
      module: 'logistics',
      action: 'DELETE',
      entityType: 'fleet_vehicle',
      entityId: vehicleId,
      entityLabel: targetVehicle?.plateNumber || vehicleId,
      summary: `ลบรถทะเบียน ${targetVehicle?.plateNumber || vehicleId} ออกจากกองรถ`,
      source: 'FleetManagementView',
    });

    const logisticsSpreadsheetId = resolveDomainSpreadsheetId(sheetsConfig, 'logistics');
    if (logisticsSpreadsheetId) {
      deleteFleetVehicleFromSheet(logisticsSpreadsheetId, vehicleId).catch((e) => {
        console.warn('Delete fleet vehicle error:', e);
      });
    }
  };

  // Vehicle Maintenance Handlers (also keep fleet currentMileage synced if newer)
  const syncFleetMileageFromMaintenance = (plate: string, mileage?: number) => {
    if (!plate || !mileage || mileage <= 0) return;
    const target = fleetVehicles.find(
      (v) => v.plateNumber.trim().toLowerCase() === plate.trim().toLowerCase()
    );
    if (target && mileage > (target.currentMileage || 0)) {
      const updated: FleetVehicle = {
        ...target,
        currentMileage: mileage,
        updatedAt: new Date().toISOString(),
      };
      setFleetVehicles((prev) => prev.map((v) => (v.id === updated.id ? updated : v)));
      const logisticsSpreadsheetId = resolveDomainSpreadsheetId(sheetsConfig, 'logistics');
      if (logisticsSpreadsheetId) {
        updateFleetVehicleInSheet(logisticsSpreadsheetId, updated).catch(() => {});
      }
    }
  };

  const handleSaveMaintenance = async (newRecord: VehicleMaintenanceRecord) => {
    if (!hasPermission(currentUser, 'maintenance:edit', roleList)) {
      showToast('error', 'ไม่มีสิทธิ์ดำเนินการ', 'บัญชีของคุณไม่มีสิทธิ์บันทึกงานบำรุงรักษารถ');
      return;
    }
    const taggedRecord: VehicleMaintenanceRecord = {
      ...newRecord,
      warehouseId: normalizeWarehouseId(newRecord.warehouseId || activeWriteWarehouseId),
    };
    setMaintenanceRecords((prev) => [taggedRecord, ...prev]);
    syncFleetMileageFromMaintenance(taggedRecord.vehiclePlate, taggedRecord.currentMileage);
    showToast('success', 'บันทึกสำเร็จ', `บันทึกงานบำรุงรักษาของ ${taggedRecord.vehiclePlate} เรียบร้อยแล้ว`);
    logAuditEvent({
      module: 'logistics',
      action: 'CREATE',
      entityType: 'maintenance',
      entityId: taggedRecord.id,
      entityLabel: taggedRecord.vehiclePlate,
      summary: `บันทึกงานบำรุงรักษารถ ${taggedRecord.vehiclePlate} (${taggedRecord.title || '-'}) ยอด ฿${(taggedRecord.totalCost || 0).toLocaleString()}`,
      source: 'VehicleMaintenanceView',
    });

    const logisticsSpreadsheetId = resolveDomainSpreadsheetId(sheetsConfig, 'logistics');
    if (logisticsSpreadsheetId) {
      syncMaintenanceToSheets(logisticsSpreadsheetId, taggedRecord).catch((e) => {
        console.warn('Sync maintenance error:', e);
      });
    }
  };

  const handleUpdateMaintenance = async (updatedRecord: VehicleMaintenanceRecord) => {
    if (!hasPermission(currentUser, 'maintenance:edit', roleList)) {
      showToast('error', 'ไม่มีสิทธิ์ดำเนินการ', 'บัญชีของคุณไม่มีสิทธิ์แก้ไขงานบำรุงรักษารถ');
      return;
    }
    const prevRec = maintenanceRecords.find((m) => m.id === updatedRecord.id);
    setMaintenanceRecords((prev) => prev.map((m) => (m.id === updatedRecord.id ? updatedRecord : m)));
    syncFleetMileageFromMaintenance(updatedRecord.vehiclePlate, updatedRecord.currentMileage);
    showToast('success', 'อัปเดตสำเร็จ', `บันทึกข้อมูลงานซ่อม ${updatedRecord.vehiclePlate} เรียบร้อยแล้ว`);
    logAuditEvent({
      module: 'logistics',
      action: 'UPDATE',
      entityType: 'maintenance',
      entityId: updatedRecord.id,
      entityLabel: updatedRecord.vehiclePlate,
      summary: `แก้ไขงานบำรุงรักษารถ ${updatedRecord.vehiclePlate} ยอด ฿${(updatedRecord.totalCost || 0).toLocaleString()}`,
      changes: computeAuditDiff(prevRec as any, updatedRecord as any, [
        'vehiclePlate',
        'status',
        'totalCost',
        'currentMileage',
        'notes',
      ]),
      source: 'VehicleMaintenanceView',
    });

    const logisticsSpreadsheetId = resolveDomainSpreadsheetId(sheetsConfig, 'logistics');
    if (logisticsSpreadsheetId) {
      updateMaintenanceInSheet(logisticsSpreadsheetId, updatedRecord).catch((e) => {
        console.warn('Update maintenance error:', e);
      });
    }
  };

  const handleDeleteMaintenance = async (recordId: string) => {
    if (!hasPermission(currentUser, 'maintenance:edit', roleList)) {
      showToast('error', 'ไม่มีสิทธิ์ดำเนินการ', 'บัญชีของคุณไม่มีสิทธิ์ลบรายการบำรุงรักษารถ');
      return;
    }
    const targetRec = maintenanceRecords.find((m) => m.id === recordId);
    setMaintenanceRecords((prev) => prev.filter((m) => m.id !== recordId));
    showToast('success', 'ลบสำเร็จ', 'ลบรายการบำรุงรักษาเรียบร้อยแล้ว');
    logAuditEvent({
      module: 'logistics',
      action: 'DELETE',
      entityType: 'maintenance',
      entityId: recordId,
      entityLabel: targetRec?.vehiclePlate || recordId,
      summary: `ลบรายการบำรุงรักษารถ ${targetRec?.vehiclePlate || recordId}`,
      source: 'VehicleMaintenanceView',
    });

    const logisticsSpreadsheetId = resolveDomainSpreadsheetId(sheetsConfig, 'logistics');
    if (logisticsSpreadsheetId) {
      deleteMaintenanceFromSheet(logisticsSpreadsheetId, recordId).catch((e) => {
        console.warn('Delete maintenance error:', e);
      });
    }
  };

  // Stable callbacks for memoized Navbar
  const handleOpenNewOrderTab = useCallback(() => {
    if (!hasPermission(currentUser, 'orders:create', roleList)) return;
    setEditingOrder(null);
    setActiveTab('new_order');
  }, [currentUser, roleList]);

  const handleOpenNewCustomerModal = useCallback(() => {
    if (!hasPermission(currentUser, 'customers:create', roleList)) return;
    setIsNewCustomerOpen(true);
  }, [currentUser, roleList]);

  const handleOpenRoleSwitcherModal = useCallback(() => {
    setIsRoleSwitcherOpen(true);
  }, []);

  const handleOpenSettingsModal = useCallback(() => {
    handleSelectTab('settings');
  }, [handleSelectTab]);

  // Public Parcel Tracking View (?track=... or /track or triggered from login screen)
  if (publicTrackingState.active) {
    return (
      <PublicTrackingView
        initialOrderNumber={publicTrackingState.orderNumber}
        initialToken={publicTrackingState.token}
        onBackToLogin={handleClosePublicTracking}
      />
    );
  }

  // If user is not logged in, render the login screen
  if (!isLoggedIn) {
    return (
      <div className="relative min-h-screen bg-[#F1F5F9] text-[#0F172A]">
        {toast && (
          <div
            id="app-toast-banner-login"
            className="fixed top-4 right-4 z-[4020] max-w-sm w-full bg-white rounded-2xl shadow-xl border border-slate-200/80 p-4 animate-in slide-in-from-top-3 flex items-start gap-3"
          >
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                toast.type === 'success'
                  ? 'bg-emerald-100 text-emerald-700'
                  : toast.type === 'error'
                  ? 'bg-rose-100 text-rose-700'
                  : 'bg-blue-100 text-blue-700'
              }`}
            >
              {toast.type === 'success' ? (
                <CheckCircle2 className="w-5 h-5" />
              ) : toast.type === 'error' ? (
                <AlertCircle className="w-5 h-5" />
              ) : (
                <CheckCircle2 className="w-5 h-5" />
              )}
            </div>
            <div className="flex-1">
              <h4 className="text-xs font-bold text-slate-900">{toast.title}</h4>
              <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">{toast.message}</p>
            </div>
            <button
              onClick={() => setToast(null)}
              className="text-slate-400 hover:text-slate-600 p-1 rounded-lg"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        <LoginScreen
          onLoginAttempt={handleLoginAttempt}
          onPerformFullSync={preparePostLoginWorkspace}
          sheetsConnected={!!sheetsConfig?.spreadsheetId}
          isLoadingData={isLoadingData}
          sessionNotice={sessionNotice}
          onDismissSessionNotice={() => setSessionNotice(null)}
          onOpenTracking={() => handleOpenPublicTracking('')}
          onLoginComplete={() => {
            const signedInUser = pendingLoginUserRef.current || currentUserRef.current || currentUser;
            const authoritativeNowMs = Date.now() + serverClockOffsetRef.current;
            const nextSession =
              pendingLoginSessionRef.current ||
              createActiveSessionRecord(signedInUser, authoritativeNowMs);
            savePersistedAuthUser(signedInUser);
            saveActiveSession(nextSession);
            setActiveSession(nextSession);
            concurrentLogoutInProgressRef.current = false;
            lastLoginSyncTsRef.current = Date.now();
            setSessionNotice(null);
            setIsLoggedIn(true);
            setActiveTab(getDefaultLandingTab(signedInUser, roleListRef.current));
            showToast('success', 'เข้าสู่ระบบสำเร็จ', 'พร้อมใช้งานแล้ว ระบบกำลังอัปเดตข้อมูลล่าสุดให้อัตโนมัติ');
          }}
        />
      </div>
    );
  }

  const isFullViewportMapTab = activeTab === 'driver_map' || activeTab === 'customer_map';
  const isFullViewportChatTab = activeTab === 'chat_lounge';

  return (
    <ChatLoungeProvider
      currentUser={currentUser}
      roleList={roleList}
      staffList={staffList}
      isViewingChatTab={activeTab === 'chat_lounge'}
      onShowToast={showToast}
    >
    <div
      className={`${
        isFullViewportMapTab || isFullViewportChatTab
          ? 'h-[100dvh] overflow-hidden pb-0'
          : 'min-h-[100dvh] pb-0 overflow-x-clip'
      } w-full max-w-full bg-[#F6F8FB] text-[#0F2747] font-sans flex flex-col lg:flex-row selection:bg-[#1D5297] selection:text-white`}
    >
      {/* Toast Notification Alert */}
      {toast && (
        <div
          id="app-toast-banner"
          className="fixed top-3 inset-x-3 sm:inset-x-auto sm:top-4 sm:right-4 z-[4020] sm:max-w-sm sm:w-full bg-white rounded-xl shadow-[0_4px_20px_-4px_rgba(15,39,71,0.16)] border border-slate-200/90 p-3.5 animate-in slide-in-from-top-3 flex items-start gap-3"
        >
          <div
            className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${
              toast.type === 'success'
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200/80'
                : toast.type === 'error'
                ? 'bg-rose-50 text-rose-700 border-rose-200/80'
                : 'bg-blue-50 text-blue-700 border-blue-200/80'
            }`}
          >
            {toast.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4" />
            ) : toast.type === 'error' ? (
              <AlertCircle className="w-4 h-4" />
            ) : (
              <CheckCircle2 className="w-4 h-4" />
            )}
          </div>
          <div className="flex-1 min-w-0">
            <h4 className="text-xs font-semibold text-slate-900 leading-snug break-words">
              {toast.title}
            </h4>
            <p className="text-xs text-slate-600 mt-0.5 leading-relaxed break-words">
              {toast.message}
            </p>
          </div>
          <button
            onClick={() => setToast(null)}
            aria-label="ปิดการแจ้งเตือน"
            className="text-slate-400 hover:text-slate-600 hover:bg-slate-100 p-1 rounded-lg transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Left Sidebar Navigation (Desktop) & Top/Bottom Bar (Mobile) */}
      <Navbar
        currentUser={currentUser}
        roleList={roleList}
        activeTab={activeTab}
        setActiveTab={handleSelectTab}
        onOpenNewOrder={handleOpenNewOrderTab}
        onOpenNewCustomer={handleOpenNewCustomerModal}
        onOpenRoleSwitcher={handleOpenRoleSwitcherModal}
        onOpenSettings={handleOpenSettingsModal}
        onLogout={handleLogout}
        sheetsConfig={sheetsConfig}
        orderCount={ordersScopedForNavbar.length}
        pendingBillingCount={todayPendingBillingCount}
        customerCount={warehouseCustomers.length}
        todaySalesAmount={todaySalesAmount}
        depositCount={activeDepositsCount}
        hiredVehicleCount={pendingHiredPayoutsCount}
        fleetVehicleCount={warehouseFleetVehicles.length}
        fleetAlertCount={fleetAlertCount}
        maintenanceCount={activeMaintenanceCount}
        pendingTransferCount={pendingIncomingTransfersCount}
        warehouses={warehouses}
        activeWarehouseScope={activeWarehouseScope}
        canSwitchAllWarehouses={canSwitchWarehouses}
        allowedWarehouseIds={allowedWarehouseIds}
        canManageWarehouses={hasPermission(currentUser, 'warehouses:manage', roleList)}
        onSelectWarehouseScope={handleSelectWarehouseScope}
        onOpenWarehouseManagement={() => handleSelectTab('warehouses')}
        isMobileMenuOpen={isMobileMenuOpen}
        onSetMobileMenuOpen={setIsMobileMenuOpen}
        isDarkMode={isDarkMode}
        onToggleDarkMode={() => setIsDarkMode((prev) => !prev)}
      />

      {/* Main Content Area */}
      <div
        className={`flex-1 min-w-0 max-w-full flex flex-col ${
          isFullViewportMapTab || isFullViewportChatTab
            ? 'h-full min-h-0 overflow-hidden'
            : 'min-h-[100dvh] overflow-x-clip'
        }`}
      >
        {/* Top Header Bar (Unified Dark Obsidian #0F172A + Active Menu Title on Mobile & Desktop) */}
        {(() => {
          const tabTitleMap: Partial<Record<typeof activeTab, string>> = {
            dashboard: 'สรุปยอดขาย',
            orders: 'รายการออเดอร์',
            new_order: 'ลงออเดอร์ใหม่',
            sales_billing: 'คิวเปิดบิล',
            customers: 'ข้อมูลลูกค้า',
            customer_map: 'แผนที่ลูกค้า',
            checkin: 'เช็คอินหน้าร้าน',
            sales_mileage: 'บันทึกเลขไมล์',
            expenses: 'บันทึกค่าใช้จ่าย',
            logistics_dashboard: 'สรุปจัดส่ง',
            logistics: 'แผนจัดส่งงานเซลล์',
            logistics_sales: 'แผนจัดส่งงานเซลล์',
            logistics_online: 'แผนจัดส่งออนไลน์',
            driver_jobs: 'งานจัดส่งของฉัน',
            driver_map: 'แผนที่ลูกค้า',
            driver_summary: 'สรุปผลการจัดส่ง',
            driver_expenses: 'บันทึกค่าใช้จ่าย',
            store_inventory: 'รับเข้า–จ่ายออก & สต๊อค',
            store_daily_stock: 'นับสต๊อคประจำวัน',
            store_warehouse_sales: 'ขายหน้าโกดัง',
            store_paper_purchase: 'กระดาษรองน้ำ',
            store_transfers: 'โอนย้ายระหว่างคลัง',
            cashvan: 'หน่วยรถขายเงินสด (Cashvan)',
            cashvan_promotions: 'เซ็ตโปรโมชั่น',
            fleet_vehicles: 'จัดการรถขนส่ง',
            deposits: 'เงินประกันรถร่วม',
            hired_vehicles: 'ค่าจ้างรถร่วม',
            partner_trip_fees: 'เที่ยวรถร่วม',
            company_trip_fees: 'เที่ยวรถบริษัท',
            hired_transfer_slips: 'สลิปโอนรถเงินสด',
            maintenance: 'ซ่อมบำรุงรถ',
            online_delivery: 'จัดส่งออนไลน์',
            online_customer_cases: 'เคสลูกค้าออนไลน์',
            chat_lounge: 'ห้องแชทและประชุม',
            export: 'ส่งออกรายงาน',
            routes: 'สายเยี่ยมลูกค้า',
            users: 'จัดการผู้ใช้งาน',
            warehouses: 'จัดการคลังสินค้า',
            audit_log: 'ประวัติการใช้งาน',
            settings: 'ตั้งค่าระบบ',
          };
          const headerTitle = tabTitleMap[activeTab] || 'Total solution';

          return (
            <header
              className={`flex sticky top-0 z-30 ${
                isDarkMode
                  ? 'bg-[#0A1A32] border-[#1B3152]'
                  : 'bg-[#12376A] border-[#0C2952]'
              } border-b px-3.5 sm:px-6 lg:px-7 h-14 sm:h-[58px] items-center justify-between gap-2 w-full max-w-full shrink-0 shadow-[0_1px_2px_rgba(15,39,71,0.12)] transition-colors duration-200`}
            >
              <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                {/* Mobile Brand Mark — full-bleed inside rounded square frame */}
                <div className="flex lg:hidden items-center shrink-0">
                  <div
                    data-keep-light="true"
                    className="w-7 h-7 rounded-lg bg-white flex items-center justify-center overflow-hidden p-0.5 shrink-0 shadow-xs ring-1 ring-[#C98A2E]/35"
                  >
                    <TotalEmblem className="w-full h-full" />
                  </div>
                </div>

                <h1 className="font-semibold text-[15px] sm:text-[16px] text-white tracking-[-0.015em] truncate">
                  {headerTitle}
                </h1>
              </div>

              <div className="flex items-center justify-end gap-1 sm:gap-2 shrink-0 min-w-0">
                <PWAInstallButton variant="header" />

                <ScreenCaptureHeaderButton />

                <NotificationBellPanel
                  subscriptions={realtimeNotifications.subscriptions}
                  items={realtimeNotifications.items}
                  unreadCount={realtimeNotifications.unreadCount}
                  prefs={realtimeNotifications.prefs}
                  browserPermission={realtimeNotifications.browserPermission}
                  isChecking={realtimeNotifications.isChecking}
                  lastCheckedAt={realtimeNotifications.lastCheckedAt}
                  schemaMissing={realtimeNotifications.schemaMissing}
                  isSupabaseConfigured={realtimeNotifications.isSupabaseConfigured}
                  webPushSupported={realtimeNotifications.webPushSupported}
                  webPushConfigured={realtimeNotifications.webPushConfigured}
                  webPushSubscribed={realtimeNotifications.webPushSubscribed}
                  webPushBusy={realtimeNotifications.webPushBusy}
                  webPushNeedsIOSHomeScreen={realtimeNotifications.webPushNeedsIOSHomeScreen}
                  onCheckNow={() => {
                    void realtimeNotifications.checkNow();
                  }}
                  onSelectNotification={handleSelectNotification}
                  onMarkAllAsRead={realtimeNotifications.markAllAsRead}
                  onClearAll={realtimeNotifications.clearAll}
                  onToggleSound={realtimeNotifications.toggleSound}
                  onToggleAutoSync={realtimeNotifications.toggleAutoSync}
                  onToggleBrowserNotif={() => {
                    void realtimeNotifications.toggleBrowserNotif();
                  }}
                  onToggleWebPush={() => {
                    void realtimeNotifications.toggleWebPush();
                  }}
                />

                <button
                  id="desktop-header-user-badge"
                  onClick={handleOpenRoleSwitcherModal}
                  className="min-h-[40px] flex items-center gap-2 px-1.5 sm:px-2.5 py-1 rounded-xl hover:bg-white/[0.08] active:bg-white/[0.12] transition-colors text-left cursor-pointer min-w-0"
                  title={`โปรไฟล์ของ ${currentUser.name} — คลิกเพื่อดูหรือแก้ไขข้อมูลส่วนตัว`}
                >
                  <UserAvatar
                    name={currentUser.name}
                    avatar={currentUser.avatar}
                    size="sm"
                    className="ring-1 ring-white/20"
                  />
                  <div className="hidden sm:flex flex-col min-w-0">
                    <span className="text-[13px] font-semibold text-white leading-tight truncate max-w-[160px]">
                      {currentUser.name}
                    </span>
                    <span className="text-[11px] text-blue-200/75 leading-tight truncate max-w-[160px]">
                      {currentUser.position?.trim() || getRoleShortLabel(currentUser.role)}
                    </span>
                  </div>
                  <ChevronDown className="w-3.5 h-3.5 text-blue-200/70 shrink-0" />
                </button>
              </div>
            </header>
          );
        })()}

        <main
          ref={mainContentRef}
          className={
            isFullViewportMapTab
              ? 'flex-1 min-w-0 min-h-0 flex flex-col w-full max-w-none px-3 sm:px-5 lg:px-6 pt-2.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] lg:py-3 overflow-hidden'
              : isFullViewportChatTab
              ? 'flex-1 min-w-0 min-h-0 flex flex-col w-full max-w-none px-3 sm:px-5 lg:px-6 py-2.5 sm:py-4 lg:py-5 pb-[max(0.5rem,env(safe-area-inset-bottom))] overflow-hidden'
              : 'flex-1 min-w-0 w-full max-w-none px-3 sm:px-5 lg:px-6 pt-3 sm:pt-5 lg:pt-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] lg:pb-8 overflow-x-clip'
          }
        >
          {loadingLazyDomain && (
            <div className="mb-3 flex items-center gap-2 rounded-xl border border-blue-200/80 bg-blue-50/80 px-3.5 py-2 text-xs font-medium text-[#12376A]">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#1D5297]" />
              <span>กำลังโหลดข้อมูลเมนูนี้จากฐานข้อมูล...</span>
            </div>
          )}
          {isSupabaseConfigured &&
            salesHistoryMode === '14_days' &&
            SALES_HISTORY_BANNER_TABS.has(activeTab) && (
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/90 bg-white/95 px-3.5 py-2 shadow-xs">
                <div className="flex items-center gap-2 text-xs text-slate-600">
                  <History className="h-3.5 w-3.5 shrink-0 text-[#1D5297]" />
                  <span>
                    กำลังแสดงข้อมูล{' '}
                    <strong className="font-semibold text-[#12376A]">
                      {DEFAULT_SALES_HISTORY_DAYS} วันล่าสุด
                    </strong>{' '}
                    <span className="hidden sm:inline text-slate-500">
                      (โหมดประหยัดโควต้า · รวมงานค้างทั้งหมด)
                    </span>
                  </span>
                </div>
                <button
                  type="button"
                  disabled={isLoadingFullSalesHistory}
                  onClick={() => void handleLoadFullSalesHistory()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#1D5297]/25 bg-[#12376A]/5 px-2.5 py-1 text-xs font-semibold text-[#12376A] transition hover:bg-[#12376A] hover:text-white disabled:opacity-60"
                >
                  {isLoadingFullSalesHistory ? (
                    <>
                      <Loader2 className="h-3 w-3 animate-spin" />
                      <span>กำลังโหลด...</span>
                    </>
                  ) : (
                    <>
                      <History className="h-3 w-3" />
                      <span>โหลดประวัติทั้งหมด</span>
                    </>
                  )}
                </button>
              </div>
            )}
          <Suspense fallback={<ViewLoadingFallback />}>
          {activeTab === 'orders' ? (
            <OrderList
              orders={ordersForCurrentView}
              currentUser={currentUser}
              onSelectOrder={(ord) => setSelectedOrderForDetail(ord)}
              onUpdateStatus={handleUpdateStatus}
              onOpenNewOrder={() => { setEditingOrder(null); setPreselectedCustomerForOrder(null); handleSelectTab('new_order'); }}
              onOpenBillingQueue={() => handleOpenSalesBillingQueue(getTodayThailandDateIso())}
              pendingBillCount={todayPendingBillingCount}
              roleList={roleList}
              sheetsConfig={sheetsConfig}
              onShowToast={showToast}
            />
          ) : activeTab === 'sales_billing' ? (
            <SalesBillingQueueView
              orders={billingQueueOrders}
              products={products}
              initialDate={billingQueueInitialDate}
              isRefreshing={isRefreshingBillingOrders}
              onRefresh={() => void refreshSalesOrdersFromOnlineOps()}
              onSelectOrder={(ord) => setSelectedOrderForDetail(ord)}
              onNavigateToLogistics={
                canAccessTab(currentUser, 'logistics_sales', roleList)
                  ? () => handleSelectTab('logistics_sales')
                  : undefined
              }
              onSaveBillNumber={handleSaveOrderBillNumber}
              onBatchSaveBillNumbers={handleBatchSaveOrderBillNumbers}
            />
          ) : activeTab === 'customers' ? (
            <CustomerManagementView
              customers={warehouseEnrichedCustomers}
              currentUser={currentUser}
              routes={warehouseRoutes}
              dailySchedules={dailySchedules}
              staffList={warehouseStaffList}
              onManageRoutes={() => handleSelectTab('routes')}
              onSaveCustomer={handleSaveCustomer}
              onDeleteCustomer={handleDeleteCustomer}
              onRefreshCustomers={handleRefreshCustomers}
              onOpenOrderForCustomer={(cust) => {
                setPreselectedCustomerForOrder(cust);
                handleSelectTab('new_order');
              }}
              onNavigateToCheckIn={(cust) => {
                setPreselectedCustomerForCheckIn(cust);
                handleSelectTab('checkin');
              }}
              sheetsConnected={!!sheetsConfig?.spreadsheetId}
            />
          ) : activeTab === 'customer_map' ? (
            <CustomerMapView
              customers={warehouseEnrichedCustomers}
              routes={warehouseRoutes}
              dailySchedules={dailySchedules}
              staffList={warehouseStaffList}
              currentUser={currentUser}
              onOpenOrderForCustomer={(cust) => {
                setPreselectedCustomerForOrder(cust);
                handleSelectTab('new_order');
              }}
              onNavigateToCheckIn={(cust) => {
                setPreselectedCustomerForCheckIn(cust);
                handleSelectTab('checkin');
              }}
              onRefreshCustomers={handleRefreshCustomers}
              onManageRoutes={
                canAccessTab(currentUser, 'routes', roleList)
                  ? () => handleSelectTab('routes')
                  : undefined
              }
              isDarkMode={isDarkMode}
            />
          ) : activeTab === 'checkin' ? (
            <StoreCheckInView
              customers={warehouseCustomers}
              checkIns={warehouseCheckIns}
              currentUser={currentUser}
              routes={warehouseRoutes}
              staffList={warehouseStaffList}
              onSaveCheckIn={handleSaveCheckIn}
              onOpenOrderForCustomer={(cust) => {
                setPreselectedCustomerForOrder(cust);
                handleSelectTab('new_order');
              }}
              onManageRoutes={() => handleSelectTab('routes')}
              preselectedCustomerForCheckIn={preselectedCustomerForCheckIn}
              onClearPreselectedCustomer={() => setPreselectedCustomerForCheckIn(null)}
              sheetsConnected={!!sheetsConfig?.spreadsheetId}
              gpsRefreshTrigger={checkInEntryCount}
              dailySchedules={dailySchedules}
              onSaveDailySchedule={handleSaveDailySchedule}
              onBatchSaveDailySchedules={handleBatchSaveDailySchedules}
              onDeleteDailySchedule={handleDeleteDailySchedule}
            />
          ) : activeTab === 'sales_mileage' ? (
            <SalesMileageView
              currentUser={currentUser}
              expenses={warehouseExpenses}
              onSaveExpense={handleSaveExpense}
              onUpdateExpense={handleUpdateExpense}
              onDeleteExpense={handleDeleteExpense}
              onNavigateToExpenses={() => setActiveTab('expenses')}
              onShowToast={showToast}
            />
          ) : activeTab === 'expenses' ? (
            <ExpenseManagementView
              currentUser={currentUser}
              expenses={warehouseExpenses}
              onSaveExpense={handleSaveExpense}
              onUpdateExpense={handleUpdateExpense}
              onDeleteExpense={handleDeleteExpense}
              onNavigateToMileage={() => setActiveTab('sales_mileage')}
              onShowToast={showToast}
            />
          ) : activeTab === 'users' ? (
            <UserManagementView
              staffList={staffList}
              onUpdateStaffList={handleUpdateStaffList}
              roleList={roleList}
              onUpdateRoleList={handleUpdateRoleList}
              currentUser={currentUser}
              sheetsConfig={sheetsConfig}
              warehouses={warehouses}
              onShowToast={showToast}
            />
          ) : activeTab === 'warehouses' ? (
            <WarehouseManagementView
              warehouses={warehouses}
              onUpdateWarehouses={setWarehouses}
              staffList={staffList}
              orders={orders}
              customers={customers}
              fleetVehicles={fleetVehicles}
              stockTransfers={stockTransfers}
              currentUser={currentUser}
              activeWarehouseScope={activeWarehouseScope}
              canSwitchAll={canSwitchWarehouses}
              onSelectWarehouseScope={handleSelectWarehouseScope}
              onRefreshWarehouses={refreshWarehousesAndTransfers}
              onShowToast={showToast}
            />
          ) : activeTab === 'routes' ? (
            <RouteManagementView
              routes={warehouseRoutes}
              customers={warehouseCustomers}
              checkIns={warehouseCheckIns}
              staffList={warehouseStaffList}
              currentUser={currentUser}
              dailySchedules={dailySchedules}
              routeScheduleHistory={routeScheduleHistory}
              onRefreshRouteSchedules={handleRefreshRouteSchedules}
              onClearRouteCache={handleClearRouteCache}
              sheetsConnected={!!sheetsConfig?.spreadsheetId}
              onSaveDailySchedule={handleSaveDailySchedule}
              onBatchSaveDailySchedules={handleBatchSaveDailySchedules}
              onDeleteDailySchedule={handleDeleteDailySchedule}
              onSaveRoute={handleSaveRoute}
              onDeleteRoute={handleDeleteRoute}
              isProcessing={isLoadingData}
            />
          ) : activeTab === 'export' ? (
            <ExportReportView
              orders={ordersForCurrentView}
              staffList={warehouseStaffList}
              checkIns={warehouseCheckIns}
              customers={warehouseCustomers}
              currentUser={currentUser}
              roleList={roleList}
            />
          ) : activeTab === 'logistics_dashboard' ? (
            <LogisticsDashboardView
              orders={warehouseOrders}
              maintenanceRecords={warehouseMaintenanceRecords}
              hiredVehicles={warehouseHiredVehicles}
              deposits={warehouseDeposits}
              partnerDepositVehicles={partnerDepositVehicles}
              partnerDepositDeductions={partnerDepositDeductions}
              partnerDepositWithdrawals={partnerDepositWithdrawals}
              fleetVehicles={warehouseFleetVehicles}
              onNavigateToLogistics={() => handleSelectTab('logistics_sales')}
              onNavigateToMaintenance={() => handleSelectTab('maintenance')}
              onNavigateToHiredVehicles={() => handleSelectTab('hired_vehicles')}
              onNavigateToDeposits={() => handleSelectTab('deposits')}
              onNavigateToFleet={() => handleSelectTab('fleet_vehicles')}
            />
          ) : activeTab === 'logistics_sales' ||
            activeTab === 'logistics_online' ||
            activeTab === 'logistics' ? (
            <LogisticsManagementView
              planMode={activeTab === 'logistics_online' ? 'online' : 'sales'}
              products={products}
              salesOrders={warehouseOrders}
              currentUser={currentUser}
              staffList={warehouseStaffList}
              routes={warehouseRoutes}
              fleetVehicles={warehouseFleetVehicles}
              sheetsConnected={!!resolveDomainSpreadsheetId(sheetsConfig, 'onlineOps')}
              spreadsheetId={resolveDomainSpreadsheetId(sheetsConfig, 'onlineOps')}
              coreSpreadsheetId={resolveDomainSpreadsheetId(sheetsConfig, 'core')}
              salesSpreadsheetId={resolveDomainSpreadsheetId(sheetsConfig, 'sales')}
              publicTrackingBaseUrl={sheetsConfig.publicTrackingBaseUrl}
              onSalesOrderStatusSynced={handleSalesOrderStatusSyncedFromOnline}
              onSalesOrderBillNumberSynced={handleSalesOrderBillNumberSyncedFromPlan}
              onSalesOrdersMutated={() => void refreshSalesOrdersFromOnlineOps()}
              onShowToast={showToast}
              externalRefreshSignal={logisticsRefreshSignal}
              onEditSalesOrder={handleEditOrderFromLogistics}
              onOpenBillingQueue={handleOpenSalesBillingQueue}
            />
          ) : activeTab === 'deposits' ? (
            <DepositManagementView
              vehicles={partnerDepositVehicles}
              deductions={partnerDepositDeductions}
              withdrawals={partnerDepositWithdrawals}
              loans={partnerCompanyLoans}
              loanRepayments={partnerLoanRepayments}
              loanTablesMissing={partnerLoanTablesMissing}
              fleetVehicles={warehouseFleetVehicles}
              currentUser={currentUser}
              sheetsConnected={!!sheetsConfig?.spreadsheetId}
              isSyncing={isLoadingData}
              onRefresh={handleRefreshFromSheets}
              onNavigateToFleet={() => handleSelectTab('fleet_vehicles')}
              onSaveDepositConfig={handleSavePartnerDepositConfig}
              onUnenrollVehicleDeposit={handleUnenrollPartnerDepositVehicle}
              onAddDeduction={handleAddPartnerDepositDeduction}
              onDeleteDeduction={handleDeletePartnerDepositDeduction}
              onAddWithdrawal={handleAddPartnerDepositWithdrawal}
              onDeleteWithdrawal={handleDeletePartnerDepositWithdrawal}
              onSaveLoan={handleSavePartnerCompanyLoan}
              onDeleteLoan={handleDeletePartnerCompanyLoan}
              onDeleteLoanRepayment={handleDeletePartnerLoanRepayment}
              onRecordPeriodicDeduction={handleRecordUnifiedPeriodicDeduction}
              onShowToast={showToast}
            />
          ) : activeTab === 'partner_trip_fees' ? (
            <PartnerTripFeesView
              currentUser={currentUser}
              roleList={roleList}
              fleetVehicles={warehouseFleetVehicles}
              staffList={warehouseStaffList}
              orders={warehouseOrders}
              customers={warehouseEnrichedCustomers}
              onCustomerLogisticsUpdated={setCustomerLogisticsMap}
              onShowToast={showToast}
            />
          ) : activeTab === 'company_trip_fees' ? (
            <CompanyTripFeesView
              currentUser={currentUser}
              roleList={roleList}
              fleetVehicles={warehouseFleetVehicles}
              staffList={warehouseStaffList}
              orders={warehouseOrders}
              sheetsConfig={sheetsConfig}
              onShowToast={showToast}
            />
          ) : activeTab === 'hired_vehicles' ? (
            <HiredVehicleExpensesView
              trips={warehouseHiredVehicles}
              orders={warehouseOrders}
              products={products}
              fleetVehicles={warehouseFleetVehicles}
              currentUser={currentUser}
              staffList={warehouseStaffList}
              routes={warehouseRoutes}
              onSaveTrip={handleSaveHiredTrip}
              onUpdateTrip={handleUpdateHiredTrip}
              onDeleteTrip={handleDeleteHiredTrip}
              sheetsConnected={!!sheetsConfig?.spreadsheetId}
              sheetsConfig={sheetsConfig}
              onShowToast={showToastFromMessage}
            />
          ) : activeTab === 'hired_transfer_slips' ? (
            <HiredTransferSlipsView
              currentUser={currentUser}
              roleList={roleList}
              fleetVehicles={warehouseFleetVehicles}
              sheetsConfig={sheetsConfig}
              onShowToast={showToastFromMessage}
            />
          ) : activeTab === 'fleet_vehicles' ? (
            <FleetManagementView
              vehicles={warehouseFleetVehicles}
              maintenanceRecords={warehouseMaintenanceRecords}
              currentUser={currentUser}
              staffList={warehouseStaffList}
              routes={warehouseRoutes}
              onSaveVehicle={handleSaveFleetVehicle}
              onUpdateVehicle={handleUpdateFleetVehicle}
              onDeleteVehicle={handleDeleteFleetVehicle}
              sheetsConnected={!!sheetsConfig?.spreadsheetId}
              onlineOpsSpreadsheetId={resolveDomainSpreadsheetId(sheetsConfig, 'onlineOps')}
              onNavigateToMaintenance={() => handleSelectTab('maintenance')}
              onShowToast={showToast}
            />
          ) : activeTab === 'maintenance' ? (
            <VehicleMaintenanceView
              records={warehouseMaintenanceRecords}
              fleetVehicles={warehouseFleetVehicles}
              currentUser={currentUser}
              staffList={warehouseStaffList}
              routes={warehouseRoutes}
              onSaveRecord={handleSaveMaintenance}
              onUpdateRecord={handleUpdateMaintenance}
              onDeleteRecord={handleDeleteMaintenance}
              sheetsConnected={!!sheetsConfig?.spreadsheetId}
            />
          ) : activeTab === 'online_delivery' ? (
            <OnlineDeliveryView
              sheetsConfig={sheetsConfig}
              currentUser={currentUser}
              roleList={roleList}
              onShowToast={showToast}
            />
          ) : activeTab === 'driver_jobs' ? (
            <DriverOnlineDeliveryView
              currentUser={currentUser}
              roleList={roleList}
              fleetVehicles={warehouseFleetVehicles}
              products={products}
              orders={warehouseOrders}
              customers={warehouseCustomers}
              sheetsConfig={sheetsConfig}
              sheetsConnected={!!sheetsConfig?.spreadsheetId}
              onShowToast={showToast}
              onSalesOrderStatusSynced={handleSalesOrderStatusSyncedFromOnline}
              onSyncFleetMileage={syncFleetMileageFromMaintenance}
              onNavigateToOnlineDelivery={() => handleSelectTab('online_delivery')}
              onNavigateToSummary={() => handleSelectTab('driver_summary')}
            />
          ) : activeTab === 'driver_map' ? (
            <DriverDeliveryMapView
              currentUser={currentUser}
              roleList={roleList}
              fleetVehicles={warehouseFleetVehicles}
              products={products}
              orders={warehouseOrders}
              sheetsConfig={sheetsConfig}
              sheetsConnected={!!sheetsConfig?.spreadsheetId}
              onShowToast={showToast}
              onSalesOrderStatusSynced={handleSalesOrderStatusSyncedFromOnline}
            />
          ) : activeTab === 'driver_summary' ? (
            <DriverDeliverySummaryView
              currentUser={currentUser}
              roleList={roleList}
              fleetVehicles={warehouseFleetVehicles}
              sheetsConfig={sheetsConfig}
              sheetsConnected={!!sheetsConfig?.spreadsheetId}
              onShowToast={showToast}
              onNavigateToDriverJobs={() => handleSelectTab('driver_jobs')}
              onNavigateToOnlineDelivery={() => handleSelectTab('online_delivery')}
            />
          ) : activeTab === 'driver_expenses' ? (
            <DriverExpenseView
              currentUser={currentUser}
              roleList={roleList}
              fleetVehicles={warehouseFleetVehicles}
              staffList={warehouseStaffList}
              orders={warehouseOrders}
              products={products}
              sheetsConfig={sheetsConfig}
              sheetsConnected={!!sheetsConfig?.spreadsheetId}
              onShowToast={showToast}
            />
          ) : activeTab === 'online_customer_cases' ? (
            <OnlineCustomerCasesView
              sheetsConfig={sheetsConfig}
              currentUser={currentUser}
              roleList={roleList}
              onShowToast={showToast}
            />
          ) : activeTab === 'store_daily_stock' ? (
            <DailyStockCountView
              products={products}
              currentUser={currentUser}
              coreSpreadsheetId={resolveDomainSpreadsheetId(sheetsConfig, 'core')}
              canEdit={hasPermission(currentUser, 'store_daily_stock:edit', roleList)}
              activeWarehouseScope={activeWarehouseScope}
              writeWarehouseId={activeWriteWarehouseId}
              onRefreshProducts={async () => {
                const coreSpreadsheetId = resolveDomainSpreadsheetId(sheetsConfig, 'core');
                if (coreSpreadsheetId) {
                  const freshProducts = await fetchProductsFromSheet(coreSpreadsheetId);
                  if (freshProducts.length > 0) setProducts(freshProducts);
                }
              }}
              onShowToast={showToast}
            />
          ) : activeTab === 'store_warehouse_sales' ? (
            <WarehouseCounterSalesView
              products={products}
              currentUser={currentUser}
              coreSpreadsheetId={resolveDomainSpreadsheetId(sheetsConfig, 'core')}
              canEdit={hasPermission(currentUser, 'store_warehouse_sales:edit', roleList)}
              activeWarehouseScope={activeWarehouseScope}
              writeWarehouseId={activeWriteWarehouseId}
              onRefreshProducts={async () => {
                const coreSpreadsheetId = resolveDomainSpreadsheetId(sheetsConfig, 'core');
                if (coreSpreadsheetId) {
                  const freshProducts = await fetchProductsFromSheet(coreSpreadsheetId);
                  if (freshProducts.length > 0) setProducts(freshProducts);
                }
              }}
              onShowToast={showToast}
            />
          ) : activeTab === 'store_paper_purchase' ? (
            <WaterPaperPurchaseView
              fleetVehicles={warehouseFleetVehicles}
              currentUser={currentUser}
              coreSpreadsheetId={resolveDomainSpreadsheetId(sheetsConfig, 'core')}
              logisticsSpreadsheetId={resolveDomainSpreadsheetId(sheetsConfig, 'logistics')}
              canEdit={hasPermission(currentUser, 'store_paper_purchase:edit', roleList)}
              activeWarehouseScope={activeWarehouseScope}
              writeWarehouseId={activeWriteWarehouseId}
              onShowToast={showToast}
            />
          ) : activeTab === 'store_inventory' ? (
            <WarehouseInboundOutboundView
              warehouses={accessibleWarehouses}
              activeWarehouseScope={activeWarehouseScope}
              writeWarehouseId={activeWriteWarehouseId}
              canSwitchAll={canSwitchMultipleWarehouses}
              products={products}
              orders={warehouseOrders}
              transfers={stockTransfers}
              fleetVehicles={warehouseFleetVehicles}
              sheetsConfig={sheetsConfig}
              currentUser={currentUser}
              canInbound={hasPermission(currentUser, 'store_inventory:inbound', roleList)}
              canOutbound={hasPermission(currentUser, 'store_inventory:outbound', roleList)}
              canManage={hasPermission(currentUser, 'store_inventory:manage', roleList)}
              onShowToast={showToast}
            />
          ) : activeTab === 'store_transfers' ? (
            <StockTransferView
              warehouses={warehouses}
              transfers={stockTransfers}
              onUpdateTransfers={setStockTransfers}
              products={products}
              fleetVehicles={fleetVehicles}
              currentUser={currentUser}
              activeWarehouseScope={activeWarehouseScope}
              canSwitchAll={canSwitchWarehouses}
              allowedWarehouseIds={allowedWarehouseIds}
              canCreate={hasPermission(currentUser, 'store_transfers:create', roleList)}
              canReceive={hasPermission(currentUser, 'store_transfers:receive', roleList)}
              onRefreshTransfers={refreshWarehousesAndTransfers}
              onShowToast={showToast}
            />
          ) : activeTab === 'cashvan' ? (
            <CashvanManagementView
              currentUser={currentUser}
              products={products}
              customers={warehouseCustomers}
              fleetVehicles={warehouseFleetVehicles}
              routes={warehouseRoutes}
              staffList={staffList}
              warehouses={accessibleWarehouses}
              activeWarehouseScope={activeWarehouseScope}
              writeWarehouseId={activeWriteWarehouseId}
              canLoad={hasPermission(currentUser, 'cashvan:load', roleList)}
              canApproveStock={hasPermission(currentUser, 'cashvan:approve_stock', roleList)}
              canSell={hasPermission(currentUser, 'cashvan:sell', roleList)}
              canCloseDay={hasPermission(currentUser, 'cashvan:close_day', roleList)}
              canApproveSettlement={hasPermission(currentUser, 'cashvan:approve_settlement', roleList)}
              onShowToast={showToast}
            />
          ) : activeTab === 'cashvan_promotions' ? (
            <CashvanPromotionManagementView
              currentUser={currentUser}
              products={products}
              warehouses={accessibleWarehouses}
              routes={warehouseRoutes}
              canManage={hasPermission(currentUser, 'cashvan:promo_manage', roleList)}
              onShowToast={showToast}
            />
          ) : activeTab === 'customer_receivables' ? (
            <CustomerReceivablesView
              currentUser={currentUser}
              roleList={roleList}
              sheetsConfig={sheetsConfig}
              onShowToast={showToast}
            />
          ) : activeTab === 'location_tracking' ? (
            <LocationTrackingView
              staffList={warehouseStaffList}
              roleList={roleList}
              currentUser={currentUser}
              reporterState={staffLocationReporter}
              onShowToast={showToast}
            />
          ) : activeTab === 'audit_log' ? (
            <AuditLogView
              sheetsConfig={sheetsConfig}
              currentUser={currentUser}
              roleList={roleList}
              onShowToast={showToast}
              onOpenSettings={
                hasPermission(currentUser, 'settings:manage', roleList)
                  ? () => handleSelectTab('settings')
                  : undefined
              }
            />
          ) : activeTab === 'chat_lounge' ? (
            <ChatLoungeView
              currentUser={currentUser}
              onShowToast={showToast}
            />
          ) : activeTab === 'settings' ? (
            <SettingsModal
              isOpen={true}
              sheetsConfig={sheetsConfig}
              onUpdateSheetsConfig={handleUpdateSheetsConfig}
              onRefreshFromSheets={handleRefreshFromSheets}
              onShowToast={showToast}
            />
          ) : activeTab === 'new_order' ? (
            <OrderFormModal
              isOpen={true}
              currentUser={currentUser}
              products={products}
              customers={warehouseCustomers}
              routes={warehouseRoutes}
              staffList={warehouseStaffList}
              existingOrders={warehouseOrders}
              initialCustomer={preselectedCustomerForOrder}
              editingOrder={editingOrder}
              onClose={() => {
                setEditingOrder(null);
                setPreselectedCustomerForOrder(null);
                handleSelectTab('orders');
              }}
              onSubmitOrder={async (orderData) => {
                await handleCreateOrder(orderData);
                setEditingOrder(null);
                setPreselectedCustomerForOrder(null);
                handleSelectTab('orders');
              }}
              onUpdateOrder={async (order) => {
                await handleUpdateOrder(order);
                setEditingOrder(null);
                setPreselectedCustomerForOrder(null);
                handleSelectTab('orders');
              }}
              onRefreshProducts={async () => {
                const coreSpreadsheetId = resolveDomainSpreadsheetId(sheetsConfig, 'core');
                if (coreSpreadsheetId) {
                  const freshProducts = await fetchProductsFromSheet(coreSpreadsheetId);
                  if (freshProducts && freshProducts.length > 0) {
                    setProducts(freshProducts);
                    showToast(
                      'success',
                      'อัปเดตแคตตาล็อกสำเร็จ',
                      'ดึงข้อมูลสินค้าล่าสุดจาก Google Sheets เรียบร้อยแล้ว'
                    );
                  }
                }
              }}
              onRefreshCustomers={handleRefreshCustomers}
              sheetsConnected={!!sheetsConfig?.spreadsheetId}
            />
          ) : (
            <DashboardView
              orders={ordersForCurrentView}
              customers={warehouseCustomers}
              routes={warehouseRoutes}
              staffList={warehouseStaffList}
              currentUser={currentUser}
              warehouses={accessibleWarehouses}
              activeWarehouseScope={activeWarehouseScope}
              onSelectWarehouseScope={canSwitchMultipleWarehouses ? handleSelectWarehouseScope : undefined}
              onOpenNewOrder={() => { setEditingOrder(null); setPreselectedCustomerForOrder(null); handleSelectTab('new_order'); }}
              onNavigateToLogistics={() => handleSelectTab('logistics_sales')}
              onNavigateToCustomers={() => handleSelectTab('customers')}
            />
          )}
          </Suspense>
        </main>
        <ChatMiniPlayerBar
          onOpenChatLounge={() => handleSelectTab('chat_lounge')}
        />
        <FloatingMessengerDock
          currentUser={currentUser}
          onOpenChatLounge={() => handleSelectTab('chat_lounge')}
          onShowToast={showToast}
        />
      </div>

      {/* Modals */}
      <Suspense fallback={null}>
      {isNewCustomerOpen && (
        <NewCustomerModal
          isOpen={isNewCustomerOpen}
          onClose={() => setIsNewCustomerOpen(false)}
          currentUser={currentUser}
          routes={routes}
          customers={customers}
          onSaveCustomer={handleSaveCustomer}
          sheetsConnected={!!sheetsConfig?.spreadsheetId}
        />
      )}

      {isNewOrderOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[55] bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center overflow-y-auto p-3 sm:p-6"
          onClick={() => {
            setIsNewOrderOpen(false);
            setEditingOrder(null);
            setPreselectedCustomerForOrder(null);
          }}
        >
          <div className="w-full max-w-5xl my-auto" onClick={(e) => e.stopPropagation()}>
            <OrderFormModal
              isOpen={isNewOrderOpen}
              currentUser={currentUser}
              products={products}
              customers={customers}
              routes={routes}
              staffList={staffList}
              existingOrders={orders}
              initialCustomer={preselectedCustomerForOrder}
              editingOrder={editingOrder}
              onClose={() => {
                setIsNewOrderOpen(false);
                setEditingOrder(null);
                setPreselectedCustomerForOrder(null);
              }}
              onSubmitOrder={handleCreateOrder}
              onUpdateOrder={handleUpdateOrder}
              onRefreshProducts={async () => {
                const coreSpreadsheetId = resolveDomainSpreadsheetId(sheetsConfig, 'core');
                if (coreSpreadsheetId) {
                  const freshProducts = await fetchProductsFromSheet(coreSpreadsheetId);
                  if (freshProducts && freshProducts.length > 0) {
                    setProducts(freshProducts);
                    showToast(
                      'success',
                      'อัปเดตแคตตาล็อกสำเร็จ',
                      `ดึงข้อมูลสินค้าจริงจาก Google Sheets แล้ว ${freshProducts.length} รายการ`
                    );
                  }
                }
              }}
              onRefreshCustomers={async () => {
                const salesSpreadsheetId = resolveDomainSpreadsheetId(sheetsConfig, 'sales');
                if (salesSpreadsheetId) {
                  const freshCustomers = await fetchCustomersFromSheet(salesSpreadsheetId);
                  if (freshCustomers && freshCustomers.length > 0) {
                    setCustomers(sanitizeCustomerData(freshCustomers));
                    showToast(
                      'success',
                      'อัปเดตข้อมูลลูกค้าสำเร็จ',
                      `ดึงข้อมูลลูกค้าจริงจาก Google Sheets แล้ว ${freshCustomers.length} รายการ`
                    );
                  }
                }
              }}
              sheetsConnected={!!sheetsConfig?.spreadsheetId}
            />
          </div>
        </div>
      )}

      {selectedOrderForDetail && (
        <OrderDetailModal
          order={selectedOrderForDetail}
          currentUser={currentUser}
          products={products}
          customers={customers}
          routes={routes}
          onClose={() => setSelectedOrderForDetail(null)}
          onUpdateStatus={handleUpdateStatus}
          onEditOrder={handleStartEditOrder}
          onDeleteOrder={handleDeleteOrder}
          onQuickSaveBillNumber={
            hasPermission(currentUser, 'sales_billing:edit', roleList)
              ? handleSaveOrderBillNumber
              : undefined
          }
          publicTrackingBaseUrl={sheetsConfig.publicTrackingBaseUrl}
        />
      )}

      {isRoleSwitcherOpen && (
        <RoleSwitcherModal
          isOpen={isRoleSwitcherOpen}
          currentUser={currentUser}
          roleList={roleList}
          staffList={staffList}
          onSelectUser={handleSwitchUser}
          onClose={() => setIsRoleSwitcherOpen(false)}
          onLogout={handleLogout}
          onOpenUserManagement={() => {
            setIsRoleSwitcherOpen(false);
            handleSelectTab('users');
          }}
          onUpdateProfile={handleUpdateOwnProfile}
          onChangePassword={handleChangeOwnPassword}
          hasExistingPassword={Boolean(
            (() => {
              const matched = staffList.find(
                (u) =>
                  u.email.trim().toLowerCase() === (currentUser.email || '').trim().toLowerCase()
              );
              return (
                matched?.hasPassword ||
                Boolean((matched?.password || '').trim()) ||
                currentUser.hasPassword ||
                Boolean((currentUser.password || '').trim())
              );
            })()
          )}
        />
      )}
      </Suspense>

      {confirmDialog.isOpen && (
        <ConfirmModal
          isOpen={confirmDialog.isOpen}
          title={confirmDialog.title}
          message={confirmDialog.message}
          confirmText={confirmDialog.confirmText}
          isDestructive={confirmDialog.isDestructive}
          onConfirm={confirmDialog.onConfirm}
          onClose={() => setConfirmDialog((prev) => ({ ...prev, isOpen: false }))}
        />
      )}

      {saveSuccessPopup && !savedCustomerSuccessPopup && (
        <SaveSuccessModal
          isOpen={Boolean(saveSuccessPopup)}
          title={saveSuccessPopup.title}
          message={saveSuccessPopup.message}
          savedAt={saveSuccessPopup.savedAt}
          onClose={() => setSaveSuccessPopup(null)}
        />
      )}

      {/* Popup ยืนยันการบันทึกข้อมูลลูกค้าสำเร็จ + ชวนเช็คอินร้านนี้ทันที */}
      {savedCustomerSuccessPopup && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[1510] bg-slate-900/65 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => setSavedCustomerSuccessPopup(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl w-fit min-w-[min(100%,300px)] max-w-[min(100%,440px)] shadow-2xl border border-slate-200 overflow-hidden animate-in fade-in zoom-in-95 duration-150"
          >
            <div className="relative p-5 sm:p-6 text-center">
              <button
                type="button"
                onClick={() => setSavedCustomerSuccessPopup(null)}
                aria-label="ปิดหน้าต่าง"
                className="absolute top-3.5 right-3.5 p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>

              <div className="w-14 h-14 mx-auto mb-3.5 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center ring-8 ring-emerald-50">
                <CheckCircle2 className="w-8 h-8" />
              </div>

              <p className="text-[11px] font-bold tracking-wide text-emerald-700 uppercase">
                ยืนยันสถานะการทำรายการ
              </p>

              <h3 className="mt-0.5 text-lg font-extrabold text-slate-900 leading-snug break-words">
                {savedCustomerSuccessPopup.isEdit ? 'อัปเดตข้อมูลสำเร็จ!' : 'บันทึกข้อมูลสำเร็จ!'}
              </h3>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed break-words">
                บันทึกข้อมูลร้านค้าลงฐานข้อมูลเรียบร้อยแล้ว
              </p>

              {/* Saved Store Summary */}
              <div className="mt-4 p-3 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center gap-3 text-left">
                {savedCustomerSuccessPopup.customer.photoUrls?.[0] &&
                getDriveImageDisplayUrl(savedCustomerSuccessPopup.customer.photoUrls[0], 200) ? (
                  <img
                    src={getDriveImageDisplayUrl(savedCustomerSuccessPopup.customer.photoUrls[0], 200)}
                    alt={savedCustomerSuccessPopup.customer.name}
                    className="w-12 h-12 rounded-lg object-cover border border-slate-200 shrink-0 bg-white"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-lg bg-blue-50 text-blue-600 border border-blue-100 flex items-center justify-center shrink-0">
                    <Store className="w-5 h-5" />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-slate-900 leading-snug break-words">
                    {savedCustomerSuccessPopup.customer.name}
                  </p>
                  {savedCustomerSuccessPopup.customer.phone && (
                    <p className="text-xs text-slate-500 flex items-center gap-1 mt-0.5 break-all">
                      <Phone className="w-3 h-3 shrink-0 text-slate-400" />
                      <span>{savedCustomerSuccessPopup.customer.phone}</span>
                    </p>
                  )}
                </div>
              </div>

              {/* Prompt Question */}
              <div className="mt-4 p-3.5 rounded-xl bg-emerald-50/80 border border-emerald-200/80">
                <p className="text-sm font-bold text-emerald-900 leading-snug break-words">
                  ต้องการเช็คอินร้านนี้เลยไหม?
                </p>
                <p className="text-[11px] text-emerald-700 mt-0.5 leading-relaxed break-words">
                  กดปุ่มด้านล่างเพื่อเข้าหน้าเช็คอินร้านนี้ได้ทันที
                </p>
              </div>

              {/* Action Buttons */}
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    const targetCustomer = savedCustomerSuccessPopup.customer;
                    setSavedCustomerSuccessPopup(null);
                    setPreselectedCustomerForCheckIn(targetCustomer);
                    handleSelectTab('checkin');
                  }}
                  className="flex-1 min-w-[160px] inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] text-white text-sm font-bold shadow-sm transition-all cursor-pointer whitespace-nowrap"
                >
                  <MapPin className="w-4 h-4 shrink-0" />
                  <span>เช็คอินร้านนี้เลย</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSavedCustomerSuccessPopup(null)}
                  className="min-w-[104px] inline-flex items-center justify-center px-4 py-3 rounded-xl bg-slate-100 hover:bg-slate-200 active:scale-[0.98] text-slate-700 text-sm font-semibold transition-all cursor-pointer whitespace-nowrap"
                >
                  ไว้ทีหลัง
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Background Sync Floating Indicator (shown ONLY while actively syncing or when retry is needed) */}
      {pendingSyncJobs.length > 0 && (() => {
        const activeJobs = pendingSyncJobs.filter(
          (j) => j.status === 'syncing' || j.status === 'pending'
        );
        const failedJobs = pendingSyncJobs.filter((j) => j.status === 'failed');
        const currentJob = activeJobs[0] || failedJobs[0];
        const isSyncingNow = activeJobs.length > 0;
        return (
          <div className="fixed bottom-4 lg:bottom-5 right-3 sm:right-5 z-40 max-w-[calc(100vw-1.5rem)] sm:max-w-sm animate-in fade-in slide-in-from-bottom-2 duration-150">
            <div
              className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl shadow-lg border text-xs ${
                isSyncingNow
                  ? 'bg-white border-blue-200 text-slate-800'
                  : 'bg-amber-50 border-amber-300 text-amber-900'
              }`}
            >
              {isSyncingNow ? (
                <Loader2 className="w-4 h-4 text-[#1D4ED8] animate-spin shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
              )}
              <div className="min-w-0 flex-1">
                <p className="font-bold leading-tight truncate">
                  {isSyncingNow
                    ? `กำลังซิงค์ข้อมูลขึ้นระบบ (${activeJobs.length} รายการ)`
                    : `ค้างซิงค์ ${failedJobs.length} รายการ`}
                </p>
                {currentJob && (
                  <p className="text-[11px] text-slate-500 truncate mt-0.5">
                    {currentJob.label}
                  </p>
                )}
              </div>
              {!isSyncingNow && failedJobs.length > 0 && (
                <button
                  type="button"
                  onClick={handleRetryFailedSyncJobs}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#1D4ED8] hover:bg-blue-700 text-white font-bold text-[11px] shrink-0 cursor-pointer transition-colors"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>ลองส่งใหม่</span>
                </button>
              )}
            </div>
          </div>
        );
      })()}
      <ScreenCaptureWidget
        activePageTitle={activeTab}
        onShowToast={showToast}
      />
    </div>
    </ChatLoungeProvider>
  );
}
