import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { logAuditEvent } from '../services/auditLogger';
import {
  CompletedJobDriverSummary,
  CompletedJobExpenseRow,
  CompletedJobWhtPercent,
  CompletedJobsRateConfig,
  FleetVehicle,
  HiredSkuMappingConfig,
  OnlineDeliveryDataset,
  OnlineDeliveryRecord,
  Product,
  SheetsConfig,
  StaffUser,
  VehicleOwnershipType,
  WaterSizeKey,
} from '../types';
import {
  autoMatchProductForWaterSize,
  computeProductNameSummaryRows,
  expandRowToAccountingLines,
  HiredTableViewMode,
  resolveHiredSkuMap,
  WATER_SIZE_KEYS,
} from '../utils/hiredSkuMapping';
import {
  DEFAULT_ONLINE_SPREADSHEET_ID,
  extractGoogleSheetId,
  extractIsoDateString,
  fetchOnlineDeliveryFromSheet,
  getOnlineDeliveryCache,
} from '../services/onlineDeliverySheet';
import {
  CoverSummaryVoucherItem,
  exportCompletedJobsHiredDocumentPdf,
  exportCoverSummaryVoucherPdf,
  findFleetVehicleBankInfo,
  findMatchingFleetVehicle,
  formatThaiCurrentDate,
  printCompletedJobsHiredDocument,
  printCoverSummaryVoucher,
  resolveCompletedJobPlatform,
  splitBahtSatang,
} from '../services/hiredVehicleDocumentExport';
import {
  fetchHiredRateConfigFromSheet,
  fetchProductsFromSheet,
  HiredRateConfigDisplayMeta,
  resolveDomainSpreadsheetId,
  saveHiredRateConfigToSheet,
} from '../services/googleSheets';
import { hasPermission } from '../services/permissions';
import { TotalEmblem } from './TotalLogo';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  FileSpreadsheet,
  FileText,
  Filter,
  Layers,
  Loader2,
  Package,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Table2,
  Users,
  X,
} from 'lucide-react';

const RATE_CONFIG_STORAGE_KEY = 'iora_hired_completed_jobs_rate_config_v1';
const VIEW_MODE_STORAGE_KEY = 'iora_hired_completed_jobs_view_mode_v1';

const DEFAULT_RATE_CONFIG: CompletedJobsRateConfig = {
  globalRatePerPack: 0,
  globalWhtPercent: 0,
  driverRates: {},
  driverWht: {},
  rowRateOverrides: {},
  skuMapping: {},
};

const WHT_OPTIONS: CompletedJobWhtPercent[] = [0, 1, 3];

type CheckedFilterMode = 'all' | 'checked' | 'unchecked';
type DeliveryStatusFilterMode = 'all' | 'completed' | 'postponed' | 'cancelled';
const FLEET_TYPE_OPTIONS: VehicleOwnershipType[] = ['company', 'hired', 'cash'];

const FLEET_TYPE_LABELS: Record<VehicleOwnershipType, string> = {
  company: 'รถบริษัท',
  hired: 'รถร่วม',
  cash: 'รถเงินสด',
};

interface CompletedJobsHiredExpensesPanelProps {
  currentUser: StaffUser;
  products?: Product[];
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

    const cleanSkuMapping = (obj: unknown): HiredSkuMappingConfig => {
      if (!obj || typeof obj !== 'object') return {};
      const out: HiredSkuMappingConfig = {};
      for (const sizeKey of WATER_SIZE_KEYS) {
        const val = String((obj as Record<string, unknown>)[sizeKey] ?? '').trim();
        if (val) out[sizeKey] = val;
      }
      return out;
    };

    return {
      globalRatePerPack: globalRate,
      globalWhtPercent: globalWht,
      driverRates: cleanNumRecord(parsed.driverRates),
      driverWht: cleanWhtRecord(parsed.driverWht),
      rowRateOverrides: cleanNumRecord(parsed.rowRateOverrides),
      skuMapping: cleanSkuMapping(parsed.skuMapping),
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

function loadViewMode(): HiredTableViewMode {
  try {
    const raw = localStorage.getItem(VIEW_MODE_STORAGE_KEY);
    if (raw === 'size_columns' || raw === 'accounting_sku') return raw;
  } catch {
    // ignore storage read failures
  }
  return 'accounting_sku';
}

function saveViewMode(mode: HiredTableViewMode): void {
  try {
    localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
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
  products,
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

  // Logistics DB spreadsheet ID (for persisting HiredRateConfig tab, falls back to Core)
  const dbSpreadsheetId = useMemo(
    () => resolveDomainSpreadsheetId(sheetsConfig, 'logistics'),
    [sheetsConfig]
  );
  // Core Master spreadsheet ID (for Products catalog fallback)
  const coreSpreadsheetId = useMemo(
    () => resolveDomainSpreadsheetId(sheetsConfig, 'core'),
    [sheetsConfig]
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
  const [customStartDate, setCustomStartDate] = useState<string>('');
  const [customEndDate, setCustomEndDate] = useState<string>('');
  const [selectedDriverKey, setSelectedDriverKey] = useState<string>('all');
  const [selectedDistrict, setSelectedDistrict] = useState<string>('all');
  const [selectedFleetTypes, setSelectedFleetTypes] = useState<VehicleOwnershipType[]>([]);
  const [isFleetTypeDropdownOpen, setIsFleetTypeDropdownOpen] = useState<boolean>(false);
  const fleetTypeDropdownRef = useRef<HTMLDivElement | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');

  useEffect(() => {
    if (!isFleetTypeDropdownOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (
        fleetTypeDropdownRef.current &&
        !fleetTypeDropdownRef.current.contains(event.target as Node)
      ) {
        setIsFleetTypeDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isFleetTypeDropdownOpen]);

  const toggleFleetTypeFilter = useCallback((type: VehicleOwnershipType) => {
    setSelectedFleetTypes((prev) =>
      prev.includes(type) ? prev.filter((item) => item !== type) : [...prev, type]
    );
  }, []);

  // UI Controls
  const [viewMode, setViewMode] = useState<HiredTableViewMode>(() => loadViewMode());
  const [showDriverSummary, setShowDriverSummary] = useState<boolean>(true);
  const [isRateModalOpen, setIsRateModalOpen] = useState<boolean>(false);
  const [isSkuModalOpen, setIsSkuModalOpen] = useState<boolean>(false);
  const [draftSkuMapping, setDraftSkuMapping] = useState<HiredSkuMappingConfig>({});
  const [sheetProductsOverride, setSheetProductsOverride] = useState<Product[] | null>(null);
  const [isLoadingSheetProducts, setIsLoadingSheetProducts] = useState<boolean>(false);
  const [skuProductSearch, setSkuProductSearch] = useState<string>('');
  const [skuProductCategory, setSkuProductCategory] = useState<string>('all');
  const [isExportingExcel, setIsExportingExcel] = useState<boolean>(false);
  const [modalDriverSearch, setModalDriverSearch] = useState<string>('');
  const [editingRowUid, setEditingRowUid] = useState<string | null>(null);
  const [editingRowRateValue, setEditingRowRateValue] = useState<string>('');
  const [pageSize, setPageSize] = useState<number>(50);
  const [currentPage, setCurrentPage] = useState<number>(1);

  const isAccountingView = viewMode === 'accounting_sku';

  const handleChangeViewMode = useCallback((mode: HiredTableViewMode) => {
    setViewMode(mode);
    saveViewMode(mode);
  }, []);

  // Combined Products list (live-refreshed from Google Sheets `Products` tab or App prop)
  const effectiveProducts = useMemo<Product[]>(
    () => (sheetProductsOverride !== null ? sheetProductsOverride : products || []),
    [sheetProductsOverride, products]
  );

  // Resolve SKU & Product Name from Google Sheets `Products` tab (1A: Auto-match + Manual Override)
  const resolvedSkuMap = useMemo(
    () => resolveHiredSkuMap(effectiveProducts, rateConfig.skuMapping),
    [effectiveProducts, rateConfig.skuMapping]
  );

  const draftResolvedSkuMap = useMemo(
    () => resolveHiredSkuMap(effectiveProducts, draftSkuMapping),
    [effectiveProducts, draftSkuMapping]
  );

  const skuProductCategories = useMemo(() => {
    const set = new Set<string>();
    for (const p of effectiveProducts) {
      const cat = String(p.category || '').trim();
      if (cat) set.add(cat);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'th'));
  }, [effectiveProducts]);

  const filteredSkuProducts = useMemo(() => {
    const q = skuProductSearch.trim().toLowerCase();
    return effectiveProducts.filter((p) => {
      if (skuProductCategory !== 'all' && String(p.category || '').trim() !== skuProductCategory) {
        return false;
      }
      if (!q) return true;
      const haystack = `${p.sku || ''} ${p.id || ''} ${p.name || ''} ${p.category || ''} ${p.unit || ''}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [effectiveProducts, skuProductSearch, skuProductCategory]);

  const manualSkuOverrideCount = useMemo(
    () => WATER_SIZE_KEYS.filter((k) => Boolean(rateConfig.skuMapping?.[k])).length,
    [rateConfig.skuMapping]
  );

  // Print / PDF Modal State: null = closed, 'all' = full filtered report, or driverSummary for per-driver voucher
  const [printTarget, setPrintTarget] = useState<'all' | CompletedJobDriverSummary | null>(null);
  const [docOutputMode, setDocOutputMode] = useState<'print' | 'pdf'>('print');
  const [isProcessingDoc, setIsProcessingDoc] = useState<boolean>(false);

  // Cover Summary Voucher Modal State (พิมพ์สรุปปะหน้า — AC.01_041202)
  const [isCoverVoucherModalOpen, setIsCoverVoucherModalOpen] = useState<boolean>(false);
  const [coverVoucherOutputMode, setCoverVoucherOutputMode] = useState<'print' | 'pdf'>('print');
  const [isProcessingCoverVoucher, setIsProcessingCoverVoucher] = useState<boolean>(false);
  const [coverVoucherForText, setCoverVoucherForText] = useState<string>('วงเงินทดลอง ( นิวตั้น )');
  const [coverVoucherNo, setCoverVoucherNo] = useState<string>('');
  const [coverVoucherExcludedKeys, setCoverVoucherExcludedKeys] = useState<Record<string, boolean>>({});
  const [coverVoucherIncludeHeader, setCoverVoucherIncludeHeader] = useState<boolean>(true);
  const [coverVoucherSearch, setCoverVoucherSearch] = useState<string>('');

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

      // 3. Date range filter (ช่วงวันที่เลือก)
      const dateInfo = resolveDeliveredDateInfo(r);
      if (customStartDate || customEndDate) {
        if (!dateInfo.iso) continue;
        if (customStartDate && dateInfo.iso < customStartDate) continue;
        if (customEndDate && dateInfo.iso > customEndDate) continue;
      }

      // 3. Fleet Ownership Type & Driver / Assignee filter
      const { assigneeKey, assigneeName, driverPlate, ownershipType } = resolveAssignee(
        r,
        fleetVehicles
      );
      if (
        selectedFleetTypes.length > 0 &&
        (!ownershipType || !selectedFleetTypes.includes(ownershipType))
      ) {
        continue;
      }
      if (selectedDriverKey !== 'all' && assigneeKey !== selectedDriverKey) continue;

      // 4. District filter
      if (selectedDistrict !== 'all' && String(r.district || '').trim() !== selectedDistrict) {
        continue;
      }

      // 5. Search query
      if (q) {
        const hay = [
          r.jobId,
          r.sku,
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
    selectedFleetTypes,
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
    selectedFleetTypes,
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

  // Aggregated Product Name Summary across all filtered rows (summed by product name, no SKU column)
  const productNameSummaryRows = useMemo(
    () => computeProductNameSummaryRows(calculatedRows, resolvedSkuMap, effectiveProducts),
    [calculatedRows, resolvedSkuMap, effectiveProducts]
  );

  // Period label for Excel / Print
  const activePeriodLabel = useMemo(() => {
    if (customStartDate && customEndDate) return `${customStartDate} ถึง ${customEndDate}`;
    if (customStartDate) return `ตั้งแต่ ${customStartDate}`;
    if (customEndDate) return `ถึง ${customEndDate}`;
    return 'ทั้งหมด';
  }, [customStartDate, customEndDate]);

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
    selectedFleetTypes.length === 0 || selectedFleetTypes.length === FLEET_TYPE_OPTIONS.length
      ? 'ทุกกองรถ'
      : selectedFleetTypes.map((t) => FLEET_TYPE_LABELS[t]).join(', ');

  const combinedDocStatusLabel = [
    checkedFilterLabel,
    deliveryStatusFilter !== 'all' ? `สถานะจัดส่ง: ${deliveryStatusFilterLabel}` : '',
    selectedFleetTypes.length > 0 && selectedFleetTypes.length < FLEET_TYPE_OPTIONS.length
      ? `กองรถ: ${fleetTypeFilterLabel}`
      : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const hasActiveFilters =
    deliveryStatusFilter !== 'all' ||
    checkedFilter !== 'all' ||
    selectedFleetTypes.length > 0 ||
    Boolean(customStartDate || customEndDate) ||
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
    for (const sizeKey of WATER_SIZE_KEYS) {
      const info = resolvedSkuMap[sizeKey];
      map[`sku::${sizeKey}`] = {
        displayName: info.productId || info.sku,
        plateNumber: `${info.sku} - ${info.name}`,
      };
    }
    return map;
  }, [allAssignees, calculatedRows, resolvedSkuMap]);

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

    await persistRateConfigToDb(nextConfig, { showSuccessToast: true });
    setIsRateModalOpen(false);
  };

  // Fetch fresh Products list directly from Google Sheets `Products` tab
  const handleRefreshSheetProducts = useCallback(
    async (silent = false) => {
      const candidates = Array.from(
        new Set([coreSpreadsheetId, dbSpreadsheetId, targetSpreadsheetId].filter(Boolean))
      );
      if (candidates.length === 0) {
        if (!silent) {
          onShowToast?.('ยังไม่ได้เชื่อมต่อ Google Sheets สำหรับดึงข้อมูลชีท Products', 'info');
        }
        return;
      }
      setIsLoadingSheetProducts(true);
      try {
        let loaded: Product[] = [];
        for (const sheetId of candidates) {
          try {
            const list = await fetchProductsFromSheet(sheetId);
            if (Array.isArray(list) && list.length > 0) {
              loaded = list;
              break;
            }
          } catch {
            // try next candidate sheet
          }
        }
        setSheetProductsOverride(loaded);
        if (!silent) {
          if (loaded.length > 0) {
            onShowToast?.(`ดึงรายการสินค้าจากชีท Products แล้ว ${loaded.length} รายการ`, 'success');
          } else {
            onShowToast?.('ไม่พบข้อมูลสินค้าในชีท Products', 'info');
          }
        }
      } catch (err: any) {
        if (!silent) {
          onShowToast?.(`ไม่สามารถดึงข้อมูลชีท Products ได้: ${err?.message || err}`, 'error');
        }
      } finally {
        setIsLoadingSheetProducts(false);
      }
    },
    [coreSpreadsheetId, dbSpreadsheetId, targetSpreadsheetId, onShowToast]
  );

  // SKU Mapping Settings Modal (1A: Google Sheets `Products` tab)
  const handleOpenSkuModal = () => {
    setDraftSkuMapping({ ...(rateConfig.skuMapping || {}) });
    setSkuProductSearch('');
    setSkuProductCategory('all');
    setIsSkuModalOpen(true);
    if (effectiveProducts.length === 0 && (coreSpreadsheetId || dbSpreadsheetId || targetSpreadsheetId)) {
      void handleRefreshSheetProducts(true);
    }
  };

  const handleSaveSkuModal = async () => {
    if (!canEdit || isSavingRateConfig) return;
    const cleaned: HiredSkuMappingConfig = {};
    for (const sizeKey of WATER_SIZE_KEYS) {
      const val = String(draftSkuMapping[sizeKey] || '').trim();
      if (val) cleaned[sizeKey] = val;
    }

    if (rateSyncTimerRef.current !== null) {
      window.clearTimeout(rateSyncTimerRef.current);
      rateSyncTimerRef.current = null;
    }

    const nextConfig = updateRateConfig((prev) => ({
      ...prev,
      skuMapping: cleaned,
    }));

    const ok = await persistRateConfigToDb(nextConfig, { showSuccessToast: false });
    if (ok) {
      onShowToast?.('บันทึกการจับคู่รหัสสินค้า (Products) ลงฐานข้อมูลเรียบร้อยแล้ว', 'success');
    } else if (!dbSpreadsheetId) {
      onShowToast?.('บันทึกการจับคู่รหัสสินค้าไว้ในเครื่องเรียบร้อยแล้ว', 'info');
    }
    setIsSkuModalOpen(false);
  };

  // Excel Export (3A: Follows selected viewMode; accounting_sku writes clean line-items + SKU Summary sheet)
  const handleExportExcel = useCallback(async () => {
    if (calculatedRows.length === 0) {
      onShowToast?.('ไม่มีข้อมูลสำหรับส่งออก Excel ตามตัวกรองที่เลือก', 'info');
      return;
    }
    setIsExportingExcel(true);
    try {
      const XLSX = await import('xlsx');
      const wb = XLSX.utils.book_new();
      const today = new Date().toISOString().slice(0, 10);

      if (viewMode === 'accounting_sku') {
        const aoa: Array<Array<string | number>> = [
          [
            'ลำดับ',
            'วันที่จัดส่ง',
            'ชื่อผู้รับงาน',
            'หมายเลขคำสั่งซื้อ',
            'ชื่อลูกค้า',
            'สถานที่',
            'รหัสสินค้า (SKU)',
            'ชื่อสินค้า',
            'จำนวน (แพ็ค)',
            'รวมแพ็ค',
            'ค่าขนส่ง/แพ็ค',
            'รวมค่าขนส่ง',
            'หัก ณ ที่จ่าย',
            'คงเหลือยอดจ่าย',
          ],
        ];

        for (const row of calculatedRows) {
          const lines = expandRowToAccountingLines(row, resolvedSkuMap, effectiveProducts);
          for (const line of lines) {
            if (line.isFirstLine) {
              aoa.push([
                row.seq,
                row.deliveredDateDisplay || '-',
                row.assigneeName,
                row.orderNumber,
                row.customerName,
                row.locationText,
                line.sku,
                line.productName,
                line.qty,
                row.totalPacks,
                row.ratePerPack,
                row.totalFreight,
                row.whtAmount,
                row.netPayable,
              ]);
            } else {
              // Continuation sub-row: leave order-level financials blank so SUM() never double-counts
              aoa.push([
                '',
                '',
                '',
                '',
                '',
                '',
                line.sku,
                line.productName,
                line.qty,
                '',
                '',
                '',
                '',
                '',
              ]);
            }
          }
        }

        aoa.push([
          '',
          '',
          '',
          '',
          '',
          `รวมทั้งสิ้น (${calculatedRows.length} รายการ)`,
          '',
          '',
          totals.totalPacks,
          totals.totalPacks,
          '',
          totals.totalFreight,
          totals.whtAmount,
          totals.netPayable,
        ]);

        const wsDetail = XLSX.utils.aoa_to_sheet(aoa);
        wsDetail['!cols'] = [
          { wch: 7 },
          { wch: 13 },
          { wch: 22 },
          { wch: 18 },
          { wch: 24 },
          { wch: 18 },
          { wch: 15 },
          { wch: 28 },
          { wch: 13 },
          { wch: 11 },
          { wch: 13 },
          { wch: 14 },
          { wch: 14 },
          { wch: 16 },
        ];
        XLSX.utils.book_append_sheet(wb, wsDetail, 'รายละเอียดค่าขนส่ง (SKU)');

        // Sheet 2: Product Name Summary Breakdown (grouped strictly by product name, no SKU column)
        const summaryAoa: Array<Array<string | number>> = [
          ['ชื่อสินค้า', 'ขนาดอ้างอิง', 'จำนวนออเดอร์', 'จำนวนรวม (แพ็ค)', 'สัดส่วน (%)'],
          ...productNameSummaryRows.map((s) => [
            s.productName,
            s.sizeLabel,
            s.orderCount,
            s.totalPacks,
            s.percentage,
          ]),
          ['รวมทั้งหมด', `${productNameSummaryRows.length} รายการสินค้า`, calculatedRows.length, totals.totalPacks, 100],
        ];
        const wsSummary = XLSX.utils.aoa_to_sheet(summaryAoa);
        wsSummary['!cols'] = [
          { wch: 36 },
          { wch: 14 },
          { wch: 14 },
          { wch: 16 },
          { wch: 12 },
        ];
        XLSX.utils.book_append_sheet(wb, wsSummary, 'สรุปตามชื่อสินค้า');

        XLSX.writeFile(wb, `ค่าใช้จ่ายรถเงินสด_บัญชี_${today}.xlsx`);
        logAuditEvent({
          module: 'logistics',
          action: 'EXPORT',
          entityType: 'hired_accounting_report',
          entityId: today,
          entityLabel: `ค่าใช้จ่ายรถเงินสด_บัญชี_${today}.xlsx`,
          summary: `ส่งออกรายงานค่าใช้จ่ายรถเงินสดแบบบัญชี (${calculatedRows.length} รายการ)`,
          source: 'CompletedJobsHiredExpensesPanel',
        });
      } else {
        const aoa: Array<Array<string | number>> = [
          [
            'ลำดับ',
            'วันที่จัดส่ง',
            'ชื่อผู้รับงาน',
            'หมายเลขคำสั่งซื้อ',
            'ชื่อลูกค้า',
            'สถานที่',
            '350ML',
            '600ml',
            '1500 ml',
            'รวมแพ็ค',
            'ค่าขนส่ง/แพ็ค',
            'รวมค่าขนส่ง',
            'หัก ณ ที่จ่าย',
            'คงเหลือยอดจ่าย',
          ],
          ...calculatedRows.map((row) => [
            row.seq,
            row.deliveredDateDisplay || '-',
            row.assigneeName,
            row.orderNumber,
            row.customerName,
            row.locationText,
            row.qty350ml,
            row.qty600ml,
            row.qty1500ml,
            row.totalPacks,
            row.ratePerPack,
            row.totalFreight,
            row.whtAmount,
            row.netPayable,
          ]),
          [
            '',
            '',
            '',
            '',
            '',
            `รวมทั้งสิ้น (${calculatedRows.length} รายการ)`,
            totals.qty350ml,
            totals.qty600ml,
            totals.qty1500ml,
            totals.totalPacks,
            '',
            totals.totalFreight,
            totals.whtAmount,
            totals.netPayable,
          ],
        ];
        const ws = XLSX.utils.aoa_to_sheet(aoa);
        ws['!cols'] = [
          { wch: 7 },
          { wch: 13 },
          { wch: 22 },
          { wch: 18 },
          { wch: 24 },
          { wch: 18 },
          { wch: 10 },
          { wch: 10 },
          { wch: 10 },
          { wch: 11 },
          { wch: 13 },
          { wch: 14 },
          { wch: 14 },
          { wch: 16 },
        ];
        XLSX.utils.book_append_sheet(wb, ws, 'รายละเอียดค่าขนส่งรถเงินสด');
        XLSX.writeFile(wb, `ค่าใช้จ่ายรถเงินสด_${today}.xlsx`);
      }

      onShowToast?.(
        `ส่งออกไฟล์ Excel (${calculatedRows.length.toLocaleString()} รายการ · ${
          viewMode === 'accounting_sku' ? 'โหมดบัญชี' : 'โหมดแยกขนาดน้ำ'
        }) สำเร็จ`,
        'success'
      );
    } catch (err: any) {
      onShowToast?.(`ไม่สามารถส่งออกไฟล์ Excel ได้: ${err?.message || err}`, 'error');
    } finally {
      setIsExportingExcel(false);
    }
  }, [calculatedRows, viewMode, resolvedSkuMap, effectiveProducts, totals, productNameSummaryRows, onShowToast]);

  const handleResetFilters = () => {
    setDeliveryStatusFilter('all');
    setCheckedFilter('all');
    setSelectedFleetTypes([]);
    setCustomStartDate('');
    setCustomEndDate('');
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

  const printProductNameSummaryRows = useMemo(
    () => computeProductNameSummaryRows(printRows, resolvedSkuMap, effectiveProducts),
    [printRows, resolvedSkuMap, effectiveProducts]
  );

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
        viewMode,
        skuMap: resolvedSkuMap,
        products: effectiveProducts,
        globalWhtPercent: rateConfig.globalWhtPercent,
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
      viewMode,
      resolvedSkuMap,
      effectiveProducts,
      rateConfig.globalWhtPercent,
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

  // Build selectable driver candidates for Cover Summary Voucher (ใบสำคัญ จ่าย — AC.01_041202)
  const coverVoucherCandidates = useMemo(() => {
    return driverSummaries.map((d) => {
      const dateEntries: Array<{ iso: string; display: string }> = [];
      const seenDisplay = new Set<string>();
      for (const row of d.rows) {
        const display = String(row.deliveredDateDisplay || '').trim();
        if (!display || display === '-') continue;
        const iso = String(row.deliveredDateIso || '').trim() || display;
        if (!seenDisplay.has(display)) {
          seenDisplay.add(display);
          dateEntries.push({ iso, display });
        }
      }
      dateEntries.sort((a, b) => a.iso.localeCompare(b.iso));

      let dateLabel = '-';
      if (dateEntries.length === 1) {
        dateLabel = dateEntries[0].display;
      } else if (dateEntries.length === 2) {
        dateLabel = `${dateEntries[0].display}, ${dateEntries[1].display}`;
      } else if (dateEntries.length >= 3) {
        dateLabel = `${dateEntries[0].display} - ${dateEntries[dateEntries.length - 1].display}`;
      }

      return {
        assigneeKey: d.assigneeKey,
        assigneeName: d.assigneeName,
        driverPlate: d.driverPlate || '',
        jobCount: d.jobCount,
        dateEntries,
        dateLabel,
        description: `${d.assigneeName} (${dateLabel})`,
        amount: round2(d.netPayable),
      };
    });
  }, [driverSummaries]);

  const coverVoucherFilteredCandidates = useMemo(() => {
    const q = coverVoucherSearch.trim().toLowerCase();
    if (!q) return coverVoucherCandidates;
    return coverVoucherCandidates.filter(
      (c) =>
        c.assigneeName.toLowerCase().includes(q) ||
        c.driverPlate.toLowerCase().includes(q) ||
        c.dateLabel.toLowerCase().includes(q)
    );
  }, [coverVoucherCandidates, coverVoucherSearch]);

  const handleOpenCoverVoucherModal = useCallback(() => {
    setCoverVoucherOutputMode('print');
    setCoverVoucherExcludedKeys({});
    setCoverVoucherIncludeHeader(true);
    setCoverVoucherSearch('');
    setIsCoverVoucherModalOpen(true);
  }, []);

  const handleToggleCoverVoucherItem = useCallback((assigneeKey: string) => {
    setCoverVoucherExcludedKeys((prev) => {
      const next = { ...prev };
      if (next[assigneeKey]) {
        delete next[assigneeKey];
      } else {
        next[assigneeKey] = true;
      }
      return next;
    });
  }, []);

  const handleSelectAllCoverVoucherItems = useCallback(() => {
    setCoverVoucherExcludedKeys({});
  }, []);

  const handleClearAllCoverVoucherItems = useCallback(() => {
    const allExcluded: Record<string, boolean> = {};
    for (const c of coverVoucherCandidates) {
      allExcluded[c.assigneeKey] = true;
    }
    setCoverVoucherExcludedKeys(allExcluded);
  }, [coverVoucherCandidates]);

  // Build items & totals for Cover Summary Voucher (ใบสำคัญ จ่าย — AC.01_041202) from selected items only
  const coverVoucherData = useMemo(() => {
    const selectedCandidates = coverVoucherCandidates.filter(
      (c) => !coverVoucherExcludedKeys[c.assigneeKey]
    );
    const allDateEntries: Array<{ iso: string; display: string }> = [];
    const seenAllDisplay = new Set<string>();

    const driverItems: CoverSummaryVoucherItem[] = selectedCandidates.map((c) => {
      for (const entry of c.dateEntries) {
        if (!seenAllDisplay.has(entry.display)) {
          seenAllDisplay.add(entry.display);
          allDateEntries.push(entry);
        }
      }
      return {
        description: c.description,
        amount: c.amount,
      };
    });

    allDateEntries.sort((a, b) => a.iso.localeCompare(b.iso));
    const formatIsoToDmy = (iso: string): string => {
      const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
    };

    let overallWorkDateLabel = '-';
    if (allDateEntries.length === 1) {
      overallWorkDateLabel = allDateEntries[0].display;
    } else if (allDateEntries.length === 2) {
      overallWorkDateLabel = `${allDateEntries[0].display}, ${allDateEntries[1].display}`;
    } else if (allDateEntries.length >= 3) {
      overallWorkDateLabel = `${allDateEntries[0].display} - ${allDateEntries[allDateEntries.length - 1].display}`;
    } else if (customStartDate && customEndDate) {
      overallWorkDateLabel =
        customStartDate === customEndDate
          ? formatIsoToDmy(customStartDate)
          : `${formatIsoToDmy(customStartDate)} - ${formatIsoToDmy(customEndDate)}`;
    } else if (customStartDate) {
      overallWorkDateLabel = formatIsoToDmy(customStartDate);
    } else if (customEndDate) {
      overallWorkDateLabel = formatIsoToDmy(customEndDate);
    }

    const headerItem: CoverSummaryVoucherItem = {
      description: `ค่าใช้จ่ายรถเงินสดออนไลน์(วันที่ ${overallWorkDateLabel})`,
      amount: null,
      isHeader: true,
    };

    const items: CoverSummaryVoucherItem[] =
      driverItems.length > 0
        ? coverVoucherIncludeHeader
          ? [headerItem, ...driverItems]
          : driverItems
        : [];

    const grandTotal = round2(
      driverItems.reduce((sum, it) => round2(sum + (it.amount ?? 0)), 0)
    );
    const printDateText = formatThaiCurrentDate();
    return {
      companyName: 'บริษัท โทเทิล ฟู้ดส์ แอนด์ เบฟเวอเรจ จำกัด',
      items,
      grandTotal,
      printDateText,
      thaiTotalText: bahtText(grandTotal),
      selectedCount: selectedCandidates.length,
      totalCount: coverVoucherCandidates.length,
      overallWorkDateLabel,
    };
  }, [
    coverVoucherCandidates,
    coverVoucherExcludedKeys,
    coverVoucherIncludeHeader,
    customStartDate,
    customEndDate,
    bahtText,
  ]);

  const handleExecuteCoverVoucher = useCallback(
    async (mode: 'print' | 'pdf') => {
      if (coverVoucherData.selectedCount === 0 || coverVoucherData.items.length === 0) {
        onShowToast?.('กรุณาเลือกรายการอย่างน้อย 1 รายการสำหรับพิมพ์สรุปปะหน้า', 'info');
        return;
      }
      setIsProcessingCoverVoucher(true);
      try {
        const payload = {
          companyName: coverVoucherData.companyName,
          forText: coverVoucherForText.trim(),
          voucherNo: coverVoucherNo.trim(),
          printDateText: formatThaiCurrentDate(),
          items: coverVoucherData.items,
          grandTotal: coverVoucherData.grandTotal,
          bahtText,
        };
        if (mode === 'print') {
          await printCoverSummaryVoucher(payload);
        } else {
          await exportCoverSummaryVoucherPdf(payload);
          onShowToast?.('ส่งออกไฟล์ PDF ใบสรุปปะหน้าเรียบร้อยแล้ว', 'success');
        }
      } catch (err: any) {
        onShowToast?.(
          err?.message ||
            (mode === 'print'
              ? 'ไม่สามารถเปิดหน้าต่างสั่งพิมพ์ใบสรุปปะหน้าได้'
              : 'เกิดข้อผิดพลาดในการสร้างไฟล์ PDF ใบสรุปปะหน้า'),
          'error'
        );
      } finally {
        setIsProcessingCoverVoucher(false);
      }
    },
    [coverVoucherData, coverVoucherForText, coverVoucherNo, bahtText, onShowToast]
  );

  return (
    <div className="space-y-4">
      {/* 1. Header Action Bar (Single-Elevation Obsidian/Crisp Card) */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 lg:p-5">
        <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3">
          <h2 className="text-lg lg:text-xl font-bold text-slate-900 tracking-tight min-w-0 truncate">
            คำนวณค่าใช้จ่ายรถเงินสดจาก Completed_Jobs
          </h2>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleOpenSkuModal}
              className="px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              title="ตั้งค่าการจับคู่รหัสสินค้า (SKU) จากชีท Products"
            >
              <Package className="w-3.5 h-3.5 text-indigo-600" />
              <span>จับคู่สินค้า (Products)</span>
              {manualSkuOverrideCount > 0 && (
                <span className="text-[11px] font-bold text-indigo-600">
                  ({manualSkuOverrideCount})
                </span>
              )}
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

            <button
              type="button"
              onClick={() => void handleExportExcel()}
              disabled={isExportingExcel || calculatedRows.length === 0}
              className="px-3 py-2 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            >
              {isExportingExcel ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
              )}
              <span>ส่งออก Excel</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setDocOutputMode('print');
                setPrintTarget('all');
              }}
              disabled={calculatedRows.length === 0}
              className="px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>พิมพ์ / PDF</span>
            </button>

            <button
              type="button"
              onClick={() => void loadData(true)}
              disabled={isRefreshing || isLoading}
              className="px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-slate-500 ${isRefreshing ? 'animate-spin' : ''}`} />
              <span>รีเฟรช</span>
            </button>
          </div>
        </div>

        {/* Prompt if global rate is still 0 */}
        {isZeroRateWarning && canEdit && (
          <div className="mt-3.5 px-3.5 py-2.5 rounded-xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-amber-900">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                ยังไม่ได้กำหนด <strong>ค่าขนส่งต่อแพ็คกลาง</strong> (ปัจจุบัน ฿0.00/แพ็ค) — กดปุ่มตั้งค่าเรทรายผู้รับงานเพื่อกำหนดเรทกลางหรือเรทรายคนและคำนวณยอดจ่ายทันที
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
            <p className="mt-1.5 text-[11px] text-slate-500 tabular-nums truncate">
              {isAccountingView
                ? `${resolvedSkuMap['350ml'].sku}: ${formatInt(totals.qty350ml)} · ${resolvedSkuMap['600ml'].sku}: ${formatInt(totals.qty600ml)} · ${resolvedSkuMap['1500ml'].sku}: ${formatInt(totals.qty1500ml)}`
                : `350ml: ${formatInt(totals.qty350ml)} · 600ml: ${formatInt(totals.qty600ml)} · 1500ml: ${formatInt(totals.qty1500ml)}`}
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
        {/* Row 1: Dropdown Filters (สถานะจัดส่ง · สถานะเช็ค · ประเภทกองรถ) + ช่วงวันที่เลือก */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-12 gap-3 items-end pb-3.5 border-b border-slate-100">
          {/* Delivery Status Dropdown */}
          <div className="xl:col-span-2">
            <label className="flex items-center gap-1 text-[11px] font-semibold text-slate-500 mb-1">
              <Filter className="w-3 h-3 text-slate-400" />
              <span>สถานะจัดส่ง</span>
            </label>
            <select
              value={deliveryStatusFilter}
              onChange={(e) => setDeliveryStatusFilter(e.target.value as DeliveryStatusFilterMode)}
              className="w-full h-9 text-xs font-medium bg-slate-50 border border-slate-200 rounded-xl px-3 text-slate-700 focus:outline-none focus:border-blue-500 cursor-pointer"
            >
              <option value="all">ทั้งหมด ({formatInt(deliveryStatusCounts.total)})</option>
              <option value="completed">จัดส่งสำเร็จ ({formatInt(deliveryStatusCounts.completed)})</option>
              <option value="postponed">เลื่อนส่ง ({formatInt(deliveryStatusCounts.postponed)})</option>
              <option value="cancelled">ยกเลิก ({formatInt(deliveryStatusCounts.cancelled)})</option>
            </select>
          </div>

          {/* Checked Status Dropdown */}
          <div className="xl:col-span-2">
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">
              สถานะเช็ค
            </label>
            <select
              value={checkedFilter}
              onChange={(e) => setCheckedFilter(e.target.value as CheckedFilterMode)}
              className="w-full h-9 text-xs font-medium bg-slate-50 border border-slate-200 rounded-xl px-3 text-slate-700 focus:outline-none focus:border-blue-500 cursor-pointer"
            >
              <option value="all">ทั้งหมด ({formatInt(checkedCounts.total)})</option>
              <option value="checked">เช็คแล้ว ({formatInt(checkedCounts.checked)})</option>
              <option value="unchecked">ยังไม่เช็ค ({formatInt(checkedCounts.unchecked)})</option>
            </select>
          </div>

          {/* Fleet Ownership Type Multi-Select Dropdown */}
          <div className="xl:col-span-3 relative" ref={fleetTypeDropdownRef}>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">
              ประเภทกองรถ (เลือกได้มากกว่า 1)
            </label>
            <button
              type="button"
              onClick={() => setIsFleetTypeDropdownOpen((prev) => !prev)}
              aria-expanded={isFleetTypeDropdownOpen}
              className={`w-full h-9 text-xs font-medium border rounded-xl px-3 flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                selectedFleetTypes.length > 0 && selectedFleetTypes.length < FLEET_TYPE_OPTIONS.length
                  ? 'bg-blue-50/70 border-blue-400 text-blue-900 font-semibold'
                  : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300'
              }`}
            >
              <span className="truncate">
                {selectedFleetTypes.length === 0 || selectedFleetTypes.length === FLEET_TYPE_OPTIONS.length
                  ? `ทั้งหมด (${formatInt(fleetTypeCounts.total)})`
                  : selectedFleetTypes.map((t) => FLEET_TYPE_LABELS[t]).join(', ')}
              </span>
              <ChevronDown
                className={`w-3.5 h-3.5 shrink-0 text-slate-400 transition-transform ${
                  isFleetTypeDropdownOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {isFleetTypeDropdownOpen && (
              <div className="absolute left-0 right-0 top-full mt-1.5 z-40 bg-white rounded-xl border border-slate-200 shadow-xl py-1.5 text-xs">
                <button
                  type="button"
                  onClick={() => setSelectedFleetTypes([])}
                  className="w-full px-3 py-2 flex items-center justify-between gap-2 hover:bg-slate-50 text-left cursor-pointer"
                >
                  <span className="flex items-center gap-2 font-semibold text-slate-800">
                    <span
                      className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                        selectedFleetTypes.length === 0 ||
                        selectedFleetTypes.length === FLEET_TYPE_OPTIONS.length
                          ? 'bg-blue-600 border-blue-600 text-white'
                          : 'bg-white border-slate-300'
                      }`}
                    >
                      {(selectedFleetTypes.length === 0 ||
                        selectedFleetTypes.length === FLEET_TYPE_OPTIONS.length) && (
                        <Check className="w-3 h-3" />
                      )}
                    </span>
                    <span>ทั้งหมด</span>
                  </span>
                  <span className="text-[11px] text-slate-500 tabular-nums">
                    {formatInt(fleetTypeCounts.total)}
                  </span>
                </button>
                <div className="my-1 border-t border-slate-100" />
                {FLEET_TYPE_OPTIONS.map((type) => {
                  const isChecked = selectedFleetTypes.includes(type);
                  const countVal =
                    type === 'company'
                      ? fleetTypeCounts.company
                      : type === 'hired'
                      ? fleetTypeCounts.hired
                      : fleetTypeCounts.cash;
                  return (
                    <button
                      key={type}
                      type="button"
                      onClick={() => toggleFleetTypeFilter(type)}
                      className="w-full px-3 py-2 flex items-center justify-between gap-2 hover:bg-blue-50/60 text-left cursor-pointer"
                    >
                      <span className="flex items-center gap-2 font-medium text-slate-700">
                        <span
                          className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                            isChecked
                              ? 'bg-blue-600 border-blue-600 text-white'
                              : 'bg-white border-slate-300'
                          }`}
                        >
                          {isChecked && <Check className="w-3 h-3" />}
                        </span>
                        <span>{FLEET_TYPE_LABELS[type]}</span>
                      </span>
                      <span className="text-[11px] text-slate-500 tabular-nums">
                        {formatInt(countVal)}
                      </span>
                    </button>
                  );
                })}
                {selectedFleetTypes.length > 0 && (
                  <div className="mt-1 pt-1 px-2 border-t border-slate-100 flex justify-end">
                    <button
                      type="button"
                      onClick={() => setSelectedFleetTypes([])}
                      className="text-[11px] font-semibold text-blue-600 hover:text-blue-700 px-2 py-1 rounded-lg hover:bg-blue-50 cursor-pointer"
                    >
                      ล้างที่เลือก
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Date Range Picker Only (ช่วงวันที่เลือก) */}
          <div className="sm:col-span-2 xl:col-span-5">
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">
              ช่วงวันที่เลือก
            </label>
            <div className="flex items-center gap-2 h-9 bg-slate-50 border border-slate-200 rounded-xl px-3 text-xs">
              <input
                type="date"
                value={customStartDate}
                onChange={(e) => setCustomStartDate(e.target.value)}
                aria-label="วันที่เริ่มต้น"
                className="flex-1 min-w-0 bg-transparent font-medium text-slate-700 focus:outline-none"
              />
              <span className="text-slate-400 shrink-0">ถึง</span>
              <input
                type="date"
                value={customEndDate}
                onChange={(e) => setCustomEndDate(e.target.value)}
                aria-label="วันที่สิ้นสุด"
                className="flex-1 min-w-0 bg-transparent font-medium text-slate-700 focus:outline-none"
              />
              {(customStartDate || customEndDate) && (
                <button
                  type="button"
                  onClick={() => {
                    setCustomStartDate('');
                    setCustomEndDate('');
                  }}
                  className="text-slate-400 hover:text-slate-600 cursor-pointer shrink-0"
                  title="ล้างช่วงวันที่"
                  aria-label="ล้างช่วงวันที่"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Row 2: Assignee, District & Search */}
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-12 gap-3 items-end">
          {/* Assignee Filter */}
          <div className="xl:col-span-4">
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
          <div className="xl:col-span-3">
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
          <div className="md:col-span-2 xl:col-span-5">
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
          <div className="px-4 py-2.5 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setShowDriverSummary((prev) => !prev)}
              className="flex items-center gap-2 text-left min-w-0 flex-1 py-0.5 hover:opacity-80 transition-opacity cursor-pointer"
            >
              <Users className="w-4 h-4 text-slate-600 shrink-0" />
              <span className="text-sm font-bold text-slate-900">
                สรุปยอดจ่ายรายผู้รับงาน ({driverSummaries.length} ราย)
              </span>
              <span className="text-xs text-slate-500 hidden sm:inline truncate">
                · คลิกชื่อเพื่อกรองตาราง หรือกดพิมพ์ใบสรุปจ่ายรายคน
              </span>
            </button>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleOpenCoverVoucherModal}
                className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>พิมพ์สรุปปะหน้า</span>
              </button>

              <button
                type="button"
                onClick={() => setShowDriverSummary((prev) => !prev)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
                aria-label={showDriverSummary ? 'ซ่อนตารางสรุป' : 'แสดงตารางสรุป'}
              >
                {showDriverSummary ? (
                  <ChevronUp className="w-4 h-4" />
                ) : (
                  <ChevronDown className="w-4 h-4" />
                )}
              </button>
            </div>
          </div>

          {showDriverSummary && (
            <div className="border-t border-slate-200 overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2.5 px-3 text-left font-semibold">ชื่อผู้รับงาน</th>
                    <th className="py-2.5 px-3 text-right font-semibold">งาน</th>
                    {isAccountingView ? (
                      <>
                        <th
                          className="py-2.5 px-3 text-right font-semibold"
                          title={resolvedSkuMap['350ml'].name}
                        >
                          <div className="font-mono text-[11px] text-slate-800">{resolvedSkuMap['350ml'].sku}</div>
                          <div className="text-[10px] font-normal text-slate-400">350 ml</div>
                        </th>
                        <th
                          className="py-2.5 px-3 text-right font-semibold"
                          title={resolvedSkuMap['600ml'].name}
                        >
                          <div className="font-mono text-[11px] text-slate-800">{resolvedSkuMap['600ml'].sku}</div>
                          <div className="text-[10px] font-normal text-slate-400">600 ml</div>
                        </th>
                        <th
                          className="py-2.5 px-3 text-right font-semibold"
                          title={resolvedSkuMap['1500ml'].name}
                        >
                          <div className="font-mono text-[11px] text-slate-800">{resolvedSkuMap['1500ml'].sku}</div>
                          <div className="text-[10px] font-normal text-slate-400">1500 ml</div>
                        </th>
                      </>
                    ) : (
                      <>
                        <th className="py-2.5 px-3 text-right font-semibold">350ML</th>
                        <th className="py-2.5 px-3 text-right font-semibold">600ml</th>
                        <th className="py-2.5 px-3 text-right font-semibold">1500 ml</th>
                      </>
                    )}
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
        <div className="px-4 py-3 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="text-sm font-bold text-slate-900">
              {isAccountingView
                ? 'ตารางคำนวณค่าขนส่งรถจ้าง — รูปแบบบัญชี (SKU)'
                : 'ตารางคำนวณค่าขนส่งรถจ้าง (14 คอลัมน์)'}
            </h3>
            <span className="text-xs text-slate-500">
              {formatInt(calculatedRows.length)} รายการ
              {canEdit ? ' · คลิกตัวเลขในคอลัมน์ "ค่าขนส่ง/แพ็ค" เพื่อปรับรายแถวได้ทันที' : ''}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 text-xs text-slate-600">
            {/* Option 4: View Switcher (Accounting SKU vs Legacy Water Size Columns) */}
            <div className="inline-flex items-center p-0.5 bg-slate-100 border border-slate-200 rounded-xl">
              <button
                type="button"
                onClick={() => handleChangeViewMode('accounting_sku')}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer ${
                  isAccountingView
                    ? 'bg-slate-900 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Layers className="w-3 h-3" />
                <span>โหมดบัญชี (SKU)</span>
              </button>
              <button
                type="button"
                onClick={() => handleChangeViewMode('size_columns')}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer ${
                  !isAccountingView
                    ? 'bg-slate-900 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Table2 className="w-3 h-3" />
                <span>แยกไซส์ (350/600/1500)</span>
              </button>
            </div>

            <div className="flex items-center gap-1.5">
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
            {/* Desktop 14-Column Ledger Table (Fits Screen Width Cleanly) */}
            <div className="hidden md:block">
              <table className="w-full table-fixed text-[11px] border-collapse">
                {isAccountingView ? (
                  <colgroup>
                    <col style={{ width: '3.0%' }} />
                    <col style={{ width: '6.6%' }} />
                    <col style={{ width: '9.0%' }} />
                    <col style={{ width: '8.8%' }} />
                    <col style={{ width: '10.2%' }} />
                    <col style={{ width: '7.6%' }} />
                    <col style={{ width: '7.4%' }} />
                    <col style={{ width: '12.6%' }} />
                    <col style={{ width: '4.6%' }} />
                    <col style={{ width: '4.8%' }} />
                    <col style={{ width: '6.2%' }} />
                    <col style={{ width: '6.4%' }} />
                    <col style={{ width: '6.0%' }} />
                    <col style={{ width: '6.8%' }} />
                  </colgroup>
                ) : (
                  <colgroup>
                    <col style={{ width: '3.5%' }} />
                    <col style={{ width: '7.5%' }} />
                    <col style={{ width: '10.5%' }} />
                    <col style={{ width: '9.5%' }} />
                    <col style={{ width: '12.5%' }} />
                    <col style={{ width: '8.5%' }} />
                    <col style={{ width: '5.0%' }} />
                    <col style={{ width: '5.0%' }} />
                    <col style={{ width: '5.0%' }} />
                    <col style={{ width: '5.5%' }} />
                    <col style={{ width: '6.5%' }} />
                    <col style={{ width: '7.0%' }} />
                    <col style={{ width: '6.5%' }} />
                    <col style={{ width: '7.5%' }} />
                  </colgroup>
                )}
                <thead>
                  <tr className="bg-slate-900 text-slate-100 text-[10px] leading-tight tracking-tight">
                    <th className="py-2 px-1 text-center font-semibold">ลำดับ</th>
                    <th className="py-2 px-1.5 text-left font-semibold">วันที่จัดส่ง</th>
                    <th className="py-2 px-1.5 text-left font-semibold">ชื่อผู้รับงาน</th>
                    <th className="py-2 px-1.5 text-left font-semibold">หมายเลขคำสั่งซื้อ</th>
                    <th className="py-2 px-1.5 text-left font-semibold">ชื่อลูกค้า</th>
                    <th className="py-2 px-1.5 text-left font-semibold">สถานที่</th>
                    {isAccountingView ? (
                      <>
                        <th className="py-2 px-1.5 text-left font-semibold">รหัสสินค้า</th>
                        <th className="py-2 px-1.5 text-left font-semibold">ชื่อสินค้า</th>
                        <th className="py-2 px-1 text-right font-semibold">จำนวน</th>
                      </>
                    ) : (
                      <>
                        <th className="py-2 px-1 text-right font-semibold">350ML</th>
                        <th className="py-2 px-1 text-right font-semibold">600ml</th>
                        <th className="py-2 px-1 text-right font-semibold">1500ml</th>
                      </>
                    )}
                    <th className="py-2 px-1 text-right font-semibold">รวมแพ็ค</th>
                    <th className="py-2 px-1 text-right font-semibold">ค่าขนส่ง/แพ็ค</th>
                    <th className="py-2 px-1.5 text-right font-semibold">รวมค่าขนส่ง</th>
                    <th className="py-2 px-1.5 text-right font-semibold">หัก ณ ที่จ่าย</th>
                    <th className="py-2 px-1.5 text-right font-semibold">คงเหลือยอดจ่าย</th>
                  </tr>
                </thead>
                <tbody>
                  {paginatedRows.map((row, orderIdx) => {
                    const isEditingThis = editingRowUid === row.record.uid;
                    const rowDeliveryStatus = classifyCompletedJobStatus(row.record.status);
                    const rowTintClass =
                      rowDeliveryStatus === 'cancelled'
                        ? 'bg-rose-50/40 hover:bg-rose-50/70'
                        : rowDeliveryStatus === 'postponed'
                        ? 'bg-amber-50/40 hover:bg-amber-50/70'
                        : orderIdx % 2 === 1
                        ? 'bg-slate-50/40 hover:bg-slate-50/90'
                        : 'bg-white hover:bg-slate-50/80';

                    const renderRateCell = (span?: number) => (
                      <td
                        rowSpan={span}
                        className="py-2 px-1 text-right tabular-nums align-middle"
                      >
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
                            className="w-full max-w-[60px] h-6 px-1.5 text-right text-[11px] font-bold tabular-nums border border-blue-500 rounded-md bg-white text-slate-900 focus:outline-none"
                          />
                        ) : (
                          <div className="inline-flex items-center justify-end gap-0.5 max-w-full">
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
                                className={`px-1.5 py-0.5 rounded-md border text-[11px] font-semibold tabular-nums transition-colors cursor-pointer truncate ${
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
                                className="text-slate-400 hover:text-slate-700 p-0.5 cursor-pointer shrink-0"
                              >
                                <RotateCcw className="w-2.5 h-2.5" />
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    );

                    if (isAccountingView) {
                      const lines = expandRowToAccountingLines(row, resolvedSkuMap, effectiveProducts);
                      const rs = lines.length > 1 ? lines.length : undefined;

                      return (
                        <React.Fragment key={row.record.uid}>
                          {lines.map((line) => (
                            <tr
                              key={`${row.record.uid}-${line.lineIndex}`}
                              className={`${rowTintClass} transition-colors align-middle ${
                                line.isFirstLine ? 'border-t border-slate-200' : 'border-t border-slate-100/80'
                              }`}
                            >
                              {line.isFirstLine && (
                                <>
                                  {/* 1. ลำดับ */}
                                  <td
                                    rowSpan={rs}
                                    className="py-2 px-1 text-center tabular-nums text-slate-500 align-middle"
                                  >
                                    {row.seq}
                                  </td>

                                  {/* 2. วันที่จัดส่ง */}
                                  <td rowSpan={rs} className="py-2 px-1.5 text-left align-middle">
                                    <div
                                      className="font-medium text-slate-800 tabular-nums truncate"
                                      title={row.deliveredDateDisplay}
                                    >
                                      {row.deliveredDateDisplay}
                                    </div>
                                    {row.deliveredTimeOnly && (
                                      <div className="text-[10px] text-slate-400 tabular-nums truncate">
                                        {row.deliveredTimeOnly}
                                      </div>
                                    )}
                                  </td>

                                  {/* 3. ชื่อผู้รับงาน */}
                                  <td rowSpan={rs} className="py-2 px-1.5 text-left align-middle">
                                    <div
                                      className="font-semibold text-slate-900 truncate"
                                      title={row.assigneeName}
                                    >
                                      {row.assigneeName}
                                    </div>
                                    {row.driverPlate && row.driverPlate !== row.assigneeName && (
                                      <div
                                        className="text-[10px] text-slate-400 truncate"
                                        title={row.driverPlate}
                                      >
                                        {row.driverPlate}
                                      </div>
                                    )}
                                  </td>

                                  {/* 4. หมายเลขคำสั่งซื้อ */}
                                  <td rowSpan={rs} className="py-2 px-1.5 text-left align-middle">
                                    <div
                                      className="font-mono text-[10px] text-slate-700 truncate"
                                      title={row.orderNumber}
                                    >
                                      {row.orderNumber}
                                    </div>
                                    {rowDeliveryStatus === 'postponed' && (
                                      <div
                                        className="text-[10px] font-semibold text-amber-700 truncate"
                                        title={row.record.status || 'เลื่อนส่ง'}
                                      >
                                        {row.record.status || 'เลื่อนส่ง'}
                                      </div>
                                    )}
                                    {rowDeliveryStatus === 'cancelled' && (
                                      <div
                                        className="text-[10px] font-semibold text-rose-700 truncate"
                                        title={row.record.status || 'ยกเลิก'}
                                      >
                                        {row.record.status || 'ยกเลิก'}
                                      </div>
                                    )}
                                  </td>

                                  {/* 5. ชื่อลูกค้า */}
                                  <td rowSpan={rs} className="py-2 px-1.5 text-left align-middle">
                                    <div className="flex items-center gap-1 min-w-0">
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
                                  <td rowSpan={rs} className="py-2 px-1.5 text-left align-middle">
                                    <div className="text-slate-600 truncate" title={row.locationText}>
                                      {row.locationText}
                                    </div>
                                  </td>
                                </>
                              )}

                              {/* 7. รหัสสินค้า (SKU) */}
                              <td className="py-1.5 px-1.5 text-left border-l border-slate-100">
                                <span
                                  className="font-mono text-[10px] font-bold text-slate-800 bg-slate-100/90 px-1.5 py-0.5 rounded inline-block max-w-full truncate"
                                  title={line.sku}
                                >
                                  {line.sku}
                                </span>
                              </td>

                              {/* 8. ชื่อสินค้า */}
                              <td className="py-1.5 px-1.5 text-left">
                                <div className="text-slate-800 truncate" title={line.productName}>
                                  {line.productName}
                                </div>
                              </td>

                              {/* 9. จำนวน (ต่อ SKU) */}
                              <td className="py-1.5 px-1 text-right tabular-nums font-semibold text-slate-800 border-r border-slate-100">
                                {formatInt(line.qty)}
                              </td>

                              {line.isFirstLine && (
                                <>
                                  {/* 10. รวมแพ็ค (ระดับออเดอร์) */}
                                  <td
                                    rowSpan={rs}
                                    className="py-2 px-1 text-right tabular-nums font-bold text-slate-900 align-middle"
                                  >
                                    {formatInt(row.totalPacks)}
                                  </td>

                                  {/* 11. ค่าขนส่งต่อแพ็ค */}
                                  {renderRateCell(rs)}

                                  {/* 12. รวมค่าขนส่ง */}
                                  <td
                                    rowSpan={rs}
                                    className="py-2 px-1.5 text-right tabular-nums font-semibold text-slate-900 truncate align-middle"
                                    title={formatMoney(row.totalFreight)}
                                  >
                                    {formatMoney(row.totalFreight)}
                                  </td>

                                  {/* 13. หัก ณ ที่จ่าย */}
                                  <td
                                    rowSpan={rs}
                                    className="py-2 px-1.5 text-right tabular-nums truncate align-middle"
                                  >
                                    <span
                                      className={
                                        row.whtAmount > 0 ? 'text-amber-700 font-medium' : 'text-slate-400'
                                      }
                                      title={`หัก ณ ที่จ่าย ${row.whtPercent}%`}
                                    >
                                      {formatMoney(row.whtAmount)}
                                    </span>
                                  </td>

                                  {/* 14. คงเหลือยอดจ่าย */}
                                  <td
                                    rowSpan={rs}
                                    className="py-2 px-1.5 text-right tabular-nums font-bold text-emerald-700 truncate align-middle"
                                    title={formatMoney(row.netPayable)}
                                  >
                                    {formatMoney(row.netPayable)}
                                  </td>
                                </>
                              )}
                            </tr>
                          ))}
                        </React.Fragment>
                      );
                    }

                    return (
                      <tr
                        key={row.record.uid}
                        className={`${rowTintClass} border-t border-slate-100 transition-colors align-middle`}
                      >
                        {/* 1. ลำดับ */}
                        <td className="py-2 px-1 text-center tabular-nums text-slate-500">
                          {row.seq}
                        </td>

                        {/* 2. วันที่จัดส่ง */}
                        <td className="py-2 px-1.5 text-left">
                          <div className="font-medium text-slate-800 tabular-nums truncate" title={row.deliveredDateDisplay}>
                            {row.deliveredDateDisplay}
                          </div>
                          {row.deliveredTimeOnly && (
                            <div className="text-[10px] text-slate-400 tabular-nums truncate">
                              {row.deliveredTimeOnly}
                            </div>
                          )}
                        </td>

                        {/* 3. ชื่อผู้รับงาน */}
                        <td className="py-2 px-1.5 text-left">
                          <div className="font-semibold text-slate-900 truncate" title={row.assigneeName}>
                            {row.assigneeName}
                          </div>
                          {row.driverPlate && row.driverPlate !== row.assigneeName && (
                            <div className="text-[10px] text-slate-400 truncate" title={row.driverPlate}>
                              {row.driverPlate}
                            </div>
                          )}
                        </td>

                        {/* 4. หมายเลขคำสั่งซื้อ */}
                        <td className="py-2 px-1.5 text-left">
                          <div className="font-mono text-[10px] text-slate-700 truncate" title={row.orderNumber}>
                            {row.orderNumber}
                          </div>
                          {rowDeliveryStatus === 'postponed' && (
                            <div
                              className="text-[10px] font-semibold text-amber-700 truncate"
                              title={row.record.status || 'เลื่อนส่ง'}
                            >
                              {row.record.status || 'เลื่อนส่ง'}
                            </div>
                          )}
                          {rowDeliveryStatus === 'cancelled' && (
                            <div
                              className="text-[10px] font-semibold text-rose-700 truncate"
                              title={row.record.status || 'ยกเลิก'}
                            >
                              {row.record.status || 'ยกเลิก'}
                            </div>
                          )}
                        </td>

                        {/* 5. ชื่อลูกค้า */}
                        <td className="py-2 px-1.5 text-left">
                          <div className="flex items-center gap-1 min-w-0">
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
                        <td className="py-2 px-1.5 text-left">
                          <div
                            className="text-slate-600 truncate"
                            title={row.locationText}
                          >
                            {row.locationText}
                          </div>
                        </td>

                        {/* 7. ขนาดน้ำ 350ML */}
                        <td className="py-2 px-1 text-right tabular-nums text-slate-700">
                          {row.qty350ml > 0 ? formatInt(row.qty350ml) : <span className="text-slate-300">0</span>}
                        </td>

                        {/* 8. ขนาดน้ำ 600ml */}
                        <td className="py-2 px-1 text-right tabular-nums text-slate-700">
                          {row.qty600ml > 0 ? formatInt(row.qty600ml) : <span className="text-slate-300">0</span>}
                        </td>

                        {/* 9. ขนาดน้ำ 1500 ml */}
                        <td className="py-2 px-1 text-right tabular-nums text-slate-700">
                          {row.qty1500ml > 0 ? formatInt(row.qty1500ml) : <span className="text-slate-300">0</span>}
                        </td>

                        {/* 10. รวมแพ็ค */}
                        <td className="py-2 px-1 text-right tabular-nums font-bold text-slate-900">
                          {formatInt(row.totalPacks)}
                        </td>

                        {/* 11. ค่าขนส่งต่อแพ็ค (Inline Editable) */}
                        {renderRateCell()}

                        {/* 12. รวมค่าขนส่ง */}
                        <td className="py-2 px-1.5 text-right tabular-nums font-semibold text-slate-900 truncate" title={formatMoney(row.totalFreight)}>
                          {formatMoney(row.totalFreight)}
                        </td>

                        {/* 13. หัก ณ ที่จ่าย */}
                        <td className="py-2 px-1.5 text-right tabular-nums truncate">
                          <span
                            className={row.whtAmount > 0 ? 'text-amber-700 font-medium' : 'text-slate-400'}
                            title={`หัก ณ ที่จ่าย ${row.whtPercent}%`}
                          >
                            {formatMoney(row.whtAmount)}
                          </span>
                        </td>

                        {/* 14. คงเหลือยอดจ่าย */}
                        <td className="py-2 px-1.5 text-right tabular-nums font-bold text-emerald-700 truncate" title={formatMoney(row.netPayable)}>
                          {formatMoney(row.netPayable)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  {isAccountingView ? (
                    <tr className="bg-slate-100 border-t-2 border-slate-300 text-slate-900 font-bold text-[11px]">
                      <td colSpan={8} className="py-2.5 px-2 text-right">
                        รวมทั้งสิ้น ({formatInt(totals.jobCount)} รายการตามตัวกรอง)
                      </td>
                      <td className="py-2.5 px-1 text-right tabular-nums">{formatInt(totals.totalPacks)}</td>
                      <td className="py-2.5 px-1 text-right tabular-nums">{formatInt(totals.totalPacks)}</td>
                      <td className="py-2.5 px-1 text-right text-slate-400">-</td>
                      <td className="py-2.5 px-1.5 text-right tabular-nums truncate">{formatMoney(totals.totalFreight)}</td>
                      <td className="py-2.5 px-1.5 text-right tabular-nums text-amber-700 truncate">
                        {formatMoney(totals.whtAmount)}
                      </td>
                      <td className="py-2.5 px-1.5 text-right tabular-nums text-emerald-700 truncate">
                        {formatMoney(totals.netPayable)}
                      </td>
                    </tr>
                  ) : (
                    <tr className="bg-slate-100 border-t-2 border-slate-300 text-slate-900 font-bold text-[11px]">
                      <td colSpan={6} className="py-2.5 px-2 text-right">
                        รวมทั้งสิ้น ({formatInt(totals.jobCount)} รายการตามตัวกรอง)
                      </td>
                      <td className="py-2.5 px-1 text-right tabular-nums">{formatInt(totals.qty350ml)}</td>
                      <td className="py-2.5 px-1 text-right tabular-nums">{formatInt(totals.qty600ml)}</td>
                      <td className="py-2.5 px-1 text-right tabular-nums">{formatInt(totals.qty1500ml)}</td>
                      <td className="py-2.5 px-1 text-right tabular-nums">{formatInt(totals.totalPacks)}</td>
                      <td className="py-2.5 px-1 text-right text-slate-400">-</td>
                      <td className="py-2.5 px-1.5 text-right tabular-nums truncate">{formatMoney(totals.totalFreight)}</td>
                      <td className="py-2.5 px-1.5 text-right tabular-nums text-amber-700 truncate">
                        {formatMoney(totals.whtAmount)}
                      </td>
                      <td className="py-2.5 px-1.5 text-right tabular-nums text-emerald-700 truncate">
                        {formatMoney(totals.netPayable)}
                      </td>
                    </tr>
                  )}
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

                  {isAccountingView ? (
                    <div className="bg-slate-50 rounded-xl p-2.5 space-y-1.5 text-[11px]">
                      {expandRowToAccountingLines(row, resolvedSkuMap, effectiveProducts).map((line) => (
                        <div
                          key={`${row.record.uid}-m-${line.lineIndex}`}
                          className="flex items-center justify-between gap-2"
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="font-mono text-[10px] font-bold text-slate-700 bg-white border border-slate-200 px-1.5 py-0.5 rounded shrink-0">
                              {line.sku}
                            </span>
                            <span className="text-slate-700 truncate">{line.productName}</span>
                          </div>
                          <span className="font-bold text-slate-900 tabular-nums shrink-0">
                            {formatInt(line.qty)} {line.unit}
                          </span>
                        </div>
                      ))}
                      <div className="pt-1.5 mt-1 border-t border-slate-200/80 flex items-center justify-between text-[11px] font-bold text-slate-900">
                        <span>รวมทั้งหมด</span>
                        <span className="tabular-nums">{formatInt(row.totalPacks)} แพ็ค</span>
                      </div>
                    </div>
                  ) : (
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
                  )}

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

      {/* 6.5 Product Name Summary Breakdown Table (Shown in Accounting Mode, summed by product name without SKU column) */}
      {isAccountingView && !isLoading && productNameSummaryRows.length > 0 && (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Package className="w-4 h-4 text-indigo-600 shrink-0" />
              <h3 className="text-sm font-bold text-slate-900">
                สรุปยอดรวมตามชื่อสินค้า
              </h3>
              <span className="text-xs text-slate-500">
                รวมยอดสินค้าชื่อเดียวกันทั้งหมด ({productNameSummaryRows.length} รายการสินค้า)
              </span>
            </div>
            <button
              type="button"
              onClick={handleOpenSkuModal}
              className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
            >
              <Settings2 className="w-3 h-3 text-indigo-600" />
              <span>ปรับการจับคู่สินค้า (Products)</span>
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="py-2.5 px-4 text-left font-semibold">ชื่อสินค้า</th>
                  <th className="py-2.5 px-4 text-left font-semibold w-28">ขนาดอ้างอิง</th>
                  <th className="py-2.5 px-4 text-right font-semibold w-32">จำนวนออเดอร์</th>
                  <th className="py-2.5 px-4 text-right font-semibold w-36">จำนวนรวม</th>
                  <th className="py-2.5 px-4 text-right font-semibold w-28">สัดส่วน</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {productNameSummaryRows.map((s) => (
                  <tr key={s.key} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 font-semibold text-slate-900">{s.productName}</td>
                    <td className="py-2.5 px-4 text-slate-500">{s.sizeLabel}</td>
                    <td className="py-2.5 px-4 text-right tabular-nums text-slate-700">
                      {formatInt(s.orderCount)} รายการ
                    </td>
                    <td className="py-2.5 px-4 text-right tabular-nums font-bold text-slate-900">
                      {formatInt(s.totalPacks)} {s.unit}
                    </td>
                    <td className="py-2.5 px-4 text-right tabular-nums text-slate-700">
                      {s.percentage.toFixed(1)}%
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-slate-100 border-t border-slate-300 font-bold text-slate-900">
                  <td colSpan={2} className="py-2.5 px-4 text-right">
                    รวมทั้งหมด ({productNameSummaryRows.length} รายการสินค้า)
                  </td>
                  <td className="py-2.5 px-4 text-right tabular-nums">
                    {formatInt(totals.jobCount)} รายการ
                  </td>
                  <td className="py-2.5 px-4 text-right tabular-nums">
                    {formatInt(totals.totalPacks)} แพ็ค
                  </td>
                  <td className="py-2.5 px-4 text-right tabular-nums">100.0%</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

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
                  <div className="border border-slate-200 rounded-xl overflow-x-auto">
                    <table className="w-full min-w-[460px] text-xs border-collapse">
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

      {/* 7.5 SKU Mapping Configuration Modal (1A: Full Google Sheets `Products` Tab List) */}
      {isSkuModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
            {/* Modal Header */}
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <Package className="w-4 h-4 text-indigo-600 shrink-0" />
                  <span>ตั้งค่าการจับคู่รหัสสินค้า (SKU) จากชีท Products</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  แสดงรายการสินค้าทั้งหมดจากชีท Products ({formatInt(effectiveProducts.length)} รายการ) — กดปุ่ม 350ml / 600ml / 1500ml บนรายการสินค้าที่ต้องการเพื่อจับคู่ได้ทันที
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={isLoadingSheetProducts}
                  onClick={() => void handleRefreshSheetProducts(false)}
                  className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                >
                  <RefreshCw className={`w-3.5 h-3.5 text-slate-500 ${isLoadingSheetProducts ? 'animate-spin' : ''}`} />
                  <span className="hidden sm:inline">ดึงข้อมูลชีท Products</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsSkuModalOpen(false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 flex-1">
              {/* Top Section: 3 Active Water Size Mapping Slots */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {WATER_SIZE_KEYS.map((sizeKey: WaterSizeKey) => {
                  const previewInfo = draftResolvedSkuMap[sizeKey];
                  const isManual = Boolean(draftSkuMapping[sizeKey]);

                  return (
                    <div
                      key={sizeKey}
                      className={`rounded-xl border p-3 space-y-1.5 transition-colors ${
                        isManual
                          ? 'border-indigo-300 bg-indigo-50/50'
                          : 'border-slate-200 bg-slate-50/70'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="px-2 py-0.5 rounded-md bg-slate-900 text-white text-[11px] font-bold tabular-nums">
                          ขนาด {previewInfo.sizeLabel}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`text-[10px] font-semibold inline-flex items-center gap-0.5 ${
                              previewInfo.source === 'manual'
                                ? 'text-indigo-700'
                                : previewInfo.source === 'auto'
                                ? 'text-emerald-700'
                                : 'text-amber-700'
                            }`}
                          >
                            {previewInfo.source === 'auto' && <Sparkles className="w-2.5 h-2.5" />}
                            {previewInfo.source === 'manual'
                              ? 'กำหนดเอง'
                              : previewInfo.source === 'auto'
                              ? 'อัตโนมัติ'
                              : 'ค่าเริ่มต้น'}
                          </span>
                          {canEdit && isManual && (
                            <button
                              type="button"
                              onClick={() =>
                                setDraftSkuMapping((prev) => {
                                  const next = { ...prev };
                                  delete next[sizeKey];
                                  return next;
                                })
                              }
                              title="คืนค่ากลับเป็นจับคู่อัตโนมัติ"
                              className="p-0.5 rounded text-slate-400 hover:text-slate-700 hover:bg-white cursor-pointer"
                            >
                              <RotateCcw className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="font-mono text-xs font-bold text-slate-900 truncate" title={previewInfo.sku}>
                        {previewInfo.sku}
                      </div>
                      <div className="text-[11px] text-slate-600 truncate" title={previewInfo.name}>
                        {previewInfo.name}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Search & Filter Toolbar for Full Products Tab List */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-1">
                <div className="flex flex-1 items-center gap-2">
                  <div className="relative flex-1">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={skuProductSearch}
                      onChange={(e) => setSkuProductSearch(e.target.value)}
                      placeholder="ค้นหารหัสสินค้า (SKU), ชื่อสินค้า, หมวดหมู่..."
                      className="w-full h-9 pl-8 pr-7 text-xs bg-slate-50 border border-slate-200 rounded-xl text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500"
                    />
                    {skuProductSearch && (
                      <button
                        type="button"
                        onClick={() => setSkuProductSearch('')}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {skuProductCategories.length > 0 && (
                    <select
                      value={skuProductCategory}
                      onChange={(e) => setSkuProductCategory(e.target.value)}
                      className="h-9 px-2.5 text-xs font-medium bg-slate-50 border border-slate-200 rounded-xl text-slate-700 focus:outline-none focus:border-indigo-500"
                    >
                      <option value="all">ทุกหมวดหมู่</option>
                      {skuProductCategories.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                <span className="text-[11px] text-slate-500 tabular-nums shrink-0">
                  แสดง <strong className="text-slate-800">{formatInt(filteredSkuProducts.length)}</strong> จาก{' '}
                  {formatInt(effectiveProducts.length)} รายการในชีท Products
                </span>
              </div>

              {/* Full Interactive Products List Table */}
              {isLoadingSheetProducts ? (
                <div className="py-12 text-center text-xs text-slate-500 flex flex-col items-center gap-2 border border-slate-200 rounded-xl bg-slate-50/40">
                  <Loader2 className="w-5 h-5 animate-spin text-indigo-600" />
                  <span>กำลังดึงรายการสินค้าทั้งหมดจากชีท Products...</span>
                </div>
              ) : effectiveProducts.length === 0 ? (
                <div className="px-4 py-8 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 text-center space-y-2">
                  <AlertCircle className="w-5 h-5 text-amber-600 mx-auto" />
                  <p className="font-semibold">
                    ไม่พบรายการสินค้าในชีท <strong>Products</strong>
                  </p>
                  <p className="text-[11px] text-amber-800">
                    ระบบกำลังใช้รหัสค่าเริ่มต้น (W-350 / W-600 / W-1500) ชั่วคราว หรือกดปุ่มด้านบนเพื่อลองดึงข้อมูลจากชีท Products อีกครั้ง
                  </p>
                </div>
              ) : filteredSkuProducts.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500 border border-slate-200 rounded-xl">
                  ไม่พบสินค้าที่ตรงกับคำค้นหา "{skuProductSearch}"
                </div>
              ) : (
                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <div className="max-h-[340px] overflow-auto">
                    <table className="w-full min-w-[520px] text-xs border-collapse">
                      <thead className="sticky top-0 z-10 bg-slate-100 border-b border-slate-200 text-slate-600">
                        <tr>
                          <th className="py-2 px-2.5 text-center font-semibold w-10">#</th>
                          <th className="py-2 px-3 text-left font-semibold w-32">รหัสสินค้า (SKU)</th>
                          <th className="py-2 px-3 text-left font-semibold">ชื่อสินค้า (ชีท Products)</th>
                          <th className="py-2 px-2.5 text-left font-semibold w-28 hidden sm:table-cell">หมวดหมู่</th>
                          <th className="py-2 px-2 text-center font-semibold w-16 hidden md:table-cell">หน่วย</th>
                          <th className="py-2 px-3 text-right font-semibold w-52">ตั้งค่าจับคู่ขนาดน้ำ</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredSkuProducts.map((p, idx) => {
                          const displaySku = String(p.sku || '').trim() || String(p.id || '').trim() || '-';
                          const isMappedToAny = WATER_SIZE_KEYS.some(
                            (sz) => draftResolvedSkuMap[sz].productId === p.id
                          );

                          return (
                            <tr
                              key={`${p.id}-${idx}`}
                              className={`transition-colors ${
                                isMappedToAny ? 'bg-indigo-50/40 hover:bg-indigo-50/70' : 'hover:bg-slate-50/80'
                              }`}
                            >
                              <td className="py-2 px-2.5 text-center tabular-nums text-slate-400">
                                {idx + 1}
                              </td>
                              <td className="py-2 px-3 font-mono font-bold text-slate-800 whitespace-nowrap">
                                {displaySku}
                              </td>
                              <td className="py-2 px-3">
                                <div className="font-medium text-slate-900">{p.name || '-'}</div>
                                <div className="text-[10px] text-slate-400 sm:hidden">
                                  {p.category ? `${p.category} · ` : ''}
                                  {p.unit || 'แพ็ค'}
                                </div>
                              </td>
                              <td className="py-2 px-2.5 text-slate-500 hidden sm:table-cell">
                                {p.category || '-'}
                              </td>
                              <td className="py-2 px-2 text-center text-slate-500 hidden md:table-cell">
                                {p.unit || '-'}
                              </td>
                              <td className="py-2 px-3 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1">
                                  {WATER_SIZE_KEYS.map((sizeKey) => {
                                    const resolvedForSize = draftResolvedSkuMap[sizeKey];
                                    const isActiveForSize = resolvedForSize.productId === p.id;
                                    const isManualForSize =
                                      isActiveForSize && resolvedForSize.source === 'manual';
                                    const isAutoForSize =
                                      isActiveForSize && resolvedForSize.source === 'auto';
                                    const shortLabel =
                                      sizeKey === '350ml'
                                        ? '350'
                                        : sizeKey === '600ml'
                                        ? '600'
                                        : '1500';

                                    return (
                                      <button
                                        key={sizeKey}
                                        type="button"
                                        disabled={!canEdit}
                                        onClick={() => {
                                          if (!canEdit) return;
                                          setDraftSkuMapping((prev) => {
                                            const next = { ...prev };
                                            if (isManualForSize) {
                                              delete next[sizeKey];
                                            } else {
                                              next[sizeKey] = p.id;
                                            }
                                            return next;
                                          });
                                        }}
                                        title={
                                          isManualForSize
                                            ? `กำลังจับคู่เป็น ${resolvedForSize.sizeLabel} (คลิกเพื่อยกเลิกกลับเป็นอัตโนมัติ)`
                                            : isAutoForSize
                                            ? `ระบบจับคู่อัตโนมัติเป็น ${resolvedForSize.sizeLabel} (คลิกเพื่อล็อกค่านี้)`
                                            : `คลิกเพื่อจับคู่สินค้านี้กับขนาด ${resolvedForSize.sizeLabel}`
                                        }
                                        className={`px-2 py-1 rounded-lg border text-[11px] font-bold tabular-nums inline-flex items-center gap-0.5 transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
                                          isManualForSize
                                            ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                                            : isAutoForSize
                                            ? 'bg-emerald-50 text-emerald-700 border-emerald-300 hover:bg-emerald-100'
                                            : 'bg-white text-slate-600 border-slate-200 hover:border-indigo-400 hover:text-indigo-700 hover:bg-indigo-50/40'
                                        }`}
                                      >
                                        {isManualForSize && <CheckCircle2 className="w-2.5 h-2.5" />}
                                        {isAutoForSize && <Sparkles className="w-2.5 h-2.5" />}
                                        <span>{shortLabel}</span>
                                      </button>
                                    );
                                  })}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Legend */}
              <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-500">
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-indigo-600 text-white font-bold text-[10px]">
                    <CheckCircle2 className="w-2.5 h-2.5" />
                    350
                  </span>
                  <span>เลือกกำหนดเอง</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-300 font-bold text-[10px]">
                    <Sparkles className="w-2.5 h-2.5" />
                    600
                  </span>
                  <span>จับคู่อัตโนมัติจากชีท Products</span>
                </span>
                <span className="text-slate-400">
                  · การจับคู่จะบันทึกลงชีท HiredRateConfig โดยไม่แก้ไขข้อมูลเดิมใน Products หรือ Completed_Jobs
                </span>
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
              {canEdit ? (
                <button
                  type="button"
                  onClick={() => setDraftSkuMapping({})}
                  className="text-xs font-semibold text-slate-600 hover:text-slate-900 inline-flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>รีเซ็ตเป็นจับคู่อัตโนมัติทั้งหมด</span>
                </button>
              ) : (
                <span className="text-[11px] text-slate-500">สิทธิ์อ่านอย่างเดียว</span>
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isSavingRateConfig}
                  onClick={() => setIsSkuModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {canEdit ? 'ยกเลิก' : 'ปิด'}
                </button>
                {canEdit && (
                  <button
                    type="button"
                    disabled={isSavingRateConfig}
                    onClick={() => void handleSaveSkuModal()}
                    className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    {isSavingRateConfig && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>{isSavingRateConfig ? 'กำลังบันทึก...' : 'บันทึกการจับคู่'}</span>
                  </button>
                )}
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
                    ? isAccountingView
                      ? 'ออกเอกสาร: รายงานค่าใช้จ่ายรถเงินสด — รูปแบบบัญชี'
                      : 'ออกเอกสาร: รายงานค่าใช้จ่ายรถเงินสด (14 คอลัมน์)'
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

            {/* Output Method Choice Bar (Print vs PDF + Quick Pattern Switch) */}
            <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3 print:hidden">
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="inline-flex items-center p-1 bg-slate-200/80 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setDocOutputMode('print')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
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
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                      docOutputMode === 'pdf'
                        ? 'bg-rose-600 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>ส่งออกเป็นไฟล์ PDF</span>
                  </button>
                </div>

                {/* Pattern Switcher synced with Main Table */}
                <div className="inline-flex items-center p-1 bg-white border border-slate-200 rounded-xl">
                  <button
                    type="button"
                    onClick={() => handleChangeViewMode('accounting_sku')}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer ${
                      isAccountingView
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Layers className="w-3 h-3" />
                    <span>โหมดบัญชี (SKU)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleChangeViewMode('size_columns')}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer ${
                      !isAccountingView
                        ? 'bg-slate-800 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Table2 className="w-3 h-3" />
                    <span>แยกไซส์เดิม</span>
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-[11px] text-slate-500 hidden xl:inline">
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
              <div className="border-b-2 border-slate-900 pb-2.5">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <TotalEmblem className="w-10 h-10" />
                    <div>
                      <h2 className="text-base font-bold text-slate-900">
                        {printTarget === 'all'
                          ? isAccountingView
                            ? 'รายงานสรุปค่าใช้จ่ายรถเงินสด — รูปแบบบัญชี'
                            : 'รายงานสรุปค่าใช้จ่ายรถเงินสด (Completed_Jobs)'
                          : 'ใบสำคัญจ่าย / สรุปค่าขนส่งรถเงินสด'}
                      </h2>
                      <p className="text-xs font-medium text-slate-700">
                        บริษัท โทเทิล ฟู้ดส์ แอนด์ เบฟเวอเรจ จำกัด
                      </p>
                      <p className="text-xs text-slate-600">
                        ช่วงข้อมูล: {activePeriodLabel} · สถานะตรวจสอบ: {checkedFilterLabel} · สถานะจัดส่ง: {deliveryStatusFilterLabel}
                      </p>
                    </div>
                  </div>
                  <div className="text-right text-xs text-slate-600 space-y-0.5 shrink-0">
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
              </div>

              {/* Exact 14-Column Printable Table (A4 Landscape Proportions, 1-line cells) */}
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1040px] table-fixed text-[10px] leading-tight border-collapse border border-slate-300">
                  {isAccountingView ? (
                    <colgroup>
                      <col style={{ width: '2.8%' }} />
                      <col style={{ width: '6.2%' }} />
                      <col style={{ width: '9.0%' }} />
                      <col style={{ width: '6.4%' }} />
                      <col style={{ width: '9.2%' }} />
                      <col style={{ width: '11.2%' }} />
                      <col style={{ width: '11.0%' }} />
                      <col style={{ width: '14.0%' }} />
                      <col style={{ width: '4.6%' }} />
                      <col style={{ width: '5.6%' }} />
                      <col style={{ width: '6.6%' }} />
                      <col style={{ width: '6.2%' }} />
                      <col style={{ width: '7.2%' }} />
                    </colgroup>
                  ) : (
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
                  )}
                  <thead>
                    <tr className="bg-slate-900 text-white text-[9.5px]">
                      <th className="border border-slate-700 py-1 px-1 text-center whitespace-nowrap">ลำดับ</th>
                      <th className="border border-slate-700 py-1 px-1.5 text-left whitespace-nowrap">วันที่จัดส่ง</th>
                      <th className="border border-slate-700 py-1 px-1.5 text-left whitespace-nowrap">ชื่อผู้รับงาน</th>
                      {isAccountingView && (
                        <th className="border border-slate-700 py-1 px-1.5 text-left whitespace-nowrap">แพลตฟอร์ม</th>
                      )}
                      <th className="border border-slate-700 py-1 px-1.5 text-left whitespace-nowrap">หมายเลขคำสั่งซื้อ</th>
                      <th className="border border-slate-700 py-1 px-1.5 text-left whitespace-nowrap">ชื่อลูกค้า</th>
                      <th className="border border-slate-700 py-1 px-1.5 text-left whitespace-nowrap">สถานที่</th>
                      {isAccountingView ? (
                        <>
                          <th className="border border-slate-700 py-1 px-1.5 text-left whitespace-nowrap">ชื่อสินค้า</th>
                          <th className="border border-slate-700 py-1 px-1 text-right whitespace-nowrap">จำนวน</th>
                        </>
                      ) : (
                        <>
                          <th className="border border-slate-700 py-1 px-1 text-right whitespace-nowrap">350ML</th>
                          <th className="border border-slate-700 py-1 px-1 text-right whitespace-nowrap">600ml</th>
                          <th className="border border-slate-700 py-1 px-1 text-right whitespace-nowrap">1500 ml</th>
                          <th className="border border-slate-700 py-1 px-1 text-right whitespace-nowrap">รวมแพ็ค</th>
                        </>
                      )}
                      <th className="border border-slate-700 py-1 px-1 text-right whitespace-nowrap">ค่าขนส่ง/แพ็ค</th>
                      <th className="border border-slate-700 py-1 px-1.5 text-right whitespace-nowrap">รวมค่าขนส่ง</th>
                      <th className="border border-slate-700 py-1 px-1.5 text-right whitespace-nowrap">หัก ณ ที่จ่าย</th>
                      <th className="border border-slate-700 py-1 px-1.5 text-right whitespace-nowrap">คงเหลือยอดจ่าย</th>
                    </tr>
                  </thead>
                  <tbody>
                    {isAccountingView
                      ? printRows.map((r, orderIdx) => {
                          const lines = expandRowToAccountingLines(r, resolvedSkuMap, effectiveProducts);
                          const rs = lines.length > 1 ? lines.length : undefined;
                          const rowBg = orderIdx % 2 === 1 ? 'bg-slate-50/70' : 'bg-white';
                          const platformLabel = resolveCompletedJobPlatform(r);
                          return (
                            <React.Fragment key={r.record.uid}>
                              {lines.map((line) => (
                                <tr key={`${r.record.uid}-p-${line.lineIndex}`} className={rowBg}>
                                  {line.isFirstLine && (
                                    <>
                                      <td
                                        rowSpan={rs}
                                        className="border border-slate-300 py-0.5 px-1 text-center tabular-nums whitespace-nowrap align-middle"
                                      >
                                        {r.seq}
                                      </td>
                                      <td
                                        rowSpan={rs}
                                        className="border border-slate-300 py-0.5 px-1.5 whitespace-nowrap tabular-nums align-middle"
                                      >
                                        {r.deliveredDateDisplay}
                                      </td>
                                      <td rowSpan={rs} className="border border-slate-300 py-0.5 px-1.5 align-middle">
                                        <div className="truncate" title={r.assigneeName}>
                                          {r.assigneeName}
                                        </div>
                                      </td>
                                      <td
                                        rowSpan={rs}
                                        className="border border-slate-300 py-0.5 px-1.5 font-semibold text-slate-800 align-middle"
                                      >
                                        <div className="truncate" title={platformLabel}>
                                          {platformLabel}
                                        </div>
                                      </td>
                                      <td
                                        rowSpan={rs}
                                        className="border border-slate-300 py-0.5 px-1.5 font-mono text-[9.5px] align-middle"
                                      >
                                        <div className="truncate" title={r.orderNumber}>
                                          {r.orderNumber}
                                        </div>
                                      </td>
                                      <td rowSpan={rs} className="border border-slate-300 py-0.5 px-1.5 align-middle">
                                        <div className="truncate" title={r.customerName}>
                                          {r.customerName}
                                        </div>
                                      </td>
                                      <td rowSpan={rs} className="border border-slate-300 py-0.5 px-1.5 align-middle">
                                        <div className="truncate" title={r.locationText}>
                                          {r.locationText}
                                        </div>
                                      </td>
                                    </>
                                  )}
                                  <td className="border border-slate-300 py-0.5 px-1.5">
                                    <div className="truncate" title={line.productName}>
                                      {line.productName}
                                    </div>
                                  </td>
                                  <td className="border border-slate-300 py-0.5 px-1 text-right tabular-nums whitespace-nowrap">
                                    {formatInt(line.qty)}
                                  </td>
                                  {line.isFirstLine && (
                                    <>
                                      <td
                                        rowSpan={rs}
                                        className="border border-slate-300 py-0.5 px-1 text-right tabular-nums whitespace-nowrap align-middle"
                                      >
                                        {formatMoney(r.ratePerPack)}
                                      </td>
                                      <td
                                        rowSpan={rs}
                                        className="border border-slate-300 py-0.5 px-1.5 text-right tabular-nums whitespace-nowrap align-middle"
                                      >
                                        {formatMoney(r.totalFreight)}
                                      </td>
                                      <td
                                        rowSpan={rs}
                                        className="border border-slate-300 py-0.5 px-1.5 text-right tabular-nums text-amber-700 whitespace-nowrap align-middle"
                                      >
                                        {formatMoney(r.whtAmount)}
                                      </td>
                                      <td
                                        rowSpan={rs}
                                        className="border border-slate-300 py-0.5 px-1.5 text-right font-bold tabular-nums text-emerald-700 whitespace-nowrap align-middle"
                                      >
                                        {formatMoney(r.netPayable)}
                                      </td>
                                    </>
                                  )}
                                </tr>
                              ))}
                            </React.Fragment>
                          );
                        })
                      : printRows.map((r, idx) => (
                          <tr key={r.record.uid} className={idx % 2 === 1 ? 'bg-slate-50/70' : 'bg-white'}>
                            <td className="border border-slate-300 py-0.5 px-1 text-center tabular-nums whitespace-nowrap">
                              {r.seq}
                            </td>
                            <td className="border border-slate-300 py-0.5 px-1.5 whitespace-nowrap tabular-nums">
                              {r.deliveredDateDisplay}
                            </td>
                            <td className="border border-slate-300 py-0.5 px-1.5">
                              <div className="truncate" title={r.assigneeName}>
                                {r.assigneeName}
                              </div>
                            </td>
                            <td className="border border-slate-300 py-0.5 px-1.5 font-mono text-[9.5px]">
                              <div className="truncate" title={r.orderNumber}>
                                {r.orderNumber}
                              </div>
                            </td>
                            <td className="border border-slate-300 py-0.5 px-1.5">
                              <div className="truncate" title={r.customerName}>
                                {r.customerName}
                              </div>
                            </td>
                            <td className="border border-slate-300 py-0.5 px-1.5">
                              <div className="truncate" title={r.locationText}>
                                {r.locationText}
                              </div>
                            </td>
                            <td className="border border-slate-300 py-0.5 px-1 text-right tabular-nums whitespace-nowrap">
                              {formatInt(r.qty350ml)}
                            </td>
                            <td className="border border-slate-300 py-0.5 px-1 text-right tabular-nums whitespace-nowrap">
                              {formatInt(r.qty600ml)}
                            </td>
                            <td className="border border-slate-300 py-0.5 px-1 text-right tabular-nums whitespace-nowrap">
                              {formatInt(r.qty1500ml)}
                            </td>
                            <td className="border border-slate-300 py-0.5 px-1 text-right font-bold tabular-nums whitespace-nowrap">
                              {formatInt(r.totalPacks)}
                            </td>
                            <td className="border border-slate-300 py-0.5 px-1 text-right tabular-nums whitespace-nowrap">
                              {formatMoney(r.ratePerPack)}
                            </td>
                            <td className="border border-slate-300 py-0.5 px-1.5 text-right tabular-nums whitespace-nowrap">
                              {formatMoney(r.totalFreight)}
                            </td>
                            <td className="border border-slate-300 py-0.5 px-1.5 text-right tabular-nums text-amber-700 whitespace-nowrap">
                              {formatMoney(r.whtAmount)}
                            </td>
                            <td className="border border-slate-300 py-0.5 px-1.5 text-right font-bold tabular-nums text-emerald-700 whitespace-nowrap">
                              {formatMoney(r.netPayable)}
                            </td>
                          </tr>
                        ))}
                  </tbody>
                  <tfoot>
                    {isAccountingView ? (
                      <tr className="bg-slate-100 font-bold">
                        <td colSpan={8} className="border border-slate-300 py-1 px-2 text-right whitespace-nowrap">
                          รวมทั้งสิ้น ({formatInt(printRows.length)} รายการ)
                        </td>
                        <td className="border border-slate-300 py-1 px-1 text-right tabular-nums whitespace-nowrap">
                          {formatInt(printTotals.totalPacks)}
                        </td>
                        <td className="border border-slate-300 py-1 px-1 text-right whitespace-nowrap">-</td>
                        <td className="border border-slate-300 py-1 px-1.5 text-right tabular-nums whitespace-nowrap">
                          {formatMoney(printTotals.totalFreight)}
                        </td>
                        <td className="border border-slate-300 py-1 px-1.5 text-right tabular-nums text-amber-700 whitespace-nowrap">
                          {formatMoney(printTotals.whtAmount)}
                        </td>
                        <td className="border border-slate-300 py-1 px-1.5 text-right tabular-nums text-emerald-700 whitespace-nowrap">
                          {formatMoney(printTotals.netPayable)}
                        </td>
                      </tr>
                    ) : (
                      <tr className="bg-slate-100 font-bold">
                        <td colSpan={6} className="border border-slate-300 py-1 px-2 text-right whitespace-nowrap">
                          รวมทั้งสิ้น ({formatInt(printRows.length)} รายการ)
                        </td>
                        <td className="border border-slate-300 py-1 px-1 text-right tabular-nums whitespace-nowrap">
                          {formatInt(printTotals.qty350ml)}
                        </td>
                        <td className="border border-slate-300 py-1 px-1 text-right tabular-nums whitespace-nowrap">
                          {formatInt(printTotals.qty600ml)}
                        </td>
                        <td className="border border-slate-300 py-1 px-1 text-right tabular-nums whitespace-nowrap">
                          {formatInt(printTotals.qty1500ml)}
                        </td>
                        <td className="border border-slate-300 py-1 px-1 text-right tabular-nums whitespace-nowrap">
                          {formatInt(printTotals.totalPacks)}
                        </td>
                        <td className="border border-slate-300 py-1 px-1 text-right whitespace-nowrap">-</td>
                        <td className="border border-slate-300 py-1 px-1.5 text-right tabular-nums whitespace-nowrap">
                          {formatMoney(printTotals.totalFreight)}
                        </td>
                        <td className="border border-slate-300 py-1 px-1.5 text-right tabular-nums text-amber-700 whitespace-nowrap">
                          {formatMoney(printTotals.whtAmount)}
                        </td>
                        <td className="border border-slate-300 py-1 px-1.5 text-right tabular-nums text-emerald-700 whitespace-nowrap">
                          {formatMoney(printTotals.netPayable)}
                        </td>
                      </tr>
                    )}
                  </tfoot>
                </table>
              </div>

              {/* Product Name Summary Table in Print Preview (summed by product name, no SKU column) */}
              {isAccountingView && printProductNameSummaryRows.length > 0 && (
                <div className="border border-slate-300 rounded-lg overflow-x-auto">
                  <div className="bg-slate-100 border-b border-slate-300 px-3 py-1.5 text-[11px] font-bold text-slate-900">
                    สรุปยอดรวมตามชื่อสินค้า
                  </div>
                  <table className="w-full min-w-[460px] text-[10.5px] border-collapse">
                    <thead>
                      <tr className="bg-slate-50 text-slate-700">
                        <th className="border border-slate-300 py-1 px-2 text-left font-semibold">ชื่อสินค้า</th>
                        <th className="border border-slate-300 py-1 px-2 text-right font-semibold w-28">จำนวนออเดอร์</th>
                        <th className="border border-slate-300 py-1 px-2 text-right font-semibold w-32">จำนวนรวม</th>
                        <th className="border border-slate-300 py-1 px-2 text-right font-semibold w-24">สัดส่วน</th>
                      </tr>
                    </thead>
                    <tbody>
                      {printProductNameSummaryRows.map((s) => (
                        <tr key={s.key}>
                          <td className="border border-slate-300 py-1 px-2 font-semibold text-slate-800">
                            {s.productName}
                          </td>
                          <td className="border border-slate-300 py-1 px-2 text-right tabular-nums text-slate-600">
                            {formatInt(s.orderCount)} รายการ
                          </td>
                          <td className="border border-slate-300 py-1 px-2 text-right tabular-nums font-bold text-slate-900">
                            {formatInt(s.totalPacks)} {s.unit}
                          </td>
                          <td className="border border-slate-300 py-1 px-2 text-right tabular-nums text-slate-700">
                            {s.percentage.toFixed(1)}%
                          </td>
                        </tr>
                      ))}
                      <tr className="bg-slate-100 font-bold text-slate-900">
                        <td className="border border-slate-300 py-1 px-2 text-right">
                          รวมทั้งหมด ({printProductNameSummaryRows.length} รายการสินค้า)
                        </td>
                        <td className="border border-slate-300 py-1 px-2 text-right tabular-nums">
                          {formatInt(printRows.length)} รายการ
                        </td>
                        <td className="border border-slate-300 py-1 px-2 text-right tabular-nums">
                          {formatInt(printTotals.totalPacks)} แพ็ค
                        </td>
                        <td className="border border-slate-300 py-1 px-2 text-right tabular-nums">100.0%</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}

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

      {/* 9. Cover Summary Voucher Preview / Print / PDF Modal (AC.01_041202) */}
      {isCoverVoucherModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-3 sm:p-4 print:static print:bg-white print:p-0">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden print:max-w-none print:max-h-none print:border-0 print:shadow-none print:rounded-none">
            {/* Modal Header */}
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 print:hidden">
              <div className="flex items-center gap-2 min-w-0">
                <Printer className="w-4 h-4 text-blue-600 shrink-0" />
                <span className="text-sm font-bold text-slate-900 truncate">
                  พิมพ์สรุปปะหน้า — ใบสำคัญจ่าย (AC.01_041202 · A4 แนวตั้ง ครึ่งหน้า A4)
                </span>
              </div>
              <button
                type="button"
                onClick={() => setIsCoverVoucherModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Output Method & Optional Fields Toolbar */}
            <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3 print:hidden">
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="inline-flex items-center p-1 bg-slate-200/80 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setCoverVoucherOutputMode('print')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                      coverVoucherOutputMode === 'print'
                        ? 'bg-slate-900 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>สั่งพิมพ์เอกสาร</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCoverVoucherOutputMode('pdf')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                      coverVoucherOutputMode === 'pdf'
                        ? 'bg-rose-600 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>ส่งออกเป็นไฟล์ PDF</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                  <input
                    type="text"
                    value={coverVoucherForText}
                    onChange={(e) => setCoverVoucherForText(e.target.value)}
                    placeholder="สำหรับ (ไม่บังคับ)..."
                    className="h-8 w-full sm:w-44 px-2.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-700 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
                  />
                  <input
                    type="text"
                    value={coverVoucherNo}
                    onChange={(e) => setCoverVoucherNo(e.target.value)}
                    placeholder="เลขที่ (ไม่บังคับ)..."
                    className="h-8 w-full sm:w-36 px-2.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-700 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              <button
                type="button"
                disabled={isProcessingCoverVoucher || coverVoucherData.selectedCount === 0}
                onClick={() => void handleExecuteCoverVoucher(coverVoucherOutputMode)}
                className={`px-4 py-2 rounded-xl text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shrink-0 ${
                  coverVoucherOutputMode === 'print'
                    ? 'bg-blue-600 hover:bg-blue-700'
                    : 'bg-rose-600 hover:bg-rose-700'
                }`}
              >
                {isProcessingCoverVoucher ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>
                      {coverVoucherOutputMode === 'print'
                        ? 'กำลังเตรียมพิมพ์...'
                        : 'กำลังสร้างไฟล์ PDF...'}
                    </span>
                  </>
                ) : coverVoucherOutputMode === 'print' ? (
                  <>
                    <Printer className="w-3.5 h-3.5" />
                    <span>สั่งพิมพ์สรุปปะหน้า ({coverVoucherData.selectedCount} รายการ)</span>
                  </>
                ) : (
                  <>
                    <FileText className="w-3.5 h-3.5" />
                    <span>ดาวน์โหลดไฟล์ PDF ({coverVoucherData.selectedCount} รายการ)</span>
                  </>
                )}
              </button>
            </div>

            {/* Body: Left Item Selection Checklist + Right Live AC.01_041202 Preview */}
            <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
              {/* Left Column: Select / Deselect Items to Print */}
              <div className="w-full lg:w-80 xl:w-[356px] shrink-0 border-b lg:border-b-0 lg:border-r border-slate-200 bg-white flex flex-col max-h-60 lg:max-h-none print:hidden">
                <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 space-y-2.5 shrink-0">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900">เลือกรายการที่จะพิมพ์</p>
                      <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                        เลือกแล้ว{' '}
                        <span className="font-bold text-blue-600">
                          {coverVoucherData.selectedCount}
                        </span>{' '}
                        / {coverVoucherData.totalCount} รายการ
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={handleSelectAllCoverVoucherItems}
                        disabled={coverVoucherData.selectedCount === coverVoucherData.totalCount}
                        className="px-2 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-[11px] font-semibold text-slate-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                      >
                        เลือกทั้งหมด
                      </button>
                      <button
                        type="button"
                        onClick={handleClearAllCoverVoucherItems}
                        disabled={coverVoucherData.selectedCount === 0}
                        className="px-2 py-1 rounded-lg border border-slate-200 bg-white hover:bg-rose-50 hover:text-rose-600 hover:border-rose-200 text-[11px] font-semibold text-slate-600 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                      >
                        ไม่เลือกทั้งหมด
                      </button>
                    </div>
                  </div>

                  {coverVoucherCandidates.length > 5 && (
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={coverVoucherSearch}
                        onChange={(e) => setCoverVoucherSearch(e.target.value)}
                        placeholder="ค้นหาชื่อผู้รับงาน / ทะเบียน..."
                        className="w-full h-8 pl-8 pr-7 text-xs bg-white border border-slate-200 rounded-lg text-slate-700 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
                      />
                      {coverVoucherSearch && (
                        <button
                          type="button"
                          onClick={() => setCoverVoucherSearch('')}
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                          aria-label="ล้างคำค้นหา"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  )}

                  <label className="flex items-center gap-2 pt-1 text-[11px] text-slate-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={coverVoucherIncludeHeader}
                      onChange={(e) => setCoverVoucherIncludeHeader(e.target.checked)}
                      className="w-3.5 h-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                    />
                    <span className="truncate font-medium">
                      แสดงบรรทัดหัวข้อวันที่ ({coverVoucherData.overallWorkDateLabel})
                    </span>
                  </label>
                </div>

                <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
                  {coverVoucherFilteredCandidates.length === 0 ? (
                    <div className="px-4 py-6 text-center text-xs text-slate-400">
                      ไม่พบรายการที่ตรงกับคำค้นหา
                    </div>
                  ) : (
                    coverVoucherFilteredCandidates.map((item) => {
                      const isSelected = !coverVoucherExcludedKeys[item.assigneeKey];
                      return (
                        <label
                          key={item.assigneeKey}
                          className={`flex items-start gap-2.5 px-4 py-2.5 cursor-pointer select-none transition-colors ${
                            isSelected
                              ? 'bg-white hover:bg-blue-50/40'
                              : 'bg-slate-50/80 hover:bg-slate-100/70 opacity-60'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => handleToggleCoverVoucherItem(item.assigneeKey)}
                            className="mt-0.5 w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer shrink-0"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-baseline justify-between gap-2">
                              <span
                                className={`text-xs font-semibold truncate ${
                                  isSelected ? 'text-slate-900' : 'text-slate-500 line-through'
                                }`}
                              >
                                {item.assigneeName}
                              </span>
                              <span
                                className={`text-xs font-bold tabular-nums shrink-0 ${
                                  isSelected ? 'text-slate-900' : 'text-slate-400'
                                }`}
                              >
                                ฿
                                {item.amount.toLocaleString('th-TH', {
                                  minimumFractionDigits: 2,
                                  maximumFractionDigits: 2,
                                })}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-500 truncate mt-0.5">
                              วันที่ {item.dateLabel} · {item.jobCount} งาน
                              {item.driverPlate ? ` · ${item.driverPlate}` : ''}
                            </p>
                          </div>
                        </label>
                      );
                    })
                  )}
                </div>

                <div className="px-4 py-2.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2 shrink-0">
                  <span className="text-[11px] font-semibold text-slate-600">
                    ยอดรวมที่เลือก ({coverVoucherData.selectedCount} รายการ)
                  </span>
                  <span className="text-sm font-bold text-slate-900 tabular-nums">
                    ฿
                    {coverVoucherData.grandTotal.toLocaleString('th-TH', {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </span>
                </div>
              </div>

              {/* Right Column: Live AC.01_041202 Preview Sheet (Half-A4 on A4 Portrait) */}
              <div className="flex-1 min-w-0 p-3 sm:p-6 overflow-auto bg-slate-100/70">
                {coverVoucherData.selectedCount === 0 && (
                  <div className="max-w-[760px] mx-auto mb-3 px-3.5 py-2.5 rounded-xl border border-amber-200 bg-amber-50 text-amber-800 text-xs font-medium flex items-center gap-2 print:hidden">
                    <AlertCircle className="w-4 h-4 shrink-0 text-amber-600" />
                    <span>
                      ยังไม่ได้เลือกรายการที่จะพิมพ์ กรุณาติ๊กเลือกรายการผู้รับงานอย่างน้อย 1 รายการ
                    </span>
                  </div>
                )}

                <div className="bg-white border border-slate-300 shadow-sm p-4 sm:p-5 mx-auto min-w-[600px] sm:min-w-0 max-w-[760px] text-black">
                  <div className="text-right text-[11px] font-bold text-black mb-1 tracking-wide">
                    AC.01_041202
                  </div>

                  <div className="border-[1.5px] border-black">
                    <table className="w-full border-collapse table-fixed">
                      <colgroup>
                        <col style={{ width: '72%' }} />
                        <col style={{ width: '21%' }} />
                        <col style={{ width: '7%' }} />
                      </colgroup>
                    <tbody>
                      {/* Row 1: บริษัท / ใบสำคัญ / [ ] รับ / [✓] จ่าย */}
                      <tr>
                        <td colSpan={3} className="border-b border-black px-3 py-2">
                          <div className="flex items-center justify-between gap-3">
                            <div className="flex items-baseline gap-2 min-w-0 flex-1">
                              <span className="text-sm font-bold whitespace-nowrap">บริษัท :</span>
                              <span className="text-sm font-bold text-black truncate">
                                {coverVoucherData.companyName}
                              </span>
                            </div>

                            <div className="flex items-center gap-6 shrink-0 pr-8">
                              <span className="text-lg font-bold tracking-wide">ใบสำคัญ</span>

                              <div className="flex flex-col gap-1">
                                <div className="flex items-center gap-2">
                                  <span className="inline-flex items-center justify-center w-6 h-4 border border-black bg-white" />
                                  <span className="text-xs font-bold">รับ</span>
                                </div>
                                <div className="flex items-center gap-2">
                                  <span className="inline-flex items-center justify-center w-6 h-4 border border-black bg-white text-sm font-extrabold leading-none">
                                    ✓
                                  </span>
                                  <span className="text-xs font-bold">จ่าย</span>
                                </div>
                              </div>
                            </div>
                          </div>
                        </td>
                      </tr>

                      {/* Row 2: สำหรับ : | เลขที่ */}
                      <tr className="h-8">
                        <td className="border-r border-b border-black px-3 py-1 text-xs font-bold">
                          <span>สำหรับ :</span>
                          {coverVoucherForText.trim() && (
                            <span className="font-semibold ml-2">{coverVoucherForText.trim()}</span>
                          )}
                        </td>
                        <td colSpan={2} className="border-b border-black px-2.5 py-1 text-xs font-bold">
                          <div className="flex items-end gap-1.5">
                            <span className="whitespace-nowrap">เลขที่</span>
                            <span className="flex-1 border-b border-dotted border-black text-center font-semibold min-h-[16px] leading-4">
                              {coverVoucherNo.trim()}
                            </span>
                          </div>
                        </td>
                      </tr>

                      {/* Row 3: การเงิน | วันที่ */}
                      <tr className="h-8">
                        <td className="border-r border-b border-black px-3 py-1 text-center text-sm font-bold">
                          การเงิน
                        </td>
                        <td colSpan={2} className="border-b border-black px-2.5 py-1 text-xs font-bold">
                          <div className="flex items-end gap-1.5">
                            <span className="whitespace-nowrap">วันที่</span>
                            <span className="flex-1 border-b border-dotted border-black text-center font-bold tabular-nums min-h-[16px] leading-4">
                              {coverVoucherData.printDateText}
                            </span>
                          </div>
                        </td>
                      </tr>

                      {/* Row 4: รายการ | จำนวนเงิน */}
                      <tr className="h-8">
                        <td className="border-r border-b border-black px-3 py-1 text-center text-sm font-bold">
                          รายการ
                        </td>
                        <td colSpan={2} className="border-b border-black px-2.5 py-1 text-center text-sm font-bold">
                          จำนวนเงิน
                        </td>
                      </tr>

                      {/* Item Rows (min 10 rows) */}
                      {Array.from(
                        { length: Math.max(10, coverVoucherData.items.length) },
                        (_, idx) => {
                          const item = coverVoucherData.items[idx];
                          const hasAmount =
                            item && item.amount !== null && item.amount !== undefined && Number.isFinite(item.amount);
                          const parts = hasAmount ? splitBahtSatang(item.amount as number) : null;
                          return (
                            <tr key={idx} className="h-7">
                              <td
                                className={`border border-black px-2.5 py-0.5 text-xs text-black truncate ${
                                  item?.isHeader ? 'font-bold' : ''
                                }`}
                              >
                                {item ? item.description : '\u00A0'}
                              </td>
                              <td className="border border-black px-2 py-0.5 text-right text-xs tabular-nums text-black">
                                {parts ? parts.baht : '\u00A0'}
                              </td>
                              <td className="border border-black px-1.5 py-0.5 text-center text-xs tabular-nums text-black">
                                {parts ? parts.satang : '\u00A0'}
                              </td>
                            </tr>
                          );
                        }
                      )}

                      {/* Total Row: รวมเงิน (ข้อความภาษาไทย) | Baht | Satang */}
                      {(() => {
                        const totalParts = splitBahtSatang(coverVoucherData.grandTotal);
                        return (
                          <tr className="h-9">
                            <td className="border border-black px-2.5 py-1 text-xs font-bold">
                              <div className="flex items-end gap-1">
                                <span className="whitespace-nowrap">รวมเงิน (</span>
                                <span className="flex-1 border-b border-dotted border-black text-center font-bold px-1.5 leading-4">
                                  {coverVoucherData.thaiTotalText}
                                </span>
                                <span className="whitespace-nowrap">)</span>
                              </div>
                            </td>
                            <td className="border border-black px-2 py-1 text-right text-xs font-bold tabular-nums">
                              {totalParts.baht}
                            </td>
                            <td className="border border-black px-1.5 py-1 text-center text-xs font-bold tabular-nums">
                              {totalParts.satang}
                            </td>
                          </tr>
                        );
                      })()}
                    </tbody>
                  </table>

                  {/* Bottom 2x3 Signature Grid */}
                  <table className="w-full border-collapse table-fixed -mt-px">
                    <tbody>
                      {[
                        ['ผู้เตรียมเอกสาร', 'ผู้ตรวจจ่าย', 'ผู้รับเงิน'],
                        ['ผู้ตรวจสอบ', 'ผู้จ่ายเงิน', 'ผู้อนุมัติ'],
                      ].map((rowLabels, rIdx) => (
                        <tr key={rIdx}>
                          {rowLabels.map((label) => (
                            <td
                              key={label}
                              className="border border-black px-3 pt-5 pb-2 align-bottom h-[68px] w-1/3"
                            >
                              <div className="flex items-end gap-1 text-xs font-bold text-black mb-2">
                                <span className="whitespace-nowrap">{label}</span>
                                <span className="flex-1 border-b border-dotted border-black mb-0.5" />
                              </div>
                              <div className="text-center text-[11px] text-black tracking-wide">
                                ............../............../..............
                              </div>
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
