import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  History,
  RefreshCw,
  Search,
  Filter,
  Eye,
  X,
  CheckCircle2,
  AlertTriangle,
  Calendar,
  User,
  Monitor,
  Smartphone,
  Settings,
  ArrowRight,
  CloudUpload,
  FileSpreadsheet,
  Shield,
  RotateCcw,
  Loader2,
  Database,
  Radio,
  PauseCircle,
  FolderSync,
  Clock,
  Terminal,
} from 'lucide-react';
import type {
  AuditLogAction,
  AuditLogEntry,
  AuditLogFieldChange,
  AuditLogModule,
  RoleDefinition,
  SheetsConfig,
  StaffUser,
} from '../types';
import {
  fetchAuditLogsFromSheet,
  getAuditLogTabName,
  getBangkokMonthKey,
  listAuditLogMonthsFromSheet,
  resolveDomainSpreadsheetId,
} from '../services/googleSheets';
import {
  flushAuditLogQueue,
  getLocalRecentAuditLogs,
  getPendingAuditLogCount,
  logAuditEvent,
} from '../services/auditLogger';
import { isSupabaseConfigured } from '../services/supabaseClient';
import {
  checkSupabaseAuditLogsReady,
  fetchAuditLogsFromSupabase,
  getSixMonthRetentionSummaryFromSupabase,
  listAuditLogMonthsFromSupabase,
  SixMonthRetentionSummary,
  subscribeAuditLogsRealtime,
  SupabaseAuditReadyState,
} from '../services/auditLogSupabaseService';
import { getRoleShortDisplayName } from '../services/permissions';
import {
  ACTION_META,
  AUDIT_EXCEL_COL_WIDTHS,
  AuditLogRetentionModal,
  AuditLogSheetsMigrationModal,
  AuditLogSqlSetupModal,
  buildAuditLogExcelRows,
  FIELD_LABEL_TH,
  formatAuditFieldValue,
  formatBangkokTimestamp,
  formatMonthKeyThai,
  formatThaiDateFromIsoDate,
  MODULE_META,
} from './AuditLogMigrationModals';

interface AuditLogViewProps {
  sheetsConfig: SheetsConfig;
  currentUser: StaffUser;
  roleList: RoleDefinition[];
  onShowToast?: (type: 'success' | 'error' | 'info', title: string, message: string) => void;
  onOpenSettings?: () => void;
}

export const AuditLogView: React.FC<AuditLogViewProps> = ({
  sheetsConfig,
  currentUser,
  roleList,
  onShowToast,
  onOpenSettings,
}) => {
  const currentMonthKey = useMemo(() => getBangkokMonthKey(), []);
  const auditSpreadsheetId = useMemo(
    () => resolveDomainSpreadsheetId(sheetsConfig, 'auditLog'),
    [sheetsConfig]
  );
  const isUsingDedicatedSheet = Boolean(
    sheetsConfig?.auditLogSpreadsheetId &&
      sheetsConfig.auditLogSpreadsheetId.trim() !== '' &&
      sheetsConfig.auditLogSpreadsheetId.trim() !== (sheetsConfig.spreadsheetId || '').trim()
  );

  // Supabase storage readiness, Live Realtime, and 6-month retention state
  const [sbReady, setSbReady] = useState<SupabaseAuditReadyState>({
    configured: isSupabaseConfigured,
    ready: false,
    missingTable: false,
  });
  const [hasCheckedSupabase, setHasCheckedSupabase] = useState<boolean>(!isSupabaseConfigured);
  const [isCheckingSupabase, setIsCheckingSupabase] = useState<boolean>(false);
  const [isLiveEnabled, setIsLiveEnabled] = useState<boolean>(true);
  const [liveStatus, setLiveStatus] = useState<'connected' | 'disconnected'>('disconnected');
  const [recentLiveIds, setRecentLiveIds] = useState<Set<string>>(new Set());
  const [hasMoreServerRows, setHasMoreServerRows] = useState<boolean>(false);

  const [retentionSummary, setRetentionSummary] = useState<SixMonthRetentionSummary | null>(null);
  const [isLoadingRetention, setIsLoadingRetention] = useState<boolean>(false);

  // Modals
  const [isSqlModalOpen, setIsSqlModalOpen] = useState<boolean>(false);
  const [isMigrationModalOpen, setIsMigrationModalOpen] = useState<boolean>(false);
  const [isRetentionModalOpen, setIsRetentionModalOpen] = useState<boolean>(false);

  const [selectedMonth, setSelectedMonth] = useState<string>(currentMonthKey);
  const [availableMonths, setAvailableMonths] = useState<string[]>([currentMonthKey]);
  const [logs, setLogs] = useState<AuditLogEntry[]>(() => getLocalRecentAuditLogs(currentMonthKey));
  const [knownActors, setKnownActors] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isFlushing, setIsFlushing] = useState<boolean>(false);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [pendingCount, setPendingCount] = useState<number>(() => getPendingAuditLogCount());
  const [lastSyncedAt, setLastSyncedAt] = useState<string>('');

  // Filters
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [debouncedSearch, setDebouncedSearch] = useState<string>('');
  const [moduleFilter, setModuleFilter] = useState<string>('all');
  const [actionFilter, setActionFilter] = useState<string>('all');
  const [actorFilter, setActorFilter] = useState<string>('all');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [visibleLimit, setVisibleLimit] = useState<number>(100);

  // Detail / Diff Modal
  const [selectedEntry, setSelectedEntry] = useState<AuditLogEntry | null>(null);
  const liveHighlightTimersRef = useRef<number[]>([]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchQuery.trim());
    }, 500);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    return () => {
      for (const t of liveHighlightTimersRef.current) {
        window.clearTimeout(t);
      }
      liveHighlightTimersRef.current = [];
    };
  }, []);

  const refreshRetentionSummary = useCallback(async () => {
    if (!isSupabaseConfigured) return;
    setIsLoadingRetention(true);
    try {
      const summary = await getSixMonthRetentionSummaryFromSupabase();
      setRetentionSummary(summary);
    } catch (err) {
      console.warn('[AuditLogView] Retention check failed:', err);
    } finally {
      setIsLoadingRetention(false);
    }
  }, []);

  const checkSupabaseStatus = useCallback(async (showFeedback = false) => {
    if (!isSupabaseConfigured) {
      setSbReady({ configured: false, ready: false, missingTable: false });
      setHasCheckedSupabase(true);
      return false;
    }
    setIsCheckingSupabase(true);
    try {
      const state = await checkSupabaseAuditLogsReady(showFeedback);
      setSbReady(state);
      setHasCheckedSupabase(true);
      if (state.ready) {
        void refreshRetentionSummary();
        if (showFeedback) {
          setIsSqlModalOpen(false);
          onShowToast?.(
            'success',
            'เชื่อมต่อ Supabase Audit Log สำเร็จ',
            'ตาราง public.audit_logs พร้อมใช้งานแล้ว ระบบจะบันทึกและค้นหาข้ามเดือนผ่าน Supabase อัตโนมัติ'
          );
        }
      } else if (showFeedback) {
        onShowToast?.(
          'info',
          'ยังไม่พบตาราง public.audit_logs',
          state.error || 'กรุณารันสคริปต์ SQL ใน Supabase SQL Editor แล้วกดตรวจสอบอีกครั้ง'
        );
      }
      return state.ready;
    } finally {
      setIsCheckingSupabase(false);
    }
  }, [onShowToast, refreshRetentionSummary]);

  useEffect(() => {
    void checkSupabaseStatus(false);
  }, [checkSupabaseStatus]);

  const mergeWithLocalRecent = useCallback((remote: AuditLogEntry[], monthKey: string): AuditLogEntry[] => {
    const local = monthKey === 'all' ? getLocalRecentAuditLogs() : getLocalRecentAuditLogs(monthKey);
    const byId = new Map<string, AuditLogEntry>();
    for (const item of remote) {
      if (item?.logId) byId.set(item.logId, item);
    }
    for (const item of local) {
      if (item?.logId && !byId.has(item.logId)) {
        byId.set(item.logId, item);
      }
    }
    return Array.from(byId.values()).sort((a, b) =>
      (b.timestamp || '').localeCompare(a.timestamp || '')
    );
  }, []);

  const mergeKnownActors = useCallback((entries: AuditLogEntry[]) => {
    setKnownActors((prev) => {
      const set = new Set<string>(prev);
      let changed = false;
      for (const e of entries) {
        if (e.actorName && !set.has(e.actorName)) {
          set.add(e.actorName);
          changed = true;
        }
      }
      return changed ? Array.from(set).sort((a, b) => a.localeCompare(b, 'th')) : prev;
    });
  }, []);

  const loadMonthListAndLogs = useCallback(
    async (
      monthKeyToLoad: string,
      options?: { flushFirst?: boolean; silent?: boolean }
    ) => {
      if (!hasCheckedSupabase) return;
      setIsLoading(true);
      try {
        if (options?.flushFirst && getPendingAuditLogCount() > 0 && (sbReady.ready || auditSpreadsheetId)) {
          await flushAuditLogQueue(auditSpreadsheetId);
        }
        setPendingCount(getPendingAuditLogCount());

        // 1. Primary path: Supabase (`public.audit_logs`)
        if (sbReady.ready) {
          const [monthsFromSb, queryRes] = await Promise.all([
            listAuditLogMonthsFromSupabase(Boolean(options?.flushFirst)),
            fetchAuditLogsFromSupabase({
              monthKey: monthKeyToLoad,
              module: moduleFilter,
              action: actionFilter,
              actorName: actorFilter,
              startDate,
              endDate,
              searchQuery: debouncedSearch,
              limit: 300,
            }),
          ]);

          if (queryRes.missingTable) {
            setSbReady({
              configured: true,
              ready: false,
              missingTable: true,
              error: 'ไม่พบตาราง public.audit_logs บน Supabase',
            });
            return;
          }

          const monthSet = new Set<string>([currentMonthKey, ...monthsFromSb]);
          if (monthKeyToLoad !== 'all') monthSet.add(monthKeyToLoad);
          setAvailableMonths(Array.from(monthSet).sort((a, b) => b.localeCompare(a)));

          const merged = mergeWithLocalRecent(queryRes.entries, monthKeyToLoad);
          setLogs(merged);
          setHasMoreServerRows(queryRes.hasMore);
          mergeKnownActors(merged);
          setLastSyncedAt(new Date().toISOString());
          return;
        }

        // 2. Fallback path: Google Sheets (only when Supabase is not configured or table not created yet)
        const effectiveSheetMonth = monthKeyToLoad === 'all' ? currentMonthKey : monthKeyToLoad;
        setHasMoreServerRows(false);

        if (!auditSpreadsheetId) {
          const localOnly = getLocalRecentAuditLogs(effectiveSheetMonth);
          setLogs(localOnly);
          mergeKnownActors(localOnly);
          const localMonths = new Set<string>([currentMonthKey, effectiveSheetMonth]);
          for (const e of getLocalRecentAuditLogs()) {
            if (e.monthKey) localMonths.add(e.monthKey);
          }
          setAvailableMonths(Array.from(localMonths).sort((a, b) => b.localeCompare(a)));
          return;
        }

        const [monthsFromSheet, entriesFromSheet] = await Promise.all([
          listAuditLogMonthsFromSheet(auditSpreadsheetId),
          fetchAuditLogsFromSheet(auditSpreadsheetId, effectiveSheetMonth),
        ]);

        const monthSet = new Set<string>([currentMonthKey, effectiveSheetMonth, ...monthsFromSheet]);
        setAvailableMonths(Array.from(monthSet).sort((a, b) => b.localeCompare(a)));

        const merged = mergeWithLocalRecent(entriesFromSheet, effectiveSheetMonth);
        setLogs(merged);
        mergeKnownActors(merged);
        setLastSyncedAt(new Date().toISOString());
      } catch (err: any) {
        console.warn('[AuditLogView] Load failed:', err);
        setLogs(getLocalRecentAuditLogs(monthKeyToLoad === 'all' ? undefined : monthKeyToLoad));
        if (!options?.silent) {
          onShowToast?.(
            'error',
            sbReady.ready ? 'โหลดประวัติจาก Supabase ไม่สำเร็จ' : 'โหลดประวัติจาก Google Sheets ไม่สำเร็จ',
            err?.message || 'แสดงข้อมูลล่าสุดจากแคชในเครื่องชั่วคราว'
          );
        }
      } finally {
        setIsLoading(false);
        setPendingCount(getPendingAuditLogCount());
      }
    },
    [
      hasCheckedSupabase,
      sbReady.ready,
      auditSpreadsheetId,
      currentMonthKey,
      moduleFilter,
      actionFilter,
      actorFilter,
      startDate,
      endDate,
      debouncedSearch,
      mergeWithLocalRecent,
      mergeKnownActors,
      onShowToast,
    ]
  );

  const didInitialFlushRef = useRef<boolean>(false);
  useEffect(() => {
    if (!hasCheckedSupabase) return;
    const shouldFlush = !didInitialFlushRef.current;
    didInitialFlushRef.current = true;
    void loadMonthListAndLogs(selectedMonth, { flushFirst: shouldFlush, silent: true });
  }, [hasCheckedSupabase, selectedMonth, loadMonthListAndLogs]);

  // Live Realtime subscription when Supabase is ready & Live toggle is ON
  useEffect(() => {
    if (!sbReady.ready || !isLiveEnabled) {
      setLiveStatus('disconnected');
      return;
    }

    const unsubscribe = subscribeAuditLogsRealtime(
      (incoming) => {
        if (incoming.monthKey) {
          setAvailableMonths((prev) =>
            prev.includes(incoming.monthKey)
              ? prev
              : [...prev, incoming.monthKey].sort((a, b) => b.localeCompare(a))
          );
        }
        if (incoming.actorName) {
          mergeKnownActors([incoming]);
        }

        if (selectedMonth !== 'all' && incoming.monthKey !== selectedMonth) {
          return;
        }

        setLogs((prev) => {
          if (prev.some((item) => item.logId === incoming.logId)) {
            return prev;
          }
          return [incoming, ...prev];
        });
        setLastSyncedAt(new Date().toISOString());

        setRecentLiveIds((prev) => {
          const next = new Set(prev);
          next.add(incoming.logId);
          return next;
        });
        const t = window.setTimeout(() => {
          setRecentLiveIds((prev) => {
            if (!prev.has(incoming.logId)) return prev;
            const next = new Set(prev);
            next.delete(incoming.logId);
            return next;
          });
        }, 4000);
        liveHighlightTimersRef.current.push(t);
      },
      (status) => {
        setLiveStatus(status);
      }
    );

    return () => {
      unsubscribe();
    };
  }, [sbReady.ready, isLiveEnabled, selectedMonth, mergeKnownActors]);

  // Refresh pending queue indicator periodically
  useEffect(() => {
    const timer = window.setInterval(() => {
      setPendingCount(getPendingAuditLogCount());
    }, 3000);
    return () => window.clearInterval(timer);
  }, []);

  const handleManualFlush = async () => {
    if (!sbReady.ready && !auditSpreadsheetId) {
      onShowToast?.('info', 'ยังไม่ได้เชื่อมต่อฐานข้อมูล', 'กรุณาติดตั้งตาราง Supabase หรือตั้งค่า Google Sheets');
      return;
    }
    setIsFlushing(true);
    try {
      const res = await flushAuditLogQueue(auditSpreadsheetId);
      setPendingCount(res.remaining);
      if (res.flushed > 0) {
        const targetLabel = res.destination === 'supabase' ? 'Supabase' : 'Google Sheets';
        onShowToast?.(
          'success',
          `ซิงค์ประวัติขึ้น ${targetLabel} แล้ว`,
          `ส่งประวัติการทำงาน ${res.flushed} รายการเรียบร้อย`
        );
        await loadMonthListAndLogs(selectedMonth, { flushFirst: false, silent: true });
      } else {
        onShowToast?.('info', 'ไม่มีรายการค้างส่ง', 'ข้อมูลประวัติทั้งหมดถูกซิงค์เรียบร้อยแล้ว');
      }
    } finally {
      setIsFlushing(false);
    }
  };

  // Distinct actors for filter dropdown (union of fetched logs and knownActors so options stay selectable)
  const actorOptions = useMemo(() => {
    const set = new Set<string>(knownActors);
    for (const item of logs) {
      if (item.actorName) set.add(item.actorName);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'th'));
  }, [logs, knownActors]);

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return logs.filter((entry) => {
      if (moduleFilter !== 'all' && entry.module !== moduleFilter) return false;
      if (actionFilter !== 'all' && entry.action !== actionFilter) return false;
      if (actorFilter !== 'all' && entry.actorName !== actorFilter) return false;

      if (startDate || endDate) {
        const { dateIso } = formatBangkokTimestamp(entry.timestamp);
        if (startDate && dateIso && dateIso < startDate) return false;
        if (endDate && dateIso && dateIso > endDate) return false;
      }

      if (!q) return true;
      const haystack = [
        entry.logId,
        entry.actorName,
        entry.actorRole,
        entry.module,
        entry.action,
        entry.entityType,
        entry.entityId,
        entry.entityLabel,
        entry.summary,
        entry.source || '',
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [logs, moduleFilter, actionFilter, actorFilter, startDate, endDate, searchQuery]);

  const visibleLogs = useMemo(
    () => filteredLogs.slice(0, visibleLimit),
    [filteredLogs, visibleLimit]
  );

  // KPI counters for current filtered set
  const stats = useMemo(() => {
    let updates = 0;
    let deletes = 0;
    let printsExports = 0;
    for (const e of filteredLogs) {
      if (e.action === 'UPDATE' || e.action === 'STATUS_CHANGE' || e.action === 'TRANSFER') {
        updates++;
      } else if (e.action === 'DELETE') {
        deletes++;
      } else if (e.action === 'PRINT' || e.action === 'EXPORT') {
        printsExports++;
      }
    }
    return {
      total: filteredLogs.length,
      updates,
      deletes,
      printsExports,
    };
  }, [filteredLogs]);

  const hasActiveFilters =
    moduleFilter !== 'all' ||
    actionFilter !== 'all' ||
    actorFilter !== 'all' ||
    Boolean(startDate) ||
    Boolean(endDate) ||
    Boolean(searchQuery.trim());

  const handleResetFilters = () => {
    setModuleFilter('all');
    setActionFilter('all');
    setActorFilter('all');
    setStartDate('');
    setEndDate('');
    setSearchQuery('');
    setVisibleLimit(100);
  };

  const handleExportExcel = async () => {
    if (isExporting) return;
    if (filteredLogs.length === 0) {
      onShowToast?.('info', 'ไม่มีข้อมูลสำหรับส่งออก', 'ไม่พบประวัติการใช้งานตามเงื่อนไขที่เลือก');
      return;
    }
    setIsExporting(true);
    try {
      const XLSX = await import('xlsx');
      const rows = buildAuditLogExcelRows(filteredLogs, roleList);
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.json_to_sheet(rows);
      ws['!cols'] = AUDIT_EXCEL_COL_WIDTHS;

      const sheetName =
        selectedMonth === 'all'
          ? 'AuditLog_AllMonths'
          : getAuditLogTabName(selectedMonth).slice(0, 31);
      const filename =
        selectedMonth === 'all'
          ? 'AuditLog_AllMonths.xlsx'
          : `AuditLog_${selectedMonth}.xlsx`;

      XLSX.utils.book_append_sheet(wb, ws, sheetName);
      XLSX.writeFile(wb, filename);

      logAuditEvent({
        module: 'system',
        action: 'EXPORT',
        entityType: 'audit_log',
        entityId: selectedMonth,
        entityLabel: sheetName,
        summary: `ส่งออกไฟล์ Excel ประวัติการใช้งาน ${formatMonthKeyThai(selectedMonth)} (${filteredLogs.length} รายการ)`,
        source: 'AuditLogView',
      });

      onShowToast?.('success', 'ส่งออกไฟล์ Excel สำเร็จ', `ดาวน์โหลด ${filename} (${filteredLogs.length} รายการ)`);
    } catch (err: any) {
      onShowToast?.('error', 'ส่งออกไฟล์ไม่สำเร็จ', err?.message || 'เกิดข้อผิดพลาดขณะสร้างไฟล์ Excel');
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="space-y-5 pb-10">
      {/* Supabase One-Time SQL Setup Banner (shown only when Supabase is configured but table is missing) */}
      {sbReady.configured && sbReady.missingTable && (
        <div className="bg-gradient-to-r from-emerald-50 via-teal-50/70 to-blue-50/70 rounded-2xl border border-emerald-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
              <Terminal className="w-4 h-4" />
            </div>
            <div>
              <p className="text-xs sm:text-sm font-bold text-emerald-950">
                พร้อมย้ายฐานข้อมูล Audit Log ขึ้น Supabase แล้ว (เหลือขั้นตอนรัน SQL 1 ครั้ง)
              </p>
              <p className="text-[11px] sm:text-xs text-emerald-800 mt-0.5">
                กดคัดลอกสคริปต์ SQL ไปรันใน Supabase SQL Editor เพียงครั้งเดียว เพื่อเปิดใช้งานการค้นหาข้ามเดือน, Live เรียลไทม์ และการย้ายข้อมูลเก่าจาก Google Sheets
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setIsSqlModalOpen(true)}
              className="h-9 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
            >
              <Database className="w-3.5 h-3.5" />
              <span>ติดตั้งตาราง Supabase (คัดลอก SQL)</span>
            </button>
            <button
              type="button"
              onClick={() => void checkSupabaseStatus(true)}
              disabled={isCheckingSupabase}
              className="h-9 px-3 rounded-xl border border-emerald-300 bg-white hover:bg-emerald-50 text-emerald-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isCheckingSupabase ? 'animate-spin' : ''}`} />
              <span>ตรวจสอบอีกครั้ง</span>
            </button>
          </div>
        </div>
      )}

      {/* 6-Month Retention Notice Banner */}
      {sbReady.ready && retentionSummary && retentionSummary.oldCount > 0 && (
        <div className="bg-amber-50/90 rounded-2xl border border-amber-200 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-start gap-2.5 text-amber-950">
            <Clock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <p className="text-xs leading-relaxed">
              พบข้อมูล Audit Log เก่ากว่า 6 เดือน (ก่อนวันที่{' '}
              <strong>{formatThaiDateFromIsoDate(retentionSummary.cutoffDateIso)}</strong>) จำนวน{' '}
              <strong>{retentionSummary.oldCount.toLocaleString('th-TH')} รายการ</strong>{' '}
              แนะนำให้ส่งออกไฟล์ Excel สำรองก่อนล้างพื้นที่บน Supabase
            </p>
          </div>
          <button
            type="button"
            onClick={() => setIsRetentionModalOpen(true)}
            className="h-8 px-3 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>สำรอง Excel และจัดการพื้นที่</span>
          </button>
        </div>
      )}

      {/* Header Banner */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-2xl page-header-icon flex items-center justify-center shrink-0 shadow-xs">
              <History className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight">
                  ประวัติการใช้งานระบบ (Audit Log)
                </h1>
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                  <Database className="w-3 h-3 text-slate-500" />
                  {sbReady.ready
                    ? selectedMonth === 'all'
                      ? 'Supabase · ทุกเดือน'
                      : `Supabase · ${formatMonthKeyThai(selectedMonth)}`
                    : `แท็บ ${getAuditLogTabName(selectedMonth === 'all' ? currentMonthKey : selectedMonth)}`}
                </span>
              </div>
              <p className="text-xs sm:text-sm text-slate-500 mt-1">
                {sbReady.ready
                  ? 'บันทึกทุกขั้นตอนการทำงานอัตโนมัติลง Supabase ค้นหาข้ามทุกเดือนได้ทันที อัปเดตเรียลไทม์ พร้อมตรวจสอบค่าเดิม–ค่าใหม่ (Diff)'
                  : 'บันทึกทุกขั้นตอนการทำงานอัตโนมัติ แยกแท็บรายเดือนใน Google Sheets พร้อมตรวจสอบค่าเดิม–ค่าใหม่ (Diff)'}
              </p>
              <div className="flex flex-wrap items-center gap-2 mt-2 text-[11px]">
                {sbReady.ready ? (
                  <>
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 font-medium">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      เชื่อมต่อ Supabase Audit Log แล้ว
                    </span>
                    <button
                      type="button"
                      onClick={() => setIsLiveEnabled((prev) => !prev)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border font-medium transition-colors cursor-pointer ${
                        isLiveEnabled
                          ? liveStatus === 'connected'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                            : 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100'
                          : 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200'
                      }`}
                    >
                      {isLiveEnabled ? (
                        <>
                          <span
                            className={`w-2 h-2 rounded-full ${
                              liveStatus === 'connected'
                                ? 'bg-emerald-500 animate-pulse'
                                : 'bg-blue-400 animate-pulse'
                            }`}
                          />
                          <Radio className="w-3 h-3" />
                          <span>{liveStatus === 'connected' ? 'Live เรียลไทม์' : 'กำลังเชื่อม Live...'}</span>
                        </>
                      ) : (
                        <>
                          <PauseCircle className="w-3.5 h-3.5 text-slate-500" />
                          <span>พักอัปเดตเรียลไทม์ (กดเพื่อเปิด)</span>
                        </>
                      )}
                    </button>
                  </>
                ) : isUsingDedicatedSheet ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 font-medium">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    เชื่อมต่อไฟล์แยก Audit Log DB (Google Sheets)
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 font-medium">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    กำลังใช้ไฟล์ฐานข้อมูลหลัก (Core) สำรอง — แนะนำย้ายขึ้น Supabase หรือแยกไฟล์ในตั้งค่า
                    {onOpenSettings && (
                      <button
                        type="button"
                        onClick={onOpenSettings}
                        className="ml-1 underline font-semibold text-amber-900 hover:text-amber-700 inline-flex items-center gap-0.5 cursor-pointer"
                      >
                        <Settings className="w-3 h-3" />
                        ตั้งค่า
                      </button>
                    )}
                  </span>
                )}
                {lastSyncedAt && (
                  <span className="text-slate-400">
                    ซิงค์ล่าสุด {formatBangkokTimestamp(lastSyncedAt).timeStr} น.
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {pendingCount > 0 && (
              <button
                type="button"
                onClick={() => void handleManualFlush()}
                disabled={isFlushing}
                className="h-9 px-3 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
              >
                {isFlushing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CloudUpload className="w-3.5 h-3.5" />
                )}
                <span>รอส่ง {pendingCount} รายการ · ซิงค์เลย</span>
              </button>
            )}

            {sbReady.ready && auditSpreadsheetId && (
              <button
                type="button"
                onClick={() => setIsMigrationModalOpen(true)}
                className="h-9 px-3 rounded-xl border border-blue-200 bg-blue-50/70 hover:bg-blue-100/70 text-blue-700 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <FolderSync className="w-3.5 h-3.5" />
                <span>ย้ายข้อมูลจาก Sheets</span>
              </button>
            )}

            {sbReady.ready && (
              <button
                type="button"
                onClick={() => setIsRetentionModalOpen(true)}
                className={`h-9 px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                  retentionSummary && retentionSummary.oldCount > 0
                    ? 'border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-800'
                    : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                }`}
              >
                <Clock className="w-3.5 h-3.5" />
                <span>จัดการพื้นที่ (&gt; 6 เดือน)</span>
                {retentionSummary && retentionSummary.oldCount > 0 && (
                  <span className="px-1.5 py-0.2 rounded-md bg-amber-600 text-white text-[10px] font-bold tabular-nums">
                    {retentionSummary.oldCount.toLocaleString('th-TH')}
                  </span>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={() => void loadMonthListAndLogs(selectedMonth, { flushFirst: true })}
              disabled={isLoading}
              className="h-9 px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin text-blue-600' : ''}`} />
              <span>รีเฟรช</span>
            </button>

            <button
              type="button"
              onClick={() => void handleExportExcel()}
              disabled={isExporting || filteredLogs.length === 0}
              className="h-9 px-3.5 rounded-xl bg-[#1D4ED8] hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer disabled:opacity-40"
            >
              {isExporting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileSpreadsheet className="w-3.5 h-3.5" />
              )}
              <span>ส่งออก Excel</span>
            </button>
          </div>
        </div>
      </div>

      {/* Summary KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-2xs">
          <p className="text-xs font-medium text-slate-500">รายการที่พบ</p>
          <p className="text-2xl font-bold text-slate-900 tabular-nums mt-1">
            {stats.total.toLocaleString('th-TH')}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">{formatMonthKeyThai(selectedMonth)}</p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-2xs">
          <p className="text-xs font-medium text-slate-500">แก้ไข / เปลี่ยนสถานะ</p>
          <p className="text-2xl font-bold text-amber-600 tabular-nums mt-1">
            {stats.updates.toLocaleString('th-TH')}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">พร้อมบันทึก Diff ค่าเดิม–ใหม่</p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-2xs">
          <p className="text-xs font-medium text-slate-500">การลบข้อมูล</p>
          <p className="text-2xl font-bold text-rose-600 tabular-nums mt-1">
            {stats.deletes.toLocaleString('th-TH')}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">ตรวจสอบย้อนหลังได้ทันที</p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-2xs">
          <p className="text-xs font-medium text-slate-500">พิมพ์เอกสาร / ส่งออก</p>
          <p className="text-2xl font-bold text-blue-600 tabular-nums mt-1">
            {stats.printsExports.toLocaleString('th-TH')}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">ใบสรุป, บิล, รายงาน Excel</p>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Month Selector */}
          <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-3 h-9">
            <Calendar className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            <span className="text-xs font-medium text-slate-500">ช่วงเวลา:</span>
            <select
              value={selectedMonth}
              onChange={(e) => {
                setSelectedMonth(e.target.value);
                setStartDate('');
                setEndDate('');
                setVisibleLimit(100);
              }}
              className="bg-transparent text-xs font-bold text-slate-800 focus:outline-none cursor-pointer"
            >
              {sbReady.ready && (
                <option value="all">ทุกเดือน (ค้นหาข้ามเดือน)</option>
              )}
              {availableMonths.map((mk) => (
                <option key={mk} value={mk}>
                  {formatMonthKeyThai(mk)} ({mk})
                </option>
              ))}
            </select>
          </div>

          {/* Module Filter */}
          <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-xl px-3 h-9">
            <Filter className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <select
              value={moduleFilter}
              onChange={(e) => setModuleFilter(e.target.value)}
              className="bg-transparent text-xs font-medium text-slate-700 focus:outline-none cursor-pointer"
            >
              <option value="all">ทุกโมดูล</option>
              {(Object.keys(MODULE_META) as AuditLogModule[]).map((mod) => (
                <option key={mod} value={mod}>
                  {MODULE_META[mod].label}
                </option>
              ))}
            </select>
          </div>

          {/* Action Filter */}
          <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-xl px-3 h-9">
            <select
              value={actionFilter}
              onChange={(e) => setActionFilter(e.target.value)}
              className="bg-transparent text-xs font-medium text-slate-700 focus:outline-none cursor-pointer"
            >
              <option value="all">ทุกการกระทำ</option>
              {(Object.keys(ACTION_META) as AuditLogAction[]).map((act) => (
                <option key={act} value={act}>
                  {ACTION_META[act].label}
                </option>
              ))}
            </select>
          </div>

          {/* Actor Filter */}
          <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-xl px-3 h-9">
            <User className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <select
              value={actorFilter}
              onChange={(e) => setActorFilter(e.target.value)}
              className="bg-transparent text-xs font-medium text-slate-700 focus:outline-none cursor-pointer max-w-[160px]"
            >
              <option value="all">ผู้ใช้งานทุกคน</option>
              {actorOptions.map((actor) => (
                <option key={actor} value={actor}>
                  {actor}
                </option>
              ))}
            </select>
          </div>

          {/* Date Range */}
          <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-xl px-2.5 h-9">
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              aria-label="ตั้งแต่วันที่"
              className="text-xs text-slate-700 bg-transparent focus:outline-none"
            />
            <span className="text-slate-400 text-xs">–</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              aria-label="ถึงวันที่"
              className="text-xs text-slate-700 bg-transparent focus:outline-none"
            />
          </div>

          {/* Search Input */}
          <div className="relative flex-1 min-w-0 w-full sm:min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="ค้นหาชื่อผู้ใช้, เลขออเดอร์, ทะเบียนรถ, รายละเอียด..."
              className="w-full h-9 pl-8 pr-8 rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white focus:border-blue-500 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="h-9 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>ล้างตัวกรอง</span>
            </button>
          )}
        </div>
      </div>

      {/* Audit Log Table */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        {isLoading && logs.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 gap-3 text-slate-500">
            <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
            <p className="text-xs font-medium">กำลังโหลดประวัติการใช้งาน {formatMonthKeyThai(selectedMonth)}...</p>
          </div>
        ) : filteredLogs.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 px-4 text-center">
            <div className="w-12 h-12 rounded-2xl bg-slate-100 flex items-center justify-center mb-3">
              <History className="w-6 h-6 text-slate-400" />
            </div>
            <p className="text-sm font-semibold text-slate-700">ยังไม่มีประวัติการใช้งานในช่วงที่เลือก</p>
            <p className="text-xs text-slate-500 mt-1 max-w-md">
              {sbReady.ready ? (
                <>
                  เมื่อพนักงานมีการเข้าสู่ระบบ สร้าง แก้ไข ลบ หรือพิมพ์เอกสาร ระบบจะบันทึกเหตุการณ์ลง{' '}
                  <span className="font-mono font-semibold text-slate-700">Supabase (audit_logs)</span>{' '}
                  และแสดงผลแบบเรียลไทม์อัตโนมัติ
                </>
              ) : (
                <>
                  เมื่อพนักงานมีการเข้าสู่ระบบ สร้าง แก้ไข ลบ หรือพิมพ์เอกสาร ระบบจะบันทึกเหตุการณ์ลงในแท็บ{' '}
                  <span className="font-mono font-semibold text-slate-700">
                    {getAuditLogTabName(selectedMonth === 'all' ? currentMonthKey : selectedMonth)}
                  </span>{' '}
                  อัตโนมัติ
                </>
              )}
            </p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50/90 border-b border-slate-200 text-[11px] font-semibold text-slate-600 uppercase tracking-wide">
                    <th className="py-3 px-4 whitespace-nowrap">วัน-เวลา</th>
                    <th className="py-3 px-3 whitespace-nowrap">ผู้ทำรายการ</th>
                    <th className="py-3 px-3 whitespace-nowrap">โมดูล</th>
                    <th className="py-3 px-3 whitespace-nowrap">การกระทำ</th>
                    <th className="py-3 px-3 whitespace-nowrap">รายการอ้างอิง</th>
                    <th className="py-3 px-3 min-w-[240px]">รายละเอียด</th>
                    <th className="py-3 px-3 whitespace-nowrap text-center">อุปกรณ์</th>
                    <th className="py-3 px-4 whitespace-nowrap text-right">รายละเอียด</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {visibleLogs.map((entry) => {
                    const dt = formatBangkokTimestamp(entry.timestamp);
                    const modMeta = MODULE_META[entry.module] || MODULE_META.system;
                    const actMeta = ACTION_META[entry.action] || ACTION_META.UPDATE;
                    const diffCount = entry.changes ? Object.keys(entry.changes).length : 0;
                    const roleDisplay =
                      getRoleShortDisplayName(entry.actorRole, roleList) || entry.actorRole || '';

                    const isNewLive = recentLiveIds.has(entry.logId);

                    return (
                      <tr
                        key={entry.logId}
                        onClick={() => setSelectedEntry(entry)}
                        className={`transition-colors cursor-pointer group ${
                          isNewLive ? 'bg-emerald-50/70 hover:bg-emerald-50' : 'hover:bg-blue-50/40'
                        }`}
                      >
                        <td className="py-3 px-4 whitespace-nowrap align-top">
                          <div className="font-semibold text-slate-800 tabular-nums">{dt.dateStr}</div>
                          <div className="text-[11px] text-slate-400 tabular-nums">{dt.timeStr} น.</div>
                        </td>

                        <td className="py-3 px-3 whitespace-nowrap align-top">
                          <div className="font-semibold text-slate-800">{entry.actorName || '-'}</div>
                          {roleDisplay && (
                            <div className="text-[11px] text-slate-400">{roleDisplay}</div>
                          )}
                        </td>

                        <td className="py-3 px-3 whitespace-nowrap align-top">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-semibold ${modMeta.badgeClass}`}
                          >
                            {modMeta.label}
                          </span>
                        </td>

                        <td className="py-3 px-3 whitespace-nowrap align-top">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-semibold ${actMeta.badgeClass}`}
                          >
                            {actMeta.label}
                          </span>
                          {entry.status === 'failed' && (
                            <span className="ml-1 inline-flex items-center px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 text-[10px] font-semibold">
                              ล้มเหลว
                            </span>
                          )}
                        </td>

                        <td className="py-3 px-3 align-top max-w-[180px]">
                          <div className="font-medium text-slate-800 truncate" title={entry.entityLabel || entry.entityId}>
                            {entry.entityLabel || entry.entityId || '—'}
                          </div>
                          {entry.entityType && (
                            <div className="text-[10px] text-slate-400 font-mono truncate">
                              {entry.entityType}
                              {entry.entityId && entry.entityLabel && entry.entityId !== entry.entityLabel
                                ? ` · ${entry.entityId}`
                                : ''}
                            </div>
                          )}
                        </td>

                        <td className="py-3 px-3 align-top text-slate-700 leading-relaxed">
                          <div className="line-clamp-2">{entry.summary}</div>
                        </td>

                        <td className="py-3 px-3 whitespace-nowrap align-top text-center">
                          <span
                            title={entry.device}
                            className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-slate-100 text-slate-500"
                          >
                            {entry.device === 'Mobile' ? (
                              <Smartphone className="w-3.5 h-3.5" />
                            ) : (
                              <Monitor className="w-3.5 h-3.5" />
                            )}
                          </span>
                        </td>

                        <td className="py-3 px-4 whitespace-nowrap align-top text-right">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedEntry(entry);
                            }}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${
                              diffCount > 0
                                ? 'bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100'
                                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                            }`}
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>{diffCount > 0 ? `Diff (${diffCount})` : 'ดูข้อมูล'}</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Pagination Footer */}
            <div className="px-4 py-3 bg-slate-50/70 border-t border-slate-200/80 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
              <span>
                แสดง {visibleLogs.length.toLocaleString('th-TH')} จาก{' '}
                {filteredLogs.length.toLocaleString('th-TH')} รายการ
                {hasMoreServerRows && (
                  <span className="ml-2 text-amber-700 font-medium">
                    (แสดงสูงสุด 1,000 รายการล่าสุด — ระบุตัวกรองหรือช่วงวันที่เพื่อดูข้อมูลเฉพาะเจาะจง)
                  </span>
                )}
              </span>
              {filteredLogs.length > visibleLimit && (
                <button
                  type="button"
                  onClick={() => setVisibleLimit((prev) => prev + 100)}
                  className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold cursor-pointer"
                >
                  แสดงเพิ่มอีก 100 รายการ
                </button>
              )}
            </div>
          </>
        )}
      </div>

      {/* Detail & Diff Modal */}
      {selectedEntry && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => setSelectedEntry(null)}
        >
          <div
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl max-h-[88vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/80">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-[#0F172A] text-white flex items-center justify-center shrink-0">
                  <Shield className="w-4 h-4 text-[#60A5FA]" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-slate-900 truncate">
                    รายละเอียดเหตุการณ์ · {selectedEntry.logId}
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    {formatBangkokTimestamp(selectedEntry.timestamp).dateStr} เวลา{' '}
                    {formatBangkokTimestamp(selectedEntry.timestamp).timeStr} น.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedEntry(null)}
                className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              {/* Summary Box */}
              <div className="p-3.5 rounded-xl bg-blue-50/70 border border-blue-200/70">
                <p className="text-[11px] font-semibold text-blue-700 mb-1">สรุปการดำเนินการ</p>
                <p className="text-sm font-semibold text-slate-900 leading-relaxed">
                  {selectedEntry.summary}
                </p>
              </div>

              {/* Metadata Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70">
                  <p className="text-[10px] font-semibold text-slate-400 uppercase">ผู้ทำรายการ</p>
                  <p className="font-bold text-slate-800 mt-0.5">{selectedEntry.actorName || '-'}</p>
                  <p className="text-[11px] text-slate-500">
                    {getRoleShortDisplayName(selectedEntry.actorRole, roleList) || selectedEntry.actorRole || '-'}
                  </p>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70">
                  <p className="text-[10px] font-semibold text-slate-400 uppercase">โมดูล / การกระทำ</p>
                  <div className="flex flex-wrap items-center gap-1.5 mt-1">
                    <span
                      className={`inline-flex px-2 py-0.5 rounded border text-[10px] font-semibold ${
                        (MODULE_META[selectedEntry.module] || MODULE_META.system).badgeClass
                      }`}
                    >
                      {(MODULE_META[selectedEntry.module] || MODULE_META.system).label}
                    </span>
                    <span
                      className={`inline-flex px-2 py-0.5 rounded border text-[10px] font-semibold ${
                        (ACTION_META[selectedEntry.action] || ACTION_META.UPDATE).badgeClass
                      }`}
                    >
                      {(ACTION_META[selectedEntry.action] || ACTION_META.UPDATE).label}
                    </span>
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70">
                  <p className="text-[10px] font-semibold text-slate-400 uppercase">อุปกรณ์ &amp; สถานะ</p>
                  <p className="font-bold text-slate-800 mt-0.5">
                    {selectedEntry.device} · {selectedEntry.status === 'failed' ? 'ล้มเหลว' : 'สำเร็จ'}
                  </p>
                  {selectedEntry.source && (
                    <p className="text-[11px] text-slate-500 font-mono truncate">{selectedEntry.source}</p>
                  )}
                </div>

                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70 col-span-2 sm:col-span-3">
                  <p className="text-[10px] font-semibold text-slate-400 uppercase">รายการอ้างอิง</p>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-1 text-slate-700">
                    <span>
                      ประเภท: <strong className="font-mono">{selectedEntry.entityType || '-'}</strong>
                    </span>
                    <span>
                      รหัส: <strong className="font-mono">{selectedEntry.entityId || '-'}</strong>
                    </span>
                    <span>
                      ชื่อรายการ: <strong>{selectedEntry.entityLabel || '-'}</strong>
                    </span>
                  </div>
                </div>
              </div>

              {/* Field-Level Diff Section */}
              <div>
                <h3 className="text-xs font-bold text-slate-800 mb-2 flex items-center gap-1.5">
                  <ArrowRight className="w-3.5 h-3.5 text-amber-600" />
                  <span>ข้อมูลที่เปลี่ยนแปลง (Before → After)</span>
                </h3>

                {selectedEntry.changes && Object.keys(selectedEntry.changes).length > 0 ? (
                  <div className="rounded-xl border border-slate-200 overflow-x-auto">
                    <table className="w-full min-w-[440px] text-left border-collapse">
                      <thead>
                        <tr className="bg-slate-100 text-[11px] font-semibold text-slate-600 border-b border-slate-200">
                          <th className="py-2 px-3 w-1/4">ฟิลด์ข้อมูล</th>
                          <th className="py-2 px-3 w-[37.5%] text-rose-700">ค่าเดิม (Before)</th>
                          <th className="py-2 px-3 w-[37.5%] text-emerald-700">ค่าใหม่ (After)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(Object.entries(selectedEntry.changes) as Array<[string, AuditLogFieldChange]>).map(([fieldKey, change]) => (
                          <tr key={fieldKey} className="align-top">
                            <td className="py-2.5 px-3 font-semibold text-slate-800 bg-slate-50/50">
                              <div>{FIELD_LABEL_TH[fieldKey] || fieldKey}</div>
                              {FIELD_LABEL_TH[fieldKey] && (
                                <div className="text-[10px] text-slate-400 font-mono">{fieldKey}</div>
                              )}
                            </td>
                            <td className="py-2.5 px-3 bg-rose-50/40 text-rose-900 break-words">
                              {formatAuditFieldValue(change.before)}
                            </td>
                            <td className="py-2.5 px-3 bg-emerald-50/40 text-emerald-900 font-medium break-words">
                              {formatAuditFieldValue(change.after)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="p-4 rounded-xl bg-slate-50 border border-dashed border-slate-200 text-center text-slate-500">
                    เหตุการณ์นี้ไม่มีตารางเปรียบเทียบค่าเดิม–ค่าใหม่ (เช่น การสร้างใหม่ เข้าสู่ระบบ หรือพิมพ์เอกสาร)
                  </div>
                )}
              </div>
            </div>

            {/* Modal Footer */}
            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50/80 flex items-center justify-between">
              <span className="text-[11px] text-slate-400">
                ผู้ตรวจสอบ: {currentUser?.name || '-'}
              </span>
              <button
                type="button"
                onClick={() => setSelectedEntry(null)}
                className="px-4 py-1.5 rounded-xl bg-[#0F172A] hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
              >
                ปิดหน้าต่าง
              </button>
            </div>
          </div>
        </div>
      )}

      {/* One-Time Supabase SQL Setup Modal */}
      <AuditLogSqlSetupModal
        isOpen={isSqlModalOpen}
        onClose={() => setIsSqlModalOpen(false)}
        onRecheck={() => checkSupabaseStatus(true)}
        isChecking={isCheckingSupabase}
      />

      {/* One-Click Historical Migration Modal (Google Sheets -> Supabase) */}
      <AuditLogSheetsMigrationModal
        isOpen={isMigrationModalOpen}
        onClose={() => setIsMigrationModalOpen(false)}
        auditSpreadsheetId={auditSpreadsheetId}
        onMissingTable={() => {
          setIsMigrationModalOpen(false);
          setSbReady({
            configured: true,
            ready: false,
            missingTable: true,
            error: 'ยังไม่ได้สร้างตาราง audit_logs บน Supabase',
          });
          setIsSqlModalOpen(true);
        }}
        onMigrationComplete={async () => {
          await Promise.all([
            loadMonthListAndLogs(selectedMonth, { flushFirst: false, silent: true }),
            refreshRetentionSummary(),
          ]);
        }}
        onShowToast={onShowToast}
      />

      {/* 6-Month Retention Manager Modal (Mandatory Export Excel before Purge) */}
      <AuditLogRetentionModal
        isOpen={isRetentionModalOpen}
        onClose={() => setIsRetentionModalOpen(false)}
        summary={retentionSummary}
        isLoadingSummary={isLoadingRetention}
        onRefreshSummary={refreshRetentionSummary}
        roleList={roleList}
        onPurgeComplete={async () => {
          await Promise.all([
            loadMonthListAndLogs(selectedMonth, { flushFirst: false, silent: true }),
            refreshRetentionSummary(),
          ]);
        }}
        onShowToast={onShowToast}
      />
    </div>
  );
};
