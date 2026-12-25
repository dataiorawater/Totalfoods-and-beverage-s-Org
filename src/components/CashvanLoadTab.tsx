import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Package,
  Plus,
  Search,
  Truck,
  XCircle,
} from 'lucide-react';
import type {
  CashvanLoadRequest,
  CashvanLoadRequestItem,
  CashvanReturnRecord,
  CashvanTripRecord,
  CashvanVanStockRow,
  FleetVehicle,
  Product,
  Route,
  StaffUser,
  WarehouseRecord,
  WarehouseStockBalanceRow,
} from '../types';
import {
  findLatestVehicleCarryOver,
} from '../services/cashvanService';
import {
  getTodayYmdLocal,
  normalizeInventoryProductKey,
  resolveDefaultUnitForProduct,
} from '../services/warehouseInventoryService';

interface CashvanLoadTabProps {
  activeTrip: CashvanTripRecord | null;
  trips: CashvanTripRecord[];
  loads: CashvanLoadRequest[];
  returns: CashvanReturnRecord[];
  activeTripLedger: CashvanVanStockRow[];
  warehouseBalances: WarehouseStockBalanceRow[];
  products: Product[];
  fleetVehicles: FleetVehicle[];
  routes: Route[];
  staffList: StaffUser[];
  warehouses: WarehouseRecord[];
  writeWarehouseId: string;
  currentUser: StaffUser;
  canLoad: boolean;
  canApproveStock: boolean;
  onCreateTrip: (params: {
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
  }) => Promise<CashvanTripRecord>;
  onSubmitLoadRequest: (params: {
    trip: CashvanTripRecord;
    requestType: 'initial' | 'topup';
    items: CashvanLoadRequestItem[];
    note?: string;
  }) => Promise<void>;
  onApproveLoadRequest: (params: {
    load: CashvanLoadRequest;
    approvedItems: Array<{ productName: string; approvedQty: number; note?: string }>;
    storeNote?: string;
  }) => Promise<void>;
  onRejectLoadRequest: (loadId: string, reason: string) => Promise<void>;
  onSelectTrip: (tripId: string) => void;
}

export const CashvanLoadTab: React.FC<CashvanLoadTabProps> = ({
  activeTrip,
  trips,
  loads,
  returns,
  activeTripLedger,
  warehouseBalances,
  products,
  fleetVehicles,
  routes,
  staffList,
  warehouses,
  writeWarehouseId,
  currentUser,
  canLoad,
  canApproveStock,
  onCreateTrip,
  onSubmitLoadRequest,
  onApproveLoadRequest,
  onRejectLoadRequest,
  onSelectTrip,
}) => {
  const [showNewTripForm, setShowNewTripForm] = useState(false);
  const [newTripDate, setNewTripDate] = useState(getTodayYmdLocal());
  const [newWarehouseId, setNewWarehouseId] = useState(writeWarehouseId);
  const [newVehiclePlate, setNewVehiclePlate] = useState(fleetVehicles[0]?.plateNumber || '');
  const [customVehiclePlate, setCustomVehiclePlate] = useState('');
  const [newRouteId, setNewRouteId] = useState('');
  const [newSalespersonId, setNewSalespersonId] = useState(currentUser.id || '');
  const [newTripNote, setNewTripNote] = useState('');
  const [isCreatingTrip, setIsCreatingTrip] = useState(false);

  // Load request draft
  const [productSearch, setProductSearch] = useState('');
  const [draftQtyByKey, setDraftQtyByKey] = useState<Record<string, number>>({});
  const [loadNote, setLoadNote] = useState('');
  const [isSubmittingLoad, setIsSubmittingLoad] = useState(false);

  // Store approval state
  const [approvingLoadId, setApprovingLoadId] = useState<string | null>(null);
  const [storeApprovedQtyByItem, setStoreApprovedQtyByItem] = useState<Record<string, number>>({});
  const [storeNote, setStoreNote] = useState('');
  const [rejectReasonByLoad, setRejectReasonByLoad] = useState<Record<string, string>>({});
  const [busyApproveId, setBusyApproveId] = useState<string | null>(null);

  const balanceByKey = useMemo(() => {
    const map = new Map<string, WarehouseStockBalanceRow>();
    warehouseBalances.forEach((b) => map.set(b.productKey, b));
    return map;
  }, [warehouseBalances]);

  const effectiveNewPlate = (
    newVehiclePlate === '__custom__' ? customVehiclePlate : newVehiclePlate
  ).trim();

  const detectedCarryOver = useMemo(() => {
    if (!effectiveNewPlate) return { items: [] };
    return findLatestVehicleCarryOver({
      vehiclePlate: effectiveNewPlate,
      warehouseId: newWarehouseId || writeWarehouseId,
      trips,
      returns,
    });
  }, [effectiveNewPlate, newWarehouseId, writeWarehouseId, trips, returns]);

  const pendingLoadsQueue = useMemo(
    () =>
      loads
        .filter((l) => l.status === 'pending')
        .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt)),
    [loads]
  );

  const activeTripLoads = useMemo(
    () =>
      activeTrip
        ? loads
            .filter((l) => l.tripId === activeTrip.id)
            .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt))
        : [],
    [loads, activeTrip]
  );

  const catalogRows = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    const sorted = [...products].sort((a, b) => a.name.localeCompare(b.name, 'th'));
    return sorted.filter((p) => {
      if (!q) return true;
      return `${p.name} ${p.sku || ''} ${p.category || ''}`.toLowerCase().includes(q);
    });
  }, [products, productSearch]);

  const draftSummary = useMemo(() => {
    let totalItems = 0;
    let totalQty = 0;
    let overStockCount = 0;
    for (const p of products) {
      const key = normalizeInventoryProductKey(p.name);
      const qty = Math.max(0, Math.floor(Number(draftQtyByKey[key]) || 0));
      if (qty > 0) {
        totalItems += 1;
        totalQty += qty;
        const whBal = balanceByKey.get(key)?.systemBalance ?? 0;
        if (whBal > 0 && qty > whBal) overStockCount += 1;
      }
    }
    return { totalItems, totalQty, overStockCount };
  }, [products, draftQtyByKey, balanceByKey]);

  const handleCreateTrip = async () => {
    if (!effectiveNewPlate) return;
    setIsCreatingTrip(true);
    try {
      const matchedFleet = fleetVehicles.find((v) => v.plateNumber === effectiveNewPlate);
      const matchedRoute = routes.find((r) => r.id === newRouteId);
      const matchedStaff =
        staffList.find((s) => s.id === newSalespersonId) || currentUser;

      await onCreateTrip({
        tripDate: newTripDate || getTodayYmdLocal(),
        warehouseId: newWarehouseId || writeWarehouseId,
        vehiclePlate: effectiveNewPlate,
        vehicleId: matchedFleet?.id,
        vehicleName: matchedFleet?.vehicleType || matchedFleet?.nickname,
        routeId: matchedRoute?.id,
        routeName: matchedRoute?.name,
        salespersonId: matchedStaff.id,
        salespersonName: matchedStaff.name || matchedStaff.email,
        note: newTripNote.trim() || undefined,
      });
      setShowNewTripForm(false);
      setNewTripNote('');
    } finally {
      setIsCreatingTrip(false);
    }
  };

  const handleCopyPreviousLoad = () => {
    if (!activeTrip) return;
    const prevApproved = loads.find(
      (l) =>
        l.status === 'approved' &&
        l.vehiclePlate.toLowerCase() === activeTrip.vehiclePlate.toLowerCase() &&
        l.tripId !== activeTrip.id
    );
    if (!prevApproved) return;
    const next: Record<string, number> = {};
    for (const it of prevApproved.items) {
      const qty = it.approvedQty || it.requestedQty;
      if (qty > 0) {
        next[normalizeInventoryProductKey(it.productName)] = qty;
      }
    }
    setDraftQtyByKey(next);
  };

  const handleSubmitLoad = async () => {
    if (!activeTrip || draftSummary.totalQty <= 0) return;
    setIsSubmittingLoad(true);
    try {
      const items: CashvanLoadRequestItem[] = [];
      for (const p of products) {
        const key = normalizeInventoryProductKey(p.name);
        const qty = Math.max(0, Math.floor(Number(draftQtyByKey[key]) || 0));
        if (qty <= 0) continue;
        items.push({
          productId: p.id,
          sku: p.sku,
          productName: p.name,
          unit: resolveDefaultUnitForProduct(p.name, p.unit),
          requestedQty: qty,
          approvedQty: qty,
          unitPrice: p.price || 0,
        });
      }
      const hasApprovedLoad = activeTripLoads.some((l) => l.status === 'approved');
      await onSubmitLoadRequest({
        trip: activeTrip,
        requestType: hasApprovedLoad ? 'topup' : 'initial',
        items,
        note: loadNote.trim() || undefined,
      });
      setDraftQtyByKey({});
      setLoadNote('');
    } finally {
      setIsSubmittingLoad(false);
    }
  };

  const startApprovingLoad = (load: CashvanLoadRequest) => {
    setApprovingLoadId(load.id);
    const init: Record<string, number> = {};
    load.items.forEach((it) => {
      init[normalizeInventoryProductKey(it.productName)] = it.requestedQty;
    });
    setStoreApprovedQtyByItem(init);
    setStoreNote('');
  };

  const confirmApproveLoad = async (load: CashvanLoadRequest) => {
    setBusyApproveId(load.id);
    try {
      const approvedItems = load.items.map((it) => {
        const key = normalizeInventoryProductKey(it.productName);
        const qty =
          storeApprovedQtyByItem[key] !== undefined
            ? Math.max(0, Math.floor(Number(storeApprovedQtyByItem[key]) || 0))
            : it.requestedQty;
        return {
          productName: it.productName,
          approvedQty: qty,
        };
      });
      await onApproveLoadRequest({
        load,
        approvedItems,
        storeNote: storeNote.trim() || undefined,
      });
      setApprovingLoadId(null);
      setStoreNote('');
    } finally {
      setBusyApproveId(null);
    }
  };

  const canRequestMoreOnActiveTrip =
    canLoad &&
    activeTrip &&
    activeTrip.status !== 'closed' &&
    activeTrip.status !== 'pending_return' &&
    activeTrip.status !== 'pending_settlement';

  return (
    <div className="space-y-5">
      {/* Top Action Bar: Open Trip + Pending Store Approvals Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900">
            เบิกสินค้าขึ้นรถ & คิวสโตร์อนุมัติจ่ายคลัง
          </h3>
          <p className="text-xs text-slate-500">
            เปิดรอบวิ่งประจำวัน ดึงยอดยกมาอัตโนมัติ และให้สโตร์ตรวจรับจ่ายตัดสต็อกคลังจริง
          </p>
        </div>
        {canLoad && (
          <button
            type="button"
            onClick={() => setShowNewTripForm((v) => !v)}
            className="nordic-btn-dark px-4 py-2.5 text-sm font-medium inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 min-h-[44px]"
          >
            <Plus className="w-4 h-4" />
            เปิดรอบวิ่งรถใหม่
          </button>
        )}
      </div>

      {/* Create New Trip Drawer/Card */}
      {showNewTripForm && canLoad && (
        <div className="nordic-card p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Truck className="w-4 h-4 text-[#1D5297]" />
              เปิดรอบวิ่งหน่วยรถขายเงินสด
            </h4>
            <button
              type="button"
              onClick={() => setShowNewTripForm(false)}
              className="text-xs text-slate-500 hover:text-slate-800"
            >
              ปิด
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">วันที่วิ่งรถ</label>
              <input
                type="date"
                value={newTripDate}
                onChange={(e) => setNewTripDate(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">คลังสินค้าต้นทาง</label>
              <select
                value={newWarehouseId}
                onChange={(e) => setNewWarehouseId(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 bg-white"
              >
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">ทะเบียนรถ *</label>
              <select
                value={newVehiclePlate}
                onChange={(e) => setNewVehiclePlate(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 bg-white"
              >
                <option value="">-- เลือกรถ --</option>
                {fleetVehicles.map((v) => (
                  <option key={v.id} value={v.plateNumber}>
                    {v.plateNumber}
                    {v.nickname ? ` (${v.nickname})` : ''}
                  </option>
                ))}
                <option value="__custom__">+ กรอกทะเบียนรถเอง</option>
              </select>
              {newVehiclePlate === '__custom__' && (
                <input
                  type="text"
                  value={customVehiclePlate}
                  onChange={(e) => setCustomVehiclePlate(e.target.value)}
                  placeholder="ระบุทะเบียน เช่น 1ฒข-1234"
                  className="w-full mt-1.5 px-3 py-1.5 text-sm rounded-lg border border-slate-200"
                />
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">พนักงานขายประจำรถ</label>
              <select
                value={newSalespersonId}
                onChange={(e) => setNewSalespersonId(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 bg-white"
              >
                <option value={currentUser.id}>{currentUser.name} (ฉัน)</option>
                {staffList
                  .filter((s) => s.id !== currentUser.id && s.status !== 'inactive')
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">สายวิ่ง (ถ้ามี)</label>
              <select
                value={newRouteId}
                onChange={(e) => setNewRouteId(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 bg-white"
              >
                <option value="">-- ไม่ระบุสาย --</option>
                {routes.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {detectedCarryOver.items.length > 0 && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
              <div className="font-semibold">
                พบสินค้าค้างรถยกมาจากรอบก่อนของรถ {effectiveNewPlate} ({detectedCarryOver.items.length} รายการ) — ระบบจะดึงเป็นยอดตั้งต้นให้อัตโนมัติ
              </div>
              <div className="text-amber-800">
                {detectedCarryOver.items
                  .map((i) => `${i.productName} ×${i.qty} ${i.unit}`)
                  .join(' · ')}
              </div>
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <input
              type="text"
              value={newTripNote}
              onChange={(e) => setNewTripNote(e.target.value)}
              placeholder="หมายเหตุรอบวิ่ง (ไม่บังคับ)"
              className="flex-1 px-3 py-2 text-sm rounded-lg border border-slate-200"
            />
            <button
              type="button"
              disabled={!effectiveNewPlate || isCreatingTrip}
              onClick={handleCreateTrip}
              className="nordic-btn-dark px-5 py-2.5 text-sm font-medium disabled:opacity-50 whitespace-nowrap"
            >
              {isCreatingTrip ? 'กำลังเปิดรอบ...' : 'ยืนยันเปิดรอบวิ่ง'}
            </button>
          </div>
        </div>
      )}

      {/* Store Approval Queue (Priority Panel for Store Staff) */}
      {canApproveStock && pendingLoadsQueue.length > 0 && (
        <div className="nordic-card p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <ClipboardCheck className="w-4 h-4 text-amber-600" />
                คิวรอสโตร์ตรวจจ่ายสินค้าขึ้นรถ ({pendingLoadsQueue.length} ใบ)
              </h4>
              <p className="text-xs text-slate-500">
                ตรวจนับจำนวนจริงก่อนกดอนุมัติ ระบบจะตัดสต็อกออกจากคลังสินค้าให้อัตโนมัติ
              </p>
            </div>
          </div>

          <div className="divide-y divide-slate-100">
            {pendingLoadsQueue.map((load) => {
              const isInspecting = approvingLoadId === load.id;
              return (
                <div key={load.id} className="py-3.5 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold text-slate-900 flex items-center gap-2 flex-wrap">
                        <span className="font-mono">{load.documentNumber}</span>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span>รถ {load.vehiclePlate}</span>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span className="text-slate-600 font-normal">{load.driverName}</span>
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {load.requestType === 'topup' ? 'เบิกเพิ่มระหว่างวัน' : 'เบิกตั้งต้นรอบ'} · ขอเบิก{' '}
                        <strong className="font-mono text-slate-800">
                          {load.totalRequestedQty.toLocaleString('th-TH')}
                        </strong>{' '}
                        หน่วย ({load.items.length} รายการ)
                        {load.note ? ` · ${load.note}` : ''}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => onSelectTrip(load.tripId)}
                        className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg"
                      >
                        ดูรอบนี้
                      </button>
                      {!isInspecting ? (
                        <button
                          type="button"
                          onClick={() => startApprovingLoad(load)}
                          className="nordic-btn-dark px-3.5 py-2 text-xs font-medium"
                        >
                          ตรวจนับและอนุมัติจ่าย
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setApprovingLoadId(null)}
                          className="nordic-btn-soft px-3 py-1.5 text-xs font-medium"
                        >
                          ซ่อน
                        </button>
                      )}
                    </div>
                  </div>

                  {isInspecting && (
                    <div className="bg-slate-50 rounded-xl p-4 border border-slate-200 space-y-3">
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="text-slate-500 border-b border-slate-200">
                              <th className="py-2 text-left font-medium">สินค้า</th>
                              <th className="py-2 text-right font-medium">คงเหลือคลัง</th>
                              <th className="py-2 text-right font-medium">ขอเบิก</th>
                              <th className="py-2 text-right font-medium">จำนวนจ่ายจริง</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200/70">
                            {load.items.map((it) => {
                              const key = normalizeInventoryProductKey(it.productName);
                              const whBal = balanceByKey.get(key)?.systemBalance ?? 0;
                              const val =
                                storeApprovedQtyByItem[key] !== undefined
                                  ? storeApprovedQtyByItem[key]
                                  : it.requestedQty;
                              return (
                                <tr key={key}>
                                  <td className="py-2 font-medium text-slate-800">
                                    {it.productName} ({it.unit})
                                  </td>
                                  <td className="py-2 text-right font-mono text-slate-600">
                                    {whBal.toLocaleString('th-TH')}
                                  </td>
                                  <td className="py-2 text-right font-mono text-slate-700">
                                    {it.requestedQty.toLocaleString('th-TH')}
                                  </td>
                                  <td className="py-2 text-right">
                                    <input
                                      type="number"
                                      min={0}
                                      value={val}
                                      onChange={(e) =>
                                        setStoreApprovedQtyByItem((prev) => ({
                                          ...prev,
                                          [key]: Math.max(0, Math.floor(Number(e.target.value) || 0)),
                                        }))
                                      }
                                      className="w-24 px-2 py-1 text-right font-mono font-semibold rounded border border-slate-300 bg-white"
                                    />
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>

                      <div className="flex flex-col sm:flex-row gap-2.5 sm:items-center justify-between pt-2">
                        <input
                          type="text"
                          value={storeNote}
                          onChange={(e) => setStoreNote(e.target.value)}
                          placeholder="หมายเหตุสโตร์ (เช่น จ่ายตามของจริงในคลัง)"
                          className="flex-1 px-3 py-2 text-xs rounded-lg border border-slate-200 bg-white"
                        />
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={busyApproveId === load.id}
                            onClick={() => {
                              const reason =
                                rejectReasonByLoad[load.id]?.trim() || 'สโตร์ปฏิเสธคำขอเบิก';
                              void onRejectLoadRequest(load.id, reason);
                              setApprovingLoadId(null);
                            }}
                            className="px-3 py-2 text-xs font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-lg inline-flex items-center gap-1"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            ไม่อนุมัติ
                          </button>
                          <button
                            type="button"
                            disabled={busyApproveId === load.id}
                            onClick={() => confirmApproveLoad(load)}
                            className="nordic-btn-dark px-4 py-2 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                          >
                            <CheckCircle2 className="w-4 h-4" />
                            {busyApproveId === load.id
                              ? 'กำลังตัดสต็อกคลัง...'
                              : 'อนุมัติจ่ายและตัดสต็อกคลัง'}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Active Trip Load Request Form & Live Van Stock */}
      {!activeTrip ? (
        <div className="nordic-card p-8 text-center space-y-3">
          <Package className="w-10 h-10 text-slate-400 mx-auto" />
          <h4 className="text-base font-semibold text-slate-900">
            ยังไม่ได้เลือกรอบวิ่งหน่วยรถขายเงินสด
          </h4>
          <p className="text-sm text-slate-500">
            กดปุ่ม “เปิดรอบวิ่งรถใหม่” ด้านบน หรือเลือกรอบวิ่งที่มีอยู่เพื่อทำรายการเบิกสินค้าขึ้นรถ
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Left 7 cols: Request Stock Form */}
          <div className="xl:col-span-7 nordic-card p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-bold text-slate-900">
                  {activeTripLoads.some((l) => l.status === 'approved')
                    ? 'เบิกสินค้าเพิ่มระหว่างวัน (Mid-day Top-up)'
                    : 'บันทึกขอเบิกสินค้าขึ้นรถ'}
                </h4>
                <p className="text-xs text-slate-500">
                  รอบ {activeTrip.tripCode} · รถ {activeTrip.vehiclePlate} · คลัง{' '}
                  {warehouses.find((w) => w.id === activeTrip.warehouseId)?.name ||
                    activeTrip.warehouseId}
                </p>
              </div>
              {canRequestMoreOnActiveTrip && (
                <button
                  type="button"
                  onClick={handleCopyPreviousLoad}
                  className="nordic-btn-soft px-3 py-1.5 text-xs font-medium inline-flex items-center gap-1.5 self-start"
                >
                  <Copy className="w-3.5 h-3.5" />
                  คัดลอกจากรอบก่อน
                </button>
              )}
            </div>

            {!canRequestMoreOnActiveTrip ? (
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600">
                รอบวิ่งนี้อยู่ในสถานะปิดรอบหรือกำลังตรวจรับคืน ไม่สามารถขอเบิกสินค้าเพิ่มได้
              </div>
            ) : (
              <>
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={productSearch}
                    onChange={(e) => setProductSearch(e.target.value)}
                    placeholder="ค้นหาชื่อสินค้า หรือ SKU เพื่อระบุจำนวนขอเบิก..."
                    className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200"
                  />
                </div>

                <div className="max-h-[420px] overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100">
                  {catalogRows.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-500">ไม่พบรายการสินค้า</div>
                  ) : (
                    catalogRows.map((prod) => {
                      const key = normalizeInventoryProductKey(prod.name);
                      const whBal = balanceByKey.get(key)?.systemBalance ?? 0;
                      const currentQty = draftQtyByKey[key] || 0;
                      const isOver = whBal > 0 && currentQty > whBal;

                      return (
                        <div
                          key={prod.id || prod.name}
                          className={`px-3.5 py-2.5 flex items-center justify-between gap-3 ${
                            currentQty > 0 ? 'bg-blue-50/40' : ''
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-medium text-slate-900 truncate">
                              {prod.name}
                            </div>
                            <div className="text-xs text-slate-500 flex items-center gap-2 flex-wrap">
                              <span className="font-mono">฿{(prod.price || 0).toLocaleString('th-TH')}/{prod.unit || 'แพค'}</span>
                              <span aria-hidden="true">·</span>
                              <span className={whBal <= 0 ? 'text-amber-700' : 'text-slate-600'}>
                                คงเหลือคลัง:{' '}
                                <strong className="font-mono">
                                  {whBal.toLocaleString('th-TH')}
                                </strong>
                              </span>
                              {isOver && (
                                <span className="text-rose-600 font-medium inline-flex items-center gap-0.5">
                                  <AlertTriangle className="w-3 h-3" /> เกินยอดคลัง
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                setDraftQtyByKey((prev) => ({
                                  ...prev,
                                  [key]: Math.max(0, (prev[key] || 0) - 1),
                                }))
                              }
                              className="w-9 h-9 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 font-bold text-slate-700"
                            >
                              -
                            </button>
                            <input
                              type="number"
                              min={0}
                              value={currentQty || ''}
                              placeholder="0"
                              onChange={(e) =>
                                setDraftQtyByKey((prev) => ({
                                  ...prev,
                                  [key]: Math.max(0, Math.floor(Number(e.target.value) || 0)),
                                }))
                              }
                              className="w-20 h-9 px-2 text-center text-sm font-mono font-semibold rounded-lg border border-slate-200 bg-white"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setDraftQtyByKey((prev) => ({
                                  ...prev,
                                  [key]: (prev[key] || 0) + 1,
                                }))
                              }
                              className="w-9 h-9 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 font-bold text-slate-700"
                            >
                              +
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                  <input
                    type="text"
                    value={loadNote}
                    onChange={(e) => setLoadNote(e.target.value)}
                    placeholder="หมายเหตุใบขอเบิก (เช่น เติมสินค้าวิ่งบ่าย)"
                    className="flex-1 px-3 py-2 text-sm rounded-lg border border-slate-200"
                  />
                  <button
                    type="button"
                    disabled={draftSummary.totalQty <= 0 || isSubmittingLoad}
                    onClick={handleSubmitLoad}
                    className="nordic-btn-dark px-5 py-2.5 text-sm font-semibold disabled:opacity-50 whitespace-nowrap min-h-[44px]"
                  >
                    {isSubmittingLoad
                      ? 'กำลังส่งคำขอ...'
                      : `ส่งใบขอเบิกให้สโตร์ (${draftSummary.totalQty.toLocaleString('th-TH')} หน่วย)`}
                  </button>
                </div>
              </>
            )}
          </div>

          {/* Right 5 cols: Live Van Stock + Load History */}
          <div className="xl:col-span-5 space-y-4">
            <div className="nordic-card p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-bold text-slate-900">สต็อกคงเหลือบนรถตอนนี้</h4>
                <span className="text-xs font-mono text-slate-500">
                  {activeTripLedger.length} รายการ
                </span>
              </div>
              {activeTripLedger.length === 0 ? (
                <p className="text-xs text-slate-500 py-4 text-center">
                  ยังไม่มีสต็อกบนรถ ส่งใบเบิกแล้วรอสโตร์อนุมัติเพื่อเริ่มขาย
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="text-slate-500 border-b border-slate-200">
                        <th className="py-2 text-left font-medium">สินค้า</th>
                        <th className="py-2 text-right font-medium">ยกมา</th>
                        <th className="py-2 text-right font-medium">เบิก</th>
                        <th className="py-2 text-right font-medium">ออก</th>
                        <th className="py-2 text-right font-medium">เหลือ</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {activeTripLedger.map((r) => (
                        <tr key={r.productKey}>
                          <td className="py-2 font-medium text-slate-800">{r.productName}</td>
                          <td className="py-2 text-right font-mono text-slate-500">
                            {r.openingCarryOverQty}
                          </td>
                          <td className="py-2 text-right font-mono text-slate-700">
                            {r.approvedLoadQty}
                            {r.pendingLoadQty > 0 && (
                              <span className="text-amber-600"> (+{r.pendingLoadQty})</span>
                            )}
                          </td>
                          <td className="py-2 text-right font-mono text-slate-600">
                            {r.totalOutQty}
                          </td>
                          <td
                            className={`py-2 text-right font-mono font-bold ${
                              r.systemRemainingQty <= 0 ? 'text-rose-600' : 'text-[#12376A]'
                            }`}
                          >
                            {r.systemRemainingQty}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="nordic-card p-5 space-y-3">
              <h4 className="text-sm font-bold text-slate-900">
                ประวัติใบเบิกของรอบนี้ ({activeTripLoads.length})
              </h4>
              {activeTripLoads.length === 0 ? (
                <p className="text-xs text-slate-500">ยังไม่มีใบขอเบิกในรอบนี้</p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {activeTripLoads.map((l) => (
                    <div key={l.id} className="py-2.5 space-y-1 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-slate-800">
                          {l.documentNumber}
                        </span>
                        <span
                          className={`font-semibold ${
                            l.status === 'approved'
                              ? 'text-emerald-700'
                              : l.status === 'rejected'
                              ? 'text-rose-700'
                              : 'text-amber-700'
                          }`}
                        >
                          {l.status === 'approved'
                            ? 'สโตร์อนุมัติแล้ว'
                            : l.status === 'rejected'
                            ? 'ไม่อนุมัติ'
                            : 'รอสโตร์อนุมัติ'}
                        </span>
                      </div>
                      <div className="text-slate-500">
                        ขอ {l.totalRequestedQty} · อนุมัติ {l.status === 'approved' ? l.totalApprovedQty : '-'} หน่วย
                        {l.inventoryDocumentNumber ? ` · คลัง ${l.inventoryDocumentNumber}` : ''}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
