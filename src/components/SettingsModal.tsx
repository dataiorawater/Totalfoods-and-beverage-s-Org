import React, { useState, useEffect } from 'react';
import { SheetsConfig } from '../types';
import {
  testGasConnection,
  extractSheetId,
  isKnownDeadGasUrl,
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
  CheckCircle2,
  AlertCircle,
  ExternalLink,
  Loader2,
  Shield,
  Database,
  Copy,
  Check,
  Activity,
  ChevronDown,
  ChevronUp,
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
import { CashvanDbSupabaseSection } from './CashvanDbMigrationSection';

interface SettingsModalProps {
  isOpen?: boolean;
  sheetsConfig: SheetsConfig;
  onUpdateSheetsConfig: (cfg: SheetsConfig) => void;
  onClose?: () => void;
  onRefreshFromSheets: () => Promise<void>;
  onShowToast?: (type: 'success' | 'error' | 'info', title: string, message: string) => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen = true,
  sheetsConfig,
  onUpdateSheetsConfig,
  onRefreshFromSheets,
  onShowToast,
}) => {
  const [activeTab, setActiveTab] = useState<'system' | 'drive'>('system');

  // Active System & Online Sheet state
  const [onlineSpreadsheetId, setOnlineSpreadsheetId] = useState(
    sheetsConfig?.onlineSpreadsheetId || DEFAULT_ONLINE_SPREADSHEET_ID
  );
  const [publicTrackingBaseUrl, setPublicTrackingBaseUrl] = useState(
    sheetsConfig?.publicTrackingBaseUrl || ''
  );
  const [requireDriverDailyMileage, setRequireDriverDailyMileage] = useState<boolean>(
    sheetsConfig?.requireDriverDailyMileage !== false
  );
  const [systemMessage, setSystemMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [isTestingOnlineSheet, setIsTestingOnlineSheet] = useState(false);
  const [onlineSheetTestResult, setOnlineSheetTestResult] =
    useState<OnlineSheetTestResult | null>(null);

  // Google Drive Photo Folders & GAS URL state
  const [storePhotoFolderId, setStorePhotoFolderId] = useState(
    sheetsConfig?.storePhotoFolderId || ''
  );
  const [checkInPhotoFolderId, setCheckInPhotoFolderId] = useState(
    sheetsConfig?.checkInPhotoFolderId || ''
  );
  const [onlinePhotoFolderId, setOnlinePhotoFolderId] = useState(
    sheetsConfig?.onlinePhotoFolderId || DEFAULT_ONLINE_PHOTO_FOLDER_ID
  );
  const [paymentProofPhotoFolderId, setPaymentProofPhotoFolderId] = useState(
    sheetsConfig?.paymentProofPhotoFolderId || ''
  );
  const [gasUrl, setGasUrl] = useState(sheetsConfig?.gasUrl || '');
  const [isTestingStoreFolder, setIsTestingStoreFolder] = useState(false);
  const [storeFolderTestResult, setStoreFolderTestResult] =
    useState<DriveFolderTestResult | null>(null);
  const [isTestingCheckInFolder, setIsTestingCheckInFolder] = useState(false);
  const [checkInFolderTestResult, setCheckInFolderTestResult] =
    useState<DriveFolderTestResult | null>(null);
  const [isTestingOnlinePhotoFolder, setIsTestingOnlinePhotoFolder] = useState(false);
  const [onlinePhotoFolderTestResult, setOnlinePhotoFolderTestResult] =
    useState<DriveFolderTestResult | null>(null);
  const [isTestingSlipFolder, setIsTestingSlipFolder] = useState(false);
  const [slipFolderTestResult, setSlipFolderTestResult] =
    useState<DriveFolderTestResult | null>(null);
  const [isTestingPaymentProofFolder, setIsTestingPaymentProofFolder] = useState(false);
  const [paymentProofFolderTestResult, setPaymentProofFolderTestResult] =
    useState<DriveFolderTestResult | null>(null);
  const [driveMessage, setDriveMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // GAS Test & Setup Guide state (for Drive uploads)
  const [isTestingGas, setIsTestingGas] = useState(false);
  const [gasTestResult, setGasTestResult] = useState<{
    success: boolean;
    message: string;
    isHtml?: boolean;
    isNotFound?: boolean;
  } | null>(null);
  const [isCopiedGasCode, setIsCopiedGasCode] = useState(false);
  const [isCopiedManifest, setIsCopiedManifest] = useState(false);
  const [showGasGuide, setShowGasGuide] = useState(() =>
    !sheetsConfig?.gasUrl?.trim() || isKnownDeadGasUrl(sheetsConfig?.gasUrl)
  );

  // Sync state when modal opens or external config updates
  useEffect(() => {
    if (isOpen) {
      setOnlineSpreadsheetId(sheetsConfig?.onlineSpreadsheetId || DEFAULT_ONLINE_SPREADSHEET_ID);
      setPublicTrackingBaseUrl(sheetsConfig?.publicTrackingBaseUrl || '');
      setRequireDriverDailyMileage(sheetsConfig?.requireDriverDailyMileage !== false);
      setStorePhotoFolderId(sheetsConfig?.storePhotoFolderId || '');
      setCheckInPhotoFolderId(sheetsConfig?.checkInPhotoFolderId || '');
      setOnlinePhotoFolderId(sheetsConfig?.onlinePhotoFolderId || DEFAULT_ONLINE_PHOTO_FOLDER_ID);
      setPaymentProofPhotoFolderId(sheetsConfig?.paymentProofPhotoFolderId || '');
      const nextGas = sheetsConfig?.gasUrl || '';
      setGasUrl(nextGas);
      setShowGasGuide(!nextGas.trim() || isKnownDeadGasUrl(nextGas));
      setSystemMessage(null);
      setDriveMessage(null);
      setStoreFolderTestResult(null);
      setCheckInFolderTestResult(null);
      setOnlinePhotoFolderTestResult(null);
      setSlipFolderTestResult(null);
      setPaymentProofFolderTestResult(null);
      setGasTestResult(null);
      setOnlineSheetTestResult(null);
    }
  }, [isOpen, sheetsConfig]);

  const fallbackCoreId = extractSheetId(sheetsConfig?.spreadsheetId || '');
  const resolvedStoreFolderId =
    extractDriveFolderId(storePhotoFolderId) || DEFAULT_STORE_PHOTO_FOLDER_ID;
  const resolvedCheckInFolderId =
    extractDriveFolderId(checkInPhotoFolderId) || DEFAULT_CHECKIN_PHOTO_FOLDER_ID;
  const resolvedOnlinePhotoFolderId =
    extractDriveFolderId(onlinePhotoFolderId) || DEFAULT_ONLINE_PHOTO_FOLDER_ID;
  const resolvedPaymentProofFolderId = extractDriveFolderId(paymentProofPhotoFolderId);

  // Test Online Delivery Google Sheet (Jobs / Completed_Jobs / Drivers)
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

  // Save General & Online Sheet Settings
  const handleSaveSystemConfig = () => {
    setSystemMessage(null);

    const rawOnline = onlineSpreadsheetId.trim();
    const cleanOnlineId = rawOnline
      ? extractGoogleSheetId(rawOnline)
      : DEFAULT_ONLINE_SPREADSHEET_ID;

    if (rawOnline && !cleanOnlineId) {
      setSystemMessage({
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
      setSystemMessage({
        type: 'error',
        text: 'รูปแบบโดเมนหน้าติดตามพัสดุ (Public Tracking URL) ไม่ถูกต้อง กรุณาระบุ URL ที่ขึ้นต้นด้วย https://',
      });
      return;
    }

    const updated: SheetsConfig = {
      ...sheetsConfig,
      onlineSpreadsheetId: cleanOnlineId,
      publicTrackingBaseUrl: cleanPublicTrackUrl,
      requireDriverDailyMileage,
    };

    setOnlineSpreadsheetId(cleanOnlineId);
    setPublicTrackingBaseUrl(cleanPublicTrackUrl);
    onUpdateSheetsConfig(updated);
    setSystemMessage({
      type: 'success',
      text: 'บันทึกการตั้งค่าระบบเรียบร้อยแล้ว',
    });
  };

  // Save Google Drive Folders & GAS URL
  const handleSaveDriveConfig = () => {
    setDriveMessage(null);
    const rawStore = storePhotoFolderId.trim();
    const rawCheckIn = checkInPhotoFolderId.trim();
    const rawOnlinePhoto = onlinePhotoFolderId.trim();
    const rawPaymentProof = paymentProofPhotoFolderId.trim();

    const cleanStoreId = rawStore ? extractDriveFolderId(rawStore) : '';
    const cleanCheckInId = rawCheckIn ? extractDriveFolderId(rawCheckIn) : '';
    const cleanOnlinePhotoId = rawOnlinePhoto
      ? extractDriveFolderId(rawOnlinePhoto)
      : DEFAULT_ONLINE_PHOTO_FOLDER_ID;
    const cleanPaymentProofId = rawPaymentProof ? extractDriveFolderId(rawPaymentProof) : '';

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

    if (rawPaymentProof && !cleanPaymentProofId) {
      setDriveMessage({
        type: 'error',
        text: 'รูปแบบ Folder ID / ลิงก์ของโฟลเดอร์รูปหลักฐานการเก็บเงินไม่ถูกต้อง กรุณาคัดลอก URL โฟลเดอร์ Google Drive อีกครั้ง',
      });
      return;
    }

    const prevOnlinePhotoId =
      extractDriveFolderId(sheetsConfig?.onlinePhotoFolderId) || DEFAULT_ONLINE_PHOTO_FOLDER_ID;
    if (cleanOnlinePhotoId !== prevOnlinePhotoId) {
      clearOnlineDeliveryPhotosCache();
    }

    const trimmedGasUrl = gasUrl.trim();
    if (
      trimmedGasUrl &&
      (!trimmedGasUrl.startsWith('https://script.google.com/') &&
        !trimmedGasUrl.startsWith('https://script.googleusercontent.com/'))
    ) {
      setDriveMessage({
        type: 'error',
        text: 'รูปแบบ Google Apps Script URL ไม่ถูกต้อง ต้องขึ้นต้นด้วย https://script.google.com/macros/s/... และลงท้ายด้วย /exec',
      });
      return;
    }

    const updated: SheetsConfig = {
      ...sheetsConfig,
      gasUrl: trimmedGasUrl,
      storePhotoFolderId: cleanStoreId,
      checkInPhotoFolderId: cleanCheckInId,
      onlinePhotoFolderId: cleanOnlinePhotoId,
      paymentProofPhotoFolderId: cleanPaymentProofId,
    };

    setStorePhotoFolderId(cleanStoreId);
    setCheckInPhotoFolderId(cleanCheckInId);
    setOnlinePhotoFolderId(cleanOnlinePhotoId);
    setPaymentProofPhotoFolderId(cleanPaymentProofId);
    onUpdateSheetsConfig(updated);
    setDriveMessage({
      type: 'success',
      text: 'บันทึกการตั้งค่า Google Drive และซิงค์ไปยังฐานข้อมูลระบบเรียบร้อยแล้ว',
    });
  };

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
        message: err?.message || 'เกิดข้อผิดพลาดในการทดสอบ',
      });
    } finally {
      setIsTestingGas(false);
    }
  };

  const handleCopyGasCode = async () => {
    try {
      await navigator.clipboard.writeText(GOOGLE_APPS_SCRIPT_CODE);
      setIsCopiedGasCode(true);
      setTimeout(() => setIsCopiedGasCode(false), 2500);
    } catch {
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

  const handleTestStoreFolder = async () => {
    setIsTestingStoreFolder(true);
    setStoreFolderTestResult(null);
    try {
      const target = storePhotoFolderId.trim() || DEFAULT_STORE_PHOTO_FOLDER_ID;
      const res = await testDriveFolderConnection(target, gasUrl, fallbackCoreId);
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
      const res = await testDriveFolderConnection(target, gasUrl, fallbackCoreId);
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
      const res = await testDriveFolderConnection(target, gasUrl, fallbackCoreId);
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
      const res = await testDriveFolderConnection(SLIP_DRIVE_FOLDER_ID, gasUrl, fallbackCoreId);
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

  const handleTestPaymentProofFolder = async () => {
    setIsTestingPaymentProofFolder(true);
    setPaymentProofFolderTestResult(null);
    try {
      const target =
        paymentProofPhotoFolderId.trim() ||
        onlinePhotoFolderId.trim() ||
        DEFAULT_ONLINE_PHOTO_FOLDER_ID;
      const res = await testDriveFolderConnection(target, gasUrl, fallbackCoreId);
      setPaymentProofFolderTestResult(res);
    } catch (err: any) {
      setPaymentProofFolderTestResult({
        success: false,
        message: err?.message || 'ไม่สามารถทดสอบการเชื่อมต่อโฟลเดอร์รูปหลักฐานการเก็บเงินได้',
      });
    } finally {
      setIsTestingPaymentProofFolder(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div id="settings-page-view" className="w-full space-y-5 pb-16">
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
                ตั้งค่าระบบ &amp; การเชื่อมต่อ
              </h1>
              <p className="text-xs text-slate-500 mt-1">
                จัดการการทำงานระบบ การเชื่อมต่อฐานข้อมูลที่ใช้งานอยู่ และโฟลเดอร์รูปภาพ Google Drive
              </p>
            </div>
          </div>
        </div>

        {/* Segmented Tab Switcher */}
        <div className="px-5 py-3 bg-slate-50/70 border-b border-slate-100 overflow-x-auto">
          <div className="inline-flex items-center p-1 rounded-xl bg-slate-200/60 gap-1">
            <button
              type="button"
              onClick={() => setActiveTab('system')}
              className={`inline-flex items-center gap-2 px-4 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer whitespace-nowrap ${
                activeTab === 'system'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Database className="w-4 h-4 text-blue-600 shrink-0" />
              <span>ตั้งค่าระบบ &amp; ฐานข้อมูล</span>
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
          </div>
        </div>

        {/* Tab Content */}
        <div className="p-5 sm:p-6 space-y-5">
          {/* TAB 1: ACTIVE SYSTEM SETTINGS & DATABASES */}
          {activeTab === 'system' && (
            <div className="space-y-5">
              {systemMessage && (
                <div
                  className={`p-3 rounded-xl text-xs font-medium flex items-center gap-2 ${
                    systemMessage.type === 'success'
                      ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                      : 'bg-rose-50 text-rose-800 border border-rose-200'
                  }`}
                >
                  {systemMessage.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
                  )}
                  <span>{systemMessage.text}</span>
                </div>
              )}

              {/* 1. Driver Daily Start/End Odometer Enforcement */}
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
                      เด้งหน้าต่างบังคับกรอก <strong>เลขไมล์ไป + ถ่ายรูปหน้าปัด</strong>{' '}
                      ในครั้งแรกที่พนักงานขับรถเปิดเมนู &ldquo;งานจัดส่งของฉัน&rdquo; ของแต่ละวัน
                      และบังคับกรอก <strong>เลขไมล์กลับ + ถ่ายรูปหน้าปัด</strong>{' '}
                      เมื่อจัดส่งครบทุกจุดหรือเมื่อกดปุ่ม &ldquo;ปิดงาน&rdquo;
                      (ไม่บังคับแอดมินที่ดูภาพรวม)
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

              {/* 2. Active Google Sheet: Online Delivery (Jobs / Completed_Jobs / Drivers) */}
              <div className="p-4 bg-slate-50/90 border border-slate-200 rounded-xl space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Package className="w-4 h-4 text-blue-600 shrink-0" />
                    <label
                      htmlFor="input-online-spreadsheet-id"
                      className="text-xs sm:text-sm font-bold text-slate-900"
                    >
                      Google Sheet สรุปจัดส่งออนไลน์ (Jobs / Completed_Jobs / Drivers)
                    </label>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {extractGoogleSheetId(onlineSpreadsheetId || DEFAULT_ONLINE_SPREADSHEET_ID) && (
                      <a
                        href={getGoogleSheetUrl(
                          onlineSpreadsheetId || DEFAULT_ONLINE_SPREADSHEET_ID
                        )}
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
                <span className="text-[11px] text-slate-500 block leading-relaxed">
                  เชื่อมต่อข้อมูลจากแท็บ <strong>Jobs</strong>, <strong>Completed_Jobs</strong> และ{' '}
                  <strong>Drivers</strong> สำหรับเมนู <strong>ข้อมูลการจัดส่ง (งานออนไลน์)</strong>{' '}
                  และ <strong>ค่าใช้จ่ายรถเงินสด (คำนวณจาก Completed_Jobs)</strong>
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
                            แท็บที่พบ: {onlineSheetTestResult.sampleTabNames.join(' · ')}
                          </div>
                        )}
                    </div>
                  </div>
                )}
              </div>

              {/* 3. Public Parcel Tracking Base Domain */}
              <div className="p-4 bg-slate-50/90 border border-slate-200 rounded-xl space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label className="text-xs sm:text-sm font-bold text-slate-900 flex items-center gap-1.5">
                    <Link2 className="w-4 h-4 text-blue-600 shrink-0" />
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
                  placeholder="https://your-app.vercel.app (โดเมนจริงที่ลูกค้าเปิดได้โดยไม่ต้องล็อกอิน)"
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500"
                />
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  ใช้สำหรับสร้างลิงก์ติดตามพัสดุส่งให้ลูกค้าเมื่อกดปุ่ม{' '}
                  <strong>คัดลอกลิงก์ติดตาม</strong> (แนะนำให้ใช้โดเมน Vercel หรือโดเมนจริงของบริษัท)
                </p>
                {(!publicTrackingBaseUrl.trim() ||
                  isPrivatePreviewOrigin(publicTrackingBaseUrl)) && (
                  <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-[11px] flex items-start gap-2">
                    <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                    <span>
                      {!publicTrackingBaseUrl.trim()
                        ? 'ยังไม่ได้กำหนดโดเมนสาธารณะ — ระบบจะใช้ URL ปัจจุบันของเบราว์เซอร์'
                        : 'โดเมนที่ระบุเป็นลิงก์ Preview/Local — แนะนำให้เปลี่ยนเป็นโดเมนจริงที่เปิดสาธารณะ (เช่น https://xxx.vercel.app)'}
                    </span>
                  </div>
                )}
              </div>

              {/* Save Button for General & Connection Settings */}
              <div className="flex flex-col sm:flex-row gap-2">
                <button
                  type="button"
                  onClick={handleSaveSystemConfig}
                  className="flex-1 px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl transition-colors shadow-sm cursor-pointer"
                >
                  บันทึกการตั้งค่าระบบ
                </button>
              </div>

              {/* 4. Active Supabase Databases Status */}
              <div className="pt-4 border-t border-slate-200/80 space-y-3">
                <div className="flex items-center gap-2">
                  <Database className="w-4 h-4 text-emerald-600 shrink-0" />
                  <h2 className="text-sm font-bold text-slate-900">
                    สถานะฐานข้อมูลหลัก (Supabase)
                  </h2>
                </div>

                <div className="space-y-3">
                  <CoreDbSupabaseSection
                    coreSpreadsheetId={fallbackCoreId}
                    gasUrl={gasUrl.trim() || sheetsConfig?.gasUrl}
                    onAfterMigration={onRefreshFromSheets}
                    onShowToast={onShowToast}
                  />

                  <SalesDbSupabaseSection
                    salesSpreadsheetId={
                      extractSheetId(sheetsConfig?.salesSpreadsheetId || '') || fallbackCoreId
                    }
                    orderSheetName={sheetsConfig?.sheetName}
                    onAfterMigration={onRefreshFromSheets}
                    onShowToast={onShowToast}
                  />

                  <LogisticsDbSupabaseSection
                    logisticsSpreadsheetId={
                      extractSheetId(sheetsConfig?.logisticsSpreadsheetId || '') || fallbackCoreId
                    }
                    onAfterMigration={onRefreshFromSheets}
                    onShowToast={onShowToast}
                  />

                  <OnlineOpsDbSupabaseSection
                    onlineOpsSpreadsheetId={
                      extractSheetId(sheetsConfig?.onlineOpsSpreadsheetId || '') || fallbackCoreId
                    }
                    onAfterMigration={onRefreshFromSheets}
                    onShowToast={onShowToast}
                  />

                  <CashvanDbSupabaseSection
                    onAfterMigration={onRefreshFromSheets}
                    onShowToast={onShowToast}
                  />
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

              {/* Primary Step: Google Apps Script URL (Standalone Drive Bridge) */}
              <div
                className={`p-4 rounded-xl border space-y-3 ${
                  isKnownDeadGasUrl(gasUrl) || !gasUrl.trim()
                    ? 'border-amber-300 bg-amber-50/40'
                    : 'border-slate-200 bg-slate-50/70'
                }`}
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <BrandLogo
                      brand="google-apps-script"
                      className="w-4 h-4 text-[#4285F4] shrink-0"
                    />
                    <label className="text-xs sm:text-sm font-bold text-slate-900">
                      ตัวกลางเชื่อมต่อ Google Drive (Google Apps Script URL)
                    </label>
                  </div>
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

                {isKnownDeadGasUrl(gasUrl) && (
                  <div className="p-3 rounded-xl bg-amber-100/80 border border-amber-300 text-amber-950 text-xs flex items-start gap-2.5">
                    <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <div className="font-bold">
                        ลิงก์ Apps Script เดิมใช้งานไม่ได้แล้ว (HTTP 404)
                      </div>
                      <p className="text-[11px] leading-relaxed">
                        สคริปต์เดิมผูกอยู่กับไฟล์ Google Sheet หลักที่ถูกลบไปแล้ว จึงไม่สามารถเชื่อมหรืออัปโหลดรูปเข้าโฟลเดอร์ Google Drive ด้านล่างได้ — กรุณาสร้าง <strong>Standalone Apps Script ใหม่ที่ script.google.com</strong> (แยกอิสระไม่ผูกกับชีตใดๆ จะได้ไม่หายอีก) แล้วนำลิงก์ <code>/exec</code> ใหม่มาวางด้านล่างแล้วกดบันทึก
                      </p>
                    </div>
                  </div>
                )}

                <input
                  type="text"
                  value={gasUrl}
                  onChange={(e) => {
                    setGasUrl(e.target.value);
                    setGasTestResult(null);
                  }}
                  placeholder="https://script.google.com/macros/s/.../exec"
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500"
                />

                {gasTestResult && (
                  <div
                    className={`p-2.5 rounded-xl text-xs flex items-start gap-2 ${
                      gasTestResult.success
                        ? 'bg-emerald-50 text-emerald-900 border border-emerald-200'
                        : gasTestResult.isHtml || gasTestResult.isNotFound
                          ? 'bg-amber-50 text-amber-950 border border-amber-200'
                          : 'bg-rose-50 text-rose-900 border border-rose-200'
                    }`}
                  >
                    {gasTestResult.success ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    ) : (
                      <AlertCircle
                        className={`w-4 h-4 shrink-0 mt-0.5 ${
                          gasTestResult.isHtml || gasTestResult.isNotFound
                            ? 'text-amber-600'
                            : 'text-rose-600'
                        }`}
                      />
                    )}
                    <div className="space-y-0.5">
                      <div className="font-bold">
                        {gasTestResult.success
                          ? 'เชื่อมต่อ Google Apps Script สำเร็จ! พร้อมใช้งานทุกโฟลเดอร์ด้านล่าง'
                          : gasTestResult.isNotFound
                            ? 'ไม่พบสคริปต์ (HTTP 404 — ลิงก์เดิมถูกลบแล้ว)'
                            : gasTestResult.isHtml
                              ? 'สิทธิ์การเข้าถึงไม่ถูกต้อง (ต้องตั้งค่าเป็น Anyone)'
                              : 'เชื่อมต่อไม่สำเร็จ'}
                      </div>
                      <div className="text-[11px] leading-relaxed opacity-90 whitespace-pre-line">
                        {gasTestResult.message}
                      </div>
                    </div>
                  </div>
                )}

                {/* Collapsible Standalone Apps Script Setup Guide */}
                <div className="pt-0.5">
                  <button
                    type="button"
                    onClick={() => setShowGasGuide((v) => !v)}
                    className="text-[11px] text-blue-600 hover:text-blue-800 font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    {showGasGuide ? (
                      <>
                        <ChevronUp className="w-3.5 h-3.5" />
                        <span>ซ่อนวิธีสร้าง Standalone Apps Script ใหม่ (ทำครั้งเดียว ~1 นาที)</span>
                      </>
                    ) : (
                      <>
                        <ChevronDown className="w-3.5 h-3.5" />
                        <span>ดูวิธีสร้าง Standalone Apps Script ใหม่ + คัดลอกโค้ด</span>
                      </>
                    )}
                  </button>

                  {showGasGuide && (
                    <div className="mt-2.5 p-3.5 bg-white rounded-xl border border-slate-200 space-y-3">
                      <div className="flex items-center gap-2 flex-wrap">
                        <a
                          href="https://script.google.com/home/projects/create"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>1. เปิด script.google.com (สร้างใหม่)</span>
                        </a>

                        <button
                          type="button"
                          onClick={handleCopyGasCode}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer ${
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
                              <span>2. คัดลอก Code.gs</span>
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={handleCopyManifest}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer ${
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
                              <span>3. คัดลอก appsscript.json</span>
                            </>
                          )}
                        </button>
                      </div>

                      <ol className="text-[11px] text-slate-600 space-y-1.5 list-decimal list-inside leading-relaxed">
                        <li>
                          กดปุ่ม <strong>เปิด script.google.com</strong> (ล็อกอินด้วยบัญชี Google เจ้าของโฟลเดอร์ Drive) แล้วตั้งชื่อโปรเจกต์ เช่น <code>TOTAL Drive Uploader</code>
                        </li>
                        <li>
                          ลบโค้ดเดิมใน <code>Code.gs</code> ออกทั้งหมดแล้ววางโค้ดจากปุ่ม <strong>คัดลอก Code.gs</strong> → ไปที่ไอคอนฟันเฟือง <strong>Project Settings</strong> ติ๊ก <strong>Show &quot;appsscript.json&quot;</strong> → วางโค้ดจากปุ่ม <strong>คัดลอก appsscript.json</strong> แล้วกดบันทึก (Ctrl+S)
                        </li>
                        <li>
                          กลับมาที่ <code>Code.gs</code> เลือกฟังก์ชัน <code>authorizeDrive</code> แล้วกด <strong>Run</strong> → กดอนุญาตสิทธิ์ (<strong>สำคัญ:</strong> ติ๊กถูกช่อง <strong>Google Drive</strong> ให้ครบก่อนกด Continue)
                        </li>
                        <li>
                          กด <strong>Deploy &gt; New deployment &gt; Web app</strong> ตั้ง Execute as = <strong>Me</strong> และ Who has access = <strong>Anyone</strong> → คัดลอก Web app URL (<code>/exec</code>) มาวางในช่องด้านบนแล้วกด <strong>บันทึกการตั้งค่า Google Drive</strong> (ระบบจะซิงค์ให้ทุกเครื่องอัตโนมัติ)
                        </li>
                      </ol>
                    </div>
                  )}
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
                        1. โฟลเดอร์เก็บรูปหน้าร้านค้า &amp; เอกสารรถ (Storefront)
                      </h4>
                      <p className="text-[11px] text-slate-500">
                        เก็บรูปหน้าร้านค้า รูปรถ และรูปเอกสารซ่อมบำรุง แยกโฟลเดอร์ย่อยอัตโนมัติ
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
                    วางได้ทั้ง URL เต็ม หรือเฉพาะรหัส Folder ID • หากเว้นว่างจะใช้โฟลเดอร์ค่าเริ่มต้นของระบบ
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
                        แยกโฟลเดอร์ย่อยตามเดือน (YYYY-MM) และตั้งชื่อไฟล์อัตโนมัติ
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
                    ค่าเริ่มต้นปัจจุบัน:{' '}
                    <code className="font-mono text-slate-600">
                      {DEFAULT_CHECKIN_PHOTO_FOLDER_ID}
                    </code>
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
                        ใช้ดึงรูปใบเสร็จ รูปสินค้า และรูปสถานที่จากแท็บ Completed_Jobs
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
                    ค่าเริ่มต้นปัจจุบัน:{' '}
                    <code className="font-mono text-slate-600">
                      {DEFAULT_ONLINE_PHOTO_FOLDER_ID}
                    </code>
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

              {/* 4. Locked Slip Storage Folder */}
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
                        แยกเป็น 2 โฟลเดอร์ย่อยอัตโนมัติ:{' '}
                        <strong className="text-slate-800">
                          {HIRED_TRANSFER_SLIP_SUBFOLDER_NAME}
                        </strong>{' '}
                        และ{' '}
                        <strong className="text-slate-800">
                          {WAREHOUSE_SALE_SLIP_SUBFOLDER_NAME}
                        </strong>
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
                  <input
                    type="text"
                    value={SLIP_DRIVE_FOLDER_URL}
                    readOnly
                    className="w-full px-3 py-2 text-xs font-mono bg-white/80 text-slate-700 border border-emerald-200 rounded-xl focus:outline-none select-all"
                  />
                  <span className="text-[10px] text-slate-500 mt-1 block">
                    Folder ID: <code className="font-mono text-slate-700">{SLIP_DRIVE_FOLDER_ID}</code>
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

              {/* 5. Payment Proof Photo Folder (Sales Pre-Order & Motocycle) */}
              <div className="p-4 rounded-xl border border-indigo-200 bg-indigo-50/25 space-y-2.5 shadow-2xs">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-lg bg-indigo-100 text-indigo-700 flex items-center justify-center shrink-0">
                      <Camera className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="text-xs sm:text-sm font-bold text-slate-900">
                        5. โฟลเดอร์เก็บรูปหลักฐานการเก็บเงิน (Pre-Order &amp; Motocycle)
                      </h4>
                      <p className="text-[11px] text-slate-600">
                        ใช้เก็บรูปหลักฐานการรับเงินสด/สลิปโอน จากคนขับและเมนูยอดค้างชำระ แยกโฟลเดอร์ย่อยตามวันที่อัตโนมัติ
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {(resolvedPaymentProofFolderId || resolvedOnlinePhotoFolderId) && (
                      <a
                        href={getDriveFolderUrl(resolvedPaymentProofFolderId || resolvedOnlinePhotoFolderId)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 rounded-lg transition-colors"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                        <span>เปิดโฟลเดอร์</span>
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={handleTestPaymentProofFolder}
                      disabled={isTestingPaymentProofFolder}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold bg-indigo-100 hover:bg-indigo-200 text-indigo-800 rounded-lg transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      {isTestingPaymentProofFolder ? (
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
                    Google Drive Folder ID หรือ URL โฟลเดอร์รูปหลักฐานรับเงิน
                  </label>
                  <input
                    type="text"
                    value={paymentProofPhotoFolderId}
                    onChange={(e) => {
                      setPaymentProofPhotoFolderId(e.target.value);
                      setPaymentProofFolderTestResult(null);
                    }}
                    placeholder="วางลิงก์โฟลเดอร์ Google Drive หรือ Folder ID (หากเว้นว่างจะใช้โฟลเดอร์ Delivered_Picture แทน)"
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-xl focus:bg-white focus:ring-2 focus:ring-indigo-500"
                  />
                  <span className="text-[10px] text-slate-500 mt-1 block">
                    {resolvedPaymentProofFolderId ? (
                      <>
                        Folder ID ที่ใช้งาน:{' '}
                        <code className="font-mono text-slate-700">{resolvedPaymentProofFolderId}</code>
                      </>
                    ) : (
                      <>
                        ยังไม่ได้ระบุโฟลเดอร์เฉพาะ — ระบบจะเก็บในโฟลเดอร์ย่อย{' '}
                        <code className="font-mono text-slate-700">หลักฐานรับเงิน_YYYY-MM-DD</code> ใต้โฟลเดอร์ Delivered_Picture ชั่วคราว
                      </>
                    )}
                  </span>
                </div>

                {paymentProofFolderTestResult && (
                  <div
                    className={`p-2.5 rounded-lg text-[11px] flex items-start gap-2 ${
                      paymentProofFolderTestResult.success
                        ? 'bg-emerald-50 text-emerald-900 border border-emerald-200'
                        : 'bg-rose-50 text-rose-900 border border-rose-200'
                    }`}
                  >
                    {paymentProofFolderTestResult.success ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    ) : (
                      <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    )}
                    <span>{paymentProofFolderTestResult.message}</span>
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
                  บันทึกการตั้งค่า Google Drive
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
