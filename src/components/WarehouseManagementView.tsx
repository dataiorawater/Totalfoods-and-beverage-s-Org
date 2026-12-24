import React, { useMemo, useState } from 'react';
import {
  Building2,
  Check,
  CheckCircle2,
  Copy,
  Database,
  Edit2,
  ExternalLink,
  MapPin,
  Phone,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Truck,
  UserCheck,
  Users,
  Warehouse,
  X,
} from 'lucide-react';
import type {
  Customer,
  FleetVehicle,
  Order,
  StaffUser,
  StockTransferRecord,
  WarehouseColorTone,
  WarehouseRecord,
  WarehouseStatus,
} from '../types';
import {
  DEFAULT_WAREHOUSE_ID,
  MULTI_WAREHOUSE_MIGRATION_SQL,
  WAREHOUSE_COLOR_OPTIONS,
  getWarehouseColorOption,
  normalizeWarehouseId,
  syncAllLocalWarehousesToCloud,
  upsertWarehouseRecord,
} from '../services/warehouseService';

interface WarehouseManagementViewProps {
  warehouses: WarehouseRecord[];
  onUpdateWarehouses: (next: WarehouseRecord[]) => void;
  staffList: StaffUser[];
  orders: Order[];
  customers: Customer[];
  fleetVehicles: FleetVehicle[];
  stockTransfers: StockTransferRecord[];
  currentUser: StaffUser;
  activeWarehouseScope: string;
  canSwitchAll: boolean;
  onSelectWarehouseScope: (scope: string) => void;
  onRefreshWarehouses?: () => Promise<void> | void;
  onShowToast: (
    type: 'success' | 'error' | 'info' | 'warning',
    title: string,
    message?: string
  ) => void;
}

export const WarehouseManagementView: React.FC<WarehouseManagementViewProps> = ({
  warehouses,
  onUpdateWarehouses,
  staffList,
  orders,
  customers,
  fleetVehicles,
  stockTransfers,
  currentUser,
  activeWarehouseScope,
  canSwitchAll,
  onSelectWarehouseScope,
  onRefreshWarehouses,
  onShowToast,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Add / Edit modal state
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingWarehouse, setEditingWarehouse] = useState<WarehouseRecord | null>(null);
  const [formCode, setFormCode] = useState('');
  const [formName, setFormName] = useState('');
  const [formShortName, setFormShortName] = useState('');
  const [formAddress, setFormAddress] = useState('');
  const [formPhone, setFormPhone] = useState('');
  const [formManagerName, setFormManagerName] = useState('');
  const [formLat, setFormLat] = useState('');
  const [formLng, setFormLng] = useState('');
  const [formColorTone, setFormColorTone] = useState<WarehouseColorTone>('blue');
  const [formStatus, setFormStatus] = useState<WarehouseStatus>('active');
  const [formNotes, setFormNotes] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  // SQL migration helper modal
  const [showSqlModal, setShowSqlModal] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);

  const statsByWarehouse = useMemo(() => {
    const map = new Map<
      string,
      { staff: number; orders: number; customers: number; vehicles: number; inTransit: number }
    >();
    const ensure = (id: string) => {
      const key = normalizeWarehouseId(id);
      if (!map.has(key)) {
        map.set(key, { staff: 0, orders: 0, customers: 0, vehicles: 0, inTransit: 0 });
      }
      return map.get(key)!;
    };
    warehouses.forEach((w) => ensure(w.id));
    staffList.forEach((u) => {
      if (u.status !== 'inactive') ensure(u.warehouseId || DEFAULT_WAREHOUSE_ID).staff += 1;
    });
    orders.forEach((o) => {
      ensure(o.warehouseId || DEFAULT_WAREHOUSE_ID).orders += 1;
    });
    customers.forEach((c) => {
      ensure(c.warehouseId || DEFAULT_WAREHOUSE_ID).customers += 1;
    });
    fleetVehicles.forEach((v) => {
      ensure(v.warehouseId || DEFAULT_WAREHOUSE_ID).vehicles += 1;
    });
    stockTransfers.forEach((t) => {
      if (t.status === 'in_transit') {
        ensure(t.fromWarehouseId).inTransit += 1;
        ensure(t.toWarehouseId).inTransit += 1;
      }
    });
    return map;
  }, [warehouses, staffList, orders, customers, fleetVehicles, stockTransfers]);

  const filteredWarehouses = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return warehouses.filter((w) => {
      if (statusFilter !== 'all' && w.status !== statusFilter) return false;
      if (!q) return true;
      return [w.code, w.name, w.shortName, w.address, w.managerName, w.phone]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [warehouses, searchQuery, statusFilter]);

  const summaryKpi = useMemo(() => {
    const activeCount = warehouses.filter((w) => w.status === 'active').length;
    const activeStaff = staffList.filter((u) => u.status !== 'inactive').length;
    const pendingTransfers = stockTransfers.filter((t) => t.status === 'in_transit').length;
    return {
      total: warehouses.length,
      activeCount,
      activeStaff,
      pendingTransfers,
    };
  }, [warehouses, staffList, stockTransfers]);

  const openAddModal = () => {
    const nextNum = warehouses.length + 1;
    setEditingWarehouse(null);
    setFormCode(`WH-${String(nextNum).padStart(2, '0')}`);
    setFormName('');
    setFormShortName('');
    setFormAddress('');
    setFormPhone('');
    setFormManagerName('');
    setFormLat('');
    setFormLng('');
    const presetColors: WarehouseColorTone[] = ['blue', 'emerald', 'amber', 'purple', 'teal', 'rose'];
    setFormColorTone(presetColors[(nextNum - 2) % presetColors.length] || 'blue');
    setFormStatus('active');
    setFormNotes('');
    setIsFormOpen(true);
  };

  const openEditModal = (wh: WarehouseRecord) => {
    setEditingWarehouse(wh);
    setFormCode(wh.code);
    setFormName(wh.name);
    setFormShortName(wh.shortName);
    setFormAddress(wh.address || '');
    setFormPhone(wh.phone || '');
    setFormManagerName(wh.managerName || '');
    setFormLat(wh.lat !== undefined ? String(wh.lat) : '');
    setFormLng(wh.lng !== undefined ? String(wh.lng) : '');
    setFormColorTone(wh.colorTone || 'navy');
    setFormStatus(wh.status);
    setFormNotes(wh.notes || '');
    setIsFormOpen(true);
  };

  const handleSaveWarehouse = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = formCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    const cleanName = formName.trim();
    const cleanShort = (formShortName.trim() || cleanName).slice(0, 32);

    if (!cleanCode) {
      onShowToast('error', 'รหัสคลังไม่ถูกต้อง', 'กรุณาระบุรหัสคลังเป็นตัวอักษรภาษาอังกฤษหรือตัวเลข เช่น WH-02, WH-KKN');
      return;
    }
    if (!cleanName) {
      onShowToast('error', 'ข้อมูลไม่ครบถ้วน', 'กรุณาระบุชื่อคลังสินค้า');
      return;
    }

    const isNew = !editingWarehouse;
    if (isNew && warehouses.some((w) => w.id === cleanCode || w.code === cleanCode)) {
      onShowToast('error', 'รหัสคลังซ้ำ', `รหัสคลัง "${cleanCode}" มีอยู่ในระบบแล้ว`);
      return;
    }

    const parsedLat = formLat.trim() !== '' ? Number(formLat.trim()) : undefined;
    const parsedLng = formLng.trim() !== '' ? Number(formLng.trim()) : undefined;
    if (
      (parsedLat !== undefined && (!Number.isFinite(parsedLat) || parsedLat < -90 || parsedLat > 90)) ||
      (parsedLng !== undefined && (!Number.isFinite(parsedLng) || parsedLng < -180 || parsedLng > 180))
    ) {
      onShowToast('error', 'พิกัดไม่ถูกต้อง', 'กรุณาตรวจสอบค่าละติจูด (-90 ถึง 90) และลองจิจูด (-180 ถึง 180)');
      return;
    }

    setIsSaving(true);
    try {
      const nowIso = new Date().toISOString();
      const record: WarehouseRecord = {
        id: editingWarehouse ? editingWarehouse.id : cleanCode,
        code: editingWarehouse?.isMain ? DEFAULT_WAREHOUSE_ID : cleanCode,
        name: cleanName,
        shortName: cleanShort,
        address: formAddress.trim() || undefined,
        phone: formPhone.trim() || undefined,
        managerName: formManagerName.trim() || undefined,
        lat: parsedLat,
        lng: parsedLng,
        colorTone: formColorTone,
        isMain: editingWarehouse?.isMain || false,
        status: editingWarehouse?.isMain ? 'active' : formStatus,
        notes: formNotes.trim() || undefined,
        createdAt: editingWarehouse?.createdAt || nowIso,
        updatedAt: nowIso,
      };

      const { warehouses: nextList, syncedToCloud } = await upsertWarehouseRecord(
        record,
        currentUser,
        isNew
      );
      onUpdateWarehouses(nextList);
      setIsFormOpen(false);
      setEditingWarehouse(null);
      onShowToast(
        'success',
        isNew ? 'เพิ่มคลังสินค้าใหม่สำเร็จ' : 'บันทึกข้อมูลคลังสินค้าสำเร็จ',
        `${record.name} (${record.code})${syncedToCloud ? ' · ซิงค์ขึ้นคลาวด์ให้ทุกคนแล้ว' : ' · บันทึกในเครื่องแล้ว (รอซิงค์คลาวด์)'}`
      );
    } catch (err) {
      onShowToast(
        'error',
        'บันทึกไม่สำเร็จ',
        err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการบันทึกข้อมูลคลังสินค้า'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      const syncRes = await syncAllLocalWarehousesToCloud();
      onUpdateWarehouses(syncRes.warehouses);
      if (onRefreshWarehouses) {
        await onRefreshWarehouses();
      }
      onShowToast(
        syncRes.syncedToCloud ? 'success' : 'info',
        syncRes.syncedToCloud
          ? `ซิงค์ข้อมูลคลังสินค้า ${syncRes.warehouses.length} คลังขึ้นคลาวด์แล้ว`
          : 'อัปเดตข้อมูลคลังสินค้าแล้ว'
      );
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleCopySql = async () => {
    try {
      await navigator.clipboard.writeText(MULTI_WAREHOUSE_MIGRATION_SQL);
      setCopiedSql(true);
      onShowToast('success', 'คัดลอก SQL Migration แล้ว', 'นำไปวางและกด Run ใน Supabase SQL Editor ได้เลย');
      setTimeout(() => setCopiedSql(false), 2500);
    } catch {
      onShowToast('error', 'คัดลอกไม่สำเร็จ', 'กรุณาเลือกข้อความ SQL และคัดลอกด้วยตนเอง');
    }
  };

  return (
    <div className="space-y-5 pb-10">
      {/* Header Banner */}
      <div className="bg-white dark:bg-[#0D1E38] border border-slate-200/80 dark:border-slate-700/60 rounded-2xl p-4 sm:p-5 shadow-xs">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-[#12376A] text-white flex items-center justify-center shrink-0 shadow-sm">
              <Warehouse className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white tracking-tight">
                  จัดการคลังสินค้า (Multi-Warehouse)
                </h1>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-[#12376A]/10 text-[#12376A] dark:bg-[#1D5297]/30 dark:text-blue-200 border border-[#12376A]/20">
                  {summaryKpi.activeCount} คลังเปิดใช้งาน
                </span>
              </div>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
                เพิ่มสาขา/คลังสินค้าใหม่ในอนาคต กำหนดพิกัดจุดตั้งคลัง และควบคุมการแยกข้อมูลรายคลังทั้งระบบ
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowSqlModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold transition-colors cursor-pointer"
            >
              <Database className="w-3.5 h-3.5 text-[#C98A2E]" />
              SQL อัปเกรดฐานข้อมูล
            </button>
            {onRefreshWarehouses && (
              <button
                type="button"
                onClick={handleRefresh}
                disabled={isRefreshing}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
                รีเฟรช
              </button>
            )}
            <button
              type="button"
              id="btn-add-warehouse"
              onClick={openAddModal}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1D5297] hover:bg-[#12376A] text-white text-xs font-bold shadow-xs transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              เพิ่มคลังสินค้าใหม่
            </button>
          </div>
        </div>

        {/* KPI Summary Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-4 pt-4 border-t border-slate-100 dark:border-slate-700/60 tabular-nums">
          <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/50 p-3">
            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">คลังสินค้าทั้งหมด</div>
            <div className="text-xl font-extrabold text-slate-900 dark:text-white mt-0.5">
              {summaryKpi.total} <span className="text-xs font-medium text-slate-500">คลัง</span>
            </div>
          </div>
          <div className="rounded-xl bg-emerald-50/70 dark:bg-emerald-900/20 border border-emerald-200/70 dark:border-emerald-800/40 p-3">
            <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">เปิดใช้งานปกติ</div>
            <div className="text-xl font-extrabold text-emerald-800 dark:text-emerald-200 mt-0.5">
              {summaryKpi.activeCount} <span className="text-xs font-medium">คลัง</span>
            </div>
          </div>
          <div className="rounded-xl bg-blue-50/70 dark:bg-blue-900/20 border border-blue-200/70 dark:border-blue-800/40 p-3">
            <div className="text-[11px] font-semibold text-[#1D5297] dark:text-blue-300">พนักงานในระบบทั้งหมด</div>
            <div className="text-xl font-extrabold text-[#12376A] dark:text-blue-100 mt-0.5">
              {summaryKpi.activeStaff} <span className="text-xs font-medium">คน</span>
            </div>
          </div>
          <div className="rounded-xl bg-amber-50/70 dark:bg-amber-900/20 border border-amber-200/70 dark:border-amber-800/40 p-3">
            <div className="text-[11px] font-semibold text-amber-800 dark:text-amber-300">ใบโอนระหว่างทาง</div>
            <div className="text-xl font-extrabold text-amber-900 dark:text-amber-200 mt-0.5">
              {summaryKpi.pendingTransfers} <span className="text-xs font-medium">รายการ</span>
            </div>
          </div>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="ค้นหารหัสคลัง, ชื่อคลัง, ที่อยู่, ผู้ดูแล..."
            className="w-full pl-9 pr-3 py-2 text-xs bg-white dark:bg-[#0D1E38] border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1D5297]/25 focus:border-[#1D5297]"
          />
        </div>
        <div className="flex items-center gap-1.5 bg-white dark:bg-[#0D1E38] border border-slate-200 dark:border-slate-700 rounded-xl p-1 self-start sm:self-auto">
          {(
            [
              { id: 'all', label: 'ทั้งหมด' },
              { id: 'active', label: 'เปิดใช้งาน' },
              { id: 'inactive', label: 'ปิดใช้งาน' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                statusFilter === tab.id
                  ? 'bg-[#12376A] text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Warehouse Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {filteredWarehouses.map((wh) => {
          const tone = getWarehouseColorOption(wh.colorTone);
          const stat = statsByWarehouse.get(wh.id) || {
            staff: 0,
            orders: 0,
            customers: 0,
            vehicles: 0,
            inTransit: 0,
          };
          const isCurrentlySelected = activeWarehouseScope === wh.id;

          return (
            <div
              key={wh.id}
              id={`warehouse-card-${wh.id}`}
              className={`bg-white dark:bg-[#0D1E38] rounded-2xl border transition-all flex flex-col justify-between ${
                isCurrentlySelected
                  ? 'border-[#1D5297] ring-2 ring-[#1D5297]/20 shadow-sm'
                  : 'border-slate-200/80 dark:border-slate-700/60 hover:border-slate-300 dark:hover:border-slate-600'
              } ${wh.status === 'inactive' ? 'opacity-70' : ''}`}
            >
              <div className="p-4 sm:p-5 space-y-3.5">
                {/* Top row */}
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-3 min-w-0">
                    <div
                      className={`w-10 h-10 rounded-xl ${tone.swatchClass} text-white flex items-center justify-center shrink-0 font-extrabold text-xs tracking-wider shadow-xs`}
                    >
                      {wh.code.replace(/^WH-/, '').slice(0, 4)}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                          {wh.name}
                        </h3>
                        {wh.isMain && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-[#C98A2E]/15 text-[#9A6518] dark:text-amber-300 border border-[#C98A2E]/30 text-[10px] font-bold">
                            <ShieldCheck className="w-3 h-3" />
                            คลังหลัก
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="font-mono font-bold text-slate-700 dark:text-slate-300">
                          {wh.code}
                        </span>
                        <span>·</span>
                        <span
                          className={`font-semibold ${
                            wh.status === 'active'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {wh.status === 'active' ? 'เปิดใช้งาน' : 'ปิดใช้งาน'}
                        </span>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => openEditModal(wh)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-[#1D5297] hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
                    title="แก้ไขข้อมูลคลังสินค้า"
                  >
                    <Edit2 className="w-4 h-4" />
                  </button>
                </div>

                {/* Details */}
                <div className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
                  {wh.address && (
                    <div className="flex items-start gap-2">
                      <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                      <span className="line-clamp-2">{wh.address}</span>
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    {wh.managerName && (
                      <span className="inline-flex items-center gap-1">
                        <UserCheck className="w-3.5 h-3.5 text-slate-400" />
                        {wh.managerName}
                      </span>
                    )}
                    {wh.phone && (
                      <span className="inline-flex items-center gap-1 tabular-nums">
                        <Phone className="w-3.5 h-3.5 text-slate-400" />
                        {wh.phone}
                      </span>
                    )}
                  </div>
                  {wh.lat !== undefined && wh.lng !== undefined && (
                    <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      พิกัดคลัง: {wh.lat.toFixed(5)}, {wh.lng.toFixed(5)}
                    </div>
                  )}
                </div>

                {/* Counts Grid */}
                <div className="grid grid-cols-4 gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-700/60 tabular-nums text-center">
                  <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 py-1.5 px-1">
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">พนักงาน</div>
                    <div className="text-xs font-extrabold text-slate-900 dark:text-white flex items-center justify-center gap-0.5 mt-0.5">
                      <Users className="w-3 h-3 text-slate-400" />
                      {stat.staff}
                    </div>
                  </div>
                  <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 py-1.5 px-1">
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">ลูกค้า</div>
                    <div className="text-xs font-extrabold text-slate-900 dark:text-white mt-0.5">
                      {stat.customers.toLocaleString()}
                    </div>
                  </div>
                  <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 py-1.5 px-1">
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">ออเดอร์</div>
                    <div className="text-xs font-extrabold text-slate-900 dark:text-white mt-0.5">
                      {stat.orders.toLocaleString()}
                    </div>
                  </div>
                  <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 py-1.5 px-1">
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">รถขนส่ง</div>
                    <div className="text-xs font-extrabold text-slate-900 dark:text-white flex items-center justify-center gap-0.5 mt-0.5">
                      <Truck className="w-3 h-3 text-slate-400" />
                      {stat.vehicles}
                    </div>
                  </div>
                </div>
              </div>

              {/* Card Footer Actions */}
              <div className="px-4 py-2.5 bg-slate-50/70 dark:bg-slate-800/40 border-t border-slate-100 dark:border-slate-700/60 rounded-b-2xl flex items-center justify-between gap-2">
                <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] font-bold ${tone.badgeClass}`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${tone.dotClass}`} />
                  ป้ายแสดง: {wh.shortName}
                </span>

                {canSwitchAll && (
                  <button
                    type="button"
                    onClick={() => {
                      onSelectWarehouseScope(wh.id);
                      onShowToast('info', `สลับมุมมองไปยัง "${wh.name}"`, 'ข้อมูลทุกหน้าจอจะแสดงเฉพาะคลังนี้');
                    }}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                      isCurrentlySelected
                        ? 'bg-[#12376A] text-white'
                        : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:border-[#1D5297] hover:text-[#1D5297]'
                    }`}
                  >
                    {isCurrentlySelected ? (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        กำลังดูคลังนี้
                      </>
                    ) : (
                      <>
                        <ExternalLink className="w-3 h-3" />
                        สลับดูคลังนี้
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Add / Edit Warehouse Modal */}
      {isFormOpen && (
        <div
          data-app-modal-backdrop="true"
          className="fixed inset-0 z-[70] bg-slate-900/55 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
          onClick={() => !isSaving && setIsFormOpen(false)}
        >
          <div
            className="bg-white dark:bg-[#0D1E38] border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl w-full max-w-xl overflow-hidden my-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-[#12376A] text-white flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Building2 className="w-5 h-5 text-amber-300" />
                <div>
                  <h2 className="text-base font-bold">
                    {editingWarehouse ? 'แก้ไขข้อมูลคลังสินค้า' : 'เพิ่มคลังสินค้าใหม่'}
                  </h2>
                  <p className="text-[11px] text-blue-100">
                    {editingWarehouse
                      ? `รหัสคลัง: ${editingWarehouse.code}`
                      : 'รองรับการเปิดคลังสาขาใหม่ แยกพนักงาน สต๊อก ลูกค้า และรถขนส่ง'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => !isSaving && setIsFormOpen(false)}
                className="p-1.5 rounded-lg hover:bg-white/15 text-white/80 hover:text-white transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveWarehouse} className="p-5 space-y-4 max-h-[78vh] overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                    รหัสคลัง (Warehouse Code) *
                  </label>
                  <input
                    id="input-warehouse-code"
                    type="text"
                    required
                    disabled={Boolean(editingWarehouse)}
                    value={formCode}
                    onChange={(e) => setFormCode(e.target.value.toUpperCase())}
                    placeholder="เช่น WH-02, WH-KKN, WH-CHB"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-mono font-bold bg-white dark:bg-slate-800 text-slate-900 dark:text-white disabled:opacity-60"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                    ชื่อย่อบนป้าย (Short Name) *
                  </label>
                  <input
                    id="input-warehouse-short-name"
                    type="text"
                    required
                    value={formShortName}
                    onChange={(e) => setFormShortName(e.target.value)}
                    placeholder="เช่น คลังขอนแก่น, คลังชลบุรี"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                    ชื่อเต็มคลังสินค้า *
                  </label>
                  <input
                    id="input-warehouse-name"
                    type="text"
                    required
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder="เช่น คลังสินค้าสาขาขอนแก่น (ศูนย์ภาคอีสาน)"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                    ที่อยู่คลังสินค้า
                  </label>
                  <textarea
                    rows={2}
                    value={formAddress}
                    onChange={(e) => setFormAddress(e.target.value)}
                    placeholder="เลขที่ตั้ง ถนน ตำบล อำเภอ จังหวัด รหัสไปรษณีย์"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                    ผู้ดูแลคลัง / หัวหน้าสโตร์
                  </label>
                  <input
                    type="text"
                    value={formManagerName}
                    onChange={(e) => setFormManagerName(e.target.value)}
                    placeholder="ชื่อผู้ดูแลคลัง"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                    เบอร์โทรศัพท์ติดต่อคลัง
                  </label>
                  <input
                    type="tel"
                    value={formPhone}
                    onChange={(e) => setFormPhone(e.target.value)}
                    placeholder="เช่น 02-xxx-xxxx หรือ 08x-xxx-xxxx"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-white tabular-nums"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                    พิกัดละติจูดจุดตั้งคลัง (Lat · ไม่บังคับ)
                  </label>
                  <input
                    type="text"
                    value={formLat}
                    onChange={(e) => setFormLat(e.target.value)}
                    placeholder="เช่น 13.7563"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-mono bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                    พิกัดลองจิจูดจุดตั้งคลัง (Lng · ไม่บังคับ)
                  </label>
                  <input
                    type="text"
                    value={formLng}
                    onChange={(e) => setFormLng(e.target.value)}
                    placeholder="เช่น 100.5018"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-mono bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                    สีประจำป้ายคลังสินค้า
                  </label>
                  <div className="grid grid-cols-4 gap-2">
                    {WAREHOUSE_COLOR_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setFormColorTone(opt.value)}
                        className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[11px] font-semibold transition-all cursor-pointer ${
                          formColorTone === opt.value
                            ? 'border-[#1D5297] ring-2 ring-[#1D5297]/20 bg-blue-50/50 dark:bg-blue-900/25 text-slate-900 dark:text-white'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <span className={`w-3 h-3 rounded-full shrink-0 ${opt.swatchClass}`} />
                        <span className="truncate">{opt.label.split(' ')[0]}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {!editingWarehouse?.isMain && (
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                      สถานะคลังสินค้า
                    </label>
                    <select
                      value={formStatus}
                      onChange={(e) => setFormStatus(e.target.value as WarehouseStatus)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-semibold"
                    >
                      <option value="active">เปิดใช้งานปกติ (Active)</option>
                      <option value="inactive">ปิดใช้งานชั่วคราว (เก็บประวัติย้อนหลังไว้)</option>
                    </select>
                  </div>
                )}

                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                    หมายเหตุเพิ่มเติม
                  </label>
                  <input
                    type="text"
                    value={formNotes}
                    onChange={(e) => setFormNotes(e.target.value)}
                    placeholder="เช่น เขตพื้นที่บริการ หรือรายละเอียดคลัง"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-700/60">
                <button
                  type="button"
                  onClick={() => setIsFormOpen(false)}
                  disabled={isSaving}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  id="btn-save-warehouse"
                  disabled={isSaving}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#1D5297] hover:bg-[#12376A] text-white text-xs font-bold shadow-xs cursor-pointer disabled:opacity-50"
                >
                  <Check className="w-4 h-4" />
                  {isSaving ? 'กำลังบันทึก...' : 'บันทึกคลังสินค้า'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Supabase SQL Migration Helper Modal */}
      {showSqlModal && (
        <div
          data-app-modal-backdrop="true"
          className="fixed inset-0 z-[70] bg-slate-900/55 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
          onClick={() => setShowSqlModal(false)}
        >
          <div
            className="bg-white dark:bg-[#0D1E38] border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl w-full max-w-3xl overflow-hidden my-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-[#12376A] text-white flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Database className="w-5 h-5 text-amber-300" />
                <div>
                  <h2 className="text-base font-bold">ชุดคำสั่ง SQL อัปเกรดฐานข้อมูล Supabase (Multi-Warehouse)</h2>
                  <p className="text-[11px] text-blue-100">
                    ปลอดภัย 100% (Idempotent) · ข้อมูลเดิมทั้งหมดจะได้รับรหัส WH-MAIN (คลังหลัก) อัตโนมัติ
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowSqlModal(false)}
                className="p-1.5 rounded-lg hover:bg-white/15 text-white/80 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  คัดลอกคำสั่งด้านล่างไปวางใน <strong>Supabase → SQL Editor</strong> แล้วกด Run เพียงครั้งเดียว
                </p>
                <button
                  type="button"
                  onClick={handleCopySql}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#1D5297] hover:bg-[#12376A] text-white text-xs font-bold cursor-pointer shrink-0"
                >
                  {copiedSql ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedSql ? 'คัดลอกแล้ว' : 'คัดลอก SQL'}
                </button>
              </div>
              <pre className="p-3.5 rounded-xl bg-slate-950 text-slate-100 text-[11px] font-mono overflow-auto max-h-[52vh] leading-relaxed border border-slate-800">
                {MULTI_WAREHOUSE_MIGRATION_SQL}
              </pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
