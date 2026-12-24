import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  BookOpen,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Database,
  Download,
  Eye,
  History,
  Image as ImageIcon,
  Inbox,
  Layers,
  Loader2,
  Package,
  Printer,
  RefreshCw,
  Scale,
  Search,
  SlidersHorizontal,
  X,
  XCircle,
} from 'lucide-react';
import type {
  DailyStockCountRecord,
  FleetVehicle,
  Order,
  Product,
  SheetsConfig,
  StaffUser,
  StockTransferRecord,
  WarehouseMinStockRule,
  WarehouseMovementType,
  WarehousePendingSyncItem,
  WarehouseRecord,
  WarehouseSaleRecord,
  WarehouseStockBalanceRow,
  WarehouseStockMovement,
} from '../types';
import {
  ALL_WAREHOUSES_SCOPE,
  DEFAULT_WAREHOUSE_ID,
  getWarehouseById,
  matchesWarehouseScope,
  normalizeWarehouseId,
} from '../services/warehouseService';
import {
  buildWarehousePendingSyncQueue,
  buildWarehouseStockCard,
  computeWarehouseStockBalances,
  createWarehouseStockMovement,
  DEFAULT_INVENTORY_HISTORY_DAYS,
  exportWarehouseInventoryToExcel,
  fetchWarehouseMinStockRulesFromSupabase,
  fetchWarehouseStockMovementsFromSupabase,
  getDefaultPerPalletForProduct,
  getMovementTypeMeta,
  getSourceTypeLabel,
  getTodayYmdLocal,
  INBOUND_TYPE_OPTIONS,
  loadLocalWarehouseMinStockRules,
  loadLocalWarehouseMovements,
  OUTBOUND_TYPE_OPTIONS,
  printInventoryVoucher,
  removeWarehouseMinStockRule,
  saveWarehouseMinStockRule,
  voidWarehouseStockMovement,
  WAREHOUSE_INVENTORY_SCHEMA_SQL,
} from '../services/warehouseInventoryService';
import {
  fetchAllDeliveryPlansFromSheet,
  fetchDailyStockCountsFromSheet,
  fetchWarehouseSalesFromSheet,
  loadLocalDailyStockCounts,
  loadLocalWarehouseSales,
  resolveDomainSpreadsheetId,
} from '../services/googleSheets';
import type { OnlineOrderRawRow } from '../utils/onlineOrderCsv';
import { getDriveImageDisplayUrl } from '../services/googleDrive';
import {
  MovementModalInitialDraft,
  MovementSubmitPayload,
  WarehouseMovementEntryModal,
} from './WarehouseMovementEntryModal';

interface WarehouseInboundOutboundViewProps {
  warehouses: WarehouseRecord[];
  activeWarehouseScope: string;
  writeWarehouseId: string;
  canSwitchAll: boolean;
  products: Product[];
  orders: Order[];
  transfers: StockTransferRecord[];
  fleetVehicles: FleetVehicle[];
  sheetsConfig: SheetsConfig;
  currentUser: StaffUser;
  canInbound: boolean;
  canOutbound: boolean;
  canManage: boolean;
  onShowToast: (
    type: 'success' | 'error' | 'info' | 'warning',
    title: string,
    message?: string
  ) => void;
}

type InventorySubTab = 'balance' | 'queue' | 'inbound' | 'outbound' | 'stock_card';
type QueueSourceFilter = 'all' | 'delivery_plan' | 'sales_order' | 'counter_sale' | 'stock_transfer';

export const WarehouseInboundOutboundView: React.FC<WarehouseInboundOutboundViewProps> = ({
  warehouses,
  activeWarehouseScope,
  writeWarehouseId,
  canSwitchAll,
  products,
  orders,
  transfers,
  fleetVehicles,
  sheetsConfig,
  currentUser,
  canInbound,
  canOutbound,
  canManage,
  onShowToast,
}) => {
  const [activeSubTab, setActiveSubTab] = useState<InventorySubTab>('balance');
  const [movements, setMovements] = useState<WarehouseStockMovement[]>(() =>
    loadLocalWarehouseMovements()
  );
  const [minStockRules, setMinStockRules] = useState<WarehouseMinStockRule[]>(() =>
    loadLocalWarehouseMinStockRules()
  );
  const [dailyStockCounts, setDailyStockCounts] = useState<DailyStockCountRecord[]>(() =>
    loadLocalDailyStockCounts()
  );
  const [counterSales, setCounterSales] = useState<WarehouseSaleRecord[]>(() =>
    loadLocalWarehouseSales()
  );
  const [deliveryPlanRows, setDeliveryPlanRows] = useState<OnlineOrderRawRow[]>([]);

  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isFullHistoryLoaded, setIsFullHistoryLoaded] = useState<boolean>(false);
  const isFullHistoryLoadedRef = useRef<boolean>(false);
  const [dbTablesMissing, setDbTablesMissing] = useState<boolean>(false);
  const [copiedSql, setCopiedSql] = useState<boolean>(false);

  // Filters
  const [balanceSearch, setBalanceSearch] = useState<string>('');
  const [balanceFilter, setBalanceFilter] = useState<'all' | 'low_stock' | 'has_diff'>('all');
  const [queueFilter, setQueueFilter] = useState<QueueSourceFilter>('all');
  const [queueSearch, setQueueSearch] = useState<string>('');
  const [ledgerSearch, setLedgerSearch] = useState<string>('');
  const [ledgerTypeFilter, setLedgerTypeFilter] = useState<string>('all');
  const [showVoidedDocs, setShowVoidedDocs] = useState<boolean>(false);
  const [selectedStockCardProductKey, setSelectedStockCardProductKey] = useState<string>('');

  // Modals
  const [entryModalDraft, setEntryModalDraft] = useState<MovementModalInitialDraft | null>(null);
  const [isSavingMovement, setIsSavingMovement] = useState<boolean>(false);
  const [quickPostingId, setQuickPostingId] = useState<string | null>(null);
  const [inspectMovement, setInspectMovement] = useState<WarehouseStockMovement | null>(null);
  const [justSavedMovement, setJustSavedMovement] = useState<WarehouseStockMovement | null>(null);
  const [voidTarget, setVoidTarget] = useState<WarehouseStockMovement | null>(null);
  const [voidReason, setVoidReason] = useState<string>('');
  const [isVoiding, setIsVoiding] = useState<boolean>(false);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  // Min Stock Rule Modal
  const [editingMinRuleRow, setEditingMinRuleRow] = useState<WarehouseStockBalanceRow | null>(null);
  const [minRuleWarehouseId, setMinRuleWarehouseId] = useState<string>(writeWarehouseId);
  const [minRuleQtyInput, setMinRuleQtyInput] = useState<string>('');
  const [reorderTargetInput, setReorderTargetInput] = useState<string>('');
  const [isSavingMinRule, setIsSavingMinRule] = useState<boolean>(false);

  const coreSpreadsheetId = useMemo(
    () => resolveDomainSpreadsheetId(sheetsConfig, 'core'),
    [sheetsConfig]
  );
  const onlineOpsSpreadsheetId = useMemo(
    () => resolveDomainSpreadsheetId(sheetsConfig, 'onlineOps'),
    [sheetsConfig]
  );

  // Lazy Load Inventory Domain + Reconciliation Feeds (14-day default for Free Tier!)
  const loadInventoryData = useCallback(
    async (options?: { silent?: boolean; includeAllHistory?: boolean }) => {
      const shouldLoadAll = Boolean(options?.includeAllHistory || isFullHistoryLoadedRef.current);
      if (!options?.silent) setIsLoading(true);
      try {
        const [movRes, ruleRes, countRes, posRes, planRes] = await Promise.all([
          fetchWarehouseStockMovementsFromSupabase({
            includeAllHistory: shouldLoadAll,
            daysBack: DEFAULT_INVENTORY_HISTORY_DAYS,
          }),
          fetchWarehouseMinStockRulesFromSupabase(),
          fetchDailyStockCountsFromSheet(coreSpreadsheetId, {
            includeAllHistory: shouldLoadAll,
            daysBack: DEFAULT_INVENTORY_HISTORY_DAYS,
          }).catch(() => null),
          fetchWarehouseSalesFromSheet(coreSpreadsheetId, {
            includeAllHistory: shouldLoadAll,
            daysBack: DEFAULT_INVENTORY_HISTORY_DAYS,
          }).catch(() => null),
          fetchAllDeliveryPlansFromSheet(onlineOpsSpreadsheetId, {
            includeAllHistory: shouldLoadAll,
            daysBack: DEFAULT_INVENTORY_HISTORY_DAYS,
          }).catch(() => null),
        ]);

        setMovements(movRes.movements);
        setMinStockRules(ruleRes.rules);
        setDbTablesMissing(movRes.tableMissing || ruleRes.tableMissing);
        if (Array.isArray(countRes)) setDailyStockCounts(countRes);
        if (Array.isArray(posRes)) setCounterSales(posRes);
        if (Array.isArray(planRes)) setDeliveryPlanRows(planRes);

        if (options?.includeAllHistory) {
          isFullHistoryLoadedRef.current = true;
          setIsFullHistoryLoaded(true);
          onShowToast(
            'success',
            'โหลดประวัติสต๊อคทั้งหมดสำเร็จ',
            `โหลดเอกสารเคลื่อนไหวทั้งหมด ${movRes.movements.length.toLocaleString('th-TH')} รายการแล้ว`
          );
        }
      } catch (err: any) {
        if (!options?.silent) {
          onShowToast(
            'warning',
            'โหลดข้อมูลสต๊อคไม่สมบูรณ์',
            err?.message || 'แสดงข้อมูลล่าสุดที่บันทึกไว้ในเครื่อง'
          );
        }
      } finally {
        if (!options?.silent) setIsLoading(false);
      }
    },
    [coreSpreadsheetId, onlineOpsSpreadsheetId, onShowToast]
  );

  useEffect(() => {
    void loadInventoryData({ silent: false });
  }, [loadInventoryData]);

  // Scoped movements for current warehouse scope
  const scopedMovements = useMemo(
    () =>
      movements.filter((m) => matchesWarehouseScope(m.warehouseId, activeWarehouseScope)),
    [movements, activeWarehouseScope]
  );

  // Pending Sync Queue (Delivery Plans + Sales Orders + Counter Sales + Stock Transfers)
  const pendingQueue = useMemo(
    () =>
      buildWarehousePendingSyncQueue({
        activeWarehouseScope,
        movements,
        orders,
        deliveryPlanRows,
        counterSales,
        transfers,
        warehouses,
        daysBack: isFullHistoryLoaded ? 365 : DEFAULT_INVENTORY_HISTORY_DAYS,
      }),
    [
      activeWarehouseScope,
      movements,
      orders,
      deliveryPlanRows,
      counterSales,
      transfers,
      warehouses,
      isFullHistoryLoaded,
    ]
  );

  // Stock Balances & Reconciliation vs Daily Stock Count
  const stockBalances = useMemo(
    () =>
      computeWarehouseStockBalances({
        activeWarehouseScope,
        products,
        movements,
        dailyStockCounts,
        minStockRules,
      }),
    [activeWarehouseScope, products, movements, dailyStockCounts, minStockRules]
  );

  // Stock Card Entries
  const stockCardEntries = useMemo(
    () =>
      buildWarehouseStockCard({
        activeWarehouseScope,
        movements,
        productKey: selectedStockCardProductKey || undefined,
      }),
    [activeWarehouseScope, movements, selectedStockCardProductKey]
  );

  // KPI Metrics
  const kpi = useMemo(() => {
    let inboundQty = 0;
    let inboundDocs = 0;
    let outboundQty = 0;
    let outboundDocs = 0;
    for (const m of scopedMovements) {
      if (m.status !== 'posted') continue;
      if (m.direction === 'inbound') {
        inboundQty += m.totalQty;
        inboundDocs += 1;
      } else {
        outboundQty += m.totalQty;
        outboundDocs += 1;
      }
    }
    const lowStockCount = stockBalances.filter((r) => r.isBelowMinStock).length;
    const diffCount = stockBalances.filter(
      (r) => r.varianceVsDailyCount !== null && r.varianceVsDailyCount !== 0
    ).length;
    return {
      inboundQty,
      inboundDocs,
      outboundQty,
      outboundDocs,
      pendingQueueCount: pendingQueue.length,
      lowStockCount,
      diffCount,
    };
  }, [scopedMovements, stockBalances, pendingQueue.length]);

  const filteredBalances = useMemo(() => {
    const q = balanceSearch.trim().toLowerCase();
    return stockBalances.filter((row) => {
      if (balanceFilter === 'low_stock' && !row.isBelowMinStock) return false;
      if (
        balanceFilter === 'has_diff' &&
        (row.varianceVsDailyCount === null || row.varianceVsDailyCount === 0)
      ) {
        return false;
      }
      if (!q) return true;
      return (
        row.productName.toLowerCase().includes(q) ||
        String(row.sku || '').toLowerCase().includes(q) ||
        row.activeLots.some((l) => l.toLowerCase().includes(q))
      );
    });
  }, [stockBalances, balanceSearch, balanceFilter]);

  const filteredQueue = useMemo(() => {
    const q = queueSearch.trim().toLowerCase();
    return pendingQueue.filter((item) => {
      if (queueFilter !== 'all' && item.sourceType !== queueFilter) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.referenceCode.toLowerCase().includes(q) ||
        item.counterpartyName.toLowerCase().includes(q) ||
        item.items.some((it) => it.productName.toLowerCase().includes(q))
      );
    });
  }, [pendingQueue, queueFilter, queueSearch]);

  const activeLedgerDirection = activeSubTab === 'inbound' ? 'inbound' : 'outbound';
  const filteredLedgerMovements = useMemo(() => {
    if (activeSubTab !== 'inbound' && activeSubTab !== 'outbound') return [];
    const q = ledgerSearch.trim().toLowerCase();
    return scopedMovements.filter((m) => {
      if (m.direction !== activeLedgerDirection) return false;
      if (!showVoidedDocs && m.status === 'voided') return false;
      if (ledgerTypeFilter !== 'all' && m.movementType !== ledgerTypeFilter) return false;
      if (!q) return true;
      return (
        m.documentNumber.toLowerCase().includes(q) ||
        String(m.counterpartyName || '').toLowerCase().includes(q) ||
        String(m.referenceCode || '').toLowerCase().includes(q) ||
        String(m.vehiclePlate || '').toLowerCase().includes(q) ||
        m.items.some(
          (it) =>
            it.productName.toLowerCase().includes(q) ||
            String(it.lotNumber || '').toLowerCase().includes(q)
        )
      );
    });
  }, [
    activeSubTab,
    scopedMovements,
    activeLedgerDirection,
    showVoidedDocs,
    ledgerTypeFilter,
    ledgerSearch,
  ]);

  const currentWarehouseLabel = useMemo(() => {
    if (!activeWarehouseScope || activeWarehouseScope === ALL_WAREHOUSES_SCOPE) {
      return 'ภาพรวมทุกคลัง';
    }
    const wh = getWarehouseById(warehouses, activeWarehouseScope);
    return wh ? `${wh.name} (${wh.code})` : activeWarehouseScope;
  }, [activeWarehouseScope, warehouses]);

  // Handlers
  const handleSubmitMovement = async (payload: MovementSubmitPayload) => {
    setIsSavingMovement(true);
    try {
      const res = await createWarehouseStockMovement({
        ...payload,
        currentUser,
        existingMovements: movements,
      });
      setMovements(res.nextList);
      if (res.tableMissing) setDbTablesMissing(true);
      setEntryModalDraft(null);
      setJustSavedMovement(res.movement);
      onShowToast(
        'success',
        payload.direction === 'inbound' ? 'บันทึกรับเข้าคลังสำเร็จ' : 'บันทึกจ่ายออกคลังสำเร็จ',
        `เลขที่ ${res.movement.documentNumber} รวม ${res.movement.totalQty.toLocaleString('th-TH')} หน่วย`
      );
    } catch (err: any) {
      onShowToast('error', 'บันทึกไม่สำเร็จ', err?.message || 'กรุณาตรวจสอบรายการสินค้า');
    } finally {
      setIsSavingMovement(false);
    }
  };

  const handleQuickConfirmQueueItem = async (item: WarehousePendingSyncItem) => {
    const allowed = item.direction === 'inbound' ? canInbound : canOutbound;
    if (!allowed) {
      onShowToast('warning', 'ไม่มีสิทธิ์ดำเนินการ', 'บัญชีของคุณยังไม่ได้รับสิทธิ์ยืนยันรายการประเภทนี้');
      return;
    }
    setQuickPostingId(item.id);
    try {
      const res = await createWarehouseStockMovement({
        direction: item.direction,
        movementType: item.suggestedMovementType,
        movementDate: item.date,
        warehouseId: item.warehouseId,
        counterpartyName: item.counterpartyName,
        vehiclePlate: item.vehiclePlate,
        driverName: item.driverName,
        referenceCode: item.referenceCode,
        sourceType: item.sourceType,
        sourceRefKey: item.sourceRefKey,
        items: item.items,
        currentUser,
        existingMovements: movements,
      });
      setMovements(res.nextList);
      if (res.tableMissing) setDbTablesMissing(true);
      setJustSavedMovement(res.movement);
      onShowToast(
        'success',
        'ยืนยันตัด/รับสต๊อคสำเร็จ',
        `${res.movement.documentNumber} · ${item.title}`
      );
    } catch (err: any) {
      onShowToast('error', 'ยืนยันไม่สำเร็จ', err?.message || 'กรุณาลองใหม่');
    } finally {
      setQuickPostingId(null);
    }
  };

  const handleOpenReviewQueueItem = (item: WarehousePendingSyncItem) => {
    setEntryModalDraft({
      direction: item.direction,
      movementType: item.suggestedMovementType,
      movementDate: item.date,
      warehouseId: item.warehouseId,
      counterpartyName: item.counterpartyName,
      vehiclePlate: item.vehiclePlate,
      driverName: item.driverName,
      referenceCode: item.referenceCode,
      sourceType: item.sourceType,
      sourceRefKey: item.sourceRefKey,
      sourceLabel: item.title,
      items: item.items,
    });
  };

  const handleOpenAdjustFromVariance = (row: WarehouseStockBalanceRow) => {
    if (row.varianceVsDailyCount === null || row.varianceVsDailyCount === 0) return;
    const isPositiveDiff = row.varianceVsDailyCount > 0;
    const absQty = Math.abs(row.varianceVsDailyCount);
    const perPallet = getDefaultPerPalletForProduct(row.productName, row.sku);
    const targetWh =
      activeWarehouseScope === ALL_WAREHOUSES_SCOPE ? writeWarehouseId : activeWarehouseScope;
    setEntryModalDraft({
      direction: isPositiveDiff ? 'inbound' : 'outbound',
      movementType: isPositiveDiff ? 'adjust_in' : 'adjust_out',
      movementDate: row.latestDailyCountDate || getTodayYmdLocal(),
      warehouseId: normalizeWarehouseId(targetWh),
      counterpartyName: 'ปรับยอดเทียบผลนับสต๊อครายวัน',
      referenceCode: `ADJ-${row.latestDailyCountDate || getTodayYmdLocal()}`,
      sourceType: 'daily_stock_adjust',
      sourceLabel: `ปรับยอด ${row.productName} ให้ตรงยอดนับจริง (${row.latestDailyCountQty?.toLocaleString('th-TH')} ${row.unit})`,
      items: [
        {
          productId: row.productId,
          sku: row.sku,
          productName: row.productName,
          unit: row.unit,
          pallets: Math.floor(absQty / perPallet),
          perPallet,
          looseQty: absQty % perPallet,
          totalQty: absQty,
        },
      ],
      note: `ปรับยอดระบบ (${row.systemBalance}) ให้ตรงยอดนับจริงวันที่ ${row.latestDailyCountDate || '-'} (${row.latestDailyCountQty})`,
    });
  };

  const handleConfirmVoid = async () => {
    if (!voidTarget) return;
    setIsVoiding(true);
    try {
      const res = await voidWarehouseStockMovement({
        movementId: voidTarget.id,
        reason: voidReason || 'ยกเลิกเอกสารโดยผู้ดูแลคลัง',
        currentUser,
        existingMovements: movements,
      });
      setMovements(res.nextList);
      setVoidTarget(null);
      setVoidReason('');
      setInspectMovement(null);
      onShowToast(
        'info',
        'ยกเลิกเอกสารแล้ว',
        `ยกเลิก ${res.updated.documentNumber} และคืนสถานะสต๊อคเรียบร้อย`
      );
    } catch (err: any) {
      onShowToast('error', 'ยกเลิกไม่สำเร็จ', err?.message || 'กรุณาลองใหม่');
    } finally {
      setIsVoiding(false);
    }
  };

  const handleOpenMinRuleEditor = (row: WarehouseStockBalanceRow) => {
    const targetWh =
      activeWarehouseScope === ALL_WAREHOUSES_SCOPE
        ? writeWarehouseId || DEFAULT_WAREHOUSE_ID
        : normalizeWarehouseId(activeWarehouseScope);
    const existingRule = minStockRules.find(
      (r) => r.warehouseId === targetWh && r.productKey === row.productKey
    );
    setEditingMinRuleRow(row);
    setMinRuleWarehouseId(targetWh);
    setMinRuleQtyInput(existingRule ? String(existingRule.minQty) : '');
    setReorderTargetInput(
      existingRule?.reorderTargetQty ? String(existingRule.reorderTargetQty) : ''
    );
  };

  const handleSaveMinRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMinRuleRow) return;
    setIsSavingMinRule(true);
    try {
      const minQty = Math.max(0, parseInt(minRuleQtyInput.replace(/[^0-9]/g, ''), 10) || 0);
      const reorderTarget = parseInt(reorderTargetInput.replace(/[^0-9]/g, ''), 10) || undefined;
      if (minQty === 0) {
        const ruleId = `${normalizeWarehouseId(minRuleWarehouseId)}::${editingMinRuleRow.productKey}`;
        const nextRules = await removeWarehouseMinStockRule({
          ruleId,
          existingRules: minStockRules,
        });
        setMinStockRules(nextRules);
        onShowToast('info', 'ยกเลิกเกณฑ์ Min Stock แล้ว', editingMinRuleRow.productName);
      } else {
        const res = await saveWarehouseMinStockRule({
          warehouseId: minRuleWarehouseId,
          productName: editingMinRuleRow.productName,
          minQty,
          reorderTargetQty: reorderTarget,
          currentUser,
          existingRules: minStockRules,
        });
        setMinStockRules(res.nextRules);
        if (res.tableMissing) setDbTablesMissing(true);
        onShowToast(
          'success',
          'บันทึกเกณฑ์ Min Stock แล้ว',
          `${editingMinRuleRow.productName} ขั้นต่ำ ${minQty.toLocaleString('th-TH')} ${editingMinRuleRow.unit}`
        );
      }
      setEditingMinRuleRow(null);
    } finally {
      setIsSavingMinRule(false);
    }
  };

  const handleExportExcel = () => {
    try {
      exportWarehouseInventoryToExcel({
        warehouseLabel: currentWarehouseLabel,
        balances: stockBalances,
        movements: scopedMovements,
        stockCard: stockCardEntries,
        warehouses,
      });
      onShowToast('success', 'ส่งออกไฟล์ Excel สำเร็จ', 'สร้างไฟล์ 4 ชีต (สต๊อคคงเหลือ, รับเข้า, จ่ายออก, Stock Card)');
    } catch (err: any) {
      onShowToast('error', 'ส่งออก Excel ไม่สำเร็จ', err?.message || 'กรุณาลองใหม่');
    }
  };

  const handleCopySchemaSql = async () => {
    try {
      await navigator.clipboard.writeText(WAREHOUSE_INVENTORY_SCHEMA_SQL);
      setCopiedSql(true);
      onShowToast('success', 'คัดลอกสคริปต์ SQL แล้ว', 'นำไปวางและกด Run ใน Supabase SQL Editor ได้เลย');
      setTimeout(() => setCopiedSql(false), 3000);
    } catch {
      onShowToast('warning', 'ไม่สามารถคัดลอกอัตโนมัติได้', 'กรุณาลองใหม่อีกครั้ง');
    }
  };

  const handleSwitchTab = (tab: InventorySubTab) => {
    setActiveSubTab(tab);
    setLedgerTypeFilter('all');
  };

  const activeWarehouses = useMemo(
    () => warehouses.filter((w) => w.isActive !== false),
    [warehouses]
  );

  return (
    <div className="space-y-4 pb-20 lg:pb-8">
      {/* =====================================================================
          1. WORKSPACE HEADER + PRIMARY ACTIONS + 14-DAY QUOTA BAR
         ===================================================================== */}
      <div className="bg-white dark:bg-[#0F213B] rounded-2xl border border-slate-200 dark:border-[#1E3658] p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl page-header-icon flex items-center justify-center shrink-0">
              <Layers className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-bold text-[#0F2747] dark:text-slate-100 leading-tight truncate">
                รับเข้า–จ่ายออก & สต๊อคคลังสินค้า (Inbound / Outbound)
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="font-semibold text-[#1D5297] dark:text-blue-300">
                  {currentWarehouseLabel}
                </span>
                <span aria-hidden="true">·</span>
                <span>คุมสต๊อคเรียลไทม์</span>
                <span aria-hidden="true">·</span>
                <span>คิวยืนยันจากระบบเดิม</span>
                <span aria-hidden="true">·</span>
                <span>Stock Card & เทียบยอดนับจริง</span>
              </p>
            </div>
          </div>

          {/* Primary Actions */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {canInbound && (
              <button
                type="button"
                onClick={() =>
                  setEntryModalDraft({
                    direction: 'inbound',
                    movementType: 'factory_in',
                    warehouseId:
                      activeWarehouseScope === ALL_WAREHOUSES_SCOPE
                        ? writeWarehouseId
                        : activeWarehouseScope,
                  })
                }
                className="h-10 sm:h-9 px-3.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <ArrowDownToLine className="w-4 h-4" />
                <span>รับสินค้าเข้า (IN)</span>
              </button>
            )}

            {canOutbound && (
              <button
                type="button"
                onClick={() =>
                  setEntryModalDraft({
                    direction: 'outbound',
                    movementType: 'truck_dispatch',
                    warehouseId:
                      activeWarehouseScope === ALL_WAREHOUSES_SCOPE
                        ? writeWarehouseId
                        : activeWarehouseScope,
                  })
                }
                className="h-10 sm:h-9 px-3.5 rounded-xl bg-[#1D5297] hover:bg-[#12376A] text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <ArrowUpFromLine className="w-4 h-4" />
                <span>จ่ายสินค้าออก (OUT)</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleExportExcel}
              className="h-10 sm:h-9 px-3 rounded-xl border border-slate-200 dark:border-[#1E3658] bg-white dark:bg-[#132744] hover:bg-slate-50 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              title="ส่งออกไฟล์ Excel 4 ชีต (สต๊อคคงเหลือ, รับเข้า, จ่ายออก, Stock Card)"
            >
              <Download className="w-3.5 h-3.5 text-[#1D5297]" />
              <span>ส่งออก Excel</span>
            </button>

            <button
              type="button"
              onClick={() => void loadInventoryData({ silent: false })}
              disabled={isLoading}
              className="h-10 w-10 sm:h-9 sm:w-9 rounded-xl border border-slate-200 dark:border-[#1E3658] bg-white dark:bg-[#132744] hover:bg-slate-50 text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-50"
              title="รีเฟรชข้อมูลสต๊อคและคิวรอยืนยัน"
              aria-label="รีเฟรชข้อมูล"
            >
              <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin text-[#1D5297]' : ''}`} />
            </button>
          </div>
        </div>

        {/* 4-Column KPI Summary Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-3 border-t border-slate-100 dark:border-[#1E3658]">
          <button
            type="button"
            onClick={() => handleSwitchTab('inbound')}
            className="text-left rounded-xl border border-slate-200 dark:border-[#1E3658] bg-slate-50/70 dark:bg-[#132744] hover:border-emerald-300 px-3.5 py-2.5 transition-colors cursor-pointer"
          >
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              รับเข้าคลัง (Inbound)
            </div>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="text-lg sm:text-xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                +{kpi.inboundQty.toLocaleString('th-TH')}
              </span>
              <span className="text-[11px] text-slate-500">หน่วย</span>
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
              {kpi.inboundDocs.toLocaleString('th-TH')} เอกสารรับเข้า
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleSwitchTab('outbound')}
            className="text-left rounded-xl border border-slate-200 dark:border-[#1E3658] bg-slate-50/70 dark:bg-[#132744] hover:border-blue-300 px-3.5 py-2.5 transition-colors cursor-pointer"
          >
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              จ่ายออกคลัง (Outbound)
            </div>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="text-lg sm:text-xl font-bold font-mono tabular-nums text-[#1D5297] dark:text-blue-300">
                -{kpi.outboundQty.toLocaleString('th-TH')}
              </span>
              <span className="text-[11px] text-slate-500">หน่วย</span>
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
              {kpi.outboundDocs.toLocaleString('th-TH')} เอกสารจ่ายออก
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleSwitchTab('queue')}
            className={`text-left rounded-xl border px-3.5 py-2.5 transition-colors cursor-pointer ${
              kpi.pendingQueueCount > 0
                ? 'border-amber-200 bg-amber-50/70 dark:bg-amber-950/30 hover:border-amber-300'
                : 'border-slate-200 dark:border-[#1E3658] bg-slate-50/70 dark:bg-[#132744]'
            }`}
          >
            <div className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
              คิวรอยืนยันตัด/รับสต๊อค
            </div>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span
                className={`text-lg sm:text-xl font-bold font-mono tabular-nums ${
                  kpi.pendingQueueCount > 0
                    ? 'text-amber-700 dark:text-amber-300'
                    : 'text-[#0F2747] dark:text-slate-100'
                }`}
              >
                {kpi.pendingQueueCount.toLocaleString('th-TH')}
              </span>
              <span className="text-[11px] text-slate-500">รายการรอตรวจ</span>
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              แผนจัดส่ง · ออเดอร์ · POS · โอนคลัง
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              handleSwitchTab('balance');
              setBalanceFilter(kpi.lowStockCount > 0 ? 'low_stock' : 'all');
            }}
            className={`text-left rounded-xl border px-3.5 py-2.5 transition-colors cursor-pointer ${
              kpi.lowStockCount > 0
                ? 'border-rose-200 bg-rose-50/70 dark:bg-rose-950/30 hover:border-rose-300'
                : 'border-slate-200 dark:border-[#1E3658] bg-slate-50/70 dark:bg-[#132744]'
            }`}
          >
            <div className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
              แจ้งเตือนต่ำกว่าเกณฑ์ Min Stock
            </div>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span
                className={`text-lg sm:text-xl font-bold font-mono tabular-nums ${
                  kpi.lowStockCount > 0
                    ? 'text-rose-700 dark:text-rose-300'
                    : 'text-emerald-700 dark:text-emerald-400'
                }`}
              >
                {kpi.lowStockCount.toLocaleString('th-TH')}
              </span>
              <span className="text-[11px] text-slate-500">
                {kpi.lowStockCount > 0 ? 'สินค้าใกล้หมด' : 'สถานะปกติ'}
              </span>
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
              ต่างจากยอดนับจริง {kpi.diffCount} สินค้า
            </div>
          </button>
        </div>

        {/* 14-Day Free-Tier Quota Strip + Optional SQL Notice */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-[#1E3658] text-xs">
          {!isFullHistoryLoaded ? (
            <div className="flex flex-wrap items-center gap-2 text-slate-600 dark:text-slate-300">
              <span>
                กำลังแสดงความเคลื่อนไหว <strong className="text-[#0F2747] dark:text-white">14 วันล่าสุด</strong> (โหมดประหยัดโควต้า)
              </span>
              <button
                type="button"
                onClick={() => void loadInventoryData({ silent: false, includeAllHistory: true })}
                disabled={isLoading}
                className="inline-flex items-center gap-1 rounded-lg bg-[#1D5297] hover:bg-[#12376A] disabled:opacity-50 px-2.5 py-1 text-[11px] font-semibold text-white transition-colors cursor-pointer whitespace-nowrap"
              >
                <History className="w-3.5 h-3.5" />
                <span>{isLoading ? 'กำลังโหลด...' : 'โหลดประวัติทั้งหมด'}</span>
              </button>
            </div>
          ) : (
            <div className="text-slate-500 dark:text-slate-400">
              แสดงข้อมูลประวัติทั้งหมด ({scopedMovements.length.toLocaleString('th-TH')} เอกสารในขอบเขตคลังนี้)
            </div>
          )}

          {dbTablesMissing && (
            <div className="flex flex-wrap items-center gap-2 text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-lg px-2.5 py-1">
              <Database className="w-3.5 h-3.5 shrink-0" />
              <span className="text-[11px]">
                ยังไม่พบตารางสต๊อคบน Supabase (กำลังบันทึกในเครื่องชั่วคราว)
              </span>
              <button
                type="button"
                onClick={() => void handleCopySchemaSql()}
                className="inline-flex items-center gap-1 rounded-md bg-amber-700 hover:bg-amber-800 px-2 py-0.5 text-[11px] font-semibold text-white cursor-pointer whitespace-nowrap"
              >
                {copiedSql ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                <span>{copiedSql ? 'คัดลอก SQL แล้ว' : 'คัดลอก SQL สร้างตาราง'}</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* =====================================================================
          2. SEGMENTED SUB-TAB BAR (5 VIEWS)
         ===================================================================== */}
      <div className="bg-slate-100/90 dark:bg-[#132744] p-1 rounded-xl border border-slate-200/80 dark:border-[#1E3658] flex items-center gap-1 overflow-x-auto">
        {(
          [
            {
              id: 'balance',
              label: 'สต๊อคคงเหลือ',
              count: stockBalances.length,
              icon: Package,
            },
            {
              id: 'queue',
              label: 'คิวรอยืนยัน',
              count: pendingQueue.length,
              icon: Inbox,
              highlight: pendingQueue.length > 0,
            },
            {
              id: 'inbound',
              label: 'รายการรับเข้า (IN)',
              count: kpi.inboundDocs,
              icon: ArrowDownToLine,
            },
            {
              id: 'outbound',
              label: 'รายการจ่ายออก (OUT)',
              count: kpi.outboundDocs,
              icon: ArrowUpFromLine,
            },
            {
              id: 'stock_card',
              label: 'Stock Card',
              count: stockCardEntries.length,
              icon: BookOpen,
            },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeSubTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => handleSwitchTab(tab.id)}
              className={`h-9 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-white dark:bg-[#0F213B] text-[#12376A] dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{tab.label}</span>
              <span
                className={`font-mono text-[11px] tabular-nums ${
                  'highlight' in tab && tab.highlight
                    ? 'text-amber-700 font-bold'
                    : 'text-slate-400'
                }`}
              >
                ({tab.count})
              </span>
            </button>
          );
        })}
      </div>

      {/* =====================================================================
          TAB 1: STOCK BALANCE & DAILY COUNT RECONCILIATION + MIN STOCK ALERTS
         ===================================================================== */}
      {activeSubTab === 'balance' && (
        <div className="bg-white dark:bg-[#0F213B] rounded-2xl border border-slate-200 dark:border-[#1E3658] overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-[#1E3658] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={balanceSearch}
                onChange={(e) => setBalanceSearch(e.target.value)}
                placeholder="ค้นหาชื่อสินค้า, SKU หรือเลขล็อต..."
                className="w-full h-9 pl-9 pr-3 rounded-xl border border-slate-200 dark:border-[#1E3658] bg-slate-50 dark:bg-[#132744] text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:bg-white focus:border-[#1D5297]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: `ทั้งหมด (${stockBalances.length})` },
                  { id: 'low_stock', label: `ต่ำกว่าเกณฑ์ Min (${kpi.lowStockCount})` },
                  { id: 'has_diff', label: `มีส่วนต่างนับจริง (${kpi.diffCount})` },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setBalanceFilter(f.id)}
                  className={`h-8 px-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    balanceFilter === f.id
                      ? 'bg-[#1D5297] text-white'
                      : 'bg-slate-100 dark:bg-[#132744] text-slate-600 dark:text-slate-300 hover:bg-slate-200/70'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 dark:bg-[#132744] border-b border-slate-200 dark:border-[#1E3658] text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  <th className="py-2.5 px-4">สินค้า / ล็อต</th>
                  <th className="py-2.5 px-3 text-right">รับเข้า (+)</th>
                  <th className="py-2.5 px-3 text-right">จ่ายออก (-)</th>
                  <th className="py-2.5 px-3 text-right">คงเหลือระบบ</th>
                  <th className="py-2.5 px-3 text-right">ยอดนับจริงล่าสุด</th>
                  <th className="py-2.5 px-3 text-right">ส่วนต่าง</th>
                  <th className="py-2.5 px-3 text-right">เกณฑ์ Min Stock</th>
                  <th className="py-2.5 px-4 text-right">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-[#1E3658] text-xs">
                {filteredBalances.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-slate-500">
                      ไม่พบรายการสินค้าที่ตรงเงื่อนไข
                    </td>
                  </tr>
                ) : (
                  filteredBalances.map((row) => {
                    const hasDiff =
                      row.varianceVsDailyCount !== null && row.varianceVsDailyCount !== 0;
                    return (
                      <tr
                        key={row.productKey}
                        className={`hover:bg-blue-50/35 dark:hover:bg-[#162E50] transition-colors ${
                          row.isBelowMinStock ? 'bg-rose-50/40 dark:bg-rose-950/15' : ''
                        }`}
                      >
                        <td className="py-2.5 px-4">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedStockCardProductKey(row.productKey);
                              setActiveSubTab('stock_card');
                            }}
                            className="text-left group cursor-pointer"
                          >
                            <div className="font-semibold text-[#0F2747] dark:text-slate-100 group-hover:text-[#1D5297] group-hover:underline">
                              {row.productName}
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-1.5">
                              <span>{row.unit}</span>
                              {row.sku && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono">{row.sku}</span>
                                </>
                              )}
                              {row.activeLots.length > 0 && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-[#1D5297] font-mono">
                                    Lot: {row.activeLots.slice(0, 2).join(', ')}
                                  </span>
                                </>
                              )}
                            </div>
                          </button>
                        </td>

                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                          {row.inboundQty > 0 ? `+${row.inboundQty.toLocaleString('th-TH')}` : '0'}
                        </td>

                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {row.outboundQty > 0 ? `-${row.outboundQty.toLocaleString('th-TH')}` : '0'}
                        </td>

                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-[#0F2747] dark:text-white">
                          {row.systemBalance.toLocaleString('th-TH')}
                        </td>

                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {row.latestDailyCountQty !== null ? (
                            <div>
                              <div className="font-semibold text-slate-800 dark:text-slate-200">
                                {row.latestDailyCountQty.toLocaleString('th-TH')}
                              </div>
                              <div className="text-[10px] text-slate-400">
                                {row.latestDailyCountDate}
                              </div>
                            </div>
                          ) : (
                            <span className="text-slate-400">-</span>
                          )}
                        </td>

                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {row.varianceVsDailyCount === null ? (
                            <span className="text-slate-400">-</span>
                          ) : row.varianceVsDailyCount === 0 ? (
                            <span className="text-emerald-700 font-semibold">ตรงกัน (0)</span>
                          ) : (
                            <span
                              className={`font-bold ${
                                row.varianceVsDailyCount > 0 ? 'text-blue-700' : 'text-rose-700'
                              }`}
                            >
                              {row.varianceVsDailyCount > 0
                                ? `+${row.varianceVsDailyCount.toLocaleString('th-TH')}`
                                : row.varianceVsDailyCount.toLocaleString('th-TH')}
                            </span>
                          )}
                        </td>

                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {row.minStockQty !== null ? (
                            <div>
                              <div
                                className={`font-semibold ${
                                  row.isBelowMinStock
                                    ? 'text-rose-700 dark:text-rose-300'
                                    : 'text-slate-700 dark:text-slate-200'
                                }`}
                              >
                                {row.minStockQty.toLocaleString('th-TH')}
                              </div>
                              {row.isBelowMinStock && (
                                <div className="text-[10px] font-sans font-semibold text-rose-600">
                                  ต่ำกว่าเกณฑ์ {row.shortageToMin.toLocaleString('th-TH')}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-400 font-sans text-[11px]">ยังไม่ตั้ง</span>
                          )}
                        </td>

                        <td className="py-2.5 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedStockCardProductKey(row.productKey);
                                setActiveSubTab('stock_card');
                              }}
                              className="h-7 px-2 rounded-lg border border-slate-200 dark:border-[#1E3658] bg-white dark:bg-[#132744] hover:bg-slate-50 text-[11px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                            >
                              Stock Card
                            </button>

                            {canManage && (
                              <button
                                type="button"
                                onClick={() => handleOpenMinRuleEditor(row)}
                                className="h-7 px-2 rounded-lg border border-slate-200 dark:border-[#1E3658] bg-white dark:bg-[#132744] hover:bg-slate-50 text-[11px] font-semibold text-[#1D5297] cursor-pointer"
                                title="ตั้งค่าเกณฑ์แจ้งเตือน Min Stock รายคลัง"
                              >
                                ตั้ง Min
                              </button>
                            )}

                            {canManage && hasDiff && (
                              <button
                                type="button"
                                onClick={() => handleOpenAdjustFromVariance(row)}
                                className="h-7 px-2 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-200 text-[11px] font-semibold text-amber-800 inline-flex items-center gap-1 cursor-pointer"
                                title="สร้างใบปรับยอดให้ตรงกับผลนับสต๊อครายวันล่าสุด"
                              >
                                <Scale className="w-3 h-3" />
                                <span>ปรับยอด</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* =====================================================================
          TAB 2: PENDING CONFIRMATION SYNC QUEUE
         ===================================================================== */}
      {activeSubTab === 'queue' && (
        <div className="bg-white dark:bg-[#0F213B] rounded-2xl border border-slate-200 dark:border-[#1E3658] overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-[#1E3658] space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-[#0F2747] dark:text-slate-100">
                  คิวรอยืนยันตัด/รับสต๊อคจากระบบเดิม ({filteredQueue.length} รายการ)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  ดึงรายการจากแผนจัดส่ง ออเดอร์ขาย ขายหน้าโกดัง และใบโอนคลังที่ยังไม่ถูกบันทึกสต๊อค กดตรวจแก้จำนวนจริงได้ก่อนยืนยัน
                </p>
              </div>
              <div className="relative w-full sm:w-64">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={queueSearch}
                  onChange={(e) => setQueueSearch(e.target.value)}
                  placeholder="ค้นหาสายรถ, เลขออเดอร์, สินค้า..."
                  className="w-full h-9 pl-9 pr-3 rounded-xl border border-slate-200 dark:border-[#1E3658] bg-slate-50 dark:bg-[#132744] text-xs"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: `ทั้งหมด (${pendingQueue.length})` },
                  {
                    id: 'delivery_plan',
                    label: `แผนจัดส่ง (${pendingQueue.filter((q) => q.sourceType === 'delivery_plan').length})`,
                  },
                  {
                    id: 'sales_order',
                    label: `ออเดอร์ขาย (${pendingQueue.filter((q) => q.sourceType === 'sales_order').length})`,
                  },
                  {
                    id: 'counter_sale',
                    label: `ขายหน้าโกดัง (${pendingQueue.filter((q) => q.sourceType === 'counter_sale').length})`,
                  },
                  {
                    id: 'stock_transfer',
                    label: `โอนระหว่างคลัง (${pendingQueue.filter((q) => q.sourceType === 'stock_transfer').length})`,
                  },
                ] as const
              ).map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setQueueFilter(chip.id)}
                  className={`h-8 px-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    queueFilter === chip.id
                      ? 'bg-[#1D5297] text-white'
                      : 'bg-slate-100 dark:bg-[#132744] text-slate-600 dark:text-slate-300 hover:bg-slate-200/70'
                  }`}
                >
                  {chip.label}
                </button>
              ))}
            </div>
          </div>

          {filteredQueue.length === 0 ? (
            <div className="py-12 px-4 text-center space-y-2">
              <CheckCircle2 className="w-9 h-9 text-emerald-600 mx-auto" />
              <div className="text-sm font-bold text-[#0F2747] dark:text-slate-100">
                ไม่มีรายการค้างยืนยันในขณะนี้
              </div>
              <p className="text-xs text-slate-500">
                แผนจัดส่ง ออเดอร์ ขายหน้าโกดัง และใบโอนคลังในช่วงเวลานี้ถูกยืนยันสต๊อคครบถ้วนแล้ว
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-[#1E3658]">
              {filteredQueue.map((item) => {
                const whName = getWarehouseById(warehouses, item.warehouseId)?.name || item.warehouseId;
                const isIn = item.direction === 'inbound';
                const canAct = isIn ? canInbound : canOutbound;
                const isPosting = quickPostingId === item.id;
                return (
                  <div
                    key={item.id}
                    className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-[#162E50] transition-colors"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                        <span
                          className={`font-bold ${
                            isIn ? 'text-emerald-700 dark:text-emerald-400' : 'text-[#1D5297] dark:text-blue-300'
                          }`}
                        >
                          {isIn ? 'รับเข้า (IN)' : 'จ่ายออก (OUT)'}
                        </span>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                          {item.date}
                        </span>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span className="text-slate-600 dark:text-slate-300">
                          {getSourceTypeLabel(item.sourceType)}
                        </span>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span className="text-slate-500">{whName}</span>
                      </div>

                      <div className="text-sm font-bold text-[#0F2747] dark:text-slate-100">
                        {item.title}
                      </div>

                      <div className="text-xs text-slate-600 dark:text-slate-300 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span>{item.subtitle}</span>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span className="font-mono font-bold text-[#0F2747] dark:text-white">
                          รวม {item.totalQty.toLocaleString('th-TH')} หน่วย
                        </span>
                      </div>

                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {item.items
                          .slice(0, 4)
                          .map((it) => `${it.productName} × ${it.totalQty.toLocaleString('th-TH')}`)
                          .join('  |  ')}
                        {item.items.length > 4 ? `  +${item.items.length - 4} รายการ` : ''}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleOpenReviewQueueItem(item)}
                        disabled={!canAct || isPosting}
                        className="h-9 px-3 rounded-xl border border-slate-300 dark:border-[#1E3658] bg-white dark:bg-[#132744] hover:bg-slate-50 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5 text-[#1D5297]" />
                        <span>ตรวจและแก้ยอด</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleQuickConfirmQueueItem(item)}
                        disabled={!canAct || isPosting}
                        className={`h-9 px-3.5 rounded-xl text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap transition-colors ${
                          isIn
                            ? 'bg-emerald-700 hover:bg-emerald-800'
                            : 'bg-[#1D5297] hover:bg-[#12376A]'
                        }`}
                      >
                        {isPosting ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <ClipboardCheck className="w-3.5 h-3.5" />
                        )}
                        <span>{isIn ? 'ยืนยันรับเข้าทันที' : 'ยืนยันตัดสต๊อคทันที'}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* =====================================================================
          TAB 3 & 4: INBOUND / OUTBOUND DOCUMENT LEDGER
         ===================================================================== */}
      {(activeSubTab === 'inbound' || activeSubTab === 'outbound') && (
        <div className="bg-white dark:bg-[#0F213B] rounded-2xl border border-slate-200 dark:border-[#1E3658] overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-[#1E3658] flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 flex-1">
              <div className="relative flex-1 min-w-[200px] max-w-xs">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={ledgerSearch}
                  onChange={(e) => setLedgerSearch(e.target.value)}
                  placeholder="ค้นหาเลขเอกสาร, คู่ค้า, ทะเบียนรถ, ล็อต..."
                  className="w-full h-9 pl-9 pr-3 rounded-xl border border-slate-200 dark:border-[#1E3658] bg-slate-50 dark:bg-[#132744] text-xs"
                />
              </div>

              <select
                value={ledgerTypeFilter}
                onChange={(e) => setLedgerTypeFilter(e.target.value)}
                className="h-9 px-3 rounded-xl border border-slate-200 dark:border-[#1E3658] bg-white dark:bg-[#132744] text-xs font-medium"
              >
                <option value="all">ทุกประเภท</option>
                {(activeSubTab === 'inbound' ? INBOUND_TYPE_OPTIONS : OUTBOUND_TYPE_OPTIONS).map(
                  (opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.shortLabel}
                    </option>
                  )
                )}
              </select>

              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none ml-1">
                <input
                  type="checkbox"
                  checked={showVoidedDocs}
                  onChange={(e) => setShowVoidedDocs(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>แสดงเอกสารที่ยกเลิก</span>
              </label>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 dark:bg-[#132744] border-b border-slate-200 dark:border-[#1E3658] text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  <th className="py-2.5 px-4">เลขเอกสาร / วันที่</th>
                  <th className="py-2.5 px-3">ประเภท / คลัง</th>
                  <th className="py-2.5 px-3">
                    {activeSubTab === 'inbound' ? 'ผู้ส่ง / แหล่งที่มา' : 'ปลายทาง / ทะเบียนรถ'}
                  </th>
                  <th className="py-2.5 px-3">รายการสินค้า</th>
                  <th className="py-2.5 px-3 text-right">รวมจำนวน</th>
                  <th className="py-2.5 px-3">ผู้บันทึก</th>
                  <th className="py-2.5 px-4 text-right">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-[#1E3658] text-xs">
                {filteredLedgerMovements.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-slate-500">
                      ยังไม่มีเอกสาร{activeSubTab === 'inbound' ? 'รับสินค้าเข้าคลัง' : 'จ่ายสินค้าออกคลัง'}ในช่วงเวลานี้
                    </td>
                  </tr>
                ) : (
                  filteredLedgerMovements.map((mov) => {
                    const whName = getWarehouseById(warehouses, mov.warehouseId)?.name || mov.warehouseId;
                    const typeMeta = getMovementTypeMeta(mov.movementType);
                    const isVoided = mov.status === 'voided';
                    return (
                      <tr
                        key={mov.id}
                        className={`hover:bg-blue-50/35 dark:hover:bg-[#162E50] transition-colors ${
                          isVoided ? 'opacity-55 bg-slate-50/70' : ''
                        }`}
                      >
                        <td className="py-2.5 px-4 whitespace-nowrap">
                          <div className="font-mono font-bold text-[#0F2747] dark:text-slate-100">
                            {mov.documentNumber}
                            {isVoided && (
                              <span className="ml-1.5 font-sans text-[10px] text-rose-600">
                                (ยกเลิก)
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                            {mov.movementDate}
                          </div>
                        </td>

                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-slate-800 dark:text-slate-200">
                            {typeMeta.shortLabel}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {whName} · {getSourceTypeLabel(mov.sourceType)}
                          </div>
                        </td>

                        <td className="py-2.5 px-3">
                          <div className="font-medium text-slate-800 dark:text-slate-200">
                            {mov.counterpartyName || '-'}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono mt-0.5">
                            {[mov.vehiclePlate, mov.referenceCode].filter(Boolean).join(' · ') || '-'}
                          </div>
                        </td>

                        <td className="py-2.5 px-3 max-w-[260px]">
                          <div className="truncate text-slate-800 dark:text-slate-200">
                            {mov.items
                              .slice(0, 2)
                              .map((it) => `${it.productName} (${it.totalQty.toLocaleString('th-TH')})`)
                              .join(', ')}
                            {mov.items.length > 2 ? ` +${mov.items.length - 2}` : ''}
                          </div>
                          {mov.photoUrls && mov.photoUrls.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setLightboxUrl(mov.photoUrls![0])}
                              className="text-[11px] text-[#1D5297] hover:underline inline-flex items-center gap-1 mt-0.5 cursor-pointer"
                            >
                              <ImageIcon className="w-3 h-3" />
                              <span>รูปหลักฐาน ({mov.photoUrls.length})</span>
                            </button>
                          )}
                        </td>

                        <td
                          className={`py-2.5 px-3 text-right font-mono tabular-nums font-bold ${
                            mov.direction === 'inbound'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-[#1D5297] dark:text-blue-300'
                          }`}
                        >
                          {mov.direction === 'inbound' ? '+' : '-'}
                          {mov.totalQty.toLocaleString('th-TH')}
                        </td>

                        <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                          {mov.createdBy}
                        </td>

                        <td className="py-2.5 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setInspectMovement(mov)}
                              className="h-7 px-2 rounded-lg border border-slate-200 dark:border-[#1E3658] bg-white dark:bg-[#132744] hover:bg-slate-50 text-[11px] font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
                              title="ดูรายละเอียด"
                            >
                              <Eye className="w-3 h-3" />
                              <span>ดู</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => printInventoryVoucher(mov, warehouses)}
                              className="h-7 px-2 rounded-lg border border-slate-200 dark:border-[#1E3658] bg-white dark:bg-[#132744] hover:bg-slate-50 text-[11px] font-semibold text-[#1D5297] inline-flex items-center gap-1 cursor-pointer"
                              title="พิมพ์ใบรับเข้า/ใบเบิกจ่าย A4"
                            >
                              <Printer className="w-3 h-3" />
                              <span>พิมพ์</span>
                            </button>

                            {canManage && !isVoided && (
                              <button
                                type="button"
                                onClick={() => {
                                  setVoidTarget(mov);
                                  setVoidReason('');
                                }}
                                className="h-7 px-2 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-[11px] font-semibold text-rose-700 cursor-pointer"
                                title="ยกเลิกเอกสาร"
                              >
                                ยกเลิก
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* =====================================================================
          TAB 5: STOCK CARD (CHRONOLOGICAL RUNNING BALANCE LEDGER)
         ===================================================================== */}
      {activeSubTab === 'stock_card' && (
        <div className="bg-white dark:bg-[#0F213B] rounded-2xl border border-slate-200 dark:border-[#1E3658] overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-[#1E3658] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-[#0F2747] dark:text-slate-100">
                สมุดคุมสต๊อค (Stock Card · Running Balance)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                เลือกสินค้าเพื่อติดตามยอดเข้า–ออกและยอดคงเหลือสะสมทีละรายการใน {currentWarehouseLabel}
              </p>
            </div>

            <div className="flex items-center gap-2">
              <select
                value={selectedStockCardProductKey}
                onChange={(e) => setSelectedStockCardProductKey(e.target.value)}
                className="h-9 px-3 rounded-xl border border-slate-300 dark:border-[#1E3658] bg-white dark:bg-[#132744] text-xs font-semibold text-slate-800 dark:text-slate-100 min-w-[220px]"
              >
                <option value="">ทุกสินค้า ({stockCardEntries.length} ความเคลื่อนไหว)</option>
                {stockBalances.map((row) => (
                  <option key={row.productKey} value={row.productKey}>
                    {row.productName} (คงเหลือ {row.systemBalance.toLocaleString('th-TH')} {row.unit})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 dark:bg-[#132744] border-b border-slate-200 dark:border-[#1E3658] text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  <th className="py-2.5 px-4">วันที่ / เอกสาร</th>
                  <th className="py-2.5 px-3">สินค้า / ล็อต</th>
                  <th className="py-2.5 px-3">ประเภท / คู่ค้า</th>
                  <th className="py-2.5 px-3 text-right">รับเข้า (+)</th>
                  <th className="py-2.5 px-3 text-right">จ่ายออก (-)</th>
                  <th className="py-2.5 px-3 text-right">คงเหลือสะสม</th>
                  <th className="py-2.5 px-4">ผู้บันทึก</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-[#1E3658] text-xs">
                {stockCardEntries.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-slate-500">
                      ยังไม่มีประวัติเคลื่อนไหว Stock Card สำหรับเงื่อนไขที่เลือก
                    </td>
                  </tr>
                ) : (
                  stockCardEntries.map((entry) => (
                    <tr
                      key={entry.entryId}
                      className="hover:bg-blue-50/35 dark:hover:bg-[#162E50] transition-colors"
                    >
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <div className="font-mono font-semibold text-[#0F2747] dark:text-slate-100">
                          {entry.movementDate}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {entry.documentNumber}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-slate-800 dark:text-slate-200">
                          {entry.productName}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {entry.pallets > 0
                            ? `${entry.pallets}×${entry.perPallet}${entry.looseQty > 0 ? `+${entry.looseQty}` : ''}`
                            : entry.looseQty > 0
                            ? `เศษ ${entry.looseQty}`
                            : ''}
                          {entry.lotNumber ? ` · Lot: ${entry.lotNumber}` : ''}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-medium text-slate-700 dark:text-slate-200">
                          {getMovementTypeMeta(entry.movementType).shortLabel}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {[entry.counterpartyName, entry.vehiclePlate, entry.referenceCode]
                            .filter(Boolean)
                            .join(' · ') || '-'}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                        {entry.inQty > 0 ? `+${entry.inQty.toLocaleString('th-TH')}` : '-'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-rose-700 dark:text-rose-400">
                        {entry.outQty > 0 ? `-${entry.outQty.toLocaleString('th-TH')}` : '-'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-[#0F2747] dark:text-white">
                        {entry.runningBalance.toLocaleString('th-TH')}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {entry.createdBy}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* =====================================================================
          MODALS: ENTRY / DETAIL / SAVE SUCCESS / VOID / MIN STOCK / LIGHTBOX
         ===================================================================== */}
      <WarehouseMovementEntryModal
        isOpen={Boolean(entryModalDraft)}
        initialDraft={entryModalDraft}
        warehouses={warehouses}
        defaultWarehouseId={writeWarehouseId || DEFAULT_WAREHOUSE_ID}
        canSwitchAll={canSwitchAll}
        products={products}
        fleetVehicles={fleetVehicles}
        currentUser={currentUser}
        isSaving={isSavingMovement}
        onClose={() => setEntryModalDraft(null)}
        onSubmit={handleSubmitMovement}
        onShowToast={onShowToast}
      />

      {/* Save Success Confirmation Popup with Direct Print CTA */}
      {justSavedMovement && (
        <div
          className="fixed inset-0 lg:left-[var(--app-sidebar-width,0px)] lg:w-[calc(100vw-var(--app-sidebar-width,0px))] z-[3600] bg-slate-900/45 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setJustSavedMovement(null);
          }}
        >
          <div className="bg-white dark:bg-[#0F213B] border border-slate-200 dark:border-[#1E3658] rounded-2xl shadow-xl p-6 w-fit min-w-[min(100%,320px)] max-w-[min(100%,440px)] text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <h3 className="text-base font-bold text-[#0F2747] dark:text-white">
                {justSavedMovement.direction === 'inbound'
                  ? 'บันทึกรับสินค้าเข้าคลังเรียบร้อย'
                  : 'บันทึกจ่ายสินค้าออกคลังเรียบร้อย'}
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-300 font-mono">
                {justSavedMovement.documentNumber} · รวม{' '}
                {justSavedMovement.totalQty.toLocaleString('th-TH')} หน่วย (
                {justSavedMovement.items.length} รายการ)
              </p>
              <p className="text-[11px] text-slate-400">
                {new Date(justSavedMovement.createdAt).toLocaleString('th-TH')}
              </p>
            </div>
            <div className="flex items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => printInventoryVoucher(justSavedMovement, warehouses)}
                className="h-10 px-4 rounded-xl bg-[#1D5297] hover:bg-[#12376A] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Printer className="w-4 h-4" />
                <span>
                  {justSavedMovement.direction === 'inbound' ? 'พิมพ์ใบรับเข้า (GRN)' : 'พิมพ์ใบเบิกจ่าย (GI)'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setJustSavedMovement(null)}
                className="h-10 px-4 rounded-xl border border-slate-300 dark:border-[#1E3658] bg-white dark:bg-[#132744] hover:bg-slate-50 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap"
              >
                ปิดหน้าต่าง
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Inspect Voucher Detail Modal */}
      {inspectMovement && (
        <div
          className="fixed inset-0 lg:left-[var(--app-sidebar-width,0px)] lg:w-[calc(100vw-var(--app-sidebar-width,0px))] z-[3550] bg-slate-900/45 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setInspectMovement(null);
          }}
        >
          <div className="bg-white dark:bg-[#0F213B] border border-slate-200 dark:border-[#1E3658] rounded-2xl shadow-xl w-full max-w-2xl max-h-[88vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-[#1E3658] flex items-center justify-between gap-2 bg-slate-50/70 dark:bg-[#132744]">
              <div>
                <h3 className="text-base font-bold text-[#0F2747] dark:text-white font-mono">
                  {inspectMovement.documentNumber}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {getMovementTypeMeta(inspectMovement.movementType).label} · {inspectMovement.movementDate}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectMovement(null)}
                className="w-8 h-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-2.5 bg-slate-50 dark:bg-[#132744] rounded-xl p-3 border border-slate-200/80 dark:border-[#1E3658]">
                <div>
                  <span className="text-slate-500">คลังสินค้า: </span>
                  <strong className="text-slate-900 dark:text-white">
                    {getWarehouseById(warehouses, inspectMovement.warehouseId)?.name ||
                      inspectMovement.warehouseId}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500">คู่ค้า/สายรถ: </span>
                  <strong className="text-slate-900 dark:text-white">
                    {inspectMovement.counterpartyName || '-'}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500">ทะเบียนรถ: </span>
                  <strong className="font-mono text-slate-900 dark:text-white">
                    {inspectMovement.vehiclePlate || '-'}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500">เลขอ้างอิง: </span>
                  <strong className="font-mono text-slate-900 dark:text-white">
                    {inspectMovement.referenceCode || '-'}
                  </strong>
                </div>
              </div>

              <div className="border border-slate-200 dark:border-[#1E3658] rounded-xl overflow-hidden">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-[#132744] border-b border-slate-200 dark:border-[#1E3658] text-[11px]">
                      <th className="py-2 px-3">สินค้า / ล็อต</th>
                      <th className="py-2 px-3 text-center">พาเลท + เศษ</th>
                      <th className="py-2 px-3 text-right">รวม</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-[#1E3658]">
                    {inspectMovement.items.map((it, idx) => (
                      <tr key={idx}>
                        <td className="py-2 px-3">
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {it.productName}
                          </div>
                          {(it.lotNumber || it.mfgDate || it.expDate) && (
                            <div className="text-[11px] font-mono text-[#1D5297]">
                              {[
                                it.lotNumber ? `Lot: ${it.lotNumber}` : '',
                                it.mfgDate ? `MFG: ${it.mfgDate}` : '',
                                it.expDate ? `EXP: ${it.expDate}` : '',
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </div>
                          )}
                        </td>
                        <td className="py-2 px-3 text-center font-mono">
                          {it.pallets > 0
                            ? `${it.pallets}×${it.perPallet}${it.looseQty > 0 ? `+${it.looseQty}` : ''}`
                            : `เศษ ${it.looseQty}`}
                        </td>
                        <td className="py-2 px-3 text-right font-mono font-bold">
                          {it.totalQty.toLocaleString('th-TH')} {it.unit}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {inspectMovement.note && (
                <div className="text-slate-600 dark:text-slate-300">
                  <strong>หมายเหตุ: </strong>
                  {inspectMovement.note}
                </div>
              )}

              {inspectMovement.photoUrls && inspectMovement.photoUrls.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {inspectMovement.photoUrls.map((url, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setLightboxUrl(url)}
                      className="w-20 h-20 rounded-xl overflow-hidden border border-slate-200 cursor-pointer"
                    >
                      <img
                        src={getDriveImageDisplayUrl(url, 320)}
                        alt={`หลักฐาน ${idx + 1}`}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-[#1E3658] flex items-center justify-end gap-2 bg-slate-50/70 dark:bg-[#132744]">
              <button
                type="button"
                onClick={() => printInventoryVoucher(inspectMovement, warehouses)}
                className="h-9 px-4 rounded-xl bg-[#1D5297] hover:bg-[#12376A] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>พิมพ์เอกสาร A4</span>
              </button>
              <button
                type="button"
                onClick={() => setInspectMovement(null)}
                className="h-9 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                ปิด
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Void Confirmation Modal */}
      {voidTarget && (
        <div
          className="fixed inset-0 lg:left-[var(--app-sidebar-width,0px)] lg:w-[calc(100vw-var(--app-sidebar-width,0px))] z-[3650] bg-slate-900/50 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isVoiding) setVoidTarget(null);
          }}
        >
          <div className="bg-white dark:bg-[#0F213B] border border-slate-200 dark:border-[#1E3658] rounded-2xl shadow-xl p-5 w-full max-w-md space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 flex items-center justify-center shrink-0">
                <XCircle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-[#0F2747] dark:text-white">
                  ยืนยันยกเลิกเอกสาร {voidTarget.documentNumber}
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  เมื่อยกเลิกแล้ว ยอดสต๊อคจะถูกปรับคืนอัตโนมัติ และหากมาจากคิวรอยืนยัน รายการจะกลับเข้าสู่คิวเพื่อให้ยืนยันใหม่ได้
                </p>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                เหตุผลในการยกเลิก
              </label>
              <input
                type="text"
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                placeholder="เช่น บันทึกจำนวนผิด / ยกเลิกเที่ยวรถ"
                className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-[#1E3658] bg-white dark:bg-[#132744] text-xs"
              />
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setVoidTarget(null)}
                disabled={isVoiding}
                className="h-9 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                ปิด
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmVoid()}
                disabled={isVoiding}
                className="h-9 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {isVoiding ? 'กำลังยกเลิก...' : 'ยืนยันยกเลิกเอกสาร'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Min Stock Rule Modal */}
      {editingMinRuleRow && (
        <div
          className="fixed inset-0 lg:left-[var(--app-sidebar-width,0px)] lg:w-[calc(100vw-var(--app-sidebar-width,0px))] z-[3650] bg-slate-900/50 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isSavingMinRule) setEditingMinRuleRow(null);
          }}
        >
          <form
            onSubmit={handleSaveMinRule}
            className="bg-white dark:bg-[#0F213B] border border-slate-200 dark:border-[#1E3658] rounded-2xl shadow-xl p-5 w-full max-w-md space-y-4"
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-700 border border-amber-200 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-[#0F2747] dark:text-white">
                  ตั้งค่าเกณฑ์แจ้งเตือนสต๊อคต่ำ
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                  {editingMinRuleRow.productName} ({editingMinRuleRow.unit})
                </p>
              </div>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  คลังสินค้า
                </label>
                <select
                  value={minRuleWarehouseId}
                  onChange={(e) => {
                    const nextWh = e.target.value;
                    setMinRuleWarehouseId(nextWh);
                    const found = minStockRules.find(
                      (r) =>
                        r.warehouseId === nextWh && r.productKey === editingMinRuleRow.productKey
                    );
                    setMinRuleQtyInput(found ? String(found.minQty) : '');
                    setReorderTargetInput(found?.reorderTargetQty ? String(found.reorderTargetQty) : '');
                  }}
                  disabled={!canSwitchAll}
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-[#1E3658] bg-white dark:bg-[#132744] text-xs"
                >
                  {activeWarehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} ({w.code})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    จุดแจ้งเตือนขั้นต่ำ (Min)
                  </label>
                  <input
                    type="number"
                    min={0}
                    inputMode="numeric"
                    value={minRuleQtyInput}
                    onChange={(e) => setMinRuleQtyInput(e.target.value)}
                    placeholder="ใส่ 0 เพื่อปิดแจ้งเตือน"
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-[#1E3658] bg-white dark:bg-[#132744] text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    เป้าสั่งเติม (ไม่บังคับ)
                  </label>
                  <input
                    type="number"
                    min={0}
                    inputMode="numeric"
                    value={reorderTargetInput}
                    onChange={(e) => setReorderTargetInput(e.target.value)}
                    placeholder="เช่น 1500"
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-[#1E3658] bg-white dark:bg-[#132744] text-sm font-mono tabular-nums"
                  />
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditingMinRuleRow(null)}
                disabled={isSavingMinRule}
                className="h-9 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={isSavingMinRule}
                className="h-9 px-4 rounded-xl bg-[#1D5297] hover:bg-[#12376A] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {isSavingMinRule ? 'กำลังบันทึก...' : 'บันทึกเกณฑ์ขั้นต่ำ'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Photo Lightbox (Workspace-scoped, never overlaps Desktop Sidebar) */}
      {lightboxUrl && (
        <div
          className="fixed inset-0 lg:left-[var(--app-sidebar-width,0px)] lg:w-[calc(100vw-var(--app-sidebar-width,0px))] z-[3700] bg-slate-950/80 flex items-center justify-center p-4"
          onClick={() => setLightboxUrl(null)}
        >
          <button
            type="button"
            onClick={() => setLightboxUrl(null)}
            className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
            aria-label="ปิดรูป"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={getDriveImageDisplayUrl(lightboxUrl, 1280)}
            alt="รูปหลักฐานเอกสารคลังสินค้า"
            referrerPolicy="no-referrer"
            className="max-w-full max-h-[85vh] rounded-xl shadow-2xl object-contain"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
};
