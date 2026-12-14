import React, { useState, useEffect, useCallback } from 'react';
import {
  X,
  Copy,
  Check,
  Database,
  RefreshCw,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  ArrowRightLeft,
  FileSpreadsheet,
  Trash2,
  ShieldCheck,
  Clock,
  FolderSync,
} from 'lucide-react';
import type {
  AuditLogAction,
  AuditLogEntry,
  AuditLogFieldChange,
  AuditLogModule,
  RoleDefinition,
} from '../types';
import { AUDIT_LOGS_SCHEMA_SQL } from '../services/supabaseClient';
import {
  fetchAuditLogsFromSheet,
  getAuditLogTabName,
  listAuditLogMonthsFromSheet,
} from '../services/googleSheets';
import {
  fetchAuditLogsOlderThanCutoffFromSupabase,
  purgeAuditLogsOlderThanCutoffFromSupabase,
  SixMonthRetentionSummary,
  upsertAuditLogsBatchToSupabase,
} from '../services/auditLogSupabaseService';
import { logAuditEvent } from '../services/auditLogger';
import { getRoleShortDisplayName } from '../services/permissions';

export const THAI_MONTH_NAMES = [
  'มกราคม',
  'กุมภาพันธ์',
  'มีนาคม',
  'เมษายน',
  'พฤษภาคม',
  'มิถุนายน',
  'กรกฎาคม',
  'สิงหาคม',
  'กันยายน',
  'ตุลาคม',
  'พฤศจิกายน',
  'ธันวาคม',
];

export const MODULE_META: Record<AuditLogModule, { label: string; badgeClass: string }> = {
  auth: { label: 'เข้าสู่ระบบ/บัญชี', badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  sales: { label: 'งานขาย', badgeClass: 'bg-blue-50 text-blue-700 border-blue-200' },
  logistics: { label: 'โลจิสติกส์', badgeClass: 'bg-amber-50 text-amber-800 border-amber-200' },
  online: { label: 'แอดมินออนไลน์', badgeClass: 'bg-violet-50 text-violet-700 border-violet-200' },
  driver: { label: 'พนักงานขับรถ', badgeClass: 'bg-cyan-50 text-cyan-800 border-cyan-200' },
  store: { label: 'เมนูสโตร์', badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  system: { label: 'ตั้งค่าระบบ', badgeClass: 'bg-slate-100 text-slate-700 border-slate-300' },
};

export const ACTION_META: Record<AuditLogAction, { label: string; badgeClass: string }> = {
  LOGIN: { label: 'เข้าสู่ระบบ', badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  LOGOUT: { label: 'ออกจากระบบ', badgeClass: 'bg-slate-100 text-slate-600 border-slate-200' },
  CREATE: { label: 'สร้างรายการ', badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  UPDATE: { label: 'แก้ไขข้อมูล', badgeClass: 'bg-amber-50 text-amber-800 border-amber-200' },
  DELETE: { label: 'ลบข้อมูล', badgeClass: 'bg-rose-50 text-rose-700 border-rose-200' },
  STATUS_CHANGE: { label: 'เปลี่ยนสถานะ', badgeClass: 'bg-sky-50 text-sky-700 border-sky-200' },
  TRANSFER: { label: 'ส่งต่อรายการ', badgeClass: 'bg-purple-50 text-purple-700 border-purple-200' },
  PRINT: { label: 'พิมพ์เอกสาร', badgeClass: 'bg-teal-50 text-teal-700 border-teal-200' },
  EXPORT: { label: 'ส่งออกไฟล์', badgeClass: 'bg-blue-50 text-blue-700 border-blue-200' },
  SETTING: { label: 'ตั้งค่าระบบ', badgeClass: 'bg-slate-100 text-slate-700 border-slate-300' },
};

export const FIELD_LABEL_TH: Record<string, string> = {
  status: 'สถานะ',
  netAmount: 'ยอดสุทธิ',
  totalAmount: 'ยอดรวม',
  discount: 'ส่วนลด',
  customerName: 'ชื่อลูกค้า',
  phone: 'เบอร์โทรศัพท์',
  address: 'ที่อยู่',
  routeName: 'สายการเข้าเยี่ยม',
  deliveryDate: 'วันที่จัดส่ง',
  paymentMethod: 'วิธีชำระเงิน',
  paymentStatus: 'สถานะชำระเงิน',
  notes: 'หมายเหตุ',
  note: 'โน๊ต/รายละเอียด',
  tabType: 'หมวดหมู่/แถบ',
  caseDate: 'วันที่เคส',
  platform: 'แพลตฟอร์ม',
  orderNumber: 'เลขที่ออเดอร์',
  sellerName: 'ชื่อผู้ขาย',
  bankName: 'บัญชีธนาคาร',
  bankAccountNumber: 'เลขที่บัญชี',
  sheetCount: 'จำนวนแผ่น',
  pricePerSheet: 'ราคา/แผ่น',
  purchaseDate: 'วันที่รับซื้อ',
  plateNumber: 'ทะเบียนรถ',
  vehiclePlate: 'ทะเบียนรถ',
  driverName: 'ชื่อคนขับ',
  amount: 'จำนวนเงิน',
  expenseType: 'ประเภทค่าใช้จ่าย',
  role: 'บทบาท',
  name: 'ชื่อ-นามสกุล',
  email: 'อีเมล',
  position: 'ตำแหน่ง',
  depositStatus: 'สถานะเงินประกัน',
  depositTargetAmount: 'ยอดเป้าหมายประกัน',
  depositMonthlyDeduction: 'ยอดหักสะสม/เดือน',
  payoutStatus: 'สถานะจ่ายเงิน',
  totalCost: 'ค่าใช้จ่ายรวม',
  currentMileage: 'เลขไมล์ปัจจุบัน',
  auditLogSpreadsheetId: 'ฐานข้อมูล Audit Log',
  salesSpreadsheetId: 'ฐานข้อมูลงานขาย',
  logisticsSpreadsheetId: 'ฐานข้อมูลโลจิสติกส์',
  onlineOpsSpreadsheetId: 'ฐานข้อมูลออนไลน์',
  spreadsheetId: 'ฐานข้อมูลหลัก (Core)',
};

export function formatMonthKeyThai(monthKey: string): string {
  if (monthKey === 'all') return 'ทุกเดือน (ข้ามเดือน)';
  const m = String(monthKey || '').match(/^(\d{4})_(\d{2})$/);
  if (!m) return monthKey;
  const yearBE = Number(m[1]) + 543;
  const monthIdx = Number(m[2]) - 1;
  const monthName = THAI_MONTH_NAMES[monthIdx] || m[2];
  return `${monthName} ${yearBE}`;
}

export function formatBangkokTimestamp(iso: string): { dateStr: string; timeStr: string; dateIso: string } {
  if (!iso) return { dateStr: '-', timeStr: '', dateIso: '' };
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return { dateStr: iso, timeStr: '', dateIso: '' };
  }
  const bkk = new Date(parsed.getTime() + 7 * 60 * 60 * 1000);
  const y = bkk.getUTCFullYear();
  const mo = String(bkk.getUTCMonth() + 1).padStart(2, '0');
  const d = String(bkk.getUTCDate()).padStart(2, '0');
  const hh = String(bkk.getUTCHours()).padStart(2, '0');
  const mm = String(bkk.getUTCMinutes()).padStart(2, '0');
  const ss = String(bkk.getUTCSeconds()).padStart(2, '0');
  return {
    dateStr: `${d}/${mo}/${y + 543}`,
    timeStr: `${hh}:${mm}:${ss}`,
    dateIso: `${y}-${mo}-${d}`,
  };
}

export function formatThaiDateFromIsoDate(dateIso: string): string {
  const m = String(dateIso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return dateIso || '-';
  const yearBE = Number(m[1]) + 543;
  const monthName = THAI_MONTH_NAMES[Number(m[2]) - 1] || m[2];
  return `${Number(m[3])} ${monthName} ${yearBE}`;
}

export function formatAuditFieldValue(val: unknown): string {
  if (val === undefined || val === null || val === '') return '—';
  if (typeof val === 'boolean') return val ? 'เปิดใช้งาน (true)' : 'ปิดใช้งาน (false)';
  if (typeof val === 'number') return val.toLocaleString('th-TH');
  if (Array.isArray(val)) return val.map((v) => formatAuditFieldValue(v)).join(', ');
  if (typeof val === 'object') {
    try {
      return JSON.stringify(val);
    } catch {
      return String(val);
    }
  }
  return String(val);
}

export function buildAuditLogExcelRows(entries: AuditLogEntry[], roleList: RoleDefinition[]) {
  return entries.map((e, idx) => {
    const dt = formatBangkokTimestamp(e.timestamp);
    const modLabel = MODULE_META[e.module]?.label || e.module;
    const actLabel = ACTION_META[e.action]?.label || e.action;
    const diffSummary = e.changes
      ? (Object.entries(e.changes) as Array<[string, AuditLogFieldChange]>)
          .map(
            ([k, v]) =>
              `${FIELD_LABEL_TH[k] || k}: ${formatAuditFieldValue(v.before)} → ${formatAuditFieldValue(v.after)}`
          )
          .join(' | ')
      : '';
    return {
      'ลำดับ': idx + 1,
      'รหัส Log': e.logId,
      'วันที่': dt.dateStr,
      'เวลา': dt.timeStr,
      'ผู้ทำรายการ': e.actorName,
      'บทบาท': getRoleShortDisplayName(e.actorRole, roleList) || e.actorRole || '-',
      'โมดูล': modLabel,
      'การกระทำ': actLabel,
      'ประเภทข้อมูล': e.entityType,
      'รหัสอ้างอิง': e.entityId || '-',
      'ชื่อรายการ': e.entityLabel || '-',
      'รายละเอียด': e.summary,
      'ข้อมูลที่เปลี่ยนแปลง (Diff)': diffSummary,
      'สถานะ': e.status === 'failed' ? 'ล้มเหลว' : 'สำเร็จ',
      'อุปกรณ์': e.device,
    };
  });
}

export const AUDIT_EXCEL_COL_WIDTHS = [
  { wch: 7 },
  { wch: 18 },
  { wch: 13 },
  { wch: 10 },
  { wch: 20 },
  { wch: 16 },
  { wch: 18 },
  { wch: 14 },
  { wch: 16 },
  { wch: 18 },
  { wch: 24 },
  { wch: 42 },
  { wch: 46 },
  { wch: 10 },
  { wch: 10 },
];

/* ============================================================================
 * 1. One-Time SQL Setup Modal for Supabase `public.audit_logs`
 * ========================================================================== */

interface AuditLogSqlSetupModalProps {
  isOpen: boolean;
  onClose: () => void;
  onRecheck: () => Promise<void> | void;
  isChecking?: boolean;
}

export const AuditLogSqlSetupModal: React.FC<AuditLogSqlSetupModalProps> = ({
  isOpen,
  onClose,
  onRecheck,
  isChecking = false,
}) => {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!isOpen) setCopied(false);
  }, [isOpen]);

  if (!isOpen) return null;

  const handleCopySql = async () => {
    try {
      await navigator.clipboard.writeText(AUDIT_LOGS_SCHEMA_SQL);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = AUDIT_LOGS_SCHEMA_SQL;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      try {
        document.execCommand('copy');
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2500);
      } finally {
        document.body.removeChild(textarea);
      }
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/90">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
              <Database className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-slate-900">
                ติดตั้งตาราง Audit Log บน Supabase (ทำเพียงครั้งเดียว)
              </h2>
              <p className="text-xs text-slate-500">
                สร้างตาราง <span className="font-mono font-semibold text-slate-700">public.audit_logs</span> พร้อมดัชนีค้นหาข้ามเดือนและ Live Realtime
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="p-3 rounded-xl bg-blue-50/70 border border-blue-200/70">
              <span className="inline-flex items-center justify-center w-5 h-5 rounded-md bg-blue-600 text-white text-[11px] font-bold mb-1.5">
                1
              </span>
              <p className="font-semibold text-slate-800">คัดลอกสคริปต์ SQL</p>
              <p className="text-[11px] text-slate-500 mt-0.5">กดปุ่มคัดลอกสคริปต์ด้านล่าง</p>
            </div>
            <div className="p-3 rounded-xl bg-blue-50/70 border border-blue-200/70">
              <span className="inline-flex items-center justify-center w-5 h-5 rounded-md bg-blue-600 text-white text-[11px] font-bold mb-1.5">
                2
              </span>
              <p className="font-semibold text-slate-800">รันใน Supabase SQL Editor</p>
              <p className="text-[11px] text-slate-500 mt-0.5">เปิด SQL Editor → New query → วางแล้วกด Run</p>
            </div>
            <div className="p-3 rounded-xl bg-blue-50/70 border border-blue-200/70">
              <span className="inline-flex items-center justify-center w-5 h-5 rounded-md bg-blue-600 text-white text-[11px] font-bold mb-1.5">
                3
              </span>
              <p className="font-semibold text-slate-800">กดตรวจสอบอีกครั้ง</p>
              <p className="text-[11px] text-slate-500 mt-0.5">ระบบจะเชื่อมต่อและเริ่มบันทึกทันที</p>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 overflow-hidden">
            <div className="px-3.5 py-2 bg-slate-900 text-slate-200 flex items-center justify-between border-b border-slate-800">
              <span className="font-mono text-[11px] text-slate-300">supabase_audit_logs_schema.sql</span>
              <button
                type="button"
                onClick={() => void handleCopySql()}
                className={`h-7 px-3 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                  copied
                    ? 'bg-emerald-500 text-white'
                    : 'bg-slate-800 hover:bg-slate-700 text-white border border-slate-700'
                }`}
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'คัดลอกสคริปต์แล้ว' : 'คัดลอกสคริปต์ SQL'}</span>
              </button>
            </div>
            <pre className="p-4 bg-slate-950 text-emerald-300 font-mono text-[11px] leading-relaxed overflow-x-auto max-h-[300px]">
              {AUDIT_LOGS_SCHEMA_SQL}
            </pre>
          </div>

          <div className="flex items-start gap-2.5 p-3 rounded-xl bg-emerald-50/70 border border-emerald-200 text-emerald-900">
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <div className="text-[11px] leading-relaxed">
              <span className="font-semibold">ความปลอดภัยในระดับฐานข้อมูล:</span>{' '}
              ตารางนี้ตั้งสิทธิ์ให้บันทึกเพิ่มได้อย่างเดียว (ห้ามแก้ไขย้อนหลัง) และอนุญาตให้ลบได้เฉพาะรายการที่เก่ากว่า 6 เดือนเท่านั้น
            </div>
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
          >
            ปิดหน้าต่าง
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopySql()}
              className="h-9 px-3.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'คัดลอกแล้ว' : 'คัดลอก SQL'}</span>
            </button>
            <button
              type="button"
              onClick={() => void onRecheck()}
              disabled={isChecking}
              className="h-9 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-xs cursor-pointer disabled:opacity-50"
            >
              {isChecking ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>ตรวจสอบการเชื่อมต่ออีกครั้ง</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

/* ============================================================================
 * 2. One-Click Historical Migration Modal (Google Sheets -> Supabase)
 * ========================================================================== */

interface MonthMigrationStatus {
  monthKey: string;
  state: 'idle' | 'reading' | 'uploading' | 'done' | 'empty' | 'error';
  count: number;
  error?: string;
}

interface AuditLogSheetsMigrationModalProps {
  isOpen: boolean;
  onClose: () => void;
  auditSpreadsheetId: string;
  onMigrationComplete: () => Promise<void> | void;
  onMissingTable?: () => void;
  onShowToast?: (type: 'success' | 'error' | 'info', title: string, message: string) => void;
}

export const AuditLogSheetsMigrationModal: React.FC<AuditLogSheetsMigrationModalProps> = ({
  isOpen,
  onClose,
  auditSpreadsheetId,
  onMigrationComplete,
  onMissingTable,
  onShowToast,
}) => {
  const [isScanning, setIsScanning] = useState(false);
  const [scanError, setScanError] = useState('');
  const [months, setMonths] = useState<string[]>([]);
  const [selectedMonths, setSelectedMonths] = useState<Set<string>>(new Set());
  const [isMigrating, setIsMigrating] = useState(false);
  const [progressMap, setProgressMap] = useState<Record<string, MonthMigrationStatus>>({});
  const [completedCount, setCompletedCount] = useState(0);
  const [totalMigratedRows, setTotalMigratedRows] = useState(0);
  const [finishedSummary, setFinishedSummary] = useState<{
    monthsDone: number;
    monthsError: number;
    totalRows: number;
  } | null>(null);

  const scanSheetMonths = useCallback(async () => {
    if (!auditSpreadsheetId) return;
    setIsScanning(true);
    setScanError('');
    setFinishedSummary(null);
    try {
      const found = await listAuditLogMonthsFromSheet(auditSpreadsheetId);
      setMonths(found);
      setSelectedMonths(new Set(found));
      const initialMap: Record<string, MonthMigrationStatus> = {};
      for (const mk of found) {
        initialMap[mk] = { monthKey: mk, state: 'idle', count: 0 };
      }
      setProgressMap(initialMap);
    } catch (err: any) {
      setScanError(err?.message || 'ไม่สามารถสแกนรายชื่อแท็บจาก Google Sheets ได้');
    } finally {
      setIsScanning(false);
    }
  }, [auditSpreadsheetId]);

  useEffect(() => {
    if (isOpen) {
      void scanSheetMonths();
    }
  }, [isOpen, scanSheetMonths]);

  if (!isOpen) return null;

  const toggleMonth = (mk: string) => {
    if (isMigrating) return;
    setSelectedMonths((prev) => {
      const next = new Set(prev);
      if (next.has(mk)) next.delete(mk);
      else next.add(mk);
      return next;
    });
  };

  const handleSelectAll = () => {
    if (isMigrating) return;
    setSelectedMonths(new Set(months));
  };

  const handleClearAll = () => {
    if (isMigrating) return;
    setSelectedMonths(new Set());
  };

  const handleStartMigration = async () => {
    const targets = months.filter((mk) => selectedMonths.has(mk));
    if (targets.length === 0 || isMigrating) return;

    setIsMigrating(true);
    setFinishedSummary(null);
    setCompletedCount(0);
    setTotalMigratedRows(0);

    let doneMonths = 0;
    let errorMonths = 0;
    let totalRows = 0;

    for (let i = 0; i < targets.length; i++) {
      const mk = targets[i];
      setProgressMap((prev) => ({
        ...prev,
        [mk]: { monthKey: mk, state: 'reading', count: 0 },
      }));

      try {
        const entries = await fetchAuditLogsFromSheet(auditSpreadsheetId, mk);
        if (!entries || entries.length === 0) {
          setProgressMap((prev) => ({
            ...prev,
            [mk]: { monthKey: mk, state: 'empty', count: 0 },
          }));
          doneMonths++;
          setCompletedCount(i + 1);
          continue;
        }

        setProgressMap((prev) => ({
          ...prev,
          [mk]: { monthKey: mk, state: 'uploading', count: entries.length },
        }));

        const res = await upsertAuditLogsBatchToSupabase(entries, 200);
        if (res.missingTable) {
          setProgressMap((prev) => ({
            ...prev,
            [mk]: {
              monthKey: mk,
              state: 'error',
              count: 0,
              error: 'ไม่พบตาราง public.audit_logs บน Supabase',
            },
          }));
          setIsMigrating(false);
          onMissingTable?.();
          return;
        }

        totalRows += res.processed;
        setTotalMigratedRows(totalRows);
        doneMonths++;
        setProgressMap((prev) => ({
          ...prev,
          [mk]: { monthKey: mk, state: 'done', count: res.processed },
        }));
      } catch (err: any) {
        errorMonths++;
        setProgressMap((prev) => ({
          ...prev,
          [mk]: {
            monthKey: mk,
            state: 'error',
            count: 0,
            error: err?.message || 'เกิดข้อผิดพลาดระหว่างย้ายข้อมูล',
          },
        }));
      }

      setCompletedCount(i + 1);
    }

    setIsMigrating(false);
    setFinishedSummary({
      monthsDone: doneMonths,
      monthsError: errorMonths,
      totalRows,
    });

    logAuditEvent({
      module: 'system',
      action: 'TRANSFER',
      entityType: 'audit_log_migration',
      entityId: `${targets.length}_months`,
      entityLabel: 'Google Sheets → Supabase',
      summary: `ย้ายประวัติ Audit Log ย้อนหลังจาก Google Sheets เข้า Supabase จำนวน ${doneMonths}/${targets.length} เดือน (${totalRows.toLocaleString('th-TH')} รายการ)`,
      source: 'AuditLogSheetsMigrationModal',
    });

    if (errorMonths === 0) {
      onShowToast?.(
        'success',
        'ย้ายข้อมูลเข้า Supabase สำเร็จ',
        `นำเข้าข้อมูลทั้งหมด ${totalRows.toLocaleString('th-TH')} รายการ จาก ${doneMonths} เดือน (ป้องกันข้อมูลซ้ำอัตโนมัติ)`
      );
    } else {
      onShowToast?.(
        'info',
        'ย้ายข้อมูลเสร็จสิ้นบางส่วน',
        `สำเร็จ ${doneMonths} เดือน (${totalRows.toLocaleString('th-TH')} รายการ) · พบข้อผิดพลาด ${errorMonths} เดือน`
      );
    }

    await onMigrationComplete();
  };

  const selectedCount = selectedMonths.size;
  const progressPercent =
    selectedCount > 0 ? Math.min(100, Math.round((completedCount / selectedCount) * 100)) : 0;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={() => {
        if (!isMigrating) onClose();
      }}
    >
      <div
        className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/90">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
              <FolderSync className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-slate-900">
                ย้ายข้อมูล Audit Log ย้อนหลังจาก Google Sheets เข้า Supabase
              </h2>
              <p className="text-xs text-slate-500">
                สแกนแท็บรายเดือนใน Total_DB_AuditLog และนำเข้าแบบ Batch (กดซ้ำได้ไม่เกิดข้อมูลซ้ำ)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isMigrating}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition-colors cursor-pointer disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {!auditSpreadsheetId ? (
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">ไม่พบรหัสไฟล์ Google Sheets ของ Audit Log</p>
                <p className="text-[11px] mt-0.5">
                  กรุณาตรวจสอบการเชื่อมต่อฐานข้อมูล Google Sheets ในเมนูตั้งค่าระบบก่อนย้ายข้อมูล
                </p>
              </div>
            </div>
          ) : isScanning ? (
            <div className="flex flex-col items-center justify-center py-12 gap-2.5 text-slate-500">
              <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
              <p className="font-medium">กำลังสแกนแท็บรายเดือนจาก Google Sheets...</p>
            </div>
          ) : scanError ? (
            <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 space-y-2">
              <div className="flex items-center gap-2 font-semibold">
                <AlertTriangle className="w-4 h-4" />
                <span>สแกนแท็บไม่สำเร็จ</span>
              </div>
              <p className="text-[11px]">{scanError}</p>
              <button
                type="button"
                onClick={() => void scanSheetMonths()}
                className="h-8 px-3 rounded-lg bg-white border border-rose-200 hover:bg-rose-100 text-rose-700 font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>ลองสแกนใหม่</span>
              </button>
            </div>
          ) : months.length === 0 ? (
            <div className="p-8 text-center rounded-xl bg-slate-50 border border-slate-200 text-slate-500">
              <p className="font-semibold text-slate-700">ไม่พบแท็บประวัติรายเดือน (AuditLog_YYYY_MM) ใน Google Sheets</p>
              <p className="text-[11px] mt-1">หากยังไม่มีข้อมูลเก่าในชีต สามารถใช้งาน Supabase ได้ทันที</p>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-slate-700">
                  พบทั้งหมด {months.length} แท็บรายเดือน · เลือกแล้ว {selectedCount} เดือน
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleSelectAll}
                    disabled={isMigrating}
                    className="text-[11px] font-semibold text-blue-600 hover:text-blue-800 cursor-pointer disabled:opacity-40"
                  >
                    เลือกทั้งหมด
                  </button>
                  <span className="text-slate-300">|</span>
                  <button
                    type="button"
                    onClick={handleClearAll}
                    disabled={isMigrating}
                    className="text-[11px] font-semibold text-slate-500 hover:text-slate-700 cursor-pointer disabled:opacity-40"
                  >
                    ล้างการเลือก
                  </button>
                  <span className="text-slate-300">|</span>
                  <button
                    type="button"
                    onClick={() => void scanSheetMonths()}
                    disabled={isMigrating}
                    className="text-[11px] font-semibold text-slate-600 hover:text-slate-900 inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                  >
                    <RefreshCw className="w-3 h-3" />
                    สแกนใหม่
                  </button>
                </div>
              </div>

              {(isMigrating || finishedSummary) && (
                <div className="p-3.5 rounded-xl bg-blue-50/70 border border-blue-200 space-y-2">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-blue-900">
                    <span>
                      {isMigrating
                        ? `กำลังย้ายข้อมูลเดือนที่ ${Math.min(completedCount + 1, selectedCount)} / ${selectedCount}...`
                        : 'ดำเนินการย้ายข้อมูลเสร็จสิ้น'}
                    </span>
                    <span className="tabular-nums">
                      {totalMigratedRows.toLocaleString('th-TH')} รายการ ({progressPercent}%)
                    </span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-blue-100 overflow-hidden">
                    <div
                      className="h-full bg-blue-600 transition-all duration-300"
                      style={{ width: `${progressPercent}%` }}
                    />
                  </div>
                </div>
              )}

              {finishedSummary && (
                <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <div className="text-[11px] leading-relaxed">
                    <p className="font-bold">
                      นำเข้าสำเร็จ {finishedSummary.totalRows.toLocaleString('th-TH')} รายการ จาก{' '}
                      {finishedSummary.monthsDone} เดือน
                    </p>
                    <p className="text-emerald-700 mt-0.5">
                      ข้อมูลที่มีรหัสซ้ำใน Supabase ถูกข้ามอัตโนมัติ และไฟล์ Google Sheets เดิมยังคงเก็บไว้เป็นข้อมูลสำรอง
                    </p>
                  </div>
                </div>
              )}

              <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-[280px] overflow-y-auto">
                {months.map((mk) => {
                  const checked = selectedMonths.has(mk);
                  const st = progressMap[mk] || { monthKey: mk, state: 'idle', count: 0 };
                  return (
                    <label
                      key={mk}
                      className={`flex items-center justify-between gap-3 px-3.5 py-2.5 transition-colors ${
                        isMigrating ? 'cursor-default' : 'hover:bg-slate-50 cursor-pointer'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleMonth(mk)}
                          disabled={isMigrating}
                          className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                        />
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-800">{formatMonthKeyThai(mk)}</div>
                          <div className="text-[10px] font-mono text-slate-400">{getAuditLogTabName(mk)}</div>
                        </div>
                      </div>

                      <div className="shrink-0 text-right">
                        {st.state === 'idle' && (
                          <span className="text-[11px] text-slate-400">พร้อมย้าย</span>
                        )}
                        {st.state === 'reading' && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600">
                            <Loader2 className="w-3 h-3 animate-spin" /> กำลังอ่าน Sheets...
                          </span>
                        )}
                        {st.state === 'uploading' && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600">
                            <Loader2 className="w-3 h-3 animate-spin" /> กำลังส่ง {st.count.toLocaleString('th-TH')} รายการ...
                          </span>
                        )}
                        {st.state === 'done' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-semibold">
                            <CheckCircle2 className="w-3 h-3" /> {st.count.toLocaleString('th-TH')} รายการ
                          </span>
                        )}
                        {st.state === 'empty' && (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-100 text-slate-500 text-[11px]">
                            ไม่มีข้อมูล
                          </span>
                        )}
                        {st.state === 'error' && (
                          <span
                            title={st.error}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-50 text-rose-700 border border-rose-200 text-[11px] font-semibold"
                          >
                            <AlertTriangle className="w-3 h-3" /> ล้มเหลว
                          </span>
                        )}
                      </div>
                    </label>
                  );
                })}
              </div>
            </>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={isMigrating}
            className="h-9 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer disabled:opacity-40"
          >
            {finishedSummary ? 'เสร็จสิ้น' : 'ปิดหน้าต่าง'}
          </button>
          <button
            type="button"
            onClick={() => void handleStartMigration()}
            disabled={isMigrating || isScanning || selectedCount === 0 || !auditSpreadsheetId}
            className="h-9 px-4 rounded-xl bg-[#1D4ED8] hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-xs cursor-pointer disabled:opacity-40"
          >
            {isMigrating ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <ArrowRightLeft className="w-3.5 h-3.5" />
            )}
            <span>
              {isMigrating
                ? 'กำลังย้ายข้อมูล...'
                : `เริ่มย้ายข้อมูลเข้า Supabase (${selectedCount} เดือน)`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};

/* ============================================================================
 * 3. 6-Month Retention Manager Modal (Mandatory Export Excel Before Purge)
 * ========================================================================== */

interface AuditLogRetentionModalProps {
  isOpen: boolean;
  onClose: () => void;
  summary: SixMonthRetentionSummary | null;
  isLoadingSummary?: boolean;
  onRefreshSummary: () => Promise<void> | void;
  roleList: RoleDefinition[];
  onPurgeComplete: () => Promise<void> | void;
  onShowToast?: (type: 'success' | 'error' | 'info', title: string, message: string) => void;
}

export const AuditLogRetentionModal: React.FC<AuditLogRetentionModalProps> = ({
  isOpen,
  onClose,
  summary,
  isLoadingSummary = false,
  onRefreshSummary,
  roleList,
  onPurgeComplete,
  onShowToast,
}) => {
  const [isExportingOld, setIsExportingOld] = useState(false);
  const [hasExportedBackup, setHasExportedBackup] = useState(false);
  const [exportedCount, setExportedCount] = useState(0);
  const [backupFileName, setBackupFileName] = useState('');
  const [isPurging, setIsPurging] = useState(false);
  const [confirmPurgeChecked, setConfirmPurgeChecked] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setHasExportedBackup(false);
      setExportedCount(0);
      setBackupFileName('');
      setConfirmPurgeChecked(false);
      void onRefreshSummary();
    }
  }, [isOpen, onRefreshSummary]);

  if (!isOpen) return null;

  const oldCount = summary?.oldCount || 0;
  const cutoffThai = summary ? formatThaiDateFromIsoDate(summary.cutoffDateIso) : '-';
  const oldestFormatted = summary?.oldestTimestamp
    ? formatBangkokTimestamp(summary.oldestTimestamp)
    : null;

  const handleExportOldLogs = async () => {
    if (!summary || oldCount === 0 || isExportingOld) return;
    setIsExportingOld(true);
    try {
      const entries = await fetchAuditLogsOlderThanCutoffFromSupabase(summary.cutoffIso);
      if (entries.length === 0) {
        onShowToast?.('info', 'ไม่พบข้อมูลเก่ากว่า 6 เดือน', 'อาจถูกล้างไปแล้วก่อนหน้านี้');
        await onRefreshSummary();
        return;
      }

      const XLSX = await import('xlsx');
      const rows = buildAuditLogExcelRows(entries, roleList);
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.json_to_sheet(rows);
      ws['!cols'] = AUDIT_EXCEL_COL_WIDTHS;
      XLSX.utils.book_append_sheet(wb, ws, 'AuditLog_Archive_6M');
      const filename = `AuditLog_Backup_Before_${summary.cutoffDateIso}.xlsx`;
      XLSX.writeFile(wb, filename);

      setHasExportedBackup(true);
      setExportedCount(entries.length);
      setBackupFileName(filename);

      logAuditEvent({
        module: 'system',
        action: 'EXPORT',
        entityType: 'audit_log_retention',
        entityId: summary.cutoffDateIso,
        entityLabel: filename,
        summary: `ส่งออกไฟล์ Excel สำรอง Audit Log เก่ากว่า 6 เดือน (ก่อน ${cutoffThai}) จำนวน ${entries.length.toLocaleString('th-TH')} รายการ`,
        source: 'AuditLogRetentionModal',
      });

      onShowToast?.(
        'success',
        'ดาวน์โหลดไฟล์สำรอง Excel แล้ว',
        `บันทึกไฟล์ ${filename} (${entries.length.toLocaleString('th-TH')} รายการ) — ตอนนี้ปลดล็อกขั้นตอนลบข้อมูลแล้ว`
      );
    } catch (err: any) {
      onShowToast?.(
        'error',
        'ส่งออกไฟล์สำรองไม่สำเร็จ',
        err?.message || 'กรุณาลองใหม่อีกครั้ง'
      );
    } finally {
      setIsExportingOld(false);
    }
  };

  const handlePurgeOldLogs = async () => {
    if (!summary || !hasExportedBackup || !confirmPurgeChecked || oldCount === 0 || isPurging) return;
    setIsPurging(true);
    try {
      const res = await purgeAuditLogsOlderThanCutoffFromSupabase(summary.cutoffIso);

      logAuditEvent({
        module: 'system',
        action: 'DELETE',
        entityType: 'audit_log_retention',
        entityId: summary.cutoffDateIso,
        entityLabel: `ล้างข้อมูลก่อน ${cutoffThai}`,
        summary: `ล้างข้อมูล Audit Log เก่ากว่า 6 เดือนออกจาก Supabase จำนวน ${res.deletedCount.toLocaleString('th-TH')} รายการ (สำรองไฟล์ ${backupFileName} แล้ว)`,
        source: 'AuditLogRetentionModal',
      });

      onShowToast?.(
        'success',
        'ล้างข้อมูลเก่ากว่า 6 เดือนสำเร็จ',
        `ลบข้อมูลออกจาก Supabase จำนวน ${res.deletedCount.toLocaleString('th-TH')} รายการเรียบร้อยแล้ว`
      );

      setHasExportedBackup(false);
      setConfirmPurgeChecked(false);
      await onPurgeComplete();
      onClose();
    } catch (err: any) {
      onShowToast?.(
        'error',
        'ล้างข้อมูลเก่าไม่สำเร็จ',
        err?.message || 'กรุณาลองใหม่อีกครั้ง'
      );
    } finally {
      setIsPurging(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={() => {
        if (!isExportingOld && !isPurging) onClose();
      }}
    >
      <div
        className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-xl max-h-[90vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/90">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0">
              <Clock className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-slate-900">
                จัดการพื้นที่เก็บ Audit Log (นโยบายเก็บย้อนหลัง 6 เดือน)
              </h2>
              <p className="text-xs text-slate-500">
                บังคับส่งออกไฟล์ Excel สำรองข้อมูลเก่าก่อนปลดล็อกปุ่มลบเพื่อความปลอดภัย
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isExportingOld || isPurging}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition-colors cursor-pointer disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {isLoadingSummary ? (
            <div className="flex flex-col items-center justify-center py-10 gap-2 text-slate-500">
              <Loader2 className="w-5 h-5 animate-spin text-amber-600" />
              <p>กำลังตรวจสอบข้อมูลเก่ากว่า 6 เดือนบน Supabase...</p>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                  <p className="text-[11px] font-medium text-slate-500">วันที่ตัดรอบ 6 เดือน</p>
                  <p className="text-sm font-bold text-slate-900 mt-1">ก่อน {cutoffThai}</p>
                  {oldestFormatted && (
                    <p className="text-[10px] text-slate-400 mt-0.5">
                      ข้อมูลเก่าสุด: {oldestFormatted.dateStr}
                    </p>
                  )}
                </div>
                <div
                  className={`p-3.5 rounded-xl border ${
                    oldCount > 0
                      ? 'bg-amber-50/70 border-amber-200'
                      : 'bg-emerald-50/70 border-emerald-200'
                  }`}
                >
                  <p className="text-[11px] font-medium text-slate-600">จำนวนรายการที่เก่ากว่า 6 เดือน</p>
                  <p
                    className={`text-xl font-bold tabular-nums mt-0.5 ${
                      oldCount > 0 ? 'text-amber-700' : 'text-emerald-700'
                    }`}
                  >
                    {oldCount.toLocaleString('th-TH')} รายการ
                  </p>
                  <p className="text-[10px] text-slate-500 mt-0.5">
                    {oldCount > 0 ? 'พร้อมสำรองและล้างพื้นที่' : 'พื้นที่ฐานข้อมูลสะอาดดี'}
                  </p>
                </div>
              </div>

              {oldCount === 0 ? (
                <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">ไม่มีข้อมูลที่เก่ากว่า 6 เดือนในขณะนี้</p>
                    <p className="text-[11px] text-emerald-700 mt-0.5">
                      ข้อมูลประวัติทั้งหมดบน Supabase อยู่ในช่วง 6 เดือนล่าสุดตามนโยบายแล้ว
                    </p>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  {/* Step 1: Mandatory Excel Backup */}
                  <div
                    className={`p-4 rounded-xl border transition-colors ${
                      hasExportedBackup
                        ? 'bg-emerald-50/60 border-emerald-200'
                        : 'bg-blue-50/50 border-blue-200'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-2.5">
                        <span
                          className={`inline-flex items-center justify-center w-6 h-6 rounded-lg text-xs font-bold shrink-0 ${
                            hasExportedBackup
                              ? 'bg-emerald-600 text-white'
                              : 'bg-blue-600 text-white'
                          }`}
                        >
                          {hasExportedBackup ? <Check className="w-3.5 h-3.5" /> : '1'}
                        </span>
                        <div>
                          <p className="font-bold text-slate-900">
                            ขั้นตอนที่ 1: ส่งออกไฟล์ Excel สำรองข้อมูลเก่า (&gt; 6 เดือน)
                          </p>
                          <p className="text-[11px] text-slate-600 mt-0.5">
                            {hasExportedBackup
                              ? `ดาวน์โหลดไฟล์สำรองแล้ว: ${backupFileName} (${exportedCount.toLocaleString('th-TH')} รายการ)`
                              : 'ดาวน์โหลดข้อมูลทั้งหมดที่เก่ากว่า 6 เดือนเก็บไว้เป็นไฟล์ Excel ก่อนทำการลบ'}
                          </p>
                        </div>
                      </div>
                    </div>
                    <div className="mt-3 pl-8">
                      <button
                        type="button"
                        onClick={() => void handleExportOldLogs()}
                        disabled={isExportingOld || isPurging}
                        className="h-9 px-3.5 rounded-xl bg-[#1D4ED8] hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-xs cursor-pointer disabled:opacity-50"
                      >
                        {isExportingOld ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <FileSpreadsheet className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {hasExportedBackup
                            ? 'ส่งออกไฟล์สำรอง Excel อีกครั้ง'
                            : `ส่งออก Excel สำรอง (${oldCount.toLocaleString('th-TH')} รายการ)`}
                        </span>
                      </button>
                    </div>
                  </div>

                  {/* Step 2: Purge Unlocked After Step 1 */}
                  <div
                    className={`p-4 rounded-xl border transition-opacity ${
                      hasExportedBackup
                        ? 'bg-rose-50/60 border-rose-200'
                        : 'bg-slate-50 border-slate-200 opacity-65'
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      <span
                        className={`inline-flex items-center justify-center w-6 h-6 rounded-lg text-xs font-bold shrink-0 ${
                          hasExportedBackup
                            ? 'bg-rose-600 text-white'
                            : 'bg-slate-300 text-slate-600'
                        }`}
                      >
                        2
                      </span>
                      <div className="flex-1">
                        <p className="font-bold text-slate-900">
                          ขั้นตอนที่ 2: ลบข้อมูลเก่ากว่า 6 เดือนออกจาก Supabase
                        </p>
                        <p className="text-[11px] text-slate-600 mt-0.5">
                          {hasExportedBackup
                            ? `จะลบเฉพาะข้อมูลก่อนวันที่ ${cutoffThai} เพื่อคืนพื้นที่ฐานข้อมูล (ข้อมูลในรอบ 6 เดือนล่าสุดจะไม่ถูกกระทบ)`
                            : 'ปุ่มลบจะถูกปลดล็อกอัตโนมัติหลังจากส่งออกไฟล์ Excel สำรองในขั้นตอนที่ 1 สำเร็จ'}
                        </p>

                        {hasExportedBackup && (
                          <div className="mt-3 space-y-3">
                            <label className="flex items-start gap-2 cursor-pointer text-[11px] text-rose-900 font-medium">
                              <input
                                type="checkbox"
                                checked={confirmPurgeChecked}
                                onChange={(e) => setConfirmPurgeChecked(e.target.checked)}
                                disabled={isPurging}
                                className="mt-0.5 w-4 h-4 rounded border-rose-300 text-rose-600 focus:ring-rose-500"
                              />
                              <span>
                                ฉันตรวจสอบว่าได้รับไฟล์สำรอง Excel เรียบร้อยแล้ว และยืนยันการลบข้อมูลเก่ากว่า 6 เดือนออกจาก Supabase
                              </span>
                            </label>

                            <button
                              type="button"
                              onClick={() => void handlePurgeOldLogs()}
                              disabled={!confirmPurgeChecked || isPurging}
                              className="h-9 px-3.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-xs cursor-pointer disabled:opacity-40"
                            >
                              {isPurging ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Trash2 className="w-3.5 h-3.5" />
                              )}
                              <span>
                                {isPurging
                                  ? 'กำลังล้างข้อมูลเก่า...'
                                  : `ยืนยันลบข้อมูลเก่า (${oldCount.toLocaleString('th-TH')} รายการ)`}
                              </span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => void onRefreshSummary()}
            disabled={isLoadingSummary || isExportingOld || isPurging}
            className="h-9 px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoadingSummary ? 'animate-spin' : ''}`} />
            <span>ตรวจสอบยอดใหม่</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            disabled={isExportingOld || isPurging}
            className="h-9 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer disabled:opacity-40"
          >
            ปิดหน้าต่าง
          </button>
        </div>
      </div>
    </div>
  );
};
