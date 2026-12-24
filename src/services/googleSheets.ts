import { Order, OrderItem, FreebieItem, Route, StaffUser, Product, Customer, StoreCheckIn, Expense, DepositRecord, HiredVehicleTripRecord, VehicleMaintenanceRecord, FleetVehicle, DailyRouteSchedule, RouteScheduleHistoryEntry, RouteScheduleActionType, PartnerDepositVehicle, PartnerDepositDeduction, PartnerDepositWithdrawal, PartnerDepositStatus, PartnerCompanyLoan, PartnerCompanyLoanStatus, PartnerLoanRepayment, RoleDefinition, CompletedJobsRateConfig, CompletedJobWhtPercent, HiredTransferSlip, HiredTransferSlipCategory, OnlineCustomerCase, OnlineCustomerCasePlatform, OnlineCustomerCaseStatus, OnlineCustomerCaseTabType, OnlineDeliveryPodRecord, OnlineDeliveryPodStatus, DailyStockCountRecord, WarehouseSaleRecord, WarehouseSaleItem, DriverDailyDeliveryRow, DriverDailyExpenseLogRecord, WaterPaperPurchaseRecord, AuditLogEntry, AuditLogModule, AuditLogAction } from '../types';
import { normalizeThaiPhone, formatPhoneForGoogleSheets } from '../utils/phoneUtils';
import { getThailandDateIso, getTodayThailandDateIso, parseDateRobust } from '../utils/dateUtils';
import {
  normalizeCustomerNameKey,
  normalizeCustomerPhoneKey,
  isSyntheticRowId,
} from '../utils/customerDuplicateUtils';
import {
  OnlineDeliveryStatus,
  OnlineOrderRawRow,
  OnlinePostalRouteMapping,
  SALES_DELIVERY_MIN_PAID_PACKS,
  buildCrossDateOrderSkuKey,
  buildOnlineDeliveryPlanRowsFromSalesOrder,
  buildOnlineRowDedupKey,
  buildOrderGroupKey,
  buildSalesOrdersFromOnlineDeliveryPlanRows,
  calculateRowsPaidMainPacks,
  extractParentOrderNumberFromStop,
  findDuplicateOnlinePlanRows,
  getOnlineStatusLabelThai,
  hasManualPiggybackTag,
  hasMcPulledTag,
  isOrderRowBelongingToSalesOrder,
  isPendingMcInboxRow,
  isPiggybackSalesRow,
  isSalesMotocycleOrderNumber,
  mapSalesStatusToOnlineStatus,
  parseOnlineStatusFromThai,
  stampManualPiggybackTag,
  stampManualSalesPlanTag,
  stampMcPulledTag,
  stripMcPulledTag,
} from '../utils/onlineOrderCsv';
import {
  isPriorDateWithinWindow,
  isUnfinishedOnlineStatus,
  parseCarryoverMeta,
  stampCarryoverSellerNote,
} from '../utils/carryoverUtils';
import { stampUrgentCancelSellerNote } from '../utils/urgentCancelUtils';
import {
  MAX_CONCURRENT_SESSIONS,
  mergeActiveSessionTokens,
  removeActiveSessionToken,
} from '../utils/dailySession';
import {
  ShopeeTaxInvoiceItem,
  ShopeeTaxInvoiceRecord,
  normalizeBranchCode,
  normalizeShopeeOrderNumber,
  normalizeShopeePhone,
  normalizeThaiTaxId,
  parseMoneyNumber,
} from '../utils/shopeeTaxInvoice';
import {
  parsePermissionOverridesJson,
  sanitizePermissionsList,
  sanitizeRoleColor,
  sanitizeScopesMap,
  sanitizeSecondaryRoles,
  sanitizeTeamGroup,
  serializePermissionOverrides,
  serializeSecondaryRoles,
} from './permissions';
import {
  deleteRoleFromSupabase,
  deleteRouteFromSupabase,
  deleteWarehouseSaleFromSupabase,
  deleteWaterPaperPurchaseFromSupabase,
  fetchDailyStockCountsFromSupabase,
  fetchProductsFromSupabase,
  fetchRolesFromSupabase,
  fetchRoutesFromSupabase,
  fetchSharedSystemConfigFromSupabase,
  fetchUsersFromSupabase,
  fetchWarehouseSalesFromSupabase,
  fetchWaterPaperPricePerSheetFromSupabase,
  fetchWaterPaperPurchasesFromSupabase,
  isSupabaseCorePrimaryActive,
  recordStaffLoginSessionViaSupabase,
  removeStaffLoginSessionViaSupabase,
  saveSharedSystemConfigToSupabase,
  saveWaterPaperPricePerSheetToSupabase,
  setStaffPasswordViaSupabase,
  upsertDailyStockCountsBatchToSupabase,
  upsertRolesBatchToSupabase,
  upsertRoleToSupabase,
  upsertRouteToSupabase,
  upsertUserToSupabase,
  upsertWarehouseSaleToSupabase,
  upsertWaterPaperPurchaseToSupabase,
} from './coreSupabaseService';
import {
  deleteCustomerFromSupabase,
  deleteExpenseFromSupabase,
  deleteOrderFromSupabase,
  fetchCheckInsFromSupabase,
  fetchCustomersFromSupabase,
  fetchDepositsFromSupabase,
  fetchExpensesFromSupabase,
  fetchOrdersFromSupabase,
  isSupabaseSalesPrimaryActive,
  updateOrderBillNumbersBatchInSupabase,
  updateOrderStatusInSupabase,
  upsertCheckInToSupabase,
  upsertCustomerToSupabase,
  upsertDepositToSupabase,
  upsertExpenseToSupabase,
  upsertOrderToSupabase,
} from './salesSupabaseService';
import {
  appendRouteScheduleHistoryToSupabase,
  deleteDailyRouteScheduleFromSupabase,
  deleteFleetVehicleFromSupabase,
  deleteHiredTransferSlipFromSupabase,
  deleteHiredVehicleTripFromSupabase,
  deleteMaintenanceFromSupabase,
  deletePartnerCompanyLoanFromSupabase,
  deletePartnerDepositDeductionFromSupabase,
  deletePartnerDepositHistoryForVehicleFromSupabase,
  deletePartnerDepositVehicleFromSupabase,
  deletePartnerDepositWithdrawalFromSupabase,
  deletePartnerLoanRepaymentFromSupabase,
  fetchDailyRouteSchedulesFromSupabase,
  fetchFleetVehiclesFromSupabase,
  fetchHiredRateConfigFromSupabase,
  fetchHiredTransferSlipsFromSupabase,
  fetchHiredVehicleTripsFromSupabase,
  fetchMaintenanceFromSupabase,
  fetchPartnerDepositDataFromSupabase,
  fetchRouteScheduleHistoryFromSupabase,
  isSupabaseLogisticsPrimaryActive,
  saveHiredRateConfigToSupabase,
  upsertBatchDailyRouteSchedulesToSupabase,
  upsertDailyRouteScheduleToSupabase,
  upsertFleetVehicleToSupabase,
  upsertHiredTransferSlipToSupabase,
  upsertHiredTransferSlipsBatchToSupabase,
  upsertHiredVehicleTripToSupabase,
  upsertMaintenanceToSupabase,
  upsertPartnerCompanyLoanToSupabase,
  upsertPartnerDepositDeductionToSupabase,
  upsertPartnerDepositVehicleToSupabase,
  upsertPartnerDepositWithdrawalToSupabase,
  upsertPartnerLoanRepaymentsBatchToSupabase,
} from './logisticsSupabaseService';
import {
  OnlineOpsFetchOptions,
  deleteDeliveryPlanRowsByIdsFromSupabase,
  deleteDriverDailyExpenseLogFromSupabase,
  deleteOnlineAddressPinFromSupabase,
  deleteOnlineCustomerCaseFromSupabase,
  fetchAllDeliveryPlansFromSupabase,
  fetchDeliveryPlanFromSupabase,
  fetchDeliveryPlanRowsByOrderNumbersFromSupabase,
  fetchDriverDailyExpenseLogsFromSupabase,
  fetchOnlineAddressPinsFromSupabase,
  fetchOnlineCustomerCasesFromSupabase,
  fetchOnlineDeliveryPodsFromSupabase,
  fetchOnlinePostalRoutesFromSupabase,
  fetchOnlineTaxInvoicesFromSupabase,
  fetchPiggybackSalesDeliveryPlanFromSupabase,
  insertDeliveryPlanRowsToSupabase,
  isSupabaseOnlineOpsPrimaryActive,
  saveDriverDailyExpenseLogToSupabase,
  updateDeliveryPlanRowsByIdInSupabase,
  upsertOnlineAddressPinsToSupabase,
  upsertOnlineCustomerCaseToSupabase,
  upsertOnlineDeliveryPodToSupabase,
  upsertOnlinePostalRoutesBatchToSupabase,
  upsertOnlineTaxInvoicesBatchToSupabase,
} from './onlineOpsSupabaseService';

export const USERS_TAB_NAME = 'Users';
export const ROLES_TAB_NAME = 'ระดับสิทธิ์ (Roles)';
export const ORDERS_TAB_NAME = 'Orders';
export const PRODUCTS_TAB_NAME = 'Products';
export const CUSTOMERS_TAB_NAME = 'Customers';
export const ROUTES_TAB_NAME = 'routes';
export const CHECKIN_TAB_NAME = 'CheckIn';
export const EXPENSES_TAB_NAME = 'Expenses';
export const DEPOSITS_TAB_NAME = 'Deposits';
export const PARTNER_DEPOSIT_VEHICLES_TAB_NAME = 'PartnerDepositVehicles';
export const PARTNER_DEPOSIT_DEDUCTIONS_TAB_NAME = 'PartnerDepositDeductions';
export const PARTNER_DEPOSIT_WITHDRAWALS_TAB_NAME = 'PartnerDepositWithdrawals';
export const PARTNER_COMPANY_LOANS_TAB_NAME = 'PartnerCompanyLoans';
export const PARTNER_LOAN_REPAYMENTS_TAB_NAME = 'PartnerLoanRepayments';
export const HIRED_VEHICLES_TAB_NAME = 'HiredVehicles';
export const HIRED_RATE_CONFIG_TAB_NAME = 'HiredRateConfig';
export const HIRED_TRANSFER_SLIPS_TAB_NAME = 'HiredTransferSlips';
export const MAINTENANCE_TAB_NAME = 'VehicleMaintenance';
export const FLEET_VEHICLES_TAB_NAME = 'FleetVehicles';
export const SYSTEM_CONFIG_TAB_NAME = 'SystemConfig';
export const ONLINE_DELIVERY_PLAN_TAB_NAME = 'OnlineDeliveryPlan';
export const SALES_DELIVERY_PLAN_TAB_NAME = 'SalesDeliveryPlan';
export const ONLINE_POSTAL_ROUTES_TAB_NAME = 'OnlinePostalRoutes';
export const ONLINE_CUSTOMER_CASES_TAB_NAME = 'OnlineCustomerCases';
export const ONLINE_ADDRESS_PINS_TAB_NAME = 'OnlineAddressPins';
export const ONLINE_TAX_INVOICES_TAB_NAME = 'OnlineTaxInvoices';
export const DAILY_ROUTE_SCHEDULES_TAB_NAME = 'DailyRouteSchedules';
export const ROUTE_SCHEDULE_HISTORY_TAB_NAME = 'RouteScheduleHistory';
export const DAILY_STOCK_COUNTS_TAB_NAME = 'DailyStockCounts';
export const WAREHOUSE_SALES_TAB_NAME = 'WarehouseSales';
export const WATER_PAPER_PURCHASES_TAB_NAME = 'WaterPaperPurchases';
export const DRIVER_DAILY_EXPENSE_LOG_TAB_NAME = 'DriverDailyExpenseLog';

// --- Multi-Workbook Domain Sheet Router ---
export type SheetDatabaseDomain = 'core' | 'sales' | 'logistics' | 'onlineOps' | 'auditLog';

export const DOMAIN_SHEET_TABS: Record<SheetDatabaseDomain, readonly string[]> = {
  core: [
    USERS_TAB_NAME,
    ROLES_TAB_NAME,
    PRODUCTS_TAB_NAME,
    DAILY_STOCK_COUNTS_TAB_NAME,
    WAREHOUSE_SALES_TAB_NAME,
    WATER_PAPER_PURCHASES_TAB_NAME,
    ROUTES_TAB_NAME,
    SYSTEM_CONFIG_TAB_NAME,
  ],
  sales: [
    ORDERS_TAB_NAME,
    CUSTOMERS_TAB_NAME,
    CHECKIN_TAB_NAME,
    EXPENSES_TAB_NAME,
    DEPOSITS_TAB_NAME,
  ],
  logistics: [
    FLEET_VEHICLES_TAB_NAME,
    HIRED_VEHICLES_TAB_NAME,
    HIRED_RATE_CONFIG_TAB_NAME,
    HIRED_TRANSFER_SLIPS_TAB_NAME,
    MAINTENANCE_TAB_NAME,
    PARTNER_DEPOSIT_VEHICLES_TAB_NAME,
    PARTNER_DEPOSIT_DEDUCTIONS_TAB_NAME,
    PARTNER_DEPOSIT_WITHDRAWALS_TAB_NAME,
    DAILY_ROUTE_SCHEDULES_TAB_NAME,
    ROUTE_SCHEDULE_HISTORY_TAB_NAME,
  ],
  onlineOps: [
    ONLINE_DELIVERY_PLAN_TAB_NAME,
    SALES_DELIVERY_PLAN_TAB_NAME,
    ONLINE_POSTAL_ROUTES_TAB_NAME,
    'OnlineDeliveryPOD',
    ONLINE_ADDRESS_PINS_TAB_NAME,
    ONLINE_TAX_INVOICES_TAB_NAME,
    ONLINE_CUSTOMER_CASES_TAB_NAME,
    DRIVER_DAILY_EXPENSE_LOG_TAB_NAME,
  ],
  auditLog: [],
};

export const extractSheetId = (raw?: string | null): string => {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  const urlMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (urlMatch && urlMatch[1]) return urlMatch[1];
  return trimmed;
};

/**
 * Resolve the Google Spreadsheet ID for a given domain.
 * Always falls back to Core Master (`config.spreadsheetId`) when a domain-specific ID is empty,
 * so the app keeps working seamlessly before/during file migration.
 */
export const resolveDomainSpreadsheetId = (
  config:
    | {
        spreadsheetId?: string;
        salesSpreadsheetId?: string;
        logisticsSpreadsheetId?: string;
        onlineOpsSpreadsheetId?: string;
        auditLogSpreadsheetId?: string;
      }
    | null
    | undefined,
  domain: SheetDatabaseDomain
): string => {
  const coreId = extractSheetId(config?.spreadsheetId);
  if (domain === 'core') return coreId;
  if (domain === 'sales') return extractSheetId(config?.salesSpreadsheetId) || coreId;
  if (domain === 'logistics') return extractSheetId(config?.logisticsSpreadsheetId) || coreId;
  if (domain === 'onlineOps') return extractSheetId(config?.onlineOpsSpreadsheetId) || coreId;
  if (domain === 'auditLog') return extractSheetId(config?.auditLogSpreadsheetId) || coreId;
  return coreId;
};

// หัวคอลัมภ์มาตรฐาน 18 คอลัมน์สำหรับฐานข้อมูลออเดอร์ (ใช้เฉพาะปุ่มปรับแก้ในหน้าตั้งค่าระบบ)
export const ORDER_HEADERS_CANONICAL = [
  'เลขที่ออเดอร์',
  'วันที่',
  'เวลา',
  'รหัสพนักงานขาย',
  'ชื่อพนักงานขาย',
  'ชื่อลูกค้า',
  'เบอร์ติดต่อ',
  'วันที่ต้องการให้ส่ง',
  'รายการสินค้า',
  'จำนวน',
  'ยอดรวมก่อนลด',
  'ส่วนลด',
  'ยอดเงินสุทธิ',
  'วิธีชำระเงิน',
  'หมายเหตุ',
  'พิกัดแผนที่',
  'สถานะ',
  'อัปเดตล่าสุด'
];

export const LEGACY_DEFAULT_GAS_URL = 'https://script.google.com/macros/s/AKfycbzfqWujgz3EhJJ4fJ6DEf6J6RibJvyp_b8QA2OwVAhN1WG4gVEr2OnrOXtqvJnJqMU9/exec';
export const DEFAULT_GAS_URL = 'https://script.google.com/macros/s/AKfycbzlUqmp9Qf4MT4t_m74j26IEU_wOMv3t41mVIJp3ZL8-4e4KqZgjOPE1rucgi6Feg/exec';

export const KNOWN_DEAD_GAS_URLS = new Set<string>([
  LEGACY_DEFAULT_GAS_URL,
  DEFAULT_GAS_URL,
]);

export const isKnownDeadGasUrl = (url?: string): boolean => {
  const trimmed = String(url || '').trim();
  if (!trimmed) return false;
  return KNOWN_DEAD_GAS_URLS.has(trimmed);
};

export const normalizeGasUrl = (url?: string): string => {
  const trimmed = String(url || '').trim();
  if (!trimmed || trimmed === LEGACY_DEFAULT_GAS_URL) {
    return DEFAULT_GAS_URL;
  }
  return trimmed;
};

export const testGasConnection = async (
  testUrl?: string
): Promise<{ success: boolean; message: string; isHtml?: boolean; isNotFound?: boolean }> => {
  let url = testUrl;
  if (!url) {
    try {
      const savedConfig = localStorage.getItem('iora_sheets_config');
      if (savedConfig) {
        const parsed = JSON.parse(savedConfig);
        url = parsed.gasUrl;
      }
    } catch (e) {}
  }
  url = normalizeGasUrl(url);
  if (!url || !url.trim()) {
    return { success: false, message: 'ยังไม่ได้ระบุ Google Apps Script URL' };
  }
  const cleanUrl = url.trim();
  try {
    const res = await fetch(cleanUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ action: 'ping' }),
    });
    if (res.status === 404) {
      return {
        success: false,
        isNotFound: true,
        message:
          'ไม่พบลิงก์ Google Apps Script นี้ (HTTP 404) — สคริปต์เดิมถูกลบไปแล้ว (มักเกิดจากการลบ Google Sheet ที่ผูกสคริปต์ไว้) กรุณาสร้าง Standalone Apps Script ใหม่ที่ script.google.com แล้วนำลิงก์ /exec ใหม่มาวาง',
      };
    }
    const text = await res.text();
    if (text.includes('<!DOCTYPE html>') || text.includes('<html')) {
      return {
        success: false,
        isHtml: true,
        message:
          "GAS ส่งหน้าเว็บล็อกอิน (HTML) กลับมา: โปรดไปที่ Apps Script แล้วตั้งค่า 'Who has access' เป็น 'Anyone' (ทุกคน) แล้ว Deploy ใหม่",
      };
    }
    let json;
    try {
      json = JSON.parse(text);
    } catch (e) {
      return {
        success: false,
        message: 'การตอบกลับไม่ใช่ JSON (ตรวจพบข้อความ): ' + text.substring(0, 80),
      };
    }
    if (json.error && json.error !== 'Invalid action') {
      return { success: false, message: json.error };
    }
    return { success: true, message: 'เชื่อมต่อกับ Google Apps Script สำเร็จเรียบร้อย!' };
  } catch (err: any) {
    if (isKnownDeadGasUrl(cleanUrl)) {
      return {
        success: false,
        isNotFound: true,
        message:
          'ลิงก์ Apps Script เดิมนี้ใช้งานไม่ได้แล้ว (HTTP 404) เนื่องจากไฟล์ Google Sheet เดิมที่ผูกสคริปต์ไว้ถูกลบ — กรุณาสร้าง Standalone Apps Script ใหม่ที่ script.google.com (ไม่ต้องผูกกับ Google Sheet) แล้วนำลิงก์ /exec ใหม่มาวางด้านบน',
      };
    }
    const rawMsg = String(err?.message || '');
    if (rawMsg === 'Failed to fetch' || err?.name === 'TypeError') {
      return {
        success: false,
        message:
          'ไม่สามารถติดต่อ Google Apps Script URL นี้ได้ (Failed to fetch) — อาจเกิดจากลิงก์ถูกลบ (404), URL ไม่ถูกต้อง (ต้องลงท้ายด้วย /exec) หรือตอน Deploy ยังไม่ได้ตั้ง Who has access = Anyone',
      };
    }
    return {
      success: false,
      message: rawMsg || 'ไม่สามารถติดต่อ Google Apps Script ได้ โปรดตรวจสอบ URL',
    };
  }
};

const gasRequest = async (spreadsheetId: string, action: string, sheet?: string, rowIndex?: number, rowData?: any[], extraPayload?: any) => {
  let gasUrlToUse = DEFAULT_GAS_URL;
  try {
    const savedConfig = localStorage.getItem('iora_sheets_config');
    if (savedConfig) {
      const parsed = JSON.parse(savedConfig);
      if (parsed.gasUrl) {
        gasUrlToUse = normalizeGasUrl(parsed.gasUrl);
      }
    }
  } catch (e) {
    // Ignore error reading from localStorage
  }
  const payload: any = { action, spreadsheetId, ...extraPayload };
  if (sheet) payload.sheet = sheet;
  if (rowIndex !== undefined) payload.rowIndex = rowIndex;
  if (rowData !== undefined) payload.rowData = rowData;
  
  try {
    const res = await fetch(gasUrlToUse, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify(payload)
    });
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch (e) {
      if (text.includes("<!DOCTYPE html>") || text.includes("<html")) {
         console.warn("[GAS Warning] Google Apps Script URL returned an HTML login page instead of JSON. Ensure 'Who has access' is set to 'Anyone'.");
         const htmlErr: any = new Error("GAS_HTML_LOGIN_REQUIRED");
         htmlErr.code = "GAS_HTML_LOGIN_REQUIRED";
         htmlErr.details = "ระบบตรวจพบการตั้งค่า GAS คืนค่าเป็นหน้าเว็บ (HTML)\nโปรดกลับไปตั้งค่า 'Who has access' (ผู้ที่มีสิทธิ์เข้าถึง) ใน Apps Script ให้เป็น 'Anyone' (ทุกคน) แล้ว Deploy ใหม่";
         throw htmlErr;
      }
      const jsonErr: any = new Error("GAS_INVALID_JSON");
      jsonErr.details = "การรับส่งข้อมูลผิดพลาด (ไม่ได้ส่งกลับเป็น JSON): " + text.substring(0, 100);
      throw jsonErr;
    }
    if (json.error) {
      throw new Error(json.error);
    }
    return json;
  } catch (err: any) {
    if (err.message !== "Invalid action" && err.message !== "GAS_HTML_LOGIN_REQUIRED") {
      console.warn("[GAS Notice]", err.message || err);
    }
    if (err.name === 'TypeError' && err.message === 'Failed to fetch') {
      const fetchErr: any = new Error("GAS_FAILED_TO_FETCH");
      fetchErr.details = "Failed to fetch: ไม่สามารถเชื่อมต่อกับ Google Apps Script ได้ โปรดตรวจสอบ GAS URL ในเมนูตั้งค่า และตรวจให้แน่ใจว่าตอน Deploy ได้ตั้งค่า 'Who has access' เป็น 'Anyone' (ทุกคน)";
      throw fetchErr;
    }
    throw err;
  }
};

export const getStatusLabelThai = (status: any): string => {
  switch (status) {
    case 'pending': return 'รอดำเนินการ';
    case 'confirmed': return 'ยืนยันแล้ว';
    case 'delivering': return 'กำลังจัดส่ง'; // fallback
    case 'shipped': return 'กำลังจัดส่ง';
    case 'completed': return 'จัดส่งสำเร็จ'; // fallback
    case 'delivered': return 'จัดส่งสำเร็จ';
    case 'cancelled': return 'ยกเลิก';
    default: return 'รอดำเนินการ';
  }
};


export const fixAndAlignOrderHeaders = async (
  spreadsheetId: string,
  sheetName = ORDERS_TAB_NAME
): Promise<{ success: boolean; message: string }> => {
  try {
    // 1. ตรวจสอบ/สร้างแท็บชีต
    await gasRequest(spreadsheetId, 'addSheet', sheetName);

    // 2. ดึงข้อมูลชีตปัจจุบัน
    const res = await gasRequest(spreadsheetId, 'getData', sheetName);

    if (!res || !res.values || res.values.length === 0) {
      // แผ่นงานว่างเปล่า ให้สร้างแถวที่ 1 ด้วย 18 หัวคอลัมภ์มาตรฐาน
      await gasRequest(spreadsheetId, 'appendRow', sheetName, undefined, ORDER_HEADERS_CANONICAL);
      return {
        success: true,
        message: `สร้างและใส่หัวคอลัมภ์ทั้ง 18 คอลัมน์ในแท็บ "${sheetName}" เรียบร้อยแล้ว`,
      };
    } else {
      // มีข้อมูลอยู่แล้ว ให้ปรับปรุงแถวที่ 1 (Row 1) ให้เป็นหัวคอลัมภ์มาตรฐาน
      await gasRequest(spreadsheetId, 'updateRow', sheetName, 1, ORDER_HEADERS_CANONICAL);
      return {
        success: true,
        message: `ปรับปรุงหัวคอลัมภ์ทั้ง 18 คอลัมน์ในแถวที่ 1 ของแท็บ "${sheetName}" ให้ตรงกับข้อมูลที่บันทึกเรียบร้อยแล้ว`,
      };
    }
  } catch (err: any) {
    console.error('fixAndAlignOrderHeaders error:', err);
    throw new Error(`ไม่สามารถปรับปรุงหัวคอลัมภ์ได้: ${err.message || err}`);
  }
};

export interface SharedSystemConfig {
  gasUrl?: string;
  onlineSpreadsheetId?: string;
  salesSpreadsheetId?: string;
  logisticsSpreadsheetId?: string;
  onlineOpsSpreadsheetId?: string;
  auditLogSpreadsheetId?: string;
  onlinePhotoFolderId?: string;
  paymentProofPhotoFolderId?: string;
  storePhotoFolderId?: string;
  checkInPhotoFolderId?: string;
  publicTrackingBaseUrl?: string;
  onlineUnavailableVehiclesByDateJson?: string;
  salesUnavailableVehiclesByDateJson?: string;
  requireDriverDailyMileage?: boolean;
  updatedAt?: string;
}

export interface DomainSheetTestResult {
  success: boolean;
  message: string;
  spreadsheetId: string;
  foundTabs: string[];
  missingTabs: string[];
  totalTabsInFile: number;
}

const isValidSharedGasUrl = (url?: string): boolean => {
  if (!url) return false;
  try {
    const parsed = new URL(url.trim());
    return (
      parsed.protocol === 'https:' &&
      (parsed.hostname === 'script.google.com' || parsed.hostname === 'script.googleusercontent.com')
    );
  } catch {
    return false;
  }
};

const postGasWithUrl = async (gasUrl: string, payload: Record<string, any>): Promise<any> => {
  const res = await fetch(gasUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  if (text.includes('<!DOCTYPE html>') || text.includes('<html')) {
    throw new Error('GAS_HTML_LOGIN_REQUIRED');
  }
  const json = JSON.parse(text);
  if (json?.error) {
    throw new Error(String(json.error));
  }
  return json;
};

const getCandidateGasUrls = (overrideUrl?: string): string[] => {
  const candidates: string[] = [];
  const normalizedOverride = overrideUrl ? normalizeGasUrl(overrideUrl) : '';
  if (isValidSharedGasUrl(normalizedOverride)) {
    candidates.push(normalizedOverride);
  }
  try {
    const savedConfig = localStorage.getItem('iora_sheets_config');
    if (savedConfig) {
      const parsed = JSON.parse(savedConfig);
      const normalizedSaved = parsed?.gasUrl ? normalizeGasUrl(parsed.gasUrl) : '';
      if (isValidSharedGasUrl(normalizedSaved) && !candidates.includes(normalizedSaved)) {
        candidates.push(normalizedSaved);
      }
    }
  } catch {
    // ignore storage errors
  }
  if (!candidates.includes(DEFAULT_GAS_URL)) {
    candidates.push(DEFAULT_GAS_URL);
  }
  return candidates;
};

export const fetchRawSystemConfigEntriesFromSheet = async (
  spreadsheetId: string,
  gasUrlOverride?: string
): Promise<Array<{ key: string; value: string; updatedAt?: string }>> => {
  if (!spreadsheetId) return [];
  const candidates = getCandidateGasUrls(gasUrlOverride);

  for (const url of candidates) {
    try {
      const res = await postGasWithUrl(url, {
        action: 'getData',
        spreadsheetId,
        sheet: SYSTEM_CONFIG_TAB_NAME,
      });
      const rows = Array.isArray(res?.values) ? res.values : [];
      if (rows.length === 0) return [];

      const firstCellLower = String(rows[0]?.[0] || '').trim().toLowerCase();
      const firstRowIsHeader =
        firstCellLower === 'key' ||
        firstCellLower === 'setting' ||
        firstCellLower === 'name' ||
        firstCellLower === 'ชื่อคีย์' ||
        firstCellLower === 'รหัส';
      const dataRows = firstRowIsHeader ? rows.slice(1) : rows;
      const entries: Array<{ key: string; value: string; updatedAt?: string }> = [];
      for (const row of dataRows) {
        const key = String(row?.[0] || '').trim();
        if (!key) continue;
        entries.push({
          key,
          value: String(row?.[1] ?? '').trim(),
          updatedAt: String(row?.[2] || '').trim() || undefined,
        });
      }
      return entries;
    } catch (err: any) {
      if (String(err?.message || '').includes('Sheet not found')) {
        return [];
      }
    }
  }
  return [];
};

export const fetchSharedSystemConfig = async (
  spreadsheetId: string,
  gasUrlOverride?: string,
  options?: { forceSheets?: boolean }
): Promise<SharedSystemConfig | null> => {
  if (!options?.forceSheets && (await isSupabaseCorePrimaryActive())) {
    try {
      const sbConfig = await fetchSharedSystemConfigFromSupabase();
      if (sbConfig) return sbConfig;
    } catch (err) {
      console.warn('[fetchSharedSystemConfig] Supabase read failed, falling back to Sheets:', err);
    }
  }

  if (!spreadsheetId) return null;
  const candidates = getCandidateGasUrls(gasUrlOverride);

  for (const url of candidates) {
    try {
      const res = await postGasWithUrl(url, {
        action: 'getData',
        spreadsheetId,
        sheet: SYSTEM_CONFIG_TAB_NAME,
      });
      const rows = Array.isArray(res?.values) ? res.values : [];
      if (rows.length === 0) return null;

      // Support sheets both with a header row (key/value/updatedAt) and without one
      const firstCellLower = String(rows[0]?.[0] || '').trim().toLowerCase();
      const firstRowIsHeader =
        firstCellLower === 'key' ||
        firstCellLower === 'setting' ||
        firstCellLower === 'name' ||
        firstCellLower === 'ชื่อคีย์' ||
        firstCellLower === 'รหัส';
      const dataRows = firstRowIsHeader ? rows.slice(1) : rows;
      if (dataRows.length === 0) return null;

      const config: SharedSystemConfig = {};
      for (const row of dataRows) {
        const key = String(row?.[0] || '').trim();
        const value = String(row?.[1] || '').trim();
        const updatedAt = String(row?.[2] || '').trim();
        if (!key) continue;
        if (key === 'gasUrl' && isValidSharedGasUrl(value)) {
          config.gasUrl = value;
        } else if (key === 'onlineSpreadsheetId') {
          config.onlineSpreadsheetId = value;
        } else if (key === 'salesSpreadsheetId') {
          config.salesSpreadsheetId = extractSheetId(value);
        } else if (key === 'logisticsSpreadsheetId') {
          config.logisticsSpreadsheetId = extractSheetId(value);
        } else if (key === 'onlineOpsSpreadsheetId') {
          config.onlineOpsSpreadsheetId = extractSheetId(value);
        } else if (key === 'auditLogSpreadsheetId') {
          config.auditLogSpreadsheetId = extractSheetId(value);
        } else if (key === 'onlinePhotoFolderId') {
          config.onlinePhotoFolderId = value;
        } else if (key === 'paymentProofPhotoFolderId') {
          config.paymentProofPhotoFolderId = value;
        } else if (key === 'storePhotoFolderId') {
          config.storePhotoFolderId = value;
        } else if (key === 'checkInPhotoFolderId') {
          config.checkInPhotoFolderId = value;
        } else if (key === 'publicTrackingBaseUrl') {
          config.publicTrackingBaseUrl = value;
        } else if (key === 'onlineUnavailableVehiclesByDate') {
          config.onlineUnavailableVehiclesByDateJson = value;
        } else if (key === 'salesUnavailableVehiclesByDate') {
          config.salesUnavailableVehiclesByDateJson = value;
        } else if (key === 'requireDriverDailyMileage') {
          config.requireDriverDailyMileage = value.toLowerCase() !== 'false';
        }
        if (updatedAt && (!config.updatedAt || updatedAt > config.updatedAt)) {
          config.updatedAt = updatedAt;
        }
      }

      if (
        config.gasUrl ||
        config.onlineSpreadsheetId !== undefined ||
        config.salesSpreadsheetId !== undefined ||
        config.logisticsSpreadsheetId !== undefined ||
        config.onlineOpsSpreadsheetId !== undefined ||
        config.auditLogSpreadsheetId !== undefined ||
        config.onlinePhotoFolderId ||
        config.paymentProofPhotoFolderId !== undefined ||
        config.storePhotoFolderId ||
        config.checkInPhotoFolderId ||
        config.publicTrackingBaseUrl !== undefined ||
        config.onlineUnavailableVehiclesByDateJson !== undefined ||
        config.salesUnavailableVehiclesByDateJson !== undefined ||
        config.requireDriverDailyMileage !== undefined
      ) {
        return config;
      }
      return null;
    } catch (err: any) {
      const msg = String(err?.message || '');
      if (msg.includes('Sheet not found')) {
        return null;
      }
      // Try next candidate URL (e.g. fallback to DEFAULT_GAS_URL)
    }
  }

  return null;
};

/**
 * Tests GAS access to a specific domain Google Spreadsheet and checks which expected tabs exist.
 */
export const testDomainSheetConnection = async (
  spreadsheetIdOrUrl: string,
  domain: SheetDatabaseDomain,
  gasUrlOverride?: string
): Promise<DomainSheetTestResult> => {
  const cleanedId = extractSheetId(spreadsheetIdOrUrl);
  const expectedTabs = [...DOMAIN_SHEET_TABS[domain]];
  if (!cleanedId) {
    return {
      success: false,
      message: 'กรุณาระบุ Google Sheet ID หรือ URL ก่อนทดสอบ',
      spreadsheetId: '',
      foundTabs: [],
      missingTabs: expectedTabs,
      totalTabsInFile: 0,
    };
  }

  const candidates = getCandidateGasUrls(gasUrlOverride);
  let lastError = 'ไม่สามารถเชื่อมต่อกับ Google Sheet ได้';

  for (const url of candidates) {
    try {
      const res = await postGasWithUrl(url, {
        action: 'getAllData',
        spreadsheetId: cleanedId,
      });
      if (!res || typeof res !== 'object') {
        lastError = 'ไม่ได้รับข้อมูลตอบกลับจาก Google Sheets';
        continue;
      }

      const rawTabNames = Object.keys(res).filter(
        (k) => res[k] && (Array.isArray(res[k].values) || typeof res[k] === 'object')
      );
      const lowerMap = new Set(rawTabNames.map((k) => k.trim().toLowerCase()));

      const tabAliases: Record<string, string[]> = {
        [ORDERS_TAB_NAME.toLowerCase()]: [
          'orders',
          'รายการออเดอร์ (orders)',
          'รายการออเดอร์',
          'ออเดอร์',
        ],
        [ROUTES_TAB_NAME.toLowerCase()]: ['routes', 'route', 'สายวิ่ง', 'สายส่ง'],
        [ROLES_TAB_NAME.toLowerCase()]: ['ระดับสิทธิ์ (roles)', 'roles', 'ระดับสิทธิ์'],
      };

      if (domain === 'auditLog') {
        const monthlyTabs = rawTabNames.filter((t) => /^AuditLog_\d{4}_\d{2}$/i.test(t.trim()));
        return {
          success: true,
          message:
            monthlyTabs.length > 0
              ? `เชื่อมต่อไฟล์ Audit Log สำเร็จ! พบแท็บรายเดือน ${monthlyTabs.length} แท็บ (${monthlyTabs.slice(-3).join(', ')})`
              : `เชื่อมต่อไฟล์ Audit Log สำเร็จ! (มี ${rawTabNames.length} แท็บในไฟล์ · ระบบจะสร้างแท็บ AuditLog_YYYY_MM อัตโนมัติเมื่อเริ่มบันทึก)`,
          spreadsheetId: cleanedId,
          foundTabs: monthlyTabs,
          missingTabs: [],
          totalTabsInFile: rawTabNames.length,
        };
      }

      const foundTabs: string[] = [];
      const missingTabs: string[] = [];
      for (const expected of expectedTabs) {
        const expLower = expected.trim().toLowerCase();
        const candidatesToCheck = tabAliases[expLower] || [expLower];
        if (candidatesToCheck.some((cand) => lowerMap.has(cand))) {
          foundTabs.push(expected);
        } else {
          missingTabs.push(expected);
        }
      }

      const summary =
        missingTabs.length === 0
          ? `เชื่อมต่อสำเร็จ! พบครบทั้ง ${foundTabs.length}/${expectedTabs.length} แท็บที่จำเป็น`
          : `เชื่อมต่อไฟล์ได้ (พบ ${foundTabs.length}/${expectedTabs.length} แท็บที่คาดหวัง · มีทั้งหมด ${rawTabNames.length} แท็บในไฟล์)`;

      return {
        success: true,
        message: summary,
        spreadsheetId: cleanedId,
        foundTabs,
        missingTabs,
        totalTabsInFile: rawTabNames.length,
      };
    } catch (err: any) {
      const msg = String(err?.message || err || '');
      if (msg.includes('GAS_HTML_LOGIN_REQUIRED')) {
        lastError = "GAS คืนค่า HTML: ตรวจสอบสิทธิ์ Deploy เป็น 'Anyone'";
      } else if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('access')) {
        lastError = 'ไม่มีสิทธิ์เข้าถึงไฟล์นี้ — กรุณาแชร์ไฟล์นี้ให้บัญชี Google เจ้าของ GAS เป็น Editor';
      } else {
        lastError = msg || lastError;
      }
    }
  }

  return {
    success: false,
    message: lastError,
    spreadsheetId: cleanedId,
    foundTabs: [],
    missingTabs: expectedTabs,
    totalTabsInFile: 0,
  };
};

export const saveSharedSystemConfig = async (
  spreadsheetId: string,
  config: SharedSystemConfig,
  gasUrlOverride?: string
): Promise<boolean> => {
  if (await isSupabaseCorePrimaryActive()) {
    try {
      return await saveSharedSystemConfigToSupabase(config);
    } catch (err) {
      console.warn('[saveSharedSystemConfig] Supabase write failed, falling back to Sheets:', err);
    }
  }

  if (!spreadsheetId) return false;
  const candidates = getCandidateGasUrls(gasUrlOverride || config.gasUrl);
  const nowIso = new Date().toISOString();

  const entries: Array<[string, string]> = [];
  if (isValidSharedGasUrl(config.gasUrl)) {
    entries.push(['gasUrl', config.gasUrl!.trim()]);
  }
  if (config.onlineSpreadsheetId !== undefined) {
    entries.push(['onlineSpreadsheetId', extractSheetId(config.onlineSpreadsheetId)]);
  }
  if (config.salesSpreadsheetId !== undefined) {
    entries.push(['salesSpreadsheetId', extractSheetId(config.salesSpreadsheetId)]);
  }
  if (config.logisticsSpreadsheetId !== undefined) {
    entries.push(['logisticsSpreadsheetId', extractSheetId(config.logisticsSpreadsheetId)]);
  }
  if (config.onlineOpsSpreadsheetId !== undefined) {
    entries.push(['onlineOpsSpreadsheetId', extractSheetId(config.onlineOpsSpreadsheetId)]);
  }
  if (config.auditLogSpreadsheetId !== undefined) {
    entries.push(['auditLogSpreadsheetId', extractSheetId(config.auditLogSpreadsheetId)]);
  }
  if (config.onlinePhotoFolderId !== undefined) {
    entries.push(['onlinePhotoFolderId', String(config.onlinePhotoFolderId || '').trim()]);
  }
  if (config.paymentProofPhotoFolderId !== undefined) {
    entries.push(['paymentProofPhotoFolderId', String(config.paymentProofPhotoFolderId || '').trim()]);
  }
  if (config.storePhotoFolderId !== undefined) {
    entries.push(['storePhotoFolderId', String(config.storePhotoFolderId || '').trim()]);
  }
  if (config.checkInPhotoFolderId !== undefined) {
    entries.push(['checkInPhotoFolderId', String(config.checkInPhotoFolderId || '').trim()]);
  }
  if (config.publicTrackingBaseUrl !== undefined) {
    entries.push(['publicTrackingBaseUrl', String(config.publicTrackingBaseUrl || '').trim()]);
  }
  if (config.onlineUnavailableVehiclesByDateJson !== undefined) {
    entries.push([
      'onlineUnavailableVehiclesByDate',
      String(config.onlineUnavailableVehiclesByDateJson || '').trim(),
    ]);
  }
  if (config.salesUnavailableVehiclesByDateJson !== undefined) {
    entries.push([
      'salesUnavailableVehiclesByDate',
      String(config.salesUnavailableVehiclesByDateJson || '').trim(),
    ]);
  }
  if (config.requireDriverDailyMileage !== undefined) {
    entries.push([
      'requireDriverDailyMileage',
      config.requireDriverDailyMileage ? 'true' : 'false',
    ]);
  }
  if (entries.length === 0) return false;

  for (const url of candidates) {
    try {
      const existingRes = await postGasWithUrl(url, {
        action: 'getData',
        spreadsheetId,
        sheet: SYSTEM_CONFIG_TAB_NAME,
      });

      const rows: any[][] = Array.isArray(existingRes?.values) ? existingRes.values : [];

      const firstCellLower = String(rows[0]?.[0] || '').trim().toLowerCase();
      const startIndex =
        firstCellLower === 'key' ||
        firstCellLower === 'setting' ||
        firstCellLower === 'name' ||
        firstCellLower === 'ชื่อคีย์' ||
        firstCellLower === 'รหัส'
          ? 1
          : 0;

      const keyToRowIndices = new Map<string, number[]>();
      for (let i = startIndex; i < rows.length; i++) {
        const k = String(rows[i]?.[0] || '').trim();
        if (k) {
          const list = keyToRowIndices.get(k) || [];
          list.push(i + 1);
          keyToRowIndices.set(k, list);
        }
      }

      for (const [key, value] of entries) {
        const existingIndices = keyToRowIndices.get(key);
        if (existingIndices && existingIndices.length > 0) {
          for (const rowIdx of existingIndices) {
            await postGasWithUrl(url, {
              action: 'updateRow',
              spreadsheetId,
              sheet: SYSTEM_CONFIG_TAB_NAME,
              rowIndex: rowIdx,
              rowData: [key, value, nowIso],
            });
          }
        } else {
          await postGasWithUrl(url, {
            action: 'appendRow',
            spreadsheetId,
            sheet: SYSTEM_CONFIG_TAB_NAME,
            rowData: [key, value, nowIso],
          });
        }
      }

      return true;
    } catch (err) {
      console.warn('[saveSharedSystemConfig] Attempt failed, trying fallback:', err);
    }
  }

  return false;
};


// USERS
export const fetchUsersFromSheets = async (
  id: string,
  options?: { forceSheets?: boolean }
): Promise<StaffUser[]> => {
  if (!options?.forceSheets && (await isSupabaseCorePrimaryActive())) {
    return await fetchUsersFromSupabase();
  }
  const res = await gasRequest(id, 'getData', USERS_TAB_NAME);
  if (!res || !res.values || res.values.length <= 1) return [];
  const rows = res.values.slice(1);
  return rows.map((row: any, idx: number) => {
    const primaryRole = String(row[3] || 'viewer') as StaffUser['role'];
    const secondaryRoles = sanitizeSecondaryRoles(row[13], primaryRole);
    const pwd = String(row[5] || '');
    return {
      sheetsRowIndex: idx + 2,
      id: row[0] ? String(row[0]) : 'user-' + idx,
      name: String(row[1] || ''),
      email: String(row[2] || ''),
      role: primaryRole,
      phone: normalizeThaiPhone(row[4]),
      password: pwd,
      hasPassword: Boolean(pwd.trim()),
      status: String(row[6] || 'active') as 'active' | 'inactive',
      createdAt: String(row[7] || ''),
      lastLogin: String(row[8] || ''),
      avatar: String(row[9] || '').trim(),
      position: String(row[10] || '').trim(),
      permissionOverrides: parsePermissionOverridesJson(row[11]),
      teamGroup: row[12] ? sanitizeTeamGroup(row[12]) : undefined,
      secondaryRoles: secondaryRoles.length > 0 ? secondaryRoles : undefined,
      activeSessionToken: String(row[14] || '').trim() || undefined,
    };
  });
};

export const saveUserToSheet = async (id: string, u: StaffUser) => {
  if (await isSupabaseCorePrimaryActive()) {
    await upsertUserToSupabase(u);
    return;
  }
  const existing = await fetchUsersFromSheets(id, { forceSheets: true });
  const cleanEmail = (u.email || '').trim().toLowerCase();
  const found = existing.find(
    (x) =>
      (u.id && x.id === u.id) ||
      (cleanEmail && x.email.trim().toLowerCase() === cleanEmail)
  );
  const overridesToSave =
    u.permissionOverrides !== undefined ? u.permissionOverrides : found?.permissionOverrides;
  const teamGroupToSave =
    u.teamGroup !== undefined ? u.teamGroup : found?.teamGroup;
  const secondaryRolesToSave =
    u.secondaryRoles !== undefined ? u.secondaryRoles : found?.secondaryRoles;
  const activeSessionTokenToSave =
    u.activeSessionToken !== undefined ? u.activeSessionToken : found?.activeSessionToken || '';

  const rowData = [
    found?.id || u.id || Date.now().toString(),
    u.name || '',
    u.email || '',
    u.role || 'viewer',
    formatPhoneForGoogleSheets(u.phone),
    u.password !== undefined ? u.password : found?.password || '',
    u.status || 'active',
    u.createdAt || found?.createdAt || new Date().toISOString(),
    u.lastLogin || found?.lastLogin || '',
    u.avatar !== undefined ? u.avatar : found?.avatar || '',
    u.position !== undefined ? u.position : found?.position || '',
    serializePermissionOverrides(overridesToSave),
    teamGroupToSave || '',
    serializeSecondaryRoles(secondaryRolesToSave, u.role || 'viewer'),
    activeSessionTokenToSave,
  ];
  if (found && (found as any).sheetsRowIndex) {
    await gasRequest(id, 'updateRow', USERS_TAB_NAME, (found as any).sheetsRowIndex, rowData);
  } else {
    await gasRequest(id, 'appendRow', USERS_TAB_NAME, undefined, rowData);
  }
};

// ROLES (Dynamic RBAC Tab: ระดับสิทธิ์ (Roles))
function serializeRoleRow(role: RoleDefinition): any[] {
  return [
    role.id,
    role.name,
    role.description || '',
    role.color || 'slate',
    role.isSystem ? 'true' : 'false',
    role.baseTeam || 'general',
    JSON.stringify(sanitizePermissionsList(role.permissions)),
    JSON.stringify(sanitizeScopesMap(role.scopes)),
    role.updatedAt || new Date().toISOString(),
  ];
}

export const parseRoles = (values: any[]): RoleDefinition[] => {
  if (!values || values.length === 0) return [];
  const firstCell = String(values[0]?.[0] || '').trim().toLowerCase();
  const firstRowIsHeader =
    firstCell === 'id' ||
    firstCell === 'roleid' ||
    firstCell === 'role_id' ||
    firstCell === 'รหัส' ||
    firstCell === 'รหัสบทบาท' ||
    firstCell === 'บทบาท';
  const startIdx = firstRowIsHeader ? 1 : 0;
  if (values.length <= startIdx) return [];

  const parsed: RoleDefinition[] = [];
  for (let i = startIdx; i < values.length; i++) {
    const row = values[i];
    if (!row || !row[0]) continue;
    const id = String(row[0]).trim();
    if (!id) continue;

    let rawPerms: unknown = [];
    if (typeof row[6] === 'string' && row[6].trim()) {
      try {
        rawPerms = JSON.parse(row[6]);
      } catch {
        rawPerms = row[6]
          .split(',')
          .map((s: string) => s.trim())
          .filter(Boolean);
      }
    }

    let rawScopes: unknown = {};
    if (typeof row[7] === 'string' && row[7].trim()) {
      try {
        rawScopes = JSON.parse(row[7]);
      } catch {
        rawScopes = {};
      }
    }

    parsed.push({
      sheetsRowIndex: i + 1,
      id,
      name: String(row[1] || id).trim(),
      description: String(row[2] || '').trim(),
      color: sanitizeRoleColor(row[3], 'slate'),
      isSystem: String(row[4] || '').toLowerCase() === 'true',
      baseTeam: sanitizeTeamGroup(row[5], 'general'),
      permissions: sanitizePermissionsList(rawPerms),
      scopes: sanitizeScopesMap(rawScopes),
      updatedAt: String(row[8] || '').trim(),
    });
  }
  return parsed;
};

export const fetchRolesFromSheets = async (
  id: string,
  options?: { forceSheets?: boolean }
): Promise<RoleDefinition[]> => {
  if (!options?.forceSheets && (await isSupabaseCorePrimaryActive())) {
    try {
      return await fetchRolesFromSupabase();
    } catch {
      return [];
    }
  }
  try {
    const res = await gasRequest(id, 'getData', ROLES_TAB_NAME);
    if (!res || !res.values || res.values.length === 0) return [];
    return parseRoles(res.values);
  } catch {
    return [];
  }
};

export const saveRoleToSheet = async (
  id: string,
  role: RoleDefinition,
  _allCurrentRoles?: RoleDefinition[]
): Promise<void> => {
  if (await isSupabaseCorePrimaryActive()) {
    await upsertRoleToSupabase(role);
    return;
  }
  const existing = await fetchRolesFromSheets(id, { forceSheets: true });
  const found = existing.find((r) => r.id === role.id);
  const rowData = serializeRoleRow({
    ...role,
    updatedAt: new Date().toISOString(),
  });

  if (found && found.sheetsRowIndex) {
    await gasRequest(id, 'updateRow', ROLES_TAB_NAME, found.sheetsRowIndex, rowData);
  } else {
    await gasRequest(id, 'appendRow', ROLES_TAB_NAME, undefined, rowData);
  }
};

export const syncAllRolesToSheet = async (
  id: string,
  roles: RoleDefinition[]
): Promise<{ created: number; updated: number; syncedRoles: RoleDefinition[] }> => {
  if (await isSupabaseCorePrimaryActive()) {
    const existing = await fetchRolesFromSupabase();
    const existingIds = new Set(existing.map((r) => r.id));
    let created = 0;
    let updated = 0;
    for (const r of roles) {
      if (existingIds.has(r.id)) updated++;
      else created++;
    }
    await upsertRolesBatchToSupabase(roles);
    const freshRoles = await fetchRolesFromSupabase();
    return {
      created,
      updated,
      syncedRoles: freshRoles.length > 0 ? freshRoles : roles,
    };
  }
  const existing = await fetchRolesFromSheets(id, { forceSheets: true });
  const existingById = new Map<string, RoleDefinition>();
  existing.forEach((r) => existingById.set(r.id, r));

  let created = 0;
  let updated = 0;
  const nowIso = new Date().toISOString();

  for (const role of roles) {
    const found = existingById.get(role.id);
    const rowData = serializeRoleRow({
      ...role,
      updatedAt: nowIso,
    });
    if (found && found.sheetsRowIndex) {
      await gasRequest(id, 'updateRow', ROLES_TAB_NAME, found.sheetsRowIndex, rowData);
      updated += 1;
    } else {
      await gasRequest(id, 'appendRow', ROLES_TAB_NAME, undefined, rowData);
      created += 1;
    }
  }

  const freshRoles = await fetchRolesFromSheets(id, { forceSheets: true });
  return {
    created,
    updated,
    syncedRoles: freshRoles.length > 0 ? freshRoles : roles.map((r) => ({ ...r, updatedAt: nowIso })),
  };
};

export const deleteRoleFromSheet = async (id: string, roleId: string): Promise<boolean> => {
  if (!roleId || roleId === 'admin') return false;
  if (await isSupabaseCorePrimaryActive()) {
    return await deleteRoleFromSupabase(roleId);
  }
  const existing = await fetchRolesFromSheets(id, { forceSheets: true });
  const found = existing.find((r) => r.id === roleId);
  if (!found || !found.sheetsRowIndex) return true;
  await gasRequest(id, 'deleteRow', ROLES_TAB_NAME, found.sheetsRowIndex);
  return true;
};

export const recordUserLoginInSheet = async (
  id: string,
  email: string,
  sessionInfo?: { sessionId: string; loggedInAt: number; deviceLabel: string }
): Promise<{ savedToken?: string; loggedInAt?: number; activeSessionIds?: string[] }> => {
  if (await isSupabaseCorePrimaryActive()) {
    return await recordStaffLoginSessionViaSupabase(email, sessionInfo);
  }
  const cleanEmail = String(email || '').trim().toLowerCase();
  const existing = await fetchUsersFromSheets(id, { forceSheets: true });
  const u = existing.find((x) => String(x.email || '').trim().toLowerCase() === cleanEmail);
  if (!u) return {};

  let finalLoggedInAt = sessionInfo?.loggedInAt || Date.now();
  let savedToken: string | undefined;
  let activeSessionIds: string[] | undefined;

  if (sessionInfo?.sessionId) {
    // Keep the 2 newest active devices and guarantee a strictly monotonic timestamp
    const merged = mergeActiveSessionTokens(
      u.activeSessionToken,
      {
        sessionId: sessionInfo.sessionId,
        loggedInAt: finalLoggedInAt,
        deviceLabel: sessionInfo.deviceLabel || 'อุปกรณ์อื่น',
      },
      MAX_CONCURRENT_SESSIONS
    );
    finalLoggedInAt = merged.finalLoggedInAt;
    savedToken = merged.encoded;
    activeSessionIds = merged.tokens.map((t) => t.sessionId);
    u.activeSessionToken = savedToken;
  }

  u.lastLogin = new Date(finalLoggedInAt).toISOString();
  await saveUserToSheet(id, u);
  return { savedToken, loggedInAt: finalLoggedInAt, activeSessionIds };
};

export const removeUserLoginSessionInSheet = async (
  id: string,
  email: string,
  sessionId: string
): Promise<void> => {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const targetId = String(sessionId || '').trim();
  if (!cleanEmail || !targetId) return;

  if (await isSupabaseCorePrimaryActive()) {
    await removeStaffLoginSessionViaSupabase(cleanEmail, targetId);
    return;
  }
  if (!id) return;
  try {
    const existing = await fetchUsersFromSheets(id, { forceSheets: true });
    const u = existing.find((x) => String(x.email || '').trim().toLowerCase() === cleanEmail);
    if (!u || !u.activeSessionToken) return;
    const nextToken = removeActiveSessionToken(u.activeSessionToken, targetId);
    if (nextToken === String(u.activeSessionToken || '').trim()) return;
    u.activeSessionToken = nextToken;
    await saveUserToSheet(id, u);
  } catch {
    // Best-effort cleanup on manual logout
  }
};

export const setUserPasswordInSheet = async (id: string, email: string, p: string): Promise<boolean> => {
  if (await isSupabaseCorePrimaryActive()) {
    return await setStaffPasswordViaSupabase(email, p);
  }
  const existing = await fetchUsersFromSheets(id, { forceSheets: true });
  const found = existing.find(x => x.email.trim().toLowerCase() === email.trim().toLowerCase());
  if (found) {
    found.password = p;
    await saveUserToSheet(id, found);
    return true;
  }
  return false;
};

// ROUTES
export const fetchRoutesFromSheet = async (
  id: string,
  options?: { forceSheets?: boolean }
): Promise<Route[]> => {
  if (!options?.forceSheets && (await isSupabaseCorePrimaryActive())) {
    return await fetchRoutesFromSupabase();
  }
  const res = await gasRequest(id, 'getData', ROUTES_TAB_NAME);
  if (!res || !res.values || res.values.length <= 1) return [];
  return res.values.slice(1).map((row: any, idx: number) => ({
    sheetsRowIndex: idx + 2,
    id: row[0] ? String(row[0]) : 'row-' + idx,
    name: row[1] || '',
    salesrepName: row[2] || '',
    notes: row[3] || '',
  }));
};

export const saveRouteToSheet = async (id: string, r: Route) => {
  if (await isSupabaseCorePrimaryActive()) {
    await upsertRouteToSupabase(r);
    return;
  }
  const rowData = [r.id || Date.now().toString(), r.name || '', r.salesrepName || '', r.notes || '', ''];
  const existing = await fetchRoutesFromSheet(id, { forceSheets: true });
  const found = existing.find(x => x.id === r.id);
  if (found && (found as any).sheetsRowIndex) {
    await gasRequest(id, 'updateRow', ROUTES_TAB_NAME, (found as any).sheetsRowIndex, rowData);
  } else {
    await gasRequest(id, 'appendRow', ROUTES_TAB_NAME, undefined, rowData);
  }
};

export const deleteRouteFromSheet = async (id: string, routeId: string) => {
  if (await isSupabaseCorePrimaryActive()) {
    await deleteRouteFromSupabase(routeId);
    return;
  }
  const existing = await fetchRoutesFromSheet(id, { forceSheets: true });
  const found = existing.find(x => x.id === routeId);
  if (found && (found as any).sheetsRowIndex) {
    await gasRequest(id, 'deleteRow', ROUTES_TAB_NAME, (found as any).sheetsRowIndex);
  }
};

// CUSTOMERS
const parsePhotoUrlsCell = (raw: unknown): string[] => {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.map((u) => String(u || '').trim()).filter(Boolean).slice(0, 3);
  }
  const str = String(raw).trim();
  if (!str) return [];
  if (str.startsWith('[')) {
    try {
      const parsed = JSON.parse(str);
      if (Array.isArray(parsed)) {
        return parsed.map((u) => String(u || '').trim()).filter(Boolean).slice(0, 3);
      }
    } catch {
      // fall through to delimiter split
    }
  }
  return str
    .split(/[\n,|]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 3);
};

export const fetchCustomersFromSheet = async (
  id: string,
  options?: { forceSheets?: boolean }
): Promise<Customer[]> => {
  if (!options?.forceSheets && (await isSupabaseSalesPrimaryActive())) {
    return await fetchCustomersFromSupabase();
  }
  const res = await gasRequest(id, 'getData', CUSTOMERS_TAB_NAME);
  if (!res || !res.values || res.values.length <= 1) return [];
  return res.values.slice(1).map((row: any, idx: number) => ({
    sheetsRowIndex: idx + 2,
    id: row[0] ? String(row[0]) : 'row-' + idx,
    name: row[1] || '',
    phone: normalizeThaiPhone(row[2]),
    address: row[3] || '',
    routeName: row[4] || '',
    mapsUrl: row[5] || '',
    latitude: parseFloat(row[6]) || undefined,
    longitude: parseFloat(row[7]) || undefined,
    notes: row[8] || '',
    updatedAt: row[9] || '',
    photoUrls: parsePhotoUrlsCell(row[10]),
  }));
};

let customerWriteChain: Promise<unknown> = Promise.resolve();

export interface SaveCustomerSheetResult {
  id: string;
  sheetsRowIndex?: number;
  action: 'updated' | 'appended';
}

export const saveCustomerToSheet = async (
  id: string,
  c: Customer,
  options?: {
    isNew?: boolean;
    originalName?: string;
    originalPhone?: string;
  }
): Promise<SaveCustomerSheetResult> => {
  const runTask = async (): Promise<SaveCustomerSheetResult> => {
    if (await isSupabaseSalesPrimaryActive()) {
      const res = await upsertCustomerToSupabase(c, {
        originalName: options?.originalName,
        originalPhone: options?.originalPhone,
      });
      return {
        id: res.customer.id || String(c.id || ''),
        action: res.mode,
      };
    }

    const serializedPhotos =
      Array.isArray(c.photoUrls) && c.photoUrls.length > 0
        ? JSON.stringify(c.photoUrls.slice(0, 3))
        : '';

    const buildRowData = (resolvedId: string) => [
      resolvedId,
      c.name || '',
      formatPhoneForGoogleSheets(c.phone),
      c.address || '',
      c.routeName || '',
      c.mapsUrl || '',
      c.latitude || '',
      c.longitude || '',
      c.notes || '',
      c.updatedAt || new Date().toISOString(),
      serializedPhotos,
    ];

    // Always verify against latest Customers rows in Google Sheets before writing
    // (prevents duplicate rows on network retry, multi-device concurrent adds, or shifted legacy rows)
    const existing = await fetchCustomersFromSheet(id, { forceSheets: true });

    const targetId = String(c.id || '').trim();
    const targetNameKey = normalizeCustomerNameKey(c.name);
    const targetPhoneKey = normalizeCustomerPhoneKey(c.phone);
    const originalNameKey = normalizeCustomerNameKey(options?.originalName);
    const originalPhoneKey = normalizeCustomerPhoneKey(options?.originalPhone);
    const knownRowIndex = Number(c.sheetsRowIndex);

    // Priority 1: Exact non-synthetic ID match
    let found =
      targetId && !isSyntheticRowId(targetId)
        ? existing.find((x) => String(x.id || '').trim() === targetId)
        : undefined;

    // Priority 2: Verified sheetsRowIndex match (only when row still belongs to the same customer)
    if (!found && Number.isInteger(knownRowIndex) && knownRowIndex >= 2) {
      const rowAtIndex = existing.find((x) => x.sheetsRowIndex === knownRowIndex);
      if (rowAtIndex) {
        const rowId = String(rowAtIndex.id || '').trim();
        const rowNameKey = normalizeCustomerNameKey(rowAtIndex.name);
        const rowPhoneKey = normalizeCustomerPhoneKey(rowAtIndex.phone);
        const matchesId = Boolean(targetId && rowId && rowId === targetId);
        const matchesOriginal = Boolean(
          originalNameKey &&
            rowNameKey === originalNameKey &&
            (!originalPhoneKey || !rowPhoneKey || rowPhoneKey === originalPhoneKey)
        );
        const matchesCurrent = Boolean(
          targetNameKey &&
            rowNameKey === targetNameKey &&
            (!targetPhoneKey || !rowPhoneKey || rowPhoneKey === targetPhoneKey)
        );
        if (matchesId || matchesOriginal || matchesCurrent) {
          found = rowAtIndex;
        }
      }
    }

    // Priority 3: Legacy row edited after row indices shifted -> match by original name & phone
    if (!found && originalNameKey) {
      found = existing.find((x) => {
        const xNameKey = normalizeCustomerNameKey(x.name);
        if (xNameKey !== originalNameKey) return false;
        if (!originalPhoneKey) return true;
        return normalizeCustomerPhoneKey(x.phone) === originalPhoneKey;
      });
    }

    // Priority 4: Exact normalized Name + Phone match (deduplicates concurrent adds / retries)
    if (!found && targetNameKey && targetPhoneKey) {
      found = existing.find(
        (x) =>
          normalizeCustomerNameKey(x.name) === targetNameKey &&
          normalizeCustomerPhoneKey(x.phone) === targetPhoneKey
      );
    }

    if (found && found.sheetsRowIndex) {
      const existingRealId =
        found.id && !isSyntheticRowId(found.id) ? String(found.id).trim() : '';
      const resolvedId =
        existingRealId ||
        (targetId && !isSyntheticRowId(targetId) ? targetId : `CUST-${Date.now()}`);

      await gasRequest(
        id,
        'updateRow',
        CUSTOMERS_TAB_NAME,
        found.sheetsRowIndex,
        buildRowData(resolvedId)
      );
      return {
        id: resolvedId,
        sheetsRowIndex: found.sheetsRowIndex,
        action: 'updated',
      };
    }

    const resolvedId =
      targetId && !isSyntheticRowId(targetId) ? targetId : `CUST-${Date.now()}`;
    await gasRequest(id, 'appendRow', CUSTOMERS_TAB_NAME, undefined, buildRowData(resolvedId));
    return {
      id: resolvedId,
      sheetsRowIndex: existing.length + 2,
      action: 'appended',
    };
  };

  // Serialize customer writes within this client to prevent local read-then-write races
  const nextOp = customerWriteChain.then(runTask, runTask);
  customerWriteChain = nextOp.then(
    () => undefined,
    () => undefined
  );
  return nextOp;
};

export const deleteCustomerFromSheet = async (
  spreadsheetId: string,
  customer: Pick<Customer, 'id' | 'name' | 'phone'>
): Promise<boolean> => {
  if (await isSupabaseSalesPrimaryActive()) {
    await deleteCustomerFromSupabase(customer);
    return true;
  }
  const existing = await fetchCustomersFromSheet(spreadsheetId, { forceSheets: true });
  const targetId = String(customer.id || '').trim();
  const targetName = String(customer.name || '').trim().toLowerCase();
  const targetPhone = normalizeThaiPhone(customer.phone || '');

  let found = targetId
    ? existing.find((x) => String(x.id || '').trim() === targetId)
    : undefined;

  if (!found && targetName) {
    found = existing.find((x) => {
      const xName = String(x.name || '').trim().toLowerCase();
      if (xName !== targetName) return false;
      if (!targetPhone) return true;
      return normalizeThaiPhone(x.phone || '') === targetPhone;
    });
  }

  if (found && (found as any).sheetsRowIndex) {
    await gasRequest(spreadsheetId, 'deleteRow', CUSTOMERS_TAB_NAME, (found as any).sheetsRowIndex);
  }
  return true;
};

// PRODUCTS
export const fetchProductsFromSheet = async (
  id: string,
  options?: { forceSheets?: boolean }
): Promise<Product[]> => {
  if (!options?.forceSheets && (await isSupabaseCorePrimaryActive())) {
    return await fetchProductsFromSupabase();
  }
  const res = await gasRequest(id, 'getData', PRODUCTS_TAB_NAME);
  if (!res || !res.values || res.values.length <= 1) return [];
  return res.values.slice(1).map((row: any, idx: number) => ({
    sheetsRowIndex: idx + 2,
    id: row[0] ? String(row[0]) : 'row-' + idx,
    name: row[1] || '',
    sku: row[2] || '',
    category: row[3] || '',
    price: parseFloat(row[4]) || 0,
    unit: row[5] || '',
    stock: parseInt(row[6]) || 0,
    imageUrl: row[7] || ''
  }));
};

// CHECKIN
export const syncCheckInToSheets = async (id: string, c: StoreCheckIn) => {
  if (await isSupabaseSalesPrimaryActive()) {
    await upsertCheckInToSupabase(c);
    return;
  }
  const routeStatusLabel = c.routeStatus || (c.isOffRoute ? 'เช็คอินไม่ตรงสาย' : 'ตรงสาย');
  const rowData = [
    c.id,
    c.createdAt,
    c.timestampStr,
    c.storeName,
    formatPhoneForGoogleSheets(c.customerPhone),
    c.address || '',
    c.salespersonName,
    c.latitude,
    c.longitude,
    c.mapsUrl,
    c.photoUrl,
    c.notes || '',
    c.distanceMeters || '',
    routeStatusLabel,
    c.routeName || '',
    c.scheduledRouteName || '',
  ];
  await gasRequest(id, 'appendRow', CHECKIN_TAB_NAME, undefined, rowData);
};

export interface ParsedItemEntry {
  name: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  subtotal: number;
  isFreebie: boolean;
  note?: string;
}

/**
 * Robust item & freebie parser that handles single items, multiline strings,
 * semicolon/comma lists, embedded JSON, and quantity/unit suffixes like "(10 แพ็ค)".
 */
export const parseRawItemsCell = (
  rawVal: any,
  defaultQty: number = 1,
  rowTotalAmount: number = 0
): ParsedItemEntry[] => {
  if (rawVal === undefined || rawVal === null) return [];
  const rawStr = String(rawVal).trim();
  if (!rawStr || rawStr === '-' || rawStr === 'ไม่มี' || rawStr === 'null') return [];

  // 1. Check if JSON array: e.g. [{"name":"น้ำดื่ม 600ml","quantity":10,...}]
  if (rawStr.startsWith('[') && rawStr.endsWith(']')) {
    try {
      const parsed = JSON.parse(rawStr);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.map((item: any) => {
          const name = String(item.name || item.productName || item.title || '').trim();
          const isFreebie =
            Boolean(item.isFreebie) ||
            name.startsWith('[แถมฟรี]') ||
            name.startsWith('(แถมฟรี)') ||
            name.startsWith('[แถม]') ||
            name.startsWith('(แถม)') ||
            name.toLowerCase().includes('แถมฟรี');
          const cleanName = name.replace(/^(\[แถมฟรี\]|\(แถมฟรี\)|\[แถม\]|\(แถม\)|แถมฟรี:\s*)/i, '').trim();
          const quantity = Number(item.quantity || item.qty || 1) || 1;
          const unit = item.unit || 'ชิ้น';
          const unitPrice = Number(item.unitPrice || item.price || 0) || 0;
          const subtotal = Number(item.subtotal || 0) || (unitPrice > 0 ? unitPrice * quantity : 0);
          return {
            name: cleanName || name || 'สินค้า',
            quantity,
            unit,
            unitPrice,
            subtotal,
            isFreebie,
            note: item.note,
          };
        });
      }
    } catch {
      // not JSON, continue
    }
  }

  // 2. Split lines if multiline or semicolon-separated
  const lines = rawStr
    .split(/\r?\n|;/)
    .map((l) => l.trim())
    .filter(Boolean);

  const results: ParsedItemEntry[] = [];

  for (const line of lines) {
    let text = line.trim();
    if (!text || text === '-') continue;

    // Check if freebie
    const isFreebie =
      text.startsWith('[แถมฟรี]') ||
      text.startsWith('(แถมฟรี)') ||
      text.startsWith('[แถม]') ||
      text.startsWith('(แถม)') ||
      text.startsWith('แถมฟรี:') ||
      text.startsWith('ของแถม:') ||
      text.endsWith('(แถมฟรี)') ||
      text.endsWith('[แถมฟรี]') ||
      text.endsWith('(แถม)') ||
      text.toLowerCase().includes('แถมฟรี');

    // Strip freebie tags and bullet numbers (e.g. "1. ", "2) ", "- ")
    let clean = text
      .replace(/^(\[แถมฟรี\]|\(แถมฟรี\)|\[แถม\]|\(แถม\)|แถมฟรี:\s*|ของแถม:\s*)/i, '')
      .replace(/(\(แถมฟรี\)|\[แถมฟรี\]|\(แถม\))$/i, '')
      .replace(/^[\d]+[\.\)]\s*/, '')
      .replace(/^[-•*]\s*/, '')
      .trim();

    // Try to extract quantity and unit from string e.g. "น้ำดื่ม 600ml x 10" or "น้ำดื่ม 600ml (10 แพ็ค)" or "น้ำดื่ม 600ml 10 แพ็ค"
    let parsedQty = defaultQty > 0 ? defaultQty : 1;
    let parsedUnit = 'ชิ้น';

    // Pattern 1: (x10) or x10 or x 10
    const xMatch = clean.match(/[xX*]\s*(\d+)\s*(แพ็ค|ขวด|ถัง|ลัง|กล่อง|ชิ้น|โหล)?$/);
    if (xMatch) {
      parsedQty = parseInt(xMatch[1], 10) || parsedQty;
      if (xMatch[2]) parsedUnit = xMatch[2];
      clean = clean.replace(/[xX*]\s*(\d+)\s*(แพ็ค|ขวด|ถัง|ลัง|กล่อง|ชิ้น|โหล)?$/, '').trim();
    } else {
      // Pattern 2: (10 แพ็ค) or (10)
      const bracketMatch = clean.match(/\((\d+)\s*(แพ็ค|ขวด|ถัง|ลัง|กล่อง|ชิ้น|โหล)?\)$/);
      if (bracketMatch) {
        parsedQty = parseInt(bracketMatch[1], 10) || parsedQty;
        if (bracketMatch[2]) parsedUnit = bracketMatch[2];
        clean = clean.replace(/\((\d+)\s*(แพ็ค|ขวด|ถัง|ลัง|กล่อง|ชิ้น|โหล)?\)$/, '').trim();
      } else {
        // Pattern 3: Ending with "จำนวน 10 แพ็ค" or "10 แพ็ค"
        const endQtyMatch = clean.match(/(?:จำนวน\s*)?(\d+)\s+(แพ็ค|ขวด|ถัง|ลัง|กล่อง|ชิ้น|โหล)$/);
        if (endQtyMatch) {
          parsedQty = parseInt(endQtyMatch[1], 10) || parsedQty;
          parsedUnit = endQtyMatch[2];
          clean = clean.replace(/(?:จำนวน\s*)?(\d+)\s+(แพ็ค|ขวด|ถัง|ลัง|กล่อง|ชิ้น|โหล)$/, '').trim();
        }
      }
    }

    // Clean any trailing comma or bracket
    clean = clean.replace(/[,;]+$/, '').trim();

    results.push({
      name: clean || text,
      quantity: parsedQty,
      unit: parsedUnit,
      unitPrice: 0,
      subtotal: 0,
      isFreebie,
    });
  }

  // If single non-freebie item and rowTotalAmount > 0, set its initial subtotal and unitPrice
  if (results.length === 1 && !results[0].isFreebie && rowTotalAmount > 0) {
    results[0].subtotal = rowTotalAmount;
    results[0].unitPrice =
      results[0].quantity > 0 ? Math.round((rowTotalAmount / results[0].quantity) * 100) / 100 : rowTotalAmount;
  }

  return results;
};

// ORDERS
export const parseOrdersFromValues = (values: any[]): Order[] => {
  if (!values || values.length <= 1) return [];

  // Inspect headers in row 0
  const headerRow = values[0] || [];
  const headerStrings = headerRow.map((h: any) => String(h || '').trim().toLowerCase());

  // Robust helper to find column index by keywords (exact match preferred over substring)
  const findCol = (keywords: string[], defaultIdx: number, excludeKeywords: string[] = []): number => {
    const cleanKeywords = keywords.map((k) => k.trim().toLowerCase());
    const cleanExcludes = excludeKeywords.map((e) => e.trim().toLowerCase());

    // Pass 1: Exact match
    for (const k of cleanKeywords) {
      const idx = headerStrings.findIndex((h: string) => {
        if (cleanExcludes.some((e) => h.includes(e))) return false;
        return h === k;
      });
      if (idx !== -1) return idx;
    }

    // Pass 2: Header contains keyword
    for (const k of cleanKeywords) {
      const idx = headerStrings.findIndex((h: string) => {
        if (cleanExcludes.some((e) => h.includes(e))) return false;
        return h.includes(k);
      });
      if (idx !== -1) return idx;
    }

    return defaultIdx;
  };

  const colOrderNumber = findCol(['เลขที่ออเดอร์', 'ordernumber', 'order_number', 'เลขที่', 'id'], 0);
  const colDate = findCol(['วันที่', 'date', 'createddate'], 1, ['ส่ง', 'delivery']);
  const colTime = findCol(['เวลา', 'time', 'createdtime'], 2);
  const colSalesId = findCol(['รหัสพนักงานขาย', 'salespersonid', 'sales_id', 'รหัสเซลล์'], 3);
  const colSalesName = findCol(['ชื่อพนักงานขาย', 'salespersonname', 'sales_name', 'ชื่อเซลล์', 'เซลล์'], 4);
  const colCustName = findCol(['ชื่อลูกค้า', 'customername', 'customer_name', 'ลูกค้า'], 5);
  const colCustPhone = findCol(['เบอร์ติดต่อ', 'customerphone', 'phone', 'tel', 'เบอร์โทร', 'โทร'], 6);
  const colDeliveryDate = findCol(
    ['วันที่ต้องการให้ส่ง', 'วันที่ต้องการส่ง', 'วันที่นัดส่ง', 'requesteddeliverydate', 'deliverydate', 'นัดส่ง'],
    7
  );
  // Avoid 'รหัสสินค้า', 'ราคาสินค้า', 'ประเภทสินค้า' when looking for item name
  const colItemName = findCol(
    ['รายการสินค้า', 'itemname', 'item_name', 'ชื่อสินค้า', 'สินค้า', 'items', 'product'],
    8,
    ['รหัส', 'ราคา', 'ประเภท', 'หมวด', 'หน่วย']
  );
  const colQuantity = findCol(['จำนวน', 'quantity', 'qty'], 9);
  const colTotal = findCol(['ยอดรวมก่อนลด', 'totalamount', 'total_amount', 'ยอดรวม', 'รวมก่อนลด'], 10, ['สุทธิ', 'net']);
  const colDiscount = findCol(['ส่วนลด', 'discount'], 11);
  const colNet = findCol(['ยอดเงินสุทธิ', 'netamount', 'net_amount', 'ยอดสุทธิ', 'สุทธิ'], 12);
  const colPayment = findCol(['วิธีชำระเงิน', 'paymentmethod', 'payment_method', 'การชำระเงิน', 'วิธีชำระ'], 13);
  const colNote = findCol(['หมายเหตุ', 'note', 'notes', 'remark'], 14);
  const colMaps = findCol(['พิกัดแผนที่', 'mapsurl', 'maps_url', 'แผนที่', 'พิกัด', 'โลเคชั่น'], 15);
  const colStatus = findCol(['สถานะ', 'status'], 16);
  const colUpdated = findCol(['อัปเดตล่าสุด', 'updatedat', 'updated_at', 'อัปเดต'], 17);
  const colBillNumber = findCol(['หมายเลขบิล', 'เลขที่บิล', 'เลขบิล', 'billnumber', 'bill_number', 'billno'], 18);

  // Group rows by orderNumber
  const ordersMap = new Map<string, { order: Order; sheetRows: number[] }>();
  let lastOrderNumber: string | null = null;

  const dataRows = values.slice(1);
  dataRows.forEach((row: any, idx: number) => {
    const rawOrderNum = row[colOrderNumber];
    const trimmedOrderNum =
      rawOrderNum !== undefined && rawOrderNum !== null ? String(rawOrderNum).trim() : '';

    const rawItemName = String(row[colItemName] || '').trim();
    const rawCustName = String(row[colCustName] || '').trim();

    // Contiguous row grouping: If order number is blank but item is present and follows an existing order
    let orderNumber = trimmedOrderNum;
    if (!orderNumber) {
      if (lastOrderNumber && ordersMap.has(lastOrderNumber) && rawItemName && rawItemName !== '-') {
        orderNumber = lastOrderNumber;
      } else {
        orderNumber = `ROW-${idx + 2}`;
      }
    }
    lastOrderNumber = orderNumber;

    const rawQty = parseInt(row[colQuantity], 10) || 1;
    const rowTotal = parseFloat(row[colTotal]) || 0;

    let pay = 'cash';
    const rawPay = String(row[colPayment] || '');
    if (rawPay.includes('โอน')) pay = 'transfer';
    else if (rawPay.includes('เครดิต')) pay = 'credit';

    let st = 'pending';
    const rawStatus = String(row[colStatus] || '').trim();
    if (rawStatus === 'รอดำเนินการ' || rawStatus === 'รอจัดส่ง' || rawStatus === 'รอส่ง') st = 'pending';
    else if (rawStatus === 'ยืนยันแล้ว') st = 'confirmed';
    else if (rawStatus === 'กำลังจัดส่ง') st = 'delivering';
    else if (rawStatus === 'จัดส่งสำเร็จ' || rawStatus === 'จัดส่งแล้ว') st = 'completed';
    else if (rawStatus === 'ยกเลิก' || rawStatus === 'ยกเลิกออเดอร์') st = 'cancelled';

    // Robust Date & Time parsing into unambiguous Thailand ISO format (YYYY-MM-DDTHH:mm:ss+07:00)
    const rawDate = String(row[colDate] || '').trim().replace(/^'+/, '');
    const rawTime = String(row[colTime] || '').trim().replace(/^'+/, '');

    const isoDate = getThailandDateIso(rawDate) || getTodayThailandDateIso();

    const extractBangkokTimeFromIso = (isoStr: string): string | null => {
      const d = new Date(isoStr);
      if (isNaN(d.getTime())) return null;
      try {
        const parts = new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Asia/Bangkok',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false,
        }).formatToParts(d);
        const h = parts.find((p) => p.type === 'hour')?.value || '00';
        const m = parts.find((p) => p.type === 'minute')?.value || '00';
        const s = parts.find((p) => p.type === 'second')?.value || '00';
        const hNum = parseInt(h, 10);
        const safeH = String(hNum === 24 ? 0 : Math.min(23, Math.max(0, isNaN(hNum) ? 0 : hNum))).padStart(2, '0');
        return `${safeH}:${m}:${s}`;
      } catch {
        const bkk = new Date(d.getTime() + 7 * 60 * 60 * 1000);
        return `${String(bkk.getUTCHours()).padStart(2, '0')}:${String(bkk.getUTCMinutes()).padStart(2, '0')}:${String(bkk.getUTCSeconds()).padStart(2, '0')}`;
      }
    };

    let isoTime = '00:00:00';
    if (rawTime) {
      if (rawTime.includes('T') && /^\d{4}-\d{2}-\d{2}T/.test(rawTime)) {
        // Google Sheets time-only cell returned by GAS as "1899-12-30T..."
        isoTime = extractBangkokTimeFromIso(rawTime) || '00:00:00';
      } else {
        const timeMatch = rawTime.match(/(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?/);
        if (timeMatch) {
          const hhNum = parseInt(timeMatch[1], 10);
          const mmNum = parseInt(timeMatch[2], 10);
          const ssNum = timeMatch[3] ? parseInt(timeMatch[3], 10) : 0;
          if (hhNum >= 0 && hhNum <= 23 && mmNum >= 0 && mmNum <= 59 && ssNum >= 0 && ssNum <= 59) {
            isoTime = `${String(hhNum).padStart(2, '0')}:${String(mmNum).padStart(2, '0')}:${String(ssNum).padStart(2, '0')}`;
          }
        }
      }
    } else if (rawDate.includes('T') && /^\d{4}-\d{2}-\d{2}T/.test(rawDate)) {
      isoTime = extractBangkokTimeFromIso(rawDate) || '00:00:00';
    }

    const createdAt = `${isoDate}T${isoTime}+07:00`;

    // Handle Location & Maps URL vs Physical Address
    const rawMapsVal = String(row[colMaps] || '').trim();
    let locationObj: { address?: string; mapsUrl?: string } = {};
    if (rawMapsVal) {
      const isHttp =
        rawMapsVal.startsWith('http://') ||
        rawMapsVal.startsWith('https://') ||
        rawMapsVal.startsWith('maps.app.goo.gl');
      if (isHttp) {
        locationObj = { mapsUrl: rawMapsVal };
      } else {
        locationObj = {
          address: rawMapsVal,
          mapsUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(rawMapsVal)}`,
        };
      }
    }

    const rowIdx = idx + 2;

    // Parse items & freebies from raw item cell (supports single item, multiline, semicolon-separated, JSON, and unit tags)
    const parsedEntries = parseRawItemsCell(rawItemName, rawQty, rowTotal);

    if (!ordersMap.has(orderNumber)) {
      const items: OrderItem[] = [];
      const freebies: FreebieItem[] = [];

      parsedEntries.forEach((entry, entryIdx) => {
        if (entry.isFreebie) {
          freebies.push({
            id: `${orderNumber}-freebie-${entryIdx}`,
            name: entry.name,
            quantity: entry.quantity,
            unit: entry.unit || 'ชิ้น',
            note: entry.note,
          });
        } else if (entry.name && entry.name !== '-') {
          items.push({
            id: `${orderNumber}-item-${entryIdx}`,
            name: entry.name,
            quantity: entry.quantity,
            unitPrice: entry.unitPrice || 0,
            subtotal: entry.subtotal || 0,
            unit: entry.unit || 'ชิ้น',
          });
        }
      });

      ordersMap.set(orderNumber, {
        sheetRows: [rowIdx],
        order: {
          sheetsRowIndex: rowIdx,
          id: orderNumber,
          orderNumber,
          createdAt,
          salespersonId: String(row[colSalesId] || ''),
          salespersonName: String(row[colSalesName] || ''),
          customerName: rawCustName,
          customerPhone: normalizeThaiPhone(row[colCustPhone]),
          requestedDeliveryDate: String(row[colDeliveryDate] || ''),
          items,
          freebies,
          totalAmount: parseFloat(row[colTotal]) || 0,
          discount: parseFloat(row[colDiscount]) || 0,
          netAmount: parseFloat(row[colNet]) || 0,
          paymentMethod: pay as any,
          note: String(row[colNote] || ''),
          location: locationObj,
          status: st as any,
          updatedAt: String(row[colUpdated] || ''),
          billNumber: String(row[colBillNumber] ?? '').replace(/^'+/, '').trim() || undefined,
          syncedToSheets: true,
        },
      });
    } else {
      // Existing order with multiple item rows
      const existing = ordersMap.get(orderNumber)!;
      existing.sheetRows.push(rowIdx);
      (existing.order as any).sheetsRowIndex = existing.sheetRows;

      // Update missing order metadata if subsequent row has it
      if (!existing.order.customerName && rawCustName) {
        existing.order.customerName = rawCustName;
      }
      if (!existing.order.customerPhone && row[colCustPhone]) {
        existing.order.customerPhone = normalizeThaiPhone(row[colCustPhone]);
      }
      if (!existing.order.totalAmount && rowTotal) {
        existing.order.totalAmount = rowTotal;
      }
      if (!existing.order.billNumber && row[colBillNumber]) {
        const bn = String(row[colBillNumber] ?? '').replace(/^'+/, '').trim();
        if (bn) existing.order.billNumber = bn;
      }

      parsedEntries.forEach((entry) => {
        if (entry.isFreebie) {
          existing.order.freebies = existing.order.freebies || [];
          existing.order.freebies.push({
            id: `${orderNumber}-freebie-${existing.order.freebies.length}`,
            name: entry.name,
            quantity: entry.quantity,
            unit: entry.unit || 'ชิ้น',
            note: entry.note,
          });
        } else if (entry.name && entry.name !== '-') {
          existing.order.items.push({
            id: `${orderNumber}-item-${existing.order.items.length}`,
            name: entry.name,
            quantity: entry.quantity,
            unitPrice: entry.unitPrice || 0,
            subtotal: entry.subtotal || 0,
            unit: entry.unit || 'ชิ้น',
          });
        }
      });
    }
  });

  return Array.from(ordersMap.values()).map((e) => e.order);
};

export const fetchOrdersFromSheet = async (
  config: any,
  options?: { forceSheets?: boolean }
): Promise<Order[]> => {
  if (!options?.forceSheets && (await isSupabaseSalesPrimaryActive())) {
    return await fetchOrdersFromSupabase();
  }
  const targetSpreadsheetId = resolveDomainSpreadsheetId(config, 'sales');
  const targetSheet = config?.sheetName || ORDERS_TAB_NAME;
  let res = await gasRequest(targetSpreadsheetId, 'getData', targetSheet);
  if (!res || !res.values || res.values.length <= 1) {
    if (targetSheet !== ORDERS_TAB_NAME) {
      res = await gasRequest(targetSpreadsheetId, 'getData', ORDERS_TAB_NAME);
    }
  }
  if (!res || !res.values || res.values.length <= 1) return [];
  return parseOrdersFromValues(res.values);
};

const buildOrderRowsData = (o: Order) => {
  const parsedDate = parseDateRobust(o.createdAt);
  const bkkDate = new Date(parsedDate.getTime() + 7 * 60 * 60 * 1000);
  const dateStr = `${bkkDate.getUTCFullYear()}-${String(bkkDate.getUTCMonth() + 1).padStart(2, '0')}-${String(bkkDate.getUTCDate()).padStart(2, '0')}`;
  const timeStr = `${String(bkkDate.getUTCHours()).padStart(2, '0')}:${String(bkkDate.getUTCMinutes()).padStart(2, '0')}`;

  let pay = 'เงินสด';
  if (o.paymentMethod === 'transfer') pay = 'โอนเงิน';
  if (o.paymentMethod === 'credit') pay = 'เครดิต';

  let st = 'รอดำเนินการ';
  if (o.status === 'pending') st = 'รอจัดส่ง';
  if ((o.status as string) === 'confirmed') st = 'ยืนยันแล้ว';
  if (o.status === 'delivering') st = 'กำลังจัดส่ง';
  if (o.status === 'completed') st = 'จัดส่งสำเร็จ';
  if (o.status === 'cancelled') st = 'ยกเลิก';

  const allItems = [];
  for (const item of o.items) {
    allItems.push({ name: item.name, quantity: item.quantity, type: 'product' });
  }
  if (o.freebies && o.freebies.length > 0) {
    for (const freebie of o.freebies) {
      allItems.push({ name: '[แถมฟรี] ' + freebie.name, quantity: freebie.quantity, type: 'freebie' });
    }
  }

  if (allItems.length === 0) {
    allItems.push({ name: '-', quantity: 0, type: 'none' });
  }

  let noteWithTax = o.note || '';
  if (o.requireTaxInvoice) {
    const taxTag = `[ขอใบกำกับภาษี: ${o.taxInvoiceDetails?.companyName || o.customerName}${o.taxInvoiceDetails?.taxId ? ` TaxID:${o.taxInvoiceDetails.taxId}` : ''}${o.taxInvoiceDetails?.branchType === 'branch' ? ` สาขา:${o.taxInvoiceDetails.branchNumber || '-'}` : ''}]`;
    if (!noteWithTax.includes('ขอใบกำกับภาษี')) {
      noteWithTax = noteWithTax ? `${noteWithTax} ${taxTag}` : taxTag;
    }
  }

  const rows = [];
  for (let i = 0; i < allItems.length; i++) {
    const item = allItems[i];
    rows.push([
      o.orderNumber, // 0: เลขที่ออเดอร์
      dateStr, // 1: วันที่
      timeStr, // 2: เวลา
      o.salespersonId, // 3: รหัสพนักงานขาย
      o.salespersonName, // 4: ชื่อพนักงานขาย
      o.customerName, // 5: ชื่อลูกค้า
      formatPhoneForGoogleSheets(o.customerPhone), // 6: เบอร์ติดต่อ
      o.requestedDeliveryDate || '', // 7: วันที่ต้องการให้ส่ง
      item.name, // 8: รายการสินค้า
      item.quantity, // 9: จำนวน
      o.totalAmount, // 10: ยอดรวมก่อนลด
      o.discount || 0, // 11: ส่วนลด
      o.netAmount, // 12: ยอดเงินสุทธิ
      pay, // 13: วิธีชำระเงิน
      noteWithTax, // 14: หมายเหตุ (รวมข้อมูลใบกำกับภาษี)
      o.location?.mapsUrl || '', // 15: พิกัดแผนที่
      st, // 16: สถานะ
      o.updatedAt || new Date().toISOString(), // 17: อัปเดตล่าสุด
      formatSheetsTextCell(o.billNumber || ''), // 18: หมายเลขบิล
    ]);
  }
  return rows;
};

export const appendOrderToSheet = async (config: any, o: Order) => {
  if (await isSupabaseSalesPrimaryActive()) {
    await upsertOrderToSupabase(o);
    return;
  }
  const targetSpreadsheetId = resolveDomainSpreadsheetId(config, 'sales');
  const targetSheet = config?.sheetName || ORDERS_TAB_NAME;
  const rowsData = buildOrderRowsData(o);
  try {
    // Try appendRows first
    await gasRequest(targetSpreadsheetId, 'appendRows', targetSheet, undefined, undefined, { rowsData });
  } catch (err: any) {
    console.warn('Backend may not support appendRows, falling back to appendRow', err);
    // Fallback: append one by one
    for (const row of rowsData) {
      await gasRequest(targetSpreadsheetId, 'appendRow', targetSheet, undefined, row);
    }
  }
};

export const updateOrderInSheet = async (config: any, o: Order): Promise<boolean> => {
  if (await isSupabaseSalesPrimaryActive()) {
    o.updatedAt = new Date().toISOString();
    await upsertOrderToSupabase(o);
    return true;
  }
  const targetSpreadsheetId = resolveDomainSpreadsheetId(config, 'sales');
  const targetSheet = config?.sheetName || ORDERS_TAB_NAME;
  o.updatedAt = new Date().toISOString();
  const rowsData = buildOrderRowsData(o);
  if (o.sheetsRowIndex) {
    const rowIndices = Array.isArray(o.sheetsRowIndex) ? o.sheetsRowIndex : [o.sheetsRowIndex];
    try {
      await gasRequest(targetSpreadsheetId, 'updateRows', targetSheet, undefined, undefined, {
        rowIndices,
        rowsData,
      });
      return true;
    } catch (err: any) {
      console.warn('Backend may not support updateRows, falling back to manual sequence', err);
      // Fallback: manual update/append/delete sequence
      const maxLen = Math.max(rowIndices.length, rowsData.length);
      for (let i = 0; i < maxLen; i++) {
        if (i < rowIndices.length && i < rowsData.length) {
          await gasRequest(targetSpreadsheetId, 'updateRow', targetSheet, rowIndices[i], rowsData[i]);
        } else if (i < rowsData.length) {
          await gasRequest(targetSpreadsheetId, 'appendRow', targetSheet, undefined, rowsData[i]);
        } else if (i < rowIndices.length) {
          await gasRequest(targetSpreadsheetId, 'deleteRow', targetSheet, rowIndices[i]);
        }
      }
      return true;
    }
  }
  return false;
};

const mapSalesStatusToThaiSheetLabel = (status: string): string => {
  switch (status) {
    case 'pending':
      return 'รอจัดส่ง';
    case 'confirmed':
      return 'ยืนยันแล้ว';
    case 'delivering':
      return 'กำลังจัดส่ง';
    case 'completed':
      return 'จัดส่งสำเร็จ';
    case 'cancelled':
      return 'ยกเลิก';
    default:
      return status || 'รอจัดส่ง';
  }
};

const parseSalesStatusFromThaiSheetLabel = (raw: string): import('../types').OrderStatus => {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'completed' || s.includes('สำเร็จ') || s.includes('ส่งแล้ว') || s.includes('เสร็จ')) {
    return 'completed';
  }
  if (s === 'delivering' || s.includes('กำลังส่ง') || s.includes('กำลังจัดส่ง')) {
    return 'delivering';
  }
  if (s === 'confirmed' || s.includes('ยืนยัน')) {
    return 'confirmed';
  }
  if (s === 'cancelled' || s.includes('ยกเลิก')) {
    return 'cancelled';
  }
  return 'pending';
};

/**
 * Updates an order's status (and optionally appends a note tag) in Sales DB Orders tab
 * by matching orderNumber across all item/freebie rows. Works even when sheetsRowIndex is unknown.
 */
export const syncSalesOrderStatusByOrderNumberInSheet = async (
  configOrSalesSpreadsheetId: any,
  orderNumber: string,
  newStatus: import('../types').OrderStatus,
  options?: {
    noteAppend?: string;
    onlyIfCurrentStatusIn?: import('../types').OrderStatus[];
  }
): Promise<{ updated: boolean; appliedStatus?: import('../types').OrderStatus }> => {
  const cleanOrderNo = String(orderNumber || '').trim().toUpperCase();
  if (!cleanOrderNo) return { updated: false };

  if (await isSupabaseSalesPrimaryActive()) {
    return await updateOrderStatusInSupabase(cleanOrderNo, newStatus, options);
  }

  const targetSpreadsheetId =
    typeof configOrSalesSpreadsheetId === 'string'
      ? extractSheetId(configOrSalesSpreadsheetId)
      : resolveDomainSpreadsheetId(configOrSalesSpreadsheetId, 'sales');
  if (!targetSpreadsheetId) return { updated: false };

  const primaryTab =
    typeof configOrSalesSpreadsheetId === 'object' && configOrSalesSpreadsheetId?.sheetName
      ? configOrSalesSpreadsheetId.sheetName
      : 'รายการออเดอร์ (Orders)';

  let activeTab = primaryTab;
  let res: any = null;
  try {
    res = await gasRequest(targetSpreadsheetId, 'getData', activeTab);
  } catch {
    res = null;
  }
  if ((!res || !Array.isArray(res.values) || res.values.length <= 1) && activeTab !== ORDERS_TAB_NAME) {
    activeTab = ORDERS_TAB_NAME;
    try {
      res = await gasRequest(targetSpreadsheetId, 'getData', activeTab);
    } catch {
      res = null;
    }
  }
  const values: any[][] = Array.isArray(res?.values) ? res.values : [];
  if (values.length <= 1) return { updated: false };

  const targetThaiStatus = mapSalesStatusToThaiSheetLabel(newStatus);
  const nowIso = new Date().toISOString();
  const noteTag = String(options?.noteAppend || '').trim();
  const allowedCurrent = options?.onlyIfCurrentStatusIn;

  const rowIndices: number[] = [];
  const rowsData: any[][] = [];

  for (let i = 1; i < values.length; i++) {
    const row = Array.isArray(values[i]) ? [...values[i]] : [];
    const rowOrderNo = String(row[0] ?? '').replace(/^'+/, '').trim().toUpperCase();
    if (rowOrderNo !== cleanOrderNo) continue;

    if (allowedCurrent && allowedCurrent.length > 0) {
      const currentStatus = parseSalesStatusFromThaiSheetLabel(String(row[16] ?? ''));
      if (!allowedCurrent.includes(currentStatus)) {
        return { updated: false, appliedStatus: currentStatus };
      }
    }

    while (row.length < 18) row.push('');
    if (noteTag) {
      const existingNote = String(row[14] ?? '').trim();
      if (!existingNote.includes(noteTag)) {
        row[14] = existingNote ? `${existingNote} ${noteTag}` : noteTag;
      }
    }
    row[16] = targetThaiStatus;
    row[17] = nowIso;

    rowIndices.push(i + 1);
    rowsData.push(row);
  }

  if (rowIndices.length === 0) return { updated: false };

  await updateRowsChunked(targetSpreadsheetId, activeTab, rowIndices, rowsData);
  return { updated: true, appliedStatus: newStatus };
};

export const updateOrderStatusInSheet = async (
  config: any,
  orderOrOrderNumber: Order | string,
  newStatus: string
) => {
  if (typeof orderOrOrderNumber === 'string') {
    await syncSalesOrderStatusByOrderNumberInSheet(
      config,
      orderOrOrderNumber,
      newStatus as import('../types').OrderStatus
    );
    return;
  }
  const updatedOrder: Order = { ...orderOrOrderNumber, status: newStatus as import('../types').OrderStatus };
  const updatedByIndex = await updateOrderInSheet(config, updatedOrder);
  if (!updatedByIndex && updatedOrder.orderNumber) {
    await syncSalesOrderStatusByOrderNumberInSheet(
      config,
      updatedOrder.orderNumber,
      newStatus as import('../types').OrderStatus
    );
  }
};

export const deleteOrderFromSheet = async (
  config: any,
  order: Pick<Order, 'orderNumber' | 'sheetsRowIndex'>
): Promise<number> => {
  const cleanOrderNo = String(order?.orderNumber || '').trim().toUpperCase();
  if (!cleanOrderNo) return 0;

  let deletedTotal = 0;

  // 1. Always delete matching rows from Total_DB_Online (OnlineDeliveryPlan + SalesDeliveryPlan)
  //    Single Source of Truth for BOTH Sales Motocycle AND Sales Preorder orders
  const onlineOpsId = resolveDomainSpreadsheetId(config, 'onlineOps');
  if (onlineOpsId) {
    const [onlineRows, salesPlanRows] = await Promise.all([
      fetchOnlineDeliveryPlanFromSheet(onlineOpsId, ONLINE_DELIVERY_PLAN_TAB_NAME).catch(() => []),
      fetchOnlineDeliveryPlanFromSheet(onlineOpsId, SALES_DELIVERY_PLAN_TAB_NAME).catch(() => []),
    ]);
    const onlineDeleteIndices = onlineRows
      .filter(
        (r) =>
          isOrderRowBelongingToSalesOrder(r.orderNumber, cleanOrderNo) &&
          typeof r.sheetsRowIndex === 'number' &&
          r.sheetsRowIndex >= 2
      )
      .map((r) => r.sheetsRowIndex as number);
    if (onlineDeleteIndices.length > 0) {
      deletedTotal += await deleteRowsDescending(
        onlineOpsId,
        ONLINE_DELIVERY_PLAN_TAB_NAME,
        onlineDeleteIndices
      );
    }
    const salesDeleteIndices = salesPlanRows
      .filter(
        (r) =>
          isOrderRowBelongingToSalesOrder(r.orderNumber, cleanOrderNo) &&
          typeof r.sheetsRowIndex === 'number' &&
          r.sheetsRowIndex >= 2
      )
      .map((r) => r.sheetsRowIndex as number);
    if (salesDeleteIndices.length > 0) {
      deletedTotal += await deleteRowsDescending(
        onlineOpsId,
        SALES_DELIVERY_PLAN_TAB_NAME,
        salesDeleteIndices
      );
    }
  }

  if (await isSupabaseSalesPrimaryActive()) {
    deletedTotal += await deleteOrderFromSupabase(cleanOrderNo);
    return deletedTotal;
  }

  if (isSalesMotocycleOrderNumber(cleanOrderNo)) {
    return deletedTotal;
  }

  // 2. Also clean up any legacy historical rows in Total_DB_Sales -> Orders so deleted orders never reappear
  const targetSpreadsheetId = resolveDomainSpreadsheetId(config, 'sales');
  if (!targetSpreadsheetId) return deletedTotal;

  const primaryTab = config?.sheetName || ORDERS_TAB_NAME;
  let activeTab = primaryTab;
  let res: any = null;
  try {
    res = await gasRequest(targetSpreadsheetId, 'getData', activeTab);
  } catch {
    res = null;
  }
  if ((!res || !Array.isArray(res.values) || res.values.length <= 1) && activeTab !== ORDERS_TAB_NAME) {
    activeTab = ORDERS_TAB_NAME;
    try {
      res = await gasRequest(targetSpreadsheetId, 'getData', activeTab);
    } catch {
      res = null;
    }
  }
  const values: any[][] = Array.isArray(res?.values) ? res.values : [];
  const rowIndices: number[] = [];
  for (let i = 1; i < values.length; i++) {
    const rowOrderNo = String(values[i]?.[0] ?? '').replace(/^'+/, '').trim().toUpperCase();
    if (rowOrderNo === cleanOrderNo) {
      rowIndices.push(i + 1);
    }
  }
  if (rowIndices.length > 0) {
    deletedTotal += await deleteRowsDescending(targetSpreadsheetId, activeTab, rowIndices);
  }
  return deletedTotal;
};

// --- OPTIMIZATION: BATCH FETCH ---
export const parseUsers = (values: any[]): StaffUser[] => {
  if (!values || values.length <= 1) return [];
  return values.slice(1).map((row: any, idx: number) => {
    const primaryRole = (row[3] || 'sales_preorder') as import('../types').StaffRole;
    const secondaryRoles = sanitizeSecondaryRoles(row[13], primaryRole);
    return {
      sheetsRowIndex: idx + 2,
      id: row[0] ? String(row[0]) : 'user-' + idx,
      name: String(row[1] || ''),
      email: String(row[2] || ''),
      role: primaryRole,
      phone: normalizeThaiPhone(row[4]),
      password: String(row[5] || ''),
      status: (row[6] || 'active') as 'active' | 'inactive',
      createdAt: String(row[7] || ''),
      lastLogin: String(row[8] || ''),
      avatar: String(row[9] || '').trim(),
      position: String(row[10] || '').trim(),
      permissionOverrides: parsePermissionOverridesJson(row[11]),
      teamGroup: row[12] ? sanitizeTeamGroup(row[12]) : undefined,
      secondaryRoles: secondaryRoles.length > 0 ? secondaryRoles : undefined,
    };
  });
};

export const parseRoutes = (values: any[]): Route[] => {
  if (!values || values.length <= 1) return [];
  return values.slice(1).map((row: any, idx: number) => ({
    sheetsRowIndex: idx + 2,
    id: row[0] ? String(row[0]) : 'row-' + idx,
    name: String(row[1] || ''),
    salesrepName: String(row[2] || ''),
    notes: String(row[3] || ''),
  }));
};

export const parseCustomers = (values: any[]): Customer[] => {
  if (!values || values.length <= 1) return [];
  return values.slice(1).map((row: any, idx: number) => {
    let routeName = String(row[4] || '');
    let mapsUrl = String(row[5] || '');
    // Auto-swap if mapsUrl was saved in routeName position
    if (routeName.startsWith('http') && !mapsUrl.startsWith('http')) {
      const temp = routeName;
      routeName = mapsUrl;
      mapsUrl = temp;
    }
    return {
      sheetsRowIndex: idx + 2,
      id: row[0] !== undefined && row[0] !== null ? String(row[0]) : 'row-' + idx,
      name: row[1] !== undefined && row[1] !== null ? String(row[1]) : '',
      phone: normalizeThaiPhone(row[2]),
      address: row[3] !== undefined && row[3] !== null ? String(row[3]) : '',
      routeName,
      mapsUrl,
      latitude: row[6] ? parseFloat(row[6]) : undefined,
      longitude: row[7] ? parseFloat(row[7]) : undefined,
      notes: row[8] !== undefined && row[8] !== null ? String(row[8]) : '',
      updatedAt: row[9] !== undefined && row[9] !== null ? String(row[9]) : '',
      photoUrls: parsePhotoUrlsCell(row[10]),
    };
  });
};

export const parseProducts = (values: any[]): Product[] => {
  if (!values || values.length <= 1) return [];
  return values.slice(1).map((row: any, idx: number) => ({
    sheetsRowIndex: idx + 2,
    id: row[0] ? String(row[0]) : 'row-' + idx,
    name: row[1] || '',
    sku: row[2] || '',
    category: row[3] || '',
    price: parseFloat(row[4]) || 0,
    unit: row[5] || '',
    stock: parseInt(row[6]) || 0,
    imageUrl: row[7] || '',
  }));
};

export const parseCheckIns = (values: any[]): import('../types').StoreCheckIn[] => {
  if (!values || values.length <= 1) return [];
  return values.slice(1).map((row: any) => {
    const notes = row[11] ? String(row[11]) : '';
    const routeStatus = row[13] ? String(row[13]).trim() : '';
    const isOffRoute =
      routeStatus.includes('ไม่ตรงสาย') || notes.includes('[เช็คอินไม่ตรงสาย]');
    return {
      id: row[0] ? String(row[0]) : '',
      createdAt: row[1] ? String(row[1]) : '',
      timestampStr: row[2] ? String(row[2]) : '',
      storeName: row[3] ? String(row[3]) : '',
      customerPhone: normalizeThaiPhone(row[4]),
      address: row[5] ? String(row[5]) : '',
      salespersonId: row[6] ? String(row[6]) : '',
      salespersonName: row[6] ? String(row[6]) : '',
      latitude: parseFloat(row[7]) || 0,
      longitude: parseFloat(row[8]) || 0,
      mapsUrl: row[9] ? String(row[9]) : '',
      photoUrl: row[10] ? String(row[10]) : '',
      notes,
      distanceMeters: row[12] ? parseInt(row[12]) : undefined,
      isOffRoute,
      routeStatus: routeStatus || (isOffRoute ? 'เช็คอินไม่ตรงสาย' : undefined),
      routeName: row[14] ? String(row[14]).trim() : undefined,
      scheduledRouteName: row[15] ? String(row[15]).trim() : undefined,
    };
  });
};

export const parseExpenses = (values: any[]): Expense[] => {
  if (!values || values.length <= 1) return [];
  return values.slice(1).map((row: any) => ({
    id: row[0] ? String(row[0]) : '',
    createdAt: row[1] || '',
    date: row[2] || '',
    salespersonId: row[3] || '',
    salespersonName: row[4] || '',
    expenseType: row[5] || '',
    amount: parseFloat(row[6]) || 0,
    receiptUrl: row[7] || '',
    note: row[8] || '',
    status: row[9] || '',
    startMileage: row[10] !== undefined && row[10] !== '' && !isNaN(Number(row[10])) ? Number(row[10]) : undefined,
    endMileage: row[11] !== undefined && row[11] !== '' && !isNaN(Number(row[11])) ? Number(row[11]) : undefined,
    distance: row[12] !== undefined && row[12] !== '' && !isNaN(Number(row[12])) ? Number(row[12]) : undefined,
    startMileagePhoto: row[13] || '',
    endMileagePhoto: row[14] || '',
  }));
};

export const fetchAllDataBulk = async (spreadsheetId: string, customOrderSheet?: string) => {
  const res = await gasRequest(spreadsheetId, 'getAllData');
  if (!res) return null;

  // Case-insensitive / alias finder for sheet tabs
  const findSheetValues = (name: string, alts: string[] = []): any[] | null => {
    if (res[name] && res[name].values) return res[name].values;
    const lowerKeys = Object.keys(res);
    for (const alt of [name, ...alts]) {
      const match = lowerKeys.find((k) => k.trim().toLowerCase() === alt.trim().toLowerCase());
      if (match && res[match]?.values) return res[match].values;
    }
    return null;
  };

  const usersVal = findSheetValues(USERS_TAB_NAME, ['users', 'ผู้ใช้งาน', 'พนักงาน']);
  const rolesVal = findSheetValues(ROLES_TAB_NAME, [
    'roles',
    'ระดับสิทธิ์',
    'ระดับสิทธิ์ (roles)',
    'permissions',
    'สิทธิ์การใช้งาน',
  ]);
  const ordersVal = findSheetValues(customOrderSheet || ORDERS_TAB_NAME, [
    ORDERS_TAB_NAME,
    'Orders',
    'orders',
    'รายการออเดอร์',
    'รายการออเดอร์ (Orders)',
    'ออเดอร์',
  ]);
  const productsVal = findSheetValues(PRODUCTS_TAB_NAME, ['products', 'สินค้า', 'รายการสินค้า']);
  const customersVal = findSheetValues(CUSTOMERS_TAB_NAME, ['customers', 'ลูกค้า', 'รายชื่อลูกค้า']);
  const routesVal = findSheetValues(ROUTES_TAB_NAME, ['routes', 'Route', 'สายวิ่ง', 'สายส่ง']);
  const checkinsVal = findSheetValues(CHECKIN_TAB_NAME, ['checkins', 'checkin', 'เช็คอิน', 'ประวัติเช็คอิน']);
  const expensesVal = findSheetValues(EXPENSES_TAB_NAME, ['expenses', 'expense', 'ค่าใช้จ่าย', 'บิลน้ำมัน']);
  const depositsVal = findSheetValues(DEPOSITS_TAB_NAME, ['deposits', 'deposit', 'เงินประกัน', 'มัดจำถัง', 'เงินมัดจำ']);
  const hiredVehiclesVal = findSheetValues(HIRED_VEHICLES_TAB_NAME, ['hiredvehicles', 'hired_vehicles', 'ค่าใช้จ่ายรถจ้าง', 'รถจ้าง', 'hired', 'ค่าจ้างรถ']);
  const maintenanceVal = findSheetValues(MAINTENANCE_TAB_NAME, ['vehiclemaintenance', 'maintenance', 'บำรุงรักษา', 'บันทึกบำรุงรักษา', 'ซ่อมบำรุง', 'ประวัติซ่อม']);
  const fleetVehiclesVal = findSheetValues(FLEET_VEHICLES_TAB_NAME, ['fleetvehicles', 'fleet_vehicles', 'vehicles', 'จัดการรถ', 'กองรถ', 'ทะเบียนรถ']);
  const dailySchedulesVal = findSheetValues(DAILY_ROUTE_SCHEDULES_TAB_NAME, ['dailyrouteschedules', 'daily_route_schedules', 'แผนการวิ่งรายวัน']);
  const routeHistoryVal = findSheetValues(ROUTE_SCHEDULE_HISTORY_TAB_NAME, ['routeschedulehistory', 'route_schedule_history', 'ประวัติตั้งค่าสาย']);
  const partnerDepositVehiclesVal = findSheetValues(PARTNER_DEPOSIT_VEHICLES_TAB_NAME, ['partnerdepositvehicles', 'partner_deposit_vehicles', 'เงินประกันรถร่วม']);
  const partnerDepositDeductionsVal = findSheetValues(PARTNER_DEPOSIT_DEDUCTIONS_TAB_NAME, ['partnerdepositdeductions', 'partner_deposit_deductions', 'deductions', 'ประวัติหักประกัน']);
  const partnerDepositWithdrawalsVal = findSheetValues(PARTNER_DEPOSIT_WITHDRAWALS_TAB_NAME, ['partnerdepositwithdrawals', 'partner_deposit_withdrawals', 'withdrawals', 'ประวัติเบิกประกัน']);

  if (ordersVal || usersVal || rolesVal || productsVal || customersVal || routesVal || checkinsVal || expensesVal || depositsVal || hiredVehiclesVal || maintenanceVal || fleetVehiclesVal || dailySchedulesVal || routeHistoryVal || partnerDepositVehiclesVal || partnerDepositDeductionsVal || partnerDepositWithdrawalsVal) {
    return {
      hasUsers: !!usersVal,
      hasOrders: !!ordersVal,
      hasProducts: !!productsVal,
      hasCustomers: !!customersVal,
      hasRoutes: !!routesVal,
      users: usersVal ? parseUsers(usersVal) : [],
      roles: rolesVal ? parseRoles(rolesVal) : null,
      orders: ordersVal ? parseOrdersFromValues(ordersVal) : [],
      products: productsVal ? parseProducts(productsVal) : [],
      customers: customersVal ? parseCustomers(customersVal) : [],
      routes: routesVal ? parseRoutes(routesVal) : [],
      checkIns: checkinsVal ? parseCheckIns(checkinsVal) : null,
      expenses: expensesVal ? parseExpenses(expensesVal) : null,
      deposits: depositsVal ? parseDeposits(depositsVal) : null,
      hiredVehicles: hiredVehiclesVal ? parseHiredVehicleTrips(hiredVehiclesVal) : null,
      maintenanceRecords: maintenanceVal ? parseMaintenanceRecords(maintenanceVal) : null,
      fleetVehicles: fleetVehiclesVal ? parseFleetVehicles(fleetVehiclesVal) : null,
      dailySchedules: dailySchedulesVal ? parseDailyRouteSchedules(dailySchedulesVal) : null,
      routeScheduleHistory: routeHistoryVal ? parseRouteScheduleHistory(routeHistoryVal) : null,
      partnerDepositVehicles: partnerDepositVehiclesVal ? parsePartnerDepositVehicles(partnerDepositVehiclesVal) : null,
      partnerDepositDeductions: partnerDepositDeductionsVal ? parsePartnerDepositDeductions(partnerDepositDeductionsVal) : null,
      partnerDepositWithdrawals: partnerDepositWithdrawalsVal ? parsePartnerDepositWithdrawals(partnerDepositWithdrawalsVal) : null,
    };
  }
  return null;
};

export const parseDeposits = (values: any[]): DepositRecord[] => {
  if (!values || values.length <= 1) return [];
  return values.slice(1).map((row: any, idx: number) => {
    const rawStatus = String(row[14] || '').toLowerCase().trim();
    let status: 'active' | 'refunded' | 'forfeited' | 'partial_refunded' = 'active';
    if (rawStatus.includes('คืนบางส่วน') || rawStatus === 'partial_refunded') status = 'partial_refunded';
    else if (rawStatus.includes('คืนแล้ว') || rawStatus === 'refunded') status = 'refunded';
    else if (rawStatus.includes('ยึด') || rawStatus.includes('ชำรุด') || rawStatus === 'forfeited') status = 'forfeited';

    let pay: 'cash' | 'transfer' | 'credit' = 'cash';
    const rawPay = String(row[15] || '').toLowerCase();
    if (rawPay.includes('โอน')) pay = 'transfer';
    else if (rawPay.includes('เครดิต')) pay = 'credit';

    return {
      sheetsRowIndex: idx + 2,
      id: row[0] ? String(row[0]) : `dep-${idx + 1}`,
      depositNumber: row[1] ? String(row[1]) : `DEP-${String(idx + 1).padStart(4, '0')}`,
      createdAt: row[2] ? String(row[2]) : new Date().toISOString(),
      customerId: row[3] ? String(row[3]) : undefined,
      customerName: String(row[4] || ''),
      customerPhone: normalizeThaiPhone(row[5]),
      customerAddress: row[6] ? String(row[6]) : '',
      routeName: row[7] ? String(row[7]) : '',
      itemType: row[8] ? String(row[8]) : 'ถังน้ำ PC 18.9L',
      quantity: parseInt(row[9], 10) || 1,
      unitPrice: parseFloat(row[10]) || 0,
      totalAmount: parseFloat(row[11]) || 0,
      refundedAmount: row[12] ? parseFloat(row[12]) || 0 : 0,
      deductedAmount: row[13] ? parseFloat(row[13]) || 0 : 0,
      status,
      paymentMethod: pay,
      receivedBy: row[16] ? String(row[16]) : '',
      refundedAt: row[17] ? String(row[17]) : undefined,
      refundedBy: row[18] ? String(row[18]) : undefined,
      refundReason: row[19] ? String(row[19]) : undefined,
      notes: row[20] ? String(row[20]) : undefined,
      slipPhotoUrl: row[21] ? String(row[21]) : undefined,
      syncedToSheets: true,
    };
  });
};

export const fetchDepositsFromSheet = async (
  spreadsheetId: string,
  options?: { forceSheets?: boolean }
): Promise<DepositRecord[]> => {
  if (!options?.forceSheets && (await isSupabaseSalesPrimaryActive())) {
    return await fetchDepositsFromSupabase();
  }
  const res = await gasRequest(spreadsheetId, 'getData', DEPOSITS_TAB_NAME);
  return parseDeposits(res?.values || []);
};

export const fetchCheckInsFromSheet = async (
  spreadsheetId: string,
  options?: { forceSheets?: boolean }
): Promise<import('../types').StoreCheckIn[]> => {
  if (!options?.forceSheets && (await isSupabaseSalesPrimaryActive())) {
    return await fetchCheckInsFromSupabase();
  }
  const res = await gasRequest(spreadsheetId, 'getData', CHECKIN_TAB_NAME);
  return parseCheckIns(res?.values || []);
};

// EXPENSES
const buildExpenseRowData = (e: Expense) => [
  e.id,
  e.createdAt,
  e.date,
  e.salespersonId,
  e.salespersonName,
  e.expenseType,
  e.amount,
  e.receiptUrl || '',
  e.note || '',
  e.status || '',
  e.startMileage !== undefined && e.startMileage !== null ? e.startMileage : '',
  e.endMileage !== undefined && e.endMileage !== null ? e.endMileage : '',
  e.distance !== undefined && e.distance !== null ? e.distance : '',
  e.startMileagePhoto || '',
  e.endMileagePhoto || '',
];

export const syncExpenseToSheets = async (id: string, e: Expense) => {
  if (await isSupabaseSalesPrimaryActive()) {
    await upsertExpenseToSupabase(e);
    return;
  }
  await gasRequest(id, 'appendRow', EXPENSES_TAB_NAME, undefined, buildExpenseRowData(e));
};

export const updateExpenseInSheet = async (spreadsheetId: string, e: Expense): Promise<boolean> => {
  if (await isSupabaseSalesPrimaryActive()) {
    await upsertExpenseToSupabase(e);
    return true;
  }
  const res = await gasRequest(spreadsheetId, 'getData', EXPENSES_TAB_NAME);
  const values: any[][] = Array.isArray(res?.values) ? res.values : [];
  const targetId = String(e.id || '').trim();
  const rowData = buildExpenseRowData(e);

  for (let i = 1; i < values.length; i++) {
    if (String(values[i]?.[0] ?? '').trim() === targetId) {
      await gasRequest(spreadsheetId, 'updateRow', EXPENSES_TAB_NAME, i + 1, rowData);
      return true;
    }
  }
  await gasRequest(spreadsheetId, 'appendRow', EXPENSES_TAB_NAME, undefined, rowData);
  return true;
};

export const deleteExpenseFromSheet = async (spreadsheetId: string, expenseId: string): Promise<number> => {
  if (await isSupabaseSalesPrimaryActive()) {
    return await deleteExpenseFromSupabase(expenseId);
  }
  const res = await gasRequest(spreadsheetId, 'getData', EXPENSES_TAB_NAME);
  const values: any[][] = Array.isArray(res?.values) ? res.values : [];
  const targetId = String(expenseId || '').trim();
  if (!targetId) return 0;

  const rowIndices: number[] = [];
  for (let i = 1; i < values.length; i++) {
    if (String(values[i]?.[0] ?? '').trim() === targetId) {
      rowIndices.push(i + 1);
    }
  }
  if (rowIndices.length === 0) return 0;
  return await deleteRowsDescending(spreadsheetId, EXPENSES_TAB_NAME, rowIndices);
};

export const fetchExpensesFromSheet = async (
  spreadsheetId: string,
  options?: { forceSheets?: boolean }
): Promise<Expense[]> => {
  if (!options?.forceSheets && (await isSupabaseSalesPrimaryActive())) {
    return await fetchExpensesFromSupabase();
  }
  const res = await gasRequest(spreadsheetId, 'getData', EXPENSES_TAB_NAME);
  return parseExpenses(res?.values || []);
};

// HIRED VEHICLES (ค่าใช้จ่ายรถจ้าง)
export const parseHiredVehicleTrips = (values: any[]): HiredVehicleTripRecord[] => {
  if (!values || values.length <= 1) return [];
  return values.slice(1).map((row: any, idx: number) => {
    const rawStatus = String(row[23] || '').toLowerCase().trim();
    const payoutStatus: 'pending' | 'paid' = rawStatus.includes('จ่ายแล้ว') || rawStatus === 'paid' ? 'paid' : 'pending';

    let payMethod: 'transfer' | 'cash' = 'transfer';
    const rawPay = String(row[26] || '').toLowerCase();
    if (rawPay.includes('สด') || rawPay === 'cash') payMethod = 'cash';

    return {
      sheetsRowIndex: idx + 2,
      id: row[0] ? String(row[0]) : `trip-${idx + 1}`,
      date: row[1] ? String(row[1]) : new Date().toISOString().slice(0, 10),
      vehiclePlate: row[2] ? String(row[2]) : '',
      vehicleType: row[3] ? String(row[3]) : 'รถร่วมบริการ',
      driverName: row[4] ? String(row[4]) : '',
      driverPhone: row[5] ? String(row[5]) : '',
      routeName: row[6] ? String(row[6]) : '',
      tripNumber: parseInt(row[7], 10) || 1,
      dropCount: parseInt(row[8], 10) || 0,
      totalUnitsDelivered: parseInt(row[9], 10) || 0,
      baseTripRate: parseFloat(row[10]) || 0,
      dropRate: parseFloat(row[11]) || 0,
      totalDropFee: parseFloat(row[12]) || 0,
      unitRate: parseFloat(row[13]) || 0,
      totalUnitFee: parseFloat(row[14]) || 0,
      fuelAllowance: parseFloat(row[15]) || 0,
      overtimeOrSpecialFee: parseFloat(row[16]) || 0,
      deductions: parseFloat(row[17]) || 0,
      deductionReason: row[18] ? String(row[18]) : '',
      grossAmount: parseFloat(row[19]) || 0,
      taxWithholdingPercent: parseFloat(row[20]) || 0,
      taxWithholdingAmount: parseFloat(row[21]) || 0,
      netPayout: parseFloat(row[22]) || 0,
      payoutStatus,
      paidAt: row[24] ? String(row[24]) : undefined,
      paidBy: row[25] ? String(row[25]) : undefined,
      paymentMethod: payMethod,
      paymentRef: row[27] ? String(row[27]) : '',
      notes: row[28] ? String(row[28]) : '',
      syncedToSheets: true,
    };
  });
};

export const fetchHiredVehicleTripsFromSheet = async (
  spreadsheetId: string,
  options?: { forceSheets?: boolean }
): Promise<HiredVehicleTripRecord[]> => {
  if (!options?.forceSheets && (await isSupabaseLogisticsPrimaryActive())) {
    return fetchHiredVehicleTripsFromSupabase();
  }
  const res = await gasRequest(spreadsheetId, 'getData', HIRED_VEHICLES_TAB_NAME);
  return parseHiredVehicleTrips(res?.values || []);
};

export const syncHiredVehicleTripToSheets = async (spreadsheetId: string, trip: HiredVehicleTripRecord) => {
  if (await isSupabaseLogisticsPrimaryActive()) {
    await upsertHiredVehicleTripToSupabase(trip);
    return;
  }
  const rowData = [
    trip.id,
    trip.date,
    trip.vehiclePlate,
    trip.vehicleType || '',
    trip.driverName,
    trip.driverPhone || '',
    trip.routeName || '',
    trip.tripNumber || 1,
    trip.dropCount,
    trip.totalUnitsDelivered,
    trip.baseTripRate,
    trip.dropRate,
    trip.totalDropFee,
    trip.unitRate,
    trip.totalUnitFee,
    trip.fuelAllowance,
    trip.overtimeOrSpecialFee,
    trip.deductions,
    trip.deductionReason || '',
    trip.grossAmount,
    trip.taxWithholdingPercent,
    trip.taxWithholdingAmount,
    trip.netPayout,
    trip.payoutStatus === 'paid' ? 'จ่ายแล้ว' : 'รอทำจ่าย',
    trip.paidAt || '',
    trip.paidBy || '',
    trip.paymentMethod === 'cash' ? 'เงินสด' : 'โอนเงิน',
    trip.paymentRef || '',
    trip.notes || '',
  ];
  await gasRequest(spreadsheetId, 'appendRow', HIRED_VEHICLES_TAB_NAME, undefined, rowData);
};

export const updateHiredVehicleTripInSheet = async (spreadsheetId: string, trip: HiredVehicleTripRecord) => {
  if (await isSupabaseLogisticsPrimaryActive()) {
    await upsertHiredVehicleTripToSupabase(trip);
    return;
  }
  const rowData = [
    trip.id,
    trip.date,
    trip.vehiclePlate,
    trip.vehicleType || '',
    trip.driverName,
    trip.driverPhone || '',
    trip.routeName || '',
    trip.tripNumber || 1,
    trip.dropCount,
    trip.totalUnitsDelivered,
    trip.baseTripRate,
    trip.dropRate,
    trip.totalDropFee,
    trip.unitRate,
    trip.totalUnitFee,
    trip.fuelAllowance,
    trip.overtimeOrSpecialFee,
    trip.deductions,
    trip.deductionReason || '',
    trip.grossAmount,
    trip.taxWithholdingPercent,
    trip.taxWithholdingAmount,
    trip.netPayout,
    trip.payoutStatus === 'paid' ? 'จ่ายแล้ว' : 'รอทำจ่าย',
    trip.paidAt || '',
    trip.paidBy || '',
    trip.paymentMethod === 'cash' ? 'เงินสด' : 'โอนเงิน',
    trip.paymentRef || '',
    trip.notes || '',
  ];
  if (trip.sheetsRowIndex) {
    await gasRequest(spreadsheetId, 'updateRow', HIRED_VEHICLES_TAB_NAME, trip.sheetsRowIndex, rowData);
  } else {
    const all = await fetchHiredVehicleTripsFromSheet(spreadsheetId, { forceSheets: true });
    const found = all.find((t) => t.id === trip.id);
    if (found && found.sheetsRowIndex) {
      await gasRequest(spreadsheetId, 'updateRow', HIRED_VEHICLES_TAB_NAME, found.sheetsRowIndex, rowData);
    } else {
      await gasRequest(spreadsheetId, 'appendRow', HIRED_VEHICLES_TAB_NAME, undefined, rowData);
    }
  }
};

export const deleteHiredVehicleTripFromSheet = async (spreadsheetId: string, tripId: string) => {
  if (await isSupabaseLogisticsPrimaryActive()) {
    await deleteHiredVehicleTripFromSupabase(tripId);
    return;
  }
  const all = await fetchHiredVehicleTripsFromSheet(spreadsheetId, { forceSheets: true });
  const found = all.find((t) => t.id === tripId);
  if (found && found.sheetsRowIndex) {
    const emptyRow = new Array(29).fill('');
    await gasRequest(spreadsheetId, 'updateRow', HIRED_VEHICLES_TAB_NAME, found.sheetsRowIndex, emptyRow);
  }
};

// VEHICLE MAINTENANCE (บันทึกบำรุงรักษารถ)
export const parseMaintenanceRecords = (values: any[]): VehicleMaintenanceRecord[] => {
  if (!values || values.length <= 1) return [];
  return values.slice(1).map((row: any, idx: number) => {
    const rawStatus = String(row[15] || '').toLowerCase().trim();
    let status: 'completed' | 'in_progress' | 'scheduled' = 'completed';
    if (rawStatus.includes('กำลัง') || rawStatus.includes('progress')) {
      status = 'in_progress';
    } else if (rawStatus.includes('นัด') || rawStatus.includes('sched')) {
      status = 'scheduled';
    } else if (rawStatus.includes('เสร็จ') || rawStatus.includes('comp') || rawStatus.includes('สำเร็จ')) {
      status = 'completed';
    }

    const rawCat = String(row[6] || '').toLowerCase().trim();
    let serviceCategory: VehicleMaintenanceRecord['serviceCategory'] = 'periodic_service';
    if (rawCat.includes('oil') || rawCat.includes('น้ำมันเครื่อง')) serviceCategory = 'oil_change';
    else if (rawCat.includes('tire') || rawCat.includes('brake') || rawCat.includes('ยาง') || rawCat.includes('เบรก')) serviceCategory = 'tires_brakes';
    else if (rawCat.includes('batt') || rawCat.includes('ไฟ') || rawCat.includes('แบต')) serviceCategory = 'battery_electrical';
    else if (rawCat.includes('susp') || rawCat.includes('แหนบ') || rawCat.includes('ช่วงล่าง') || rawCat.includes('โช้ค')) serviceCategory = 'suspension_chassis';
    else if (rawCat.includes('cool') || rawCat.includes('air') || rawCat.includes('แอร์') || rawCat.includes('หม้อน้ำ')) serviceCategory = 'cooling_aircon';
    else if (rawCat.includes('emerg') || rawCat.includes('ฉุกเฉิน') || rawCat.includes('ยก')) serviceCategory = 'emergency_repair';
    else if (rawCat.includes('tax') || rawCat.includes('ตรอ') || rawCat.includes('ภาษี') || rawCat.includes('พ.ร.บ')) serviceCategory = 'inspection_tax';
    else if (rawCat.includes('other') || rawCat.includes('อื่น')) serviceCategory = 'other';
    else serviceCategory = 'periodic_service';

    const costParts = parseFloat(row[11]) || 0;
    const costLabor = parseFloat(row[12]) || 0;
    const costOther = parseFloat(row[13]) || 0;
    const totalCost = parseFloat(row[14]) || (costParts + costLabor + costOther);

    return {
      sheetsRowIndex: idx + 2,
      id: row[0] ? String(row[0]) : `mnt-${idx + 1}`,
      date: row[1] ? String(row[1]) : new Date().toISOString().slice(0, 10),
      vehiclePlate: String(row[2] || ''),
      vehicleType: row[3] ? String(row[3]) : undefined,
      driverName: row[4] ? String(row[4]) : undefined,
      currentMileage: parseFloat(row[5]) || 0,
      serviceCategory,
      title: String(row[7] || ''),
      description: row[8] ? String(row[8]) : undefined,
      serviceCenter: String(row[9] || ''),
      invoiceNumber: row[10] ? String(row[10]) : undefined,
      costParts,
      costLabor,
      costOther,
      totalCost,
      status,
      nextServiceMileage: row[16] ? parseFloat(row[16]) || undefined : undefined,
      nextServiceDate: row[17] ? String(row[17]) : undefined,
      recordedBy: row[18] ? String(row[18]) : 'เจ้าหน้าที่',
      notes: row[19] ? String(row[19]) : undefined,
      receiptPhotoUrl: row[20] ? String(row[20]) : undefined,
      syncedToSheets: true,
    };
  });
};

export const fetchMaintenanceFromSheet = async (
  spreadsheetId: string,
  options?: { forceSheets?: boolean }
): Promise<VehicleMaintenanceRecord[]> => {
  if (!options?.forceSheets && (await isSupabaseLogisticsPrimaryActive())) {
    return fetchMaintenanceFromSupabase();
  }
  const res = await gasRequest(spreadsheetId, 'getData', MAINTENANCE_TAB_NAME);
  return parseMaintenanceRecords(res?.values || []);
};

export const syncMaintenanceToSheets = async (spreadsheetId: string, mnt: VehicleMaintenanceRecord) => {
  if (await isSupabaseLogisticsPrimaryActive()) {
    await upsertMaintenanceToSupabase(mnt);
    return;
  }
  const rowData = [
    mnt.id,
    mnt.date,
    mnt.vehiclePlate,
    mnt.vehicleType || '',
    mnt.driverName || '',
    mnt.currentMileage || 0,
    mnt.serviceCategory,
    mnt.title,
    mnt.description || '',
    mnt.serviceCenter || '',
    mnt.invoiceNumber || '',
    mnt.costParts || 0,
    mnt.costLabor || 0,
    mnt.costOther || 0,
    mnt.totalCost || 0,
    mnt.status === 'completed' ? 'เสร็จสิ้น' : mnt.status === 'in_progress' ? 'กำลังดำเนินการ' : 'นัดหมายล่วงหน้า',
    mnt.nextServiceMileage || '',
    mnt.nextServiceDate || '',
    mnt.recordedBy || '',
    mnt.notes || '',
    mnt.receiptPhotoUrl || '',
  ];
  if (mnt.sheetsRowIndex) {
    await gasRequest(spreadsheetId, 'updateRow', MAINTENANCE_TAB_NAME, mnt.sheetsRowIndex, rowData);
  } else {
    await gasRequest(spreadsheetId, 'appendRow', MAINTENANCE_TAB_NAME, undefined, rowData);
  }
};

export const updateMaintenanceInSheet = async (spreadsheetId: string, mnt: VehicleMaintenanceRecord) => {
  if (await isSupabaseLogisticsPrimaryActive()) {
    await upsertMaintenanceToSupabase(mnt);
    return;
  }
  const rowData = [
    mnt.id,
    mnt.date,
    mnt.vehiclePlate,
    mnt.vehicleType || '',
    mnt.driverName || '',
    mnt.currentMileage || 0,
    mnt.serviceCategory,
    mnt.title,
    mnt.description || '',
    mnt.serviceCenter || '',
    mnt.invoiceNumber || '',
    mnt.costParts || 0,
    mnt.costLabor || 0,
    mnt.costOther || 0,
    mnt.totalCost || 0,
    mnt.status === 'completed' ? 'เสร็จสิ้น' : mnt.status === 'in_progress' ? 'กำลังดำเนินการ' : 'นัดหมายล่วงหน้า',
    mnt.nextServiceMileage || '',
    mnt.nextServiceDate || '',
    mnt.recordedBy || '',
    mnt.notes || '',
    mnt.receiptPhotoUrl || '',
  ];
  if (mnt.sheetsRowIndex) {
    await gasRequest(spreadsheetId, 'updateRow', MAINTENANCE_TAB_NAME, mnt.sheetsRowIndex, rowData);
  } else {
    const all = await fetchMaintenanceFromSheet(spreadsheetId, { forceSheets: true });
    const found = all.find((m) => m.id === mnt.id);
    if (found && found.sheetsRowIndex) {
      await gasRequest(spreadsheetId, 'updateRow', MAINTENANCE_TAB_NAME, found.sheetsRowIndex, rowData);
    } else {
      await gasRequest(spreadsheetId, 'appendRow', MAINTENANCE_TAB_NAME, undefined, rowData);
    }
  }
};

export const deleteMaintenanceFromSheet = async (spreadsheetId: string, mntId: string) => {
  if (await isSupabaseLogisticsPrimaryActive()) {
    await deleteMaintenanceFromSupabase(mntId);
    return;
  }
  const all = await fetchMaintenanceFromSheet(spreadsheetId, { forceSheets: true });
  const found = all.find((m) => m.id === mntId);
  if (found && found.sheetsRowIndex) {
    const emptyRow = new Array(22).fill('');
    await gasRequest(spreadsheetId, 'updateRow', MAINTENANCE_TAB_NAME, found.sheetsRowIndex, emptyRow);
  }
};

// =========================================================================
// FLEET VEHICLES MANAGEMENT (Google Sheets Tab: FleetVehicles)
// =========================================================================

const parseFleetPhotoUrlsCell = (raw: unknown): string[] => {
  if (!raw) return [];
  const str = String(raw).trim();
  if (!str) return [];
  if (str.startsWith('[')) {
    try {
      const parsed = JSON.parse(str);
      if (Array.isArray(parsed)) {
        return parsed.map((u) => String(u || '').trim()).filter(Boolean).slice(0, 6);
      }
    } catch {
      // fallback to split
    }
  }
  return str
    .split(/[\n,|]+/)
    .map((u) => u.trim())
    .filter(Boolean)
    .slice(0, 6);
};

export const parseFleetVehicles = (values: any[]): FleetVehicle[] => {
  if (!values || values.length <= 1) return [];
  const parsed: FleetVehicle[] = [];
  values.slice(1).forEach((row: any, idx: number) => {
    const id = row[0] ? String(row[0]).trim() : '';
    const plateNumber = row[1] ? String(row[1]).trim() : '';
    if (!id && !plateNumber) return;

    const rawOwnership = String(row[3] || '').toLowerCase().trim();
    const ownershipType: FleetVehicle['ownershipType'] =
      rawOwnership === 'hired' || rawOwnership.includes('ร่วม') || rawOwnership.includes('จ้าง')
        ? 'hired'
        : rawOwnership === 'cash' || rawOwnership.includes('เงินสด')
          ? 'cash'
          : 'company';

    const rawStatus = String(row[10] || '').toLowerCase().trim();
    let status: FleetVehicle['status'] = 'active';
    if (rawStatus === 'maintenance' || rawStatus.includes('ซ่อม')) status = 'maintenance';
    else if (rawStatus === 'inactive' || rawStatus.includes('พัก') || rawStatus.includes('ปลด')) status = 'inactive';

    parsed.push({
      sheetsRowIndex: idx + 2,
      id: id || `VEH-${idx + 1}`,
      plateNumber: plateNumber || '-',
      province: row[2] ? String(row[2]).trim() : '',
      ownershipType,
      vehicleType: row[4] ? String(row[4]).trim() : 'กระบะตอนเดียวตู้ทึบ',
      brand: row[5] ? String(row[5]).trim() : '',
      model: row[6] ? String(row[6]).trim() : '',
      modelYear: row[7] ? String(row[7]).trim() : '',
      color: row[8] ? String(row[8]).trim() : '',
      fuelType: row[9] ? String(row[9]).trim() : 'ดีเซล',
      status,
      driverName: row[11] ? String(row[11]).trim() : '',
      driverPhone: normalizeThaiPhone(row[12]),
      currentMileage: row[13] !== undefined && row[13] !== '' && !isNaN(Number(row[13])) ? Number(row[13]) : undefined,
      taxExpiryDate: row[14] ? String(row[14]).trim().slice(0, 10) : '',
      taxCost: row[15] !== undefined && row[15] !== '' && !isNaN(Number(row[15])) ? Number(row[15]) : undefined,
      prbCompany: row[16] ? String(row[16]).trim() : '',
      prbPolicyNumber: row[17] ? String(row[17]).trim() : '',
      prbExpiryDate: row[18] ? String(row[18]).trim().slice(0, 10) : '',
      prbCost: row[19] !== undefined && row[19] !== '' && !isNaN(Number(row[19])) ? Number(row[19]) : undefined,
      insuranceCompany: row[20] ? String(row[20]).trim() : '',
      insuranceType: row[21] ? String(row[21]).trim() : '',
      insurancePolicyNumber: row[22] ? String(row[22]).trim() : '',
      insuranceExpiryDate: row[23] ? String(row[23]).trim().slice(0, 10) : '',
      insuranceCost: row[24] !== undefined && row[24] !== '' && !isNaN(Number(row[24])) ? Number(row[24]) : undefined,
      photoUrls: parseFleetPhotoUrlsCell(row[25]),
      notes: row[26] ? String(row[26]).trim() : '',
      updatedAt: row[27] ? String(row[27]).trim() : '',
      depositEnabled: (() => {
        const rawFlag = String(row[28] ?? '').trim().toUpperCase();
        const rawCode = String(row[29] ?? '').trim();
        if (rawFlag === 'TRUE' || rawFlag === '1' || rawFlag === 'YES' || rawFlag === 'เปิด') return true;
        if (rawFlag === 'FALSE' || rawFlag === '0' || rawFlag === 'NO' || rawFlag === 'ปิด') return false;
        return Boolean(rawCode);
      })(),
      depositCode: row[29] ? String(row[29]).trim() : undefined,
      depositStartDate: row[30] ? normalizePartnerDepositDateCell(row[30]) : undefined,
      depositMonthlyDeduction:
        row[31] !== undefined && row[31] !== '' && !isNaN(Number(String(row[31]).replace(/,/g, '')))
          ? Number(String(row[31]).replace(/,/g, ''))
          : undefined,
      depositTargetAmount:
        row[32] !== undefined && row[32] !== '' && !isNaN(Number(String(row[32]).replace(/,/g, '')))
          ? Number(String(row[32]).replace(/,/g, ''))
          : undefined,
      depositStatus: row[33] ? normalizePartnerDepositStatus(row[33]) : undefined,
      depositNotes: row[34] ? String(row[34]).trim() : undefined,
      bankName: row[35] ? String(row[35]).trim() : '',
      bankAccountNumber: row[36] ? String(row[36]).replace(/^'+/, '').trim() : '',
      maxStopsPerDay:
        row[37] !== undefined && row[37] !== '' && !isNaN(Number(row[37])) && Number(row[37]) > 0
          ? Number(row[37])
          : undefined,
      maxPacksPerDay:
        row[38] !== undefined && row[38] !== '' && !isNaN(Number(row[38])) && Number(row[38]) > 0
          ? Number(row[38])
          : undefined,
      assignedRoutes: row[39]
        ? String(row[39])
            .split(/\s*\|\s*|\n+/)
            .map((s) => s.trim())
            .filter(Boolean)
        : [],
      assignedPostalCodes: row[40]
        ? Array.from(
            new Set(
              (String(row[40]).replace(/^'+/, '').match(/\b[1-9]\d{4}\b/g) || [])
            )
          )
        : [],
      routeRole: (() => {
        const rawRole = String(row[41] ?? '').trim().toLowerCase();
        if (rawRole === 'backup' || rawRole.includes('เสริม') || rawRole.includes('สำรอง')) {
          return 'backup' as const;
        }
        return 'primary' as const;
      })(),
      syncedToSheets: true,
    });
  });
  return parsed;
};

const serializeFleetVehicleRow = (v: FleetVehicle): any[] => [
  v.id,
  v.plateNumber,
  v.province || '',
  v.ownershipType === 'hired' ? 'รถร่วม' : v.ownershipType === 'cash' ? 'รถเงินสด' : 'รถบริษัท',
  v.vehicleType || '',
  v.brand || '',
  v.model || '',
  v.modelYear || '',
  v.color || '',
  v.fuelType || '',
  v.status === 'maintenance' ? 'อยู่ระหว่างซ่อม' : v.status === 'inactive' ? 'พักใช้งาน' : 'พร้อมใช้งาน',
  v.driverName || '',
  v.driverPhone ? formatPhoneForGoogleSheets(v.driverPhone) : '',
  v.currentMileage ?? '',
  v.taxExpiryDate || '',
  v.taxCost ?? '',
  v.prbCompany || '',
  v.prbPolicyNumber || '',
  v.prbExpiryDate || '',
  v.prbCost ?? '',
  v.insuranceCompany || '',
  v.insuranceType || '',
  v.insurancePolicyNumber || '',
  v.insuranceExpiryDate || '',
  v.insuranceCost ?? '',
  Array.isArray(v.photoUrls) && v.photoUrls.length > 0 ? v.photoUrls.join('\n') : '',
  v.notes || '',
  v.updatedAt || new Date().toISOString(),
  v.depositEnabled ? 'TRUE' : '',
  v.depositEnabled && v.depositCode ? v.depositCode : '',
  v.depositEnabled && v.depositStartDate ? formatSheetsTextCell(v.depositStartDate) : '',
  v.depositEnabled && v.depositMonthlyDeduction !== undefined ? Number(v.depositMonthlyDeduction) : '',
  v.depositEnabled && v.depositTargetAmount !== undefined ? Number(v.depositTargetAmount) : '',
  v.depositEnabled && v.depositStatus ? v.depositStatus : '',
  v.depositEnabled && v.depositNotes ? v.depositNotes : '',
  v.bankName || '',
  v.bankAccountNumber ? formatSheetsTextCell(v.bankAccountNumber) : '',
  v.maxStopsPerDay !== undefined && Number(v.maxStopsPerDay) > 0 ? Number(v.maxStopsPerDay) : '',
  v.maxPacksPerDay !== undefined && Number(v.maxPacksPerDay) > 0 ? Number(v.maxPacksPerDay) : '',
  Array.isArray(v.assignedRoutes) && v.assignedRoutes.length > 0 ? v.assignedRoutes.join(' | ') : '',
  Array.isArray(v.assignedPostalCodes) && v.assignedPostalCodes.length > 0
    ? formatSheetsTextCell(v.assignedPostalCodes.join(', '))
    : '',
  v.routeRole === 'backup' ? 'รถเสริม' : 'รถประจำสาย',
];

export const fetchFleetVehiclesFromSheet = async (
  spreadsheetId: string,
  options?: { forceSheets?: boolean }
): Promise<FleetVehicle[]> => {
  if (!options?.forceSheets && (await isSupabaseLogisticsPrimaryActive())) {
    return fetchFleetVehiclesFromSupabase();
  }
  const res = await gasRequest(spreadsheetId, 'getData', FLEET_VEHICLES_TAB_NAME);
  return parseFleetVehicles(res?.values || []);
};

export const syncFleetVehicleToSheets = async (spreadsheetId: string, vehicle: FleetVehicle) => {
  if (await isSupabaseLogisticsPrimaryActive()) {
    await upsertFleetVehicleToSupabase(vehicle);
    return;
  }
  const rowData = serializeFleetVehicleRow(vehicle);
  if (vehicle.sheetsRowIndex) {
    await gasRequest(spreadsheetId, 'updateRow', FLEET_VEHICLES_TAB_NAME, vehicle.sheetsRowIndex, rowData);
  } else {
    await gasRequest(spreadsheetId, 'appendRow', FLEET_VEHICLES_TAB_NAME, undefined, rowData);
  }
};

export const updateFleetVehicleInSheet = async (spreadsheetId: string, vehicle: FleetVehicle) => {
  if (await isSupabaseLogisticsPrimaryActive()) {
    await upsertFleetVehicleToSupabase(vehicle);
    return;
  }
  const rowData = serializeFleetVehicleRow(vehicle);
  if (vehicle.sheetsRowIndex) {
    await gasRequest(spreadsheetId, 'updateRow', FLEET_VEHICLES_TAB_NAME, vehicle.sheetsRowIndex, rowData);
  } else {
    const all = await fetchFleetVehiclesFromSheet(spreadsheetId, { forceSheets: true });
    const found = all.find((item) => item.id === vehicle.id || item.plateNumber === vehicle.plateNumber);
    if (found && found.sheetsRowIndex) {
      await gasRequest(spreadsheetId, 'updateRow', FLEET_VEHICLES_TAB_NAME, found.sheetsRowIndex, rowData);
    } else {
      await gasRequest(spreadsheetId, 'appendRow', FLEET_VEHICLES_TAB_NAME, undefined, rowData);
    }
  }
};

export const deleteFleetVehicleFromSheet = async (spreadsheetId: string, vehicleId: string) => {
  if (await isSupabaseLogisticsPrimaryActive()) {
    await deleteFleetVehicleFromSupabase(vehicleId);
    return;
  }
  const all = await fetchFleetVehiclesFromSheet(spreadsheetId, { forceSheets: true });
  const found = all.find((item) => item.id === vehicleId);
  if (found && found.sheetsRowIndex) {
    const emptyRow = new Array(42).fill('');
    await gasRequest(spreadsheetId, 'updateRow', FLEET_VEHICLES_TAB_NAME, found.sheetsRowIndex, emptyRow);
  }
};

// =========================================================================
// ONLINE DELIVERY PLAN & POSTAL CODE ROUTE MAPPING (Google Sheets)
// =========================================================================

const formatSheetsTextCell = (val?: string): string => {
  const s = String(val ?? '').trim();
  if (!s) return '';
  return s.startsWith("'") ? s : `'${s}`;
};

const normalizeSheetsPlanDate = (val: unknown): string => {
  const s = String(val ?? '').replace(/^'+/, '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const parsed = new Date(s);
  if (!isNaN(parsed.getTime())) {
    // Convert to Bangkok UTC+7 YYYY-MM-DD so Google Sheets Date cells don't shift by -1 day
    const bkk = new Date(parsed.getTime() + 7 * 60 * 60 * 1000);
    const y = bkk.getUTCFullYear();
    const m = String(bkk.getUTCMonth() + 1).padStart(2, '0');
    const d = String(bkk.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return s;
};

const normalizeSheetsPostalCode = (val: unknown): { postalCode: string; rawPostalCode: string; isMasked: boolean } => {
  const cleaned = String(val ?? '').replace(/^'+/, '').trim();
  const match = cleaned.match(/\b([1-9]\d{4})\b/);
  if (match) {
    return { postalCode: match[1], rawPostalCode: match[1], isMasked: false };
  }
  return { postalCode: 'MASKED', rawPostalCode: cleaned || '****', isMasked: true };
};

const DELIVERY_PLAN_SHEET_HEADERS = [
  'รอบวันส่ง',
  'เลขออเดอร์',
  'แพลตฟอร์ม',
  'ชื่อผู้รับ',
  'เบอร์โทร',
  'ที่อยู่จัดส่ง',
  'เขต/อำเภอ',
  'รหัสไปรษณีย์',
  'ชื่อสินค้า',
  'SKU',
  'จำนวน',
  'หมายเหตุผู้ซื้อ',
  'หมายเหตุผู้ขาย',
  'เวลาสั่งซื้อ',
  'สายรถที่จัด',
  'พนักงานขับรถ',
  'สถานะจัดส่ง',
  'อัปเดตล่าสุด',
  'หมายเลขบิล',
];

const ensuredDeliveryPlanTabs = new Set<string>();

const ensureDeliveryPlanTabReady = async (
  spreadsheetId: string,
  sheetTabName: string
): Promise<void> => {
  if (await isSupabaseOnlineOpsPrimaryActive()) return;
  const cacheKey = `${extractSheetId(spreadsheetId)}::${sheetTabName}`;
  if (ensuredDeliveryPlanTabs.has(cacheKey)) return;
  try {
    const res = await gasRequest(spreadsheetId, 'getData', sheetTabName);
    const values: any[][] = Array.isArray(res?.values) ? res.values : [];
    if (values.length > 0) {
      const headerRow = Array.isArray(values[0]) ? values[0] : [];
      if (headerRow.length < DELIVERY_PLAN_SHEET_HEADERS.length) {
        const nextHeader = [...headerRow];
        while (nextHeader.length < DELIVERY_PLAN_SHEET_HEADERS.length) {
          nextHeader.push(DELIVERY_PLAN_SHEET_HEADERS[nextHeader.length]);
        }
        try {
          await gasRequest(spreadsheetId, 'updateRow', sheetTabName, 1, nextHeader);
        } catch {
          // Non-fatal: row writes still populate column S cleanly
        }
      }
      ensuredDeliveryPlanTabs.add(cacheKey);
      return;
    }
  } catch {
    // Tab does not exist yet -> create it below
  }
  try {
    await gasRequest(spreadsheetId, 'addSheet', sheetTabName);
  } catch {
    // Ignore if already exists
  }
  await gasRequest(spreadsheetId, 'appendRow', sheetTabName, undefined, DELIVERY_PLAN_SHEET_HEADERS);
  ensuredDeliveryPlanTabs.add(cacheKey);
};

export const fetchOnlineDeliveryPlanFromSheet = async (
  spreadsheetId: string,
  sheetTabName: string = ONLINE_DELIVERY_PLAN_TAB_NAME,
  options?: { forceSheets?: boolean } & OnlineOpsFetchOptions
): Promise<OnlineOrderRawRow[]> => {
  if (!options?.forceSheets && (await isSupabaseOnlineOpsPrimaryActive())) {
    return await fetchDeliveryPlanFromSupabase(sheetTabName, options);
  }
  try {
    const res = await gasRequest(spreadsheetId, 'getData', sheetTabName);
    const values: any[][] = res?.values || [];
    if (values.length <= 1) return [];

    ensuredDeliveryPlanTabs.add(`${extractSheetId(spreadsheetId)}::${sheetTabName}`);

    const rows: OnlineOrderRawRow[] = [];
    for (let i = 1; i < values.length; i++) {
      const r = values[i] || [];
      const orderNumber = String(r[1] ?? '').replace(/^'+/, '').trim();
      if (!orderNumber) continue;

      const planDate = normalizeSheetsPlanDate(r[0]);
      const rawPhone = String(r[4] ?? '').replace(/^'+/, '').trim();
      const phone = /^\*+$/.test(rawPhone) ? rawPhone : normalizeThaiPhone(rawPhone);
      const { postalCode, rawPostalCode, isMasked } = normalizeSheetsPostalCode(r[7]);

      rows.push({
        rowIndex: i,
        sheetsRowIndex: i + 1, // 1-based Google Sheets row number
        planDate,
        orderNumber,
        platform: String(r[2] ?? '').trim() || 'ออนไลน์',
        recipientName: String(r[3] ?? '').trim(),
        phone,
        rawPhone,
        address: String(r[5] ?? '').trim(),
        city: String(r[6] ?? '').trim(),
        postalCode,
        rawPostalCode,
        isMasked,
        productName: String(r[8] ?? '').trim(),
        sku: String(r[9] ?? '').replace(/^'+/, '').trim(),
        quantity: Math.max(1, parseInt(String(r[10] ?? '1').replace(/[^0-9]/g, ''), 10) || 1),
        buyerNote: String(r[11] ?? '').trim(),
        sellerNote: String(r[12] ?? '').trim(),
        orderTime: String(r[13] ?? '').replace(/^'+/, '').trim(),
        assignedRoute: String(r[14] ?? '').trim(),
        assignedDriver: String(r[15] ?? '').trim(),
        deliveryStatus: parseOnlineStatusFromThai(String(r[16] ?? '')),
        updatedAt: String(r[17] ?? '').trim(),
        billNumber: String(r[18] ?? '').replace(/^'+/, '').trim(),
        source: 'sheets',
        sourceSheetTab: sheetTabName,
      });
    }
    return rows;
  } catch (err: any) {
    // If tab does not exist yet, return empty array gracefully
    const msg = String(err?.message || '').toLowerCase();
    if (msg.includes('not found') || msg.includes('sheet')) {
      return [];
    }
    throw err;
  }
};

/**
 * Fetches delivery plan rows from BOTH `OnlineDeliveryPlan` and `SalesDeliveryPlan` in parallel
 * so Driver POD, Driver Map, Driver Summary, and Driver Expense views seamlessly cover both plans.
 */
export const fetchAllDeliveryPlansFromSheet = async (
  spreadsheetId: string,
  options?: { forceSheets?: boolean } & OnlineOpsFetchOptions
): Promise<OnlineOrderRawRow[]> => {
  if (!options?.forceSheets && (await isSupabaseOnlineOpsPrimaryActive())) {
    return await fetchAllDeliveryPlansFromSupabase(options);
  }
  const [onlineRows, salesRows] = await Promise.all([
    fetchOnlineDeliveryPlanFromSheet(spreadsheetId, ONLINE_DELIVERY_PLAN_TAB_NAME, options).catch(() => []),
    fetchOnlineDeliveryPlanFromSheet(spreadsheetId, SALES_DELIVERY_PLAN_TAB_NAME, options).catch(() => []),
  ]);
  return [...onlineRows, ...salesRows];
};

/**
 * Lightweight targeted fetch for Sales / Motocycle / Pre-Order orders stored in Total_DB_Online.
 * When Supabase is active, queries only `sales_delivery_plan` + piggyback sales rows in `online_delivery_plan`,
 * avoiding downloading tens of thousands of Shopee/TikTok/Lazada e-commerce rows on OrderList/App load.
 */
export const fetchPiggybackSalesDeliveryPlanFromSheet = async (
  spreadsheetId: string,
  options?: { forceSheets?: boolean; bypassCache?: boolean; includeAllHistory?: boolean; daysBack?: number }
): Promise<OnlineOrderRawRow[]> => {
  if (!options?.forceSheets && (await isSupabaseOnlineOpsPrimaryActive())) {
    return await fetchPiggybackSalesDeliveryPlanFromSupabase({
      bypassCache: options?.bypassCache,
      includeAllHistory: options?.includeAllHistory,
      daysBack: options?.daysBack,
    });
  }
  return await fetchAllDeliveryPlansFromSheet(spreadsheetId, {
    ...options,
    includeAllHistory: true,
  });
};

const isDeliveryPlanSheetTab = (sheetName: string): boolean =>
  sheetName === ONLINE_DELIVERY_PLAN_TAB_NAME || sheetName === SALES_DELIVERY_PLAN_TAB_NAME;

const parseDeliveryPlanValuesRow = (
  r: any[],
  sheetTabName: string,
  rowIndex = 2
): OnlineOrderRawRow | null => {
  const orderNumber = String(r[1] ?? '').replace(/^'+/, '').trim();
  if (!orderNumber) return null;
  const planDate = normalizeSheetsPlanDate(r[0]);
  const rawPhone = String(r[4] ?? '').replace(/^'+/, '').trim();
  const phone = /^\*+$/.test(rawPhone) ? rawPhone : normalizeThaiPhone(rawPhone);
  const { postalCode, rawPostalCode, isMasked } = normalizeSheetsPostalCode(r[7]);
  return {
    rowIndex: Math.max(1, rowIndex - 1),
    sheetsRowIndex: rowIndex,
    planDate,
    orderNumber,
    platform: String(r[2] ?? '').trim() || 'ออนไลน์',
    recipientName: String(r[3] ?? '').trim(),
    phone,
    rawPhone,
    address: String(r[5] ?? '').trim(),
    city: String(r[6] ?? '').trim(),
    postalCode,
    rawPostalCode,
    isMasked,
    productName: String(r[8] ?? '').trim(),
    sku: String(r[9] ?? '').replace(/^'+/, '').trim(),
    quantity: Math.max(1, parseInt(String(r[10] ?? '1').replace(/[^0-9]/g, ''), 10) || 1),
    buyerNote: String(r[11] ?? '').trim(),
    sellerNote: String(r[12] ?? '').trim(),
    orderTime: String(r[13] ?? '').replace(/^'+/, '').trim(),
    assignedRoute: String(r[14] ?? '').trim(),
    assignedDriver: String(r[15] ?? '').trim(),
    deliveryStatus: parseOnlineStatusFromThai(String(r[16] ?? '')),
    updatedAt: String(r[17] ?? '').trim(),
    billNumber: String(r[18] ?? '').replace(/^'+/, '').trim(),
    source: 'sheets',
    sourceSheetTab: sheetTabName,
  };
};

const buildOnlineDeliveryPlanRowValues = (
  planDate: string,
  row: OnlineOrderRawRow,
  assignedRoute: string,
  assignedDriver: string,
  updatedAt: string
): any[] => {
  const safePhone =
    !row.phone || /^\*+$/.test(row.phone)
      ? row.phone || ''
      : formatPhoneForGoogleSheets(row.phone);

  return [
    formatSheetsTextCell(planDate),
    formatSheetsTextCell(row.orderNumber),
    row.platform || 'ออนไลน์',
    row.recipientName || '',
    safePhone,
    row.address || '',
    row.city || '',
    formatSheetsTextCell(row.isMasked ? '****' : row.postalCode),
    row.productName || '',
    formatSheetsTextCell(row.sku),
    Number(row.quantity) || 1,
    row.buyerNote || '',
    row.sellerNote || '',
    formatSheetsTextCell(row.orderTime),
    assignedRoute || '',
    assignedDriver || '',
    getOnlineStatusLabelThai(row.deliveryStatus || 'pending'),
    updatedAt,
    formatSheetsTextCell(row.billNumber || ''),
  ];
};

const appendRowsChunked = async (
  spreadsheetId: string,
  sheetName: string,
  rowsData: any[][],
  chunkSize = 80
) => {
  if (isDeliveryPlanSheetTab(sheetName) && (await isSupabaseOnlineOpsPrimaryActive())) {
    const parsed = rowsData
      .map((r, idx) => parseDeliveryPlanValuesRow(r, sheetName, idx + 2))
      .filter((r): r is OnlineOrderRawRow => Boolean(r));
    if (parsed.length > 0) {
      await insertDeliveryPlanRowsToSupabase(sheetName, parsed);
    }
    return;
  }
  for (let i = 0; i < rowsData.length; i += chunkSize) {
    const chunk = rowsData.slice(i, i + chunkSize);
    try {
      await gasRequest(spreadsheetId, 'appendRows', sheetName, undefined, undefined, {
        rowsData: chunk,
      });
    } catch (err) {
      console.warn(`[${sheetName}] appendRows fallback to appendRow`, err);
      for (const row of chunk) {
        await gasRequest(spreadsheetId, 'appendRow', sheetName, undefined, row);
      }
    }
  }
};

/**
 * Safely applies a batch of row updates and/or row deletions to a Google Sheet.
 *
 * CRITICAL: The deployed Apps Script `updateRows` action deletes `rowIndices` (descending)
 * and appends `rowsData` at `sheet.getLastRow() + 1`.
 * To guarantee ZERO row-index shifting collisions across chunks and between updates & deletes:
 *   1. Combine ALL updates and deletes into one unique map keyed by 1-based `rowIndex` (delete wins if duplicated).
 *   2. Sort ALL mutations strictly DESCENDING by `rowIndex` (bottom of sheet upwards).
 *   3. Process in chunks of `chunkSize`. Because every index in chunk K+1 is strictly < min(chunk K),
 *      no row at index < min(chunk K) ever shifts, and appended rows always land at >= min(chunk K).
 */
const applyRowMutationsDescending = async (
  spreadsheetId: string,
  sheetName: string,
  updates: Map<number, any[]>,
  deleteIndices: Iterable<number> = [],
  chunkSize = 50
): Promise<{ updatedCount: number; deletedCount: number }> => {
  const deleteSet = new Set<number>();
  for (const idx of deleteIndices) {
    if (typeof idx === 'number' && Number.isInteger(idx) && idx >= 2) {
      deleteSet.add(idx);
    }
  }

  if (isDeliveryPlanSheetTab(sheetName) && (await isSupabaseOnlineOpsPrimaryActive())) {
    const sbUpdates = new Map<number, OnlineOrderRawRow>();
    for (const [idx, rowData] of updates.entries()) {
      if (typeof idx === 'number' && Number.isInteger(idx) && idx >= 2 && !deleteSet.has(idx)) {
        const parsed = parseDeliveryPlanValuesRow(rowData, sheetName, idx);
        if (parsed) sbUpdates.set(idx, parsed);
      }
    }
    const updatedCount =
      sbUpdates.size > 0
        ? await updateDeliveryPlanRowsByIdInSupabase(sheetName, sbUpdates)
        : 0;
    const deletedCount =
      deleteSet.size > 0
        ? await deleteDeliveryPlanRowsByIdsFromSupabase(sheetName, Array.from(deleteSet))
        : 0;
    return { updatedCount, deletedCount };
  }

  type RowMutation =
    | { rowIndex: number; kind: 'delete' }
    | { rowIndex: number; kind: 'update'; rowData: any[] };

  const mutationMap = new Map<number, RowMutation>();
  for (const [idx, rowData] of updates.entries()) {
    if (typeof idx === 'number' && Number.isInteger(idx) && idx >= 2 && !deleteSet.has(idx)) {
      mutationMap.set(idx, { rowIndex: idx, kind: 'update', rowData });
    }
  }
  for (const idx of deleteSet) {
    mutationMap.set(idx, { rowIndex: idx, kind: 'delete' });
  }

  const sortedDesc = Array.from(mutationMap.values()).sort((a, b) => b.rowIndex - a.rowIndex);
  if (sortedDesc.length === 0) {
    return { updatedCount: 0, deletedCount: 0 };
  }

  let updatedCount = 0;
  let deletedCount = 0;

  for (let i = 0; i < sortedDesc.length; i += chunkSize) {
    const chunk = sortedDesc.slice(i, i + chunkSize);
    const idxChunk = chunk.map((m) => m.rowIndex);
    const dataChunk = chunk
      .filter((m): m is Extract<RowMutation, { kind: 'update' }> => m.kind === 'update')
      .map((m) => m.rowData);

    try {
      await gasRequest(spreadsheetId, 'updateRows', sheetName, undefined, undefined, {
        rowIndices: idxChunk,
        rowsData: dataChunk,
      });
    } catch (err) {
      console.warn(`[${sheetName}] updateRows fallback to row-by-row`, err);
      for (const m of chunk) {
        if (m.kind === 'update') {
          await gasRequest(spreadsheetId, 'updateRow', sheetName, m.rowIndex, m.rowData);
        } else {
          await gasRequest(spreadsheetId, 'deleteRow', sheetName, m.rowIndex);
        }
      }
    }

    updatedCount += dataChunk.length;
    deletedCount += chunk.length - dataChunk.length;
  }

  return { updatedCount, deletedCount };
};

const updateRowsChunked = async (
  spreadsheetId: string,
  sheetName: string,
  rowIndices: number[],
  rowsData: any[][],
  chunkSize = 50
) => {
  const updates = new Map<number, any[]>();
  const len = Math.min(rowIndices.length, rowsData.length);
  for (let i = 0; i < len; i++) {
    const idx = rowIndices[i];
    if (typeof idx === 'number' && Number.isInteger(idx) && idx >= 2) {
      updates.set(idx, rowsData[i]);
    }
  }
  await applyRowMutationsDescending(spreadsheetId, sheetName, updates, [], chunkSize);
};

const deleteRowsDescending = async (
  spreadsheetId: string,
  sheetName: string,
  rowIndices: number[]
): Promise<number> => {
  const res = await applyRowMutationsDescending(spreadsheetId, sheetName, new Map(), rowIndices);
  return res.deletedCount;
};

const onlinePlanMutationQueues = new Map<string, Promise<any>>();

/**
 * Serializes all read-modify-write operations on `OnlineDeliveryPlan` per spreadsheet ID
 * so back-to-back or concurrent UI actions NEVER interleave and shift row indices under each other.
 */
const enqueueOnlinePlanMutation = <T>(
  spreadsheetId: string,
  task: () => Promise<T>,
  sheetTabName: string = ONLINE_DELIVERY_PLAN_TAB_NAME
): Promise<T> => {
  const queueKey = `${extractSheetId(spreadsheetId) || String(spreadsheetId || 'default')}::${sheetTabName}`;
  const prev = onlinePlanMutationQueues.get(queueKey) || Promise.resolve();
  const next = prev.catch(() => undefined).then(task);
  const tracked = next.finally(() => {
    if (onlinePlanMutationQueues.get(queueKey) === tracked) {
      onlinePlanMutationQueues.delete(queueKey);
    }
  });
  onlinePlanMutationQueues.set(queueKey, tracked);
  return next;
};

export interface SaveOnlinePlanResult {
  addedCount: number;
  updatedUnmaskedCount: number;
  autoCarriedFromPriorCount: number;
  skippedDuplicateCount: number;
  skippedAlreadyCompletedCount: number;
  skippedMaskedCount: number;
  skippedNonWaterCount: number;
}

export const saveOnlineDeliveryPlanBatchToSheet = async (
  spreadsheetId: string,
  planDate: string,
  rows: OnlineOrderRawRow[],
  routeAssignments: Record<string, string>,
  driverAssignments: Record<string, string>,
  options: {
    skipMasked?: boolean;
    skipNonWater?: boolean;
    strictSkipExistingOrderNumbers?: boolean;
    sheetTabName?: string;
  } = {}
): Promise<SaveOnlinePlanResult> => {
  const targetSheetTab = options.sheetTabName || ONLINE_DELIVERY_PLAN_TAB_NAME;
  return enqueueOnlinePlanMutation(spreadsheetId, async () => {
  // Read existing rows to:
  // 1) prevent duplicates on the same delivery date (or across ALL dates when strictSkipExistingOrderNumbers is enabled)
  // 2) auto-carryover prior-day unfinished rows in-place instead of creating cross-date duplicates (2A)
  // 3) skip orders already completed in Sheets so stale BigSeller exports never duplicate delivered jobs
  const existingRows = await fetchOnlineDeliveryPlanFromSheet(spreadsheetId, targetSheetTab);
  const existingKeySet = new Set<string>();
  const existingOrderGroupKeySet = new Set<string>();
  const existingMaskedByOrderSku = new Map<string, OnlineOrderRawRow>();
  const alreadyCompletedCrossKeys = new Set<string>();
  const priorUnfinishedByCrossKey = new Map<string, OnlineOrderRawRow[]>();
  const priorUnassignedByCrossKey = new Map<string, OnlineOrderRawRow[]>();

  for (const ex of existingRows) {
    const normExOrderNum = String(ex.orderNumber || '').trim().toUpperCase();
    const exGroupKey = buildOrderGroupKey(ex.orderNumber, ex.recipientName, ex.postalCode);
    if (exGroupKey) {
      existingOrderGroupKeySet.add(exGroupKey);
    }

    const crossKey = buildCrossDateOrderSkuKey(
      ex.orderNumber,
      ex.sku,
      ex.productName,
      ex.recipientName,
      ex.postalCode
    );
    if (ex.deliveryStatus === 'completed') {
      alreadyCompletedCrossKeys.add(crossKey);
    }

    existingKeySet.add(
      buildOnlineRowDedupKey(
        ex.planDate || '',
        ex.orderNumber,
        ex.sku,
        ex.productName,
        ex.recipientName,
        ex.postalCode
      )
    );

    if (ex.planDate === planDate && ex.isMasked && ex.sheetsRowIndex) {
      const mKey = `${normExOrderNum}|${String(ex.sku).trim().toUpperCase()}`;
      existingMaskedByOrderSku.set(mKey, ex);
    }

    if (
      ex.planDate &&
      isPriorDateWithinWindow(ex.planDate, planDate, 7) &&
      typeof ex.sheetsRowIndex === 'number' &&
      ex.sheetsRowIndex >= 2
    ) {
      if (isUnfinishedOnlineStatus(ex.deliveryStatus)) {
        const list = priorUnfinishedByCrossKey.get(crossKey) || [];
        list.push(ex);
        priorUnfinishedByCrossKey.set(crossKey, list);
      } else if (ex.deliveryStatus === 'unassigned') {
        const list = priorUnassignedByCrossKey.get(crossKey) || [];
        list.push(ex);
        priorUnassignedByCrossKey.set(crossKey, list);
      }
    }
  }

  // Sort prior groups so the most recent date's row is kept & moved in-place
  for (const list of priorUnfinishedByCrossKey.values()) {
    if (list.length > 1) {
      list.sort((a, b) => (b.planDate || '').localeCompare(a.planDate || ''));
    }
  }
  for (const list of priorUnassignedByCrossKey.values()) {
    if (list.length > 1) {
      list.sort((a, b) => (b.planDate || '').localeCompare(a.planDate || ''));
    }
  }

  const nowStr = new Date().toLocaleString('th-TH');
  const toAppend: any[][] = [];
  const toUpdateByRowIndex = new Map<number, any[]>();
  const toDeleteIndices: number[] = [];
  let updatedUnmaskedCount = 0;
  let autoCarriedFromPriorCount = 0;
  let skippedDuplicateCount = 0;
  let skippedAlreadyCompletedCount = 0;
  let skippedMaskedCount = 0;
  let skippedNonWaterCount = 0;

  for (const row of rows) {
    if (options.skipNonWater && row.isNonWater) {
      skippedNonWaterCount++;
      continue;
    }
    if (options.skipMasked && row.isMasked && !isPiggybackSalesRow(row)) {
      skippedMaskedCount++;
      continue;
    }

    const normOrderNum = String(row.orderNumber || '').trim().toUpperCase();
    const crossKey = buildCrossDateOrderSkuKey(
      row.orderNumber,
      row.sku,
      row.productName,
      row.recipientName,
      row.postalCode
    );
    const dedupKey = buildOnlineRowDedupKey(
      planDate,
      row.orderNumber,
      row.sku,
      row.productName,
      row.recipientName,
      row.postalCode
    );

    if (alreadyCompletedCrossKeys.has(crossKey)) {
      skippedAlreadyCompletedCount++;
      continue;
    }

    const isUnassigned = row.deliveryStatus === 'unassigned';
    const assignedRoute = isUnassigned
      ? ''
      : row.assignedRoute ||
        routeAssignments[row.postalCode] ||
        (row.isMasked ? 'รอตรวจสอบรหัสไปรษณีย์' : `สายรหัส ${row.postalCode}`);
    const assignedDriver = isUnassigned
      ? ''
      : row.assignedDriver || driverAssignments[row.postalCode] || '';

    // 1. If this order was previously stored as MASKED (****) on the same planDate and is now unmasked, update it in-place
    if (!row.isMasked) {
      const mKey = `${normOrderNum}|${String(row.sku).trim().toUpperCase()}`;
      const existingMasked = existingMaskedByOrderSku.get(mKey);
      if (existingMasked && existingMasked.sheetsRowIndex) {
        const keepActiveStatus =
          existingMasked.deliveryStatus &&
          existingMasked.deliveryStatus !== 'unassigned' &&
          isUnassigned;
        const upgradedRow: OnlineOrderRawRow = {
          ...row,
          deliveryStatus: keepActiveStatus
            ? existingMasked.deliveryStatus
            : row.deliveryStatus || existingMasked.deliveryStatus || 'pending',
          sellerNote: existingMasked.sellerNote || row.sellerNote,
        };
        const upgradedRoute = keepActiveStatus
          ? existingMasked.assignedRoute ||
            routeAssignments[row.postalCode] ||
            `สายรหัส ${row.postalCode}`
          : assignedRoute;
        const upgradedDriver = keepActiveStatus
          ? existingMasked.assignedDriver || driverAssignments[row.postalCode] || ''
          : assignedDriver;
        toUpdateByRowIndex.set(
          existingMasked.sheetsRowIndex,
          buildOnlineDeliveryPlanRowValues(
            planDate,
            upgradedRow,
            upgradedRoute,
            upgradedDriver,
            nowStr
          )
        );
        updatedUnmaskedCount++;
        existingMaskedByOrderSku.delete(mKey);
        existingKeySet.add(dedupKey);
        continue;
      }
    }

    // 1B. Strict cross-date duplicate order guard (uses collision-safe orderGroupKey so E+17 scientific IDs of distinct customers never collide)
    const incomingOrderGroupKey = buildOrderGroupKey(
      row.orderNumber,
      row.recipientName,
      row.postalCode
    );
    if (
      options.strictSkipExistingOrderNumbers &&
      incomingOrderGroupKey &&
      existingOrderGroupKeySet.has(incomingOrderGroupKey)
    ) {
      skippedDuplicateCount++;
      continue;
    }

    // 2. Skip exact same-date duplicates
    if (existingKeySet.has(dedupKey)) {
      skippedDuplicateCount++;
      continue;
    }

    // 3. 2A: If this order was left unfinished on a prior day (within 7 days), move that row in-place
    //    as an automatic carryover instead of creating a duplicate row across dates!
    const priorMatches = priorUnfinishedByCrossKey.get(crossKey);
    if (priorMatches && priorMatches.length > 0) {
      const primaryPrior = priorMatches[0];
      priorUnfinishedByCrossKey.delete(crossKey);

      if (typeof primaryPrior.sheetsRowIndex === 'number' && primaryPrior.sheetsRowIndex >= 2) {
        const stampedSellerNote = stampCarryoverSellerNote(
          primaryPrior.sellerNote || row.sellerNote,
          {
            fromDateIso: primaryPrior.planDate,
            fromRoute: primaryPrior.assignedRoute,
            fromDriver: primaryPrior.assignedDriver,
            deliveryStatus: primaryPrior.deliveryStatus,
          }
        );

        const carryoverRoute =
          assignedRoute ||
          primaryPrior.assignedRoute ||
          routeAssignments[row.postalCode] ||
          (row.isMasked ? 'รอตรวจสอบรหัสไปรษณีย์' : `สายรหัส ${row.postalCode}`);
        const carryoverDriver =
          assignedDriver || primaryPrior.assignedDriver || driverAssignments[row.postalCode] || '';

        const mergedRow: OnlineOrderRawRow = {
          ...primaryPrior,
          ...row,
          planDate,
          assignedRoute: isUnassigned ? '' : carryoverRoute,
          assignedDriver: isUnassigned ? '' : carryoverDriver,
          deliveryStatus: isUnassigned
            ? 'unassigned'
            : row.deliveryStatus === 'delivering'
            ? 'delivering'
            : 'carryover',
          sellerNote: stampedSellerNote,
          buyerNote: row.buyerNote || primaryPrior.buyerNote,
          phone: row.phone && !/^\*+$/.test(row.phone) ? row.phone : primaryPrior.phone,
          address: row.address && !/^\*+$/.test(row.address) ? row.address : primaryPrior.address,
        };

        toUpdateByRowIndex.set(
          primaryPrior.sheetsRowIndex,
          buildOnlineDeliveryPlanRowValues(
            planDate,
            mergedRow,
            mergedRow.assignedRoute || '',
            mergedRow.assignedDriver || '',
            nowStr
          )
        );
        autoCarriedFromPriorCount++;
        existingKeySet.add(dedupKey);

        // Clean up any extra duplicate prior unfinished rows for the same order+SKU
        for (const extraPrior of priorMatches.slice(1)) {
          if (
            typeof extraPrior.sheetsRowIndex === 'number' &&
            extraPrior.sheetsRowIndex >= 2 &&
            extraPrior.sheetsRowIndex !== primaryPrior.sheetsRowIndex
          ) {
            toDeleteIndices.push(extraPrior.sheetsRowIndex);
          }
        }
        continue;
      }
    }

    // 3B. If this order was already staged as 'unassigned' on a prior day (within 7 days),
    //     move it in-place to today's planDate cleanly instead of creating a duplicate row.
    const priorUnassignedMatches = priorUnassignedByCrossKey.get(crossKey);
    if (priorUnassignedMatches && priorUnassignedMatches.length > 0) {
      const primaryPrior = priorUnassignedMatches[0];
      priorUnassignedByCrossKey.delete(crossKey);

      if (typeof primaryPrior.sheetsRowIndex === 'number' && primaryPrior.sheetsRowIndex >= 2) {
        const mergedRow: OnlineOrderRawRow = {
          ...primaryPrior,
          ...row,
          planDate,
          assignedRoute,
          assignedDriver,
          deliveryStatus: row.deliveryStatus || 'unassigned',
          sellerNote: row.sellerNote || primaryPrior.sellerNote,
          buyerNote: row.buyerNote || primaryPrior.buyerNote,
          phone: row.phone && !/^\*+$/.test(row.phone) ? row.phone : primaryPrior.phone,
          address: row.address && !/^\*+$/.test(row.address) ? row.address : primaryPrior.address,
          billNumber: row.billNumber || primaryPrior.billNumber || '',
        };
        toUpdateByRowIndex.set(
          primaryPrior.sheetsRowIndex,
          buildOnlineDeliveryPlanRowValues(planDate, mergedRow, assignedRoute, assignedDriver, nowStr)
        );
        autoCarriedFromPriorCount++;
        existingKeySet.add(dedupKey);

        for (const extraPrior of priorUnassignedMatches.slice(1)) {
          if (
            typeof extraPrior.sheetsRowIndex === 'number' &&
            extraPrior.sheetsRowIndex >= 2 &&
            extraPrior.sheetsRowIndex !== primaryPrior.sheetsRowIndex
          ) {
            toDeleteIndices.push(extraPrior.sheetsRowIndex);
          }
        }
        continue;
      }
    }

    existingKeySet.add(dedupKey);
    toAppend.push(
      buildOnlineDeliveryPlanRowValues(planDate, row, assignedRoute, assignedDriver, nowStr)
    );
  }

  if (toUpdateByRowIndex.size > 0 || toDeleteIndices.length > 0) {
    await applyRowMutationsDescending(
      spreadsheetId,
      targetSheetTab,
      toUpdateByRowIndex,
      toDeleteIndices
    );
  }
  if (toAppend.length > 0) {
    await ensureDeliveryPlanTabReady(spreadsheetId, targetSheetTab);
    await appendRowsChunked(spreadsheetId, targetSheetTab, toAppend);
  }

  return {
    addedCount: toAppend.length,
    updatedUnmaskedCount,
    autoCarriedFromPriorCount,
    skippedDuplicateCount,
    skippedAlreadyCompletedCount,
    skippedMaskedCount,
    skippedNonWaterCount,
  };
  }, targetSheetTab);
};

const updateDeliveryPlanRowsInSingleTab = async (
  spreadsheetId: string,
  updatedRows: OnlineOrderRawRow[],
  targetSheetTab: string
): Promise<number> =>
  enqueueOnlinePlanMutation(spreadsheetId, async () => {
    const validInputRows = (updatedRows || []).filter(
      (r) => r && (String(r.orderNumber || '').trim() || (typeof r.sheetsRowIndex === 'number' && r.sheetsRowIndex >= 2))
    );
    if (validInputRows.length === 0) return 0;

    const liveRows = await fetchOnlineDeliveryPlanFromSheet(spreadsheetId, targetSheetTab);
    const liveByRowIndex = new Map<number, OnlineOrderRawRow>();
    const liveByCrossKey = new Map<string, OnlineOrderRawRow[]>();
    const liveByOrderGroupKey = new Map<string, OnlineOrderRawRow[]>();

    for (const lr of liveRows) {
      if (typeof lr.sheetsRowIndex !== 'number' || lr.sheetsRowIndex < 2) continue;
      liveByRowIndex.set(lr.sheetsRowIndex, lr);

      const ck = buildCrossDateOrderSkuKey(
        lr.orderNumber,
        lr.sku,
        lr.productName,
        lr.recipientName,
        lr.postalCode
      );
      const ckList = liveByCrossKey.get(ck) || [];
      ckList.push(lr);
      liveByCrossKey.set(ck, ckList);

      const gk = buildOrderGroupKey(lr.orderNumber, lr.recipientName, lr.postalCode);
      if (gk) {
        const gkList = liveByOrderGroupKey.get(gk) || [];
        gkList.push(lr);
        liveByOrderGroupKey.set(gk, gkList);
      }
    }

    const nowStr = new Date().toLocaleString('th-TH');
    const claimedLiveIndices = new Set<number>();
    const updatesByRowIndex = new Map<number, any[]>();

    for (const row of validInputRows) {
      const targetOrderNorm = String(row.orderNumber || '').trim().toUpperCase();
      const targetCrossKey = buildCrossDateOrderSkuKey(
        row.orderNumber,
        row.sku,
        row.productName,
        row.recipientName,
        row.postalCode
      );
      const targetGroupKey = buildOrderGroupKey(row.orderNumber, row.recipientName, row.postalCode);
      const hintedIdx =
        typeof row.sheetsRowIndex === 'number' && row.sheetsRowIndex >= 2 ? row.sheetsRowIndex : null;

      let resolvedIdx: number | null = null;

      // 1. Prefer hintedIdx ONLY if live row at hintedIdx STILL matches the same order+SKU (and isn't claimed)
      if (hintedIdx !== null && !claimedLiveIndices.has(hintedIdx)) {
        const liveAtHint = liveByRowIndex.get(hintedIdx);
        if (liveAtHint) {
          const liveCrossKey = buildCrossDateOrderSkuKey(
            liveAtHint.orderNumber,
            liveAtHint.sku,
            liveAtHint.productName,
            liveAtHint.recipientName,
            liveAtHint.postalCode
          );
          const liveOrderNorm = String(liveAtHint.orderNumber || '').trim().toUpperCase();
          if (liveCrossKey === targetCrossKey && liveOrderNorm === targetOrderNorm) {
            resolvedIdx = hintedIdx;
          }
        }
      }

      // 2. If row shifted since last fetch, re-resolve by exact crossKey (Order + SKU)
      if (resolvedIdx === null) {
        const candidates = (liveByCrossKey.get(targetCrossKey) || []).filter(
          (c) =>
            typeof c.sheetsRowIndex === 'number' &&
            c.sheetsRowIndex >= 2 &&
            !claimedLiveIndices.has(c.sheetsRowIndex) &&
            String(c.orderNumber || '').trim().toUpperCase() === targetOrderNorm
        );
        if (candidates.length > 0) {
          // Prefer same planDate first; otherwise pick closest to hintedIdx or latest planDate
          const sameDateMatch = row.planDate
            ? candidates.find((c) => c.planDate === row.planDate)
            : undefined;
          const picked =
            sameDateMatch ||
            (hintedIdx !== null
              ? [...candidates].sort(
                  (a, b) =>
                    Math.abs((a.sheetsRowIndex || 0) - hintedIdx) -
                    Math.abs((b.sheetsRowIndex || 0) - hintedIdx)
                )[0]
              : candidates[candidates.length - 1]);
          if (picked && typeof picked.sheetsRowIndex === 'number') {
            resolvedIdx = picked.sheetsRowIndex;
          }
        }
      }

      // 3. Fallback for rows whose SKU/productName changed slightly (e.g. unmasking): match unclaimed live row in same orderGroupKey with same SKU
      if (resolvedIdx === null && targetGroupKey) {
        const cleanSku = String(row.sku || '').trim().toUpperCase();
        const groupCandidates = (liveByOrderGroupKey.get(targetGroupKey) || []).filter(
          (c) =>
            typeof c.sheetsRowIndex === 'number' &&
            c.sheetsRowIndex >= 2 &&
            !claimedLiveIndices.has(c.sheetsRowIndex) &&
            (!cleanSku || String(c.sku || '').trim().toUpperCase() === cleanSku)
        );
        if (groupCandidates.length > 0) {
          const picked =
            (row.planDate ? groupCandidates.find((c) => c.planDate === row.planDate) : undefined) ||
            groupCandidates[0];
          if (picked && typeof picked.sheetsRowIndex === 'number') {
            resolvedIdx = picked.sheetsRowIndex;
          }
        }
      }

      if (resolvedIdx === null) {
        console.warn(
          `[${targetSheetTab}] Skipped stale row update for ${row.orderNumber} (hinted row ${hintedIdx}) to prevent deleting an unrelated order.`
        );
        continue;
      }

      claimedLiveIndices.add(resolvedIdx);
      const liveAtResolved = liveByRowIndex.get(resolvedIdx);
      const rowWithPreservedBill: OnlineOrderRawRow =
        row.billNumber === undefined && liveAtResolved?.billNumber
          ? { ...row, billNumber: liveAtResolved.billNumber }
          : row;
      updatesByRowIndex.set(
        resolvedIdx,
        buildOnlineDeliveryPlanRowValues(
          row.planDate || '',
          rowWithPreservedBill,
          row.assignedRoute || '',
          row.assignedDriver || '',
          nowStr
        )
      );
    }

    if (updatesByRowIndex.size === 0) return 0;

    const { updatedCount } = await applyRowMutationsDescending(
      spreadsheetId,
      targetSheetTab,
      updatesByRowIndex,
      []
    );
    return updatedCount;
  }, targetSheetTab);

/**
 * Safely updates delivery plan rows in Google Sheets, automatically routing each row
 * to its originating sheet tab (`OnlineDeliveryPlan` or `SalesDeliveryPlan`) when `sheetTabName` is omitted.
 */
export const updateOnlinePlanRowsInSheet = async (
  spreadsheetId: string,
  updatedRows: OnlineOrderRawRow[],
  sheetTabName?: string
): Promise<number> => {
  if (!updatedRows || updatedRows.length === 0) return 0;
  if (sheetTabName) {
    return updateDeliveryPlanRowsInSingleTab(spreadsheetId, updatedRows, sheetTabName);
  }
  const byTab = new Map<string, OnlineOrderRawRow[]>();
  for (const row of updatedRows) {
    const tab = row.sourceSheetTab || ONLINE_DELIVERY_PLAN_TAB_NAME;
    const list = byTab.get(tab) || [];
    list.push(row);
    byTab.set(tab, list);
  }
  let totalUpdated = 0;
  for (const [tab, rowsForTab] of byTab.entries()) {
    totalUpdated += await updateDeliveryPlanRowsInSingleTab(spreadsheetId, rowsForTab, tab);
  }
  return totalUpdated;
};

/**
 * Saves or updates a Sales order (Motocycle or Preorder, paid items + freebies) into the right delivery plan tab:
 * - >= 400 paid main-product packs -> `SalesDeliveryPlan` directly in status `unassigned` ("รอจัดแผน")
 * - < 400 paid main-product packs  -> `OnlineDeliveryPlan` in status `mc_inbox` ("งานพ่วง")
 * Respects existing truck dispatch assignments and manual cross-tab transfers.
 */
export const upsertSalesMotocycleOrderToOnlinePlanSheet = async (
  onlineOpsSpreadsheetId: string,
  order: Order,
  products: Product[] = [],
  options?: {
    postalCodeOverride?: string;
    cityOverride?: string;
    platformOverride?: string;
    forceTargetSheetTab?: string;
  }
): Promise<{
  syncedRows: number;
  planDate: string;
  pinSynced: boolean;
  targetSheetTab: string;
  paidMainPacks: number;
}> => {
  const targetId = extractSheetId(onlineOpsSpreadsheetId);
  const useSupabase = await isSupabaseOnlineOpsPrimaryActive();
  if ((!targetId && !useSupabase) || !order?.orderNumber) {
    return {
      syncedRows: 0,
      planDate: '',
      pinSynced: false,
      targetSheetTab: ONLINE_DELIVERY_PLAN_TAB_NAME,
      paidMainPacks: 0,
    };
  }

  const { planDate, rows, postalCode, addressQuery, stopPins } =
    buildOnlineDeliveryPlanRowsFromSalesOrder(order, products, options);
  const paidMainPacks = calculateRowsPaidMainPacks(rows);
  if (rows.length === 0) {
    return {
      syncedRows: 0,
      planDate,
      pinSynced: false,
      targetSheetTab:
        paidMainPacks >= SALES_DELIVERY_MIN_PAID_PACKS
          ? SALES_DELIVERY_PLAN_TAB_NAME
          : ONLINE_DELIVERY_PLAN_TAB_NAME,
      paidMainPacks,
    };
  }

  const [existingOnlineRows, existingSalesRows, postalRoutes] = await Promise.all([
    fetchOnlineDeliveryPlanFromSheet(targetId, ONLINE_DELIVERY_PLAN_TAB_NAME).catch(() => []),
    fetchOnlineDeliveryPlanFromSheet(targetId, SALES_DELIVERY_PLAN_TAB_NAME).catch(() => []),
    fetchOnlinePostalRoutesFromSheet(targetId).catch(() => []),
  ]);

  const targetOrderKey = order.orderNumber.trim().toUpperCase();
  const matchingOnline = existingOnlineRows.filter(
    (r) =>
      isOrderRowBelongingToSalesOrder(r.orderNumber, targetOrderKey) &&
      typeof r.sheetsRowIndex === 'number' &&
      r.sheetsRowIndex >= 2
  );
  const matchingSales = existingSalesRows.filter(
    (r) =>
      isOrderRowBelongingToSalesOrder(r.orderNumber, targetOrderKey) &&
      typeof r.sheetsRowIndex === 'number' &&
      r.sheetsRowIndex >= 2
  );

  const meetsSalesThreshold = paidMainPacks >= SALES_DELIVERY_MIN_PAID_PACKS;
  const isLockedInOnline =
    matchingOnline.length > 0 &&
    (matchingOnline.some(
      (r) =>
        hasManualPiggybackTag(r.sellerNote) ||
        Boolean(r.assignedDriver) ||
        r.deliveryStatus === 'delivering' ||
        r.deliveryStatus === 'completed' ||
        r.deliveryStatus === 'cancelled' ||
        r.deliveryStatus === 'unassigned'
    ));
  const isLockedInSales =
    matchingSales.length > 0 &&
    matchingSales.some(
      (r) =>
        Boolean(r.assignedDriver) ||
        r.deliveryStatus === 'delivering' ||
        r.deliveryStatus === 'completed' ||
        r.deliveryStatus === 'cancelled'
    );

  let targetSheetTab: string;
  if (options?.forceTargetSheetTab) {
    targetSheetTab = options.forceTargetSheetTab;
  } else if (isLockedInSales) {
    targetSheetTab = SALES_DELIVERY_PLAN_TAB_NAME;
  } else if (isLockedInOnline) {
    targetSheetTab = ONLINE_DELIVERY_PLAN_TAB_NAME;
  } else {
    targetSheetTab = meetsSalesThreshold
      ? SALES_DELIVERY_PLAN_TAB_NAME
      : ONLINE_DELIVERY_PLAN_TAB_NAME;
  }

  const writeResult = await enqueueOnlinePlanMutation(
    targetId,
    async () => {
      const freshTargetRows = await fetchOnlineDeliveryPlanFromSheet(targetId, targetSheetTab).catch(
        () => []
      );
      const matchingExisting = freshTargetRows.filter(
        (r) =>
          isOrderRowBelongingToSalesOrder(r.orderNumber, targetOrderKey) &&
          typeof r.sheetsRowIndex === 'number' &&
          r.sheetsRowIndex >= 2
      );

      const existingByOrderKey = new Map<string, OnlineOrderRawRow[]>();
      for (const r of matchingExisting) {
        const key = String(r.orderNumber || '').trim().toUpperCase();
        if (!key) continue;
        const arr = existingByOrderKey.get(key) || [];
        arr.push(r);
        existingByOrderKey.set(key, arr);
      }

      const isMultiDropOrder =
        order.deliveryMode === 'multi_drop' &&
        Array.isArray(order.deliveryStops) &&
        order.deliveryStops.length >= 2;
      const isSalesPlanTarget = targetSheetTab === SALES_DELIVERY_PLAN_TAB_NAME;
      const hasExplicitDispatchAssignment = Boolean(
        String(order.deliveryVehicle || '').trim() || String(order.deliveryDriverName || '').trim()
      );
      const existingWasPulled = matchingExisting.some((r) => hasMcPulledTag(r.sellerNote));
      const existingWasManualPiggyback = matchingExisting.some((r) =>
        hasManualPiggybackTag(r.sellerNote)
      );

      const nowStr = new Date().toLocaleString('th-TH');
      const existingBillNumber =
        matchingExisting.find((r) => String(r.billNumber || '').trim())?.billNumber?.trim() || '';
      const resolvedBillNumber =
        order.billNumber !== undefined ? String(order.billNumber).trim() : existingBillNumber;

      const nextRowValues = rows.map((row) => {
        const rowOrderKey = String(row.orderNumber || '').trim().toUpperCase();
        const stopExisting = existingByOrderKey.get(rowOrderKey) || (!isMultiDropOrder ? matchingExisting : []);
        const stopIsNew = stopExisting.length === 0;
        const stopExistingInMcInbox =
          !isSalesPlanTarget && stopExisting.length > 0 && isPendingMcInboxRow(stopExisting[0]);
        const stopWasPulled =
          stopExisting.some((r) => hasMcPulledTag(r.sellerNote)) || existingWasPulled;
        const stopWasManualPiggyback =
          stopExisting.some((r) => hasManualPiggybackTag(r.sellerNote)) || existingWasManualPiggyback;

        const stopHoldInMcInbox =
          !isSalesPlanTarget &&
          ((stopIsNew &&
            !hasExplicitDispatchAssignment &&
            (order.status === 'pending' || order.status === 'confirmed' || !order.status)) ||
            (!stopIsNew && stopExistingInMcInbox));

        const stopStageUnassignedInSales =
          isSalesPlanTarget &&
          stopIsNew &&
          !hasExplicitDispatchAssignment &&
          (order.status === 'pending' || order.status === 'confirmed' || !order.status);

        const rowPostalCode = String(row.postalCode || postalCode || '').trim();
        const matchedPostalRule =
          !stopHoldInMcInbox &&
          !stopStageUnassignedInSales &&
          rowPostalCode &&
          rowPostalCode.length === 5
            ? postalRoutes.find((m) => String(m.postalCode || '').trim() === rowPostalCode)
            : undefined;

        const preservedRoute =
          stopHoldInMcInbox || stopStageUnassignedInSales
            ? ''
            : stopExisting.find((r) => r.assignedRoute)?.assignedRoute ||
              order.deliveryVehicle ||
              matchedPostalRule?.routeName ||
              '';
        const preservedDriver =
          stopHoldInMcInbox || stopStageUnassignedInSales
            ? ''
            : stopExisting.find((r) => r.assignedDriver)?.assignedDriver ||
              order.deliveryDriverName ||
              matchedPostalRule?.driverName ||
              '';

        const preservedStatus: OnlineDeliveryStatus = stopHoldInMcInbox
          ? 'mc_inbox'
          : stopStageUnassignedInSales
            ? 'unassigned'
            : stopExisting.length > 0
              ? stopExisting[0].deliveryStatus || mapSalesStatusToOnlineStatus(order.status)
              : mapSalesStatusToOnlineStatus(order.status);

        let nextSellerNote = row.sellerNote;
        if (stopWasManualPiggyback && !isSalesPlanTarget) {
          nextSellerNote = stampManualPiggybackTag(nextSellerNote);
          if (!stopHoldInMcInbox && stopWasPulled) {
            nextSellerNote = stampMcPulledTag(nextSellerNote);
          }
        } else if (!stopHoldInMcInbox && (stopWasPulled || isSalesPlanTarget)) {
          nextSellerNote = stampMcPulledTag(nextSellerNote);
        }
        if (isSalesPlanTarget && isMultiDropOrder) {
          nextSellerNote = stampManualSalesPlanTag(nextSellerNote);
        }

        const rowPlanDate = String(row.planDate || planDate || '').trim() || planDate;
        return buildOnlineDeliveryPlanRowValues(
          rowPlanDate,
          {
            ...row,
            deliveryStatus: preservedStatus,
            sellerNote: nextSellerNote,
            billNumber: resolvedBillNumber,
          },
          preservedRoute,
          preservedDriver,
          nowStr
        );
      });

      if (matchingExisting.length > 0) {
        const updatesByRowIndex = new Map<number, any[]>();
        const appendData: any[][] = [];
        const deleteIndices: number[] = [];

        const maxLen = Math.max(matchingExisting.length, nextRowValues.length);
        for (let i = 0; i < maxLen; i++) {
          if (i < matchingExisting.length && i < nextRowValues.length) {
            updatesByRowIndex.set(matchingExisting[i].sheetsRowIndex as number, nextRowValues[i]);
          } else if (i < nextRowValues.length) {
            appendData.push(nextRowValues[i]);
          } else if (i < matchingExisting.length) {
            deleteIndices.push(matchingExisting[i].sheetsRowIndex as number);
          }
        }

        if (updatesByRowIndex.size > 0 || deleteIndices.length > 0) {
          await applyRowMutationsDescending(
            targetId,
            targetSheetTab,
            updatesByRowIndex,
            deleteIndices
          );
        }
        if (appendData.length > 0) {
          await ensureDeliveryPlanTabReady(targetId, targetSheetTab);
          await appendRowsChunked(targetId, targetSheetTab, appendData);
        }
      } else {
        await ensureDeliveryPlanTabReady(targetId, targetSheetTab);
        await appendRowsChunked(targetId, targetSheetTab, nextRowValues);
      }

      return true;
    },
    targetSheetTab
  );

  // If the order crossed the 400-pack threshold on edit and moved sheets, clean up stale rows in the opposite sheet
  if (writeResult) {
    const oppositeTab =
      targetSheetTab === SALES_DELIVERY_PLAN_TAB_NAME
        ? ONLINE_DELIVERY_PLAN_TAB_NAME
        : SALES_DELIVERY_PLAN_TAB_NAME;
    const staleInOpposite =
      oppositeTab === ONLINE_DELIVERY_PLAN_TAB_NAME ? matchingOnline : matchingSales;
    if (staleInOpposite.length > 0) {
      await enqueueOnlinePlanMutation(
        targetId,
        async () => {
          const liveOpp = await fetchOnlineDeliveryPlanFromSheet(targetId, oppositeTab).catch(
            () => []
          );
          const delIdx = liveOpp
            .filter(
              (r) =>
                isOrderRowBelongingToSalesOrder(r.orderNumber, targetOrderKey) &&
                typeof r.sheetsRowIndex === 'number' &&
                r.sheetsRowIndex >= 2
            )
            .map((r) => r.sheetsRowIndex as number);
          if (delIdx.length > 0) {
            await deleteRowsDescending(targetId, oppositeTab, delIdx);
          }
        },
        oppositeTab
      );
    }
  }

  // Upsert GPS pins into OnlineAddressPins (supports both multi-drop stops and single-drop orders)
  let pinSynced = false;
  const pinsToUpsertMap = new Map<
    string,
    {
      addressKey: string;
      lat: number;
      lng: number;
      formattedAddress: string;
      approximate: boolean;
      manualPin: boolean;
    }
  >();

  if (Array.isArray(stopPins) && stopPins.length > 0) {
    for (const sp of stopPins) {
      if (
        sp.addressQuery &&
        typeof sp.lat === 'number' &&
        typeof sp.lng === 'number' &&
        Number.isFinite(sp.lat) &&
        Number.isFinite(sp.lng) &&
        (Math.abs(sp.lat) > 0.001 || Math.abs(sp.lng) > 0.001)
      ) {
        const normalizedKey = sp.addressQuery.trim().toLowerCase().replace(/\s+/g, ' ');
        if (normalizedKey) {
          pinsToUpsertMap.set(normalizedKey, {
            addressKey: normalizedKey,
            lat: sp.lat,
            lng: sp.lng,
            formattedAddress: sp.formattedAddress || sp.addressQuery,
            approximate: false,
            manualPin: true,
          });
        }
      }
    }
  }

  const lat = order.location?.latitude;
  const lng = order.location?.longitude;
  if (
    addressQuery &&
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    (Math.abs(lat) > 0.001 || Math.abs(lng) > 0.001)
  ) {
    const normalizedKey = addressQuery.trim().toLowerCase().replace(/\s+/g, ' ');
    if (normalizedKey && !pinsToUpsertMap.has(normalizedKey)) {
      pinsToUpsertMap.set(normalizedKey, {
        addressKey: normalizedKey,
        lat,
        lng,
        formattedAddress: order.location?.address || addressQuery,
        approximate: false,
        manualPin: true,
      });
    }
  }

  if (pinsToUpsertMap.size > 0) {
    try {
      await upsertOnlineAddressPinsToSheet(targetId, Array.from(pinsToUpsertMap.values()));
      pinSynced = true;
    } catch (pinErr) {
      console.warn('Upsert Sales order GPS pin to OnlineAddressPins failed:', pinErr);
    }
  }

  return { syncedRows: rows.length, planDate, pinSynced, targetSheetTab, paidMainPacks };
};

/**
 * Atomically transfers an order between `SalesDeliveryPlan` ("แผนจัดส่งงานเซลล์")
 * and `OnlineDeliveryPlan` ("งานพ่วง"):
 * 1) Writes/updates rows in the destination tab first (safe against network interruption).
 * 2) Removes matching rows from the source tab after destination write succeeds.
 */
export const transferOrderBetweenDeliveryPlanSheets = async (
  spreadsheetId: string,
  orderNumber: string,
  rowsToTransfer: OnlineOrderRawRow[],
  direction: 'to_sales_plan' | 'to_online_piggyback',
  options?: { targetPlanDate?: string }
): Promise<{ transferredRows: number; deletedSourceRows: number; destinationTab: string }> => {
  const targetId = extractSheetId(spreadsheetId);
  const cleanOrderKey = String(orderNumber || '').trim().toUpperCase();
  const useSupabase = await isSupabaseOnlineOpsPrimaryActive();
  if ((!targetId && !useSupabase) || !cleanOrderKey || !rowsToTransfer || rowsToTransfer.length === 0) {
    return {
      transferredRows: 0,
      deletedSourceRows: 0,
      destinationTab:
        direction === 'to_sales_plan'
          ? SALES_DELIVERY_PLAN_TAB_NAME
          : ONLINE_DELIVERY_PLAN_TAB_NAME,
    };
  }

  const destinationTab =
    direction === 'to_sales_plan'
      ? SALES_DELIVERY_PLAN_TAB_NAME
      : ONLINE_DELIVERY_PLAN_TAB_NAME;
  const sourceTab =
    direction === 'to_sales_plan'
      ? ONLINE_DELIVERY_PLAN_TAB_NAME
      : SALES_DELIVERY_PLAN_TAB_NAME;

  const nowStr = new Date().toLocaleString('th-TH');
  const preparedRows: OnlineOrderRawRow[] = rowsToTransfer.map((r) => {
    const planDate = options?.targetPlanDate || r.planDate || '';
    const nextSellerNote =
      direction === 'to_sales_plan'
        ? stampMcPulledTag(stampManualSalesPlanTag(r.sellerNote))
        : stampMcPulledTag(stampManualPiggybackTag(r.sellerNote));
    return {
      ...r,
      planDate,
      assignedRoute: '',
      assignedDriver: '',
      deliveryStatus: 'unassigned',
      sellerNote: nextSellerNote,
      sourceSheetTab: destinationTab,
    };
  });

  // Step 1: Write into destination tab (replace any stale rows for same orderNumber in destination)
  const transferredRows = await enqueueOnlinePlanMutation(
    targetId,
    async () => {
      await ensureDeliveryPlanTabReady(targetId, destinationTab);
      const existingDest = await fetchOnlineDeliveryPlanFromSheet(targetId, destinationTab).catch(
        () => []
      );
      const matchingDest = existingDest.filter(
        (r) =>
          String(r.orderNumber || '').trim().toUpperCase() === cleanOrderKey &&
          typeof r.sheetsRowIndex === 'number' &&
          r.sheetsRowIndex >= 2
      );
      const nextValues = preparedRows.map((row) =>
        buildOnlineDeliveryPlanRowValues(row.planDate || '', row, '', '', nowStr)
      );

      if (matchingDest.length > 0) {
        const updates = new Map<number, any[]>();
        const toAppend: any[][] = [];
        const toDelete: number[] = [];
        const maxLen = Math.max(matchingDest.length, nextValues.length);
        for (let i = 0; i < maxLen; i++) {
          if (i < matchingDest.length && i < nextValues.length) {
            updates.set(matchingDest[i].sheetsRowIndex as number, nextValues[i]);
          } else if (i < nextValues.length) {
            toAppend.push(nextValues[i]);
          } else {
            toDelete.push(matchingDest[i].sheetsRowIndex as number);
          }
        }
        if (updates.size > 0 || toDelete.length > 0) {
          await applyRowMutationsDescending(targetId, destinationTab, updates, toDelete);
        }
        if (toAppend.length > 0) {
          await appendRowsChunked(targetId, destinationTab, toAppend);
        }
      } else {
        await appendRowsChunked(targetId, destinationTab, nextValues);
      }
      return nextValues.length;
    },
    destinationTab
  );

  // Step 2: Remove from source tab after destination write is guaranteed complete
  const deletedSourceRows = await enqueueOnlinePlanMutation(
    targetId,
    async () => {
      const existingSrc = await fetchOnlineDeliveryPlanFromSheet(targetId, sourceTab).catch(
        () => []
      );
      const deleteIndices = existingSrc
        .filter(
          (r) =>
            String(r.orderNumber || '').trim().toUpperCase() === cleanOrderKey &&
            typeof r.sheetsRowIndex === 'number' &&
            r.sheetsRowIndex >= 2
        )
        .map((r) => r.sheetsRowIndex as number);
      if (deleteIndices.length === 0) return 0;
      return await deleteRowsDescending(targetId, sourceTab, deleteIndices);
    },
    sourceTab
  );

  return { transferredRows, deletedSourceRows, destinationTab };
};

/**
 * Atomically splits a large Sales Delivery Plan order (e.g., > 550 packs) into multiple
 * truck-sized orders (`ORD-XXXX-1`, `ORD-XXXX-2`, ...) inside `SalesDeliveryPlan`.
 */
export const splitSalesOrderInDeliveryPlanSheet = async (
  spreadsheetId: string,
  originalOrderNumber: string,
  splitRows: OnlineOrderRawRow[],
  options?: { planDate?: string; tabName?: string }
): Promise<{ replacedRows: number; writtenRows: number }> => {
  const targetId = extractSheetId(spreadsheetId);
  const cleanOrderKey = String(originalOrderNumber || '').trim().toUpperCase();
  const targetTab = options?.tabName || SALES_DELIVERY_PLAN_TAB_NAME;
  const useSupabase = await isSupabaseOnlineOpsPrimaryActive();
  if ((!targetId && !useSupabase) || !cleanOrderKey || !splitRows || splitRows.length === 0) {
    return { replacedRows: 0, writtenRows: 0 };
  }

  const nowStr = new Date().toLocaleString('th-TH');
  const planDateFilter = String(options?.planDate || '').trim();

  return await enqueueOnlinePlanMutation(
    targetId,
    async () => {
      await ensureDeliveryPlanTabReady(targetId, targetTab);
      const existing = await fetchOnlineDeliveryPlanFromSheet(targetId, targetTab).catch(() => []);
      let matching = existing.filter(
        (r) =>
          String(r.orderNumber || '').trim().toUpperCase() === cleanOrderKey &&
          typeof r.sheetsRowIndex === 'number' &&
          r.sheetsRowIndex >= 2 &&
          (!planDateFilter || String(r.planDate || '').trim() === planDateFilter)
      );
      if (matching.length === 0) {
        matching = existing.filter(
          (r) =>
            String(r.orderNumber || '').trim().toUpperCase() === cleanOrderKey &&
            typeof r.sheetsRowIndex === 'number' &&
            r.sheetsRowIndex >= 2
        );
      }

      const existingBillNumber =
        matching.find((r) => String(r.billNumber || '').trim())?.billNumber?.trim() || '';

      const nextValues = splitRows.map((row) => {
        const mergedRow: OnlineOrderRawRow =
          !row.billNumber && existingBillNumber
            ? { ...row, billNumber: existingBillNumber }
            : row;
        return buildOnlineDeliveryPlanRowValues(
          mergedRow.planDate || planDateFilter || '',
          mergedRow,
          mergedRow.assignedRoute || '',
          mergedRow.assignedDriver || '',
          nowStr
        );
      });

      if (matching.length > 0) {
        const updates = new Map<number, any[]>();
        const toAppend: any[][] = [];
        const toDelete: number[] = [];
        const maxLen = Math.max(matching.length, nextValues.length);
        for (let i = 0; i < maxLen; i++) {
          if (i < matching.length && i < nextValues.length) {
            updates.set(matching[i].sheetsRowIndex as number, nextValues[i]);
          } else if (i < nextValues.length) {
            toAppend.push(nextValues[i]);
          } else {
            toDelete.push(matching[i].sheetsRowIndex as number);
          }
        }
        if (updates.size > 0 || toDelete.length > 0) {
          await applyRowMutationsDescending(targetId, targetTab, updates, toDelete);
        }
        if (toAppend.length > 0) {
          await appendRowsChunked(targetId, targetTab, toAppend);
        }
      } else {
        await appendRowsChunked(targetId, targetTab, nextValues);
      }

      return { replacedRows: matching.length, writtenRows: nextValues.length };
    },
    targetTab
  );
};

/**
 * Syncs a Sales Order status change (made from OrderList) into matching rows of BOTH
 * `OnlineDeliveryPlan` and `SalesDeliveryPlan`.
 */
export const syncOnlineDeliveryPlanStatusFromSalesOrder = async (
  onlineOpsSpreadsheetId: string,
  order: Pick<Order, 'orderNumber' | 'customerName'>,
  newStatus: import('../types').OrderStatus,
  actorName = 'ทีมขาย'
): Promise<number> => {
  const targetId = extractSheetId(onlineOpsSpreadsheetId);
  const cleanOrderNo = String(order?.orderNumber || '').trim().toUpperCase();
  const useSupabase = await isSupabaseOnlineOpsPrimaryActive();
  if ((!targetId && !useSupabase) || !cleanOrderNo) return 0;

  const existingPlanRows = useSupabase
    ? await fetchDeliveryPlanRowsByOrderNumbersFromSupabase([cleanOrderNo]).catch(() => [])
    : await fetchAllDeliveryPlansFromSheet(targetId).catch(() => []);
  const matching = existingPlanRows.filter(
    (r) =>
      isOrderRowBelongingToSalesOrder(r.orderNumber, cleanOrderNo) &&
      typeof r.sheetsRowIndex === 'number' &&
      r.sheetsRowIndex >= 2
  );
  if (matching.length === 0) return 0;

  const mappedOnlineStatus = mapSalesStatusToOnlineStatus(newStatus);
  const nowIso = new Date().toISOString();

  const updatedRows: OnlineOrderRawRow[] = matching.map((r) => {
    let nextSellerNote = r.sellerNote || '';
    if (mappedOnlineStatus === 'cancelled' && (r.assignedRoute || r.assignedDriver)) {
      nextSellerNote = stampUrgentCancelSellerNote(nextSellerNote, {
        cancelledAt: nowIso,
        cancelledBy: actorName,
        reason: 'ยกเลิกจากหน้ารายการออเดอร์',
        routeLabel: r.assignedRoute || '',
        driverLabel: r.assignedDriver || '',
      });
    }
    return {
      ...r,
      deliveryStatus: mappedOnlineStatus,
      sellerNote: nextSellerNote,
    };
  });

  return await updateOnlinePlanRowsInSheet(targetId, updatedRows);
};

/**
 * Batch-updates `หมายเลขบิล` (Column S / index 18) for one or more Sales / Piggyback orders
 * across BOTH `SalesDeliveryPlan` and `OnlineDeliveryPlan` in `Total_DB_Online`.
 */
export const batchUpdateSalesOrderBillNumbersInSheet = async (
  onlineOpsSpreadsheetId: string,
  entries: Array<{ orderNumber: string; billNumber: string }>
): Promise<{ updatedOrders: number; updatedRows: number }> => {
  const targetId = extractSheetId(onlineOpsSpreadsheetId);
  const useSupabase = await isSupabaseOnlineOpsPrimaryActive();
  if ((!targetId && !useSupabase) || !entries || entries.length === 0) {
    return { updatedOrders: 0, updatedRows: 0 };
  }

  const billByOrderKey = new Map<string, string>();
  for (const entry of entries) {
    const key = String(entry.orderNumber || '').trim().toUpperCase();
    if (!key) continue;
    billByOrderKey.set(key, String(entry.billNumber ?? '').trim());
  }
  if (billByOrderKey.size === 0) {
    return { updatedOrders: 0, updatedRows: 0 };
  }

  // Ensure header column S ('หมายเลขบิล') is initialized on both tabs
  await Promise.all([
    ensureDeliveryPlanTabReady(targetId, SALES_DELIVERY_PLAN_TAB_NAME).catch(() => {}),
    ensureDeliveryPlanTabReady(targetId, ONLINE_DELIVERY_PLAN_TAB_NAME).catch(() => {}),
  ]);

  const allRows = useSupabase
    ? await fetchDeliveryPlanRowsByOrderNumbersFromSupabase(Array.from(billByOrderKey.keys()))
    : await fetchAllDeliveryPlansFromSheet(targetId);
  const nowStr = new Date().toLocaleString('th-TH');
  const rowsToUpdate: OnlineOrderRawRow[] = [];
  const matchedOrderKeys = new Set<string>();

  for (const r of allRows) {
    const key = String(r.orderNumber || '').trim().toUpperCase();
    if (!key) continue;
    const parentKey = extractParentOrderNumberFromStop(key).toUpperCase();
    const matchedBill = billByOrderKey.has(key)
      ? billByOrderKey.get(key)
      : billByOrderKey.has(parentKey)
        ? billByOrderKey.get(parentKey)
        : undefined;
    if (matchedBill === undefined) continue;
    if (typeof r.sheetsRowIndex !== 'number' || r.sheetsRowIndex < 2) continue;
    matchedOrderKeys.add(billByOrderKey.has(key) ? key : parentKey);
    rowsToUpdate.push({
      ...r,
      billNumber: matchedBill ?? '',
      updatedAt: nowStr,
    });
  }

  let supabaseUpdated = 0;
  if (await isSupabaseSalesPrimaryActive()) {
    supabaseUpdated = await updateOrderBillNumbersBatchInSupabase(entries).catch(() => 0);
  }

  if (rowsToUpdate.length === 0) {
    return { updatedOrders: supabaseUpdated, updatedRows: supabaseUpdated };
  }

  const updatedRows = await updateOnlinePlanRowsInSheet(targetId, rowsToUpdate);
  return { updatedOrders: Math.max(matchedOrderKeys.size, supabaseUpdated), updatedRows };
};

export const updateSalesOrderBillNumberInSheet = async (
  onlineOpsSpreadsheetId: string,
  orderNumber: string,
  billNumber: string
): Promise<{ updatedOrders: number; updatedRows: number }> => {
  return batchUpdateSalesOrderBillNumbersInSheet(onlineOpsSpreadsheetId, [
    { orderNumber, billNumber },
  ]);
};

const rolloverDeliveryPlanRowsInSingleTab = async (
  spreadsheetId: string,
  targetDate: string,
  rows: OnlineOrderRawRow[],
  targetSheetTab: string,
  options?: { reason?: string }
): Promise<{
  movedExistingCount: number;
  appendedNewCount: number;
  mergedDuplicateCount: number;
  deletedDuplicateCount: number;
  skippedDuplicateCount: number;
}> =>
  enqueueOnlinePlanMutation(spreadsheetId, async () => {
    if (!targetDate || rows.length === 0) {
      return {
        movedExistingCount: 0,
        appendedNewCount: 0,
        mergedDuplicateCount: 0,
        deletedDuplicateCount: 0,
        skippedDuplicateCount: 0,
      };
    }

  const existingAll = await fetchOnlineDeliveryPlanFromSheet(spreadsheetId, targetSheetTab);
  const existingByRowIndex = new Map<number, OnlineOrderRawRow>();
  const existingSourceQueueByDateKey = new Map<string, OnlineOrderRawRow[]>();
  const preExistingTargetQueueByKey = new Map<string, OnlineOrderRawRow[]>();
  const completedOrCancelledNewerCrossKeys = new Set<string>();

  for (const ex of existingAll) {
    const crossKey = buildCrossDateOrderSkuKey(
      ex.orderNumber,
      ex.sku,
      ex.productName,
      ex.recipientName,
      ex.postalCode
    );
    if (typeof ex.sheetsRowIndex === 'number' && ex.sheetsRowIndex >= 2) {
      existingByRowIndex.set(ex.sheetsRowIndex, ex);
      const srcMapKey = `${ex.planDate || ''}|${crossKey}`;
      const srcList = existingSourceQueueByDateKey.get(srcMapKey) || [];
      srcList.push(ex);
      existingSourceQueueByDateKey.set(srcMapKey, srcList);
    }

    if (
      (ex.deliveryStatus === 'completed' || ex.deliveryStatus === 'cancelled') &&
      (!ex.planDate || ex.planDate >= targetDate)
    ) {
      completedOrCancelledNewerCrossKeys.add(crossKey);
    }

    if (ex.planDate === targetDate) {
      const targetKey = buildOnlineRowDedupKey(
        targetDate,
        ex.orderNumber,
        ex.sku,
        ex.productName,
        ex.recipientName,
        ex.postalCode
      );
      const tList = preExistingTargetQueueByKey.get(targetKey) || [];
      tList.push(ex);
      preExistingTargetQueueByKey.set(targetKey, tList);
    }
  }

  const nowStr = new Date().toLocaleString('th-TH');
  const pendingUpdatesByRowIndex = new Map<number, any[]>();
  const deleteRowIndices = new Set<number>();
  const processedSourceIndices = new Set<number>();
  const consumedTargetIndices = new Set<number>();
  const appendData: any[][] = [];

  let movedExistingCount = 0;
  let mergedDuplicateCount = 0;
  let skippedDuplicateCount = 0;

  for (const row of rows) {
    const crossKey = buildCrossDateOrderSkuKey(
      row.orderNumber,
      row.sku,
      row.productName,
      row.recipientName,
      row.postalCode
    );
    const targetKey = buildOnlineRowDedupKey(
      targetDate,
      row.orderNumber,
      row.sku,
      row.productName,
      row.recipientName,
      row.postalCode
    );

    // Re-resolve fresh sheetsRowIndex against live `existingAll` so stale UI row numbers NEVER hit the wrong row!
    let srcIdx: number | null = null;
    let liveSourceRow: OnlineOrderRawRow = row;
    const hintedIdx =
      typeof row.sheetsRowIndex === 'number' && row.sheetsRowIndex >= 2 ? row.sheetsRowIndex : null;

    if (hintedIdx !== null) {
      const liveAtHint = existingByRowIndex.get(hintedIdx);
      if (
        liveAtHint &&
        !processedSourceIndices.has(hintedIdx) &&
        liveAtHint.planDate === row.planDate &&
        buildCrossDateOrderSkuKey(
          liveAtHint.orderNumber,
          liveAtHint.sku,
          liveAtHint.productName,
          liveAtHint.recipientName,
          liveAtHint.postalCode
        ) === crossKey
      ) {
        srcIdx = hintedIdx;
        liveSourceRow = {
          ...liveAtHint,
          sellerNote: row.sellerNote || liveAtHint.sellerNote,
        };
      }
    }

    if (srcIdx === null && (row.source === 'sheets' || hintedIdx !== null)) {
      const srcMapKey = `${row.planDate || ''}|${crossKey}`;
      const candidates = existingSourceQueueByDateKey.get(srcMapKey) || [];
      const matchedLive = candidates.find(
        (c) =>
          typeof c.sheetsRowIndex === 'number' &&
          c.sheetsRowIndex >= 2 &&
          !processedSourceIndices.has(c.sheetsRowIndex)
      );
      if (matchedLive && typeof matchedLive.sheetsRowIndex === 'number') {
        srcIdx = matchedLive.sheetsRowIndex;
        liveSourceRow = {
          ...matchedLive,
          sellerNote: row.sellerNote || matchedLive.sellerNote,
        };
      } else {
        // Row was already moved/deleted in Sheets by another action since last poll — skip safely
        skippedDuplicateCount++;
        continue;
      }
    }

    if (srcIdx !== null) {
      if (processedSourceIndices.has(srcIdx)) {
        continue;
      }
      processedSourceIndices.add(srcIdx);
    }

    // If order is already completed/cancelled on targetDate or newer, clean up stale source row only
    if (completedOrCancelledNewerCrossKeys.has(crossKey)) {
      if (srcIdx !== null) {
        deleteRowIndices.add(srcIdx);
      }
      skippedDuplicateCount++;
      continue;
    }

    const stampedSellerNote = stampCarryoverSellerNote(liveSourceRow.sellerNote, {
      fromDateIso: liveSourceRow.planDate,
      fromRoute: liveSourceRow.assignedRoute,
      fromDriver: liveSourceRow.assignedDriver,
      reason: options?.reason,
      deliveryStatus: liveSourceRow.deliveryStatus,
    });

    const carriedRow: OnlineOrderRawRow = {
      ...liveSourceRow,
      planDate: targetDate,
      assignedRoute: '',
      assignedDriver: '',
      deliveryStatus: 'unassigned',
      sellerNote: stampedSellerNote,
    };

    // Match 1-to-1 ONLY against rows that ALREADY existed on targetDate before this rollover
    // (prevents two distinct same-day source rows with identical masked/scientific keys from deleting each other!)
    const preExistingTargets = preExistingTargetQueueByKey.get(targetKey) || [];
    const existingTarget = preExistingTargets.find(
      (t) =>
        typeof t.sheetsRowIndex === 'number' &&
        t.sheetsRowIndex >= 2 &&
        !consumedTargetIndices.has(t.sheetsRowIndex)
    );

    if (existingTarget && typeof existingTarget.sheetsRowIndex === 'number') {
      consumedTargetIndices.add(existingTarget.sheetsRowIndex);

      // Target date ALREADY has this order+SKU -> Smart Merge into target row + Delete stale source row!
      if (srcIdx !== null && existingTarget.sheetsRowIndex === srcIdx) {
        skippedDuplicateCount++;
        continue;
      }

      if (
        existingTarget.deliveryStatus !== 'completed' &&
        existingTarget.deliveryStatus !== 'cancelled'
      ) {
        const targetMeta = parseCarryoverMeta(
          existingTarget.sellerNote,
          existingTarget.deliveryStatus
        );
        const incomingMeta = parseCarryoverMeta(stampedSellerNote, 'carryover');
        const mergedTarget: OnlineOrderRawRow = {
          ...existingTarget,
          deliveryStatus:
            existingTarget.deliveryStatus === 'delivering' ? 'delivering' : 'carryover',
          sellerNote:
            incomingMeta.round > targetMeta.round ? stampedSellerNote : existingTarget.sellerNote,
          phone:
            existingTarget.phone && !/^\*+$/.test(existingTarget.phone)
              ? existingTarget.phone
              : liveSourceRow.phone,
          address:
            existingTarget.address && !/^\*+$/.test(existingTarget.address)
              ? existingTarget.address
              : liveSourceRow.address,
          isMasked: existingTarget.isMasked && liveSourceRow.isMasked,
        };

        pendingUpdatesByRowIndex.set(
          existingTarget.sheetsRowIndex,
          buildOnlineDeliveryPlanRowValues(
            targetDate,
            mergedTarget,
            mergedTarget.assignedRoute || '',
            mergedTarget.assignedDriver || '',
            nowStr
          )
        );
      }

      if (srcIdx !== null && srcIdx !== existingTarget.sheetsRowIndex) {
        deleteRowIndices.add(srcIdx);
      }
      mergedDuplicateCount++;
      continue;
    }

    // Target date does NOT have this order+SKU yet -> move row to targetDate
    if (srcIdx !== null) {
      pendingUpdatesByRowIndex.set(
        srcIdx,
        buildOnlineDeliveryPlanRowValues(targetDate, carriedRow, '', '', nowStr)
      );
      movedExistingCount++;
    } else {
      appendData.push(
        buildOnlineDeliveryPlanRowValues(targetDate, carriedRow, '', '', nowStr)
      );
    }
  }

  // Strictly execute ALL updates + deletes together in DESCENDING row-index order (zero row-shift loss!),
  // then append any brand-new unsaved rows afterwards.
  const { deletedCount: deletedDuplicateCount } = await applyRowMutationsDescending(
    spreadsheetId,
    targetSheetTab,
    pendingUpdatesByRowIndex,
    deleteRowIndices
  );

  if (appendData.length > 0) {
    await ensureDeliveryPlanTabReady(spreadsheetId, targetSheetTab);
    await appendRowsChunked(spreadsheetId, targetSheetTab, appendData);
  }

  return {
    movedExistingCount,
    appendedNewCount: appendData.length,
    mergedDuplicateCount,
    deletedDuplicateCount,
    skippedDuplicateCount,
  };
  }, targetSheetTab);

/**
 * Rolls over deferred/unfinished rows to a target next working day (Mon-Sat),
 * automatically routing each row to its originating tab (`OnlineDeliveryPlan` or `SalesDeliveryPlan`).
 */
export const rolloverOnlineOrdersToDateInSheet = async (
  spreadsheetId: string,
  targetDate: string,
  rows: OnlineOrderRawRow[],
  options?: { reason?: string; sheetTabName?: string }
): Promise<{
  movedExistingCount: number;
  appendedNewCount: number;
  mergedDuplicateCount: number;
  deletedDuplicateCount: number;
  skippedDuplicateCount: number;
}> => {
  if (!targetDate || !rows || rows.length === 0) {
    return {
      movedExistingCount: 0,
      appendedNewCount: 0,
      mergedDuplicateCount: 0,
      deletedDuplicateCount: 0,
      skippedDuplicateCount: 0,
    };
  }
  if (options?.sheetTabName) {
    return rolloverDeliveryPlanRowsInSingleTab(
      spreadsheetId,
      targetDate,
      rows,
      options.sheetTabName,
      options
    );
  }
  const byTab = new Map<string, OnlineOrderRawRow[]>();
  for (const r of rows) {
    const tab = r.sourceSheetTab || ONLINE_DELIVERY_PLAN_TAB_NAME;
    const list = byTab.get(tab) || [];
    list.push(r);
    byTab.set(tab, list);
  }
  const total = {
    movedExistingCount: 0,
    appendedNewCount: 0,
    mergedDuplicateCount: 0,
    deletedDuplicateCount: 0,
    skippedDuplicateCount: 0,
  };
  for (const [tab, tabRows] of byTab.entries()) {
    const res = await rolloverDeliveryPlanRowsInSingleTab(
      spreadsheetId,
      targetDate,
      tabRows,
      tab,
      options
    );
    total.movedExistingCount += res.movedExistingCount;
    total.appendedNewCount += res.appendedNewCount;
    total.mergedDuplicateCount += res.mergedDuplicateCount;
    total.deletedDuplicateCount += res.deletedDuplicateCount;
    total.skippedDuplicateCount += res.skippedDuplicateCount;
  }
  return total;
};

export interface CleanupDuplicateOnlinePlanResult {
  deletedCount: number;
  updatedKeeperCount: number;
  duplicateGroupCount: number;
  crossDateCleanedCount: number;
}

/**
 * 3B: Scans Google Sheets delivery plan tab for duplicate rows on `targetPlanDate`
 */
export const cleanupDuplicateOnlinePlanRowsInSheet = async (
  spreadsheetId: string,
  targetPlanDate?: string,
  sheetTabName: string = ONLINE_DELIVERY_PLAN_TAB_NAME
): Promise<CleanupDuplicateOnlinePlanResult> =>
  enqueueOnlinePlanMutation(spreadsheetId, async () => {
    const existingAll = await fetchOnlineDeliveryPlanFromSheet(spreadsheetId, sheetTabName);
  const scopeRows = targetPlanDate
    ? existingAll.filter((r) => r.planDate === targetPlanDate)
    : existingAll;

  const sameDateScan = findDuplicateOnlinePlanRows(scopeRows);

  const updatesByIndex = new Map<number, OnlineOrderRawRow>();
  for (const keeper of sameDateScan.keeperUpdates) {
    if (typeof keeper.sheetsRowIndex === 'number' && keeper.sheetsRowIndex >= 2) {
      updatesByIndex.set(keeper.sheetsRowIndex, keeper);
    }
  }

  const deleteIndices = new Set<number>();
  for (const dup of sameDateScan.duplicateRowsToDelete) {
    if (typeof dup.sheetsRowIndex === 'number' && dup.sheetsRowIndex >= 2) {
      deleteIndices.add(dup.sheetsRowIndex);
    }
  }

  // Also detect & clean stale unfinished prior-day rows whose Order+SKU already exists on targetPlanDate
  let crossDateCleanedCount = 0;
  if (targetPlanDate) {
    const targetKeepersByCrossKey = new Map<string, OnlineOrderRawRow>();
    for (const r of scopeRows) {
      if (typeof r.sheetsRowIndex === 'number' && deleteIndices.has(r.sheetsRowIndex)) continue;
      const crossKey = buildCrossDateOrderSkuKey(
        r.orderNumber,
        r.sku,
        r.productName,
        r.recipientName,
        r.postalCode
      );
      if (!targetKeepersByCrossKey.has(crossKey)) {
        targetKeepersByCrossKey.set(crossKey, updatesByIndex.get(r.sheetsRowIndex || -1) || r);
      }
    }

    for (const r of existingAll) {
      if (
        !r.planDate ||
        !isPriorDateWithinWindow(r.planDate, targetPlanDate, 7) ||
        !isUnfinishedOnlineStatus(r.deliveryStatus) ||
        typeof r.sheetsRowIndex !== 'number' ||
        r.sheetsRowIndex < 2
      ) {
        continue;
      }

      const crossKey = buildCrossDateOrderSkuKey(
        r.orderNumber,
        r.sku,
        r.productName,
        r.recipientName,
        r.postalCode
      );
      const targetKeeper = targetKeepersByCrossKey.get(crossKey);
      if (!targetKeeper || targetKeeper.sheetsRowIndex === r.sheetsRowIndex) continue;

      // Remove stale older duplicate row
      deleteIndices.add(r.sheetsRowIndex);
      crossDateCleanedCount += 1;

      // Preserve carryover tag on target keeper if it doesn't have one yet
      if (
        typeof targetKeeper.sheetsRowIndex === 'number' &&
        targetKeeper.sheetsRowIndex >= 2 &&
        targetKeeper.deliveryStatus !== 'completed' &&
        targetKeeper.deliveryStatus !== 'cancelled'
      ) {
        const curMeta = parseCarryoverMeta(targetKeeper.sellerNote, targetKeeper.deliveryStatus);
        if (!curMeta.isCarryover) {
          const stampedNote = stampCarryoverSellerNote(r.sellerNote || targetKeeper.sellerNote, {
            fromDateIso: r.planDate,
            fromRoute: r.assignedRoute,
            fromDriver: r.assignedDriver,
            deliveryStatus: r.deliveryStatus,
          });
          const mergedKeeper: OnlineOrderRawRow = {
            ...targetKeeper,
            deliveryStatus:
              targetKeeper.deliveryStatus === 'delivering' ? 'delivering' : 'carryover',
            sellerNote: stampedNote,
          };
          updatesByIndex.set(targetKeeper.sheetsRowIndex, mergedKeeper);
          targetKeepersByCrossKey.set(crossKey, mergedKeeper);
        }
      }
    }
  }

  const nowStr = new Date().toLocaleString('th-TH');
  const serializedUpdates = new Map<number, any[]>();
  for (const [idx, k] of updatesByIndex.entries()) {
    if (deleteIndices.has(idx)) continue;
    serializedUpdates.set(
      idx,
      buildOnlineDeliveryPlanRowValues(
        k.planDate || targetPlanDate || '',
        k,
        k.assignedRoute || '',
        k.assignedDriver || '',
        nowStr
      )
    );
  }

  const { updatedCount: updatedKeeperCount, deletedCount } = await applyRowMutationsDescending(
    spreadsheetId,
    sheetTabName,
    serializedUpdates,
    deleteIndices
  );

  return {
    deletedCount,
    updatedKeeperCount,
    duplicateGroupCount: sameDateScan.duplicateGroupCount,
    crossDateCleanedCount,
  };
  }, sheetTabName);

export const fetchOnlinePostalRoutesFromSheet = async (
  spreadsheetId: string,
  options?: { forceSheets?: boolean }
): Promise<OnlinePostalRouteMapping[]> => {
  if (!options?.forceSheets && (await isSupabaseOnlineOpsPrimaryActive())) {
    return await fetchOnlinePostalRoutesFromSupabase();
  }
  try {
    const res = await gasRequest(spreadsheetId, 'getData', ONLINE_POSTAL_ROUTES_TAB_NAME);
    const values: any[][] = res?.values || [];
    if (values.length <= 1) return [];

    const result: OnlinePostalRouteMapping[] = [];
    for (let i = 1; i < values.length; i++) {
      const r = values[i] || [];
      const postalCode = String(r[0] ?? '').replace(/^'+/, '').trim();
      const routeName = String(r[1] ?? '').trim();
      if (!postalCode || !routeName) continue;

      result.push({
        postalCode,
        routeName,
        driverName: String(r[2] ?? '').trim(),
        notes: String(r[3] ?? '').trim(),
        updatedAt: String(r[4] ?? '').trim(),
        sheetsRowIndex: i + 1,
      });
    }
    return result;
  } catch (err: any) {
    const msg = String(err?.message || '').toLowerCase();
    if (msg.includes('not found') || msg.includes('sheet')) {
      return [];
    }
    throw err;
  }
};

export const saveOnlinePostalRoutesBatchToSheet = async (
  spreadsheetId: string,
  mappings: Array<{ postalCode: string; routeName: string; driverName?: string; notes?: string }>
): Promise<number> => {
  const validMappings = mappings.filter(
    (m) => m.postalCode && m.postalCode !== 'MASKED' && m.routeName.trim() !== ''
  );
  if (validMappings.length === 0) return 0;

  if (await isSupabaseOnlineOpsPrimaryActive()) {
    return await upsertOnlinePostalRoutesBatchToSupabase(validMappings);
  }

  const existing = await fetchOnlinePostalRoutesFromSheet(spreadsheetId);
  const existingMap = new Map<string, OnlinePostalRouteMapping>();
  for (const item of existing) {
    existingMap.set(item.postalCode, item);
  }

  const nowStr = new Date().toLocaleString('th-TH');
  const updateIndices: number[] = [];
  const updateData: any[][] = [];
  const appendData: any[][] = [];

  for (const m of validMappings) {
    const prev = existingMap.get(m.postalCode);
    const nextDriver = m.driverName !== undefined ? m.driverName : prev?.driverName || '';
    const nextNotes = m.notes !== undefined ? m.notes : prev?.notes || '';
    const rowValues = [
      formatSheetsTextCell(m.postalCode),
      m.routeName.trim(),
      nextDriver.trim(),
      nextNotes.trim(),
      nowStr,
    ];

    if (prev && prev.sheetsRowIndex) {
      // Only update if something actually changed
      if (
        prev.routeName !== m.routeName.trim() ||
        prev.driverName !== nextDriver.trim() ||
        prev.notes !== nextNotes.trim()
      ) {
        updateIndices.push(prev.sheetsRowIndex);
        updateData.push(rowValues);
      }
    } else {
      appendData.push(rowValues);
      existingMap.set(m.postalCode, {
        postalCode: m.postalCode,
        routeName: m.routeName.trim(),
        driverName: nextDriver.trim(),
        notes: nextNotes.trim(),
        updatedAt: nowStr,
      });
    }
  }

  if (updateIndices.length > 0) {
    await updateRowsChunked(
      spreadsheetId,
      ONLINE_POSTAL_ROUTES_TAB_NAME,
      updateIndices,
      updateData
    );
  }
  if (appendData.length > 0) {
    await appendRowsChunked(spreadsheetId, ONLINE_POSTAL_ROUTES_TAB_NAME, appendData);
  }

  return updateIndices.length + appendData.length;
};

// =========================================================================
// DAILY ROUTE SCHEDULES & ROUTE SCHEDULE HISTORY (Google Sheets)
// =========================================================================

const splitCsvCellIds = (val: unknown): string[] => {
  const s = String(val ?? '').replace(/^'+/, '').trim();
  if (!s) return [];
  return s
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
};

export const getRouteScheduleActionLabelThai = (actionType: RouteScheduleActionType | string): string => {
  switch (actionType) {
    case 'set_daily':
      return 'ตั้งค่าแผนรายวัน';
    case 'update_daily':
      return 'แก้ไขแผนรายวัน';
    case 'batch_monthly':
      return 'สร้างแผนอัตโนมัติทั้งเดือน';
    case 'clear_monthly':
      return 'ล้างแผนรายเดือน';
    case 'reset_default':
      return 'ล้างแผนรายวัน';
    case 'sales_self_switch':
      return 'พนักงานเปลี่ยนสายเอง';
    default:
      return String(actionType || 'แก้ไขแผนวิ่งสาย');
  }
};

const parseRouteScheduleActionType = (raw: string): RouteScheduleActionType => {
  const s = String(raw || '').trim();
  if (s === 'sales_self_switch' || s.includes('เปลี่ยนสายเอง')) return 'sales_self_switch';
  if (s === 'batch_monthly' || s.includes('ทั้งเดือน')) return 'batch_monthly';
  if (s === 'reset_default' || s.includes('รีเซ็ต') || s.includes('ล้างแผนรายวัน')) return 'reset_default';
  if (s === 'clear_monthly' || s.includes('ล้างแผน')) return 'clear_monthly';
  if (s === 'set_daily' || s.includes('ตั้งค่า')) return 'set_daily';
  return 'update_daily';
};

export const parseDailyRouteSchedules = (values: any[]): Record<string, DailyRouteSchedule> => {
  const map: Record<string, DailyRouteSchedule> = {};
  if (!values || values.length <= 1) return map;

  for (let i = 1; i < values.length; i++) {
    const r = values[i] || [];
    const dateStr = normalizeSheetsPlanDate(r[0]);
    if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) continue;

    const assignedSales = String(r[1] ?? '').trim();
    const routeIds = splitCsvCellIds(r[2]);
    const additionalCustomerIds = splitCsvCellIds(r[4]);
    const notes = String(r[5] ?? '').trim();
    const selfSwitchedRouteIds = splitCsvCellIds(r[6]);
    const plannedRouteIdsBeforeSwitch = splitCsvCellIds(r[7]);
    const updatedBy = String(r[8] ?? '').trim();
    const updatedAt = String(r[9] ?? '').trim();

    map[dateStr] = {
      date: dateStr,
      routeIds,
      assignedSales: assignedSales && assignedSales !== 'ALL' ? assignedSales : undefined,
      additionalCustomerIds: additionalCustomerIds.length > 0 ? additionalCustomerIds : undefined,
      notes: notes || undefined,
      selfSwitchedRouteIds: selfSwitchedRouteIds.length > 0 ? selfSwitchedRouteIds : undefined,
      plannedRouteIdsBeforeSwitch:
        plannedRouteIdsBeforeSwitch.length > 0 ? plannedRouteIdsBeforeSwitch : undefined,
      updatedBy: updatedBy || undefined,
      updatedAt: updatedAt || undefined,
    };
  }
  return map;
};

export const parseRouteScheduleHistory = (values: any[]): RouteScheduleHistoryEntry[] => {
  if (!values || values.length === 0) return [];
  const firstId = String(values[0]?.[0] ?? '').trim();
  const firstRowIsData = /^RSH-/i.test(firstId) || /^\d{4}-\d{2}-\d{2}/.test(String(values[0]?.[1] ?? '').trim());
  const startIdx = firstRowIsData ? 0 : 1;
  if (values.length <= startIdx) return [];

  const list: RouteScheduleHistoryEntry[] = [];
  for (let i = startIdx; i < values.length; i++) {
    const r = values[i] || [];
    const id = String(r[0] ?? '').trim();
    const timestamp = String(r[1] ?? '').trim();
    if (!id && !timestamp) continue;
    list.push({
      id: id || `RSH-${i}`,
      timestamp,
      targetDate: normalizeSheetsPlanDate(r[2]),
      actionType: parseRouteScheduleActionType(String(r[3] ?? '')),
      changedBy: String(r[4] ?? '').trim() || 'ผู้ใช้งาน',
      changedByRole: String(r[5] ?? '').trim() || '',
      previousRouteIds: [],
      previousRouteNames: String(r[6] ?? '').trim() || '-',
      newRouteIds: [],
      newRouteNames: String(r[7] ?? '').trim() || '-',
      notes: String(r[8] ?? '').trim() || undefined,
    });
  }
  return list.reverse();
};

export const fetchDailyRouteSchedulesFromSheet = async (
  spreadsheetId: string,
  options?: { forceSheets?: boolean }
): Promise<Record<string, DailyRouteSchedule>> => {
  if (!options?.forceSheets && (await isSupabaseLogisticsPrimaryActive())) {
    return fetchDailyRouteSchedulesFromSupabase();
  }
  try {
    const res = await gasRequest(spreadsheetId, 'getData', DAILY_ROUTE_SCHEDULES_TAB_NAME);
    return parseDailyRouteSchedules(res?.values || []);
  } catch (err: any) {
    const msg = String(err?.message || '').toLowerCase();
    if (msg.includes('not found') || msg.includes('sheet')) return {};
    throw err;
  }
};

export const fetchRouteScheduleHistoryFromSheet = async (
  spreadsheetId: string,
  options?: { forceSheets?: boolean }
): Promise<RouteScheduleHistoryEntry[]> => {
  if (!options?.forceSheets && (await isSupabaseLogisticsPrimaryActive())) {
    return fetchRouteScheduleHistoryFromSupabase();
  }
  try {
    const res = await gasRequest(spreadsheetId, 'getData', ROUTE_SCHEDULE_HISTORY_TAB_NAME);
    return parseRouteScheduleHistory(res?.values || []);
  } catch (err: any) {
    const msg = String(err?.message || '').toLowerCase();
    if (msg.includes('not found') || msg.includes('sheet')) return [];
    throw err;
  }
};

const buildDailyScheduleRowValues = (
  schedule: DailyRouteSchedule,
  routes: Route[]
): any[] => {
  const routeNameMap = new Map<string, string>();
  routes.forEach((rt) => routeNameMap.set(rt.id, rt.name));
  const routeNamesStr = schedule.routeIds
    .map((id) => routeNameMap.get(id) || id)
    .join(', ');

  return [
    formatSheetsTextCell(schedule.date),
    schedule.assignedSales || 'ALL',
    formatSheetsTextCell(schedule.routeIds.join(',')),
    routeNamesStr || '-',
    formatSheetsTextCell((schedule.additionalCustomerIds || []).join(',')),
    schedule.notes || '',
    formatSheetsTextCell((schedule.selfSwitchedRouteIds || []).join(',')),
    formatSheetsTextCell((schedule.plannedRouteIdsBeforeSwitch || []).join(',')),
    schedule.updatedBy || '',
    schedule.updatedAt || new Date().toISOString(),
  ];
};

export const upsertDailyRouteScheduleToSheet = async (
  spreadsheetId: string,
  schedule: DailyRouteSchedule,
  routes: Route[]
): Promise<void> => {
  if (await isSupabaseLogisticsPrimaryActive()) {
    await upsertDailyRouteScheduleToSupabase(schedule);
    return;
  }
  const res = await gasRequest(spreadsheetId, 'getData', DAILY_ROUTE_SCHEDULES_TAB_NAME);
  const values: any[][] = res?.values || [];
  let foundRowIndex: number | null = null;
  for (let i = 1; i < values.length; i++) {
    const rowDate = normalizeSheetsPlanDate(values[i]?.[0]);
    if (rowDate === schedule.date) {
      foundRowIndex = i + 1;
      break;
    }
  }
  const rowData = buildDailyScheduleRowValues(schedule, routes);
  if (foundRowIndex) {
    await gasRequest(spreadsheetId, 'updateRow', DAILY_ROUTE_SCHEDULES_TAB_NAME, foundRowIndex, rowData);
  } else {
    await gasRequest(spreadsheetId, 'appendRow', DAILY_ROUTE_SCHEDULES_TAB_NAME, undefined, rowData);
  }
};

export const upsertBatchDailyRouteSchedulesToSheet = async (
  spreadsheetId: string,
  schedules: Record<string, DailyRouteSchedule>,
  routes: Route[],
  deletedDateStrings: string[] = []
): Promise<void> => {
  if (await isSupabaseLogisticsPrimaryActive()) {
    const scheduleList = Object.values(schedules).filter((s) => Boolean(s?.date));
    if (scheduleList.length > 0) {
      await upsertBatchDailyRouteSchedulesToSupabase(scheduleList);
    }
    for (const delDate of deletedDateStrings) {
      if (delDate && !schedules[delDate]) {
        await deleteDailyRouteScheduleFromSupabase(delDate);
      }
    }
    return;
  }
  const res = await gasRequest(spreadsheetId, 'getData', DAILY_ROUTE_SCHEDULES_TAB_NAME);
  const values: any[][] = res?.values || [];

  const existingRowIndexByDate = new Map<string, number>();
  for (let i = 1; i < values.length; i++) {
    const rowDate = normalizeSheetsPlanDate(values[i]?.[0]);
    if (rowDate) existingRowIndexByDate.set(rowDate, i + 1);
  }

  const updateIndices: number[] = [];
  const updateData: any[][] = [];
  const appendData: any[][] = [];

  for (const sched of Object.values(schedules)) {
    if (!sched?.date) continue;
    const rowData = buildDailyScheduleRowValues(sched, routes);
    const existingIdx = existingRowIndexByDate.get(sched.date);
    if (existingIdx) {
      updateIndices.push(existingIdx);
      updateData.push(rowData);
    } else {
      appendData.push(rowData);
    }
  }

  // Clear deleted dates by blanking their rows (safe for row indices)
  for (const delDate of deletedDateStrings) {
    const existingIdx = existingRowIndexByDate.get(delDate);
    if (existingIdx && !schedules[delDate]) {
      updateIndices.push(existingIdx);
      updateData.push(new Array(10).fill(''));
    }
  }

  if (updateIndices.length > 0) {
    await updateRowsChunked(spreadsheetId, DAILY_ROUTE_SCHEDULES_TAB_NAME, updateIndices, updateData);
  }
  if (appendData.length > 0) {
    await appendRowsChunked(spreadsheetId, DAILY_ROUTE_SCHEDULES_TAB_NAME, appendData);
  }
};

export const deleteDailyRouteScheduleFromSheet = async (
  spreadsheetId: string,
  dateStr: string
): Promise<void> => {
  if (await isSupabaseLogisticsPrimaryActive()) {
    await deleteDailyRouteScheduleFromSupabase(dateStr);
    return;
  }
  const res = await gasRequest(spreadsheetId, 'getData', DAILY_ROUTE_SCHEDULES_TAB_NAME);
  const values: any[][] = res?.values || [];
  for (let i = 1; i < values.length; i++) {
    const rowDate = normalizeSheetsPlanDate(values[i]?.[0]);
    if (rowDate === dateStr) {
      await gasRequest(spreadsheetId, 'deleteRow', DAILY_ROUTE_SCHEDULES_TAB_NAME, i + 1);
      break;
    }
  }
};

export const appendRouteScheduleHistoryToSheet = async (
  spreadsheetId: string,
  entry: RouteScheduleHistoryEntry
): Promise<void> => {
  if (await isSupabaseLogisticsPrimaryActive()) {
    await appendRouteScheduleHistoryToSupabase(entry);
    return;
  }
  const rowData = [
    entry.id,
    entry.timestamp,
    formatSheetsTextCell(entry.targetDate),
    getRouteScheduleActionLabelThai(entry.actionType),
    entry.changedBy,
    entry.changedByRole,
    entry.previousRouteNames || '-',
    entry.newRouteNames || '-',
    entry.notes || '',
  ];
  await gasRequest(spreadsheetId, 'appendRow', ROUTE_SCHEDULE_HISTORY_TAB_NAME, undefined, rowData);
};

// =========================================================================
// PARTNER VEHICLE SECURITY DEPOSIT (3 TABS IN MAIN GOOGLE SHEET)
// =========================================================================

const normalizePartnerDepositDateCell = (val: any): string => {
  if (!val) return '';
  const str = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  const isoMatch = str.match(/^(\d{4}-\d{2}-\d{2})T/);
  if (isoMatch) return isoMatch[1];
  const d = new Date(str);
  if (!isNaN(d.getTime())) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }
  return str;
};

const normalizePartnerDepositStatus = (raw: any): PartnerDepositStatus => {
  const s = String(raw || '').trim();
  if (s === 'ครบกำหนดหักแล้ว' || s === 'completed') return 'ครบกำหนดหักแล้ว';
  if (s === 'หยุดวิ่งงาน' || s === 'inactive' || s === 'stopped') return 'หยุดวิ่งงาน';
  return 'กำลังหักเงิน';
};

export const parsePartnerDepositVehicles = (values: any[]): PartnerDepositVehicle[] => {
  if (!values || values.length <= 1) return [];
  const list: PartnerDepositVehicle[] = [];
  for (let i = 1; i < values.length; i++) {
    const row = values[i] || [];
    const vehicleId = String(row[0] ?? '').trim();
    const licensePlate = String(row[1] ?? '').trim();
    if (!vehicleId && !licensePlate) continue;
    list.push({
      vehicleId: vehicleId || `V${String(i).padStart(3, '0')}`,
      licensePlate,
      driverName: String(row[2] ?? '').trim(),
      phone: normalizeThaiPhone(String(row[3] ?? '').trim()),
      startDate: normalizePartnerDepositDateCell(row[4]),
      monthlyDeduction: Number(String(row[5] ?? '2500').replace(/,/g, '')) || 2500,
      targetAmount: Number(String(row[6] ?? '30000').replace(/,/g, '')) || 30000,
      status: normalizePartnerDepositStatus(row[7]),
      notes: String(row[8] ?? '').trim() || undefined,
      fleetVehicleId: String(row[9] ?? '').trim() || undefined,
      syncedToSheets: true,
      sheetsRowIndex: i + 1,
    });
  }
  return list;
};

const normalizePartnerMonthYearCell = (val: any): string => {
  if (!val) return '';
  const str = String(val).trim();
  if (/^\d{1,2}\/\d{4}$/.test(str)) return str;
  const isoMatch = str.match(/^(\d{4})-(\d{2})-\d{2}/);
  if (isoMatch) return `${isoMatch[2]}/${isoMatch[1]}`;
  if (str.includes('GMT') || /^[A-Z][a-z]{2}\s+[A-Z][a-z]{2}\s+\d{1,2}\s+\d{4}/.test(str)) {
    const d = new Date(str);
    if (!isNaN(d.getTime())) {
      const bkk = new Date(d.getTime() + 7 * 60 * 60 * 1000);
      const m = String(bkk.getUTCMonth() + 1).padStart(2, '0');
      const y = bkk.getUTCFullYear();
      return `${m}/${y}`;
    }
  }
  return str;
};

export const parsePartnerDepositDeductions = (values: any[]): PartnerDepositDeduction[] => {
  if (!values || values.length <= 1) return [];
  const list: PartnerDepositDeduction[] = [];
  for (let i = 1; i < values.length; i++) {
    const row = values[i] || [];
    const deductionId = String(row[0] ?? '').trim();
    const vehicleId = String(row[1] ?? '').trim();
    if (!deductionId && !vehicleId) continue;
    list.push({
      deductionId: deductionId || `D${String(i).padStart(4, '0')}`,
      vehicleId,
      monthYear: normalizePartnerMonthYearCell(row[2]),
      date: normalizePartnerDepositDateCell(row[3]),
      amount: Number(String(row[4] ?? '0').replace(/,/g, '')) || 0,
      notes: String(row[5] ?? '').trim() || undefined,
      syncedToSheets: true,
      sheetsRowIndex: i + 1,
    });
  }
  return list;
};

export const parsePartnerDepositWithdrawals = (values: any[]): PartnerDepositWithdrawal[] => {
  if (!values || values.length <= 1) return [];
  const list: PartnerDepositWithdrawal[] = [];
  for (let i = 1; i < values.length; i++) {
    const row = values[i] || [];
    const withdrawalId = String(row[0] ?? '').trim();
    const vehicleId = String(row[1] ?? '').trim();
    if (!withdrawalId && !vehicleId) continue;
    list.push({
      withdrawalId: withdrawalId || `W${String(i).padStart(4, '0')}`,
      vehicleId,
      date: normalizePartnerDepositDateCell(row[2]),
      amount: Number(String(row[3] ?? '0').replace(/,/g, '')) || 0,
      reason: String(row[4] ?? '').trim(),
      notes: String(row[5] ?? '').trim() || undefined,
      syncedToSheets: true,
      sheetsRowIndex: i + 1,
    });
  }
  return list;
};

const normalizePartnerLoanStatus = (raw: any): PartnerCompanyLoanStatus => {
  const s = String(raw || '').trim();
  if (s === 'ชำระครบแล้ว' || s === 'ยกเลิก') return s;
  return 'กำลังผ่อนชำระ';
};

export const parsePartnerCompanyLoans = (values: any[]): PartnerCompanyLoan[] => {
  if (!values || values.length <= 1) return [];
  const list: PartnerCompanyLoan[] = [];
  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    if (!row || row.length === 0) continue;
    const loanId = String(row[0] ?? '').trim();
    const vehicleId = String(row[1] ?? '').trim();
    if (!loanId && !vehicleId) continue;
    const principalAmount = parseFloat(String(row[3] ?? '0').replace(/,/g, '')) || 0;
    const interestAmount = parseFloat(String(row[4] ?? '0').replace(/,/g, '')) || 0;
    const totalRaw = parseFloat(String(row[5] ?? '0').replace(/,/g, ''));
    const monthlyRaw = parseFloat(String(row[6] ?? '').replace(/,/g, ''));
    list.push({
      loanId: loanId || `L${String(i).padStart(4, '0')}`,
      vehicleId,
      loanDate: normalizePartnerDepositDateCell(row[2]),
      principalAmount,
      interestAmount,
      totalRepayable: Number.isFinite(totalRaw) && totalRaw > 0 ? totalRaw : principalAmount + interestAmount,
      monthlyInstallment: Number.isFinite(monthlyRaw) && monthlyRaw > 0 ? monthlyRaw : undefined,
      reason: String(row[7] ?? '').trim(),
      status: normalizePartnerLoanStatus(row[8]),
      notes: String(row[9] ?? '').trim() || undefined,
      createdBy: String(row[10] ?? '').trim() || undefined,
      createdAt: String(row[11] ?? '').trim() || undefined,
      syncedToSheets: true,
      sheetsRowIndex: i + 1,
    });
  }
  return list;
};

export const parsePartnerLoanRepayments = (values: any[]): PartnerLoanRepayment[] => {
  if (!values || values.length <= 1) return [];
  const list: PartnerLoanRepayment[] = [];
  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    if (!row || row.length === 0) continue;
    const repaymentId = String(row[0] ?? '').trim();
    const loanId = String(row[1] ?? '').trim();
    const vehicleId = String(row[2] ?? '').trim();
    if (!repaymentId && !loanId && !vehicleId) continue;
    list.push({
      repaymentId: repaymentId || `LR${String(i).padStart(4, '0')}`,
      loanId,
      vehicleId,
      monthYear: String(row[3] ?? '').trim(),
      date: normalizePartnerDepositDateCell(row[4]),
      amount: parseFloat(String(row[5] ?? '0').replace(/,/g, '')) || 0,
      linkedDeductionId: String(row[6] ?? '').trim() || undefined,
      notes: String(row[7] ?? '').trim() || undefined,
      syncedToSheets: true,
      sheetsRowIndex: i + 1,
    });
  }
  return list;
};

export const fetchPartnerDepositDataFromSheet = async (
  spreadsheetId: string,
  options?: { forceSheets?: boolean; includeVehiclesTab?: boolean }
): Promise<{
  vehicles: PartnerDepositVehicle[];
  deductions: PartnerDepositDeduction[];
  withdrawals: PartnerDepositWithdrawal[];
  loans: PartnerCompanyLoan[];
  loanRepayments: PartnerLoanRepayment[];
  loanTablesMissing?: boolean;
}> => {
  if (!options?.forceSheets && (await isSupabaseLogisticsPrimaryActive())) {
    return fetchPartnerDepositDataFromSupabase();
  }
  const safeGet = async (tabName: string) => {
    try {
      const res = await gasRequest(spreadsheetId, 'getData', tabName);
      return res?.values || [];
    } catch (err: any) {
      const msg = String(err?.message || '').toLowerCase();
      if (msg.includes('not found') || msg.includes('sheet')) return [];
      throw err;
    }
  };

  const [vRows, dRows, wRows, lRows, lrRows] = await Promise.all([
    options?.includeVehiclesTab ? safeGet(PARTNER_DEPOSIT_VEHICLES_TAB_NAME) : Promise.resolve([]),
    safeGet(PARTNER_DEPOSIT_DEDUCTIONS_TAB_NAME),
    safeGet(PARTNER_DEPOSIT_WITHDRAWALS_TAB_NAME),
    safeGet(PARTNER_COMPANY_LOANS_TAB_NAME),
    safeGet(PARTNER_LOAN_REPAYMENTS_TAB_NAME),
  ]);

  return {
    vehicles: options?.includeVehiclesTab ? parsePartnerDepositVehicles(vRows) : [],
    deductions: parsePartnerDepositDeductions(dRows),
    withdrawals: parsePartnerDepositWithdrawals(wRows),
    loans: parsePartnerCompanyLoans(lRows),
    loanRepayments: parsePartnerLoanRepayments(lrRows),
  };
};

export const deletePartnerDepositHistoryForVehicleFromSheet = async (
  spreadsheetId: string,
  depositCode: string
): Promise<void> => {
  if (await isSupabaseLogisticsPrimaryActive()) {
    await deletePartnerDepositHistoryForVehicleFromSupabase(depositCode);
    return;
  }
  const deleteMatchingRows = async (tabName: string, colIndex: number) => {
    try {
      const res = await gasRequest(spreadsheetId, 'getData', tabName);
      const rows: any[][] = res?.values || [];
      const indicesToDelete: number[] = [];
      for (let i = 1; i < rows.length; i++) {
        if (String(rows[i]?.[colIndex] ?? '').trim() === depositCode) {
          indicesToDelete.push(i + 1);
        }
      }
      for (let k = indicesToDelete.length - 1; k >= 0; k--) {
        await gasRequest(spreadsheetId, 'deleteRow', tabName, indicesToDelete[k]);
      }
    } catch (err) {
      console.warn(`[deletePartnerDepositHistoryForVehicleFromSheet] Warning deleting from ${tabName}:`, err);
    }
  };

  await deleteMatchingRows(PARTNER_DEPOSIT_DEDUCTIONS_TAB_NAME, 1);
  await deleteMatchingRows(PARTNER_DEPOSIT_WITHDRAWALS_TAB_NAME, 1);
  await deleteMatchingRows(PARTNER_COMPANY_LOANS_TAB_NAME, 1);
  await deleteMatchingRows(PARTNER_LOAN_REPAYMENTS_TAB_NAME, 2);
};

export const appendPartnerDepositDeductionToSheet = async (
  spreadsheetId: string,
  deduction: PartnerDepositDeduction
): Promise<void> => {
  if (await isSupabaseLogisticsPrimaryActive()) {
    await upsertPartnerDepositDeductionToSupabase(deduction);
    return;
  }
  const rowData = [
    deduction.deductionId,
    deduction.vehicleId,
    formatSheetsTextCell(deduction.monthYear),
    formatSheetsTextCell(deduction.date),
    Number(deduction.amount) || 0,
    deduction.notes || '',
  ];
  await gasRequest(spreadsheetId, 'appendRow', PARTNER_DEPOSIT_DEDUCTIONS_TAB_NAME, undefined, rowData);
};

export const deletePartnerDepositDeductionFromSheet = async (
  spreadsheetId: string,
  deductionId: string
): Promise<void> => {
  if (await isSupabaseLogisticsPrimaryActive()) {
    await deletePartnerDepositDeductionFromSupabase(deductionId);
    return;
  }
  const res = await gasRequest(spreadsheetId, 'getData', PARTNER_DEPOSIT_DEDUCTIONS_TAB_NAME);
  const rows: any[][] = res?.values || [];
  for (let i = rows.length - 1; i >= 1; i--) {
    if (String(rows[i]?.[0] ?? '').trim() === deductionId) {
      await gasRequest(spreadsheetId, 'deleteRow', PARTNER_DEPOSIT_DEDUCTIONS_TAB_NAME, i + 1);
      break;
    }
  }
};

export const appendPartnerDepositWithdrawalToSheet = async (
  spreadsheetId: string,
  withdrawal: PartnerDepositWithdrawal
): Promise<void> => {
  if (await isSupabaseLogisticsPrimaryActive()) {
    await upsertPartnerDepositWithdrawalToSupabase(withdrawal);
    return;
  }
  const rowData = [
    withdrawal.withdrawalId,
    withdrawal.vehicleId,
    formatSheetsTextCell(withdrawal.date),
    Number(withdrawal.amount) || 0,
    withdrawal.reason || '',
    withdrawal.notes || '',
  ];
  await gasRequest(spreadsheetId, 'appendRow', PARTNER_DEPOSIT_WITHDRAWALS_TAB_NAME, undefined, rowData);
};

export const deletePartnerDepositWithdrawalFromSheet = async (
  spreadsheetId: string,
  withdrawalId: string
): Promise<void> => {
  if (await isSupabaseLogisticsPrimaryActive()) {
    await deletePartnerDepositWithdrawalFromSupabase(withdrawalId);
    return;
  }
  const res = await gasRequest(spreadsheetId, 'getData', PARTNER_DEPOSIT_WITHDRAWALS_TAB_NAME);
  const rows: any[][] = res?.values || [];
  for (let i = rows.length - 1; i >= 1; i--) {
    if (String(rows[i]?.[0] ?? '').trim() === withdrawalId) {
      await gasRequest(spreadsheetId, 'deleteRow', PARTNER_DEPOSIT_WITHDRAWALS_TAB_NAME, i + 1);
      break;
    }
  }
};

export const savePartnerCompanyLoanToSheet = async (
  spreadsheetId: string,
  loan: PartnerCompanyLoan
): Promise<{ tableMissing?: boolean }> => {
  if (await isSupabaseLogisticsPrimaryActive()) {
    return upsertPartnerCompanyLoanToSupabase(loan);
  }
  if (!spreadsheetId) return {};
  const rowData = [
    loan.loanId,
    loan.vehicleId,
    formatSheetsTextCell(loan.loanDate),
    Number(loan.principalAmount) || 0,
    Number(loan.interestAmount) || 0,
    Number(loan.totalRepayable) || 0,
    loan.monthlyInstallment ?? '',
    loan.reason || '',
    loan.status || 'กำลังผ่อนชำระ',
    loan.notes || '',
    loan.createdBy || '',
    loan.createdAt || new Date().toISOString(),
  ];
  try {
    const res = await gasRequest(spreadsheetId, 'getData', PARTNER_COMPANY_LOANS_TAB_NAME);
    const rows: any[][] = res?.values || [];
    for (let i = 1; i < rows.length; i++) {
      if (String(rows[i]?.[0] ?? '').trim() === loan.loanId) {
        await gasRequest(spreadsheetId, 'updateRow', PARTNER_COMPANY_LOANS_TAB_NAME, i + 1, rowData);
        return {};
      }
    }
  } catch {
    // fallback to append
  }
  await gasRequest(spreadsheetId, 'appendRow', PARTNER_COMPANY_LOANS_TAB_NAME, undefined, rowData);
  return {};
};

export const deletePartnerCompanyLoanFromSheet = async (
  spreadsheetId: string,
  loanId: string
): Promise<{ tableMissing?: boolean }> => {
  if (await isSupabaseLogisticsPrimaryActive()) {
    return deletePartnerCompanyLoanFromSupabase(loanId);
  }
  if (!spreadsheetId) return {};
  try {
    const repRes = await gasRequest(spreadsheetId, 'getData', PARTNER_LOAN_REPAYMENTS_TAB_NAME);
    const repRows: any[][] = repRes?.values || [];
    for (let i = repRows.length - 1; i >= 1; i--) {
      if (String(repRows[i]?.[1] ?? '').trim() === loanId) {
        await gasRequest(spreadsheetId, 'deleteRow', PARTNER_LOAN_REPAYMENTS_TAB_NAME, i + 1);
      }
    }
  } catch {
    // ignore if tab missing
  }
  const res = await gasRequest(spreadsheetId, 'getData', PARTNER_COMPANY_LOANS_TAB_NAME);
  const rows: any[][] = res?.values || [];
  for (let i = rows.length - 1; i >= 1; i--) {
    if (String(rows[i]?.[0] ?? '').trim() === loanId) {
      await gasRequest(spreadsheetId, 'deleteRow', PARTNER_COMPANY_LOANS_TAB_NAME, i + 1);
      break;
    }
  }
  return {};
};

export const appendPartnerLoanRepaymentsBatchToSheet = async (
  spreadsheetId: string,
  repayments: PartnerLoanRepayment[]
): Promise<{ tableMissing?: boolean }> => {
  if (repayments.length === 0) return {};
  if (await isSupabaseLogisticsPrimaryActive()) {
    const res = await upsertPartnerLoanRepaymentsBatchToSupabase(repayments);
    return { tableMissing: res.tableMissing };
  }
  if (!spreadsheetId) return {};
  for (const r of repayments) {
    const rowData = [
      r.repaymentId,
      r.loanId,
      r.vehicleId,
      formatSheetsTextCell(r.monthYear),
      formatSheetsTextCell(r.date),
      Number(r.amount) || 0,
      r.linkedDeductionId || '',
      r.notes || '',
    ];
    await gasRequest(spreadsheetId, 'appendRow', PARTNER_LOAN_REPAYMENTS_TAB_NAME, undefined, rowData);
  }
  return {};
};

export const deletePartnerLoanRepaymentFromSheet = async (
  spreadsheetId: string,
  repaymentId: string
): Promise<{ tableMissing?: boolean }> => {
  if (await isSupabaseLogisticsPrimaryActive()) {
    return deletePartnerLoanRepaymentFromSupabase(repaymentId);
  }
  if (!spreadsheetId) return {};
  const res = await gasRequest(spreadsheetId, 'getData', PARTNER_LOAN_REPAYMENTS_TAB_NAME);
  const rows: any[][] = res?.values || [];
  for (let i = rows.length - 1; i >= 1; i--) {
    if (String(rows[i]?.[0] ?? '').trim() === repaymentId) {
      await gasRequest(spreadsheetId, 'deleteRow', PARTNER_LOAN_REPAYMENTS_TAB_NAME, i + 1);
      break;
    }
  }
  return {};
};

// ============================================================================
// HIRED VEHICLE RATE & WHT CONFIG (Google Sheets Tab: HiredRateConfig)
// ============================================================================

export const HIRED_RATE_CONFIG_HEADERS = [
  'recordType',
  'targetKey',
  'displayName',
  'plateNumber',
  'ratePerPack',
  'whtPercent',
  'updatedAt',
  'updatedBy',
];

export interface HiredRateConfigFetchResult {
  config: CompletedJobsRateConfig | null;
  exists: boolean;
  updatedAt?: string;
  updatedBy?: string;
}

export interface HiredRateConfigDisplayMeta {
  displayName?: string;
  plateNumber?: string;
}

const parseValidWht = (raw: unknown): CompletedJobWhtPercent | null => {
  const str = String(raw ?? '').trim();
  if (str === '') return null;
  const num = Number(str);
  if (num === 0 || num === 1 || num === 3) return num;
  return null;
};

const parseValidNonNegativeRate = (raw: unknown): number | null => {
  const str = String(raw ?? '').trim().replace(/,/g, '');
  if (str === '') return null;
  const num = Number(str);
  if (Number.isFinite(num) && num >= 0) return num;
  return null;
};

export const fetchHiredRateConfigFromSheet = async (
  spreadsheetId: string,
  options?: { forceSheets?: boolean }
): Promise<HiredRateConfigFetchResult> => {
  if (!options?.forceSheets && (await isSupabaseLogisticsPrimaryActive())) {
    const config = await fetchHiredRateConfigFromSupabase();
    return { config, exists: Boolean(config) };
  }
  if (!spreadsheetId) {
    return { config: null, exists: false };
  }
  try {
    const res = await gasRequest(spreadsheetId, 'getData', HIRED_RATE_CONFIG_TAB_NAME);
    const rows: any[][] = Array.isArray(res?.values) ? res.values : [];
    if (rows.length <= 1) {
      return { config: null, exists: false };
    }

    const config: CompletedJobsRateConfig = {
      globalRatePerPack: 0,
      globalWhtPercent: 0,
      driverRates: {},
      driverWht: {},
      rowRateOverrides: {},
      skuMapping: {},
    };

    let hasAnyValidRecord = false;
    let latestUpdatedAt = '';
    let latestUpdatedBy = '';

    for (let i = 1; i < rows.length; i++) {
      const row = rows[i];
      if (!Array.isArray(row)) continue;

      const recordType = String(row[0] ?? '').trim().toLowerCase();
      const targetKey = String(row[1] ?? '').trim();
      const displayNameVal = String(row[2] ?? '').trim();
      const rateVal = parseValidNonNegativeRate(row[4]);
      const whtVal = parseValidWht(row[5]);
      const updatedAt = String(row[6] ?? '').trim();
      const updatedBy = String(row[7] ?? '').trim();

      if (updatedAt && (!latestUpdatedAt || updatedAt >= latestUpdatedAt)) {
        latestUpdatedAt = updatedAt;
        if (updatedBy) latestUpdatedBy = updatedBy;
      }

      if (recordType === 'global') {
        if (rateVal !== null) config.globalRatePerPack = rateVal;
        if (whtVal !== null) config.globalWhtPercent = whtVal;
        hasAnyValidRecord = true;
      } else if (recordType === 'driver' && targetKey) {
        if (rateVal !== null) {
          config.driverRates[targetKey] = rateVal;
          hasAnyValidRecord = true;
        }
        if (whtVal !== null) {
          config.driverWht[targetKey] = whtVal;
          hasAnyValidRecord = true;
        }
      } else if (recordType === 'row' && targetKey) {
        if (rateVal !== null) {
          config.rowRateOverrides[targetKey] = rateVal;
          hasAnyValidRecord = true;
        }
      } else if (
        recordType === 'sku' &&
        (targetKey === '350ml' || targetKey === '600ml' || targetKey === '1500ml') &&
        displayNameVal
      ) {
        if (!config.skuMapping) config.skuMapping = {};
        config.skuMapping[targetKey] = displayNameVal;
        hasAnyValidRecord = true;
      }
    }

    if (!hasAnyValidRecord) {
      return { config: null, exists: false };
    }

    return {
      config,
      exists: true,
      updatedAt: latestUpdatedAt || undefined,
      updatedBy: latestUpdatedBy || undefined,
    };
  } catch (err) {
    console.warn('[fetchHiredRateConfigFromSheet] Could not read HiredRateConfig:', err);
    return { config: null, exists: false };
  }
};

export const saveHiredRateConfigToSheet = async (
  spreadsheetId: string,
  config: CompletedJobsRateConfig,
  options?: {
    displayMetaMap?: Record<string, HiredRateConfigDisplayMeta>;
    updatedBy?: string;
  }
): Promise<{ updatedAt: string; updatedBy: string; rowCount: number }> => {
  const nowIso = new Date().toISOString();
  const updatedBy = (options?.updatedBy || 'เจ้าหน้าที่').trim();

  if (await isSupabaseLogisticsPrimaryActive()) {
    await saveHiredRateConfigToSupabase(config);
    return { updatedAt: nowIso, updatedBy, rowCount: 1 };
  }

  if (!spreadsheetId) {
    throw new Error('ยังไม่ได้เชื่อมต่อ Google Sheets ฐานข้อมูลหลัก');
  }

  const metaMap = options?.displayMetaMap || {};

  // 1. Read existing tab or create it cleanly on first save
  let existingRows: any[][] = [];
  let tabExists = false;
  try {
    const existingRes = await gasRequest(spreadsheetId, 'getData', HIRED_RATE_CONFIG_TAB_NAME);
    existingRows = Array.isArray(existingRes?.values) ? existingRes.values : [];
    tabExists = existingRows.length > 0;
  } catch {
    tabExists = false;
  }

  if (!tabExists) {
    try {
      await gasRequest(spreadsheetId, 'addSheet', HIRED_RATE_CONFIG_TAB_NAME);
    } catch {
      // Tab may already exist with 0 rows
    }
    await gasRequest(
      spreadsheetId,
      'appendRow',
      HIRED_RATE_CONFIG_TAB_NAME,
      undefined,
      HIRED_RATE_CONFIG_HEADERS
    );
    existingRows = [HIRED_RATE_CONFIG_HEADERS];
  } else if (String(existingRows[0]?.[0] ?? '').trim().toLowerCase() !== 'recordtype') {
    await gasRequest(
      spreadsheetId,
      'updateRow',
      HIRED_RATE_CONFIG_TAB_NAME,
      1,
      HIRED_RATE_CONFIG_HEADERS
    );
  }

  // 2. Build desired rows map keyed by `${recordType}::${targetKey}`
  const desiredMap = new Map<string, any[]>();

  desiredMap.set('global::global', [
    'global',
    'global',
    'ค่าเริ่มต้นกลาง (Global)',
    '',
    Number(config.globalRatePerPack) || 0,
    config.globalWhtPercent === 1 || config.globalWhtPercent === 3 ? config.globalWhtPercent : 0,
    nowIso,
    updatedBy,
  ]);

  const driverKeys = Array.from(
    new Set([...Object.keys(config.driverRates || {}), ...Object.keys(config.driverWht || {})])
  ).sort((a, b) => a.localeCompare(b, 'th'));

  for (const key of driverKeys) {
    const cleanKey = key.trim();
    if (!cleanKey) continue;
    const hasRate = Object.prototype.hasOwnProperty.call(config.driverRates, key);
    const hasWht = Object.prototype.hasOwnProperty.call(config.driverWht, key);
    if (!hasRate && !hasWht) continue;
    const meta = metaMap[cleanKey] || metaMap[key];
    desiredMap.set(`driver::${cleanKey}`, [
      'driver',
      cleanKey,
      (meta?.displayName || cleanKey).trim(),
      (meta?.plateNumber || '').trim(),
      hasRate ? Number(config.driverRates[key]) || 0 : '',
      hasWht ? config.driverWht[key] : '',
      nowIso,
      updatedBy,
    ]);
  }

  const rowKeys = Object.keys(config.rowRateOverrides || {}).sort();
  for (const uid of rowKeys) {
    const cleanUid = uid.trim();
    if (!cleanUid) continue;
    const meta = metaMap[cleanUid] || metaMap[uid];
    desiredMap.set(`row::${cleanUid}`, [
      'row',
      cleanUid,
      (meta?.displayName || cleanUid).trim(),
      (meta?.plateNumber || '').trim(),
      Number(config.rowRateOverrides[uid]) || 0,
      '',
      nowIso,
      updatedBy,
    ]);
  }

  const skuSizes: Array<'350ml' | '600ml' | '1500ml'> = ['350ml', '600ml', '1500ml'];
  for (const sizeKey of skuSizes) {
    const productRef = String(config.skuMapping?.[sizeKey] || '').trim();
    if (!productRef) continue;
    const meta = metaMap[`sku::${sizeKey}`];
    desiredMap.set(`sku::${sizeKey}`, [
      'sku',
      sizeKey,
      productRef,
      (meta?.plateNumber || meta?.displayName || '').trim(),
      '',
      '',
      nowIso,
      updatedBy,
    ]);
  }

  // 3. Diff existing sheet rows against desired rows
  const existingKeyToRow = new Map<string, { rowIndex: number; row: any[] }>();
  const duplicateRowIndices: number[] = [];

  for (let i = 1; i < existingRows.length; i++) {
    const row = existingRows[i];
    if (!Array.isArray(row)) continue;
    const recordType = String(row[0] ?? '').trim().toLowerCase();
    const targetKey = String(row[1] ?? '').trim();
    const compositeKey = `${recordType}::${targetKey}`;
    if (!recordType || !targetKey || existingKeyToRow.has(compositeKey)) {
      duplicateRowIndices.push(i + 1);
      continue;
    }
    existingKeyToRow.set(compositeKey, { rowIndex: i + 1, row });
  }

  const updateRowIndices: number[] = [];
  const updateRowsData: any[][] = [];
  const appendRowsData: any[][] = [];
  const deleteRowIndices: number[] = [...duplicateRowIndices];

  const isCellSame = (a: unknown, b: unknown): boolean => String(a ?? '').trim() === String(b ?? '').trim();

  for (const [compositeKey, desiredRow] of desiredMap.entries()) {
    const existing = existingKeyToRow.get(compositeKey);
    if (!existing) {
      appendRowsData.push(desiredRow);
      continue;
    }
    const prev = existing.row;
    const unchanged =
      compositeKey !== 'global::global' &&
      isCellSame(prev[2], desiredRow[2]) &&
      isCellSame(prev[3], desiredRow[3]) &&
      isCellSame(prev[4], desiredRow[4]) &&
      isCellSame(prev[5], desiredRow[5]);

    if (!unchanged) {
      updateRowIndices.push(existing.rowIndex);
      updateRowsData.push(desiredRow);
    }
  }

  for (const [compositeKey, existing] of existingKeyToRow.entries()) {
    if (!desiredMap.has(compositeKey)) {
      deleteRowIndices.push(existing.rowIndex);
    }
  }

  // 4. Apply updates & deletes together in descending order, then append new rows
  const updatesMap = new Map<number, any[]>();
  for (let i = 0; i < updateRowIndices.length; i++) {
    updatesMap.set(updateRowIndices[i], updateRowsData[i]);
  }
  if (updatesMap.size > 0 || deleteRowIndices.length > 0) {
    await applyRowMutationsDescending(
      spreadsheetId,
      HIRED_RATE_CONFIG_TAB_NAME,
      updatesMap,
      deleteRowIndices
    );
  }

  if (appendRowsData.length > 0) {
    await appendRowsChunked(spreadsheetId, HIRED_RATE_CONFIG_TAB_NAME, appendRowsData);
  }

  return {
    updatedAt: nowIso,
    updatedBy,
    rowCount: desiredMap.size,
  };
};

// ============================================================================
// HiredTransferSlips — Transfer Slips for Hired Vehicles (Google Sheets + Drive)
// ============================================================================

export const HIRED_TRANSFER_SLIPS_HEADERS = [
  'id',
  'workDate',
  'driverName',
  'note',
  'fileId',
  'imageUrl',
  'webViewLink',
  'uploadedAt',
  'uploadedBy',
  'category',
];

export function normalizeHiredTransferSlipCategory(raw: unknown): HiredTransferSlipCategory {
  const s = String(raw ?? '').trim().toLowerCase();
  if (s === 'cash_sales' || s.includes('เซลล์') || s.includes('sales')) {
    return 'cash_sales';
  }
  if (s === 'paper_fee' || s.includes('กระดาษ') || s.includes('paper')) {
    return 'paper_fee';
  }
  if (s === 'other' || s.includes('อื่นๆ') || s.includes('อื่น')) {
    return 'other';
  }
  return 'cash_online';
}

function serializeHiredTransferSlipRow(slip: HiredTransferSlip): any[] {
  const cleanWorkDate = normalizeSheetsPlanDate(slip.workDate);
  return [
    slip.id,
    cleanWorkDate ? `'${cleanWorkDate}` : '',
    slip.driverName || '',
    slip.note || '',
    slip.fileId || '',
    slip.imageUrl || '',
    slip.webViewLink || '',
    slip.uploadedAt || new Date().toISOString(),
    slip.uploadedBy || '',
    normalizeHiredTransferSlipCategory(slip.category),
  ];
}

export const parseHiredTransferSlips = (values: any[]): HiredTransferSlip[] => {
  if (!Array.isArray(values) || values.length <= 1) return [];
  const result: HiredTransferSlip[] = [];
  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    if (!Array.isArray(row)) continue;
    const id = String(row[0] ?? '').trim();
    const workDate = normalizeSheetsPlanDate(row[1]);
    const fileId = String(row[4] ?? '').trim();
    const imageUrl = String(row[5] ?? '').trim();
    if (!id && !imageUrl && !fileId) continue;

    result.push({
      id: id || `slip_row_${i + 1}`,
      workDate: workDate || '',
      category: normalizeHiredTransferSlipCategory(row[9]),
      driverName: String(row[2] ?? '').trim(),
      note: String(row[3] ?? '').trim(),
      fileId,
      imageUrl:
        imageUrl ||
        (fileId ? `https://lh3.googleusercontent.com/d/${fileId}=s1400` : ''),
      webViewLink:
        String(row[6] ?? '').trim() ||
        (fileId ? `https://drive.google.com/file/d/${fileId}/view` : ''),
      uploadedAt: String(row[7] ?? '').trim(),
      uploadedBy: String(row[8] ?? '').trim(),
    });
  }
  return result.sort((a, b) => {
    const dateCmp = b.workDate.localeCompare(a.workDate);
    if (dateCmp !== 0) return dateCmp;
    return b.uploadedAt.localeCompare(a.uploadedAt);
  });
};

/**
 * Fetches HiredTransferSlips records from the main spreadsheet.
 * Never auto-creates the tab on read.
 */
export const fetchHiredTransferSlipsFromSheet = async (
  spreadsheetId: string,
  options?: { forceSheets?: boolean }
): Promise<HiredTransferSlip[]> => {
  if (!options?.forceSheets && (await isSupabaseLogisticsPrimaryActive())) {
    return fetchHiredTransferSlipsFromSupabase();
  }
  if (!spreadsheetId) return [];
  try {
    const res = await gasRequest(spreadsheetId, 'getData', HIRED_TRANSFER_SLIPS_TAB_NAME);
    const values = res?.values || [];
    if (!Array.isArray(values) || values.length <= 1) return [];
    return parseHiredTransferSlips(values);
  } catch {
    return [];
  }
};

async function ensureHiredTransferSlipsTabReady(spreadsheetId: string): Promise<any[]> {
  let existingRows: any[] = [];
  try {
    const res = await gasRequest(spreadsheetId, 'getData', HIRED_TRANSFER_SLIPS_TAB_NAME);
    existingRows = Array.isArray(res?.values) ? res.values : [];
  } catch {
    existingRows = [];
  }

  if (existingRows.length === 0) {
    try {
      await gasRequest(
        spreadsheetId,
        'createSheet',
        HIRED_TRANSFER_SLIPS_TAB_NAME,
        undefined,
        HIRED_TRANSFER_SLIPS_HEADERS
      );
    } catch {
      await gasRequest(
        spreadsheetId,
        'appendRow',
        HIRED_TRANSFER_SLIPS_TAB_NAME,
        undefined,
        HIRED_TRANSFER_SLIPS_HEADERS
      );
    }
    return [HIRED_TRANSFER_SLIPS_HEADERS];
  }

  // Upgrade legacy 9-column header row to include column J ('category')
  const headerRow = Array.isArray(existingRows[0]) ? existingRows[0] : [];
  if (headerRow.length < HIRED_TRANSFER_SLIPS_HEADERS.length) {
    try {
      await gasRequest(
        spreadsheetId,
        'updateRow',
        HIRED_TRANSFER_SLIPS_TAB_NAME,
        1,
        HIRED_TRANSFER_SLIPS_HEADERS
      );
      existingRows[0] = HIRED_TRANSFER_SLIPS_HEADERS;
    } catch {
      // Non-fatal: row serialization still writes column J cleanly
    }
  }
  return existingRows;
}

export const appendHiredTransferSlipsToSheet = async (
  spreadsheetId: string,
  slips: HiredTransferSlip[]
): Promise<void> => {
  if (slips.length === 0) return;
  if (await isSupabaseLogisticsPrimaryActive()) {
    await upsertHiredTransferSlipsBatchToSupabase(slips);
    return;
  }
  if (!spreadsheetId) return;
  await ensureHiredTransferSlipsTabReady(spreadsheetId);
  const rowsData = slips.map(serializeHiredTransferSlipRow);
  try {
    await gasRequest(spreadsheetId, 'appendRows', HIRED_TRANSFER_SLIPS_TAB_NAME, undefined, undefined, {
      rowsData,
    });
  } catch {
    for (const row of rowsData) {
      await gasRequest(spreadsheetId, 'appendRow', HIRED_TRANSFER_SLIPS_TAB_NAME, undefined, row);
    }
  }
};

export const updateHiredTransferSlipInSheet = async (
  spreadsheetId: string,
  slip: HiredTransferSlip
): Promise<void> => {
  if (await isSupabaseLogisticsPrimaryActive()) {
    await upsertHiredTransferSlipToSupabase(slip);
    return;
  }
  if (!spreadsheetId) return;
  const existingRows = await ensureHiredTransferSlipsTabReady(spreadsheetId);
  const rowIndex = existingRows.findIndex(
    (row, idx) => idx >= 1 && Array.isArray(row) && String(row[0] ?? '').trim() === slip.id
  );
  const serialized = serializeHiredTransferSlipRow(slip);
  if (rowIndex >= 1) {
    await gasRequest(
      spreadsheetId,
      'updateRow',
      HIRED_TRANSFER_SLIPS_TAB_NAME,
      rowIndex + 1,
      serialized
    );
  } else {
    await gasRequest(spreadsheetId, 'appendRow', HIRED_TRANSFER_SLIPS_TAB_NAME, undefined, serialized);
  }
};

export const deleteHiredTransferSlipFromSheet = async (
  spreadsheetId: string,
  slipId: string
): Promise<void> => {
  if (!slipId) return;
  if (await isSupabaseLogisticsPrimaryActive()) {
    await deleteHiredTransferSlipFromSupabase(slipId);
    return;
  }
  if (!spreadsheetId) return;
  const res = await gasRequest(spreadsheetId, 'getData', HIRED_TRANSFER_SLIPS_TAB_NAME);
  const existingRows: any[] = Array.isArray(res?.values) ? res.values : [];
  const matchingIndices: number[] = [];
  for (let i = 1; i < existingRows.length; i++) {
    const row = existingRows[i];
    if (Array.isArray(row) && String(row[0] ?? '').trim() === slipId) {
      matchingIndices.push(i + 1);
    }
  }
  matchingIndices.sort((a, b) => b - a);
  for (const rIdx of matchingIndices) {
    await gasRequest(spreadsheetId, 'deleteRow', HIRED_TRANSFER_SLIPS_TAB_NAME, rIdx);
  }
};

// ============================================================================
// OnlineCustomerCases — 2-Tab Customer Case Tracking (Google Sheets)
// ============================================================================

export const ONLINE_CUSTOMER_CASES_HEADERS = [
  'id',
  'caseNumber',
  'tabType',
  'caseDate',
  'platform',
  'orderNumber',
  'note',
  'status',
  'createdAt',
  'createdBy',
  'updatedAt',
  'updatedBy',
  'imageUrls',
];

const VALID_CASE_PLATFORMS: OnlineCustomerCasePlatform[] = [
  'Shopee',
  'Lazada',
  'Tiktok',
  'LineOA',
  'Thaimart',
];

const VALID_CASE_STATUSES: OnlineCustomerCaseStatus[] = [
  'กำลังแก้ไข',
  'แก้ไขสำเร็จ',
  'หลุดส่ง',
  'ขนส่งไม่โทร',
  'ลูกค้าไม่พอใจ',
];

function sanitizeCasePlatform(raw: unknown): OnlineCustomerCasePlatform {
  const s = String(raw ?? '').replace(/^'+/, '').trim();
  const matched = VALID_CASE_PLATFORMS.find((p) => p.toLowerCase() === s.toLowerCase());
  return matched || 'Shopee';
}

function isActionableCaseTab(tabType: OnlineCustomerCaseTabType): boolean {
  return tabType === 'pending_fix' || tabType === 'complaint';
}

function sanitizeCaseStatus(raw: unknown, tabType: OnlineCustomerCaseTabType): OnlineCustomerCaseStatus | '' {
  const s = String(raw ?? '').replace(/^'+/, '').trim();
  const matched = VALID_CASE_STATUSES.find((st) => st === s);
  if (matched) return matched;
  return isActionableCaseTab(tabType) ? 'กำลังแก้ไข' : '';
}

function serializeOnlineCustomerCaseRow(item: OnlineCustomerCase): any[] {
  const cleanDate = normalizeSheetsPlanDate(item.caseDate);
  const cleanCaseNo = String(item.caseNumber || '').replace(/^'+/, '').trim();
  const cleanOrderNo = String(item.orderNumber || '').replace(/^'+/, '').trim();
  const nowIso = new Date().toISOString();
  const normalizedTab: OnlineCustomerCaseTabType =
    item.tabType === 'pending_fix'
      ? 'pending_fix'
      : item.tabType === 'complaint'
      ? 'complaint'
      : 'daily';
  return [
    item.id,
    cleanCaseNo ? `'${cleanCaseNo}` : '',
    normalizedTab,
    cleanDate ? `'${cleanDate}` : '',
    item.platform || 'Shopee',
    cleanOrderNo ? `'${cleanOrderNo}` : '',
    item.note || '',
    isActionableCaseTab(normalizedTab) ? item.status || 'กำลังแก้ไข' : '',
    item.createdAt || nowIso,
    item.createdBy || '',
    item.updatedAt || nowIso,
    item.updatedBy || item.createdBy || '',
    JSON.stringify(
      (Array.isArray(item.imageUrls) ? item.imageUrls : [])
        .map((u) => String(u || '').trim())
        .filter(Boolean)
        .slice(0, 3)
    ),
  ];
}

export const parseOnlineCustomerCases = (values: any[]): OnlineCustomerCase[] => {
  if (!Array.isArray(values) || values.length <= 1) return [];
  const result: OnlineCustomerCase[] = [];
  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    if (!Array.isArray(row)) continue;
    const id = String(row[0] ?? '').replace(/^'+/, '').trim();
    const caseNumber = String(row[1] ?? '').replace(/^'+/, '').trim();
    const orderNumber = String(row[5] ?? '').replace(/^'+/, '').trim();
    const note = String(row[6] ?? '').trim();
    if (!id && !caseNumber && !orderNumber && !note) continue;

    const rawTab = String(row[2] ?? '').replace(/^'+/, '').trim().toLowerCase();
    const tabType: OnlineCustomerCaseTabType =
      rawTab === 'pending_fix' || rawTab === 'pending' || rawTab === 'ปัญหาที่ต้องแก้'
        ? 'pending_fix'
        : rawTab === 'complaint' || rawTab === 'complaints' || rawTab === 'เรื่องร้องเรียน'
        ? 'complaint'
        : 'daily';
    const caseDate = normalizeSheetsPlanDate(row[3]);

    result.push({
      id: id || `case_row_${i + 1}`,
      caseNumber,
      tabType,
      caseDate,
      platform: sanitizeCasePlatform(row[4]),
      orderNumber,
      note,
      status: sanitizeCaseStatus(row[7], tabType),
      imageUrls: (() => {
        const raw = String(row[12] ?? '').replace(/^'+/, '').trim();
        if (!raw) return [];
        if (raw.startsWith('[')) {
          try {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
              return parsed
                .map((u) => String(u || '').trim())
                .filter(Boolean)
                .slice(0, 3);
            }
          } catch {
            return [];
          }
        }
        return raw
          .split(/[\n|,]+/)
          .map((u) => u.trim())
          .filter(Boolean)
          .slice(0, 3);
      })(),
      createdAt: String(row[8] ?? '').trim(),
      createdBy: String(row[9] ?? '').trim(),
      updatedAt: String(row[10] ?? '').trim(),
      updatedBy: String(row[11] ?? '').trim(),
    });
  }

  return result.sort((a, b) => {
    const dCmp = b.caseDate.localeCompare(a.caseDate);
    if (dCmp !== 0) return dCmp;
    const nCmp = b.caseNumber.localeCompare(a.caseNumber);
    if (nCmp !== 0) return nCmp;
    return b.createdAt.localeCompare(a.createdAt);
  });
};

const readyOnlineCustomerCasesSpreadsheets = new Set<string>();

/**
 * Fetches OnlineCustomerCases from the main spreadsheet.
 * Never auto-creates the tab on read.
 */
export const fetchOnlineCustomerCasesFromSheet = async (
  spreadsheetId: string,
  options?: { forceSheets?: boolean }
): Promise<OnlineCustomerCase[]> => {
  if (!options?.forceSheets && (await isSupabaseOnlineOpsPrimaryActive())) {
    return await fetchOnlineCustomerCasesFromSupabase();
  }
  if (!spreadsheetId) return [];
  try {
    const res = await gasRequest(spreadsheetId, 'getData', ONLINE_CUSTOMER_CASES_TAB_NAME);
    const values = res?.values || [];
    if (Array.isArray(values) && values.length > 0) {
      readyOnlineCustomerCasesSpreadsheets.add(spreadsheetId);
    }
    if (!Array.isArray(values) || values.length <= 1) return [];
    return parseOnlineCustomerCases(values);
  } catch {
    return [];
  }
};

async function ensureOnlineCustomerCasesTabReady(spreadsheetId: string): Promise<any[]> {
  let existingRows: any[] = [];
  try {
    const res = await gasRequest(spreadsheetId, 'getData', ONLINE_CUSTOMER_CASES_TAB_NAME);
    existingRows = Array.isArray(res?.values) ? res.values : [];
  } catch {
    existingRows = [];
  }

  if (existingRows.length === 0) {
    try {
      await gasRequest(
        spreadsheetId,
        'createSheet',
        ONLINE_CUSTOMER_CASES_TAB_NAME,
        undefined,
        ONLINE_CUSTOMER_CASES_HEADERS
      );
    } catch {
      await gasRequest(
        spreadsheetId,
        'appendRow',
        ONLINE_CUSTOMER_CASES_TAB_NAME,
        undefined,
        ONLINE_CUSTOMER_CASES_HEADERS
      );
    }
    readyOnlineCustomerCasesSpreadsheets.add(spreadsheetId);
    return [ONLINE_CUSTOMER_CASES_HEADERS];
  }
  readyOnlineCustomerCasesSpreadsheets.add(spreadsheetId);
  return existingRows;
}

export const appendOnlineCustomerCaseToSheet = async (
  spreadsheetId: string,
  item: OnlineCustomerCase
): Promise<void> => {
  if (await isSupabaseOnlineOpsPrimaryActive()) {
    await upsertOnlineCustomerCaseToSupabase(item);
    return;
  }
  if (!spreadsheetId) return;
  const serialized = serializeOnlineCustomerCaseRow(item);

  if (readyOnlineCustomerCasesSpreadsheets.has(spreadsheetId)) {
    try {
      await gasRequest(
        spreadsheetId,
        'appendRow',
        ONLINE_CUSTOMER_CASES_TAB_NAME,
        undefined,
        serialized
      );
      return;
    } catch {
      readyOnlineCustomerCasesSpreadsheets.delete(spreadsheetId);
      await ensureOnlineCustomerCasesTabReady(spreadsheetId);
      await gasRequest(
        spreadsheetId,
        'appendRow',
        ONLINE_CUSTOMER_CASES_TAB_NAME,
        undefined,
        serialized
      );
      return;
    }
  }

  await ensureOnlineCustomerCasesTabReady(spreadsheetId);
  await gasRequest(spreadsheetId, 'appendRow', ONLINE_CUSTOMER_CASES_TAB_NAME, undefined, serialized);
};

export const updateOnlineCustomerCaseInSheet = async (
  spreadsheetId: string,
  item: OnlineCustomerCase
): Promise<void> => {
  if (await isSupabaseOnlineOpsPrimaryActive()) {
    await upsertOnlineCustomerCaseToSupabase(item);
    return;
  }
  if (!spreadsheetId) return;
  const existingRows = await ensureOnlineCustomerCasesTabReady(spreadsheetId);
  const rowIndex = existingRows.findIndex(
    (row, idx) => idx >= 1 && Array.isArray(row) && String(row[0] ?? '').replace(/^'+/, '').trim() === item.id
  );
  const serialized = serializeOnlineCustomerCaseRow(item);
  if (rowIndex >= 1) {
    await gasRequest(
      spreadsheetId,
      'updateRow',
      ONLINE_CUSTOMER_CASES_TAB_NAME,
      rowIndex + 1,
      serialized
    );
  } else {
    await gasRequest(spreadsheetId, 'appendRow', ONLINE_CUSTOMER_CASES_TAB_NAME, undefined, serialized);
  }
};

export const deleteOnlineCustomerCaseFromSheet = async (
  spreadsheetId: string,
  caseId: string
): Promise<void> => {
  if (!caseId) return;
  if (await isSupabaseOnlineOpsPrimaryActive()) {
    await deleteOnlineCustomerCaseFromSupabase(caseId);
    return;
  }
  if (!spreadsheetId) return;
  const res = await gasRequest(spreadsheetId, 'getData', ONLINE_CUSTOMER_CASES_TAB_NAME);
  const existingRows: any[] = Array.isArray(res?.values) ? res.values : [];
  const matchingIndices: number[] = [];
  for (let i = 1; i < existingRows.length; i++) {
    const row = existingRows[i];
    if (Array.isArray(row) && String(row[0] ?? '').replace(/^'+/, '').trim() === caseId) {
      matchingIndices.push(i + 1);
    }
  }
  matchingIndices.sort((a, b) => b - a);
  for (const rIdx of matchingIndices) {
    await gasRequest(spreadsheetId, 'deleteRow', ONLINE_CUSTOMER_CASES_TAB_NAME, rIdx);
  }
};

// ============================================================================
// ONLINE ADDRESS PINS (Central Shared Coordinate Cache in Google Sheets)
// ============================================================================
export const ONLINE_ADDRESS_PINS_HEADERS = [
  'AddressKey',
  'Lat',
  'Lng',
  'FormattedAddress',
  'Approximate',
  'ManualPin',
  'UpdatedAt',
];

export interface OnlineAddressPinRecord {
  addressKey: string;
  lat: number;
  lng: number;
  formattedAddress: string;
  approximate: boolean;
  manualPin: boolean;
  updatedAt: string;
  sheetsRowIndex?: number;
}

const readyOnlineAddressPinsSpreadsheets = new Set<string>();

async function ensureOnlineAddressPinsTabReady(spreadsheetId: string): Promise<any[]> {
  let existingRows: any[] = [];
  try {
    const res = await gasRequest(spreadsheetId, 'getData', ONLINE_ADDRESS_PINS_TAB_NAME);
    existingRows = Array.isArray(res?.values) ? res.values : [];
  } catch {
    existingRows = [];
  }

  if (existingRows.length === 0) {
    try {
      await gasRequest(
        spreadsheetId,
        'createSheet',
        ONLINE_ADDRESS_PINS_TAB_NAME,
        undefined,
        ONLINE_ADDRESS_PINS_HEADERS
      );
    } catch {
      await gasRequest(
        spreadsheetId,
        'appendRow',
        ONLINE_ADDRESS_PINS_TAB_NAME,
        undefined,
        ONLINE_ADDRESS_PINS_HEADERS
      );
    }
    readyOnlineAddressPinsSpreadsheets.add(spreadsheetId);
    return [ONLINE_ADDRESS_PINS_HEADERS];
  }

  readyOnlineAddressPinsSpreadsheets.add(spreadsheetId);
  return existingRows;
}

export const fetchOnlineAddressPinsFromSheet = async (
  spreadsheetId: string,
  options?: { forceSheets?: boolean }
): Promise<OnlineAddressPinRecord[]> => {
  if (!options?.forceSheets && (await isSupabaseOnlineOpsPrimaryActive())) {
    return await fetchOnlineAddressPinsFromSupabase();
  }
  if (!spreadsheetId) return [];
  try {
    const res = await gasRequest(spreadsheetId, 'getData', ONLINE_ADDRESS_PINS_TAB_NAME);
    const values: any[][] = Array.isArray(res?.values) ? res.values : [];
    if (values.length > 0) {
      readyOnlineAddressPinsSpreadsheets.add(spreadsheetId);
    }
    if (values.length <= 1) return [];

    const records: OnlineAddressPinRecord[] = [];
    for (let i = 1; i < values.length; i++) {
      const r = values[i] || [];
      const addressKey = String(r[0] ?? '').replace(/^'+/, '').trim();
      const lat = Number(String(r[1] ?? '').replace(/^'+/, '').trim());
      const lng = Number(String(r[2] ?? '').replace(/^'+/, '').trim());
      if (!addressKey || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      if (lat < -90 || lat > 90 || lng < -180 || lng > 180) continue;

      records.push({
        addressKey,
        lat,
        lng,
        formattedAddress: String(r[3] ?? '').replace(/^'+/, '').trim(),
        approximate: String(r[4] ?? '').toLowerCase() === 'true',
        manualPin: String(r[5] ?? '').toLowerCase() === 'true',
        updatedAt: String(r[6] ?? '').replace(/^'+/, '').trim(),
        sheetsRowIndex: i + 1,
      });
    }
    return records;
  } catch {
    return [];
  }
};

export const upsertOnlineAddressPinsToSheet = async (
  spreadsheetId: string,
  pins: Array<{
    addressKey: string;
    lat: number;
    lng: number;
    formattedAddress: string;
    approximate: boolean;
    manualPin?: boolean;
  }>
): Promise<number> => {
  if (pins.length === 0) return 0;
  if (await isSupabaseOnlineOpsPrimaryActive()) {
    return await upsertOnlineAddressPinsToSupabase(pins);
  }
  if (!spreadsheetId) return 0;

  const validPins = pins.filter(
    (p) =>
      p.addressKey &&
      Number.isFinite(p.lat) &&
      Number.isFinite(p.lng) &&
      p.lat >= -90 &&
      p.lat <= 90 &&
      p.lng >= -180 &&
      p.lng <= 180
  );
  if (validPins.length === 0) return 0;

  const existingRows = await ensureOnlineAddressPinsTabReady(spreadsheetId);
  const existingMap = new Map<
    string,
    { rowIndex: number; lat: number; lng: number; manualPin: boolean; approximate: boolean }
  >();

  for (let i = 1; i < existingRows.length; i++) {
    const r = existingRows[i] || [];
    const key = String(r[0] ?? '').replace(/^'+/, '').trim();
    if (!key) continue;
    existingMap.set(key, {
      rowIndex: i + 1,
      lat: Number(r[1]),
      lng: Number(r[2]),
      approximate: String(r[4] ?? '').toLowerCase() === 'true',
      manualPin: String(r[5] ?? '').toLowerCase() === 'true',
    });
  }

  const nowStr = new Date().toLocaleString('th-TH');
  const updateIndices: number[] = [];
  const updateData: any[][] = [];
  const appendData: any[][] = [];

  for (const p of validPins) {
    const key = p.addressKey.trim();
    const prev = existingMap.get(key);
    const isManual = Boolean(p.manualPin);

    // Never overwrite a human-verified manualPin with an automatic geocode result
    if (prev && prev.manualPin && !isManual) {
      continue;
    }

    const rowValues = [
      formatSheetsTextCell(key),
      Number(p.lat.toFixed(7)),
      Number(p.lng.toFixed(7)),
      formatSheetsTextCell((p.formattedAddress || '').slice(0, 300)),
      p.approximate ? 'true' : 'false',
      isManual ? 'true' : 'false',
      nowStr,
    ];

    if (prev) {
      const moved =
        Math.abs(prev.lat - p.lat) > 0.000005 ||
        Math.abs(prev.lng - p.lng) > 0.000005 ||
        prev.manualPin !== isManual ||
        prev.approximate !== p.approximate;
      if (moved) {
        updateIndices.push(prev.rowIndex);
        updateData.push(rowValues);
      }
    } else {
      appendData.push(rowValues);
      existingMap.set(key, {
        rowIndex: -1,
        lat: p.lat,
        lng: p.lng,
        approximate: p.approximate,
        manualPin: isManual,
      });
    }
  }

  if (updateIndices.length > 0) {
    await updateRowsChunked(spreadsheetId, ONLINE_ADDRESS_PINS_TAB_NAME, updateIndices, updateData);
  }
  if (appendData.length > 0) {
    await appendRowsChunked(spreadsheetId, ONLINE_ADDRESS_PINS_TAB_NAME, appendData);
  }

  return updateIndices.length + appendData.length;
};

export const deleteOnlineAddressPinFromSheet = async (
  spreadsheetId: string,
  addressKey: string
): Promise<void> => {
  if (!addressKey) return;
  if (await isSupabaseOnlineOpsPrimaryActive()) {
    await deleteOnlineAddressPinFromSupabase(addressKey);
    return;
  }
  if (!spreadsheetId) return;
  try {
    const res = await gasRequest(spreadsheetId, 'getData', ONLINE_ADDRESS_PINS_TAB_NAME);
    const existingRows: any[] = Array.isArray(res?.values) ? res.values : [];
    const matchingIndices: number[] = [];
    for (let i = 1; i < existingRows.length; i++) {
      const row = existingRows[i];
      if (Array.isArray(row) && String(row[0] ?? '').replace(/^'+/, '').trim() === addressKey.trim()) {
        matchingIndices.push(i + 1);
      }
    }
    matchingIndices.sort((a, b) => b - a);
    for (const rIdx of matchingIndices) {
      await gasRequest(spreadsheetId, 'deleteRow', ONLINE_ADDRESS_PINS_TAB_NAME, rIdx);
    }
  } catch {
    // ignore if tab doesn't exist yet
  }
};

// =========================================================================
// ONLINE TAX INVOICES (SHOPEE TAX INVOICE MATCHING) — TAB: OnlineTaxInvoices
// =========================================================================

const ONLINE_TAX_INVOICES_HEADERS = [
  'หมายเลขคำสั่งซื้อ',
  'ประเภทใบกำกับภาษี',
  'ชื่อผู้ซื้อ/บริษัท',
  'เลขประจำตัวผู้เสียภาษี',
  'ประเภทสาขา',
  'ชื่อสาขา',
  'รหัสสาขา',
  'ที่อยู่ใบกำกับภาษีเต็มรูป',
  'รายละเอียดที่อยู่',
  'แขวง/ตำบล',
  'เขต/อำเภอ',
  'จังหวัด',
  'รหัสไปรษณีย์',
  'เบอร์โทรออกใบกำกับภาษี',
  'เบอร์โทรผู้รับ',
  'ชื่อผู้รับ',
  'อีเมลรับใบกำกับภาษี',
  'บันทึกผู้ขาย',
  'หมายเหตุจากผู้ซื้อ',
  'สถานะคำสั่งซื้อ',
  'ชื่อผู้ใช้ผู้ซื้อ',
  'วันที่สั่งซื้อ',
  'เวลาชำระเงิน',
  'ช่องทางชำระเงิน',
  'ค่าสินค้าที่ผู้ซื้อชำระ',
  'ค่าจัดส่งที่ผู้ซื้อชำระ',
  'จำนวนเงินทั้งหมด',
  'ส่วนลดJSON',
  'รายการสินค้าJSON',
  'ชื่อไฟล์ต้นทาง',
  'อัปเดตล่าสุด',
];

async function ensureOnlineTaxInvoicesTabReady(spreadsheetId: string): Promise<any[][]> {
  let existingRows: any[][] = [];
  try {
    const res = await gasRequest(spreadsheetId, 'getData', ONLINE_TAX_INVOICES_TAB_NAME);
    existingRows = Array.isArray(res?.values) ? res.values : [];
  } catch {
    existingRows = [];
  }

  if (existingRows.length === 0) {
    try {
      await gasRequest(
        spreadsheetId,
        'createSheet',
        ONLINE_TAX_INVOICES_TAB_NAME,
        undefined,
        ONLINE_TAX_INVOICES_HEADERS
      );
    } catch {
      await gasRequest(
        spreadsheetId,
        'appendRow',
        ONLINE_TAX_INVOICES_TAB_NAME,
        undefined,
        ONLINE_TAX_INVOICES_HEADERS
      );
    }
    return [ONLINE_TAX_INVOICES_HEADERS];
  }

  return existingRows;
}

const stripLeadingQuote = (val: unknown): string => String(val ?? '').replace(/^'+/, '').trim();

const parseOnlineTaxInvoicesRows = (values: any[][]): ShopeeTaxInvoiceRecord[] => {
  if (!Array.isArray(values) || values.length <= 1) return [];
  const records: ShopeeTaxInvoiceRecord[] = [];

  for (let i = 1; i < values.length; i++) {
    const r = values[i] || [];
    const orderNumber = normalizeShopeeOrderNumber(r[0]);
    if (!orderNumber) continue;

    let discounts = {
      shopeeDiscount: 0,
      sellerVoucher: 0,
      shopeeVoucher: 0,
      coinsDiscount: 0,
    };
    const rawDiscounts = stripLeadingQuote(r[27]);
    if (rawDiscounts) {
      try {
        const parsed = JSON.parse(rawDiscounts);
        if (parsed && typeof parsed === 'object') {
          discounts = {
            shopeeDiscount: parseMoneyNumber(parsed.shopeeDiscount),
            sellerVoucher: parseMoneyNumber(parsed.sellerVoucher),
            shopeeVoucher: parseMoneyNumber(parsed.shopeeVoucher),
            coinsDiscount: parseMoneyNumber(parsed.coinsDiscount),
          };
        }
      } catch {
        // ignore malformed json
      }
    }

    let items: ShopeeTaxInvoiceItem[] = [];
    const rawItems = stripLeadingQuote(r[28]);
    if (rawItems) {
      try {
        const parsed = JSON.parse(rawItems);
        if (Array.isArray(parsed)) {
          items = parsed.map((it: any) => ({
            sku: String(it?.sku || ''),
            productName: String(it?.productName || ''),
            variation: String(it?.variation || ''),
            quantity: Math.max(1, Number(it?.quantity) || 1),
            unitPrice: parseMoneyNumber(it?.unitPrice),
            netPrice: parseMoneyNumber(it?.netPrice),
          }));
        }
      } catch {
        items = [];
      }
    }

    records.push({
      orderNumber,
      taxType: stripLeadingQuote(r[1]) || 'Personal',
      invoiceName: stripLeadingQuote(r[2]),
      taxId: normalizeThaiTaxId(r[3]),
      branchType: stripLeadingQuote(r[4]),
      branchName: stripLeadingQuote(r[5]),
      branchCode: normalizeBranchCode(r[6]),
      fullTaxAddress: stripLeadingQuote(r[7]),
      addressDetail: stripLeadingQuote(r[8]),
      subDistrict: stripLeadingQuote(r[9]),
      district: stripLeadingQuote(r[10]),
      province: stripLeadingQuote(r[11]),
      postalCode: stripLeadingQuote(r[12]),
      taxPhone: normalizeShopeePhone(r[13]),
      recipientPhone: normalizeShopeePhone(r[14]),
      recipientName: stripLeadingQuote(r[15]),
      email: stripLeadingQuote(r[16]),
      sellerNote: stripLeadingQuote(r[17]),
      buyerNote: stripLeadingQuote(r[18]),
      orderStatus: stripLeadingQuote(r[19]),
      buyerUsername: stripLeadingQuote(r[20]),
      orderDate: stripLeadingQuote(r[21]),
      paidTime: stripLeadingQuote(r[22]),
      paymentMethod: stripLeadingQuote(r[23]),
      buyerPaidProductAmount: parseMoneyNumber(r[24]),
      buyerPaidShipping: parseMoneyNumber(r[25]),
      grandTotalAmount: parseMoneyNumber(r[26]),
      shopeeDiscount: discounts.shopeeDiscount,
      sellerVoucher: discounts.sellerVoucher,
      shopeeVoucher: discounts.shopeeVoucher,
      coinsDiscount: discounts.coinsDiscount,
      items,
      sourceFileName: stripLeadingQuote(r[29]),
      uploadedAt: stripLeadingQuote(r[30]),
      sheetsRowIndex: i + 1,
    });
  }

  return records;
};

const serializeOnlineTaxInvoiceRow = (rec: ShopeeTaxInvoiceRecord, updatedAt: string): any[] => [
  formatSheetsTextCell(normalizeShopeeOrderNumber(rec.orderNumber)),
  rec.taxType || 'Personal',
  rec.invoiceName || '',
  formatSheetsTextCell(rec.taxId),
  rec.branchType || '',
  rec.branchName || '',
  formatSheetsTextCell(rec.branchCode),
  rec.fullTaxAddress || '',
  rec.addressDetail || '',
  rec.subDistrict || '',
  rec.district || '',
  rec.province || '',
  formatSheetsTextCell(rec.postalCode),
  formatSheetsTextCell(rec.taxPhone),
  formatSheetsTextCell(rec.recipientPhone),
  rec.recipientName || '',
  rec.email || '',
  rec.sellerNote || '',
  rec.buyerNote || '',
  rec.orderStatus || '',
  rec.buyerUsername || '',
  formatSheetsTextCell(rec.orderDate),
  formatSheetsTextCell(rec.paidTime),
  rec.paymentMethod || '',
  Number(rec.buyerPaidProductAmount) || 0,
  Number(rec.buyerPaidShipping) || 0,
  Number(rec.grandTotalAmount) || 0,
  JSON.stringify({
    shopeeDiscount: Number(rec.shopeeDiscount) || 0,
    sellerVoucher: Number(rec.sellerVoucher) || 0,
    shopeeVoucher: Number(rec.shopeeVoucher) || 0,
    coinsDiscount: Number(rec.coinsDiscount) || 0,
  }),
  JSON.stringify(Array.isArray(rec.items) ? rec.items : []),
  rec.sourceFileName || '',
  updatedAt,
];

export const fetchOnlineTaxInvoicesFromSheet = async (
  spreadsheetId: string,
  options?: { forceSheets?: boolean }
): Promise<ShopeeTaxInvoiceRecord[]> => {
  if (!options?.forceSheets && (await isSupabaseOnlineOpsPrimaryActive())) {
    return await fetchOnlineTaxInvoicesFromSupabase();
  }
  if (!spreadsheetId) return [];
  try {
    const res = await gasRequest(spreadsheetId, 'getData', ONLINE_TAX_INVOICES_TAB_NAME);
    const values: any[][] = Array.isArray(res?.values) ? res.values : [];
    return parseOnlineTaxInvoicesRows(values);
  } catch (err: any) {
    const msg = String(err?.message || '').toLowerCase();
    if (msg.includes('not found') || msg.includes('sheet') || msg.includes('ไม่พบ')) {
      return [];
    }
    return [];
  }
};

export interface SaveOnlineTaxInvoicesResult {
  addedCount: number;
  updatedCount: number;
}

export const saveOnlineTaxInvoicesBatchToSheet = async (
  spreadsheetId: string,
  records: ShopeeTaxInvoiceRecord[]
): Promise<SaveOnlineTaxInvoicesResult> => {
  if (records.length === 0) {
    return { addedCount: 0, updatedCount: 0 };
  }
  if (await isSupabaseOnlineOpsPrimaryActive()) {
    const res = await upsertOnlineTaxInvoicesBatchToSupabase(records);
    return { addedCount: res.addedCount, updatedCount: res.updatedCount };
  }
  if (!spreadsheetId) {
    return { addedCount: 0, updatedCount: 0 };
  }

  const existingValues = await ensureOnlineTaxInvoicesTabReady(spreadsheetId);
  const existingMap = new Map<string, number>();

  for (let i = 1; i < existingValues.length; i++) {
    const row = existingValues[i] || [];
    const key = normalizeShopeeOrderNumber(row[0]);
    if (key) {
      existingMap.set(key, i + 1); // 1-based Google Sheets row index
    }
  }

  const nowStr = new Date().toLocaleString('th-TH');
  const updateIndices: number[] = [];
  const updateData: any[][] = [];
  const appendData: any[][] = [];
  const seenInBatch = new Set<string>();

  for (const rec of records) {
    const key = normalizeShopeeOrderNumber(rec.orderNumber);
    if (!key || seenInBatch.has(key)) continue;
    seenInBatch.add(key);

    const rowValues = serializeOnlineTaxInvoiceRow({ ...rec, orderNumber: key }, nowStr);
    const existingRowIndex = existingMap.get(key);
    if (existingRowIndex && existingRowIndex >= 2) {
      updateIndices.push(existingRowIndex);
      updateData.push(rowValues);
    } else {
      appendData.push(rowValues);
    }
  }

  if (updateIndices.length > 0) {
    await updateRowsChunked(spreadsheetId, ONLINE_TAX_INVOICES_TAB_NAME, updateIndices, updateData);
  }
  if (appendData.length > 0) {
    await appendRowsChunked(spreadsheetId, ONLINE_TAX_INVOICES_TAB_NAME, appendData);
  }

  return {
    addedCount: appendData.length,
    updatedCount: updateIndices.length,
  };
};

// ============================================================================
// OnlineDeliveryPOD — Driver Proof-of-Delivery Audit Log (Google Sheets + Local Cache)
// ============================================================================

export const ONLINE_DELIVERY_POD_TAB_NAME = 'OnlineDeliveryPOD';
export const ONLINE_DELIVERY_POD_STORAGE_KEY = 'iora_online_delivery_pod_v1';

export const ONLINE_DELIVERY_POD_HEADERS = [
  'ID',
  'PlanDate',
  'OrderNumber',
  'OrderGroupKey',
  'Platform',
  'RecipientName',
  'Phone',
  'Address',
  'District',
  'PostalCode',
  'SkuSummary',
  'Qty350ml',
  'Qty600ml',
  'Qty1500ml',
  'TotalPacks',
  'ItemsSummary',
  'CustomerNote',
  'NeedsTaxInvoice',
  'DriverId',
  'DriverUsername',
  'DriverName',
  'DriverPhone',
  'VehiclePlate',
  'AssignedRoute',
  'Status',
  'StatusLabel',
  'DriverNote',
  'PhotoProductUrl',
  'PhotoReceiptUrl',
  'PhotoLocationUrl',
  'Latitude',
  'Longitude',
  'LocationText',
  'DeliveredAt',
  'DeliveredDateDisplay',
  'DeliveredTimeDisplay',
  'SyncedCompletedJobs',
  'UpdatedAt',
];

export function loadLocalOnlineDeliveryPods(): OnlineDeliveryPodRecord[] {
  try {
    const raw = localStorage.getItem(ONLINE_DELIVERY_POD_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OnlineDeliveryPodRecord[]) : [];
  } catch {
    return [];
  }
}

export function saveLocalOnlineDeliveryPods(pods: OnlineDeliveryPodRecord[]): void {
  try {
    // Keep latest 500 records in local cache to prevent quota overflow
    const trimmed = [...pods]
      .sort((a, b) => (b.deliveredAt || b.updatedAt || '').localeCompare(a.deliveredAt || a.updatedAt || ''))
      .slice(0, 500);
    localStorage.setItem(ONLINE_DELIVERY_POD_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore storage quota errors
  }
}

export function mergeOnlineDeliveryPods(
  remotePods: OnlineDeliveryPodRecord[],
  localPods: OnlineDeliveryPodRecord[],
  options?: { remoteAuthoritative?: boolean }
): OnlineDeliveryPodRecord[] {
  const byKey = new Map<string, OnlineDeliveryPodRecord>();
  const makeKey = (p: OnlineDeliveryPodRecord) =>
    `${String(p.planDate || '').trim()}::${String(p.orderNumber || '').trim().toUpperCase()}`;

  const remoteKeys = new Set<string>();
  for (const p of remotePods) {
    if (!p?.orderNumber) continue;
    remoteKeys.add(makeKey(p));
  }

  for (const p of localPods) {
    if (!p?.orderNumber) continue;
    const key = makeKey(p);
    // When Google Sheets fetch succeeded authoritatively, drop any previously synced local POD
    // (has sheetsRowIndex) that no longer exists in Google Sheets so deleted rows never resurrect.
    if (
      options?.remoteAuthoritative &&
      typeof p.sheetsRowIndex === 'number' &&
      p.sheetsRowIndex >= 2 &&
      !remoteKeys.has(key)
    ) {
      continue;
    }
    byKey.set(key, p);
  }
  for (const p of remotePods) {
    if (!p?.orderNumber) continue;
    const key = makeKey(p);
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, p);
    } else {
      const existingTs = existing.updatedAt || existing.deliveredAt || '';
      const remoteTs = p.updatedAt || p.deliveredAt || '';
      byKey.set(key, remoteTs >= existingTs ? p : { ...p, ...existing, sheetsRowIndex: p.sheetsRowIndex });
    }
  }
  return Array.from(byKey.values()).sort((a, b) =>
    (b.deliveredAt || b.updatedAt || '').localeCompare(a.deliveredAt || a.updatedAt || '')
  );
}

function sanitizePodStatus(raw: unknown): OnlineDeliveryPodStatus {
  const s = String(raw ?? '').replace(/^'+/, '').trim().toLowerCase();
  if (s === 'completed' || s.includes('สำเร็จ')) return 'completed';
  if (s === 'cancelled' || s.includes('ยกเลิก') || s.includes('ตีกลับ')) return 'cancelled';
  return 'deferred';
}

function parseOnlineDeliveryPodRows(values: any[][]): OnlineDeliveryPodRecord[] {
  if (!Array.isArray(values) || values.length <= 1) return [];
  const clean = (v: unknown) => String(v ?? '').replace(/^'+/, '').trim();
  const toNum = (v: unknown): number => {
    const n = Number(String(v ?? '').replace(/,/g, '').trim());
    return Number.isFinite(n) && n > 0 ? n : 0;
  };
  const toCoord = (v: unknown): number | undefined => {
    const s = clean(v);
    if (!s) return undefined;
    const n = Number(s);
    return Number.isFinite(n) ? n : undefined;
  };

  const result: OnlineDeliveryPodRecord[] = [];
  for (let i = 1; i < values.length; i++) {
    const r = values[i];
    if (!Array.isArray(r)) continue;
    const orderNumber = clean(r[2]);
    if (!orderNumber) continue;
    const status = sanitizePodStatus(r[24]);
    const statusLabel =
      clean(r[25]) ||
      (status === 'completed' ? 'จัดส่งสำเร็จ' : status === 'cancelled' ? 'ยกเลิก' : 'เลื่อนส่ง');

    result.push({
      id: clean(r[0]) || `pod_${i + 1}`,
      planDate: normalizeSheetsPlanDate(r[1]),
      orderNumber,
      orderGroupKey: clean(r[3]) || undefined,
      platform: clean(r[4]) || 'ออนไลน์',
      recipientName: clean(r[5]),
      phone: normalizeThaiPhone(clean(r[6])),
      address: clean(r[7]),
      district: clean(r[8]),
      postalCode: clean(r[9]),
      skuSummary: clean(r[10]),
      qty350ml: toNum(r[11]),
      qty600ml: toNum(r[12]),
      qty1500ml: toNum(r[13]),
      totalPacks: toNum(r[14]),
      itemsSummary: clean(r[15]),
      customerNote: clean(r[16]),
      needsTaxInvoice: clean(r[17]).toLowerCase() === 'true' || clean(r[17]) === '1' || clean(r[17]) === 'ขอใบกำกับภาษี',
      driverId: clean(r[18]),
      driverUsername: clean(r[19]),
      driverName: clean(r[20]),
      driverPhone: normalizeThaiPhone(clean(r[21])),
      vehiclePlate: clean(r[22]),
      assignedRoute: clean(r[23]),
      status,
      statusLabel,
      driverNote: clean(r[26]),
      photoProductUrl: clean(r[27]),
      photoReceiptUrl: clean(r[28]),
      photoLocationUrl: clean(r[29]),
      latitude: toCoord(r[30]),
      longitude: toCoord(r[31]),
      locationText: clean(r[32]),
      deliveredAt: clean(r[33]),
      deliveredDateDisplay: clean(r[34]),
      deliveredTimeDisplay: clean(r[35]),
      syncedCompletedJobs: clean(r[36]).toLowerCase() === 'true' || clean(r[36]) === '1',
      updatedAt: clean(r[37]) || clean(r[33]),
      sheetsRowIndex: i + 1,
    });
  }
  return result.sort((a, b) =>
    (b.deliveredAt || b.updatedAt || '').localeCompare(a.deliveredAt || a.updatedAt || '')
  );
}

function serializeOnlineDeliveryPodRow(pod: OnlineDeliveryPodRecord): any[] {
  const cleanDate = normalizeSheetsPlanDate(pod.planDate);
  const cleanOrder = String(pod.orderNumber || '').replace(/^'+/, '').trim();
  const cleanPhone = String(pod.phone || '').replace(/^'+/, '').trim();
  const cleanDriverPhone = String(pod.driverPhone || '').replace(/^'+/, '').trim();
  return [
    pod.id,
    cleanDate ? `'${cleanDate}` : '',
    cleanOrder ? `'${cleanOrder}` : '',
    pod.orderGroupKey ? `'${pod.orderGroupKey}` : '',
    pod.platform || 'ออนไลน์',
    pod.recipientName || '',
    cleanPhone ? `'${cleanPhone}` : '',
    pod.address || '',
    pod.district || '',
    pod.postalCode ? `'${pod.postalCode}` : '',
    pod.skuSummary || '',
    Number(pod.qty350ml) || 0,
    Number(pod.qty600ml) || 0,
    Number(pod.qty1500ml) || 0,
    Number(pod.totalPacks) || 0,
    pod.itemsSummary || '',
    pod.customerNote || '',
    pod.needsTaxInvoice ? 'TRUE' : 'FALSE',
    pod.driverId || '',
    pod.driverUsername || '',
    pod.driverName || '',
    cleanDriverPhone ? `'${cleanDriverPhone}` : '',
    pod.vehiclePlate || '',
    pod.assignedRoute || '',
    pod.status,
    pod.statusLabel || '',
    pod.driverNote || '',
    pod.photoProductUrl || '',
    pod.photoReceiptUrl || '',
    pod.photoLocationUrl || '',
    pod.latitude !== undefined && Number.isFinite(pod.latitude) ? pod.latitude : '',
    pod.longitude !== undefined && Number.isFinite(pod.longitude) ? pod.longitude : '',
    pod.locationText || '',
    pod.deliveredAt || '',
    pod.deliveredDateDisplay ? `'${pod.deliveredDateDisplay}` : '',
    pod.deliveredTimeDisplay ? `'${pod.deliveredTimeDisplay}` : '',
    pod.syncedCompletedJobs ? 'TRUE' : 'FALSE',
    pod.updatedAt || new Date().toISOString(),
  ];
}

async function ensureOnlineDeliveryPodTabReady(spreadsheetId: string): Promise<any[][]> {
  let existingRows: any[][] = [];
  try {
    const res = await gasRequest(spreadsheetId, 'getData', ONLINE_DELIVERY_POD_TAB_NAME);
    existingRows = Array.isArray(res?.values) ? res.values : [];
  } catch {
    existingRows = [];
  }

  if (existingRows.length === 0) {
    try {
      await gasRequest(
        spreadsheetId,
        'createSheet',
        ONLINE_DELIVERY_POD_TAB_NAME,
        undefined,
        ONLINE_DELIVERY_POD_HEADERS
      );
    } catch {
      await gasRequest(
        spreadsheetId,
        'appendRow',
        ONLINE_DELIVERY_POD_TAB_NAME,
        undefined,
        ONLINE_DELIVERY_POD_HEADERS
      );
    }
    return [ONLINE_DELIVERY_POD_HEADERS];
  }
  return existingRows;
}

const verifiedPodTabSpreadsheets = new Set<string>();
const podRowIndexSessionCache = new Map<string, { rowCount: number; byKey: Map<string, number> }>();

function makePodSessionKey(planDate?: string, orderNumber?: string): string {
  return `${normalizeSheetsPlanDate(planDate)}::${String(orderNumber || '').replace(/^'+/, '').trim().toUpperCase()}`;
}

export const fetchOnlineDeliveryPodsFromSheet = async (
  spreadsheetId: string,
  options?: { throwOnError?: boolean; forceSheets?: boolean } & OnlineOpsFetchOptions
): Promise<OnlineDeliveryPodRecord[]> => {
  if (!options?.forceSheets && (await isSupabaseOnlineOpsPrimaryActive())) {
    try {
      return await fetchOnlineDeliveryPodsFromSupabase(options);
    } catch (err) {
      if (options?.throwOnError) throw err;
      return [];
    }
  }
  if (!spreadsheetId) return [];
  try {
    const res = await gasRequest(spreadsheetId, 'getData', ONLINE_DELIVERY_POD_TAB_NAME);
    const values: any[][] = Array.isArray(res?.values) ? res.values : [];
    const parsed = parseOnlineDeliveryPodRows(values);
    if (values.length >= 1) {
      verifiedPodTabSpreadsheets.add(spreadsheetId);
      const byKey = new Map<string, number>();
      for (const p of parsed) {
        if (typeof p.sheetsRowIndex === 'number' && p.sheetsRowIndex >= 2) {
          byKey.set(makePodSessionKey(p.planDate, p.orderNumber), p.sheetsRowIndex);
        }
      }
      podRowIndexSessionCache.set(spreadsheetId, { rowCount: values.length, byKey });
    }
    return parsed;
  } catch (err) {
    if (options?.throwOnError) throw err;
    return [];
  }
};

export const upsertOnlineDeliveryPodToSheet = async (
  spreadsheetId: string,
  pod: OnlineDeliveryPodRecord,
  options?: { fastPath?: boolean }
): Promise<OnlineDeliveryPodRecord> => {
  if (await isSupabaseOnlineOpsPrimaryActive()) {
    return await upsertOnlineDeliveryPodToSupabase(pod);
  }
  if (!spreadsheetId) return pod;
  const cleanPlanDate = normalizeSheetsPlanDate(pod.planDate);
  const cleanOrderKey = String(pod.orderNumber || '').replace(/^'+/, '').trim().toUpperCase();
  const sessionKey = `${cleanPlanDate}::${cleanOrderKey}`;
  const cacheEntry = podRowIndexSessionCache.get(spreadsheetId);
  const serialized = serializeOnlineDeliveryPodRow(pod);

  // Fast-path 1: Known row index from state or session cache -> direct updateRow (0 full-sheet reads!)
  const knownRowIndex =
    typeof pod.sheetsRowIndex === 'number' && pod.sheetsRowIndex >= 2
      ? pod.sheetsRowIndex
      : cacheEntry?.byKey.get(sessionKey);

  if (knownRowIndex && knownRowIndex >= 2 && verifiedPodTabSpreadsheets.has(spreadsheetId)) {
    await gasRequest(
      spreadsheetId,
      'updateRow',
      ONLINE_DELIVERY_POD_TAB_NAME,
      knownRowIndex,
      serialized
    );
    if (cacheEntry && cleanPlanDate && cleanOrderKey) {
      cacheEntry.byKey.set(sessionKey, knownRowIndex);
    }
    return { ...pod, sheetsRowIndex: knownRowIndex };
  }

  // Fast-path 2: Tab already verified in this session and order not yet in POD sheet -> direct appendRow (0 full-sheet reads!)
  if (options?.fastPath && verifiedPodTabSpreadsheets.has(spreadsheetId) && cacheEntry) {
    await gasRequest(spreadsheetId, 'appendRow', ONLINE_DELIVERY_POD_TAB_NAME, undefined, serialized);
    cacheEntry.rowCount += 1;
    const estimatedRowIndex = cacheEntry.rowCount;
    if (cleanPlanDate && cleanOrderKey) {
      cacheEntry.byKey.set(sessionKey, estimatedRowIndex);
    }
    return { ...pod, sheetsRowIndex: estimatedRowIndex };
  }

  // Standard path: ensure tab & headers exist and scan for duplicates
  const existingRows = await ensureOnlineDeliveryPodTabReady(spreadsheetId);
  verifiedPodTabSpreadsheets.add(spreadsheetId);
  const nextByKey = new Map<string, number>();

  let matchedRowIndex = -1;
  for (let i = 1; i < existingRows.length; i++) {
    const row = existingRows[i];
    if (!Array.isArray(row)) continue;
    const rowId = String(row[0] ?? '').replace(/^'+/, '').trim();
    const rowDate = normalizeSheetsPlanDate(row[1]);
    const rowOrder = String(row[2] ?? '').replace(/^'+/, '').trim().toUpperCase();
    if (rowDate && rowOrder) {
      nextByKey.set(`${rowDate}::${rowOrder}`, i + 1);
    }
    if (
      matchedRowIndex === -1 &&
      ((pod.id && rowId === pod.id) ||
        (cleanPlanDate && cleanOrderKey && rowDate === cleanPlanDate && rowOrder === cleanOrderKey))
    ) {
      matchedRowIndex = i + 1;
    }
  }

  if (matchedRowIndex >= 2) {
    await gasRequest(
      spreadsheetId,
      'updateRow',
      ONLINE_DELIVERY_POD_TAB_NAME,
      matchedRowIndex,
      serialized
    );
    podRowIndexSessionCache.set(spreadsheetId, { rowCount: existingRows.length, byKey: nextByKey });
    return { ...pod, sheetsRowIndex: matchedRowIndex };
  }

  await gasRequest(spreadsheetId, 'appendRow', ONLINE_DELIVERY_POD_TAB_NAME, undefined, serialized);
  const appendedRowIndex = existingRows.length + 1;
  if (cleanPlanDate && cleanOrderKey) {
    nextByKey.set(sessionKey, appendedRowIndex);
  }
  podRowIndexSessionCache.set(spreadsheetId, { rowCount: appendedRowIndex, byKey: nextByKey });
  return { ...pod, sheetsRowIndex: appendedRowIndex };
};

// ============================================================================
// DAILY STOCK COUNTS (นับสต๊อครายวัน — เก็บเป็นประวัติแยกต่างหากในแท็บ DailyStockCounts)
// ============================================================================

const DAILY_STOCK_COUNTS_HEADERS = [
  'รหัสบันทึก',
  'วันที่ตรวจนับ',
  'รหัสสินค้า',
  'SKU',
  'ชื่อสินค้า',
  'หมวดหมู่',
  'หน่วย',
  'ยอดในระบบ (Products)',
  'ยอดนับจริง',
  'ผลต่าง',
  'รายละเอียดการนับ (พาเลท/กอง)',
  'หมายเหตุ',
  'ผู้ตรวจนับ',
  'เวลาบันทึก',
];

const LOCAL_DAILY_STOCK_COUNTS_KEY = 'iora_daily_stock_counts_v1';

export function buildDailyStockRecordKey(countDate: string, productId: string, sku: string): string {
  const datePart = normalizeSheetsPlanDate(countDate) || String(countDate || '').trim();
  const itemPart = String(productId || sku || '').trim().toUpperCase();
  return `${datePart}::${itemPart}`;
}

export function loadLocalDailyStockCounts(): DailyStockCountRecord[] {
  try {
    const raw = localStorage.getItem(LOCAL_DAILY_STOCK_COUNTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLocalDailyStockCounts(records: DailyStockCountRecord[]): void {
  try {
    localStorage.setItem(LOCAL_DAILY_STOCK_COUNTS_KEY, JSON.stringify(records));
  } catch {
    // Ignore storage quota errors
  }
}

export function mergeDailyStockCountRecords(
  localRecords: DailyStockCountRecord[],
  remoteRecords: DailyStockCountRecord[]
): DailyStockCountRecord[] {
  const byKey = new Map<string, DailyStockCountRecord>();
  for (const rec of localRecords) {
    if (!rec?.countDate || (!rec.productId && !rec.sku)) continue;
    const key = buildDailyStockRecordKey(rec.countDate, rec.productId, rec.sku);
    byKey.set(key, rec);
  }
  for (const rec of remoteRecords) {
    if (!rec?.countDate || (!rec.productId && !rec.sku)) continue;
    const key = buildDailyStockRecordKey(rec.countDate, rec.productId, rec.sku);
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, rec);
    } else {
      const existingTs = existing.countedAt || '';
      const remoteTs = rec.countedAt || '';
      byKey.set(
        key,
        remoteTs >= existingTs
          ? rec
          : { ...rec, ...existing, sheetsRowIndex: rec.sheetsRowIndex }
      );
    }
  }
  return Array.from(byKey.values()).sort((a, b) => {
    const dateDiff = (b.countDate || '').localeCompare(a.countDate || '');
    if (dateDiff !== 0) return dateDiff;
    return (a.productName || '').localeCompare(b.productName || '', 'th');
  });
}

function parseDailyStockCountRows(values: any[][]): DailyStockCountRecord[] {
  if (!Array.isArray(values) || values.length <= 1) return [];
  const clean = (v: unknown) => String(v ?? '').replace(/^'+/, '').trim();
  const toNum = (v: unknown): number => {
    const n = Number(String(v ?? '').replace(/,/g, '').trim());
    return Number.isFinite(n) ? n : 0;
  };

  const result: DailyStockCountRecord[] = [];
  for (let i = 1; i < values.length; i++) {
    const r = values[i];
    if (!Array.isArray(r)) continue;
    const countDate = normalizeSheetsPlanDate(r[1]);
    const productId = clean(r[2]);
    const sku = clean(r[3]);
    const productName = clean(r[4]);
    if (!countDate || (!productId && !sku && !productName)) continue;

    const systemStock = toNum(r[7]);
    const countedQty = toNum(r[8]);
    const diffQty =
      r[9] !== undefined && String(r[9]).trim() !== ''
        ? toNum(r[9])
        : countedQty - systemStock;

    result.push({
      id: clean(r[0]) || buildDailyStockRecordKey(countDate, productId, sku),
      countDate,
      productId,
      sku,
      productName,
      category: clean(r[5]),
      unit: clean(r[6]),
      systemStock,
      countedQty,
      diffQty,
      breakdownText: clean(r[10]),
      note: clean(r[11]),
      countedBy: clean(r[12]),
      countedAt: clean(r[13]),
      sheetsRowIndex: i + 1,
    });
  }
  return result.sort((a, b) => {
    const dateDiff = (b.countDate || '').localeCompare(a.countDate || '');
    if (dateDiff !== 0) return dateDiff;
    return (a.productName || '').localeCompare(b.productName || '', 'th');
  });
}

function serializeDailyStockCountRow(rec: DailyStockCountRecord): any[] {
  const cleanDate = normalizeSheetsPlanDate(rec.countDate) || String(rec.countDate || '').trim();
  const cleanId = rec.id || buildDailyStockRecordKey(cleanDate, rec.productId, rec.sku);
  return [
    formatSheetsTextCell(cleanId),
    formatSheetsTextCell(cleanDate),
    formatSheetsTextCell(rec.productId),
    formatSheetsTextCell(rec.sku),
    rec.productName || '',
    rec.category || '',
    rec.unit || '',
    Number(rec.systemStock) || 0,
    Number(rec.countedQty) || 0,
    Number(rec.diffQty) || 0,
    rec.breakdownText || '',
    rec.note || '',
    rec.countedBy || '',
    rec.countedAt || new Date().toISOString(),
  ];
}

async function ensureDailyStockCountsTabReady(spreadsheetId: string): Promise<any[][]> {
  let existingRows: any[][] = [];
  try {
    const res = await gasRequest(spreadsheetId, 'getData', DAILY_STOCK_COUNTS_TAB_NAME);
    existingRows = Array.isArray(res?.values) ? res.values : [];
  } catch {
    existingRows = [];
  }

  if (existingRows.length === 0) {
    try {
      await gasRequest(
        spreadsheetId,
        'createSheet',
        DAILY_STOCK_COUNTS_TAB_NAME,
        undefined,
        DAILY_STOCK_COUNTS_HEADERS
      );
    } catch {
      try {
        await gasRequest(spreadsheetId, 'addSheet', DAILY_STOCK_COUNTS_TAB_NAME);
      } catch {
        // Ignore if sheet already exists
      }
      await gasRequest(
        spreadsheetId,
        'appendRow',
        DAILY_STOCK_COUNTS_TAB_NAME,
        undefined,
        DAILY_STOCK_COUNTS_HEADERS
      );
    }
    return [DAILY_STOCK_COUNTS_HEADERS];
  }
  return existingRows;
}

export const fetchDailyStockCountsFromSheet = async (
  spreadsheetId: string,
  options?: { forceSheets?: boolean; includeAllHistory?: boolean; daysBack?: number }
): Promise<DailyStockCountRecord[]> => {
  if (!options?.forceSheets && (await isSupabaseCorePrimaryActive())) {
    try {
      return await fetchDailyStockCountsFromSupabase({
        includeAllHistory: options?.includeAllHistory,
        daysBack: options?.daysBack,
      });
    } catch {
      return [];
    }
  }
  if (!spreadsheetId) return [];
  try {
    const res = await gasRequest(spreadsheetId, 'getData', DAILY_STOCK_COUNTS_TAB_NAME);
    const values: any[][] = Array.isArray(res?.values) ? res.values : [];
    return parseDailyStockCountRows(values);
  } catch {
    return [];
  }
};

export const saveDailyStockCountsBatchToSheet = async (
  spreadsheetId: string,
  records: DailyStockCountRecord[]
): Promise<{ updatedCount: number; appendedCount: number }> => {
  if (records.length === 0) {
    return { updatedCount: 0, appendedCount: 0 };
  }
  if (await isSupabaseCorePrimaryActive()) {
    return await upsertDailyStockCountsBatchToSupabase(records);
  }
  if (!spreadsheetId) {
    return { updatedCount: 0, appendedCount: 0 };
  }

  const existingRows = await ensureDailyStockCountsTabReady(spreadsheetId);
  const existingIndexByKey = new Map<string, number>();
  const existingIndexByDateSku = new Map<string, number>();
  const existingIndexByDateName = new Map<string, number>();
  const normName = (v: unknown) =>
    String(v ?? '')
      .replace(/^'+/, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();

  for (let i = 1; i < existingRows.length; i++) {
    const row = existingRows[i];
    if (!Array.isArray(row)) continue;
    const rowDate = normalizeSheetsPlanDate(row[1]);
    const rowProdId = String(row[2] ?? '').replace(/^'+/, '').trim();
    const rowSku = String(row[3] ?? '').replace(/^'+/, '').trim();
    const rowName = normName(row[4]);
    if (!rowDate) continue;
    if (rowProdId) {
      existingIndexByKey.set(buildDailyStockRecordKey(rowDate, rowProdId, rowSku), i + 1);
    }
    if (rowSku) {
      existingIndexByDateSku.set(`${rowDate}::SKU::${rowSku.toUpperCase()}`, i + 1);
    }
    if (rowName) {
      existingIndexByDateName.set(`${rowDate}::NAME::${rowName}`, i + 1);
    }
  }

  const updates = new Map<number, any[]>();
  const rowsToAppend: any[][] = [];

  for (const rec of records) {
    const cleanDate = normalizeSheetsPlanDate(rec.countDate) || String(rec.countDate || '').trim();
    const key = buildDailyStockRecordKey(cleanDate, rec.productId, rec.sku);
    const skuKey = rec.sku ? `${cleanDate}::SKU::${rec.sku.trim().toUpperCase()}` : '';
    const nameKey = rec.productName ? `${cleanDate}::NAME::${normName(rec.productName)}` : '';
    const matchedRowIndex =
      existingIndexByKey.get(key) ??
      (nameKey ? existingIndexByDateName.get(nameKey) : undefined) ??
      (skuKey ? existingIndexByDateSku.get(skuKey) : undefined);

    const serialized = serializeDailyStockCountRow(rec);
    if (matchedRowIndex && matchedRowIndex >= 2) {
      updates.set(matchedRowIndex, serialized);
    } else {
      rowsToAppend.push(serialized);
    }
  }

  let updatedCount = 0;
  if (updates.size > 0) {
    const res = await applyRowMutationsDescending(
      spreadsheetId,
      DAILY_STOCK_COUNTS_TAB_NAME,
      updates
    );
    updatedCount = res.updatedCount;
  }

  if (rowsToAppend.length > 0) {
    await appendRowsChunked(spreadsheetId, DAILY_STOCK_COUNTS_TAB_NAME, rowsToAppend);
  }

  return { updatedCount, appendedCount: rowsToAppend.length };
};

// =========================================================================
// WAREHOUSE COUNTER SALES (ขายหน้าโกดัง — เก็บข้อมูลในแท็บ WarehouseSales)
// =========================================================================

const WAREHOUSE_SALES_LOCAL_KEY = 'iora_warehouse_sales_v1';

const WAREHOUSE_SALES_HEADERS = [
  'ID',
  'เลขที่บิล',
  'วันที่ขาย',
  'เวลาบันทึก',
  'ชื่อลูกค้า',
  'เบอร์โทร',
  'รายการสินค้า (สรุป)',
  'รายการสินค้า (JSON)',
  'จำนวนรวม',
  'ยอดก่อนส่วนลด',
  'ส่วนลด',
  'ยอดสุทธิ',
  'วิธีชำระเงิน',
  'ลิงก์รูปสลิป',
  'หมายเหตุ',
  'ผู้บันทึก',
  'รหัสผู้บันทึก',
  'อัปเดตล่าสุด',
];

export function loadLocalWarehouseSales(): WarehouseSaleRecord[] {
  try {
    const raw = localStorage.getItem(WAREHOUSE_SALES_LOCAL_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (r): r is WarehouseSaleRecord =>
        Boolean(r && typeof r === 'object' && r.billNumber && r.saleDate && Array.isArray(r.items))
    );
  } catch {
    return [];
  }
}

export function saveLocalWarehouseSales(records: WarehouseSaleRecord[]): void {
  try {
    localStorage.setItem(WAREHOUSE_SALES_LOCAL_KEY, JSON.stringify(records));
  } catch {
    // Ignore storage quota errors
  }
}

export function mergeWarehouseSalesRecords(
  localRecords: WarehouseSaleRecord[],
  remoteRecords: WarehouseSaleRecord[]
): WarehouseSaleRecord[] {
  const byId = new Map<string, WarehouseSaleRecord>();
  for (const r of remoteRecords) {
    const key = String(r.id || r.billNumber).trim();
    if (!key) continue;
    byId.set(key, r);
  }
  for (const r of localRecords) {
    const key = String(r.id || r.billNumber).trim();
    if (!key) continue;
    const existing = byId.get(key);
    if (!existing) {
      byId.set(key, r);
    } else {
      const localTs = Date.parse(r.updatedAt || r.soldAt || '') || 0;
      const remoteTs = Date.parse(existing.updatedAt || existing.soldAt || '') || 0;
      if (localTs > remoteTs) {
        byId.set(key, { ...existing, ...r });
      } else if (!existing.slipPhotoUrl && r.slipPhotoUrl) {
        byId.set(key, { ...existing, slipPhotoUrl: r.slipPhotoUrl });
      }
    }
  }
  return Array.from(byId.values()).sort((a, b) => {
    const tA = Date.parse(a.soldAt || a.updatedAt || a.saleDate || '') || 0;
    const tB = Date.parse(b.soldAt || b.updatedAt || b.saleDate || '') || 0;
    return tB - tA;
  });
}

function parseWarehouseSaleRows(values: any[][]): WarehouseSaleRecord[] {
  if (!Array.isArray(values) || values.length <= 1) return [];
  const results: WarehouseSaleRecord[] = [];
  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    if (!Array.isArray(row) || row.every((c) => c === '' || c === null || c === undefined)) continue;
    const id = String(row[0] ?? '').replace(/^'+/, '').trim();
    const billNumber = String(row[1] ?? '').replace(/^'+/, '').trim();
    const saleDate = normalizeSheetsPlanDate(row[2]) || String(row[2] ?? '').replace(/^'+/, '').trim();
    if (!billNumber && !id) continue;

    let items: WarehouseSaleItem[] = [];
    try {
      const parsed = JSON.parse(String(row[7] ?? '[]'));
      if (Array.isArray(parsed)) {
        items = parsed
          .filter((it) => it && typeof it === 'object')
          .map((it: any, idx: number) => {
            const quantity = Math.max(0, Number(it.quantity) || 0);
            const unitPrice = Math.max(0, Number(it.unitPrice) || 0);
            const subtotal =
              Number.isFinite(Number(it.subtotal)) && Number(it.subtotal) >= 0
                ? Number(it.subtotal)
                : Math.round(quantity * unitPrice * 100) / 100;
            return {
              id: String(it.id || `item-${idx + 1}`),
              productId: it.productId ? String(it.productId) : undefined,
              sku: it.sku ? String(it.sku) : undefined,
              productName: String(it.productName || it.name || 'สินค้า').trim(),
              quantity,
              unitPrice,
              subtotal,
              unit: String(it.unit || 'แพค').trim(),
            };
          });
      }
    } catch {
      items = [];
    }

    const totalQty =
      Number(row[8]) || items.reduce((sum, it) => sum + (Number(it.quantity) || 0), 0);
    const subtotal =
      Number(row[9]) || items.reduce((sum, it) => sum + (Number(it.subtotal) || 0), 0);
    const discount = Math.max(0, Number(row[10]) || 0);
    const netAmount =
      Number.isFinite(Number(row[11])) && row[11] !== ''
        ? Math.max(0, Number(row[11]))
        : Math.max(0, subtotal - discount);

    results.push({
      id: id || `wh-${billNumber}`,
      billNumber: billNumber || id,
      saleDate: saleDate || new Date().toISOString().slice(0, 10),
      soldAt: String(row[3] ?? '').replace(/^'+/, '').trim() || new Date().toISOString(),
      customerName: String(row[4] ?? '').replace(/^'+/, '').trim() || 'ลูกค้าหน้าโกดัง',
      customerPhone: String(row[5] ?? '').replace(/^'+/, '').trim(),
      items,
      totalQty,
      subtotal,
      discount,
      netAmount,
      paymentMethod: String(row[12] ?? '').replace(/^'+/, '').trim() || 'เงินสด',
      slipPhotoUrl: String(row[13] ?? '').replace(/^'+/, '').trim(),
      note: String(row[14] ?? '').replace(/^'+/, '').trim(),
      recordedBy: String(row[15] ?? '').replace(/^'+/, '').trim(),
      recordedById: String(row[16] ?? '').replace(/^'+/, '').trim(),
      updatedAt: String(row[17] ?? '').replace(/^'+/, '').trim() || String(row[3] ?? '').trim(),
      sheetsRowIndex: i + 1,
    });
  }
  return results;
}

function serializeWarehouseSaleRow(rec: WarehouseSaleRecord): any[] {
  const cleanDate = normalizeSheetsPlanDate(rec.saleDate) || String(rec.saleDate || '').trim();
  const itemsSummary = (rec.items || [])
    .map((it) => `${it.productName} x${it.quantity} ${it.unit || 'แพค'} (฿${(it.subtotal || 0).toLocaleString()})`)
    .join(' | ');
  return [
    `'${rec.id}`,
    `'${rec.billNumber}`,
    `'${cleanDate}`,
    `'${rec.soldAt || new Date().toISOString()}`,
    rec.customerName || 'ลูกค้าหน้าโกดัง',
    rec.customerPhone ? `'${rec.customerPhone}` : '',
    itemsSummary,
    JSON.stringify(rec.items || []),
    Number(rec.totalQty) || 0,
    Number(rec.subtotal) || 0,
    Number(rec.discount) || 0,
    Number(rec.netAmount) || 0,
    rec.paymentMethod || 'เงินสด',
    rec.slipPhotoUrl || '',
    rec.note || '',
    rec.recordedBy || '',
    rec.recordedById || '',
    `'${rec.updatedAt || new Date().toISOString()}`,
  ];
}

async function ensureWarehouseSalesTabReady(spreadsheetId: string): Promise<any[][]> {
  let existingRows: any[][] = [];
  try {
    const res = await gasRequest(spreadsheetId, 'getData', WAREHOUSE_SALES_TAB_NAME);
    existingRows = Array.isArray(res?.values) ? res.values : [];
  } catch {
    existingRows = [];
  }

  if (existingRows.length === 0) {
    try {
      await gasRequest(
        spreadsheetId,
        'createSheet',
        WAREHOUSE_SALES_TAB_NAME,
        undefined,
        WAREHOUSE_SALES_HEADERS
      );
    } catch {
      try {
        await gasRequest(spreadsheetId, 'addSheet', WAREHOUSE_SALES_TAB_NAME);
      } catch {
        // Ignore if sheet already exists
      }
      await gasRequest(
        spreadsheetId,
        'appendRow',
        WAREHOUSE_SALES_TAB_NAME,
        undefined,
        WAREHOUSE_SALES_HEADERS
      );
    }
    return [WAREHOUSE_SALES_HEADERS];
  }
  return existingRows;
}

export const fetchWarehouseSalesFromSheet = async (
  spreadsheetId: string,
  options?: { forceSheets?: boolean; includeAllHistory?: boolean; daysBack?: number }
): Promise<WarehouseSaleRecord[]> => {
  if (!options?.forceSheets && (await isSupabaseCorePrimaryActive())) {
    try {
      return await fetchWarehouseSalesFromSupabase({
        includeAllHistory: options?.includeAllHistory,
        daysBack: options?.daysBack,
      });
    } catch {
      return [];
    }
  }
  if (!spreadsheetId) return [];
  try {
    const res = await gasRequest(spreadsheetId, 'getData', WAREHOUSE_SALES_TAB_NAME);
    const values: any[][] = Array.isArray(res?.values) ? res.values : [];
    return parseWarehouseSaleRows(values);
  } catch {
    return [];
  }
};

export const saveWarehouseSaleToSheet = async (
  spreadsheetId: string,
  record: WarehouseSaleRecord
): Promise<{ mode: 'updated' | 'appended' }> => {
  if (!record?.id) {
    throw new Error('Missing record');
  }
  if (await isSupabaseCorePrimaryActive()) {
    return await upsertWarehouseSaleToSupabase(record);
  }
  if (!spreadsheetId) {
    throw new Error('Missing spreadsheetId or record');
  }
  const existingRows = await ensureWarehouseSalesTabReady(spreadsheetId);
  const targetId = String(record.id).trim();
  const targetBill = String(record.billNumber || '').trim().toUpperCase();
  let matchedRowIndex = -1;

  for (let i = 1; i < existingRows.length; i++) {
    const row = existingRows[i];
    if (!Array.isArray(row)) continue;
    const rowId = String(row[0] ?? '').replace(/^'+/, '').trim();
    const rowBill = String(row[1] ?? '').replace(/^'+/, '').trim().toUpperCase();
    if ((targetId && rowId === targetId) || (targetBill && rowBill === targetBill)) {
      matchedRowIndex = i + 1;
      break;
    }
  }

  const serialized = serializeWarehouseSaleRow(record);
  if (matchedRowIndex >= 2) {
    await applyRowMutationsDescending(
      spreadsheetId,
      WAREHOUSE_SALES_TAB_NAME,
      new Map<number, any[]>([[matchedRowIndex, serialized]])
    );
    return { mode: 'updated' };
  }

  await appendRowsChunked(spreadsheetId, WAREHOUSE_SALES_TAB_NAME, [serialized]);
  return { mode: 'appended' };
};

export const deleteWarehouseSaleFromSheet = async (
  spreadsheetId: string,
  idOrBillNumber: string
): Promise<number> => {
  if (!idOrBillNumber) return 0;
  if (await isSupabaseCorePrimaryActive()) {
    return await deleteWarehouseSaleFromSupabase(idOrBillNumber);
  }
  if (!spreadsheetId) return 0;
  const existingRows = await ensureWarehouseSalesTabReady(spreadsheetId);
  const target = String(idOrBillNumber).trim().toUpperCase();
  const deleteIndices: number[] = [];

  for (let i = 1; i < existingRows.length; i++) {
    const row = existingRows[i];
    if (!Array.isArray(row)) continue;
    const rowId = String(row[0] ?? '').replace(/^'+/, '').trim().toUpperCase();
    const rowBill = String(row[1] ?? '').replace(/^'+/, '').trim().toUpperCase();
    if (rowId === target || rowBill === target) {
      deleteIndices.push(i + 1);
    }
  }

  if (deleteIndices.length === 0) return 0;
  return await deleteRowsDescending(spreadsheetId, WAREHOUSE_SALES_TAB_NAME, deleteIndices);
};

// ============================================================================
// Driver Daily Delivery & Expense Log (Total_DB_Online -> DriverDailyExpenseLog)
// ============================================================================

export const DRIVER_DAILY_EXPENSE_LOG_HEADERS: string[] = [
  'logId',
  'logDate',
  'vehiclePlate',
  'driverName',
  'driverUsername',
  'helperName',
  'assignedRoutesSummary',
  'startMileage',
  'endMileage',
  'totalDistanceKm',
  'total350ml',
  'total600ml',
  'total1500ml',
  'cashAdvance',
  'fuelCost',
  'fuelMileage',
  'tollFee',
  'parkingFee',
  'allowanceFee',
  'extraAdvance',
  'otherExpense',
  'totalExpenseAmount',
  'deliveryRowsJson',
  'updatedAt',
  'updatedBy',
];

const LOCAL_DRIVER_DAILY_EXPENSE_LOGS_KEY = 'iora_driver_daily_expense_logs_v1';

export function loadLocalDriverDailyExpenseLogs(): DriverDailyExpenseLogRecord[] {
  try {
    const raw = localStorage.getItem(LOCAL_DRIVER_DAILY_EXPENSE_LOGS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLocalDriverDailyExpenseLogs(records: DriverDailyExpenseLogRecord[]): void {
  try {
    localStorage.setItem(LOCAL_DRIVER_DAILY_EXPENSE_LOGS_KEY, JSON.stringify(records));
  } catch {
    // ignore quota errors
  }
}

export function mergeDriverDailyExpenseLogs(
  remoteRecords: DriverDailyExpenseLogRecord[],
  localRecords: DriverDailyExpenseLogRecord[],
  options?: { remoteAuthoritative?: boolean }
): DriverDailyExpenseLogRecord[] {
  const byId = new Map<string, DriverDailyExpenseLogRecord>();
  const pickNewer = (
    a: DriverDailyExpenseLogRecord,
    b: DriverDailyExpenseLogRecord
  ): DriverDailyExpenseLogRecord => {
    const tA = Date.parse(a.updatedAt || '') || 0;
    const tB = Date.parse(b.updatedAt || '') || 0;
    return tB > tA ? b : a;
  };

  if (options?.remoteAuthoritative) {
    for (const r of remoteRecords) {
      if (!r?.logId) continue;
      byId.set(r.logId, r);
    }
    for (const l of localRecords) {
      if (!l?.logId) continue;
      const existing = byId.get(l.logId);
      if (!existing) {
        // Keep unsynced local-only records that haven't been assigned a sheetsRowIndex yet
        if (!l.sheetsRowIndex) byId.set(l.logId, l);
      } else {
        byId.set(l.logId, pickNewer(existing, l));
      }
    }
  } else {
    for (const l of localRecords) {
      if (l?.logId) byId.set(l.logId, l);
    }
    for (const r of remoteRecords) {
      if (!r?.logId) continue;
      const existing = byId.get(r.logId);
      byId.set(r.logId, existing ? pickNewer(existing, r) : r);
    }
  }

  return Array.from(byId.values()).sort((a, b) => {
    const dateCmp = String(b.logDate || '').localeCompare(String(a.logDate || ''));
    if (dateCmp !== 0) return dateCmp;
    return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
  });
}

function parseDriverDailyExpenseLogRows(values: any[][]): DriverDailyExpenseLogRecord[] {
  if (!Array.isArray(values) || values.length <= 1) return [];
  const results: DriverDailyExpenseLogRecord[] = [];
  const toNum = (v: any): number => {
    const cleaned = String(v ?? '').replace(/^'+/, '').replace(/,/g, '').trim();
    if (!cleaned) return 0;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : 0;
  };
  const toStr = (v: any): string => String(v ?? '').replace(/^'+/, '').trim();

  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    if (!Array.isArray(row) || row.every((c) => c === '' || c === null || c === undefined)) continue;
    const logId = toStr(row[0]);
    const rawDate = toStr(row[1]);
    if (!logId && !rawDate) continue;

    let deliveryRows: DriverDailyDeliveryRow[] = [];
    const rawJson = toStr(row[22]);
    if (rawJson) {
      try {
        const parsed = JSON.parse(rawJson);
        if (Array.isArray(parsed)) {
          deliveryRows = parsed.map((item: any, idx: number) => ({
            rowNo: Number(item?.rowNo) || idx + 1,
            startMileage: String(item?.startMileage ?? '').trim(),
            endMileage: String(item?.endMileage ?? '').trim(),
            docNo: String(item?.docNo ?? '').trim(),
            customerRoute: String(item?.customerRoute ?? '').trim(),
            qty350ml: toNum(item?.qty350ml),
            qty600ml: toNum(item?.qty600ml),
            qty1500ml: toNum(item?.qty1500ml),
            ...(item?.jobType === 'sales_preorder' || item?.jobType === 'online'
              ? { jobType: item.jobType }
              : {}),
            ...(item?.startMileagePhoto
              ? { startMileagePhoto: String(item.startMileagePhoto).trim() }
              : {}),
            ...(item?.endMileagePhoto
              ? { endMileagePhoto: String(item.endMileagePhoto).trim() }
              : {}),
            ...(item?.startRecordedAt
              ? { startRecordedAt: String(item.startRecordedAt).trim() }
              : {}),
            ...(item?.endRecordedAt
              ? { endRecordedAt: String(item.endRecordedAt).trim() }
              : {}),
            ...(item?.expenseSubmittedAt
              ? { expenseSubmittedAt: String(item.expenseSubmittedAt).trim() }
              : {}),
          }));
        }
      } catch {
        deliveryRows = [];
      }
    }

    const rowWithStartPhoto = deliveryRows.find((dr) => dr.startMileagePhoto);
    const rowWithEndPhoto = deliveryRows.find((dr) => dr.endMileagePhoto);
    const rowWithExpenseSubmitted = deliveryRows.find((dr) => dr.expenseSubmittedAt);

    results.push({
      logId: logId || `DDL-${rawDate}-${i}`,
      logDate: rawDate.slice(0, 10),
      vehiclePlate: toStr(row[2]),
      driverName: toStr(row[3]),
      driverUsername: toStr(row[4]),
      helperName: toStr(row[5]),
      assignedRoutesSummary: toStr(row[6]),
      startMileage: toStr(row[7]),
      endMileage: toStr(row[8]),
      totalDistanceKm: toNum(row[9]),
      total350ml: toNum(row[10]),
      total600ml: toNum(row[11]),
      total1500ml: toNum(row[12]),
      cashAdvance: toNum(row[13]),
      fuelCost: toNum(row[14]),
      fuelMileage: toStr(row[15]),
      tollFee: toNum(row[16]),
      parkingFee: toNum(row[17]),
      allowanceFee: toNum(row[18]),
      extraAdvance: toNum(row[19]),
      otherExpense: toNum(row[20]),
      totalExpenseAmount: toNum(row[21]),
      deliveryRows,
      startMileagePhoto: rowWithStartPhoto?.startMileagePhoto,
      endMileagePhoto: rowWithEndPhoto?.endMileagePhoto,
      startMileageRecordedAt: rowWithStartPhoto?.startRecordedAt,
      endMileageRecordedAt: rowWithEndPhoto?.endRecordedAt,
      expenseSubmittedAt: rowWithExpenseSubmitted?.expenseSubmittedAt,
      updatedAt: toStr(row[23]),
      updatedBy: toStr(row[24]),
      sheetsRowIndex: i + 1,
    });
  }

  return results.sort((a, b) => {
    const dateCmp = String(b.logDate || '').localeCompare(String(a.logDate || ''));
    if (dateCmp !== 0) return dateCmp;
    return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
  });
}

function serializeDriverDailyExpenseLogRow(rec: DriverDailyExpenseLogRecord): any[] {
  const safeText = (v?: string | null) => {
    const s = String(v ?? '').trim();
    return s ? `'${s}` : '';
  };
  const safeNum = (v?: number | null) => {
    const n = Number(v || 0);
    return Number.isFinite(n) ? n : 0;
  };
  return [
    safeText(rec.logId),
    safeText(rec.logDate),
    safeText(rec.vehiclePlate),
    safeText(rec.driverName),
    safeText(rec.driverUsername),
    safeText(rec.helperName),
    safeText(rec.assignedRoutesSummary),
    safeText(rec.startMileage),
    safeText(rec.endMileage),
    safeNum(rec.totalDistanceKm),
    safeNum(rec.total350ml),
    safeNum(rec.total600ml),
    safeNum(rec.total1500ml),
    safeNum(rec.cashAdvance),
    safeNum(rec.fuelCost),
    safeText(rec.fuelMileage),
    safeNum(rec.tollFee),
    safeNum(rec.parkingFee),
    safeNum(rec.allowanceFee),
    safeNum(rec.extraAdvance),
    safeNum(rec.otherExpense),
    safeNum(rec.totalExpenseAmount),
    JSON.stringify(Array.isArray(rec.deliveryRows) ? rec.deliveryRows : []),
    safeText(rec.updatedAt || new Date().toISOString()),
    safeText(rec.updatedBy),
  ];
}

async function ensureDriverDailyExpenseLogTabReady(spreadsheetId: string): Promise<any[][]> {
  let existingRows: any[][] = [];
  try {
    const res = await gasRequest(spreadsheetId, 'getData', DRIVER_DAILY_EXPENSE_LOG_TAB_NAME);
    existingRows = Array.isArray(res?.values) ? res.values : [];
  } catch {
    existingRows = [];
  }

  if (existingRows.length === 0) {
    try {
      await gasRequest(
        spreadsheetId,
        'createSheet',
        DRIVER_DAILY_EXPENSE_LOG_TAB_NAME,
        undefined,
        DRIVER_DAILY_EXPENSE_LOG_HEADERS
      );
    } catch {
      try {
        await gasRequest(spreadsheetId, 'addSheet', DRIVER_DAILY_EXPENSE_LOG_TAB_NAME);
      } catch {
        // Ignore if tab already exists
      }
      await gasRequest(
        spreadsheetId,
        'appendRow',
        DRIVER_DAILY_EXPENSE_LOG_TAB_NAME,
        undefined,
        DRIVER_DAILY_EXPENSE_LOG_HEADERS
      );
    }
    return [DRIVER_DAILY_EXPENSE_LOG_HEADERS];
  }
  return existingRows;
}

export const fetchDriverDailyExpenseLogsFromSheet = async (
  spreadsheetId: string,
  options?: { throwOnError?: boolean; forceSheets?: boolean } & OnlineOpsFetchOptions
): Promise<DriverDailyExpenseLogRecord[]> => {
  if (!options?.forceSheets && (await isSupabaseOnlineOpsPrimaryActive())) {
    try {
      return await fetchDriverDailyExpenseLogsFromSupabase(options);
    } catch (err) {
      if (options?.throwOnError) throw err;
      return [];
    }
  }
  if (!spreadsheetId) return [];
  try {
    const res = await gasRequest(spreadsheetId, 'getData', DRIVER_DAILY_EXPENSE_LOG_TAB_NAME);
    const values: any[][] = Array.isArray(res?.values) ? res.values : [];
    return parseDriverDailyExpenseLogRows(values);
  } catch (err) {
    if (options?.throwOnError) throw err;
    return [];
  }
};

export const saveDriverDailyExpenseLogToSheet = async (
  spreadsheetId: string,
  record: DriverDailyExpenseLogRecord
): Promise<{ mode: 'updated' | 'appended' }> => {
  if (!record?.logId) {
    throw new Error('Missing logId');
  }
  if (await isSupabaseOnlineOpsPrimaryActive()) {
    return await saveDriverDailyExpenseLogToSupabase(record);
  }
  if (!spreadsheetId) {
    throw new Error('Missing spreadsheetId or logId');
  }
  const existingRows = await ensureDriverDailyExpenseLogTabReady(spreadsheetId);
  const targetId = String(record.logId).trim().toUpperCase();
  let matchedRowIndex = -1;

  for (let i = 1; i < existingRows.length; i++) {
    const row = existingRows[i];
    if (!Array.isArray(row)) continue;
    const rowId = String(row[0] ?? '').replace(/^'+/, '').trim().toUpperCase();
    if (targetId && rowId === targetId) {
      matchedRowIndex = i + 1;
      break;
    }
  }

  const serialized = serializeDriverDailyExpenseLogRow(record);
  if (matchedRowIndex >= 2) {
    await applyRowMutationsDescending(
      spreadsheetId,
      DRIVER_DAILY_EXPENSE_LOG_TAB_NAME,
      new Map<number, any[]>([[matchedRowIndex, serialized]])
    );
    return { mode: 'updated' };
  }

  await appendRowsChunked(spreadsheetId, DRIVER_DAILY_EXPENSE_LOG_TAB_NAME, [serialized]);
  return { mode: 'appended' };
};

export const deleteDriverDailyExpenseLogFromSheet = async (
  spreadsheetId: string,
  logId: string
): Promise<number> => {
  if (!logId) return 0;
  if (await isSupabaseOnlineOpsPrimaryActive()) {
    return await deleteDriverDailyExpenseLogFromSupabase(logId);
  }
  if (!spreadsheetId) return 0;
  const existingRows = await ensureDriverDailyExpenseLogTabReady(spreadsheetId);
  const target = String(logId).trim().toUpperCase();
  const deleteIndices: number[] = [];

  for (let i = 1; i < existingRows.length; i++) {
    const row = existingRows[i];
    if (!Array.isArray(row)) continue;
    const rowId = String(row[0] ?? '').replace(/^'+/, '').trim().toUpperCase();
    if (rowId === target) {
      deleteIndices.push(i + 1);
    }
  }

  if (deleteIndices.length === 0) return 0;
  return await deleteRowsDescending(spreadsheetId, DRIVER_DAILY_EXPENSE_LOG_TAB_NAME, deleteIndices);
};

// ============================================================================
// Water Paper Purchases (Core DB -> WaterPaperPurchases + SystemConfig price)
// ============================================================================

export const DEFAULT_WATER_PAPER_PRICE_PER_SHEET = 3;
const WATER_PAPER_PURCHASES_LOCAL_KEY = 'iora_water_paper_purchases_v1';
const WATER_PAPER_PRICE_LOCAL_KEY = 'iora_water_paper_price_per_sheet_v1';
const WATER_PAPER_PRICE_SYSTEM_CONFIG_KEY = 'water_paper_price_per_sheet';

export const WATER_PAPER_PURCHASES_HEADERS: string[] = [
  'id',
  'purchaseDate',
  'vehicleId',
  'plateNumber',
  'sellerName',
  'bankName',
  'bankAccountNumber',
  'sheetCount',
  'pricePerSheet',
  'totalAmount',
  'note',
  'recordedBy',
  'recordedById',
  'createdAt',
  'updatedAt',
];

export function loadLocalWaterPaperPricePerSheet(): number {
  try {
    const raw = localStorage.getItem(WATER_PAPER_PRICE_LOCAL_KEY);
    if (!raw) return DEFAULT_WATER_PAPER_PRICE_PER_SHEET;
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 0) return Math.round(parsed * 100) / 100;
  } catch {
    // ignore storage errors
  }
  return DEFAULT_WATER_PAPER_PRICE_PER_SHEET;
}

export function saveLocalWaterPaperPricePerSheet(price: number): void {
  const clean = Number.isFinite(price) && price >= 0 ? Math.round(price * 100) / 100 : DEFAULT_WATER_PAPER_PRICE_PER_SHEET;
  try {
    localStorage.setItem(WATER_PAPER_PRICE_LOCAL_KEY, String(clean));
  } catch {
    // ignore storage errors
  }
}

export const fetchWaterPaperPricePerSheetFromSheet = async (
  spreadsheetId: string,
  options?: { forceSheets?: boolean }
): Promise<number | null> => {
  if (!options?.forceSheets && (await isSupabaseCorePrimaryActive())) {
    try {
      const sbPrice = await fetchWaterPaperPricePerSheetFromSupabase();
      if (sbPrice !== null) {
        saveLocalWaterPaperPricePerSheet(sbPrice);
        return sbPrice;
      }
    } catch {
      // fall through
    }
  }
  if (!spreadsheetId) return null;
  try {
    const res = await gasRequest(spreadsheetId, 'getData', SYSTEM_CONFIG_TAB_NAME);
    const rows: any[][] = Array.isArray(res?.values) ? res.values : [];
    for (let i = 0; i < rows.length; i++) {
      const k = String(rows[i]?.[0] ?? '').replace(/^'+/, '').trim();
      if (k === WATER_PAPER_PRICE_SYSTEM_CONFIG_KEY) {
        const val = Number(String(rows[i]?.[1] ?? '').replace(/^'+/, '').replace(/,/g, '').trim());
        if (Number.isFinite(val) && val >= 0) {
          const clean = Math.round(val * 100) / 100;
          saveLocalWaterPaperPricePerSheet(clean);
          return clean;
        }
      }
    }
    return null;
  } catch {
    return null;
  }
};

export const saveWaterPaperPricePerSheetToSheet = async (
  spreadsheetId: string,
  price: number
): Promise<boolean> => {
  const clean = Number.isFinite(price) && price >= 0 ? Math.round(price * 100) / 100 : DEFAULT_WATER_PAPER_PRICE_PER_SHEET;
  saveLocalWaterPaperPricePerSheet(clean);
  if (await isSupabaseCorePrimaryActive()) {
    try {
      return await saveWaterPaperPricePerSheetToSupabase(clean);
    } catch {
      return false;
    }
  }
  if (!spreadsheetId) return false;
  try {
    const res = await gasRequest(spreadsheetId, 'getData', SYSTEM_CONFIG_TAB_NAME);
    const rows: any[][] = Array.isArray(res?.values) ? res.values : [];
    const nowIso = new Date().toISOString();
    let matchedRowIndex = -1;
    for (let i = 0; i < rows.length; i++) {
      const k = String(rows[i]?.[0] ?? '').replace(/^'+/, '').trim();
      if (k === WATER_PAPER_PRICE_SYSTEM_CONFIG_KEY) {
        matchedRowIndex = i + 1;
        break;
      }
    }
    if (matchedRowIndex >= 1) {
      await gasRequest(spreadsheetId, 'updateRow', SYSTEM_CONFIG_TAB_NAME, matchedRowIndex, [
        WATER_PAPER_PRICE_SYSTEM_CONFIG_KEY,
        String(clean),
        nowIso,
      ]);
    } else {
      await gasRequest(spreadsheetId, 'appendRow', SYSTEM_CONFIG_TAB_NAME, undefined, [
        WATER_PAPER_PRICE_SYSTEM_CONFIG_KEY,
        String(clean),
        nowIso,
      ]);
    }
    return true;
  } catch {
    return false;
  }
};

export function loadLocalWaterPaperPurchases(): WaterPaperPurchaseRecord[] {
  try {
    const raw = localStorage.getItem(WATER_PAPER_PURCHASES_LOCAL_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((r: any) => r && typeof r.id === 'string')
      .map((r: any) => ({
        ...r,
        purchaseDate: normalizeSheetsPlanDate(r.purchaseDate) || String(r.purchaseDate || ''),
        sheetCount: Math.max(0, Number(r.sheetCount) || 0),
        pricePerSheet: Math.max(0, Number(r.pricePerSheet) || 0),
        totalAmount: Math.max(0, Number(r.totalAmount) || 0),
      }));
  } catch {
    return [];
  }
}

export function saveLocalWaterPaperPurchases(records: WaterPaperPurchaseRecord[]): void {
  try {
    localStorage.setItem(WATER_PAPER_PURCHASES_LOCAL_KEY, JSON.stringify(records.slice(0, 2000)));
  } catch {
    // ignore storage errors
  }
}

function parseWaterPaperPurchaseRows(values: any[][]): WaterPaperPurchaseRecord[] {
  if (!Array.isArray(values) || values.length <= 1) return [];
  const results: WaterPaperPurchaseRecord[] = [];
  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    if (!Array.isArray(row)) continue;
    const id = String(row[0] ?? '').replace(/^'+/, '').trim();
    const sellerName = String(row[4] ?? '').replace(/^'+/, '').trim();
    if (!id && !sellerName) continue;

    const purchaseDate = normalizeSheetsPlanDate(row[1]) || String(row[1] ?? '').replace(/^'+/, '').trim();
    const sheetCount = Math.max(0, Number(String(row[7] ?? '0').replace(/,/g, '')) || 0);
    const pricePerSheet = Math.max(
      0,
      Number(String(row[8] ?? String(DEFAULT_WATER_PAPER_PRICE_PER_SHEET)).replace(/,/g, '')) || 0
    );
    const parsedTotal = Number(String(row[9] ?? '').replace(/,/g, ''));
    const totalAmount =
      Number.isFinite(parsedTotal) && parsedTotal >= 0
        ? Math.round(parsedTotal * 100) / 100
        : Math.round(sheetCount * pricePerSheet * 100) / 100;

    results.push({
      id: id || `wpp_row_${i + 1}`,
      purchaseDate,
      vehicleId: String(row[2] ?? '').replace(/^'+/, '').trim() || undefined,
      plateNumber: String(row[3] ?? '').replace(/^'+/, '').trim() || undefined,
      sellerName,
      bankName: String(row[5] ?? '').replace(/^'+/, '').trim(),
      bankAccountNumber: String(row[6] ?? '').replace(/^'+/, '').trim(),
      sheetCount,
      pricePerSheet,
      totalAmount,
      note: String(row[10] ?? '').trim() || undefined,
      recordedBy: String(row[11] ?? '').trim(),
      recordedById: String(row[12] ?? '').replace(/^'+/, '').trim() || undefined,
      createdAt: String(row[13] ?? '').trim(),
      updatedAt: String(row[14] ?? '').trim(),
      sheetsRowIndex: i + 1,
    });
  }

  return results.sort((a, b) => {
    const dCmp = (b.purchaseDate || '').localeCompare(a.purchaseDate || '');
    if (dCmp !== 0) return dCmp;
    return (b.createdAt || '').localeCompare(a.createdAt || '');
  });
}

function serializeWaterPaperPurchaseRow(item: WaterPaperPurchaseRecord): any[] {
  const cleanDate = normalizeSheetsPlanDate(item.purchaseDate) || item.purchaseDate || '';
  const cleanAccount = String(item.bankAccountNumber || '').replace(/^'+/, '').trim();
  const cleanPlate = String(item.plateNumber || '').replace(/^'+/, '').trim();
  const nowIso = new Date().toISOString();
  const sheetCount = Math.max(0, Number(item.sheetCount) || 0);
  const pricePerSheet = Math.round(Math.max(0, Number(item.pricePerSheet) || 0) * 100) / 100;
  const totalAmount = Math.round(sheetCount * pricePerSheet * 100) / 100;

  return [
    item.id,
    cleanDate ? `'${cleanDate}` : '',
    item.vehicleId || '',
    cleanPlate ? `'${cleanPlate}` : '',
    item.sellerName || '',
    item.bankName || '',
    cleanAccount ? `'${cleanAccount}` : '',
    sheetCount,
    pricePerSheet,
    totalAmount,
    item.note || '',
    item.recordedBy || '',
    item.recordedById || '',
    item.createdAt || nowIso,
    item.updatedAt || nowIso,
  ];
}

async function ensureWaterPaperPurchasesTabReady(spreadsheetId: string): Promise<any[][]> {
  let existingRows: any[][] = [];
  try {
    const res = await gasRequest(spreadsheetId, 'getData', WATER_PAPER_PURCHASES_TAB_NAME);
    existingRows = Array.isArray(res?.values) ? res.values : [];
  } catch {
    existingRows = [];
  }

  if (existingRows.length === 0) {
    try {
      await gasRequest(
        spreadsheetId,
        'createSheet',
        WATER_PAPER_PURCHASES_TAB_NAME,
        undefined,
        WATER_PAPER_PURCHASES_HEADERS
      );
    } catch {
      try {
        await gasRequest(spreadsheetId, 'addSheet', WATER_PAPER_PURCHASES_TAB_NAME);
      } catch {
        // Ignore if sheet already exists
      }
      await gasRequest(
        spreadsheetId,
        'appendRow',
        WATER_PAPER_PURCHASES_TAB_NAME,
        undefined,
        WATER_PAPER_PURCHASES_HEADERS
      );
    }
    return [WATER_PAPER_PURCHASES_HEADERS];
  }
  return existingRows;
}

export const fetchWaterPaperPurchasesFromSheet = async (
  spreadsheetId: string,
  options?: { forceSheets?: boolean; includeAllHistory?: boolean; daysBack?: number }
): Promise<WaterPaperPurchaseRecord[]> => {
  if (!options?.forceSheets && (await isSupabaseCorePrimaryActive())) {
    try {
      return await fetchWaterPaperPurchasesFromSupabase({
        includeAllHistory: options?.includeAllHistory,
        daysBack: options?.daysBack,
      });
    } catch {
      return [];
    }
  }
  if (!spreadsheetId) return [];
  try {
    const res = await gasRequest(spreadsheetId, 'getData', WATER_PAPER_PURCHASES_TAB_NAME);
    const values: any[][] = Array.isArray(res?.values) ? res.values : [];
    return parseWaterPaperPurchaseRows(values);
  } catch {
    return [];
  }
};

export const saveWaterPaperPurchaseToSheet = async (
  spreadsheetId: string,
  record: WaterPaperPurchaseRecord
): Promise<{ mode: 'updated' | 'appended' }> => {
  if (!record?.id) {
    throw new Error('Missing record');
  }
  if (await isSupabaseCorePrimaryActive()) {
    return await upsertWaterPaperPurchaseToSupabase(record);
  }
  if (!spreadsheetId) {
    throw new Error('Missing spreadsheetId or record');
  }
  const existingRows = await ensureWaterPaperPurchasesTabReady(spreadsheetId);
  const targetId = String(record.id).trim();
  let matchedRowIndex = -1;

  for (let i = 1; i < existingRows.length; i++) {
    const row = existingRows[i];
    if (!Array.isArray(row)) continue;
    const rowId = String(row[0] ?? '').replace(/^'+/, '').trim();
    if (targetId && rowId === targetId) {
      matchedRowIndex = i + 1;
      break;
    }
  }

  const serialized = serializeWaterPaperPurchaseRow(record);
  if (matchedRowIndex >= 2) {
    await applyRowMutationsDescending(
      spreadsheetId,
      WATER_PAPER_PURCHASES_TAB_NAME,
      new Map<number, any[]>([[matchedRowIndex, serialized]])
    );
    return { mode: 'updated' };
  }

  await appendRowsChunked(spreadsheetId, WATER_PAPER_PURCHASES_TAB_NAME, [serialized]);
  return { mode: 'appended' };
};

export const deleteWaterPaperPurchaseFromSheet = async (
  spreadsheetId: string,
  recordId: string
): Promise<number> => {
  if (!recordId) return 0;
  if (await isSupabaseCorePrimaryActive()) {
    return await deleteWaterPaperPurchaseFromSupabase(recordId);
  }
  if (!spreadsheetId) return 0;
  const existingRows = await ensureWaterPaperPurchasesTabReady(spreadsheetId);
  const target = String(recordId).trim();
  const deleteIndices: number[] = [];

  for (let i = 1; i < existingRows.length; i++) {
    const row = existingRows[i];
    if (!Array.isArray(row)) continue;
    const rowId = String(row[0] ?? '').replace(/^'+/, '').trim();
    if (rowId === target) {
      deleteIndices.push(i + 1);
    }
  }

  if (deleteIndices.length === 0) return 0;
  return await deleteRowsDescending(spreadsheetId, WATER_PAPER_PURCHASES_TAB_NAME, deleteIndices);
};

// ============================================================================
// Audit Logs — Monthly Tab Split (AuditLog_YYYY_MM) on Separate Audit Log Sheet
// ============================================================================

export const AUDIT_LOG_HEADERS: string[] = [
  'logId',
  'timestamp',
  'actorId',
  'actorName',
  'actorRole',
  'module',
  'action',
  'entityType',
  'entityId',
  'entityLabel',
  'summary',
  'changesJson',
  'status',
  'source',
  'device',
];

export function getBangkokMonthKey(dateInput?: Date | string): string {
  try {
    const d = dateInput ? new Date(dateInput) : new Date();
    const validDate = Number.isNaN(d.getTime()) ? new Date() : d;
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Bangkok',
      year: 'numeric',
      month: '2-digit',
    }).formatToParts(validDate);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    if (y && m) return `${y}_${m.padStart(2, '0')}`;
  } catch {
    // fallback
  }
  const now = new Date();
  return `${now.getFullYear()}_${String(now.getMonth() + 1).padStart(2, '0')}`;
}

export function getAuditLogTabName(monthKey?: string): string {
  const clean = String(monthKey || '').replace(/[^0-9_]/g, '').trim();
  const resolved = /^\d{4}_\d{2}$/.test(clean) ? clean : getBangkokMonthKey();
  return `AuditLog_${resolved}`;
}

const readyAuditLogTabCache = new Set<string>();

async function ensureAuditLogMonthlyTabReady(
  spreadsheetId: string,
  tabName: string
): Promise<void> {
  const cacheKey = `${spreadsheetId}::${tabName}`;
  if (readyAuditLogTabCache.has(cacheKey)) return;

  let existingRows: any[][] = [];
  try {
    const res = await gasRequest(spreadsheetId, 'getData', tabName);
    existingRows = Array.isArray(res?.values) ? res.values : [];
  } catch {
    existingRows = [];
  }

  if (existingRows.length === 0) {
    try {
      await gasRequest(spreadsheetId, 'createSheet', tabName, undefined, AUDIT_LOG_HEADERS);
    } catch {
      try {
        await gasRequest(spreadsheetId, 'addSheet', tabName);
      } catch {
        // Sheet may already exist
      }
      await gasRequest(spreadsheetId, 'appendRow', tabName, undefined, AUDIT_LOG_HEADERS);
    }
  }
  readyAuditLogTabCache.add(cacheKey);
}

function serializeAuditLogRow(entry: AuditLogEntry): any[] {
  let changesStr = '';
  if (entry.changes && Object.keys(entry.changes).length > 0) {
    try {
      const rawJson = JSON.stringify(entry.changes);
      changesStr = rawJson.length > 4000 ? `${rawJson.slice(0, 3997)}...` : rawJson;
    } catch {
      changesStr = '';
    }
  }
  return [
    entry.logId || '',
    entry.timestamp ? `'${entry.timestamp}` : '',
    entry.actorId ? `'${entry.actorId}` : '',
    entry.actorName || '',
    entry.actorRole || '',
    entry.module || 'system',
    entry.action || 'UPDATE',
    entry.entityType || '',
    entry.entityId ? `'${entry.entityId}` : '',
    entry.entityLabel || '',
    entry.summary || '',
    changesStr,
    entry.status || 'success',
    entry.source || '',
    entry.device || 'Desktop',
  ];
}

function parseAuditLogRows(values: any[][], monthKey: string): AuditLogEntry[] {
  if (!Array.isArray(values) || values.length <= 1) return [];
  const results: AuditLogEntry[] = [];
  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    if (!Array.isArray(row)) continue;
    const logId = String(row[0] ?? '').replace(/^'+/, '').trim();
    const timestamp = String(row[1] ?? '').replace(/^'+/, '').trim();
    const summary = String(row[10] ?? '').trim();
    if (!logId && !timestamp && !summary) continue;

    let changes: AuditLogEntry['changes'];
    const rawChanges = String(row[11] ?? '').trim();
    if (rawChanges) {
      try {
        const parsed = JSON.parse(rawChanges);
        if (parsed && typeof parsed === 'object') {
          changes = parsed;
        }
      } catch {
        // ignore malformed JSON
      }
    }

    const rawDevice = String(row[14] ?? '').trim();
    const rawStatus = String(row[12] ?? '').trim().toLowerCase();

    results.push({
      logId: logId || `log_row_${i + 1}`,
      timestamp,
      monthKey,
      actorId: String(row[2] ?? '').replace(/^'+/, '').trim(),
      actorName: String(row[3] ?? '').trim() || 'ไม่ระบุผู้ใช้',
      actorRole: String(row[4] ?? '').trim(),
      module: (String(row[5] ?? 'system').trim() || 'system') as AuditLogModule,
      action: (String(row[6] ?? 'UPDATE').trim() || 'UPDATE') as AuditLogAction,
      entityType: String(row[7] ?? '').trim(),
      entityId: String(row[8] ?? '').replace(/^'+/, '').trim(),
      entityLabel: String(row[9] ?? '').trim(),
      summary,
      changes,
      status: rawStatus === 'failed' ? 'failed' : 'success',
      source: String(row[13] ?? '').trim() || undefined,
      device: rawDevice === 'Mobile' ? 'Mobile' : 'Desktop',
    });
  }

  return results.sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
}

export const appendAuditLogsBatchToSheet = async (
  spreadsheetId: string,
  monthKey: string,
  entries: AuditLogEntry[]
): Promise<void> => {
  if (!spreadsheetId || !entries.length) return;
  const tabName = getAuditLogTabName(monthKey);
  const rows = entries.map(serializeAuditLogRow);
  try {
    await ensureAuditLogMonthlyTabReady(spreadsheetId, tabName);
    await appendRowsChunked(spreadsheetId, tabName, rows);
  } catch (err) {
    // Clear cache once in case the tab was deleted manually and retry once
    readyAuditLogTabCache.delete(`${spreadsheetId}::${tabName}`);
    await ensureAuditLogMonthlyTabReady(spreadsheetId, tabName);
    await appendRowsChunked(spreadsheetId, tabName, rows);
    void err;
  }
};

export const fetchAuditLogsFromSheet = async (
  spreadsheetId: string,
  monthKey: string
): Promise<AuditLogEntry[]> => {
  if (!spreadsheetId) return [];
  const tabName = getAuditLogTabName(monthKey);
  try {
    const res = await gasRequest(spreadsheetId, 'getData', tabName);
    const values: any[][] = Array.isArray(res?.values) ? res.values : [];
    if (values.length > 0) {
      readyAuditLogTabCache.add(`${spreadsheetId}::${tabName}`);
    }
    return parseAuditLogRows(values, monthKey);
  } catch {
    return [];
  }
};

export const listAuditLogMonthsFromSheet = async (
  spreadsheetId: string
): Promise<string[]> => {
  const currentMonth = getBangkokMonthKey();
  if (!spreadsheetId) return [currentMonth];
  try {
    const res = await gasRequest(spreadsheetId, 'getAllData', '');
    if (!res || typeof res !== 'object') return [currentMonth];
    const months = new Set<string>([currentMonth]);
    for (const tabName of Object.keys(res)) {
      const m = tabName.trim().match(/^AuditLog_(\d{4}_\d{2})$/i);
      if (m && m[1]) {
        months.add(m[1]);
      }
    }
    return Array.from(months).sort((a, b) => b.localeCompare(a));
  } catch {
    return [currentMonth];
  }
};



