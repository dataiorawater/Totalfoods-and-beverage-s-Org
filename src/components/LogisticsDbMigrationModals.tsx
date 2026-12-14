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
  Truck,
} from 'lucide-react';
import { LOGISTICS_DB_SCHEMA_SQL } from '../services/supabaseClient';
import {
  LOGISTICS_TABLE_SPECS,
  LogisticsTableGroup,
  LogisticsTableKey,
  SupabaseLogisticsReadyState,
  checkSupabaseLogisticsReady,
  markSupabaseLogisticsActivated,
  resetSupabaseLogisticsReadyCache,
  saveHiredRateConfigToSupabase,
  upsertBatchDailyRouteSchedulesToSupabase,
  upsertFleetVehiclesBatchToSupabase,
  upsertHiredTransferSlipsBatchToSupabase,
  upsertHiredVehicleTripsBatchToSupabase,
  upsertMaintenanceBatchToSupabase,
  upsertPartnerDepositDeductionsBatchToSupabase,
  upsertPartnerDepositVehiclesBatchToSupabase,
  upsertPartnerDepositWithdrawalsBatchToSupabase,
  upsertRouteScheduleHistoryBatchToSupabase,
} from '../services/logisticsSupabaseService';
import {
  fetchDailyRouteSchedulesFromSheet,
  fetchFleetVehiclesFromSheet,
  fetchHiredRateConfigFromSheet,
  fetchHiredTransferSlipsFromSheet,
  fetchHiredVehicleTripsFromSheet,
  fetchMaintenanceFromSheet,
  fetchPartnerDepositDataFromSheet,
  fetchRouteScheduleHistoryFromSheet,
} from '../services/googleSheets';
import { logAuditEvent } from '../services/auditLogger';
import type {
  PartnerDepositDeduction,
  PartnerDepositVehicle,
  PartnerDepositWithdrawal,
} from '../types';

const GROUP_LABELS: Record<LogisticsTableGroup, string> = {
  fleet: 'รถขนส่ง & ซ่อมบำรุง (2 ตาราง)',
  hired: 'รถจ้าง เรทค่าเที่ยว & สลิปโอน (3 ตาราง)',
  partner_deposit: 'กองทุนเงินประกันรถร่วม (3 ตาราง)',
  schedule: 'แผนสายวิ่งประจำวัน & ประวัติ (2 ตาราง)',
};

const GROUP_ORDER: LogisticsTableGroup[] = ['fleet', 'hired', 'partner_deposit', 'schedule'];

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
 * 1. One-Time SQL Setup Modal for Supabase Logistics DB (10 Tables + Realtime)
 * ========================================================================== */

interface LogisticsDbSqlSetupModalProps {
  isOpen: boolean;
  onClose: () => void;
  onRecheck: () => Promise<void> | void;
  isChecking?: boolean;
  missingTables?: LogisticsTableKey[];
}

export const LogisticsDbSqlSetupModal: React.FC<LogisticsDbSqlSetupModalProps> = ({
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
    const ok = await copyTextSafe(LOGISTICS_DB_SCHEMA_SQL);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-gradient-to-r from-teal-50 to-cyan-50/60">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-teal-600 text-white flex items-center justify-center shrink-0 shadow-xs">
              <Truck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-bold text-slate-900 truncate">
                ติดตั้งตารางฐานข้อมูล Total_DB_Logistics บน Supabase
              </h3>
              <p className="text-xs text-slate-600">
                สร้างครบทั้ง 10 ตารางงานขนส่งและโลจิสติกส์ + เปิด Supabase Realtime (รันเพียงครั้งเดียว)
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
              <div className="text-[11px] font-bold text-teal-700 mb-1">ขั้นตอนที่ 1</div>
              <p className="text-xs text-slate-700 leading-relaxed">
                กดปุ่ม <strong>คัดลอกสคริปต์ SQL</strong> ด้านล่าง
              </p>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
              <div className="text-[11px] font-bold text-teal-700 mb-1">ขั้นตอนที่ 2</div>
              <p className="text-xs text-slate-700 leading-relaxed">
                ไปที่ <strong>Supabase Dashboard → SQL Editor</strong> วางสคริปต์แล้วกด <strong>Run</strong>
              </p>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
              <div className="text-[11px] font-bold text-teal-700 mb-1">ขั้นตอนที่ 3</div>
              <p className="text-xs text-slate-700 leading-relaxed">
                กลับมาที่หน้านี้แล้วกด <strong>ตรวจสอบการเชื่อมต่ออีกครั้ง</strong> เพื่อเริ่มย้ายข้อมูล
              </p>
            </div>
          </div>

          {/* Realtime Highlight */}
          <div className="p-3.5 rounded-xl bg-teal-50/70 border border-teal-200/80 flex items-start gap-2.5">
            <Radio className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
            <div className="text-xs text-teal-950 leading-relaxed">
              <strong>รองรับครบทั้ง 10 ตาราง + อัปเดตเรียลไทม์ทุกเครื่อง:</strong> สคริปต์นี้สร้างตารางรถขนส่ง ซ่อมบำรุง รถจ้าง เรทค่ารถ สลิปโอน เงินประกันรถร่วม 3 ตาราง และแผนสายวิ่ง 2 ตาราง พร้อมดัชนีค้นหาและเปิด <strong>Supabase Realtime</strong> อัปเดตสดอัตโนมัติ โดยรูปภาพรถ ใบเสร็จ และสลิปบน Google Drive ยังคงใช้งานได้ตามเดิม
            </div>
          </div>

          {missingTables.length > 0 && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-2.5 text-xs text-amber-900">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <span className="font-bold">ตารางที่ยังไม่พบ ({missingTables.length} ตาราง): </span>
                <span className="font-mono text-[11px]">{missingTables.join(', ')}</span>
              </div>
            </div>
          )}

          {/* SQL Code Box */}
          <div className="rounded-xl border border-slate-200 overflow-hidden bg-slate-950">
            <div className="px-3.5 py-2 bg-slate-900 border-b border-slate-800 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs text-slate-300 font-mono">
                <Code className="w-3.5 h-3.5 text-teal-400" />
                <span>total_db_logistics_schema.sql (10 Tables + Realtime)</span>
              </div>
              <button
                type="button"
                onClick={handleCopy}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                  copied
                    ? 'bg-emerald-600 text-white'
                    : 'bg-teal-600 hover:bg-teal-500 text-white'
                }`}
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'คัดลอกแล้ว!' : 'คัดลอกสคริปต์ SQL'}
              </button>
            </div>
            <pre className="p-4 text-[11px] leading-relaxed text-slate-200 font-mono overflow-x-auto max-h-80 select-all">
              {LOGISTICS_DB_SCHEMA_SQL}
            </pre>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-100 transition-colors cursor-pointer"
          >
            ปิด
          </button>
          <button
            type="button"
            onClick={() => void onRecheck()}
            disabled={isChecking}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold shadow-xs transition-colors disabled:opacity-60 cursor-pointer"
          >
            {isChecking ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            ตรวจสอบการเชื่อมต่ออีกครั้ง
          </button>
        </div>
      </div>
    </div>
  );
};

/* ============================================================================
 * 2. One-Click Migration Modal (Google Sheets Total_DB_Logistics -> Supabase)
 * ========================================================================== */

export interface LogisticsDbMigrationSummary {
  succeededTables: number;
  failedTables: number;
  totalRows: number;
}

interface LogisticsDbSheetsMigrationModalProps {
  isOpen: boolean;
  onClose: () => void;
  logisticsSpreadsheetId: string;
  onMigrationComplete: (summary: LogisticsDbMigrationSummary) => Promise<void> | void;
}

interface TableMigrationStatus {
  stage: 'idle' | 'reading' | 'writing' | 'done' | 'empty' | 'error';
  count: number;
  message?: string;
}

const ALL_LOGISTICS_KEYS: LogisticsTableKey[] = LOGISTICS_TABLE_SPECS.map((s) => s.key);

export const LogisticsDbSheetsMigrationModal: React.FC<LogisticsDbSheetsMigrationModalProps> = ({
  isOpen,
  onClose,
  logisticsSpreadsheetId,
  onMigrationComplete,
}) => {
  const [selectedTables, setSelectedTables] = useState<LogisticsTableKey[]>(ALL_LOGISTICS_KEYS);
  const [statuses, setStatuses] = useState<Partial<Record<LogisticsTableKey, TableMigrationStatus>>>(
    {}
  );
  const [isMigrating, setIsMigrating] = useState(false);
  const [completedSteps, setCompletedSteps] = useState(0);
  const [totalSteps, setTotalSteps] = useState(0);
  const [summary, setSummary] = useState<LogisticsDbMigrationSummary | null>(null);

  useEffect(() => {
    if (isOpen) {
      setSelectedTables(ALL_LOGISTICS_KEYS);
      setStatuses({});
      setIsMigrating(false);
      setCompletedSteps(0);
      setTotalSteps(0);
      setSummary(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const cleanLogisticsId = (logisticsSpreadsheetId || '').trim();

  const toggleTable = (key: LogisticsTableKey) => {
    if (isMigrating) return;
    setSelectedTables((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const selectAll = () => {
    if (isMigrating) return;
    setSelectedTables(ALL_LOGISTICS_KEYS);
  };

  const clearAll = () => {
    if (isMigrating) return;
    setSelectedTables([]);
  };

  const updateStatus = (key: LogisticsTableKey, st: TableMigrationStatus) => {
    setStatuses((prev) => ({ ...prev, [key]: st }));
  };

  const handleStartMigration = async () => {
    if (isMigrating || selectedTables.length === 0 || !cleanLogisticsId) return;

    setIsMigrating(true);
    setSummary(null);
    const orderedKeys = ALL_LOGISTICS_KEYS.filter((k) => selectedTables.includes(k));
    setTotalSteps(orderedKeys.length);
    setCompletedSteps(0);

    const initialStatuses: Partial<Record<LogisticsTableKey, TableMigrationStatus>> = {};
    orderedKeys.forEach((k) => {
      initialStatuses[k] = { stage: 'idle', count: 0 };
    });
    setStatuses(initialStatuses);

    // Cache PartnerDeposit 3-tab fetch within a single migration run to avoid duplicate GAS reads
    let cachedPartnerDeposits: {
      vehicles: PartnerDepositVehicle[];
      deductions: PartnerDepositDeduction[];
      withdrawals: PartnerDepositWithdrawal[];
    } | null = null;

    const getPartnerDepositsFromSheetsOnce = async () => {
      if (!cachedPartnerDeposits) {
        cachedPartnerDeposits = await fetchPartnerDepositDataFromSheet(cleanLogisticsId, {
          forceSheets: true,
          includeVehiclesTab: true,
        });
      }
      return cachedPartnerDeposits;
    };

    const migrateSingleTable = async (key: LogisticsTableKey): Promise<number> => {
      updateStatus(key, { stage: 'reading', count: 0 });

      switch (key) {
        case 'fleet_vehicles': {
          const items = await fetchFleetVehiclesFromSheet(cleanLogisticsId, { forceSheets: true });
          if (items.length === 0) {
            updateStatus(key, { stage: 'empty', count: 0 });
            return 0;
          }
          updateStatus(key, { stage: 'writing', count: items.length });
          const count = await upsertFleetVehiclesBatchToSupabase(items);
          updateStatus(key, { stage: 'done', count });
          return count;
        }
        case 'vehicle_maintenance': {
          const items = await fetchMaintenanceFromSheet(cleanLogisticsId, { forceSheets: true });
          if (items.length === 0) {
            updateStatus(key, { stage: 'empty', count: 0 });
            return 0;
          }
          updateStatus(key, { stage: 'writing', count: items.length });
          const count = await upsertMaintenanceBatchToSupabase(items);
          updateStatus(key, { stage: 'done', count });
          return count;
        }
        case 'hired_vehicle_trips': {
          const items = await fetchHiredVehicleTripsFromSheet(cleanLogisticsId, {
            forceSheets: true,
          });
          if (items.length === 0) {
            updateStatus(key, { stage: 'empty', count: 0 });
            return 0;
          }
          updateStatus(key, { stage: 'writing', count: items.length });
          const count = await upsertHiredVehicleTripsBatchToSupabase(items);
          updateStatus(key, { stage: 'done', count });
          return count;
        }
        case 'hired_rate_config': {
          const res = await fetchHiredRateConfigFromSheet(cleanLogisticsId, { forceSheets: true });
          if (!res.exists || !res.config) {
            updateStatus(key, { stage: 'empty', count: 0 });
            return 0;
          }
          updateStatus(key, { stage: 'writing', count: 1 });
          await saveHiredRateConfigToSupabase(res.config);
          updateStatus(key, { stage: 'done', count: 1 });
          return 1;
        }
        case 'hired_transfer_slips': {
          const items = await fetchHiredTransferSlipsFromSheet(cleanLogisticsId, {
            forceSheets: true,
          });
          if (items.length === 0) {
            updateStatus(key, { stage: 'empty', count: 0 });
            return 0;
          }
          updateStatus(key, { stage: 'writing', count: items.length });
          const count = await upsertHiredTransferSlipsBatchToSupabase(items);
          updateStatus(key, { stage: 'done', count });
          return count;
        }
        case 'partner_deposit_vehicles': {
          const bundle = await getPartnerDepositsFromSheetsOnce();
          const items = bundle.vehicles || [];
          if (items.length === 0) {
            updateStatus(key, { stage: 'empty', count: 0 });
            return 0;
          }
          updateStatus(key, { stage: 'writing', count: items.length });
          const count = await upsertPartnerDepositVehiclesBatchToSupabase(items);
          updateStatus(key, { stage: 'done', count });
          return count;
        }
        case 'partner_deposit_deductions': {
          const bundle = await getPartnerDepositsFromSheetsOnce();
          const items = bundle.deductions || [];
          if (items.length === 0) {
            updateStatus(key, { stage: 'empty', count: 0 });
            return 0;
          }
          updateStatus(key, { stage: 'writing', count: items.length });
          const count = await upsertPartnerDepositDeductionsBatchToSupabase(items);
          updateStatus(key, { stage: 'done', count });
          return count;
        }
        case 'partner_deposit_withdrawals': {
          const bundle = await getPartnerDepositsFromSheetsOnce();
          const items = bundle.withdrawals || [];
          if (items.length === 0) {
            updateStatus(key, { stage: 'empty', count: 0 });
            return 0;
          }
          updateStatus(key, { stage: 'writing', count: items.length });
          const count = await upsertPartnerDepositWithdrawalsBatchToSupabase(items);
          updateStatus(key, { stage: 'done', count });
          return count;
        }
        case 'daily_route_schedules': {
          const scheduleMap = await fetchDailyRouteSchedulesFromSheet(cleanLogisticsId, {
            forceSheets: true,
          });
          const items = Object.values(scheduleMap || {}).filter((s) => Boolean(s?.date));
          if (items.length === 0) {
            updateStatus(key, { stage: 'empty', count: 0 });
            return 0;
          }
          updateStatus(key, { stage: 'writing', count: items.length });
          const count = await upsertBatchDailyRouteSchedulesToSupabase(items);
          updateStatus(key, { stage: 'done', count });
          return count;
        }
        case 'route_schedule_history': {
          const items = await fetchRouteScheduleHistoryFromSheet(cleanLogisticsId, {
            forceSheets: true,
          });
          if (items.length === 0) {
            updateStatus(key, { stage: 'empty', count: 0 });
            return 0;
          }
          updateStatus(key, { stage: 'writing', count: items.length });
          const count = await upsertRouteScheduleHistoryBatchToSupabase(items);
          updateStatus(key, { stage: 'done', count });
          return count;
        }
      }
    };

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
      markSupabaseLogisticsActivated();
    } else {
      resetSupabaseLogisticsReadyCache();
    }

    const finalSummary: LogisticsDbMigrationSummary = {
      succeededTables,
      failedTables,
      totalRows,
    };
    setSummary(finalSummary);
    setIsMigrating(false);

    try {
      logAuditEvent({
        module: 'logistics',
        action: 'TRANSFER',
        entityType: 'LogisticsDatabase',
        entityId: 'Total_DB_Logistics',
        entityLabel: 'Total_DB_Logistics → Supabase',
        summary: `ย้ายข้อมูลขนส่งและโลจิสติกส์ Total_DB_Logistics เข้า Supabase สำเร็จ ${succeededTables}/${orderedKeys.length} ตาราง (${totalRows.toLocaleString('th-TH')} รายการ)`,
        status: failedTables > 0 ? 'failed' : 'success',
      });
    } catch {
      // Non-blocking audit log
    }

    await onMigrationComplete(finalSummary);
  };

  const renderStatusBadge = (key: LogisticsTableKey) => {
    const st = statuses[key];
    if (!st || st.stage === 'idle') {
      return <span className="text-[11px] font-medium text-slate-400">พร้อมย้าย</span>;
    }
    if (st.stage === 'reading') {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-700 bg-teal-50 border border-teal-200 px-2 py-0.5 rounded-md">
          <Loader2 className="w-3 h-3 animate-spin" />
          กำลังอ่านจาก Sheets...
        </span>
      );
    }
    if (st.stage === 'writing') {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-cyan-700 bg-cyan-50 border border-cyan-200 px-2 py-0.5 rounded-md">
          <Loader2 className="w-3 h-3 animate-spin" />
          กำลังบันทึก {st.count.toLocaleString('th-TH')} รายการ...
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
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-gradient-to-r from-teal-50 to-emerald-50/60">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-teal-600 text-white flex items-center justify-center shrink-0 shadow-xs">
              <ArrowRightLeft className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-bold text-slate-900 truncate">
                ย้ายข้อมูล Total_DB_Logistics จาก Google Sheets เข้า Supabase
              </h3>
              <p className="text-xs text-slate-600">
                นำเข้าครบทั้ง 10 แท็บขนส่งและโลจิสติกส์แบบไม่ซ้ำซ้อน (Upsert) พร้อมเปิดอัปเดตเรียลไทม์ทันที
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
          {!cleanLogisticsId && (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-2.5 text-xs text-amber-900">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>
                กรุณาระบุ <strong>Spreadsheet ID ของงานขนส่ง (Total_DB_Logistics)</strong> หรือไฟล์หลักกลางในหน้าตั้งค่าก่อนเริ่มย้ายข้อมูล
              </span>
            </div>
          )}

          {/* Info Note */}
          <div className="p-3 rounded-xl bg-teal-50/70 border border-teal-200/80 flex items-start gap-2.5 text-xs text-teal-950 leading-relaxed">
            <Radio className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
            <div>
              ข้อมูลต้นฉบับใน <strong>Google Sheets (Total_DB_Logistics)</strong> จะไม่ถูกลบ (เก็บไว้เป็นสำรอง)
              หลังย้ายเสร็จระบบจะสลับใช้ Supabase เป็นหลักทันทีพร้อมเปิด <strong>อัปเดตเรียลไทม์ทุกเครื่อง</strong>
              โดยรูปภาพรถ ใบเสร็จ และสลิปโอนบน Google Drive ยังคงทำงานต่อตามปกติ
            </div>
          </div>

          {/* Selection Controls */}
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-700">
              เลือกแท็บโลจิสติกส์ที่ต้องการย้าย ({selectedTables.length}/{LOGISTICS_TABLE_SPECS.length} ตาราง)
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={selectAll}
                disabled={isMigrating}
                className="text-xs font-semibold text-teal-700 hover:text-teal-800 disabled:opacity-40 cursor-pointer"
              >
                เลือกทั้งหมด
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

          {/* Grouped Table List */}
          <div className="space-y-3">
            {GROUP_ORDER.map((group) => {
              const specs = LOGISTICS_TABLE_SPECS.filter((s) => s.group === group);
              return (
                <div key={group} className="space-y-1.5">
                  <div className="text-[11px] font-bold text-slate-500 px-1">
                    {GROUP_LABELS[group]}
                  </div>
                  <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 overflow-hidden bg-white">
                    {specs.map((spec) => {
                      const checked = selectedTables.includes(spec.key);
                      return (
                        <label
                          key={spec.key}
                          className={`flex items-center justify-between gap-3 px-3.5 py-2.5 transition-colors ${
                            isMigrating ? 'cursor-default' : 'cursor-pointer hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={isMigrating}
                              onChange={() => toggleTable(spec.key)}
                              className="w-4 h-4 rounded border-slate-300 text-teal-600 focus:ring-teal-500 cursor-pointer"
                            />
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-slate-800 truncate">
                                {spec.labelTh}
                              </div>
                              <div className="text-[11px] text-slate-500 font-mono truncate">
                                Sheets: {spec.sheetsTabLabel} → Supabase: {spec.key}
                              </div>
                            </div>
                          </div>
                          <div className="shrink-0">{renderStatusBadge(spec.key)}</div>
                        </label>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Progress Bar */}
          {(isMigrating || totalSteps > 0) && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-700">
                <span>
                  {isMigrating
                    ? `กำลังย้ายข้อมูล (${completedSteps}/${totalSteps} ตาราง)...`
                    : `ดำเนินการครบ ${completedSteps}/${totalSteps} ตาราง`}
                </span>
                <span>{progressPercent}%</span>
              </div>
              <div className="w-full h-2.5 rounded-full bg-slate-100 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-teal-500 to-emerald-500 transition-all duration-300"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
            </div>
          )}

          {/* Summary Banner */}
          {summary && (
            <div
              className={`p-3.5 rounded-xl border flex items-start gap-2.5 text-xs ${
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
              <div>
                <div className="font-bold">
                  {summary.failedTables === 0
                    ? 'ย้ายข้อมูล Total_DB_Logistics เข้า Supabase เรียบร้อยแล้ว!'
                    : `ย้ายข้อมูลสำเร็จ ${summary.succeededTables} ตาราง, ไม่สำเร็จ ${summary.failedTables} ตาราง`}
                </div>
                <p className="mt-0.5 leading-relaxed">
                  นำเข้ารวมทั้งหมด <strong>{summary.totalRows.toLocaleString('th-TH')} รายการ</strong>{' '}
                  ระบบสลับมาใช้ Supabase เป็นหลักและเปิดอัปเดตเรียลไทม์สำหรับงานขนส่งและโลจิสติกส์แล้ว
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            disabled={isMigrating}
            className="px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-100 transition-colors disabled:opacity-50 cursor-pointer"
          >
            {summary ? 'เสร็จสิ้น' : 'ยกเลิก'}
          </button>
          <button
            type="button"
            onClick={() => void handleStartMigration()}
            disabled={isMigrating || selectedTables.length === 0 || !cleanLogisticsId}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold shadow-xs transition-colors disabled:opacity-50 cursor-pointer"
          >
            {isMigrating ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            {isMigrating
              ? 'กำลังย้ายข้อมูล...'
              : summary
                ? 'ซิงค์ซ้ำอีกครั้ง (Upsert)'
                : `เริ่มย้าย ${selectedTables.length} ตารางเข้า Supabase`}
          </button>
        </div>
      </div>
    </div>
  );
};

/* ============================================================================
 * 3. Embeddable Settings Card for Total_DB_Logistics -> Supabase Migration
 * ========================================================================== */

interface LogisticsDbSupabaseSectionProps {
  logisticsSpreadsheetId: string;
  onAfterMigration?: () => Promise<void> | void;
  onShowToast?: (message: string, type?: 'success' | 'error' | 'info') => void;
}

export const LogisticsDbSupabaseSection: React.FC<LogisticsDbSupabaseSectionProps> = ({
  logisticsSpreadsheetId,
  onAfterMigration,
  onShowToast,
}) => {
  const [readyState, setReadyState] = useState<SupabaseLogisticsReadyState | null>(null);
  const [isChecking, setIsChecking] = useState(true);
  const [showSqlModal, setShowSqlModal] = useState(false);
  const [showMigrationModal, setShowMigrationModal] = useState(false);

  const runCheck = useCallback(async (forceRefresh = true) => {
    setIsChecking(true);
    try {
      const st = await checkSupabaseLogisticsReady(forceRefresh);
      setReadyState(st);
    } finally {
      setIsChecking(false);
    }
  }, []);

  useEffect(() => {
    void runCheck(false);
  }, [runCheck]);

  const handleRecheckFromSqlModal = async () => {
    resetSupabaseLogisticsReadyCache();
    const st = await checkSupabaseLogisticsReady(true);
    setReadyState(st);
    if (st.schemaReady) {
      setShowSqlModal(false);
      onShowToast?.(
        'พบครบทั้ง 10 ตาราง Total_DB_Logistics บน Supabase แล้ว! พร้อมย้ายข้อมูลจาก Google Sheets',
        'success'
      );
    } else {
      onShowToast?.(
        st.error || `ยังขาดอีก ${st.missingTables.length} ตาราง กรุณารันสคริปต์ SQL ใน Supabase`,
        'info'
      );
    }
  };

  const handleMigrationComplete = async (summary: LogisticsDbMigrationSummary) => {
    resetSupabaseLogisticsReadyCache();
    await runCheck(true);
    if (summary.failedTables === 0) {
      onShowToast?.(
        `ย้ายข้อมูล Total_DB_Logistics เข้า Supabase สำเร็จ (${summary.totalRows.toLocaleString('th-TH')} รายการ) และเปิดอัปเดตเรียลไทม์แล้ว`,
        'success'
      );
    } else {
      onShowToast?.(
        `ย้ายข้อมูลสำเร็จ ${summary.succeededTables} ตาราง, ไม่สำเร็จ ${summary.failedTables} ตาราง`,
        'info'
      );
    }
    if (onAfterMigration) {
      try {
        await onAfterMigration();
      } catch {
        // Non-fatal refresh error
      }
    }
  };

  const totalRows: number = readyState
    ? (Object.values(readyState.tableCounts) as number[]).reduce<number>(
        (sum, v) => sum + (v > 0 ? v : 0),
        0
      )
    : 0;

  const isPrimaryActive = Boolean(readyState?.activePrimary);
  const isTablesReady = Boolean(readyState?.schemaReady);
  const isConfigured = readyState ? readyState.configured : true;

  return (
    <>
      <div
        className={`rounded-xl border p-4 transition-all ${
          isPrimaryActive
            ? 'bg-emerald-50/70 border-emerald-200'
            : isTablesReady
              ? 'bg-teal-50/70 border-teal-200'
              : 'bg-amber-50/60 border-amber-200'
        }`}
      >
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 shadow-xs ${
                isPrimaryActive
                  ? 'bg-emerald-600 text-white'
                  : isTablesReady
                    ? 'bg-teal-600 text-white'
                    : 'bg-amber-500 text-white'
              }`}
            >
              <Server className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h4 className="text-sm font-bold text-slate-900">
                  Supabase Logistics DB (Total_DB_Logistics · 10 ตาราง)
                </h4>
                {isChecking ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-md bg-white/80 text-slate-600 border border-slate-200">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    กำลังตรวจสอบ...
                  </span>
                ) : isPrimaryActive ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 border border-emerald-200">
                    <Radio className="w-3 h-3" />
                    ใช้งานเป็นฐานข้อมูลหลัก + เรียลไทม์ ({totalRows.toLocaleString('th-TH')} รายการ)
                  </span>
                ) : isTablesReady ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-md bg-teal-100 text-teal-800 border border-teal-200">
                    <CheckCircle2 className="w-3 h-3" />
                    พร้อมย้ายข้อมูลจาก Sheets (10/10 ตาราง)
                  </span>
                ) : !isConfigured ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 border border-rose-200">
                    <AlertTriangle className="w-3 h-3" />
                    ยังไม่ตั้งค่า Supabase Env
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 border border-amber-300">
                    <AlertTriangle className="w-3 h-3" />
                    รอติดตั้งตาราง SQL ({10 - (readyState?.missingTables.length ?? 10)}/10 ตาราง)
                  </span>
                )}
              </div>

              <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                {isPrimaryActive
                  ? 'ระบบบันทึกและดึงข้อมูลรถขนส่ง ซ่อมบำรุง รถจ้าง เรทค่ารถ สลิปโอน เงินประกันรถร่วม และแผนสายวิ่งจาก Supabase โดยตรง พร้อมอัปเดตเรียลไทม์ทุกเครื่อง โดยเก็บ Google Sheets ไว้สำรอง'
                  : isTablesReady
                    ? 'ตารางบน Supabase พร้อมครบทั้ง 10 ตารางแล้ว กดปุ่ม "ย้ายข้อมูลจาก Google Sheets" เพื่อนำเข้าข้อมูลและเปิดใช้งานแบบเรียลไทม์ทันที'
                    : 'ย้ายงานขนส่งและโลจิสติกส์ครบทั้ง 10 แท็บจาก Google Sheets เข้า Supabase PostgreSQL เพื่อความเร็วสูงและอัปเดตสดทุกเครื่อง (ระหว่างยังไม่ติดตั้ง ระบบยังใช้ Sheets ตามปกติ)'}
              </p>

              {/* Compact 10-table live count grid when tables are ready */}
              {isTablesReady && readyState && (
                <div className="mt-2.5 grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                  {LOGISTICS_TABLE_SPECS.map((spec) => {
                    const cnt = readyState.tableCounts[spec.key];
                    return (
                      <div
                        key={spec.key}
                        className="px-2.5 py-1.5 rounded-lg bg-white/85 border border-slate-200/80 flex items-center justify-between gap-1.5"
                      >
                        <span className="text-[11px] text-slate-600 truncate">
                          {spec.sheetsTabLabel}
                        </span>
                        <span className="text-[11px] font-bold text-slate-900 tabular-nums shrink-0">
                          {cnt >= 0 ? cnt.toLocaleString('th-TH') : '—'}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void runCheck(true)}
              disabled={isChecking}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 transition-colors disabled:opacity-50 cursor-pointer"
              title="ตรวจสอบสถานะตารางบน Supabase"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isChecking ? 'animate-spin' : ''}`} />
              รีเฟรช
            </button>

            <button
              type="button"
              onClick={() => setShowSqlModal(true)}
              disabled={!isConfigured}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer ${
                !isTablesReady
                  ? 'bg-amber-600 hover:bg-amber-700 text-white shadow-xs'
                  : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Code className="w-3.5 h-3.5" />
              {!isTablesReady ? 'ติดตั้งตาราง SQL (10 ตาราง)' : 'ดูสคริปต์ SQL'}
            </button>

            {isTablesReady && (
              <button
                type="button"
                onClick={() => setShowMigrationModal(true)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold shadow-xs transition-colors cursor-pointer ${
                  isPrimaryActive
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    : 'bg-teal-600 hover:bg-teal-700 text-white'
                }`}
              >
                <ArrowRightLeft className="w-3.5 h-3.5" />
                {isPrimaryActive ? 'ซิงค์จาก Sheets อีกครั้ง' : 'ย้ายข้อมูลจาก Google Sheets'}
              </button>
            )}
          </div>
        </div>
      </div>

      <LogisticsDbSqlSetupModal
        isOpen={showSqlModal}
        onClose={() => setShowSqlModal(false)}
        onRecheck={handleRecheckFromSqlModal}
        isChecking={isChecking}
        missingTables={readyState?.missingTables || []}
      />

      <LogisticsDbSheetsMigrationModal
        isOpen={showMigrationModal}
        onClose={() => setShowMigrationModal(false)}
        logisticsSpreadsheetId={logisticsSpreadsheetId}
        onMigrationComplete={handleMigrationComplete}
      />
    </>
  );
};
