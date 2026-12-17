import React, { useState, useMemo, useRef } from 'react';
import { hasPermission } from '../services/permissions';
import { PARTNER_LOANS_SQL_MIGRATION } from '../services/supabaseClient';
import {
  FleetVehicle,
  PartnerCompanyLoan,
  PartnerCompanyLoanStatus,
  PartnerCompanyLoanSummary,
  PartnerDepositDeduction,
  PartnerDepositStatus,
  PartnerDepositVehicle,
  PartnerDepositVehicleSummary,
  PartnerDepositWithdrawal,
  PartnerLoanOverflowMode,
  PartnerLoanRepayment,
  StaffUser,
} from '../types';
import {
  ShieldCheck,
  Plus,
  Search,
  Truck,
  TrendingUp,
  ArrowDownLeft,
  ArrowUpRight,
  Wallet,
  CheckCircle2,
  Clock,
  Ban,
  Phone,
  Calendar,
  FileText,
  FileSpreadsheet,
  SlidersHorizontal,
  Trash2,
  History,
  X,
  AlertTriangle,
  Link2,
  Info,
  ExternalLink,
  Banknote,
  Pencil,
  Copy,
  RefreshCw,
  ArrowRight,
  GitBranch,
} from 'lucide-react';
import {
  calculatePeriodicDeductionAllocation,
  computePartnerDepositSummaries,
  computePartnerLoanSummaries,
  exportPartnerDepositExcel,
  exportPartnerDepositPdf,
  formatCurrencyTHB,
  formatThaiDateBE,
  getCurrentMonthYear,
  getNextSequentialId,
  getTodayISODate,
} from '../utils/partnerDepositExport';

export interface DepositConfigPayload {
  depositEnabled: boolean;
  depositCode: string;
  depositStartDate: string;
  depositMonthlyDeduction: number;
  depositTargetAmount: number;
  depositStatus: PartnerDepositStatus;
  depositNotes?: string;
}

export interface UnifiedPeriodicDeductionPayload {
  repayments: PartnerLoanRepayment[];
  closedLoanIds: string[];
  deduction?: PartnerDepositDeduction;
  autoDepositStatusUpdate?: { fleetVehicleId: string; status: PartnerDepositStatus };
}

interface DepositManagementViewProps {
  vehicles: PartnerDepositVehicle[];
  deductions: PartnerDepositDeduction[];
  withdrawals: PartnerDepositWithdrawal[];
  loans: PartnerCompanyLoan[];
  loanRepayments: PartnerLoanRepayment[];
  loanTablesMissing?: boolean;
  fleetVehicles: FleetVehicle[];
  currentUser: StaffUser;
  sheetsConnected?: boolean;
  isSyncing?: boolean;
  onRefresh?: () => Promise<void> | void;
  onNavigateToFleet?: () => void;
  onSaveDepositConfig: (
    fleetVehicleId: string,
    config: DepositConfigPayload,
    isNewEnrollment: boolean
  ) => Promise<void> | void;
  onUnenrollVehicleDeposit: (
    fleetVehicleId: string,
    depositCode: string
  ) => Promise<void> | void;
  onAddDeduction: (
    deduction: PartnerDepositDeduction,
    autoStatusUpdate?: { fleetVehicleId: string; status: PartnerDepositStatus }
  ) => Promise<void> | void;
  onDeleteDeduction: (deductionId: string) => Promise<void> | void;
  onAddWithdrawal: (
    withdrawal: PartnerDepositWithdrawal,
    autoStatusUpdate?: { fleetVehicleId: string; status: PartnerDepositStatus }
  ) => Promise<void> | void;
  onDeleteWithdrawal: (withdrawalId: string) => Promise<void> | void;
  onSaveLoan: (loan: PartnerCompanyLoan, isEdit: boolean) => Promise<void> | void;
  onDeleteLoan: (loanId: string) => Promise<void> | void;
  onDeleteLoanRepayment: (repaymentId: string) => Promise<void> | void;
  onRecordPeriodicDeduction: (payload: UnifiedPeriodicDeductionPayload) => Promise<void> | void;
  onShowToast?: (type: 'success' | 'error' | 'info', title: string, message: string) => void;
}

type InterestInputMode = 'none' | 'amount' | 'percent' | 'total';
type StatusFilterValue = 'ALL' | 'HAS_LOAN' | PartnerDepositStatus;
type HistoryTabKey = 'deductions' | 'withdrawals' | 'loans' | 'loan_repayments';

const WITHDRAWAL_REASON_PRESETS = [
  'ค่าซ่อมบำรุงรถ',
  'เปลี่ยนยาง / ยางแตก',
  'สมทบเบี้ยประกัน / พ.ร.บ.',
  'เบิกฉุกเฉินระหว่างวิ่งงาน',
  'เบิกคืนเงินประกัน (หยุดวิ่งงาน)',
];

const LOAN_REASON_PRESETS = [
  'ซ่อมบำรุงรถใหญ่',
  'ต่อประกันภัย / พ.ร.บ.',
  'หมุนเวียนค่าน้ำมัน / ค่าเที่ยว',
  'เปลี่ยนยาง / อะไหล่ด่วน',
  'เบิกกู้ฉุกเฉินส่วนตัว',
];

const round2 = (val: number): number => Math.round((Number(val) || 0) * 100) / 100;

export const DepositManagementView: React.FC<DepositManagementViewProps> = ({
  vehicles,
  deductions,
  withdrawals,
  loans,
  loanRepayments,
  loanTablesMissing = false,
  fleetVehicles,
  currentUser,
  isSyncing = false,
  onRefresh,
  onNavigateToFleet,
  onSaveDepositConfig,
  onUnenrollVehicleDeposit,
  onDeleteDeduction,
  onAddWithdrawal,
  onDeleteWithdrawal,
  onSaveLoan,
  onDeleteLoan,
  onDeleteLoanRepayment,
  onRecordPeriodicDeduction,
  onShowToast,
}) => {
  const isReadOnly = !hasPermission(currentUser, 'deposits:edit');
  const historySectionRef = useRef<HTMLDivElement | null>(null);

  // Filters & view state
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilterValue>('ALL');
  const [historyVehicleId, setHistoryVehicleId] = useState<string>('ALL');
  const [historyTab, setHistoryTab] = useState<HistoryTabKey>('deductions');
  const [isExportingPdf, setIsExportingPdf] = useState(false);

  // Enroll / Configure Deposit Modal state (strictly binds to FleetVehicles)
  const [showConfigModal, setShowConfigModal] = useState(false);
  const [editingVehicle, setEditingVehicle] = useState<PartnerDepositVehicleSummary | null>(null);
  const [includeCompanyFleet, setIncludeCompanyFleet] = useState(false);
  const [selectedFleetId, setSelectedFleetId] = useState<string>('');
  const [vCode, setVCode] = useState('');
  const [vStartDate, setVStartDate] = useState(getTodayISODate());
  const [vMonthly, setVMonthly] = useState('2500');
  const [vTarget, setVTarget] = useState('30000');
  const [vStatus, setVStatus] = useState<PartnerDepositStatus>('กำลังหักเงิน');
  const [vNotes, setVNotes] = useState('');
  const [vFormError, setVFormError] = useState('');

  // Unified Deduction Modal state (Loan first -> Deposit overflow choice)
  const [deductionTarget, setDeductionTarget] = useState<PartnerDepositVehicleSummary | null>(null);
  const [dMonthYear, setDMonthYear] = useState(getCurrentMonthYear());
  const [dDate, setDDate] = useState(getTodayISODate());
  const [dAmount, setDAmount] = useState('');
  const [dOverflowMode, setDOverflowMode] = useState<PartnerLoanOverflowMode>('split_to_deposit');
  const [dNotes, setDNotes] = useState('');
  const [dFormError, setDFormError] = useState('');

  // Withdrawal Modal state
  const [withdrawalTarget, setWithdrawalTarget] = useState<PartnerDepositVehicleSummary | null>(null);
  const [wId, setWId] = useState('');
  const [wDate, setWDate] = useState(getTodayISODate());
  const [wAmount, setWAmount] = useState('');
  const [wReason, setWReason] = useState('');
  const [wNotes, setWNotes] = useState('');
  const [wFormError, setWFormError] = useState('');

  // Company Loan Modal state (Add / Edit)
  const [showLoanModal, setShowLoanModal] = useState(false);
  const [editingLoan, setEditingLoan] = useState<PartnerCompanyLoanSummary | null>(null);
  const [lId, setLId] = useState('');
  const [lVehicleId, setLVehicleId] = useState('');
  const [lDate, setLDate] = useState(getTodayISODate());
  const [lPrincipal, setLPrincipal] = useState('');
  const [lInterestMode, setLInterestMode] = useState<InterestInputMode>('none');
  const [lInterestValue, setLInterestValue] = useState('');
  const [lMonthlyInstallment, setLMonthlyInstallment] = useState('');
  const [lReason, setLReason] = useState('');
  const [lStatus, setLStatus] = useState<PartnerCompanyLoanStatus>('กำลังผ่อนชำระ');
  const [lNotes, setLNotes] = useState('');
  const [lFormError, setLFormError] = useState('');

  // Confirm Delete Modal state
  const [confirmDelete, setConfirmDelete] = useState<{
    type: 'vehicle' | 'deduction' | 'withdrawal' | 'loan' | 'loan_repayment';
    id: string;
    fleetVehicleId?: string;
    title: string;
    description: string;
  } | null>(null);

  // Derived vehicle summaries (Deposits + FIFO Company Loans)
  const summaries = useMemo(
    () => computePartnerDepositSummaries(vehicles, deductions, withdrawals, loans, loanRepayments),
    [vehicles, deductions, withdrawals, loans, loanRepayments]
  );

  const allLoanSummaries = useMemo(
    () => computePartnerLoanSummaries(loans, loanRepayments),
    [loans, loanRepayments]
  );

  const summaryMap = useMemo(() => {
    const map = new Map<string, PartnerDepositVehicleSummary>();
    summaries.forEach((s) => map.set(s.vehicleId, s));
    return map;
  }, [summaries]);

  // Overall KPI metrics
  const kpis = useMemo(() => {
    const totalVehicles = summaries.length;
    const totalDeductions = summaries.reduce((s, v) => s + v.totalDeductions, 0);
    const totalWithdrawals = summaries.reduce((s, v) => s + v.totalWithdrawals, 0);
    const netBalance = totalDeductions - totalWithdrawals;
    const activeCount = summaries.filter((v) => v.status === 'กำลังหักเงิน').length;
    const completedCount = summaries.filter((v) => v.status === 'ครบกำหนดหักแล้ว').length;
    const stoppedCount = summaries.filter((v) => v.status === 'หยุดวิ่งงาน').length;
    const hasLoanCount = summaries.filter((v) => v.remainingLoanBalance > 0.005).length;
    const totalActiveLoanContracts = summaries.reduce((s, v) => s + v.activeLoansCount, 0);
    const totalLoanRepayable = summaries.reduce((s, v) => s + v.totalLoanRepayable, 0);
    const totalLoanRepaid = summaries.reduce((s, v) => s + v.totalLoanRepaid, 0);
    const totalRemainingLoan = summaries.reduce((s, v) => s + v.remainingLoanBalance, 0);
    return {
      totalVehicles,
      totalDeductions,
      totalWithdrawals,
      netBalance,
      activeCount,
      completedCount,
      stoppedCount,
      hasLoanCount,
      totalActiveLoanContracts,
      totalLoanRepayable,
      totalLoanRepaid,
      totalRemainingLoan,
    };
  }, [summaries]);

  // Filtered vehicles list
  const filteredVehicles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return summaries.filter((v) => {
      if (statusFilter === 'HAS_LOAN') {
        if (v.remainingLoanBalance <= 0.005) return false;
      } else if (statusFilter !== 'ALL' && v.status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        v.vehicleId.toLowerCase().includes(q) ||
        v.licensePlate.toLowerCase().includes(q) ||
        v.driverName.toLowerCase().includes(q) ||
        (v.phone || '').toLowerCase().includes(q)
      );
    });
  }, [summaries, searchQuery, statusFilter]);

  // Filtered transaction history (newest first)
  const filteredDeductions = useMemo(() => {
    const list =
      historyVehicleId === 'ALL'
        ? deductions
        : deductions.filter((d) => d.vehicleId === historyVehicleId);
    return list
      .slice()
      .sort(
        (a, b) =>
          (b.date || '').localeCompare(a.date || '') ||
          (b.sheetsRowIndex || 0) - (a.sheetsRowIndex || 0) ||
          b.deductionId.localeCompare(a.deductionId)
      );
  }, [deductions, historyVehicleId]);

  const filteredWithdrawals = useMemo(() => {
    const list =
      historyVehicleId === 'ALL'
        ? withdrawals
        : withdrawals.filter((w) => w.vehicleId === historyVehicleId);
    return list
      .slice()
      .sort(
        (a, b) =>
          (b.date || '').localeCompare(a.date || '') ||
          (b.sheetsRowIndex || 0) - (a.sheetsRowIndex || 0) ||
          b.withdrawalId.localeCompare(a.withdrawalId)
      );
  }, [withdrawals, historyVehicleId]);

  const filteredLoans = useMemo(() => {
    const list =
      historyVehicleId === 'ALL'
        ? allLoanSummaries
        : allLoanSummaries.filter((l) => l.vehicleId === historyVehicleId);
    return list
      .slice()
      .sort(
        (a, b) =>
          (b.loanDate || '').localeCompare(a.loanDate || '') || b.loanId.localeCompare(a.loanId)
      );
  }, [allLoanSummaries, historyVehicleId]);

  const filteredLoanRepayments = useMemo(() => {
    const list =
      historyVehicleId === 'ALL'
        ? loanRepayments
        : loanRepayments.filter((r) => r.vehicleId === historyVehicleId);
    return list
      .slice()
      .sort(
        (a, b) =>
          (b.date || '').localeCompare(a.date || '') ||
          (b.sheetsRowIndex || 0) - (a.sheetsRowIndex || 0) ||
          b.repaymentId.localeCompare(a.repaymentId)
      );
  }, [loanRepayments, historyVehicleId]);

  // Fleet vehicles not yet enrolled in the deposit fund
  const unenrolledFleetVehicles = useMemo(() => {
    return fleetVehicles
      .filter((fv) => !fv.depositEnabled && !fv.depositCode)
      .filter((fv) => includeCompanyFleet || fv.ownershipType === 'hired')
      .slice()
      .sort((a, b) => {
        if (a.ownershipType !== b.ownershipType) {
          return a.ownershipType === 'hired' ? -1 : 1;
        }
        return (a.plateNumber || '').localeCompare(b.plateNumber || '', 'th');
      });
  }, [fleetVehicles, includeCompanyFleet]);

  const selectedFleetVehicle = useMemo(() => {
    const idToFind = editingVehicle?.fleetVehicleId || selectedFleetId;
    if (!idToFind) return null;
    return fleetVehicles.find((fv) => fv.id === idToFind) || null;
  }, [fleetVehicles, editingVehicle, selectedFleetId]);

  // Copy SQL helper
  const handleCopyLoanMigrationSql = async () => {
    try {
      await navigator.clipboard.writeText(PARTNER_LOANS_SQL_MIGRATION);
      onShowToast?.(
        'success',
        'คัดลอกคำสั่ง SQL แล้ว',
        'นำไปวางและกด Run ใน Supabase SQL Editor จากนั้นกดรีเฟรชข้อมูลได้เลยครับ'
      );
    } catch {
      onShowToast?.('error', 'คัดลอกไม่สำเร็จ', 'กรุณาอนุญาตการเข้าถึงคลิปบอร์ดแล้วลองใหม่');
    }
  };

  // Open Modal: Enroll a FleetVehicle into Deposit Fund
  const openEnrollModal = () => {
    setEditingVehicle(null);
    setIncludeCompanyFleet(false);
    const firstAvailable = fleetVehicles.find(
      (fv) => !fv.depositEnabled && !fv.depositCode && fv.ownershipType === 'hired'
    );
    setSelectedFleetId(firstAvailable?.id || '');
    setVCode(getNextSequentialId('V', vehicles.map((v) => v.vehicleId), 3));
    setVStartDate(getTodayISODate());
    setVMonthly('2500');
    setVTarget('30000');
    setVStatus('กำลังหักเงิน');
    setVNotes('');
    setVFormError('');
    setShowConfigModal(true);
  };

  // Open Modal: Edit Deposit Settings Only
  const openEditConfigModal = (v: PartnerDepositVehicleSummary) => {
    setEditingVehicle(v);
    setSelectedFleetId(v.fleetVehicleId || '');
    setVCode(v.vehicleId);
    setVStartDate(v.startDate || getTodayISODate());
    setVMonthly(String(v.monthlyDeduction ?? 2500));
    setVTarget(String(v.targetAmount ?? 30000));
    setVStatus(v.status);
    setVNotes(v.notes || '');
    setVFormError('');
    setShowConfigModal(true);
  };

  // Save Deposit Config onto FleetVehicles
  const handleSubmitConfig = (e: React.FormEvent) => {
    e.preventDefault();
    const targetFleetId = editingVehicle?.fleetVehicleId || selectedFleetId;
    const cleanCode = vCode.trim();
    const monthlyNum = Number(vMonthly);
    const targetNum = Number(vTarget);

    if (!targetFleetId) {
      setVFormError('กรุณาเลือกรถจากทะเบียนกองรถ (หากยังไม่มีรถให้เพิ่มที่เมนูจัดการรถก่อน)');
      return;
    }
    if (!cleanCode) {
      setVFormError('กรุณาระบุรหัสกองทุน (เช่น V018)');
      return;
    }
    if (
      !editingVehicle &&
      vehicles.some((v) => v.vehicleId.toLowerCase() === cleanCode.toLowerCase())
    ) {
      setVFormError(`รหัสกองทุน "${cleanCode}" ถูกใช้งานแล้ว กรุณาใช้รหัสอื่น`);
      return;
    }
    if (isNaN(monthlyNum) || monthlyNum < 0) {
      setVFormError('อัตราหักสะสมต่อเดือนต้องเป็นตัวเลขที่มากกว่าหรือเท่ากับ 0');
      return;
    }
    if (isNaN(targetNum) || targetNum <= 0) {
      setVFormError('วงเงินสะสมเป้าหมายต้องมากกว่า 0 บาท');
      return;
    }

    onSaveDepositConfig(
      targetFleetId,
      {
        depositEnabled: true,
        depositCode: cleanCode,
        depositStartDate: vStartDate || getTodayISODate(),
        depositMonthlyDeduction: monthlyNum,
        depositTargetAmount: targetNum,
        depositStatus: vStatus,
        depositNotes: vNotes.trim() || undefined,
      },
      !editingVehicle
    );
    setShowConfigModal(false);
  };

  // Open Unified Periodic Deduction Modal
  const openDeductionModal = (v: PartnerDepositVehicleSummary) => {
    setDeductionTarget(v);
    setDMonthYear(getCurrentMonthYear());
    setDDate(getTodayISODate());
    const oldestActiveLoan = v.loans.find(
      (l) => l.effectiveStatus === 'กำลังผ่อนชำระ' && l.remainingBalance > 0.005
    );
    const defaultAmt =
      oldestActiveLoan?.monthlyInstallment && oldestActiveLoan.monthlyInstallment > 0
        ? oldestActiveLoan.monthlyInstallment
        : v.monthlyDeduction || 2500;
    setDAmount(String(defaultAmt));
    setDOverflowMode('split_to_deposit');
    setDNotes('');
    setDFormError('');
  };

  // Live Waterfall Allocation preview for Unified Deduction Modal
  const liveAllocation = useMemo(() => {
    if (!deductionTarget) return null;
    return calculatePeriodicDeductionAllocation(
      deductionTarget,
      Number(dAmount) || 0,
      dOverflowMode
    );
  }, [deductionTarget, dAmount, dOverflowMode]);

  // Submit Unified Periodic Deduction (Loan First -> Deposit Overflow Choice)
  const handleSubmitDeduction = (e: React.FormEvent) => {
    e.preventDefault();
    if (!deductionTarget || !liveAllocation) return;

    const amountNum = Number(dAmount);
    if (isNaN(amountNum) || amountNum <= 0) {
      setDFormError('จำนวนเงินที่หักต้องมากกว่า 0 บาท');
      return;
    }
    if (liveAllocation.effectiveTotalDeducted <= 0) {
      setDFormError('ไม่มียอดที่สามารถจัดสรรได้ กรุณาตรวจสอบจำนวนเงิน');
      return;
    }

    const cleanMonthYear = dMonthYear.trim() || getCurrentMonthYear();
    const cleanDate = dDate || getTodayISODate();
    const cleanNotes = dNotes.trim();

    let newDeduction: PartnerDepositDeduction | undefined;
    if (liveAllocation.depositAmount > 0.005) {
      const nextDedId = getNextSequentialId('D', deductions.map((d) => d.deductionId), 4);
      const splitNotePrefix =
        liveAllocation.totalLoanPaid > 0
          ? `[ส่วนต่างหลังปิดเงินกู้ ${liveAllocation.loanAllocations.map((a) => a.loanId).join(', ')}]`
          : '';
      const combinedNote = [splitNotePrefix, cleanNotes].filter(Boolean).join(' ').trim();
      newDeduction = {
        deductionId: nextDedId,
        vehicleId: deductionTarget.vehicleId,
        monthYear: cleanMonthYear,
        date: cleanDate,
        amount: liveAllocation.depositAmount,
        notes: combinedNote || undefined,
      };
    }

    const existingRepIds = loanRepayments.map((r) => r.repaymentId);
    const createdRepayments: PartnerLoanRepayment[] = [];
    const closedLoanIds: string[] = [];

    for (const alloc of liveAllocation.loanAllocations) {
      const nextRepId = getNextSequentialId(
        'LR',
        [...existingRepIds, ...createdRepayments.map((r) => r.repaymentId)],
        4
      );
      createdRepayments.push({
        repaymentId: nextRepId,
        loanId: alloc.loanId,
        vehicleId: deductionTarget.vehicleId,
        monthYear: cleanMonthYear,
        date: cleanDate,
        amount: alloc.amountToPay,
        linkedDeductionId: newDeduction?.deductionId,
        notes: cleanNotes || undefined,
      });
      if (alloc.willCloseLoan) {
        closedLoanIds.push(alloc.loanId);
      }
    }

    const autoDepositStatusUpdate =
      liveAllocation.willCompleteDepositTarget && deductionTarget.fleetVehicleId
        ? {
            fleetVehicleId: deductionTarget.fleetVehicleId,
            status: 'ครบกำหนดหักแล้ว' as PartnerDepositStatus,
          }
        : undefined;

    onRecordPeriodicDeduction({
      repayments: createdRepayments,
      closedLoanIds,
      deduction: newDeduction,
      autoDepositStatusUpdate,
    });
    setDeductionTarget(null);
  };

  // Open Withdrawal Modal
  const openWithdrawalModal = (v: PartnerDepositVehicleSummary) => {
    setWithdrawalTarget(v);
    setWId(getNextSequentialId('W', withdrawals.map((w) => w.withdrawalId), 4));
    setWDate(getTodayISODate());
    setWAmount('');
    setWReason('');
    setWNotes('');
    setWFormError('');
  };

  // Save Withdrawal
  const handleSubmitWithdrawal = (e: React.FormEvent) => {
    e.preventDefault();
    if (!withdrawalTarget) return;

    const cleanId = wId.trim();
    const amountNum = Number(wAmount);
    const cleanReason = wReason.trim();

    if (!cleanId) {
      setWFormError('กรุณาระบุรหัสรายการเบิก');
      return;
    }
    if (withdrawals.some((w) => w.withdrawalId.toLowerCase() === cleanId.toLowerCase())) {
      setWFormError(`รหัสรายการ "${cleanId}" ซ้ำกับรายการที่มีอยู่`);
      return;
    }
    if (isNaN(amountNum) || amountNum <= 0) {
      setWFormError('จำนวนเงินที่เบิกต้องมากกว่า 0 บาท');
      return;
    }
    if (amountNum > withdrawalTarget.currentBalance) {
      setWFormError(
        `ไม่สามารถเบิกเกินยอดคงเหลือปัจจุบัน (${formatCurrencyTHB(withdrawalTarget.currentBalance)}) ได้`
      );
      return;
    }
    if (!cleanReason) {
      setWFormError('กรุณาระบุสาเหตุการเบิกเงินประกัน');
      return;
    }

    const newWithdrawal: PartnerDepositWithdrawal = {
      withdrawalId: cleanId,
      vehicleId: withdrawalTarget.vehicleId,
      date: wDate || getTodayISODate(),
      amount: amountNum,
      reason: cleanReason,
      notes: wNotes.trim() || undefined,
    };

    const projectedBalance = withdrawalTarget.currentBalance - amountNum;
    const autoStatusUpdate =
      withdrawalTarget.fleetVehicleId &&
      withdrawalTarget.status === 'ครบกำหนดหักแล้ว' &&
      projectedBalance < withdrawalTarget.targetAmount
        ? {
            fleetVehicleId: withdrawalTarget.fleetVehicleId,
            status: 'กำลังหักเงิน' as PartnerDepositStatus,
          }
        : undefined;

    onAddWithdrawal(newWithdrawal, autoStatusUpdate);
    setWithdrawalTarget(null);
  };

  // Open Company Loan Modal (New or Edit)
  const openCreateLoanModal = (presetVehicleId?: string) => {
    setEditingLoan(null);
    setLId(getNextSequentialId('L', loans.map((l) => l.loanId), 4));
    const fallbackVehicleId = presetVehicleId || summaries[0]?.vehicleId || '';
    setLVehicleId(fallbackVehicleId);
    const targetSummary = summaries.find((s) => s.vehicleId === fallbackVehicleId);
    setLDate(getTodayISODate());
    setLPrincipal('');
    setLInterestMode('none');
    setLInterestValue('');
    setLMonthlyInstallment(
      targetSummary?.monthlyDeduction ? String(targetSummary.monthlyDeduction) : '2500'
    );
    setLReason('');
    setLStatus('กำลังผ่อนชำระ');
    setLNotes('');
    setLFormError('');
    setShowLoanModal(true);
  };

  const openEditLoanModal = (loanSummary: PartnerCompanyLoanSummary) => {
    setEditingLoan(loanSummary);
    setLId(loanSummary.loanId);
    setLVehicleId(loanSummary.vehicleId);
    setLDate(loanSummary.loanDate || getTodayISODate());
    setLPrincipal(String(loanSummary.principalAmount));
    if (loanSummary.interestAmount > 0) {
      setLInterestMode('amount');
      setLInterestValue(String(loanSummary.interestAmount));
    } else {
      setLInterestMode('none');
      setLInterestValue('');
    }
    setLMonthlyInstallment(
      loanSummary.monthlyInstallment ? String(loanSummary.monthlyInstallment) : ''
    );
    setLReason(loanSummary.reason || '');
    setLStatus(loanSummary.effectiveStatus);
    setLNotes(loanSummary.notes || '');
    setLFormError('');
    setShowLoanModal(true);
  };

  // Live loan calculator (Principal + Interest = Total Repayable)
  const computedLoanNumbers = useMemo(() => {
    const principal = Math.max(0, round2(Number(lPrincipal) || 0));
    const rawVal = Number(lInterestValue);
    const safeVal = Number.isFinite(rawVal) ? rawVal : 0;

    let interest = 0;
    let totalRepayable = principal;
    let invalidTotal = false;

    if (lInterestMode === 'none') {
      interest = 0;
      totalRepayable = principal;
    } else if (lInterestMode === 'amount') {
      interest = Math.max(0, round2(safeVal));
      totalRepayable = round2(principal + interest);
    } else if (lInterestMode === 'percent') {
      const pct = Math.max(0, safeVal);
      interest = round2((principal * pct) / 100);
      totalRepayable = round2(principal + interest);
    } else if (lInterestMode === 'total') {
      if (lInterestValue.trim() === '') {
        totalRepayable = principal;
        interest = 0;
      } else {
        totalRepayable = Math.max(0, round2(safeVal));
        if (totalRepayable < principal) {
          invalidTotal = true;
          interest = 0;
        } else {
          interest = round2(totalRepayable - principal);
        }
      }
    }

    const effectiveRatePct = principal > 0 ? round2((interest / principal) * 100) : 0;
    return { principal, interest, totalRepayable, effectiveRatePct, invalidTotal };
  }, [lPrincipal, lInterestMode, lInterestValue]);

  const handleSubmitLoan = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanId = lId.trim();
    const cleanVehicleId = lVehicleId.trim();
    const cleanReason = lReason.trim();
    const { principal, interest, totalRepayable, invalidTotal } = computedLoanNumbers;

    if (!cleanVehicleId) {
      setLFormError('กรุณาเลือกรถร่วมที่ต้องการบันทึกสัญญาเงินกู้');
      return;
    }
    if (!cleanId) {
      setLFormError('กรุณาระบุรหัสสัญญาเงินกู้');
      return;
    }
    if (!editingLoan && loans.some((l) => l.loanId.toLowerCase() === cleanId.toLowerCase())) {
      setLFormError(`รหัสสัญญา "${cleanId}" ถูกใช้งานแล้ว กรุณาใช้รหัสอื่น`);
      return;
    }
    if (principal <= 0) {
      setLFormError('ยอดเงินต้นที่กู้ต้องมากกว่า 0 บาท');
      return;
    }
    if (invalidTotal || totalRepayable < principal) {
      setLFormError('ยอดต้องคืนรวมต้องไม่น้อยกว่ายอดเงินต้นที่กู้');
      return;
    }
    if (editingLoan && totalRepayable < editingLoan.totalRepaid - 0.005) {
      setLFormError(
        `ยอดต้องคืนรวมต้องไม่น้อยกว่ายอดที่หักชำระไปแล้ว (${formatCurrencyTHB(editingLoan.totalRepaid)})`
      );
      return;
    }
    if (!cleanReason) {
      setLFormError('กรุณาระบุเหตุผลการกู้ยืมเงินบริษัท');
      return;
    }

    const monthlyNum =
      lMonthlyInstallment.trim() !== '' && Number(lMonthlyInstallment) > 0
        ? round2(Number(lMonthlyInstallment))
        : undefined;

    const alreadyRepaid = editingLoan ? editingLoan.totalRepaid : 0;
    const computedStatus: PartnerCompanyLoanStatus =
      lStatus === 'ยกเลิก'
        ? 'ยกเลิก'
        : totalRepayable - alreadyRepaid <= 0.005
          ? 'ชำระครบแล้ว'
          : 'กำลังผ่อนชำระ';

    const loanRecord: PartnerCompanyLoan = {
      loanId: cleanId,
      vehicleId: cleanVehicleId,
      loanDate: lDate || getTodayISODate(),
      principalAmount: principal,
      interestAmount: interest,
      totalRepayable,
      monthlyInstallment: monthlyNum,
      reason: cleanReason,
      status: computedStatus,
      notes: lNotes.trim() || undefined,
      createdBy: editingLoan?.createdBy || currentUser.name,
      createdAt: editingLoan?.createdAt || new Date().toISOString(),
    };

    onSaveLoan(loanRecord, Boolean(editingLoan));
    setShowLoanModal(false);
  };

  // Scroll to history for specific vehicle
  const handleInspectVehicleHistory = (vehicleId: string, preferredTab?: HistoryTabKey) => {
    setHistoryVehicleId(vehicleId);
    if (preferredTab) setHistoryTab(preferredTab);
    historySectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  // Confirm delete handler
  const handleConfirmDeleteAction = () => {
    if (!confirmDelete) return;
    if (confirmDelete.type === 'vehicle' && confirmDelete.fleetVehicleId) {
      onUnenrollVehicleDeposit(confirmDelete.fleetVehicleId, confirmDelete.id);
      if (historyVehicleId === confirmDelete.id) {
        setHistoryVehicleId('ALL');
      }
    } else if (confirmDelete.type === 'deduction') {
      onDeleteDeduction(confirmDelete.id);
    } else if (confirmDelete.type === 'withdrawal') {
      onDeleteWithdrawal(confirmDelete.id);
    } else if (confirmDelete.type === 'loan') {
      onDeleteLoan(confirmDelete.id);
    } else if (confirmDelete.type === 'loan_repayment') {
      onDeleteLoanRepayment(confirmDelete.id);
    }
    setConfirmDelete(null);
  };

  // PDF Export
  const handleExportPdf = async () => {
    if (isExportingPdf) return;
    setIsExportingPdf(true);
    try {
      await exportPartnerDepositPdf({
        vehicles: summaries,
        deductions,
        withdrawals,
        loans,
        loanRepayments,
        selectedVehicleId: historyVehicleId,
        preparedBy: currentUser.name,
      });
      onShowToast?.(
        'success',
        'สร้างรายงาน PDF สำเร็จ',
        'ดาวน์โหลดไฟล์รายงานเงินประกันและเงินกู้รถร่วม (A4) เรียบร้อยแล้ว'
      );
    } catch (err) {
      console.error('PDF export error:', err);
      onShowToast?.(
        'error',
        'สร้าง PDF ไม่สำเร็จ',
        'เกิดข้อผิดพลาดระหว่างสร้างไฟล์ PDF กรุณาลองใหม่อีกครั้ง'
      );
    } finally {
      setIsExportingPdf(false);
    }
  };

  // Excel Export
  const handleExportExcel = () => {
    try {
      exportPartnerDepositExcel({
        vehicles: summaries,
        deductions,
        withdrawals,
        loans,
        loanRepayments,
        selectedVehicleId: historyVehicleId,
      });
      onShowToast?.(
        'success',
        'ส่งออก Excel สำเร็จ',
        'ดาวน์โหลดไฟล์สรุปเงินประกันและเงินกู้รถร่วม 5 ชีต (.xlsx) เรียบร้อยแล้ว'
      );
    } catch (err) {
      console.error('Excel export error:', err);
      onShowToast?.('error', 'ส่งออก Excel ไม่สำเร็จ', 'เกิดข้อผิดพลาดระหว่างสร้างไฟล์ Excel');
    }
  };

  // Computed live previews for Withdrawal Modal
  const withdrawalAmountNum = Number(wAmount) || 0;
  const withdrawalRemainingBalance = withdrawalTarget
    ? withdrawalTarget.currentBalance - withdrawalAmountNum
    : 0;
  const withdrawalNewShortfall = withdrawalTarget
    ? Math.max(0, withdrawalTarget.targetAmount - withdrawalRemainingBalance)
    : 0;
  const withdrawalWillResumeDeduction =
    !!withdrawalTarget &&
    withdrawalTarget.status === 'ครบกำหนดหักแล้ว' &&
    withdrawalAmountNum > 0 &&
    withdrawalAmountNum <= withdrawalTarget.currentBalance &&
    withdrawalRemainingBalance < withdrawalTarget.targetAmount;

  return (
    <div className="space-y-6 pb-12">
      {/* =================================================================
          HEADER BAR
         ================================================================= */}
      <div className="nordic-card p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl page-header-icon flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg sm:text-xl font-bold text-[#111827] tracking-tight">
              จัดการเงินประกันและเงินกู้ยืมรถร่วม
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              หักชำระวงเงินกู้ยืมบริษัทก่อนอัตโนมัติ และหักสมทบกองทุนเงินประกันต่อเมื่อชำระเงินกู้ครบแล้ว
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!isReadOnly && (
            <>
              <button
                type="button"
                onClick={() => openCreateLoanModal()}
                disabled={vehicles.length === 0}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs sm:text-sm font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-xl transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
              >
                <Banknote className="w-4 h-4" />
                <span>บันทึกเงินกู้รถร่วม</span>
              </button>
              <button
                type="button"
                onClick={openEnrollModal}
                className="nordic-btn-dark inline-flex items-center gap-1.5 px-4 py-2.5 text-xs sm:text-sm font-semibold rounded-xl cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>เปิดบัญชีเงินประกันรถร่วม</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* =================================================================
          OPTIONAL 1-CLICK SQL SETUP BANNER (ONLY IF SUPABASE LOAN TABLES NOT YET CREATED)
         ================================================================= */}
      {loanTablesMissing && (
        <div className="nordic-card p-4 bg-amber-50/70 border border-amber-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-amber-950">
            <Info className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold block">
                ยังไม่ได้สร้างตารางเงินกู้รถร่วมบนฐานข้อมูลหลัก (กำลังบันทึกชั่วคราวในเครื่อง)
              </span>
              <span className="text-amber-800">
                คัดลอกคำสั่ง SQL เพื่อสร้างตาราง partner_company_loans และ partner_loan_repayments บน Supabase เพียงครั้งเดียวเพื่อให้ซิงก์ข้อมูลทุกเครื่องแบบเรียลไทม์
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleCopyLoanMigrationSql}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-amber-900 bg-white border border-amber-300 hover:bg-amber-100 rounded-lg cursor-pointer whitespace-nowrap"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>คัดลอกคำสั่ง SQL</span>
            </button>
            {onRefresh && (
              <button
                type="button"
                onClick={() => void onRefresh()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer whitespace-nowrap"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>รีเฟรช</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* =================================================================
          KPI SUMMARY ROW 1: 5 FINANCIAL METRICS (BENTO STRIP)
         ================================================================= */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-4">
        <div className="nordic-card p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>รถร่วมในกองทุน</span>
            <Truck className="w-4 h-4 text-slate-400" />
          </div>
          <div className="mt-2.5 text-2xl sm:text-[26px] font-bold text-[#111827] tracking-tight tabular-nums">
            {kpis.totalVehicles.toLocaleString()}
            <span className="text-xs font-medium text-slate-400 ml-1.5">คัน</span>
          </div>
          <div className="mt-1.5 text-[11px] text-slate-400 tabular-nums">
            หัก {deductions.length} · เบิก {withdrawals.length} · ชำระกู้ {loanRepayments.length}
          </div>
        </div>

        <div className="nordic-card p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>ยอดหักสมทบประกันรวม</span>
            <ArrowDownLeft className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="mt-2.5 text-2xl sm:text-[26px] font-bold text-emerald-700 tracking-tight tabular-nums">
            {formatCurrencyTHB(kpis.totalDeductions)}
          </div>
          <div className="mt-1.5 text-[11px] text-slate-400">รวมรายการหักสะสมประกันทั้งหมด</div>
        </div>

        <div className="nordic-card p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>ยอดเบิกจ่ายประกันรวม</span>
            <ArrowUpRight className="w-4 h-4 text-red-500" />
          </div>
          <div className="mt-2.5 text-2xl sm:text-[26px] font-bold text-red-600 tracking-tight tabular-nums">
            {formatCurrencyTHB(kpis.totalWithdrawals)}
          </div>
          <div className="mt-1.5 text-[11px] text-slate-400">ซ่อมบำรุง / เบิกฉุกเฉิน / คืนเงิน</div>
        </div>

        <div className="nordic-card p-5 border-amber-200/80 bg-amber-50/30">
          <div className="flex items-center justify-between text-xs font-medium text-amber-800">
            <span>ยอดเงินกู้ยืมคงเหลือรวม</span>
            <Banknote className="w-4 h-4 text-amber-600" />
          </div>
          <div className="mt-2.5 text-2xl sm:text-[26px] font-bold text-amber-700 tracking-tight tabular-nums">
            {formatCurrencyTHB(kpis.totalRemainingLoan)}
          </div>
          <div className="mt-1.5 text-[11px] text-amber-700/80 tabular-nums">
            ค้าง {kpis.hasLoanCount} คัน ({kpis.totalActiveLoanContracts} สัญญา) · คืนแล้ว{' '}
            {formatCurrencyTHB(kpis.totalLoanRepaid)}
          </div>
        </div>

        <div className="col-span-2 md:col-span-1 rounded-2xl bg-[#0F172A] text-white p-5 shadow-sm">
          <div className="flex items-center justify-between text-xs font-medium text-slate-300">
            <span>กองทุนประกันคงเหลือสุทธิ</span>
            <Wallet className="w-4 h-4 text-[#60A5FA]" />
          </div>
          <div className="mt-2.5 text-2xl sm:text-[26px] font-bold text-white tracking-tight tabular-nums">
            {formatCurrencyTHB(kpis.netBalance)}
          </div>
          <div className="mt-1.5 text-[11px] text-slate-400">ยอดหักสะสมรวม − ยอดเบิกจ่ายรวม</div>
        </div>
      </div>

      {/* =================================================================
          KPI SUMMARY ROW 2: 4 STATUS METRICS (CLICKABLE QUICK FILTERS)
         ================================================================= */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <button
          type="button"
          onClick={() =>
            setStatusFilter((prev) => (prev === 'กำลังหักเงิน' ? 'ALL' : 'กำลังหักเงิน'))
          }
          className={`text-left nordic-card-interactive p-4 cursor-pointer ${
            statusFilter === 'กำลังหักเงิน' ? 'ring-2 ring-[#2563EB] bg-blue-50/30' : ''
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">กำลังหักเงิน</span>
            <Clock className="w-4 h-4 text-[#2563EB]" />
          </div>
          <div className="mt-2 text-xl font-bold text-[#111827] tabular-nums">
            {kpis.activeCount}
            <span className="text-xs font-medium text-slate-400 ml-1">คัน</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() =>
            setStatusFilter((prev) => (prev === 'HAS_LOAN' ? 'ALL' : 'HAS_LOAN'))
          }
          className={`text-left nordic-card-interactive p-4 cursor-pointer ${
            statusFilter === 'HAS_LOAN' ? 'ring-2 ring-amber-500 bg-amber-50/40' : ''
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-amber-800">มีเงินกู้ค้างชำระ</span>
            <Banknote className="w-4 h-4 text-amber-600" />
          </div>
          <div className="mt-2 text-xl font-bold text-amber-700 tabular-nums">
            {kpis.hasLoanCount}
            <span className="text-xs font-medium text-amber-600/80 ml-1">คัน</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() =>
            setStatusFilter((prev) =>
              prev === 'ครบกำหนดหักแล้ว' ? 'ALL' : 'ครบกำหนดหักแล้ว'
            )
          }
          className={`text-left nordic-card-interactive p-4 cursor-pointer ${
            statusFilter === 'ครบกำหนดหักแล้ว' ? 'ring-2 ring-emerald-600 bg-emerald-50/30' : ''
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">ครบกำหนดหักแล้ว</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="mt-2 text-xl font-bold text-emerald-700 tabular-nums">
            {kpis.completedCount}
            <span className="text-xs font-medium text-slate-400 ml-1">คัน</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() =>
            setStatusFilter((prev) => (prev === 'หยุดวิ่งงาน' ? 'ALL' : 'หยุดวิ่งงาน'))
          }
          className={`text-left nordic-card-interactive p-4 cursor-pointer ${
            statusFilter === 'หยุดวิ่งงาน' ? 'ring-2 ring-red-600 bg-red-50/30' : ''
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">หยุดวิ่งงาน</span>
            <Ban className="w-4 h-4 text-red-500" />
          </div>
          <div className="mt-2 text-xl font-bold text-red-600 tabular-nums">
            {kpis.stoppedCount}
            <span className="text-xs font-medium text-slate-400 ml-1">คัน</span>
          </div>
        </button>
      </div>

      {/* =================================================================
          SEARCH & STATUS FILTER BAR
         ================================================================= */}
      <div className="nordic-card p-3.5 sm:p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="ค้นหาทะเบียนรถ, ชื่อคนขับ, รหัสกองทุน หรือเบอร์โทร..."
            className="w-full pl-10 pr-8 py-2 text-sm bg-[#F8FAFC] border border-slate-200/80 rounded-xl text-[#111827] placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:bg-white transition-colors"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
              aria-label="ล้างคำค้นหา"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="nordic-segmented inline-flex text-xs max-w-full overflow-x-auto no-scrollbar">
          {(
            [
              { id: 'ALL', label: `ทั้งหมด (${kpis.totalVehicles})` },
              { id: 'HAS_LOAN', label: `มีเงินกู้ค้าง (${kpis.hasLoanCount})` },
              { id: 'กำลังหักเงิน', label: `กำลังหักเงิน (${kpis.activeCount})` },
              { id: 'ครบกำหนดหักแล้ว', label: `ครบกำหนด (${kpis.completedCount})` },
              { id: 'หยุดวิ่งงาน', label: `หยุดวิ่งงาน (${kpis.stoppedCount})` },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setStatusFilter(item.id)}
              className={`px-3 py-1.5 rounded-lg font-semibold transition-all whitespace-nowrap cursor-pointer tabular-nums ${
                statusFilter === item.id
                  ? 'bg-white text-[#111827] shadow-xs'
                  : 'text-slate-500 hover:text-[#111827]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {/* =================================================================
          VEHICLE CARDS GRID
         ================================================================= */}
      {isSyncing && vehicles.length === 0 ? (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {[1, 2].map((i) => (
            <div key={i} className="nordic-card p-6 animate-pulse space-y-4">
              <div className="flex justify-between">
                <div className="h-5 bg-slate-200/70 rounded-lg w-40" />
                <div className="h-5 bg-slate-200/70 rounded-lg w-24" />
              </div>
              <div className="h-2 bg-slate-100 rounded-full w-full" />
              <div className="h-10 bg-slate-100 rounded-xl w-full" />
            </div>
          ))}
        </div>
      ) : vehicles.length === 0 ? (
        <div className="nordic-card p-10 text-center">
          <div className="w-12 h-12 rounded-2xl bg-[#F1F5F9] text-slate-400 flex items-center justify-center mx-auto mb-3">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <h3 className="text-base font-bold text-[#111827]">
            ยังไม่มีรถร่วมที่เปิดบัญชีเงินประกัน
          </h3>
          <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
            เลือกรถร่วมจากฐานข้อมูลกลางในเมนู "จัดการรถ" เพื่อเปิดบัญชีเงินประกันและบริหารเงินกู้ยืมบริษัท
          </p>
          {!isReadOnly && (
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={openEnrollModal}
                className="nordic-btn-dark inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-semibold rounded-xl cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>เปิดบัญชีเงินประกันรถร่วม</span>
              </button>
              {onNavigateToFleet && (
                <button
                  type="button"
                  onClick={onNavigateToFleet}
                  className="nordic-btn-soft inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-semibold rounded-xl cursor-pointer"
                >
                  <Truck className="w-4 h-4" />
                  <span>ไปเมนูจัดการรถ</span>
                </button>
              )}
            </div>
          )}
        </div>
      ) : filteredVehicles.length === 0 ? (
        <div className="nordic-card p-10 text-center">
          <p className="text-sm font-medium text-slate-600">
            ไม่พบข้อมูลรถร่วมที่ตรงกับเงื่อนไขการค้นหา
          </p>
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              setStatusFilter('ALL');
            }}
            className="mt-3 text-xs font-semibold text-[#2563EB] hover:underline cursor-pointer"
          >
            ล้างตัวกรองทั้งหมด
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {filteredVehicles.map((v) => {
            const hasActiveLoan = v.remainingLoanBalance > 0.005;
            const oldestActiveLoan = v.loans.find(
              (l) => l.effectiveStatus === 'กำลังผ่อนชำระ' && l.remainingBalance > 0.005
            );
            const isTargetReached = v.remainingAmount <= 0 && v.targetAmount > 0;
            const estMonthsLeft =
              v.remainingAmount > 0 && v.monthlyDeduction > 0
                ? Math.ceil(v.remainingAmount / v.monthlyDeduction)
                : 0;
            // Allow deduction whenever active loan exists OR deposit not yet completed
            const isDeductionDisabled =
              !hasActiveLoan && v.status === 'ครบกำหนดหักแล้ว' && isTargetReached;
            const isWithdrawalDisabled = v.currentBalance <= 0;

            return (
              <div
                key={v.fleetVehicleId || v.vehicleId}
                className="nordic-card-interactive flex flex-col justify-between overflow-hidden"
              >
                <div className="p-5 sm:p-6 space-y-4">
                  {/* Top row: Plate, ID, Driver, Status */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs font-semibold text-slate-400 tabular-nums">
                          {v.vehicleId}
                        </span>
                        <h3 className="text-base sm:text-lg font-bold text-[#111827] tracking-tight truncate">
                          {v.licensePlate}
                        </h3>
                        <span
                          title="เชื่อมตรงกับฐานข้อมูล FleetVehicles"
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400"
                        >
                          <Link2 className="w-3 h-3 text-[#2563EB]" />
                          กองรถหลัก
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                        <span className="font-semibold text-[#111827]">
                          {v.driverName || 'ยังไม่ระบุคนขับ'}
                        </span>
                        {v.phone && (
                          <a
                            href={`tel:${v.phone}`}
                            className="inline-flex items-center gap-1 text-slate-500 hover:text-[#2563EB] tabular-nums transition-colors"
                          >
                            <Phone className="w-3 h-3" />
                            {v.phone}
                          </a>
                        )}
                        <span className="inline-flex items-center gap-1 text-slate-400 tabular-nums">
                          <Calendar className="w-3 h-3" />
                          เริ่ม {formatThaiDateBE(v.startDate)}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <span
                        className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                          v.status === 'ครบกำหนดหักแล้ว'
                            ? 'text-emerald-700'
                            : v.status === 'หยุดวิ่งงาน'
                              ? 'text-red-600'
                              : 'text-[#2563EB]'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            v.status === 'ครบกำหนดหักแล้ว'
                              ? 'bg-emerald-500'
                              : v.status === 'หยุดวิ่งงาน'
                                ? 'bg-red-500'
                                : 'bg-[#2563EB]'
                          }`}
                        />
                        {v.status}
                      </span>
                      {hasActiveLoan && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-[11px] font-bold text-amber-800">
                          <Banknote className="w-3 h-3 text-amber-600" />
                          หักชำระเงินกู้ก่อน ({v.activeLoansCount})
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Active Company Loan Priority Panel (shown only when vehicle has active loan) */}
                  {hasActiveLoan && (
                    <div className="p-3.5 rounded-xl bg-amber-50/70 border border-amber-200/80 space-y-2 tabular-nums">
                      <div className="flex items-baseline justify-between gap-2">
                        <div>
                          <span className="text-[11px] font-semibold text-amber-800 block">
                            ยอดเงินกู้ยืมบริษัทคงเหลือ ({v.activeLoansCount} สัญญา)
                          </span>
                          <span className="text-xl font-bold text-amber-700 tracking-tight">
                            {formatCurrencyTHB(v.remainingLoanBalance)}
                          </span>
                        </div>
                        <div className="text-right">
                          <span className="text-[11px] text-amber-800/80 block">
                            คืนแล้ว {formatCurrencyTHB(v.totalLoanRepaid)} /{' '}
                            {formatCurrencyTHB(v.totalLoanRepayable)}
                          </span>
                          <span className="text-xs font-bold text-amber-700">
                            ชำระแล้ว {v.loanRepaymentPercentage}%
                          </span>
                        </div>
                      </div>
                      <div className="w-full h-1.5 bg-amber-200/70 rounded-full overflow-hidden">
                        <div
                          className="h-full rounded-full bg-amber-500 transition-all duration-300"
                          style={{
                            width: `${Math.min(100, Math.max(0, v.loanRepaymentPercentage))}%`,
                          }}
                        />
                      </div>
                      {oldestActiveLoan && (
                        <div className="flex items-center justify-between text-[11px] text-amber-900/80 pt-0.5">
                          <span className="truncate">
                            ตัดก่อน (FIFO):{' '}
                            <strong className="font-mono">{oldestActiveLoan.loanId}</strong> ·{' '}
                            {oldestActiveLoan.reason}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleInspectVehicleHistory(v.vehicleId, 'loans')}
                            className="font-semibold text-amber-800 hover:underline shrink-0 ml-2 cursor-pointer"
                          >
                            ดูสัญญา
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Deposit Balance & Progress Bar */}
                  <div className="space-y-2.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <div>
                        <span className="text-[11px] font-medium text-slate-400 block">
                          ยอดเงินประกันคงเหลือสุทธิ
                        </span>
                        <span className="text-2xl font-bold text-[#111827] tracking-tight tabular-nums">
                          {formatCurrencyTHB(v.currentBalance)}
                        </span>
                      </div>
                      <div className="text-right tabular-nums">
                        <span className="text-[11px] text-slate-400 block">
                          เป้าหมาย {formatCurrencyTHB(v.targetAmount)}
                        </span>
                        <span
                          className={`text-sm font-bold ${
                            isTargetReached ? 'text-emerald-600' : 'text-[#2563EB]'
                          }`}
                        >
                          {v.deductionPercentage}%
                        </span>
                      </div>
                    </div>

                    <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          isTargetReached ? 'bg-emerald-500' : 'bg-[#2563EB]'
                        }`}
                        style={{
                          width: `${Math.min(100, Math.max(0, v.deductionPercentage))}%`,
                        }}
                      />
                    </div>

                    {/* Deductions vs Withdrawals compact strip */}
                    <div className="grid grid-cols-3 gap-2 pt-3 text-xs border-t border-slate-100 tabular-nums">
                      <div>
                        <span className="text-slate-400 block text-[11px]">หักสะสมประกัน</span>
                        <span className="font-semibold text-emerald-700">
                          +{formatCurrencyTHB(v.totalDeductions)}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-400 block text-[11px]">เบิกจ่ายประกัน</span>
                        <span className="font-semibold text-red-600">
                          -{formatCurrencyTHB(v.totalWithdrawals)}
                        </span>
                      </div>
                      <div className="text-right">
                        <span className="text-slate-400 block text-[11px]">อัตราหัก/เดือน</span>
                        <span className="font-semibold text-[#111827]">
                          {formatCurrencyTHB(v.monthlyDeduction)}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Smart Status Line */}
                  {hasActiveLoan ? (
                    <div className="flex items-start gap-2 text-xs text-amber-800 pt-1">
                      <GitBranch className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600" />
                      <span className="tabular-nums">
                        หักชำระวงเงินกู้{' '}
                        <strong className="font-semibold">
                          {formatCurrencyTHB(v.remainingLoanBalance)}
                        </strong>{' '}
                        ก่อน เมื่อครบแล้วระบบจะสลับเข้าหักสมทบเงินประกันให้อัตโนมัติ
                      </span>
                    </div>
                  ) : v.status === 'หยุดวิ่งงาน' ? (
                    <div className="flex items-start gap-2 text-xs text-red-700 pt-1">
                      <Ban className="w-3.5 h-3.5 shrink-0 mt-0.5 text-red-500" />
                      <span className="tabular-nums">
                        หยุดวิ่งงานแล้ว · ยอดคงเหลือสุทธิรอเคลียร์คืน{' '}
                        <strong className="font-semibold">
                          {formatCurrencyTHB(v.currentBalance)}
                        </strong>
                      </span>
                    </div>
                  ) : isTargetReached ? (
                    <div className="flex items-start gap-2 text-xs text-emerald-700 pt-1">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5 text-emerald-600" />
                      <span>
                        สะสมครบตามเป้าหมาย {formatCurrencyTHB(v.targetAmount)} แล้ว
                        ควรระงับการหักรายเดือนชั่วคราว
                      </span>
                    </div>
                  ) : (
                    <div className="flex items-start gap-2 text-xs text-slate-600 pt-1">
                      <TrendingUp className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#2563EB]" />
                      <span className="tabular-nums">
                        ขาดอีก{' '}
                        <strong className="font-semibold text-[#111827]">
                          {formatCurrencyTHB(v.remainingAmount)}
                        </strong>{' '}
                        จะครบเป้าหมาย
                        {estMonthsLeft > 0 ? ` (ประมาณ ${estMonthsLeft} งวด)` : ''}
                      </span>
                    </div>
                  )}

                  {v.notes && <p className="text-xs text-slate-400">หมายเหตุ: {v.notes}</p>}
                </div>

                {/* Action Footer */}
                <div className="px-5 sm:px-6 py-3.5 bg-[#F8FAFC]/80 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleInspectVehicleHistory(v.vehicleId)}
                      className="nordic-btn-soft inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg cursor-pointer"
                    >
                      <History className="w-3.5 h-3.5 text-slate-500" />
                      <span>ดูประวัติ</span>
                    </button>
                    {!isReadOnly && (
                      <>
                        <button
                          type="button"
                          onClick={() => openCreateLoanModal(v.vehicleId)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200/80 rounded-lg transition-colors cursor-pointer"
                          title="บันทึกเงินกู้ยืมบริษัทให้รถคันนี้"
                        >
                          <Banknote className="w-3.5 h-3.5 text-amber-600" />
                          <span>กู้เงิน</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditConfigModal(v)}
                          className="nordic-btn-soft inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg cursor-pointer"
                          title="ตั้งค่าเงื่อนไขเงินประกัน"
                        >
                          <SlidersHorizontal className="w-3.5 h-3.5 text-slate-500" />
                          <span>ตั้งค่าหัก</span>
                        </button>
                        {v.fleetVehicleId && (
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmDelete({
                                type: 'vehicle',
                                id: v.vehicleId,
                                fleetVehicleId: v.fleetVehicleId,
                                title: `ถอดรถร่วม ${v.licensePlate} (${v.vehicleId}) ออกจากกองทุน`,
                                description:
                                  'ระบบจะปิดบัญชีเงินประกันและลบประวัติการหัก/เบิก/เงินกู้ของรถคันนี้ออก แต่ข้อมูลรถยังคงอยู่ในเมนู "จัดการรถ" ตามเดิม ยืนยันหรือไม่?',
                              })
                            }
                            className="inline-flex items-center gap-1 p-1.5 text-xs font-medium text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                            title="ถอดออกจากกองทุนเงินประกัน"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </>
                    )}
                  </div>

                  {!isReadOnly && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openWithdrawalModal(v)}
                        disabled={isWithdrawalDisabled}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-red-600 bg-white border border-red-200/80 rounded-lg hover:bg-red-50 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
                      >
                        <ArrowUpRight className="w-3.5 h-3.5" />
                        <span>เบิกประกัน</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openDeductionModal(v)}
                        disabled={isDeductionDisabled}
                        className={`inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap tabular-nums transition-colors ${
                          hasActiveLoan
                            ? 'bg-amber-600 hover:bg-amber-700 text-white shadow-xs'
                            : 'nordic-btn-dark'
                        }`}
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>
                          {hasActiveLoan
                            ? 'บันทึกหักเงิน (ตัดกู้ก่อน)'
                            : `บันทึกหักเงิน (+${formatCurrencyTHB(v.monthlyDeduction)})`}
                        </span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* =================================================================
          TRANSACTION LEDGER & REPORTS SECTION (4 TABS)
         ================================================================= */}
      <section
        id="partner-deposit-history"
        ref={historySectionRef}
        className="nordic-card overflow-hidden"
      >
        <div className="p-5 sm:p-6 border-b border-slate-100 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-[#111827] tracking-tight">
              ประวัติรายการเงินประกันและเงินกู้ยืมรถร่วม
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              ตรวจสอบรายการเดินบัญชีกองทุนประกัน สัญญาเงินกู้ ประวัติตัดชำระ และส่งออกรายงาน PDF หรือ Excel
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={historyVehicleId}
              onChange={(e) => setHistoryVehicleId(e.target.value)}
              aria-label="กรองประวัติตามรถร่วม"
              className="px-3 py-2 text-xs sm:text-sm font-medium text-[#111827] bg-[#F8FAFC] border border-slate-200/80 rounded-xl focus:outline-none focus:border-[#2563EB]"
            >
              <option value="ALL">รถร่วมทุกคัน ({vehicles.length} คัน)</option>
              {summaries.map((v) => (
                <option key={v.vehicleId} value={v.vehicleId}>
                  {v.vehicleId} - {v.licensePlate} ({v.driverName || 'ไม่ระบุคนขับ'})
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={handleExportPdf}
              disabled={isExportingPdf || vehicles.length === 0}
              className="nordic-btn-dark inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-xl cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              <FileText className="w-4 h-4" />
              <span>{isExportingPdf ? 'กำลังสร้าง PDF...' : 'ดาวน์โหลดรายงาน PDF'}</span>
            </button>

            <button
              type="button"
              onClick={handleExportExcel}
              disabled={vehicles.length === 0}
              className="nordic-btn-soft inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-semibold text-emerald-700 rounded-xl cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>ส่งออก Excel</span>
            </button>
          </div>
        </div>

        {/* Ledger Sub-tabs (4 tabs) */}
        <div className="px-4 sm:px-6 pt-3 border-b border-slate-100 bg-[#F8FAFC]/60 flex items-center gap-4 sm:gap-6 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => setHistoryTab('deductions')}
            className={`pb-3 text-xs sm:text-sm font-semibold border-b-2 transition-colors cursor-pointer tabular-nums whitespace-nowrap shrink-0 ${
              historyTab === 'deductions'
                ? 'border-[#2563EB] text-[#111827]'
                : 'border-transparent text-slate-400 hover:text-[#111827]'
            }`}
          >
            ประวัติหักสมทบประกัน ({filteredDeductions.length})
          </button>
          <button
            type="button"
            onClick={() => setHistoryTab('withdrawals')}
            className={`pb-3 text-xs sm:text-sm font-semibold border-b-2 transition-colors cursor-pointer tabular-nums whitespace-nowrap shrink-0 ${
              historyTab === 'withdrawals'
                ? 'border-red-600 text-[#111827]'
                : 'border-transparent text-slate-400 hover:text-[#111827]'
            }`}
          >
            ประวัติเบิกถอนประกัน ({filteredWithdrawals.length})
          </button>
          <button
            type="button"
            onClick={() => setHistoryTab('loans')}
            className={`pb-3 text-xs sm:text-sm font-semibold border-b-2 transition-colors cursor-pointer tabular-nums whitespace-nowrap shrink-0 ${
              historyTab === 'loans'
                ? 'border-amber-600 text-[#111827]'
                : 'border-transparent text-slate-400 hover:text-[#111827]'
            }`}
          >
            สัญญาเงินกู้ยืมบริษัท ({filteredLoans.length})
          </button>
          <button
            type="button"
            onClick={() => setHistoryTab('loan_repayments')}
            className={`pb-3 text-xs sm:text-sm font-semibold border-b-2 transition-colors cursor-pointer tabular-nums whitespace-nowrap shrink-0 ${
              historyTab === 'loan_repayments'
                ? 'border-amber-600 text-[#111827]'
                : 'border-transparent text-slate-400 hover:text-[#111827]'
            }`}
          >
            ประวัติหักชำระเงินกู้ ({filteredLoanRepayments.length})
          </button>
        </div>

        {/* Ledger Table */}
        <div className="overflow-x-auto">
          {historyTab === 'deductions' ? (
            filteredDeductions.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-400">
                ยังไม่มีประวัติการหักสมทบสะสม
                {historyVehicleId !== 'ALL' ? 'สำหรับรถร่วมคันนี้' : ''}
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-xs sm:text-sm">
                <thead>
                  <tr className="bg-[#F8FAFC] border-b border-slate-100 text-slate-500 font-semibold text-xs">
                    <th className="py-3 px-5 whitespace-nowrap">รหัส</th>
                    <th className="py-3 px-4 whitespace-nowrap">วันที่บันทึก</th>
                    <th className="py-3 px-4 whitespace-nowrap">งวดเดือน/ปี</th>
                    <th className="py-3 px-4 whitespace-nowrap">ทะเบียนรถ / คนขับ</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">จำนวนเงินหัก</th>
                    <th className="py-3 px-4">หมายเหตุ</th>
                    {!isReadOnly && (
                      <th className="py-3 px-5 text-right whitespace-nowrap">จัดการ</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {filteredDeductions.map((d) => {
                    const v = summaryMap.get(d.vehicleId);
                    return (
                      <tr key={d.deductionId} className="hover:bg-slate-50/70 transition-colors">
                        <td className="py-3 px-5 font-mono text-xs font-medium text-slate-500 whitespace-nowrap">
                          {d.deductionId}
                        </td>
                        <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                          {formatThaiDateBE(d.date)}
                        </td>
                        <td className="py-3 px-4 font-medium text-[#111827] whitespace-nowrap">
                          {d.monthYear || '-'}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-semibold text-[#111827]">
                            {v ? v.licensePlate : d.vehicleId}
                          </div>
                          {v && <div className="text-xs text-slate-400">{v.driverName}</div>}
                        </td>
                        <td className="py-3 px-4 text-right font-semibold text-emerald-700 whitespace-nowrap">
                          +{formatCurrencyTHB(d.amount)}
                        </td>
                        <td className="py-3 px-4 text-slate-500 max-w-xs truncate">
                          {d.notes || '-'}
                        </td>
                        {!isReadOnly && (
                          <td className="py-3 px-5 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmDelete({
                                  type: 'deduction',
                                  id: d.deductionId,
                                  title: `ลบรายการหักสะสม ${d.deductionId}`,
                                  description: `ยืนยันการลบรายการหักเงินประกัน ${formatCurrencyTHB(d.amount)} (งวด ${d.monthYear}) ออกจากระบบ? ยอดคงเหลือของรถร่วมจะถูกคำนวณใหม่อัตโนมัติ`,
                                })
                              }
                              className="inline-flex items-center justify-center p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                              title="ลบรายการ"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )
          ) : historyTab === 'withdrawals' ? (
            filteredWithdrawals.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-400">
                ยังไม่มีประวัติการเบิกถอนเงินประกัน
                {historyVehicleId !== 'ALL' ? 'สำหรับรถร่วมคันนี้' : ''}
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-xs sm:text-sm">
                <thead>
                  <tr className="bg-[#F8FAFC] border-b border-slate-100 text-slate-500 font-semibold text-xs">
                    <th className="py-3 px-5 whitespace-nowrap">รหัส</th>
                    <th className="py-3 px-4 whitespace-nowrap">วันที่เบิก</th>
                    <th className="py-3 px-4 whitespace-nowrap">ทะเบียนรถ / คนขับ</th>
                    <th className="py-3 px-4">สาเหตุที่เบิก</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">จำนวนเงินเบิก</th>
                    <th className="py-3 px-4">หมายเหตุ</th>
                    {!isReadOnly && (
                      <th className="py-3 px-5 text-right whitespace-nowrap">จัดการ</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {filteredWithdrawals.map((w) => {
                    const v = summaryMap.get(w.vehicleId);
                    return (
                      <tr key={w.withdrawalId} className="hover:bg-slate-50/70 transition-colors">
                        <td className="py-3 px-5 font-mono text-xs font-medium text-slate-500 whitespace-nowrap">
                          {w.withdrawalId}
                        </td>
                        <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                          {formatThaiDateBE(w.date)}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-semibold text-[#111827]">
                            {v ? v.licensePlate : w.vehicleId}
                          </div>
                          {v && <div className="text-xs text-slate-400">{v.driverName}</div>}
                        </td>
                        <td className="py-3 px-4 font-medium text-[#111827]">
                          {w.reason || '-'}
                        </td>
                        <td className="py-3 px-4 text-right font-semibold text-red-600 whitespace-nowrap">
                          -{formatCurrencyTHB(w.amount)}
                        </td>
                        <td className="py-3 px-4 text-slate-500 max-w-xs truncate">
                          {w.notes || '-'}
                        </td>
                        {!isReadOnly && (
                          <td className="py-3 px-5 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmDelete({
                                  type: 'withdrawal',
                                  id: w.withdrawalId,
                                  title: `ลบรายการเบิกถอน ${w.withdrawalId}`,
                                  description: `ยืนยันการลบรายการเบิกเงินประกัน ${formatCurrencyTHB(w.amount)} (${w.reason}) ออกจากระบบ? ยอดคงเหลือของรถร่วมจะถูกคำนวณใหม่อัตโนมัติ`,
                                })
                              }
                              className="inline-flex items-center justify-center p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                              title="ลบรายการ"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )
          ) : historyTab === 'loans' ? (
            filteredLoans.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-400">
                ยังไม่มีสัญญาเงินกู้ยืมบริษัท
                {historyVehicleId !== 'ALL' ? 'สำหรับรถร่วมคันนี้' : ''}
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-xs sm:text-sm">
                <thead>
                  <tr className="bg-[#F8FAFC] border-b border-slate-100 text-slate-500 font-semibold text-xs">
                    <th className="py-3 px-5 whitespace-nowrap">รหัสสัญญา</th>
                    <th className="py-3 px-4 whitespace-nowrap">วันที่กู้</th>
                    <th className="py-3 px-4 whitespace-nowrap">ทะเบียนรถ / คนขับ</th>
                    <th className="py-3 px-4">เหตุผลการกู้</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">เงินต้น</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">ดอกเบี้ย</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">ยอดคืนรวม</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">ชำระแล้ว</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">คงเหลือ</th>
                    <th className="py-3 px-4 text-center whitespace-nowrap">สถานะ</th>
                    {!isReadOnly && (
                      <th className="py-3 px-5 text-right whitespace-nowrap">จัดการ</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {filteredLoans.map((l) => {
                    const v = summaryMap.get(l.vehicleId);
                    return (
                      <tr key={l.loanId} className="hover:bg-slate-50/70 transition-colors">
                        <td className="py-3 px-5 font-mono text-xs font-semibold text-amber-800 whitespace-nowrap">
                          {l.loanId}
                        </td>
                        <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                          {formatThaiDateBE(l.loanDate)}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-semibold text-[#111827]">
                            {v ? v.licensePlate : l.vehicleId}
                          </div>
                          {v && <div className="text-xs text-slate-400">{v.driverName}</div>}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-medium text-[#111827]">{l.reason || '-'}</div>
                          {l.notes && (
                            <div className="text-[11px] text-slate-400 truncate max-w-[200px]">
                              {l.notes}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right text-slate-700 whitespace-nowrap">
                          {formatCurrencyTHB(l.principalAmount)}
                        </td>
                        <td className="py-3 px-4 text-right text-slate-500 whitespace-nowrap">
                          {l.interestAmount > 0 ? formatCurrencyTHB(l.interestAmount) : '-'}
                        </td>
                        <td className="py-3 px-4 text-right font-semibold text-[#111827] whitespace-nowrap">
                          {formatCurrencyTHB(l.totalRepayable)}
                        </td>
                        <td className="py-3 px-4 text-right font-semibold text-emerald-700 whitespace-nowrap">
                          {formatCurrencyTHB(l.totalRepaid)}
                        </td>
                        <td className="py-3 px-4 text-right font-bold text-amber-700 whitespace-nowrap">
                          {formatCurrencyTHB(l.remainingBalance)}
                        </td>
                        <td className="py-3 px-4 text-center whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold border ${
                              l.effectiveStatus === 'ชำระครบแล้ว'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : l.effectiveStatus === 'ยกเลิก'
                                  ? 'bg-slate-100 text-slate-500 border-slate-200'
                                  : 'bg-amber-50 text-amber-800 border-amber-200'
                            }`}
                          >
                            {l.effectiveStatus}
                          </span>
                        </td>
                        {!isReadOnly && (
                          <td className="py-3 px-5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => openEditLoanModal(l)}
                                className="inline-flex items-center justify-center p-1.5 text-slate-400 hover:text-[#2563EB] hover:bg-blue-50 rounded-lg transition-colors cursor-pointer"
                                title="แก้ไขสัญญาเงินกู้"
                              >
                                <Pencil className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setConfirmDelete({
                                    type: 'loan',
                                    id: l.loanId,
                                    title: `ลบสัญญาเงินกู้ ${l.loanId}`,
                                    description: `ยืนยันการลบสัญญาเงินกู้ ${l.loanId} (ยอดคืนรวม ${formatCurrencyTHB(l.totalRepayable)}) และประวัติการหักชำระทั้งหมดของสัญญานี้?`,
                                  })
                                }
                                className="inline-flex items-center justify-center p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                                title="ลบสัญญาเงินกู้"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )
          ) : filteredLoanRepayments.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-400">
              ยังไม่มีประวัติการหักชำระเงินกู้ยืม
              {historyVehicleId !== 'ALL' ? 'สำหรับรถร่วมคันนี้' : ''}
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="bg-[#F8FAFC] border-b border-slate-100 text-slate-500 font-semibold text-xs">
                  <th className="py-3 px-5 whitespace-nowrap">รหัสรายการ</th>
                  <th className="py-3 px-4 whitespace-nowrap">วันที่หัก</th>
                  <th className="py-3 px-4 whitespace-nowrap">งวดเดือน/ปี</th>
                  <th className="py-3 px-4 whitespace-nowrap">รหัสสัญญา</th>
                  <th className="py-3 px-4 whitespace-nowrap">ทะเบียนรถ / คนขับ</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">ยอดชำระเงินกู้</th>
                  <th className="py-3 px-4">หมายเหตุ / อ้างอิง</th>
                  {!isReadOnly && (
                    <th className="py-3 px-5 text-right whitespace-nowrap">จัดการ</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {filteredLoanRepayments.map((r) => {
                  const v = summaryMap.get(r.vehicleId);
                  return (
                    <tr key={r.repaymentId} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-5 font-mono text-xs font-medium text-slate-500 whitespace-nowrap">
                        {r.repaymentId}
                      </td>
                      <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                        {formatThaiDateBE(r.date)}
                      </td>
                      <td className="py-3 px-4 font-medium text-[#111827] whitespace-nowrap">
                        {r.monthYear || '-'}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs font-semibold text-amber-800 whitespace-nowrap">
                        {r.loanId}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-[#111827]">
                          {v ? v.licensePlate : r.vehicleId}
                        </div>
                        {v && <div className="text-xs text-slate-400">{v.driverName}</div>}
                      </td>
                      <td className="py-3 px-4 text-right font-semibold text-amber-700 whitespace-nowrap">
                        -{formatCurrencyTHB(r.amount)}
                      </td>
                      <td className="py-3 px-4 text-slate-500">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span>{r.notes || (!r.linkedDeductionId ? '-' : '')}</span>
                          {r.linkedDeductionId && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 text-[#1D4ED8] border border-blue-200 text-[11px] font-semibold">
                              แบ่งงวดร่วมกับ {r.linkedDeductionId}
                            </span>
                          )}
                        </div>
                      </td>
                      {!isReadOnly && (
                        <td className="py-3 px-5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmDelete({
                                type: 'loan_repayment',
                                id: r.repaymentId,
                                title: `ลบรายการชำระเงินกู้ ${r.repaymentId}`,
                                description: `ยืนยันการลบรายการชำระเงินกู้ ${formatCurrencyTHB(r.amount)} (สัญญา ${r.loanId})? ระบบจะคำนวณยอดหนี้คงเหลือและสถานะสัญญาใหม่อัตโนมัติ`,
                              })
                            }
                            className="inline-flex items-center justify-center p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                            title="ลบรายการชำระเงินกู้"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </section>

      {/* =================================================================
          MODAL 1: ENROLL / CONFIGURE DEPOSIT TERMS
         ================================================================= */}
      {showConfigModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg overflow-hidden shadow-xl my-auto">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="w-5 h-5 text-[#1D4ED8]" />
                <h3 className="text-base font-extrabold text-[#0F172A]">
                  {editingVehicle
                    ? 'ตั้งค่าเงื่อนไขเงินประกันรถร่วม'
                    : 'เปิดบัญชีเงินประกันให้รถร่วม'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowConfigModal(false)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              onSubmit={handleSubmitConfig}
              className="p-5 space-y-4 max-h-[82vh] overflow-y-auto"
            >
              {!editingVehicle && (
                <div className="p-3.5 rounded-lg bg-[#EFF6FF] border border-blue-200 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-bold text-[#1E40AF] flex items-center gap-1.5">
                      <Truck className="w-3.5 h-3.5" />
                      เลือกรถจากฐานข้อมูลกลาง (เมนูจัดการรถ) *
                    </label>
                    <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={includeCompanyFleet}
                        onChange={(e) => {
                          setIncludeCompanyFleet(e.target.checked);
                          setSelectedFleetId('');
                        }}
                        className="rounded border-slate-300"
                      />
                      แสดงรถบริษัท/รถเงินสดด้วย
                    </label>
                  </div>

                  {unenrolledFleetVehicles.length > 0 ? (
                    <select
                      value={selectedFleetId}
                      onChange={(e) => {
                        setSelectedFleetId(e.target.value);
                        setVFormError('');
                      }}
                      className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-blue-200 rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
                      required
                    >
                      <option value="">
                        -- เลือกรถที่ยังไม่เปิดบัญชีเงินประกัน ({unenrolledFleetVehicles.length}{' '}
                        คัน) --
                      </option>
                      {unenrolledFleetVehicles.map((fv) => (
                        <option key={fv.id} value={fv.id}>
                          {fv.plateNumber}
                          {fv.province ? ` ${fv.province}` : ''} —{' '}
                          {fv.driverName || 'ยังไม่ระบุคนขับ'}
                          {fv.ownershipType === 'hired'
                            ? ' [รถร่วม]'
                            : fv.ownershipType === 'cash'
                              ? ' [รถเงินสด]'
                              : ' [รถบริษัท]'}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <div className="p-3 rounded-lg bg-white border border-blue-100 text-xs text-slate-600 space-y-2">
                      <p>
                        รถร่วมทั้งหมดในเมนู "จัดการรถ" เปิดบัญชีเงินประกันครบแล้ว หรือยังไม่ได้เพิ่มรถร่วมใหม่ในระบบ
                      </p>
                      {onNavigateToFleet && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowConfigModal(false);
                            onNavigateToFleet();
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1D4ED8] text-white font-bold text-xs hover:bg-[#1E40AF] cursor-pointer"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>ไปเพิ่มรถใหม่ที่เมนูจัดการรถ</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {selectedFleetVehicle && (
                <div className="p-3.5 rounded-lg bg-[#F8FAFC] border border-slate-200 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wide">
                      ข้อมูลรถจากฐานข้อมูลกลาง (อ่านอย่างเดียว)
                    </span>
                    {onNavigateToFleet && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowConfigModal(false);
                          onNavigateToFleet();
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-[#1D4ED8] hover:underline cursor-pointer"
                      >
                        <ExternalLink className="w-3 h-3" />
                        <span>แก้ไขข้อมูลรถที่เมนูจัดการรถ</span>
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-xs">
                    <div>
                      <span className="text-slate-500">ทะเบียนรถ: </span>
                      <strong className="text-[#0F172A]">
                        {selectedFleetVehicle.plateNumber}
                        {selectedFleetVehicle.province ? ` ${selectedFleetVehicle.province}` : ''}
                      </strong>
                    </div>
                    <div>
                      <span className="text-slate-500">ประเภท: </span>
                      <strong className="text-[#0F172A]">
                        {selectedFleetVehicle.ownershipType === 'hired'
                          ? 'รถร่วม'
                          : selectedFleetVehicle.ownershipType === 'cash'
                            ? 'รถเงินสด'
                            : 'รถบริษัท'}
                      </strong>
                    </div>
                    <div>
                      <span className="text-slate-500">พนักงานขับรถ: </span>
                      <strong className="text-[#0F172A]">
                        {selectedFleetVehicle.driverName || 'ยังไม่ระบุ'}
                      </strong>
                    </div>
                    <div className="tabular-nums">
                      <span className="text-slate-500">เบอร์โทร: </span>
                      <strong className="text-[#0F172A]">
                        {selectedFleetVehicle.driverPhone || '-'}
                      </strong>
                    </div>
                  </div>
                </div>
              )}

              {vFormError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs font-semibold text-[#DC2626] flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{vFormError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    รหัสกองทุนเงินประกัน *
                  </label>
                  <input
                    type="text"
                    value={vCode}
                    onChange={(e) => setVCode(e.target.value)}
                    disabled={!!editingVehicle}
                    placeholder="V018"
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#1D4ED8] disabled:bg-slate-100 disabled:text-slate-500"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    วันที่เริ่มสะสมเงินประกัน
                  </label>
                  <input
                    type="date"
                    value={vStartDate}
                    onChange={(e) => setVStartDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#1D4ED8] tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    อัตราหักสะสมต่อเดือน (บาท) *
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="100"
                    value={vMonthly}
                    onChange={(e) => setVMonthly(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#1D4ED8] tabular-nums"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    วงเงินสะสมเป้าหมาย (บาท) *
                  </label>
                  <input
                    type="number"
                    min="1"
                    step="500"
                    value={vTarget}
                    onChange={(e) => setVTarget(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#1D4ED8] tabular-nums"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  สถานะกองทุน
                </label>
                <select
                  value={vStatus}
                  onChange={(e) => setVStatus(e.target.value as PartnerDepositStatus)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                >
                  <option value="กำลังหักเงิน">กำลังหักเงิน</option>
                  <option value="ครบกำหนดหักแล้ว">ครบกำหนดหักแล้ว</option>
                  <option value="หยุดวิ่งงาน">หยุดวิ่งงาน</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  หมายเหตุเงินประกัน
                </label>
                <textarea
                  rows={2}
                  value={vNotes}
                  onChange={(e) => setVNotes(e.target.value)}
                  placeholder="เงื่อนไขเพิ่มเติมเฉพาะเรื่องเงินประกัน..."
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>

              <div className="pt-2 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowConfigModal(false)}
                  className="px-4 py-2 text-sm font-semibold text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={!editingVehicle && !selectedFleetId}
                  className="px-4 py-2 text-sm font-bold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg cursor-pointer disabled:opacity-40"
                >
                  {editingVehicle ? 'บันทึกเงื่อนไขเงินประกัน' : 'เปิดบัญชีเงินประกัน'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =================================================================
          MODAL 2: UNIFIED PERIODIC DEDUCTION (LOAN FIRST -> DEPOSIT OVERFLOW)
         ================================================================= */}
      {deductionTarget && liveAllocation && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg overflow-hidden shadow-xl my-auto">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                {liveAllocation.hasActiveLoan ? (
                  <Banknote className="w-5 h-5 text-amber-600" />
                ) : (
                  <ArrowDownLeft className="w-5 h-5 text-[#16A34A]" />
                )}
                <h3 className="text-base font-extrabold text-[#0F172A]">
                  {liveAllocation.hasActiveLoan
                    ? 'บันทึกหักเงินประจำงวด (จัดสรรตัดเงินกู้ก่อน)'
                    : 'บันทึกการหักเงินประกันสะสม'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDeductionTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              onSubmit={handleSubmitDeduction}
              className="p-5 space-y-4 max-h-[82vh] overflow-y-auto"
            >
              {/* Vehicle Financial Context Card */}
              <div className="p-3.5 rounded-lg bg-[#F8FAFC] border border-slate-200 text-xs space-y-1.5 tabular-nums">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-extrabold text-sm text-[#0F172A]">
                    {deductionTarget.licensePlate} ({deductionTarget.vehicleId})
                  </div>
                  <span className="text-slate-500">
                    คนขับ: <strong className="text-[#0F172A]">{deductionTarget.driverName || '-'}</strong>
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200">
                  <div
                    className={`p-2 rounded-lg border ${
                      liveAllocation.hasActiveLoan
                        ? 'bg-amber-50 border-amber-200'
                        : 'bg-white border-slate-200/80'
                    }`}
                  >
                    <span className="text-[11px] text-slate-500 block">1. เงินกู้บริษัทคงเหลือ</span>
                    <span
                      className={`text-sm font-extrabold ${
                        liveAllocation.hasActiveLoan ? 'text-amber-700' : 'text-emerald-700'
                      }`}
                    >
                      {liveAllocation.hasActiveLoan
                        ? formatCurrencyTHB(deductionTarget.remainingLoanBalance)
                        : 'ไม่มีหนี้ค้าง (฿0)'}
                    </span>
                  </div>
                  <div className="p-2 rounded-lg bg-white border border-slate-200/80">
                    <span className="text-[11px] text-slate-500 block">2. เงินประกันสะสมปัจจุบัน</span>
                    <span className="text-sm font-extrabold text-[#0F172A]">
                      {formatCurrencyTHB(deductionTarget.currentBalance)}{' '}
                      <span className="text-[11px] font-medium text-slate-400">
                        / {formatCurrencyTHB(deductionTarget.targetAmount)}
                      </span>
                    </span>
                  </div>
                </div>
              </div>

              {dFormError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs font-semibold text-[#DC2626] flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{dFormError}</span>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    งวดเดือน/ปี *
                  </label>
                  <input
                    type="text"
                    value={dMonthYear}
                    onChange={(e) => setDMonthYear(e.target.value)}
                    placeholder="11/2026"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#1D4ED8] tabular-nums"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    วันที่บันทึก *
                  </label>
                  <input
                    type="date"
                    value={dDate}
                    onChange={(e) => setDDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#1D4ED8] tabular-nums"
                    required
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="block text-xs font-bold text-slate-700">
                    จำนวนเงินหักงวดนี้ (บาท) *
                  </label>
                  <div className="flex items-center gap-2">
                    {liveAllocation.hasActiveLoan && (
                      <button
                        type="button"
                        onClick={() => setDAmount(String(deductionTarget.remainingLoanBalance))}
                        className="text-[11px] font-semibold text-amber-700 hover:underline cursor-pointer tabular-nums"
                      >
                        ปิดยอดกู้พอดี ({formatCurrencyTHB(deductionTarget.remainingLoanBalance)})
                      </button>
                    )}
                    {!liveAllocation.hasActiveLoan &&
                      deductionTarget.remainingAmount > 0 &&
                      deductionTarget.remainingAmount < deductionTarget.monthlyDeduction && (
                        <button
                          type="button"
                          onClick={() => setDAmount(String(deductionTarget.remainingAmount))}
                          className="text-[11px] font-semibold text-[#1D4ED8] hover:underline cursor-pointer tabular-nums"
                        >
                          ครบเป้าพอดี ({formatCurrencyTHB(deductionTarget.remainingAmount)})
                        </button>
                      )}
                  </div>
                </div>
                <input
                  type="number"
                  min="1"
                  step="any"
                  value={dAmount}
                  onChange={(e) => {
                    setDAmount(e.target.value);
                    setDFormError('');
                  }}
                  className="w-full px-3 py-2.5 text-base font-bold bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#1D4ED8] tabular-nums"
                  required
                />
              </div>

              {/* OVERFLOW CHOICE SELECTOR (shown every time entered amount > remaining loan balance) */}
              {liveAllocation.isOverflow && (
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 space-y-2.5">
                  <div className="flex items-start gap-2 text-xs font-bold text-amber-950">
                    <GitBranch className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <span>
                      ยอดหักมากกว่าเงินกู้คงเหลือ ({formatCurrencyTHB(liveAllocation.totalRemainingLoanBefore)}) — กรุณาเลือกรูปแบบจัดการส่วนต่างงวดนี้
                    </span>
                  </div>
                  <div className="space-y-2">
                    <label
                      className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition-colors ${
                        dOverflowMode === 'split_to_deposit'
                          ? 'bg-white border-[#2563EB] ring-1 ring-[#2563EB]'
                          : 'bg-white/70 border-amber-200 hover:bg-white'
                      }`}
                    >
                      <input
                        type="radio"
                        name="overflowMode"
                        checked={dOverflowMode === 'split_to_deposit'}
                        onChange={() => setDOverflowMode('split_to_deposit')}
                        className="mt-0.5"
                      />
                      <div className="text-xs leading-relaxed tabular-nums">
                        <div className="font-bold text-[#0F172A]">
                          แบ่งยอดอัตโนมัติ (แนะนำ)
                        </div>
                        <div className="text-slate-600">
                          หักปิดเงินกู้ทั้งหมด{' '}
                          <strong className="text-amber-700">
                            {formatCurrencyTHB(liveAllocation.totalRemainingLoanBefore)}
                          </strong>{' '}
                          + นำส่วนต่าง{' '}
                          <strong className="text-emerald-700">
                            {formatCurrencyTHB(
                              round2(
                                (Number(dAmount) || 0) - liveAllocation.totalRemainingLoanBefore
                              )
                            )}
                          </strong>{' '}
                          เข้าสมทบเงินประกันในงวดนี้ทันที
                        </div>
                      </div>
                    </label>

                    <label
                      className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition-colors ${
                        dOverflowMode === 'loan_only'
                          ? 'bg-white border-amber-600 ring-1 ring-amber-600'
                          : 'bg-white/70 border-amber-200 hover:bg-white'
                      }`}
                    >
                      <input
                        type="radio"
                        name="overflowMode"
                        checked={dOverflowMode === 'loan_only'}
                        onChange={() => setDOverflowMode('loan_only')}
                        className="mt-0.5"
                      />
                      <div className="text-xs leading-relaxed tabular-nums">
                        <div className="font-bold text-[#0F172A]">
                          หักปิดเฉพาะยอดเงินกู้ก่อน (ยังไม่หักเข้าประกันงวดนี้)
                        </div>
                        <div className="text-slate-600">
                          ปรับยอดหักจริงงวดนี้เป็น{' '}
                          <strong className="text-amber-700">
                            {formatCurrencyTHB(liveAllocation.totalRemainingLoanBefore)}
                          </strong>{' '}
                          เพื่อปิดหนี้ให้ครบ แล้วเริ่มหักเงินประกันต่อในงวดถัดไป
                        </div>
                      </div>
                    </label>
                  </div>
                </div>
              )}

              {/* LIVE WATERFALL ALLOCATION BREAKDOWN PREVIEW */}
              {(Number(dAmount) || 0) > 0 && (
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2 text-xs tabular-nums">
                  <div className="flex items-center justify-between font-bold text-[#0F172A]">
                    <span>สรุปการจัดสรรยอดหักงวดนี้</span>
                    <span>ยอดหักจริงรวม {formatCurrencyTHB(liveAllocation.effectiveTotalDeducted)}</span>
                  </div>

                  {liveAllocation.loanAllocations.length > 0 && (
                    <div className="space-y-1.5 pt-1.5 border-t border-slate-200">
                      <div className="text-[11px] font-bold text-amber-800">
                        1. ตัดชำระเงินกู้ยืมบริษัท (เรียงสัญญาเก่าสุดก่อน)
                      </div>
                      {liveAllocation.loanAllocations.map((alloc) => (
                        <div
                          key={alloc.loanId}
                          className="flex items-center justify-between gap-2 bg-white px-2.5 py-1.5 rounded-lg border border-amber-200/80"
                        >
                          <div className="min-w-0">
                            <span className="font-mono font-bold text-amber-800">
                              {alloc.loanId}
                            </span>
                            <span className="text-slate-500 ml-1.5 truncate">{alloc.reason}</span>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="font-bold text-amber-700">
                              -{formatCurrencyTHB(alloc.amountToPay)}
                            </span>
                            <ArrowRight className="w-3 h-3 text-slate-400" />
                            {alloc.willCloseLoan ? (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-bold text-[10px] border border-emerald-200">
                                ชำระครบ!
                              </span>
                            ) : (
                              <span className="text-slate-500">
                                เหลือ {formatCurrencyTHB(alloc.remainingAfter)}
                              </span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="flex items-center justify-between pt-1.5 border-t border-slate-200">
                    <span className="font-semibold text-slate-600">
                      {liveAllocation.hasActiveLoan ? '2. นำเข้าสมทบกองทุนเงินประกัน:' : 'นำเข้าสมทบกองทุนเงินประกัน:'}
                    </span>
                    <span
                      className={`font-extrabold ${
                        liveAllocation.depositAmount > 0 ? 'text-emerald-700' : 'text-slate-400'
                      }`}
                    >
                      +{formatCurrencyTHB(liveAllocation.depositAmount)}
                    </span>
                  </div>

                  {liveAllocation.willCompleteDepositTarget && (
                    <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0 mt-0.5" />
                      <span>
                        หลังบันทึก เงินประกันสะสมสุทธิจะเป็น{' '}
                        <strong>{formatCurrencyTHB(liveAllocation.projectedDepositBalance)}</strong>{' '}
                        ครบตามเป้าหมายแล้ว ระบบจะปรับสถานะเป็น{' '}
                        <strong>"ครบกำหนดหักแล้ว"</strong> อัตโนมัติ
                      </span>
                    </div>
                  )}
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">หมายเหตุ</label>
                <input
                  type="text"
                  value={dNotes}
                  onChange={(e) => setDNotes(e.target.value)}
                  placeholder="เช่น หักจากค่ารอบวิ่งงวดปลายเดือน"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>

              <div className="pt-2 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDeductionTarget(null)}
                  className="px-4 py-2 text-sm font-semibold text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  className={`px-4 py-2 text-sm font-bold text-white rounded-lg cursor-pointer ${
                    liveAllocation.totalLoanPaid > 0
                      ? 'bg-amber-600 hover:bg-amber-700'
                      : 'bg-[#16A34A] hover:bg-emerald-700'
                  }`}
                >
                  {liveAllocation.totalLoanPaid > 0 && liveAllocation.depositAmount > 0
                    ? 'ยืนยันปิดเงินกู้ + สมทบประกัน'
                    : liveAllocation.totalLoanPaid > 0
                      ? 'ยืนยันหักชำระเงินกู้'
                      : 'บันทึกยอดหักสะสม'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =================================================================
          MODAL 3: RECORD EMERGENCY WITHDRAWAL
         ================================================================= */}
      {withdrawalTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md overflow-hidden shadow-xl my-auto">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ArrowUpRight className="w-5 h-5 text-[#DC2626]" />
                <h3 className="text-base font-extrabold text-[#0F172A]">
                  บันทึกการเบิกจ่ายเงินประกัน
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setWithdrawalTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              onSubmit={handleSubmitWithdrawal}
              className="p-5 space-y-4 max-h-[82vh] overflow-y-auto"
            >
              <div className="p-3.5 rounded-lg bg-[#F8FAFC] border border-slate-200 text-xs space-y-1 tabular-nums">
                <div className="font-extrabold text-sm text-[#0F172A]">
                  {withdrawalTarget.licensePlate} ({withdrawalTarget.vehicleId})
                </div>
                <div className="text-slate-600">คนขับ: {withdrawalTarget.driverName || '-'}</div>
                <div className="flex items-center justify-between pt-1.5 border-t border-slate-200 mt-1.5">
                  <span className="text-slate-500">ยอดเงินประกันที่เบิกได้สูงสุด:</span>
                  <span className="font-extrabold text-[#1D4ED8] text-sm">
                    {formatCurrencyTHB(withdrawalTarget.currentBalance)}
                  </span>
                </div>
              </div>

              {wFormError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs font-semibold text-[#DC2626] flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{wFormError}</span>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    รหัสรายการเบิก *
                  </label>
                  <input
                    type="text"
                    value={wId}
                    onChange={(e) => setWId(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    วันที่เบิก *
                  </label>
                  <input
                    type="date"
                    value={wDate}
                    onChange={(e) => setWDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#1D4ED8] tabular-nums"
                    required
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-bold text-slate-700">
                    จำนวนเงินที่เบิก (บาท) *
                  </label>
                  <button
                    type="button"
                    onClick={() => setWAmount(String(withdrawalTarget.currentBalance))}
                    className="text-[11px] font-semibold text-[#1D4ED8] hover:underline cursor-pointer tabular-nums"
                  >
                    เบิกเต็มจำนวน ({formatCurrencyTHB(withdrawalTarget.currentBalance)})
                  </button>
                </div>
                <input
                  type="number"
                  min="1"
                  max={withdrawalTarget.currentBalance}
                  step="any"
                  value={wAmount}
                  onChange={(e) => setWAmount(e.target.value)}
                  placeholder="ระบุจำนวนเงินที่ต้องการเบิก"
                  className="w-full px-3 py-2 text-sm font-bold bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#1D4ED8] tabular-nums"
                  required
                />
              </div>

              {withdrawalAmountNum > 0 && (
                <div
                  className={`p-3 rounded-lg border text-xs space-y-1 tabular-nums ${
                    withdrawalAmountNum > withdrawalTarget.currentBalance
                      ? 'bg-red-50 border-red-200 text-[#DC2626]'
                      : 'bg-amber-50/70 border-amber-200 text-amber-900'
                  }`}
                >
                  {withdrawalAmountNum > withdrawalTarget.currentBalance ? (
                    <div className="font-bold">
                      ยอดเบิกเกินเงินประกันคงเหลืออยู่{' '}
                      {formatCurrencyTHB(withdrawalAmountNum - withdrawalTarget.currentBalance)}
                    </div>
                  ) : (
                    <>
                      <div className="flex justify-between">
                        <span>ยอดเงินประกันคงเหลือหลังเบิก:</span>
                        <strong>{formatCurrencyTHB(withdrawalRemainingBalance)}</strong>
                      </div>
                      <div className="flex justify-between">
                        <span>ยอดที่ต้องหักเพิ่มเพื่อให้ครบเป้าหมายใหม่:</span>
                        <strong>{formatCurrencyTHB(withdrawalNewShortfall)}</strong>
                      </div>
                      {withdrawalWillResumeDeduction && (
                        <div className="pt-1 border-t border-amber-200/80 flex items-start gap-1.5 text-amber-950 font-semibold">
                          <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#D97706]" />
                          <span>
                            ยอดคงเหลือจะต่ำกว่าเป้าหมาย ระบบจะปรับสถานะกลับเป็น "กำลังหักเงิน" อัตโนมัติ
                          </span>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  สาเหตุที่เบิก *
                </label>
                <input
                  type="text"
                  value={wReason}
                  onChange={(e) => setWReason(e.target.value)}
                  placeholder="ระบุสาเหตุการเบิก เช่น ค่าซ่อมบำรุง / ยางแตก"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                  required
                />
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {WITHDRAWAL_REASON_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setWReason(preset)}
                      className="text-[11px] font-medium px-2 py-1 rounded border border-slate-200 bg-[#F8FAFC] text-slate-600 hover:border-blue-300 hover:text-[#1D4ED8] cursor-pointer"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  หมายเหตุเพิ่มเติม
                </label>
                <input
                  type="text"
                  value={wNotes}
                  onChange={(e) => setWNotes(e.target.value)}
                  placeholder="เลขที่บิลอู่ซ่อม หรือรายละเอียดการโอน..."
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>

              <div className="pt-2 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setWithdrawalTarget(null)}
                  className="px-4 py-2 text-sm font-semibold text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={withdrawalAmountNum > withdrawalTarget.currentBalance}
                  className="px-4 py-2 text-sm font-bold text-white bg-[#DC2626] hover:bg-red-700 rounded-lg cursor-pointer disabled:opacity-40"
                >
                  ยืนยันการเบิกจ่าย
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =================================================================
          MODAL 4: RECORD / EDIT COMPANY LOAN FOR PARTNER VEHICLE
         ================================================================= */}
      {showLoanModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg overflow-hidden shadow-xl my-auto">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Banknote className="w-5 h-5 text-amber-600" />
                <h3 className="text-base font-extrabold text-[#0F172A]">
                  {editingLoan ? `แก้ไขสัญญาเงินกู้ ${editingLoan.loanId}` : 'บันทึกเงินกู้ยืมบริษัท (รถร่วม)'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowLoanModal(false)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              onSubmit={handleSubmitLoan}
              className="p-5 space-y-4 max-h-[82vh] overflow-y-auto"
            >
              {lFormError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs font-semibold text-[#DC2626] flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{lFormError}</span>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  เลือกรถร่วมที่กู้ยืมเงิน *
                </label>
                <select
                  value={lVehicleId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setLVehicleId(nextId);
                    const matched = summaries.find((s) => s.vehicleId === nextId);
                    if (matched && !editingLoan) {
                      setLMonthlyInstallment(String(matched.monthlyDeduction || 2500));
                    }
                    setLFormError('');
                  }}
                  disabled={Boolean(editingLoan)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-[#0F172A] focus:outline-none focus:border-amber-500 disabled:bg-slate-100 disabled:text-slate-500"
                  required
                >
                  <option value="">-- เลือกรถร่วมในกองทุน --</option>
                  {summaries.map((v) => (
                    <option key={v.vehicleId} value={v.vehicleId}>
                      {v.vehicleId} — {v.licensePlate} ({v.driverName || 'ไม่ระบุคนขับ'})
                      {v.remainingLoanBalance > 0
                        ? ` [ค้างกู้อยู่ ${formatCurrencyTHB(v.remainingLoanBalance)}]`
                        : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    รหัสสัญญาเงินกู้ *
                  </label>
                  <input
                    type="text"
                    value={lId}
                    onChange={(e) => setLId(e.target.value)}
                    disabled={Boolean(editingLoan)}
                    placeholder="L0001"
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-amber-500 disabled:bg-slate-100 disabled:text-slate-500"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    วันที่กู้ยืม *
                  </label>
                  <input
                    type="date"
                    value={lDate}
                    onChange={(e) => setLDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-amber-500 tabular-nums"
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    จำนวนเงินต้นที่กู้ (บาท) *
                  </label>
                  <input
                    type="number"
                    min="1"
                    step="any"
                    value={lPrincipal}
                    onChange={(e) => {
                      setLPrincipal(e.target.value);
                      setLFormError('');
                    }}
                    placeholder="เช่น 10000"
                    className="w-full px-3 py-2 text-sm font-bold bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-amber-500 tabular-nums"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    ยอดหักแนะนำต่องวด (บาท)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="100"
                    value={lMonthlyInstallment}
                    onChange={(e) => setLMonthlyInstallment(e.target.value)}
                    placeholder="ค่าเริ่มต้นตามอัตราหัก/เดือน"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-amber-500 tabular-nums"
                  />
                </div>
              </div>

              {/* Interest / Total Repayable Mode */}
              <div className="space-y-2">
                <label className="block text-xs font-bold text-slate-700">
                  เงื่อนไขดอกเบี้ย / ยอดคืนรวม
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 bg-slate-100 p-1 rounded-xl text-[11px] font-semibold">
                  {(
                    [
                      { id: 'none', label: 'ไม่มีดอกเบี้ย' },
                      { id: 'amount', label: 'ดอกเบี้ย (บาท)' },
                      { id: 'percent', label: 'ดอกเบี้ย (%)' },
                      { id: 'total', label: 'กรอกยอดคืนรวม' },
                    ] as const
                  ).map((mode) => (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => {
                        setLInterestMode(mode.id);
                        setLInterestValue('');
                        setLFormError('');
                      }}
                      className={`py-1.5 px-2 rounded-lg transition-colors cursor-pointer ${
                        lInterestMode === mode.id
                          ? 'bg-white text-amber-800 shadow-xs'
                          : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>

                {lInterestMode !== 'none' && (
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={lInterestValue}
                    onChange={(e) => {
                      setLInterestValue(e.target.value);
                      setLFormError('');
                    }}
                    placeholder={
                      lInterestMode === 'amount'
                        ? 'ระบุยอดดอกเบี้ยรวมเป็นบาท เช่น 500'
                        : lInterestMode === 'percent'
                          ? 'ระบุอัตราดอกเบี้ย (%) เช่น 5'
                          : 'ระบุยอดที่ต้องคืนรวมทั้งหมด (เงินต้น + ดอกเบี้ย)'
                    }
                    className="w-full px-3 py-2 text-sm font-semibold bg-white border border-amber-200 rounded-lg focus:outline-none focus:border-amber-500 tabular-nums"
                  />
                )}

                {/* Live Loan Summary Preview */}
                <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200/80 grid grid-cols-3 gap-2 text-xs tabular-nums">
                  <div>
                    <span className="text-[11px] text-amber-800/80 block">เงินต้น</span>
                    <strong className="text-[#0F172A]">
                      {formatCurrencyTHB(computedLoanNumbers.principal)}
                    </strong>
                  </div>
                  <div>
                    <span className="text-[11px] text-amber-800/80 block">
                      ดอกเบี้ย
                      {computedLoanNumbers.effectiveRatePct > 0
                        ? ` (${computedLoanNumbers.effectiveRatePct}%)`
                        : ''}
                    </span>
                    <strong className="text-amber-700">
                      +{formatCurrencyTHB(computedLoanNumbers.interest)}
                    </strong>
                  </div>
                  <div className="text-right">
                    <span className="text-[11px] text-amber-800/80 block">ยอดต้องคืนรวม</span>
                    <strong className="text-sm text-amber-800">
                      {formatCurrencyTHB(computedLoanNumbers.totalRepayable)}
                    </strong>
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  เหตุผลการกู้ยืม *
                </label>
                <input
                  type="text"
                  value={lReason}
                  onChange={(e) => setLReason(e.target.value)}
                  placeholder="ระบุเหตุผลการกู้ เช่น ซ่อมบำรุงรถใหญ่, ต่อประกัน"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-amber-500"
                  required
                />
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {LOAN_REASON_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setLReason(preset)}
                      className="text-[11px] font-medium px-2 py-1 rounded border border-slate-200 bg-[#F8FAFC] text-slate-600 hover:border-amber-300 hover:text-amber-800 cursor-pointer"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              {editingLoan && (
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    สถานะสัญญา
                  </label>
                  <select
                    value={lStatus}
                    onChange={(e) => setLStatus(e.target.value as PartnerCompanyLoanStatus)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-amber-500"
                  >
                    <option value="กำลังผ่อนชำระ">กำลังผ่อนชำระ</option>
                    <option value="ชำระครบแล้ว">ชำระครบแล้ว</option>
                    <option value="ยกเลิก">ยกเลิกสัญญา</option>
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  หมายเหตุเพิ่มเติม
                </label>
                <input
                  type="text"
                  value={lNotes}
                  onChange={(e) => setLNotes(e.target.value)}
                  placeholder="เลขที่เอกสารอนุมัติ หรือรายละเอียดการโอนเงินกู้..."
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-amber-500"
                />
              </div>

              <div className="pt-2 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowLoanModal(false)}
                  className="px-4 py-2 text-sm font-semibold text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-sm font-bold text-white bg-amber-600 hover:bg-amber-700 rounded-lg cursor-pointer"
                >
                  {editingLoan ? 'บันทึกการแก้ไขสัญญา' : 'บันทึกสัญญาเงินกู้'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =================================================================
          MODAL 5: CONFIRM DELETE MODAL
         ================================================================= */}
      {confirmDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-sm overflow-hidden shadow-xl p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-lg bg-red-50 border border-red-200 text-[#DC2626] flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-extrabold text-[#0F172A]">{confirmDelete.title}</h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  {confirmDelete.description}
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="px-3.5 py-2 text-xs sm:text-sm font-semibold text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteAction}
                className="px-3.5 py-2 text-xs sm:text-sm font-bold text-white bg-[#DC2626] hover:bg-red-700 rounded-lg cursor-pointer"
              >
                ยืนยันดำเนินการ
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
