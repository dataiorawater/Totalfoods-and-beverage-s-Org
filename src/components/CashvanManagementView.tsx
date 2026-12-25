import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Database,
  Download,
  Package,
  RefreshCw,
  ShoppingCart,
  Tag,
  Truck,
  UploadCloud,
  X,
} from 'lucide-react';
import type {
  CashvanLoadRequest,
  CashvanLoadRequestItem,
  CashvanPromotion,
  CashvanReturnLineItem,
  CashvanReturnRecord,
  CashvanSaleRecord,
  CashvanSettlementInfo,
  CashvanTripRecord,
  Customer,
  DailyStockCountRecord,
  FleetVehicle,
  Product,
  Route,
  StaffUser,
  WarehouseMinStockRule,
  WarehouseRecord,
  WarehouseStockMovement,
} from '../types';
import {
  CASHVAN_DB_SCHEMA_SQL,
  CASHVAN_TABLE_NAMES,
  type CashvanStorageMode,
  type CashvanTableStatus,
  approveCashvanLoadWithInventoryCut,
  approveCashvanReturnWithInventoryRestock,
  computeVanStockLedger,
  deleteCashvanPromotionRecord,
  exportCashvanReportToExcel,
  fetchCashvanSnapshotFromCloud,
  findLatestVehicleCarryOver,
  generateCashvanDocNumber,
  loadLocalCashvanSnapshot,
  migrateCashvanDataToDedicatedTables,
  probeCashvanTableStatus,
  subscribeCashvanRealtime,
  upsertCashvanLoadRecord,
  upsertCashvanPromotionRecord,
  upsertCashvanReturnRecord,
  upsertCashvanSaleRecord,
  upsertCashvanTripRecord,
} from '../services/cashvanService';
import {
  computeWarehouseStockBalances,
  fetchWarehouseStockMovementsFromSupabase,
  getTodayYmdLocal,
  loadLocalWarehouseMinStockRules,
  loadLocalWarehouseMovements,
  saveLocalWarehouseMovements,
} from '../services/warehouseInventoryService';
import {
  ALL_WAREHOUSES_SCOPE,
  matchesWarehouseScope,
  normalizeWarehouseId,
} from '../services/warehouseService';
import { CashvanLoadTab } from './CashvanLoadTab';
import { CashvanPosTab } from './CashvanPosTab';
import { CashvanClosingTab } from './CashvanClosingTab';
import { CashvanPromotionStudioTab } from './CashvanPromotionStudioTab';

type CashvanSubTab = 'overview' | 'load' | 'pos' | 'closing' | 'promotions';

interface CashvanManagementViewProps {
  currentUser: StaffUser;
  products: Product[];
  customers: Customer[];
  fleetVehicles: FleetVehicle[];
  routes: Route[];
  staffList: StaffUser[];
  warehouses: WarehouseRecord[];
  activeWarehouseScope: string;
  writeWarehouseId: string;
  dailyStockCounts?: DailyStockCountRecord[];
  canLoad: boolean;
  canApproveStock: boolean;
  canSell: boolean;
  canManagePromos: boolean;
  canCloseDay: boolean;
  canApproveSettlement: boolean;
  onShowToast?: (
    type: 'success' | 'error' | 'info' | 'warning',
    title: string,
    message?: string
  ) => void;
}

const TRIP_STATUS_LABELS: Record<CashvanTripRecord['status'], { label: string; color: string }> = {
  draft: { label: 'เปิดรอบใหม่', color: 'text-slate-600' },
  pending_load: { label: 'รอสโตร์จ่ายของ', color: 'text-amber-700' },
  active: { label: 'กำลังออกขาย', color: 'text-emerald-700' },
  pending_return: { label: 'รอสโตร์รับคืน', color: 'text-amber-700' },
  pending_settlement: { label: 'รอยืนยันยอดเงิน', color: 'text-blue-700' },
  closed: { label: 'ปิดรอบสมบูรณ์', color: 'text-slate-600' },
};

export const CashvanManagementView: React.FC<CashvanManagementViewProps> = ({
  currentUser,
  products,
  customers,
  fleetVehicles,
  routes,
  staffList,
  warehouses,
  activeWarehouseScope,
  writeWarehouseId,
  dailyStockCounts = [],
  canLoad,
  canApproveStock,
  canSell,
  canManagePromos,
  canCloseDay,
  canApproveSettlement,
  onShowToast,
}) => {
  const initialLocal = useMemo(() => loadLocalCashvanSnapshot(), []);
  const [trips, setTrips] = useState<CashvanTripRecord[]>(initialLocal.trips);
  const [loads, setLoads] = useState<CashvanLoadRequest[]>(initialLocal.loads);
  const [sales, setSales] = useState<CashvanSaleRecord[]>(initialLocal.sales);
  const [returns, setReturns] = useState<CashvanReturnRecord[]>(initialLocal.returns);
  const [promotions, setPromotions] = useState<CashvanPromotion[]>(initialLocal.promotions);
  const [warehouseMovements, setWarehouseMovements] = useState<WarehouseStockMovement[]>(() =>
    loadLocalWarehouseMovements()
  );
  const [minStockRules] = useState<WarehouseMinStockRule[]>(() => loadLocalWarehouseMinStockRules());

  const [subTab, setSubTab] = useState<CashvanSubTab>(() =>
    canSell && !canApproveStock ? 'pos' : 'overview'
  );
  const [selectedTripId, setSelectedTripId] = useState<string>('');
  const [overviewDate, setOverviewDate] = useState<string>(getTodayYmdLocal());
  const [isSyncing, setIsSyncing] = useState(false);

  // Dedicated DB SQL Setup & Migration Modal State
  const [showDbModal, setShowDbModal] = useState(false);
  const [storageMode, setStorageMode] = useState<CashvanStorageMode>('system_config');
  const [tableStatus, setTableStatus] = useState<CashvanTableStatus | null>(null);
  const [isCheckingTables, setIsCheckingTables] = useState(false);
  const [isMigrating, setIsMigrating] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);
  const [migrationReport, setMigrationReport] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const canManageDatabase =
    currentUser.role === 'admin' ||
    currentUser.role === 'manager' ||
    canManagePromos ||
    canApproveSettlement;

  const syncAllFromCloud = useCallback(async () => {
    setIsSyncing(true);
    try {
      const [{ snapshot, storageMode: nextMode }, movRes] = await Promise.all([
        fetchCashvanSnapshotFromCloud(),
        fetchWarehouseStockMovementsFromSupabase({ daysBack: 30 }).catch(() => null),
      ]);
      setStorageMode(nextMode);
      setTrips(snapshot.trips);
      setLoads(snapshot.loads);
      setSales(snapshot.sales);
      setReturns(snapshot.returns);
      setPromotions(snapshot.promotions);
      if (movRes?.movements && movRes.movements.length > 0) {
        setWarehouseMovements(movRes.movements);
        saveLocalWarehouseMovements(movRes.movements);
      }
    } finally {
      setIsSyncing(false);
    }
  }, []);

  useEffect(() => {
    void syncAllFromCloud();
    const unsub = subscribeCashvanRealtime(() => {
      void fetchCashvanSnapshotFromCloud().then(({ snapshot, storageMode: nextMode }) => {
        setStorageMode(nextMode);
        setTrips(snapshot.trips);
        setLoads(snapshot.loads);
        setSales(snapshot.sales);
        setReturns(snapshot.returns);
        setPromotions(snapshot.promotions);
      });
    });
    return unsub;
  }, [syncAllFromCloud]);

  const handleCheckTables = useCallback(
    async (refreshAfterReady = false) => {
      setIsCheckingTables(true);
      try {
        const status = await probeCashvanTableStatus();
        setTableStatus(status);
        setStorageMode(status.mode);
        if (refreshAfterReady && status.mode === 'dedicated_tables') {
          await syncAllFromCloud();
          onShowToast?.(
            'success',
            'ตารางฐานข้อมูล Cashvan ทั้ง 5 ตารางพร้อมใช้งานแล้ว',
            'ระบบสลับไปบันทึกลงตารางเฉพาะอัตโนมัติ'
          );
        } else if (refreshAfterReady) {
          onShowToast?.(
            'info',
            `พบตารางแล้ว ${status.readyTables.length}/5 ตาราง`,
            status.missingTables.length > 0
              ? `ยังขาด: ${status.missingTables.join(', ')}`
              : undefined
          );
        }
      } finally {
        setIsCheckingTables(false);
      }
    },
    [onShowToast, syncAllFromCloud]
  );

  const handleOpenDbModal = () => {
    setMigrationReport(null);
    setShowDbModal(true);
    void handleCheckTables(false);
  };

  const handleCopySql = async () => {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(CASHVAN_DB_SCHEMA_SQL);
      } else {
        const ta = document.createElement('textarea');
        ta.value = CASHVAN_DB_SCHEMA_SQL;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedSql(true);
      onShowToast?.(
        'success',
        'คัดลอก SQL แล้ว',
        'นำไปวางใน Supabase → SQL Editor แล้วกด Run ได้เลย'
      );
      window.setTimeout(() => setCopiedSql(false), 2500);
    } catch {
      onShowToast?.('error', 'คัดลอกไม่สำเร็จ', 'กรุณาเลือกข้อความ SQL ด้านล่างแล้วคัดลอกด้วยตนเอง');
    }
  };

  const handleMigrateData = async () => {
    setIsMigrating(true);
    setMigrationReport(null);
    try {
      const res = await migrateCashvanDataToDedicatedTables({
        trips,
        loads,
        sales,
        returns,
        promotions,
      });
      if (!res.ok) {
        const msg = res.error || 'ย้ายข้อมูลไม่สำเร็จ';
        setMigrationReport({ ok: false, message: msg });
        onShowToast?.('error', 'ย้ายข้อมูลไม่สำเร็จ', msg);
        return;
      }
      setTrips(res.mergedSnapshot.trips);
      setLoads(res.mergedSnapshot.loads);
      setSales(res.mergedSnapshot.sales);
      setReturns(res.mergedSnapshot.returns);
      setPromotions(res.mergedSnapshot.promotions);
      await handleCheckTables(false);

      const summary =
        res.totalMigrated > 0
          ? `ย้ายข้อมูลเข้า 5 ตารางสำเร็จรวม ${res.totalMigrated} รายการ (รอบวิ่ง ${res.counts.trips}, ใบเบิก ${res.counts.loads}, บิลขาย ${res.counts.sales}, ใบคืนคลัง ${res.counts.returns}, โปรโมชั่น ${res.counts.promotions})`
          : 'ตรวจสอบเรียบร้อย — ตารางทั้ง 5 พร้อมใช้งาน (ยังไม่มีข้อมูลเดิมที่ต้องย้าย)';
      setMigrationReport({ ok: true, message: summary });
      onShowToast?.('success', 'ย้ายข้อมูลเข้าตารางเฉพาะเรียบร้อย', summary);
    } finally {
      setIsMigrating(false);
    }
  };

  // Scope filtering by activeWarehouseScope
  const scopedTrips = useMemo(
    () => trips.filter((t) => matchesWarehouseScope(t.warehouseId, activeWarehouseScope)),
    [trips, activeWarehouseScope]
  );

  const scopedLoads = useMemo(
    () => loads.filter((l) => matchesWarehouseScope(l.warehouseId, activeWarehouseScope)),
    [loads, activeWarehouseScope]
  );

  const scopedSales = useMemo(
    () => sales.filter((s) => matchesWarehouseScope(s.warehouseId, activeWarehouseScope)),
    [sales, activeWarehouseScope]
  );

  const scopedReturns = useMemo(
    () => returns.filter((r) => matchesWarehouseScope(r.warehouseId, activeWarehouseScope)),
    [returns, activeWarehouseScope]
  );

  // Auto-select most relevant active trip
  useEffect(() => {
    if (selectedTripId && scopedTrips.some((t) => t.id === selectedTripId)) return;
    const myActive = scopedTrips.find(
      (t) =>
        t.status !== 'closed' &&
        (t.salespersonId === currentUser.id || t.salespersonName === currentUser.name)
    );
    const anyActive = scopedTrips.find((t) => t.status !== 'closed');
    const latest = myActive || anyActive || scopedTrips[0];
    setSelectedTripId(latest?.id || '');
  }, [scopedTrips, selectedTripId, currentUser.id, currentUser.name]);

  const activeTrip = useMemo(
    () => scopedTrips.find((t) => t.id === selectedTripId) || null,
    [scopedTrips, selectedTripId]
  );

  const activeTripLedger = useMemo(() => {
    if (!activeTrip) return [];
    return computeVanStockLedger({
      trip: activeTrip,
      loads,
      sales,
      products,
    });
  }, [activeTrip, loads, sales, products]);

  const activeTripSales = useMemo(
    () =>
      activeTrip
        ? sales
            .filter((s) => s.tripId === activeTrip.id)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        : [],
    [sales, activeTrip]
  );

  const activeTripReturn = useMemo(
    () => (activeTrip ? returns.find((r) => r.tripId === activeTrip.id) || null : null),
    [returns, activeTrip]
  );

  const warehouseBalances = useMemo(() => {
    const targetWh = activeTrip?.warehouseId || writeWarehouseId || ALL_WAREHOUSES_SCOPE;
    return computeWarehouseStockBalances({
      activeWarehouseScope: targetWh,
      products,
      movements: warehouseMovements,
      dailyStockCounts,
      minStockRules,
    });
  }, [activeTrip?.warehouseId, writeWarehouseId, products, warehouseMovements, dailyStockCounts, minStockRules]);

  const pendingLoadsCount = useMemo(
    () => scopedLoads.filter((l) => l.status === 'pending').length,
    [scopedLoads]
  );

  const pendingReturnsQueue = useMemo(
    () => scopedReturns.filter((r) => r.storeStatus === 'pending'),
    [scopedReturns]
  );

  const activeWarehouseName = useMemo(() => {
    const whId = activeTrip?.warehouseId || writeWarehouseId;
    return warehouses.find((w) => w.id === whId)?.name || whId;
  }, [warehouses, activeTrip?.warehouseId, writeWarehouseId]);

  // ============================================================================
  // Handlers
  // ============================================================================

  const handleCreateTrip = async (params: {
    tripDate: string;
    warehouseId: string;
    vehiclePlate: string;
    vehicleId?: string;
    vehicleName?: string;
    routeId?: string;
    routeName?: string;
    salespersonId?: string;
    salespersonName: string;
    note?: string;
  }): Promise<CashvanTripRecord> => {
    const nowIso = new Date().toISOString();
    const tripCode = generateCashvanDocNumber(
      'CV',
      params.tripDate,
      trips.map((t) => t.tripCode)
    );
    const carry = findLatestVehicleCarryOver({
      vehiclePlate: params.vehiclePlate,
      warehouseId: params.warehouseId,
      trips,
      returns,
    });

    const newTrip: CashvanTripRecord = {
      id: `cvtrip_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      tripCode,
      tripDate: params.tripDate,
      warehouseId: normalizeWarehouseId(params.warehouseId),
      vehicleId: params.vehicleId,
      vehiclePlate: params.vehiclePlate,
      vehicleName: params.vehicleName,
      routeId: params.routeId,
      routeName: params.routeName,
      salespersonId: params.salespersonId,
      salespersonName: params.salespersonName,
      status: carry.items.length > 0 ? 'active' : 'draft',
      carryOverFromTripId: carry.fromTripId,
      carryOverItems: carry.items,
      note: params.note,
      createdBy: currentUser.name || currentUser.email,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const nextTrips = [newTrip, ...trips];
    setTrips(nextTrips);
    setSelectedTripId(newTrip.id);
    await upsertCashvanTripRecord(newTrip, nextTrips, currentUser.name);
    onShowToast?.(
      'success',
      `เปิดรอบวิ่ง ${tripCode} แล้ว`,
      carry.items.length > 0
        ? `ดึงยอดค้างรถเดิม ${carry.items.length} รายการเข้าสต็อกรถแล้ว`
        : 'สามารถส่งใบขอเบิกสินค้าขึ้นรถได้ทันที'
    );
    return newTrip;
  };

  const handleSubmitLoadRequest = async (params: {
    trip: CashvanTripRecord;
    requestType: 'initial' | 'topup';
    items: CashvanLoadRequestItem[];
    note?: string;
  }) => {
    const nowIso = new Date().toISOString();
    const documentNumber = generateCashvanDocNumber(
      'CVL',
      params.trip.tripDate,
      loads.map((l) => l.documentNumber)
    );
    const totalRequestedQty = params.items.reduce((s, i) => s + i.requestedQty, 0);

    const req: CashvanLoadRequest = {
      id: `cvload_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      documentNumber,
      tripId: params.trip.id,
      warehouseId: params.trip.warehouseId,
      vehiclePlate: params.trip.vehiclePlate,
      driverName: params.trip.salespersonName,
      requestType: params.requestType,
      status: 'pending',
      items: params.items,
      totalRequestedQty,
      totalApprovedQty: 0,
      note: params.note,
      requestedBy: currentUser.name || currentUser.email,
      requestedById: currentUser.id,
      requestedAt: nowIso,
    };

    const nextLoads = [req, ...loads];
    setLoads(nextLoads);
    await upsertCashvanLoadRecord(req, nextLoads, currentUser.name);

    if (params.trip.status === 'draft') {
      const updatedTrip: CashvanTripRecord = {
        ...params.trip,
        status: 'pending_load',
        updatedAt: nowIso,
      };
      const nextTrips = trips.map((t) => (t.id === params.trip.id ? updatedTrip : t));
      setTrips(nextTrips);
      await upsertCashvanTripRecord(updatedTrip, nextTrips, currentUser.name);
    }

    onShowToast?.(
      'success',
      `ส่งใบขอเบิก ${documentNumber} ให้สโตร์แล้ว`,
      `รวม ${totalRequestedQty.toLocaleString('th-TH')} หน่วย · รอสโตร์ตรวจนับและอนุมัติ`
    );
  };

  const handleApproveLoadRequest = async (params: {
    load: CashvanLoadRequest;
    approvedItems: Array<{ productName: string; approvedQty: number; note?: string }>;
    storeNote?: string;
  }) => {
    const targetTrip = trips.find((t) => t.id === params.load.tripId);
    if (!targetTrip) return;

    const { updatedLoad, nextWarehouseMovements, inventoryDocumentNumber } =
      await approveCashvanLoadWithInventoryCut({
        load: params.load,
        trip: targetTrip,
        approvedItems: params.approvedItems,
        storeNote: params.storeNote,
        currentUser,
        existingWarehouseMovements: warehouseMovements,
      });

    setWarehouseMovements(nextWarehouseMovements);
    const nextLoads = loads.map((l) => (l.id === updatedLoad.id ? updatedLoad : l));
    setLoads(nextLoads);
    await upsertCashvanLoadRecord(updatedLoad, nextLoads, currentUser.name);

    if (targetTrip.status === 'draft' || targetTrip.status === 'pending_load') {
      const nowIso = new Date().toISOString();
      const updatedTrip: CashvanTripRecord = {
        ...targetTrip,
        status: 'active',
        updatedAt: nowIso,
      };
      const nextTrips = trips.map((t) => (t.id === targetTrip.id ? updatedTrip : t));
      setTrips(nextTrips);
      await upsertCashvanTripRecord(updatedTrip, nextTrips, currentUser.name);
    }

    onShowToast?.(
      'success',
      `อนุมัติจ่ายสินค้าขึ้นรถ ${targetTrip.vehiclePlate} แล้ว`,
      inventoryDocumentNumber
        ? `ตัดสต็อกคลังอัตโนมัติ (เอกสาร ${inventoryDocumentNumber})`
        : 'เติมสต็อกขึ้นรถพร้อมขายแล้ว'
    );
  };

  const handleRejectLoadRequest = async (loadId: string, reason: string) => {
    const target = loads.find((l) => l.id === loadId);
    if (!target) return;
    const nowIso = new Date().toISOString();
    const rejectedLoad: CashvanLoadRequest = {
      ...target,
      status: 'rejected',
      rejectedReason: reason,
      approvedBy: currentUser.name || currentUser.email,
      approvedAt: nowIso,
    };
    const nextLoads = loads.map((l) => (l.id === loadId ? rejectedLoad : l));
    setLoads(nextLoads);
    await upsertCashvanLoadRecord(rejectedLoad, nextLoads, currentUser.name);
    onShowToast?.('info', 'ปฏิเสธใบขอเบิกสินค้าแล้ว');
  };

  const handleCompleteSale = async (
    saleInput: Omit<CashvanSaleRecord, 'id' | 'receiptNumber' | 'createdAt' | 'status'>
  ): Promise<CashvanSaleRecord> => {
    const nowIso = new Date().toISOString();
    const receiptNumber = generateCashvanDocNumber(
      'CVB',
      saleInput.saleDate,
      sales.map((s) => s.receiptNumber)
    );
    const record: CashvanSaleRecord = {
      ...saleInput,
      id: `cvsale_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      receiptNumber,
      createdAt: nowIso,
      status: 'completed',
    };
    const nextSales = [record, ...sales];
    setSales(nextSales);
    await upsertCashvanSaleRecord(record, nextSales, currentUser.name);
    onShowToast?.(
      'success',
      `บันทึกบิล ${receiptNumber} สำเร็จ`,
      `ยอดสุทธิ ฿${record.netTotal.toLocaleString('th-TH')}`
    );
    return record;
  };

  const handleVoidSale = async (saleId: string, reason: string) => {
    const target = sales.find((s) => s.id === saleId);
    if (!target) return;
    const nowIso = new Date().toISOString();
    const voidedSale: CashvanSaleRecord = {
      ...target,
      status: 'voided',
      voidedBy: currentUser.name || currentUser.email,
      voidedAt: nowIso,
      voidReason: reason,
    };
    const nextSales = sales.map((s) => (s.id === saleId ? voidedSale : s));
    setSales(nextSales);
    await upsertCashvanSaleRecord(voidedSale, nextSales, currentUser.name);
    onShowToast?.('info', 'ยกเลิกบิลและคืนสต็อกกลับบนรถแล้ว');
  };

  const handleSubmitEodClosing = async (params: {
    trip: CashvanTripRecord;
    lines: CashvanReturnLineItem[];
    salesNote?: string;
    settlement: CashvanSettlementInfo;
  }) => {
    const nowIso = new Date().toISOString();
    const existingRet = returns.find((r) => r.tripId === params.trip.id);
    const documentNumber =
      existingRet?.documentNumber ||
      generateCashvanDocNumber(
        'CVR',
        params.trip.tripDate,
        returns.map((r) => r.documentNumber)
      );

    const record: CashvanReturnRecord = {
      id: existingRet?.id || `cvret_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      documentNumber,
      tripId: params.trip.id,
      warehouseId: params.trip.warehouseId,
      returnDate: params.trip.tripDate,
      vehiclePlate: params.trip.vehiclePlate,
      driverName: params.trip.salespersonName,
      lines: params.lines,
      totalGoodReturnQty: params.lines.reduce((s, l) => s + l.goodReturnQty, 0),
      totalDamagedQty: params.lines.reduce((s, l) => s + l.damagedQty, 0),
      totalCarryOverQty: params.lines.reduce((s, l) => s + l.carryOverQty, 0),
      totalVarianceQty: params.lines.reduce((s, l) => s + l.varianceQty, 0),
      salesNote: params.salesNote,
      storeStatus: 'pending',
      submittedBy: currentUser.name || currentUser.email,
      submittedAt: nowIso,
    };

    const nextReturns = existingRet
      ? returns.map((r) => (r.id === existingRet.id ? record : r))
      : [record, ...returns];
    setReturns(nextReturns);
    await upsertCashvanReturnRecord(record, nextReturns, currentUser.name);

    const updatedTrip: CashvanTripRecord = {
      ...params.trip,
      status: 'pending_return',
      settlement: {
        ...params.settlement,
        submittedBy: currentUser.name || currentUser.email,
        submittedAt: nowIso,
      },
      updatedAt: nowIso,
    };
    const nextTrips = trips.map((t) => (t.id === params.trip.id ? updatedTrip : t));
    setTrips(nextTrips);
    await upsertCashvanTripRecord(updatedTrip, nextTrips, currentUser.name);
    onShowToast?.(
      'success',
      `ส่งใบคืนคลัง ${documentNumber} แล้ว`,
      'รอสโตร์ตรวจรับคืนสินค้าและหัวหน้ายืนยันยอดเงิน'
    );
  };

  const handleStoreApproveReturn = async (params: {
    returnRecord: CashvanReturnRecord;
    verifiedLines: CashvanReturnLineItem[];
    storeNote?: string;
  }) => {
    const targetTrip = trips.find((t) => t.id === params.returnRecord.tripId);
    if (!targetTrip) return;

    const { updatedReturn, nextWarehouseMovements, inventoryDocumentNumber } =
      await approveCashvanReturnWithInventoryRestock({
        returnRecord: params.returnRecord,
        trip: targetTrip,
        verifiedLines: params.verifiedLines,
        storeNote: params.storeNote,
        currentUser,
        existingWarehouseMovements: warehouseMovements,
      });

    setWarehouseMovements(nextWarehouseMovements);
    const nextReturns = returns.map((r) => (r.id === updatedReturn.id ? updatedReturn : r));
    setReturns(nextReturns);
    await upsertCashvanReturnRecord(updatedReturn, nextReturns, currentUser.name);

    const nowIso = new Date().toISOString();
    const isSettlementAlreadyDone = targetTrip.settlement?.settlementStatus === 'approved';
    const updatedTrip: CashvanTripRecord = {
      ...targetTrip,
      status: isSettlementAlreadyDone ? 'closed' : 'pending_settlement',
      updatedAt: nowIso,
      closedAt: isSettlementAlreadyDone ? nowIso : targetTrip.closedAt,
    };
    const nextTrips = trips.map((t) => (t.id === targetTrip.id ? updatedTrip : t));
    setTrips(nextTrips);
    await upsertCashvanTripRecord(updatedTrip, nextTrips, currentUser.name);

    onShowToast?.(
      'success',
      'สโตร์อนุมัติรับคืนสินค้าเรียบร้อย',
      inventoryDocumentNumber
        ? `รับคืนของดีเข้าสต็อกคลังแล้ว (${inventoryDocumentNumber})`
        : 'บันทึกยอดชำรุดและยอดค้างรถเรียบร้อย'
    );
  };

  const handleApproveSettlement = async (params: {
    trip: CashvanTripRecord;
    approverNote?: string;
  }) => {
    const nowIso = new Date().toISOString();
    const ret = returns.find((r) => r.tripId === params.trip.id);
    const storeDone = !ret || ret.storeStatus === 'approved';

    const updatedTrip: CashvanTripRecord = {
      ...params.trip,
      status: storeDone ? 'closed' : 'pending_return',
      settlement: params.trip.settlement
        ? {
            ...params.trip.settlement,
            settlementStatus: 'approved',
            approvedBy: currentUser.name || currentUser.email,
            approvedAt: nowIso,
            approverNote: params.approverNote,
          }
        : undefined,
      updatedAt: nowIso,
      closedAt: storeDone ? nowIso : params.trip.closedAt,
    };
    const nextTrips = trips.map((t) => (t.id === params.trip.id ? updatedTrip : t));
    setTrips(nextTrips);
    await upsertCashvanTripRecord(updatedTrip, nextTrips, currentUser.name);
    onShowToast?.('success', `ยืนยันรับยอดเงินรอบ ${params.trip.tripCode} เรียบร้อย`);
  };

  const handleSavePromotion = async (promo: CashvanPromotion) => {
    const exists = promotions.some((p) => p.id === promo.id);
    const next = exists
      ? promotions.map((p) => (p.id === promo.id ? promo : p))
      : [promo, ...promotions];
    setPromotions(next);
    await upsertCashvanPromotionRecord(promo, next, currentUser.name);
    onShowToast?.('success', `บันทึกโปรโมชั่น "${promo.name}" แล้ว`);
  };

  const handleDeletePromotion = async (promoId: string) => {
    const next = promotions.filter((p) => p.id !== promoId);
    setPromotions(next);
    await deleteCashvanPromotionRecord(promoId, next, currentUser.name);
    onShowToast?.('info', 'ลบโปรโมชั่นเรียบร้อย');
  };

  const handleTogglePromoActive = async (promoId: string, nextActive: boolean) => {
    const target = promotions.find((p) => p.id === promoId);
    if (!target) return;
    const nowIso = new Date().toISOString();
    const updatedPromo: CashvanPromotion = {
      ...target,
      isActive: nextActive,
      updatedAt: nowIso,
    };
    const next = promotions.map((p) => (p.id === promoId ? updatedPromo : p));
    setPromotions(next);
    await upsertCashvanPromotionRecord(updatedPromo, next, currentUser.name);
  };

  // ============================================================================
  // Overview Analytics (for selected overviewDate or all recent)
  // ============================================================================

  const overviewData = useMemo(() => {
    const dayTrips = overviewDate
      ? scopedTrips.filter((t) => t.tripDate === overviewDate)
      : scopedTrips;
    const dayTripIds = new Set(dayTrips.map((t) => t.id));
    const daySales = scopedSales.filter(
      (s) => s.status !== 'voided' && (overviewDate ? s.saleDate === overviewDate : dayTripIds.has(s.tripId))
    );
    const dayReturns = scopedReturns.filter((r) =>
      overviewDate ? r.returnDate === overviewDate : dayTripIds.has(r.tripId)
    );

    const totalNet = daySales.reduce((sum, s) => sum + s.netTotal, 0);
    const totalCash = daySales
      .filter((s) => s.paymentMethod === 'cash')
      .reduce((sum, s) => sum + s.netTotal, 0);
    const totalTransfer = daySales
      .filter((s) => s.paymentMethod === 'transfer')
      .reduce((sum, s) => sum + s.netTotal, 0);
    const totalDiscount = daySales.reduce(
      (sum, s) => sum + s.promoDiscountTotal + s.manualBillDiscount,
      0
    );
    const totalDamaged = dayReturns.reduce((sum, r) => sum + r.totalDamagedQty, 0);
    const totalGoodReturn = dayReturns.reduce((sum, r) => sum + r.totalGoodReturnQty, 0);

    return {
      dayTrips,
      daySales,
      dayReturns,
      totalNet,
      totalCash,
      totalTransfer,
      totalDiscount,
      totalDamaged,
      totalGoodReturn,
    };
  }, [scopedTrips, scopedSales, scopedReturns, overviewDate]);

  const navTabs: Array<{
    id: CashvanSubTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    { id: 'overview', label: 'ภาพรวมและรายงาน', icon: BarChart3 },
    {
      id: 'load',
      label: 'เบิกสินค้าขึ้นรถ',
      icon: Package,
      badge: canApproveStock && pendingLoadsCount > 0 ? pendingLoadsCount : undefined,
    },
    { id: 'pos', label: 'ขายหน้ารถ (POS)', icon: ShoppingCart },
    {
      id: 'closing',
      label: 'คืนคลังและปิดรอบ',
      icon: ClipboardCheck,
      badge: canApproveStock && pendingReturnsQueue.length > 0 ? pendingReturnsQueue.length : undefined,
    },
    { id: 'promotions', label: 'เซ็ตโปรโมชั่น', icon: Tag },
  ];

  return (
    <div className="space-y-5">
      {/* Unified Header & Active Trip Context Bar */}
      <div className="nordic-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="page-header-icon w-10 h-10 rounded-xl flex items-center justify-center shrink-0">
              <Truck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-lg font-bold text-slate-900 truncate">
                หน่วยรถขายเงินสด (Cashvan)
              </h2>
              <p className="text-xs text-slate-500">
                เบิกสินค้าขึ้นรถเชื่อมสต็อกคลัง · ขายหน้ารถพร้อมเซ็ตโปรโมชั่น · คืนคลังและกระทบยอดปิดวัน
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Active Trip Switcher */}
            <select
              value={selectedTripId}
              onChange={(e) => setSelectedTripId(e.target.value)}
              className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-white max-w-[260px]"
            >
              {scopedTrips.length === 0 ? (
                <option value="">ยังไม่มีรอบวิ่งรถ</option>
              ) : (
                scopedTrips.slice(0, 40).map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.tripDate} · {t.vehiclePlate} ({TRIP_STATUS_LABELS[t.status]?.label})
                  </option>
                ))
              )}
            </select>

            <button
              type="button"
              disabled={isSyncing}
              onClick={() => void syncAllFromCloud()}
              className="nordic-btn-soft px-3 py-2 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              ซิงค์
            </button>

            <button
              type="button"
              onClick={() =>
                exportCashvanReportToExcel({
                  trips: overviewData.dayTrips.length ? overviewData.dayTrips : scopedTrips,
                  sales: overviewData.daySales.length ? overviewData.daySales : scopedSales,
                  returns: overviewData.dayReturns.length ? overviewData.dayReturns : scopedReturns,
                  loads: scopedLoads,
                  dateRangeLabel: overviewDate || 'All',
                })
              }
              className="nordic-btn-soft px-3 py-2 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              ส่งออก Excel
            </button>

            {canManageDatabase && (
              <button
                type="button"
                onClick={handleOpenDbModal}
                className="nordic-btn-soft px-3 py-2 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Database className="w-3.5 h-3.5" />
                ฐานข้อมูล SQL
              </button>
            )}
          </div>
        </div>

        {/* Sub-module Segmented Navigation */}
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl overflow-x-auto no-scrollbar">
          {navTabs.map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`px-3.5 py-2 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 transition-colors ${
                  active
                    ? 'bg-white text-[#12376A] shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{tab.label}</span>
                {tab.badge ? (
                  <span className="ml-0.5 px-1.5 py-0.5 text-[10px] font-mono font-bold rounded-full bg-amber-600 text-white">
                    {tab.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>

      {/* Tab 1: Overview & Analytics */}
      {subTab === 'overview' && (
        <div className="space-y-5">
          {/* Date Filter & Quick Actions */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <label className="text-xs font-medium text-slate-600">วันที่สรุปยอด:</label>
              <input
                type="date"
                value={overviewDate}
                onChange={(e) => setOverviewDate(e.target.value)}
                className="px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-200 bg-white"
              />
              {overviewDate && (
                <button
                  type="button"
                  onClick={() => setOverviewDate('')}
                  className="text-xs text-[#1D5297] hover:underline"
                >
                  ดูทั้งหมด
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              {canLoad && (
                <button
                  type="button"
                  onClick={() => setSubTab('load')}
                  className="nordic-btn-soft px-3.5 py-2 text-xs font-semibold"
                >
                  + เปิดรอบ / เบิกขึ้นรถ
                </button>
              )}
              {canSell && (
                <button
                  type="button"
                  onClick={() => setSubTab('pos')}
                  className="nordic-btn-dark px-4 py-2 text-xs font-semibold"
                >
                  เข้าหน้าขายหน้ารถ
                </button>
              )}
            </div>
          </div>

          {/* 4-Column KPI Row */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="nordic-card p-4 space-y-1">
              <div className="text-xs text-slate-500">
                ยอดขายสุทธิ ({overviewData.daySales.length} บิล)
              </div>
              <div className="text-2xl font-bold font-mono text-[#12376A]">
                ฿{overviewData.totalNet.toLocaleString('th-TH')}
              </div>
              <div className="text-xs text-slate-500">
                ส่วนลดรวม ฿{overviewData.totalDiscount.toLocaleString('th-TH')}
              </div>
            </div>

            <div className="nordic-card p-4 space-y-1">
              <div className="text-xs text-slate-500">เงินสด / โอนเงิน</div>
              <div className="text-xl font-bold font-mono text-slate-900">
                ฿{overviewData.totalCash.toLocaleString('th-TH')}
              </div>
              <div className="text-xs text-slate-500 font-mono">
                โอน ฿{overviewData.totalTransfer.toLocaleString('th-TH')}
              </div>
            </div>

            <div className="nordic-card p-4 space-y-1">
              <div className="text-xs text-slate-500">คิวรอสโตร์อนุมัติ</div>
              <div className="text-2xl font-bold font-mono text-amber-700">
                {pendingLoadsCount + pendingReturnsQueue.length}
              </div>
              <div className="text-xs text-slate-500">
                ขอเบิก {pendingLoadsCount} · รอรับคืน {pendingReturnsQueue.length}
              </div>
            </div>

            <div className="nordic-card p-4 space-y-1">
              <div className="text-xs text-slate-500">คืนคลัง / สินค้าชำรุด</div>
              <div className="text-2xl font-bold font-mono text-emerald-700">
                {overviewData.totalGoodReturn.toLocaleString('th-TH')}
              </div>
              <div className="text-xs text-rose-600 font-mono">
                ชำรุด {overviewData.totalDamaged.toLocaleString('th-TH')} หน่วย
              </div>
            </div>
          </div>

          {/* Trips Table */}
          <div className="nordic-card overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                รายการรอบวิ่งหน่วยรถขายเงินสด ({overviewData.dayTrips.length} รอบ)
              </h3>
            </div>
            {overviewData.dayTrips.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                ยังไม่มีรอบวิ่งในวันที่เลือก — กดปุ่ม “+ เปิดรอบ / เบิกขึ้นรถ” เพื่อเริ่มต้นใช้งาน
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-slate-500 border-b border-slate-200 bg-slate-50/70">
                      <th className="py-2.5 px-4 text-left font-semibold">รหัสรอบ / วันที่</th>
                      <th className="py-2.5 px-4 text-left font-semibold">รถ / พนักงานขาย</th>
                      <th className="py-2.5 px-4 text-right font-semibold">จำนวนบิล</th>
                      <th className="py-2.5 px-4 text-right font-semibold">ยอดขายสุทธิ</th>
                      <th className="py-2.5 px-4 text-left font-semibold">สถานะ</th>
                      <th className="py-2.5 px-4 text-right font-semibold">ดำเนินการ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {overviewData.dayTrips.map((trip) => {
                      const tSales = sales.filter(
                        (s) => s.tripId === trip.id && s.status !== 'voided'
                      );
                      const tNet = tSales.reduce((sum, s) => sum + s.netTotal, 0);
                      const st = TRIP_STATUS_LABELS[trip.status] || {
                        label: trip.status,
                        color: 'text-slate-600',
                      };
                      return (
                        <tr key={trip.id} className="hover:bg-slate-50/70">
                          <td className="py-3 px-4">
                            <div className="font-mono font-semibold text-slate-900">
                              {trip.tripCode}
                            </div>
                            <div className="text-[11px] text-slate-500 font-mono">
                              {trip.tripDate}
                            </div>
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-semibold text-slate-900">{trip.vehiclePlate}</div>
                            <div className="text-[11px] text-slate-500">
                              {trip.salespersonName}
                              {trip.routeName ? ` · ${trip.routeName}` : ''}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-slate-700">
                            {tSales.length}
                          </td>
                          <td className="py-3 px-4 text-right font-mono font-bold text-[#12376A]">
                            ฿{tNet.toLocaleString('th-TH')}
                          </td>
                          <td className={`py-3 px-4 font-semibold ${st.color}`}>{st.label}</td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedTripId(trip.id);
                                  setSubTab('pos');
                                }}
                                className="px-2.5 py-1 text-xs font-medium text-[#1D5297] hover:bg-blue-50 rounded-md"
                              >
                                ขาย
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedTripId(trip.id);
                                  setSubTab('closing');
                                }}
                                className="px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md"
                              >
                                ปิดรอบ
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tab 2: Van Loading & Store Approval */}
      {subTab === 'load' && (
        <CashvanLoadTab
          activeTrip={activeTrip}
          trips={scopedTrips}
          loads={scopedLoads}
          returns={scopedReturns}
          activeTripLedger={activeTripLedger}
          warehouseBalances={warehouseBalances}
          products={products}
          fleetVehicles={fleetVehicles}
          routes={routes}
          staffList={staffList}
          warehouses={warehouses}
          writeWarehouseId={writeWarehouseId}
          currentUser={currentUser}
          canLoad={canLoad}
          canApproveStock={canApproveStock}
          onCreateTrip={handleCreateTrip}
          onSubmitLoadRequest={handleSubmitLoadRequest}
          onApproveLoadRequest={handleApproveLoadRequest}
          onRejectLoadRequest={handleRejectLoadRequest}
          onSelectTrip={(id) => setSelectedTripId(id)}
        />
      )}

      {/* Tab 3: Cashvan Quick POS */}
      {subTab === 'pos' && (
        <CashvanPosTab
          activeTrip={activeTrip}
          activeTripLedger={activeTripLedger}
          activeTripSales={activeTripSales}
          promotions={promotions}
          products={products}
          customers={customers}
          warehouseName={activeWarehouseName}
          currentUser={currentUser}
          canSell={canSell}
          onCompleteSale={handleCompleteSale}
          onVoidSale={handleVoidSale}
          onGoToLoadTab={() => setSubTab('load')}
          onShowToast={onShowToast}
        />
      )}

      {/* Tab 4: End-of-Day Return & Settlement */}
      {subTab === 'closing' && (
        <CashvanClosingTab
          activeTrip={activeTrip}
          activeTripLedger={activeTripLedger}
          activeTripSales={activeTripSales}
          activeTripReturn={activeTripReturn}
          pendingReturnsQueue={pendingReturnsQueue}
          trips={scopedTrips}
          warehouseName={activeWarehouseName}
          canCloseDay={canCloseDay}
          canApproveStock={canApproveStock}
          canApproveSettlement={canApproveSettlement}
          onSubmitEodClosing={handleSubmitEodClosing}
          onStoreApproveReturn={handleStoreApproveReturn}
          onApproveSettlement={handleApproveSettlement}
          onSelectTrip={(id) => setSelectedTripId(id)}
        />
      )}

      {/* Tab 5: Promotion Studio */}
      {subTab === 'promotions' && (
        <CashvanPromotionStudioTab
          promotions={promotions}
          products={products}
          warehouses={warehouses}
          routes={routes}
          currentUser={currentUser}
          canManage={canManagePromos}
          onSavePromotion={handleSavePromotion}
          onDeletePromotion={handleDeletePromotion}
          onToggleActive={handleTogglePromoActive}
        />
      )}

      {/* Dedicated Supabase Tables Setup & Zero-Downtime Migration Modal */}
      {showDbModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
            {/* Modal Header */}
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-[#12376A]/10 text-[#12376A] flex items-center justify-center shrink-0">
                  <Database className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-base font-bold text-slate-900 truncate">
                    แยกฐานข้อมูลหน่วยรถขายเงินสด (5 ตาราง Supabase ถาวร)
                  </h3>
                  <p className="text-xs text-slate-500">
                    รองรับการบันทึกแบบแยกรายแถว (Row-level), ค้นหาเร็วด้วย Index, RLS และ Realtime Sync
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowDbModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 overflow-y-auto space-y-4">
              {/* Storage Mode & 5-Table Checklist */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold">
                    {storageMode === 'dedicated_tables' ? (
                      <>
                        <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                        <span className="text-emerald-700">
                          กำลังใช้งานตารางเฉพาะทั้ง 5 ตารางแล้ว (พร้อมใช้งานระยะยาว)
                        </span>
                      </>
                    ) : storageMode === 'local_only' ? (
                      <>
                        <AlertTriangle className="w-4 h-4 text-amber-600" />
                        <span className="text-amber-700">
                          ยังไม่ได้เชื่อมต่อ Supabase (บันทึกไว้ในเครื่องชั่วคราว)
                        </span>
                      </>
                    ) : (
                      <>
                        <AlertTriangle className="w-4 h-4 text-amber-600" />
                        <span className="text-amber-800">
                          ยังใช้โหมดสำรอง (system_config) — รัน SQL ด้านล่างเพื่อสลับเป็น 5 ตารางแยกถาวร
                        </span>
                      </>
                    )}
                  </div>
                  <span className="text-[11px] font-mono text-slate-500">
                    พร้อม {tableStatus ? tableStatus.readyTables.length : 0}/5 ตาราง
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {[
                    { key: CASHVAN_TABLE_NAMES.trips, label: 'รอบวิ่งรายวัน' },
                    { key: CASHVAN_TABLE_NAMES.loads, label: 'ใบเบิกสินค้าขึ้นรถ' },
                    { key: CASHVAN_TABLE_NAMES.sales, label: 'บิลขายหน้ารถ (POS)' },
                    { key: CASHVAN_TABLE_NAMES.returns, label: 'ใบส่งคืนคลัง / ปิดรอบ' },
                    { key: CASHVAN_TABLE_NAMES.promotions, label: 'เซ็ตโปรโมชั่น' },
                  ].map((item) => {
                    const ready = tableStatus?.readyTables.includes(item.key) ?? false;
                    return (
                      <div
                        key={item.key}
                        className={`px-3 py-2 rounded-lg border text-xs flex items-center justify-between gap-2 ${
                          ready
                            ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                            : 'bg-white border-slate-200 text-slate-600'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="font-mono font-semibold truncate">{item.key}</div>
                          <div className="text-[11px] text-slate-500 truncate">{item.label}</div>
                        </div>
                        <span
                          className={`text-[11px] font-semibold shrink-0 ${
                            ready ? 'text-emerald-700' : 'text-amber-600'
                          }`}
                        >
                          {ready ? 'พร้อม' : 'ยังไม่สร้าง'}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* 3-Step Self-Service Guide */}
              <div className="rounded-xl border border-blue-100 bg-blue-50/60 p-3.5 text-xs text-slate-700 space-y-1.5">
                <div className="font-semibold text-[#12376A]">ขั้นตอนเปิดใช้งาน 5 ตารางแยกถาวร:</div>
                <ol className="list-decimal list-inside space-y-1">
                  <li>
                    กดปุ่ม <strong>คัดลอก SQL</strong> ด้านล่าง แล้วนำไปวางใน{' '}
                    <strong>Supabase Dashboard → SQL Editor → Run</strong> (รันซ้ำได้ปลอดภัย)
                  </li>
                  <li>
                    กลับมากดปุ่ม <strong>ตรวจสอบตาราง</strong> เพื่อยืนยันว่าสร้างครบทั้ง 5 ตาราง
                  </li>
                  <li>
                    กดปุ่ม <strong>ย้ายข้อมูลเดิมเข้าตารางใหม่</strong> (หากมีข้อมูลเก่าในระบบ ระบบจะย้ายเข้า 5 ตารางให้อัตโนมัติโดยไม่สูญหาย)
                  </li>
                </ol>
              </div>

              {/* Action Toolbar */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopySql()}
                  className="nordic-btn-dark px-4 py-2 text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  {copiedSql ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  {copiedSql ? 'คัดลอก SQL แล้ว' : 'คัดลอก SQL (5 ตาราง)'}
                </button>

                <button
                  type="button"
                  disabled={isCheckingTables}
                  onClick={() => void handleCheckTables(true)}
                  className="nordic-btn-soft px-3.5 py-2 text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isCheckingTables ? 'animate-spin' : ''}`} />
                  ตรวจสอบตาราง
                </button>

                <button
                  type="button"
                  disabled={isMigrating || storageMode !== 'dedicated_tables'}
                  onClick={() => void handleMigrateData()}
                  className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-1.5 transition-colors"
                >
                  <UploadCloud className="w-4 h-4" />
                  {isMigrating ? 'กำลังย้ายข้อมูล...' : 'ย้ายข้อมูลเดิมเข้าตารางใหม่'}
                </button>
              </div>

              {migrationReport && (
                <div
                  className={`rounded-lg px-3.5 py-2.5 text-xs border ${
                    migrationReport.ok
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-rose-50 border-rose-200 text-rose-800'
                  }`}
                >
                  {migrationReport.message}
                </div>
              )}

              {/* SQL Script Code Box */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span className="font-semibold text-slate-700">สคริปต์ SQL สำหรับ Supabase SQL Editor</span>
                  <span className="font-mono text-[11px]">PostgreSQL · Idempotent</span>
                </div>
                <pre className="p-3.5 rounded-xl bg-slate-900 text-slate-100 text-[11px] leading-relaxed font-mono overflow-x-auto max-h-72 border border-slate-800 select-all">
                  {CASHVAN_DB_SCHEMA_SQL}
                </pre>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end">
              <button
                type="button"
                onClick={() => setShowDbModal(false)}
                className="nordic-btn-soft px-4 py-2 text-xs font-semibold"
              >
                ปิดหน้าต่าง
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
