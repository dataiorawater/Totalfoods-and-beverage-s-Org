import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { logAuditEvent } from '../services/auditLogger';
import {
  Calculator,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Download,
  History,
  Layers,
  Loader2,
  Minus,
  Package,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Trash2,
  Warehouse,
  X,
  ArrowRight,
  AlertCircle,
} from 'lucide-react';
import type { DailyStockCountRecord, Product, StaffUser } from '../types';
import {
  ALL_WAREHOUSES_SCOPE,
  DEFAULT_WAREHOUSE_ID,
  matchesWarehouseScope,
  normalizeWarehouseId,
} from '../services/warehouseService';
import {
  buildDailyStockRecordKey,
  fetchDailyStockCountsFromSheet,
  loadLocalDailyStockCounts,
  mergeDailyStockCountRecords,
  saveDailyStockCountsBatchToSheet,
  saveLocalDailyStockCounts,
} from '../services/googleSheets';

interface DailyStockCountViewProps {
  products: Product[];
  currentUser: StaffUser | null;
  coreSpreadsheetId?: string;
  canEdit?: boolean;
  activeWarehouseScope?: string;
  writeWarehouseId?: string;
  onRefreshProducts?: () => Promise<void> | void;
  onShowToast?: (type: 'success' | 'error' | 'info' | 'warning', title: string, message?: string) => void;
}

interface GroupedStockProduct {
  groupKey: string; // `NAME::${normalizedName}`
  normalizedName: string;
  name: string;
  category: string;
  unit: string;
  imageUrl: string;
  systemStock: number;
  defaultPerPallet: number;
  productIds: string[];
  skus: string[];
}

interface StackEntry {
  id: string;
  pallets: number;
  perPallet: number;
  loose: number;
  total: number;
  label: string;
}

interface DraftItemState {
  countedQty: number | null; // null = ยังไม่นับ
  breakdownText: string;
  note: string;
  stacks?: StackEntry[];
}

type DraftMapByProductKey = Record<string, DraftItemState>;

const DRAFT_STORAGE_PREFIX = 'iora_daily_stock_draft_v2::';
const PER_PALLET_MEMORY_KEY = 'iora_daily_stock_per_pallet_v2';

const PALLET_SIZE_PRESETS = [70, 112, 150, 250] as const;
const QUICK_NOTE_PRESETS = ['ปกติ', 'ชำรุด/แตก', 'รอขึ้นรถ', 'ใกล้หมดอายุ'] as const;

function normalizeProductNameGroupKey(name?: string): string {
  return String(name || '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Default per-pallet configuration calibrated to warehouse standards:
 * - น้ำดื่ม IORA / ตราฮาวาย 350 ml => 250 แพค/พาเลท
 * - น้ำดื่ม IORA / ตราฮาวาย / คริสตัล 600 ml => 150 แพค/พาเลท
 * - น้ำดื่ม IORA / ตราฮาวาย / คริสตัล 1,500 ml => 112 แพค/พาเลท
 * - MOMO น้ำยาล้างจาน => 70 ลัง/พาเลท
 */
function getDefaultPerPalletForProduct(name: string, skus: string[] = []): number {
  const compactName = String(name || '')
    .toLowerCase()
    .replace(/,/g, '')
    .replace(/\./g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const compactSku = skus.join(' ').toLowerCase();

  if (
    compactName.includes('momo') ||
    compactName.includes('น้ำยาล้างจาน') ||
    compactSku.includes('momo')
  ) {
    return 70;
  }

  const isKnownWaterOrMl =
    compactName.includes('น้ำดื่ม') ||
    compactName.includes('iora') ||
    compactName.includes('ไอออร่า') ||
    compactName.includes('ฮาวาย') ||
    compactName.includes('hawaii') ||
    compactName.includes('คริสตัล') ||
    compactName.includes('crystal') ||
    compactName.includes('ml') ||
    compactName.includes('มล');

  if (isKnownWaterOrMl) {
    if (/(^|[^\d])350([^\d]|$)/.test(compactName)) return 250;
    if (/(^|[^\d])600([^\d]|$)/.test(compactName)) return 150;
    if (/(^|[^\d])1500([^\d]|$)/.test(compactName)) return 112;
  }

  return 150;
}

function resolveDefaultUnit(name: string, rawUnit?: string): string {
  const cleanUnit = String(rawUnit || '').trim();
  if (cleanUnit) return cleanUnit;
  const lower = String(name || '').toLowerCase();
  if (lower.includes('momo') || lower.includes('น้ำยาล้างจาน')) return 'ลัง';
  if (
    lower.includes('น้ำดื่ม') ||
    lower.includes('iora') ||
    lower.includes('ฮาวาย') ||
    lower.includes('คริสตัล')
  ) {
    return 'แพค';
  }
  return 'หน่วย';
}

function getProductBrandTheme(
  name: string,
  category: string = '',
  skus: string[] = []
): 'iora' | 'hawaii' | 'other' {
  const combined = `${name} ${category} ${skus.join(' ')}`.toLowerCase();
  if (combined.includes('iora') || combined.includes('ไอออร่า')) {
    return 'iora';
  }
  if (combined.includes('hawaii') || combined.includes('ฮาวาย')) {
    return 'hawaii';
  }
  return 'other';
}

function getTodayLocalIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return getTodayLocalIso();
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  dt.setDate(dt.getDate() + deltaDays);
  const y = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${y}-${mm}-${dd}`;
}

function formatThaiDateShort(isoDate: string): string {
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return isoDate;
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return dt.toLocaleDateString('th-TH', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: '2-digit',
  });
}

function formatThaiTime(isoTs?: string): string {
  if (!isoTs) return '';
  const dt = new Date(isoTs);
  if (Number.isNaN(dt.getTime())) return '';
  return dt.toLocaleTimeString('th-TH', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function loadPerPalletMemory(): Record<string, number> {
  try {
    const raw = localStorage.getItem(PER_PALLET_MEMORY_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function savePerPalletMemory(map: Record<string, number>): void {
  try {
    localStorage.setItem(PER_PALLET_MEMORY_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

function loadDateDraft(dateIso: string): DraftMapByProductKey | null {
  try {
    const raw = localStorage.getItem(`${DRAFT_STORAGE_PREFIX}${dateIso}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function saveDateDraft(dateIso: string, draft: DraftMapByProductKey): void {
  try {
    localStorage.setItem(`${DRAFT_STORAGE_PREFIX}${dateIso}`, JSON.stringify(draft));
  } catch {
    // ignore storage errors
  }
}

function clearDateDraft(dateIso: string): void {
  try {
    localStorage.removeItem(`${DRAFT_STORAGE_PREFIX}${dateIso}`);
  } catch {
    // ignore storage errors
  }
}

function formatSingleStackLabel(pallets: number, perPallet: number, loose: number): string {
  const parts: string[] = [];
  if (pallets > 0 && perPallet > 0) {
    parts.push(`${pallets}×${perPallet}`);
  }
  if (loose > 0) {
    parts.push(`+${loose}`);
  }
  if (parts.length === 0) return '0';
  return parts.join(' ');
}

function buildBreakdownSummary(
  stacks: StackEntry[],
  activePallets: number,
  activePerPallet: number,
  activeLoose: number
): string {
  const parts: string[] = [];
  for (const s of stacks) {
    parts.push(s.label);
  }
  const activeTotal = activePallets * activePerPallet + activeLoose;
  if (activeTotal > 0) {
    if (activePallets > 0 && activePerPallet > 0 && activeLoose > 0) {
      parts.push(`${activePallets} พาเลท×${activePerPallet} + ${activeLoose}`);
    } else if (activePallets > 0 && activePerPallet > 0) {
      parts.push(`${activePallets} พาเลท×${activePerPallet}`);
    } else if (activeLoose > 0) {
      parts.push(`${activeLoose} เศษ`);
    }
  }
  return parts.join(' + ');
}

export const DailyStockCountView: React.FC<DailyStockCountViewProps> = ({
  products,
  currentUser,
  coreSpreadsheetId,
  canEdit = true,
  activeWarehouseScope,
  writeWarehouseId,
  onRefreshProducts,
  onShowToast,
}) => {
  const [activeSubTab, setActiveSubTab] = useState<'count' | 'history'>('count');
  const [selectedDate, setSelectedDate] = useState<string>(() => getTodayLocalIso());
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'uncounted' | 'counted'>('all');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');

  // Persisted history (Google Sheets + localStorage cache)
  const [historyRecords, setHistoryRecords] = useState<DailyStockCountRecord[]>(() =>
    loadLocalDailyStockCounts()
  );
  const [isLoadingHistory, setIsLoadingHistory] = useState<boolean>(false);
  const [isFullHistoryLoaded, setIsFullHistoryLoaded] = useState<boolean>(false);
  const isFullHistoryLoadedRef = useRef<boolean>(false);
  const [isRefreshingProducts, setIsRefreshingProducts] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);

  // Per-date draft values (auto-saved in localStorage)
  const [draftMap, setDraftMap] = useState<DraftMapByProductKey>({});
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState<boolean>(false);

  // Custom user-overridden per-pallet size per grouped product name
  const [perPalletByKey, setPerPalletByKey] = useState<Record<string, number>>(() =>
    loadPerPalletMemory()
  );

  // Pallet & Multi-Stack Calculator Bottom Sheet state
  const [calcProductKey, setCalcProductKey] = useState<string | null>(null);
  const [calcPallets, setCalcPallets] = useState<number>(0);
  const [calcPerPallet, setCalcPerPallet] = useState<number>(150);
  const [calcLoose, setCalcLoose] = useState<number>(0);
  const [calcStacks, setCalcStacks] = useState<StackEntry[]>([]);
  const [calcNote, setCalcNote] = useState<string>('');

  // Partial count save confirmation modal
  const [isConfirmSaveModalOpen, setIsConfirmSaveModalOpen] = useState<boolean>(false);

  // Expanded history dates
  const [expandedHistoryDates, setExpandedHistoryDates] = useState<Record<string, boolean>>({});

  const draftInitDateRef = useRef<string>('');

  // Group products strictly by product name (do not split by SKU / product code)
  const groupedProducts = useMemo<GroupedStockProduct[]>(() => {
    const map = new Map<string, GroupedStockProduct>();
    for (const p of products) {
      const displayName = String(p.name || '').replace(/\s+/g, ' ').trim();
      if (!displayName) continue;
      const normalizedName = normalizeProductNameGroupKey(displayName);
      const groupKey = `NAME::${normalizedName}`;
      const existing = map.get(groupKey);
      const cleanId = String(p.id || '').trim();
      const cleanSku = String(p.sku || '').trim();
      const stockNum = Number(p.stock) || 0;

      if (!existing) {
        map.set(groupKey, {
          groupKey,
          normalizedName,
          name: displayName,
          category: String(p.category || '').trim(),
          unit: resolveDefaultUnit(displayName, p.unit),
          imageUrl: String(p.imageUrl || '').trim(),
          systemStock: stockNum,
          defaultPerPallet: getDefaultPerPalletForProduct(displayName, cleanSku ? [cleanSku] : []),
          productIds: cleanId ? [cleanId] : [],
          skus: cleanSku ? [cleanSku] : [],
        });
      } else {
        existing.systemStock += stockNum;
        if (!existing.category && p.category) existing.category = String(p.category).trim();
        if (!existing.imageUrl && p.imageUrl) existing.imageUrl = String(p.imageUrl).trim();
        if (cleanId && !existing.productIds.includes(cleanId)) {
          existing.productIds.push(cleanId);
        }
        if (cleanSku && !existing.skus.includes(cleanSku)) {
          existing.skus.push(cleanSku);
        }
        existing.defaultPerPallet = getDefaultPerPalletForProduct(existing.name, existing.skus);
      }
    }
    return Array.from(map.values());
  }, [products]);

  // Fetch DailyStockCounts from Supabase / Google Sheets (defaults to 14 days for Free-Tier egress efficiency)
  const loadHistoryFromSheets = useCallback(
    async (silent = false, includeAllHistory = false) => {
      if (!coreSpreadsheetId) return;
      const shouldLoadAll = includeAllHistory || isFullHistoryLoadedRef.current;
      if (!silent) setIsLoadingHistory(true);
      try {
        const remote = await fetchDailyStockCountsFromSheet(coreSpreadsheetId, {
          includeAllHistory: shouldLoadAll,
        });
        const merged = mergeDailyStockCountRecords(loadLocalDailyStockCounts(), remote);
        setHistoryRecords(merged);
        saveLocalDailyStockCounts(merged);
        if (includeAllHistory) {
          isFullHistoryLoadedRef.current = true;
          setIsFullHistoryLoaded(true);
          onShowToast?.(
            'success',
            'โหลดประวัติทั้งหมดสำเร็จ',
            `โหลดประวัตินับสต๊อคครบ ${merged.length.toLocaleString('th-TH')} รายการแล้ว`
          );
        }
      } catch (err: any) {
        if (!silent) {
          onShowToast?.(
            'warning',
            'โหลดประวัติการนับไม่สำเร็จ',
            err?.message || 'แสดงข้อมูลที่บันทึกไว้ในเครื่องชั่วคราว'
          );
        }
      } finally {
        if (!silent) setIsLoadingHistory(false);
      }
    },
    [coreSpreadsheetId, onShowToast]
  );

  useEffect(() => {
    void loadHistoryFromSheets(false);
  }, [loadHistoryFromSheets]);

  // Saved records for the currently selected date (indexed by normalized productName + productId + sku)
  const scopedHistoryRecords = useMemo(
    () =>
      historyRecords.filter((rec) =>
        matchesWarehouseScope(rec.warehouseId, activeWarehouseScope || ALL_WAREHOUSES_SCOPE)
      ),
    [historyRecords, activeWarehouseScope]
  );

  const savedRecordsForSelectedDate = useMemo(() => {
    const byName = new Map<string, DailyStockCountRecord>();
    const byId = new Map<string, DailyStockCountRecord>();
    const bySku = new Map<string, DailyStockCountRecord>();

    for (const rec of scopedHistoryRecords) {
      if (rec.countDate !== selectedDate) continue;
      const nName = normalizeProductNameGroupKey(rec.productName);
      if (nName && !byName.has(nName)) byName.set(nName, rec);
      if (rec.productId && !byId.has(rec.productId.trim())) byId.set(rec.productId.trim(), rec);
      if (rec.sku) {
        const skuUpper = rec.sku.trim().toUpperCase();
        if (!bySku.has(skuUpper)) bySku.set(skuUpper, rec);
      }
    }
    return { byName, byId, bySku };
  }, [scopedHistoryRecords, selectedDate]);

  // Latest prior count before selectedDate (per grouped product name) for quick reference
  const latestPriorRecordByProduct = useMemo(() => {
    const byName = new Map<string, DailyStockCountRecord>();
    const byId = new Map<string, DailyStockCountRecord>();

    for (const rec of scopedHistoryRecords) {
      if (!rec.countDate || rec.countDate >= selectedDate) continue;
      const nName = normalizeProductNameGroupKey(rec.productName);
      if (nName && !byName.has(nName)) byName.set(nName, rec);
      const idKey = rec.productId?.trim();
      if (idKey && !byId.has(idKey)) byId.set(idKey, rec);
    }
    return { byName, byId };
  }, [scopedHistoryRecords, selectedDate]);

  const getSavedRecordForGroup = useCallback(
    (g: GroupedStockProduct): DailyStockCountRecord | undefined => {
      const byGroupId = savedRecordsForSelectedDate.byId.get(g.groupKey);
      if (byGroupId) return byGroupId;
      const byName = savedRecordsForSelectedDate.byName.get(g.normalizedName);
      if (byName) return byName;
      for (const pid of g.productIds) {
        const found = savedRecordsForSelectedDate.byId.get(pid);
        if (found) return found;
      }
      for (const sku of g.skus) {
        const found = savedRecordsForSelectedDate.bySku.get(sku.toUpperCase());
        if (found) return found;
      }
      return undefined;
    },
    [savedRecordsForSelectedDate]
  );

  const getPriorRecordForGroup = useCallback(
    (g: GroupedStockProduct): DailyStockCountRecord | undefined => {
      const byGroupId = latestPriorRecordByProduct.byId.get(g.groupKey);
      if (byGroupId) return byGroupId;
      const byName = latestPriorRecordByProduct.byName.get(g.normalizedName);
      if (byName) return byName;
      for (const pid of g.productIds) {
        const found = latestPriorRecordByProduct.byId.get(pid);
        if (found) return found;
      }
      return undefined;
    },
    [latestPriorRecordByProduct]
  );

  // Hydrate draftMap when selectedDate or savedRecords change
  useEffect(() => {
    const storedDraft = loadDateDraft(selectedDate);
    const hydrated: DraftMapByProductKey = {};

    for (const g of groupedProducts) {
      const saved = getSavedRecordForGroup(g);
      if (saved) {
        hydrated[g.groupKey] = {
          countedQty: saved.countedQty,
          breakdownText: saved.breakdownText || '',
          note: saved.note || '',
        };
      }
    }

    if (storedDraft) {
      for (const [k, v] of Object.entries(storedDraft)) {
        if (v && (v.countedQty !== null || v.note || v.breakdownText)) {
          hydrated[k] = v;
        }
      }
      setHasUnsavedChanges(Object.keys(storedDraft).length > 0);
    } else {
      setHasUnsavedChanges(false);
    }

    setDraftMap(hydrated);
    draftInitDateRef.current = selectedDate;
  }, [selectedDate, groupedProducts, getSavedRecordForGroup]);

  // Helper to update a single grouped product's draft and persist to localStorage
  const updateProductDraft = useCallback(
    (productKey: string, updater: (prev: DraftItemState | undefined) => DraftItemState | null) => {
      setDraftMap((prev) => {
        const next = { ...prev };
        const updated = updater(prev[productKey]);
        if (!updated || (updated.countedQty === null && !updated.note && !updated.breakdownText)) {
          delete next[productKey];
        } else {
          next[productKey] = updated;
        }
        saveDateDraft(selectedDate, next);
        return next;
      });
      setHasUnsavedChanges(true);
    },
    [selectedDate]
  );

  // Distinct categories from grouped products
  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const g of groupedProducts) {
      if (g.category) set.add(g.category);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'th'));
  }, [groupedProducts]);

  // Filtered grouped product list
  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return groupedProducts.filter((g) => {
      const item = draftMap[g.groupKey];
      const isCounted = item !== undefined && item.countedQty !== null;

      if (statusFilter === 'counted' && !isCounted) return false;
      if (statusFilter === 'uncounted' && isCounted) return false;
      if (selectedCategory !== 'ALL' && g.category !== selectedCategory) {
        return false;
      }
      if (q) {
        const matchName = g.name.toLowerCase().includes(q);
        const matchCat = g.category.toLowerCase().includes(q);
        const matchSku = g.skus.some((s) => s.toLowerCase().includes(q));
        if (!matchName && !matchCat && !matchSku) return false;
      }
      return true;
    });
  }, [groupedProducts, draftMap, statusFilter, selectedCategory, searchQuery]);

  // Summary metrics for selectedDate
  const summaryStats = useMemo(() => {
    let countedCount = 0;
    let totalCountedQty = 0;
    for (const g of groupedProducts) {
      const item = draftMap[g.groupKey];
      if (item && item.countedQty !== null) {
        countedCount++;
        totalCountedQty += item.countedQty;
      }
    }
    const totalProducts = groupedProducts.length;
    const uncountedCount = Math.max(0, totalProducts - countedCount);
    const progressPct = totalProducts > 0 ? Math.round((countedCount / totalProducts) * 100) : 0;

    // Distinct saved product names for selectedDate (scoped by active warehouse)
    const dateRecords = historyRecords.filter(
      (r) =>
        r.countDate === selectedDate &&
        matchesWarehouseScope(r.warehouseId, activeWarehouseScope || ALL_WAREHOUSES_SCOPE)
    );
    const savedNameSet = new Set<string>();
    let latestSavedAt = '';
    let latestCountedBy = '';
    for (const rec of dateRecords) {
      const nName = normalizeProductNameGroupKey(rec.productName);
      if (nName) savedNameSet.add(nName);
      if (rec.countedAt && rec.countedAt > latestSavedAt) {
        latestSavedAt = rec.countedAt;
        latestCountedBy = rec.countedBy;
      }
    }

    return {
      totalProducts,
      countedCount,
      uncountedCount,
      totalCountedQty,
      progressPct,
      savedCountForDate: savedNameSet.size || dateRecords.length,
      latestSavedAt,
      latestCountedBy,
    };
  }, [groupedProducts, draftMap, historyRecords, selectedDate]);

  // Quick inline +/- and numeric input handlers
  const handleStepQty = (g: GroupedStockProduct, delta: number) => {
    if (!canEdit) return;
    updateProductDraft(g.groupKey, (prev) => {
      const current = prev?.countedQty ?? 0;
      const nextVal = Math.max(0, current + delta);
      return {
        countedQty: nextVal,
        breakdownText: '',
        note: prev?.note || '',
      };
    });
  };

  const handleDirectInputChange = (g: GroupedStockProduct, rawValue: string) => {
    if (!canEdit) return;
    const digitsOnly = rawValue.replace(/[^\d]/g, '');
    if (digitsOnly === '') {
      updateProductDraft(g.groupKey, (prev) => ({
        countedQty: null,
        breakdownText: '',
        note: prev?.note || '',
      }));
      return;
    }
    const num = parseInt(digitsOnly, 10);
    if (!Number.isFinite(num)) return;
    updateProductDraft(g.groupKey, (prev) => ({
      countedQty: Math.max(0, num),
      breakdownText: '',
      note: prev?.note || '',
    }));
  };

  // Effective per-pallet value for a grouped product (user override if changed, else configured default)
  const getEffectivePerPallet = useCallback(
    (g: GroupedStockProduct): number => {
      return perPalletByKey[g.groupKey] || g.defaultPerPallet;
    },
    [perPalletByKey]
  );

  // Open Pallet & Multi-Stack Calculator Bottom Sheet
  const openCalculatorForProduct = (g: GroupedStockProduct) => {
    if (!canEdit) return;
    const existing = draftMap[g.groupKey];
    const effectivePerPallet = getEffectivePerPallet(g);

    setCalcProductKey(g.groupKey);
    setCalcPerPallet(effectivePerPallet);
    setCalcNote(existing?.note || '');

    if (existing?.stacks && existing.stacks.length > 0) {
      setCalcStacks(existing.stacks);
      setCalcPallets(0);
      setCalcLoose(0);
    } else if (existing && existing.countedQty !== null && existing.countedQty > 0) {
      setCalcStacks([]);
      setCalcPallets(0);
      setCalcLoose(existing.countedQty);
    } else {
      setCalcStacks([]);
      setCalcPallets(0);
      setCalcLoose(0);
    }
  };

  const calcProduct = useMemo(
    () => groupedProducts.find((g) => g.groupKey === calcProductKey) || null,
    [groupedProducts, calcProductKey]
  );

  const calcCurrentActiveTotal = calcPallets * calcPerPallet + calcLoose;
  const calcStacksTotal = useMemo(
    () => calcStacks.reduce((sum, s) => sum + s.total, 0),
    [calcStacks]
  );
  const calcGrandTotal = calcStacksTotal + calcCurrentActiveTotal;

  const handleRememberPerPallet = (productKey: string, val: number) => {
    const clean = Math.max(1, val);
    setCalcPerPallet(clean);
    setPerPalletByKey((prev) => {
      const next = { ...prev, [productKey]: clean };
      savePerPalletMemory(next);
      return next;
    });
  };

  const handleAddCurrentToStacks = () => {
    if (calcCurrentActiveTotal <= 0) return;
    const entry: StackEntry = {
      id: `stk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      pallets: calcPallets,
      perPallet: calcPerPallet,
      loose: calcLoose,
      total: calcCurrentActiveTotal,
      label: formatSingleStackLabel(calcPallets, calcPerPallet, calcLoose),
    };
    setCalcStacks((prev) => [...prev, entry]);
    setCalcPallets(0);
    setCalcLoose(0);
  };

  const commitCalculatorValue = (goToNext: boolean) => {
    if (!calcProduct || !calcProductKey) return;

    const finalTotal = Math.max(0, calcGrandTotal);
    const finalStacks: StackEntry[] = [...calcStacks];
    if (calcCurrentActiveTotal > 0) {
      finalStacks.push({
        id: `stk-${Date.now()}`,
        pallets: calcPallets,
        perPallet: calcPerPallet,
        loose: calcLoose,
        total: calcCurrentActiveTotal,
        label: formatSingleStackLabel(calcPallets, calcPerPallet, calcLoose),
      });
    }

    const breakdownText = buildBreakdownSummary(
      calcStacks,
      calcPallets,
      calcPerPallet,
      calcLoose
    );

    if (calcPerPallet > 0 && calcPerPallet !== calcProduct.defaultPerPallet) {
      setPerPalletByKey((prev) => {
        if (prev[calcProductKey] === calcPerPallet) return prev;
        const next = { ...prev, [calcProductKey]: calcPerPallet };
        savePerPalletMemory(next);
        return next;
      });
    }

    updateProductDraft(calcProductKey, () => ({
      countedQty: finalTotal,
      breakdownText,
      note: calcNote.trim(),
      stacks: finalStacks.length > 0 ? finalStacks : undefined,
    }));

    if (goToNext) {
      const curIdx = filteredProducts.findIndex((g) => g.groupKey === calcProductKey);
      const nextProduct =
        curIdx >= 0 && curIdx + 1 < filteredProducts.length
          ? filteredProducts[curIdx + 1]
          : null;
      if (nextProduct) {
        openCalculatorForProduct(nextProduct);
        return;
      }
    }

    setCalcProductKey(null);
  };

  // Save today's stock count to separate history sheet (DailyStockCounts), 1 row per grouped product name
  const executeSaveStockCount = async () => {
    const nowIso = new Date().toISOString();
    const countedBy = currentUser?.name?.trim() || currentUser?.username || 'พนักงานสโตร์';

    const recordsToSave: DailyStockCountRecord[] = [];
    for (const g of groupedProducts) {
      const item = draftMap[g.groupKey];
      if (!item || item.countedQty === null) continue;

      const systemStock = Number(g.systemStock) || 0;
      const countedQty = Math.max(0, Number(item.countedQty) || 0);
      recordsToSave.push({
        id: buildDailyStockRecordKey(selectedDate, g.groupKey, ''),
        countDate: selectedDate,
        productId: g.groupKey,
        sku: '',
        productName: g.name,
        category: g.category,
        unit: g.unit,
        systemStock,
        countedQty,
        diffQty: countedQty - systemStock,
        breakdownText: item.breakdownText || '',
        note: item.note || '',
        countedBy,
        countedAt: nowIso,
        warehouseId: normalizeWarehouseId(writeWarehouseId || currentUser?.warehouseId || DEFAULT_WAREHOUSE_ID),
      });
    }

    if (recordsToSave.length === 0) {
      onShowToast?.('warning', 'ยังไม่มีรายการที่นับ', 'กรุณากรอกยอดอย่างน้อย 1 รายการก่อนบันทึก');
      return;
    }

    setIsSaving(true);
    setIsConfirmSaveModalOpen(false);

    const nextMergedLocal = mergeDailyStockCountRecords(historyRecords, recordsToSave);
    setHistoryRecords(nextMergedLocal);
    saveLocalDailyStockCounts(nextMergedLocal);

    if (!coreSpreadsheetId) {
      clearDateDraft(selectedDate);
      setHasUnsavedChanges(false);
      setIsSaving(false);
      onShowToast?.(
        'info',
        'บันทึกประวัติไว้ในเครื่องแล้ว',
        `วันที่ ${formatThaiDateShort(selectedDate)} · ${recordsToSave.length} รายการ (ยังไม่ได้เชื่อมต่อ Google Sheets)`
      );
      return;
    }

    try {
      await saveDailyStockCountsBatchToSheet(coreSpreadsheetId, recordsToSave);
      clearDateDraft(selectedDate);
      setHasUnsavedChanges(false);
      void loadHistoryFromSheets(true);
      onShowToast?.(
        'success',
        'บันทึกสต๊อครายวันเรียบร้อย',
        `วันที่ ${formatThaiDateShort(selectedDate)} · บันทึก ${recordsToSave.length} รายการลงประวัติเรียบร้อยแล้ว`
      );
      logAuditEvent({
        module: 'store',
        action: 'CREATE',
        entityType: 'daily_stock_count',
        entityId: selectedDate,
        entityLabel: `นับสต๊อควันที่ ${selectedDate}`,
        summary: `บันทึกการนับสต๊อครายวัน วันที่ ${selectedDate} จำนวน ${recordsToSave.length} รายการสินค้า`,
        source: 'DailyStockCountView',
      });
    } catch (err: any) {
      onShowToast?.(
        'error',
        'ซิงค์ลง Google Sheets ไม่สำเร็จ',
        `${err?.message || 'กรุณาลองกดบันทึกอีกครั้ง'} (ข้อมูลยังถูกเก็บไว้ในเครื่องแล้ว)`
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveButtonClick = () => {
    if (!canEdit) {
      onShowToast?.('warning', 'ไม่มีสิทธิ์บันทึก', 'บัญชีนี้มีสิทธิ์ดูรายการและประวัติการนับสต๊อคเท่านั้น');
      return;
    }
    if (summaryStats.countedCount === 0) {
      onShowToast?.('warning', 'ยังไม่มีรายการที่นับ', 'กรุณากรอกยอดอย่างน้อย 1 รายการก่อนบันทึก');
      return;
    }
    if (summaryStats.uncountedCount > 0) {
      setIsConfirmSaveModalOpen(true);
      return;
    }
    void executeSaveStockCount();
  };

  const handleRefreshAll = async () => {
    setIsRefreshingProducts(true);
    try {
      await Promise.all([
        Promise.resolve(onRefreshProducts?.()),
        loadHistoryFromSheets(false),
      ]);
      onShowToast?.(
        'success',
        'อัปเดตข้อมูลล่าสุดแล้ว',
        `พบสินค้า ${groupedProducts.length} รายการ (จัดกลุ่มตามชื่อสินค้า)`
      );
    } catch {
      // handled internally
    } finally {
      setIsRefreshingProducts(false);
    }
  };

  // Group history records by date (and deduplicate by productName per date)
  const historyGroups = useMemo(() => {
    const byDate = new Map<string, Map<string, DailyStockCountRecord>>();
    for (const rec of scopedHistoryRecords) {
      if (!rec.countDate) continue;
      const dateMap = byDate.get(rec.countDate) || new Map<string, DailyStockCountRecord>();
      const nameKey = normalizeProductNameGroupKey(rec.productName) || rec.id;
      const existing = dateMap.get(nameKey);
      if (!existing || (rec.countedAt || '') >= (existing.countedAt || '')) {
        dateMap.set(nameKey, rec);
      }
      byDate.set(rec.countDate, dateMap);
    }

    const sortedDates = Array.from(byDate.keys()).sort((a, b) => b.localeCompare(a));

    return sortedDates.map((dateIso, idx) => {
      const items = Array.from(byDate.get(dateIso)?.values() || []).sort((a, b) =>
        (a.productName || '').localeCompare(b.productName || '', 'th')
      );
      const prevDateIso = sortedDates[idx + 1];
      const prevMap = prevDateIso ? byDate.get(prevDateIso) : undefined;
      const prevByName = new Map<string, number>();
      if (prevMap) {
        for (const [nKey, prevRec] of prevMap.entries()) {
          prevByName.set(nKey, prevRec.countedQty);
        }
      }

      let totalQty = 0;
      let latestAt = '';
      let countedBy = '';
      for (const it of items) {
        totalQty += it.countedQty;
        if (it.countedAt && it.countedAt > latestAt) {
          latestAt = it.countedAt;
          countedBy = it.countedBy;
        }
      }

      return {
        dateIso,
        items,
        totalQty,
        latestAt,
        countedBy,
        prevDateIso,
        prevByName,
      };
    });
  }, [scopedHistoryRecords]);

  // Export single date's stock count to CSV (Excel-friendly UTF-8 BOM)
  const handleExportDateCsv = (dateIso: string, items: DailyStockCountRecord[]) => {
    const headers = [
      'วันที่ตรวจนับ',
      'ชื่อสินค้า',
      'หมวดหมู่',
      'หน่วย',
      'ยอดนับจริง',
      'รายละเอียดพาเลท/กอง',
      'หมายเหตุ',
      'ผู้ตรวจนับ',
      'เวลาบันทึก',
    ];
    const escapeCsv = (val: unknown) => {
      const str = String(val ?? '');
      if (/[",\n\r]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
      return str;
    };
    const rows = items.map((it) => [
      it.countDate,
      it.productName,
      it.category,
      it.unit,
      it.countedQty,
      it.breakdownText,
      it.note,
      it.countedBy,
      formatThaiTime(it.countedAt),
    ]);
    const csv = '\uFEFF' + [headers, ...rows].map((r) => r.map(escapeCsv).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `daily-stock-${dateIso}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const todayIso = getTodayLocalIso();
  const isToday = selectedDate === todayIso;

  return (
    <div className="space-y-3 sm:space-y-4 pb-44 lg:pb-24">
      {/* =====================================================================
          HEADER & SUB-TAB SWITCHER (Mobile-First Compact Bar)
         ===================================================================== */}
      <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs p-3.5 sm:p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-xl page-header-icon flex items-center justify-center shrink-0">
              <Warehouse className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-bold text-slate-900 leading-tight">
                นับสต๊อครายวัน
              </h2>
              <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5 truncate">
                วันละ 1 รอบ · รวมรายการตามชื่อสินค้า · บันทึกแยกประวัติ
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 self-stretch sm:self-auto">
            <div className="grid grid-cols-2 flex-1 sm:flex-initial bg-slate-100 p-1 rounded-xl border border-slate-200/70">
              <button
                type="button"
                onClick={() => setActiveSubTab('count')}
                className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                  activeSubTab === 'count'
                    ? 'bg-white text-[#1D4ED8] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Package className="w-3.5 h-3.5" />
                <span>ตรวจนับสต๊อค</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveSubTab('history')}
                className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                  activeSubTab === 'history'
                    ? 'bg-white text-[#1D4ED8] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <History className="w-3.5 h-3.5" />
                <span>ประวัติ ({historyGroups.length})</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => void handleRefreshAll()}
              disabled={isRefreshingProducts || isLoadingHistory}
              title="รีเฟรชรายการสินค้าและประวัติจาก Google Sheets"
              aria-label="รีเฟรชข้อมูล"
              className="h-9 w-9 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw
                className={`w-4 h-4 ${
                  isRefreshingProducts || isLoadingHistory ? 'animate-spin text-[#1D4ED8]' : ''
                }`}
              />
            </button>
          </div>
        </div>

        {!isFullHistoryLoaded && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/80 px-3 py-2 text-xs">
            <span className="text-slate-600">
              แสดงประวัตินับสต๊อค <span className="font-semibold text-slate-900">14 วันล่าสุด</span> (โหมดประหยัดโควต้า)
            </span>
            <button
              type="button"
              onClick={() => void loadHistoryFromSheets(false, true)}
              disabled={isLoadingHistory}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D5297] hover:bg-[#12376A] disabled:opacity-50 px-2.5 py-1 text-[11px] font-semibold text-white transition-colors cursor-pointer whitespace-nowrap"
            >
              <History className="w-3.5 h-3.5" />
              <span>{isLoadingHistory ? 'กำลังโหลด...' : 'โหลดประวัติทั้งหมด'}</span>
            </button>
          </div>
        )}

        {/* Date Selector & Progress Bar (Only on Count Tab) */}
        {activeSubTab === 'count' && (
          <div className="pt-2 border-t border-slate-100 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 flex-1 sm:flex-initial min-w-0 max-w-full">
                <button
                  type="button"
                  onClick={() => setSelectedDate((d) => shiftIsoDate(d, -1))}
                  className="h-10 w-10 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 flex items-center justify-center shrink-0 cursor-pointer active:scale-95 transition-transform"
                  aria-label="วันก่อนหน้า"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <label className="relative flex-1 min-w-0 sm:flex-initial sm:min-w-[165px]">
                  <span className="sr-only">เลือกวันที่ตรวจนับ</span>
                  <div className="h-10 px-2.5 sm:px-3 rounded-xl border border-slate-200 bg-slate-50/70 flex items-center justify-center gap-1.5 sm:gap-2 text-xs sm:text-sm font-bold text-slate-900 cursor-pointer">
                    <Calendar className="w-4 h-4 text-[#1D4ED8] shrink-0" />
                    <span className="tabular-nums truncate">{formatThaiDateShort(selectedDate)}</span>
                  </div>
                  <input
                    type="date"
                    value={selectedDate}
                    onChange={(e) => {
                      if (e.target.value) setSelectedDate(e.target.value);
                    }}
                    className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => setSelectedDate((d) => shiftIsoDate(d, 1))}
                  className="h-10 w-10 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 flex items-center justify-center shrink-0 cursor-pointer active:scale-95 transition-transform"
                  aria-label="วันถัดไป"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
                {!isToday && (
                  <button
                    type="button"
                    onClick={() => setSelectedDate(todayIso)}
                    className="h-10 px-3 rounded-xl bg-blue-50 hover:bg-blue-100 text-[#1D4ED8] text-xs font-bold cursor-pointer whitespace-nowrap"
                  >
                    วันนี้
                  </button>
                )}
              </div>

              {/* Save status meta */}
              <div className="text-[11px] font-medium text-slate-500 flex items-center gap-1.5">
                {summaryStats.savedCountForDate > 0 ? (
                  <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      บันทึกแล้ว {summaryStats.savedCountForDate} รายการ
                      {summaryStats.latestSavedAt
                        ? ` · ${formatThaiTime(summaryStats.latestSavedAt)} น.`
                        : ''}
                      {summaryStats.latestCountedBy ? ` (${summaryStats.latestCountedBy})` : ''}
                    </span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-slate-500">
                    <Clock className="w-3.5 h-3.5 shrink-0" />
                    <span>ยังไม่บันทึกของวันนี้</span>
                  </span>
                )}
                {hasUnsavedChanges && (
                  <span className="text-amber-700 font-bold">· มีการแก้ไขรอยืนยัน</span>
                )}
              </div>
            </div>

            {/* Progress Bar + Totals */}
            <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="font-bold text-slate-800 tabular-nums">
                  นับแล้ว{' '}
                  <span className="text-[#1D4ED8] text-sm font-extrabold">
                    {summaryStats.countedCount}
                  </span>
                  <span className="text-slate-400"> / {summaryStats.totalProducts} รายการ</span>
                </div>
                <div className="font-mono font-extrabold text-slate-900 tabular-nums">
                  รวม {summaryStats.totalCountedQty.toLocaleString()} หน่วย
                </div>
              </div>
              <div className="h-2 w-full rounded-full bg-slate-200 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    summaryStats.progressPct === 100 ? 'bg-emerald-600' : 'bg-[#1D4ED8]'
                  }`}
                  style={{ width: `${summaryStats.progressPct}%` }}
                />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* =====================================================================
          TAB 1: QUICK CARD LIST + PALLET CALCULATOR TRIGGER
         ===================================================================== */}
      {activeSubTab === 'count' && (
        <>
          {!canEdit && (
            <div className="px-3.5 py-2.5 rounded-xl bg-slate-100 border border-slate-200 text-xs text-slate-600 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-slate-500 shrink-0" />
              <span>โหมดดูข้อมูลอย่างเดียว — บัญชีนี้สามารถดูยอดนับและประวัติย้อนหลังได้เท่านั้น</span>
            </div>
          )}

          {/* Search & Filter Controls */}
          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs p-3 space-y-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ค้นหาชื่อสินค้า หรือหมวดหมู่..."
                className="w-full h-10 pl-9 pr-9 rounded-xl border border-slate-200 bg-slate-50/60 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-[#1D4ED8]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="p-1 rounded-lg text-slate-400 hover:text-slate-700 absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
                  aria-label="ล้างคำค้นหา"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
              {(
                [
                  { id: 'all', label: `ทั้งหมด (${summaryStats.totalProducts})` },
                  { id: 'uncounted', label: `ยังไม่นับ (${summaryStats.uncountedCount})` },
                  { id: 'counted', label: `นับแล้ว (${summaryStats.countedCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`h-8 px-3 rounded-lg text-xs font-bold whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
                    statusFilter === tab.id
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
                  }`}
                >
                  {tab.label}
                </button>
              ))}

              {categories.length > 1 && (
                <>
                  <span className="w-px h-5 bg-slate-200 mx-0.5 shrink-0" />
                  <button
                    type="button"
                    onClick={() => setSelectedCategory('ALL')}
                    className={`h-8 px-2.5 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer shrink-0 border ${
                      selectedCategory === 'ALL'
                        ? 'bg-blue-50 border-blue-200 text-[#1D4ED8]'
                        : 'bg-white border-slate-200 text-slate-600'
                    }`}
                  >
                    ทุกหมวดหมู่
                  </button>
                  {categories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setSelectedCategory(cat)}
                      className={`h-8 px-2.5 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer shrink-0 border ${
                        selectedCategory === cat
                          ? 'bg-blue-50 border-blue-200 text-[#1D4ED8]'
                          : 'bg-white border-slate-200 text-slate-600'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </>
              )}
            </div>
          </div>

          {/* Grouped Product Quick Cards */}
          {groupedProducts.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-2">
              <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
                <Package className="w-6 h-6" />
              </div>
              <div className="text-sm font-bold text-slate-800">
                ไม่พบรายการสินค้าในฐานข้อมูล Products
              </div>
              <p className="text-xs text-slate-500">
                กรุณาเพิ่มสินค้าในหน้าสินค้าหรือกดรีเฟรชเพื่อดึงข้อมูลจาก Google Sheets
              </p>
              <button
                type="button"
                onClick={() => void handleRefreshAll()}
                className="mt-2 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1D4ED8] text-white text-xs font-bold cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>ดึงรายการสินค้า</span>
              </button>
            </div>
          ) : filteredProducts.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-2">
              <div className="text-sm font-bold text-slate-800">ไม่พบสินค้าที่ตรงกับตัวกรอง</div>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setStatusFilter('all');
                  setSelectedCategory('ALL');
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>แสดงทุกรายการ</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 sm:gap-3">
              {filteredProducts.map((group) => {
                const item = draftMap[group.groupKey];
                const isCounted = item !== undefined && item.countedQty !== null;
                const countedVal = item?.countedQty ?? null;
                const priorRec = getPriorRecordForGroup(group);
                const diffFromPrior =
                  isCounted && priorRec !== undefined ? countedVal! - priorRec.countedQty : null;
                const effectivePerPallet = getEffectivePerPallet(group);
                const brandTheme = getProductBrandTheme(group.name, group.category, group.skus);
                const cardSurfaceClass =
                  brandTheme === 'iora'
                    ? isCounted
                      ? 'bg-sky-50 border-emerald-400 ring-1 ring-emerald-200/70 shadow-xs'
                      : 'bg-sky-50 border-sky-200 shadow-xs'
                    : brandTheme === 'hawaii'
                    ? isCounted
                      ? 'bg-emerald-50 border-emerald-500 ring-1 ring-emerald-300/70 shadow-xs'
                      : 'bg-emerald-50 border-emerald-200 shadow-xs'
                    : isCounted
                    ? 'bg-white border-emerald-400 ring-1 ring-emerald-200/70 shadow-xs'
                    : 'bg-white border-slate-200/90 shadow-xs';

                return (
                  <div
                    key={group.groupKey}
                    className={`rounded-2xl border p-3.5 transition-colors ${cardSurfaceClass}`}
                  >
                    {/* Top Row: Thumbnail + Name + Pallet Spec + Status */}
                    <div className="flex items-start gap-3">
                      {group.imageUrl ? (
                        <img
                          src={group.imageUrl}
                          alt={group.name}
                          className="w-12 h-12 rounded-xl object-cover border border-slate-200 bg-slate-50 shrink-0"
                          loading="lazy"
                        />
                      ) : (
                        <div className="w-12 h-12 rounded-xl bg-slate-100 border border-slate-200/70 text-slate-400 flex items-center justify-center shrink-0">
                          <Package className="w-5 h-5" />
                        </div>
                      )}

                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="text-sm font-bold text-slate-900 leading-snug line-clamp-2">
                            {group.name}
                          </h3>
                          {isCounted ? (
                            <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 text-[10.5px] font-bold shrink-0">
                              <Check className="w-3 h-3 stroke-[2.5]" />
                              <span>นับแล้ว</span>
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-500 text-[10.5px] font-semibold shrink-0">
                              ยังไม่นับ
                            </span>
                          )}
                        </div>

                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 tabular-nums">
                          <span className="font-semibold text-[#1D4ED8] bg-blue-50/80 px-1.5 py-0.2 rounded">
                            {effectivePerPallet} {group.unit}/พาเลท
                          </span>
                          {group.category && (
                            <span className="text-slate-400">· {group.category}</span>
                          )}
                        </div>

                        {/* Prior count / Reference line */}
                        <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] tabular-nums">
                          {priorRec ? (
                            <span className="text-slate-500">
                              วันก่อน ({formatThaiDateShort(priorRec.countDate)}):{' '}
                              <strong className="font-mono text-slate-700">
                                {priorRec.countedQty.toLocaleString()} {group.unit}
                              </strong>
                            </span>
                          ) : group.systemStock > 0 ? (
                            <span className="text-slate-500">
                              ยอดฐานข้อมูล:{' '}
                              <strong className="font-mono text-slate-700">
                                {group.systemStock.toLocaleString()} {group.unit}
                              </strong>
                            </span>
                          ) : null}

                          {diffFromPrior !== null && (
                            <span
                              className={`font-mono font-bold ${
                                diffFromPrior > 0
                                  ? 'text-emerald-700'
                                  : diffFromPrior < 0
                                  ? 'text-rose-600'
                                  : 'text-slate-500'
                              }`}
                            >
                              {diffFromPrior > 0
                                ? `+${diffFromPrior.toLocaleString()}`
                                : diffFromPrior < 0
                                ? diffFromPrior.toLocaleString()
                                : 'เท่าเดิม'}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Thumb-Friendly Controls Row (Quick - / Input / + & Pallet Calculator) */}
                    <div className="mt-3 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleStepQty(group, -1)}
                        disabled={!canEdit || !isCounted || (countedVal ?? 0) <= 0}
                        aria-label={`ลดจำนวน ${group.name}`}
                        className="h-11 w-11 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 active:bg-slate-100 text-slate-700 flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        <Minus className="w-4 h-4" />
                      </button>

                      <input
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        disabled={!canEdit}
                        value={countedVal === null ? '' : String(countedVal)}
                        onChange={(e) => handleDirectInputChange(group, e.target.value)}
                        placeholder={canEdit ? `กรอกยอด (${group.unit})` : 'ยังไม่นับ'}
                        aria-label={`ยอดนับจริง ${group.name}`}
                        className={`h-11 flex-1 min-w-0 px-2 text-center font-mono text-lg font-extrabold rounded-xl border focus:outline-none focus:ring-2 tabular-nums disabled:opacity-75 disabled:cursor-not-allowed ${
                          isCounted
                            ? 'bg-white border-emerald-400 text-slate-900 focus:border-emerald-600 focus:ring-emerald-100'
                            : brandTheme !== 'other'
                            ? 'bg-white/95 border-slate-200/90 text-slate-900 placeholder:text-slate-400 placeholder:text-xs placeholder:font-sans placeholder:font-medium focus:bg-white focus:border-[#1D4ED8] focus:ring-blue-100'
                            : 'bg-slate-50 border-slate-200 text-slate-900 placeholder:text-slate-400 placeholder:text-xs placeholder:font-sans placeholder:font-medium focus:bg-white focus:border-[#1D4ED8] focus:ring-blue-100'
                        }`}
                      />

                      <button
                        type="button"
                        onClick={() => handleStepQty(group, 1)}
                        disabled={!canEdit}
                        aria-label={`เพิ่มจำนวน ${group.name}`}
                        className="h-11 w-11 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 active:bg-slate-100 text-slate-700 flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        <Plus className="w-4 h-4" />
                      </button>

                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => openCalculatorForProduct(group)}
                          className="h-11 px-3 rounded-xl bg-blue-50 hover:bg-blue-100 active:bg-blue-200/70 border border-blue-200 text-[#1D4ED8] text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                          title={`เปิดเครื่องคิดเลขพาเลท (${effectivePerPallet} ${group.unit}/พาเลท)`}
                        >
                          <Calculator className="w-4 h-4 shrink-0" />
                          <span>พาเลท</span>
                        </button>
                      )}
                    </div>

                    {/* Formula Breakdown & Note Preview (when entered via calculator) */}
                    {(item?.breakdownText || item?.note) && (
                      <div className="mt-2 pt-2 border-t border-slate-200/70 flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                          {item.breakdownText && (
                            <span className="font-mono font-semibold text-blue-700 bg-blue-50/80 px-1.5 py-0.5 rounded">
                              {item.breakdownText}
                            </span>
                          )}
                          {item.note && (
                            <span className="text-amber-800 font-medium truncate">
                              หมายเหตุ: {item.note}
                            </span>
                          )}
                        </div>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => openCalculatorForProduct(group)}
                            className="text-[11px] font-bold text-[#1D4ED8] hover:underline cursor-pointer shrink-0"
                          >
                            แก้ไข
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Sticky Bottom Save Bar (elevated cleanly above mobile bottom navbar on <lg) */}
          {canEdit && groupedProducts.length > 0 && (
            <div className="fixed bottom-[76px] left-3 right-3 lg:bottom-0 lg:left-[var(--app-sidebar-width)] lg:right-0 z-30 bg-white/95 backdrop-blur-md border border-slate-200 lg:border-0 lg:border-t rounded-2xl lg:rounded-none shadow-[0_8px_28px_rgba(15,23,42,0.14)] lg:shadow-[0_-4px_20px_rgba(15,23,42,0.08)] px-3.5 py-2.5 sm:px-5 lg:px-6 sm:py-3 transition-[left] duration-200 ease-in-out">
              <div className="w-full flex items-center justify-between gap-2.5 sm:gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900 tabular-nums">
                    นับแล้ว {summaryStats.countedCount}/{summaryStats.totalProducts} รายการ
                  </div>
                  <div className="text-[11px] text-slate-500 font-mono tabular-nums truncate">
                    รวม {summaryStats.totalCountedQty.toLocaleString()} หน่วย
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleSaveButtonClick}
                  disabled={isSaving || summaryStats.countedCount === 0}
                  className="h-10 sm:h-11 px-4 sm:px-5 rounded-xl bg-[#1D4ED8] hover:bg-blue-700 active:scale-[0.99] text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 sm:gap-2 shadow-sm cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {isSaving ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>กำลังบันทึก...</span>
                    </>
                  ) : (
                    <>
                      <Save className="w-4 h-4" />
                      <span>
                        {summaryStats.savedCountForDate > 0
                          ? 'อัปเดตบันทึกวันนี้'
                          : 'บันทึกสต๊อครายวัน'}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* =====================================================================
          TAB 2: DAILY COUNT HISTORY (แยกตามวันที่ + เทียบวันก่อนหน้า + CSV)
         ===================================================================== */}
      {activeSubTab === 'history' && (
        <div className="space-y-3">
          {isLoadingHistory && historyGroups.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-xs text-slate-500 flex flex-col items-center gap-2">
              <Loader2 className="w-5 h-5 animate-spin text-[#1D4ED8]" />
              <span>กำลังโหลดประวัติการนับสต๊อค...</span>
            </div>
          ) : historyGroups.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center space-y-2">
              <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
                <History className="w-6 h-6" />
              </div>
              <div className="text-sm font-bold text-slate-800">ยังไม่มีประวัติการนับสต๊อค</div>
              <p className="text-xs text-slate-500">
                เมื่อบันทึกการตรวจนับสต๊อครายวัน ประวัติย้อนหลังแต่ละวันจะแสดงที่นี่
              </p>
            </div>
          ) : (
            historyGroups.map((grp, grpIdx) => {
              const isExpanded = expandedHistoryDates[grp.dateIso] ?? grpIdx === 0;
              return (
                <div
                  key={grp.dateIso}
                  className="bg-white rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden"
                >
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() =>
                      setExpandedHistoryDates((prev) => ({
                        ...prev,
                        [grp.dateIso]: !isExpanded,
                      }))
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setExpandedHistoryDates((prev) => ({
                          ...prev,
                          [grp.dateIso]: !isExpanded,
                        }));
                      }
                    }}
                    className="p-3.5 sm:p-4 flex items-center justify-between gap-3 hover:bg-slate-50/70 cursor-pointer"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-bold text-slate-900">
                          {formatThaiDateShort(grp.dateIso)}
                        </span>
                        {grp.dateIso === todayIso && (
                          <span className="px-2 py-0.5 rounded-md bg-blue-50 text-[#1D4ED8] text-[10px] font-bold">
                            วันนี้
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums">
                        <span>{grp.items.length} รายการ</span>
                        <span>·</span>
                        <span className="font-mono font-bold text-slate-800">
                          รวม {grp.totalQty.toLocaleString()} หน่วย
                        </span>
                        {grp.countedBy && <span>· โดย {grp.countedBy}</span>}
                        {grp.latestAt && <span>· {formatThaiTime(grp.latestAt)} น.</span>}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedDate(grp.dateIso);
                          setActiveSubTab('count');
                        }}
                        className="h-8 px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold cursor-pointer"
                      >
                        แก้ไข
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleExportDateCsv(grp.dateIso, grp.items);
                        }}
                        className="h-8 w-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 flex items-center justify-center cursor-pointer"
                        title="ส่งออก CSV"
                        aria-label={`ส่งออก CSV วันที่ ${grp.dateIso}`}
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                      {isExpanded ? (
                        <ChevronUp className="w-4 h-4 text-slate-400" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-slate-400" />
                      )}
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="border-t border-slate-100 divide-y divide-slate-100">
                      {grp.items.map((it) => {
                        const nName = normalizeProductNameGroupKey(it.productName);
                        const prevQty = nName ? grp.prevByName.get(nName) : undefined;
                        const deltaPrev = prevQty !== undefined ? it.countedQty - prevQty : null;

                        return (
                          <div
                            key={it.id}
                            className="px-3.5 sm:px-4 py-2.5 flex items-start justify-between gap-3 text-xs"
                          >
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="font-bold text-slate-900 leading-snug">
                                {it.productName}
                              </div>
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
                                {it.breakdownText && (
                                  <span className="font-mono text-blue-700 bg-blue-50 px-1.5 py-0.2 rounded">
                                    {it.breakdownText}
                                  </span>
                                )}
                                {it.note && (
                                  <span className="text-amber-800">หมายเหตุ: {it.note}</span>
                                )}
                              </div>
                            </div>

                            <div className="text-right shrink-0 tabular-nums">
                              <div className="font-mono text-sm font-extrabold text-slate-900">
                                {it.countedQty.toLocaleString()}{' '}
                                <span className="text-[11px] font-sans font-medium text-slate-500">
                                  {it.unit || ''}
                                </span>
                              </div>
                              {deltaPrev !== null && (
                                <div
                                  className={`text-[10.5px] font-mono font-bold ${
                                    deltaPrev > 0
                                      ? 'text-emerald-700'
                                      : deltaPrev < 0
                                      ? 'text-rose-600'
                                      : 'text-slate-400'
                                  }`}
                                >
                                  เทียบวันก่อน:{' '}
                                  {deltaPrev > 0
                                    ? `+${deltaPrev.toLocaleString()}`
                                    : deltaPrev < 0
                                    ? deltaPrev.toLocaleString()
                                    : '0'}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* =====================================================================
          PALLET & MULTI-STACK CALCULATOR BOTTOM SHEET (แบบที่ 2)
         ===================================================================== */}
      {calcProduct && calcProductKey && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-[1px] flex items-end sm:items-center justify-center sm:p-4"
          onClick={() => setCalcProductKey(null)}
        >
          <div
            className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl shadow-2xl border border-slate-200 max-h-[92dvh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Drag handle on mobile */}
            <div className="flex justify-center pt-2.5 pb-1 sm:hidden">
              <div className="w-10 h-1 rounded-full bg-slate-300" />
            </div>

            {/* Header */}
            <div className="px-4 sm:px-5 pt-2 pb-3 border-b border-slate-200 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[11px] font-bold text-[#1D4ED8] flex items-center gap-1">
                  <Calculator className="w-3.5 h-3.5" />
                  <span>เครื่องคิดเลขพาเลท / บวกหลายกอง</span>
                </div>
                <h3 className="text-sm sm:text-base font-extrabold text-slate-900 mt-0.5 leading-snug">
                  {calcProduct.name}
                </h3>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  ค่ามาตรฐาน: {calcProduct.defaultPerPallet} {calcProduct.unit}/พาเลท
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCalcProductKey(null)}
                className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
                aria-label="ปิดเครื่องคิดเลข"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="p-4 sm:p-5 overflow-y-auto space-y-4">
              {/* Grand Total Display */}
              <div className="rounded-2xl bg-slate-900 text-white p-3.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[11px] text-slate-300 font-medium">ยอดนับรวมทั้งหมด</div>
                  <div className="text-[11px] font-mono text-blue-300 truncate mt-0.5">
                    {buildBreakdownSummary(calcStacks, calcPallets, calcPerPallet, calcLoose) ||
                      'กรอกจำนวนพาเลทหรือเศษด้านล่าง'}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="font-mono text-3xl font-extrabold tabular-nums leading-none">
                    {calcGrandTotal.toLocaleString()}
                  </div>
                  <div className="text-[11px] text-slate-300 mt-0.5">
                    {calcProduct.unit || 'หน่วย'}
                  </div>
                </div>
              </div>

              {/* Saved Stacks List (Multi-Zone Sum) */}
              {calcStacks.length > 0 && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-bold text-slate-700">
                    <span className="inline-flex items-center gap-1">
                      <Layers className="w-3.5 h-3.5 text-[#1D4ED8]" />
                      <span>กองที่บวกสะสมแล้ว ({calcStacks.length} กอง)</span>
                    </span>
                    <span className="font-mono text-[#1D4ED8] tabular-nums">
                      รวม {calcStacksTotal.toLocaleString()}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {calcStacks.map((stk, i) => (
                      <div
                        key={stk.id}
                        className="inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-lg bg-blue-50 border border-blue-200 text-xs"
                      >
                        <span className="text-slate-500 font-semibold">กอง {i + 1}:</span>
                        <span className="font-mono font-bold text-slate-900">{stk.label}</span>
                        <span className="font-mono font-extrabold text-[#1D4ED8]">
                          = {stk.total.toLocaleString()}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setCalcStacks((prev) => prev.filter((item) => item.id !== stk.id))
                          }
                          className="p-0.5 rounded text-slate-400 hover:text-rose-600 cursor-pointer"
                          aria-label={`ลบกองที่ ${i + 1}`}
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Pallet Count & Per-Pallet Size */}
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  {/* Number of Pallets */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-700 block">จำนวนพาเลท</label>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setCalcPallets((v) => Math.max(0, v - 1))}
                        className="h-11 w-10 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 flex items-center justify-center shrink-0 cursor-pointer"
                        aria-label="ลดจำนวนพาเลท"
                      >
                        <Minus className="w-4 h-4" />
                      </button>
                      <input
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        value={calcPallets === 0 ? '' : String(calcPallets)}
                        onChange={(e) => {
                          const d = e.target.value.replace(/[^\d]/g, '');
                          setCalcPallets(d ? parseInt(d, 10) : 0);
                        }}
                        placeholder="0"
                        className="h-11 w-full min-w-0 px-2 text-center font-mono text-lg font-extrabold rounded-xl border border-slate-300 bg-white text-slate-900 focus:outline-none focus:border-[#1D4ED8]"
                      />
                      <button
                        type="button"
                        onClick={() => setCalcPallets((v) => v + 1)}
                        className="h-11 w-10 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 flex items-center justify-center shrink-0 cursor-pointer"
                        aria-label="เพิ่มจำนวนพาเลท"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Per Pallet Size */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-700 block">
                      {calcProduct.unit || 'หน่วย'} / พาเลท
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      value={calcPerPallet === 0 ? '' : String(calcPerPallet)}
                      onChange={(e) => {
                        const d = e.target.value.replace(/[^\d]/g, '');
                        const num = d ? parseInt(d, 10) : 0;
                        setCalcPerPallet(num);
                        if (num > 0 && calcProductKey) {
                          setPerPalletByKey((prev) => {
                            const next = { ...prev, [calcProductKey]: num };
                            savePerPalletMemory(next);
                            return next;
                          });
                        }
                      }}
                      placeholder={String(calcProduct.defaultPerPallet)}
                      className="h-11 w-full px-3 text-center font-mono text-lg font-extrabold rounded-xl border border-slate-300 bg-white text-slate-900 focus:outline-none focus:border-[#1D4ED8]"
                    />
                  </div>
                </div>

                {/* Preset per-pallet sizes */}
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-[11px] font-semibold text-slate-500">ต่อพาเลท:</span>
                  {PALLET_SIZE_PRESETS.map((size) => (
                    <button
                      key={size}
                      type="button"
                      onClick={() => handleRememberPerPallet(calcProductKey, size)}
                      className={`h-7 px-2.5 rounded-lg font-mono text-xs font-bold border cursor-pointer ${
                        calcPerPallet === size
                          ? 'bg-[#1D4ED8] border-[#1D4ED8] text-white'
                          : 'bg-white border-slate-200 text-slate-700 hover:border-blue-300'
                      }`}
                    >
                      {size}
                    </button>
                  ))}
                </div>

                {/* Loose quantity */}
                <div className="pt-2 border-t border-slate-200/80 space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-slate-700">
                      เศษ / นับเพิ่ม ({calcProduct.unit || 'หน่วย'})
                    </label>
                    {calcCurrentActiveTotal > 0 && (
                      <span className="text-xs font-mono font-bold text-[#1D4ED8] tabular-nums">
                        กองนี้ = {calcCurrentActiveTotal.toLocaleString()}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setCalcLoose((v) => Math.max(0, v - 1))}
                      className="h-11 w-11 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 flex items-center justify-center shrink-0 cursor-pointer"
                      aria-label="ลดเศษ"
                    >
                      <Minus className="w-4 h-4" />
                    </button>
                    <input
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      value={calcLoose === 0 ? '' : String(calcLoose)}
                      onChange={(e) => {
                        const d = e.target.value.replace(/[^\d]/g, '');
                        setCalcLoose(d ? parseInt(d, 10) : 0);
                      }}
                      placeholder="0"
                      className="h-11 flex-1 min-w-0 px-3 text-center font-mono text-lg font-extrabold rounded-xl border border-slate-300 bg-white text-slate-900 focus:outline-none focus:border-[#1D4ED8]"
                    />
                    <button
                      type="button"
                      onClick={() => setCalcLoose((v) => v + 1)}
                      className="h-11 w-11 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 flex items-center justify-center shrink-0 cursor-pointer"
                      aria-label="เพิ่มเศษ"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Quick Add Buttons + Add Stack Button */}
                  <div className="flex items-center justify-between gap-1.5 flex-wrap pt-0.5">
                    <div className="flex items-center gap-1.5">
                      {[5, 10, 20, 50].map((inc) => (
                        <button
                          key={inc}
                          type="button"
                          onClick={() => setCalcLoose((v) => v + inc)}
                          className="h-8 px-2.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 font-mono text-xs font-bold text-slate-700 cursor-pointer"
                        >
                          +{inc}
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center gap-1.5">
                      {(calcPallets > 0 || calcLoose > 0 || calcStacks.length > 0) && (
                        <button
                          type="button"
                          onClick={() => {
                            setCalcPallets(0);
                            setCalcLoose(0);
                            setCalcStacks([]);
                          }}
                          className="h-8 px-2.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>ล้าง</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={handleAddCurrentToStacks}
                        disabled={calcCurrentActiveTotal <= 0}
                        className="h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>บวกเพิ่มอีกกอง</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Optional Note */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700 block">หมายเหตุ (ไม่บังคับ)</label>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_NOTE_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() =>
                        setCalcNote((prev) => {
                          const cur = prev.trim();
                          if (cur.includes(preset)) return prev;
                          return cur ? `${cur}, ${preset}` : preset;
                        })
                      }
                      className="h-7 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700 cursor-pointer"
                    >
                      + {preset}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  value={calcNote}
                  onChange={(e) => setCalcNote(e.target.value)}
                  placeholder="เช่น แพคชำรุด 2, รอจัดส่ง..."
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>
            </div>

            {/* Sticky Bottom Sheet Footer */}
            <div className="px-4 sm:px-5 py-3.5 bg-slate-50 border-t border-slate-200 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => commitCalculatorValue(false)}
                className="h-11 px-4 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-900 text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Check className="w-4 h-4 text-emerald-600" />
                <span>ยืนยัน ({calcGrandTotal.toLocaleString()})</span>
              </button>
              <button
                type="button"
                onClick={() => commitCalculatorValue(true)}
                className="h-11 px-4 rounded-xl bg-[#1D4ED8] hover:bg-blue-700 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <span>ยืนยัน &amp; ถัดไป</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          PARTIAL COUNT CONFIRMATION MODAL
         ===================================================================== */}
      {isConfirmSaveModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          onClick={() => setIsConfirmSaveModalOpen(false)}
        >
          <div
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-sm overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-5 space-y-3">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
                  <AlertCircle className="w-5 h-5" />
                </div>
                <div className="space-y-1">
                  <h3 className="text-sm font-bold text-slate-900">ยังนับไม่ครบทุกรายการ</h3>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    นับแล้ว{' '}
                    <strong className="text-slate-900">
                      {summaryStats.countedCount}/{summaryStats.totalProducts}
                    </strong>{' '}
                    รายการ (เหลืออีก{' '}
                    <strong className="text-amber-700">{summaryStats.uncountedCount}</strong>{' '}
                    รายการที่ยังไม่กรอกยอด) ต้องการบันทึกเฉพาะรายการที่นับแล้วเลยหรือไม่?
                  </p>
                </div>
              </div>
            </div>
            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row gap-2">
              <button
                type="button"
                onClick={() => {
                  setIsConfirmSaveModalOpen(false);
                  setStatusFilter('uncounted');
                }}
                className="h-10 flex-1 px-3 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
              >
                กลับไปดูที่ยังไม่นับ
              </button>
              <button
                type="button"
                onClick={() => void executeSaveStockCount()}
                className="h-10 flex-1 px-3 rounded-xl bg-[#1D4ED8] hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
              >
                บันทึก {summaryStats.countedCount} รายการ
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
