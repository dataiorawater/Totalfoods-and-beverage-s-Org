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
  Code,
  Sparkles,
  Server,
  Radio,
} from 'lucide-react';
import { SALES_DB_SCHEMA_SQL } from '../services/supabaseClient';
import {
  SALES_TABLE_SPECS,
  SalesTableKey,
  SupabaseSalesReadyState,
  checkSupabaseSalesReady,
  markSupabaseSalesActivated,
  resetSupabaseSalesReadyCache,
  upsertCheckInsBatchToSupabase,
  upsertCustomersBatchToSupabase,
  upsertDepositsBatchToSupabase,
  upsertExpensesBatchToSupabase,
  upsertOrdersBatchToSupabase,
} from '../services/salesSupabaseService';
import {
  fetchCheckInsFromSheet,
  fetchCustomersFromSheet,
  fetchDepositsFromSheet,
  fetchExpensesFromSheet,
  fetchOrdersFromSheet,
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
 * 1. One-Time SQL Setup Modal for Supabase Sales DB (5 Tables + Realtime)
 * ========================================================================== */

interface SalesDbSqlSetupModalProps {
  isOpen: boolean;
  onClose: () => void;
  onRecheck: () => Promise<void> | void;
  isChecking?: boolean;
  missingTables?: SalesTableKey[];
}

export const SalesDbSqlSetupModal: React.FC<SalesDbSqlSetupModalProps> = ({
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
    const ok = await copyTextSafe(SALES_DB_SCHEMA_SQL);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-gradient-to-r from-indigo-50 to-blue-50/60">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0 shadow-xs">
              <Database className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-bold text-slate-900 truncate">
                ติดตั้งตารางฐานข้อมูล Total_DB_Sales บน Supabase
              </h3>
              <p className="text-xs text-slate-600">
                สร้างทั้ง 5 ตารางงานขาย + เปิด Supabase Realtime อัปเดตสดทุกเครื่อง (รันเพียงครั้งเดียว)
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
              <div className="text-[11px] font-bold text-indigo-700 mb-1">ขั้นตอนที่ 1</div>
              <p className="text-xs text-slate-700 leading-relaxed">
                กดปุ่ม <strong>คัดลอกสคริปต์ SQL</strong> ด้านล่าง
              </p>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
              <div className="text-[11px] font-bold text-indigo-700 mb-1">ขั้นตอนที่ 2</div>
              <p className="text-xs text-slate-700 leading-relaxed">
                ไปที่ <strong>Supabase Dashboard → SQL Editor</strong> วางสคริปต์แล้วกด <strong>Run</strong>
              </p>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
              <div className="text-[11px] font-bold text-indigo-700 mb-1">ขั้นตอนที่ 3</div>
              <p className="text-xs text-slate-700 leading-relaxed">
                กลับมาที่หน้านี้แล้วกด <strong>ตรวจสอบการเชื่อมต่ออีกครั้ง</strong> เพื่อเริ่มย้ายข้อมูล
              </p>
            </div>
          </div>

          {/* Realtime & Multi-Drop Highlight */}
          <div className="p-3.5 rounded-xl bg-indigo-50/70 border border-indigo-200/80 flex items-start gap-2.5">
            <Radio className="w-4 h-4 text-indigo-700 shrink-0 mt-0.5" />
            <div className="text-xs text-indigo-950 leading-relaxed">
              <strong>รองรับออเดอร์หลายจุดส่ง + อัปเดตเรียลไทม์ทุกเครื่อง:</strong> สคริปต์นี้สร้างตารางงานขายครบทั้ง 5 ตาราง
              พร้อมดัชนีค้นหาและเปิด <strong>Supabase Realtime</strong> ให้หน้าจอออเดอร์ ลูกค้า เช็คอิน ค่าใช้จ่าย และเงินประกันอัปเดตสดอัตโนมัติ
              โดยยังคงซิงค์แผนจัดส่งและเก็บรูปภาพบน Google Drive ตามเดิม
            </div>
          </div>

          {missingTables.length > 0 && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
              <span className="font-bold">ตารางที่ยังไม่พบ ({missingTables.length}/5): </span>
              <span className="font-mono text-[11px]">{missingTables.join(', ')}</span>
            </div>
          )}

          {/* SQL Code Box */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                <Code className="w-3.5 h-3.5 text-slate-500" />
                SQL Script (5 ตารางงานขาย + ดัชนี + Supabase Realtime)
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
            <pre className="p-4 rounded-xl bg-slate-950 text-indigo-100 text-[11px] leading-relaxed font-mono overflow-x-auto max-h-72 border border-slate-800 select-all">
              {SALES_DB_SCHEMA_SQL}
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
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold bg-indigo-600 text-white hover:bg-indigo-700 transition-colors disabled:opacity-60 cursor-pointer shadow-xs"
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
 * 2. One-Click Total_DB_Sales (5 Tabs) Migration Wizard Modal
 * ========================================================================== */

type TableMigrationStage = 'idle' | 'reading' | 'uploading' | 'done' | 'empty' | 'error';

interface TableMigrationStatus {
  stage: TableMigrationStage;
  count: number;
  message?: string;
}

export interface SalesDbMigrationSummary {
  succeededTables: number;
  failedTables: number;
  totalRows: number;
}

interface SalesDbSheetsMigrationModalProps {
  isOpen: boolean;
  salesSpreadsheetId: string;
  orderSheetName?: string;
  onClose: () => void;
  onMigrationComplete: (summary: SalesDbMigrationSummary) => Promise<void> | void;
}

export const SalesDbSheetsMigrationModal: React.FC<SalesDbSheetsMigrationModalProps> = ({
  isOpen,
  salesSpreadsheetId,
  orderSheetName,
  onClose,
  onMigrationComplete,
}) => {
  const [selectedTables, setSelectedTables] = useState<SalesTableKey[]>(() =>
    SALES_TABLE_SPECS.map((t) => t.key)
  );
  const [statuses, setStatuses] = useState<Partial<Record<SalesTableKey, TableMigrationStatus>>>({});
  const [isMigrating, setIsMigrating] = useState(false);
  const [completedSteps, setCompletedSteps] = useState(0);
  const [totalSteps, setTotalSteps] = useState(0);
  const [summary, setSummary] = useState<SalesDbMigrationSummary | null>(null);

  useEffect(() => {
    if (isOpen) {
      setSelectedTables(SALES_TABLE_SPECS.map((t) => t.key));
      setStatuses({});
      setCompletedSteps(0);
      setTotalSteps(0);
      setSummary(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const cleanSalesId = String(salesSpreadsheetId || '').trim();

  const toggleTable = (key: SalesTableKey) => {
    if (isMigrating) return;
    setSelectedTables((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const selectAll = () => {
    if (isMigrating) return;
    setSelectedTables(SALES_TABLE_SPECS.map((t) => t.key));
  };

  const clearAll = () => {
    if (isMigrating) return;
    setSelectedTables([]);
  };

  const updateStatus = (key: SalesTableKey, status: TableMigrationStatus) => {
    setStatuses((prev) => ({ ...prev, [key]: status }));
  };

  const migrateSingleTable = async (key: SalesTableKey): Promise<number> => {
    updateStatus(key, { stage: 'reading', count: 0 });

    switch (key) {
      case 'sales_orders': {
        const rows = await fetchOrdersFromSheet(
          {
            spreadsheetId: cleanSalesId,
            salesSpreadsheetId: cleanSalesId,
            sheetName: orderSheetName || 'รายการออเดอร์ (Orders)',
          },
          { forceSheets: true }
        );
        if (!rows || rows.length === 0) {
          updateStatus(key, { stage: 'empty', count: 0 });
          return 0;
        }
        updateStatus(key, { stage: 'uploading', count: rows.length });
        const inserted = await upsertOrdersBatchToSupabase(rows);
        updateStatus(key, { stage: 'done', count: inserted });
        return inserted;
      }

      case 'sales_customers': {
        const rows = await fetchCustomersFromSheet(cleanSalesId, { forceSheets: true });
        if (!rows || rows.length === 0) {
          updateStatus(key, { stage: 'empty', count: 0 });
          return 0;
        }
        updateStatus(key, { stage: 'uploading', count: rows.length });
        const inserted = await upsertCustomersBatchToSupabase(rows);
        updateStatus(key, { stage: 'done', count: inserted });
        return inserted;
      }

      case 'sales_checkins': {
        const rows = await fetchCheckInsFromSheet(cleanSalesId, { forceSheets: true });
        if (!rows || rows.length === 0) {
          updateStatus(key, { stage: 'empty', count: 0 });
          return 0;
        }
        updateStatus(key, { stage: 'uploading', count: rows.length });
        const inserted = await upsertCheckInsBatchToSupabase(rows);
        updateStatus(key, { stage: 'done', count: inserted });
        return inserted;
      }

      case 'sales_expenses': {
        const rows = await fetchExpensesFromSheet(cleanSalesId, { forceSheets: true });
        if (!rows || rows.length === 0) {
          updateStatus(key, { stage: 'empty', count: 0 });
          return 0;
        }
        updateStatus(key, { stage: 'uploading', count: rows.length });
        const inserted = await upsertExpensesBatchToSupabase(rows);
        updateStatus(key, { stage: 'done', count: inserted });
        return inserted;
      }

      case 'sales_deposits': {
        const rows = await fetchDepositsFromSheet(cleanSalesId, { forceSheets: true });
        if (!rows || rows.length === 0) {
          updateStatus(key, { stage: 'empty', count: 0 });
          return 0;
        }
        updateStatus(key, { stage: 'uploading', count: rows.length });
        const inserted = await upsertDepositsBatchToSupabase(rows);
        updateStatus(key, { stage: 'done', count: inserted });
        return inserted;
      }
    }
  };

  const handleStartMigration = async () => {
    if (!cleanSalesId || selectedTables.length === 0 || isMigrating) return;

    const orderedKeys = SALES_TABLE_SPECS.map((s) => s.key).filter((k) =>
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

    for (let i = 0; i < orderedKeys.length; i++) {
      const key = orderedKeys[i];
      try {
        const count = await migrateSingleTable(key);
        succeededTables++;
        totalRows += count;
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

    if (failedTables === 0 || totalRows > 0) {
      markSupabaseSalesActivated();
    } else {
      resetSupabaseSalesReadyCache();
    }

    const finalSummary: SalesDbMigrationSummary = {
      succeededTables,
      failedTables,
      totalRows,
    };
    setSummary(finalSummary);
    setIsMigrating(false);

    try {
      logAuditEvent({
        module: 'sales',
        action: 'TRANSFER',
        entityType: 'SalesDatabase',
        entityId: 'Total_DB_Sales',
        entityLabel: 'Total_DB_Sales → Supabase',
        summary: `ย้ายข้อมูลงานขาย Total_DB_Sales เข้า Supabase สำเร็จ ${succeededTables}/${orderedKeys.length} ตาราง (${totalRows.toLocaleString('th-TH')} รายการ)`,
        status: failedTables > 0 ? 'failed' : 'success',
      });
    } catch {
      // Non-blocking audit log
    }

    await onMigrationComplete(finalSummary);
  };

  const renderStatusBadge = (key: SalesTableKey) => {
    const st = statuses[key];
    if (!st || st.stage === 'idle') {
      return <span className="text-[11px] font-medium text-slate-400">พร้อมย้าย</span>;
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
          กำลังส่ง {st.count.toLocaleString('th-TH')} รายการ...
        </span>
      );
    }
    if (st.stage === 'done') {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md">
          <CheckCircle2 className="w-3 h-3" />
          สำเร็จ {st.count.toLocaleString('th-TH')} รายการ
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
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-gradient-to-r from-indigo-50 to-emerald-50/60">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0 shadow-xs">
              <ArrowRightLeft className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-bold text-slate-900 truncate">
                ย้ายข้อมูล Total_DB_Sales จาก Google Sheets เข้า Supabase
              </h3>
              <p className="text-xs text-slate-600">
                นำเข้าครบทั้ง 5 แท็บงานขายแบบไม่ซ้ำซ้อน (Upsert) และเปิดอัปเดตเรียลไทม์ทันที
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
          {!cleanSalesId && (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-2.5 text-xs text-amber-900">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>
                กรุณาระบุ <strong>Spreadsheet ID ของงานขาย (Total_DB_Sales)</strong> หรือไฟล์หลักกลางในหน้าตั้งค่าก่อนเริ่มย้ายข้อมูล
              </span>
            </div>
          )}

          {/* Info Note */}
          <div className="p-3 rounded-xl bg-indigo-50/70 border border-indigo-200/80 flex items-start gap-2.5 text-xs text-indigo-950 leading-relaxed">
            <Radio className="w-4 h-4 text-indigo-700 shrink-0 mt-0.5" />
            <div>
              ข้อมูลต้นฉบับใน <strong>Google Sheets (Total_DB_Sales)</strong> จะไม่ถูกลบ (เก็บไว้เป็นสำรอง)
              หลังย้ายเสร็จระบบจะสลับใช้ Supabase เป็นหลักทันทีพร้อมเปิด <strong>อัปเดตเรียลไทม์ทุกเครื่อง</strong>
              โดยแผนจัดส่ง (Total_DB_Online) และรูปภาพ Google Drive ยังคงทำงานต่อตามปกติ
            </div>
          </div>

          {/* Selection Controls */}
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-700">
              เลือกแท็บงานขายที่ต้องการย้าย ({selectedTables.length}/{SALES_TABLE_SPECS.length} ตาราง)
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={selectAll}
                disabled={isMigrating}
                className="text-xs font-semibold text-indigo-600 hover:text-indigo-800 disabled:opacity-40 cursor-pointer"
              >
                เลือกทั้งหมด (5)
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

          {/* 5 Sales Tables List */}
          <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 overflow-hidden bg-white">
            {SALES_TABLE_SPECS.map((spec) => {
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
                      className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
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
                  className="h-full bg-gradient-to-r from-indigo-600 to-emerald-500 transition-all duration-300"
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
                    ? 'ย้ายข้อมูลงานขายเข้า Supabase สำเร็จครบถ้วน!'
                    : `ย้ายข้อมูลเสร็จสิ้น (สำเร็จ ${summary.succeededTables} ตาราง · ล้มเหลว ${summary.failedTables} ตาราง)`}
                </strong>{' '}
                นำเข้าทั้งหมด <strong>{summary.totalRows.toLocaleString('th-TH')}</strong> รายการ
                ระบบสลับมาใช้ Supabase เป็นหลักพร้อมอัปเดตเรียลไทม์อัตโนมัติแล้ว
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
            disabled={isMigrating || !cleanSalesId || selectedTables.length === 0}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold bg-indigo-600 text-white hover:bg-indigo-700 transition-colors disabled:opacity-50 cursor-pointer shadow-xs"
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
 * 3. Embeddable Supabase Sales DB Status & Migration Hub Card (for SettingsModal)
 * ========================================================================== */

interface SalesDbSupabaseSectionProps {
  salesSpreadsheetId: string;
  orderSheetName?: string;
  onAfterMigration: () => Promise<void> | void;
  onShowToast?: (type: 'success' | 'error' | 'info', title: string, message: string) => void;
}

export const SalesDbSupabaseSection: React.FC<SalesDbSupabaseSectionProps> = ({
  salesSpreadsheetId,
  orderSheetName,
  onAfterMigration,
  onShowToast,
}) => {
  const [status, setStatus] = useState<SupabaseSalesReadyState | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const [showSqlModal, setShowSqlModal] = useState(false);
  const [showMigrationModal, setShowMigrationModal] = useState(false);

  const runCheck = useCallback(
    async (showFeedback = false) => {
      setIsChecking(true);
      try {
        const res = await checkSupabaseSalesReady(true);
        setStatus(res);
        if (showFeedback && onShowToast) {
          if (res.activePrimary) {
            onShowToast(
              'success',
              'เชื่อมต่อ Supabase Sales DB สำเร็จ',
              `พร้อมใช้งานครบทั้ง 5 ตาราง + อัปเดตเรียลไทม์ (${res.tableCounts.sales_orders.toLocaleString('th-TH')} ออเดอร์ · ${res.tableCounts.sales_customers.toLocaleString('th-TH')} ลูกค้า)`
            );
          } else if (res.schemaReady) {
            onShowToast(
              'info',
              'ติดตั้งตารางงานขายครบทั้ง 5 ตารางแล้ว',
              'กรุณากดปุ่มย้ายข้อมูล Total_DB_Sales จาก Google Sheets เพื่อเริ่มใช้งาน Supabase เป็นหลัก'
            );
          } else if (res.configured) {
            onShowToast(
              'info',
              'ยังไม่พบตารางงานขายบน Supabase',
              `ยังขาด ${res.missingTables.length}/5 ตาราง กรุณารันสคริปต์ SQL บน Supabase SQL Editor`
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
    },
    [onShowToast]
  );

  useEffect(() => {
    runCheck(false);
  }, [runCheck]);

  const handleRecheckFromSqlModal = async () => {
    setIsChecking(true);
    try {
      const res = await checkSupabaseSalesReady(true);
      setStatus(res);
      if (res.schemaReady) {
        setShowSqlModal(false);
        if (onShowToast) {
          onShowToast(
            'success',
            'พบตารางงานขายครบทั้ง 5 ตารางแล้ว!',
            res.activePrimary
              ? 'Supabase Sales DB พร้อมใช้งานเป็นฐานข้อมูลหลักแล้ว'
              : 'ขั้นตอนต่อไป: กดปุ่มย้ายข้อมูล Total_DB_Sales จาก Google Sheets'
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

  const handleMigrationComplete = async (summary: SalesDbMigrationSummary) => {
    resetSupabaseSalesReadyCache();
    const fresh = await checkSupabaseSalesReady(true);
    setStatus(fresh);
    if (onShowToast) {
      if (summary.failedTables === 0) {
        onShowToast(
          'success',
          'ย้ายข้อมูล Total_DB_Sales สำเร็จ!',
          `นำเข้าแล้ว ${summary.totalRows.toLocaleString('th-TH')} รายการ และเปิดอัปเดตเรียลไทม์ทันที`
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
        <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
        <span>กำลังตรวจสอบสถานะฐานข้อมูล Supabase Sales DB (Total_DB_Sales)...</span>
      </div>
    );
  }

  if (!status.configured) {
    return (
      <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 flex items-start gap-3">
        <Server className="w-5 h-5 text-slate-400 shrink-0 mt-0.5" />
        <div>
          <h4 className="text-xs font-bold text-slate-700">
            ฐานข้อมูลงานขาย (Total_DB_Sales) · ใช้งานผ่าน Google Sheets
          </h4>
          <p className="text-[11px] text-slate-500 mt-0.5">
            ยังไม่ได้ตั้งค่าการเชื่อมต่อ Supabase ในระบบ แอปพลิเคชันจะอ่าน-เขียนข้อมูลงานขายผ่าน Google Sheets ตามปกติ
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
            ? 'bg-gradient-to-br from-emerald-50/80 via-white to-indigo-50/30 border-emerald-200'
            : status.schemaReady
              ? 'bg-gradient-to-br from-indigo-50/80 via-white to-blue-50/40 border-indigo-200'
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
                    ? 'bg-indigo-600 text-white'
                    : 'bg-amber-500 text-white'
              }`}
            >
              <Database className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h4 className="text-sm font-bold text-slate-900">
                  Supabase Sales DB (Total_DB_Sales · 5 ตาราง)
                </h4>
                {status.activePrimary ? (
                  <>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                      <Sparkles className="w-3 h-3" />
                      ฐานข้อมูลหลัก (Active)
                    </span>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-indigo-100 text-indigo-800 border border-indigo-200">
                      <Radio className="w-3 h-3" />
                      Realtime สดทุกเครื่อง
                    </span>
                  </>
                ) : status.schemaReady ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-indigo-100 text-indigo-800 border border-indigo-200">
                    ตารางพร้อมแล้ว · รอย้ายข้อมูล
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                    ยังไม่ติดตั้งตาราง ({5 - status.missingTables.length}/5)
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                {status.activePrimary
                  ? 'ระบบบันทึกและอัปเดตออเดอร์ ลูกค้า เช็คอิน ค่าใช้จ่าย และเงินประกันผ่าน Supabase เป็นหลักแบบเรียลไทม์แล้ว โดยเก็บ Google Sheets เดิมไว้สำรอง'
                  : status.schemaReady
                    ? 'ติดตั้งตารางครบทั้ง 5 ตารางแล้ว · ระหว่างรอการย้ายข้อมูล ระบบยังคงใช้ Google Sheets ตามปกติไม่สะดุด'
                    : 'ติดตั้งตารางงานขายทั้ง 5 ตารางบน Supabase เพื่อเพิ่มความเร็ว รองรับออเดอร์หลายจุดส่ง และอัปเดตข้อมูลสดทุกเครื่อง'}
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

        {/* 5-Table Live Count Grid when schema is ready */}
        {status.schemaReady && (
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {SALES_TABLE_SPECS.map((spec) => {
              const count = status.tableCounts[spec.key] ?? 0;
              return (
                <div
                  key={spec.key}
                  className="px-3 py-2 rounded-xl bg-white/90 border border-slate-200/80 flex flex-col justify-between"
                >
                  <span
                    className="text-[11px] font-medium text-slate-500 truncate"
                    title={spec.labelTh}
                  >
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
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold bg-indigo-600 text-white hover:bg-indigo-700 transition-colors shadow-xs cursor-pointer"
            >
              <Code className="w-4 h-4" />
              <span>1. ติดตั้งตาราง Sales บน Supabase (คัดลอก SQL)</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setShowMigrationModal(true)}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-colors shadow-xs cursor-pointer ${
                  status.activePrimary
                    ? 'bg-white border border-emerald-300 text-emerald-800 hover:bg-emerald-50'
                    : 'bg-indigo-600 text-white hover:bg-indigo-700'
                }`}
              >
                <ArrowRightLeft className="w-4 h-4" />
                <span>
                  {status.activePrimary
                    ? 'ย้าย/ซิงค์ข้อมูลจาก Google Sheets เพิ่มเติม'
                    : '2. ย้ายข้อมูล Total_DB_Sales จาก Sheets เข้า Supabase'}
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

      <SalesDbSqlSetupModal
        isOpen={showSqlModal}
        onClose={() => setShowSqlModal(false)}
        onRecheck={handleRecheckFromSqlModal}
        isChecking={isChecking}
        missingTables={status.missingTables}
      />

      <SalesDbSheetsMigrationModal
        isOpen={showMigrationModal}
        salesSpreadsheetId={salesSpreadsheetId}
        orderSheetName={orderSheetName}
        onClose={() => setShowMigrationModal(false)}
        onMigrationComplete={handleMigrationComplete}
      />
    </>
  );
};
