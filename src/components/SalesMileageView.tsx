import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Calendar,
  Camera,
  CheckCircle2,
  Clock,
  FileSpreadsheet,
  Flag,
  Gauge,
  Image as ImageIcon,
  Loader2,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import { Expense, StaffUser } from '../types';
import { exportExpensesToExcel } from '../services/excelExport';
import { compressImageFile } from '../utils/geoUtils';
import { readOdometerFromImage } from '../services/geminiOcr';
import { getTodayBangkokIso } from '../utils/commonHelpers';
import {
  getDataScope,
  getUserSalesDivisionsLabel,
  hasPermission,
  isOwnerInUserScope,
  matchesStaffRecordIdentity,
} from '../services/permissions';
import {
  SALES_MILEAGE_RECORD_TYPE,
  computeMileageDistance,
  formatThaiDateLabel,
  hasMileageData,
  isSalesMileageRecord,
} from '../utils/salesMileageUtils';

interface SalesMileageViewProps {
  currentUser: StaffUser;
  expenses: Expense[];
  onSaveExpense: (expense: Expense) => Promise<boolean>;
  onUpdateExpense?: (expense: Expense) => Promise<boolean>;
  onDeleteExpense?: (expense: Expense) => void;
  onNavigateToExpenses?: () => void;
  onShowToast: (type: 'success' | 'error', title: string, msg: string) => void;
}

type MileageModalMode = 'start' | 'end' | 'full';

export const SalesMileageView: React.FC<SalesMileageViewProps> = ({
  currentUser,
  expenses,
  onSaveExpense,
  onUpdateExpense,
  onDeleteExpense,
  onNavigateToExpenses,
  onShowToast,
}) => {
  const todayIso = getTodayBangkokIso();
  const currentMonth = todayIso.slice(0, 7);

  // Filters & view state
  const [filterMonth, setFilterMonth] = useState<string>(currentMonth);
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'closed'>('all');
  const [ownerViewMode, setOwnerViewMode] = useState<'team' | 'mine'>('team');
  const [visibleCount, setVisibleCount] = useState<number>(30);

  // Modal state
  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
  const [modalMode, setModalMode] = useState<MileageModalMode>('start');
  const [editingRecord, setEditingRecord] = useState<Expense | null>(null);
  const [formDate, setFormDate] = useState<string>(todayIso);
  const [startMileage, setStartMileage] = useState<string>('');
  const [endMileage, setEndMileage] = useState<string>('');
  const [startPhoto, setStartPhoto] = useState<string>('');
  const [endPhoto, setEndPhoto] = useState<string>('');
  const [note, setNote] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [isExporting, setIsExporting] = useState<boolean>(false);

  // Optional AI OCR states
  const [isReadingStart, setIsReadingStart] = useState<boolean>(false);
  const [isReadingEnd, setIsReadingEnd] = useState<boolean>(false);
  const [startOcrNote, setStartOcrNote] = useState<string>('');
  const [endOcrNote, setEndOcrNote] = useState<string>('');

  // Image lightbox
  const [previewImage, setPreviewImage] = useState<{ url: string; title: string } | null>(null);

  // File refs
  const startCameraRef = useRef<HTMLInputElement>(null);
  const startGalleryRef = useRef<HTMLInputElement>(null);
  const endCameraRef = useRef<HTMLInputElement>(null);
  const endGalleryRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setVisibleCount(30);
  }, [filterMonth, statusFilter, ownerViewMode]);

  // Permissions & data scoping (reuses existing expenses scope so all existing roles work seamlessly)
  const expenseScope = getDataScope(currentUser, 'expenses');
  const isRestrictedRole = expenseScope === 'own';
  const isTeamScope = expenseScope === 'team';
  const divisionLabel = getUserSalesDivisionsLabel(currentUser);
  const canCreate = hasPermission(currentUser, 'expenses:create');
  const canEdit = hasPermission(currentUser, 'expenses:edit');
  const canDelete = hasPermission(currentUser, 'expenses:delete');

  // All records authorized for this user (kept intact for unified Excel export)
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

  const baseAllRecordsForView = useMemo(() => {
    if (isRestrictedRole || ownerViewMode === 'mine') {
      return myOwnAllRecords;
    }
    return scopeAuthorizedAllRecords;
  }, [isRestrictedRole, ownerViewMode, myOwnAllRecords, scopeAuthorizedAllRecords]);

  // Mileage records only (dedicated Sales Mileage records + legacy records that carried odometer data)
  const allMileageRecords = useMemo(
    () => baseAllRecordsForView.filter((e) => hasMileageData(e)),
    [baseAllRecordsForView]
  );

  // Current user's dedicated mileage log for today
  const myTodayMileageLog = useMemo(() => {
    const todayLogs = myOwnAllRecords
      .filter((e) => e.date === todayIso && isSalesMileageRecord(e))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return todayLogs[0] || null;
  }, [myOwnAllRecords, todayIso]);

  // Last known odometer reading for current user (helpful placeholder hint)
  const lastRecordedOdometer = useMemo(() => {
    const sorted = myOwnAllRecords
      .filter((e) => hasMileageData(e))
      .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
    for (const rec of sorted) {
      if (rec.endMileage !== undefined && rec.endMileage > 0) return rec.endMileage;
      if (rec.startMileage !== undefined && rec.startMileage > 0) return rec.startMileage;
    }
    return undefined;
  }, [myOwnAllRecords]);

  // Available months for dropdown
  const uniqueMonths = useMemo(() => {
    const months = Array.from(
      new Set(scopeAuthorizedAllRecords.map((e) => String(e.date || '').slice(0, 7)).filter(Boolean))
    )
      .sort()
      .reverse();
    if (!months.includes(currentMonth)) months.unshift(currentMonth);
    return months;
  }, [scopeAuthorizedAllRecords, currentMonth]);

  // Filtered mileage records
  const filteredMileageRecords = useMemo(() => {
    return allMileageRecords
      .filter((rec) => {
        if (filterMonth !== 'all' && !rec.date.startsWith(filterMonth)) return false;
        const isClosed = rec.endMileage !== undefined;
        if (statusFilter === 'open' && isClosed) return false;
        if (statusFilter === 'closed' && !isClosed) return false;
        return true;
      })
      .sort(
        (a, b) =>
          b.date.localeCompare(a.date) ||
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
  }, [allMileageRecords, filterMonth, statusFilter]);

  // Monthly KPIs
  const summaryStats = useMemo(() => {
    let totalDistanceKm = 0;
    let closedDays = 0;
    let openDays = 0;
    for (const rec of filteredMileageRecords) {
      const dist =
        rec.distance !== undefined
          ? rec.distance
          : computeMileageDistance(rec.startMileage, rec.endMileage) || 0;
      totalDistanceKm += dist;
      if (rec.endMileage !== undefined) closedDays += 1;
      else openDays += 1;
    }
    const avgPerClosedDay =
      closedDays > 0 ? Math.round((totalDistanceKm / closedDays) * 10) / 10 : 0;
    return {
      totalDistanceKm: Math.round(totalDistanceKm * 100) / 100,
      totalDays: filteredMileageRecords.length,
      closedDays,
      openDays,
      avgPerClosedDay,
    };
  }, [filteredMileageRecords]);

  // Form calculations
  const parsedStart = startMileage.trim() !== '' ? parseFloat(startMileage.replace(/,/g, '')) : NaN;
  const parsedEnd = endMileage.trim() !== '' ? parseFloat(endMileage.replace(/,/g, '')) : NaN;
  const liveDistance = useMemo(() => {
    if (!isNaN(parsedStart) && !isNaN(parsedEnd)) {
      return Math.round((parsedEnd - parsedStart) * 100) / 100;
    }
    return null;
  }, [parsedStart, parsedEnd]);

  const resetModalForm = () => {
    setEditingRecord(null);
    setFormDate(todayIso);
    setStartMileage('');
    setEndMileage('');
    setStartPhoto('');
    setEndPhoto('');
    setNote('');
    setStartOcrNote('');
    setEndOcrNote('');
    setIsReadingStart(false);
    setIsReadingEnd(false);
  };

  const openStartTripModal = () => {
    resetModalForm();
    setModalMode('start');
    setFormDate(todayIso);
    setIsModalOpen(true);
  };

  const openEndTripModal = (rec: Expense) => {
    resetModalForm();
    setEditingRecord(rec);
    setModalMode('end');
    setFormDate(rec.date || todayIso);
    setStartMileage(rec.startMileage !== undefined ? String(rec.startMileage) : '');
    setEndMileage(rec.endMileage !== undefined ? String(rec.endMileage) : '');
    setStartPhoto(rec.startMileagePhoto || '');
    setEndPhoto(rec.endMileagePhoto || '');
    setNote(rec.note || '');
    setIsModalOpen(true);
  };

  const openBackfillModal = () => {
    resetModalForm();
    setModalMode('full');
    setFormDate(todayIso);
    setIsModalOpen(true);
  };

  const openEditRecordModal = (rec: Expense) => {
    resetModalForm();
    setEditingRecord(rec);
    setModalMode('full');
    setFormDate(rec.date || todayIso);
    setStartMileage(rec.startMileage !== undefined ? String(rec.startMileage) : '');
    setEndMileage(rec.endMileage !== undefined ? String(rec.endMileage) : '');
    setStartPhoto(rec.startMileagePhoto || '');
    setEndPhoto(rec.endMileagePhoto || '');
    setNote(rec.note || '');
    setIsModalOpen(true);
  };

  const handlePhotoSelected = async (
    slot: 'start' | 'end',
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const setReading = slot === 'start' ? setIsReadingStart : setIsReadingEnd;
    const setPhoto = slot === 'start' ? setStartPhoto : setEndPhoto;
    const setOcrNote = slot === 'start' ? setStartOcrNote : setEndOcrNote;
    const setMileageVal = slot === 'start' ? setStartMileage : setEndMileage;

    try {
      setReading(true);
      setOcrNote('กำลังอ่านตัวเลขหน้าปัด...');
      const compressed = await compressImageFile(file, 1080, 1080, 0.78);
      setPhoto(compressed);

      try {
        const res = await readOdometerFromImage(compressed, slot);
        if (res.success && res.mileage !== undefined && res.mileage > 0) {
          setMileageVal(String(Math.round(res.mileage)));
          setOcrNote(`AI อ่านได้ ${Math.round(res.mileage).toLocaleString()} กม. (แก้ไขได้หากไม่ตรง)`);
        } else {
          setOcrNote('แนบรูปเรียบร้อย — กรุณากรอกหรือตรวจสอบตัวเลขไมล์');
        }
      } catch {
        setOcrNote('แนบรูปเรียบร้อย — กรุณากรอกตัวเลขไมล์ด้วยตนเอง');
      }
    } catch (err: any) {
      onShowToast('error', 'ไม่สามารถอ่านไฟล์รูปได้', err?.message || 'กรุณาลองใหม่อีกครั้ง');
      setOcrNote('');
    } finally {
      setReading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    if (modalMode === 'start') {
      if (isNaN(parsedStart) || parsedStart <= 0) {
        onShowToast('error', 'กรุณากรอกเลขไมล์ไป', 'ระบุตัวเลขไมล์หน้าปัดเริ่มต้นที่มากกว่า 0');
        return;
      }
    } else if (modalMode === 'end') {
      if (isNaN(parsedEnd) || parsedEnd <= 0) {
        onShowToast('error', 'กรุณากรอกเลขไมล์กลับ', 'ระบุตัวเลขไมล์เมื่อกลับถึงบริษัท');
        return;
      }
      if (!isNaN(parsedStart) && parsedEnd < parsedStart) {
        onShowToast(
          'error',
          'เลขไมล์กลับน้อยกว่าเลขไมล์ไป',
          `เลขไมล์กลับ (${parsedEnd.toLocaleString()}) ต้องมากกว่าหรือเท่ากับเลขไมล์ไป (${parsedStart.toLocaleString()})`
        );
        return;
      }
    } else {
      // full (backfill / edit)
      if (isNaN(parsedStart) || parsedStart <= 0) {
        onShowToast('error', 'กรุณากรอกเลขไมล์ไป', 'ระบุตัวเลขไมล์เริ่มต้นของรอบงาน');
        return;
      }
      if (!isNaN(parsedEnd) && parsedEnd < parsedStart) {
        onShowToast(
          'error',
          'เลขไมล์กลับน้อยกว่าเลขไมล์ไป',
          `เลขไมล์กลับ (${parsedEnd.toLocaleString()}) ต้องมากกว่าหรือเท่ากับเลขไมล์ไป (${parsedStart.toLocaleString()})`
        );
        return;
      }
    }

    const finalStart = !isNaN(parsedStart) && parsedStart > 0 ? parsedStart : undefined;
    const finalEnd = !isNaN(parsedEnd) && parsedEnd > 0 ? parsedEnd : undefined;
    const finalDistance = computeMileageDistance(finalStart, finalEnd);
    const nextStatus = finalEnd !== undefined ? 'ปิดรอบแล้ว' : 'กำลังออกงาน';

    setIsSubmitting(true);
    try {
      let ok = false;
      if (editingRecord && onUpdateExpense) {
        const updated: Expense = {
          ...editingRecord,
          date: formDate,
          startMileage: finalStart,
          endMileage: finalEnd,
          distance: finalDistance,
          startMileagePhoto: startPhoto || undefined,
          endMileagePhoto: endPhoto || undefined,
          note: note.trim() || undefined,
          status: isSalesMileageRecord(editingRecord) ? nextStatus : editingRecord.status,
        };
        ok = await onUpdateExpense(updated);
      } else {
        // Check if current user already has a dedicated mileage record for this exact date -> update instead of duplicating
        const existingSameDay = myOwnAllRecords.find(
          (r) => r.date === formDate && isSalesMileageRecord(r)
        );
        if (existingSameDay && onUpdateExpense) {
          const updated: Expense = {
            ...existingSameDay,
            startMileage: finalStart ?? existingSameDay.startMileage,
            endMileage: finalEnd ?? existingSameDay.endMileage,
            distance: computeMileageDistance(
              finalStart ?? existingSameDay.startMileage,
              finalEnd ?? existingSameDay.endMileage
            ),
            startMileagePhoto: startPhoto || existingSameDay.startMileagePhoto,
            endMileagePhoto: endPhoto || existingSameDay.endMileagePhoto,
            note: note.trim() || existingSameDay.note,
            status:
              (finalEnd ?? existingSameDay.endMileage) !== undefined
                ? 'ปิดรอบแล้ว'
                : 'กำลังออกงาน',
          };
          ok = await onUpdateExpense(updated);
        } else {
          const created: Expense = {
            id: `SM-${formDate}-${Date.now()}`,
            createdAt: new Date().toISOString(),
            date: formDate,
            salespersonId: currentUser.id,
            salespersonName: currentUser.name,
            expenseType: SALES_MILEAGE_RECORD_TYPE,
            amount: 0,
            startMileage: finalStart,
            endMileage: finalEnd,
            distance: finalDistance,
            startMileagePhoto: startPhoto || undefined,
            endMileagePhoto: endPhoto || undefined,
            note: note.trim() || undefined,
            status: nextStatus,
          };
          ok = await onSaveExpense(created);
        }
      }

      if (ok) {
        setIsModalOpen(false);
        resetModalForm();
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleExportExcel = async () => {
    if (baseAllRecordsForView.length === 0) {
      onShowToast('error', 'ไม่พบข้อมูล', 'ยังไม่มีรายการเลขไมล์หรือค่าใช้จ่ายสำหรับส่งออก');
      return;
    }
    setIsExporting(true);
    try {
      await exportExpensesToExcel(baseAllRecordsForView, { month: filterMonth });
      onShowToast(
        'success',
        'ส่งออกรายงานสำเร็จ',
        'ดาวน์โหลดไฟล์สรุปเลขไมล์คู่กับค่าใช้จ่าย (.xlsx) เรียบร้อยแล้ว'
      );
    } catch (err: any) {
      onShowToast('error', 'ส่งออกไม่สำเร็จ', err?.message || 'เกิดข้อผิดพลาดในการสร้างไฟล์ Excel');
    } finally {
      setIsExporting(false);
    }
  };

  const isOwnRecord = (rec: Expense) =>
    matchesStaffRecordIdentity(currentUser, {
      id: rec.salespersonId,
      name: rec.salespersonName,
    });

  const todayDistance = myTodayMileageLog
    ? myTodayMileageLog.distance ??
      computeMileageDistance(myTodayMileageLog.startMileage, myTodayMileageLog.endMileage)
    : undefined;

  return (
    <div
      id="sales-mileage-root"
      className="w-full space-y-5 pb-16 animate-in fade-in slide-in-from-bottom-4 duration-300"
    >
      {/* Top Header Card */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl page-header-icon flex items-center justify-center shadow-sm shrink-0">
            <Gauge className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-extrabold text-slate-900 leading-tight truncate">
              บันทึกเลขไมล์
            </h1>
            <p className="text-xs text-slate-500 mt-0.5 truncate">
              บันทึกเลขไมล์ไปเมื่อเริ่มงาน และเลขไมล์กลับเมื่อกลับถึงบริษัท สำหรับสรุปค่าใช้จ่ายประจำเดือน
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {canCreate && (
            <button
              type="button"
              onClick={openBackfillModal}
              className="min-h-[44px] sm:min-h-[40px] px-3.5 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4 text-slate-500" />
              <span>บันทึกย้อนหลัง</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleExportExcel()}
            disabled={isExporting}
            className="min-h-[44px] sm:min-h-[40px] px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 shadow-xs shadow-emerald-600/20 transition-colors cursor-pointer whitespace-nowrap"
          >
            {isExporting ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <FileSpreadsheet className="w-4 h-4" />
            )}
            <span>ส่งออก Excel</span>
          </button>
          {onNavigateToExpenses && (
            <button
              type="button"
              onClick={onNavigateToExpenses}
              className="min-h-[44px] sm:min-h-[40px] px-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Wallet className="w-4 h-4" />
              <span>บันทึกค่าใช้จ่าย</span>
            </button>
          )}
        </div>
      </div>

      {/* Hero Action Card: Today's Trip Status */}
      {canCreate && (
        <section
          aria-label="รอบวิ่งงานวันนี้"
          className="bg-white rounded-2xl border border-slate-200 shadow-xs p-4 sm:p-6"
        >
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-2 min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 tabular-nums">
                <span className="font-bold text-slate-800">รอบวิ่งงานวันนี้</span>
                <span aria-hidden="true">·</span>
                <span>{formatThaiDateLabel(todayIso)}</span>
                <span aria-hidden="true">·</span>
                <span>{currentUser.name}</span>
              </div>

              {!myTodayMileageLog ? (
                <div>
                  <h2 className="text-base sm:text-lg font-bold text-slate-900">
                    พร้อมออกพื้นที่แล้วหรือยัง? เริ่มบันทึกเลขไมล์ไปก่อนออกเดินทาง
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                    บันทึกเลขไมล์เริ่มต้นตอนเช้า แล้วค่อยกลับมากดใส่เลขไมล์กลับเมื่อถึงบริษัท
                    {lastRecordedOdometer !== undefined && (
                      <span className="tabular-nums">
                        {' '}
                        · ไมล์ล่าสุดของคุณ {lastRecordedOdometer.toLocaleString()} กม.
                      </span>
                    )}
                  </p>
                </div>
              ) : myTodayMileageLog.endMileage === undefined ? (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-amber-700">
                    <Clock className="w-4 h-4 shrink-0" />
                    <span>กำลังออกพื้นที่ · รอบันทึกเลขไมล์กลับเมื่อถึงบริษัท</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm tabular-nums">
                    <div className="inline-flex items-center gap-2">
                      <span className="text-slate-500 text-xs">เลขไมล์ไป:</span>
                      <span className="text-lg font-extrabold text-slate-900">
                        {myTodayMileageLog.startMileage?.toLocaleString()} กม.
                      </span>
                      {myTodayMileageLog.startMileagePhoto && (
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewImage({
                              url: myTodayMileageLog.startMileagePhoto!,
                              title: `รูปหน้าปัดไมล์ไป (${formatThaiDateLabel(todayIso)})`,
                            })
                          }
                          className="w-8 h-8 rounded-lg overflow-hidden border border-slate-200 hover:border-blue-500 cursor-pointer shrink-0"
                          title="ดูรูปหน้าปัดไมล์ไป"
                        >
                          <img
                            src={myTodayMileageLog.startMileagePhoto}
                            alt="รูปหน้าปัดไมล์ไป"
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        </button>
                      )}
                    </div>
                    {myTodayMileageLog.note && (
                      <span className="text-xs text-slate-500">
                        หมายเหตุ: {myTodayMileageLog.note}
                      </span>
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center gap-2 text-sm font-bold text-emerald-700">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>ปิดรอบวันนี้เรียบร้อยแล้ว</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2 tabular-nums">
                    <span className="text-xs text-slate-500">ไมล์ไป</span>
                    <strong className="text-base sm:text-lg font-extrabold text-slate-900">
                      {myTodayMileageLog.startMileage?.toLocaleString()}
                    </strong>
                    <ArrowRight className="w-4 h-4 text-slate-400" />
                    <span className="text-xs text-slate-500">ไมล์กลับ</span>
                    <strong className="text-base sm:text-lg font-extrabold text-slate-900">
                      {myTodayMileageLog.endMileage?.toLocaleString()} กม.
                    </strong>
                    <span className="text-slate-300">·</span>
                    <span className="text-base sm:text-lg font-extrabold text-emerald-700">
                      ระยะทางวันนี้ {(todayDistance || 0).toLocaleString()} กม.
                    </span>
                    <div className="inline-flex items-center gap-1.5">
                      {myTodayMileageLog.startMileagePhoto && (
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewImage({
                              url: myTodayMileageLog.startMileagePhoto!,
                              title: `รูปหน้าปัดไมล์ไป (${formatThaiDateLabel(todayIso)})`,
                            })
                          }
                          className="w-8 h-8 rounded-lg overflow-hidden border border-slate-200 hover:border-blue-500 cursor-pointer"
                          title="ดูรูปไมล์ไป"
                        >
                          <img
                            src={myTodayMileageLog.startMileagePhoto}
                            alt="รูปไมล์ไป"
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        </button>
                      )}
                      {myTodayMileageLog.endMileagePhoto && (
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewImage({
                              url: myTodayMileageLog.endMileagePhoto!,
                              title: `รูปหน้าปัดไมล์กลับ (${formatThaiDateLabel(todayIso)})`,
                            })
                          }
                          className="w-8 h-8 rounded-lg overflow-hidden border border-slate-200 hover:border-emerald-500 cursor-pointer"
                          title="ดูรูปไมล์กลับ"
                        >
                          <img
                            src={myTodayMileageLog.endMileagePhoto}
                            alt="รูปไมล์กลับ"
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Primary CTA(s) */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
              {!myTodayMileageLog ? (
                <button
                  type="button"
                  onClick={openStartTripModal}
                  className="min-h-[48px] px-5 rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-[0.98] text-white text-sm font-bold inline-flex items-center justify-center gap-2 shadow-sm shadow-blue-600/20 transition-all cursor-pointer whitespace-nowrap"
                >
                  <Play className="w-4 h-4 fill-current shrink-0" />
                  <span>เริ่มงาน / บันทึกเลขไมล์ไป</span>
                </button>
              ) : myTodayMileageLog.endMileage === undefined ? (
                <>
                  <button
                    type="button"
                    onClick={() => openEndTripModal(myTodayMileageLog)}
                    className="min-h-[48px] px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] text-white text-sm font-bold inline-flex items-center justify-center gap-2 shadow-sm shadow-emerald-600/20 transition-all cursor-pointer whitespace-nowrap"
                  >
                    <Flag className="w-4 h-4 shrink-0" />
                    <span>ถึงบริษัท / บันทึกเลขไมล์กลับ</span>
                  </button>
                  {canEdit && onUpdateExpense && (
                    <button
                      type="button"
                      onClick={() => openEditRecordModal(myTodayMileageLog)}
                      className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span>แก้ไข</span>
                    </button>
                  )}
                </>
              ) : (
                canEdit &&
                onUpdateExpense && (
                  <button
                    type="button"
                    onClick={() => openEditRecordModal(myTodayMileageLog)}
                    className="min-h-[44px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Pencil className="w-4 h-4" />
                    <span>แก้ไขเลขไมล์วันนี้</span>
                  </button>
                )
              )}
            </div>
          </div>
        </section>
      )}

      {/* Monthly KPI Summary Strip */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 sm:gap-6 sm:divide-x sm:divide-slate-100 tabular-nums">
          <div>
            <p className="text-xs font-medium text-slate-500">ระยะทางวิ่งรวม</p>
            <p className="text-2xl font-extrabold text-slate-900 mt-1">
              {summaryStats.totalDistanceKm.toLocaleString()}{' '}
              <span className="text-sm font-semibold text-slate-500">กม.</span>
            </p>
          </div>
          <div className="sm:pl-6">
            <p className="text-xs font-medium text-slate-500">จำนวนรอบที่บันทึก</p>
            <p className="text-2xl font-extrabold text-slate-900 mt-1">
              {summaryStats.totalDays.toLocaleString()}{' '}
              <span className="text-sm font-semibold text-slate-500">วัน</span>
            </p>
            <p className="text-xs text-slate-500 mt-0.5">
              ปิดรอบแล้ว {summaryStats.closedDays} · กำลังออกงาน {summaryStats.openDays}
            </p>
          </div>
          <div className="sm:pl-6">
            <p className="text-xs font-medium text-slate-500">ระยะทางเฉลี่ยต่อวัน (ที่ปิดรอบ)</p>
            <p className="text-2xl font-extrabold text-emerald-700 mt-1">
              {summaryStats.avgPerClosedDay.toLocaleString()}{' '}
              <span className="text-sm font-semibold text-slate-500">กม./วัน</span>
            </p>
          </div>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3 sm:p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {/* Status segmented control */}
          <div className="inline-flex items-center p-1 bg-slate-100 rounded-xl gap-1">
            {(
              [
                { id: 'all', label: 'ทั้งหมด' },
                { id: 'open', label: 'กำลังออกงาน' },
                { id: 'closed', label: 'ปิดรอบแล้ว' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setStatusFilter(opt.id)}
                className={`h-9 px-3 rounded-lg text-xs font-bold whitespace-nowrap transition-colors cursor-pointer ${
                  statusFilter === opt.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Month selector */}
          <label className="inline-flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-3 h-10 text-xs font-semibold text-slate-700">
            <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <select
              value={filterMonth}
              onChange={(e) => setFilterMonth(e.target.value)}
              aria-label="เลือกเดือน"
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
        </div>

        {/* Team / Mine Toggle (for managers/admins) */}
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
                : 'พนักงานขายทั้งหมด'}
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

      {/* History List */}
      {filteredMileageRecords.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
            <Gauge className="w-6 h-6" />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-800">ยังไม่มีรายการบันทึกเลขไมล์ในช่วงที่เลือก</p>
            <p className="text-xs text-slate-500 mt-1">
              กดปุ่ม &ldquo;เริ่มงาน / บันทึกเลขไมล์ไป&rdquo; เพื่อเริ่มบันทึกรอบเดินทางของวันนี้
            </p>
          </div>
        </div>
      ) : (
        <>
          {/* Mobile Cards */}
          <div className="lg:hidden space-y-3">
            {filteredMileageRecords.slice(0, visibleCount).map((rec) => {
              const isClosed = rec.endMileage !== undefined;
              const dist =
                rec.distance !== undefined
                  ? rec.distance
                  : computeMileageDistance(rec.startMileage, rec.endMileage);
              const isLegacy = !isSalesMileageRecord(rec);
              const canCloseThis = !isClosed && isOwnRecord(rec) && canCreate && Boolean(onUpdateExpense);

              return (
                <article
                  key={rec.id}
                  className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 tabular-nums">
                        <span className="font-bold text-slate-900 text-sm">
                          {formatThaiDateLabel(rec.date)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="truncate">{rec.salespersonName}</span>
                        {isLegacy && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-slate-400">จากบิล {rec.expenseType}</span>
                          </>
                        )}
                      </div>
                      <div className="mt-1 flex items-center gap-1.5 text-xs font-bold">
                        {isClosed ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            ปิดรอบแล้ว
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-amber-700">
                            <Clock className="w-3.5 h-3.5" />
                            กำลังออกงาน (รอไมล์กลับ)
                          </span>
                        )}
                      </div>
                    </div>

                    {dist !== undefined && (
                      <div className="text-right shrink-0 tabular-nums">
                        <div className="text-[11px] text-slate-500">ระยะทาง</div>
                        <div className="text-base font-extrabold text-emerald-700">
                          {dist.toLocaleString()} กม.
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-slate-100 tabular-nums">
                    <div>
                      <div className="text-[11px] text-slate-500">เลขไมล์ไป</div>
                      <div className="flex items-center gap-2 mt-0.5">
                        <span className="text-sm font-bold text-slate-900">
                          {rec.startMileage !== undefined
                            ? `${rec.startMileage.toLocaleString()} กม.`
                            : '-'}
                        </span>
                        {rec.startMileagePhoto && (
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewImage({
                                url: rec.startMileagePhoto!,
                                title: `รูปไมล์ไป · ${rec.salespersonName} (${formatThaiDateLabel(rec.date)})`,
                              })
                            }
                            className="w-7 h-7 rounded-md overflow-hidden border border-slate-200 shrink-0 cursor-pointer"
                          >
                            <img
                              src={rec.startMileagePhoto}
                              alt="รูปไมล์ไป"
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          </button>
                        )}
                      </div>
                    </div>

                    <div>
                      <div className="text-[11px] text-slate-500">เลขไมล์กลับ</div>
                      <div className="flex items-center gap-2 mt-0.5">
                        <span className="text-sm font-bold text-slate-900">
                          {rec.endMileage !== undefined
                            ? `${rec.endMileage.toLocaleString()} กม.`
                            : 'รอปิดรอบ'}
                        </span>
                        {rec.endMileagePhoto && (
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewImage({
                                url: rec.endMileagePhoto!,
                                title: `รูปไมล์กลับ · ${rec.salespersonName} (${formatThaiDateLabel(rec.date)})`,
                              })
                            }
                            className="w-7 h-7 rounded-md overflow-hidden border border-slate-200 shrink-0 cursor-pointer"
                          >
                            <img
                              src={rec.endMileagePhoto}
                              alt="รูปไมล์กลับ"
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {rec.note && (
                    <p className="text-xs text-slate-600 pt-1">หมายเหตุ: {rec.note}</p>
                  )}

                  {(canCloseThis || canEdit || canDelete) && (
                    <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                      {canCloseThis && (
                        <button
                          type="button"
                          onClick={() => openEndTripModal(rec)}
                          className="flex-1 min-h-[44px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Flag className="w-3.5 h-3.5" />
                          <span>ใส่เลขไมล์กลับ</span>
                        </button>
                      )}
                      {canEdit && onUpdateExpense && (
                        <button
                          type="button"
                          onClick={() => openEditRecordModal(rec)}
                          className="min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          <span>แก้ไข</span>
                        </button>
                      )}
                      {canDelete && onDeleteExpense && !isLegacy && (
                        <button
                          type="button"
                          onClick={() => onDeleteExpense(rec)}
                          aria-label="ลบรายการ"
                          className="min-h-[44px] min-w-[44px] rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-600 inline-flex items-center justify-center cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>

          {/* Desktop High-Density Table */}
          <div className="hidden lg:block bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-600">
                    <th className="py-3 px-4 whitespace-nowrap">วันที่</th>
                    <th className="py-3 px-4 whitespace-nowrap">พนักงานขาย</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">ไมล์ไป (กม.)</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">ไมล์กลับ (กม.)</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">ระยะทาง (กม.)</th>
                    <th className="py-3 px-4 whitespace-nowrap">รูปหน้าปัด</th>
                    <th className="py-3 px-4 whitespace-nowrap">สถานะ</th>
                    <th className="py-3 px-4">หมายเหตุ</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">จัดการ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredMileageRecords.slice(0, visibleCount).map((rec) => {
                    const isClosed = rec.endMileage !== undefined;
                    const dist =
                      rec.distance !== undefined
                        ? rec.distance
                        : computeMileageDistance(rec.startMileage, rec.endMileage);
                    const isLegacy = !isSalesMileageRecord(rec);
                    const canCloseThis =
                      !isClosed && isOwnRecord(rec) && canCreate && Boolean(onUpdateExpense);

                    return (
                      <tr key={rec.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="py-3 px-4 font-semibold text-slate-900 whitespace-nowrap tabular-nums">
                          {formatThaiDateLabel(rec.date)}
                        </td>
                        <td className="py-3 px-4 text-slate-800 whitespace-nowrap">
                          <div className="font-semibold">{rec.salespersonName}</div>
                          {isLegacy && (
                            <div className="text-[11px] text-slate-400">
                              ข้อมูลเดิมจาก {rec.expenseType}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                          {rec.startMileage !== undefined ? rec.startMileage.toLocaleString() : '-'}
                        </td>
                        <td className="py-3 px-4 text-right font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                          {rec.endMileage !== undefined ? rec.endMileage.toLocaleString() : '-'}
                        </td>
                        <td className="py-3 px-4 text-right font-extrabold text-emerald-700 tabular-nums whitespace-nowrap">
                          {dist !== undefined ? `${dist.toLocaleString()} กม.` : '-'}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          {rec.startMileagePhoto || rec.endMileagePhoto ? (
                            <div className="inline-flex items-center gap-1.5">
                              {rec.startMileagePhoto && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPreviewImage({
                                      url: rec.startMileagePhoto!,
                                      title: `รูปไมล์ไป · ${rec.salespersonName} (${formatThaiDateLabel(rec.date)})`,
                                    })
                                  }
                                  title="ดูรูปหน้าปัดไมล์ไป"
                                  className="w-7 h-7 rounded-md overflow-hidden border border-slate-200 hover:border-blue-500 cursor-pointer"
                                >
                                  <img
                                    src={rec.startMileagePhoto}
                                    alt="รูปไมล์ไป"
                                    referrerPolicy="no-referrer"
                                    className="w-full h-full object-cover"
                                  />
                                </button>
                              )}
                              {rec.endMileagePhoto && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPreviewImage({
                                      url: rec.endMileagePhoto!,
                                      title: `รูปไมล์กลับ · ${rec.salespersonName} (${formatThaiDateLabel(rec.date)})`,
                                    })
                                  }
                                  title="ดูรูปหน้าปัดไมล์กลับ"
                                  className="w-7 h-7 rounded-md overflow-hidden border border-slate-200 hover:border-emerald-500 cursor-pointer"
                                >
                                  <img
                                    src={rec.endMileagePhoto}
                                    alt="รูปไมล์กลับ"
                                    referrerPolicy="no-referrer"
                                    className="w-full h-full object-cover"
                                  />
                                </button>
                              )}
                            </div>
                          ) : (
                            <span className="text-xs text-slate-400">-</span>
                          )}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          {isClosed ? (
                            <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              ปิดรอบแล้ว
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-xs font-bold text-amber-700">
                              <Clock className="w-3.5 h-3.5" />
                              กำลังออกงาน
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600 max-w-[220px] truncate">
                          {rec.note || '-'}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {canCloseThis && (
                              <button
                                type="button"
                                onClick={() => openEndTripModal(rec)}
                                className="h-8 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Flag className="w-3 h-3" />
                                <span>ใส่ไมล์กลับ</span>
                              </button>
                            )}
                            {canEdit && onUpdateExpense && (
                              <button
                                type="button"
                                onClick={() => openEditRecordModal(rec)}
                                title="แก้ไข"
                                className="w-8 h-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 inline-flex items-center justify-center cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {canDelete && onDeleteExpense && !isLegacy && (
                              <button
                                type="button"
                                onClick={() => onDeleteExpense(rec)}
                                title="ลบรายการ"
                                className="w-8 h-8 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 inline-flex items-center justify-center cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {filteredMileageRecords.length > visibleCount && (
            <div className="flex justify-center pt-1">
              <button
                type="button"
                onClick={() => setVisibleCount((prev) => prev + 30)}
                className="min-h-[44px] px-5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer"
              >
                โหลดเพิ่มเติม ({filteredMileageRecords.length - visibleCount} รายการ)
              </button>
            </div>
          )}
        </>
      )}

      {/* Start / End / Full Mileage Modal (Bottom-Sheet on Mobile) */}
      {isModalOpen && (
        <div
          className="fixed inset-0 z-[105] bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="บันทึกเลขไมล์พนักงานขาย"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isSubmitting) {
              setIsModalOpen(false);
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

            {/* Modal Header */}
            <div className="px-5 pt-3 sm:pt-5 pb-4 border-b border-slate-100 flex items-start justify-between gap-3 shrink-0">
              <div className="flex items-start gap-3">
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center text-white shrink-0 ${
                    modalMode === 'end' ? 'bg-emerald-600' : 'bg-blue-600'
                  }`}
                >
                  {modalMode === 'end' ? <Flag className="w-5 h-5" /> : <Gauge className="w-5 h-5" />}
                </div>
                <div>
                  <h2 className="text-base sm:text-lg font-bold text-slate-900">
                    {modalMode === 'start'
                      ? 'เริ่มงาน · บันทึกเลขไมล์ไป'
                      : modalMode === 'end'
                      ? 'กลับถึงบริษัท · บันทึกเลขไมล์กลับ'
                      : editingRecord
                      ? 'แก้ไขบันทึกเลขไมล์'
                      : 'บันทึกเลขไมล์ย้อนหลัง'}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                    {currentUser.name} · {formatThaiDateLabel(formDate)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => !isSubmitting && setIsModalOpen(false)}
                aria-label="ปิดหน้าต่าง"
                className="min-w-[44px] min-h-[44px] -mr-2 -mt-1 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Hidden File Inputs */}
            <input
              ref={startCameraRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={(e) => void handlePhotoSelected('start', e)}
              className="hidden"
            />
            <input
              ref={startGalleryRef}
              type="file"
              accept="image/*"
              onChange={(e) => void handlePhotoSelected('start', e)}
              className="hidden"
            />
            <input
              ref={endCameraRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={(e) => void handlePhotoSelected('end', e)}
              className="hidden"
            />
            <input
              ref={endGalleryRef}
              type="file"
              accept="image/*"
              onChange={(e) => void handlePhotoSelected('end', e)}
              className="hidden"
            />

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
              {/* Date Picker (editable in full/backfill mode) */}
              {modalMode === 'full' && (
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    วันที่วิ่งงาน
                  </label>
                  <input
                    type="date"
                    value={formDate}
                    onChange={(e) => setFormDate(e.target.value)}
                    required
                    className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                  />
                </div>
              )}

              {/* End mode: Reference Start Mileage Summary */}
              {modalMode === 'end' && !isNaN(parsedStart) && (
                <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5 flex items-center justify-between text-xs tabular-nums">
                  <span className="font-semibold text-slate-600">เลขไมล์ไปที่บันทึกไว้ตอนเริ่มงาน</span>
                  <span className="text-sm font-extrabold text-slate-900">
                    {parsedStart.toLocaleString()} กม.
                  </span>
                </div>
              )}

              {/* Start Mileage Input (shown in 'start' and 'full' modes) */}
              {(modalMode === 'start' || modalMode === 'full') && (
                <div className="space-y-2">
                  <label className="block text-xs font-bold text-slate-700">
                    เลขไมล์ไป (เริ่มงาน) <span className="text-rose-600">*</span>
                  </label>
                  <div className="relative flex items-center">
                    <input
                      type="text"
                      inputMode="decimal"
                      value={startMileage}
                      onChange={(e) =>
                        setStartMileage(e.target.value.replace(/[^0-9.]/g, '').slice(0, 9))
                      }
                      placeholder={
                        lastRecordedOdometer
                          ? `เช่น ${lastRecordedOdometer}`
                          : 'กรอกตัวเลขไมล์หน้าปัด เช่น 85420'
                      }
                      required
                      className="w-full h-13 pl-4 pr-14 rounded-xl border border-slate-300 text-xl font-bold text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                    />
                    <span className="absolute right-4 text-xs font-bold text-slate-400">กม.</span>
                  </div>

                  {/* Optional Start Photo */}
                  <div className="space-y-1.5">
                    {!startPhoto ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => startCameraRef.current?.click()}
                          disabled={isReadingStart}
                          className="h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          {isReadingStart ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
                          ) : (
                            <Camera className="w-3.5 h-3.5 text-blue-600" />
                          )}
                          <span>ถ่ายรูปหน้าปัด (ไม่บังคับ)</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => startGalleryRef.current?.click()}
                          disabled={isReadingStart}
                          className="h-10 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <ImageIcon className="w-3.5 h-3.5 text-slate-500" />
                          <span>เลือกรูป</span>
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-2 p-2 rounded-xl border border-slate-200 bg-slate-50">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <img
                            src={startPhoto}
                            alt="รูปหน้าปัดไมล์ไป"
                            referrerPolicy="no-referrer"
                            className="w-12 h-12 rounded-lg object-cover border border-slate-200 shrink-0"
                          />
                          <div className="text-xs text-slate-600 min-w-0">
                            <p className="font-bold text-slate-800">แนบรูปหน้าปัดไมล์ไปแล้ว</p>
                            {startOcrNote && (
                              <p className="text-[11px] text-blue-700 truncate flex items-center gap-1 mt-0.5">
                                <Sparkles className="w-3 h-3 shrink-0" />
                                <span>{startOcrNote}</span>
                              </p>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => startCameraRef.current?.click()}
                            className="p-2 rounded-lg text-slate-500 hover:bg-slate-200 cursor-pointer"
                            title="ถ่ายใหม่"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setStartPhoto('');
                              setStartOcrNote('');
                            }}
                            className="p-2 rounded-lg text-rose-500 hover:bg-rose-50 cursor-pointer"
                            title="ลบรูป"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* End Mileage Input (shown in 'end' and 'full' modes) */}
              {(modalMode === 'end' || modalMode === 'full') && (
                <div className="space-y-2">
                  <label className="block text-xs font-bold text-slate-700">
                    เลขไมล์กลับ (ถึงบริษัท){' '}
                    {modalMode === 'end' ? (
                      <span className="text-rose-600">*</span>
                    ) : (
                      <span className="text-slate-400 font-normal">(เว้นว่างได้หากยังไม่กลับ)</span>
                    )}
                  </label>
                  <div className="relative flex items-center">
                    <input
                      type="text"
                      inputMode="decimal"
                      value={endMileage}
                      onChange={(e) =>
                        setEndMileage(e.target.value.replace(/[^0-9.]/g, '').slice(0, 9))
                      }
                      placeholder={
                        !isNaN(parsedStart)
                          ? `มากกว่าหรือเท่ากับ ${parsedStart}`
                          : 'กรอกตัวเลขไมล์ขากลับ'
                      }
                      required={modalMode === 'end'}
                      className="w-full h-13 pl-4 pr-14 rounded-xl border border-slate-300 text-xl font-bold text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-600"
                    />
                    <span className="absolute right-4 text-xs font-bold text-slate-400">กม.</span>
                  </div>

                  {/* Live Distance Preview */}
                  {liveDistance !== null && (
                    <div
                      className={`rounded-xl px-3.5 py-2.5 flex items-center justify-between text-xs font-bold tabular-nums ${
                        liveDistance >= 0
                          ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                          : 'bg-rose-50 border border-rose-200 text-rose-800'
                      }`}
                    >
                      <span>ระยะทางวิ่งรวมรอบนี้</span>
                      <span className="text-sm">
                        {liveDistance >= 0 ? (
                          `${liveDistance.toLocaleString()} กม.`
                        ) : (
                          <span className="inline-flex items-center gap-1">
                            <AlertCircle className="w-3.5 h-3.5" />
                            น้อยกว่าไมล์ไป {Math.abs(liveDistance).toLocaleString()} กม.
                          </span>
                        )}
                      </span>
                    </div>
                  )}

                  {/* Optional End Photo */}
                  <div className="space-y-1.5">
                    {!endPhoto ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => endCameraRef.current?.click()}
                          disabled={isReadingEnd}
                          className="h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          {isReadingEnd ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600" />
                          ) : (
                            <Camera className="w-3.5 h-3.5 text-emerald-600" />
                          )}
                          <span>ถ่ายรูปหน้าปัดกลับ (ไม่บังคับ)</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => endGalleryRef.current?.click()}
                          disabled={isReadingEnd}
                          className="h-10 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <ImageIcon className="w-3.5 h-3.5 text-slate-500" />
                          <span>เลือกรูป</span>
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-2 p-2 rounded-xl border border-slate-200 bg-slate-50">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <img
                            src={endPhoto}
                            alt="รูปหน้าปัดไมล์กลับ"
                            referrerPolicy="no-referrer"
                            className="w-12 h-12 rounded-lg object-cover border border-slate-200 shrink-0"
                          />
                          <div className="text-xs text-slate-600 min-w-0">
                            <p className="font-bold text-slate-800">แนบรูปหน้าปัดไมล์กลับแล้ว</p>
                            {endOcrNote && (
                              <p className="text-[11px] text-emerald-700 truncate flex items-center gap-1 mt-0.5">
                                <Sparkles className="w-3 h-3 shrink-0" />
                                <span>{endOcrNote}</span>
                              </p>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => endCameraRef.current?.click()}
                            className="p-2 rounded-lg text-slate-500 hover:bg-slate-200 cursor-pointer"
                            title="ถ่ายใหม่"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEndPhoto('');
                              setEndOcrNote('');
                            }}
                            className="p-2 rounded-lg text-rose-500 hover:bg-rose-50 cursor-pointer"
                            title="ลบรูป"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Note */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  หมายเหตุ / พื้นที่วิ่งงาน (ไม่บังคับ)
                </label>
                <input
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="เช่น สายบางนา-ชลบุรี, เยี่ยมลูกค้าโซนรังสิต"
                  className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                />
              </div>
            </div>

            {/* Footer CTAs */}
            <div className="px-5 py-3.5 border-t border-slate-100 bg-white flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                disabled={isSubmitting}
                className="min-h-[48px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-sm font-bold cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={isSubmitting || (liveDistance !== null && liveDistance < 0)}
                className={`flex-1 min-h-[48px] px-5 rounded-xl text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-all active:scale-[0.99] disabled:opacity-50 cursor-pointer ${
                  modalMode === 'end'
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : 'bg-blue-600 hover:bg-blue-700'
                }`}
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>กำลังบันทึก...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    <span>
                      {modalMode === 'start'
                        ? 'ยืนยันเริ่มงาน (บันทึกไมล์ไป)'
                        : modalMode === 'end'
                        ? 'ยืนยันถึงบริษัท (ปิดรอบไมล์กลับ)'
                        : 'บันทึกข้อมูลเลขไมล์'}
                    </span>
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Photo Lightbox */}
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
