import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CompletedJobDriverSummary,
  CompletedJobExpenseRow,
  CompletedJobWhtPercent,
  CompletedJobsRateConfig,
  FleetVehicle,
  OnlineDeliveryDataset,
  OnlineDeliveryRecord,
  SheetsConfig,
  StaffUser,
  VehicleOwnershipType,
} from '../types';
import {
  DEFAULT_ONLINE_SPREADSHEET_ID,
  extractGoogleSheetId,
  extractIsoDateString,
  fetchOnlineDeliveryFromSheet,
  getOnlineDeliveryCache,
} from '../services/onlineDeliverySheet';
import { exportCompletedJobsHiredExpensesToExcel } from '../services/excelExport';
import {
  exportCompletedJobsHiredDocumentPdf,
  findFleetVehicleBankInfo,
  findMatchingFleetVehicle,
  printCompletedJobsHiredDocument,
} from '../services/hiredVehicleDocumentExport';
import {
  fetchHiredRateConfigFromSheet,
  HiredRateConfigDisplayMeta,
  saveHiredRateConfigToSheet,
} from '../services/googleSheets';
import { hasPermission } from '../services/permissions';
import { TotalEmblem } from './TotalLogo';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Filter,
  Loader2,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  SlidersHorizontal,
  Users,
  X,
} from 'lucide-react';

const RATE_CONFIG_STORAGE_KEY = 'iora_hired_completed_jobs_rate_config_v1';

const DEFAULT_RATE_CONFIG: CompletedJobsRateConfig = {
  globalRatePerPack: 0,
  globalWhtPercent: 0,
  driverRates: {},
  driverWht: {},
  rowRateOverrides: {},
};

const WHT_OPTIONS: CompletedJobWhtPercent[] = [0, 1, 3];

type PeriodFilterMode = 'all' | 'today' | 'this_week' | 'this_month' | 'custom';
type CheckedFilterMode = 'all' | 'checked' | 'unchecked';
type DeliveryStatusFilterMode = 'all' | 'completed' | 'postponed' | 'cancelled';
type FleetTypeFilterMode = 'all' | VehicleOwnershipType;

const FLEET_TYPE_LABELS: Record<VehicleOwnershipType, string> = {
  company: 'รถบริษัท',
  hired: 'รถร่วม',
  cash: 'รถเงินสด',
};

interface CompletedJobsHiredExpensesPanelProps {
  currentUser: StaffUser;
  fleetVehicles?: FleetVehicle[];
  sheetsConfig?: SheetsConfig;
  bahtText: (num: number) => string;
  onShowToast?: (message: string, type?: 'success' | 'error' | 'info') => void;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function formatMoney(n: number): string {
  return n.toLocaleString('th-TH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatInt(n: number): string {
  return n.toLocaleString('th-TH');
}

function getTodayBangkokIso(): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Bangkok',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const pick = (t: string) => parts.find((p) => p.type === t)?.value || '';
    const y = pick('year');
    const m = pick('month').padStart(2, '0');
    const d = pick('day').padStart(2, '0');
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // fallback
  }
  return new Date().toISOString().slice(0, 10);
}

function getWeekRangeIso(todayIso: string): { start: string; end: string } {
  const [y, m, d] = todayIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const day = dt.getUTCDay();
  const diffToMon = day === 0 ? -6 : 1 - day;
  const mon = new Date(dt);
  mon.setUTCDate(dt.getUTCDate() + diffToMon);
  const sun = new Date(mon);
  sun.setUTCDate(mon.getUTCDate() + 6);
  return {
    start: mon.toISOString().slice(0, 10),
    end: sun.toISOString().slice(0, 10),
  };
}

function isRecordChecked(checkedStatus?: string): boolean {
  const clean = String(checkedStatus || '').trim();
  return clean === 'เช็คแล้ว';
}

function classifyCompletedJobStatus(
  rawStatus?: string
): 'completed' | 'postponed' | 'cancelled' | 'other' {
  const s = String(rawStatus || '').trim();
  const lower = s.toLowerCase();
  if (
    s.includes('ยกเลิก') ||
    s.includes('ตีกลับ') ||
    lower.includes('cancel') ||
    lower.includes('return')
  ) {
    return 'cancelled';
  }
  if (
    s.includes('เลื่อน') ||
    s.includes('ติดต่อไม่ได้') ||
    s.includes('ไม่รับสาย') ||
    lower.includes('postpone') ||
    lower.includes('delay') ||
    lower.includes('reschedule')
  ) {
    return 'postponed';
  }
  if (
    !s ||
    s.includes('สำเร็จ') ||
    s.includes('ส่งแล้ว') ||
    s.includes('เรียบร้อย') ||
    lower.includes('complete') ||
    lower.includes('delivered') ||
    lower.includes('done')
  ) {
    return 'completed';
  }
  return 'other';
}

function loadRateConfig(): CompletedJobsRateConfig {
  try {
    const raw = localStorage.getItem(RATE_CONFIG_STORAGE_KEY);
    if (!raw) return DEFAULT_RATE_CONFIG;
    const parsed = JSON.parse(raw) as Partial<CompletedJobsRateConfig>;
    const globalRate =
      typeof parsed.globalRatePerPack === 'number' &&
      Number.isFinite(parsed.globalRatePerPack) &&
      parsed.globalRatePerPack >= 0
        ? parsed.globalRatePerPack
        : 0;
    const globalWht: CompletedJobWhtPercent =
      parsed.globalWhtPercent === 1 || parsed.globalWhtPercent === 3 ? parsed.globalWhtPercent : 0;

    const cleanNumRecord = (obj: unknown): Record<string, number> => {
      if (!obj || typeof obj !== 'object') return {};
      const out: Record<string, number> = {};
      for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
        const num = Number(v);
        if (k && Number.isFinite(num) && num >= 0) {
          out[k] = num;
        }
      }
      return out;
    };

    const cleanWhtRecord = (obj: unknown): Record<string, CompletedJobWhtPercent> => {
      if (!obj || typeof obj !== 'object') return {};
      const out: Record<string, CompletedJobWhtPercent> = {};
      for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
        if (k && (v === 0 || v === 1 || v === 3)) {
          out[k] = v;
        }
      }
      return out;
    };

    return {
      globalRatePerPack: globalRate,
      globalWhtPercent: globalWht,
      driverRates: cleanNumRecord(parsed.driverRates),
      driverWht: cleanWhtRecord(parsed.driverWht),
      rowRateOverrides: cleanNumRecord(parsed.rowRateOverrides),
    };
  } catch {
    return DEFAULT_RATE_CONFIG;
  }
}

function saveRateConfig(config: CompletedJobsRateConfig): void {
  try {
    localStorage.setItem(RATE_CONFIG_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // ignore storage write failures
  }
}

function resolveAssignee(
  record: OnlineDeliveryRecord,
  fleetVehicles?: FleetVehicle[]
): {
  assigneeName: string;
  assigneeKey: string;
  legacyAssigneeKey: string;
  driverPlate: string;
  ownershipType?: VehicleOwnershipType;
} {
  const rawName = String(record.driverName || '').trim();
  const rawPlate = String(record.driver || '').trim();
  const matchedVehicle = findMatchingFleetVehicle(fleetVehicles, {
    plate: rawPlate,
    driverName: rawName,
    assigneeName: rawName || rawPlate,
    driverPhone: record.driverPhone,
  });

  const fleetFullName = String(matchedVehicle?.driverName || '').trim();
  const fleetPlate = String(matchedVehicle?.plateNumber || '').trim();
  const display = fleetFullName || rawName || fleetPlate || rawPlate || 'ไม่ระบุผู้รับงาน';
  const key = (fleetFullName || rawName || fleetPlate || rawPlate || '__unassigned__')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
  const legacyKey = (rawName || rawPlate || '__unassigned__')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

  return {
    assigneeName: display,
    assigneeKey: key,
    legacyAssigneeKey: legacyKey,
    driverPlate: fleetPlate || rawPlate,
    ownershipType: matchedVehicle?.ownershipType,
  };
}

function resolveDeliveredDateInfo(record: OnlineDeliveryRecord): {
  dateDisplay: string;
  timeOnly: string;
  iso: string;
} {
  const rawDisplay = String(record.deliveredTimeDisplay || '').trim();
  const parts = rawDisplay.split(/\s+/);
  const firstToken = parts[0] || '';
  const dateDisplay =
    String(record.deliveredDateDisplay || '').trim() ||
    (/^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(firstToken) ? firstToken : rawDisplay || record.purchaseDateDisplay || '-');

  let timeOnly = '';
  if (/^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(firstToken) && parts.length > 1) {
    timeOnly = parts.slice(1).join(' ');
  }

  const iso =
    String(record.deliveredDateIso || '').trim() ||
    extractIsoDateString(dateDisplay) ||
    extractIsoDateString(record.purchaseDateRaw) ||
    extractIsoDateString(record.purchaseDateDisplay);

  return { dateDisplay, timeOnly, iso };
}

function formatLocationText(record: OnlineDeliveryRecord): string {
  return String(record.district || '').trim() || '-';
}

export const CompletedJobsHiredExpensesPanel: React.FC<CompletedJobsHiredExpensesPanelProps> = ({
  currentUser,
  fleetVehicles,
  sheetsConfig,
  bahtText,
  onShowToast,
}) => {
  const canEdit = hasPermission(currentUser, 'hired_vehicles:edit');

  const targetSpreadsheetId = useMemo(
    () =>
      extractGoogleSheetId(sheetsConfig?.onlineSpreadsheetId) || DEFAULT_ONLINE_SPREADSHEET_ID,
    [sheetsConfig?.onlineSpreadsheetId]
  );

  // Main database spreadsheet ID (for persisting HiredRateConfig tab)
  const dbSpreadsheetId = useMemo(
    () => extractGoogleSheetId(sheetsConfig?.spreadsheetId) || '',
    [sheetsConfig?.spreadsheetId]
  );

  // Dataset State
  const [dataset, setDataset] = useState<OnlineDeliveryDataset | null>(() =>
    getOnlineDeliveryCache(targetSpreadsheetId)
  );
  const [isLoading, setIsLoading] = useState<boolean>(() => !getOnlineDeliveryCache(targetSpreadsheetId));
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Rate & WHT Config (synced with Google Sheets HiredRateConfig + localStorage cache)
  const [rateConfig, setRateConfig] = useState<CompletedJobsRateConfig>(() => loadRateConfig());
  const [globalRateDraft, setGlobalRateDraft] = useState<string>(() =>
    String(loadRateConfig().globalRatePerPack)
  );
  const [isSavingRateConfig, setIsSavingRateConfig] = useState<boolean>(false);
  const [rateConfigDbMeta, setRateConfigDbMeta] = useState<{
    syncedFromDb: boolean;
    updatedAt?: string;
    updatedBy?: string;
  } | null>(null);
  const rateSyncTimerRef = useRef<number | null>(null);
  const rateConfigRef = useRef<CompletedJobsRateConfig>(rateConfig);
  rateConfigRef.current = rateConfig;

  // Filter States
  const [deliveryStatusFilter, setDeliveryStatusFilter] = useState<DeliveryStatusFilterMode>('all');
  const [checkedFilter, setCheckedFilter] = useState<CheckedFilterMode>('all');
  const [periodMode, setPeriodMode] = useState<PeriodFilterMode>('all');
  const [customStartDate, setCustomStartDate] = useState<string>(() => {
    const today = getTodayBangkokIso();
    return `${today.slice(0, 7)}-01`;
  });
  const [customEndDate, setCustomEndDate] = useState<string>(() => getTodayBangkokIso());
  const [selectedDriverKey, setSelectedDriverKey] = useState<string>('all');
  const [selectedDistrict, setSelectedDistrict] = useState<string>('all');
  const [fleetTypeFilter, setFleetTypeFilter] = useState<FleetTypeFilterMode>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // UI Controls
  const [showDriverSummary, setShowDriverSummary] = useState<boolean>(true);
  const [isRateModalOpen, setIsRateModalOpen] = useState<boolean>(false);
  const [modalDriverSearch, setModalDriverSearch] = useState<string>('');
  const [editingRowUid, setEditingRowUid] = useState<string | null>(null);
  const [editingRowRateValue, setEditingRowRateValue] = useState<string>('');
  const [pageSize, setPageSize] = useState<number>(50);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [isExporting, setIsExporting] = useState<boolean>(false);

  // Print / PDF Modal State: null = closed, 'all' = full filtered report, or driverSummary for per-driver voucher
  const [printTarget, setPrintTarget] = useState<'all' | CompletedJobDriverSummary | null>(null);
  const [docOutputMode, setDocOutputMode] = useState<'print' | 'pdf'>('print');
  const [isProcessingDoc, setIsProcessingDoc] = useState<boolean>(false);
  const [isDocMenuOpen, setIsDocMenuOpen] = useState<boolean>(false);

  // Modal Draft State
  const [draftGlobalRate, setDraftGlobalRate] = useState<string>('0');
  const [draftGlobalWht, setDraftGlobalWht] = useState<CompletedJobWhtPercent>(0);
  const [draftDriverRates, setDraftDriverRates] = useState<Record<string, string>>({});
  const [draftDriverWht, setDraftDriverWht] = useState<Record<string, 'global' | CompletedJobWhtPercent>>({});

  // Sync rateConfig to localStorage whenever updated
  const updateRateConfig = useCallback(
    (updater: (prev: CompletedJobsRateConfig) => CompletedJobsRateConfig): CompletedJobsRateConfig => {
      const next = updater(rateConfigRef.current);
      rateConfigRef.current = next;
      setRateConfig(next);
      saveRateConfig(next);
      return next;
    },
    []
  );

  // Load rate & WHT config from main Google Sheets database (HiredRateConfig)
  const loadRateConfigFromDb = useCallback(async () => {
    if (!dbSpreadsheetId) return;
    try {
      const res = await fetchHiredRateConfigFromSheet(dbSpreadsheetId);
      if (res.exists && res.config) {
        rateConfigRef.current = res.config;
        setRateConfig(res.config);
        setGlobalRateDraft(String(res.config.globalRatePerPack));
        saveRateConfig(res.config);
        setRateConfigDbMeta({
          syncedFromDb: true,
          updatedAt: res.updatedAt,
          updatedBy: res.updatedBy,
        });
      } else {
        setRateConfigDbMeta({ syncedFromDb: false });
      }
    } catch {
      // Keep localStorage cache silently on transient read failures
    }
  }, [dbSpreadsheetId]);

  useEffect(() => {
    void loadRateConfigFromDb();
  }, [loadRateConfigFromDb]);

  useEffect(() => {
    return () => {
      if (rateSyncTimerRef.current !== null) {
        window.clearTimeout(rateSyncTimerRef.current);
      }
    };
  }, []);

  // Load dataset from cache or GAS
  const loadData = useCallback(
    async (forceRefresh = false) => {
      if (forceRefresh) {
        setIsRefreshing(true);
        void loadRateConfigFromDb();
      } else {
        const cached = getOnlineDeliveryCache(targetSpreadsheetId);
        if (cached) {
          setDataset(cached);
          setIsLoading(false);
          setErrorMsg(null);
          return;
        }
        setIsLoading(true);
      }
      setErrorMsg(null);
      try {
        const fresh = await fetchOnlineDeliveryFromSheet(
          targetSpreadsheetId,
          sheetsConfig?.gasUrl,
          { forceRefresh }
        );
        setDataset(fresh);
        if (forceRefresh) {
          const completedCount = fresh.records.filter((r) => r.sheetTab === 'Completed_Jobs').length;
          onShowToast?.(
            `อัปเดตข้อมูล Completed_Jobs ล่าสุดแล้ว (${completedCount.toLocaleString()} รายการ)`,
            'success'
          );
        }
      } catch (err: any) {
        const msg = err?.message || 'ไม่สามารถดึงข้อมูลจากชีท Completed_Jobs ได้';
        setErrorMsg(msg);
        if (forceRefresh) {
          onShowToast?.(msg, 'error');
        }
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [targetSpreadsheetId, sheetsConfig?.gasUrl, onShowToast, loadRateConfigFromDb]
  );

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  // Extract strictly Completed_Jobs records
  const completedRecords = useMemo(() => {
    if (!dataset?.records) return [];
    return dataset.records.filter((r) => r.sheetTab === 'Completed_Jobs');
  }, [dataset]);

  // Unique drivers & districts across all Completed_Jobs records
  const allAssignees = useMemo(() => {
    const map = new Map<
      string,
      {
        assigneeKey: string;
        legacyAssigneeKey: string;
        assigneeName: string;
        driverPlate: string;
        driverPhone: string;
        ownershipType?: VehicleOwnershipType;
        count: number;
      }
    >();
    for (const r of completedRecords) {
      const { assigneeKey, legacyAssigneeKey, assigneeName, driverPlate, ownershipType } =
        resolveAssignee(r, fleetVehicles);
      const existing = map.get(assigneeKey);
      if (existing) {
        existing.count += 1;
        if (!existing.driverPlate && driverPlate) existing.driverPlate = driverPlate;
        if (!existing.driverPhone && r.driverPhone) existing.driverPhone = r.driverPhone;
        if (!existing.ownershipType && ownershipType) existing.ownershipType = ownershipType;
      } else {
        map.set(assigneeKey, {
          assigneeKey,
          legacyAssigneeKey,
          assigneeName,
          driverPlate,
          driverPhone: r.driverPhone || '',
          ownershipType,
          count: 1,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) =>
      a.assigneeName.localeCompare(b.assigneeName, 'th')
    );
  }, [completedRecords, fleetVehicles]);

  // Counts for Fleet Ownership Type filter tabs (รถบริษัท / รถร่วม / รถเงินสด)
  const fleetTypeCounts = useMemo(() => {
    let company = 0;
    let hired = 0;
    let cash = 0;
    for (const r of completedRecords) {
      const { ownershipType } = resolveAssignee(r, fleetVehicles);
      if (ownershipType === 'company') company += 1;
      else if (ownershipType === 'hired') hired += 1;
      else if (ownershipType === 'cash') cash += 1;
    }
    return { total: completedRecords.length, company, hired, cash };
  }, [completedRecords, fleetVehicles]);

  const allDistricts = useMemo(() => {
    const set = new Set<string>();
    for (const r of completedRecords) {
      const d = String(r.district || '').trim();
      if (d) set.add(d);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'th'));
  }, [completedRecords]);

  // Counts for Delivery Status filter tabs
  const deliveryStatusCounts = useMemo(() => {
    let completed = 0;
    let postponed = 0;
    let cancelled = 0;
    for (const r of completedRecords) {
      const cat = classifyCompletedJobStatus(r.status);
      if (cat === 'completed') completed += 1;
      else if (cat === 'postponed') postponed += 1;
      else if (cat === 'cancelled') cancelled += 1;
    }
    return {
      total: completedRecords.length,
      completed,
      postponed,
      cancelled,
    };
  }, [completedRecords]);

  // Counts for Checked filter tabs
  const checkedCounts = useMemo(() => {
    let checked = 0;
    let unchecked = 0;
    for (const r of completedRecords) {
      if (isRecordChecked(r.checkedStatus)) checked += 1;
      else unchecked += 1;
    }
    return { total: completedRecords.length, checked, unchecked };
  }, [completedRecords]);

  // Filter & calculate all 14 columns
  const calculatedRows = useMemo<CompletedJobExpenseRow[]>(() => {
    const todayIso = getTodayBangkokIso();
    const weekRange = getWeekRangeIso(todayIso);
    const currentMonthPrefix = todayIso.slice(0, 7);
    const q = searchQuery.trim().toLowerCase();

    const filtered: OnlineDeliveryRecord[] = [];
    for (const r of completedRecords) {
      // 1. Delivery status filter (จัดส่งสำเร็จ / เลื่อนส่ง / ยกเลิก)
      if (deliveryStatusFilter !== 'all') {
        const statusCategory = classifyCompletedJobStatus(r.status);
        if (statusCategory !== deliveryStatusFilter) continue;
      }

      // 2. Checked status filter
      const checked = isRecordChecked(r.checkedStatus);
      if (checkedFilter === 'checked' && !checked) continue;
      if (checkedFilter === 'unchecked' && checked) continue;

      // 2. Date period filter
      const dateInfo = resolveDeliveredDateInfo(r);
      if (periodMode === 'today') {
        if (dateInfo.iso !== todayIso) continue;
      } else if (periodMode === 'this_week') {
        if (!dateInfo.iso || dateInfo.iso < weekRange.start || dateInfo.iso > weekRange.end) continue;
      } else if (periodMode === 'this_month') {
        if (!dateInfo.iso || !dateInfo.iso.startsWith(currentMonthPrefix)) continue;
      } else if (periodMode === 'custom') {
        if (!dateInfo.iso) continue;
        if (customStartDate && dateInfo.iso < customStartDate) continue;
        if (customEndDate && dateInfo.iso > customEndDate) continue;
      }

      // 3. Fleet Ownership Type & Driver / Assignee filter
      const { assigneeKey, assigneeName, driverPlate, ownershipType } = resolveAssignee(
        r,
        fleetVehicles
      );
      if (fleetTypeFilter !== 'all' && ownershipType !== fleetTypeFilter) continue;
      if (selectedDriverKey !== 'all' && assigneeKey !== selectedDriverKey) continue;

      // 4. District filter
      if (selectedDistrict !== 'all' && String(r.district || '').trim() !== selectedDistrict) {
        continue;
      }

      // 5. Search query
      if (q) {
        const hay = [
          r.jobId,
          r.customerName,
          assigneeName,
          r.driverName,
          driverPlate,
          r.driver,
          ownershipType ? FLEET_TYPE_LABELS[ownershipType] : '',
          r.district,
          r.deliveryAddress,
          dateInfo.dateDisplay,
          r.status,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) continue;
      }

      filtered.push(r);
    }

    return filtered.map((r, index) => {
      const dateInfo = resolveDeliveredDateInfo(r);
      const { assigneeKey, legacyAssigneeKey, assigneeName, driverPlate } = resolveAssignee(
        r,
        fleetVehicles
      );
      const qty350ml = Number(r.qty350ml) || 0;
      const qty600ml = Number(r.qty600ml) || 0;
      const qty1500ml = Number(r.qty1500ml) || 0;
      const totalPacks = qty350ml + qty600ml + qty1500ml;

      // 3-Tier Rate Resolution: Row Override > Driver Override > Global Rate
      let ratePerPack = rateConfig.globalRatePerPack;
      let rateSource: 'row' | 'driver' | 'global' = 'global';
      if (Object.prototype.hasOwnProperty.call(rateConfig.rowRateOverrides, r.uid)) {
        ratePerPack = rateConfig.rowRateOverrides[r.uid];
        rateSource = 'row';
      } else if (Object.prototype.hasOwnProperty.call(rateConfig.driverRates, assigneeKey)) {
        ratePerPack = rateConfig.driverRates[assigneeKey];
        rateSource = 'driver';
      } else if (
        legacyAssigneeKey !== assigneeKey &&
        Object.prototype.hasOwnProperty.call(rateConfig.driverRates, legacyAssigneeKey)
      ) {
        ratePerPack = rateConfig.driverRates[legacyAssigneeKey];
        rateSource = 'driver';
      }

      // WHT Resolution: Driver Override > Global WHT
      let whtPercent: CompletedJobWhtPercent = rateConfig.globalWhtPercent;
      let whtSource: 'driver' | 'global' = 'global';
      if (Object.prototype.hasOwnProperty.call(rateConfig.driverWht, assigneeKey)) {
        whtPercent = rateConfig.driverWht[assigneeKey];
        whtSource = 'driver';
      } else if (
        legacyAssigneeKey !== assigneeKey &&
        Object.prototype.hasOwnProperty.call(rateConfig.driverWht, legacyAssigneeKey)
      ) {
        whtPercent = rateConfig.driverWht[legacyAssigneeKey];
        whtSource = 'driver';
      }

      const totalFreight = round2(totalPacks * ratePerPack);
      const whtAmount = round2(totalFreight * (whtPercent / 100));
      const netPayable = round2(totalFreight - whtAmount);

      return {
        seq: index + 1,
        record: r,
        deliveredDateDisplay: dateInfo.dateDisplay,
        deliveredDateIso: dateInfo.iso,
        deliveredTimeOnly: dateInfo.timeOnly,
        assigneeName,
        assigneeKey,
        driverPlate,
        customerName: r.customerName || '-',
        orderNumber: r.jobId || '-',
        locationText: formatLocationText(r),
        qty350ml,
        qty600ml,
        qty1500ml,
        totalPacks,
        ratePerPack,
        rateSource,
        totalFreight,
        whtPercent,
        whtSource,
        whtAmount,
        netPayable,
        isChecked: isRecordChecked(r.checkedStatus),
      };
    });
  }, [
    completedRecords,
    fleetVehicles,
    deliveryStatusFilter,
    checkedFilter,
    fleetTypeFilter,
    periodMode,
    customStartDate,
    customEndDate,
    selectedDriverKey,
    selectedDistrict,
    searchQuery,
    rateConfig,
  ]);

  // Reset to page 1 when filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [
    deliveryStatusFilter,
    checkedFilter,
    fleetTypeFilter,
    periodMode,
    customStartDate,
    customEndDate,
    selectedDriverKey,
    selectedDistrict,
    searchQuery,
    pageSize,
  ]);

  // Aggregate Totals (sum of line-rounded figures so table footer & KPI always match 100%)
  const totals = useMemo(() => {
    let qty350ml = 0;
    let qty600ml = 0;
    let qty1500ml = 0;
    let totalPacks = 0;
    let totalFreight = 0;
    let whtAmount = 0;
    let netPayable = 0;
    let rowOverrideCount = 0;
    const activeWhtSet = new Set<number>();

    for (const row of calculatedRows) {
      qty350ml += row.qty350ml;
      qty600ml += row.qty600ml;
      qty1500ml += row.qty1500ml;
      totalPacks += row.totalPacks;
      totalFreight = round2(totalFreight + row.totalFreight);
      whtAmount = round2(whtAmount + row.whtAmount);
      netPayable = round2(netPayable + row.netPayable);
      if (row.rateSource === 'row') rowOverrideCount += 1;
      activeWhtSet.add(row.whtPercent);
    }

    const whtSummaryLabel =
      activeWhtSet.size === 0
        ? `${rateConfig.globalWhtPercent}%`
        : activeWhtSet.size === 1
        ? `${Array.from(activeWhtSet)[0]}%`
        : 'หลายอัตรา (กำหนดรายคน)';

    return {
      jobCount: calculatedRows.length,
      qty350ml,
      qty600ml,
      qty1500ml,
      totalPacks,
      totalFreight,
      whtAmount,
      netPayable,
      rowOverrideCount,
      whtSummaryLabel,
    };
  }, [calculatedRows, rateConfig.globalWhtPercent]);

  // Group Per-Driver Payout Summary
  const driverSummaries = useMemo<CompletedJobDriverSummary[]>(() => {
    const map = new Map<string, CompletedJobDriverSummary>();

    for (const row of calculatedRows) {
      let entry = map.get(row.assigneeKey);
      if (!entry) {
        entry = {
          assigneeKey: row.assigneeKey,
          assigneeName: row.assigneeName,
          driverPlate: row.driverPlate,
          driverPhone: row.record.driverPhone || '',
          jobCount: 0,
          checkedCount: 0,
          uncheckedCount: 0,
          qty350ml: 0,
          qty600ml: 0,
          qty1500ml: 0,
          totalPacks: 0,
          totalFreight: 0,
          whtAmount: 0,
          netPayable: 0,
          configuredRate: Object.prototype.hasOwnProperty.call(rateConfig.driverRates, row.assigneeKey)
            ? rateConfig.driverRates[row.assigneeKey]
            : undefined,
          configuredWht: Object.prototype.hasOwnProperty.call(rateConfig.driverWht, row.assigneeKey)
            ? rateConfig.driverWht[row.assigneeKey]
            : undefined,
          rows: [],
        };
        map.set(row.assigneeKey, entry);
      }

      entry.jobCount += 1;
      if (row.isChecked) entry.checkedCount += 1;
      else entry.uncheckedCount += 1;
      entry.qty350ml += row.qty350ml;
      entry.qty600ml += row.qty600ml;
      entry.qty1500ml += row.qty1500ml;
      entry.totalPacks += row.totalPacks;
      entry.totalFreight = round2(entry.totalFreight + row.totalFreight);
      entry.whtAmount = round2(entry.whtAmount + row.whtAmount);
      entry.netPayable = round2(entry.netPayable + row.netPayable);
      entry.rows.push(row);
    }

    return Array.from(map.values()).sort((a, b) => b.totalPacks - a.totalPacks);
  }, [calculatedRows, rateConfig.driverRates, rateConfig.driverWht]);

  // Pagination slice
  const totalPages = pageSize === 0 ? 1 : Math.max(1, Math.ceil(calculatedRows.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedRows = useMemo(() => {
    if (pageSize === 0) return calculatedRows;
    const start = (safePage - 1) * pageSize;
    return calculatedRows.slice(start, start + pageSize);
  }, [calculatedRows, pageSize, safePage]);

  // Period label for Excel / Print
  const activePeriodLabel = useMemo(() => {
    if (periodMode === 'today') return `วันนี้ (${getTodayBangkokIso()})`;
    if (periodMode === 'this_week') {
      const r = getWeekRangeIso(getTodayBangkokIso());
      return `สัปดาห์นี้ (${r.start} ถึง ${r.end})`;
    }
    if (periodMode === 'this_month') return `เดือนนี้ (${getTodayBangkokIso().slice(0, 7)})`;
    if (periodMode === 'custom') return `${customStartDate || '...'} ถึง ${customEndDate || '...'}`;
    return 'ทั้งหมด';
  }, [periodMode, customStartDate, customEndDate]);

  const checkedFilterLabel =
    checkedFilter === 'checked' ? 'เช็คแล้ว' : checkedFilter === 'unchecked' ? 'ยังไม่เช็ค' : 'ทั้งหมด';

  const deliveryStatusFilterLabel =
    deliveryStatusFilter === 'completed'
      ? 'จัดส่งสำเร็จ'
      : deliveryStatusFilter === 'postponed'
      ? 'เลื่อนส่ง'
      : deliveryStatusFilter === 'cancelled'
      ? 'ยกเลิก'
      : 'ทั้งหมด';

  const fleetTypeFilterLabel =
    fleetTypeFilter === 'all' ? 'ทุกกองรถ' : FLEET_TYPE_LABELS[fleetTypeFilter];

  const combinedDocStatusLabel = [
    checkedFilterLabel,
    deliveryStatusFilter !== 'all' ? `สถานะจัดส่ง: ${deliveryStatusFilterLabel}` : '',
    fleetTypeFilter !== 'all' ? `กองรถ: ${fleetTypeFilterLabel}` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const hasActiveFilters =
    deliveryStatusFilter !== 'all' ||
    checkedFilter !== 'all' ||
    fleetTypeFilter !== 'all' ||
    periodMode !== 'all' ||
    selectedDriverKey !== 'all' ||
    selectedDistrict !== 'all' ||
    searchQuery.trim() !== '';

  const totalRowOverridesCount = Object.keys(rateConfig.rowRateOverrides).length;
  const totalDriverOverridesCount =
    Object.keys(rateConfig.driverRates).length + Object.keys(rateConfig.driverWht).length;

  const isZeroRateWarning =
    completedRecords.length > 0 &&
    rateConfig.globalRatePerPack === 0 &&
    Object.keys(rateConfig.driverRates).length === 0 &&
    totalRowOverridesCount === 0;

  // Build readable display metadata for HiredRateConfig rows in Google Sheets
  const buildRateDisplayMetaMap = useCallback((): Record<string, HiredRateConfigDisplayMeta> => {
    const map: Record<string, HiredRateConfigDisplayMeta> = {};
    for (const a of allAssignees) {
      map[a.assigneeKey] = {
        displayName: a.assigneeName,
        plateNumber: a.driverPlate || '',
      };
    }
    for (const row of calculatedRows) {
      map[row.record.uid] = {
        displayName: `${row.orderNumber} · ${row.customerName}`,
        plateNumber: row.driverPlate || '',
      };
    }
    return map;
  }, [allAssignees, calculatedRows]);

  const persistRateConfigToDb = useCallback(
    async (
      configToSave: CompletedJobsRateConfig,
      options?: { showSuccessToast?: boolean; silentError?: boolean }
    ): Promise<boolean> => {
      if (!dbSpreadsheetId) {
        if (options?.showSuccessToast) {
          onShowToast?.(
            'บันทึกการตั้งค่าไว้ในเครื่องแล้ว (ยังไม่ได้เชื่อมต่อ Google Sheets ฐานข้อมูลหลัก)',
            'info'
          );
        }
        return false;
      }
      setIsSavingRateConfig(true);
      try {
        const res = await saveHiredRateConfigToSheet(dbSpreadsheetId, configToSave, {
          displayMetaMap: buildRateDisplayMetaMap(),
          updatedBy: currentUser.name || 'เจ้าหน้าที่',
        });
        setRateConfigDbMeta({
          syncedFromDb: true,
          updatedAt: res.updatedAt,
          updatedBy: res.updatedBy,
        });
        if (options?.showSuccessToast) {
          onShowToast?.('บันทึกการตั้งค่าเรทและหัก ณ ที่จ่ายลงฐานข้อมูลเรียบร้อยแล้ว', 'success');
        }
        return true;
      } catch (err: any) {
        if (!options?.silentError) {
          onShowToast?.(
            `บันทึกในเครื่องแล้ว แต่ไม่สามารถบันทึกลงฐานข้อมูลได้: ${err?.message || err}`,
            'error'
          );
        }
        return false;
      } finally {
        setIsSavingRateConfig(false);
      }
    },
    [dbSpreadsheetId, buildRateDisplayMetaMap, currentUser.name, onShowToast]
  );

  const scheduleRateConfigDbSync = useCallback(
    (nextConfig: CompletedJobsRateConfig, delayMs = 650) => {
      if (!dbSpreadsheetId) return;
      if (rateSyncTimerRef.current !== null) {
        window.clearTimeout(rateSyncTimerRef.current);
      }
      rateSyncTimerRef.current = window.setTimeout(() => {
        rateSyncTimerRef.current = null;
        void persistRateConfigToDb(nextConfig, { showSuccessToast: false, silentError: false });
      }, delayMs);
    },
    [dbSpreadsheetId, persistRateConfigToDb]
  );

  // Quick Global Rate commit
  const handleGlobalRateChange = (rawVal: string) => {
    if (!canEdit) return;
    setGlobalRateDraft(rawVal);
    if (rawVal.trim() === '') {
      const next = updateRateConfig((prev) => ({ ...prev, globalRatePerPack: 0 }));
      scheduleRateConfigDbSync(next, 750);
      return;
    }
    const parsed = Number(rawVal);
    if (Number.isFinite(parsed) && parsed >= 0) {
      const next = updateRateConfig((prev) => ({ ...prev, globalRatePerPack: parsed }));
      scheduleRateConfigDbSync(next, 750);
    }
  };

  // Quick WHT toggle
  const handleSelectGlobalWht = (pct: CompletedJobWhtPercent) => {
    if (!canEdit) return;
    const next = updateRateConfig((prev) => ({ ...prev, globalWhtPercent: pct }));
    scheduleRateConfigDbSync(next, 350);
  };

  // Inline Row Rate Edit handlers
  const handleStartRowEdit = (row: CompletedJobExpenseRow) => {
    if (!canEdit) return;
    setEditingRowUid(row.record.uid);
    setEditingRowRateValue(String(row.ratePerPack));
  };

  const handleCommitRowEdit = (row: CompletedJobExpenseRow) => {
    if (!canEdit) return;
    const trimmed = editingRowRateValue.trim();
    const inheritedRate = Object.prototype.hasOwnProperty.call(rateConfig.driverRates, row.assigneeKey)
      ? rateConfig.driverRates[row.assigneeKey]
      : rateConfig.globalRatePerPack;

    if (trimmed === '') {
      // Empty clears override back to inherited rate
      const next = updateRateConfig((prev) => {
        const nextOverrides = { ...prev.rowRateOverrides };
        delete nextOverrides[row.record.uid];
        return { ...prev, rowRateOverrides: nextOverrides };
      });
      scheduleRateConfigDbSync(next, 350);
    } else {
      const parsed = Number(trimmed);
      if (Number.isFinite(parsed) && parsed >= 0) {
        const next = updateRateConfig((prev) => {
          const nextOverrides = { ...prev.rowRateOverrides };
          if (parsed === inheritedRate) {
            delete nextOverrides[row.record.uid];
          } else {
            nextOverrides[row.record.uid] = parsed;
          }
          return { ...prev, rowRateOverrides: nextOverrides };
        });
        scheduleRateConfigDbSync(next, 350);
      }
    }
    setEditingRowUid(null);
  };

  const handleResetRowOverride = (uid: string) => {
    if (!canEdit) return;
    const next = updateRateConfig((prev) => {
      const nextOverrides = { ...prev.rowRateOverrides };
      delete nextOverrides[uid];
      return { ...prev, rowRateOverrides: nextOverrides };
    });
    scheduleRateConfigDbSync(next, 350);
  };

  const handleClearAllRowOverrides = () => {
    if (!canEdit) return;
    const next = updateRateConfig((prev) => ({ ...prev, rowRateOverrides: {} }));
    scheduleRateConfigDbSync(next, 200);
    onShowToast?.('ล้างการปรับค่าขนส่งรายแถวทั้งหมดแล้ว', 'info');
  };

  // Open Rate & WHT Settings Modal
  const handleOpenRateModal = () => {
    setDraftGlobalRate(String(rateConfig.globalRatePerPack));
    setDraftGlobalWht(rateConfig.globalWhtPercent);
    const dRates: Record<string, string> = {};
    for (const [k, v] of Object.entries(rateConfig.driverRates)) {
      dRates[k] = String(v);
    }
    const dWht: Record<string, 'global' | CompletedJobWhtPercent> = {};
    for (const [k, v] of Object.entries(rateConfig.driverWht) as Array<[string, CompletedJobWhtPercent]>) {
      dWht[k] = v;
    }
    // Carry over any previously saved short-name keys into the new full-name assigneeKey
    for (const a of allAssignees) {
      if (
        dRates[a.assigneeKey] === undefined &&
        a.legacyAssigneeKey !== a.assigneeKey &&
        dRates[a.legacyAssigneeKey] !== undefined
      ) {
        dRates[a.assigneeKey] = dRates[a.legacyAssigneeKey];
        delete dRates[a.legacyAssigneeKey];
      }
      if (
        dWht[a.assigneeKey] === undefined &&
        a.legacyAssigneeKey !== a.assigneeKey &&
        dWht[a.legacyAssigneeKey] !== undefined
      ) {
        dWht[a.assigneeKey] = dWht[a.legacyAssigneeKey];
        delete dWht[a.legacyAssigneeKey];
      }
    }
    setDraftDriverRates(dRates);
    setDraftDriverWht(dWht);
    setModalDriverSearch('');
    setIsRateModalOpen(true);
  };

  const handleSaveRateModal = async () => {
    if (!canEdit || isSavingRateConfig) return;
    const parsedGlobal = Number(draftGlobalRate);
    const safeGlobal = Number.isFinite(parsedGlobal) && parsedGlobal >= 0 ? parsedGlobal : 0;

    const nextDriverRates: Record<string, number> = {};
    for (const [k, raw] of Object.entries(draftDriverRates)) {
      const trimmed = String(raw ?? '').trim();
      if (!trimmed) continue;
      const num = Number(trimmed);
      if (Number.isFinite(num) && num >= 0) {
        nextDriverRates[k] = num;
      }
    }

    const nextDriverWht: Record<string, CompletedJobWhtPercent> = {};
    for (const [k, val] of Object.entries(draftDriverWht)) {
      if (val === 0 || val === 1 || val === 3) {
        nextDriverWht[k] = val;
      }
    }

    if (rateSyncTimerRef.current !== null) {
      window.clearTimeout(rateSyncTimerRef.current);
      rateSyncTimerRef.current = null;
    }

    const nextConfig = updateRateConfig((prev) => ({
      ...prev,
      globalRatePerPack: safeGlobal,
      globalWhtPercent: draftGlobalWht,
      driverRates: nextDriverRates,
      driverWht: nextDriverWht,
    }));
    setGlobalRateDraft(String(safeGlobal));

    await persistRateConfigToDb(nextConfig, { showSuccessToast: true });
    setIsRateModalOpen(false);
  };

  const handleExportExcel = async () => {
    if (calculatedRows.length === 0) {
      onShowToast?.('ไม่มีข้อมูลสำหรับส่งออกตามเงื่อนไขที่เลือก', 'info');
      return;
    }
    setIsExporting(true);
    try {
      await exportCompletedJobsHiredExpensesToExcel(calculatedRows, driverSummaries, {
        periodLabel: activePeriodLabel,
        checkedFilterLabel: combinedDocStatusLabel,
      });
      onShowToast?.(
        `ส่งออกไฟล์ Excel (${calculatedRows.length.toLocaleString()} รายการ · 14 คอลัมน์) สำเร็จ`,
        'success'
      );
    } catch (err: any) {
      onShowToast?.(err?.message || 'เกิดข้อผิดพลาดในการส่งออกไฟล์ Excel', 'error');
    } finally {
      setIsExporting(false);
    }
  };

  const handleResetFilters = () => {
    setDeliveryStatusFilter('all');
    setCheckedFilter('all');
    setFleetTypeFilter('all');
    setPeriodMode('all');
    setSelectedDriverKey('all');
    setSelectedDistrict('all');
    setSearchQuery('');
  };

  const filteredModalAssignees = useMemo(() => {
    const q = modalDriverSearch.trim().toLowerCase();
    if (!q) return allAssignees;
    return allAssignees.filter(
      (a) =>
        a.assigneeName.toLowerCase().includes(q) ||
        a.driverPlate.toLowerCase().includes(q)
    );
  }, [allAssignees, modalDriverSearch]);

  const syncedTimeLabel = useMemo(() => {
    if (!dataset?.fetchedAt) return '';
    try {
      return new Date(dataset.fetchedAt).toLocaleTimeString('th-TH', {
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return '';
    }
  }, [dataset?.fetchedAt]);

  // Rows & summary for Print Modal
  const printRows = useMemo(() => {
    if (!printTarget) return [];
    if (printTarget === 'all') return calculatedRows;
    return printTarget.rows.map((r, idx) => ({ ...r, seq: idx + 1 }));
  }, [printTarget, calculatedRows]);

  const printTotals = useMemo(() => {
    if (!printTarget) {
      return { qty350ml: 0, qty600ml: 0, qty1500ml: 0, totalPacks: 0, totalFreight: 0, whtAmount: 0, netPayable: 0 };
    }
    if (printTarget === 'all') return totals;
    return {
      qty350ml: printTarget.qty350ml,
      qty600ml: printTarget.qty600ml,
      qty1500ml: printTarget.qty1500ml,
      totalPacks: printTarget.totalPacks,
      totalFreight: printTarget.totalFreight,
      whtAmount: printTarget.whtAmount,
      netPayable: printTarget.netPayable,
    };
  }, [printTarget, totals]);

  const printTargetBankInfo = useMemo(() => {
    if (!printTarget || printTarget === 'all') return null;
    return findFleetVehicleBankInfo(fleetVehicles, {
      plate: printTarget.driverPlate,
      assigneeName: printTarget.assigneeName,
      driverName: printTarget.assigneeName,
    });
  }, [fleetVehicles, printTarget]);

  const buildDocParams = useCallback(
    (target: 'all' | CompletedJobDriverSummary) => {
      const targetRows =
        target === 'all'
          ? calculatedRows
          : target.rows.map((r, idx) => ({ ...r, seq: idx + 1 }));
      const targetTotals =
        target === 'all'
          ? {
              qty350ml: totals.qty350ml,
              qty600ml: totals.qty600ml,
              qty1500ml: totals.qty1500ml,
              totalPacks: totals.totalPacks,
              totalFreight: totals.totalFreight,
              whtAmount: totals.whtAmount,
              netPayable: totals.netPayable,
            }
          : {
              qty350ml: target.qty350ml,
              qty600ml: target.qty600ml,
              qty1500ml: target.qty1500ml,
              totalPacks: target.totalPacks,
              totalFreight: target.totalFreight,
              whtAmount: target.whtAmount,
              netPayable: target.netPayable,
            };
      const driverBankInfo =
        target === 'all'
          ? null
          : findFleetVehicleBankInfo(fleetVehicles, {
              plate: target.driverPlate,
              assigneeName: target.assigneeName,
              driverName: target.assigneeName,
            });

      return {
        rows: targetRows,
        driverTarget: target === 'all' ? null : target,
        driverBankInfo,
        periodLabel: activePeriodLabel,
        checkedFilterLabel: combinedDocStatusLabel,
        preparedBy: currentUser.name || 'เจ้าหน้าที่',
        bahtText,
        totals: targetTotals,
      };
    },
    [
      calculatedRows,
      totals,
      fleetVehicles,
      activePeriodLabel,
      combinedDocStatusLabel,
      currentUser.name,
      bahtText,
    ]
  );

  const handleExecuteDocAction = useCallback(
    async (mode: 'print' | 'pdf', targetOverride?: 'all' | CompletedJobDriverSummary) => {
      const target = targetOverride ?? printTarget;
      if (!target) return;
      const params = buildDocParams(target);
      if (params.rows.length === 0) {
        onShowToast?.('ไม่มีข้อมูลสำหรับออกเอกสารตามเงื่อนไขที่เลือก', 'info');
        return;
      }

      setIsProcessingDoc(true);
      setIsDocMenuOpen(false);
      try {
        if (mode === 'print') {
          await printCompletedJobsHiredDocument(params);
        } else {
          await exportCompletedJobsHiredDocumentPdf(params);
          onShowToast?.(
            `ส่งออกไฟล์ PDF (${params.rows.length.toLocaleString()} รายการ · 14 คอลัมน์) สำเร็จ`,
            'success'
          );
        }
      } catch (err: any) {
        onShowToast?.(
          err?.message ||
            (mode === 'print'
              ? 'ไม่สามารถเปิดหน้าต่างสั่งพิมพ์ได้'
              : 'เกิดข้อผิดพลาดในการสร้างไฟล์ PDF'),
          'error'
        );
      } finally {
        setIsProcessingDoc(false);
      }
    },
    [printTarget, buildDocParams, onShowToast]
  );

  return (
    <div className="space-y-4">
      {/* 1. Header Action Bar (Single-Elevation Obsidian/Crisp Card) */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 lg:p-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-lg lg:text-xl font-bold text-slate-900 tracking-tight">
                คำนวณค่าใช้จ่ายรถจ้างจาก Completed_Jobs
              </h2>
              <span className="text-xs font-medium text-slate-500">
                ชีท Completed_Jobs · {completedRecords.length.toLocaleString()} รายการทั้งหมด
                {syncedTimeLabel ? ` · อัปเดต ${syncedTimeLabel} น.` : ''}
              </span>
            </div>
            <div className="flex items-center gap-2 mt-1 text-xs text-slate-500 flex-wrap">
              <span>แหล่งข้อมูล Google Sheets:</span>
              <a
                href={`https://docs.google.com/spreadsheets/d/${targetSpreadsheetId}/edit`}
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono text-blue-600 hover:text-blue-700 hover:underline inline-flex items-center gap-1"
              >
                <span>{targetSpreadsheetId.slice(0, 12)}...{targetSpreadsheetId.slice(-6)}</span>
                <ExternalLink className="w-3 h-3" />
              </a>
              <span>· คำนวณครบ 14 คอลัมน์</span>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => void loadData(true)}
              disabled={isRefreshing || isLoading}
              className="px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-slate-500 ${isRefreshing ? 'animate-spin' : ''}`} />
              <span>รีเฟรชข้อมูล</span>
            </button>

            {canEdit && (
              <button
                type="button"
                onClick={handleOpenRateModal}
                className="px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Settings2 className="w-3.5 h-3.5 text-slate-500" />
                <span>ตั้งค่าเรทรายผู้รับงาน</span>
                {totalDriverOverridesCount > 0 && (
                  <span className="text-[11px] font-bold text-blue-600">
                    ({totalDriverOverridesCount})
                  </span>
                )}
              </button>
            )}

            {/* Print / Export PDF Menu */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setIsDocMenuOpen((prev) => !prev)}
                disabled={calculatedRows.length === 0 || isProcessingDoc}
                className="px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40"
              >
                {isProcessingDoc ? (
                  <Loader2 className="w-3.5 h-3.5 text-blue-600 animate-spin" />
                ) : (
                  <Printer className="w-3.5 h-3.5 text-slate-500" />
                )}
                <span>พิมพ์ / ส่งออก PDF</span>
                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
              </button>

              {isDocMenuOpen && (
                <>
                  <div
                    className="fixed inset-0 z-30"
                    onClick={() => setIsDocMenuOpen(false)}
                  />
                  <div className="absolute right-0 mt-1.5 w-60 bg-white rounded-xl border border-slate-200 shadow-lg py-1.5 z-40">
                    <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      เลือกรูปแบบการออกเอกสาร
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleExecuteDocAction('print', 'all')}
                      className="w-full px-3 py-2 text-left text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-2.5 cursor-pointer"
                    >
                      <Printer className="w-4 h-4 text-blue-600 shrink-0" />
                      <div>
                        <div className="text-slate-900">สั่งพิมพ์เอกสารทันที</div>
                        <div className="text-[10px] font-normal text-slate-500">
                          พิมพ์ออกเครื่องพิมพ์ (A4 แนวนอน)
                        </div>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleExecuteDocAction('pdf', 'all')}
                      className="w-full px-3 py-2 text-left text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-2.5 cursor-pointer"
                    >
                      <FileText className="w-4 h-4 text-rose-600 shrink-0" />
                      <div>
                        <div className="text-slate-900">ส่งออกเป็นไฟล์ PDF</div>
                        <div className="text-[10px] font-normal text-slate-500">
                          ดาวน์โหลดไฟล์ .pdf ครบ 14 คอลัมน์
                        </div>
                      </div>
                    </button>
                    <div className="my-1 border-t border-slate-100" />
                    <button
                      type="button"
                      onClick={() => {
                        setIsDocMenuOpen(false);
                        setDocOutputMode('print');
                        setPrintTarget('all');
                      }}
                      className="w-full px-3 py-2 text-left text-xs font-medium text-slate-600 hover:bg-slate-50 flex items-center gap-2.5 cursor-pointer"
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span>เปิดดูตัวอย่างเอกสารก่อนพิมพ์ / PDF</span>
                    </button>
                  </div>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={() => void handleExportExcel()}
              disabled={isExporting || calculatedRows.length === 0}
              className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>{isExporting ? 'กำลังส่งออก...' : 'ส่งออก Excel (14 คอลัมน์)'}</span>
            </button>
          </div>
        </div>

        {/* Prompt if global rate is still 0 */}
        {isZeroRateWarning && canEdit && (
          <div className="mt-3.5 px-3.5 py-2.5 rounded-xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-amber-900">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                ยังไม่ได้กำหนด <strong>ค่าขนส่งต่อแพ็คกลาง</strong> (ปัจจุบัน ฿0.00/แพ็ค) — กรอกเรทกลางในแถบด้านล่างหรือกดตั้งค่าเรทรายผู้รับงานเพื่อคำนวณยอดจ่ายทันที
              </span>
            </div>
            <button
              type="button"
              onClick={handleOpenRateModal}
              className="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold text-xs shrink-0 cursor-pointer transition-colors"
            >
              ตั้งค่าเรทเลย
            </button>
          </div>
        )}
      </div>

      {/* 2. Error State */}
      {errorMsg && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-rose-800">
            <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-bold">ไม่สามารถโหลดข้อมูลจากชีท Completed_Jobs ได้</p>
              <p className="text-xs text-rose-700 mt-0.5">{errorMsg}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadData(true)}
            className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shrink-0 cursor-pointer transition-colors"
          >
            ลองเชื่อมต่อใหม่
          </button>
        </div>
      )}

      {/* 3. KPI Summary Strip (4 Single-Elevation Cards) */}
      {isLoading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="bg-white rounded-2xl border border-slate-200 p-4 animate-pulse"
            >
              <div className="h-3 w-28 bg-slate-200 rounded mb-3" />
              <div className="h-7 w-36 bg-slate-200 rounded mb-2" />
              <div className="h-3 w-44 bg-slate-100 rounded" />
            </div>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          <div className="bg-white rounded-2xl border border-slate-200 p-4">
            <p className="text-xs font-semibold text-slate-500">จำนวนงาน · รวมแพ็ค</p>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="text-2xl font-bold text-slate-900 tabular-nums">
                {formatInt(totals.totalPacks)}
              </span>
              <span className="text-xs font-medium text-slate-500">
                แพ็ค ({formatInt(totals.jobCount)} งาน)
              </span>
            </div>
            <p className="mt-1.5 text-[11px] text-slate-500 tabular-nums">
              350ml: {formatInt(totals.qty350ml)} · 600ml: {formatInt(totals.qty600ml)} · 1500ml: {formatInt(totals.qty1500ml)}
            </p>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-4">
            <p className="text-xs font-semibold text-slate-500">รวมค่าขนส่ง (ก่อนหัก)</p>
            <div className="mt-1.5 flex items-baseline gap-1.5">
              <span className="text-2xl font-bold text-slate-900 tabular-nums">
                ฿{formatMoney(totals.totalFreight)}
              </span>
            </div>
            <p className="mt-1.5 text-[11px] text-slate-500 tabular-nums">
              เรทกลาง ฿{formatMoney(rateConfig.globalRatePerPack)}/แพ็ค · {driverSummaries.length} ผู้รับงาน
            </p>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-4">
            <p className="text-xs font-semibold text-slate-500">หัก ณ ที่จ่ายรวม</p>
            <div className="mt-1.5 flex items-baseline gap-1.5">
              <span
                className={`text-2xl font-bold tabular-nums ${
                  totals.whtAmount > 0 ? 'text-amber-700' : 'text-slate-400'
                }`}
              >
                ฿{formatMoney(totals.whtAmount)}
              </span>
            </div>
            <p className="mt-1.5 text-[11px] text-slate-500">
              เกณฑ์ที่ใช้งาน: {totals.whtSummaryLabel}
            </p>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-4">
            <p className="text-xs font-semibold text-slate-500">คงเหลือยอดจ่ายสุทธิ</p>
            <div className="mt-1.5 flex items-baseline gap-1.5">
              <span className="text-2xl font-bold text-emerald-700 tabular-nums">
                ฿{formatMoney(totals.netPayable)}
              </span>
            </div>
            <p className="mt-1.5 text-[11px] text-slate-500 truncate" title={bahtText(totals.netPayable)}>
              {bahtText(totals.netPayable)}
            </p>
          </div>
        </div>
      )}

      {/* 4. Filter & Quick Rate/WHT Control Bar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3.5">
        {/* Row 1: Delivery Status Filter + Checked Filter + Period Filter */}
        <div className="flex flex-col gap-3 pb-3.5 border-b border-slate-100">
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
            {/* Delivery Status & Checked Status Segmented Controls */}
            <div className="flex items-center gap-x-4 gap-y-2.5 flex-wrap">
              {/* Delivery Status Filter (จัดส่งสำเร็จ / เลื่อนส่ง / ยกเลิก) */}
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-semibold text-slate-500 inline-flex items-center gap-1">
                  <Filter className="w-3.5 h-3.5" />
                  สถานะจัดส่ง:
                </span>
                <div className="inline-flex items-center p-1 bg-slate-100 rounded-xl flex-wrap">
                  {(
                    [
                      {
                        id: 'all',
                        label: `ทั้งหมด (${formatInt(deliveryStatusCounts.total)})`,
                        activeClass: 'bg-slate-900 text-white',
                      },
                      {
                        id: 'completed',
                        label: `จัดส่งสำเร็จ (${formatInt(deliveryStatusCounts.completed)})`,
                        activeClass: 'bg-emerald-700 text-white',
                      },
                      {
                        id: 'postponed',
                        label: `เลื่อนส่ง (${formatInt(deliveryStatusCounts.postponed)})`,
                        activeClass: 'bg-amber-600 text-white',
                      },
                      {
                        id: 'cancelled',
                        label: `ยกเลิก (${formatInt(deliveryStatusCounts.cancelled)})`,
                        activeClass: 'bg-rose-600 text-white',
                      },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setDeliveryStatusFilter(item.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer tabular-nums ${
                        deliveryStatusFilter === item.id
                          ? item.activeClass
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Checked Status Segmented Control */}
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-semibold text-slate-500">
                  สถานะเช็ค:
                </span>
                <div className="inline-flex items-center p-1 bg-slate-100 rounded-xl">
                  {(
                    [
                      { id: 'all', label: `ทั้งหมด (${formatInt(checkedCounts.total)})` },
                      { id: 'checked', label: `เช็คแล้ว (${formatInt(checkedCounts.checked)})` },
                      { id: 'unchecked', label: `ยังไม่เช็ค (${formatInt(checkedCounts.unchecked)})` },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setCheckedFilter(item.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer tabular-nums ${
                        checkedFilter === item.id
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Fleet Ownership Type Segmented Control (รถบริษัท / รถร่วม / รถเงินสด) */}
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-semibold text-slate-500">
                  ประเภทกองรถ:
                </span>
                <div className="inline-flex items-center p-1 bg-slate-100 rounded-xl flex-wrap">
                  {(
                    [
                      {
                        id: 'all',
                        label: `ทั้งหมด (${formatInt(fleetTypeCounts.total)})`,
                        activeClass: 'bg-slate-900 text-white',
                      },
                      {
                        id: 'company',
                        label: `รถบริษัท (${formatInt(fleetTypeCounts.company)})`,
                        activeClass: 'bg-blue-700 text-white',
                      },
                      {
                        id: 'hired',
                        label: `รถร่วม (${formatInt(fleetTypeCounts.hired)})`,
                        activeClass: 'bg-violet-700 text-white',
                      },
                      {
                        id: 'cash',
                        label: `รถเงินสด (${formatInt(fleetTypeCounts.cash)})`,
                        activeClass: 'bg-emerald-700 text-white',
                      },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setFleetTypeFilter(item.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer tabular-nums ${
                        fleetTypeFilter === item.id
                          ? item.activeClass
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

          {/* Date Period Presets */}
          <div className="flex items-center gap-2 flex-wrap">
            <div className="inline-flex items-center p-1 bg-slate-100 rounded-xl flex-wrap">
              {(
                [
                  { id: 'all', label: 'ทั้งหมด' },
                  { id: 'today', label: 'วันนี้' },
                  { id: 'this_week', label: 'สัปดาห์นี้' },
                  { id: 'this_month', label: 'เดือนนี้' },
                  { id: 'custom', label: 'ช่วงวันที่' },
                ] as const
              ).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPeriodMode(p.id)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    periodMode === p.id
                      ? 'bg-white text-blue-700 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>

            {periodMode === 'custom' && (
              <div className="inline-flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs">
                <input
                  type="date"
                  value={customStartDate}
                  onChange={(e) => setCustomStartDate(e.target.value)}
                  className="bg-transparent font-medium text-slate-700 focus:outline-none"
                />
                <span className="text-slate-400">ถึง</span>
                <input
                  type="date"
                  value={customEndDate}
                  onChange={(e) => setCustomEndDate(e.target.value)}
                  className="bg-transparent font-medium text-slate-700 focus:outline-none"
                />
              </div>
            )}
          </div>
          </div>
        </div>

        {/* Row 2: Dropdowns + Search + Quick Global Rate & WHT Controls */}
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-12 gap-3 items-end">
          {/* Assignee Filter */}
          <div className="xl:col-span-3">
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">
              ชื่อผู้รับงาน ({allAssignees.length} ราย)
            </label>
            <select
              value={selectedDriverKey}
              onChange={(e) => setSelectedDriverKey(e.target.value)}
              className="w-full h-9 text-xs font-medium bg-slate-50 border border-slate-200 rounded-xl px-3 text-slate-700 focus:outline-none focus:border-blue-500"
            >
              <option value="all">ผู้รับงานทั้งหมด</option>
              {allAssignees.map((a) => (
                <option key={a.assigneeKey} value={a.assigneeKey}>
                  {a.assigneeName}
                  {a.driverPlate && a.driverPlate !== a.assigneeName ? ` (${a.driverPlate})` : ''}
                  {a.ownershipType ? ` · ${FLEET_TYPE_LABELS[a.ownershipType]}` : ''} · {a.count} งาน
                </option>
              ))}
            </select>
          </div>

          {/* District Filter */}
          <div className="xl:col-span-2">
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">
              เขต / พื้นที่
            </label>
            <select
              value={selectedDistrict}
              onChange={(e) => setSelectedDistrict(e.target.value)}
              className="w-full h-9 text-xs font-medium bg-slate-50 border border-slate-200 rounded-xl px-3 text-slate-700 focus:outline-none focus:border-blue-500"
            >
              <option value="all">ทุกพื้นที่</option>
              {allDistricts.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>

          {/* Search */}
          <div className="xl:col-span-3">
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">
              ค้นหาคำสั่งซื้อ / ลูกค้า / สถานที่
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="เลขคำสั่งซื้อ, ชื่อลูกค้า, ผู้รับงาน..."
                className="w-full h-9 pl-8 pr-7 text-xs bg-slate-50 border border-slate-200 rounded-xl text-slate-700 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  aria-label="ล้างคำค้นหา"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Quick Global Rate per Pack */}
          <div className="xl:col-span-2">
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">
              เรทกลาง (บาท / แพ็ค)
            </label>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-400">
                ฿
              </span>
              <input
                type="number"
                min="0"
                step="0.5"
                disabled={!canEdit}
                value={globalRateDraft}
                onChange={(e) => handleGlobalRateChange(e.target.value)}
                onBlur={() => setGlobalRateDraft(String(rateConfig.globalRatePerPack))}
                className="w-full h-9 pl-7 pr-3 text-xs font-bold text-right tabular-nums bg-slate-50 border border-slate-200 rounded-xl text-slate-900 focus:outline-none focus:border-blue-500 disabled:opacity-60"
              />
            </div>
          </div>

          {/* Quick WHT Segmented Switcher (0% | 1% | 3%) */}
          <div className="xl:col-span-2">
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">
              หัก ณ ที่จ่าย (ค่ากลาง)
            </label>
            <div className="grid grid-cols-3 p-0.5 bg-slate-100 rounded-xl h-9 items-center">
              {WHT_OPTIONS.map((pct) => (
                <button
                  key={pct}
                  type="button"
                  disabled={!canEdit}
                  onClick={() => handleSelectGlobalWht(pct)}
                  className={`h-8 rounded-lg text-xs font-bold tabular-nums transition-colors cursor-pointer disabled:cursor-not-allowed ${
                    rateConfig.globalWhtPercent === pct
                      ? pct === 0
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'bg-amber-600 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {pct}%
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Active filter / override status footer */}
        {(hasActiveFilters || totalRowOverridesCount > 0) && (
          <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 flex-wrap text-xs">
            <span className="text-slate-500">
              แสดงผล <strong className="text-slate-800">{formatInt(calculatedRows.length)}</strong> จาก{' '}
              {formatInt(completedRecords.length)} รายการ
              {totals.rowOverrideCount > 0
                ? ` · ปรับราคาเฉพาะแถว ${totals.rowOverrideCount} แถว`
                : ''}
            </span>
            <div className="flex items-center gap-2">
              {canEdit && totalRowOverridesCount > 0 && (
                <button
                  type="button"
                  onClick={handleClearAllRowOverrides}
                  className="text-xs font-semibold text-amber-700 hover:text-amber-800 inline-flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>ล้างเรทที่ปรับรายแถว ({totalRowOverridesCount})</span>
                </button>
              )}
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="text-xs font-semibold text-blue-600 hover:text-blue-700 inline-flex items-center gap-1 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>ล้างตัวกรอง</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* 5. Collapsible Per-Driver Payout Summary */}
      {!isLoading && driverSummaries.length > 0 && (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <button
            type="button"
            onClick={() => setShowDriverSummary((prev) => !prev)}
            className="w-full px-4 py-3 flex items-center justify-between text-left hover:bg-slate-50/70 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-slate-600" />
              <span className="text-sm font-bold text-slate-900">
                สรุปยอดจ่ายรายผู้รับงาน ({driverSummaries.length} ราย)
              </span>
              <span className="text-xs text-slate-500 hidden sm:inline">
                · คลิกชื่อเพื่อกรองตาราง หรือกดพิมพ์ใบสรุปจ่ายรายคน
              </span>
            </div>
            {showDriverSummary ? (
              <ChevronUp className="w-4 h-4 text-slate-400" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-400" />
            )}
          </button>

          {showDriverSummary && (
            <div className="border-t border-slate-200 overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2.5 px-3 text-left font-semibold">ชื่อผู้รับงาน</th>
                    <th className="py-2.5 px-3 text-right font-semibold">งาน</th>
                    <th className="py-2.5 px-3 text-right font-semibold">350ML</th>
                    <th className="py-2.5 px-3 text-right font-semibold">600ml</th>
                    <th className="py-2.5 px-3 text-right font-semibold">1500 ml</th>
                    <th className="py-2.5 px-3 text-right font-semibold">รวมแพ็ค</th>
                    <th className="py-2.5 px-3 text-right font-semibold">เรท / WHT</th>
                    <th className="py-2.5 px-3 text-right font-semibold">รวมค่าขนส่ง</th>
                    <th className="py-2.5 px-3 text-right font-semibold">หัก ณ ที่จ่าย</th>
                    <th className="py-2.5 px-3 text-right font-semibold">คงเหลือยอดจ่าย</th>
                    <th className="py-2.5 px-3 text-right font-semibold">จัดการ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {driverSummaries.map((d) => {
                    const isSelected = selectedDriverKey === d.assigneeKey;
                    const effRate = d.configuredRate ?? rateConfig.globalRatePerPack;
                    const effWht = d.configuredWht ?? rateConfig.globalWhtPercent;
                    return (
                      <tr
                        key={d.assigneeKey}
                        className={`transition-colors ${
                          isSelected ? 'bg-blue-50/60' : 'hover:bg-slate-50/70'
                        }`}
                      >
                        <td className="py-2.5 px-3 text-left">
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedDriverKey((prev) =>
                                prev === d.assigneeKey ? 'all' : d.assigneeKey
                              )
                            }
                            className="text-left group cursor-pointer"
                          >
                            <div className="font-semibold text-slate-900 group-hover:text-blue-700">
                              {d.assigneeName}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {d.driverPlate && d.driverPlate !== d.assigneeName
                                ? `${d.driverPlate} · `
                                : ''}
                              เช็คแล้ว {d.checkedCount}/{d.jobCount}
                            </div>
                          </button>
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-slate-700">
                          {formatInt(d.jobCount)}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-slate-600">
                          {formatInt(d.qty350ml)}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-slate-600">
                          {formatInt(d.qty600ml)}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-slate-600">
                          {formatInt(d.qty1500ml)}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums font-bold text-slate-900">
                          {formatInt(d.totalPacks)}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-slate-600 whitespace-nowrap">
                          <span className={d.configuredRate !== undefined ? 'text-blue-700 font-semibold' : ''}>
                            ฿{formatMoney(effRate)}
                          </span>
                          <span className="text-slate-300 mx-1">/</span>
                          <span className={effWht > 0 ? 'text-amber-700 font-semibold' : ''}>
                            {effWht}%
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums font-medium text-slate-900">
                          ฿{formatMoney(d.totalFreight)}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-amber-700">
                          {d.whtAmount > 0 ? `฿${formatMoney(d.whtAmount)}` : '-'}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums font-bold text-emerald-700">
                          ฿{formatMoney(d.netPayable)}
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => {
                              setDocOutputMode('print');
                              setPrintTarget(d);
                            }}
                            className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
                          >
                            <Printer className="w-3 h-3 text-slate-500" />
                            <span>พิมพ์ / PDF</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 6. Main 14-Column Ledger Table (Desktop) + Card List (Mobile) */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="text-sm font-bold text-slate-900">
              ตารางคำนวณค่าขนส่งรถจ้าง (14 คอลัมน์)
            </h3>
            <span className="text-xs text-slate-500">
              {formatInt(calculatedRows.length)} รายการ
              {canEdit ? ' · คลิกตัวเลขในคอลัมน์ "ค่าขนส่งต่อแพ็ค" เพื่อปรับรายแถวได้ทันที' : ''}
            </span>
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-600">
            <span>แสดงต่อหน้า:</span>
            <select
              value={pageSize}
              onChange={(e) => setPageSize(Number(e.target.value))}
              className="h-7 px-2 rounded-lg border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700 focus:outline-none"
            >
              <option value={50}>50 แถว</option>
              <option value={100}>100 แถว</option>
              <option value={200}>200 แถว</option>
              <option value={0}>ทั้งหมด</option>
            </select>
          </div>
        </div>

        {/* Loading Skeleton */}
        {isLoading ? (
          <div className="p-4 space-y-2.5 animate-pulse">
            {[0, 1, 2, 3, 4, 5, 6].map((i) => (
              <div key={i} className="h-9 bg-slate-100 rounded-lg" />
            ))}
          </div>
        ) : calculatedRows.length === 0 ? (
          /* Empty State */
          <div className="py-14 px-6 text-center">
            <SlidersHorizontal className="w-8 h-8 text-slate-300 mx-auto mb-3" />
            <p className="text-sm font-bold text-slate-700">
              ไม่พบรายการจากชีท Completed_Jobs ตามเงื่อนไขที่เลือก
            </p>
            <p className="text-xs text-slate-500 mt-1">
              ลองปรับช่วงวันที่จัดส่ง สถานะการเช็ค หรือคำค้นหาใหม่อีกครั้ง
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="mt-4 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer transition-colors"
              >
                ล้างตัวกรองทั้งหมด
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Desktop 14-Column Ledger Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-xs border-collapse min-w-[1320px]">
                <thead>
                  <tr className="bg-slate-900 text-slate-100 text-[11px] tracking-wide">
                    <th className="py-2.5 px-2.5 text-center font-semibold w-12">ลำดับ</th>
                    <th className="py-2.5 px-2.5 text-left font-semibold whitespace-nowrap">วันที่จัดส่ง</th>
                    <th className="py-2.5 px-2.5 text-left font-semibold whitespace-nowrap">ชื่อผู้รับงาน</th>
                    <th className="py-2.5 px-2.5 text-left font-semibold whitespace-nowrap">หมายเลขคำสั่งซื้อ</th>
                    <th className="py-2.5 px-2.5 text-left font-semibold whitespace-nowrap">ชื่อลูกค้า</th>
                    <th className="py-2.5 px-2.5 text-left font-semibold min-w-[180px]">สถานที่</th>
                    <th className="py-2.5 px-2.5 text-right font-semibold whitespace-nowrap">ขนาดน้ำ 350ML</th>
                    <th className="py-2.5 px-2.5 text-right font-semibold whitespace-nowrap">ขนาดน้ำ 600ml</th>
                    <th className="py-2.5 px-2.5 text-right font-semibold whitespace-nowrap">ขนาดน้ำ 1500 ml</th>
                    <th className="py-2.5 px-2.5 text-right font-semibold whitespace-nowrap">รวมแพ็ค</th>
                    <th className="py-2.5 px-2.5 text-right font-semibold whitespace-nowrap">ค่าขนส่งต่อแพ็ค</th>
                    <th className="py-2.5 px-2.5 text-right font-semibold whitespace-nowrap">รวมค่าขนส่ง</th>
                    <th className="py-2.5 px-2.5 text-right font-semibold whitespace-nowrap">หัก ณ ที่จ่าย</th>
                    <th className="py-2.5 px-2.5 text-right font-semibold whitespace-nowrap">คงเหลือยอดจ่าย</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {paginatedRows.map((row) => {
                    const isEditingThis = editingRowUid === row.record.uid;
                    const rowDeliveryStatus = classifyCompletedJobStatus(row.record.status);
                    const rowTintClass =
                      rowDeliveryStatus === 'cancelled'
                        ? 'bg-rose-50/40 hover:bg-rose-50/70'
                        : rowDeliveryStatus === 'postponed'
                        ? 'bg-amber-50/40 hover:bg-amber-50/70'
                        : 'hover:bg-slate-50/80';
                    return (
                      <tr
                        key={row.record.uid}
                        className={`${rowTintClass} transition-colors align-middle`}
                      >
                        {/* 1. ลำดับ */}
                        <td className="py-2 px-2.5 text-center tabular-nums text-slate-500">
                          {row.seq}
                        </td>

                        {/* 2. วันที่จัดส่ง */}
                        <td className="py-2 px-2.5 text-left whitespace-nowrap">
                          <div className="font-medium text-slate-800 tabular-nums">
                            {row.deliveredDateDisplay}
                          </div>
                          {row.deliveredTimeOnly && (
                            <div className="text-[10px] text-slate-400 tabular-nums">
                              {row.deliveredTimeOnly}
                            </div>
                          )}
                        </td>

                        {/* 3. ชื่อผู้รับงาน */}
                        <td className="py-2 px-2.5 text-left">
                          <div className="font-semibold text-slate-900 truncate max-w-[150px]" title={row.assigneeName}>
                            {row.assigneeName}
                          </div>
                          {row.driverPlate && row.driverPlate !== row.assigneeName && (
                            <div className="text-[10px] text-slate-400 truncate max-w-[150px]">
                              {row.driverPlate}
                            </div>
                          )}
                        </td>

                        {/* 4. หมายเลขคำสั่งซื้อ */}
                        <td className="py-2 px-2.5 text-left whitespace-nowrap">
                          <div className="font-mono text-[11px] text-slate-700">
                            {row.orderNumber}
                          </div>
                          {rowDeliveryStatus === 'postponed' && (
                            <div
                              className="text-[10px] font-semibold text-amber-700"
                              title={row.record.status || 'เลื่อนส่ง'}
                            >
                              {row.record.status || 'เลื่อนส่ง'}
                            </div>
                          )}
                          {rowDeliveryStatus === 'cancelled' && (
                            <div
                              className="text-[10px] font-semibold text-rose-700"
                              title={row.record.status || 'ยกเลิก'}
                            >
                              {row.record.status || 'ยกเลิก'}
                            </div>
                          )}
                        </td>

                        {/* 5. ชื่อลูกค้า */}
                        <td className="py-2 px-2.5 text-left">
                          <div className="flex items-center gap-1.5 max-w-[170px]">
                            <span
                              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                row.isChecked ? 'bg-emerald-500' : 'bg-amber-400'
                              }`}
                              title={row.isChecked ? 'เช็คแล้ว' : 'ยังไม่เช็ค'}
                            />
                            <span className="text-slate-800 truncate" title={row.customerName}>
                              {row.customerName}
                            </span>
                          </div>
                        </td>

                        {/* 6. สถานที่ */}
                        <td className="py-2 px-2.5 text-left">
                          <div
                            className="text-slate-600 truncate max-w-[220px]"
                            title={row.locationText}
                          >
                            {row.locationText}
                          </div>
                        </td>

                        {/* 7. ขนาดน้ำ 350ML */}
                        <td className="py-2 px-2.5 text-right tabular-nums text-slate-700">
                          {row.qty350ml > 0 ? formatInt(row.qty350ml) : <span className="text-slate-300">0</span>}
                        </td>

                        {/* 8. ขนาดน้ำ 600ml */}
                        <td className="py-2 px-2.5 text-right tabular-nums text-slate-700">
                          {row.qty600ml > 0 ? formatInt(row.qty600ml) : <span className="text-slate-300">0</span>}
                        </td>

                        {/* 9. ขนาดน้ำ 1500 ml */}
                        <td className="py-2 px-2.5 text-right tabular-nums text-slate-700">
                          {row.qty1500ml > 0 ? formatInt(row.qty1500ml) : <span className="text-slate-300">0</span>}
                        </td>

                        {/* 10. รวมแพ็ค */}
                        <td className="py-2 px-2.5 text-right tabular-nums font-bold text-slate-900">
                          {formatInt(row.totalPacks)}
                        </td>

                        {/* 11. ค่าขนส่งต่อแพ็ค (Inline Editable) */}
                        <td className="py-2 px-2.5 text-right tabular-nums whitespace-nowrap">
                          {isEditingThis ? (
                            <input
                              type="number"
                              min="0"
                              step="0.5"
                              autoFocus
                              value={editingRowRateValue}
                              onChange={(e) => setEditingRowRateValue(e.target.value)}
                              onBlur={() => handleCommitRowEdit(row)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') handleCommitRowEdit(row);
                                if (e.key === 'Escape') setEditingRowUid(null);
                              }}
                              className="w-20 h-7 px-2 text-right text-xs font-bold tabular-nums border border-blue-500 rounded-lg bg-white text-slate-900 focus:outline-none"
                            />
                          ) : (
                            <div className="inline-flex items-center justify-end gap-1">
                              {canEdit ? (
                                <button
                                  type="button"
                                  onClick={() => handleStartRowEdit(row)}
                                  title={
                                    row.rateSource === 'row'
                                      ? 'ปรับราคาเฉพาะแถว (คลิกเพื่อแก้ไข)'
                                      : row.rateSource === 'driver'
                                      ? 'ใช้เรทประจำผู้รับงาน (คลิกเพื่อปรับเฉพาะแถว)'
                                      : 'ใช้เรทกลาง (คลิกเพื่อปรับเฉพาะแถว)'
                                  }
                                  className={`px-2 py-0.5 rounded-md border text-xs font-semibold tabular-nums transition-colors cursor-pointer ${
                                    row.rateSource === 'row'
                                      ? 'border-blue-300 bg-blue-50 text-blue-700'
                                      : row.rateSource === 'driver'
                                      ? 'border-indigo-200 bg-indigo-50/50 text-indigo-700 hover:border-indigo-300'
                                      : 'border-transparent hover:border-slate-300 hover:bg-slate-100 text-slate-800'
                                  }`}
                                >
                                  {formatMoney(row.ratePerPack)}
                                </button>
                              ) : (
                                <span className="text-slate-800 font-medium">
                                  {formatMoney(row.ratePerPack)}
                                </span>
                              )}

                              {canEdit && row.rateSource === 'row' && (
                                <button
                                  type="button"
                                  onClick={() => handleResetRowOverride(row.record.uid)}
                                  title="คืนค่ากลับเป็นเรทมาตรฐาน"
                                  className="text-slate-400 hover:text-slate-700 p-0.5 cursor-pointer"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          )}
                        </td>

                        {/* 12. รวมค่าขนส่ง */}
                        <td className="py-2 px-2.5 text-right tabular-nums font-semibold text-slate-900">
                          {formatMoney(row.totalFreight)}
                        </td>

                        {/* 13. หัก ณ ที่จ่าย */}
                        <td className="py-2 px-2.5 text-right tabular-nums">
                          <span
                            className={row.whtAmount > 0 ? 'text-amber-700 font-medium' : 'text-slate-400'}
                            title={`หัก ณ ที่จ่าย ${row.whtPercent}%`}
                          >
                            {formatMoney(row.whtAmount)}
                          </span>
                        </td>

                        {/* 14. คงเหลือยอดจ่าย */}
                        <td className="py-2 px-2.5 text-right tabular-nums font-bold text-emerald-700">
                          {formatMoney(row.netPayable)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="bg-slate-100 border-t-2 border-slate-300 text-slate-900 font-bold">
                    <td colSpan={6} className="py-3 px-3 text-right text-xs">
                      รวมทั้งสิ้น ({formatInt(totals.jobCount)} รายการตามตัวกรอง)
                    </td>
                    <td className="py-3 px-2.5 text-right tabular-nums">{formatInt(totals.qty350ml)}</td>
                    <td className="py-3 px-2.5 text-right tabular-nums">{formatInt(totals.qty600ml)}</td>
                    <td className="py-3 px-2.5 text-right tabular-nums">{formatInt(totals.qty1500ml)}</td>
                    <td className="py-3 px-2.5 text-right tabular-nums">{formatInt(totals.totalPacks)}</td>
                    <td className="py-3 px-2.5 text-right text-slate-400">-</td>
                    <td className="py-3 px-2.5 text-right tabular-nums">{formatMoney(totals.totalFreight)}</td>
                    <td className="py-3 px-2.5 text-right tabular-nums text-amber-700">
                      {formatMoney(totals.whtAmount)}
                    </td>
                    <td className="py-3 px-2.5 text-right tabular-nums text-emerald-700">
                      {formatMoney(totals.netPayable)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* Mobile Responsive Card List */}
            <div className="md:hidden divide-y divide-slate-200">
              {paginatedRows.map((row) => {
                const mobileDeliveryStatus = classifyCompletedJobStatus(row.record.status);
                return (
                <div key={row.record.uid} className="p-3.5 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap text-xs">
                        <span className="font-mono text-slate-400">#{row.seq}</span>
                        <span className="font-mono font-bold text-slate-800">{row.orderNumber}</span>
                        <span
                          className={`inline-flex items-center gap-1 text-[11px] font-semibold ${
                            row.isChecked ? 'text-emerald-700' : 'text-amber-700'
                          }`}
                        >
                          {row.isChecked ? (
                            <CheckCircle2 className="w-3 h-3" />
                          ) : (
                            <Clock className="w-3 h-3" />
                          )}
                          {row.isChecked ? 'เช็คแล้ว' : 'ยังไม่เช็ค'}
                        </span>
                        {mobileDeliveryStatus === 'postponed' && (
                          <span className="text-[11px] font-semibold text-amber-700">
                            · {row.record.status || 'เลื่อนส่ง'}
                          </span>
                        )}
                        {mobileDeliveryStatus === 'cancelled' && (
                          <span className="text-[11px] font-semibold text-rose-700">
                            · {row.record.status || 'ยกเลิก'}
                          </span>
                        )}
                      </div>
                      <p className="text-sm font-bold text-slate-900 mt-0.5">{row.customerName}</p>
                      <p className="text-xs text-slate-500">
                        ผู้รับงาน: <span className="font-semibold text-slate-700">{row.assigneeName}</span> · {row.deliveredDateDisplay}
                      </p>
                      <p className="text-[11px] text-slate-500 line-clamp-1 mt-0.5">{row.locationText}</p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-[11px] text-slate-500">คงเหลือจ่าย</p>
                      <p className="text-base font-bold text-emerald-700 tabular-nums">
                        ฿{formatMoney(row.netPayable)}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-4 gap-2 text-center bg-slate-50 rounded-xl py-2 px-2 text-[11px] tabular-nums">
                    <div>
                      <div className="text-slate-400">350ML</div>
                      <div className="font-bold text-slate-800">{formatInt(row.qty350ml)}</div>
                    </div>
                    <div>
                      <div className="text-slate-400">600ml</div>
                      <div className="font-bold text-slate-800">{formatInt(row.qty600ml)}</div>
                    </div>
                    <div>
                      <div className="text-slate-400">1500 ml</div>
                      <div className="font-bold text-slate-800">{formatInt(row.qty1500ml)}</div>
                    </div>
                    <div>
                      <div className="text-slate-400">รวมแพ็ค</div>
                      <div className="font-bold text-slate-900">{formatInt(row.totalPacks)}</div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 text-xs pt-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-slate-500">เรท/แพ็ค:</span>
                      {canEdit ? (
                        <input
                          type="number"
                          min="0"
                          step="0.5"
                          defaultValue={row.ratePerPack}
                          key={`${row.record.uid}-${row.ratePerPack}`}
                          onBlur={(e) => {
                            const val = e.target.value.trim();
                            const num = Number(val);
                            const inherited = Object.prototype.hasOwnProperty.call(
                              rateConfig.driverRates,
                              row.assigneeKey
                            )
                              ? rateConfig.driverRates[row.assigneeKey]
                              : rateConfig.globalRatePerPack;
                            if (val === '' || (Number.isFinite(num) && num === inherited)) {
                              handleResetRowOverride(row.record.uid);
                            } else if (Number.isFinite(num) && num >= 0) {
                              const next = updateRateConfig((prev) => ({
                                ...prev,
                                rowRateOverrides: {
                                  ...prev.rowRateOverrides,
                                  [row.record.uid]: num,
                                },
                              }));
                              scheduleRateConfigDbSync(next, 350);
                            }
                          }}
                          className="w-16 h-7 px-2 text-right font-bold tabular-nums border border-slate-300 rounded-lg bg-white text-slate-900"
                        />
                      ) : (
                        <span className="font-bold tabular-nums">฿{formatMoney(row.ratePerPack)}</span>
                      )}
                    </div>
                    <div className="text-right tabular-nums text-[11px] text-slate-600">
                      ค่าขนส่ง ฿{formatMoney(row.totalFreight)} · หัก {row.whtPercent}% (฿{formatMoney(row.whtAmount)})
                    </div>
                  </div>
                </div>
                );
              })}

              {/* Mobile Totals Bar */}
              <div className="p-3.5 bg-slate-100 text-xs flex items-center justify-between">
                <div>
                  <div className="font-bold text-slate-900">รวมทั้งสิ้น ({formatInt(totals.jobCount)} งาน)</div>
                  <div className="text-[11px] text-slate-600 tabular-nums">
                    รวม {formatInt(totals.totalPacks)} แพ็ค · หัก ณ ที่จ่าย ฿{formatMoney(totals.whtAmount)}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[11px] text-slate-500">คงเหลือยอดจ่าย</div>
                  <div className="text-base font-bold text-emerald-700 tabular-nums">
                    ฿{formatMoney(totals.netPayable)}
                  </div>
                </div>
              </div>
            </div>

            {/* Pagination Bar */}
            {pageSize > 0 && totalPages > 1 && (
              <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between gap-2 text-xs text-slate-600">
                <span className="tabular-nums">
                  หน้า {safePage} จาก {totalPages} (แสดง {(safePage - 1) * pageSize + 1}–
                  {Math.min(safePage * pageSize, calculatedRows.length)} จาก {formatInt(calculatedRows.length)} รายการ)
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                    aria-label="หน้าก่อนหน้า"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                    className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                    aria-label="หน้าถัดไป"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* 7. Rate & WHT Configuration Modal */}
      {isRateModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-2xl max-h-[88vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  ตั้งค่าเรทค่าขนส่งต่อแพ็ค & หัก ณ ที่จ่าย
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  ลำดับความสำคัญ: ปรับรายแถว &gt; เรทประจำผู้รับงาน &gt; เรทกลาง
                  {rateConfigDbMeta?.updatedAt
                    ? ` · บันทึกล่าสุด ${new Date(rateConfigDbMeta.updatedAt).toLocaleString('th-TH', {
                        day: '2-digit',
                        month: '2-digit',
                        year: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}${rateConfigDbMeta.updatedBy ? ` (${rateConfigDbMeta.updatedBy})` : ''}`
                    : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsRateModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-5 flex-1">
              {/* Global Defaults */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pb-4 border-b border-slate-100">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    เรทค่าขนส่งต่อแพ็คกลาง (บาท/แพ็ค)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    value={draftGlobalRate}
                    onChange={(e) => setDraftGlobalRate(e.target.value)}
                    className="w-full h-10 px-3 text-sm font-bold tabular-nums border border-slate-200 rounded-xl bg-slate-50 text-slate-900 focus:outline-none focus:border-blue-500"
                  />
                  <p className="text-[11px] text-slate-500 mt-1">
                    ใช้กับผู้รับงานทุกคนที่ไม่ได้ตั้งเรทเฉพาะด้านล่าง
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    หัก ณ ที่จ่ายเริ่มต้น (ค่ากลาง)
                  </label>
                  <div className="grid grid-cols-3 p-1 bg-slate-100 rounded-xl h-10 items-center">
                    {WHT_OPTIONS.map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => setDraftGlobalWht(pct)}
                        className={`h-8 rounded-lg text-xs font-bold tabular-nums cursor-pointer transition-colors ${
                          draftGlobalWht === pct
                            ? pct === 0
                              ? 'bg-white text-slate-900 shadow-2xs'
                              : 'bg-amber-600 text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {pct}%
                      </button>
                    ))}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">
                    เลือกเปิดหัก 1% หรือ 3% ได้ทันที หรือกำหนดแยกตามผู้รับงาน
                  </p>
                </div>
              </div>

              {/* Per-Driver Overrides */}
              <div className="space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-bold text-slate-800">
                      กำหนดเรทและหัก ณ ที่จ่ายเฉพาะผู้รับงาน ({allAssignees.length} ราย)
                    </h4>
                    <p className="text-[11px] text-slate-500">
                      เว้นช่องว่างไว้เพื่อใช้เรทกลาง (฿{draftGlobalRate || '0'}/แพ็ค)
                    </p>
                  </div>
                  <div className="relative w-full sm:w-52">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={modalDriverSearch}
                      onChange={(e) => setModalDriverSearch(e.target.value)}
                      placeholder="ค้นหาชื่อผู้รับงาน..."
                      className="w-full h-8 pl-8 pr-2.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
                    />
                  </div>
                </div>

                {filteredModalAssignees.length === 0 ? (
                  <p className="text-xs text-slate-400 py-6 text-center">
                    ไม่พบรายชื่อผู้รับงาน
                  </p>
                ) : (
                  <div className="border border-slate-200 rounded-xl overflow-hidden">
                    <table className="w-full text-xs border-collapse">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                          <th className="py-2 px-3 text-left font-semibold">ชื่อผู้รับงาน</th>
                          <th className="py-2 px-3 text-right font-semibold w-36">ค่าขนส่ง/แพ็ค (฿)</th>
                          <th className="py-2 px-3 text-right font-semibold w-40">หัก ณ ที่จ่าย</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredModalAssignees.map((a) => (
                          <tr key={a.assigneeKey} className="hover:bg-slate-50/50">
                            <td className="py-2 px-3">
                              <div className="font-semibold text-slate-800">{a.assigneeName}</div>
                              <div className="text-[10px] text-slate-400">
                                {a.driverPlate && a.driverPlate !== a.assigneeName
                                  ? `${a.driverPlate} · `
                                  : ''}
                                {a.count} งาน
                              </div>
                            </td>
                            <td className="py-2 px-3 text-right">
                              <input
                                type="number"
                                min="0"
                                step="0.5"
                                placeholder={`กลาง (${draftGlobalRate || '0'})`}
                                value={draftDriverRates[a.assigneeKey] ?? ''}
                                onChange={(e) =>
                                  setDraftDriverRates((prev) => ({
                                    ...prev,
                                    [a.assigneeKey]: e.target.value,
                                  }))
                                }
                                className="w-28 h-8 px-2.5 text-right text-xs font-semibold tabular-nums border border-slate-200 rounded-lg bg-white text-slate-900 placeholder:text-slate-400 placeholder:font-normal focus:outline-none focus:border-blue-500"
                              />
                            </td>
                            <td className="py-2 px-3 text-right">
                              <select
                                value={
                                  draftDriverWht[a.assigneeKey] !== undefined
                                    ? String(draftDriverWht[a.assigneeKey])
                                    : 'global'
                                }
                                onChange={(e) => {
                                  const v = e.target.value;
                                  setDraftDriverWht((prev) => {
                                    const next = { ...prev };
                                    if (v === 'global') {
                                      delete next[a.assigneeKey];
                                    } else {
                                      next[a.assigneeKey] = Number(v) as CompletedJobWhtPercent;
                                    }
                                    return next;
                                  });
                                }}
                                className="h-8 px-2 text-xs font-semibold border border-slate-200 rounded-lg bg-white text-slate-700 focus:outline-none focus:border-blue-500"
                              >
                                <option value="global">ใช้ค่ากลาง ({draftGlobalWht}%)</option>
                                <option value="0">0% (ไม่หัก)</option>
                                <option value="1">1%</option>
                                <option value="3">3%</option>
                              </select>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  setDraftDriverRates({});
                  setDraftDriverWht({});
                }}
                className="text-xs font-semibold text-slate-600 hover:text-slate-900 inline-flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>รีเซ็ตเรทรายคนทั้งหมด</span>
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isSavingRateConfig}
                  onClick={() => setIsRateModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  ยกเลิก
                </button>
                <button
                  type="button"
                  disabled={isSavingRateConfig}
                  onClick={() => void handleSaveRateModal()}
                  className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {isSavingRateConfig && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{isSavingRateConfig ? 'กำลังบันทึกลงฐานข้อมูล...' : 'บันทึกการตั้งค่า'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 8. Print Preview Modal (Full 14-Column Report OR Per-Driver Payout Voucher) */}
      {printTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 print:static print:bg-white print:p-0">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden print:max-w-none print:max-h-none print:border-0 print:shadow-none print:rounded-none">
            {/* Modal Header with Explicit Print vs PDF Choice */}
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 print:hidden">
              <div className="flex items-center gap-2 min-w-0">
                <Printer className="w-4 h-4 text-blue-600 shrink-0" />
                <span className="text-sm font-bold text-slate-900 truncate">
                  {printTarget === 'all'
                    ? 'ออกเอกสาร: รายงานค่าใช้จ่ายรถจ้าง (14 คอลัมน์)'
                    : `ออกเอกสาร: ใบสรุปจ่ายค่าขนส่ง — ${printTarget.assigneeName}`}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPrintTarget(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Output Method Choice Bar (Print vs PDF) */}
            <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3 print:hidden">
              <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                <span className="text-xs font-bold text-slate-700 whitespace-nowrap">
                  เลือกรูปแบบการออกเอกสาร:
                </span>
                <div className="inline-flex items-center p-1 bg-slate-200/80 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setDocOutputMode('print')}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                      docOutputMode === 'print'
                        ? 'bg-slate-900 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>สั่งพิมพ์เอกสาร</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDocOutputMode('pdf')}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                      docOutputMode === 'pdf'
                        ? 'bg-rose-600 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>ส่งออกเป็นไฟล์ PDF</span>
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-[11px] text-slate-500 hidden lg:inline">
                  {docOutputMode === 'print'
                    ? 'สั่งพิมพ์กระดาษ A4 แนวนอน ครบ 14 คอลัมน์'
                    : 'ดาวน์โหลดไฟล์ .pdf แบ่งหน้าอัตโนมัติ (A4 แนวนอน)'}
                </span>
                <button
                  type="button"
                  disabled={isProcessingDoc}
                  onClick={() => void handleExecuteDocAction(docOutputMode)}
                  className={`px-4 py-2 rounded-xl text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 ${
                    docOutputMode === 'print'
                      ? 'bg-blue-600 hover:bg-blue-700'
                      : 'bg-rose-600 hover:bg-rose-700'
                  }`}
                >
                  {isProcessingDoc ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>{docOutputMode === 'print' ? 'กำลังเตรียมพิมพ์...' : 'กำลังสร้างไฟล์ PDF...'}</span>
                    </>
                  ) : docOutputMode === 'print' ? (
                    <>
                      <Printer className="w-3.5 h-3.5" />
                      <span>สั่งพิมพ์เอกสารทันที</span>
                    </>
                  ) : (
                    <>
                      <FileText className="w-3.5 h-3.5" />
                      <span>ดาวน์โหลดไฟล์ PDF</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Printable Sheet Content */}
            <div className="p-6 overflow-y-auto print:overflow-visible print:p-2 space-y-4">
              {/* Document Header */}
              <div className="flex items-start justify-between border-b-2 border-slate-900 pb-3">
                <div className="flex items-center gap-3">
                  <TotalEmblem className="w-10 h-10" />
                  <div>
                    <h2 className="text-base font-bold text-slate-900">
                      {printTarget === 'all'
                        ? 'รายงานสรุปค่าใช้จ่ายรถจ้าง (Completed_Jobs)'
                        : 'ใบสำคัญจ่าย / สรุปค่าขนส่งรถจ้าง'}
                    </h2>
                    <p className="text-xs font-medium text-slate-700">
                      บริษัท โทเทิล ฟู้ดส์ แอนด์ เบฟเวอเรจ จำกัด
                    </p>
                    <p className="text-xs text-slate-600">
                      ช่วงข้อมูล: {activePeriodLabel} · สถานะตรวจสอบ: {checkedFilterLabel} · สถานะจัดส่ง: {deliveryStatusFilterLabel}
                    </p>
                  </div>
                </div>
                <div className="text-right text-xs text-slate-600 space-y-0.5">
                  <div>วันที่พิมพ์: {new Date().toLocaleDateString('th-TH')}</div>
                  {printTarget !== 'all' && (
                    <>
                      <div className="font-bold text-slate-900 mt-0.5">
                        ผู้รับงาน: {printTarget.assigneeName}
                        {printTarget.driverPlate && printTarget.driverPlate !== printTarget.assigneeName
                          ? ` (${printTarget.driverPlate})`
                          : ''}
                      </div>
                      <div className="text-slate-700">
                        ธนาคาร:{' '}
                        <span className="font-semibold text-slate-900">
                          {printTargetBankInfo?.bankName || '-'}
                        </span>
                      </div>
                      <div className="text-slate-700">
                        เลขที่บัญชี:{' '}
                        <span className="font-mono font-semibold text-slate-900">
                          {printTargetBankInfo?.bankAccountNumber || '-'}
                        </span>
                      </div>
                    </>
                  )}
                </div>
              </div>

              {/* Exact 14-Column Printable Table (A4 Landscape Proportions, 1-line cells) */}
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1040px] table-fixed text-[11px] border-collapse border border-slate-300">
                  <colgroup>
                    <col style={{ width: '3.0%' }} />
                    <col style={{ width: '6.6%' }} />
                    <col style={{ width: '9.8%' }} />
                    <col style={{ width: '9.2%' }} />
                    <col style={{ width: '12.0%' }} />
                    <col style={{ width: '15.2%' }} />
                    <col style={{ width: '4.4%' }} />
                    <col style={{ width: '4.4%' }} />
                    <col style={{ width: '4.6%' }} />
                    <col style={{ width: '5.0%' }} />
                    <col style={{ width: '5.8%' }} />
                    <col style={{ width: '6.6%' }} />
                    <col style={{ width: '6.4%' }} />
                    <col style={{ width: '7.0%' }} />
                  </colgroup>
                  <thead>
                    <tr className="bg-slate-900 text-white text-[10px]">
                      <th className="border border-slate-700 py-1.5 px-1 text-center whitespace-nowrap">ลำดับ</th>
                      <th className="border border-slate-700 py-1.5 px-1.5 text-left whitespace-nowrap">วันที่จัดส่ง</th>
                      <th className="border border-slate-700 py-1.5 px-1.5 text-left whitespace-nowrap">ชื่อผู้รับงาน</th>
                      <th className="border border-slate-700 py-1.5 px-1.5 text-left whitespace-nowrap">หมายเลขคำสั่งซื้อ</th>
                      <th className="border border-slate-700 py-1.5 px-1.5 text-left whitespace-nowrap">ชื่อลูกค้า</th>
                      <th className="border border-slate-700 py-1.5 px-1.5 text-left whitespace-nowrap">สถานที่</th>
                      <th className="border border-slate-700 py-1.5 px-1 text-right whitespace-nowrap">350ML</th>
                      <th className="border border-slate-700 py-1.5 px-1 text-right whitespace-nowrap">600ml</th>
                      <th className="border border-slate-700 py-1.5 px-1 text-right whitespace-nowrap">1500 ml</th>
                      <th className="border border-slate-700 py-1.5 px-1 text-right whitespace-nowrap">รวมแพ็ค</th>
                      <th className="border border-slate-700 py-1.5 px-1 text-right whitespace-nowrap">ค่าขนส่ง/แพ็ค</th>
                      <th className="border border-slate-700 py-1.5 px-1.5 text-right whitespace-nowrap">รวมค่าขนส่ง</th>
                      <th className="border border-slate-700 py-1.5 px-1.5 text-right whitespace-nowrap">หัก ณ ที่จ่าย</th>
                      <th className="border border-slate-700 py-1.5 px-1.5 text-right whitespace-nowrap">คงเหลือยอดจ่าย</th>
                    </tr>
                  </thead>
                  <tbody>
                    {printRows.map((r, idx) => (
                      <tr key={r.record.uid} className={idx % 2 === 1 ? 'bg-slate-50/70' : 'bg-white'}>
                        <td className="border border-slate-300 py-1 px-1 text-center tabular-nums whitespace-nowrap">
                          {r.seq}
                        </td>
                        <td className="border border-slate-300 py-1 px-1.5 whitespace-nowrap tabular-nums">
                          {r.deliveredDateDisplay}
                        </td>
                        <td className="border border-slate-300 py-1 px-1.5">
                          <div className="truncate" title={r.assigneeName}>
                            {r.assigneeName}
                          </div>
                        </td>
                        <td className="border border-slate-300 py-1 px-1.5 font-mono text-[10px]">
                          <div className="truncate" title={r.orderNumber}>
                            {r.orderNumber}
                          </div>
                        </td>
                        <td className="border border-slate-300 py-1 px-1.5">
                          <div className="truncate" title={r.customerName}>
                            {r.customerName}
                          </div>
                        </td>
                        <td className="border border-slate-300 py-1 px-1.5">
                          <div className="truncate" title={r.locationText}>
                            {r.locationText}
                          </div>
                        </td>
                        <td className="border border-slate-300 py-1 px-1 text-right tabular-nums whitespace-nowrap">
                          {formatInt(r.qty350ml)}
                        </td>
                        <td className="border border-slate-300 py-1 px-1 text-right tabular-nums whitespace-nowrap">
                          {formatInt(r.qty600ml)}
                        </td>
                        <td className="border border-slate-300 py-1 px-1 text-right tabular-nums whitespace-nowrap">
                          {formatInt(r.qty1500ml)}
                        </td>
                        <td className="border border-slate-300 py-1 px-1 text-right font-bold tabular-nums whitespace-nowrap">
                          {formatInt(r.totalPacks)}
                        </td>
                        <td className="border border-slate-300 py-1 px-1 text-right tabular-nums whitespace-nowrap">
                          {formatMoney(r.ratePerPack)}
                        </td>
                        <td className="border border-slate-300 py-1 px-1.5 text-right tabular-nums whitespace-nowrap">
                          {formatMoney(r.totalFreight)}
                        </td>
                        <td className="border border-slate-300 py-1 px-1.5 text-right tabular-nums text-amber-700 whitespace-nowrap">
                          {formatMoney(r.whtAmount)}
                        </td>
                        <td className="border border-slate-300 py-1 px-1.5 text-right font-bold tabular-nums text-emerald-700 whitespace-nowrap">
                          {formatMoney(r.netPayable)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="bg-slate-100 font-bold">
                      <td colSpan={6} className="border border-slate-300 py-2 px-2 text-right whitespace-nowrap">
                        รวมทั้งสิ้น ({formatInt(printRows.length)} รายการ)
                      </td>
                      <td className="border border-slate-300 py-2 px-1 text-right tabular-nums whitespace-nowrap">
                        {formatInt(printTotals.qty350ml)}
                      </td>
                      <td className="border border-slate-300 py-2 px-1 text-right tabular-nums whitespace-nowrap">
                        {formatInt(printTotals.qty600ml)}
                      </td>
                      <td className="border border-slate-300 py-2 px-1 text-right tabular-nums whitespace-nowrap">
                        {formatInt(printTotals.qty1500ml)}
                      </td>
                      <td className="border border-slate-300 py-2 px-1 text-right tabular-nums whitespace-nowrap">
                        {formatInt(printTotals.totalPacks)}
                      </td>
                      <td className="border border-slate-300 py-2 px-1 text-right whitespace-nowrap">-</td>
                      <td className="border border-slate-300 py-2 px-1.5 text-right tabular-nums whitespace-nowrap">
                        {formatMoney(printTotals.totalFreight)}
                      </td>
                      <td className="border border-slate-300 py-2 px-1.5 text-right tabular-nums text-amber-700 whitespace-nowrap">
                        {formatMoney(printTotals.whtAmount)}
                      </td>
                      <td className="border border-slate-300 py-2 px-1.5 text-right tabular-nums text-emerald-700 whitespace-nowrap">
                        {formatMoney(printTotals.netPayable)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              {/* Net Payable Thai Baht Text & Signatures */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-xs">
                <span className="font-semibold text-slate-700">
                  ยอดจ่ายสุทธิ (ตัวอักษร):{' '}
                  <strong className="text-slate-900">({bahtText(printTotals.netPayable)})</strong>
                </span>
                <span className="font-bold text-base text-slate-900 tabular-nums">
                  ฿{formatMoney(printTotals.netPayable)}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-6 pt-8 text-center text-xs text-slate-600">
                <div>
                  <div className="border-b border-slate-400 h-8 mb-1.5" />
                  <p className="font-semibold text-slate-800">ผู้จัดทำเอกสาร</p>
                  <p className="text-[11px] text-slate-500">({currentUser.name || 'เจ้าหน้าที่'})</p>
                </div>
                <div>
                  <div className="border-b border-slate-400 h-8 mb-1.5" />
                  <p className="font-semibold text-slate-800">ผู้ตรวจสอบ / ผู้อนุมัติ</p>
                  <p className="text-[11px] text-slate-500">วันที่ ....... / ....... / .......</p>
                </div>
                <div>
                  <div className="border-b border-slate-400 h-8 mb-1.5" />
                  <p className="font-semibold text-slate-800">ผู้รับเงิน</p>
                  <p className="text-[11px] text-slate-500">
                    {printTarget !== 'all' ? `(${printTarget.assigneeName})` : 'วันที่ ....... / ....... / .......'}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
