import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  ClipboardCheck,
  PackageCheck,
  Printer,
  RotateCcw,
  ShieldCheck,
  Truck,
} from 'lucide-react';
import type {
  CashvanReturnLineItem,
  CashvanReturnRecord,
  CashvanSaleRecord,
  CashvanSettlementInfo,
  CashvanTripRecord,
  CashvanVanStockRow,
} from '../types';
import { buildDefaultReturnLinesFromLedger } from '../services/cashvanService';
import { printCashvanTripClosingSummary } from '../utils/cashvanReceipt';

interface CashvanClosingTabProps {
  activeTrip: CashvanTripRecord | null;
  activeTripLedger: CashvanVanStockRow[];
  activeTripSales: CashvanSaleRecord[];
  activeTripReturn: CashvanReturnRecord | null;
  pendingReturnsQueue: CashvanReturnRecord[];
  trips: CashvanTripRecord[];
  warehouseName?: string;
  canCloseDay: boolean;
  canApproveStock: boolean;
  canApproveSettlement: boolean;
  onSubmitEodClosing: (params: {
    trip: CashvanTripRecord;
    lines: CashvanReturnLineItem[];
    salesNote?: string;
    settlement: CashvanSettlementInfo;
  }) => Promise<void>;
  onStoreApproveReturn: (params: {
    returnRecord: CashvanReturnRecord;
    verifiedLines: CashvanReturnLineItem[];
    storeNote?: string;
  }) => Promise<void>;
  onApproveSettlement: (params: {
    trip: CashvanTripRecord;
    approverNote?: string;
  }) => Promise<void>;
  onSelectTrip: (tripId: string) => void;
}

export const CashvanClosingTab: React.FC<CashvanClosingTabProps> = ({
  activeTrip,
  activeTripLedger,
  activeTripSales,
  activeTripReturn,
  pendingReturnsQueue,
  trips,
  warehouseName,
  canCloseDay,
  canApproveStock,
  canApproveSettlement,
  onSubmitEodClosing,
  onStoreApproveReturn,
  onApproveSettlement,
  onSelectTrip,
}) => {
  const [draftLines, setDraftLines] = useState<CashvanReturnLineItem[]>([]);
  const [salesNote, setSalesNote] = useState('');
  const [actualCashInput, setActualCashInput] = useState<string>('');
  const [tripExpenseNote, setTripExpenseNote] = useState('');
  const [tripExpenseAmount, setTripExpenseAmount] = useState<string>('');
  const [storeNote, setStoreNote] = useState('');
  const [approverNote, setApproverNote] = useState('');
  const [isBusy, setIsBusy] = useState(false);

  const completedSales = useMemo(
    () => activeTripSales.filter((s) => s.status !== 'voided'),
    [activeTripSales]
  );

  const financialTotals = useMemo(() => {
    const expectedCash = completedSales
      .filter((s) => s.paymentMethod === 'cash')
      .reduce((sum, s) => sum + s.netTotal, 0);
    const transferSales = completedSales.filter((s) => s.paymentMethod === 'transfer');
    const expectedTransfer = transferSales.reduce((sum, s) => sum + s.netTotal, 0);
    const slips = transferSales.filter((s) => Boolean(s.transferSlipUrl));
    return {
      billCount: completedSales.length,
      expectedCash,
      expectedTransfer,
      totalSales: expectedCash + expectedTransfer,
      transferCount: transferSales.length,
      slipCount: slips.length,
      slipSales: slips,
    };
  }, [completedSales]);

  // Hydrate draft lines from existing return record or live ledger
  useEffect(() => {
    if (!activeTrip) {
      setDraftLines([]);
      return;
    }
    if (activeTripReturn) {
      setDraftLines(activeTripReturn.lines.map((l) => ({ ...l })));
      setSalesNote(activeTripReturn.salesNote || '');
      setStoreNote(activeTripReturn.storeNote || '');
    } else {
      setDraftLines(buildDefaultReturnLinesFromLedger(activeTripLedger));
      setSalesNote('');
      setStoreNote('');
    }
    if (activeTrip.settlement) {
      setActualCashInput(String(activeTrip.settlement.actualCashHanded));
      setTripExpenseNote(activeTrip.settlement.tripExpenseNote || '');
      setTripExpenseAmount(
        activeTrip.settlement.tripExpenseAmount
          ? String(activeTrip.settlement.tripExpenseAmount)
          : ''
      );
      setApproverNote(activeTrip.settlement.approverNote || '');
    } else {
      setActualCashInput(String(financialTotals.expectedCash));
      setTripExpenseNote('');
      setTripExpenseAmount('');
      setApproverNote('');
    }
  }, [activeTrip?.id, activeTripReturn?.id, activeTripLedger.length]);

  const updateLineField = (
    productKey: string,
    field: 'goodReturnQty' | 'damagedQty' | 'carryOverQty' | 'damagedReason',
    value: string | number
  ) => {
    setDraftLines((prev) =>
      prev.map((l) => {
        if (l.productKey !== productKey) return l;
        const next: CashvanReturnLineItem = {
          ...l,
          [field]:
            field === 'damagedReason'
              ? String(value)
              : Math.max(0, Math.floor(Number(value) || 0)),
        };
        next.varianceQty =
          next.goodReturnQty + next.damagedQty + next.carryOverQty - next.systemRemainingQty;
        next.storeVerifiedGoodQty = next.goodReturnQty;
        next.storeVerifiedDamagedQty = next.damagedQty;
        return next;
      })
    );
  };

  const applyQuickFill = (mode: 'all_good' | 'all_carryover') => {
    setDraftLines((prev) =>
      prev.map((l) => {
        const rem = Math.max(0, l.systemRemainingQty);
        const goodReturnQty = mode === 'all_good' ? rem : 0;
        const carryOverQty = mode === 'all_carryover' ? rem : 0;
        return {
          ...l,
          goodReturnQty,
          damagedQty: 0,
          carryOverQty,
          storeVerifiedGoodQty: goodReturnQty,
          storeVerifiedDamagedQty: 0,
          varianceQty: goodReturnQty + carryOverQty - l.systemRemainingQty,
        };
      })
    );
  };

  const stockSummary = useMemo(() => {
    return draftLines.reduce(
      (acc, l) => {
        acc.remaining += l.systemRemainingQty;
        acc.good += l.goodReturnQty;
        acc.damaged += l.damagedQty;
        acc.carryOver += l.carryOverQty;
        acc.variance += l.varianceQty;
        return acc;
      },
      { remaining: 0, good: 0, damaged: 0, carryOver: 0, variance: 0 }
    );
  }, [draftLines]);

  const actualCashHanded = Math.max(0, Number(actualCashInput) || 0);
  const expenseDeduct = Math.max(0, Number(tripExpenseAmount) || 0);
  const expectedNetCash = Math.max(0, financialTotals.expectedCash - expenseDeduct);
  const cashVariance = actualCashHanded - expectedNetCash;

  const isSubmitted = Boolean(activeTripReturn);
  const isStoreApproved = activeTripReturn?.storeStatus === 'approved';
  const isSettlementApproved = activeTrip?.settlement?.settlementStatus === 'approved';
  const isLocked = activeTrip?.status === 'closed';

  const handleSubmitClosing = async () => {
    if (!activeTrip) return;
    setIsBusy(true);
    try {
      await onSubmitEodClosing({
        trip: activeTrip,
        lines: draftLines,
        salesNote: salesNote.trim() || undefined,
        settlement: {
          expectedCash: financialTotals.expectedCash,
          actualCashHanded,
          cashVariance,
          expectedTransfer: financialTotals.expectedTransfer,
          verifiedTransfer: financialTotals.expectedTransfer,
          transferSlipCount: financialTotals.slipCount,
          tripExpenseNote: tripExpenseNote.trim() || undefined,
          tripExpenseAmount: expenseDeduct || undefined,
          settlementStatus: 'pending',
        },
      });
    } finally {
      setIsBusy(false);
    }
  };

  const handleStoreApprove = async () => {
    if (!activeTripReturn) return;
    setIsBusy(true);
    try {
      await onStoreApproveReturn({
        returnRecord: activeTripReturn,
        verifiedLines: draftLines,
        storeNote: storeNote.trim() || undefined,
      });
    } finally {
      setIsBusy(false);
    }
  };

  const handleSettlementApprove = async () => {
    if (!activeTrip) return;
    setIsBusy(true);
    try {
      await onApproveSettlement({
        trip: activeTrip,
        approverNote: approverNote.trim() || undefined,
      });
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Store Pending Return Queue */}
      {canApproveStock && pendingReturnsQueue.length > 0 && (
        <div className="nordic-card p-4 space-y-2.5">
          <div className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <ClipboardCheck className="w-4 h-4 text-amber-600" />
            คิวรอสโตร์ตรวจรับคืนคลัง ({pendingReturnsQueue.length} คัน)
          </div>
          <div className="flex flex-wrap gap-2">
            {pendingReturnsQueue.map((r) => {
              const t = trips.find((x) => x.id === r.tripId);
              const isSelected = activeTrip?.id === r.tripId;
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => onSelectTrip(r.tripId)}
                  className={`px-3 py-2 rounded-xl border text-left text-xs transition-colors ${
                    isSelected
                      ? 'border-[#1D5297] bg-blue-50 text-[#12376A] font-semibold'
                      : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  <div className="font-mono font-semibold">
                    {r.vehiclePlate} · {t?.tripCode || r.documentNumber}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    ของดี {r.totalGoodReturnQty} · ชำรุด {r.totalDamagedQty} · ยกค้างรถ{' '}
                    {r.totalCarryOverQty}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {!activeTrip ? (
        <div className="nordic-card p-8 text-center space-y-2">
          <Truck className="w-10 h-10 text-slate-400 mx-auto" />
          <h4 className="text-base font-semibold text-slate-900">
            กรุณาเลือกรอบวิ่งที่ต้องการปิดยอดและคืนคลัง
          </h4>
        </div>
      ) : (
        <>
          {/* Header & Print */}
          <div className="nordic-card p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="text-xs text-slate-500 font-mono">
                {activeTrip.tripCode} · รถ {activeTrip.vehiclePlate} · {activeTrip.salespersonName}
              </div>
              <h3 className="text-base font-bold text-slate-900 mt-0.5">
                กระทบยอดสต็อก คืนคลัง และส่งเงินปิดรอบสิ้นวัน
              </h3>
            </div>
            <button
              type="button"
              onClick={() =>
                printCashvanTripClosingSummary({
                  trip: activeTrip,
                  ledger: activeTripLedger,
                  sales: activeTripSales,
                  returnRecord: activeTripReturn || undefined,
                  warehouseName,
                })
              }
              className="nordic-btn-soft px-4 py-2 text-xs font-semibold inline-flex items-center gap-1.5 self-start"
            >
              <Printer className="w-4 h-4" />
              พิมพ์ใบสรุปปิดรอบ (A4)
            </button>
          </div>

          {/* Step 1: Stock Reconciliation Table */}
          <div className="nordic-card p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h4 className="text-sm font-bold text-slate-900">
                  1. ตารางกระทบยอดสต็อกบนรถ (แยกของดี / ชำรุด / ยกยอดค้างรถ)
                </h4>
                <p className="text-xs text-slate-500">
                  ระบบจะคืนเฉพาะช่อง “คืนคลัง (ของดี)” เข้าสต็อกคลังจริง ส่วน “ยกยอดค้างรถ” จะยกไปรอบถัดไปอัตโนมัติ
                </p>
              </div>
              {!isStoreApproved && !isLocked && (canCloseDay || canApproveStock) && (
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => applyQuickFill('all_good')}
                    className="nordic-btn-soft px-3 py-1.5 text-xs font-medium inline-flex items-center gap-1"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    คืนของดีทั้งหมด
                  </button>
                  <button
                    type="button"
                    onClick={() => applyQuickFill('all_carryover')}
                    className="nordic-btn-soft px-3 py-1.5 text-xs font-medium inline-flex items-center gap-1"
                  >
                    <Truck className="w-3.5 h-3.5" />
                    ยกค้างรถทั้งหมด
                  </button>
                </div>
              )}
            </div>

            {draftLines.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 bg-slate-50 rounded-xl">
                รอบนี้ยังไม่มีรายการสต็อกสินค้าบนรถ
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-slate-500 border-b border-slate-200">
                      <th className="py-2.5 text-left font-semibold">รายการสินค้า</th>
                      <th className="py-2.5 text-right font-semibold">ยกมา</th>
                      <th className="py-2.5 text-right font-semibold">เบิก</th>
                      <th className="py-2.5 text-right font-semibold">ขาย</th>
                      <th className="py-2.5 text-right font-semibold">แถม</th>
                      <th className="py-2.5 text-right font-semibold text-[#12376A]">เหลือระบบ</th>
                      <th className="py-2.5 text-right font-semibold text-emerald-700">คืนคลัง (ดี)</th>
                      <th className="py-2.5 text-right font-semibold text-rose-700">ชำรุด/แตก</th>
                      <th className="py-2.5 text-right font-semibold text-amber-700">ยกค้างรถ</th>
                      <th className="py-2.5 text-right font-semibold">ผลต่าง</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {draftLines.map((line) => {
                      const editable = !isStoreApproved && !isLocked && (canCloseDay || canApproveStock);
                      return (
                        <tr key={line.productKey}>
                          <td className="py-2.5 pr-2">
                            <div className="font-semibold text-slate-900">{line.productName}</div>
                            {line.damagedQty > 0 && (
                              <input
                                type="text"
                                disabled={!editable}
                                value={line.damagedReason || ''}
                                onChange={(e) =>
                                  updateLineField(line.productKey, 'damagedReason', e.target.value)
                                }
                                placeholder="ระบุสาเหตุชำรุด (เช่น ขวดแตก/ฝาบุบ)"
                                className="mt-1 w-full max-w-[200px] px-2 py-1 text-[11px] rounded border border-rose-200 bg-rose-50/40"
                              />
                            )}
                          </td>
                          <td className="py-2.5 text-right font-mono text-slate-500">
                            {line.openingCarryOverQty}
                          </td>
                          <td className="py-2.5 text-right font-mono text-slate-700">
                            {line.approvedLoadQty}
                          </td>
                          <td className="py-2.5 text-right font-mono text-slate-700">
                            {line.soldNormalQty + line.soldBundleQty}
                          </td>
                          <td className="py-2.5 text-right font-mono text-emerald-700">
                            {line.freebieQty}
                          </td>
                          <td className="py-2.5 text-right font-mono font-bold text-[#12376A]">
                            {line.systemRemainingQty}
                          </td>
                          <td className="py-2.5 text-right">
                            <input
                              type="number"
                              min={0}
                              disabled={!editable}
                              value={line.goodReturnQty}
                              onChange={(e) =>
                                updateLineField(line.productKey, 'goodReturnQty', e.target.value)
                              }
                              className="w-16 px-2 py-1 text-right font-mono font-semibold rounded border border-emerald-200 bg-white disabled:bg-slate-50"
                            />
                          </td>
                          <td className="py-2.5 text-right">
                            <input
                              type="number"
                              min={0}
                              disabled={!editable}
                              value={line.damagedQty}
                              onChange={(e) =>
                                updateLineField(line.productKey, 'damagedQty', e.target.value)
                              }
                              className="w-16 px-2 py-1 text-right font-mono font-semibold rounded border border-rose-200 bg-white disabled:bg-slate-50"
                            />
                          </td>
                          <td className="py-2.5 text-right">
                            <input
                              type="number"
                              min={0}
                              disabled={!editable}
                              value={line.carryOverQty}
                              onChange={(e) =>
                                updateLineField(line.productKey, 'carryOverQty', e.target.value)
                              }
                              className="w-16 px-2 py-1 text-right font-mono font-semibold rounded border border-amber-200 bg-white disabled:bg-slate-50"
                            />
                          </td>
                          <td
                            className={`py-2.5 text-right font-mono font-bold ${
                              line.varianceQty === 0
                                ? 'text-emerald-700'
                                : line.varianceQty < 0
                                ? 'text-rose-600'
                                : 'text-amber-600'
                            }`}
                          >
                            {line.varianceQty === 0
                              ? 'ตรง'
                              : `${line.varianceQty > 0 ? '+' : ''}${line.varianceQty}`}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-slate-200 font-bold text-slate-900 bg-slate-50/70">
                      <td className="py-2.5 px-1" colSpan={5}>
                        รวมทั้งหมด
                      </td>
                      <td className="py-2.5 text-right font-mono">{stockSummary.remaining}</td>
                      <td className="py-2.5 text-right font-mono text-emerald-700">
                        {stockSummary.good}
                      </td>
                      <td className="py-2.5 text-right font-mono text-rose-700">
                        {stockSummary.damaged}
                      </td>
                      <td className="py-2.5 text-right font-mono text-amber-700">
                        {stockSummary.carryOver}
                      </td>
                      <td
                        className={`py-2.5 text-right font-mono ${
                          stockSummary.variance === 0 ? 'text-emerald-700' : 'text-rose-600'
                        }`}
                      >
                        {stockSummary.variance === 0
                          ? 'ครบ'
                          : `${stockSummary.variance > 0 ? '+' : ''}${stockSummary.variance}`}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}

            {stockSummary.variance !== 0 && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>
                  พบผลต่างสต็อกรวม{' '}
                  <strong className="font-mono">
                    {stockSummary.variance > 0 ? `+${stockSummary.variance}` : stockSummary.variance}
                  </strong>{' '}
                  หน่วย กรุณาตรวจสอบการนับหรือระบุหมายเหตุประกอบก่อนส่งปิดรอบ
                </span>
              </div>
            )}
          </div>

          {/* Step 2: Cash & Transfer Settlement */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="nordic-card p-5 space-y-4">
              <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Banknote className="w-4 h-4 text-[#1D5297]" />
                2. กระทบยอดเงินสดและยอดโอนประจำรอบ
              </h4>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-slate-500">ยอดขายสุทธิ ({financialTotals.billCount} บิล)</div>
                  <div className="text-lg font-bold font-mono text-[#12376A] mt-0.5">
                    ฿{financialTotals.totalSales.toLocaleString('th-TH')}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-slate-500">
                    ยอดโอน ({financialTotals.transferCount} บิล · แนบสลิป {financialTotals.slipCount})
                  </div>
                  <div className="text-lg font-bold font-mono text-slate-900 mt-0.5">
                    ฿{financialTotals.expectedTransfer.toLocaleString('th-TH')}
                  </div>
                </div>
              </div>

              <div className="space-y-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-600">ยอดเงินสดตามบิลขาย</span>
                  <span className="font-mono font-bold text-slate-900">
                    ฿{financialTotals.expectedCash.toLocaleString('th-TH')}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="block text-slate-600 mb-1">หักค่าใช้จ่ายหน้างาน (ถ้ามี)</label>
                    <input
                      type="number"
                      min={0}
                      disabled={isSettlementApproved || isLocked}
                      value={tripExpenseAmount}
                      onChange={(e) => setTripExpenseAmount(e.target.value)}
                      placeholder="0"
                      className="w-full px-3 py-2 font-mono text-right rounded-lg border border-slate-200 bg-white disabled:bg-slate-50"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 mb-1">รายละเอียดค่าใช้จ่าย</label>
                    <input
                      type="text"
                      disabled={isSettlementApproved || isLocked}
                      value={tripExpenseNote}
                      onChange={(e) => setTripExpenseNote(e.target.value)}
                      placeholder="เช่น ค่าน้ำมัน/ทางด่วน"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white disabled:bg-slate-50"
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-slate-800 mb-1">
                    เงินสดที่นำส่งจริง (บาท) · ยอดที่ต้องส่งสุทธิ ฿
                    {expectedNetCash.toLocaleString('th-TH')}
                  </label>
                  <input
                    type="number"
                    min={0}
                    disabled={isSettlementApproved || isLocked}
                    value={actualCashInput}
                    onChange={(e) => setActualCashInput(e.target.value)}
                    className="w-full px-3 py-2.5 text-base font-mono font-bold text-right rounded-xl border border-[#1D5297] bg-white disabled:bg-slate-50 text-[#12376A]"
                  />
                </div>

                <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="font-medium text-slate-700">ผลต่างเงินสด (ขาด / เกิน)</span>
                  <span
                    className={`font-mono text-sm font-bold ${
                      cashVariance === 0
                        ? 'text-emerald-700'
                        : cashVariance < 0
                        ? 'text-rose-600'
                        : 'text-amber-700'
                    }`}
                  >
                    {cashVariance === 0
                      ? 'ยอดตรงพอดี (฿0)'
                      : `${cashVariance > 0 ? '+' : ''}฿${cashVariance.toLocaleString('th-TH')}`}
                  </span>
                </div>

                <input
                  type="text"
                  disabled={isSubmitted && isStoreApproved}
                  value={salesNote}
                  onChange={(e) => setSalesNote(e.target.value)}
                  placeholder="หมายเหตุปิดรอบจากพนักงานขาย..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white"
                />
              </div>
            </div>

            {/* Step 3: Workflow Approvals */}
            <div className="nordic-card p-5 flex flex-col justify-between gap-4">
              <div className="space-y-4">
                <h4 className="text-sm font-bold text-slate-900">
                  3. ขั้นตอนยืนยันปิดรอบ (พนักงานขาย → สโตร์ → หัวหน้า/บัญชี)
                </h4>

                {/* Stage A: Sales Submit */}
                <div className="p-3.5 rounded-xl border border-slate-200 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-900">ขั้นที่ 1 · พนักงานขายส่งปิดรอบ</span>
                    <span className={isSubmitted ? 'text-emerald-700 font-semibold' : 'text-slate-500'}>
                      {isSubmitted ? `ส่งแล้ว (${activeTripReturn?.documentNumber})` : 'รอส่งปิดรอบ'}
                    </span>
                  </div>
                  {canCloseDay && !isStoreApproved && !isLocked && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={handleSubmitClosing}
                      className="w-full nordic-btn-dark min-h-[44px] px-4 py-2 text-xs font-semibold disabled:opacity-50"
                    >
                      {isSubmitted
                        ? 'อัปเดตใบส่งคืนคลังและยอดส่งเงิน'
                        : 'ส่งใบคืนคลังและยอดเงินปิดรอบ'}
                    </button>
                  )}
                </div>

                {/* Stage B: Store Verify & Restock */}
                <div className="p-3.5 rounded-xl border border-slate-200 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-900 inline-flex items-center gap-1.5">
                      <PackageCheck className="w-4 h-4 text-[#1D5297]" />
                      ขั้นที่ 2 · สโตร์ตรวจรับของดีคืนคลัง
                    </span>
                    <span
                      className={
                        isStoreApproved ? 'text-emerald-700 font-semibold' : 'text-amber-700'
                      }
                    >
                      {isStoreApproved
                        ? `อนุมัติแล้ว${activeTripReturn?.inventoryDocumentNumber ? ` · ${activeTripReturn.inventoryDocumentNumber}` : ''}`
                        : isSubmitted
                        ? 'รอสโตร์ตรวจรับ'
                        : 'รอขั้นที่ 1'}
                    </span>
                  </div>
                  {isSubmitted && !isStoreApproved && canApproveStock && (
                    <div className="space-y-2 pt-1">
                      <input
                        type="text"
                        value={storeNote}
                        onChange={(e) => setStoreNote(e.target.value)}
                        placeholder="หมายเหตุสโตร์ผู้ตรวจรับคืน..."
                        className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200"
                      />
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={handleStoreApprove}
                        className="w-full nordic-btn-dark min-h-[44px] px-4 py-2 text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        อนุมัติรับของดีคืนคลัง ({stockSummary.good} หน่วย)
                      </button>
                    </div>
                  )}
                </div>

                {/* Stage C: Supervisor / Accounting Approve Settlement */}
                <div className="p-3.5 rounded-xl border border-slate-200 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-900 inline-flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-emerald-700" />
                      ขั้นที่ 3 · หัวหน้า/บัญชียืนยันรับเงินปิดรอบ
                    </span>
                    <span
                      className={
                        isSettlementApproved ? 'text-emerald-700 font-semibold' : 'text-amber-700'
                      }
                    >
                      {isSettlementApproved
                        ? `ปิดรอบสมบูรณ์ (${activeTrip.settlement?.approvedBy || ''})`
                        : isStoreApproved
                        ? 'รอยืนยันรับเงิน'
                        : 'รอสโตร์รับคืน'}
                    </span>
                  </div>
                  {isSubmitted && !isSettlementApproved && canApproveSettlement && (
                    <div className="space-y-2 pt-1">
                      <input
                        type="text"
                        value={approverNote}
                        onChange={(e) => setApproverNote(e.target.value)}
                        placeholder="หมายเหตุผู้ตรวจรับยอดเงิน..."
                        className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200"
                      />
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={handleSettlementApprove}
                        className="w-full bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl min-h-[44px] px-4 py-2 text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                      >
                        <ShieldCheck className="w-4 h-4" />
                        ยืนยันรับเงินและปิดรอบสมบูรณ์
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {financialTotals.slipSales.length > 0 && (
                <div className="pt-2 border-t border-slate-100 space-y-1.5">
                  <div className="text-xs font-semibold text-slate-700">
                    สลิปโอนเงินในรอบนี้ ({financialTotals.slipSales.length} รายการ)
                  </div>
                  <div className="flex gap-2 overflow-x-auto pb-1">
                    {financialTotals.slipSales.map((s) => (
                      <div key={s.id} className="shrink-0 w-20 text-center">
                        <img
                          src={s.transferSlipUrl}
                          alt={s.receiptNumber}
                          referrerPolicy="no-referrer"
                          className="w-20 h-20 object-cover rounded-lg border border-slate-200"
                        />
                        <div className="text-[10px] font-mono text-slate-600 mt-0.5 truncate">
                          ฿{s.netTotal.toLocaleString('th-TH')}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
