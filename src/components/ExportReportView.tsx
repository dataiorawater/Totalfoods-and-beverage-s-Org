import React, { useState, useMemo } from 'react';
import { Customer, Order, RoleDefinition, StaffUser, StoreCheckIn } from '../types';
import { exportOrdersToExcel, exportCheckInsToExcel } from '../services/excelExport';
import { calculateDistanceMeters, extractCustomerCoords, formatDistance } from '../utils/geoUtils';
import { parseDateRobust } from '../utils/dateUtils';
import {
  getDataScope,
  getSalesDivisionLabel,
  getScopedTeamMembers,
  getUserSalesDivision,
  isOwnerInUserScope,
  isUserInTeam,
} from '../services/permissions';
import {
  FileSpreadsheet,
  Download,
  Calendar,
  User,
  Table,
  MapPin,
  Filter,
  Navigation,
  RotateCcw,
} from 'lucide-react';

interface ExportReportViewProps {
  orders: Order[];
  staffList: StaffUser[];
  checkIns: StoreCheckIn[];
  customers?: Customer[];
  currentUser?: StaffUser;
  roleList?: RoleDefinition[];
}

const ORDER_STATUS_LABEL: Record<string, { label: string; className: string }> = {
  pending: { label: 'รอจัดส่ง', className: 'text-amber-700 bg-amber-50' },
  confirmed: { label: 'ยืนยันแล้ว', className: 'text-blue-700 bg-blue-50' },
  delivering: { label: 'กำลังจัดส่ง', className: 'text-indigo-700 bg-indigo-50' },
  completed: { label: 'จัดส่งสำเร็จ', className: 'text-emerald-700 bg-emerald-50' },
  cancelled: { label: 'ยกเลิก', className: 'text-rose-700 bg-rose-50' },
};

function getMonthKeyFromDateStr(rawDate?: string): string {
  if (!rawDate) return '';
  const trimmed = String(rawDate).trim();
  if (!trimmed) return '';
  const d = parseDateRobust(trimmed);
  if (isNaN(d.getTime())) return trimmed.slice(0, 7);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function getCurrentBangkokMonthKey(): string {
  const now = new Date();
  const utc = now.getTime() + now.getTimezoneOffset() * 60000;
  const bkk = new Date(utc + 7 * 3600000);
  return `${bkk.getFullYear()}-${String(bkk.getMonth() + 1).padStart(2, '0')}`;
}

export const ExportReportView: React.FC<ExportReportViewProps> = ({
  orders,
  staffList,
  checkIns,
  customers = [],
  currentUser,
  roleList,
}) => {
  const currentMonth = getCurrentBangkokMonthKey();
  const salesScope = currentUser ? getDataScope(currentUser, 'sales', roleList) : 'all';
  const isRestrictedSales = Boolean(currentUser && salesScope === 'own');
  const isTeamSalesScope = Boolean(currentUser && salesScope === 'team');
  const divisionLabel = getSalesDivisionLabel(getUserSalesDivision(currentUser));

  const [selectedMonth, setSelectedMonth] = useState<string>(currentMonth);
  const [selectedSalesperson, setSelectedSalesperson] = useState<string>(
    isRestrictedSales && currentUser ? currentUser.id : 'all'
  );
  const [activeTab, setActiveTab] = useState<'sales' | 'checkin'>('sales');

  const scopedTeamMembers = useMemo(() => {
    if (!currentUser || !isTeamSalesScope) return [];
    return getScopedTeamMembers(currentUser, staffList, 'sales', roleList);
  }, [currentUser, isTeamSalesScope, staffList, roleList]);

  const scopedOrders = useMemo(() => {
    if (!currentUser || salesScope === 'all') return orders;
    return orders.filter((o) =>
      isOwnerInUserScope(
        currentUser,
        'sales',
        { id: o.salespersonId, name: o.salespersonName, email: o.salespersonEmail },
        staffList,
        roleList
      )
    );
  }, [orders, salesScope, currentUser, staffList, roleList]);

  const scopedCheckIns = useMemo(() => {
    if (!currentUser || salesScope === 'all') return checkIns;
    return checkIns.filter((c) =>
      isOwnerInUserScope(
        currentUser,
        'sales',
        { id: c.salespersonId, name: c.salespersonName },
        staffList,
        roleList
      )
    );
  }, [checkIns, salesScope, currentUser, staffList, roleList]);

  const uniqueMonths = useMemo(() => {
    const monthSet = new Set<string>([currentMonth]);
    scopedOrders.forEach((o) => {
      const m = getMonthKeyFromDateStr(o.createdAt);
      if (m) monthSet.add(m);
    });
    scopedCheckIns.forEach((c) => {
      const m = getMonthKeyFromDateStr(c.createdAt);
      if (m) monthSet.add(m);
    });
    return Array.from(monthSet).sort().reverse();
  }, [scopedOrders, scopedCheckIns, currentMonth]);

  const effectiveSalespersonFilter =
    isRestrictedSales && currentUser ? currentUser.id : selectedSalesperson;

  const selectedSalespersonName = useMemo(() => {
    if (effectiveSalespersonFilter === 'all') return undefined;
    if (isRestrictedSales && currentUser && effectiveSalespersonFilter === currentUser.id) {
      return currentUser.name;
    }
    return staffList.find((s) => s.id === effectiveSalespersonFilter)?.name;
  }, [staffList, effectiveSalespersonFilter, isRestrictedSales, currentUser]);

  const filteredOrders = useMemo(() => {
    let list = scopedOrders;
    if (selectedMonth !== 'all') {
      list = list.filter((o) => getMonthKeyFromDateStr(o.createdAt) === selectedMonth);
    }
    if (!isRestrictedSales && effectiveSalespersonFilter !== 'all') {
      list = list.filter((o) => o.salespersonId === effectiveSalespersonFilter);
    }
    return list;
  }, [scopedOrders, selectedMonth, isRestrictedSales, effectiveSalespersonFilter]);

  const filteredCheckIns = useMemo(() => {
    let list = scopedCheckIns;
    if (selectedMonth !== 'all') {
      list = list.filter((c) => getMonthKeyFromDateStr(c.createdAt) === selectedMonth);
    }
    if (!isRestrictedSales && effectiveSalespersonFilter !== 'all') {
      const targetName = selectedSalespersonName?.trim().toLowerCase();
      list = list.filter((c) => {
        if (c.salespersonId && c.salespersonId === effectiveSalespersonFilter) return true;
        if (targetName && String(c.salespersonName || '').trim().toLowerCase() === targetName) return true;
        return false;
      });
    }
    return list;
  }, [scopedCheckIns, selectedMonth, isRestrictedSales, effectiveSalespersonFilter, selectedSalespersonName]);

  const resolveDistanceMeters = (c: StoreCheckIn): number | undefined => {
    if (c.distanceMeters !== undefined && c.distanceMeters !== null && !isNaN(Number(c.distanceMeters))) {
      return Math.round(Number(c.distanceMeters));
    }
    if (c.latitude && c.longitude && customers.length > 0) {
      const storeKey = String(c.storeName || c.customerName || '').trim().toLowerCase();
      const matchedCust = customers.find(
        (cust) =>
          (c.customerId && cust.id === c.customerId) ||
          (storeKey && String(cust.name || '').trim().toLowerCase() === storeKey)
      );
      if (matchedCust) {
        const coords = extractCustomerCoords(matchedCust);
        if (coords) {
          return calculateDistanceMeters(c.latitude, c.longitude, coords.lat, coords.lng);
        }
      }
    }
    return undefined;
  };

  const handleExportSales = () => {
    exportOrdersToExcel(scopedOrders, {
      month: selectedMonth,
      salespersonId: isRestrictedSales ? 'all' : effectiveSalespersonFilter,
      status: 'all',
    });
  };

  const handleExportCheckIns = () => {
    exportCheckInsToExcel(
      scopedCheckIns,
      {
        month: selectedMonth,
        salespersonId: isRestrictedSales ? 'all' : effectiveSalespersonFilter,
        salespersonName: isRestrictedSales ? undefined : selectedSalespersonName,
        status: 'all',
      },
      customers
    );
  };

  const salesCount = filteredOrders.length;
  const checkinCount = filteredCheckIns.length;
  const activeCount = activeTab === 'sales' ? salesCount : checkinCount;

  const salesSummary = useMemo(() => {
    const activeOrders = filteredOrders.filter((o) => o.status !== 'cancelled');
    const netTotal = activeOrders.reduce((sum, o) => sum + (Number(o.netAmount) || 0), 0);
    const uniqueSellers = new Set(filteredOrders.map((o) => o.salespersonId || o.salespersonName).filter(Boolean)).size;
    return { netTotal, uniqueSellers };
  }, [filteredOrders]);

  const checkinSummary = useMemo(() => {
    const uniqueStores = new Set(
      filteredCheckIns.map((c) => (c.storeName || c.customerName || '').trim().toLowerCase()).filter(Boolean)
    ).size;
    const uniqueSellers = new Set(
      filteredCheckIns.map((c) => c.salespersonId || c.salespersonName).filter(Boolean)
    ).size;
    return { uniqueStores, uniqueSellers };
  }, [filteredCheckIns]);

  const hasCustomFilter = selectedMonth !== currentMonth || selectedSalesperson !== 'all';

  return (
    <div className="w-full space-y-5 pb-16">
      {/* 1. Unified Full-Width Header Card */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight">
                ส่งออกรายงาน (Export)
              </h1>
              <div className="mt-1 flex items-center gap-2 flex-wrap text-xs text-slate-500">
                <span>ส่งออกข้อมูลสรุปยอดขายและรายการเช็คอินเป็นไฟล์ Excel (.xlsx)</span>
                <span aria-hidden="true" className="text-slate-300">·</span>
                <span className="tabular-nums">พบข้อมูล {activeCount.toLocaleString()} รายการ</span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={activeTab === 'sales' ? handleExportSales : handleExportCheckIns}
            disabled={activeCount === 0}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold text-xs rounded-xl transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Download className="w-4 h-4 shrink-0" />
            <span>
              {activeTab === 'sales' ? 'ดาวน์โหลดรายงานยอดขาย (.xlsx)' : 'ดาวน์โหลดรายงานเช็คอิน (.xlsx)'}
            </span>
          </button>
        </div>

        {/* Bottom Strip: Segmented Tabs & Quick Filter Reset */}
        <div className="px-5 py-3 bg-slate-50/70 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="inline-flex items-center p-1 rounded-xl bg-slate-200/60 self-start">
            <button
              type="button"
              onClick={() => setActiveTab('sales')}
              className={`inline-flex items-center gap-2 px-4 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                activeTab === 'sales'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Table className={`w-3.5 h-3.5 ${activeTab === 'sales' ? 'text-blue-600' : 'text-slate-400'}`} />
              <span className="tabular-nums">สรุปยอดขาย ({salesCount.toLocaleString()})</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('checkin')}
              className={`inline-flex items-center gap-2 px-4 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                activeTab === 'checkin'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <MapPin className={`w-3.5 h-3.5 ${activeTab === 'checkin' ? 'text-blue-600' : 'text-slate-400'}`} />
              <span className="tabular-nums">สรุปรายการเช็คอิน ({checkinCount.toLocaleString()})</span>
            </button>
          </div>

          {hasCustomFilter && (
            <button
              type="button"
              onClick={() => {
                setSelectedMonth(currentMonth);
                setSelectedSalesperson('all');
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:text-rose-700 hover:bg-rose-50 rounded-xl transition-colors cursor-pointer self-start sm:self-auto whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>รีเซ็ตตัวกรอง</span>
            </button>
          )}
        </div>
      </div>

      {/* 2. Responsive Full-Width Filters & Export Summary Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Filter Controls */}
        <div className="lg:col-span-7 bg-white rounded-2xl p-5 border border-slate-200/80 shadow-xs flex flex-col justify-between gap-4">
          <div className="space-y-4">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
              <Filter className="w-4 h-4 text-blue-600 shrink-0" />
              <span>ตัวกรองข้อมูลก่อนส่งออก</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 mb-1.5">
                  <Calendar className="w-3.5 h-3.5 text-slate-400" />
                  <span>ประจำเดือน</span>
                </label>
                <select
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(e.target.value)}
                  className="w-full bg-slate-50 focus:bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs sm:text-sm text-slate-800 font-medium focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                >
                  <option value="all">ทุกเดือนทั้งหมด</option>
                  {uniqueMonths.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 mb-1.5">
                  <User className="w-3.5 h-3.5 text-slate-400" />
                  <span>พนักงานขาย (เซลล์)</span>
                </label>
                <select
                  value={isRestrictedSales && currentUser ? currentUser.id : selectedSalesperson}
                  disabled={isRestrictedSales}
                  onChange={(e) => setSelectedSalesperson(e.target.value)}
                  className="w-full bg-slate-50 focus:bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs sm:text-sm text-slate-800 font-medium focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:opacity-80 disabled:cursor-not-allowed"
                >
                  {isRestrictedSales && currentUser ? (
                    <option value={currentUser.id}>{currentUser.name} (ข้อมูลของคุณ)</option>
                  ) : (
                    <>
                      <option value="all">
                        {isTeamSalesScope
                          ? divisionLabel
                            ? `ดูผลงานรวมทีม ${divisionLabel}`
                            : 'ดูผลงานรวมทั้งทีม'
                          : 'ดูผลงานรวมเซลล์ทุกคน'}
                      </option>
                      {(isTeamSalesScope
                        ? scopedTeamMembers
                        : staffList.filter((s) => isUserInTeam(s, 'sales'))
                      ).map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </>
                  )}
                </select>
              </div>
            </div>
          </div>

          {/* Quick Summary Strip inside Filter Card */}
          <div className="grid grid-cols-3 gap-3 pt-4 border-t border-slate-100">
            {activeTab === 'sales' ? (
              <>
                <div>
                  <div className="text-[11px] text-slate-500">จำนวนออเดอร์</div>
                  <div className="text-base sm:text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                    {salesCount.toLocaleString()}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">ยอดสุทธิ (ไม่รวมยกเลิก)</div>
                  <div className="text-base sm:text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                    ฿{salesSummary.netTotal.toLocaleString()}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">พนักงานขาย</div>
                  <div className="text-base sm:text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                    {salesSummary.uniqueSellers.toLocaleString()} คน
                  </div>
                </div>
              </>
            ) : (
              <>
                <div>
                  <div className="text-[11px] text-slate-500">จำนวนเช็คอิน</div>
                  <div className="text-base sm:text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                    {checkinCount.toLocaleString()}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">ร้านค้าที่เข้าเยี่ยม</div>
                  <div className="text-base sm:text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                    {checkinSummary.uniqueStores.toLocaleString()} ร้าน
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">พนักงานขาย</div>
                  <div className="text-base sm:text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                    {checkinSummary.uniqueSellers.toLocaleString()} คน
                  </div>
                </div>
              </>
            )}
          </div>
        </div>

        {/* Export Ready Card */}
        <div className="lg:col-span-5 bg-blue-50/60 rounded-2xl p-5 border border-blue-200/80 flex flex-col justify-between gap-4">
          <div className="space-y-1.5">
            <h2 className="text-base font-bold text-slate-900">
              {activeTab === 'sales' ? 'พร้อมส่งออกรายงานยอดขาย' : 'พร้อมส่งออกรายงานเช็คอิน'}
            </h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              พบข้อมูลตรงตามเงื่อนไขทั้งหมด{' '}
              <strong className="font-bold text-blue-700 tabular-nums">
                {activeCount.toLocaleString()}
              </strong>{' '}
              รายการ
              {activeTab === 'checkin'
                ? ' รวมวันที่ เวลา ชื่อร้านค้า พนักงานขาย พิกัด และระยะห่างจากจุดร้านค้า (เมตร / กม.)'
                : ' รวมเลขที่ออเดอร์ วันที่ พนักงานขาย ลูกค้า รายการสินค้า ส่วนลด ยอดสุทธิ และสถานะ'}
            </p>
          </div>

          <button
            type="button"
            onClick={activeTab === 'sales' ? handleExportSales : handleExportCheckIns}
            disabled={activeCount === 0}
            className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold text-sm rounded-xl transition-colors shadow-xs cursor-pointer"
          >
            <Download className="w-4 h-4 shrink-0" />
            <span>
              {activeTab === 'sales' ? 'ดาวน์โหลดไฟล์ Excel (.xlsx)' : 'ดาวน์โหลดรายงานเช็คอิน (.xlsx)'}
            </span>
          </button>
        </div>
      </div>

      {/* 3. Full-Width Data Preview Table */}
      {activeTab === 'sales' ? (
        <div className="bg-white border border-slate-200/80 rounded-2xl shadow-xs overflow-hidden">
          <div className="px-5 py-3.5 bg-slate-50/70 border-b border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs">
            <span className="font-bold text-slate-800 flex items-center gap-1.5">
              <Table className="w-4 h-4 text-blue-600 shrink-0" />
              <span className="tabular-nums">
                ตัวอย่างข้อมูลออเดอร์ ({Math.min(filteredOrders.length, 15)} จาก {filteredOrders.length.toLocaleString()} รายการ)
              </span>
            </span>
            <span className="text-[11px] text-slate-500">ไฟล์ Excel จะรวมข้อมูลครบทุกรายการที่กรอง</span>
          </div>

          {filteredOrders.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">
              ไม่พบข้อมูลออเดอร์ตามเงื่อนไขที่เลือก
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50/50 text-slate-500 border-b border-slate-200/80">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold w-12">#</th>
                    <th className="px-4 py-2.5 font-semibold">วันที่</th>
                    <th className="px-4 py-2.5 font-semibold">เลขที่ออเดอร์</th>
                    <th className="px-4 py-2.5 font-semibold">พนักงานขาย</th>
                    <th className="px-4 py-2.5 font-semibold">ลูกค้า / ร้านค้า</th>
                    <th className="px-4 py-2.5 font-semibold text-right">ยอดสุทธิ (฿)</th>
                    <th className="px-4 py-2.5 font-semibold text-right">สถานะ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredOrders.slice(0, 15).map((ord, idx) => {
                    const d = ord.createdAt ? parseDateRobust(ord.createdAt) : new Date(NaN);
                    const dateLabel = !isNaN(d.getTime())
                      ? d.toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit', year: '2-digit' })
                      : String(ord.createdAt || '').slice(0, 10) || '-';
                    const st = ORDER_STATUS_LABEL[ord.status] || {
                      label: ord.status || '-',
                      className: 'text-slate-600 bg-slate-100',
                    };
                    return (
                      <tr key={ord.id + '-' + idx} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5 text-slate-400 tabular-nums">{idx + 1}</td>
                        <td className="px-4 py-2.5 whitespace-nowrap font-mono text-[11px] text-slate-600 tabular-nums">
                          {dateLabel}
                        </td>
                        <td className="px-4 py-2.5 whitespace-nowrap font-mono text-[11px] font-semibold text-slate-800">
                          {ord.orderNumber || '-'}
                        </td>
                        <td className="px-4 py-2.5 font-medium text-slate-700 whitespace-nowrap">
                          {ord.salespersonName || '-'}
                        </td>
                        <td className="px-4 py-2.5 font-semibold text-slate-900">
                          {ord.customerName || '-'}
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap font-semibold text-slate-900 tabular-nums">
                          ฿{(Number(ord.netAmount) || 0).toLocaleString()}
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          <span className={`inline-block px-2 py-0.5 rounded-md text-[11px] font-semibold ${st.className}`}>
                            {st.label}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div className="bg-white border border-slate-200/80 rounded-2xl shadow-xs overflow-hidden">
          <div className="px-5 py-3.5 bg-slate-50/70 border-b border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs">
            <span className="font-bold text-slate-800 flex items-center gap-1.5">
              <Navigation className="w-4 h-4 text-blue-600 shrink-0" />
              <span className="tabular-nums">
                ตัวอย่างข้อมูลรายการเช็คอิน ({Math.min(filteredCheckIns.length, 15)} จาก {filteredCheckIns.length.toLocaleString()} รายการ)
              </span>
            </span>
            <span className="text-[11px] text-slate-500">แสดงระยะห่างจากจุดร้านค้า</span>
          </div>

          {filteredCheckIns.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">
              ไม่พบข้อมูลรายการเช็คอินตามเงื่อนไขที่เลือก
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50/50 text-slate-500 border-b border-slate-200/80">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold w-12">#</th>
                    <th className="px-4 py-2.5 font-semibold">วัน-เวลา</th>
                    <th className="px-4 py-2.5 font-semibold">พนักงานขาย</th>
                    <th className="px-4 py-2.5 font-semibold">ร้านค้า</th>
                    <th className="px-4 py-2.5 font-semibold text-right">ระยะห่างจุดเช็คอิน</th>
                    <th className="px-4 py-2.5 font-semibold">หมายเหตุ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredCheckIns.slice(0, 15).map((item, idx) => {
                    const d = item.createdAt ? parseDateRobust(item.createdAt) : new Date(NaN);
                    const dateTimeLabel = !isNaN(d.getTime())
                      ? `${d.toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit', year: '2-digit' })} ${d.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })}`
                      : item.timestampStr || '-';
                    const distMeters = resolveDistanceMeters(item);

                    return (
                      <tr key={item.id + '-' + idx} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5 text-slate-400 tabular-nums">{idx + 1}</td>
                        <td className="px-4 py-2.5 whitespace-nowrap font-mono text-[11px] text-slate-600 tabular-nums">
                          {dateTimeLabel}
                        </td>
                        <td className="px-4 py-2.5 font-medium text-slate-700 whitespace-nowrap">
                          {item.salespersonName || '-'}
                        </td>
                        <td className="px-4 py-2.5 font-semibold text-slate-900">
                          {item.storeName || item.customerName || '-'}
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap tabular-nums">
                          {distMeters !== undefined ? (
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                                distMeters <= 150
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : distMeters <= 1000
                                  ? 'bg-blue-50 text-blue-700'
                                  : 'bg-amber-50 text-amber-800'
                              }`}
                            >
                              {formatDistance(distMeters)} ({distMeters} ม.)
                            </span>
                          ) : (
                            <span className="text-slate-400">-</span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-slate-500 max-w-[260px] lg:max-w-[380px] truncate">
                          {item.notes || '-'}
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
    </div>
  );
};
