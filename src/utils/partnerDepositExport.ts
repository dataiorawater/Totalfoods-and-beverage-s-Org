import * as XLSX from 'xlsx';
import {
  PartnerCompanyLoan,
  PartnerCompanyLoanStatus,
  PartnerCompanyLoanSummary,
  PartnerDepositVehicle,
  PartnerDepositDeduction,
  PartnerDepositWithdrawal,
  PartnerDepositVehicleSummary,
  PartnerLoanOverflowMode,
  PartnerLoanRepayment,
} from '../types';

const roundCurrency = (val: number): number => Math.round((Number(val) || 0) * 100) / 100;

export const formatCurrencyTHB = (amount: number): string => {
  const num = Number.isFinite(amount) ? amount : 0;
  return `฿${num.toLocaleString('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
};

export const formatThaiDateBE = (dateStr?: string): string => {
  if (!dateStr) return '-';
  const clean = String(dateStr).trim();
  const match = clean.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    const yearBE = Number(match[1]) + 543;
    return `${match[3]}/${match[2]}/${yearBE}`;
  }
  const d = new Date(clean);
  if (!isNaN(d.getTime())) {
    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const yearBE = d.getFullYear() + 543;
    return `${day}/${month}/${yearBE}`;
  }
  return clean;
};

export const getTodayISODate = (): string => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

export const getCurrentMonthYear = (): string => {
  const now = new Date();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const y = now.getFullYear();
  return `${m}/${y}`;
};

export const getNextSequentialId = (
  prefix: string,
  existingIds: string[],
  padLength: number
): string => {
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`^${escaped}(\\d+)$`, 'i');
  let maxNum = 0;
  for (const id of existingIds) {
    const m = String(id || '').trim().match(re);
    if (m) {
      const n = parseInt(m[1], 10);
      if (!isNaN(n) && n > maxNum) maxNum = n;
    }
  }
  return `${prefix}${String(maxNum + 1).padStart(padLength, '0')}`;
};

export const computePartnerLoanSummaries = (
  loans: PartnerCompanyLoan[],
  loanRepayments: PartnerLoanRepayment[]
): PartnerCompanyLoanSummary[] => {
  const repaidByLoan = new Map<string, number>();
  for (const r of loanRepayments) {
    const key = r.loanId;
    repaidByLoan.set(key, roundCurrency((repaidByLoan.get(key) || 0) + (Number(r.amount) || 0)));
  }

  return loans
    .map((loan) => {
      const principalAmount = Math.max(0, roundCurrency(Number(loan.principalAmount) || 0));
      const interestAmount = Math.max(0, roundCurrency(Number(loan.interestAmount) || 0));
      const totalRepayable = Math.max(
        principalAmount,
        roundCurrency(Number(loan.totalRepayable) || principalAmount + interestAmount)
      );
      const totalRepaid = repaidByLoan.get(loan.loanId) || 0;
      const remainingBalance =
        loan.status === 'ยกเลิก' ? 0 : Math.max(0, roundCurrency(totalRepayable - totalRepaid));
      const repaymentPercentage =
        loan.status === 'ยกเลิก'
          ? 0
          : totalRepayable > 0
            ? Math.max(0, Math.min(100, Math.round((totalRepaid / totalRepayable) * 100)))
            : 100;
      const effectiveStatus: PartnerCompanyLoanStatus =
        loan.status === 'ยกเลิก'
          ? 'ยกเลิก'
          : remainingBalance <= 0.005
            ? 'ชำระครบแล้ว'
            : 'กำลังผ่อนชำระ';

      return {
        ...loan,
        principalAmount,
        interestAmount,
        totalRepayable,
        totalRepaid,
        remainingBalance,
        repaymentPercentage,
        effectiveStatus,
      };
    })
    .sort(
      (a, b) =>
        (a.loanDate || '').localeCompare(b.loanDate || '') ||
        a.loanId.localeCompare(b.loanId)
    );
};

export const computePartnerDepositSummaries = (
  vehicles: PartnerDepositVehicle[],
  deductions: PartnerDepositDeduction[],
  withdrawals: PartnerDepositWithdrawal[],
  loans: PartnerCompanyLoan[] = [],
  loanRepayments: PartnerLoanRepayment[] = []
): PartnerDepositVehicleSummary[] => {
  const dedByVehicle = new Map<string, number>();
  for (const d of deductions) {
    const key = d.vehicleId;
    dedByVehicle.set(key, roundCurrency((dedByVehicle.get(key) || 0) + (Number(d.amount) || 0)));
  }

  const wdByVehicle = new Map<string, number>();
  for (const w of withdrawals) {
    const key = w.vehicleId;
    wdByVehicle.set(key, roundCurrency((wdByVehicle.get(key) || 0) + (Number(w.amount) || 0)));
  }

  const allLoanSummaries = computePartnerLoanSummaries(loans, loanRepayments);
  const loansByVehicle = new Map<string, PartnerCompanyLoanSummary[]>();
  for (const ls of allLoanSummaries) {
    const arr = loansByVehicle.get(ls.vehicleId) || [];
    arr.push(ls);
    loansByVehicle.set(ls.vehicleId, arr);
  }

  return vehicles.map((v) => {
    const totalDeductions = dedByVehicle.get(v.vehicleId) || 0;
    const totalWithdrawals = wdByVehicle.get(v.vehicleId) || 0;
    const currentBalance = roundCurrency(totalDeductions - totalWithdrawals);
    const target = Number(v.targetAmount) || 0;
    const remainingAmount = Math.max(0, roundCurrency(target - currentBalance));
    const deductionPercentage =
      target > 0
        ? Math.max(0, Math.min(100, Math.round((currentBalance / target) * 100)))
        : 100;

    const vehicleLoans = loansByVehicle.get(v.vehicleId) || [];
    const nonCancelledLoans = vehicleLoans.filter((l) => l.effectiveStatus !== 'ยกเลิก');
    const activeLoans = nonCancelledLoans.filter(
      (l) => l.effectiveStatus === 'กำลังผ่อนชำระ' && l.remainingBalance > 0.005
    );
    const totalLoanPrincipal = roundCurrency(
      nonCancelledLoans.reduce((sum, l) => sum + l.principalAmount, 0)
    );
    const totalLoanInterest = roundCurrency(
      nonCancelledLoans.reduce((sum, l) => sum + l.interestAmount, 0)
    );
    const totalLoanRepayable = roundCurrency(
      nonCancelledLoans.reduce((sum, l) => sum + l.totalRepayable, 0)
    );
    const totalLoanRepaid = roundCurrency(
      nonCancelledLoans.reduce((sum, l) => sum + l.totalRepaid, 0)
    );
    const remainingLoanBalance = roundCurrency(
      activeLoans.reduce((sum, l) => sum + l.remainingBalance, 0)
    );
    const loanRepaymentPercentage =
      totalLoanRepayable > 0
        ? Math.max(0, Math.min(100, Math.round((totalLoanRepaid / totalLoanRepayable) * 100)))
        : 0;

    return {
      ...v,
      totalDeductions,
      totalWithdrawals,
      currentBalance,
      remainingAmount,
      deductionPercentage,
      loans: vehicleLoans,
      activeLoansCount: activeLoans.length,
      totalLoanPrincipal,
      totalLoanInterest,
      totalLoanRepayable,
      totalLoanRepaid,
      remainingLoanBalance,
      loanRepaymentPercentage,
    };
  });
};

export interface LoanAllocationItem {
  loanId: string;
  loanDate: string;
  reason: string;
  remainingBefore: number;
  amountToPay: number;
  remainingAfter: number;
  willCloseLoan: boolean;
}

export interface PeriodicDeductionAllocation {
  hasActiveLoan: boolean;
  totalRemainingLoanBefore: number;
  isOverflow: boolean;
  effectiveTotalDeducted: number;
  loanAllocations: LoanAllocationItem[];
  totalLoanPaid: number;
  depositAmount: number;
  remainingLoanAfter: number;
  projectedDepositBalance: number;
  willCompleteDepositTarget: boolean;
}

export const calculatePeriodicDeductionAllocation = (
  vehicleSummary: PartnerDepositVehicleSummary,
  enteredAmount: number,
  overflowMode: PartnerLoanOverflowMode
): PeriodicDeductionAllocation => {
  const safeEntered = Math.max(0, roundCurrency(Number(enteredAmount) || 0));
  const activeLoans = (vehicleSummary.loans || []).filter(
    (l) => l.effectiveStatus === 'กำลังผ่อนชำระ' && l.remainingBalance > 0.005
  );
  const totalRemainingLoanBefore = roundCurrency(
    activeLoans.reduce((s, l) => s + l.remainingBalance, 0)
  );
  const hasActiveLoan = totalRemainingLoanBefore > 0.005;
  const isOverflow = hasActiveLoan && safeEntered > totalRemainingLoanBefore + 0.005;

  const effectiveTotalDeducted =
    isOverflow && overflowMode === 'loan_only' ? totalRemainingLoanBefore : safeEntered;

  let leftover = effectiveTotalDeducted;
  const loanAllocations: LoanAllocationItem[] = [];

  for (const loan of activeLoans) {
    if (leftover <= 0.005) break;
    const pay = roundCurrency(Math.min(leftover, loan.remainingBalance));
    if (pay <= 0) continue;
    const remAfter = Math.max(0, roundCurrency(loan.remainingBalance - pay));
    loanAllocations.push({
      loanId: loan.loanId,
      loanDate: loan.loanDate,
      reason: loan.reason,
      remainingBefore: loan.remainingBalance,
      amountToPay: pay,
      remainingAfter: remAfter,
      willCloseLoan: remAfter <= 0.005,
    });
    leftover = Math.max(0, roundCurrency(leftover - pay));
  }

  const totalLoanPaid = roundCurrency(loanAllocations.reduce((s, a) => s + a.amountToPay, 0));
  const depositAmount =
    hasActiveLoan && overflowMode === 'loan_only' ? 0 : Math.max(0, roundCurrency(leftover));
  const remainingLoanAfter = Math.max(0, roundCurrency(totalRemainingLoanBefore - totalLoanPaid));
  const projectedDepositBalance = roundCurrency(vehicleSummary.currentBalance + depositAmount);
  const willCompleteDepositTarget =
    depositAmount > 0 &&
    vehicleSummary.status === 'กำลังหักเงิน' &&
    vehicleSummary.targetAmount > 0 &&
    projectedDepositBalance >= vehicleSummary.targetAmount;

  return {
    hasActiveLoan,
    totalRemainingLoanBefore,
    isOverflow,
    effectiveTotalDeducted,
    loanAllocations,
    totalLoanPaid,
    depositAmount,
    remainingLoanAfter,
    projectedDepositBalance,
    willCompleteDepositTarget,
  };
};

// Safe DOM builder helper (no innerHTML injection)
const createEl = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  styles: Partial<CSSStyleDeclaration>,
  textOrChildren?: string | (HTMLElement | Text | null | undefined)[]
): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  Object.assign(node.style, styles);
  if (typeof textOrChildren === 'string') {
    node.textContent = textOrChildren;
  } else if (Array.isArray(textOrChildren)) {
    for (const child of textOrChildren) {
      if (child) node.appendChild(child);
    }
  }
  return node;
};

export interface PartnerDepositExportParams {
  vehicles: PartnerDepositVehicleSummary[];
  deductions: PartnerDepositDeduction[];
  withdrawals: PartnerDepositWithdrawal[];
  loans?: PartnerCompanyLoan[];
  loanRepayments?: PartnerLoanRepayment[];
  selectedVehicleId?: string; // 'ALL' or specific vehicleId
  organizationName?: string;
  preparedBy?: string;
}

export const exportPartnerDepositPdf = async ({
  vehicles,
  deductions,
  withdrawals,
  loans = [],
  loanRepayments = [],
  selectedVehicleId = 'ALL',
  organizationName = 'ระบบจัดการกองทุนเงินประกันและเงินกู้ยืมรถร่วมขนส่ง',
  preparedBy,
}: PartnerDepositExportParams): Promise<void> => {
  const isSingle = selectedVehicleId !== 'ALL';
  const targetVehicle = isSingle
    ? vehicles.find((v) => v.vehicleId === selectedVehicleId) || null
    : null;

  const scopedVehicles = targetVehicle ? [targetVehicle] : vehicles;
  const vehicleMap = new Map<string, PartnerDepositVehicleSummary>();
  vehicles.forEach((v) => vehicleMap.set(v.vehicleId, v));

  const scopedDeductions = (
    targetVehicle
      ? deductions.filter((d) => d.vehicleId === targetVehicle.vehicleId)
      : deductions
  )
    .slice()
    .sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.deductionId.localeCompare(a.deductionId));

  const scopedWithdrawals = (
    targetVehicle
      ? withdrawals.filter((w) => w.vehicleId === targetVehicle.vehicleId)
      : withdrawals
  )
    .slice()
    .sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.withdrawalId.localeCompare(a.withdrawalId));

  const allLoanSummaries = computePartnerLoanSummaries(loans, loanRepayments);
  const scopedLoans = (
    targetVehicle
      ? allLoanSummaries.filter((l) => l.vehicleId === targetVehicle.vehicleId)
      : allLoanSummaries
  )
    .slice()
    .sort((a, b) => (b.loanDate || '').localeCompare(a.loanDate || '') || b.loanId.localeCompare(a.loanId));

  const scopedLoanRepayments = (
    targetVehicle
      ? loanRepayments.filter((r) => r.vehicleId === targetVehicle.vehicleId)
      : loanRepayments
  )
    .slice()
    .sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.repaymentId.localeCompare(a.repaymentId));

  const totalDeductions = scopedDeductions.reduce((s, d) => s + (Number(d.amount) || 0), 0);
  const totalWithdrawals = scopedWithdrawals.reduce((s, w) => s + (Number(w.amount) || 0), 0);
  const netBalance = totalDeductions - totalWithdrawals;
  const activeScopedLoans = scopedLoans.filter((l) => l.effectiveStatus !== 'ยกเลิก');
  const totalLoanRepayable = activeScopedLoans.reduce((s, l) => s + l.totalRepayable, 0);
  const totalLoanRepaid = activeScopedLoans.reduce((s, l) => s + l.totalRepaid, 0);
  const totalLoanRemaining = activeScopedLoans.reduce((s, l) => s + l.remainingBalance, 0);
  const vehiclesWithActiveLoanCount = scopedVehicles.filter((v) => v.remainingLoanBalance > 0.005).length;

  const now = new Date();
  const printDateStr = `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear() + 543} เวลา ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')} น.`;

  // Build offscreen A4 container (794px = 210mm at 96dpi)
  const container = createEl('div', {
    position: 'fixed',
    left: '-10000px',
    top: '0',
    width: '794px',
    backgroundColor: '#FFFFFF',
    color: '#0F172A',
    padding: '34px 36px 42px 36px',
    boxSizing: 'border-box',
    fontFamily: "'Noto Sans Thai', 'Sarabun', 'Plus Jakarta Sans', sans-serif",
    fontSize: '12px',
    lineHeight: '1.5',
    zIndex: '-1',
  });

  // 1. Official Header
  const header = createEl(
    'div',
    {
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'flex-start',
      borderBottom: '2px solid #0F172A',
      paddingBottom: '14px',
      marginBottom: '16px',
    },
    [
      createEl('div', {}, [
        createEl(
          'div',
          { fontSize: '18px', fontWeight: '800', color: '#0F172A', letterSpacing: '-0.2px' },
          'รายงานสรุปกองทุนเงินประกันและเงินกู้ยืมรถร่วมขนส่ง'
        ),
        createEl(
          'div',
          { fontSize: '11.5px', color: '#475569', marginTop: '3px', fontWeight: '600' },
          organizationName
        ),
      ]),
      createEl('div', { textAlign: 'right', fontSize: '11px', color: '#475569' }, [
        createEl('div', { fontWeight: '700', color: '#0F172A' }, 'เอกสารรายงานทางการ'),
        createEl('div', { marginTop: '2px' }, `วันที่พิมพ์: ${printDateStr}`),
        preparedBy
          ? createEl('div', { marginTop: '2px' }, `ผู้จัดทำ: ${preparedBy}`)
          : null,
      ]),
    ]
  );
  container.appendChild(header);

  // 2. Scope Info Box
  const scopeBox = createEl(
    'div',
    {
      backgroundColor: '#F8FAFC',
      border: '1px solid #CBD5E1',
      borderRadius: '8px',
      padding: '12px 16px',
      marginBottom: '16px',
    },
    targetVehicle
      ? [
          createEl(
            'div',
            { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' },
            [
              createEl(
                'div',
                { fontSize: '14px', fontWeight: '800', color: '#0F172A' },
                `ทะเบียนรถร่วม: ${targetVehicle.licensePlate} (${targetVehicle.vehicleId})`
              ),
              createEl(
                'div',
                {
                  fontSize: '11px',
                  fontWeight: '700',
                  padding: '2px 10px',
                  borderRadius: '4px',
                  border: '1px solid #CBD5E1',
                  backgroundColor: '#FFFFFF',
                  color:
                    targetVehicle.remainingLoanBalance > 0.005
                      ? '#B45309'
                      : targetVehicle.status === 'ครบกำหนดหักแล้ว'
                        ? '#15803D'
                        : targetVehicle.status === 'หยุดวิ่งงาน'
                          ? '#B91C1C'
                          : '#1D4ED8',
                },
                targetVehicle.remainingLoanBalance > 0.005
                  ? `หักชำระเงินกู้ก่อน • ${targetVehicle.status}`
                  : `สถานะ: ${targetVehicle.status}`
              ),
            ]
          ),
          createEl(
            'div',
            {
              display: 'grid',
              gridTemplateColumns: '1fr 1fr 1fr',
              gap: '6px 10px',
              fontSize: '11px',
              color: '#334155',
            },
            [
              createEl('div', {}, `พนักงานขับรถ: ${targetVehicle.driverName || '-'}`),
              createEl('div', {}, `เบอร์โทรศัพท์: ${targetVehicle.phone || '-'}`),
              createEl('div', {}, `วันที่เริ่มสะสม: ${formatThaiDateBE(targetVehicle.startDate)}`),
              createEl('div', {}, `อัตราหัก/เดือน: ${formatCurrencyTHB(targetVehicle.monthlyDeduction)}`),
              createEl('div', {}, `วงเงินประกันเป้าหมาย: ${formatCurrencyTHB(targetVehicle.targetAmount)}`),
              createEl('div', {}, `ความคืบหน้าประกัน: ${targetVehicle.deductionPercentage}% (ขาด ${formatCurrencyTHB(targetVehicle.remainingAmount)})`),
              createEl('div', {}, `สัญญาเงินกู้ทั้งหมด: ${targetVehicle.loans.filter((l) => l.effectiveStatus !== 'ยกเลิก').length} ฉบับ (ค้าง ${targetVehicle.activeLoansCount})`),
              createEl('div', {}, `ชำระเงินกู้แล้ว: ${formatCurrencyTHB(targetVehicle.totalLoanRepaid)}`),
              createEl('div', { fontWeight: '700', color: targetVehicle.remainingLoanBalance > 0 ? '#B45309' : '#15803D' }, `เงินกู้คงเหลือ: ${formatCurrencyTHB(targetVehicle.remainingLoanBalance)}`),
            ]
          ),
        ]
      : [
          createEl(
            'div',
            { fontSize: '13.5px', fontWeight: '800', color: '#0F172A' },
            `ขอบเขตรายงาน: ภาพรวมรถร่วมทุกคัน (${scopedVehicles.length} คัน)`
          ),
          createEl(
            'div',
            { fontSize: '11px', color: '#475569', marginTop: '4px' },
            `กำลังหักเงิน ${scopedVehicles.filter((v) => v.status === 'กำลังหักเงิน').length} คัน  •  ครบกำหนดหักแล้ว ${scopedVehicles.filter((v) => v.status === 'ครบกำหนดหักแล้ว').length} คัน  •  หยุดวิ่งงาน ${scopedVehicles.filter((v) => v.status === 'หยุดวิ่งงาน').length} คัน  •  มีเงินกู้ค้างชำระ ${vehiclesWithActiveLoanCount} คัน`
          ),
        ]
  );
  container.appendChild(scopeBox);

  // 3. Four Financial Summary Boxes (Deposits + Company Loans)
  const summaryGrid = createEl(
    'div',
    {
      display: 'grid',
      gridTemplateColumns: '1fr 1fr 1fr 1fr',
      gap: '10px',
      marginBottom: '18px',
    },
    [
      createEl(
        'div',
        {
          border: '1px solid #BBF7D0',
          backgroundColor: '#F0FDF4',
          borderRadius: '8px',
          padding: '10px 12px',
        },
        [
          createEl('div', { fontSize: '10.5px', color: '#166534', fontWeight: '700' }, 'หักสมทบประกันรวม'),
          createEl(
            'div',
            { fontSize: '16px', fontWeight: '800', color: '#15803D', marginTop: '4px', fontVariantNumeric: 'tabular-nums' },
            formatCurrencyTHB(totalDeductions)
          ),
          createEl('div', { fontSize: '10px', color: '#166534', marginTop: '2px' }, `จำนวน ${scopedDeductions.length} รายการ`),
        ]
      ),
      createEl(
        'div',
        {
          border: '1px solid #FECACA',
          backgroundColor: '#FEF2F2',
          borderRadius: '8px',
          padding: '10px 12px',
        },
        [
          createEl('div', { fontSize: '10.5px', color: '#991B1B', fontWeight: '700' }, 'เบิกจ่ายประกันรวม'),
          createEl(
            'div',
            { fontSize: '16px', fontWeight: '800', color: '#DC2626', marginTop: '4px', fontVariantNumeric: 'tabular-nums' },
            formatCurrencyTHB(totalWithdrawals)
          ),
          createEl('div', { fontSize: '10px', color: '#991B1B', marginTop: '2px' }, `จำนวน ${scopedWithdrawals.length} รายการ`),
        ]
      ),
      createEl(
        'div',
        {
          border: '1px solid #BFDBFE',
          backgroundColor: '#EFF6FF',
          borderRadius: '8px',
          padding: '10px 12px',
        },
        [
          createEl('div', { fontSize: '10.5px', color: '#1E40AF', fontWeight: '700' }, 'เงินประกันคงเหลือสุทธิ'),
          createEl(
            'div',
            { fontSize: '16px', fontWeight: '800', color: '#1D4ED8', marginTop: '4px', fontVariantNumeric: 'tabular-nums' },
            formatCurrencyTHB(netBalance)
          ),
          createEl('div', { fontSize: '10px', color: '#1E40AF', marginTop: '2px' }, 'หักสะสม − เบิกจ่าย'),
        ]
      ),
      createEl(
        'div',
        {
          border: '1px solid #FDE68A',
          backgroundColor: '#FFFBEB',
          borderRadius: '8px',
          padding: '10px 12px',
        },
        [
          createEl('div', { fontSize: '10.5px', color: '#92400E', fontWeight: '700' }, 'เงินกู้ยืมคงเหลือรวม'),
          createEl(
            'div',
            { fontSize: '16px', fontWeight: '800', color: '#B45309', marginTop: '4px', fontVariantNumeric: 'tabular-nums' },
            formatCurrencyTHB(totalLoanRemaining)
          ),
          createEl(
            'div',
            { fontSize: '9.5px', color: '#92400E', marginTop: '2px' },
            `คืนแล้ว ${formatCurrencyTHB(totalLoanRepaid)} / ${formatCurrencyTHB(totalLoanRepayable)}`
          ),
        ]
      ),
    ]
  );
  container.appendChild(summaryGrid);

  // Table builder helper
  const buildTable = (
    title: string,
    accentColor: string,
    headers: { label: string; align?: 'left' | 'right' | 'center'; width?: string }[],
    rows: { cells: string[]; isTotal?: boolean }[],
    emptyText: string
  ) => {
    const section = createEl('div', { marginBottom: '18px' });
    section.appendChild(
      createEl(
        'div',
        {
          fontSize: '12.5px',
          fontWeight: '800',
          color: '#0F172A',
          marginBottom: '7px',
          borderLeft: `3px solid ${accentColor}`,
          paddingLeft: '8px',
        },
        title
      )
    );

    const table = createEl('table', {
      width: '100%',
      borderCollapse: 'collapse',
      fontSize: '10.5px',
      fontVariantNumeric: 'tabular-nums',
    });

    const thead = createEl('thead', {});
    const headTr = createEl('tr', { backgroundColor: '#F1F5F9' });
    headers.forEach((h) => {
      headTr.appendChild(
        createEl(
          'th',
          {
            border: '1px solid #CBD5E1',
            padding: '5px 6px',
            textAlign: h.align || 'left',
            fontWeight: '700',
            color: '#0F172A',
            width: h.width || 'auto',
          },
          h.label
        )
      );
    });
    thead.appendChild(headTr);
    table.appendChild(thead);

    const tbody = createEl('tbody', {});
    if (rows.length === 0) {
      const emptyTr = createEl('tr', {});
      const td = createEl(
        'td',
        {
          border: '1px solid #CBD5E1',
          padding: '10px',
          textAlign: 'center',
          color: '#64748B',
        },
        emptyText
      );
      td.colSpan = headers.length;
      emptyTr.appendChild(td);
      tbody.appendChild(emptyTr);
    } else {
      rows.forEach((r) => {
        const tr = createEl('tr', {
          backgroundColor: r.isTotal ? '#F8FAFC' : '#FFFFFF',
          fontWeight: r.isTotal ? '700' : '400',
        });
        r.cells.forEach((cellText, idx) => {
          const align = headers[idx]?.align || 'left';
          tr.appendChild(
            createEl(
              'td',
              {
                border: '1px solid #CBD5E1',
                padding: '5px 6px',
                textAlign: align,
                color: '#0F172A',
                wordBreak: 'break-word',
              },
              cellText
            )
          );
        });
        tbody.appendChild(tr);
      });
    }

    table.appendChild(tbody);
    section.appendChild(table);
    return section;
  };

  // 4. Overall Vehicle Summary Table (only when ALL vehicles selected)
  if (!targetVehicle && scopedVehicles.length > 0) {
    const vehicleRows: { cells: string[]; isTotal?: boolean }[] = scopedVehicles.map((v) => ({
      cells: [
        v.vehicleId,
        v.licensePlate,
        v.driverName || '-',
        formatCurrencyTHB(v.totalDeductions),
        formatCurrencyTHB(v.totalWithdrawals),
        formatCurrencyTHB(v.currentBalance),
        formatCurrencyTHB(v.remainingLoanBalance),
        v.remainingLoanBalance > 0.005 ? 'หักเงินกู้ก่อน' : v.status,
      ],
    }));
    vehicleRows.push({
      isTotal: true,
      cells: [
        '',
        '',
        `รวมทั้งหมด (${scopedVehicles.length} คัน)`,
        formatCurrencyTHB(totalDeductions),
        formatCurrencyTHB(totalWithdrawals),
        formatCurrencyTHB(netBalance),
        formatCurrencyTHB(totalLoanRemaining),
        '',
      ],
    });
    container.appendChild(
      buildTable(
        `สรุปสถานะกองทุนเงินประกันและเงินกู้รายคัน (${scopedVehicles.length} คัน)`,
        '#1D4ED8',
        [
          { label: 'รหัส', width: '50px' },
          { label: 'ทะเบียนรถ', width: '86px' },
          { label: 'พนักงานขับรถ' },
          { label: 'หักประกัน', align: 'right', width: '74px' },
          { label: 'เบิกออก', align: 'right', width: '70px' },
          { label: 'ประกันสุทธิ', align: 'right', width: '78px' },
          { label: 'เงินกู้คงเหลือ', align: 'right', width: '82px' },
          { label: 'ลำดับ/สถานะ', align: 'center', width: '88px' },
        ],
        vehicleRows,
        'ยังไม่มีข้อมูลรถร่วม'
      )
    );
  }

  // 5. Deductions Table
  const dedRows: { cells: string[]; isTotal?: boolean }[] = scopedDeductions.map((d) => {
    const v = vehicleMap.get(d.vehicleId);
    return {
      cells: [
        d.deductionId,
        formatThaiDateBE(d.date),
        d.monthYear || '-',
        v ? `${v.licensePlate} (${v.driverName})` : d.vehicleId,
        formatCurrencyTHB(d.amount),
        d.notes || '-',
      ],
    };
  });
  if (dedRows.length > 0) {
    dedRows.push({
      isTotal: true,
      cells: ['', '', '', `รวมยอดหักสมทบ (${scopedDeductions.length} รายการ)`, formatCurrencyTHB(totalDeductions), ''],
    });
  }
  container.appendChild(
    buildTable(
      `1. ประวัติการหักสมทบเงินประกัน (${scopedDeductions.length} รายการ)`,
      '#16A34A',
      [
        { label: 'รหัส', width: '60px' },
        { label: 'วันที่บันทึก', width: '78px' },
        { label: 'งวดเดือน/ปี', align: 'center', width: '72px' },
        { label: 'รถร่วม / พนักงานขับรถ' },
        { label: 'ยอดหัก (บาท)', align: 'right', width: '86px' },
        { label: 'หมายเหตุ', width: '130px' },
      ],
      dedRows,
      'ไม่มีประวัติการหักสมทบเงินประกัน'
    )
  );

  // 6. Withdrawals Table
  const wdRows: { cells: string[]; isTotal?: boolean }[] = scopedWithdrawals.map((w) => {
    const v = vehicleMap.get(w.vehicleId);
    return {
      cells: [
        w.withdrawalId,
        formatThaiDateBE(w.date),
        v ? `${v.licensePlate} (${v.driverName})` : w.vehicleId,
        w.reason || '-',
        formatCurrencyTHB(w.amount),
        w.notes || '-',
      ],
    };
  });
  if (wdRows.length > 0) {
    wdRows.push({
      isTotal: true,
      cells: ['', '', '', `รวมยอดเบิกจ่าย (${scopedWithdrawals.length} รายการ)`, formatCurrencyTHB(totalWithdrawals), ''],
    });
  }
  container.appendChild(
    buildTable(
      `2. ประวัติการเบิกถอนเงินประกัน (${scopedWithdrawals.length} รายการ)`,
      '#DC2626',
      [
        { label: 'รหัส', width: '60px' },
        { label: 'วันที่เบิก', width: '78px' },
        { label: 'รถร่วม / พนักงานขับรถ' },
        { label: 'สาเหตุที่เบิก', width: '140px' },
        { label: 'ยอดเบิก (บาท)', align: 'right', width: '86px' },
        { label: 'หมายเหตุ', width: '110px' },
      ],
      wdRows,
      'ไม่มีประวัติการเบิกถอนเงินประกัน'
    )
  );

  // 7. Company Loans Contracts Table
  const loanRows: { cells: string[]; isTotal?: boolean }[] = scopedLoans.map((l) => {
    const v = vehicleMap.get(l.vehicleId);
    return {
      cells: [
        l.loanId,
        formatThaiDateBE(l.loanDate),
        v ? `${v.licensePlate} (${v.driverName})` : l.vehicleId,
        l.reason || '-',
        formatCurrencyTHB(l.principalAmount),
        formatCurrencyTHB(l.interestAmount),
        formatCurrencyTHB(l.totalRepayable),
        formatCurrencyTHB(l.totalRepaid),
        formatCurrencyTHB(l.remainingBalance),
        l.effectiveStatus,
      ],
    };
  });
  if (loanRows.length > 0) {
    const totalPrincipal = activeScopedLoans.reduce((s, l) => s + l.principalAmount, 0);
    const totalInterest = activeScopedLoans.reduce((s, l) => s + l.interestAmount, 0);
    loanRows.push({
      isTotal: true,
      cells: [
        '',
        '',
        '',
        `รวมสัญญาที่ใช้งาน (${activeScopedLoans.length} ฉบับ)`,
        formatCurrencyTHB(totalPrincipal),
        formatCurrencyTHB(totalInterest),
        formatCurrencyTHB(totalLoanRepayable),
        formatCurrencyTHB(totalLoanRepaid),
        formatCurrencyTHB(totalLoanRemaining),
        '',
      ],
    });
  }
  container.appendChild(
    buildTable(
      `3. รายการสัญญาเงินกู้ยืมบริษัท (${scopedLoans.length} สัญญา)`,
      '#D97706',
      [
        { label: 'รหัส', width: '50px' },
        { label: 'วันที่กู้', width: '68px' },
        { label: 'รถร่วม / คนขับ' },
        { label: 'เหตุผล', width: '92px' },
        { label: 'เงินต้น', align: 'right', width: '66px' },
        { label: 'ดอกเบี้ย', align: 'right', width: '56px' },
        { label: 'คืนรวม', align: 'right', width: '68px' },
        { label: 'ชำระแล้ว', align: 'right', width: '66px' },
        { label: 'คงเหลือ', align: 'right', width: '68px' },
        { label: 'สถานะ', align: 'center', width: '68px' },
      ],
      loanRows,
      'ไม่มีรายการสัญญาเงินกู้ยืมบริษัท'
    )
  );

  // 8. Loan Repayments History Table
  const repRows: { cells: string[]; isTotal?: boolean }[] = scopedLoanRepayments.map((r) => {
    const v = vehicleMap.get(r.vehicleId);
    const noteDisplay = r.linkedDeductionId
      ? `${r.notes ? `${r.notes} ` : ''}[แบ่งงวดร่วมกับ ${r.linkedDeductionId}]`
      : r.notes || '-';
    return {
      cells: [
        r.repaymentId,
        formatThaiDateBE(r.date),
        r.monthYear || '-',
        r.loanId,
        v ? `${v.licensePlate} (${v.driverName})` : r.vehicleId,
        formatCurrencyTHB(r.amount),
        noteDisplay,
      ],
    };
  });
  if (repRows.length > 0) {
    const sumRep = scopedLoanRepayments.reduce((s, r) => s + (Number(r.amount) || 0), 0);
    repRows.push({
      isTotal: true,
      cells: [
        '',
        '',
        '',
        '',
        `รวมยอดหักชำระเงินกู้ (${scopedLoanRepayments.length} รายการ)`,
        formatCurrencyTHB(sumRep),
        '',
      ],
    });
  }
  container.appendChild(
    buildTable(
      `4. ประวัติการหักชำระเงินกู้ยืม (${scopedLoanRepayments.length} รายการ)`,
      '#B45309',
      [
        { label: 'รหัส', width: '58px' },
        { label: 'วันที่หัก', width: '74px' },
        { label: 'งวด', align: 'center', width: '64px' },
        { label: 'รหัสสัญญา', width: '64px' },
        { label: 'รถร่วม / พนักงานขับรถ' },
        { label: 'ยอดชำระ (บาท)', align: 'right', width: '84px' },
        { label: 'หมายเหตุ', width: '132px' },
      ],
      repRows,
      'ไม่มีประวัติการหักชำระเงินกู้ยืม'
    )
  );

  // 9. Official Dual Signature Block
  const signatureSection = createEl(
    'div',
    {
      display: 'grid',
      gridTemplateColumns: '1fr 1fr',
      gap: '40px',
      marginTop: '32px',
      paddingTop: '16px',
      borderTop: '1px dashed #CBD5E1',
      textAlign: 'center',
      fontSize: '11.5px',
      color: '#334155',
    },
    [
      createEl('div', {}, [
        createEl('div', { marginTop: '24px' }, 'ลงชื่อ ....................................................................'),
        createEl(
          'div',
          { marginTop: '6px' },
          `( ${preparedBy || '....................................................................'} )`
        ),
        createEl('div', { fontWeight: '700', color: '#0F172A', marginTop: '4px' }, 'ผู้จัดทำรายงาน / เจ้าหน้าที่บัญชี'),
        createEl('div', { marginTop: '4px', fontSize: '11px', color: '#64748B' }, 'วันที่ .......... / .......... / ..............'),
      ]),
      createEl('div', {}, [
        createEl('div', { marginTop: '24px' }, 'ลงชื่อ ....................................................................'),
        createEl(
          'div',
          { marginTop: '6px' },
          `( ${targetVehicle?.driverName || '....................................................................'} )`
        ),
        createEl('div', { fontWeight: '700', color: '#0F172A', marginTop: '4px' }, 'พนักงานขับรถ / ผู้รับทราบ'),
        createEl('div', { marginTop: '4px', fontSize: '11px', color: '#64748B' }, 'วันที่ .......... / .......... / ..............'),
      ]),
    ]
  );
  container.appendChild(signatureSection);

  document.body.appendChild(container);
  try {
    if (document.fonts?.ready) {
      await document.fonts.ready;
    }

    const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
      import('html2canvas'),
      import('jspdf'),
    ]);

    const canvas = await html2canvas(container, {
      scale: 2,
      backgroundColor: '#FFFFFF',
      useCORS: true,
      logging: false,
    });

    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pageWidthMm = pdf.internal.pageSize.getWidth();
    const pageHeightMm = pdf.internal.pageSize.getHeight();

    const imgWidthMm = pageWidthMm;
    const imgHeightMm = (canvas.height * imgWidthMm) / canvas.width;
    const imgData = canvas.toDataURL('image/png');

    let heightLeft = imgHeightMm;
    let position = 0;

    pdf.addImage(imgData, 'PNG', 0, position, imgWidthMm, imgHeightMm);
    heightLeft -= pageHeightMm;

    while (heightLeft > 0) {
      position -= pageHeightMm;
      pdf.addPage();
      pdf.addImage(imgData, 'PNG', 0, position, imgWidthMm, imgHeightMm);
      heightLeft -= pageHeightMm;
    }

    const safeScope = targetVehicle
      ? `${targetVehicle.vehicleId}_${targetVehicle.licensePlate.replace(/[^\wก-๙-]/g, '')}`
      : 'ALL';
    const fileDate = getTodayISODate();
    pdf.save(`รายงานเงินประกันและเงินกู้รถร่วม_${safeScope}_${fileDate}.pdf`);
  } finally {
    if (container.parentNode) {
      container.parentNode.removeChild(container);
    }
  }
};

export const exportPartnerDepositExcel = ({
  vehicles,
  deductions,
  withdrawals,
  loans = [],
  loanRepayments = [],
  selectedVehicleId = 'ALL',
}: PartnerDepositExportParams): void => {
  const isSingle = selectedVehicleId !== 'ALL';
  const targetVehicle = isSingle
    ? vehicles.find((v) => v.vehicleId === selectedVehicleId) || null
    : null;

  const scopedVehicles = targetVehicle ? [targetVehicle] : vehicles;
  const vehicleMap = new Map<string, PartnerDepositVehicleSummary>();
  vehicles.forEach((v) => vehicleMap.set(v.vehicleId, v));

  const scopedDeductions = (
    targetVehicle
      ? deductions.filter((d) => d.vehicleId === targetVehicle.vehicleId)
      : deductions
  )
    .slice()
    .sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.deductionId.localeCompare(a.deductionId));

  const scopedWithdrawals = (
    targetVehicle
      ? withdrawals.filter((w) => w.vehicleId === targetVehicle.vehicleId)
      : withdrawals
  )
    .slice()
    .sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.withdrawalId.localeCompare(a.withdrawalId));

  const allLoanSummaries = computePartnerLoanSummaries(loans, loanRepayments);
  const scopedLoans = (
    targetVehicle
      ? allLoanSummaries.filter((l) => l.vehicleId === targetVehicle.vehicleId)
      : allLoanSummaries
  )
    .slice()
    .sort((a, b) => (b.loanDate || '').localeCompare(a.loanDate || '') || b.loanId.localeCompare(a.loanId));

  const scopedLoanRepayments = (
    targetVehicle
      ? loanRepayments.filter((r) => r.vehicleId === targetVehicle.vehicleId)
      : loanRepayments
  )
    .slice()
    .sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.repaymentId.localeCompare(a.repaymentId));

  const wb = XLSX.utils.book_new();

  // Sheet 1: Summary (Deposit + Loan)
  const summaryRows = scopedVehicles.map((v) => ({
    'รหัสรถ': v.vehicleId,
    'ทะเบียนรถร่วม': v.licensePlate,
    'ชื่อ-นามสกุล คนขับ': v.driverName,
    'เบอร์โทรศัพท์': v.phone || '',
    'วันที่เริ่มสะสม': v.startDate || '',
    'หักสะสม/เดือน (บาท)': v.monthlyDeduction,
    'เป้าหมายประกัน (บาท)': v.targetAmount,
    'หักสมทบประกันรวม (บาท)': v.totalDeductions,
    'เบิกถอนประกันรวม (บาท)': v.totalWithdrawals,
    'เงินประกันคงเหลือสุทธิ (บาท)': v.currentBalance,
    'ประกันคงเหลือต้องหักเพิ่ม (บาท)': v.remainingAmount,
    'ความคืบหน้าประกัน (%)': v.deductionPercentage,
    'สัญญาเงินกู้ค้าง (ฉบับ)': v.activeLoansCount,
    'ยอดเงินกู้ต้องคืนรวม (บาท)': v.totalLoanRepayable,
    'ชำระเงินกู้แล้ว (บาท)': v.totalLoanRepaid,
    'เงินกู้คงเหลือ (บาท)': v.remainingLoanBalance,
    'ลำดับการหักปัจจุบัน':
      v.remainingLoanBalance > 0.005
        ? 'หักชำระเงินกู้ก่อน'
        : v.status === 'หยุดวิ่งงาน'
          ? 'หยุดวิ่งงาน'
          : v.status === 'ครบกำหนดหักแล้ว'
            ? 'ครบกำหนดแล้ว'
            : 'หักสมทบเงินประกัน',
    'สถานะกองทุน': v.status,
    'หมายเหตุ': v.notes || '',
  }));
  const wsSummary = XLSX.utils.json_to_sheet(
    summaryRows.length > 0
      ? summaryRows
      : [{ 'รหัสรถ': '', 'ทะเบียนรถร่วม': 'ยังไม่มีข้อมูล' }]
  );
  wsSummary['!cols'] = [
    { wch: 10 },
    { wch: 16 },
    { wch: 24 },
    { wch: 15 },
    { wch: 14 },
    { wch: 18 },
    { wch: 18 },
    { wch: 20 },
    { wch: 18 },
    { wch: 22 },
    { wch: 24 },
    { wch: 16 },
    { wch: 18 },
    { wch: 22 },
    { wch: 18 },
    { wch: 18 },
    { wch: 20 },
    { wch: 16 },
    { wch: 28 },
  ];
  XLSX.utils.book_append_sheet(wb, wsSummary, 'สรุปประกันและเงินกู้');

  // Sheet 2: Deductions
  const deductionRows = scopedDeductions.map((d) => {
    const v = vehicleMap.get(d.vehicleId);
    return {
      'รหัสรายการ': d.deductionId,
      'รหัสรถ': d.vehicleId,
      'ทะเบียนรถ': v?.licensePlate || '',
      'ชื่อคนขับ': v?.driverName || '',
      'งวดเดือน/ปี': d.monthYear || '',
      'วันที่บันทึก': d.date || '',
      'จำนวนเงินหัก (บาท)': d.amount,
      'หมายเหตุ': d.notes || '',
    };
  });
  const wsDeductions = XLSX.utils.json_to_sheet(
    deductionRows.length > 0
      ? deductionRows
      : [{ 'รหัสรายการ': '', 'หมายเหตุ': 'ไม่มีประวัติการหักสมทบสะสม' }]
  );
  wsDeductions['!cols'] = [
    { wch: 12 },
    { wch: 10 },
    { wch: 16 },
    { wch: 24 },
    { wch: 14 },
    { wch: 14 },
    { wch: 18 },
    { wch: 30 },
  ];
  XLSX.utils.book_append_sheet(wb, wsDeductions, 'ประวัติหักสมทบสะสม');

  // Sheet 3: Withdrawals
  const withdrawalRows = scopedWithdrawals.map((w) => {
    const v = vehicleMap.get(w.vehicleId);
    return {
      'รหัสรายการ': w.withdrawalId,
      'รหัสรถ': w.vehicleId,
      'ทะเบียนรถ': v?.licensePlate || '',
      'ชื่อคนขับ': v?.driverName || '',
      'วันที่เบิก': w.date || '',
      'จำนวนเงินเบิก (บาท)': w.amount,
      'สาเหตุที่เบิก': w.reason || '',
      'หมายเหตุ': w.notes || '',
    };
  });
  const wsWithdrawals = XLSX.utils.json_to_sheet(
    withdrawalRows.length > 0
      ? withdrawalRows
      : [{ 'รหัสรายการ': '', 'หมายเหตุ': 'ไม่มีประวัติการเบิกถอนออก' }]
  );
  wsWithdrawals['!cols'] = [
    { wch: 12 },
    { wch: 10 },
    { wch: 16 },
    { wch: 24 },
    { wch: 14 },
    { wch: 18 },
    { wch: 26 },
    { wch: 30 },
  ];
  XLSX.utils.book_append_sheet(wb, wsWithdrawals, 'ประวัติเบิกถอนออก');

  // Sheet 4: Company Loan Contracts
  const loanContractRows = scopedLoans.map((l) => {
    const v = vehicleMap.get(l.vehicleId);
    return {
      'รหัสสัญญา': l.loanId,
      'รหัสรถ': l.vehicleId,
      'ทะเบียนรถ': v?.licensePlate || '',
      'ชื่อคนขับ': v?.driverName || '',
      'วันที่กู้ยืม': l.loanDate || '',
      'เงินต้น (บาท)': l.principalAmount,
      'ดอกเบี้ยรวม (บาท)': l.interestAmount,
      'ยอดต้องคืนรวม (บาท)': l.totalRepayable,
      'ยอดชำระคืนแล้ว (บาท)': l.totalRepaid,
      'เงินกู้คงเหลือ (บาท)': l.remainingBalance,
      'ความคืบหน้า (%)': l.repaymentPercentage,
      'ยอดหักแนะนำ/งวด (บาท)': l.monthlyInstallment ?? '',
      'เหตุผลการกู้': l.reason || '',
      'สถานะสัญญา': l.effectiveStatus,
      'ผู้บันทึก': l.createdBy || '',
      'หมายเหตุ': l.notes || '',
    };
  });
  const wsLoans = XLSX.utils.json_to_sheet(
    loanContractRows.length > 0
      ? loanContractRows
      : [{ 'รหัสสัญญา': '', 'หมายเหตุ': 'ไม่มีสัญญาเงินกู้ยืมบริษัท' }]
  );
  wsLoans['!cols'] = [
    { wch: 12 },
    { wch: 10 },
    { wch: 16 },
    { wch: 24 },
    { wch: 14 },
    { wch: 16 },
    { wch: 16 },
    { wch: 18 },
    { wch: 18 },
    { wch: 18 },
    { wch: 14 },
    { wch: 18 },
    { wch: 24 },
    { wch: 16 },
    { wch: 18 },
    { wch: 28 },
  ];
  XLSX.utils.book_append_sheet(wb, wsLoans, 'สัญญาเงินกู้รถร่วม');

  // Sheet 5: Loan Repayments History
  const loanRepaymentRows = scopedLoanRepayments.map((r) => {
    const v = vehicleMap.get(r.vehicleId);
    return {
      'รหัสรายการ': r.repaymentId,
      'รหัสสัญญาเงินกู้': r.loanId,
      'รหัสรถ': r.vehicleId,
      'ทะเบียนรถ': v?.licensePlate || '',
      'ชื่อคนขับ': v?.driverName || '',
      'งวดเดือน/ปี': r.monthYear || '',
      'วันที่หักชำระ': r.date || '',
      'จำนวนเงินชำระ (บาท)': r.amount,
      'อ้างอิงหักประกัน (งวดแบ่งยอด)': r.linkedDeductionId || '',
      'หมายเหตุ': r.notes || '',
    };
  });
  const wsLoanRepayments = XLSX.utils.json_to_sheet(
    loanRepaymentRows.length > 0
      ? loanRepaymentRows
      : [{ 'รหัสรายการ': '', 'หมายเหตุ': 'ไม่มีประวัติการหักชำระเงินกู้ยืม' }]
  );
  wsLoanRepayments['!cols'] = [
    { wch: 12 },
    { wch: 14 },
    { wch: 10 },
    { wch: 16 },
    { wch: 24 },
    { wch: 14 },
    { wch: 14 },
    { wch: 18 },
    { wch: 24 },
    { wch: 30 },
  ];
  XLSX.utils.book_append_sheet(wb, wsLoanRepayments, 'ประวัติหักชำระเงินกู้');

  const safeScope = targetVehicle
    ? `${targetVehicle.vehicleId}_${targetVehicle.licensePlate.replace(/[^\wก-๙-]/g, '')}`
    : 'ALL';
  const fileDate = getTodayISODate();
  XLSX.writeFile(wb, `เงินประกันและเงินกู้รถร่วม_${safeScope}_${fileDate}.xlsx`);
};
