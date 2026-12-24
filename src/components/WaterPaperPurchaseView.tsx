import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FleetVehicle,
  StaffUser,
  WaterPaperPurchaseRecord,
} from '../types';
import {
  DEFAULT_WATER_PAPER_PRICE_PER_SHEET,
  deleteWaterPaperPurchaseFromSheet,
  fetchFleetVehiclesFromSheet,
  fetchWaterPaperPricePerSheetFromSheet,
  fetchWaterPaperPurchasesFromSheet,
  loadLocalWaterPaperPricePerSheet,
  loadLocalWaterPaperPurchases,
  saveLocalWaterPaperPricePerSheet,
  saveLocalWaterPaperPurchases,
  saveWaterPaperPricePerSheetToSheet,
  saveWaterPaperPurchaseToSheet,
} from '../services/googleSheets';
import {
  formatThaiFullDateBE,
  formatThaiShortDateBE,
  printWaterPaperPurchaseReport,
} from '../utils/waterPaperPurchasePrint';
import { computeAuditDiff, logAuditEvent } from '../services/auditLogger';
import { getTodayBangkokIso } from '../utils/commonHelpers';
import {
  AlertCircle,
  Check,
  Copy,
  Edit2,
  Layers,
  Loader2,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  Trash2,
  X,
} from 'lucide-react';

import {
  ALL_WAREHOUSES_SCOPE,
  DEFAULT_WAREHOUSE_ID,
  matchesWarehouseScope,
  normalizeWarehouseId,
} from '../services/warehouseService';

interface WaterPaperPurchaseViewProps {
  fleetVehicles: FleetVehicle[];
  currentUser?: StaffUser;
  coreSpreadsheetId?: string;
  logisticsSpreadsheetId?: string;
  canEdit?: boolean;
  activeWarehouseScope?: string;
  writeWarehouseId?: string;
  onShowToast?: (type: 'success' | 'error' | 'info', title: string, message: string) => void;
}

function getMonthStartIso(todayIso: string): string {
  const m = todayIso.match(/^(\d{4})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}-01` : todayIso;
}

function createRecordId(): string {
  return `wpp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function sortRecordsDesc(list: WaterPaperPurchaseRecord[]): WaterPaperPurchaseRecord[] {
  return [...list].sort((a, b) => {
    const dCmp = (b.purchaseDate || '').localeCompare(a.purchaseDate || '');
    if (dCmp !== 0) return dCmp;
    return (b.createdAt || '').localeCompare(a.createdAt || '');
  });
}

function formatMoney(val: number): string {
  return (Number(val) || 0).toLocaleString('th-TH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function getVehicleSellerName(v: FleetVehicle): string {
  const driver = String(v.driverName || '').trim();
  const plate = String(v.plateNumber || '').trim();
  return driver || plate || 'ไม่ระบุชื่อ';
}

function getVehicleDropdownLabel(v: FleetVehicle): string {
  const driver = String(v.driverName || '').trim();
  const plate = String(v.plateNumber || '').trim();
  if (driver && plate && driver !== plate) {
    return `${driver} (${plate})`;
  }
  return driver || plate || 'ไม่ระบุข้อมูลรถ';
}

export const WaterPaperPurchaseView: React.FC<WaterPaperPurchaseViewProps> = ({
  fleetVehicles,
  currentUser,
  coreSpreadsheetId,
  logisticsSpreadsheetId,
  canEdit = true,
  activeWarehouseScope,
  writeWarehouseId,
  onShowToast,
}) => {
  const todayIso = useMemo(() => getTodayBangkokIso(), []);
  const monthStartIso = useMemo(() => getMonthStartIso(todayIso), [todayIso]);

  // Vehicles state (uses parent prop immediately, and fetches from logistics sheet if empty)
  const [localVehicles, setLocalVehicles] = useState<FleetVehicle[]>(fleetVehicles);
  const [isLoadingVehicles, setIsLoadingVehicles] = useState<boolean>(false);

  useEffect(() => {
    if (fleetVehicles.length > 0) {
      setLocalVehicles(fleetVehicles);
    }
  }, [fleetVehicles]);

  const effectiveVehicles = useMemo(() => {
    const source = fleetVehicles.length > 0 ? fleetVehicles : localVehicles;
    return [...source].sort((a, b) => {
      const aActive = a.status === 'active' ? 0 : 1;
      const bActive = b.status === 'active' ? 0 : 1;
      if (aActive !== bActive) return aActive - bActive;
      const aHasDriver = (a.driverName || '').trim() ? 0 : 1;
      const bHasDriver = (b.driverName || '').trim() ? 0 : 1;
      if (aHasDriver !== bHasDriver) return aHasDriver - bHasDriver;
      return getVehicleDropdownLabel(a).localeCompare(getVehicleDropdownLabel(b), 'th');
    });
  }, [fleetVehicles, localVehicles]);

  // Purchase records state
  const [records, setRecords] = useState<WaterPaperPurchaseRecord[]>(() =>
    sortRecordsDesc(loadLocalWaterPaperPurchases())
  );
  const recordsRef = useRef<WaterPaperPurchaseRecord[]>(records);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Configurable default price per sheet (default = 3 baht)
  const [defaultPricePerSheet, setDefaultPricePerSheet] = useState<number>(() =>
    loadLocalWaterPaperPricePerSheet()
  );
  const [isPriceModalOpen, setIsPriceModalOpen] = useState<boolean>(false);
  const [priceModalInput, setPriceModalInput] = useState<string>(() =>
    String(loadLocalWaterPaperPricePerSheet())
  );
  const [isSavingPrice, setIsSavingPrice] = useState<boolean>(false);

  // Quick Entry Form state
  const [entryDate, setEntryDate] = useState<string>(() => getTodayBangkokIso());
  const [selectedVehicleId, setSelectedVehicleId] = useState<string>('');
  const [entryBankName, setEntryBankName] = useState<string>('');
  const [entryBankAccount, setEntryBankAccount] = useState<string>('');
  const [entrySheetCount, setEntrySheetCount] = useState<string>('');
  const [entryPricePerSheet, setEntryPricePerSheet] = useState<string>(() =>
    String(loadLocalWaterPaperPricePerSheet())
  );
  const sheetCountInputRef = useRef<HTMLInputElement | null>(null);

  // Filters (default to current month)
  const [startDate, setStartDate] = useState<string>(() => getMonthStartIso(getTodayBangkokIso()));
  const [endDate, setEndDate] = useState<string>(() => getTodayBangkokIso());
  const [sellerFilter, setSellerFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Print & copy states
  const [isPrinting, setIsPrinting] = useState<boolean>(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Background FIFO sync queue & per-row sync state
  type RowSyncState = 'syncing' | 'failed';
  const [syncStateById, setSyncStateById] = useState<Record<string, RowSyncState>>({});
  const syncStateByIdRef = useRef<Record<string, RowSyncState>>({});
  const syncPendingCountRef = useRef<Record<string, number>>({});
  const syncQueueRef = useRef<Promise<void>>(Promise.resolve());

  const setRowSyncState = useCallback((id: string, state: RowSyncState | null) => {
    const next = { ...syncStateByIdRef.current };
    if (state === null) delete next[id];
    else next[id] = state;
    syncStateByIdRef.current = next;
    setSyncStateById(next);
  }, []);

  const beginRowSync = useCallback(
    (id: string) => {
      syncPendingCountRef.current[id] = (syncPendingCountRef.current[id] || 0) + 1;
      setRowSyncState(id, 'syncing');
    },
    [setRowSyncState]
  );

  const endRowSync = useCallback(
    (id: string, failed = false) => {
      const remaining = Math.max(0, (syncPendingCountRef.current[id] || 1) - 1);
      if (remaining > 0) {
        syncPendingCountRef.current[id] = remaining;
        setRowSyncState(id, 'syncing');
      } else {
        delete syncPendingCountRef.current[id];
        setRowSyncState(id, failed ? 'failed' : null);
      }
    },
    [setRowSyncState]
  );

  const enqueueSync = useCallback((task: () => Promise<void>) => {
    const next = syncQueueRef.current.then(task, task);
    syncQueueRef.current = next.catch(() => {});
    return next;
  }, []);

  const commitRecords = useCallback(
    (updater: (prev: WaterPaperPurchaseRecord[]) => WaterPaperPurchaseRecord[]) => {
      const next = updater(recordsRef.current);
      recordsRef.current = next;
      setRecords(next);
      saveLocalWaterPaperPurchases(next);
      return next;
    },
    []
  );

  // Edit Modal state
  const [editingRecord, setEditingRecord] = useState<WaterPaperPurchaseRecord | null>(null);
  const [editDate, setEditDate] = useState<string>('');
  const [editVehicleId, setEditVehicleId] = useState<string>('');
  const [editSellerName, setEditSellerName] = useState<string>('');
  const [editPlateNumber, setEditPlateNumber] = useState<string>('');
  const [editBankName, setEditBankName] = useState<string>('');
  const [editBankAccount, setEditBankAccount] = useState<string>('');
  const [editSheetCount, setEditSheetCount] = useState<string>('');
  const [editPricePerSheet, setEditPricePerSheet] = useState<string>('');

  // Delete Modal state
  const [deletingRecord, setDeletingRecord] = useState<WaterPaperPurchaseRecord | null>(null);
  const [isFullHistoryLoaded, setIsFullHistoryLoaded] = useState<boolean>(false);
  const isFullHistoryLoadedRef = useRef<boolean>(false);

  // Load purchases, price setting, and vehicles (defaults to 14 days for Free-Tier efficiency)
  const loadData = useCallback(
    async (forceRefresh = false, includeAllHistory = false) => {
      const shouldLoadAll = includeAllHistory || isFullHistoryLoadedRef.current;
      if (forceRefresh) setIsRefreshing(true);
      else setIsLoading(true);
      setLoadError(null);

      try {
        const shouldFetchVehicles =
          Boolean(logisticsSpreadsheetId) && (forceRefresh || fleetVehicles.length === 0);
        if (shouldFetchVehicles) setIsLoadingVehicles(true);

        const [fetchedRecords, fetchedPrice, fetchedVehicles] = await Promise.all([
          coreSpreadsheetId
            ? fetchWaterPaperPurchasesFromSheet(coreSpreadsheetId, {
                includeAllHistory: shouldLoadAll,
              })
            : Promise.resolve(null),
          coreSpreadsheetId
            ? fetchWaterPaperPricePerSheetFromSheet(coreSpreadsheetId)
            : Promise.resolve(null),
          shouldFetchVehicles && logisticsSpreadsheetId
            ? fetchFleetVehiclesFromSheet(logisticsSpreadsheetId).catch(() => [])
            : Promise.resolve(null),
        ]);

        if (Array.isArray(fetchedVehicles) && fetchedVehicles.length > 0) {
          setLocalVehicles(fetchedVehicles);
        }

        if (fetchedPrice !== null && Number.isFinite(fetchedPrice)) {
          setDefaultPricePerSheet(fetchedPrice);
          setEntryPricePerSheet(String(fetchedPrice));
        }

        if (Array.isArray(fetchedRecords)) {
          const pendingMap = syncStateByIdRef.current;
          const mergedMap = new Map<string, WaterPaperPurchaseRecord>();
          for (const row of fetchedRecords) {
            mergedMap.set(row.id, row);
          }
          for (const localRow of recordsRef.current) {
            if (pendingMap[localRow.id]) {
              mergedMap.set(localRow.id, localRow);
            }
          }
          const sorted = sortRecordsDesc(Array.from(mergedMap.values()));
          recordsRef.current = sorted;
          setRecords(sorted);
          saveLocalWaterPaperPurchases(sorted);
          if (includeAllHistory) {
            isFullHistoryLoadedRef.current = true;
            setIsFullHistoryLoaded(true);
          }
          if (forceRefresh || includeAllHistory) {
            onShowToast?.(
              'success',
              includeAllHistory ? 'โหลดประวัติทั้งหมดสำเร็จ' : 'อัปเดตข้อมูลสำเร็จ',
              `โหลดรายการรับซื้อกระดาษรองน้ำทั้งหมด ${sorted.length.toLocaleString('th-TH')} รายการแล้ว`
            );
          }
        }
      } catch (err: any) {
        setLoadError(err?.message || 'ไม่สามารถโหลดข้อมูลรับซื้อกระดาษรองน้ำจาก Google Sheets ได้');
        if (forceRefresh) {
          onShowToast?.(
            'error',
            'โหลดข้อมูลไม่สำเร็จ',
            err?.message || 'ไม่สามารถเชื่อมต่อฐานข้อมูล Google Sheets ได้'
          );
        }
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
        setIsLoadingVehicles(false);
      }
    },
    [coreSpreadsheetId, logisticsSpreadsheetId, fleetVehicles.length, onShowToast]
  );

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  // Selected vehicle object for quick entry
  const selectedVehicle = useMemo(
    () => effectiveVehicles.find((v) => v.id === selectedVehicleId) || null,
    [effectiveVehicles, selectedVehicleId]
  );

  const handleSelectEntryVehicle = (vehicleId: string) => {
    setSelectedVehicleId(vehicleId);
    const v = effectiveVehicles.find((item) => item.id === vehicleId);
    if (v) {
      setEntryBankName((v.bankName || '').trim());
      setEntryBankAccount((v.bankAccountNumber || '').trim());
      requestAnimationFrame(() => {
        sheetCountInputRef.current?.focus();
      });
    } else {
      setEntryBankName('');
      setEntryBankAccount('');
    }
  };

  // Live computed total for entry form
  const entrySheetCountNum = Math.max(0, Number(entrySheetCount) || 0);
  const entryPriceNum = Math.max(0, Number(entryPricePerSheet) || 0);
  const entryTotalAmount = Math.round(entrySheetCountNum * entryPriceNum * 100) / 100;

  // Unique seller options for filter dropdown
  const sellerFilterOptions = useMemo(() => {
    const names = new Set<string>();
    for (const r of records) {
      const name = String(r.sellerName || '').trim();
      if (name) names.add(name);
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b, 'th'));
  }, [records]);

  // Filtered records (chronological ascending or descending? Table shows newest first or date ascending — let's keep date ascending inside print or same order as table; actually displaying newest first in UI and numbering 1..N is standard, or chronological)
  const filteredRecords = useMemo(() => {
    return records.filter((r) => {
      if (!matchesWarehouseScope(r.warehouseId, activeWarehouseScope || ALL_WAREHOUSES_SCOPE)) {
        return false;
      }
      if (startDate && r.purchaseDate && r.purchaseDate < startDate) return false;
      if (endDate && r.purchaseDate && r.purchaseDate > endDate) return false;
      if (sellerFilter !== 'all' && r.sellerName !== sellerFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const hay = `${r.sellerName} ${r.plateNumber || ''} ${r.bankName} ${r.bankAccountNumber} ${formatThaiShortDateBE(r.purchaseDate)} ${r.recordedBy}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [records, startDate, endDate, sellerFilter, searchQuery, activeWarehouseScope]);

  // Summary totals for filtered rows
  const filteredSummary = useMemo(() => {
    const totalSheets = filteredRecords.reduce((sum, r) => sum + (Number(r.sheetCount) || 0), 0);
    const totalAmount =
      Math.round(filteredRecords.reduce((sum, r) => sum + (Number(r.totalAmount) || 0), 0) * 100) /
      100;
    return { count: filteredRecords.length, totalSheets, totalAmount };
  }, [filteredRecords]);

  // Overall totals across all records
  const overallSummary = useMemo(() => {
    const totalSheets = records.reduce((sum, r) => sum + (Number(r.sheetCount) || 0), 0);
    const totalAmount =
      Math.round(records.reduce((sum, r) => sum + (Number(r.totalAmount) || 0), 0) * 100) / 100;
    return { count: records.length, totalSheets, totalAmount };
  }, [records]);

  const isTodayFilter = startDate === todayIso && endDate === todayIso;
  const isThisMonthFilter = startDate === monthStartIso && endDate === todayIso;
  const isAllDatesFilter = !startDate && !endDate;
  const hasActiveFilters = Boolean(
    sellerFilter !== 'all' || searchQuery.trim() || !isThisMonthFilter
  );

  const handleResetFilters = () => {
    setStartDate(monthStartIso);
    setEndDate(todayIso);
    setSellerFilter('all');
    setSearchQuery('');
  };

  // Add new purchase record (Optimistic UI + Background FIFO Google Sheets Sync)
  const handleAddRecord = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;

    if (!selectedVehicle) {
      onShowToast?.('error', 'กรุณาเลือกผู้ขายกระดาษ', 'กรุณาเลือกชื่อผู้ขายกระดาษจากฐานข้อมูลรถ');
      return;
    }
    if (entrySheetCountNum <= 0) {
      onShowToast?.('error', 'กรุณาระบุจำนวนแผ่น', 'จำนวนแผ่นต้องมากกว่า 0');
      sheetCountInputRef.current?.focus();
      return;
    }

    const cleanDate = entryDate || getTodayBangkokIso();
    const nowIso = new Date().toISOString();
    const actorName = currentUser?.name || 'เจ้าหน้าที่สโตร์';
    const cleanPrice = Math.round(entryPriceNum * 100) / 100;
    const totalAmount = Math.round(entrySheetCountNum * cleanPrice * 100) / 100;

    const created: WaterPaperPurchaseRecord = {
      id: createRecordId(),
      purchaseDate: cleanDate,
      vehicleId: selectedVehicle.id,
      plateNumber: (selectedVehicle.plateNumber || '').trim() || undefined,
      sellerName: getVehicleSellerName(selectedVehicle),
      bankName: entryBankName.trim(),
      bankAccountNumber: entryBankAccount.trim(),
      sheetCount: entrySheetCountNum,
      pricePerSheet: cleanPrice,
      totalAmount,
      recordedBy: actorName,
      recordedById: currentUser?.id,
      createdAt: nowIso,
      updatedAt: nowIso,
      warehouseId: normalizeWarehouseId(writeWarehouseId || currentUser?.warehouseId || DEFAULT_WAREHOUSE_ID),
    };

    commitRecords((prev) => sortRecordsDesc([created, ...prev]));

    // Ensure filter window includes newly added date so the row is immediately visible
    if (startDate && cleanDate < startDate) setStartDate(cleanDate);
    if (endDate && cleanDate > endDate) setEndDate(cleanDate);

    // Clear only sheet count (keep date & default price; reset seller for next entry)
    setEntrySheetCount('');
    setSelectedVehicleId('');
    setEntryBankName('');
    setEntryBankAccount('');

    onShowToast?.(
      'success',
      'บันทึกรับซื้อกระดาษรองน้ำแล้ว',
      `${created.sellerName} · ${created.sheetCount.toLocaleString('th-TH')} แผ่น · ฿${formatMoney(created.totalAmount)}`
    );
    logAuditEvent({
      module: 'store',
      action: 'CREATE',
      entityType: 'water_paper_purchase',
      entityId: created.id,
      entityLabel: `${created.sellerName} (${created.purchaseDate})`,
      summary: `บันทึกรับซื้อกระดาษรองน้ำจาก "${created.sellerName}" ${created.sheetCount.toLocaleString('th-TH')} แผ่น @ ฿${formatMoney(created.pricePerSheet)} = ฿${formatMoney(created.totalAmount)}`,
      source: 'WaterPaperPurchaseView',
    });

    if (coreSpreadsheetId) {
      beginRowSync(created.id);
      void enqueueSync(async () => {
        try {
          await saveWaterPaperPurchaseToSheet(coreSpreadsheetId, created);
          endRowSync(created.id, false);
        } catch (err: any) {
          endRowSync(created.id, true);
          onShowToast?.(
            'error',
            'ซิงก์ขึ้น Google Sheets ไม่สำเร็จ',
            err?.message || 'กดปุ่ม "ส่งใหม่" ที่รายการเพื่อส่งข้อมูลอีกครั้ง'
          );
        }
      });
    }
  };

  // Retry failed sync
  const handleRetrySync = (item: WaterPaperPurchaseRecord) => {
    if (!coreSpreadsheetId || syncStateByIdRef.current[item.id] === 'syncing') return;
    beginRowSync(item.id);
    void enqueueSync(async () => {
      try {
        await saveWaterPaperPurchaseToSheet(coreSpreadsheetId, item);
        endRowSync(item.id, false);
        onShowToast?.('success', 'ซิงก์ข้อมูลสำเร็จ', `บันทึกรายการของ ${item.sellerName} ขึ้น Google Sheets แล้ว`);
      } catch (err: any) {
        endRowSync(item.id, true);
        onShowToast?.(
          'error',
          'ซิงก์ข้อมูลไม่สำเร็จ',
          err?.message || 'ไม่สามารถเชื่อมต่อ Google Sheets ได้ กรุณาลองใหม่อีกครั้ง'
        );
      }
    });
  };

  // Open Edit Modal
  const handleOpenEditModal = (item: WaterPaperPurchaseRecord) => {
    setEditingRecord(item);
    setEditDate(item.purchaseDate || getTodayBangkokIso());
    setEditVehicleId(item.vehicleId || '');
    setEditSellerName(item.sellerName || '');
    setEditPlateNumber(item.plateNumber || '');
    setEditBankName(item.bankName || '');
    setEditBankAccount(item.bankAccountNumber || '');
    setEditSheetCount(String(item.sheetCount || 0));
    setEditPricePerSheet(String(item.pricePerSheet ?? defaultPricePerSheet));
  };

  const handleEditVehicleChange = (vehicleId: string) => {
    setEditVehicleId(vehicleId);
    const v = effectiveVehicles.find((item) => item.id === vehicleId);
    if (v) {
      setEditSellerName(getVehicleSellerName(v));
      setEditPlateNumber((v.plateNumber || '').trim());
      setEditBankName((v.bankName || '').trim());
      setEditBankAccount((v.bankAccountNumber || '').trim());
    }
  };

  const handleSubmitEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || !editingRecord) return;

    const cleanSheetCount = Math.max(0, Number(editSheetCount) || 0);
    const cleanPrice = Math.round(Math.max(0, Number(editPricePerSheet) || 0) * 100) / 100;
    if (!editSellerName.trim()) {
      onShowToast?.('error', 'กรุณาระบุชื่อผู้ขายกระดาษ', 'กรุณาเลือกผู้ขายกระดาษจากฐานข้อมูลรถ');
      return;
    }
    if (cleanSheetCount <= 0) {
      onShowToast?.('error', 'กรุณาระบุจำนวนแผ่น', 'จำนวนแผ่นต้องมากกว่า 0');
      return;
    }

    const updated: WaterPaperPurchaseRecord = {
      ...editingRecord,
      purchaseDate: editDate || editingRecord.purchaseDate,
      vehicleId: editVehicleId || editingRecord.vehicleId,
      plateNumber: editPlateNumber.trim() || undefined,
      sellerName: editSellerName.trim(),
      bankName: editBankName.trim(),
      bankAccountNumber: editBankAccount.trim(),
      sheetCount: cleanSheetCount,
      pricePerSheet: cleanPrice,
      totalAmount: Math.round(cleanSheetCount * cleanPrice * 100) / 100,
      updatedAt: new Date().toISOString(),
    };

    commitRecords((prev) =>
      sortRecordsDesc(prev.map((r) => (r.id === updated.id ? updated : r)))
    );
    setEditingRecord(null);
    onShowToast?.('success', 'แก้ไขรายการสำเร็จ', `อัปเดตรายการของ ${updated.sellerName} เรียบร้อย`);
    logAuditEvent({
      module: 'store',
      action: 'UPDATE',
      entityType: 'water_paper_purchase',
      entityId: updated.id,
      entityLabel: `${updated.sellerName} (${updated.purchaseDate})`,
      summary: `แก้ไขรายการรับซื้อกระดาษรองน้ำ "${updated.sellerName}" (${updated.sheetCount.toLocaleString('th-TH')} แผ่น · ฿${formatMoney(updated.totalAmount)})`,
      changes: computeAuditDiff(editingRecord as any, updated as any, [
        'purchaseDate',
        'sellerName',
        'bankName',
        'bankAccountNumber',
        'sheetCount',
        'pricePerSheet',
        'totalAmount',
      ]),
      source: 'WaterPaperPurchaseView',
    });

    if (coreSpreadsheetId) {
      beginRowSync(updated.id);
      void enqueueSync(async () => {
        try {
          await saveWaterPaperPurchaseToSheet(coreSpreadsheetId, updated);
          endRowSync(updated.id, false);
        } catch (err: any) {
          endRowSync(updated.id, true);
          onShowToast?.(
            'error',
            'ซิงก์การแก้ไขไม่สำเร็จ',
            err?.message || 'กดปุ่ม "ส่งใหม่" ที่รายการเพื่ออัปเดตขึ้น Google Sheets อีกครั้ง'
          );
        }
      });
    }
  };

  // Confirm Delete Record
  const handleConfirmDelete = () => {
    if (!canEdit || !deletingRecord) return;
    const target = deletingRecord;
    commitRecords((prev) => prev.filter((r) => r.id !== target.id));
    delete syncPendingCountRef.current[target.id];
    setRowSyncState(target.id, null);
    setDeletingRecord(null);
    onShowToast?.('success', 'ลบรายการสำเร็จ', `ลบรายการรับซื้อของ ${target.sellerName} แล้ว`);
    logAuditEvent({
      module: 'store',
      action: 'DELETE',
      entityType: 'water_paper_purchase',
      entityId: target.id,
      entityLabel: `${target.sellerName} (${target.purchaseDate})`,
      summary: `ลบรายการรับซื้อกระดาษรองน้ำ "${target.sellerName}" (${target.sheetCount.toLocaleString('th-TH')} แผ่น · ฿${formatMoney(target.totalAmount)})`,
      source: 'WaterPaperPurchaseView',
    });

    if (coreSpreadsheetId) {
      void enqueueSync(async () => {
        try {
          await deleteWaterPaperPurchaseFromSheet(coreSpreadsheetId, target.id);
        } catch (err: any) {
          commitRecords((prev) => {
            if (prev.some((r) => r.id === target.id)) return prev;
            return sortRecordsDesc([target, ...prev]);
          });
          onShowToast?.(
            'error',
            'ลบรายการจาก Google Sheets ไม่สำเร็จ',
            err?.message || 'ระบบคืนค่ารายการกลับมาให้แล้ว กรุณาลองใหม่อีกครั้ง'
          );
        }
      });
    }
  };

  // Save Default Price Per Sheet setting
  const handleSaveDefaultPrice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    const parsed = Number(priceModalInput);
    if (!Number.isFinite(parsed) || parsed < 0) {
      onShowToast?.('error', 'ราคาไม่ถูกต้อง', 'กรุณาระบุราคา/แผ่นเป็นตัวเลขที่มากกว่าหรือเท่ากับ 0');
      return;
    }
    const cleanPrice = Math.round(parsed * 100) / 100;
    setIsSavingPrice(true);
    try {
      const prevDefaultPrice = defaultPricePerSheet;
      setDefaultPricePerSheet(cleanPrice);
      setEntryPricePerSheet(String(cleanPrice));
      saveLocalWaterPaperPricePerSheet(cleanPrice);
      if (coreSpreadsheetId) {
        await saveWaterPaperPricePerSheetToSheet(coreSpreadsheetId, cleanPrice);
      }
      setIsPriceModalOpen(false);
      logAuditEvent({
        module: 'store',
        action: 'SETTING',
        entityType: 'water_paper_price',
        entityId: 'waterPaperPricePerSheet',
        entityLabel: 'ราคารับซื้อกระดาษรองน้ำ/แผ่น',
        summary: `ตั้งค่าราคารับซื้อกระดาษรองน้ำจาก ฿${formatMoney(prevDefaultPrice)} → ฿${formatMoney(cleanPrice)}/แผ่น`,
        changes: {
          pricePerSheet: { before: prevDefaultPrice, after: cleanPrice },
        },
        source: 'WaterPaperPurchaseView',
      });
      onShowToast?.(
        'success',
        'บันทึกราคา/แผ่นแล้ว',
        `ตั้งค่าราคารับซื้อกระดาษรองน้ำเป็น ${formatMoney(cleanPrice)} บาท/แผ่น`
      );
    } finally {
      setIsSavingPrice(false);
    }
  };

  // Print A4 Landscape Report
  const handlePrintReport = async () => {
    if (isPrinting) return;
    if (filteredRecords.length === 0) {
      onShowToast?.('info', 'ไม่มีข้อมูลสำหรับพิมพ์', 'ไม่พบรายการรับซื้อกระดาษรองน้ำในช่วงข้อมูลที่เลือก');
      return;
    }
    setIsPrinting(true);
    try {
      const periodLabel =
        startDate && endDate
          ? startDate === endDate
            ? formatThaiFullDateBE(startDate)
            : `${formatThaiShortDateBE(startDate)} – ${formatThaiShortDateBE(endDate)}`
          : startDate
          ? `ตั้งแต่ ${formatThaiShortDateBE(startDate)}`
          : endDate
          ? `ถึง ${formatThaiShortDateBE(endDate)}`
          : 'ทั้งหมดทุกวัน';

      // Print in chronological order (oldest -> newest) for clean accounting reading
      const printRows = [...filteredRecords].sort((a, b) => {
        const dCmp = (a.purchaseDate || '').localeCompare(b.purchaseDate || '');
        if (dCmp !== 0) return dCmp;
        return (a.createdAt || '').localeCompare(b.createdAt || '');
      });

      await printWaterPaperPurchaseReport({
        records: printRows,
        periodLabel,
        sellerFilterLabel: sellerFilter !== 'all' ? sellerFilter : undefined,
        printedBy: currentUser?.name || 'เจ้าหน้าที่สโตร์',
      });
      logAuditEvent({
        module: 'store',
        action: 'PRINT',
        entityType: 'water_paper_purchase',
        entityId: periodLabel,
        entityLabel: `รายงานรับซื้อกระดาษรองน้ำ (${periodLabel})`,
        summary: `สั่งพิมพ์รายงานรับซื้อกระดาษรองน้ำ A4 แนวนอน (${printRows.length} รายการ · ช่วง ${periodLabel})`,
        source: 'WaterPaperPurchaseView',
      });
    } catch (err: any) {
      onShowToast?.(
        'error',
        'ไม่สามารถสั่งพิมพ์ได้',
        err?.message || 'เกิดข้อผิดพลาดขณะเตรียมเอกสารสำหรับพิมพ์'
      );
    } finally {
      setIsPrinting(false);
    }
  };

  // Copy bank account number helper
  const handleCopyAccount = async (id: string, text: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => {
        setCopiedId((curr) => (curr === id ? null : curr));
      }, 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  const editTotalPreview =
    Math.round(
      Math.max(0, Number(editSheetCount) || 0) * Math.max(0, Number(editPricePerSheet) || 0) * 100
    ) / 100;

  return (
    <div className="space-y-4 pb-20">
      {/* 1. Header Bar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 lg:p-5">
        <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl page-header-icon flex items-center justify-center shrink-0">
              <Layers className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg lg:text-xl font-bold text-slate-900 tracking-tight truncate">
                รับซื้อกระดาษรองน้ำ
              </h1>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span>ทั้งหมด {overallSummary.count.toLocaleString('th-TH')} รายการ</span>
              <span aria-hidden="true">·</span>
              <span>รวม {overallSummary.totalSheets.toLocaleString('th-TH')} แผ่น</span>
              <span aria-hidden="true">·</span>
              <span className="text-emerald-700 font-semibold">
                ยอดจ่ายรวม ฿{formatMoney(overallSummary.totalAmount)}
              </span>
              <span aria-hidden="true">·</span>
              <span className="text-blue-700 font-semibold">
                ราคามาตรฐาน ฿{formatMoney(defaultPricePerSheet)}/แผ่น
              </span>
              </p>
              {!isFullHistoryLoaded && (
                <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                  <span>แสดงข้อมูล 14 วันล่าสุด (โหมดประหยัดโควต้า)</span>
                  <button
                    type="button"
                    onClick={() => void loadData(true, true)}
                    disabled={isRefreshing || isLoading}
                    className="inline-flex items-center gap-1 rounded-md bg-[#1D5297] hover:bg-[#12376A] disabled:opacity-50 px-2 py-0.5 text-[11px] font-semibold text-white transition-colors cursor-pointer"
                  >
                    <RefreshCw className={`w-3 h-3 ${isRefreshing ? 'animate-spin' : ''}`} />
                    <span>{isRefreshing ? 'กำลังโหลด...' : 'โหลดประวัติทั้งหมด'}</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            {canEdit && (
              <button
                type="button"
                onClick={() => {
                  setPriceModalInput(String(defaultPricePerSheet));
                  setIsPriceModalOpen(true);
                }}
                className="px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Settings className="w-3.5 h-3.5 text-slate-500" />
                <span>ตั้งค่าราคา/แผ่น (฿{formatMoney(defaultPricePerSheet)})</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void handlePrintReport()}
              disabled={isPrinting || filteredRecords.length === 0}
              className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              {isPrinting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Printer className="w-3.5 h-3.5" />
              )}
              <span>พิมพ์เอกสาร (A4 แนวนอน)</span>
            </button>

            <button
              type="button"
              onClick={() => void loadData(true)}
              disabled={isRefreshing || isLoading}
              className="px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 text-slate-500 ${isRefreshing ? 'animate-spin' : ''}`}
              />
              <span>รีเฟรช</span>
            </button>
          </div>
        </div>
      </div>

      {/* 2. Error Banner */}
      {loadError && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-rose-800 min-w-0">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span className="truncate">{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadData(true)}
            className="px-3 py-1.5 rounded-lg bg-white border border-rose-200 hover:bg-rose-100 text-rose-700 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
          >
            ลองโหลดใหม่
          </button>
        </div>
      )}

      {/* 3. Main Workspace Card (Quick Entry + Filter Toolbar + 8-Column Data Table) */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        {/* Entry Form Zone */}
        {canEdit && (
          <form
            onSubmit={handleAddRecord}
            className="px-4 py-4 lg:px-5 border-b border-blue-200 bg-blue-50/60 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
                  <Plus className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-sm font-bold text-slate-900">บันทึกรับซื้อกระดาษรองน้ำ</h2>
                  <p className="text-[11px] text-slate-600">
                    เลือกผู้ขายจากฐานข้อมูลรถ ระบบจะดึงชื่อธนาคารและเลขที่บัญชีให้อัตโนมัติ
                  </p>
                </div>
              </div>

              <div className="text-right">
                <div className="text-[11px] text-slate-500">ยอดที่ต้องจ่ายรายการนี้</div>
                <div className="text-base font-bold text-emerald-700 tabular-nums">
                  ฿{formatMoney(entryTotalAmount)}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 items-end">
              {/* วันที่ */}
              <div className="lg:col-span-2">
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  วันที่ <span className="text-rose-500">*</span>
                </label>
                <input
                  type="date"
                  required
                  value={entryDate}
                  onChange={(e) => setEntryDate(e.target.value)}
                  className="w-full h-10 px-2.5 text-xs font-medium bg-white border border-slate-300 rounded-xl text-slate-900 tabular-nums focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/15"
                />
              </div>

              {/* ชื่อผู้ขายกระดาษ (จากฐานข้อมูลรถ) */}
              <div className="sm:col-span-2 lg:col-span-3">
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  ชื่อผู้ขายกระดาษ (จากฐานข้อมูลรถ) <span className="text-rose-500">*</span>
                </label>
                <select
                  value={selectedVehicleId}
                  onChange={(e) => handleSelectEntryVehicle(e.target.value)}
                  disabled={isLoadingVehicles && effectiveVehicles.length === 0}
                  className="w-full h-10 px-2.5 text-xs font-semibold bg-white border border-slate-300 rounded-xl text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/15 cursor-pointer"
                >
                  <option value="">
                    {isLoadingVehicles && effectiveVehicles.length === 0
                      ? 'กำลังโหลดฐานข้อมูลรถ...'
                      : '-- เลือกผู้ขายจากฐานข้อมูลรถ --'}
                  </option>
                  {effectiveVehicles.map((v) => (
                    <option key={v.id} value={v.id}>
                      {getVehicleDropdownLabel(v)}
                    </option>
                  ))}
                </select>
              </div>

              {/* บัญชีธนาคาร */}
              <div className="lg:col-span-2">
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  บัญชีธนาคาร
                </label>
                <input
                  type="text"
                  value={entryBankName}
                  onChange={(e) => setEntryBankName(e.target.value)}
                  placeholder={selectedVehicle ? 'ไม่พบข้อมูลธนาคารในระบบรถ' : 'ดึงอัตโนมัติจากรถ'}
                  readOnly={Boolean(selectedVehicle?.bankName?.trim())}
                  className={`w-full h-10 px-3 text-xs rounded-xl border text-slate-900 placeholder:text-slate-400 focus:outline-none ${
                    selectedVehicle?.bankName?.trim()
                      ? 'bg-slate-100/90 border-slate-200 font-medium text-slate-700'
                      : 'bg-white border-slate-300 focus:border-blue-600'
                  }`}
                />
              </div>

              {/* เลขที่บัญชี */}
              <div className="lg:col-span-2">
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  เลขที่บัญชี
                </label>
                <input
                  type="text"
                  value={entryBankAccount}
                  onChange={(e) => setEntryBankAccount(e.target.value)}
                  placeholder={selectedVehicle ? 'ไม่พบเลขบัญชีในระบบรถ' : 'ดึงอัตโนมัติจากรถ'}
                  readOnly={Boolean(selectedVehicle?.bankAccountNumber?.trim())}
                  className={`w-full h-10 px-3 text-xs font-mono tabular-nums rounded-xl border text-slate-900 placeholder:text-slate-400 focus:outline-none ${
                    selectedVehicle?.bankAccountNumber?.trim()
                      ? 'bg-slate-100/90 border-slate-200 font-medium text-slate-700'
                      : 'bg-white border-slate-300 focus:border-blue-600'
                  }`}
                />
              </div>

              {/* จำนวนแผ่น */}
              <div className="lg:col-span-1">
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  จำนวนแผ่น <span className="text-rose-500">*</span>
                </label>
                <input
                  ref={sheetCountInputRef}
                  type="number"
                  min={1}
                  step={1}
                  inputMode="numeric"
                  value={entrySheetCount}
                  onChange={(e) => setEntrySheetCount(e.target.value)}
                  placeholder="0"
                  className="w-full h-10 px-2.5 text-xs font-bold text-right tabular-nums bg-white border border-slate-300 rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/15"
                />
              </div>

              {/* ราคา / แผ่น */}
              <div className="lg:col-span-1">
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  ราคา/แผ่น
                </label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  inputMode="decimal"
                  value={entryPricePerSheet}
                  onChange={(e) => setEntryPricePerSheet(e.target.value)}
                  className="w-full h-10 px-2.5 text-xs font-semibold text-right tabular-nums bg-white border border-slate-300 rounded-xl text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/15"
                />
              </div>

              {/* Submit Button */}
              <div className="sm:col-span-2 lg:col-span-1">
                <button
                  type="submit"
                  className="w-full h-10 px-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap shadow-xs"
                >
                  <Plus className="w-4 h-4 shrink-0" />
                  <span>บันทึก</span>
                </button>
              </div>
            </div>
          </form>
        )}

        {/* Filter Toolbar */}
        <div className="px-4 py-3 border-b border-slate-200 bg-white space-y-2.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 items-end">
            {/* Date Range + Quick Preset Buttons */}
            <div className="sm:col-span-2 lg:col-span-5 flex flex-wrap sm:flex-nowrap items-end gap-1.5">
              <div className="flex-1 min-w-[116px]">
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  ตั้งแต่วันที่
                </label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full h-9 px-2.5 text-xs bg-white border border-slate-200 rounded-xl text-slate-700 tabular-nums focus:outline-none focus:border-blue-500"
                />
              </div>
              <span className="text-slate-400 text-xs pb-2 shrink-0">-</span>
              <div className="flex-1 min-w-[116px]">
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  ถึงวันที่
                </label>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full h-9 px-2.5 text-xs bg-white border border-slate-200 rounded-xl text-slate-700 tabular-nums focus:outline-none focus:border-blue-500"
                />
              </div>
              <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-xl h-9 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setStartDate(todayIso);
                    setEndDate(todayIso);
                  }}
                  className={`h-8 px-2.5 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    isTodayFilter
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  วันนี้
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStartDate(monthStartIso);
                    setEndDate(todayIso);
                  }}
                  className={`h-8 px-2.5 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    isThisMonthFilter
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  เดือนนี้
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStartDate('');
                    setEndDate('');
                  }}
                  className={`h-8 px-2.5 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    isAllDatesFilter
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  ทั้งหมด
                </button>
              </div>
            </div>

            {/* Seller Filter */}
            <div className="lg:col-span-3">
              <label className="block text-[11px] font-medium text-slate-500 mb-1">
                กรองตามผู้ขายกระดาษ
              </label>
              <select
                value={sellerFilter}
                onChange={(e) => setSellerFilter(e.target.value)}
                className="w-full h-9 px-2.5 text-xs bg-white border border-slate-200 rounded-xl text-slate-700 focus:outline-none focus:border-blue-500 cursor-pointer"
              >
                <option value="all">ผู้ขายทั้งหมด</option>
                {sellerFilterOptions.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </div>

            {/* Search */}
            <div className="lg:col-span-3">
              <label className="block text-[11px] font-medium text-slate-500 mb-1">ค้นหา</label>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="ชื่อผู้ขาย, ทะเบียน, ธนาคาร, เลขบัญชี..."
                  className="w-full h-9 pl-8 pr-8 text-xs bg-white border border-slate-200 rounded-xl text-slate-700 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                    aria-label="ล้างคำค้นหา"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Reset */}
            <div className="lg:col-span-1 flex justify-end">
              <button
                type="button"
                onClick={handleResetFilters}
                disabled={!hasActiveFilters}
                className="w-full lg:w-auto h-9 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 text-xs font-semibold inline-flex items-center justify-center gap-1 transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap"
                title="รีเซ็ตตัวกรองกลับเป็นเดือนนี้"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span className="lg:hidden">รีเซ็ตตัวกรอง</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 tabular-nums pt-0.5">
            <span>
              แสดง <strong className="text-slate-900">{filteredSummary.count.toLocaleString('th-TH')}</strong> รายการ
            </span>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
              <span>
                จำนวนแผ่นรวม{' '}
                <strong className="text-slate-900">
                  {filteredSummary.totalSheets.toLocaleString('th-TH')}
                </strong>{' '}
                แผ่น
              </span>
              <span aria-hidden="true" className="text-slate-300">
                ·
              </span>
              <span>
                ยอดที่ต้องจ่ายรวม{' '}
                <strong className="text-emerald-700">
                  ฿{formatMoney(filteredSummary.totalAmount)}
                </strong>
              </span>
            </div>
          </div>
        </div>

        {/* 8-Column Data Table */}
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                <th className="py-2.5 px-3 text-center whitespace-nowrap w-[64px]">ลำดับ</th>
                <th className="py-2.5 px-3 text-center whitespace-nowrap w-[112px]">วันที่</th>
                <th className="py-2.5 px-3 whitespace-nowrap min-w-[180px]">ชื่อผู้ขายกระดาษ</th>
                <th className="py-2.5 px-3 whitespace-nowrap min-w-[130px]">บัญชีธนาคาร</th>
                <th className="py-2.5 px-3 whitespace-nowrap min-w-[155px]">เลขที่บัญชี</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap w-[108px]">จำนวนแผ่น</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap w-[108px]">ราคา / แผ่น</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap w-[132px]">ยอดที่ต้องจ่าย</th>
                {canEdit && (
                  <th className="py-2.5 px-3 text-right whitespace-nowrap w-[92px]">จัดการ</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {isLoading && records.length === 0 ? (
                Array.from({ length: 4 }).map((_, idx) => (
                  <tr key={idx} className="animate-pulse">
                    <td className="py-3 px-3 text-center">
                      <div className="h-3.5 w-6 bg-slate-100 rounded mx-auto" />
                    </td>
                    <td className="py-3 px-3">
                      <div className="h-3.5 w-20 bg-slate-100 rounded mx-auto" />
                    </td>
                    <td className="py-3 px-3">
                      <div className="h-3.5 w-36 bg-slate-100 rounded" />
                    </td>
                    <td className="py-3 px-3">
                      <div className="h-3.5 w-24 bg-slate-100 rounded" />
                    </td>
                    <td className="py-3 px-3">
                      <div className="h-3.5 w-28 bg-slate-100 rounded" />
                    </td>
                    <td className="py-3 px-3">
                      <div className="h-3.5 w-14 bg-slate-100 rounded ml-auto" />
                    </td>
                    <td className="py-3 px-3">
                      <div className="h-3.5 w-14 bg-slate-100 rounded ml-auto" />
                    </td>
                    <td className="py-3 px-3">
                      <div className="h-3.5 w-20 bg-slate-100 rounded ml-auto" />
                    </td>
                    {canEdit && (
                      <td className="py-3 px-3">
                        <div className="h-6 w-14 bg-slate-100 rounded ml-auto" />
                      </td>
                    )}
                  </tr>
                ))
              ) : filteredRecords.length === 0 ? (
                <tr>
                  <td colSpan={canEdit ? 9 : 8} className="py-12 px-6 text-center">
                    <p className="text-sm font-semibold text-slate-800">
                      ไม่พบรายการรับซื้อกระดาษรองน้ำในช่วงข้อมูลที่เลือก
                    </p>
                    <p className="text-xs text-slate-500 mt-1">
                      เลือกวันที่และผู้ขายกระดาษจากแบบฟอร์มด้านบนเพื่อบันทึกรายการใหม่ หรือลองเปลี่ยนช่วงวันที่
                    </p>
                    {!isAllDatesFilter && records.length > 0 && (
                      <div className="mt-3">
                        <button
                          type="button"
                          onClick={() => {
                            setStartDate('');
                            setEndDate('');
                            setSellerFilter('all');
                            setSearchQuery('');
                          }}
                          className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
                        >
                          ดูรายการทั้งหมดทุกวัน ({records.length.toLocaleString('th-TH')})
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ) : (
                filteredRecords.map((item, idx) => {
                  const rowSync = syncStateById[item.id];
                  const isRowSyncing = rowSync === 'syncing';
                  const isRowFailed = rowSync === 'failed';
                  const isCopied = copiedId === item.id;
                  return (
                    <tr
                      key={item.id}
                      className="hover:bg-slate-50/80 transition-colors align-middle"
                    >
                      {/* 1. ลำดับ */}
                      <td className="py-2.5 px-3 text-center font-mono font-semibold text-slate-500 tabular-nums">
                        {idx + 1}
                      </td>

                      {/* 2. วันที่ */}
                      <td className="py-2.5 px-3 text-center whitespace-nowrap font-mono text-[11.5px] text-slate-700 tabular-nums">
                        {formatThaiShortDateBE(item.purchaseDate)}
                      </td>

                      {/* 3. ชื่อผู้ขายกระดาษ */}
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold text-slate-900">{item.sellerName}</span>
                          {isRowSyncing && (
                            <span title="กำลังซิงก์ขึ้น Google Sheets">
                              <Loader2 className="w-3 h-3 animate-spin text-slate-400 shrink-0" />
                            </span>
                          )}
                          {isRowFailed && (
                            <button
                              type="button"
                              onClick={() => handleRetrySync(item)}
                              className="px-1.5 py-0.5 rounded-md bg-rose-50 border border-rose-200 hover:bg-rose-100 text-rose-700 text-[10.5px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                              title="ส่งขึ้น Google Sheets ไม่สำเร็จ คลิกเพื่อส่งใหม่"
                            >
                              ส่งใหม่
                            </button>
                          )}
                        </div>
                        {item.plateNumber && item.plateNumber !== item.sellerName && (
                          <div className="text-[11px] text-slate-500 font-mono">
                            ทะเบียน {item.plateNumber}
                          </div>
                        )}
                      </td>

                      {/* 4. บัญชีธนาคาร */}
                      <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                        {item.bankName || <span className="text-slate-400">-</span>}
                      </td>

                      {/* 5. เลขที่บัญชี */}
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        {item.bankAccountNumber ? (
                          <div className="inline-flex items-center gap-1.5">
                            <span className="font-mono text-[11.5px] text-slate-800 tabular-nums">
                              {item.bankAccountNumber}
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleCopyAccount(item.id, item.bankAccountNumber)}
                              className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
                              title="คัดลอกเลขที่บัญชี"
                            >
                              {isCopied ? (
                                <Check className="w-3 h-3 text-emerald-600" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                            </button>
                          </div>
                        ) : (
                          <span className="text-slate-400">-</span>
                        )}
                      </td>

                      {/* 6. จำนวนแผ่น */}
                      <td className="py-2.5 px-3 text-right font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                        {item.sheetCount.toLocaleString('th-TH')}
                      </td>

                      {/* 7. ราคา / แผ่น */}
                      <td className="py-2.5 px-3 text-right text-slate-700 tabular-nums whitespace-nowrap">
                        ฿{formatMoney(item.pricePerSheet)}
                      </td>

                      {/* 8. ยอดที่ต้องจ่าย */}
                      <td className="py-2.5 px-3 text-right font-bold text-emerald-700 tabular-nums whitespace-nowrap">
                        ฿{formatMoney(item.totalAmount)}
                      </td>

                      {/* Actions */}
                      {canEdit && (
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => handleOpenEditModal(item)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
                              title="แก้ไขรายการ"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeletingRecord(item)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                              title="ลบรายการ"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
            {filteredRecords.length > 0 && (
              <tfoot>
                <tr className="bg-slate-50 border-t-2 border-slate-200 text-xs font-bold text-slate-900">
                  <td colSpan={5} className="py-3 px-3 text-right">
                    รวมทั้งหมด ({filteredSummary.count.toLocaleString('th-TH')} รายการ)
                  </td>
                  <td className="py-3 px-3 text-right tabular-nums whitespace-nowrap">
                    {filteredSummary.totalSheets.toLocaleString('th-TH')} แผ่น
                  </td>
                  <td className="py-3 px-3 text-right text-slate-400">-</td>
                  <td className="py-3 px-3 text-right text-emerald-700 tabular-nums whitespace-nowrap">
                    ฿{formatMoney(filteredSummary.totalAmount)}
                  </td>
                  {canEdit && <td />}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>

      {/* 4. Default Price Per Sheet Settings Modal */}
      {isPriceModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-sm max-h-[calc(100dvh-2rem)] overflow-y-auto">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">ตั้งค่าราคารับซื้อกระดาษรองน้ำ</h2>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  กำหนดราคาเริ่มต้นต่อแผ่นสำหรับรายการบันทึกใหม่
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsPriceModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveDefaultPrice(e)} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  ราคา / แผ่น (บาท)
                </label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  required
                  value={priceModalInput}
                  onChange={(e) => setPriceModalInput(e.target.value)}
                  className="w-full h-10 px-3 text-sm font-bold text-right tabular-nums bg-white border border-slate-300 rounded-xl text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/15"
                />
                <div className="flex items-center gap-1.5 mt-2">
                  {[2, 3, 4, 5].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setPriceModalInput(String(preset))}
                      className={`flex-1 py-1.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                        Number(priceModalInput) === preset
                          ? 'bg-blue-50 border-blue-300 text-blue-700'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {preset} บาท{preset === DEFAULT_WATER_PAPER_PRICE_PER_SHEET ? ' (เริ่มต้น)' : ''}
                    </button>
                  ))}
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsPriceModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={isSavingPrice}
                  className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {isSavingPrice && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>บันทึกราคา</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 5. Edit Record Modal */}
      {editingRecord && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-lg max-h-[calc(100dvh-2rem)] overflow-y-auto">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">แก้ไขรายการรับซื้อกระดาษรองน้ำ</h2>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  ยอดที่ต้องจ่ายใหม่:{' '}
                  <strong className="text-emerald-700 tabular-nums">
                    ฿{formatMoney(editTotalPreview)}
                  </strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingRecord(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitEdit} className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    วันที่ <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="date"
                    required
                    value={editDate}
                    onChange={(e) => setEditDate(e.target.value)}
                    className="w-full h-9 px-3 text-xs bg-white border border-slate-200 rounded-xl text-slate-800 tabular-nums focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    ชื่อผู้ขายกระดาษ (จากฐานข้อมูลรถ) <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={editVehicleId}
                    onChange={(e) => handleEditVehicleChange(e.target.value)}
                    className="w-full h-9 px-3 text-xs font-semibold bg-white border border-slate-200 rounded-xl text-slate-800 focus:outline-none focus:border-blue-500 cursor-pointer"
                  >
                    <option value="">-- คงชื่อผู้ขายเดิม ({editSellerName}) --</option>
                    {effectiveVehicles.map((v) => (
                      <option key={v.id} value={v.id}>
                        {getVehicleDropdownLabel(v)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    บัญชีธนาคาร
                  </label>
                  <input
                    type="text"
                    value={editBankName}
                    onChange={(e) => setEditBankName(e.target.value)}
                    className="w-full h-9 px-3 text-xs bg-white border border-slate-200 rounded-xl text-slate-800 focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    เลขที่บัญชี
                  </label>
                  <input
                    type="text"
                    value={editBankAccount}
                    onChange={(e) => setEditBankAccount(e.target.value)}
                    className="w-full h-9 px-3 text-xs font-mono tabular-nums bg-white border border-slate-200 rounded-xl text-slate-800 focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    จำนวนแผ่น <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="number"
                    min={1}
                    step={1}
                    required
                    value={editSheetCount}
                    onChange={(e) => setEditSheetCount(e.target.value)}
                    className="w-full h-9 px-3 text-xs font-bold text-right tabular-nums bg-white border border-slate-200 rounded-xl text-slate-900 focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    ราคา / แผ่น (บาท) <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    required
                    value={editPricePerSheet}
                    onChange={(e) => setEditPricePerSheet(e.target.value)}
                    className="w-full h-9 px-3 text-xs font-semibold text-right tabular-nums bg-white border border-slate-200 rounded-xl text-slate-900 focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingRecord(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
                >
                  บันทึกการแก้ไข
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 6. Delete Confirmation Modal */}
      {deletingRecord && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-fit min-w-[min(100%,300px)] max-w-[min(100%,420px)] max-h-[calc(100dvh-2rem)] overflow-y-auto">
            <div className="p-5 space-y-3">
              <h2 className="text-sm font-bold text-slate-900">ยืนยันการลบรายการรับซื้อ</h2>
              <p className="text-xs text-slate-600 leading-relaxed">
                ต้องการลบรายการของ{' '}
                <strong className="text-slate-900">{deletingRecord.sellerName}</strong> วันที่{' '}
                <strong className="font-mono text-slate-900">
                  {formatThaiShortDateBE(deletingRecord.purchaseDate)}
                </strong>{' '}
                ({deletingRecord.sheetCount.toLocaleString('th-TH')} แผ่น · ฿
                {formatMoney(deletingRecord.totalAmount)}) ออกจากระบบใช่หรือไม่?
              </p>
              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDeletingRecord(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="button"
                  onClick={handleConfirmDelete}
                  className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer"
                >
                  ยืนยันลบรายการ
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
