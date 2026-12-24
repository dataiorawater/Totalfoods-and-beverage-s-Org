import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowRight,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Layers,
  Package,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Send,
  Trash2,
  Truck,
  Warehouse,
  X,
  XCircle,
} from 'lucide-react';
import type {
  FleetVehicle,
  Product,
  StaffUser,
  StockTransferRecord,
  WarehouseRecord,
} from '../types';
import {
  ALL_WAREHOUSES_SCOPE,
  buildTransferSlipPrintHtml,
  cancelStockTransfer,
  computeWarehouseTransferMovements,
  confirmStockTransferReceive,
  createStockTransferDispatch,
  getUserWarehouseId,
  getWarehouseById,
  getWarehouseColorOption,
  normalizeWarehouseId,
} from '../services/warehouseService';

interface StockTransferViewProps {
  warehouses: WarehouseRecord[];
  transfers: StockTransferRecord[];
  onUpdateTransfers: (next: StockTransferRecord[]) => void;
  products: Product[];
  fleetVehicles: FleetVehicle[];
  currentUser: StaffUser;
  activeWarehouseScope: string;
  canSwitchAll: boolean;
  allowedWarehouseIds?: string[] | null;
  canCreate: boolean;
  canReceive: boolean;
  onRefreshTransfers?: () => Promise<void> | void;
  onShowToast: (
    type: 'success' | 'error' | 'info' | 'warning',
    title: string,
    message?: string
  ) => void;
}

type TransferSubTab = 'incoming' | 'outgoing' | 'history' | 'stock_overview';

interface DraftTransferRow {
  rowId: string;
  productId: string;
  sku: string;
  productName: string;
  unit: string;
  sentQty: number;
  note: string;
}

function getTodayYmd(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export const StockTransferView: React.FC<StockTransferViewProps> = ({
  warehouses,
  transfers,
  onUpdateTransfers,
  products,
  fleetVehicles,
  currentUser,
  activeWarehouseScope,
  canSwitchAll,
  allowedWarehouseIds,
  canCreate,
  canReceive,
  onRefreshTransfers,
  onShowToast,
}) => {
  const [subTab, setSubTab] = useState<TransferSubTab>('incoming');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'in_transit' | 'completed' | 'cancelled'>('all');
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Dispatch modal state
  const [isDispatchOpen, setIsDispatchOpen] = useState(false);
  const [dispatchDate, setDispatchDate] = useState(getTodayYmd());
  const [fromWhId, setFromWhId] = useState('');
  const [toWhId, setToWhId] = useState('');
  const [vehiclePlate, setVehiclePlate] = useState('');
  const [driverName, setDriverName] = useState('');
  const [dispatchNote, setDispatchNote] = useState('');
  const [draftRows, setDraftRows] = useState<DraftTransferRow[]>([]);
  const [productPickerQuery, setProductPickerQuery] = useState('');
  const [isSubmittingDispatch, setIsSubmittingDispatch] = useState(false);

  // Receive inspection modal state
  const [receivingTransfer, setReceivingTransfer] = useState<StockTransferRecord | null>(null);
  const [receiveInputs, setReceiveInputs] = useState<
    Record<string, { receivedQty: number; note: string }>
  >({});
  const [receiveNote, setReceiveNote] = useState('');
  const [isSubmittingReceive, setIsSubmittingReceive] = useState(false);

  // Cancel modal state
  const [cancellingTransfer, setCancellingTransfer] = useState<StockTransferRecord | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [isSubmittingCancel, setIsSubmittingCancel] = useState(false);

  const activeWarehouses = useMemo(
    () => warehouses.filter((w) => w.status === 'active'),
    [warehouses]
  );

  const userWarehouseId = useMemo(() => getUserWarehouseId(currentUser), [currentUser]);
  const normalizedAllowedSet = useMemo(() => {
    if (canSwitchAll || !allowedWarehouseIds) return null;
    return new Set(allowedWarehouseIds.map((id) => normalizeWarehouseId(id)));
  }, [canSwitchAll, allowedWarehouseIds]);

  const canSwitchMultiple = useMemo(
    () => canSwitchAll || (normalizedAllowedSet !== null && normalizedAllowedSet.size > 1),
    [canSwitchAll, normalizedAllowedSet]
  );

  const isWhPermitted = (whId?: string | null): boolean => {
    if (canSwitchAll) return true;
    const norm = normalizeWarehouseId(whId);
    if (normalizedAllowedSet) return normalizedAllowedSet.has(norm);
    return norm === userWarehouseId;
  };

  const permittedSourceWarehouses = useMemo(() => {
    if (canSwitchAll || !normalizedAllowedSet) return activeWarehouses;
    const filtered = activeWarehouses.filter((w) => normalizedAllowedSet.has(w.id));
    return filtered.length > 0 ? filtered : activeWarehouses.filter((w) => w.id === userWarehouseId);
  }, [activeWarehouses, canSwitchAll, normalizedAllowedSet, userWarehouseId]);

  const effectiveFocusWarehouseId =
    activeWarehouseScope !== ALL_WAREHOUSES_SCOPE ? activeWarehouseScope : userWarehouseId;

  // Transfers visible to current scope
  const scopedTransfers = useMemo(() => {
    if (activeWarehouseScope === ALL_WAREHOUSES_SCOPE) {
      if (canSwitchAll) return transfers;
      if (normalizedAllowedSet) {
        return transfers.filter(
          (t) =>
            normalizedAllowedSet.has(normalizeWarehouseId(t.fromWarehouseId)) ||
            normalizedAllowedSet.has(normalizeWarehouseId(t.toWarehouseId))
        );
      }
    }
    const target = normalizeWarehouseId(effectiveFocusWarehouseId);
    return transfers.filter(
      (t) =>
        normalizeWarehouseId(t.fromWarehouseId) === target ||
        normalizeWarehouseId(t.toWarehouseId) === target
    );
  }, [transfers, activeWarehouseScope, canSwitchAll, normalizedAllowedSet, effectiveFocusWarehouseId]);

  const incomingPending = useMemo(() => {
    return scopedTransfers.filter((t) => {
      if (t.status !== 'in_transit') return false;
      if (activeWarehouseScope === ALL_WAREHOUSES_SCOPE) {
        if (canSwitchAll) return true;
        if (normalizedAllowedSet) {
          return normalizedAllowedSet.has(normalizeWarehouseId(t.toWarehouseId));
        }
      }
      return normalizeWarehouseId(t.toWarehouseId) === normalizeWarehouseId(effectiveFocusWarehouseId);
    });
  }, [scopedTransfers, activeWarehouseScope, canSwitchAll, normalizedAllowedSet, effectiveFocusWarehouseId]);

  const outgoingPending = useMemo(() => {
    return scopedTransfers.filter((t) => {
      if (t.status !== 'in_transit') return false;
      if (activeWarehouseScope === ALL_WAREHOUSES_SCOPE) {
        if (canSwitchAll) return true;
        if (normalizedAllowedSet) {
          return normalizedAllowedSet.has(normalizeWarehouseId(t.fromWarehouseId));
        }
      }
      return normalizeWarehouseId(t.fromWarehouseId) === normalizeWarehouseId(effectiveFocusWarehouseId);
    });
  }, [scopedTransfers, activeWarehouseScope, canSwitchAll, normalizedAllowedSet, effectiveFocusWarehouseId]);

  const kpi = useMemo(() => {
    const completed = scopedTransfers.filter((t) => t.status === 'completed');
    const withDiff = completed.filter((t) => t.items.some((i) => (i.diffQty ?? 0) !== 0));
    return {
      incomingCount: incomingPending.length,
      outgoingCount: outgoingPending.length,
      completedCount: completed.length,
      diffCount: withDiff.length,
    };
  }, [scopedTransfers, incomingPending.length, outgoingPending.length]);

  const displayedTransfers = useMemo(() => {
    let base =
      subTab === 'incoming'
        ? incomingPending
        : subTab === 'outgoing'
        ? outgoingPending
        : scopedTransfers;

    if (subTab === 'history' && statusFilter !== 'all') {
      base = base.filter((t) => t.status === statusFilter);
    }

    const q = searchQuery.trim().toLowerCase();
    if (!q) return base;
    return base.filter((t) => {
      const fromName = getWarehouseById(warehouses, t.fromWarehouseId).name;
      const toName = getWarehouseById(warehouses, t.toWarehouseId).name;
      const hay = [
        t.transferNumber,
        t.transferDate,
        fromName,
        toName,
        t.vehiclePlate,
        t.driverName,
        t.createdByName,
        t.receivedByName,
        ...t.items.map((i) => i.productName),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [subTab, incomingPending, outgoingPending, scopedTransfers, statusFilter, searchQuery, warehouses]);

  // Unique catalog products grouped by productName for clean selection
  const catalogProducts = useMemo(() => {
    const seen = new Map<string, Product>();
    for (const p of products) {
      const key = p.name.trim().toLowerCase();
      if (!key) continue;
      if (!seen.has(key)) seen.set(key, p);
    }
    return Array.from(seen.values());
  }, [products]);

  const filteredPickerProducts = useMemo(() => {
    const q = productPickerQuery.trim().toLowerCase();
    if (!q) return catalogProducts.slice(0, 40);
    return catalogProducts
      .filter((p) => `${p.name} ${p.sku} ${p.category}`.toLowerCase().includes(q))
      .slice(0, 40);
  }, [catalogProducts, productPickerQuery]);

  // Stock comparison overview across warehouses
  const warehouseMovementMatrix = useMemo(() => {
    const byWh: Record<string, ReturnType<typeof computeWarehouseTransferMovements>> = {};
    const productKeys = new Map<string, { name: string; unit: string }>();
    for (const p of catalogProducts) {
      productKeys.set(p.name.trim().toLowerCase(), { name: p.name, unit: p.unit || 'แพค' });
    }
    for (const wh of permittedSourceWarehouses) {
      const mv = computeWarehouseTransferMovements(transfers, wh.id);
      byWh[wh.id] = mv;
      Object.values(mv).forEach((m) => {
        if (!productKeys.has(m.productKey)) {
          productKeys.set(m.productKey, { name: m.productName, unit: m.unit });
        }
      });
    }
    const rows = Array.from(productKeys.entries())
      .map(([key, meta]) => {
        const hasActivity = permittedSourceWarehouses.some((wh) => Boolean(byWh[wh.id]?.[key]));
        return { key, ...meta, hasActivity };
      })
      .sort((a, b) => {
        if (a.hasActivity !== b.hasActivity) return a.hasActivity ? -1 : 1;
        return a.name.localeCompare(b.name, 'th');
      });
    return { rows, byWh };
  }, [permittedSourceWarehouses, catalogProducts, transfers]);

  const openDispatchModal = () => {
    const candidateFrom =
      activeWarehouseScope !== ALL_WAREHOUSES_SCOPE
        ? normalizeWarehouseId(activeWarehouseScope)
        : userWarehouseId;
    const defaultFrom =
      canSwitchMultiple && isWhPermitted(candidateFrom) ? candidateFrom : userWarehouseId;
    const otherWh = activeWarehouses.find((w) => w.id !== defaultFrom);
    setDispatchDate(getTodayYmd());
    setFromWhId(defaultFrom);
    setToWhId(otherWh ? otherWh.id : '');
    setVehiclePlate('');
    setDriverName('');
    setDispatchNote('');
    setDraftRows([]);
    setProductPickerQuery('');
    setIsDispatchOpen(true);
  };

  const addProductToDraft = (p: Product) => {
    setDraftRows((prev) => {
      const existing = prev.find((r) => r.productName.toLowerCase() === p.name.trim().toLowerCase());
      if (existing) {
        return prev.map((r) =>
          r.rowId === existing.rowId ? { ...r, sentQty: r.sentQty + 10 } : r
        );
      }
      return [
        ...prev,
        {
          rowId: `row_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          productId: p.id,
          sku: p.sku || '',
          productName: p.name,
          unit: p.unit || 'แพค',
          sentQty: 10,
          note: '',
        },
      ];
    });
  };

  const handleDispatchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!toWhId) {
      onShowToast(
        'warning',
        'ยังไม่มีคลังปลายทาง',
        'กรุณาเพิ่มคลังสินค้าสาขาใหม่อย่างน้อย 1 แห่งในเมนู "จัดการคลังสินค้า" ก่อนทำรายการโอนย้าย'
      );
      return;
    }
    if (draftRows.length === 0) {
      onShowToast('error', 'กรุณาเลือกสินค้า', 'เพิ่มสินค้าที่ต้องการส่งโอนอย่างน้อย 1 รายการ');
      return;
    }

    setIsSubmittingDispatch(true);
    try {
      const { record, transfers: nextList } = await createStockTransferDispatch(
        {
          transferDate: dispatchDate,
          fromWarehouseId: fromWhId,
          toWarehouseId: toWhId,
          items: draftRows.map((r) => ({
            productId: r.productId,
            sku: r.sku,
            productName: r.productName,
            unit: r.unit,
            sentQty: r.sentQty,
            note: r.note,
          })),
          vehiclePlate,
          driverName,
          dispatchNote,
        },
        currentUser,
        canSwitchAll,
        allowedWarehouseIds
      );
      onUpdateTransfers(nextList);
      setIsDispatchOpen(false);
      setSubTab('outgoing');
      onShowToast(
        'success',
        `สร้างใบส่งโอน ${record.transferNumber} สำเร็จ`,
        `ส่งจาก ${getWarehouseById(warehouses, record.fromWarehouseId).shortName} → ${getWarehouseById(warehouses, record.toWarehouseId).shortName} (${record.totalSentQty.toLocaleString()} หน่วย)`
      );
    } catch (err) {
      onShowToast(
        'error',
        'สร้างใบส่งโอนไม่สำเร็จ',
        err instanceof Error ? err.message : 'กรุณาตรวจสอบข้อมูลอีกครั้ง'
      );
    } finally {
      setIsSubmittingDispatch(false);
    }
  };

  const openReceiveModal = (trf: StockTransferRecord) => {
    const initial: Record<string, { receivedQty: number; note: string }> = {};
    trf.items.forEach((item) => {
      initial[item.id] = { receivedQty: item.sentQty, note: item.note || '' };
    });
    setReceivingTransfer(trf);
    setReceiveInputs(initial);
    setReceiveNote('');
  };

  const handleConfirmReceive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!receivingTransfer) return;
    setIsSubmittingReceive(true);
    try {
      const { record, transfers: nextList } = await confirmStockTransferReceive(
        receivingTransfer.id,
        receiveInputs,
        receiveNote,
        currentUser,
        canSwitchAll,
        allowedWarehouseIds
      );
      onUpdateTransfers(nextList);
      setReceivingTransfer(null);
      onShowToast(
        'success',
        `ตรวจรับสินค้าเข้าคลังสำเร็จ (${record.transferNumber})`,
        `รับจริง ${(record.totalReceivedQty ?? 0).toLocaleString()} / ${record.totalSentQty.toLocaleString()} หน่วย`
      );
    } catch (err) {
      onShowToast(
        'error',
        'ตรวจรับไม่สำเร็จ',
        err instanceof Error ? err.message : 'กรุณาตรวจสอบสิทธิ์หรือลองใหม่อีกครั้ง'
      );
    } finally {
      setIsSubmittingReceive(false);
    }
  };

  const handleConfirmCancel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancellingTransfer) return;
    setIsSubmittingCancel(true);
    try {
      const { record, transfers: nextList } = await cancelStockTransfer(
        cancellingTransfer.id,
        cancelReason,
        currentUser,
        canSwitchAll,
        allowedWarehouseIds
      );
      onUpdateTransfers(nextList);
      setCancellingTransfer(null);
      setCancelReason('');
      onShowToast('info', `ยกเลิกใบโอน ${record.transferNumber} แล้ว`);
    } catch (err) {
      onShowToast(
        'error',
        'ยกเลิกไม่สำเร็จ',
        err instanceof Error ? err.message : 'เกิดข้อผิดพลาด'
      );
    } finally {
      setIsSubmittingCancel(false);
    }
  };

  const handlePrintTransfer = (trf: StockTransferRecord) => {
    const html = buildTransferSlipPrintHtml(trf, warehouses);
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    document.body.appendChild(iframe);
    const doc = iframe.contentWindow?.document;
    if (doc) {
      doc.open();
      doc.write(html);
      doc.close();
      setTimeout(() => {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
        setTimeout(() => iframe.remove(), 1200);
      }, 250);
    } else {
      iframe.remove();
    }
  };

  const canActorReceiveTransfer = (trf: StockTransferRecord): boolean => {
    if (!canReceive || trf.status !== 'in_transit') return false;
    return isWhPermitted(trf.toWarehouseId);
  };

  const canActorCancelTransfer = (trf: StockTransferRecord): boolean => {
    if (!canCreate || trf.status !== 'in_transit') return false;
    return isWhPermitted(trf.fromWarehouseId);
  };

  const handleRefresh = async () => {
    if (!onRefreshTransfers) return;
    setIsRefreshing(true);
    try {
      await onRefreshTransfers();
      onShowToast('info', 'อัปเดตรายการโอนย้ายล่าสุดแล้ว');
    } finally {
      setIsRefreshing(false);
    }
  };

  return (
    <div className="space-y-5 pb-10">
      {/* Header Banner */}
      <div className="bg-white dark:bg-[#0D1E38] border border-slate-200/80 dark:border-slate-700/60 rounded-2xl p-4 sm:p-5 shadow-xs">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-[#12376A] text-white flex items-center justify-center shrink-0 shadow-sm">
              <ArrowLeftRight className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white tracking-tight">
                  โอนย้ายสินค้าระหว่างคลัง (2 ขั้นตอน)
                </h1>
                {activeWarehouses.length < 2 && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-900/30 dark:text-amber-200">
                    <AlertTriangle className="w-3 h-3" />
                    มี 1 คลัง (เพิ่มคลังใหม่ในเมนู จัดการคลังสินค้า)
                  </span>
                )}
              </div>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
                ขั้นตอนที่ 1 คลังต้นทางสร้างใบส่งโอน → ขั้นตอนที่ 2 คลังปลายทางตรวจรับจำนวนจริงเข้าคลังพร้อมพิมพ์ใบโอน
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onRefreshTransfers && (
              <button
                type="button"
                onClick={handleRefresh}
                disabled={isRefreshing}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 hover:bg-slate-50 text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
                รีเฟรช
              </button>
            )}
            {canCreate && (
              <button
                type="button"
                id="btn-create-stock-transfer"
                onClick={openDispatchModal}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1D5297] hover:bg-[#12376A] text-white text-xs font-bold shadow-xs cursor-pointer"
              >
                <Send className="w-4 h-4" />
                สร้างใบส่งโอนสินค้า
              </button>
            )}
          </div>
        </div>

        {/* KPI Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-4 pt-4 border-t border-slate-100 dark:border-slate-700/60 tabular-nums">
          <button
            type="button"
            onClick={() => setSubTab('incoming')}
            className="text-left rounded-xl bg-amber-50/75 dark:bg-amber-900/20 border border-amber-200/80 dark:border-amber-800/40 p-3 hover:border-amber-400 transition-colors cursor-pointer"
          >
            <div className="text-[11px] font-semibold text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5" />
              รอตรวจรับเข้าคลัง
            </div>
            <div className="text-xl font-extrabold text-amber-900 dark:text-amber-200 mt-0.5">
              {kpi.incomingCount} <span className="text-xs font-medium">ใบ</span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setSubTab('outgoing')}
            className="text-left rounded-xl bg-blue-50/75 dark:bg-blue-900/20 border border-blue-200/80 dark:border-blue-800/40 p-3 hover:border-blue-400 transition-colors cursor-pointer"
          >
            <div className="text-[11px] font-semibold text-[#1D5297] dark:text-blue-300 flex items-center gap-1.5">
              <Truck className="w-3.5 h-3.5" />
              กำลังส่งออก / รอปลายทางรับ
            </div>
            <div className="text-xl font-extrabold text-[#12376A] dark:text-blue-100 mt-0.5">
              {kpi.outgoingCount} <span className="text-xs font-medium">ใบ</span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setSubTab('history');
              setStatusFilter('completed');
            }}
            className="text-left rounded-xl bg-emerald-50/75 dark:bg-emerald-900/20 border border-emerald-200/80 dark:border-emerald-800/40 p-3 hover:border-emerald-400 transition-colors cursor-pointer"
          >
            <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5" />
              รับเข้าคลังสำเร็จแล้ว
            </div>
            <div className="text-xl font-extrabold text-emerald-800 dark:text-emerald-200 mt-0.5">
              {kpi.completedCount} <span className="text-xs font-medium">ใบ</span>
            </div>
          </button>

          <div className="rounded-xl bg-rose-50/70 dark:bg-rose-900/20 border border-rose-200/70 dark:border-rose-800/40 p-3">
            <div className="text-[11px] font-semibold text-rose-700 dark:text-rose-300 flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5" />
              รายการมีผลต่างตอนตรวจรับ
            </div>
            <div className="text-xl font-extrabold text-rose-800 dark:text-rose-200 mt-0.5">
              {kpi.diffCount} <span className="text-xs font-medium">ใบ</span>
            </div>
          </div>
        </div>
      </div>

      {/* Sub-Tabs & Filters */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 overflow-x-auto bg-white dark:bg-[#0D1E38] border border-slate-200 dark:border-slate-700 rounded-xl p-1">
          {(
            [
              { id: 'incoming', label: 'รอตรวจรับเข้าคลัง', count: incomingPending.length },
              { id: 'outgoing', label: 'กำลังส่งออก', count: outgoingPending.length },
              { id: 'history', label: 'ประวัติโอนย้ายทั้งหมด', count: scopedTransfers.length },
              { id: 'stock_overview', label: 'สรุปเคลื่อนไหวรายคลัง', count: undefined },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-colors cursor-pointer ${
                subTab === t.id
                  ? 'bg-[#12376A] text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <span>{t.label}</span>
              {t.count !== undefined && t.count > 0 && (
                <span
                  className={`px-1.5 py-0.2 rounded-md text-[10px] font-extrabold tabular-nums ${
                    subTab === t.id
                      ? 'bg-white/20 text-white'
                      : t.id === 'incoming'
                      ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200'
                      : 'bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-200'
                  }`}
                >
                  {t.count}
                </span>
              )}
            </button>
          ))}
        </div>

        {subTab !== 'stock_overview' && (
          <div className="flex items-center gap-2 flex-wrap">
            <div className="relative flex-1 sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ค้นหาเลขใบโอน, สินค้า, ทะเบียนรถ..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-white dark:bg-[#0D1E38] border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
              />
            </div>
            {subTab === 'history' && (
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
                className="px-2.5 py-1.5 text-xs font-semibold bg-white dark:bg-[#0D1E38] border border-slate-200 dark:border-slate-700 rounded-xl text-slate-700 dark:text-slate-200"
              >
                <option value="all">ทุกสถานะ</option>
                <option value="in_transit">รอปลายทางรับ</option>
                <option value="completed">รับเข้าคลังแล้ว</option>
                <option value="cancelled">ยกเลิกแล้ว</option>
              </select>
            )}
          </div>
        )}
      </div>

      {/* Content Area */}
      {subTab === 'stock_overview' ? (
        <div className="bg-white dark:bg-[#0D1E38] border border-slate-200/80 dark:border-slate-700/60 rounded-2xl overflow-hidden shadow-xs">
          <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-700/60 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-[#1D5297]" />
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                สรุปยอดเคลื่อนไหวจากการโอนย้ายแยกตามคลังสินค้า
              </h2>
            </div>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              แสดงยอดรับเข้า (+), ส่งออก (-), และระหว่างขนส่ง (In-Transit)
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300">
                  <th className="py-2.5 px-4 font-bold">สินค้า</th>
                  <th className="py-2.5 px-3 font-bold text-center">หน่วย</th>
                  {permittedSourceWarehouses.map((wh) => {
                    const tone = getWarehouseColorOption(wh.colorTone);
                    return (
                      <th key={wh.id} className="py-2.5 px-3 font-bold text-right min-w-[140px]">
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] ${tone.badgeClass}`}>
                          <span className={`w-1.5 h-1.5 rounded-full ${tone.dotClass}`} />
                          {wh.shortName}
                        </span>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-700/50 tabular-nums">
                {warehouseMovementMatrix.rows.slice(0, 50).map((row) => (
                  <tr key={row.key} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-2.5 px-4 font-semibold text-slate-900 dark:text-white">
                      {row.name}
                    </td>
                    <td className="py-2.5 px-3 text-center text-slate-500">{row.unit}</td>
                    {permittedSourceWarehouses.map((wh) => {
                      const mv = warehouseMovementMatrix.byWh[wh.id]?.[row.key];
                      if (!mv) {
                        return (
                          <td key={wh.id} className="py-2.5 px-3 text-right text-slate-300 dark:text-slate-600">
                            -
                          </td>
                        );
                      }
                      return (
                        <td key={wh.id} className="py-2.5 px-3 text-right">
                          <div
                            className={`font-extrabold ${
                              mv.netDelta > 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : mv.netDelta < 0
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            {mv.netDelta > 0 ? `+${mv.netDelta.toLocaleString()}` : mv.netDelta.toLocaleString()}
                          </div>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400 space-x-1.5">
                            {mv.receivedInQty > 0 && <span>รับ +{mv.receivedInQty}</span>}
                            {mv.sentOutQty > 0 && <span>ส่ง -{mv.sentOutQty}</span>}
                            {mv.inTransitInQty > 0 && (
                              <span className="text-amber-600 font-semibold">รอรับ +{mv.inTransitInQty}</span>
                            )}
                            {mv.inTransitOutQty > 0 && (
                              <span className="text-blue-600 font-semibold">รอส่ง -{mv.inTransitOutQty}</span>
                            )}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
                {warehouseMovementMatrix.rows.length === 0 && (
                  <tr>
                    <td colSpan={permittedSourceWarehouses.length + 2} className="py-10 text-center text-slate-400">
                      ยังไม่มีข้อมูลรายการสินค้า
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : displayedTransfers.length === 0 ? (
        <div className="bg-white dark:bg-[#0D1E38] border border-slate-200/80 dark:border-slate-700/60 rounded-2xl p-10 text-center space-y-2.5">
          <div className="w-12 h-12 rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-400 flex items-center justify-center mx-auto">
            <ArrowLeftRight className="w-6 h-6" />
          </div>
          <h3 className="text-sm font-bold text-slate-800 dark:text-white">
            {subTab === 'incoming'
              ? 'ไม่มีสินค้ารอตรวจรับเข้าคลังในขณะนี้'
              : subTab === 'outgoing'
              ? 'ไม่มีใบส่งโอนที่รอปลายทางรับในขณะนี้'
              : 'ยังไม่มีประวัติการโอนย้ายสินค้าระหว่างคลัง'}
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            {canCreate
              ? 'กดปุ่ม "สร้างใบส่งโอนสินค้า" ด้านบนเพื่อเริ่มต้นโอนสินค้าระหว่างคลังแบบ 2 ขั้นตอน'
              : 'เมื่อมีการส่งโอนสินค้ามายังคลังของคุณ รายการจะปรากฏที่นี่ทันที'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {displayedTransfers.map((trf) => {
            const fromWh = getWarehouseById(warehouses, trf.fromWarehouseId);
            const toWh = getWarehouseById(warehouses, trf.toWarehouseId);
            const fromTone = getWarehouseColorOption(fromWh.colorTone);
            const toTone = getWarehouseColorOption(toWh.colorTone);
            const hasDiff =
              trf.status === 'completed' && trf.items.some((i) => (i.diffQty ?? 0) !== 0);

            return (
              <div
                key={trf.id}
                id={`transfer-card-${trf.id}`}
                className="bg-white dark:bg-[#0D1E38] border border-slate-200/80 dark:border-slate-700/60 rounded-2xl p-4 sm:p-5 shadow-xs space-y-3"
              >
                {/* Top Header */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="flex items-center flex-wrap gap-2">
                    <span className="font-mono text-sm font-extrabold text-[#12376A] dark:text-blue-200">
                      {trf.transferNumber}
                    </span>
                    <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      วันที่ {trf.transferDate}
                    </span>
                    {trf.status === 'in_transit' && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-900/30 dark:text-amber-200">
                        <Clock className="w-3 h-3" />
                        กำลังขนส่ง · รอปลายทางตรวจรับ
                      </span>
                    )}
                    {trf.status === 'completed' && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-200">
                        <CheckCircle2 className="w-3 h-3" />
                        ตรวจรับเข้าคลังแล้ว
                      </span>
                    )}
                    {trf.status === 'cancelled' && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-slate-100 text-slate-600 border border-slate-200 dark:bg-slate-800 dark:text-slate-300">
                        <XCircle className="w-3 h-3" />
                        ยกเลิกแล้ว
                      </span>
                    )}
                    {hasDiff && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                        <AlertTriangle className="w-3 h-3" />
                        มีผลต่างจำนวนรับ
                      </span>
                    )}
                  </div>

                  {/* Action Buttons */}
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => handlePrintTransfer(trf)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      พิมพ์ใบโอน
                    </button>
                    {canActorCancelTransfer(trf) && (
                      <button
                        type="button"
                        onClick={() => {
                          setCancellingTransfer(trf);
                          setCancelReason('');
                        }}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-rose-200 text-rose-600 hover:bg-rose-50 text-xs font-semibold cursor-pointer"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        ยกเลิก
                      </button>
                    )}
                    {canActorReceiveTransfer(trf) && (
                      <button
                        type="button"
                        id={`btn-receive-transfer-${trf.id}`}
                        onClick={() => openReceiveModal(trf)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs cursor-pointer"
                      >
                        <ClipboardCheck className="w-3.5 h-3.5" />
                        ตรวจรับเข้าคลัง
                      </button>
                    )}
                  </div>
                </div>

                {/* Route Bar */}
                <div className="flex flex-wrap items-center gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-700/50 text-xs">
                  <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border font-bold ${fromTone.badgeClass}`}>
                    <Warehouse className="w-3.5 h-3.5" />
                    ต้นทาง: {fromWh.name}
                  </span>
                  <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
                  <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border font-bold ${toTone.badgeClass}`}>
                    <Warehouse className="w-3.5 h-3.5" />
                    ปลายทาง: {toWh.name}
                  </span>
                  {(trf.vehiclePlate || trf.driverName) && (
                    <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 sm:ml-auto">
                      <Truck className="w-3.5 h-3.5 text-slate-400" />
                      {trf.vehiclePlate || '-'} {trf.driverName ? `· ${trf.driverName}` : ''}
                    </span>
                  )}
                </div>

                {/* Items Table */}
                <div className="overflow-x-auto border border-slate-100 dark:border-slate-700/60 rounded-xl">
                  <table className="w-full text-xs text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50/90 dark:bg-slate-800/80 text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-700">
                        <th className="py-2 px-3 font-semibold">รายการสินค้า</th>
                        <th className="py-2 px-3 font-semibold text-right">จำนวนส่ง</th>
                        <th className="py-2 px-3 font-semibold text-right">จำนวนรับจริง</th>
                        <th className="py-2 px-3 font-semibold text-center">ผลต่าง</th>
                        <th className="py-2 px-3 font-semibold">หมายเหตุ</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-700/40 tabular-nums">
                      {trf.items.map((item) => {
                        const diff = item.diffQty ?? 0;
                        return (
                          <tr key={item.id}>
                            <td className="py-2 px-3 font-semibold text-slate-900 dark:text-white">
                              {item.productName}
                              <span className="text-[11px] font-normal text-slate-400 ml-1.5">
                                ({item.unit})
                              </span>
                            </td>
                            <td className="py-2 px-3 text-right font-bold text-slate-800 dark:text-slate-200">
                              {item.sentQty.toLocaleString()}
                            </td>
                            <td className="py-2 px-3 text-right font-bold text-emerald-700 dark:text-emerald-300">
                              {trf.status === 'completed'
                                ? (item.receivedQty ?? item.sentQty).toLocaleString()
                                : '-'}
                            </td>
                            <td className="py-2 px-3 text-center font-bold">
                              {trf.status === 'completed' ? (
                                diff === 0 ? (
                                  <span className="text-emerald-600">ครบ</span>
                                ) : (
                                  <span className="text-rose-600">
                                    {diff > 0 ? `+${diff}` : diff}
                                  </span>
                                )
                              ) : (
                                <span className="text-slate-400">-</span>
                              )}
                            </td>
                            <td className="py-2 px-3 text-slate-500 dark:text-slate-400">
                              {item.note || '-'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Footer audit info */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 pt-1">
                  <div>
                    ส่งโอนโดย <strong className="text-slate-700 dark:text-slate-200">{trf.createdByName}</strong>
                    {trf.dispatchNote ? ` · หมายเหตุ: ${trf.dispatchNote}` : ''}
                  </div>
                  <div>
                    {trf.status === 'completed' && trf.receivedByName && (
                      <span>
                        ตรวจรับโดย{' '}
                        <strong className="text-emerald-700 dark:text-emerald-300">
                          {trf.receivedByName}
                        </strong>
                        {trf.receiveNote ? ` · ${trf.receiveNote}` : ''}
                      </span>
                    )}
                    {trf.status === 'cancelled' && trf.cancelledByName && (
                      <span className="text-rose-600">
                        ยกเลิกโดย {trf.cancelledByName}: {trf.cancelReason}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal 1: Create Dispatch Transfer */}
      {isDispatchOpen && (
        <div
          data-app-modal-backdrop="true"
          className="fixed inset-0 z-[70] bg-slate-900/55 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
          onClick={() => !isSubmittingDispatch && setIsDispatchOpen(false)}
        >
          <div
            className="bg-white dark:bg-[#0D1E38] border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl w-full max-w-3xl overflow-hidden my-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-[#12376A] text-white flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Send className="w-5 h-5 text-amber-300" />
                <div>
                  <h2 className="text-base font-bold">ขั้นตอนที่ 1: สร้างใบส่งโอนสินค้าระหว่างคลัง</h2>
                  <p className="text-[11px] text-blue-100">
                    เมื่อบันทึกแล้ว สถานะจะเป็น &ldquo;รอปลายทางตรวจรับ&rdquo; เพื่อให้คลังปลายทางยืนยันเข้าคลัง
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => !isSubmittingDispatch && setIsDispatchOpen(false)}
                className="p-1.5 rounded-lg hover:bg-white/15 text-white/80 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              onSubmit={handleDispatchSubmit}
              className="p-5 space-y-4 max-h-[80vh] overflow-y-auto"
            >
              {/* Source & Destination */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                    คลังต้นทาง (ผู้ส่งโอน) *
                  </label>
                  <select
                    id="select-transfer-from-wh"
                    value={fromWhId}
                    disabled={!canSwitchMultiple}
                    onChange={(e) => {
                      const nextFrom = e.target.value;
                      setFromWhId(nextFrom);
                      if (toWhId === nextFrom) {
                        const alt = activeWarehouses.find((w) => w.id !== nextFrom);
                        setToWhId(alt ? alt.id : '');
                      }
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold bg-white dark:bg-slate-800 text-slate-900 dark:text-white disabled:opacity-70"
                  >
                    {permittedSourceWarehouses.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name} ({w.code})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                    คลังปลายทาง (ผู้รับเข้า) *
                  </label>
                  <select
                    id="select-transfer-to-wh"
                    value={toWhId}
                    required
                    onChange={(e) => setToWhId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                  >
                    <option value="">-- เลือกคลังปลายทาง --</option>
                    {activeWarehouses
                      .filter((w) => w.id !== fromWhId)
                      .map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name} ({w.code})
                        </option>
                      ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                    วันที่ส่งโอน *
                  </label>
                  <input
                    type="date"
                    required
                    value={dispatchDate}
                    onChange={(e) => setDispatchDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-white tabular-nums"
                  />
                </div>
              </div>

              {/* Transport info */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                    ทะเบียนรถขนส่ง (ไม่บังคับ)
                  </label>
                  <input
                    type="text"
                    list="transfer-vehicle-plates"
                    value={vehiclePlate}
                    onChange={(e) => {
                      setVehiclePlate(e.target.value);
                      const found = fleetVehicles.find((v) => v.plateNumber === e.target.value);
                      if (found?.driverName && !driverName) setDriverName(found.driverName);
                    }}
                    placeholder="เช่น 1ฒศ-8899"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                  />
                  <datalist id="transfer-vehicle-plates">
                    {fleetVehicles.map((v) => (
                      <option key={v.id} value={v.plateNumber}>
                        {v.plateNumber} {v.driverName ? `(${v.driverName})` : ''}
                      </option>
                    ))}
                  </datalist>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                    พนักงานขับรถ / ผู้นำส่ง
                  </label>
                  <input
                    type="text"
                    value={driverName}
                    onChange={(e) => setDriverName(e.target.value)}
                    placeholder="ชื่อผู้ขับรถ"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                    หมายเหตุใบโอน
                  </label>
                  <input
                    type="text"
                    value={dispatchNote}
                    onChange={(e) => setDispatchNote(e.target.value)}
                    placeholder="เช่น เติมสต๊อกสาขารอบเช้า"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              {/* Product Picker */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-700 p-3 space-y-2.5 bg-slate-50/70 dark:bg-slate-800/40">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label className="text-xs font-bold text-slate-800 dark:text-white flex items-center gap-1.5">
                    <Package className="w-4 h-4 text-[#1D5297]" />
                    เลือกสินค้าจากแคตตาล็อกกลาง
                  </label>
                  <div className="relative w-full sm:w-64">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={productPickerQuery}
                      onChange={(e) => setProductPickerQuery(e.target.value)}
                      placeholder="ค้นหาชื่อสินค้า หรือ SKU..."
                      className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                  {filteredPickerProducts.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => addProductToDraft(p)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-[#1D5297] hover:text-[#1D5297] text-[11px] font-semibold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
                    >
                      <Plus className="w-3 h-3 text-[#1D5297]" />
                      {p.name}
                    </button>
                  ))}
                  {filteredPickerProducts.length === 0 && (
                    <span className="text-xs text-slate-400">ไม่พบสินค้าที่ตรงกับคำค้นหา</span>
                  )}
                </div>
              </div>

              {/* Selected Transfer Items */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                    รายการสินค้าที่จะส่งโอน ({draftRows.length} รายการ)
                  </span>
                  <span className="text-xs font-extrabold text-[#12376A] dark:text-blue-200 tabular-nums">
                    รวม {draftRows.reduce((s, r) => s + (Number(r.sentQty) || 0), 0).toLocaleString()} หน่วย
                  </span>
                </div>

                {draftRows.length === 0 ? (
                  <div className="py-6 text-center rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-xs text-slate-400">
                    คลิกเลือกสินค้าจากด้านบนเพื่อเพิ่มลงใบส่งโอน
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-700/60 border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
                    {draftRows.map((row) => (
                      <div
                        key={row.rowId}
                        className="p-2.5 bg-white dark:bg-slate-800/60 flex flex-col sm:flex-row sm:items-center gap-2"
                      >
                        <div className="flex-1 min-w-0">
                          <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                            {row.productName}
                          </div>
                          <div className="text-[10px] text-slate-400">หน่วย: {row.unit}</div>
                        </div>
                        <div className="flex items-center gap-2">
                          <input
                            type="number"
                            min={1}
                            required
                            value={row.sentQty}
                            onChange={(e) => {
                              const qty = Math.max(1, Number(e.target.value) || 1);
                              setDraftRows((prev) =>
                                prev.map((r) => (r.rowId === row.rowId ? { ...r, sentQty: qty } : r))
                              );
                            }}
                            className="w-24 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-600 text-xs font-bold text-right tabular-nums bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                          />
                          <input
                            type="text"
                            value={row.note}
                            onChange={(e) =>
                              setDraftRows((prev) =>
                                prev.map((r) =>
                                  r.rowId === row.rowId ? { ...r, note: e.target.value } : r
                                )
                              )
                            }
                            placeholder="หมายเหตุสินค้า..."
                            className="w-36 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-600 text-xs bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setDraftRows((prev) => prev.filter((r) => r.rowId !== row.rowId))
                            }
                            className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-900/30 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-700/60">
                <button
                  type="button"
                  onClick={() => setIsDispatchOpen(false)}
                  disabled={isSubmittingDispatch}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  id="btn-submit-transfer-dispatch"
                  disabled={isSubmittingDispatch || draftRows.length === 0 || !toWhId}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#1D5297] hover:bg-[#12376A] text-white text-xs font-bold shadow-xs cursor-pointer disabled:opacity-50"
                >
                  <Send className="w-4 h-4" />
                  {isSubmittingDispatch ? 'กำลังส่งโอน...' : 'ยืนยันสร้างใบส่งโอน'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 2: Destination Receive Inspection */}
      {receivingTransfer && (
        <div
          data-app-modal-backdrop="true"
          className="fixed inset-0 z-[70] bg-slate-900/55 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
          onClick={() => !isSubmittingReceive && setReceivingTransfer(null)}
        >
          <div
            className="bg-white dark:bg-[#0D1E38] border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl w-full max-w-2xl overflow-hidden my-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-emerald-700 text-white flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <ClipboardCheck className="w-5 h-5 text-emerald-200" />
                <div>
                  <h2 className="text-base font-bold">
                    ขั้นตอนที่ 2: ตรวจรับสินค้าเข้าคลัง ({receivingTransfer.transferNumber})
                  </h2>
                  <p className="text-[11px] text-emerald-100">
                    จาก {getWarehouseById(warehouses, receivingTransfer.fromWarehouseId).name} → เข้า{' '}
                    {getWarehouseById(warehouses, receivingTransfer.toWarehouseId).name}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => !isSubmittingReceive && setReceivingTransfer(null)}
                className="p-1.5 rounded-lg hover:bg-white/15 text-white/80 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              onSubmit={handleConfirmReceive}
              className="p-5 space-y-4 max-h-[78vh] overflow-y-auto"
            >
              <div className="divide-y divide-slate-100 dark:divide-slate-700/60 border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
                {receivingTransfer.items.map((item) => {
                  const state = receiveInputs[item.id] || {
                    receivedQty: item.sentQty,
                    note: item.note || '',
                  };
                  const diff = state.receivedQty - item.sentQty;
                  return (
                    <div
                      key={item.id}
                      className="p-3 bg-white dark:bg-slate-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-bold text-slate-900 dark:text-white">
                          {item.productName}
                        </div>
                        <div className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                          จำนวนที่ต้นทางส่งมา: <strong>{item.sentQty.toLocaleString()}</strong>{' '}
                          {item.unit}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                            รับจริง:
                          </span>
                          <input
                            type="number"
                            min={0}
                            required
                            value={state.receivedQty}
                            onChange={(e) => {
                              const val = Math.max(0, Number(e.target.value) || 0);
                              setReceiveInputs((prev) => ({
                                ...prev,
                                [item.id]: { ...state, receivedQty: val },
                              }));
                            }}
                            className="w-24 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-600 text-xs font-extrabold text-right tabular-nums bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                          />
                        </div>
                        <span
                          className={`text-[11px] font-bold px-2 py-0.5 rounded-md tabular-nums ${
                            diff === 0
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-rose-50 text-rose-700'
                          }`}
                        >
                          {diff === 0 ? 'ครบตรงยอด' : diff > 0 ? `เกิน +${diff}` : `ขาด ${diff}`}
                        </span>
                        <input
                          type="text"
                          value={state.note}
                          onChange={(e) =>
                            setReceiveInputs((prev) => ({
                              ...prev,
                              [item.id]: { ...state, note: e.target.value },
                            }))
                          }
                          placeholder="หมายเหตุ (ถ้าขาด/ชำรุด)"
                          className="w-40 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-600 text-xs bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                  หมายเหตุการตรวจรับภาพรวม (ไม่บังคับ)
                </label>
                <input
                  type="text"
                  value={receiveNote}
                  onChange={(e) => setReceiveNote(e.target.value)}
                  placeholder="เช่น ตรวจนับครบถ้วน สภาพสินค้าเรียบร้อย"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-700/60">
                <button
                  type="button"
                  onClick={() => setReceivingTransfer(null)}
                  disabled={isSubmittingReceive}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  id="btn-confirm-transfer-receive"
                  disabled={isSubmittingReceive}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs cursor-pointer disabled:opacity-50"
                >
                  <Check className="w-4 h-4" />
                  {isSubmittingReceive ? 'กำลังบันทึก...' : 'ยืนยันรับสินค้าเข้าคลัง'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 3: Cancel Transfer */}
      {cancellingTransfer && (
        <div
          data-app-modal-backdrop="true"
          className="fixed inset-0 z-[70] bg-slate-900/55 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
          onClick={() => !isSubmittingCancel && setCancellingTransfer(null)}
        >
          <div
            className="bg-white dark:bg-[#0D1E38] border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl w-full max-w-md overflow-hidden my-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 bg-rose-600 text-white flex items-center justify-between">
              <h3 className="text-sm font-bold">
                ยกเลิกใบโอน {cancellingTransfer.transferNumber}
              </h3>
              <button
                type="button"
                onClick={() => !isSubmittingCancel && setCancellingTransfer(null)}
                className="p-1 rounded-lg hover:bg-white/15 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleConfirmCancel} className="p-5 space-y-4">
              <p className="text-xs text-slate-600 dark:text-slate-300">
                ใบโอนนี้ยังไม่ได้รับเข้าคลังปลายทาง หากยกเลิกแล้วจะไม่สามารถย้อนกลับได้
              </p>
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                  เหตุผลในการยกเลิก *
                </label>
                <input
                  type="text"
                  required
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  placeholder="เช่น คีย์จำนวนผิด หรือยกเลิกรอบรถ"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                />
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCancellingTransfer(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
                >
                  ปิด
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingCancel}
                  className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {isSubmittingCancel ? 'กำลังยกเลิก...' : 'ยืนยันยกเลิกใบโอน'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
