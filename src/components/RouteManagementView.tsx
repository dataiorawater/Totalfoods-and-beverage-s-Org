import React, { useEffect, useMemo, useState } from 'react';
import {
  Route,
  Customer,
  StoreCheckIn,
  StaffUser,
  DailyRouteSchedule,
  RouteScheduleHistoryEntry,
  RouteScheduleActionType,
} from '../types';
import {
  Navigation,
  Plus,
  Save,
  RefreshCw,
  Calendar,
  History,
  Trash2,
  Edit2,
  X,
} from 'lucide-react';
import { doesRouteBelongToUser, getTodayDateIso } from '../utils/callPlanUtils';
import { getDataScope, getScopedTeamMembers } from '../services/permissions';
import { CallPlanCalendarModal } from './CallPlanCalendarModal';
import { ConfirmModal } from './ConfirmModal';

interface RouteManagementViewProps {
  routes: Route[];
  customers?: Customer[];
  checkIns?: StoreCheckIn[];
  staffList?: StaffUser[];
  currentUser?: StaffUser;
  dailySchedules?: Record<string, DailyRouteSchedule>;
  routeScheduleHistory?: RouteScheduleHistoryEntry[];
  onRefreshRouteSchedules?: () => Promise<void>;
  onClearRouteCache?: () => Promise<void>;
  sheetsConnected?: boolean;
  onSaveDailySchedule?: (
    dateStr: string,
    schedule: DailyRouteSchedule,
    meta?: { actionType?: RouteScheduleActionType; notes?: string }
  ) => void;
  onBatchSaveDailySchedules?: (
    schedules: Record<string, DailyRouteSchedule>,
    meta?: { actionType?: RouteScheduleActionType; notes?: string; targetDateLabel?: string }
  ) => void;
  onDeleteDailySchedule?: (
    dateStr: string,
    meta?: { actionType?: RouteScheduleActionType; notes?: string }
  ) => void;
  onSaveRoute: (route: Route) => Promise<boolean>;
  onDeleteRoute: (routeId: string) => Promise<boolean>;
  isProcessing: boolean;
}

const EMPTY_ROUTE_DRAFT: Partial<Route> = {
  id: '',
  name: '',
  salesrepName: '',
  notes: '',
};

export const RouteManagementView: React.FC<RouteManagementViewProps> = ({
  routes,
  customers = [],
  checkIns = [],
  staffList = [],
  currentUser,
  dailySchedules = {},
  routeScheduleHistory = [],
  onRefreshRouteSchedules,
  onClearRouteCache,
  sheetsConnected = false,
  onSaveDailySchedule,
  onBatchSaveDailySchedules,
  onDeleteDailySchedule,
  onSaveRoute,
  onDeleteRoute,
  isProcessing,
}) => {
  const [isRouteModalOpen, setIsRouteModalOpen] = useState(false);
  const [isEditingExisting, setIsEditingExisting] = useState(false);
  const [editingRoute, setEditingRoute] = useState<Partial<Route>>(EMPTY_ROUTE_DRAFT);
  const [routeToDelete, setRouteToDelete] = useState<Route | null>(null);
  const [isClearCacheConfirmOpen, setIsClearCacheConfirmOpen] = useState(false);

  const [isCalendarModalOpen, setIsCalendarModalOpen] = useState(false);
  const [calendarInitialMode, setCalendarInitialMode] = useState<'calendar' | 'history'>('calendar');
  const [selectedCalendarDate, setSelectedCalendarDate] = useState<string>(() => getTodayDateIso());

  const visibleRoutes = useMemo(() => {
    if (!currentUser) return routes;
    const scope = getDataScope(currentUser, 'sales');
    if (scope === 'all') return routes;
    if (scope === 'team') {
      const teamMembers = getScopedTeamMembers(currentUser, staffList, 'sales');
      return routes.filter((r) => teamMembers.some((member) => doesRouteBelongToUser(r, member)));
    }
    return routes.filter((r) => doesRouteBelongToUser(r, currentUser));
  }, [routes, currentUser, staffList]);

  // Close route modal on Escape key
  useEffect(() => {
    if (!isRouteModalOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isProcessing) {
        setIsRouteModalOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isRouteModalOpen, isProcessing]);

  const handleOpenAddRoute = () => {
    setIsEditingExisting(false);
    setEditingRoute({ ...EMPTY_ROUTE_DRAFT });
    setIsRouteModalOpen(true);
  };

  const handleOpenEditRoute = (route: Route) => {
    setIsEditingExisting(true);
    setEditingRoute({ ...route });
    setIsRouteModalOpen(true);
  };

  const handleCloseRouteModal = () => {
    if (isProcessing) return;
    setIsRouteModalOpen(false);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedId = (editingRoute.id || '').trim();
    const trimmedName = (editingRoute.name || '').trim();
    if (!trimmedId || !trimmedName) return;

    const success = await onSaveRoute({
      ...editingRoute,
      id: trimmedId,
      name: trimmedName,
      salesrepName: (editingRoute.salesrepName || '').trim(),
      notes: (editingRoute.notes || '').trim(),
    } as Route);

    if (success) {
      setIsRouteModalOpen(false);
      setEditingRoute(EMPTY_ROUTE_DRAFT);
    }
  };

  const handleConfirmDeleteRoute = async () => {
    if (!routeToDelete) return;
    const targetId = routeToDelete.id;
    setRouteToDelete(null);
    await onDeleteRoute(targetId);
  };

  const handleConfirmClearCache = async () => {
    setIsClearCacheConfirmOpen(false);
    if (onClearRouteCache) {
      await onClearRouteCache();
    }
  };

  return (
    <div className="w-full space-y-5 pb-16 animate-in fade-in slide-in-from-bottom-4 duration-300">
      <div className="w-full bg-white rounded-2xl shadow-xs border border-slate-200/80 overflow-hidden flex flex-col">
        {/* Header */}
        <div className="p-5 border-b border-slate-100 flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-white">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
              <Navigation className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight leading-tight truncate">
                จัดการสายการเข้าเยี่ยม (Routes)
              </h1>
              <p className="text-xs text-slate-500 mt-1 tabular-nums truncate">
                {routes.length} สายการเข้าเยี่ยม · กำหนดรหัสสาย โซนพื้นที่ และพนักงานขายประจำสาย
              </p>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-2 self-start lg:self-auto shrink-0 flex-wrap">
            {onClearRouteCache && (
              <button
                type="button"
                disabled={isProcessing}
                onClick={() => setIsClearCacheConfirmOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-white hover:bg-rose-50 text-rose-600 text-xs font-semibold transition-colors cursor-pointer border border-rose-200 disabled:opacity-50 whitespace-nowrap"
                title="ล้างแคชข้อมูลสายวิ่ง แผนรายวัน และประวัติที่ค้างในเครื่อง แล้วดึงข้อมูลล่าสุดจาก Google Sheets"
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                <span>ล้างแคชสายวิ่ง</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setCalendarInitialMode('history');
                setIsCalendarModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors cursor-pointer border border-slate-200 whitespace-nowrap tabular-nums"
              title="ดูประวัติการตั้งค่าและการเปลี่ยนสายวิ่งทั้งหมด (ซิงค์ Google Sheets)"
            >
              <History className="w-3.5 h-3.5 text-blue-600 shrink-0" />
              <span>
                ประวัติสายวิ่ง
                {routeScheduleHistory.length > 0 ? ` (${routeScheduleHistory.length})` : ''}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setCalendarInitialMode('calendar');
                setIsCalendarModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200/80 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap tabular-nums"
              title="เปิดปฏิทินจำลองเพื่อจัดตารางสายวิ่งรายวันและกำหนดวันไหนวิ่งสายไหนได้ด้วยตัวเอง"
            >
              <Calendar className="w-3.5 h-3.5 text-blue-600 shrink-0" />
              <span>
                ปฏิทินแผนวิ่งสาย
                {Object.keys(dailySchedules).length > 0
                  ? ` (${Object.keys(dailySchedules).length})`
                  : ''}
              </span>
            </button>

            <button
              id="btn-open-add-route"
              type="button"
              onClick={handleOpenAddRoute}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>เพิ่มสายเข้าเยี่ยม</span>
            </button>
          </div>
        </div>

        {/* Content: Routes Table */}
        <div className="overflow-x-auto flex-1 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50/80 text-slate-500 text-xs border-b border-slate-200/80">
              <tr>
                <th className="px-5 py-3 font-semibold whitespace-nowrap">รหัสสาย</th>
                <th className="px-5 py-3 font-semibold whitespace-nowrap">ชื่อสาย</th>
                <th className="px-5 py-3 font-semibold whitespace-nowrap">เซลล์ผู้ดูแล</th>
                <th className="px-5 py-3 font-semibold text-right whitespace-nowrap">จัดการ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleRoutes.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-5 py-14 text-center">
                    <p className="text-sm font-semibold text-slate-700">ยังไม่มีข้อมูลสายการเข้าเยี่ยม</p>
                    <p className="text-xs text-slate-500 mt-1">
                      เริ่มต้นเพิ่มสายการเข้าเยี่ยมเพื่อกำหนดรหัสสายและพนักงานขายประจำสาย
                    </p>
                    <button
                      type="button"
                      onClick={handleOpenAddRoute}
                      className="mt-4 inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                      <span>เพิ่มสายเข้าเยี่ยม</span>
                    </button>
                  </td>
                </tr>
              ) : (
                visibleRoutes.map((r, idx) => (
                  <tr key={`${r.id || r.name}-${idx}`} className="hover:bg-blue-50/30 transition-colors">
                    <td className="px-5 py-3.5 font-bold text-blue-700 font-mono text-xs whitespace-nowrap">
                      {r.id}
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="font-semibold text-slate-900 text-sm">{r.name}</div>
                      {r.notes && <div className="text-xs text-slate-500 mt-0.5">{r.notes}</div>}
                    </td>
                    <td className="px-5 py-3.5 text-slate-600 text-xs font-medium whitespace-nowrap">
                      {r.salesrepName || '-'}
                    </td>
                    <td className="px-5 py-3.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          id={`btn-edit-route-${r.id}`}
                          type="button"
                          onClick={() => handleOpenEditRoute(r)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 hover:border-blue-300 hover:bg-blue-50/70 text-slate-700 hover:text-blue-700 font-semibold text-xs transition-colors cursor-pointer"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                          <span>แก้ไข</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setRouteToDelete(r)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 hover:border-rose-300 hover:bg-rose-50 text-slate-500 hover:text-rose-600 font-semibold text-xs transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>ลบ</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Visit Route Popup Modal */}
      {isRouteModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="route-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              handleCloseRouteModal();
            }
          }}
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5 animate-in fade-in duration-150"
        >
          <form
            onSubmit={handleSave}
            className="w-full max-w-xl max-h-[90vh] bg-white rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden animate-in zoom-in-95 duration-150"
          >
            {/* Modal Header */}
            <div className="px-5 py-4 border-b border-slate-200/80 flex items-center justify-between gap-3 bg-white shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
                  {isEditingExisting ? <Edit2 className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                </div>
                <div className="min-w-0">
                  <h4 id="route-modal-title" className="text-sm sm:text-base font-bold text-slate-900 truncate">
                    {isEditingExisting ? `แก้ไขสายการเข้าเยี่ยม: ${editingRoute.id}` : 'เพิ่มสายการเข้าเยี่ยมใหม่'}
                  </h4>
                  <p className="text-xs text-slate-500 truncate">
                    กำหนดรหัสสาย โซนพื้นที่ และพนักงานขายผู้รับผิดชอบ
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="ปิดหน้าต่าง"
                onClick={handleCloseRouteModal}
                disabled={isProcessing}
                className="text-slate-400 hover:text-slate-700 hover:bg-slate-100 p-2 rounded-xl transition-colors cursor-pointer disabled:opacity-50 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 overflow-y-auto flex-1 space-y-4 bg-slate-50/50">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    รหัสสาย (Route ID) *
                  </label>
                  <input
                    id="input-route-id"
                    type="text"
                    required
                    value={editingRoute.id || ''}
                    onChange={(e) => setEditingRoute((prev) => ({ ...prev, id: e.target.value }))}
                    placeholder="เช่น S01-R01, R01"
                    disabled={isEditingExisting}
                    className="w-full text-sm border border-slate-200 rounded-xl px-3 py-2 bg-white text-slate-900 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:bg-slate-100 disabled:text-slate-500 font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    ชื่อสาย / โซน *
                  </label>
                  <input
                    id="input-route-name"
                    type="text"
                    required
                    value={editingRoute.name || ''}
                    onChange={(e) => setEditingRoute((prev) => ({ ...prev, name: e.target.value }))}
                    placeholder="เช่น บางนา - กิ่งแก้ว, โซนเทพารักษ์"
                    className="w-full text-sm border border-slate-200 rounded-xl px-3 py-2 bg-white text-slate-900 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    พนักงานขาย / ผู้รับผิดชอบ
                  </label>
                  <input
                    id="input-route-salesrep"
                    type="text"
                    value={editingRoute.salesrepName || ''}
                    onChange={(e) =>
                      setEditingRoute((prev) => ({ ...prev, salesrepName: e.target.value }))
                    }
                    placeholder="เช่น เซลล์สมชาย (S01)"
                    className="w-full text-sm border border-slate-200 rounded-xl px-3 py-2 bg-white text-slate-900 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    หมายเหตุ
                  </label>
                  <input
                    id="input-route-notes"
                    type="text"
                    value={editingRoute.notes || ''}
                    onChange={(e) => setEditingRoute((prev) => ({ ...prev, notes: e.target.value }))}
                    placeholder="เช่น ลูกค้าโรงงาน, ส่งเช้า"
                    className="w-full text-sm border border-slate-200 rounded-xl px-3 py-2 bg-white text-slate-900 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="px-5 py-3.5 border-t border-slate-200/80 bg-white flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCloseRouteModal}
                disabled={isProcessing}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                ยกเลิก
              </button>
              <button
                id="btn-save-route-submit"
                type="submit"
                disabled={!editingRoute.id?.trim() || !editingRoute.name?.trim() || isProcessing}
                className="inline-flex items-center gap-1.5 px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl disabled:opacity-50 transition-colors cursor-pointer shadow-xs whitespace-nowrap"
              >
                {isProcessing ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                <span>{isEditingExisting ? 'บันทึกการแก้ไข' : 'บันทึกสายเข้าเยี่ยม'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Route Confirmation Modal */}
      <ConfirmModal
        isOpen={Boolean(routeToDelete)}
        title="ยืนยันการลบสายการเข้าเยี่ยม"
        message={
          routeToDelete
            ? `ต้องการลบสาย "${routeToDelete.name}" (${routeToDelete.id}) ออกจากระบบใช่หรือไม่?`
            : ''
        }
        confirmText="ลบสายนี้"
        cancelText="ยกเลิก"
        type="danger"
        onConfirm={handleConfirmDeleteRoute}
        onCancel={() => setRouteToDelete(null)}
      />

      {/* Clear Route Cache Confirmation Modal */}
      <ConfirmModal
        isOpen={isClearCacheConfirmOpen}
        title="ยืนยันการล้างแคชสายวิ่ง"
        message="ยืนยันการล้างข้อมูลสายวิ่งและแผนปฏิทินที่แคชไว้ในเครื่องทั้งหมด แล้วโหลดข้อมูลล่าสุดจาก Google Sheets ใช่หรือไม่?"
        confirmText="ล้างแคชและโหลดใหม่"
        cancelText="ยกเลิก"
        type="danger"
        onConfirm={handleConfirmClearCache}
        onCancel={() => setIsClearCacheConfirmOpen(false)}
      />

      {/* Simulated Call Plan Calendar Modal */}
      <CallPlanCalendarModal
        isOpen={isCalendarModalOpen}
        onClose={() => setIsCalendarModalOpen(false)}
        routes={routes}
        customers={customers}
        checkIns={checkIns}
        dailySchedules={dailySchedules}
        routeScheduleHistory={routeScheduleHistory}
        onRefreshRouteSchedules={onRefreshRouteSchedules}
        sheetsConnected={sheetsConnected}
        initialViewMode={calendarInitialMode}
        onSaveDailySchedule={onSaveDailySchedule || (() => {})}
        onBatchSaveDailySchedules={onBatchSaveDailySchedules || (() => {})}
        onDeleteDailySchedule={onDeleteDailySchedule || (() => {})}
        selectedDate={selectedCalendarDate}
        onSelectDate={(dateStr) => setSelectedCalendarDate(dateStr)}
        staffList={staffList}
        currentUser={currentUser}
      />
    </div>
  );
};
