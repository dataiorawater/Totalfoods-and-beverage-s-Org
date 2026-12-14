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
  ShieldCheck,
  Lock,
  Code,
  Sparkles,
  Server,
} from 'lucide-react';
import { CORE_DB_SCHEMA_SQL } from '../services/supabaseClient';
import {
  CORE_TABLE_SPECS,
  CoreTableKey,
  SupabaseCoreReadyState,
  checkSupabaseCoreReady,
  resetSupabaseCoreReadyCache,
  upsertDailyStockCountsBatchToSupabase,
  upsertProductsBatchToSupabase,
  upsertRolesBatchToSupabase,
  upsertRoutesBatchToSupabase,
  upsertSystemConfigEntriesToSupabase,
  upsertUsersBatchToSupabase,
  upsertWarehouseSalesBatchToSupabase,
  upsertWaterPaperPurchasesBatchToSupabase,
} from '../services/coreSupabaseService';
import {
  fetchDailyStockCountsFromSheet,
  fetchProductsFromSheet,
  fetchRawSystemConfigEntriesFromSheet,
  fetchRolesFromSheets,
  fetchRoutesFromSheet,
  fetchUsersFromSheets,
  fetchWarehouseSalesFromSheet,
  fetchWaterPaperPurchasesFromSheet,
} from '../services/googleSheets';
import { logAuditEvent } from '../services/auditLogger';

async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

/* ============================================================================
 * 1. One-Time SQL Setup Modal for Supabase Core Master (8 Tables + bcrypt RPCs)
 * ========================================================================== */

interface CoreDbSqlSetupModalProps {
  isOpen: boolean;
  onClose: () => void;
  onRecheck: () => Promise<void> | void;
  isChecking?: boolean;
  missingTables?: CoreTableKey[];
}

export const CoreDbSqlSetupModal: React.FC<CoreDbSqlSetupModalProps> = ({
  isOpen,
  onClose,
  onRecheck,
  isChecking = false,
  missingTables = [],
}) => {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!isOpen) setCopied(false);
  }, [isOpen]);

  if (!isOpen) return null;

  const handleCopy = async () => {
    const ok = await copyTextSafe(CORE_DB_SCHEMA_SQL);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-gradient-to-r from-emerald-50 to-teal-50/60">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-xs">
              <Database className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-bold text-slate-900 truncate">
                ติดตั้งตารางฐานข้อมูล Total_DB_Main บน Supabase
              </h3>
              <p className="text-xs text-slate-600">
                สร้างทั้ง 8 ตาราง + ระบบเข้ารหัสรหัสผ่าน bcrypt อัตโนมัติ (รันเพียงครั้งเดียว)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-white/80 hover:text-slate-700 transition-colors cursor-pointer"
            aria-label="ปิดหน้าต่าง"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto flex-1">
          {/* 3-Step Guide */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
              <div className="text-[11px] font-bold text-emerald-700 mb-1">ขั้นตอนที่ 1</div>
              <p className="text-xs text-slate-700 leading-relaxed">
                กดปุ่ม <strong>คัดลอกสคริปต์ SQL</strong> ด้านล่าง
              </p>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
              <div className="text-[11px] font-bold text-emerald-700 mb-1">ขั้นตอนที่ 2</div>
              <p className="text-xs text-slate-700 leading-relaxed">
                ไปที่ <strong>Supabase Dashboard → SQL Editor</strong> วางสคริปต์แล้วกด <strong>Run</strong>
              </p>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
              <div className="text-[11px] font-bold text-emerald-700 mb-1">ขั้นตอนที่ 3</div>
              <p className="text-xs text-slate-700 leading-relaxed">
                กลับมาที่หน้านี้แล้วกด <strong>ตรวจสอบการเชื่อมต่ออีกครั้ง</strong> เพื่อเริ่มย้ายข้อมูล
              </p>
            </div>
          </div>

          {/* Security Highlight */}
          <div className="p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-200/80 flex items-start gap-2.5">
            <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            <div className="text-xs text-emerald-900 leading-relaxed">
              <strong>ยกระดับความปลอดภัยรหัสผ่านอัตโนมัติ:</strong> สคริปต์นี้จะเปิดใช้งานระบบเข้ารหัส{' '}
              <span className="font-semibold">bcrypt</span> บนฝั่งเซิร์ฟเวอร์และจำกัดสิทธิ์ไม่ให้ส่งค่าแฮชรหัสผ่านกลับมายังเบราว์เซอร์
              พนักงานยังคงล็อกอินด้วยรหัสผ่านเดิมได้ทันทีโดยไม่ต้องตั้งรหัสใหม่
            </div>
          </div>

          {missingTables.length > 0 && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
              <span className="font-bold">ตารางที่ยังไม่พบ ({missingTables.length}/8): </span>
              <span className="font-mono text-[11px]">{missingTables.join(', ')}</span>
            </div>
          )}

          {/* SQL Code Box */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                <Code className="w-3.5 h-3.5 text-slate-500" />
                SQL Script (8 ตาราง + ฟังก์ชันยืนยันตัวตน bcrypt)
              </span>
              <button
                type="button"
                onClick={handleCopy}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  copied
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'bg-slate-900 text-white hover:bg-slate-800'
                }`}
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    <span>คัดลอกสคริปต์แล้ว!</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>คัดลอกสคริปต์ SQL</span>
                  </>
                )}
              </button>
            </div>
            <pre className="p-4 rounded-xl bg-slate-950 text-emerald-100 text-[11px] leading-relaxed font-mono overflow-x-auto max-h-72 border border-slate-800 select-all">
              {CORE_DB_SCHEMA_SQL}
            </pre>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-200/70 transition-colors cursor-pointer"
          >
            ปิดหน้าต่าง
          </button>
          <button
            type="button"
            onClick={onRecheck}
            disabled={isChecking}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 text-white hover:bg-emerald-700 transition-colors disabled:opacity-60 cursor-pointer shadow-xs"
          >
            {isChecking ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>กำลังตรวจสอบ...</span>
              </>
            ) : (
              <>
                <RefreshCw className="w-3.5 h-3.5" />
                <span>ตรวจสอบการเชื่อมต่ออีกครั้ง</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};

/* ============================================================================
 * 2. One-Click Total_DB_Main (8 Tabs) Migration Wizard Modal
 * ========================================================================== */

type TableMigrationStage = 'idle' | 'reading' | 'uploading' | 'done' | 'empty' | 'error';

interface TableMigrationStatus {
  stage: TableMigrationStage;
  count: number;
  message?: string;
}

export interface CoreDbMigrationSummary {
  succeededTables: number;
  failedTables: number;
  totalRows: number;
  migratedUsers: number;
}

interface CoreDbSheetsMigrationModalProps {
  isOpen: boolean;
  coreSpreadsheetId: string;
  gasUrl?: string;
  onClose: () => void;
  onMigrationComplete: (summary: CoreDbMigrationSummary) => Promise<void> | void;
}

export const CoreDbSheetsMigrationModal: React.FC<CoreDbSheetsMigrationModalProps> = ({
  isOpen,
  coreSpreadsheetId,
  gasUrl,
  onClose,
  onMigrationComplete,
}) => {
  const [selectedTables, setSelectedTables] = useState<CoreTableKey[]>(() =>
    CORE_TABLE_SPECS.map((t) => t.key)
  );
  const [statuses, setStatuses] = useState<Partial<Record<CoreTableKey, TableMigrationStatus>>>({});
  const [isMigrating, setIsMigrating] = useState(false);
  const [completedSteps, setCompletedSteps] = useState(0);
  const [totalSteps, setTotalSteps] = useState(0);
  const [summary, setSummary] = useState<CoreDbMigrationSummary | null>(null);

  useEffect(() => {
    if (isOpen) {
      setSelectedTables(CORE_TABLE_SPECS.map((t) => t.key));
      setStatuses({});
      setCompletedSteps(0);
      setTotalSteps(0);
      setSummary(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const cleanSpreadsheetId = String(coreSpreadsheetId || '').trim();
  const masterSpecs = CORE_TABLE_SPECS.filter((t) => t.group === 'master');
  const storeSpecs = CORE_TABLE_SPECS.filter((t) => t.group === 'store');

  const toggleTable = (key: CoreTableKey) => {
    if (isMigrating) return;
    setSelectedTables((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const selectAll = () => {
    if (isMigrating) return;
    setSelectedTables(CORE_TABLE_SPECS.map((t) => t.key));
  };

  const clearAll = () => {
    if (isMigrating) return;
    setSelectedTables([]);
  };

  const updateStatus = (key: CoreTableKey, status: TableMigrationStatus) => {
    setStatuses((prev) => ({ ...prev, [key]: status }));
  };

  const migrateSingleTable = async (key: CoreTableKey): Promise<number> => {
    updateStatus(key, { stage: 'reading', count: 0 });

    switch (key) {
      case 'staff_roles': {
        const rows = await fetchRolesFromSheets(cleanSpreadsheetId, { forceSheets: true });
        if (!rows || rows.length === 0) {
          updateStatus(key, { stage: 'empty', count: 0 });
          return 0;
        }
        updateStatus(key, { stage: 'uploading', count: rows.length });
        const inserted = await upsertRolesBatchToSupabase(rows);
        updateStatus(key, { stage: 'done', count: inserted });
        return inserted;
      }

      case 'staff_users': {
        const rows = await fetchUsersFromSheets(cleanSpreadsheetId, { forceSheets: true });
        if (!rows || rows.length === 0) {
          updateStatus(key, { stage: 'empty', count: 0 });
          return 0;
        }
        updateStatus(key, {
          stage: 'uploading',
          count: rows.length,
          message: 'กำลังเข้ารหัส bcrypt...',
        });
        const inserted = await upsertUsersBatchToSupabase(rows);
        updateStatus(key, {
          stage: 'done',
          count: inserted,
          message: 'เข้ารหัส bcrypt แล้ว',
        });
        return inserted;
      }

      case 'products': {
        const rows = await fetchProductsFromSheet(cleanSpreadsheetId, { forceSheets: true });
        if (!rows || rows.length === 0) {
          updateStatus(key, { stage: 'empty', count: 0 });
          return 0;
        }
        updateStatus(key, { stage: 'uploading', count: rows.length });
        const inserted = await upsertProductsBatchToSupabase(rows);
        updateStatus(key, { stage: 'done', count: inserted });
        return inserted;
      }

      case 'sales_routes': {
        const rows = await fetchRoutesFromSheet(cleanSpreadsheetId, { forceSheets: true });
        if (!rows || rows.length === 0) {
          updateStatus(key, { stage: 'empty', count: 0 });
          return 0;
        }
        updateStatus(key, { stage: 'uploading', count: rows.length });
        const inserted = await upsertRoutesBatchToSupabase(rows);
        updateStatus(key, { stage: 'done', count: inserted });
        return inserted;
      }

      case 'system_config': {
        const entries = await fetchRawSystemConfigEntriesFromSheet(cleanSpreadsheetId, gasUrl);
        if (!entries || entries.length === 0) {
          updateStatus(key, { stage: 'empty', count: 0 });
          return 0;
        }
        updateStatus(key, { stage: 'uploading', count: entries.length });
        const inserted = await upsertSystemConfigEntriesToSupabase(entries);
        updateStatus(key, { stage: 'done', count: inserted });
        return inserted;
      }

      case 'daily_stock_counts': {
        const rows = await fetchDailyStockCountsFromSheet(cleanSpreadsheetId, {
          forceSheets: true,
        });
        if (!rows || rows.length === 0) {
          updateStatus(key, { stage: 'empty', count: 0 });
          return 0;
        }
        updateStatus(key, { stage: 'uploading', count: rows.length });
        const res = await upsertDailyStockCountsBatchToSupabase(rows);
        const inserted = (res.updatedCount || 0) + (res.appendedCount || 0);
        updateStatus(key, { stage: 'done', count: inserted });
        return inserted;
      }

      case 'warehouse_sales': {
        const rows = await fetchWarehouseSalesFromSheet(cleanSpreadsheetId, {
          forceSheets: true,
        });
        if (!rows || rows.length === 0) {
          updateStatus(key, { stage: 'empty', count: 0 });
          return 0;
        }
        updateStatus(key, { stage: 'uploading', count: rows.length });
        const inserted = await upsertWarehouseSalesBatchToSupabase(rows);
        updateStatus(key, { stage: 'done', count: inserted });
        return inserted;
      }

      case 'water_paper_purchases': {
        const rows = await fetchWaterPaperPurchasesFromSheet(cleanSpreadsheetId, {
          forceSheets: true,
        });
        if (!rows || rows.length === 0) {
          updateStatus(key, { stage: 'empty', count: 0 });
          return 0;
        }
        updateStatus(key, { stage: 'uploading', count: rows.length });
        const inserted = await upsertWaterPaperPurchasesBatchToSupabase(rows);
        updateStatus(key, { stage: 'done', count: inserted });
        return inserted;
      }
    }
  };

  const handleStartMigration = async () => {
    if (!cleanSpreadsheetId || selectedTables.length === 0 || isMigrating) return;

    // Preserve safe dependency order from CORE_TABLE_SPECS
    const orderedKeys = CORE_TABLE_SPECS.map((s) => s.key).filter((k) =>
      selectedTables.includes(k)
    );

    setIsMigrating(true);
    setSummary(null);
    setTotalSteps(orderedKeys.length);
    setCompletedSteps(0);
    setStatuses({});

    let succeededTables = 0;
    let failedTables = 0;
    let totalRows = 0;
    let migratedUsers = 0;

    for (let i = 0; i < orderedKeys.length; i++) {
      const key = orderedKeys[i];
      try {
        const count = await migrateSingleTable(key);
        succeededTables++;
        totalRows += count;
        if (key === 'staff_users') migratedUsers = count;
      } catch (err: any) {
        failedTables++;
        updateStatus(key, {
          stage: 'error',
          count: 0,
          message: err?.message || 'เกิดข้อผิดพลาดในการย้ายข้อมูล',
        });
      }
      setCompletedSteps(i + 1);
    }

    resetSupabaseCoreReadyCache();

    const finalSummary: CoreDbMigrationSummary = {
      succeededTables,
      failedTables,
      totalRows,
      migratedUsers,
    };
    setSummary(finalSummary);
    setIsMigrating(false);

    try {
      logAuditEvent({
        module: 'system',
        action: 'TRANSFER',
        entityType: 'CoreDatabase',
        entityId: 'Total_DB_Main',
        entityLabel: 'Total_DB_Main → Supabase',
        summary: `ย้ายข้อมูล Total_DB_Main เข้า Supabase สำเร็จ ${succeededTables}/${orderedKeys.length} ตาราง (${totalRows.toLocaleString('th-TH')} รายการ)`,
        status: failedTables > 0 ? 'failed' : 'success',
      });
    } catch {
      // Non-blocking audit log
    }

    await onMigrationComplete(finalSummary);
  };

  const renderStatusBadge = (key: CoreTableKey) => {
    const st = statuses[key];
    if (!st || st.stage === 'idle') {
      return (
        <span className="text-[11px] font-medium text-slate-400">พร้อมย้าย</span>
      );
    }
    if (st.stage === 'reading') {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600">
          <Loader2 className="w-3 h-3 animate-spin" />
          กำลังอ่าน Sheets...
        </span>
      );
    }
    if (st.stage === 'uploading') {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-600">
          <Loader2 className="w-3 h-3 animate-spin" />
          {st.message || `กำลังส่ง ${st.count.toLocaleString('th-TH')} รายการ...`}
        </span>
      );
    }
    if (st.stage === 'done') {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md">
          <CheckCircle2 className="w-3 h-3" />
          สำเร็จ {st.count.toLocaleString('th-TH')} รายการ
          {st.message ? ` (${st.message})` : ''}
        </span>
      );
    }
    if (st.stage === 'empty') {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-md">
          ไม่มีข้อมูลใน Sheets
        </span>
      );
    }
    return (
      <span
        className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-md max-w-[220px] truncate"
        title={st.message}
      >
        <AlertTriangle className="w-3 h-3 shrink-0" />
        <span className="truncate">{st.message || 'ล้มเหลว'}</span>
      </span>
    );
  };

  const progressPercent = totalSteps > 0 ? Math.round((completedSteps / totalSteps) * 100) : 0;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-gradient-to-r from-blue-50 to-emerald-50/60">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0 shadow-xs">
              <ArrowRightLeft className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-bold text-slate-900 truncate">
                ย้ายข้อมูล Total_DB_Main จาก Google Sheets เข้า Supabase
              </h3>
              <p className="text-xs text-slate-600">
                นำเข้าครบทั้ง 8 แท็บแบบไม่ซ้ำซ้อน (Upsert) และเก็บ Google Sheets เดิมไว้เป็นสำรอง
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isMigrating}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-white/80 hover:text-slate-700 transition-colors disabled:opacity-40 cursor-pointer"
            aria-label="ปิดหน้าต่าง"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto flex-1">
          {!cleanSpreadsheetId && (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-2.5 text-xs text-amber-900">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>
                กรุณาระบุ <strong>Google Spreadsheet ID (ไฟล์หลักกลาง)</strong> ในหน้าตั้งค่าก่อนเริ่มย้ายข้อมูล
              </span>
            </div>
          )}

          {/* Security Note */}
          <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200/80 flex items-start gap-2.5 text-xs text-emerald-900 leading-relaxed">
            <Lock className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            <div>
              รหัสผ่านเดิมของพนักงานทุกคนในแท็บ <strong>Users</strong> จะถูกเข้ารหัส{' '}
              <strong>bcrypt</strong> อัตโนมัติบนเซิร์ฟเวอร์ Supabase และยังคงเข้าสู่ระบบด้วยรหัสผ่านเดิมได้ทันที
              สามารถกดย้ายซ้ำได้อย่างปลอดภัย (ไม่สร้างข้อมูลซ้ำ)
            </div>
          </div>

          {/* Selection Controls */}
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-700">
              เลือกแท็บที่ต้องการย้าย ({selectedTables.length}/{CORE_TABLE_SPECS.length} ตาราง)
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={selectAll}
                disabled={isMigrating}
                className="text-xs font-semibold text-blue-600 hover:text-blue-800 disabled:opacity-40 cursor-pointer"
              >
                เลือกทั้งหมด (8)
              </button>
              <span className="text-slate-300">|</span>
              <button
                type="button"
                onClick={clearAll}
                disabled={isMigrating}
                className="text-xs font-semibold text-slate-500 hover:text-slate-700 disabled:opacity-40 cursor-pointer"
              >
                ล้างการเลือก
              </button>
            </div>
          </div>

          {/* Group 1: Master Data (5) */}
          <div className="space-y-2">
            <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wide">
              กลุ่มที่ 1 · ข้อมูลหลักระบบ (Master Data — 5 ตาราง)
            </div>
            <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 overflow-hidden bg-white">
              {masterSpecs.map((spec) => {
                const checked = selectedTables.includes(spec.key);
                return (
                  <label
                    key={spec.key}
                    className={`flex items-center justify-between gap-3 px-3.5 py-2.5 transition-colors ${
                      isMigrating ? 'cursor-default' : 'cursor-pointer hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={isMigrating}
                        onChange={() => toggleTable(spec.key)}
                        className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-800 truncate">
                          {spec.labelTh}
                        </div>
                        <div className="text-[11px] text-slate-400 font-mono truncate">
                          Sheets: {spec.sheetsTabLabel} → {spec.key}
                        </div>
                      </div>
                    </div>
                    <div className="shrink-0">{renderStatusBadge(spec.key)}</div>
                  </label>
                );
              })}
            </div>
          </div>

          {/* Group 2: Store Operations (3) */}
          <div className="space-y-2">
            <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wide">
              กลุ่มที่ 2 · เมนูสโตร์ (Store Operations — 3 ตาราง)
            </div>
            <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 overflow-hidden bg-white">
              {storeSpecs.map((spec) => {
                const checked = selectedTables.includes(spec.key);
                return (
                  <label
                    key={spec.key}
                    className={`flex items-center justify-between gap-3 px-3.5 py-2.5 transition-colors ${
                      isMigrating ? 'cursor-default' : 'cursor-pointer hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={isMigrating}
                        onChange={() => toggleTable(spec.key)}
                        className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-800 truncate">
                          {spec.labelTh}
                        </div>
                        <div className="text-[11px] text-slate-400 font-mono truncate">
                          Sheets: {spec.sheetsTabLabel} → {spec.key}
                        </div>
                      </div>
                    </div>
                    <div className="shrink-0">{renderStatusBadge(spec.key)}</div>
                  </label>
                );
              })}
            </div>
          </div>

          {/* Progress Bar */}
          {(isMigrating || totalSteps > 0) && (
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-700">
                <span>
                  {isMigrating
                    ? `กำลังย้ายข้อมูล... (${completedSteps}/${totalSteps} ตาราง)`
                    : `ดำเนินการครบ ${completedSteps}/${totalSteps} ตาราง`}
                </span>
                <span>{progressPercent}%</span>
              </div>
              <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-blue-600 to-emerald-500 transition-all duration-300"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
            </div>
          )}

          {/* Final Summary Banner */}
          {summary && (
            <div
              className={`p-3.5 rounded-xl border text-xs flex items-start gap-2.5 ${
                summary.failedTables === 0
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-amber-50 border-amber-200 text-amber-900'
              }`}
            >
              {summary.failedTables === 0 ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              )}
              <div className="leading-relaxed">
                <strong>
                  {summary.failedTables === 0
                    ? 'ย้ายข้อมูลเข้า Supabase สำเร็จครบถ้วน!'
                    : `ย้ายข้อมูลเสร็จสิ้น (สำเร็จ ${summary.succeededTables} ตาราง · ล้มเหลว ${summary.failedTables} ตาราง)`}
                </strong>{' '}
                นำเข้าทั้งหมด <strong>{summary.totalRows.toLocaleString('th-TH')}</strong> รายการ
                {summary.migratedUsers > 0 && (
                  <>
                    {' '}
                    · เข้ารหัส bcrypt ให้บัญชีพนักงานแล้ว{' '}
                    <strong>{summary.migratedUsers}</strong> บัญชี ระบบสลับมาใช้ Supabase เป็นฐานข้อมูลหลักอัตโนมัติ
                  </>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={isMigrating}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-200/70 transition-colors disabled:opacity-40 cursor-pointer"
          >
            {summary ? 'เสร็จสิ้น / ปิดหน้าต่าง' : 'ยกเลิก'}
          </button>
          <button
            type="button"
            onClick={handleStartMigration}
            disabled={isMigrating || !cleanSpreadsheetId || selectedTables.length === 0}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold bg-blue-600 text-white hover:bg-blue-700 transition-colors disabled:opacity-50 cursor-pointer shadow-xs"
          >
            {isMigrating ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>กำลังย้ายข้อมูลเข้า Supabase...</span>
              </>
            ) : (
              <>
                <ArrowRightLeft className="w-3.5 h-3.5" />
                <span>
                  {summary ? 'ย้าย/ซิงค์ข้อมูลอีกครั้ง' : `เริ่มย้ายข้อมูล (${selectedTables.length} ตาราง)`}
                </span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};

/* ============================================================================
 * 3. Embeddable Supabase Core DB Status & Migration Hub Card (for SettingsModal)
 * ========================================================================== */

interface CoreDbSupabaseSectionProps {
  coreSpreadsheetId: string;
  gasUrl?: string;
  onAfterMigration: () => Promise<void> | void;
  onShowToast?: (type: 'success' | 'error' | 'info', title: string, message: string) => void;
}

export const CoreDbSupabaseSection: React.FC<CoreDbSupabaseSectionProps> = ({
  coreSpreadsheetId,
  gasUrl,
  onAfterMigration,
  onShowToast,
}) => {
  const [status, setStatus] = useState<SupabaseCoreReadyState | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const [showSqlModal, setShowSqlModal] = useState(false);
  const [showMigrationModal, setShowMigrationModal] = useState(false);

  const runCheck = useCallback(async (showFeedback = false) => {
    setIsChecking(true);
    try {
      const res = await checkSupabaseCoreReady(true);
      setStatus(res);
      if (showFeedback && onShowToast) {
        if (res.activePrimary) {
          onShowToast(
            'success',
            'เชื่อมต่อ Supabase Core DB สำเร็จ',
            `พร้อมใช้งานครบทั้ง 8 ตาราง (${res.tableCounts.staff_users} บัญชีพนักงาน)`
          );
        } else if (res.schemaReady) {
          onShowToast(
            'info',
            'ติดตั้งตารางครบทั้ง 8 ตารางแล้ว',
            'กรุณากดปุ่มย้ายข้อมูล Total_DB_Main จาก Google Sheets เพื่อเริ่มใช้งาน Supabase เป็นหลัก'
          );
        } else if (res.configured) {
          onShowToast(
            'info',
            'ยังไม่พบตารางบน Supabase',
            `ยังขาด ${res.missingTables.length}/8 ตาราง กรุณารันสคริปต์ SQL บน Supabase SQL Editor`
          );
        }
      }
    } catch (err: any) {
      if (showFeedback && onShowToast) {
        onShowToast('error', 'ตรวจสอบไม่สำเร็จ', err?.message || 'ไม่สามารถเชื่อมต่อ Supabase ได้');
      }
    } finally {
      setIsChecking(false);
    }
  }, [onShowToast]);

  useEffect(() => {
    runCheck(false);
  }, [runCheck]);

  const handleRecheckFromSqlModal = async () => {
    setIsChecking(true);
    try {
      const res = await checkSupabaseCoreReady(true);
      setStatus(res);
      if (res.schemaReady) {
        setShowSqlModal(false);
        if (onShowToast) {
          onShowToast(
            'success',
            'พบตารางครบทั้ง 8 ตารางแล้ว!',
            res.activePrimary
              ? 'Supabase Core DB พร้อมใช้งานเป็นฐานข้อมูลหลักแล้ว'
              : 'ขั้นตอนต่อไป: กดปุ่มย้ายข้อมูล Total_DB_Main จาก Google Sheets'
          );
        }
        if (!res.activePrimary) {
          setShowMigrationModal(true);
        }
      } else if (onShowToast) {
        onShowToast(
          'error',
          'ยังติดตั้งตารางไม่ครบ',
          `ยังไม่พบ ${res.missingTables.length} ตาราง (${res.missingTables.slice(0, 3).join(', ')})`
        );
      }
    } finally {
      setIsChecking(false);
    }
  };

  const handleMigrationComplete = async (summary: CoreDbMigrationSummary) => {
    resetSupabaseCoreReadyCache();
    const fresh = await checkSupabaseCoreReady(true);
    setStatus(fresh);
    if (onShowToast) {
      if (summary.failedTables === 0) {
        onShowToast(
          'success',
          'ย้ายข้อมูล Total_DB_Main สำเร็จ!',
          `นำเข้าแล้ว ${summary.totalRows.toLocaleString('th-TH')} รายการ และสลับใช้ Supabase เป็นหลักทันที`
        );
      } else {
        onShowToast(
          'info',
          'ย้ายข้อมูลเสร็จสิ้นบางส่วน',
          `สำเร็จ ${summary.succeededTables} ตาราง · ล้มเหลว ${summary.failedTables} ตาราง`
        );
      }
    }
    try {
      await onAfterMigration();
    } catch {
      // Refresh error already handled in caller
    }
  };

  if (!status) {
    return (
      <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 flex items-center gap-2.5 text-xs text-slate-600">
        <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
        <span>กำลังตรวจสอบสถานะฐานข้อมูล Supabase Core DB (Total_DB_Main)...</span>
      </div>
    );
  }

  if (!status.configured) {
    return (
      <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 flex items-start gap-3">
        <Server className="w-5 h-5 text-slate-400 shrink-0 mt-0.5" />
        <div>
          <h4 className="text-xs font-bold text-slate-700">
            ฐานข้อมูลหลัก (Total_DB_Main) · ใช้งานผ่าน Google Sheets
          </h4>
          <p className="text-[11px] text-slate-500 mt-0.5">
            ยังไม่ได้ตั้งค่าการเชื่อมต่อ Supabase ในระบบ แอปพลิเคชันจะอ่าน-เขียนข้อมูลผ่าน Google Sheets ตามปกติ
          </p>
        </div>
      </div>
    );
  }

  return (
    <>
      <div
        className={`p-4 rounded-2xl border space-y-3.5 transition-all ${
          status.activePrimary
            ? 'bg-gradient-to-br from-emerald-50/80 via-white to-teal-50/40 border-emerald-200'
            : status.schemaReady
              ? 'bg-gradient-to-br from-blue-50/80 via-white to-indigo-50/40 border-blue-200'
              : 'bg-gradient-to-br from-amber-50/70 via-white to-orange-50/30 border-amber-200'
        }`}
      >
        {/* Top Row: Status Header + Refresh */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 shadow-xs ${
                status.activePrimary
                  ? 'bg-emerald-600 text-white'
                  : status.schemaReady
                    ? 'bg-blue-600 text-white'
                    : 'bg-amber-500 text-white'
              }`}
            >
              <Database className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h4 className="text-sm font-bold text-slate-900">
                  Supabase Core DB (Total_DB_Main · 8 ตาราง)
                </h4>
                {status.activePrimary ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                    <Sparkles className="w-3 h-3" />
                    ฐานข้อมูลหลัก (Active)
                  </span>
                ) : status.schemaReady ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-blue-100 text-blue-800 border border-blue-200">
                    ตารางพร้อมแล้ว · รอย้ายข้อมูล
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                    ยังไม่ติดตั้งตาราง ({8 - status.missingTables.length}/8)
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                {status.activePrimary
                  ? 'ระบบบันทึกและอ่านข้อมูลหลักทั้ง 8 แท็บผ่าน Supabase เป็นหลักแล้ว (เข้ารหัสรหัสผ่าน bcrypt อัตโนมัติ) โดยเก็บ Google Sheets เดิมไว้เป็นสำรอง'
                  : status.schemaReady
                    ? 'ติดตั้งตารางครบทั้ง 8 ตารางแล้ว · ระหว่างรอการย้ายข้อมูล ระบบยังคงใช้ Google Sheets ตามปกติเพื่อให้ล็อกอินได้ต่อเนื่องไม่สะดุด'
                    : 'ติดตั้งตารางฐานข้อมูล Total_DB_Main บน Supabase เพื่อเพิ่มความเร็วและเข้ารหัสรหัสผ่านพนักงานด้วย bcrypt (ระบบยังใช้ Google Sheets ระหว่างรอติดตั้ง)'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => runCheck(true)}
            disabled={isChecking}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 transition-colors disabled:opacity-50 cursor-pointer shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isChecking ? 'animate-spin' : ''}`} />
            <span>ตรวจสอบสถานะ</span>
          </button>
        </div>

        {/* 8-Table Live Count Grid when schema is ready */}
        {status.schemaReady && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {CORE_TABLE_SPECS.map((spec) => {
              const count = status.tableCounts[spec.key] ?? 0;
              return (
                <div
                  key={spec.key}
                  className="px-3 py-2 rounded-xl bg-white/90 border border-slate-200/80 flex flex-col justify-between"
                >
                  <span className="text-[11px] font-medium text-slate-500 truncate" title={spec.labelTh}>
                    {spec.sheetsTabLabel}
                  </span>
                  <div className="flex items-baseline justify-between gap-1 mt-0.5">
                    <span className="text-sm font-bold text-slate-900 tabular-nums">
                      {count.toLocaleString('th-TH')}
                    </span>
                    <span className="text-[10px] text-slate-400">รายการ</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          {!status.schemaReady ? (
            <button
              type="button"
              onClick={() => setShowSqlModal(true)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 text-white hover:bg-emerald-700 transition-colors shadow-xs cursor-pointer"
            >
              <Code className="w-4 h-4" />
              <span>1. ติดตั้งตารางบน Supabase (คัดลอก SQL)</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setShowMigrationModal(true)}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-colors shadow-xs cursor-pointer ${
                  status.activePrimary
                    ? 'bg-white border border-emerald-300 text-emerald-800 hover:bg-emerald-50'
                    : 'bg-blue-600 text-white hover:bg-blue-700'
                }`}
              >
                <ArrowRightLeft className="w-4 h-4" />
                <span>
                  {status.activePrimary
                    ? 'ย้าย/ซิงค์ข้อมูลจาก Google Sheets เพิ่มเติม'
                    : '2. ย้ายข้อมูล Total_DB_Main จาก Sheets เข้า Supabase'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setShowSqlModal(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-white border border-slate-200 text-slate-600 hover:bg-slate-50 transition-colors cursor-pointer"
              >
                <Code className="w-3.5 h-3.5" />
                <span>ดูสคริปต์ SQL</span>
              </button>
            </>
          )}
        </div>
      </div>

      <CoreDbSqlSetupModal
        isOpen={showSqlModal}
        onClose={() => setShowSqlModal(false)}
        onRecheck={handleRecheckFromSqlModal}
        isChecking={isChecking}
        missingTables={status.missingTables}
      />

      <CoreDbSheetsMigrationModal
        isOpen={showMigrationModal}
        coreSpreadsheetId={coreSpreadsheetId}
        gasUrl={gasUrl}
        onClose={() => setShowMigrationModal(false)}
        onMigrationComplete={handleMigrationComplete}
      />
    </>
  );
};
