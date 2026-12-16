import React, { useState, useEffect } from 'react';
import { SheetsConfig, LineSettings, StaffUser } from '../types';
import { sendLineNotification } from '../services/lineNotify';
import {
  testGasConnection,
  fixAndAlignOrderHeaders,
  ORDER_HEADERS_CANONICAL,
  DOMAIN_SHEET_TABS,
  DomainSheetTestResult,
  SheetDatabaseDomain,
  extractSheetId,
  resolveDomainSpreadsheetId,
  testDomainSheetConnection,
} from '../services/googleSheets';
import {
  DEFAULT_STORE_PHOTO_FOLDER_ID,
  DEFAULT_CHECKIN_PHOTO_FOLDER_ID,
  DEFAULT_ONLINE_PHOTO_FOLDER_ID,
  SLIP_DRIVE_FOLDER_ID,
  SLIP_DRIVE_FOLDER_URL,
  HIRED_TRANSFER_SLIP_SUBFOLDER_NAME,
  WAREHOUSE_SALE_SLIP_SUBFOLDER_NAME,
  extractDriveFolderId,
  getDriveFolderUrl,
  testDriveFolderConnection,
  DriveFolderTestResult,
} from '../services/googleDrive';
import {
  DEFAULT_ONLINE_SPREADSHEET_ID,
  extractGoogleSheetId,
  getGoogleSheetUrl,
  testOnlineSheetConnection,
  clearOnlineDeliveryCache,
  clearOnlineDeliveryPhotosCache,
  OnlineSheetTestResult,
} from '../services/onlineDeliverySheet';
import { GOOGLE_APPS_SCRIPT_CODE, GOOGLE_APPS_SCRIPT_MANIFEST } from '../data/gasScriptCode';
import {
  isPrivatePreviewOrigin,
  normalizePublicTrackingBaseUrl,
} from '../utils/trackingLink';
import {
  X,
  FileSpreadsheet,
  Bell,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
  RefreshCw,
  Plus,
  Send,
  Loader2,
  Key,
  Shield,
  HelpCircle,
  LogOut,
  Database,
  User,
  Copy,
  Check,
  Activity,
  Code,
  ChevronDown,
  ChevronUp,
  Table,
  Sparkles,
  HardDrive,
  FolderOpen,
  Camera,
  MapPin,
  Package,
  Settings,
  Link2,
  Gauge,
} from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import { CoreDbSupabaseSection } from './CoreDbMigrationModals';
import { SalesDbSupabaseSection } from './SalesDbMigrationModals';
import { LogisticsDbSupabaseSection } from './LogisticsDbMigrationModals';
import { OnlineOpsDbSupabaseSection } from './OnlineOpsDbMigrationModals';

interface SettingsModalProps {
  isOpen?: boolean;
  sheetsConfig: SheetsConfig;
  lineSettings: LineSettings;
  onUpdateSheetsConfig: (cfg: SheetsConfig) => void;
  onUpdateLineSettings: (settings: LineSettings) => void;
  onClose?: () => void;
  onRefreshFromSheets: () => Promise<void>;
  onShowToast?: (type: 'success' | 'error' | 'info', title: string, message: string) => void;
}

const ORDER_SCHEMA_COLS = [
  { col: 'A', id: 'orderNumber', thai: 'เลขที่ออเดอร์', desc: 'รหัสคำสั่งซื้อ เช่น ORD-202609-001' },
  { col: 'B', id: 'date', thai: 'วันที่', desc: 'วันที่สร้างออเดอร์ (YYYY-MM-DD)' },
  { col: 'C', id: 'time', thai: 'เวลา', desc: 'เวลาที่สร้าง (HH:mm)' },
  { col: 'D', id: 'salespersonId', thai: 'รหัสพนักงานขาย', desc: 'รหัสประจำตัวหรืออีเมลของเซลล์' },
  { col: 'E', id: 'salespersonName', thai: 'ชื่อพนักงานขาย', desc: 'ชื่อเซลล์ผู้เปิดออเดอร์' },
  { col: 'F', id: 'customerName', thai: 'ชื่อลูกค้า', desc: 'ชื่อร้านค้าหรือลูกค้า' },
  { col: 'G', id: 'customerPhone', thai: 'เบอร์ติดต่อ', desc: 'เบอร์โทรศัพท์ลูกค้า' },
  { col: 'H', id: 'requestedDeliveryDate', thai: 'วันที่ต้องการให้ส่ง', desc: 'วันที่นัดส่งสินค้า' },
  { col: 'I', id: 'itemName', thai: 'รายการสินค้า', desc: 'ชื่อสินค้า หรือ [แถมฟรี] ชื่อของแถม' },
  { col: 'J', id: 'quantity', thai: 'จำนวน', desc: 'จำนวนชิ้นหรือแพ็ค' },
  { col: 'K', id: 'totalAmount', thai: 'ยอดรวมก่อนลด', desc: 'ยอดรวมราคาสินค้า' },
  { col: 'L', id: 'discount', thai: 'ส่วนลด', desc: 'ส่วนลด (บาท)' },
  { col: 'M', id: 'netAmount', thai: 'ยอดเงินสุทธิ', desc: 'ยอดเงินที่ต้องชำระสุทธิ (บาท)' },
  { col: 'N', id: 'paymentMethod', thai: 'วิธีชำระเงิน', desc: 'เงินสด, โอนเงิน, หรือ เครดิต' },
  { col: 'O', id: 'note', thai: 'หมายเหตุ', desc: 'ข้อความบันทึกเพิ่มเติม' },
  { col: 'P', id: 'mapsUrl', thai: 'พิกัดแผนที่', desc: 'ลิงก์ Google Maps พิกัดส่งของ' },
  { col: 'Q', id: 'status', thai: 'สถานะ', desc: 'รอจัดส่ง, ยืนยันแล้ว, จัดส่งสำเร็จ, ยกเลิก' },
  { col: 'R', id: 'updatedAt', thai: 'อัปเดตล่าสุด', desc: 'วันเวลาบันทึก/แก้ไขล่าสุด' },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen = true,
  sheetsConfig,
  lineSettings,
  onUpdateSheetsConfig,
  onUpdateLineSettings,
  onRefreshFromSheets,
  onShowToast,
}) => {
  const [activeTab, setActiveTab] = useState<'sheets' | 'drive' | 'line'>('sheets');

  // Google Sheets state
  const [spreadsheetId, setSpreadsheetId] = useState(sheetsConfig?.spreadsheetId || '');
  const [salesSpreadsheetId, setSalesSpreadsheetId] = useState(sheetsConfig?.salesSpreadsheetId || '');
  const [logisticsSpreadsheetId, setLogisticsSpreadsheetId] = useState(
    sheetsConfig?.logisticsSpreadsheetId || ''
  );
  const [onlineOpsSpreadsheetId, setOnlineOpsSpreadsheetId] = useState(
    sheetsConfig?.onlineOpsSpreadsheetId || ''
  );
  const [auditLogSpreadsheetId, setAuditLogSpreadsheetId] = useState(
    sheetsConfig?.auditLogSpreadsheetId || ''
  );
  const [onlineSpreadsheetId, setOnlineSpreadsheetId] = useState(
    sheetsConfig?.onlineSpreadsheetId || DEFAULT_ONLINE_SPREADSHEET_ID
  );
  const [gasUrl, setGasUrl] = useState(sheetsConfig?.gasUrl || '');
  const [publicTrackingBaseUrl, setPublicTrackingBaseUrl] = useState(
    sheetsConfig?.publicTrackingBaseUrl || ''
  );
  const [requireDriverDailyMileage, setRequireDriverDailyMileage] = useState<boolean>(
    sheetsConfig?.requireDriverDailyMileage !== false
  );
  const [sheetName, setSheetName] = useState(sheetsConfig?.sheetName || 'รายการออเดอร์ (Orders)');
  const [sheetsMessage, setSheetsMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [driveSheets, setDriveSheets] = useState<Array<{ id: string; name: string }>>([]);
  const [isTestingOnlineSheet, setIsTestingOnlineSheet] = useState(false);
  const [onlineSheetTestResult, setOnlineSheetTestResult] = useState<OnlineSheetTestResult | null>(null);
  const [testingDomain, setTestingDomain] = useState<SheetDatabaseDomain | null>(null);
  const [domainTestResults, setDomainTestResults] = useState<
    Partial<Record<SheetDatabaseDomain, DomainSheetTestResult>>
  >({});

  // Google Drive Photo Folder state (storefront, check-in, and online delivery Delivered_Picture)
  const [storePhotoFolderId, setStorePhotoFolderId] = useState(sheetsConfig?.storePhotoFolderId || '');
  const [checkInPhotoFolderId, setCheckInPhotoFolderId] = useState(sheetsConfig?.checkInPhotoFolderId || '');
  const [onlinePhotoFolderId, setOnlinePhotoFolderId] = useState(
    sheetsConfig?.onlinePhotoFolderId || DEFAULT_ONLINE_PHOTO_FOLDER_ID
  );
  const [isTestingStoreFolder, setIsTestingStoreFolder] = useState(false);
  const [storeFolderTestResult, setStoreFolderTestResult] = useState<DriveFolderTestResult | null>(null);
  const [isTestingCheckInFolder, setIsTestingCheckInFolder] = useState(false);
  const [checkInFolderTestResult, setCheckInFolderTestResult] = useState<DriveFolderTestResult | null>(null);
  const [isTestingOnlinePhotoFolder, setIsTestingOnlinePhotoFolder] = useState(false);
  const [onlinePhotoFolderTestResult, setOnlinePhotoFolderTestResult] =
    useState<DriveFolderTestResult | null>(null);
  const [isTestingSlipFolder, setIsTestingSlipFolder] = useState(false);
  const [slipFolderTestResult, setSlipFolderTestResult] = useState<DriveFolderTestResult | null>(null);
  const [driveMessage, setDriveMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // GAS Test & Code state
  const [isTestingGas, setIsTestingGas] = useState(false);
  const [gasTestResult, setGasTestResult] = useState<{ success: boolean; message: string; isHtml?: boolean } | null>(null);
  const [isCopiedGasCode, setIsCopiedGasCode] = useState(false);
  const [isCopiedManifest, setIsCopiedManifest] = useState(false);
  const [showCodePreview, setShowCodePreview] = useState(false);

  // Line Settings state
  const [lineEnabled, setLineEnabled] = useState(lineSettings?.enabled || false);
  const [lineToken, setLineToken] = useState(lineSettings?.token || '');
  const [lineWebhookUrl, setLineWebhookUrl] = useState(lineSettings?.webhookUrl || '');
  const [isTestingLine, setIsTestingLine] = useState(false);
  const [lineTestResult, setLineTestResult] = useState<{ success: boolean; message: string } | null>(null);

  // Column Alignment & Database Repair state
  const [isFixingHeaders, setIsFixingHeaders] = useState(false);
  const [fixHeadersResult, setFixHeadersResult] = useState<{ success: boolean; message: string } | null>(null);
  const [showHeadersSchema, setShowHeadersSchema] = useState(false);

  // Sync state when modal is opened or configs change
  useEffect(() => {
    if (isOpen) {
      setSpreadsheetId(sheetsConfig?.spreadsheetId || '');
      setSalesSpreadsheetId(sheetsConfig?.salesSpreadsheetId || '');
      setLogisticsSpreadsheetId(sheetsConfig?.logisticsSpreadsheetId || '');
      setOnlineOpsSpreadsheetId(sheetsConfig?.onlineOpsSpreadsheetId || '');
      setAuditLogSpreadsheetId(sheetsConfig?.auditLogSpreadsheetId || '');
      setOnlineSpreadsheetId(sheetsConfig?.onlineSpreadsheetId || DEFAULT_ONLINE_SPREADSHEET_ID);
      setSheetName(sheetsConfig?.sheetName || 'รายการออเดอร์ (Orders)');
      setGasUrl(sheetsConfig?.gasUrl || '');
      setPublicTrackingBaseUrl(sheetsConfig?.publicTrackingBaseUrl || '');
      setRequireDriverDailyMileage(sheetsConfig?.requireDriverDailyMileage !== false);
      setStorePhotoFolderId(sheetsConfig?.storePhotoFolderId || '');
      setCheckInPhotoFolderId(sheetsConfig?.checkInPhotoFolderId || '');
      setOnlinePhotoFolderId(sheetsConfig?.onlinePhotoFolderId || DEFAULT_ONLINE_PHOTO_FOLDER_ID);
      setLineEnabled(lineSettings?.enabled || false);
      setLineToken(lineSettings?.token || '');
      setLineWebhookUrl(lineSettings?.webhookUrl || '');
      setSheetsMessage(null);
      setDriveMessage(null);
      setStoreFolderTestResult(null);
      setCheckInFolderTestResult(null);
      setOnlinePhotoFolderTestResult(null);
      setLineTestResult(null);
      setGasTestResult(null);
      setOnlineSheetTestResult(null);
      setDomainTestResults({});
    }
  }, [isOpen, sheetsConfig, lineSettings]);

  // Test GAS URL Connection
  const handleTestGas = async () => {
    setIsTestingGas(true);
    setGasTestResult(null);
    try {
      const res = await testGasConnection(gasUrl);
      setGasTestResult(res);
    } catch (err: any) {
      setGasTestResult({
        success: false,
        message: err.message || 'เกิดข้อผิดพลาดในการทดสอบ',
      });
    } finally {
      setIsTestingGas(false);
    }
  };

  // Test 2nd Google Sheet (Online Delivery) Connection
  const handleTestOnlineSheet = async () => {
    setIsTestingOnlineSheet(true);
    setOnlineSheetTestResult(null);
    try {
      const target = onlineSpreadsheetId.trim() || DEFAULT_ONLINE_SPREADSHEET_ID;
      const res = await testOnlineSheetConnection(target, gasUrl.trim() || undefined);
      setOnlineSheetTestResult(res);
    } catch (err: any) {
      setOnlineSheetTestResult({
        success: false,
        message: err?.message || 'เกิดข้อผิดพลาดในการทดสอบไฟล์งานออนไลน์',
      });
    } finally {
      setIsTestingOnlineSheet(false);
    }
  };

  // Test Domain Google Sheet Connection (Core / Sales / Logistics / Online Ops)
  const handleTestDomainSheet = async (domain: SheetDatabaseDomain, rawValue: string) => {
    const targetInput = rawValue.trim() || spreadsheetId.trim();
    setTestingDomain(domain);
    setDomainTestResults((prev) => {
      const next = { ...prev };
      delete next[domain];
      return next;
    });
    try {
      const res = await testDomainSheetConnection(targetInput, domain, gasUrl.trim() || undefined);
      setDomainTestResults((prev) => ({ ...prev, [domain]: res }));
    } catch (err: any) {
      setDomainTestResults((prev) => ({
        ...prev,
        [domain]: {
          success: false,
          message: err?.message || 'เกิดข้อผิดพลาดในการทดสอบการเชื่อมต่อ',
          spreadsheetId: extractSheetId(targetInput),
          foundTabs: [],
          missingTabs: [...DOMAIN_SHEET_TABS[domain]],
          totalTabsInFile: 0,
        },
      }));
    } finally {
      setTestingDomain(null);
    }
  };

  // Copy GAS Code
  const handleCopyGasCode = async () => {
    try {
      await navigator.clipboard.writeText(GOOGLE_APPS_SCRIPT_CODE);
      setIsCopiedGasCode(true);
      setTimeout(() => setIsCopiedGasCode(false), 2500);
    } catch (e) {
      const textArea = document.createElement('textarea');
      textArea.value = GOOGLE_APPS_SCRIPT_CODE;
      document.body.appendChild(textArea);
      textArea.select();
      document.execCommand('copy');
      document.body.removeChild(textArea);
      setIsCopiedGasCode(true);
      setTimeout(() => setIsCopiedGasCode(false), 2500);
    }
  };

  // Copy appsscript.json Manifest (forces Google Drive OAuth scope)
  const handleCopyManifest = async () => {
    try {
      await navigator.clipboard.writeText(GOOGLE_APPS_SCRIPT_MANIFEST);
      setIsCopiedManifest(true);
      setTimeout(() => setIsCopiedManifest(false), 2500);
    } catch {
      const textArea = document.createElement('textarea');
      textArea.value = GOOGLE_APPS_SCRIPT_MANIFEST;
      document.body.appendChild(textArea);
      textArea.select();
      document.execCommand('copy');
      document.body.removeChild(textArea);
      setIsCopiedManifest(true);
      setTimeout(() => setIsCopiedManifest(false), 2500);
    }
  };




  // Save manual Sheets configuration
  // Derived cleanId for display
  let currentCleanId = spreadsheetId.trim();
  if (currentCleanId.includes('/d/')) {
    const match = currentCleanId.match(/\/d\/([a-zA-Z0-9-_]+)/);
    if (match && match[1]) {
      currentCleanId = match[1];
    }
  }

  const resolvedStoreFolderId = extractDriveFolderId(storePhotoFolderId) || DEFAULT_STORE_PHOTO_FOLDER_ID;
  const resolvedCheckInFolderId = extractDriveFolderId(checkInPhotoFolderId) || DEFAULT_CHECKIN_PHOTO_FOLDER_ID;
  const resolvedOnlinePhotoFolderId =
    extractDriveFolderId(onlinePhotoFolderId) || DEFAULT_ONLINE_PHOTO_FOLDER_ID;

  const handleSaveSheetsConfig = () => {
    const cleanId = extractSheetId(spreadsheetId);
    const cleanSalesId = extractSheetId(salesSpreadsheetId);
    const cleanLogisticsId = extractSheetId(logisticsSpreadsheetId);
    const cleanOnlineOpsId = extractSheetId(onlineOpsSpreadsheetId);
    const cleanAuditLogId = extractSheetId(auditLogSpreadsheetId);

    const rawOnline = onlineSpreadsheetId.trim();
    const cleanOnlineId = rawOnline
      ? extractGoogleSheetId(rawOnline)
      : DEFAULT_ONLINE_SPREADSHEET_ID;

    if (rawOnline && !cleanOnlineId) {
      setSheetsMessage({
        type: 'error',
        text: 'รูปแบบลิงก์หรือรหัสไฟล์ Google Sheet งานออนไลน์ไม่ถูกต้อง กรุณาคัดลอก URL หรือ Spreadsheet ID อีกครั้ง',
      });
      return;
    }

    const prevOnlineId =
      extractGoogleSheetId(sheetsConfig?.onlineSpreadsheetId) || DEFAULT_ONLINE_SPREADSHEET_ID;
    if (cleanOnlineId !== prevOnlineId) {
      clearOnlineDeliveryCache();
    }

    const rawPublicTrackUrl = publicTrackingBaseUrl.trim();
    const cleanPublicTrackUrl = rawPublicTrackUrl
      ? normalizePublicTrackingBaseUrl(rawPublicTrackUrl)
      : '';
    if (rawPublicTrackUrl && !cleanPublicTrackUrl) {
      setSheetsMessage({
        type: 'error',
        text: 'รูปแบบโดเมนหน้าติดตามพัสดุ (Public Tracking URL) ไม่ถูกต้อง กรุณาระบุ URL ที่ขึ้นต้นด้วย https://',
      });
      return;
    }

    const updated: SheetsConfig = {
      ...sheetsConfig,
      spreadsheetId: cleanId,
      salesSpreadsheetId: cleanSalesId,
      logisticsSpreadsheetId: cleanLogisticsId,
      onlineOpsSpreadsheetId: cleanOnlineOpsId,
      auditLogSpreadsheetId: cleanAuditLogId,
      onlineSpreadsheetId: cleanOnlineId,
      sheetName: sheetName.trim() || 'รายการออเดอร์ (Orders)',
      spreadsheetUrl: cleanId
        ? `https://docs.google.com/spreadsheets/d/${cleanId}/edit`
        : '',
      gasUrl: gasUrl.trim(),
      publicTrackingBaseUrl: cleanPublicTrackUrl,
      requireDriverDailyMileage,
      storePhotoFolderId: extractDriveFolderId(storePhotoFolderId) || sheetsConfig?.storePhotoFolderId || '',
      checkInPhotoFolderId: extractDriveFolderId(checkInPhotoFolderId) || sheetsConfig?.checkInPhotoFolderId || '',
      onlinePhotoFolderId:
        extractDriveFolderId(onlinePhotoFolderId) ||
        sheetsConfig?.onlinePhotoFolderId ||
        DEFAULT_ONLINE_PHOTO_FOLDER_ID,
    };
    setSpreadsheetId(cleanId);
    setSalesSpreadsheetId(cleanSalesId);
    setLogisticsSpreadsheetId(cleanLogisticsId);
    setOnlineOpsSpreadsheetId(cleanOnlineOpsId);
    setAuditLogSpreadsheetId(cleanAuditLogId);
    setOnlineSpreadsheetId(cleanOnlineId);
    setPublicTrackingBaseUrl(cleanPublicTrackUrl);
    onUpdateSheetsConfig(updated);
    setSheetsMessage({
      type: 'success',
      text: 'บันทึกและซิงค์การตั้งค่าไปยัง Google Sheets เรียบร้อย (เครื่องอื่นจะได้รับค่าล่าสุดอัตโนมัติ)',
    });
  };

  const handleSaveDriveConfig = () => {
    setDriveMessage(null);
    const rawStore = storePhotoFolderId.trim();
    const rawCheckIn = checkInPhotoFolderId.trim();
    const rawOnlinePhoto = onlinePhotoFolderId.trim();

    const cleanStoreId = rawStore ? extractDriveFolderId(rawStore) : '';
    const cleanCheckInId = rawCheckIn ? extractDriveFolderId(rawCheckIn) : '';
    const cleanOnlinePhotoId = rawOnlinePhoto
      ? extractDriveFolderId(rawOnlinePhoto)
      : DEFAULT_ONLINE_PHOTO_FOLDER_ID;

    if (rawStore && !cleanStoreId) {
      setDriveMessage({
        type: 'error',
        text: 'รูปแบบ Folder ID / ลิงก์ของโฟลเดอร์รูปร้านค้าไม่ถูกต้อง กรุณาคัดลอก URL โฟลเดอร์ Google Drive อีกครั้ง',
      });
      return;
    }

    if (rawCheckIn && !cleanCheckInId) {
      setDriveMessage({
        type: 'error',
        text: 'รูปแบบ Folder ID / ลิงก์ของโฟลเดอร์รูปเช็คอินไม่ถูกต้อง กรุณาคัดลอก URL โฟลเดอร์ Google Drive อีกครั้ง',
      });
      return;
    }

    if (rawOnlinePhoto && !cleanOnlinePhotoId) {
      setDriveMessage({
        type: 'error',
        text: 'รูปแบบ Folder ID / ลิงก์ของโฟลเดอร์รูปงานออนไลน์ (Delivered_Picture) ไม่ถูกต้อง กรุณาคัดลอก URL โฟลเดอร์ Google Drive อีกครั้ง',
      });
      return;
    }

    const prevOnlinePhotoId =
      extractDriveFolderId(sheetsConfig?.onlinePhotoFolderId) || DEFAULT_ONLINE_PHOTO_FOLDER_ID;
    if (cleanOnlinePhotoId !== prevOnlinePhotoId) {
      clearOnlineDeliveryPhotosCache();
    }

    const updated: SheetsConfig = {
      ...sheetsConfig,
      spreadsheetId: currentCleanId || sheetsConfig.spreadsheetId,
      sheetName: sheetName.trim() || sheetsConfig.sheetName || 'รายการออเดอร์ (Orders)',
      gasUrl: gasUrl.trim() || sheetsConfig.gasUrl || '',
      storePhotoFolderId: cleanStoreId,
      checkInPhotoFolderId: cleanCheckInId,
      onlinePhotoFolderId: cleanOnlinePhotoId,
    };
    setStorePhotoFolderId(cleanStoreId);
    setCheckInPhotoFolderId(cleanCheckInId);
    setOnlinePhotoFolderId(cleanOnlinePhotoId);
    onUpdateSheetsConfig(updated);
    setDriveMessage({
      type: 'success',
      text: 'บันทึกและซิงค์โฟลเดอร์ Google Drive ไปยัง Google Sheets เรียบร้อย (เครื่องอื่นจะได้รับค่าล่าสุดอัตโนมัติ)',
    });
  };

  const handleTestStoreFolder = async () => {
    setIsTestingStoreFolder(true);
    setStoreFolderTestResult(null);
    try {
      const target = storePhotoFolderId.trim() || DEFAULT_STORE_PHOTO_FOLDER_ID;
      const res = await testDriveFolderConnection(target, gasUrl, currentCleanId);
      setStoreFolderTestResult(res);
    } catch (err: any) {
      setStoreFolderTestResult({
        success: false,
        message: err?.message || 'ไม่สามารถทดสอบการเชื่อมต่อโฟลเดอร์รูปร้านค้าได้',
      });
    } finally {
      setIsTestingStoreFolder(false);
    }
  };

  const handleTestCheckInFolder = async () => {
    setIsTestingCheckInFolder(true);
    setCheckInFolderTestResult(null);
    try {
      const target = checkInPhotoFolderId.trim() || DEFAULT_CHECKIN_PHOTO_FOLDER_ID;
      const res = await testDriveFolderConnection(target, gasUrl, currentCleanId);
      setCheckInFolderTestResult(res);
    } catch (err: any) {
      setCheckInFolderTestResult({
        success: false,
        message: err?.message || 'ไม่สามารถทดสอบการเชื่อมต่อโฟลเดอร์รูปเช็คอินได้',
      });
    } finally {
      setIsTestingCheckInFolder(false);
    }
  };

  const handleTestOnlinePhotoFolder = async () => {
    setIsTestingOnlinePhotoFolder(true);
    setOnlinePhotoFolderTestResult(null);
    try {
      const target = onlinePhotoFolderId.trim() || DEFAULT_ONLINE_PHOTO_FOLDER_ID;
      const res = await testDriveFolderConnection(target, gasUrl, currentCleanId);
      setOnlinePhotoFolderTestResult(res);
    } catch (err: any) {
      setOnlinePhotoFolderTestResult({
        success: false,
        message: err?.message || 'ไม่สามารถทดสอบการเชื่อมต่อโฟลเดอร์รูปจัดส่งงานออนไลน์ได้',
      });
    } finally {
      setIsTestingOnlinePhotoFolder(false);
    }
  };

  const handleTestSlipFolder = async () => {
    setIsTestingSlipFolder(true);
    setSlipFolderTestResult(null);
    try {
      const res = await testDriveFolderConnection(SLIP_DRIVE_FOLDER_ID, gasUrl, currentCleanId);
      setSlipFolderTestResult(res);
    } catch (err: any) {
      setSlipFolderTestResult({
        success: false,
        message: err?.message || 'ไม่สามารถทดสอบการเชื่อมต่อโฟลเดอร์เก็บสลิปได้',
      });
    } finally {
      setIsTestingSlipFolder(false);
    }
  };

  // Adjust and Align Order Headers on Google Sheets (routes to Sales DB if separated, else Core Master)
  const handleFixOrderHeaders = async () => {
    const cleanId = resolveDomainSpreadsheetId(
      { spreadsheetId, salesSpreadsheetId },
      'sales'
    );
    if (!cleanId) {
      setFixHeadersResult({ success: false, message: 'กรุณากรอก Google Spreadsheet ID ก่อนดำเนินการ' });
      return;
    }

    setIsFixingHeaders(true);
    setFixHeadersResult(null);
    try {
      const targetSheet = sheetName.trim() || 'Orders';
      const res = await fixAndAlignOrderHeaders(cleanId, targetSheet);
      setFixHeadersResult(res);
      // Automatically refresh app data to load properly
      await onRefreshFromSheets().catch(() => {});
    } catch (err: any) {
      setFixHeadersResult({
        success: false,
        message: err.message || 'เกิดข้อผิดพลาดในการปรับปรุงหัวคอลัมภ์',
      });
    } finally {
      setIsFixingHeaders(false);
    }
  };

  // Save Line Settings
  const handleSaveLineSettings = () => {
    const updated: LineSettings = {
      enabled: lineEnabled,
      token: lineToken.trim(),
      webhookUrl: lineWebhookUrl.trim(),
      notifyOnNewOrder: true,
      notifyOnStatusChange: true,
    };
    onUpdateLineSettings(updated);
    setLineTestResult({ success: true, message: 'บันทึกการตั้งค่า LINE เรียบร้อย' });
  };

  // Send Test LINE Notification
  const handleTestLine = async () => {
    setIsTestingLine(true);
    setLineTestResult(null);
    try {
      const sampleOrder: any = {
        orderNumber: 'TEST-' + Math.floor(1000 + Math.random() * 9000),
        createdAt: new Date().toISOString(),
        salespersonName: 'สมชาย ใจดี (ทดสอบระบบ)',
        customerName: 'คุณทดสอบ ระบบไลน์',
        customerPhone: '081-234-5678',
        items: [
          { name: 'น้ำดื่มบรรจุขวด 600 ml (แพ็ค 12)', quantity: 5, unitPrice: 65, subtotal: 325 },
        ],
        totalAmount: 325,
        discount: 0,
        netAmount: 325,
        paymentMethod: 'transfer',
        note: 'ข้อความทดสอบการเชื่อมต่อระบบแจ้งเตือน LINE Notify',
        location: {
          address: 'กรุงเทพมหานคร',
          mapsUrl: 'https://maps.google.com/?q=13.7563,100.5018',
        },
        status: 'pending',
      };

      const res = await sendLineNotification(sampleOrder, lineToken, lineWebhookUrl);
      setLineTestResult(res);
    } catch (err: any) {
      setLineTestResult({ success: false, message: err.message || 'ทดสอบล้มเหลว' });
    } finally {
      setIsTestingLine(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div id="settings-page-view" className="w-full space-y-5 pb-16">
      {/* Unified Full-Width Settings Card */}
      <div
        id="settings-modal-card"
        className="w-full bg-white rounded-2xl shadow-xs border border-slate-200/80 overflow-hidden flex flex-col"
      >
        {/* Header */}
        <div className="p-5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-xl page-header-icon flex items-center justify-center shrink-0">
              <Settings className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight">
                ตั้งค่าระบบ & การเชื่อมต่อ
              </h1>
              <p className="text-xs text-slate-500 mt-1">
                จัดการฐานข้อมูล Google Sheets, โฟลเดอร์รูปภาพ Google Drive และการแจ้งเตือนผ่าน LINE
              </p>
            </div>
          </div>
        </div>

        {/* Segmented Tab Switcher (Matches Other Pages) */}
        <div className="px-5 py-3 bg-slate-50/70 border-b border-slate-100 overflow-x-auto">
          <div className="inline-flex items-center p-1 rounded-xl bg-slate-200/60 gap-1">
            <button
              type="button"
              onClick={() => setActiveTab('sheets')}
              className={`inline-flex items-center gap-2 px-4 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer whitespace-nowrap ${
                activeTab === 'sheets'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <BrandLogo brand="google-sheets" className="w-4 h-4 text-[#34A853] shrink-0" />
              <span>ฐานข้อมูล Google Sheets</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('drive')}
              className={`inline-flex items-center gap-2 px-4 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer whitespace-nowrap ${
                activeTab === 'drive'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <BrandLogo brand="google-drive" className="w-4 h-4 text-[#4285F4] shrink-0" />
              <span>Google Drive รูปภาพ</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('line')}
              className={`inline-flex items-center gap-2 px-4 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer whitespace-nowrap ${
                activeTab === 'line'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <BrandLogo brand="line" className="w-4 h-4 text-[#00C300] shrink-0" />
              <span>แจ้งเตือนผ่าน LINE</span>
            </button>
          </div>
        </div>

        {/* Tab Content */}
        <div className="p-5 sm:p-6 space-y-5">
          {/* TAB 1: GOOGLE SHEETS */}
          {activeTab === 'sheets' && (
            <div className="space-y-4">
              {sheetsMessage && (
                <div
                  className={`p-3 rounded-xl text-xs font-medium flex items-center gap-2 ${
                    sheetsMessage.type === 'success'
                      ? 'bg-blue-50 text-blue-800 border border-blue-200'
                      : 'bg-rose-50 text-rose-800 border border-rose-200'
                  }`}
                >
                  {sheetsMessage.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0" />
                  )}
                  <span>{sheetsMessage.text}</span>
                </div>              )}

              {/* Driver Daily Start/End Odometer Enforcement Setting */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-start gap-3.5 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-200/80 text-blue-700 flex items-center justify-center shrink-0">
                    <Gauge className="w-5 h-5" />
                  </div>
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <h2 className="text-sm font-bold text-slate-900">
                        บังคับบันทึกเลขไมล์ไป–กลับ (พนักงานขับรถ)
                      </h2>
                      <span className="text-xs font-medium text-slate-500">
                        · รีเซ็ตทุก 05:00 น. · ซิงค์ค่าใช้จ่ายรายวัน &amp; ไมล์รถอัตโนมัติ
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      เด้งหน้าต่างบังคับกรอก <strong>เลขไมล์ไป + ถ่ายรูปหน้าปัด</strong> ในครั้งแรกที่พนักงานขับรถเปิดเมนู &ldquo;งานจัดส่งของฉัน&rdquo; ของแต่ละวัน และบังคับกรอก <strong>เลขไมล์กลับ + ถ่ายรูปหน้าปัด</strong> เมื่อจัดส่งครบทุกจุดหรือเมื่อกดปุ่ม &ldquo;ปิดงาน&rdquo; (ไม่บังคับแอดมินที่ดูภาพรวม)
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-200/70">
                  <span
                    className={`text-xs font-bold whitespace-nowrap ${
                      requireDriverDailyMileage ? 'text-emerald-700' : 'text-slate-500'
                    }`}
                  >
                    {requireDriverDailyMileage ? 'เปิดบังคับใช้งาน' : 'ปิดการบังคับ'}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={requireDriverDailyMileage}
                    aria-label="เปิดหรือปิดการบังคับบันทึกเลขไมล์ไป-กลับสำหรับพนักงานขับรถ"
                    onClick={() => {
                      const nextVal = !requireDriverDailyMileage;
                      setRequireDriverDailyMileage(nextVal);
                      onUpdateSheetsConfig({
                        ...sheetsConfig,
                        requireDriverDailyMileage: nextVal,
                      });
                    }}
                    className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 ${
                      requireDriverDailyMileage ? 'bg-blue-600' : 'bg-slate-300'
                    }`}
                  >
                    <span
                      className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition-transform ${
                        requireDriverDailyMileage ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>
              </div>

              <div className="space-y-4 pt-2">
                <CoreDbSupabaseSection
                  coreSpreadsheetId={extractSheetId(spreadsheetId) || sheetsConfig?.spreadsheetId || ''}
                  gasUrl={gasUrl.trim() || sheetsConfig?.gasUrl}
                  onAfterMigration={onRefreshFromSheets}
                  onShowToast={onShowToast}
                />

                <SalesDbSupabaseSection
                  salesSpreadsheetId={
                    extractSheetId(salesSpreadsheetId) ||
                    extractSheetId(sheetsConfig?.salesSpreadsheetId) ||
                    extractSheetId(spreadsheetId) ||
                    sheetsConfig?.spreadsheetId ||
                    ''
                  }
                  orderSheetName={sheetName || sheetsConfig?.sheetName}
                  onAfterMigration={onRefreshFromSheets}
                  onShowToast={onShowToast}
                />

                <LogisticsDbSupabaseSection
                  logisticsSpreadsheetId={
                    extractSheetId(logisticsSpreadsheetId) ||
                    extractSheetId(sheetsConfig?.logisticsSpreadsheetId) ||
                    extractSheetId(spreadsheetId) ||
                    sheetsConfig?.spreadsheetId ||
                    ''
                  }
                  onAfterMigration={onRefreshFromSheets}
                  onShowToast={onShowToast}
                />

                <OnlineOpsDbSupabaseSection
                  onlineOpsSpreadsheetId={
                    extractSheetId(onlineOpsSpreadsheetId) ||
                    extractSheetId(sheetsConfig?.onlineOpsSpreadsheetId) ||
                    extractSheetId(spreadsheetId) ||
                    sheetsConfig?.spreadsheetId ||
                    ''
                  }
                  onAfterMigration={onRefreshFromSheets}
                  onShowToast={onShowToast}
                />

                <div className="bg-blue-50/50 p-4 rounded-xl border border-blue-100 flex items-start gap-3">
                  <BrandLogo brand="google-sheets" className="w-5 h-5 text-[#34A853] shrink-0 mt-0.5" />
                  <div>
                    <h4 className="text-sm font-bold text-blue-900 mb-1">ดึงข้อมูลอัตโนมัติ (Auto-Sync)</h4>
                    <p className="text-xs text-blue-700 leading-relaxed">
                      ระบบจะทำการดึงข้อมูลออเดอร์ ลูกค้า สินค้า และพนักงาน <strong>โดยอัตโนมัติทุกครั้งที่คุณเปิดแอปพลิเคชัน</strong> ไม่จำเป็นต้องกดปุ่มซิงค์ข้อมูลเอง
                    </p>
                  </div>
                </div>

                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                    <label className="block text-xs font-semibold text-slate-700">
                      Google Spreadsheet ID (ไฟล์หลักกลาง · Core Master)
                    </label>
                    <button
                      type="button"
                      onClick={() => handleTestDomainSheet('core', spreadsheetId)}
                      disabled={testingDomain === 'core' || !spreadsheetId.trim()}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-bold bg-blue-50 text-blue-700 hover:bg-blue-100 rounded-lg transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      {testingDomain === 'core' ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>กำลังทดสอบ...</span>
                        </>
                      ) : (
                        <>
                          <Activity className="w-3.5 h-3.5 text-blue-600" />
                          <span>ทดสอบแท็บไฟล์หลัก</span>
                        </>
                      )}
                    </button>
                  </div>
                  <input
                    type="text"
                    value={spreadsheetId}
                    onChange={(e) => {
                      setSpreadsheetId(e.target.value);
                      setDomainTestResults((prev) => {
                        const next = { ...prev };
                        delete next.core;
                        return next;
                      });
                    }}
                    placeholder="เช่น 1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms"
                    className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500"
                  />
                  <span className="text-[10px] text-slate-400 mt-0.5 block">
                    เก็บข้อมูลกลาง (Users, ระดับสิทธิ์, Products, routes, SystemConfig) และใช้เป็นไฟล์สำรองอัตโนมัติสำหรับแผนกที่ยังไม่ได้แยกไฟล์
                  </span>
                  {domainTestResults.core && (
                    <div
                      className={`mt-2 p-2.5 rounded-xl text-[11px] flex items-start gap-2 ${
                        domainTestResults.core.success
                          ? 'bg-emerald-50 text-emerald-900 border border-emerald-200'
                          : 'bg-rose-50 text-rose-900 border border-rose-200'
                      }`}
                    >
                      {domainTestResults.core.success ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                      ) : (
                        <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
                      )}
                      <div className="space-y-0.5 min-w-0">
                        <div className="font-semibold">{domainTestResults.core.message}</div>
                        {domainTestResults.core.success && domainTestResults.core.missingTabs.length > 0 && (
                          <div className="text-[10px] text-amber-800">
                            ยังไม่พบแท็บ: {domainTestResults.core.missingTabs.join(', ')}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    ชื่อแท็บออเดอร์หลัก (Sheet Name)
                  </label>
                  <input
                    type="text"
                    value={sheetName}
                    onChange={(e) => setSheetName(e.target.value)}
                    placeholder="รายการออเดอร์ (Orders)"
                    className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                {/* Multi-Workbook Domain Sheet Split Section */}
                <div className="p-4 bg-slate-50/90 border border-slate-200 rounded-xl space-y-3">
                  <div className="flex items-start gap-2.5">
                    <Database className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <h4 className="text-xs font-bold text-slate-900">
                        แยกไฟล์ฐานข้อมูลตามแผนก (Multi-Workbook · ไม่บังคับ)
                      </h4>
                      <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">
                        แยกไฟล์ Google Sheet สำหรับแต่ละแผนกเพื่อให้โหลดเร็วและจัดการง่ายขึ้น <strong>หากเว้นว่าง ระบบจะใช้ไฟล์หลักด้านบนโดยอัตโนมัติ</strong> (แชร์สิทธิ์ไฟล์ใหม่ให้บัญชีเจ้าของ GAS เป็น Editor แล้ววาง URL หรือ ID ด้านล่าง)
                      </p>
                    </div>
                  </div>

                  <div className="space-y-3">
                    {(
                      [
                        {
                          domain: 'sales' as SheetDatabaseDomain,
                          title: 'ฐานข้อมูลฝ่ายขาย (Sales DB)',
                          value: salesSpreadsheetId,
                          setter: setSalesSpreadsheetId,
                          tabsDesc: 'Orders, Customers, CheckIn, Expenses, Deposits',
                          inputId: 'input-sales-spreadsheet-id',
                        },
                        {
                          domain: 'logistics' as SheetDatabaseDomain,
                          title: 'ฐานข้อมูลโลจิสติกส์และกองรถ (Logistics DB)',
                          value: logisticsSpreadsheetId,
                          setter: setLogisticsSpreadsheetId,
                          tabsDesc:
                            'FleetVehicles, HiredVehicles, HiredRateConfig, HiredTransferSlips, VehicleMaintenance, PartnerDeposit*, DailyRouteSchedules, RouteScheduleHistory',
                          inputId: 'input-logistics-spreadsheet-id',
                        },
                        {
                          domain: 'onlineOps' as SheetDatabaseDomain,
                          title: 'ฐานข้อมูลแอดมินออนไลน์ & จัดส่งออนไลน์ (Online Ops DB)',
                          value: onlineOpsSpreadsheetId,
                          setter: setOnlineOpsSpreadsheetId,
                          tabsDesc:
                            'OnlineDeliveryPlan, OnlinePostalRoutes, OnlineDeliveryPOD, OnlineAddressPins, OnlineTaxInvoices, OnlineCustomerCases (แยกต่างหากจากไฟล์สรุป Completed_Jobs ด้านล่าง)',
                          inputId: 'input-online-ops-spreadsheet-id',
                        },
                        {
                          domain: 'auditLog' as SheetDatabaseDomain,
                          title: 'ฐานข้อมูลประวัติการใช้งาน (Audit Log DB)',
                          value: auditLogSpreadsheetId,
                          setter: setAuditLogSpreadsheetId,
                          tabsDesc:
                            'สร้างแท็บรายเดือนอัตโนมัติ (AuditLog_YYYY_MM เช่น AuditLog_2026_12) เก็บประวัติการทำงานทุกขั้นตอนโดยไม่ทำให้ไฟล์หลักช้า',
                          inputId: 'input-audit-log-spreadsheet-id',
                        },
                      ] as const
                    ).map((item) => {
                      const cleanVal = extractSheetId(item.value);
                      const isSeparated = Boolean(cleanVal && cleanVal !== currentCleanId);
                      const testRes = domainTestResults[item.domain];
                      const isTestingThis = testingDomain === item.domain;

                      return (
                        <div
                          key={item.domain}
                          className="p-3 bg-white border border-slate-200 rounded-xl space-y-2"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <FileSpreadsheet className="w-4 h-4 text-emerald-600 shrink-0" />
                              <label
                                htmlFor={item.inputId}
                                className="text-xs font-bold text-slate-800"
                              >
                                {item.title}
                              </label>
                              <span
                                className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-md ${
                                  isSeparated
                                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                    : 'bg-slate-100 text-slate-500 border border-slate-200'
                                }`}
                              >
                                {isSeparated ? 'แยกไฟล์แล้ว' : 'ใช้ไฟล์หลัก (Fallback)'}
                              </span>
                            </div>

                            <div className="flex items-center gap-1.5">
                              {cleanVal && (
                                <a
                                  href={getGoogleSheetUrl(cleanVal)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 rounded-lg transition-colors"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                  <span>เปิดไฟล์</span>
                                </a>
                              )}
                              <button
                                type="button"
                                onClick={() => handleTestDomainSheet(item.domain, item.value)}
                                disabled={isTestingThis || (!item.value.trim() && !spreadsheetId.trim())}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-bold bg-blue-50 text-blue-700 hover:bg-blue-100 rounded-lg transition-colors disabled:opacity-50 cursor-pointer"
                              >
                                {isTestingThis ? (
                                  <>
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    <span>กำลังทดสอบ...</span>
                                  </>
                                ) : (
                                  <>
                                    <Activity className="w-3.5 h-3.5 text-blue-600" />
                                    <span>ทดสอบการเชื่อมต่อ</span>
                                  </>
                                )}
                              </button>
                            </div>
                          </div>

                          <input
                            id={item.inputId}
                            type="text"
                            value={item.value}
                            onChange={(e) => {
                              item.setter(e.target.value);
                              setDomainTestResults((prev) => {
                                const next = { ...prev };
                                delete next[item.domain];
                                return next;
                              });
                            }}
                            placeholder="เว้นว่างเพื่อใช้ไฟล์หลักเดิม หรือวาง URL / Spreadsheet ID ของไฟล์แผนกนี้"
                            className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500"
                          />
                          <span className="text-[10px] text-slate-500 block leading-relaxed">
                            แท็บที่เก็บในไฟล์นี้: <strong>{item.tabsDesc}</strong>
                          </span>

                          {testRes && (
                            <div
                              className={`p-2.5 rounded-xl text-[11px] flex items-start gap-2 ${
                                testRes.success
                                  ? 'bg-emerald-50 text-emerald-900 border border-emerald-200'
                                  : 'bg-rose-50 text-rose-900 border border-rose-200'
                              }`}
                            >
                              {testRes.success ? (
                                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                              ) : (
                                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                              )}
                              <div className="space-y-1 min-w-0">
                                <div className="font-bold">{testRes.message}</div>
                                {testRes.success && testRes.foundTabs.length > 0 && (
                                  <div className="text-[10px] text-emerald-800">
                                    พบแล้ว: {testRes.foundTabs.join(', ')}
                                  </div>
                                )}
                                {testRes.success && testRes.missingTabs.length > 0 && (
                                  <div className="text-[10px] text-amber-800">
                                    ยังไม่พบในไฟล์นี้ (ระบบจะสร้างให้อัตโนมัติเมื่อบันทึก หรือคัดลอกจากไฟล์เดิม):{' '}
                                    {testRes.missingTabs.join(', ')}
                                  </div>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Legacy Online Delivery Sheet (Jobs / Completed_Jobs / Drivers — kept separate) */}
                <div className="p-3.5 bg-slate-50/90 border border-slate-200 rounded-xl space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Package className="w-4 h-4 text-blue-600 shrink-0" />
                      <label
                        htmlFor="input-online-spreadsheet-id"
                        className="text-xs font-bold text-slate-800"
                      >
                        Google Sheet สรุปจัดส่งออนไลน์เดิม (Jobs / Completed_Jobs / Drivers · แยกต่างหาก)
                      </label>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {extractGoogleSheetId(onlineSpreadsheetId || DEFAULT_ONLINE_SPREADSHEET_ID) && (
                        <a
                          href={getGoogleSheetUrl(onlineSpreadsheetId || DEFAULT_ONLINE_SPREADSHEET_ID)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 rounded-lg transition-colors"
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span>เปิดไฟล์</span>
                        </a>
                      )}
                      <button
                        id="btn-test-online-sheet"
                        type="button"
                        onClick={handleTestOnlineSheet}
                        disabled={isTestingOnlineSheet}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-bold bg-blue-50 text-blue-700 hover:bg-blue-100 rounded-lg transition-colors disabled:opacity-50 cursor-pointer"
                      >
                        {isTestingOnlineSheet ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            <span>กำลังทดสอบ...</span>
                          </>
                        ) : (
                          <>
                            <Activity className="w-3.5 h-3.5 text-blue-600" />
                            <span>ทดสอบการเชื่อมต่อ</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  <input
                    id="input-online-spreadsheet-id"
                    type="text"
                    value={onlineSpreadsheetId}
                    onChange={(e) => {
                      setOnlineSpreadsheetId(e.target.value);
                      setOnlineSheetTestResult(null);
                    }}
                    placeholder={`วาง URL หรือ Spreadsheet ID (ค่าเริ่มต้น: ${DEFAULT_ONLINE_SPREADSHEET_ID})`}
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500"
                  />
                  <span className="text-[10px] text-slate-500 block">
                    อ่านข้อมูลจากแท็บ <strong>Jobs</strong>, <strong>Completed_Jobs</strong> และจับคู่รายชื่อคนขับจากแท็บ <strong>Drivers</strong> สำหรับเมนู <strong>งานออนไลน์ &gt; ข้อมูลการจัดส่ง</strong> เท่านั้น (ไม่โหลดตอนเปิดแอปหลัก · วาง URL เต็มหรือรหัส ID ได้ทันที)
                  </span>

                  {onlineSheetTestResult && (
                    <div
                      className={`p-3 rounded-xl text-xs flex items-start gap-2.5 ${
                        onlineSheetTestResult.success
                          ? 'bg-emerald-50 text-emerald-900 border border-emerald-200'
                          : 'bg-rose-50 text-rose-900 border border-rose-200'
                      }`}
                    >
                      {onlineSheetTestResult.success ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      ) : (
                        <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                      )}
                      <div className="space-y-1 min-w-0">
                        <div className="font-bold">
                          {onlineSheetTestResult.success
                            ? 'เชื่อมต่อไฟล์ Google Sheet งานออนไลน์สำเร็จ!'
                            : 'ไม่สามารถเชื่อมต่อไฟล์งานออนไลน์ได้'}
                        </div>
                        <div className="text-[11px] leading-relaxed opacity-90">
                          {onlineSheetTestResult.message}
                        </div>
                        {onlineSheetTestResult.success &&
                          onlineSheetTestResult.sampleTabNames &&
                          onlineSheetTestResult.sampleTabNames.length > 0 && (
                            <div className="text-[11px] text-emerald-800/80">
                              ตัวอย่างแท็บล่าสุด: {onlineSheetTestResult.sampleTabNames.join(' · ')}
                            </div>
                          )}
                      </div>
                    </div>
                  )}
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-semibold text-slate-700">
                      Google Apps Script URL (GAS URL)
                    </label>
                    <button
                      type="button"
                      onClick={handleTestGas}
                      disabled={isTestingGas || !gasUrl.trim()}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-bold bg-blue-50 text-blue-700 hover:bg-blue-100 rounded-lg transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      {isTestingGas ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>กำลังทดสอบ...</span>
                        </>
                      ) : (
                        <>
                          <Activity className="w-3.5 h-3.5 text-blue-600" />
                          <span>ทดสอบการเชื่อมต่อ</span>
                        </>
                      )}
                    </button>
                  </div>
                  <input
                    type="text"
                    value={gasUrl}
                    onChange={(e) => {
                      setGasUrl(e.target.value);
                      setGasTestResult(null);
                    }}
                    placeholder="https://script.google.com/macros/s/.../exec"
                    className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500"
                  />
                  <span className="text-[10px] text-slate-400 mt-0.5 block">
                    (เป็น Web App URL ที่ได้จากการ Deploy Apps Script ของคุณ ลงท้ายด้วย /exec)
                  </span>

                  {/* GAS Test Result Alert */}
                  {gasTestResult && (
                    <div
                      className={`mt-2.5 p-3 rounded-xl text-xs flex items-start gap-2.5 transition-all ${
                        gasTestResult.success
                          ? 'bg-emerald-50 text-emerald-900 border border-emerald-200'
                          : gasTestResult.isHtml
                          ? 'bg-amber-50 text-amber-950 border border-amber-200'
                          : 'bg-rose-50 text-rose-900 border border-rose-200'
                      }`}
                    >
                      {gasTestResult.success ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      ) : gasTestResult.isHtml ? (
                        <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      ) : (
                        <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                      )}
                      <div className="space-y-1">
                        <div className="font-bold">
                          {gasTestResult.success
                            ? 'เชื่อมต่อกับ Google Apps Script สำเร็จ!'
                            : gasTestResult.isHtml
                            ? 'ตรวจพบข้อผิดพลาดสิทธิ์การเข้าถึง (ได้รับหน้าล็อกอิน HTML)'
                            : 'เชื่อมต่อไม่สำเร็จ'}
                        </div>
                        <div className="text-[11px] leading-relaxed opacity-90 whitespace-pre-line">
                          {gasTestResult.message}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Apps Script Guide & Copy Box */}
                  <div className="mt-3 bg-slate-50 rounded-xl border border-slate-200 p-3.5 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <BrandLogo brand="google-apps-script" className="w-4 h-4 text-[#4285F4] shrink-0" />
                        <span className="text-xs font-bold text-slate-800">
                          คู่มือการสร้าง & Deploy Apps Script
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={handleCopyGasCode}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg transition-all shadow-2xs cursor-pointer ${
                          isCopiedGasCode
                            ? 'bg-emerald-600 text-white'
                            : 'bg-slate-800 hover:bg-slate-900 text-white'
                        }`}
                      >
                        {isCopiedGasCode ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            <span>คัดลอกโค้ดแล้ว!</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>คัดลอกโค้ด Apps Script (Code.gs v7)</span>
                          </>
                        )}
                      </button>
                    </div>

                    <div className="text-[11px] text-slate-600 space-y-1.5 bg-white p-3 rounded-lg border border-slate-100">
                      <div className="font-semibold text-slate-800 mb-1">
                        ขั้นตอนการตั้งค่าให้ระบบอ่าน/เขียนข้อมูลได้อัตโนมัติ:
                      </div>
                      <div className="flex items-start gap-1.5">
                        <span className="font-bold text-blue-600 shrink-0">1.</span>
                        <span>เปิด Google Sheet ของคุณ ไปที่เมนู <strong>ส่วนขยาย (Extensions) &gt; Apps Script</strong></span>
                      </div>
                      <div className="flex items-start gap-1.5">
                        <span className="font-bold text-blue-600 shrink-0">2.</span>
                        <span>ลบโค้ดเดิมใน <code>Code.gs</code> ออกทั้งหมด แล้วนำโค้ดที่คัดลอกจากปุ่มด้านบนไปวางแทนที่</span>
                      </div>
                      <div className="flex items-start gap-1.5">
                        <span className="font-bold text-blue-600 shrink-0">3.</span>
                        <span>กดปุ่มสีน้ำเงิน <strong>ทำให้ใช้งานได้ (Deploy) &gt; การทำให้ใช้งานได้ใหม่ (New deployment)</strong></span>
                      </div>
                      <div className="flex items-start gap-1.5">
                        <span className="font-bold text-blue-600 shrink-0">4.</span>
                        <span>
                          เลือกประเภท <strong>เว็บแอป (Web app)</strong> โดยตั้งค่า:
                          <br />
                          • ดำเนินการในฐานะ (Execute as): <strong>ฉัน (Me)</strong>
                          <br />
                          • ผู้มีสิทธิ์เข้าถึง (Who has access): <strong className="text-amber-700 bg-amber-50 px-1 rounded">ทุกคน (Anyone)</strong> <em>*(สำคัญมาก เพื่อไม่ให้เกิดหน้า HTML ล็อกอิน)*</em>
                        </span>
                      </div>
                      <div className="flex items-start gap-1.5">
                        <span className="font-bold text-blue-600 shrink-0">5.</span>
                        <span>กด <strong>ทำให้ใช้งานได้ (Deploy)</strong> แล้วคัดลอก URL ของเว็บแอป (ลงท้ายด้วย /exec) มาวางในช่องด้านบนนี้</span>
                      </div>
                    </div>

                    {/* Collapsible Code Preview */}
                    <div>
                      <button
                        type="button"
                        onClick={() => setShowCodePreview(!showCodePreview)}
                        className="text-[11px] text-blue-600 hover:text-blue-800 font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        {showCodePreview ? (
                          <>
                            <ChevronUp className="w-3.5 h-3.5" />
                            <span>ซ่อนโค้ด Code.gs</span>
                          </>
                        ) : (
                          <>
                            <ChevronDown className="w-3.5 h-3.5" />
                            <span>ดูตัวอย่างโค้ด Apps Script (Code.gs)</span>
                          </>
                        )}
                      </button>

                      {showCodePreview && (
                        <pre className="mt-2 p-3 bg-slate-900 text-slate-100 text-[10px] font-mono rounded-lg overflow-x-auto max-h-48 border border-slate-800 select-all">
                          {GOOGLE_APPS_SCRIPT_CODE}
                        </pre>
                      )}
                    </div>
                  </div>

                  {/* Public Parcel Tracking Base Domain Setting */}
                  <div className="mt-4 pt-4 border-t border-slate-200/80 space-y-2">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                        <Link2 className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                        <span>โดเมนสาธารณะสำหรับลิงก์ติดตามพัสดุ (Public Tracking URL)</span>
                      </label>
                      {normalizePublicTrackingBaseUrl(publicTrackingBaseUrl) && (
                        <a
                          href={`${normalizePublicTrackingBaseUrl(publicTrackingBaseUrl)}/?track=`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 hover:text-blue-800"
                        >
                          <span>เปิดทดสอบหน้าติดตาม</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                    <input
                      type="url"
                      value={publicTrackingBaseUrl}
                      onChange={(e) => setPublicTrackingBaseUrl(e.target.value)}
                      placeholder="https://your-app.vercel.app (หรือโดเมนจริงที่ลูกค้าเปิดได้โดยไม่ต้องล็อกอิน)"
                      className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500"
                    />
                    <p className="text-[11px] text-slate-500 leading-relaxed">
                      เมื่อพนักงานกดปุ่ม <strong>คัดลอกลิงก์ติดตาม</strong> ระบบจะสร้างลิงก์ 1-Click ส่งให้ลูกค้าด้วยโดเมนนี้ และซิงค์ให้ทุกเครื่องผ่าน Google Sheets อัตโนมัติ (แนะนำให้ใช้โดเมน Vercel / โดเมนบริษัท และอัปเดต <strong>Code.gs v7</strong> เพื่อให้ค้นหาพัสดุเร็วขึ้นภายใน 1–2 วินาที)
                    </p>
                    {(!publicTrackingBaseUrl.trim() ||
                      isPrivatePreviewOrigin(publicTrackingBaseUrl)) && (
                      <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-[11px] flex items-start gap-2">
                        <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                        <span>
                          {!publicTrackingBaseUrl.trim()
                            ? 'ยังไม่ได้กำหนดโดเมนสาธารณะ — ระบบจะใช้ URL ปัจจุบันของเบราว์เซอร์ (หากเปิดจากหน้า Preview ลูกค้าภายนอกจะติดหน้าล็อกอิน Google)'
                            : 'โดเมนที่ระบุเป็นลิงก์ Preview/Local — แนะนำให้เปลี่ยนเป็นโดเมนจริงที่เปิดสาธารณะ (เช่น https://xxx.vercel.app) เพื่อให้ลูกค้าเปิดดูได้ทันที'}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Database Schema & Column Alignment Card */}
                <div className="bg-slate-50 rounded-xl border border-slate-200 p-3.5 sm:p-4 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div className="flex items-start gap-2.5">
                      <div className="p-1.5 bg-blue-100 rounded-lg text-blue-700 shrink-0 mt-0.5">
                        <Table className="w-4 h-4" />
                      </div>
                      <div>
                        <h4 className="text-xs font-bold text-slate-800">
                          ตรวจสอบ & ปรับแก้หัวคอลัมภ์ฐานข้อมูล (Schema Alignment)
                        </h4>
                        <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">
                          ระบบออเดอร์มี 18 คอลัมน์มาตรฐาน (A - R) หากหัวคอลัมภ์ในชีตเดิมไม่ตรง ข้อมูลไม่ตรงช่อง หรือเป็นชื่อคอลัมน์เก่า กดปุ่มนี้เพื่อปรับปรุงแถวที่ 1 ให้ตรงกับระบบทันที
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={handleFixOrderHeaders}
                      disabled={isFixingHeaders || !spreadsheetId.trim()}
                      className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white rounded-xl transition-all shadow-2xs disabled:opacity-50 cursor-pointer shrink-0"
                    >
                      {isFixingHeaders ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>กำลังปรับปรุง...</span>
                        </>
                      ) : (
                        <>
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>ปรับแก้หัวคอลัมภ์ให้ตรงกับข้อมูลทันที</span>
                        </>
                      )}
                    </button>
                  </div>

                  {/* Result Message */}
                  {fixHeadersResult && (
                    <div
                      className={`p-3 rounded-xl text-xs flex items-start gap-2 ${
                        fixHeadersResult.success
                          ? 'bg-emerald-50 text-emerald-900 border border-emerald-200'
                          : 'bg-rose-50 text-rose-900 border border-rose-200'
                      }`}
                    >
                      {fixHeadersResult.success ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      ) : (
                        <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                      )}
                      <div>
                        <span className="font-bold">
                          {fixHeadersResult.success ? 'ปรับแก้สำเร็จ: ' : 'เกิดข้อผิดพลาด: '}
                        </span>
                        <span className="text-[11px]">{fixHeadersResult.message}</span>
                      </div>
                    </div>
                  )}

                  {/* Collapsible Schema Table */}
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => setShowHeadersSchema(!showHeadersSchema)}
                      className="text-[11px] text-blue-600 hover:text-blue-800 font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      {showHeadersSchema ? (
                        <>
                          <ChevronUp className="w-3.5 h-3.5" />
                          <span>ซ่อนโครงสร้างหัวคอลัมภ์ทั้ง 18 คอลัมน์</span>
                        </>
                      ) : (
                        <>
                          <ChevronDown className="w-3.5 h-3.5" />
                          <span>ดูโครงสร้างหัวคอลัมภ์มาตรฐานทั้ง 18 คอลัมน์ (A - R)</span>
                        </>
                      )}
                    </button>

                    {showHeadersSchema && (
                      <div className="mt-2.5 overflow-x-auto border border-slate-200 rounded-lg max-h-56 bg-white">
                        <table className="w-full text-left border-collapse text-[11px]">
                          <thead>
                            <tr className="bg-slate-100 border-b border-slate-200 text-slate-700 font-semibold sticky top-0">
                              <th className="py-1.5 px-2.5 w-14">คอลัมน์</th>
                              <th className="py-1.5 px-2.5 w-36">ชื่อหัวคอลัมภ์ (ภาษาไทย)</th>
                              <th className="py-1.5 px-2.5">คำอธิบายข้อมูลในช่อง</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {ORDER_SCHEMA_COLS.map((colItem) => (
                              <tr key={colItem.col} className="hover:bg-blue-50/40 transition-colors">
                                <td className="py-1.5 px-2.5 font-mono font-bold text-blue-700">
                                  {colItem.col}
                                </td>
                                <td className="py-1.5 px-2.5 font-bold text-slate-800">
                                  {colItem.thai}
                                </td>
                                <td className="py-1.5 px-2.5 text-slate-600">
                                  {colItem.desc}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>

                <div className="pt-2 flex flex-col sm:flex-row gap-2">
                  <button
                    onClick={handleSaveSheetsConfig}
                    className="flex-1 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl transition-colors shadow-sm cursor-pointer"
                  >
                    บันทึกการเชื่อมต่อฐานข้อมูล
                  </button>
                  
                  {currentCleanId && (
                    <a
                      href={`https://docs.google.com/spreadsheets/d/${currentCleanId}/edit`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <BrandLogo brand="google-sheets" className="w-4 h-4 text-[#34A853] shrink-0" />
                      <span>เปิดดูฐานข้อมูล Google Sheets</span>
                      <ExternalLink className="w-3.5 h-3.5 text-slate-500" />
                    </a>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: GOOGLE DRIVE PHOTOS */}
          {activeTab === 'drive' && (
            <div className="space-y-4">
              {driveMessage && (
                <div
                  className={`p-3 rounded-xl text-xs font-medium flex items-center gap-2 ${
                    driveMessage.type === 'success'
                      ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                      : 'bg-rose-50 text-rose-800 border border-rose-200'
                  }`}
                >
                  {driveMessage.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
                  )}
                  <span>{driveMessage.text}</span>
                </div>
              )}

              <div className="bg-blue-50/50 p-4 rounded-xl border border-blue-100 flex items-start gap-3">
                <BrandLogo brand="google-drive" className="w-5 h-5 text-[#4285F4] shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <h4 className="text-sm font-bold text-blue-900">
                    เก็บรูปภาพแยกโฟลเดอร์บน Google Drive อัตโนมัติ
                  </h4>
                  <p className="text-xs text-blue-700 leading-relaxed">
                    ระบบจะอัปโหลดรูปหน้าร้านค้าและรูปการเช็คอินขึ้น Google Drive ผ่าน Google Apps Script โดยอัตโนมัติ (พนักงานไม่ต้องล็อกอิน Google) และบันทึกเฉพาะ <strong>ลิงก์รูปภาพ</strong> ลงใน Google Sheets เพื่อให้ฐานข้อมูลโหลดเร็วและไม่เกินขีดจำกัดเซลล์
                  </p>
                </div>
              </div>

              {/* 1. Storefront Photos Folder */}
              <div className="p-4 rounded-xl border border-slate-200 bg-white space-y-2.5 shadow-2xs">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                      <Camera className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="text-xs sm:text-sm font-bold text-slate-900">
                        1. โฟลเดอร์เก็บรูปหน้าร้านค้า (Storefront)
                      </h4>
                      <p className="text-[11px] text-slate-500">
                        สร้างโฟลเดอร์ย่อยตามชื่อร้านค้าอัตโนมัติ (บังคับ 1–3 รูปต่อร้าน)
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {resolvedStoreFolderId && (
                      <a
                        href={getDriveFolderUrl(resolvedStoreFolderId)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg transition-colors"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                        <span>เปิดโฟลเดอร์</span>
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={handleTestStoreFolder}
                      disabled={isTestingStoreFolder}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-lg transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      {isTestingStoreFolder ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>กำลังทดสอบ...</span>
                        </>
                      ) : (
                        <>
                          <Activity className="w-3.5 h-3.5" />
                          <span>ทดสอบโฟลเดอร์</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Google Drive Folder ID หรือ URL โฟลเดอร์รูปร้านค้า
                  </label>
                  <input
                    type="text"
                    value={storePhotoFolderId}
                    onChange={(e) => {
                      setStorePhotoFolderId(e.target.value);
                      setStoreFolderTestResult(null);
                    }}
                    placeholder={`วางลิงก์โฟลเดอร์ หรือ Folder ID (ค่าเริ่มต้น: ${DEFAULT_STORE_PHOTO_FOLDER_ID})`}
                    className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:ring-2 focus:ring-blue-500"
                  />
                  <span className="text-[10px] text-slate-400 mt-1 block">
                    วางได้ทั้ง URL เต็ม (เช่น https://drive.google.com/drive/folders/1abc...) หรือเฉพาะรหัส Folder ID • หากเว้นว่างจะใช้โฟลเดอร์ค่าเริ่มต้นของระบบ
                  </span>
                </div>

                {storeFolderTestResult && (
                  <div
                    className={`p-2.5 rounded-lg text-[11px] flex items-start gap-2 ${
                      storeFolderTestResult.success
                        ? 'bg-emerald-50 text-emerald-900 border border-emerald-200'
                        : 'bg-rose-50 text-rose-900 border border-rose-200'
                    }`}
                  >
                    {storeFolderTestResult.success ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    ) : (
                      <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    )}
                    <span>{storeFolderTestResult.message}</span>
                  </div>
                )}
              </div>

              {/* 2. Check-in Photos Folder */}
              <div className="p-4 rounded-xl border border-slate-200 bg-white space-y-2.5 shadow-2xs">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                      <MapPin className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="text-xs sm:text-sm font-bold text-slate-900">
                        2. โฟลเดอร์เก็บรูปการเช็คอิน (Check-in)
                      </h4>
                      <p className="text-[11px] text-slate-500">
                        แยกโฟลเดอร์ย่อยตามเดือน (YYYY-MM) และตั้งชื่อไฟล์ตามวันเวลา-ชื่อร้าน-ชื่อเซลล์อัตโนมัติ
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {resolvedCheckInFolderId && (
                      <a
                        href={getDriveFolderUrl(resolvedCheckInFolderId)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg transition-colors"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                        <span>เปิดโฟลเดอร์</span>
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={handleTestCheckInFolder}
                      disabled={isTestingCheckInFolder}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-lg transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      {isTestingCheckInFolder ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>กำลังทดสอบ...</span>
                        </>
                      ) : (
                        <>
                          <Activity className="w-3.5 h-3.5" />
                          <span>ทดสอบโฟลเดอร์</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Google Drive Folder ID หรือ URL โฟลเดอร์รูปเช็คอิน
                  </label>
                  <input
                    type="text"
                    value={checkInPhotoFolderId}
                    onChange={(e) => {
                      setCheckInPhotoFolderId(e.target.value);
                      setCheckInFolderTestResult(null);
                    }}
                    placeholder={`วางลิงก์โฟลเดอร์ หรือ Folder ID (ค่าเริ่มต้น: ${DEFAULT_CHECKIN_PHOTO_FOLDER_ID})`}
                    className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:ring-2 focus:ring-blue-500"
                  />
                  <span className="text-[10px] text-slate-400 mt-1 block">
                    ค่าเริ่มต้นปัจจุบัน: <code className="font-mono text-slate-600">{DEFAULT_CHECKIN_PHOTO_FOLDER_ID}</code> (หากเว้นว่าง ระบบจะใช้โฟลเดอร์เริ่มต้นนี้ให้อัตโนมัติ)
                  </span>
                </div>

                {checkInFolderTestResult && (
                  <div
                    className={`p-2.5 rounded-lg text-[11px] flex items-start gap-2 ${
                      checkInFolderTestResult.success
                        ? 'bg-emerald-50 text-emerald-900 border border-emerald-200'
                        : 'bg-rose-50 text-rose-900 border border-rose-200'
                    }`}
                  >
                    {checkInFolderTestResult.success ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    ) : (
                      <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    )}
                    <span>{checkInFolderTestResult.message}</span>
                  </div>
                )}
              </div>

              {/* 3. Online Delivery Photos Folder (Delivered_Picture) */}
              <div className="p-4 rounded-xl border border-slate-200 bg-white space-y-2.5 shadow-2xs">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                      <Package className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="text-xs sm:text-sm font-bold text-slate-900">
                        3. โฟลเดอร์รูปหลักฐานจัดส่งงานออนไลน์ (Delivered_Picture)
                      </h4>
                      <p className="text-[11px] text-slate-500">
                        ใช้ดึงรูปใบเสร็จ รูปสินค้า และรูปสถานที่จากแท็บ Completed_Jobs เฉพาะตอนคลิกดูรายละเอียด
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {resolvedOnlinePhotoFolderId && (
                      <a
                        href={getDriveFolderUrl(resolvedOnlinePhotoFolderId)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg transition-colors"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                        <span>เปิดโฟลเดอร์</span>
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={handleTestOnlinePhotoFolder}
                      disabled={isTestingOnlinePhotoFolder}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-lg transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      {isTestingOnlinePhotoFolder ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>กำลังทดสอบ...</span>
                        </>
                      ) : (
                        <>
                          <Activity className="w-3.5 h-3.5" />
                          <span>ทดสอบโฟลเดอร์</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Google Drive Folder ID หรือ URL โฟลเดอร์ Delivered_Picture
                  </label>
                  <input
                    type="text"
                    value={onlinePhotoFolderId}
                    onChange={(e) => {
                      setOnlinePhotoFolderId(e.target.value);
                      setOnlinePhotoFolderTestResult(null);
                    }}
                    placeholder={`วางลิงก์โฟลเดอร์ หรือ Folder ID (ค่าเริ่มต้น: ${DEFAULT_ONLINE_PHOTO_FOLDER_ID})`}
                    className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:ring-2 focus:ring-blue-500"
                  />
                  <span className="text-[10px] text-slate-400 mt-1 block">
                    ค่าเริ่มต้นปัจจุบัน: <code className="font-mono text-slate-600">{DEFAULT_ONLINE_PHOTO_FOLDER_ID}</code> (รองรับการอ่านรูปย้อนหลังทั้งโฟลเดอร์โดยไม่กระทบ AppSheet เดิม)
                  </span>
                </div>

                {onlinePhotoFolderTestResult && (
                  <div
                    className={`p-2.5 rounded-lg text-[11px] flex items-start gap-2 ${
                      onlinePhotoFolderTestResult.success
                        ? 'bg-emerald-50 text-emerald-900 border border-emerald-200'
                        : 'bg-rose-50 text-rose-900 border border-rose-200'
                    }`}
                  >
                    {onlinePhotoFolderTestResult.success ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    ) : (
                      <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    )}
                    <span>{onlinePhotoFolderTestResult.message}</span>
                  </div>
                )}
              </div>

              {/* 4. Locked Slip Storage Folder (ใบโอนรถจ้าง & ขายหน้าโกดัง) */}
              <div className="p-4 rounded-xl border border-emerald-200 bg-emerald-50/30 space-y-2.5 shadow-2xs">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                      <Shield className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="text-xs sm:text-sm font-bold text-slate-900">
                        4. โฟลเดอร์เก็บสลิป (สลิปโอนรถเงินสด &amp; ขายหน้าโกดัง)
                      </h4>
                      <p className="text-[11px] text-slate-600">
                        ล็อกการจัดเก็บสลิปใหม่ทุกใบไว้ที่โฟลเดอร์นี้เท่านั้น และแยกเป็น 2 โฟลเดอร์ย่อยอัตโนมัติ:{' '}
                        <strong className="text-slate-800">{HIRED_TRANSFER_SLIP_SUBFOLDER_NAME}</strong> และ{' '}
                        <strong className="text-slate-800">{WAREHOUSE_SALE_SLIP_SUBFOLDER_NAME}</strong>
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <a
                      href={SLIP_DRIVE_FOLDER_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 rounded-lg transition-colors"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      <span>เปิดโฟลเดอร์</span>
                    </a>
                    <button
                      type="button"
                      onClick={handleTestSlipFolder}
                      disabled={isTestingSlipFolder}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold bg-emerald-100 hover:bg-emerald-200 text-emerald-800 rounded-lg transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      {isTestingSlipFolder ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>กำลังทดสอบ...</span>
                        </>
                      ) : (
                        <>
                          <Activity className="w-3.5 h-3.5" />
                          <span>ทดสอบโฟลเดอร์</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Google Drive Folder URL (ล็อกปลายทางสำหรับบันทึกสลิปใหม่เท่านั้น)
                  </label>
                  <input
                    type="text"
                    value={SLIP_DRIVE_FOLDER_URL}
                    readOnly
                    className="w-full px-3 py-2 text-xs font-mono bg-white/80 text-slate-700 border border-emerald-200 rounded-xl focus:outline-none select-all"
                  />
                  <span className="text-[10px] text-slate-500 mt-1 block">
                    Folder ID: <code className="font-mono text-slate-700">{SLIP_DRIVE_FOLDER_ID}</code> • สลิปใหม่จากเมนู <strong>{HIRED_TRANSFER_SLIP_SUBFOLDER_NAME}</strong> จะเก็บในโฟลเดอร์ย่อย <code>/{HIRED_TRANSFER_SLIP_SUBFOLDER_NAME}</code> และเมนู <strong>{WAREHOUSE_SALE_SLIP_SUBFOLDER_NAME}</strong> จะเก็บในโฟลเดอร์ย่อย <code>/{WAREHOUSE_SALE_SLIP_SUBFOLDER_NAME}</code>
                  </span>
                </div>

                {slipFolderTestResult && (
                  <div
                    className={`p-2.5 rounded-lg text-[11px] flex items-start gap-2 ${
                      slipFolderTestResult.success
                        ? 'bg-emerald-50 text-emerald-900 border border-emerald-200'
                        : 'bg-rose-50 text-rose-900 border border-rose-200'
                    }`}
                  >
                    {slipFolderTestResult.success ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    ) : (
                      <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    )}
                    <span>{slipFolderTestResult.message}</span>
                  </div>
                )}
              </div>

              {/* Save Drive Folders Button */}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleSaveDriveConfig}
                  className="flex-1 px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl transition-colors shadow-sm cursor-pointer"
                >
                  บันทึกการตั้งค่าโฟลเดอร์ Google Drive
                </button>
              </div>

              {/* Quick Setup Guide + Copy v5 GAS Script */}
              <div className="bg-slate-50 rounded-xl border border-slate-200 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <BrandLogo brand="google-apps-script" className="w-4 h-4 text-[#4285F4] shrink-0" />
                    <span className="text-xs font-bold text-slate-800">
                      ขั้นตอนเตรียม Google Drive & อัปเดต Apps Script (ทำครั้งเดียว)
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      type="button"
                      onClick={handleCopyGasCode}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg transition-all shadow-2xs cursor-pointer ${
                        isCopiedGasCode
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-800 hover:bg-slate-900 text-white'
                      }`}
                    >
                      {isCopiedGasCode ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>คัดลอก Code.gs แล้ว!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>คัดลอก Code.gs (v7)</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={handleCopyManifest}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg transition-all shadow-2xs cursor-pointer ${
                        isCopiedManifest
                          ? 'bg-emerald-600 text-white'
                          : 'bg-amber-600 hover:bg-amber-700 text-white'
                      }`}
                    >
                      {isCopiedManifest ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>คัดลอก appsscript.json แล้ว!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>คัดลอก appsscript.json</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <div className="text-[11px] text-slate-600 space-y-1.5 bg-white p-3 rounded-lg border border-slate-100">
                  <div className="flex items-start gap-1.5">
                    <span className="font-bold text-emerald-600 shrink-0">1.</span>
                    <span>
                      สร้าง 2 โฟลเดอร์ใน Google Drive (บัญชีเดียวกับ Google Sheets) เช่น <strong>&quot;รูปหน้าร้านค้า&quot;</strong> และ <strong>&quot;รูปการเช็คอิน&quot;</strong> แล้ววาง URL/Folder ID ในช่องด้านบนแล้วกด <strong>บันทึก</strong>
                    </span>
                  </div>
                  <div className="flex items-start gap-1.5">
                    <span className="font-bold text-emerald-600 shrink-0">2.</span>
                    <span>
                      ใน Apps Script วางโค้ด <strong>Code.gs (v4)</strong> แทนที่ของเดิม &gt; ไปที่ไอคอนฟันเฟือง <strong>การตั้งค่าโปรเจกต์ (Project Settings)</strong> &gt; ติ๊กถูก <strong>&quot;แสดงไฟล์ Manifest appsscript.json ในเครื่องมือแก้ไข&quot;</strong> &gt; กลับมาเปิดไฟล์ <code>appsscript.json</code> แล้ววางโค้ดที่คัดลอกจากปุ่มสีส้มด้านบน &gt; กด <strong>บันทึก (Ctrl+S)</strong>
                    </span>
                  </div>
                  <div className="flex items-start gap-1.5">
                    <span className="font-bold text-amber-600 shrink-0">3.</span>
                    <span>
                      <strong className="text-amber-800 bg-amber-50 px-1 rounded">อนุญาตสิทธิ์ Drive (สำคัญมาก!):</strong> กลับมาที่ <code>Code.gs</code> กดปุ่ม <strong>เรียกใช้ (Run)</strong> ที่ฟังก์ชัน <code>authorizeDrive</code> &gt; กด <strong>ตรวจสอบสิทธิ์</strong> &gt; เลือกบัญชี Google &gt; กด <strong>ขั้นสูง</strong> &gt; ในหน้าถัดไป <strong className="text-rose-700 underline">ต้องติ๊กถูกช่องสี่เหลี่ยม &quot;เลือกทั้งหมด&quot; หรือช่อง Google Drive ด้วยตัวเอง</strong> (Google ไม่ได้ติ๊กให้) แล้วจึงกด <strong>ดำเนินการต่อ (Continue)</strong> — ดูแถบด้านล่างต้องขึ้น <code>Execution completed</code> ไม่มีตัวแดง
                    </span>
                  </div>
                  <div className="flex items-start gap-1.5">
                    <span className="font-bold text-emerald-600 shrink-0">4.</span>
                    <span>
                      กด <strong>ทำให้ใช้งานได้ (Deploy) &gt; การทำให้ใช้งานได้ใหม่ (New deployment)</strong> &gt; เลือก <strong>เว็บแอป</strong> &gt; ตั้ง <strong>ดำเนินการในฐานะ: ฉัน (Me)</strong> และ <strong>ผู้มีสิทธิ์เข้าถึง: ทุกคน (Anyone)</strong> &gt; กด <strong>ทำให้ใช้งานได้</strong> แล้วนำ <strong>Web App URL ใหม่ (/exec)</strong> มาวางที่แท็บ <strong>ฐานข้อมูล Google Sheets</strong> แล้วกดบันทึก
                    </span>
                  </div>
                  <div className="flex items-start gap-1.5">
                    <span className="font-bold text-emerald-600 shrink-0">5.</span>
                    <span>
                      กลับมากดปุ่ม <strong>&quot;ทดสอบโฟลเดอร์&quot;</strong> ทั้ง 2 ช่องด้านบน หากขึ้นสีเขียวพร้อมชื่อโฟลเดอร์ถือว่าพร้อมใช้งานทันที
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: LINE NOTIFICATION */}
          {activeTab === 'line' && (
            <div className="space-y-4">
              {lineTestResult && (
                <div
                  className={`p-3 rounded-xl text-xs font-medium flex items-center gap-2 ${
                    lineTestResult.success
                      ? 'bg-blue-50 text-blue-800 border border-blue-200'
                      : 'bg-rose-50 text-rose-800 border border-rose-200'
                  }`}
                >
                  {lineTestResult.success ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 text-blue-600" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
                  )}
                  <span>{lineTestResult.message}</span>
                </div>
              )}

              {/* Enable Toggle */}
              <div className="flex items-center justify-between p-4 rounded-xl border border-slate-200 bg-slate-50">
                <div>
                  <div className="text-sm font-bold text-slate-900">
                    เปิดระบบแจ้งเตือนผ่าน LINE อัตโนมัติ
                  </div>
                  <p className="text-xs text-slate-500">
                    เมื่อมีออเดอร์ใหม่เข้ามา ระบบจะส่งข้อความแจ้งเตือนรายละเอียดเข้าห้องแชท LINE ทันที
                  </p>
                </div>
                <label className="relative inline-flex items-center cursor-pointer">
                  <input
                    type="checkbox"
                    checked={lineEnabled}
                    onChange={(e) => setLineEnabled(e.target.checked)}
                    className="sr-only peer"
                  />
                  <div className="w-11 h-6 bg-slate-300 peer-focus:outline-hidden rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[#06C755]"></div>
                </label>
              </div>

              {/* Notice regarding LINE Notify vs Messaging API */}
              <div className="p-3 bg-amber-50 rounded-xl border border-amber-200/80 text-[11px] text-amber-900 leading-relaxed">
                <strong>คำแนะนำการแจ้งเตือน LINE:</strong> LINE ได้ยุติบริการ LINE Notify เดิมแล้ว แนะนำให้ใช้ <strong>LINE Messaging API (Channel Access Token)</strong> หรือใช้ <strong>Webhook URL</strong> (เชื่อมต่อผ่าน Make.com, Zapier, n8n หรือ Google Apps Script) เพื่อรับแจ้งเตือนเข้ากลุ่มแชทได้ตลอดเวลา
              </div>

              {/* Line Notify / Messaging API Token */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center justify-between">
                  <span>LINE Channel Access Token (Messaging API)</span>
                  <a
                    href="https://developers.line.biz/console/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[11px] text-blue-600 hover:text-blue-700 flex items-center gap-1 font-semibold"
                  >
                    <span>LINE Developers Console</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </label>
                <div className="relative">
                  <input
                    type="password"
                    value={lineToken}
                    onChange={(e) => setLineToken(e.target.value)}
                    placeholder="วาง Channel Access Token จาก LINE Developers Console"
                    className="w-full pl-8 pr-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500"
                  />
                  <Key className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-3" />
                </div>
                <span className="text-[10px] text-slate-400 mt-1 block">
                  * ส่งผ่านเซิร์ฟเวอร์ระบบเพื่อความปลอดภัยและป้องกันปัญหา CORS
                </span>
              </div>

              {/* Webhook URL Option */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Webhook URL (Make.com / Zapier / n8n / LINE Bot Webhook)
                </label>
                <input
                  type="url"
                  value={lineWebhookUrl}
                  onChange={(e) => setLineWebhookUrl(e.target.value)}
                  placeholder="https://hook.make.com/xxxx หรือ https://hooks.zapier.com/..."
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500"
                />
                <span className="text-[10px] text-slate-400 mt-1 block">
                  (แนะนำ) สามารถรับข้อมูล JSON ของออเดอร์ใหม่ไปประมวลผลหรือส่งเข้า LINE Notify Bot ได้อิสระ
                </span>
              </div>

              {/* Action Buttons */}
              <div className="flex items-center gap-3 pt-3 border-t border-slate-100 flex-wrap">
                <button
                  onClick={handleSaveLineSettings}
                  className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl transition-colors cursor-pointer"
                >
                  บันทึกการตั้งค่า LINE
                </button>

                <button
                  onClick={handleTestLine}
                  disabled={isTestingLine}
                  className="px-4 py-2.5 bg-[#06C755] hover:bg-[#05b04c] text-white text-xs font-bold rounded-xl inline-flex items-center gap-2 shadow-xs transition-colors cursor-pointer"
                >
                  {isTestingLine ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <BrandLogo brand="line" className="w-4 h-4 shrink-0" />
                  )}
                  <span>ส่งข้อความทดสอบเข้า LINE</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
