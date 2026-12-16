import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  Camera,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Filter,
  Gauge,
  Image as ImageIcon,
  Loader2,
  Pencil,
  Plus,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import { Expense, StaffUser } from '../types';
import { exportExpensesToExcel } from '../services/excelExport';
import { compressImageFile } from '../utils/geoUtils';
import { getTodayBangkokIso } from '../utils/commonHelpers';
import {
  getDataScope,
  getUserSalesDivisionsLabel,
  hasPermission,
  isOwnerInUserScope,
  matchesStaffRecordIdentity,
} from '../services/permissions';
import {
  SALES_EXPENSE_CATEGORIES,
  buildSalesDailyCombinedSummary,
  computeMileageDistance,
  formatThaiDateLabel,
  hasMileageData,
  isSalesExpenseBillRecord,
} from '../utils/salesMileageUtils';

interface ExpenseManagementViewProps {
  currentUser: StaffUser;
  expenses: Expense[];
  onSaveExpense: (expense: Expense) => Promise<boolean>;
  onUpdateExpense?: (expense: Expense) => Promise<boolean>;
  onDeleteExpense?: (expense: Expense) => void;
  onNavigateToMileage?: () => void;
  onShowToast: (type: 'success' | 'error', title: string, msg: string) => void;
}

export const ExpenseManagementView: React.FC<ExpenseManagementViewProps> = ({
  currentUser,
  expenses,
  onSaveExpense,
  onUpdateExpense,
  onDeleteExpense,
  onNavigateToMileage,
  onShowToast,
}) => {
  const todayIso = getTodayBangkokIso();
  const currentMonth = todayIso.slice(0, 7);

  const [activeTab, setActiveTab] = useState<'list' | 'export'>('list');
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);

  // Daily Expense Form State (streamlined — no mileage clutter, optional receipt photo)
  const [date, setDate] = useState<string>(todayIso);
  const [expenseType, setExpenseType] = useState<string>(SALES_EXPENSE_CATEGORIES[0]);
  const [amount, setAmount] = useState<string>('');
  const [note, setNote] = useState<string>('');
  const [photoDataUrl, setPhotoDataUrl] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [isExporting, setIsExporting] = useState<boolean>(false);

  // Image zoom modal
  const [previewImage, setPreviewImage] = useState<{ url: string; title: string } | null>(null);

  // File input refs
  const receiptCameraRef = useRef<HTMLInputElement>(null);
  const receiptGalleryRef = useRef<HTMLInputElement>(null);

  // Filters
  const [filterMonth, setFilterMonth] = useState<string>(currentMonth);
  const [filterType, setFilterType] = useState<string>('all');
  const [visibleExpenseCount, setVisibleExpenseCount] = useState<number>(24);
  const [ownerViewMode, setOwnerViewMode] = useState<'team' | 'mine'>('team');

  useEffect(() => {
    setVisibleExpenseCount(24);
  }, [filterMonth, filterType, ownerViewMode]);

  const expenseScope = getDataScope(currentUser, 'expenses');
  const isRestrictedRole = expenseScope === 'own';
  const isTeamScope = expenseScope === 'team';
  const divisionLabel = getUserSalesDivisionsLabel(currentUser);
  const canCreateExpense = hasPermission(currentUser, 'expenses:create');
  const canEditExpense = hasPermission(currentUser, 'expenses:edit');
  const canDeleteExpense = hasPermission(currentUser, 'expenses:delete');

  // All authorized records (both expenses + mileage, kept together for unified Excel export & linked mileage KPI)
  const scopeAuthorizedAllRecords = useMemo(() => {
    if (expenseScope === 'all') return expenses;
    return expenses.filter((e) =>
      isOwnerInUserScope(currentUser, 'expenses', {
        id: e.salespersonId,
        name: e.salespersonName,
      })
    );
  }, [expenses, currentUser, expenseScope]);

  const myOwnAllRecords = useMemo(() => {
    return scopeAuthorizedAllRecords.filter((e) =>
      matchesStaffRecordIdentity(currentUser, {
        id: e.salespersonId,
        name: e.salespersonName,
      })
    );
  }, [scopeAuthorizedAllRecords, currentUser]);

  const baseAllRecords = useMemo(() => {
    if (isRestrictedRole || ownerViewMode === 'mine') {
      return myOwnAllRecords;
    }
    return scopeAuthorizedAllRecords;
  }, [isRestrictedRole, ownerViewMode, myOwnAllRecords, scopeAuthorizedAllRecords]);

  // Only monetary expense bills (excludes dedicated 0-baht mileage-only logs)
  const baseExpenseBills = useMemo(
    () => baseAllRecords.filter((e) => isSalesExpenseBillRecord(e)),
    [baseAllRecords]
  );

  const uniqueMonths = useMemo(() => {
    const months = Array.from(
      new Set(scopeAuthorizedAllRecords.map((e) => String(e.date || '').slice(0, 7)).filter(Boolean))
    )
      .sort()
      .reverse();
    if (!months.includes(currentMonth)) months.unshift(currentMonth);
    return months;
  }, [scopeAuthorizedAllRecords, currentMonth]);

  // All expense categories present (preset 7 categories + any custom legacy category)
  const availableFilterCategories = useMemo(() => {
    const set = new Set<string>(SALES_EXPENSE_CATEGORIES);
    for (const rec of baseExpenseBills) {
      if (rec.expenseType?.trim()) set.add(rec.expenseType.trim());
    }
    return Array.from(set);
  }, [baseExpenseBills]);

  const filteredExpenses = useMemo(() => {
    return baseExpenseBills
      .filter((e) => {
        if (filterMonth !== 'all' && !e.date.startsWith(filterMonth)) return false;
        if (filterType !== 'all' && e.expenseType !== filterType) return false;
        return true;
      })
      .sort(
        (a, b) =>
          b.date.localeCompare(a.date) ||
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
  }, [baseExpenseBills, filterMonth, filterType]);

  // Linked monthly mileage distance (from Sales Mileage records for same month & scope)
  const linkedMileageSummary = useMemo(() => {
    const monthMileage = baseAllRecords.filter(
      (e) => hasMileageData(e) && (filterMonth === 'all' || e.date.startsWith(filterMonth))
    );
    let totalKm = 0;
    for (const rec of monthMileage) {
      const dist =
        rec.distance !== undefined
          ? rec.distance
          : computeMileageDistance(rec.startMileage, rec.endMileage) || 0;
      totalKm += dist;
    }
    return {
      totalKm: Math.round(totalKm * 100) / 100,
      dayCount: monthMileage.length,
    };
  }, [baseAllRecords, filterMonth]);

  // Category breakdown for current filtered bills
  const categoryBreakdown = useMemo(() => {
    let total = 0;
    let fuel = 0;
    let tollAndPass = 0;
    let parking = 0;
    let other = 0;
    for (const e of filteredExpenses) {
      const amt = Number(e.amount || 0);
      total += amt;
      if (e.expenseType === 'ค่าน้ำมัน') fuel += amt;
      else if (e.expenseType === 'ค่าทางด่วน' || e.expenseType === 'ค่าผ่านทาง') tollAndPass += amt;
      else if (e.expenseType === 'ค่าจอดรถ') parking += amt;
      else other += amt;
    }
    return { total, fuel, tollAndPass, parking, other };
  }, [filteredExpenses]);

  // Combined daily summary preview for Export tab
  const exportPreviewRows = useMemo(() => {
    const scopedByMonth = baseAllRecords.filter(
      (e) => filterMonth === 'all' || e.date.startsWith(filterMonth)
    );
    return buildSalesDailyCombinedSummary(scopedByMonth);
  }, [baseAllRecords, filterMonth]);

  const handleReceiptPhotoCapture = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const compressed = await compressImageFile(file, 1024, 1024, 0.75);
      setPhotoDataUrl(compressed);
    } catch (err: any) {
      onShowToast('error', 'ประมวลผลรูปไม่สำเร็จ', err?.message || 'ไม่สามารถบีบอัดรูปภาพได้');
    }
  };

  const handleResetForm = () => {
    setEditingExpense(null);
    setDate(todayIso);
    setExpenseType(SALES_EXPENSE_CATEGORIES[0]);
    setAmount('');
    setNote('');
    setPhotoDataUrl('');
  };

  const handleOpenEditModal = (exp: Expense) => {
    setEditingExpense(exp);
    setDate(exp.date ? String(exp.date).slice(0, 10) : todayIso);
    setExpenseType(exp.expenseType || SALES_EXPENSE_CATEGORIES[0]);
    setAmount(String(exp.amount ?? ''));
    setNote(exp.note || '');
    setPhotoDataUrl(exp.receiptUrl || '');
    setIsAddModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanAmount = amount.replace(/,/g, '').trim();
    const numAmount = Number(cleanAmount);
    if (!cleanAmount || isNaN(numAmount) || numAmount <= 0) {
      onShowToast('error', 'ข้อมูลไม่ถูกต้อง', 'กรุณาระบุจำนวนเงินที่มากกว่า 0 บาท');
      return;
    }

    setIsSubmitting(true);
    try {
      let success = false;
      if (editingExpense && onUpdateExpense) {
        // Preserve any legacy mileage fields on old records without clobbering them
        const updatedExpense: Expense = {
          ...editingExpense,
          date,
          expenseType,
          amount: numAmount,
          note: note.trim() || undefined,
          receiptUrl: photoDataUrl || undefined,
        };
        success = await onUpdateExpense(updatedExpense);
      } else {
        const newExpense: Expense = {
          id: `EXP-${Date.now()}`,
          createdAt: new Date().toISOString(),
          date,
          salespersonId: currentUser.id,
          salespersonName: currentUser.name,
          expenseType,
          amount: numAmount,
          note: note.trim() || undefined,
          receiptUrl: photoDataUrl || undefined,
          status: 'รออนุมัติ',
        };
        success = await onSaveExpense(newExpense);
      }

      if (success) {
        setIsAddModalOpen(false);
        handleResetForm();
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleExport = async () => {
    const recordsToExport =
      filterMonth === 'all'
        ? baseAllRecords
        : baseAllRecords.filter((e) => e.date.startsWith(filterMonth));
    if (recordsToExport.length === 0) {
      onShowToast('error', 'ไม่พบข้อมูล', 'ไม่มีรายการค่าใช้จ่ายหรือเลขไมล์ในเดือนที่เลือก');
      return;
    }
    setIsExporting(true);
    try {
      await exportExpensesToExcel(baseAllRecords, { month: filterMonth });
      onShowToast(
        'success',
        'ส่งออกรายงาน Excel สำเร็จ',
        'ดาวน์โหลดรายงานรวมเลขไมล์คู่กับค่าใช้จ่ายรายวัน (3 แผ่นงาน) เรียบร้อยแล้ว'
      );
    } catch (err: any) {
      onShowToast('error', 'ส่งออกรายงานไม่สำเร็จ', err?.message || 'เกิดข้อผิดพลาดในการสร้างไฟล์');
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div
      id="expense-management-root"
      className="w-full space-y-5 pb-16 animate-in fade-in slide-in-from-bottom-4 duration-300"
    >
      {/* Page Header */}
      <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/80 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl page-header-icon flex items-center justify-center shrink-0">
            <Wallet className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-extrabold text-slate-900 leading-tight">
              บันทึกค่าใช้จ่าย
            </h1>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              ค่าน้ำมัน · ทางด่วน · ค่าจอดรถ · ค่าผ่านทาง · อื่นๆ · แสดง{' '}
              {filteredExpenses.length.toLocaleString()} จาก {baseExpenseBills.length.toLocaleString()}{' '}
              รายการ
              {!isRestrictedRole && ownerViewMode === 'team'
                ? isTeamScope
                  ? divisionLabel
                    ? ` (ทีม ${divisionLabel})`
                    : ' (ทีมของฉัน)'
                  : ' (ทั้งบริษัท)'
                : ' (ของฉัน)'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onNavigateToMileage && (
            <button
              type="button"
              onClick={onNavigateToMileage}
              className="min-h-[44px] sm:min-h-[40px] px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Gauge className="w-4 h-4 text-blue-600" />
              <span>บันทึกเลขไมล์</span>
            </button>
          )}
          {canCreateExpense && (
            <button
              id="btn-open-add-expense"
              type="button"
              onClick={() => {
                handleResetForm();
                setIsAddModalOpen(true);
              }}
              className="min-h-[44px] sm:min-h-[40px] inline-flex items-center justify-center gap-2 px-4 bg-blue-600 hover:bg-blue-700 active:scale-[0.98] text-white text-xs sm:text-sm font-bold rounded-xl shadow-sm shadow-blue-600/20 transition-all cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>เพิ่มค่าใช้จ่าย</span>
            </button>
          )}
        </div>
      </div>

      {/* Summary Metrics Strip (Single-Elevation, Tabular Numerals, Linked Monthly Distance) */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5">
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-4 lg:divide-x lg:divide-slate-100 tabular-nums">
          <div className="col-span-2 lg:col-span-1">
            <p className="text-xs font-medium text-slate-500">ยอดค่าใช้จ่ายรวม</p>
            <p className="text-2xl font-extrabold text-slate-900 mt-0.5">
              ฿{categoryBreakdown.total.toLocaleString()}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {filteredExpenses.length.toLocaleString()} รายการ
            </p>
          </div>
          <div className="lg:pl-4">
            <p className="text-xs font-medium text-slate-500">ค่าน้ำมัน</p>
            <p className="text-lg font-bold text-slate-900 mt-0.5">
              ฿{categoryBreakdown.fuel.toLocaleString()}
            </p>
          </div>
          <div className="lg:pl-4">
            <p className="text-xs font-medium text-slate-500">ทางด่วน / ค่าผ่านทาง</p>
            <p className="text-lg font-bold text-slate-900 mt-0.5">
              ฿{categoryBreakdown.tollAndPass.toLocaleString()}
            </p>
          </div>
          <div className="lg:pl-4">
            <p className="text-xs font-medium text-slate-500">ค่าจอดรถ / อื่นๆ</p>
            <p className="text-lg font-bold text-slate-900 mt-0.5">
              ฿{(categoryBreakdown.parking + categoryBreakdown.other).toLocaleString()}
            </p>
            {categoryBreakdown.parking > 0 && (
              <p className="text-[11px] text-slate-500">
                จอดรถ ฿{categoryBreakdown.parking.toLocaleString()}
              </p>
            )}
          </div>
          <div className="col-span-2 lg:col-span-1 lg:pl-4">
            <p className="text-xs font-medium text-slate-500">ระยะทางวิ่ง (เชื่อมจากเลขไมล์)</p>
            <p className="text-lg font-extrabold text-emerald-700 mt-0.5">
              {linkedMileageSummary.totalKm.toLocaleString()} กม.
            </p>
            <p className="text-[11px] text-slate-500">
              บันทึกแล้ว {linkedMileageSummary.dayCount} รอบ
            </p>
          </div>
        </div>
      </div>

      {/* Main Content Container */}
      <div className="bg-white rounded-2xl shadow-xs border border-slate-200/80 overflow-hidden">
        {/* Sub-Tabs */}
        <div className="flex border-b border-slate-100 px-3 sm:px-4 pt-2 bg-slate-50/50 overflow-x-auto no-scrollbar">
          <button
            id="tab-expense-list"
            type="button"
            onClick={() => setActiveTab('list')}
            className={`px-3 sm:px-4 py-2.5 sm:py-3 text-xs sm:text-sm font-bold border-b-2 transition-colors flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === 'list'
                ? 'border-blue-600 text-blue-700 bg-white rounded-t-lg'
                : 'border-transparent text-slate-500 hover:text-slate-700'
            }`}
          >
            <Wallet className="w-4 h-4 shrink-0" />
            <span>รายการค่าใช้จ่ายรายวัน</span>
          </button>
          <button
            id="tab-expense-export"
            type="button"
            onClick={() => setActiveTab('export')}
            className={`px-3 sm:px-4 py-2.5 sm:py-3 text-xs sm:text-sm font-bold border-b-2 transition-colors flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === 'export'
                ? 'border-blue-600 text-blue-700 bg-white rounded-t-lg'
                : 'border-transparent text-slate-500 hover:text-slate-700'
            }`}
          >
            <FileSpreadsheet className="w-4 h-4 shrink-0" />
            <span>สรุปและส่งออก Excel (รวมเลขไมล์)</span>
          </button>
        </div>

        {/* Tab 1: Expense List */}
        {activeTab === 'list' && (
          <div className="p-3.5 sm:p-5 space-y-4">
            {/* Filters Bar */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-100">
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-3 h-10 text-xs font-semibold text-slate-700">
                  <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <select
                    value={filterMonth}
                    onChange={(e) => setFilterMonth(e.target.value)}
                    aria-label="กรองตามเดือน"
                    className="bg-transparent outline-none font-bold text-slate-800 cursor-pointer"
                  >
                    <option value="all">ทุกเดือน</option>
                    {uniqueMonths.map((m) => (
                      <option key={m} value={m}>
                        เดือน {m}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="inline-flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-3 h-10 text-xs font-semibold text-slate-700">
                  <Filter className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <select
                    value={filterType}
                    onChange={(e) => setFilterType(e.target.value)}
                    aria-label="กรองตามประเภทค่าใช้จ่าย"
                    className="bg-transparent outline-none font-bold text-slate-800 cursor-pointer"
                  >
                    <option value="all">ทุกประเภท</option>
                    {availableFilterCategories.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {!isRestrictedRole && (
                <div className="inline-flex items-center p-1 bg-slate-100 rounded-xl gap-1 self-start lg:self-auto">
                  <button
                    type="button"
                    onClick={() => setOwnerViewMode('team')}
                    className={`h-9 px-3 rounded-lg text-xs font-bold whitespace-nowrap transition-colors cursor-pointer ${
                      ownerViewMode === 'team'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {isTeamScope
                      ? divisionLabel
                        ? `ทีม (${divisionLabel})`
                        : 'ทีมของฉัน'
                      : 'ทั้งหมดในบริษัท'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setOwnerViewMode('mine')}
                    className={`h-9 px-3 rounded-lg text-xs font-bold whitespace-nowrap transition-colors cursor-pointer ${
                      ownerViewMode === 'mine'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    เฉพาะของฉัน
                  </button>
                </div>
              )}
            </div>

            {/* Expense Items */}
            {filteredExpenses.length === 0 ? (
              <div className="py-12 text-center space-y-2">
                <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
                  <Wallet className="w-6 h-6" />
                </div>
                <p className="text-sm font-bold text-slate-800">
                  ยังไม่มีรายการค่าใช้จ่ายในช่วงที่เลือก
                </p>
                <p className="text-xs text-slate-500">
                  กดปุ่ม &ldquo;เพิ่มค่าใช้จ่าย&rdquo; เพื่อบันทึกค่าน้ำมัน ทางด่วน ค่าจอดรถ ค่าผ่านทาง หรือค่าใช้จ่ายอื่นๆ
                </p>
              </div>
            ) : (
              <>
                {/* Mobile Card List */}
                <div className="lg:hidden space-y-2.5">
                  {filteredExpenses.slice(0, visibleExpenseCount).map((exp) => (
                    <article
                      key={exp.id}
                      id={`expense-card-${exp.id}`}
                      className="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-slate-900 truncate">
                            {exp.expenseType}
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                            {formatThaiDateLabel(exp.date)} · {exp.salespersonName}
                          </div>
                        </div>
                        <div className="text-right shrink-0 tabular-nums">
                          <div className="text-base font-extrabold text-slate-900">
                            ฿{(exp.amount ?? 0).toLocaleString()}
                          </div>
                        </div>
                      </div>

                      {exp.note && (
                        <p className="text-xs text-slate-600 leading-relaxed">{exp.note}</p>
                      )}

                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                        <div>
                          {exp.receiptUrl ? (
                            <button
                              type="button"
                              onClick={() =>
                                setPreviewImage({
                                  url: exp.receiptUrl!,
                                  title: `ใบเสร็จ - ${exp.expenseType} ฿${(exp.amount ?? 0).toLocaleString()}`,
                                })
                              }
                              className="inline-flex items-center gap-2 text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
                            >
                              <img
                                src={exp.receiptUrl}
                                alt="ใบเสร็จ"
                                referrerPolicy="no-referrer"
                                className="w-8 h-8 rounded-md object-cover border border-slate-200"
                              />
                              <span>ดูรูปใบเสร็จ</span>
                            </button>
                          ) : (
                            <span className="text-[11px] text-slate-400">ไม่มีรูปใบเสร็จ</span>
                          )}
                        </div>

                        {(canEditExpense || canDeleteExpense) && (
                          <div className="flex items-center gap-1.5">
                            {canEditExpense && onUpdateExpense && (
                              <button
                                type="button"
                                onClick={() => handleOpenEditModal(exp)}
                                className="min-h-[40px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                                <span>แก้ไข</span>
                              </button>
                            )}
                            {canDeleteExpense && onDeleteExpense && (
                              <button
                                type="button"
                                onClick={() => onDeleteExpense(exp)}
                                aria-label="ลบรายการ"
                                className="min-h-[40px] min-w-[40px] rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-600 inline-flex items-center justify-center cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </article>
                  ))}
                </div>

                {/* Desktop High-Density Table */}
                <div className="hidden lg:block overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-600">
                        <th className="py-3 px-4 whitespace-nowrap">วันที่</th>
                        <th className="py-3 px-4 whitespace-nowrap">พนักงานขาย</th>
                        <th className="py-3 px-4 whitespace-nowrap">ประเภทค่าใช้จ่าย</th>
                        <th className="py-3 px-4">รายละเอียด / หมายเหตุ</th>
                        <th className="py-3 px-4 whitespace-nowrap">ใบเสร็จ</th>
                        <th className="py-3 px-4 text-right whitespace-nowrap">จำนวนเงิน (บาท)</th>
                        {(canEditExpense || canDeleteExpense) && (
                          <th className="py-3 px-4 text-right whitespace-nowrap">จัดการ</th>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm">
                      {filteredExpenses.slice(0, visibleExpenseCount).map((exp) => (
                        <tr key={exp.id} className="hover:bg-slate-50/70 transition-colors">
                          <td className="py-3 px-4 font-semibold text-slate-900 whitespace-nowrap tabular-nums">
                            {formatThaiDateLabel(exp.date)}
                          </td>
                          <td className="py-3 px-4 text-slate-800 whitespace-nowrap">
                            {exp.salespersonName}
                          </td>
                          <td className="py-3 px-4 font-bold text-slate-900 whitespace-nowrap">
                            {exp.expenseType}
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-600 max-w-[260px] truncate">
                            {exp.note || '-'}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            {exp.receiptUrl ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setPreviewImage({
                                    url: exp.receiptUrl!,
                                    title: `ใบเสร็จ - ${exp.expenseType} ฿${(exp.amount ?? 0).toLocaleString()}`,
                                  })
                                }
                                title="ดูรูปใบเสร็จ"
                                className="w-8 h-8 rounded-md overflow-hidden border border-slate-200 hover:border-blue-500 cursor-pointer inline-block align-middle"
                              >
                                <img
                                  src={exp.receiptUrl}
                                  alt="ใบเสร็จ"
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover"
                                />
                              </button>
                            ) : (
                              <span className="text-xs text-slate-400">-</span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-extrabold text-slate-900 tabular-nums whitespace-nowrap">
                            ฿{(exp.amount ?? 0).toLocaleString()}
                          </td>
                          {(canEditExpense || canDeleteExpense) && (
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                {canEditExpense && onUpdateExpense && (
                                  <button
                                    type="button"
                                    onClick={() => handleOpenEditModal(exp)}
                                    title="แก้ไข"
                                    className="w-8 h-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 inline-flex items-center justify-center cursor-pointer"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                {canDeleteExpense && onDeleteExpense && (
                                  <button
                                    type="button"
                                    onClick={() => onDeleteExpense(exp)}
                                    title="ลบรายการ"
                                    className="w-8 h-8 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 inline-flex items-center justify-center cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {filteredExpenses.length > visibleExpenseCount && (
                  <div className="flex justify-center pt-2">
                    <button
                      type="button"
                      onClick={() => setVisibleExpenseCount((prev) => prev + 24)}
                      className="min-h-[44px] px-5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer"
                    >
                      โหลดเพิ่มเติม ({filteredExpenses.length - visibleExpenseCount} รายการ)
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* Tab 2: Unified Daily Summary & Excel Export */}
        {activeTab === 'export' && (
          <div className="p-4 sm:p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  ส่งออกรายงานสรุปรายวัน (เชื่อมเลขไมล์ + ค่าใช้จ่ายทุกหมวด)
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  ไฟล์ Excel ประกอบด้วย 3 แผ่นงาน: 1) สรุปรายวันรวมเลขไมล์และค่าใช้จ่าย 2) บันทึกเลขไมล์รายวัน 3) รายการค่าใช้จ่ายรายวัน
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <label className="inline-flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-3 h-10 text-xs font-semibold text-slate-700">
                  <Calendar className="w-3.5 h-3.5 text-slate-400" />
                  <select
                    value={filterMonth}
                    onChange={(e) => setFilterMonth(e.target.value)}
                    className="bg-transparent outline-none font-bold text-slate-800 cursor-pointer"
                  >
                    <option value="all">ทุกเดือน</option>
                    {uniqueMonths.map((m) => (
                      <option key={m} value={m}>
                        เดือน {m}
                      </option>
                    ))}
                  </select>
                </label>

                <button
                  id="btn-download-expense-excel"
                  type="button"
                  onClick={() => void handleExport()}
                  disabled={isExporting}
                  className="min-h-[44px] sm:min-h-[40px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 shadow-sm shadow-emerald-600/20 cursor-pointer whitespace-nowrap"
                >
                  {isExporting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Download className="w-4 h-4" />
                  )}
                  <span>ดาวน์โหลด Excel (.xlsx)</span>
                </button>
              </div>
            </div>

            {/* Combined Daily Preview Table */}
            {exportPreviewRows.length === 0 ? (
              <p className="text-center text-sm text-slate-500 py-8">
                ไม่พบข้อมูลเลขไมล์หรือค่าใช้จ่ายในเดือนที่เลือก
              </p>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-600">
                      <th className="py-2.5 px-3 whitespace-nowrap">วันที่</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">พนักงานขาย</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">ไมล์ไป–กลับ</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">ระยะทาง (กม.)</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">ค่าน้ำมัน</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">ทางด่วน/ผ่านทาง</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">ค่าจอดรถ</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">อื่นๆ</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">รวมค่าใช้จ่าย</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs sm:text-sm tabular-nums">
                    {exportPreviewRows.slice(0, 40).map((row) => (
                      <tr key={row.key} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-3 font-semibold text-slate-900 whitespace-nowrap">
                          {formatThaiDateLabel(row.date)}
                        </td>
                        <td className="py-2.5 px-3 text-slate-800 whitespace-nowrap">
                          {row.salespersonName}
                        </td>
                        <td className="py-2.5 px-3 text-right text-slate-700 whitespace-nowrap">
                          {row.startMileage !== undefined || row.endMileage !== undefined
                            ? `${row.startMileage?.toLocaleString() ?? '-'} → ${row.endMileage?.toLocaleString() ?? '-'}`
                            : '-'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-bold text-emerald-700 whitespace-nowrap">
                          {row.distanceKm > 0 ? `${row.distanceKm.toLocaleString()} กม.` : '-'}
                        </td>
                        <td className="py-2.5 px-3 text-right text-slate-800 whitespace-nowrap">
                          {row.fuelAmount > 0 ? `฿${row.fuelAmount.toLocaleString()}` : '-'}
                        </td>
                        <td className="py-2.5 px-3 text-right text-slate-800 whitespace-nowrap">
                          {row.tollAmount + row.passFeeAmount > 0
                            ? `฿${(row.tollAmount + row.passFeeAmount).toLocaleString()}`
                            : '-'}
                        </td>
                        <td className="py-2.5 px-3 text-right text-slate-800 whitespace-nowrap">
                          {row.parkingAmount > 0 ? `฿${row.parkingAmount.toLocaleString()}` : '-'}
                        </td>
                        <td className="py-2.5 px-3 text-right text-slate-800 whitespace-nowrap">
                          {row.foodAmount + row.lodgingAmount + row.otherAmount > 0
                            ? `฿${(row.foodAmount + row.lodgingAmount + row.otherAmount).toLocaleString()}`
                            : '-'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-extrabold text-slate-900 whitespace-nowrap">
                          {row.totalExpenseAmount > 0
                            ? `฿${row.totalExpenseAmount.toLocaleString()}`
                            : '-'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Add / Edit Daily Expense Modal */}
      {isAddModalOpen && (
        <div
          id="add-expense-modal-backdrop"
          className="fixed inset-0 z-[105] bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="บันทึกค่าใช้จ่ายรายวัน"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isSubmitting) {
              setIsAddModalOpen(false);
            }
          }}
        >
          <form
            onSubmit={handleSubmit}
            className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl border border-slate-200 max-h-[92vh] flex flex-col overflow-hidden animate-in fade-in slide-in-from-bottom-4 duration-200"
          >
            {/* Mobile Grab Handle */}
            <div className="sm:hidden pt-2.5 pb-1 flex justify-center shrink-0">
              <div className="w-10 h-1.5 rounded-full bg-slate-300" />
            </div>

            {/* Header */}
            <div className="px-5 pt-3 sm:pt-5 pb-4 border-b border-slate-100 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
                  <Wallet className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base sm:text-lg font-bold text-slate-900">
                    {editingExpense ? 'แก้ไขรายการค่าใช้จ่าย' : 'บันทึกค่าใช้จ่ายรายวัน'}
                  </h2>
                  <p className="text-xs text-slate-500">{currentUser.name}</p>
                </div>
              </div>
              <button
                id="btn-close-expense-modal"
                type="button"
                onClick={() => !isSubmitting && setIsAddModalOpen(false)}
                aria-label="ปิดหน้าต่าง"
                className="min-w-[44px] min-h-[44px] -mr-2 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
              {/* Date */}
              <div>
                <label
                  htmlFor="input-expense-date"
                  className="block text-xs font-bold text-slate-700 mb-1.5"
                >
                  วันที่ใช้จ่าย
                </label>
                <input
                  id="input-expense-date"
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  required
                  className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                />
              </div>

              {/* Quick Category Buttons */}
              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-700">
                  ประเภทค่าใช้จ่าย <span className="text-rose-600">*</span>
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {SALES_EXPENSE_CATEGORIES.map((cat) => {
                    const active = expenseType === cat;
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setExpenseType(cat)}
                        className={`min-h-[44px] px-3 rounded-xl text-xs font-bold border transition-all cursor-pointer whitespace-nowrap ${
                          active
                            ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        {cat}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Amount */}
              <div>
                <label
                  htmlFor="input-expense-amount"
                  className="block text-xs font-bold text-slate-700 mb-1.5"
                >
                  จำนวนเงิน (บาท) <span className="text-rose-600">*</span>
                </label>
                <div className="relative flex items-center">
                  <input
                    id="input-expense-amount"
                    type="text"
                    inputMode="decimal"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, '').slice(0, 10))}
                    placeholder="0.00"
                    required
                    className="w-full h-13 pl-4 pr-14 rounded-xl border border-slate-300 text-xl font-bold text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                  />
                  <span className="absolute right-4 text-xs font-bold text-slate-400">บาท</span>
                </div>
              </div>

              {/* Optional Receipt Photo */}
              <div className="space-y-2">
                <label className="block text-xs font-bold text-slate-700">
                  รูปใบเสร็จ / สลิป <span className="text-slate-400 font-normal">(ไม่บังคับ)</span>
                </label>
                <input
                  ref={receiptCameraRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={handleReceiptPhotoCapture}
                  className="hidden"
                />
                <input
                  ref={receiptGalleryRef}
                  type="file"
                  accept="image/*"
                  onChange={handleReceiptPhotoCapture}
                  className="hidden"
                />

                {!photoDataUrl ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => receiptCameraRef.current?.click()}
                      className="h-11 px-3.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Camera className="w-4 h-4 text-blue-600" />
                      <span>ถ่ายรูปใบเสร็จ</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => receiptGalleryRef.current?.click()}
                      className="h-11 px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <ImageIcon className="w-4 h-4 text-slate-500" />
                      <span>เลือกรูปจากเครื่อง</span>
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-3 p-2.5 rounded-xl border border-slate-200 bg-slate-50">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <img
                        src={photoDataUrl}
                        alt="รูปใบเสร็จ"
                        referrerPolicy="no-referrer"
                        className="w-12 h-12 rounded-lg object-cover border border-slate-200 shrink-0"
                      />
                      <span className="text-xs font-bold text-slate-800 truncate">
                        แนบรูปใบเสร็จเรียบร้อยแล้ว
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPhotoDataUrl('')}
                      className="min-w-[36px] min-h-[36px] rounded-lg text-rose-500 hover:bg-rose-50 inline-flex items-center justify-center cursor-pointer"
                      title="ลบรูป"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>

              {/* Note */}
              <div>
                <label
                  htmlFor="textarea-expense-note"
                  className="block text-xs font-bold text-slate-700 mb-1.5"
                >
                  หมายเหตุ / รายละเอียดเพิ่มเติม (ไม่บังคับ)
                </label>
                <textarea
                  id="textarea-expense-note"
                  rows={2}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="เช่น ปั๊ม ปตท. บางนา, ด่านบางพลี, ค่าจอดอาคารสำนักงานลูกค้า"
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 resize-none"
                />
              </div>
            </div>

            {/* Footer */}
            <div className="px-5 py-3.5 border-t border-slate-100 bg-white flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setIsAddModalOpen(false)}
                disabled={isSubmitting}
                className="min-h-[48px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-sm font-bold cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                id="btn-submit-expense"
                type="submit"
                disabled={isSubmitting}
                className="flex-1 min-h-[48px] px-5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-all active:scale-[0.99] cursor-pointer"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>กำลังบันทึก...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    <span>{editingExpense ? 'บันทึกการแก้ไข' : 'บันทึกค่าใช้จ่าย'}</span>
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Receipt Lightbox */}
      {previewImage && (
        <div
          className="fixed inset-0 z-[120] bg-slate-950/85 backdrop-blur-xs flex flex-col items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setPreviewImage(null)}
        >
          <button
            type="button"
            onClick={() => setPreviewImage(null)}
            aria-label="ปิดรูปภาพ"
            className="fixed top-4 right-4 min-h-[44px] min-w-[44px] rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-6 h-6" />
          </button>
          <div
            className="max-w-3xl w-full flex flex-col items-center gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="text-xs sm:text-sm font-bold text-white text-center">
              {previewImage.title}
            </p>
            <img
              src={previewImage.url}
              alt={previewImage.title}
              referrerPolicy="no-referrer"
              className="max-w-full max-h-[80vh] rounded-2xl shadow-2xl object-contain"
            />
          </div>
        </div>
      )}
    </div>
  );
};
