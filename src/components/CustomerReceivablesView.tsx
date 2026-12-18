import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertCircle,
  Banknote,
  Building2,
  Camera,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  History,
  Image as ImageIcon,
  Landmark,
  Loader2,
  Phone,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  User,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import type { RoleDefinition, SheetsConfig, StaffUser } from '../types';
import {
  computeEffectiveAccess,
  hasPermission,
  matchesStaffRecordIdentity,
  userHasSalesDivision,
} from '../services/permissions';
import {
  SALES_RECEIVABLES_SETUP_SQL,
  SalesOrderReceivable,
  SalesPaymentMethod,
  SalesPaymentTransaction,
  SalesReceivableChannel,
  fetchAllPaymentTransactions,
  fetchAllReceivables,
  fetchTransactionsForReceivable,
  recordReceivableSettlement,
  subscribeReceivablesRealtime,
  voidPaymentTransaction,
} from '../services/salesReceivablesService';
import {
  getDriveImageDisplayUrl,
  getDriveViewUrl,
  resolvePaymentProofPhotoUrl,
} from '../services/googleDrive';
import { compressImageFile } from '../utils/geoUtils';
import { getTodayBangkokIso } from '../utils/commonHelpers';
import { logAuditEvent } from '../services/auditLogger';

interface CustomerReceivablesViewProps {
  currentUser: StaffUser;
  roleList: RoleDefinition[];
  sheetsConfig: SheetsConfig;
  onShowToast?: (type: 'success' | 'error' | 'info', title: string, message?: string) => void;
}

type ViewMode = 'bills' | 'customers';
type ChannelFilter = 'all' | SalesReceivableChannel;
type StatusFilter = 'open' | 'all' | 'unpaid' | 'partial' | 'paid';

function formatBaht(val: number): string {
  return `฿${Number(val || 0).toLocaleString('th-TH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatThaiDate(iso?: string): string {
  if (!iso) return '-';
  const clean = iso.slice(0, 10);
  const parts = clean.split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}/${Number(parts[0]) + 543}`;
}

function formatThaiDateTime(iso?: string): string {
  if (!iso) return '-';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString('th-TH', {
      timeZone: 'Asia/Bangkok',
      day: '2-digit',
      month: '2-digit',
      year: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function calcDaysSince(dateIso?: string): number {
  if (!dateIso || !/^\d{4}-\d{2}-\d{2}/.test(dateIso)) return 0;
  const today = getTodayBangkokIso();
  const d1 = new Date(`${dateIso.slice(0, 10)}T00:00:00+07:00`).getTime();
  const d2 = new Date(`${today}T00:00:00+07:00`).getTime();
  if (Number.isNaN(d1) || Number.isNaN(d2)) return 0;
  return Math.max(0, Math.floor((d2 - d1) / 86400000));
}

function resolvePhotoThumb(url?: string): string {
  if (!url) return '';
  if (url.startsWith('data:')) return url;
  return getDriveImageDisplayUrl(url, 900) || url;
}

function getChannelLabel(channel: SalesReceivableChannel): string {
  return channel === 'motorcycle' ? 'เซลล์ Motocycle' : 'เซลล์ Pre-Order';
}

function getStatusMeta(status: SalesOrderReceivable['paymentStatus']) {
  switch (status) {
    case 'paid':
      return {
        label: 'ชำระครบแล้ว',
        dotClass: 'bg-emerald-500',
        textClass: 'text-emerald-700 dark:text-emerald-400',
      };
    case 'partial':
      return {
        label: 'จ่ายบางส่วน',
        dotClass: 'bg-amber-500',
        textClass: 'text-amber-700 dark:text-amber-400',
      };
    case 'voided':
      return {
        label: 'ยกเลิก',
        dotClass: 'bg-slate-400',
        textClass: 'text-slate-500 dark:text-slate-400',
      };
    default:
      return {
        label: 'ยังไม่เก็บเงิน',
        dotClass: 'bg-rose-500',
        textClass: 'text-rose-700 dark:text-rose-400',
      };
  }
}

export const CustomerReceivablesView: React.FC<CustomerReceivablesViewProps> = ({
  currentUser,
  roleList,
  sheetsConfig,
  onShowToast,
}) => {
  const effectiveAccess = useMemo(
    () => computeEffectiveAccess(currentUser, roleList),
    [currentUser, roleList]
  );
  const canCollect = useMemo(
    () => hasPermission(currentUser, 'customer_receivables:collect', roleList),
    [currentUser, roleList]
  );

  // Data state
  const [receivables, setReceivables] = useState<SalesOrderReceivable[]>([]);
  const [allTransactions, setAllTransactions] = useState<SalesPaymentTransaction[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [schemaMissing, setSchemaMissing] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string>('');
  const [copiedSql, setCopiedSql] = useState<boolean>(false);

  // Filters
  const [viewMode, setViewMode] = useState<ViewMode>('bills');
  const [channelFilter, setChannelFilter] = useState<ChannelFilter>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('open');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');

  // Settlement modal state
  const [settleTarget, setSettleTarget] = useState<SalesOrderReceivable | null>(null);
  const [settleAmountInput, setSettleAmountInput] = useState<string>('');
  const [settleMethod, setSettleMethod] = useState<SalesPaymentMethod>('transfer');
  const [settlePhotoDataUrl, setSettlePhotoDataUrl] = useState<string>('');
  const [settleNote, setSettleNote] = useState<string>('');
  const [isSubmittingSettle, setIsSubmittingSettle] = useState<boolean>(false);
  const settleCameraRef = useRef<HTMLInputElement | null>(null);
  const settleGalleryRef = useRef<HTMLInputElement | null>(null);

  // History modal state
  const [historyTarget, setHistoryTarget] = useState<SalesOrderReceivable | null>(null);
  const [historyTxs, setHistoryTxs] = useState<SalesPaymentTransaction[]>([]);
  const [isLoadingHistory, setIsLoadingHistory] = useState<boolean>(false);
  const [voidingTxId, setVoidingTxId] = useState<string | null>(null);
  const [voidReasonInput, setVoidReasonInput] = useState<string>('');
  const [isSubmittingVoid, setIsSubmittingVoid] = useState<boolean>(false);

  // Lightbox
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  const loadData = useCallback(async (silent = false) => {
    if (!silent) setIsLoading(true);
    setLoadError('');
    try {
      const [recRes, txRes] = await Promise.all([
        fetchAllReceivables(),
        fetchAllPaymentTransactions(3000),
      ]);
      if (recRes.schemaMissing || txRes.schemaMissing) {
        setSchemaMissing(true);
        setReceivables([]);
        setAllTransactions([]);
      } else {
        setSchemaMissing(false);
        setReceivables(recRes.items);
        setAllTransactions(txRes.items);
        if (recRes.error) setLoadError(recRes.error);
      }
    } catch (err: any) {
      setLoadError(err?.message || 'โหลดข้อมูลยอดค้างชำระไม่สำเร็จ');
    } finally {
      if (!silent) setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData(false);
    const unsub = subscribeReceivablesRealtime(() => {
      void loadData(true);
    });
    return unsub;
  }, [loadData]);

  // Apply RBAC scope:
  // - Non-sales roles granted access to this menu (e.g. store/warehouse, delivery, accounting, management) see all receivables
  // - Sales team supervisors (scope === 'team') remain strictly scoped to their division(s)
  // - Sales reps (own scope) remain strictly scoped to their own orders
  const scopedReceivables = useMemo(() => {
    const scope = effectiveAccess.scopes.sales;
    if (scope === 'all') return receivables;

    if (scope === 'team') {
      const hasPreorder = userHasSalesDivision(currentUser, 'preorder');
      const hasMotorcycle = userHasSalesDivision(currentUser, 'motorcycle');
      if (hasPreorder && !hasMotorcycle) {
        return receivables.filter((r) => r.salesChannel === 'preorder');
      }
      if (hasMotorcycle && !hasPreorder) {
        return receivables.filter((r) => r.salesChannel === 'motorcycle');
      }
      const roleId = String(currentUser.role || '').toLowerCase();
      if (roleId.includes('preorder')) {
        return receivables.filter((r) => r.salesChannel === 'preorder');
      }
      if (roleId.includes('motorcycle')) {
        return receivables.filter((r) => r.salesChannel === 'motorcycle');
      }
      return receivables;
    }

    const allRoleDefs = [effectiveAccess.roleDef, ...effectiveAccess.secondaryRoleDefs];
    const isSalesRep =
      effectiveAccess.teamGroup === 'sales' ||
      allRoleDefs.some((d) => {
        const id = String(d.id || '').toLowerCase();
        return (
          d.baseTeam === 'sales' ||
          id === 'sales' ||
          id === 'sales_preorder' ||
          id === 'sales_motorcycle'
        );
      });

    // All non-sales positions with access to Customer Receivables view all records
    if (!isSalesRep) {
      return receivables;
    }

    // Sales rep (own scope): strictly match salesperson identity
    return receivables.filter((r) =>
      matchesStaffRecordIdentity(currentUser, {
        id: r.salespersonId,
        name: r.salespersonName,
      })
    );
  }, [receivables, effectiveAccess, currentUser]);

  const scopedOrderKeySet = useMemo(
    () => new Set(scopedReceivables.map((r) => r.orderKey)),
    [scopedReceivables]
  );

  const txCountByOrderKey = useMemo(() => {
    const map = new Map<string, number>();
    for (const tx of allTransactions) {
      if (tx.isVoided) continue;
      map.set(tx.receivableOrderKey, (map.get(tx.receivableOrderKey) || 0) + 1);
    }
    return map;
  }, [allTransactions]);

  // Apply UI filters
  const filteredReceivables = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedReceivables.filter((r) => {
      if (channelFilter !== 'all' && r.salesChannel !== channelFilter) return false;
      if (statusFilter === 'open') {
        if (r.paymentStatus !== 'unpaid' && r.paymentStatus !== 'partial') return false;
      } else if (statusFilter !== 'all' && r.paymentStatus !== statusFilter) {
        return false;
      }
      if (fromDate && r.deliveryDate && r.deliveryDate < fromDate) return false;
      if (toDate && r.deliveryDate && r.deliveryDate > toDate) return false;
      if (q) {
        const hay = [
          r.orderKey,
          r.parentOrderNumber,
          r.customerName,
          r.customerPhone,
          r.salespersonName,
          r.driverName,
          r.vehiclePlate,
          r.unpaidReason,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [scopedReceivables, channelFilter, statusFilter, fromDate, toDate, searchQuery]);

  // Customer-grouped summary
  const customerSummaries = useMemo(() => {
    interface CustomerSummaryRow {
      customerKey: string;
      customerName: string;
      customerPhone: string;
      channels: Set<SalesReceivableChannel>;
      salespeople: Set<string>;
      billCount: number;
      openBillCount: number;
      expectedTotal: number;
      paidTotal: number;
      remainingTotal: number;
      oldestOpenDate: string;
    }

    const map = new Map<string, CustomerSummaryRow>();
    for (const r of filteredReceivables) {
      const key = (r.customerName || 'ไม่ระบุชื่อลูกค้า').trim().toLowerCase();
      let entry = map.get(key);
      if (!entry) {
        entry = {
          customerKey: key,
          customerName: r.customerName || 'ไม่ระบุชื่อลูกค้า',
          customerPhone: r.customerPhone || '',
          channels: new Set(),
          salespeople: new Set(),
          billCount: 0,
          openBillCount: 0,
          expectedTotal: 0,
          paidTotal: 0,
          remainingTotal: 0,
          oldestOpenDate: '',
        };
        map.set(key, entry);
      }
      entry.channels.add(r.salesChannel);
      if (r.salespersonName) entry.salespeople.add(r.salespersonName);
      if (!entry.customerPhone && r.customerPhone) entry.customerPhone = r.customerPhone;
      entry.billCount += 1;
      entry.expectedTotal += r.expectedAmount;
      entry.paidTotal += r.paidAmount;
      entry.remainingTotal += r.remainingAmount;
      if (r.remainingAmount > 0 && r.paymentStatus !== 'voided') {
        entry.openBillCount += 1;
        if (r.deliveryDate && (!entry.oldestOpenDate || r.deliveryDate < entry.oldestOpenDate)) {
          entry.oldestOpenDate = r.deliveryDate;
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => b.remainingTotal - a.remainingTotal);
  }, [filteredReceivables]);

  // KPI metrics (across channelFilter within user's RBAC scope)
  const kpiStats = useMemo(() => {
    const channelScoped =
      channelFilter === 'all'
        ? scopedReceivables
        : scopedReceivables.filter((r) => r.salesChannel === channelFilter);

    let remainingTotal = 0;
    let unpaidCount = 0;
    let partialCount = 0;
    let paidCount = 0;
    let totalCollectedAll = 0;
    let totalExpectedAll = 0;
    const openCustomers = new Set<string>();

    for (const r of channelScoped) {
      if (r.paymentStatus === 'voided') continue;
      totalExpectedAll += r.expectedAmount;
      totalCollectedAll += r.paidAmount;
      if (r.paymentStatus === 'unpaid') {
        unpaidCount += 1;
        remainingTotal += r.remainingAmount;
        openCustomers.add((r.customerName || '').trim().toLowerCase());
      } else if (r.paymentStatus === 'partial') {
        partialCount += 1;
        remainingTotal += r.remainingAmount;
        openCustomers.add((r.customerName || '').trim().toLowerCase());
      } else if (r.paymentStatus === 'paid') {
        paidCount += 1;
      }
    }

    const todayIso = getTodayBangkokIso();
    let todayCash = 0;
    let todayTransfer = 0;
    for (const tx of allTransactions) {
      if (tx.isVoided) continue;
      if (!scopedOrderKeySet.has(tx.receivableOrderKey)) continue;
      if (channelFilter !== 'all' && tx.salesChannel !== channelFilter) continue;
      // Convert collectedAt to Bangkok YYYY-MM-DD
      try {
        const d = new Date(tx.collectedAt);
        const bkkIso = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(d);
        if (bkkIso === todayIso) {
          if (tx.paymentMethod === 'transfer') todayTransfer += tx.amount;
          else todayCash += tx.amount;
        }
      } catch {
        // ignore invalid timestamp
      }
    }

    return {
      remainingTotal,
      unpaidCount,
      partialCount,
      openBillCount: unpaidCount + partialCount,
      openCustomerCount: openCustomers.size,
      paidCount,
      totalCollectedAll,
      totalExpectedAll,
      todayCash,
      todayTransfer,
      todayTotal: todayCash + todayTransfer,
    };
  }, [scopedReceivables, allTransactions, scopedOrderKeySet, channelFilter]);

  const handleCopySql = async () => {
    try {
      await navigator.clipboard.writeText(SALES_RECEIVABLES_SETUP_SQL);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = SALES_RECEIVABLES_SETUP_SQL;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopiedSql(true);
    setTimeout(() => setCopiedSql(false), 2500);
    onShowToast?.('success', 'คัดลอก SQL แล้ว', 'นำไปวางและกด Run ใน Supabase SQL Editor ได้เลย');
  };

  const openSettleModal = (rec: SalesOrderReceivable) => {
    setSettleTarget(rec);
    setSettleAmountInput(rec.remainingAmount > 0 ? String(rec.remainingAmount) : '');
    setSettleMethod(rec.lastPaymentMethod || 'transfer');
    setSettlePhotoDataUrl('');
    setSettleNote('');
  };

  const handleSelectSettlePhoto = async (file?: File | null) => {
    if (!file) return;
    try {
      const compressed = await compressImageFile(file, 1100, 1100, 0.8);
      setSettlePhotoDataUrl(compressed);
    } catch {
      onShowToast?.('error', 'อ่านไฟล์รูปไม่สำเร็จ', 'กรุณาลองเลือกรูปใหม่อีกครั้ง');
    }
  };

  const handleSubmitSettlement = async () => {
    if (!settleTarget || isSubmittingSettle) return;
    if (!canCollect) {
      onShowToast?.('error', 'ไม่มีสิทธิ์รับชำระเงิน', 'บัญชีนี้ได้รับสิทธิ์ดูข้อมูลอย่างเดียว');
      return;
    }

    const amount = Number(String(settleAmountInput || '').replace(/,/g, ''));
    if (!Number.isFinite(amount) || amount <= 0) {
      onShowToast?.('error', 'กรุณาระบุยอดเงินที่รับชำระ', 'จำนวนเงินต้องมากกว่า 0 บาท');
      return;
    }
    if (!settlePhotoDataUrl) {
      onShowToast?.(
        'error',
        'กรุณาแนบรูปหลักฐานการรับเงิน 1 รูป',
        'บังคับแนบรูปสลิปโอนหรือหลักฐานรับเงินสดทุกครั้งเพื่อการตรวจสอบบัญชี'
      );
      return;
    }

    setIsSubmittingSettle(true);
    try {
      const uploadedPhotoUrl = await resolvePaymentProofPhotoUrl(settlePhotoDataUrl, {
        orderNumber: settleTarget.orderKey,
        dateIso: getTodayBangkokIso(),
        paymentMethod: settleMethod,
        stage: 'settlement',
        collectorName: currentUser.name,
        customFolderId: sheetsConfig?.paymentProofPhotoFolderId || undefined,
      });

      const res = await recordReceivableSettlement({
        receivable: settleTarget,
        amount,
        paymentMethod: settleMethod,
        proofPhotoUrl: uploadedPhotoUrl,
        collectedById: currentUser.id,
        collectedByName: currentUser.name,
        collectedByRole: currentUser.role,
        note: settleNote.trim(),
      });

      if (!res.success) {
        onShowToast?.('error', 'บันทึกรับชำระไม่สำเร็จ', res.error || '');
        return;
      }

      logAuditEvent({
        module: 'sales',
        action: 'UPDATE',
        entityType: 'sales_receivable_settlement',
        entityId: settleTarget.orderKey,
        entityLabel: `#${settleTarget.orderKey} · ${settleTarget.customerName}`,
        summary: `รับชำระยอดค้าง #${settleTarget.orderKey} (${settleMethod === 'transfer' ? 'โอนเงิน' : 'เงินสด'}) ${formatBaht(amount)}`,
        source: 'CustomerReceivablesView',
      });

      onShowToast?.(
        'success',
        'บันทึกรับชำระเงินเรียบร้อย',
        `#${settleTarget.orderKey} · รับชำระ ${formatBaht(amount)} (${settleMethod === 'transfer' ? 'โอนเงิน' : 'เงินสด'})`
      );
      setSettleTarget(null);
      await loadData(true);
    } catch (err: any) {
      onShowToast?.('error', 'บันทึกรับชำระไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      setIsSubmittingSettle(false);
    }
  };

  const openHistoryModal = async (rec: SalesOrderReceivable) => {
    setHistoryTarget(rec);
    setVoidingTxId(null);
    setVoidReasonInput('');
    setIsLoadingHistory(true);
    try {
      const res = await fetchTransactionsForReceivable(rec.orderKey);
      setHistoryTxs(res.items);
    } finally {
      setIsLoadingHistory(false);
    }
  };

  const handleConfirmVoidTx = async (tx: SalesPaymentTransaction) => {
    if (!historyTarget || isSubmittingVoid) return;
    if (!voidReasonInput.trim()) {
      onShowToast?.('error', 'กรุณาระบุเหตุผลการยกเลิก', 'ต้องระบุเหตุผลก่อนยกเลิกรายการรับเงิน');
      return;
    }

    setIsSubmittingVoid(true);
    try {
      const res = await voidPaymentTransaction({
        transactionId: tx.id,
        receivableOrderKey: historyTarget.orderKey,
        voidReason: voidReasonInput.trim(),
        voidedBy: currentUser.name,
      });
      if (!res.success) {
        onShowToast?.('error', 'ยกเลิกรายการไม่สำเร็จ', res.error || '');
        return;
      }

      logAuditEvent({
        module: 'sales',
        action: 'DELETE',
        entityType: 'sales_payment_transaction',
        entityId: tx.id,
        entityLabel: `#${historyTarget.orderKey} · ${historyTarget.customerName}`,
        summary: `ยกเลิกรายการรับเงิน ${formatBaht(tx.amount)} · เหตุผล: ${voidReasonInput.trim()}`,
        source: 'CustomerReceivablesView',
      });

      onShowToast?.('success', 'ยกเลิกรายการรับเงินแล้ว', 'คำนวณยอดค้างชำระใหม่เรียบร้อย');
      setVoidingTxId(null);
      setVoidReasonInput('');
      if (res.receivable) setHistoryTarget(res.receivable);
      const updatedTxs = await fetchTransactionsForReceivable(historyTarget.orderKey);
      setHistoryTxs(updatedTxs.items);
      await loadData(true);
    } finally {
      setIsSubmittingVoid(false);
    }
  };

  const handleExportExcel = () => {
    if (filteredReceivables.length === 0) {
      onShowToast?.('info', 'ไม่มีข้อมูลสำหรับส่งออก', 'ลองปรับเงื่อนไขตัวกรองใหม่');
      return;
    }
    const rows = filteredReceivables.map((r) => ({
      เลขที่ออเดอร์: r.orderKey,
      วันที่จัดส่ง: formatThaiDate(r.deliveryDate),
      ช่องทางขาย: getChannelLabel(r.salesChannel),
      ชื่อลูกค้า: r.customerName,
      เบอร์โทร: r.customerPhone,
      พนักงานขาย: r.salespersonName || '-',
      พนักงานขับรถ: r.driverName || '-',
      ทะเบียนรถ: r.vehiclePlate || '-',
      ยอดตามบิล: r.expectedAmount,
      รับชำระแล้ว: r.paidAmount,
      ยอดคงเหลือค้างชำระ: r.remainingAmount,
      สถานะ: getStatusMeta(r.paymentStatus).label,
      วิธีชำระล่าสุด:
        r.lastPaymentMethod === 'transfer'
          ? 'โอนเงิน'
          : r.lastPaymentMethod === 'cash'
          ? 'เงินสด'
          : '-',
      เหตุผลยังไม่เก็บ: r.unpaidReason || '-',
      ลิงก์หลักฐานล่าสุด: r.lastProofPhotoUrl || '-',
    }));

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'ยอดค้างชำระลูกค้า');
    XLSX.writeFile(wb, `ยอดค้างชำระลูกค้า_${getTodayBangkokIso()}.xlsx`);
    onShowToast?.('success', 'ส่งออกไฟล์ Excel สำเร็จ', `${rows.length} รายการ`);
  };

  return (
    <div className="space-y-5 pb-10">
      {/* Page Header Card */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl page-header-icon flex items-center justify-center shrink-0">
            <Banknote className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white tracking-tight truncate">
              ยอดค้างชำระลูกค้า
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
              ติดตามการเก็บเงินและยอดค้างชำระจากออเดอร์เซลล์ Pre-Order และ Motocycle · รองรับรับชำระย้อนหลังทีละงวด
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleExportExcel}
            disabled={filteredReceivables.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Download className="w-4 h-4" />
            <span>ส่งออก Excel</span>
          </button>
          <button
            type="button"
            onClick={() => void loadData(false)}
            disabled={isLoading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 text-white text-xs font-bold transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
            <span>รีเฟรช</span>
          </button>
        </div>
      </div>

      {/* 1-Click Supabase SQL Setup Banner when tables do not exist yet */}
      {schemaMissing && (
        <div className="rounded-2xl border border-amber-300 dark:border-amber-700/70 bg-amber-50/90 dark:bg-amber-950/30 p-4 sm:p-5 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-extrabold text-amber-950 dark:text-amber-200">
                  ต้องสร้างตารางฐานข้อมูลยอดค้างชำระใน Supabase (ทำเพียงครั้งเดียว)
                </h3>
                <p className="text-xs text-amber-800 dark:text-amber-300/90 mt-0.5">
                  คัดลอกคำสั่ง SQL ด้านล่างไปวางใน <strong>Supabase → SQL Editor → Run</strong> เพื่อสร้างตาราง{' '}
                  <code className="font-mono">sales_order_receivables</code> และ{' '}
                  <code className="font-mono">sales_payment_transactions</code> แล้วกดปุ่มรีเฟรช
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleCopySql}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold shrink-0 cursor-pointer"
            >
              {copiedSql ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              <span>{copiedSql ? 'คัดลอก SQL แล้ว' : 'คัดลอก SQL'}</span>
            </button>
          </div>
          <pre className="text-[11px] font-mono bg-slate-900 text-slate-100 rounded-xl p-3 max-h-44 overflow-auto">
            {SALES_RECEIVABLES_SETUP_SQL}
          </pre>
        </div>
      )}

      {loadError && !schemaMissing && (
        <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/30 px-4 py-3 text-xs text-rose-800 dark:text-rose-300 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{loadError}</span>
        </div>
      )}

      {/* 4 KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-1.5">
          <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">ยอดค้างชำระรวม</p>
          <p className="text-2xl font-extrabold text-rose-600 dark:text-rose-400 tabular-nums">
            {formatBaht(kpiStats.remainingTotal)}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            ค้างทั้งหมด {kpiStats.openBillCount.toLocaleString('th-TH')} บิล · {kpiStats.openCustomerCount.toLocaleString('th-TH')} ร้านค้า
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-1.5">
          <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">สถานะบิลค้างชำระ</p>
          <p className="text-2xl font-extrabold text-slate-900 dark:text-white tabular-nums">
            {kpiStats.openBillCount.toLocaleString('th-TH')} <span className="text-sm font-semibold text-slate-400">บิล</span>
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            ยังไม่เก็บ {kpiStats.unpaidCount} บิล · จ่ายบางส่วน {kpiStats.partialCount} บิล
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-1.5">
          <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">ยอดรับชำระวันนี้</p>
          <p className="text-2xl font-extrabold text-emerald-600 dark:text-emerald-400 tabular-nums">
            {formatBaht(kpiStats.todayTotal)}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            เงินสด {formatBaht(kpiStats.todayCash)} · โอน {formatBaht(kpiStats.todayTransfer)}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-1.5">
          <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">ยอดรับชำระสะสมทั้งหมด</p>
          <p className="text-2xl font-extrabold text-blue-600 dark:text-blue-400 tabular-nums">
            {formatBaht(kpiStats.totalCollectedAll)}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            ชำระครบ {kpiStats.paidCount} บิล · ยอดบิลรวม {formatBaht(kpiStats.totalExpectedAll)}
          </p>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* View mode tabs */}
          <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-800 p-1">
            <button
              type="button"
              onClick={() => setViewMode('bills')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                viewMode === 'bills'
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-2xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              รายการรายบิล ({filteredReceivables.length})
            </button>
            <button
              type="button"
              onClick={() => setViewMode('customers')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                viewMode === 'customers'
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-2xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              สรุปรายลูกค้า ({customerSummaries.length})
            </button>
          </div>

          {/* Channel filter */}
          <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-800 p-1">
            {(
              [
                { value: 'all' as ChannelFilter, label: 'ทุกช่องทาง' },
                { value: 'preorder' as ChannelFilter, label: 'เซลล์ Pre-Order' },
                { value: 'motorcycle' as ChannelFilter, label: 'เซลล์ Motocycle' },
              ]
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setChannelFilter(opt.value)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  channelFilter === opt.value
                    ? 'bg-white dark:bg-slate-700 text-blue-700 dark:text-blue-300 shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
          {/* Search */}
          <div className="md:col-span-5 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="ค้นหาเลขที่บิล, ชื่อลูกค้า, เบอร์โทร, ชื่อเซลล์, คนขับ..."
              className="w-full pl-9 pr-8 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:bg-white dark:focus:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="ล้างคำค้นหา"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Status select */}
          <div className="md:col-span-3">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-xs font-semibold text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            >
              <option value="open">เฉพาะยอดค้างชำระ (ยังไม่เก็บ + บางส่วน)</option>
              <option value="unpaid">ยังไม่เก็บเงิน</option>
              <option value="partial">จ่ายบางส่วน</option>
              <option value="paid">ชำระครบแล้ว</option>
              <option value="all">ทุกสถานะ</option>
            </select>
          </div>

          {/* Date range */}
          <div className="md:col-span-4 grid grid-cols-2 gap-2">
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              title="ตั้งแต่วันที่จัดส่ง"
              className="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-xs text-slate-800 dark:text-slate-200"
            />
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              title="ถึงวันที่จัดส่ง"
              className="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-xs text-slate-800 dark:text-slate-200"
            />
          </div>
        </div>
      </div>

      {/* Main Content */}
      {isLoading ? (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 py-16 flex flex-col items-center justify-center gap-2 text-slate-500">
          <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
          <p className="text-xs font-medium">กำลังโหลดข้อมูลยอดค้างชำระลูกค้า...</p>
        </div>
      ) : viewMode === 'bills' ? (
        filteredReceivables.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 py-14 px-4 text-center space-y-1.5">
            <CheckCircle2 className="w-9 h-9 text-emerald-500 mx-auto" />
            <p className="text-sm font-bold text-slate-800 dark:text-slate-200">
              ไม่พบรายการตามตัวกรองที่เลือก
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              เมื่อพนักงานขับรถกดจัดส่งออเดอร์เซลล์ Pre-Order หรือ Motocycle ข้อมูลการเก็บเงินจะแสดงที่นี่ทันที
            </p>
          </div>
        ) : (
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[920px]">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/50 text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wide">
                    <th className="py-3 px-4">เลขที่ออเดอร์ · วันที่ส่ง</th>
                    <th className="py-3 px-4">ลูกค้า · ช่องทาง</th>
                    <th className="py-3 px-4">เซลล์ · คนขับ</th>
                    <th className="py-3 px-4 text-right">ยอดตามบิล</th>
                    <th className="py-3 px-4 text-right">รับแล้ว</th>
                    <th className="py-3 px-4 text-right">คงเหลือค้าง</th>
                    <th className="py-3 px-4">สถานะ</th>
                    <th className="py-3 px-4 text-right">การจัดการ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {filteredReceivables.map((rec) => {
                    const st = getStatusMeta(rec.paymentStatus);
                    const daysOld =
                      rec.remainingAmount > 0 ? calcDaysSince(rec.deliveryDate) : 0;
                    const txCount = txCountByOrderKey.get(rec.orderKey) || 0;
                    return (
                      <tr
                        key={rec.orderKey}
                        className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-3.5 px-4 align-top">
                          <p className="font-mono font-bold text-slate-900 dark:text-white">
                            {rec.orderKey}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                            {formatThaiDate(rec.deliveryDate)}
                            {daysOld > 0 ? ` · ค้าง ${daysOld} วัน` : ''}
                          </p>
                        </td>
                        <td className="py-3.5 px-4 align-top">
                          <p className="font-bold text-slate-900 dark:text-white">
                            {rec.customerName || '-'}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            {getChannelLabel(rec.salesChannel)}
                            {rec.customerPhone ? ` · ${rec.customerPhone}` : ''}
                          </p>
                        </td>
                        <td className="py-3.5 px-4 align-top text-slate-700 dark:text-slate-300">
                          <p className="font-medium">
                            เซลล์: {rec.salespersonName || '-'}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            ส่งโดย: {rec.driverName || '-'}
                            {rec.vehiclePlate ? ` · ${rec.vehiclePlate}` : ''}
                          </p>
                        </td>
                        <td className="py-3.5 px-4 align-top text-right font-semibold text-slate-700 dark:text-slate-300 tabular-nums">
                          {formatBaht(rec.expectedAmount)}
                        </td>
                        <td className="py-3.5 px-4 align-top text-right font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                          {formatBaht(rec.paidAmount)}
                          {rec.lastPaymentMethod && (
                            <p className="text-[10px] font-normal text-slate-400 mt-0.5">
                              {rec.lastPaymentMethod === 'transfer' ? 'โอนเงิน' : 'เงินสด'}
                            </p>
                          )}
                        </td>
                        <td className="py-3.5 px-4 align-top text-right tabular-nums">
                          <span
                            className={`font-extrabold ${
                              rec.remainingAmount > 0
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-slate-400 dark:text-slate-500'
                            }`}
                          >
                            {formatBaht(rec.remainingAmount)}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 align-top">
                          <div className={`inline-flex items-center gap-1.5 font-bold ${st.textClass}`}>
                            <span className={`w-2 h-2 rounded-full ${st.dotClass}`} />
                            <span>{st.label}</span>
                          </div>
                          {rec.unpaidReason && rec.remainingAmount > 0 && (
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 max-w-[180px] line-clamp-2">
                              {rec.unpaidReason}
                            </p>
                          )}
                        </td>
                        <td className="py-3.5 px-4 align-top text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {rec.remainingAmount > 0 && canCollect && (
                              <button
                                type="button"
                                onClick={() => openSettleModal(rec)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold transition-colors cursor-pointer"
                              >
                                <Plus className="w-3.5 h-3.5" />
                                <span>รับชำระ</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void openHistoryModal(rec)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-bold transition-colors cursor-pointer"
                            >
                              <History className="w-3.5 h-3.5" />
                              <span>ประวัติ{txCount > 0 ? ` (${txCount})` : ''}</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )
      ) : customerSummaries.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 py-14 px-4 text-center">
          <Users className="w-9 h-9 text-slate-300 mx-auto" />
          <p className="text-sm font-bold text-slate-700 dark:text-slate-300 mt-2">
            ไม่พบข้อมูลสรุปรายลูกค้าตามตัวกรอง
          </p>
        </div>
      ) : (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[820px]">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/50 text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wide">
                  <th className="py-3 px-4">ลูกค้า</th>
                  <th className="py-3 px-4">ช่องทาง · เซลล์</th>
                  <th className="py-3 px-4 text-right">บิลค้าง / ทั้งหมด</th>
                  <th className="py-3 px-4 text-right">ยอดบิลรวม</th>
                  <th className="py-3 px-4 text-right">ชำระแล้ว</th>
                  <th className="py-3 px-4 text-right">คงเหลือค้างชำระ</th>
                  <th className="py-3 px-4 text-right">ดูรายละเอียด</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {customerSummaries.map((c) => {
                  const oldestDays = c.oldestOpenDate ? calcDaysSince(c.oldestOpenDate) : 0;
                  return (
                    <tr
                      key={c.customerKey}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-3.5 px-4 align-top">
                        <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                          <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span>{c.customerName}</span>
                        </p>
                        {c.customerPhone && (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-1">
                            <Phone className="w-3 h-3" />
                            <span>{c.customerPhone}</span>
                          </p>
                        )}
                      </td>
                      <td className="py-3.5 px-4 align-top text-slate-600 dark:text-slate-300">
                        <p className="font-medium">
                          {Array.from(c.channels).map(getChannelLabel).join(' · ')}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {c.salespeople.size > 0
                            ? `เซลล์: ${Array.from(c.salespeople).join(', ')}`
                            : 'ไม่ระบุเซลล์'}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 align-top text-right tabular-nums">
                        <p className="font-bold text-slate-900 dark:text-white">
                          {c.openBillCount} / {c.billCount} บิล
                        </p>
                        {c.oldestOpenDate && (
                          <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-0.5">
                            ค้างนานสุด {oldestDays} วัน
                          </p>
                        )}
                      </td>
                      <td className="py-3.5 px-4 align-top text-right font-semibold text-slate-700 dark:text-slate-300 tabular-nums">
                        {formatBaht(c.expectedTotal)}
                      </td>
                      <td className="py-3.5 px-4 align-top text-right font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                        {formatBaht(c.paidTotal)}
                      </td>
                      <td className="py-3.5 px-4 align-top text-right font-extrabold text-rose-600 dark:text-rose-400 tabular-nums">
                        {formatBaht(c.remainingTotal)}
                      </td>
                      <td className="py-3.5 px-4 align-top text-right">
                        <button
                          type="button"
                          onClick={() => {
                            setSearchQuery(c.customerName);
                            setViewMode('bills');
                          }}
                          className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-[11px] font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
                        >
                          ดูรายการบิล
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Settlement Modal (Record Subsequent / Partial Payment) */}
      {settleTarget && (
        <div
          className="fixed inset-0 z-[1200] bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !isSubmittingSettle && setSettleTarget(null)}
        >
          <div
            className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
                  บันทึกรับชำระเงิน
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  #{settleTarget.orderKey} · {settleTarget.customerName}
                </p>
              </div>
              <button
                type="button"
                disabled={isSubmittingSettle}
                onClick={() => setSettleTarget(null)}
                className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              {/* Summary Strip */}
              <div className="grid grid-cols-3 gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-3 text-center">
                <div>
                  <p className="text-[10px] font-semibold text-slate-500">ยอดตามบิล</p>
                  <p className="text-xs font-bold text-slate-800 dark:text-slate-200 tabular-nums mt-0.5">
                    {formatBaht(settleTarget.expectedAmount)}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold text-slate-500">รับแล้ว</p>
                  <p className="text-xs font-bold text-emerald-700 dark:text-emerald-400 tabular-nums mt-0.5">
                    {formatBaht(settleTarget.paidAmount)}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold text-slate-500">คงเหลือค้าง</p>
                  <p className="text-xs font-extrabold text-rose-600 dark:text-rose-400 tabular-nums mt-0.5">
                    {formatBaht(settleTarget.remainingAmount)}
                  </p>
                </div>
              </div>

              {/* Amount Input */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-200">
                    จำนวนเงินที่รับชำระครั้งนี้ (บาท) <span className="text-rose-500">*</span>
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setSettleAmountInput(
                          String(Math.round((settleTarget.remainingAmount / 2) * 100) / 100)
                        )
                      }
                      className="text-[11px] font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-white underline cursor-pointer"
                    >
                      50%
                    </button>
                    <button
                      type="button"
                      onClick={() => setSettleAmountInput(String(settleTarget.remainingAmount))}
                      className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 underline cursor-pointer"
                    >
                      เต็มยอดคงเหลือ
                    </button>
                  </div>
                </div>
                <div className="relative">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-slate-400">
                    ฿
                  </span>
                  <input
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min="0"
                    value={settleAmountInput}
                    onChange={(e) => setSettleAmountInput(e.target.value)}
                    placeholder="0.00"
                    className="w-full pl-8 pr-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-bold text-slate-900 dark:text-white tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
              </div>

              {/* Payment Method */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700 dark:text-slate-200 block">
                  ช่องทางการรับเงิน <span className="text-rose-500">*</span>
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setSettleMethod('cash')}
                    className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer ${
                      settleMethod === 'cash'
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <Banknote className="w-4 h-4" />
                    <span>เงินสด</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSettleMethod('transfer')}
                    className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer ${
                      settleMethod === 'transfer'
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <Landmark className="w-4 h-4" />
                    <span>โอนเงิน</span>
                  </button>
                </div>
              </div>

              {/* Mandatory Proof Photo */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700 dark:text-slate-200 block">
                  รูปหลักฐานการรับเงิน (บังคับ 1 รูป) <span className="text-rose-500">*</span>
                </label>
                <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/40 p-2.5 space-y-2">
                  {settlePhotoDataUrl ? (
                    <div className="relative">
                      <img
                        src={settlePhotoDataUrl}
                        alt="หลักฐานรับชำระ"
                        onClick={() => setLightboxUrl(settlePhotoDataUrl)}
                        className="w-full max-h-48 object-contain rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 cursor-pointer"
                      />
                      <button
                        type="button"
                        onClick={() => setSettlePhotoDataUrl('')}
                        className="absolute top-1.5 right-1.5 w-8 h-8 rounded-lg bg-white/95 text-rose-600 border border-rose-200 flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <div className="py-5 text-center border border-dashed border-slate-300 dark:border-slate-600 rounded-lg">
                      <ImageIcon className="w-6 h-6 text-slate-400 mx-auto" />
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                        แนบสลิปโอนเงินหรือรูปหลักฐานรับเงินสด 1 รูป
                      </p>
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => settleCameraRef.current?.click()}
                      className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
                    >
                      <Camera className="w-4 h-4" />
                      <span>ถ่ายรูป</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => settleGalleryRef.current?.click()}
                      className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold cursor-pointer"
                    >
                      <Upload className="w-4 h-4" />
                      <span>เลือกไฟล์รูป</span>
                    </button>
                  </div>
                  <input
                    ref={settleCameraRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    onChange={(e) => {
                      void handleSelectSettlePhoto(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                  <input
                    ref={settleGalleryRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      void handleSelectSettlePhoto(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                </div>
              </div>

              {/* Note */}
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700 dark:text-slate-200">
                  หมายเหตุ (ไม่บังคับ)
                </label>
                <input
                  type="text"
                  value={settleNote}
                  onChange={(e) => setSettleNote(e.target.value)}
                  placeholder="เช่น ลูกค้าโอนเข้าบัญชีกสิกร รอบบ่าย / เซลล์รับเงินสดมาส่ง"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white"
                />
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-100 dark:border-slate-800 flex items-center gap-2.5">
              <button
                type="button"
                disabled={isSubmittingSettle}
                onClick={() => setSettleTarget(null)}
                className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={isSubmittingSettle}
                onClick={() => void handleSubmitSettlement()}
                className="flex-1 py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {isSubmittingSettle ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>กำลังอัปโหลดและบันทึก...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    <span>ยืนยันบันทึกรับชำระเงิน</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* History & Proof Timeline Modal */}
      {historyTarget && (
        <div
          className="fixed inset-0 z-[1200] bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setHistoryTarget(null)}
        >
          <div
            className="w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
                  ประวัติการรับชำระเงิน · #{historyTarget.orderKey}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {historyTarget.customerName} · {getChannelLabel(historyTarget.salesChannel)} · ส่งวันที่{' '}
                  {formatThaiDate(historyTarget.deliveryDate)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryTarget(null)}
                className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              {/* Summary Strip */}
              <div className="grid grid-cols-3 gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-3 text-center">
                <div>
                  <p className="text-[10px] font-semibold text-slate-500">ยอดตามบิล</p>
                  <p className="text-sm font-bold text-slate-900 dark:text-white tabular-nums">
                    {formatBaht(historyTarget.expectedAmount)}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold text-slate-500">รับชำระรวม</p>
                  <p className="text-sm font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                    {formatBaht(historyTarget.paidAmount)}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold text-slate-500">คงเหลือค้าง</p>
                  <p className="text-sm font-extrabold text-rose-600 dark:text-rose-400 tabular-nums">
                    {formatBaht(historyTarget.remainingAmount)}
                  </p>
                </div>
              </div>

              {isLoadingHistory ? (
                <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>กำลังโหลดประวัติงวดการชำระ...</span>
                </div>
              ) : historyTxs.length === 0 ? (
                <div className="py-10 text-center space-y-1.5">
                  <Clock className="w-8 h-8 text-amber-400 mx-auto" />
                  <p className="text-sm font-bold text-slate-700 dark:text-slate-300">
                    ยังไม่มีประวัติการรับชำระเงินสำหรับบิลนี้
                  </p>
                  {historyTarget.unpaidReason && (
                    <p className="text-xs text-slate-500">
                      เหตุผลจากคนขับ: {historyTarget.unpaidReason}
                    </p>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  {historyTxs.map((tx, idx) => {
                    const thumb = resolvePhotoThumb(tx.proofPhotoUrl);
                    const viewUrl = getDriveViewUrl(tx.proofPhotoUrl);
                    return (
                      <div
                        key={tx.id}
                        className={`rounded-xl border p-3.5 space-y-2.5 ${
                          tx.isVoided
                            ? 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30 opacity-75'
                            : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/70'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3 flex-wrap">
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
                              <span>
                                {tx.collectionStage === 'driver_pod'
                                  ? 'คนขับเก็บหน้างาน (POD)'
                                  : `รับชำระย้อนหลัง #${historyTxs.length - idx}`}
                              </span>
                              <span className="text-slate-400 font-normal">·</span>
                              <span
                                className={
                                  tx.paymentMethod === 'transfer'
                                    ? 'text-blue-600 dark:text-blue-400'
                                    : 'text-emerald-700 dark:text-emerald-400'
                                }
                              >
                                {tx.paymentMethod === 'transfer' ? 'โอนเงิน' : 'เงินสด'}
                              </span>
                              {tx.isVoided && (
                                <>
                                  <span className="text-slate-400 font-normal">·</span>
                                  <span className="text-rose-600">ยกเลิกแล้ว</span>
                                </>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                              <User className="w-3 h-3" />
                              <span>
                                บันทึกโดย {tx.collectedByName || '-'} · {formatThaiDateTime(tx.collectedAt)}
                              </span>
                            </p>
                            {tx.note && (
                              <p className="text-xs text-slate-600 dark:text-slate-300 pt-0.5">
                                หมายเหตุ: {tx.note}
                              </p>
                            )}
                            {tx.isVoided && (
                              <p className="text-[11px] text-rose-600 dark:text-rose-400 pt-0.5">
                                ยกเลิกโดย {tx.voidedBy || '-'} · เหตุผล: {tx.voidReason || '-'}
                              </p>
                            )}
                          </div>

                          <div className="text-right shrink-0">
                            <p
                              className={`text-base font-extrabold tabular-nums ${
                                tx.isVoided
                                  ? 'line-through text-slate-400'
                                  : 'text-emerald-700 dark:text-emerald-400'
                              }`}
                            >
                              {formatBaht(tx.amount)}
                            </p>
                            {!tx.isVoided && canCollect && voidingTxId !== tx.id && (
                              <button
                                type="button"
                                onClick={() => {
                                  setVoidingTxId(tx.id);
                                  setVoidReasonInput('');
                                }}
                                className="mt-1 text-[11px] font-semibold text-rose-600 hover:underline cursor-pointer"
                              >
                                ยกเลิกรายการ
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Proof Photo Preview */}
                        {thumb && (
                          <div className="flex items-center gap-3 pt-1">
                            <button
                              type="button"
                              onClick={() => setLightboxUrl(thumb)}
                              className="w-24 h-16 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 shrink-0 cursor-pointer"
                            >
                              <img
                                src={thumb}
                                alt="หลักฐานการรับเงิน"
                                className="w-full h-full object-cover"
                              />
                            </button>
                            <div className="flex flex-col gap-1">
                              <button
                                type="button"
                                onClick={() => setLightboxUrl(thumb)}
                                className="text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline text-left cursor-pointer"
                              >
                                ดูรูปหลักฐานขนาดใหญ่
                              </button>
                              {viewUrl && (
                                <a
                                  href={viewUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                  <span>เปิดใน Google Drive</span>
                                </a>
                              )}
                            </div>
                          </div>
                        )}

                        {/* Inline Void Confirmation */}
                        {voidingTxId === tx.id && (
                          <div className="pt-2 border-t border-rose-200 dark:border-rose-900/60 space-y-2">
                            <input
                              type="text"
                              value={voidReasonInput}
                              onChange={(e) => setVoidReasonInput(e.target.value)}
                              placeholder="ระบุเหตุผลการยกเลิกรายการรับเงินนี้ (จำเป็น)"
                              className="w-full px-3 py-1.5 rounded-lg border border-rose-300 dark:border-rose-800 bg-white dark:bg-slate-900 text-xs"
                            />
                            <div className="flex items-center justify-end gap-2">
                              <button
                                type="button"
                                disabled={isSubmittingVoid}
                                onClick={() => setVoidingTxId(null)}
                                className="px-3 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold cursor-pointer"
                              >
                                ยกเลิก
                              </button>
                              <button
                                type="button"
                                disabled={isSubmittingVoid}
                                onClick={() => void handleConfirmVoidTx(tx)}
                                className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                              >
                                {isSubmittingVoid ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <XCircle className="w-3.5 h-3.5" />
                                )}
                                <span>ยืนยันยกเลิกรายการ</span>
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="px-5 py-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
              {historyTarget.remainingAmount > 0 && canCollect ? (
                <button
                  type="button"
                  onClick={() => {
                    const target = historyTarget;
                    setHistoryTarget(null);
                    openSettleModal(target);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>บันทึกรับชำระเพิ่มเติม</span>
                </button>
              ) : (
                <div />
              )}
              <button
                type="button"
                onClick={() => setHistoryTarget(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                ปิดหน้าต่าง
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Fullscreen Photo Lightbox */}
      {lightboxUrl && (
        <div
          className="fixed inset-0 z-[1300] bg-slate-950/90 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setLightboxUrl(null)}
        >
          <button
            type="button"
            onClick={() => setLightboxUrl(null)}
            aria-label="ปิดภาพขยาย"
            className="fixed top-4 right-4 w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-6 h-6" />
          </button>
          <img
            src={lightboxUrl}
            alt="หลักฐานการรับเงิน"
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-[88vh] rounded-xl object-contain shadow-2xl"
          />
        </div>
      )}
    </div>
  );
};
