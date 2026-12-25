import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Code,
  Copy,
  Database,
  Loader2,
  Radio,
  RefreshCw,
  Server,
  UploadCloud,
  X,
} from 'lucide-react';
import {
  CASHVAN_DB_SCHEMA_SQL,
  CASHVAN_TABLE_NAMES,
  type CashvanTableStatus,
  migrateCashvanDataToDedicatedTables,
  probeCashvanTableStatus,
} from '../services/cashvanService';
import { copyTextSafe } from '../utils/commonHelpers';

const CASHVAN_TABLE_SPECS: Array<{ key: string; label: string }> = [
  { key: CASHVAN_TABLE_NAMES.trips, label: 'รอบวิ่งรายวัน' },
  { key: CASHVAN_TABLE_NAMES.loads, label: 'ใบเบิกสินค้าขึ้นรถ' },
  { key: CASHVAN_TABLE_NAMES.sales, label: 'บิลขายหน้ารถ (POS)' },
  { key: CASHVAN_TABLE_NAMES.returns, label: 'ใบส่งคืนคลัง / ปิดรอบ' },
  { key: CASHVAN_TABLE_NAMES.promotions, label: 'เซ็ตโปรโมชั่น' },
];

interface CashvanDbSupabaseSectionProps {
  onAfterMigration?: () => Promise<void> | void;
  onShowToast?: (type: 'success' | 'error' | 'info', title: string, message: string) => void;
}

export const CashvanDbSupabaseSection: React.FC<CashvanDbSupabaseSectionProps> = ({
  onAfterMigration,
  onShowToast,
}) => {
  const [tableStatus, setTableStatus] = useState<CashvanTableStatus | null>(null);
  const [isChecking, setIsChecking] = useState(true);
  const [isMigrating, setIsMigrating] = useState(false);
  const [showSqlModal, setShowSqlModal] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);
  const [migrationReport, setMigrationReport] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const runCheck = useCallback(
    async (notify = false) => {
      setIsChecking(true);
      try {
        const status = await probeCashvanTableStatus();
        setTableStatus(status);
        if (notify) {
          if (status.mode === 'dedicated_tables') {
            onShowToast?.(
              'success',
              'ตารางฐานข้อมูล Cashvan ทั้ง 5 ตารางพร้อมใช้งานแล้ว',
              'ระบบสลับไปบันทึกลงตารางเฉพาะพร้อมอัปเดตเรียลไทม์อัตโนมัติ'
            );
          } else if (status.mode === 'local_only') {
            onShowToast?.(
              'info',
              'ยังไม่ได้เชื่อมต่อ Supabase',
              'กรุณาตรวจสอบการตั้งค่า Supabase Environment ก่อนติดตั้งตาราง'
            );
          } else {
            onShowToast?.(
              'info',
              `พบตาราง Cashvan แล้ว ${status.readyTables.length}/5 ตาราง`,
              status.missingTables.length > 0
                ? `ยังขาด: ${status.missingTables.join(', ')}`
                : 'กรุณารันสคริปต์ SQL ใน Supabase SQL Editor'
            );
          }
        }
        return status;
      } finally {
        setIsChecking(false);
      }
    },
    [onShowToast]
  );

  useEffect(() => {
    void runCheck(false);
  }, [runCheck]);

  const handleCopySql = async () => {
    const ok = await copyTextSafe(CASHVAN_DB_SCHEMA_SQL);
    if (ok) {
      setCopiedSql(true);
      onShowToast?.(
        'success',
        'คัดลอกสคริปต์ SQL แล้ว',
        'นำไปวางใน Supabase → SQL Editor แล้วกด Run ได้เลย'
      );
      window.setTimeout(() => setCopiedSql(false), 2500);
    } else {
      onShowToast?.('error', 'คัดลอกไม่สำเร็จ', 'กรุณาเลือกข้อความ SQL ด้านล่างแล้วคัดลอกด้วยตนเอง');
    }
  };

  const handleRecheckFromModal = async () => {
    const status = await runCheck(true);
    if (status?.mode === 'dedicated_tables') {
      setShowSqlModal(false);
    }
  };

  const handleMigrateData = async () => {
    setIsMigrating(true);
    setMigrationReport(null);
    try {
      const res = await migrateCashvanDataToDedicatedTables();
      if (!res.ok) {
        const msg = res.error || 'ย้ายข้อมูลไม่สำเร็จ';
        setMigrationReport({ ok: false, message: msg });
        onShowToast?.('error', 'ย้ายข้อมูล Cashvan ไม่สำเร็จ', msg);
        return;
      }

      await runCheck(false);
      const summary =
        res.totalMigrated > 0
          ? `ย้ายข้อมูลเข้า 5 ตารางสำเร็จรวม ${res.totalMigrated.toLocaleString('th-TH')} รายการ (รอบวิ่ง ${res.counts.trips}, ใบเบิก ${res.counts.loads}, บิลขาย ${res.counts.sales}, ใบคืนคลัง ${res.counts.returns}, โปรโมชั่น ${res.counts.promotions})`
          : 'ตรวจสอบเรียบร้อย — ตารางทั้ง 5 พร้อมใช้งาน (ยังไม่มีข้อมูลเดิมที่ต้องย้าย)';

      setMigrationReport({ ok: true, message: summary });
      onShowToast?.('success', 'ย้ายข้อมูล Cashvan เรียบร้อย', summary);

      if (onAfterMigration) {
        try {
          await onAfterMigration();
        } catch {
          // Non-fatal refresh error
        }
      }
    } finally {
      setIsMigrating(false);
    }
  };

  const isDedicatedReady = tableStatus?.mode === 'dedicated_tables';
  const isConfigured = tableStatus ? tableStatus.mode !== 'local_only' : true;
  const readyCount = tableStatus?.readyTables.length ?? 0;

  return (
    <>
      <div
        className={`rounded-xl border p-4 transition-all ${
          isDedicatedReady
            ? 'bg-emerald-50/70 border-emerald-200'
            : 'bg-amber-50/60 border-amber-200'
        }`}
      >
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 shadow-xs ${
                isDedicatedReady ? 'bg-emerald-600 text-white' : 'bg-amber-500 text-white'
              }`}
            >
              <Server className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h4 className="text-sm font-bold text-slate-900">
                  Supabase Cashvan DB (หน่วยรถขายเงินสด · 5 ตาราง)
                </h4>
                {isChecking ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-md bg-white/80 text-slate-600 border border-slate-200">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    กำลังตรวจสอบ...
                  </span>
                ) : isDedicatedReady ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 border border-emerald-200">
                    <Radio className="w-3 h-3" />
                    ใช้งาน 5 ตารางเฉพาะ + เรียลไทม์ (5/5 ตาราง)
                  </span>
                ) : !isConfigured ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 border border-rose-200">
                    <AlertTriangle className="w-3 h-3" />
                    ยังไม่ตั้งค่า Supabase Env
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 border border-amber-300">
                    <AlertTriangle className="w-3 h-3" />
                    รอติดตั้งตาราง SQL ({readyCount}/5 ตาราง)
                  </span>
                )}
              </div>

              <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                {isDedicatedReady
                  ? 'ระบบหน่วยรถขายเงินสดบันทึกข้อมูลแยกรายแถวลง 5 ตารางเฉพาะบน Supabase พร้อม Index, RLS และ Realtime Sync รองรับการใช้งานระยะยาว'
                  : 'แยกฐานข้อมูลหน่วยรถขายเงินสด (รอบวิ่ง, ใบเบิกขึ้นรถ, บิลขายหน้ารถ, ใบคืนคลัง, เซ็ตโปรโมชั่น) ออกเป็น 5 ตารางเฉพาะบน Supabase (ระหว่างยังไม่ติดตั้ง ระบบจะใช้โหมดสำรองอัตโนมัติ)'}
              </p>

              {/* 5-table status grid */}
              <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
                {CASHVAN_TABLE_SPECS.map((spec) => {
                  const ready = tableStatus?.readyTables.includes(spec.key) ?? false;
                  return (
                    <div
                      key={spec.key}
                      className="px-2.5 py-1.5 rounded-lg bg-white/85 border border-slate-200/80 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-[11px] font-mono font-semibold text-slate-800 truncate">
                          {spec.key}
                        </div>
                        <div className="text-[10px] text-slate-500 truncate">{spec.label}</div>
                      </div>
                      <span
                        className={`text-[10px] font-bold shrink-0 ${
                          ready ? 'text-emerald-700' : 'text-amber-600'
                        }`}
                      >
                        {ready ? 'พร้อม' : 'ยังไม่สร้าง'}
                      </span>
                    </div>
                  );
                })}
              </div>

              {migrationReport && (
                <div
                  className={`mt-2.5 rounded-lg px-3 py-2 text-xs border ${
                    migrationReport.ok
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-rose-50 border-rose-200 text-rose-800'
                  }`}
                >
                  {migrationReport.message}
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
              title="ตรวจสอบสถานะ 5 ตาราง Cashvan บน Supabase"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isChecking ? 'animate-spin' : ''}`} />
              รีเฟรช
            </button>

            <button
              type="button"
              onClick={() => {
                setCopiedSql(false);
                setShowSqlModal(true);
              }}
              disabled={!isConfigured}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer ${
                !isDedicatedReady
                  ? 'bg-amber-600 hover:bg-amber-700 text-white shadow-xs'
                  : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Code className="w-3.5 h-3.5" />
              {!isDedicatedReady ? 'ติดตั้งตาราง SQL (5 ตาราง)' : 'ดูสคริปต์ SQL'}
            </button>

            {isDedicatedReady && (
              <button
                type="button"
                onClick={() => void handleMigrateData()}
                disabled={isMigrating}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs transition-colors disabled:opacity-50 cursor-pointer"
              >
                {isMigrating ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <UploadCloud className="w-3.5 h-3.5" />
                )}
                {isMigrating ? 'กำลังย้ายข้อมูล...' : 'ย้ายข้อมูลเดิมเข้าตารางใหม่'}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* SQL Setup Modal */}
      {showSqlModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
            {/* Header */}
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-gradient-to-r from-blue-50 to-slate-50">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-[#12376A] text-white flex items-center justify-center shrink-0 shadow-xs">
                  <Database className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-base font-bold text-slate-900 truncate">
                    ติดตั้งตารางฐานข้อมูลหน่วยรถขายเงินสด (Cashvan · 5 ตาราง)
                  </h3>
                  <p className="text-xs text-slate-600">
                    สร้างครบ 5 ตารางเฉพาะ + Index + RLS + Realtime Sync (รันซ้ำได้ปลอดภัยแบบ Idempotent)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowSqlModal(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-white/80 hover:text-slate-700 transition-colors cursor-pointer"
                aria-label="ปิดหน้าต่าง"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Body */}
            <div className="p-5 space-y-4 overflow-y-auto flex-1">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                  <div className="text-[11px] font-bold text-[#12376A] mb-1">ขั้นตอนที่ 1</div>
                  <p className="text-xs text-slate-700 leading-relaxed">
                    กดปุ่ม <strong>คัดลอกสคริปต์ SQL</strong> ด้านล่าง
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                  <div className="text-[11px] font-bold text-[#12376A] mb-1">ขั้นตอนที่ 2</div>
                  <p className="text-xs text-slate-700 leading-relaxed">
                    ไปที่ <strong>Supabase Dashboard → SQL Editor</strong> วางสคริปต์แล้วกด <strong>Run</strong>
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                  <div className="text-[11px] font-bold text-[#12376A] mb-1">ขั้นตอนที่ 3</div>
                  <p className="text-xs text-slate-700 leading-relaxed">
                    กลับมากด <strong>ตรวจสอบการเชื่อมต่ออีกครั้ง</strong> แล้วกดย้ายข้อมูลเดิม (ถ้ามี)
                  </p>
                </div>
              </div>

              {tableStatus && tableStatus.missingTables.length > 0 && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-2.5 text-xs text-amber-900">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-bold">
                      ตารางที่ยังไม่พบ ({tableStatus.missingTables.length} ตาราง):{' '}
                    </span>
                    <span className="font-mono text-[11px]">
                      {tableStatus.missingTables.join(', ')}
                    </span>
                  </div>
                </div>
              )}

              {tableStatus?.mode === 'dedicated_tables' && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center gap-2 text-xs text-emerald-800 font-medium">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>ตรวจพบตารางครบทั้ง 5 ตารางบน Supabase พร้อมใช้งานระยะยาวแล้ว</span>
                </div>
              )}

              {/* SQL Code Box */}
              <div className="rounded-xl border border-slate-200 overflow-hidden bg-slate-950">
                <div className="px-3.5 py-2 bg-slate-900 border-b border-slate-800 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs text-slate-300 font-mono">
                    <Code className="w-3.5 h-3.5 text-sky-400" />
                    <span>cashvan_schema.sql (5 Tables + Indexes + Realtime)</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopySql()}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                      copiedSql
                        ? 'bg-emerald-600 text-white'
                        : 'bg-[#1D5297] hover:bg-[#12376A] text-white'
                    }`}
                  >
                    {copiedSql ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedSql ? 'คัดลอกแล้ว!' : 'คัดลอกสคริปต์ SQL'}
                  </button>
                </div>
                <pre className="p-4 text-[11px] leading-relaxed text-slate-200 font-mono overflow-x-auto max-h-80 select-all">
                  {CASHVAN_DB_SCHEMA_SQL}
                </pre>
              </div>
            </div>

            {/* Footer */}
            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setShowSqlModal(false)}
                className="px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-100 transition-colors cursor-pointer"
              >
                ปิด
              </button>
              <button
                type="button"
                onClick={() => void handleRecheckFromModal()}
                disabled={isChecking}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#12376A] hover:bg-[#0D2B54] text-white text-xs font-semibold shadow-xs transition-colors disabled:opacity-60 cursor-pointer"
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
      )}
    </>
  );
};
