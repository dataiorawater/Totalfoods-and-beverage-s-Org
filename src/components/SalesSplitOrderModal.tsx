import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  GitBranch,
  Loader2,
  Minus,
  Package,
  Plus,
  Scale,
  Truck,
  Wand2,
  X,
} from 'lucide-react';
import {
  OnlineGroupedOrder,
  OnlineOrderRawRow,
  SALES_DELIVERY_ROUNDS,
  SALES_TRUCK_SPLIT_THRESHOLD_PACKS,
  SalesDeliveryRoundName,
  SalesSplitPartPlan,
  buildSplitSalesOrderRawRows,
  generateSplitOrderNumbers,
  isFreebieOnlineOrderRow,
} from '../utils/onlineOrderCsv';

interface SalesSplitOrderModalProps {
  isOpen: boolean;
  order: OnlineGroupedOrder | null;
  originalRows: OnlineOrderRawRow[];
  existingOrderNumbers: Set<string>;
  planDate: string;
  isSaving?: boolean;
  onClose: () => void;
  onConfirmSplit: (
    splitRows: OnlineOrderRawRow[],
    summary: {
      originalOrderNumber: string;
      truckCount: number;
      partOrderNumbers: string[];
      totalPacks: number;
    }
  ) => Promise<void>;
}

type DistributionStrategy = 'capacity_550' | 'even';

interface TruckDraftState {
  /** Qty per originalRow index */
  quantities: number[];
  /** Optional target round for this split truck */
  targetRound: SalesDeliveryRoundName | '';
}

function buildAutoDistribution(
  originalRows: OnlineOrderRawRow[],
  truckCount: number,
  strategy: DistributionStrategy,
  defaultRound: SalesDeliveryRoundName | ''
): TruckDraftState[] {
  const safeCount = Math.max(2, Math.min(10, Math.floor(truckCount) || 2));
  const trucks: TruckDraftState[] = Array.from({ length: safeCount }, () => ({
    quantities: originalRows.map(() => 0),
    targetRound: defaultRound,
  }));

  if (strategy === 'even') {
    originalRows.forEach((row, rowIdx) => {
      const totalQty = Math.max(0, Math.floor(Number(row.quantity) || 0));
      const base = Math.floor(totalQty / safeCount);
      const remainder = totalQty % safeCount;
      for (let t = 0; t < safeCount; t++) {
        trucks[t].quantities[rowIdx] = base + (t < remainder ? 1 : 0);
      }
    });
    return trucks;
  }

  // Capacity-fill strategy: fill each truck cleanly up to 550 packs (e.g., 1100 -> 550+550, 1650 -> 550+550+550)
  const truckPacksUsed = new Array<number>(safeCount).fill(0);

  // Fill water items first (paid items before freebies), then non-water items on truck 0
  const rowOrder = originalRows
    .map((row, idx) => ({
      row,
      idx,
      isFreebie: isFreebieOnlineOrderRow(row),
      isNonWater: Boolean(row.isNonWater),
      packsPerUnit: Math.max(1, Number(row.packsPerUnit) || 1),
    }))
    .sort((a, b) => {
      if (a.isNonWater !== b.isNonWater) return a.isNonWater ? 1 : -1;
      if (a.isFreebie !== b.isFreebie) return a.isFreebie ? 1 : -1;
      return b.packsPerUnit - a.packsPerUnit;
    });

  for (const meta of rowOrder) {
    let remainingQty = Math.max(0, Math.floor(Number(meta.row.quantity) || 0));
    if (remainingQty <= 0) continue;

    if (meta.isNonWater) {
      trucks[0].quantities[meta.idx] += remainingQty;
      continue;
    }

    const ppu = meta.packsPerUnit;
    for (let t = 0; t < safeCount && remainingQty > 0; t++) {
      const remainingCapPacks = SALES_TRUCK_SPLIT_THRESHOLD_PACKS - truckPacksUsed[t];
      if (remainingCapPacks < ppu) continue;
      const maxUnitsFit = Math.floor(remainingCapPacks / ppu);
      const take = Math.min(remainingQty, maxUnitsFit);
      if (take > 0) {
        trucks[t].quantities[meta.idx] += take;
        truckPacksUsed[t] += take * ppu;
        remainingQty -= take;
      }
    }

    // If anything still remains (e.g. user picked fewer trucks than ceil(totalPacks/550)), place on least-loaded trucks
    while (remainingQty > 0) {
      let bestTruck = 0;
      for (let t = 1; t < safeCount; t++) {
        if (truckPacksUsed[t] < truckPacksUsed[bestTruck]) bestTruck = t;
      }
      trucks[bestTruck].quantities[meta.idx] += 1;
      truckPacksUsed[bestTruck] += ppu;
      remainingQty -= 1;
    }
  }

  return trucks;
}

export const SalesSplitOrderModal: React.FC<SalesSplitOrderModalProps> = ({
  isOpen,
  order,
  originalRows,
  existingOrderNumbers,
  planDate,
  isSaving = false,
  onClose,
  onConfirmSplit,
}) => {
  const totalOrderPacks = useMemo(() => {
    if (!order) return 0;
    return order.totalPacks;
  }, [order]);

  const recommendedTruckCount = useMemo(() => {
    if (totalOrderPacks <= 0) return 2;
    return Math.max(2, Math.min(10, Math.ceil(totalOrderPacks / SALES_TRUCK_SPLIT_THRESHOLD_PACKS)));
  }, [totalOrderPacks]);

  const defaultRound: SalesDeliveryRoundName | '' = useMemo(() => {
    if (!order?.assignedRoute) return '';
    const matched = SALES_DELIVERY_ROUNDS.find((r) => r === order.assignedRoute);
    return matched || '';
  }, [order]);

  const [truckCount, setTruckCount] = useState<number>(2);
  const [truckDrafts, setTruckDrafts] = useState<TruckDraftState[]>([]);

  // Initialize when modal opens with a new order
  useEffect(() => {
    if (!isOpen || !order || originalRows.length === 0) return;
    const initCount = Math.max(
      2,
      Math.min(10, Math.ceil((order.totalPacks || 0) / SALES_TRUCK_SPLIT_THRESHOLD_PACKS))
    );
    setTruckCount(initCount);
    setTruckDrafts(buildAutoDistribution(originalRows, initCount, 'capacity_550', defaultRound));
  }, [isOpen, order, originalRows, defaultRound]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSaving) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isSaving, onClose]);

  const splitOrderNumbers = useMemo(() => {
    if (!order) return [];
    return generateSplitOrderNumbers(order.orderNumber, truckCount, existingOrderNumbers);
  }, [order, truckCount, existingOrderNumbers]);

  // Per-row allocation check
  const rowValidation = useMemo(() => {
    return originalRows.map((row, rowIdx) => {
      const targetQty = Math.max(0, Math.floor(Number(row.quantity) || 0));
      const allocatedQty = truckDrafts.reduce(
        (sum, tr) => sum + Math.max(0, Math.floor(Number(tr.quantities[rowIdx]) || 0)),
        0
      );
      const diff = targetQty - allocatedQty; // > 0 means remaining to allocate, < 0 means over-allocated
      const ppu = Math.max(1, Number(row.packsPerUnit) || 1);
      return {
        row,
        rowIdx,
        targetQty,
        allocatedQty,
        diff,
        ppu,
        isFreebie: isFreebieOnlineOrderRow(row),
        isMatched: diff === 0,
      };
    });
  }, [originalRows, truckDrafts]);

  // Per-truck computed pack totals & emptiness
  const truckSummaries = useMemo(() => {
    return truckDrafts.map((tr, tIdx) => {
      let totalPacks = 0;
      let totalQty = 0;
      originalRows.forEach((row, rowIdx) => {
        const qty = Math.max(0, Math.floor(Number(tr.quantities[rowIdx]) || 0));
        totalQty += qty;
        if (!row.isNonWater) {
          const ppu = Math.max(1, Number(row.packsPerUnit) || 1);
          totalPacks += qty * ppu;
        }
      });
      return {
        truckIndex: tIdx,
        orderNumber: splitOrderNumbers[tIdx] || `${order?.orderNumber || ''}-${tIdx + 1}`,
        totalPacks,
        totalQty,
        isEmpty: totalQty <= 0,
        isOver550: totalPacks > SALES_TRUCK_SPLIT_THRESHOLD_PACKS,
      };
    });
  }, [truckDrafts, originalRows, splitOrderNumbers, order]);

  const allRowsMatched = rowValidation.length > 0 && rowValidation.every((r) => r.isMatched);
  const hasEmptyTruck = truckSummaries.some((t) => t.isEmpty);
  const over550Count = truckSummaries.filter((t) => t.isOver550).length;
  const canSubmit = allRowsMatched && !hasEmptyTruck && truckDrafts.length >= 2 && !isSaving;

  const handleChangeTruckCount = (nextCount: number) => {
    const clamped = Math.max(2, Math.min(10, nextCount));
    setTruckCount(clamped);
    setTruckDrafts(buildAutoDistribution(originalRows, clamped, 'capacity_550', defaultRound));
  };

  const handleApplyStrategy = (strategy: DistributionStrategy) => {
    setTruckDrafts(buildAutoDistribution(originalRows, truckCount, strategy, defaultRound));
  };

  const handleUpdateQty = (truckIdx: number, rowIdx: number, rawVal: string) => {
    const parsed = rawVal === '' ? 0 : Math.max(0, Math.floor(Number(rawVal) || 0));
    setTruckDrafts((prev) =>
      prev.map((tr, idx) => {
        if (idx !== truckIdx) return tr;
        const nextQty = [...tr.quantities];
        nextQty[rowIdx] = parsed;
        return { ...tr, quantities: nextQty };
      })
    );
  };

  const handleUpdateTargetRound = (truckIdx: number, nextRound: SalesDeliveryRoundName | '') => {
    setTruckDrafts((prev) =>
      prev.map((tr, idx) => (idx === truckIdx ? { ...tr, targetRound: nextRound } : tr))
    );
  };

  const handleConfirm = async () => {
    if (!order || !canSubmit) return;
    const parts: SalesSplitPartPlan[] = truckDrafts.map((tr, idx) => ({
      orderNumber: splitOrderNumbers[idx] || `${order.orderNumber}-${idx + 1}`,
      targetRound: tr.targetRound,
      allocations: tr.quantities
        .map((qty, sourceRowIdx) => ({ sourceRowIdx, quantity: Math.max(0, Math.floor(qty)) }))
        .filter((a) => a.quantity > 0),
    }));

    const splitRows = buildSplitSalesOrderRawRows({
      originalOrderNumber: order.orderNumber,
      originalRows,
      parts,
      planDate,
    });

    if (splitRows.length === 0) return;

    await onConfirmSplit(splitRows, {
      originalOrderNumber: order.orderNumber,
      truckCount: parts.length,
      partOrderNumbers: parts.map((p) => p.orderNumber),
      totalPacks: order.totalPacks,
    });
  };

  if (!isOpen || !order) return null;

  return (
    <div
      className="fixed inset-0 z-[55] bg-slate-900/65 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={() => {
        if (!isSaving) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="แตกออเดอร์แยกหลายคัน"
    >
      <div
        className="bg-white rounded-t-2xl sm:rounded-2xl border border-slate-200 shadow-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 bg-slate-50/90 flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#0F766E] text-white flex items-center justify-center shrink-0">
              <GitBranch className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base sm:text-lg font-extrabold text-slate-900 leading-tight">
                  แตกออเดอร์ / แตกรถ
                </h2>
                <span className="font-mono text-xs font-extrabold px-2 py-0.5 rounded-md bg-teal-50 text-[#0F766E] border border-teal-200">
                  #{order.orderNumber}
                </span>
                <span className="font-mono text-xs font-extrabold px-2 py-0.5 rounded-md bg-blue-50 text-[#1D4ED8] border border-blue-200 tabular-nums">
                  รวม {order.totalPacks.toLocaleString()} แพค
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5 truncate">
                {order.recipientName} · แนะนำไม่เกิน{' '}
                <strong className="text-slate-800">{SALES_TRUCK_SPLIT_THRESHOLD_PACKS} แพค/คัน</strong>{' '}
                (แนะนำแตก <strong className="text-[#0F766E]">{recommendedTruckCount} คัน</strong>)
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isSaving}
            onClick={onClose}
            aria-label="ปิดหน้าต่างแตกออเดอร์"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition-colors cursor-pointer shrink-0 disabled:opacity-50"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Controls Bar: Truck Count + Auto Split Strategies */}
        <div className="px-4 sm:px-5 py-3 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-bold text-slate-700">จำนวนคันที่ต้องการแตก:</span>
            <div className="inline-flex items-center gap-1">
              {[2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  disabled={isSaving}
                  onClick={() => handleChangeTruckCount(n)}
                  className={`h-8 px-2.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer tabular-nums ${
                    truckCount === n
                      ? 'bg-[#0F766E] text-white border-[#0F766E] shadow-2xs'
                      : n === recommendedTruckCount
                      ? 'bg-teal-50 text-teal-800 border-teal-300 hover:bg-teal-100'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {n} คัน{n === recommendedTruckCount ? ' ★' : ''}
                </button>
              ))}
              <div className="inline-flex items-center border border-slate-200 rounded-lg bg-slate-50 ml-1">
                <button
                  type="button"
                  disabled={isSaving || truckCount <= 2}
                  onClick={() => handleChangeTruckCount(truckCount - 1)}
                  className="h-8 w-7 inline-flex items-center justify-center text-slate-600 hover:bg-slate-200/60 rounded-l-lg cursor-pointer disabled:opacity-40"
                  title="ลดจำนวนคัน"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <span className="px-2 font-mono text-xs font-extrabold text-slate-900 tabular-nums">
                  {truckCount}
                </span>
                <button
                  type="button"
                  disabled={isSaving || truckCount >= 10}
                  onClick={() => handleChangeTruckCount(truckCount + 1)}
                  className="h-8 w-7 inline-flex items-center justify-center text-slate-600 hover:bg-slate-200/60 rounded-r-lg cursor-pointer disabled:opacity-40"
                  title="เพิ่มจำนวนคัน"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              disabled={isSaving}
              onClick={() => handleApplyStrategy('capacity_550')}
              className="h-8 px-2.5 rounded-lg bg-teal-50 hover:bg-teal-100 text-[#0F766E] border border-teal-200 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              <Wand2 className="w-3.5 h-3.5" />
              <span>แบ่งสูงสุด {SALES_TRUCK_SPLIT_THRESHOLD_PACKS} แพค/คัน</span>
            </button>
            <button
              type="button"
              disabled={isSaving}
              onClick={() => handleApplyStrategy('even')}
              className="h-8 px-2.5 rounded-lg bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              <Scale className="w-3.5 h-3.5" />
              <span>แบ่งเท่ากันทุกคัน</span>
            </button>
          </div>
        </div>

        {/* SKU Balance Verification Strip */}
        <div className="px-4 sm:px-5 py-2.5 bg-slate-50/70 border-b border-slate-200 shrink-0">
          <div className="text-[11px] font-bold text-slate-600 mb-1.5 flex items-center justify-between gap-2">
            <span>ตรวจสอบยอดสินค้ารวมทุกคัน (ต้องตรงกับออเดอร์เดิม 100%):</span>
            {allRowsMatched ? (
              <span className="inline-flex items-center gap-1 text-emerald-700 font-bold">
                <CheckCircle2 className="w-3.5 h-3.5" />
                ยอดสินค้าครบตรงตามเดิมแล้ว
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-rose-600 font-bold">
                <AlertTriangle className="w-3.5 h-3.5" />
                ยอดจัดสรรยังไม่ตรงกับออเดอร์เดิม
              </span>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5 tabular-nums">
            {rowValidation.map((rv) => (
              <div
                key={rv.rowIdx}
                className={`px-2 py-1 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1.5 ${
                  rv.isMatched
                    ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                    : 'bg-rose-50 border-rose-300 text-rose-900'
                }`}
              >
                <Package className="w-3 h-3 shrink-0 opacity-70" />
                <span className="truncate max-w-[200px]">
                  {rv.isFreebie ? '[แถม] ' : ''}
                  {rv.row.productName}
                </span>
                <span className="font-mono font-extrabold">
                  {rv.allocatedQty.toLocaleString()}/{rv.targetQty.toLocaleString()}
                </span>
                {!rv.isMatched && (
                  <span className="font-mono text-[10px] font-extrabold text-rose-700">
                    ({rv.diff > 0 ? `ขาด ${rv.diff}` : `เกิน ${Math.abs(rv.diff)}`})
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Body: Per-Truck Allocation Grid */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 bg-slate-50/40">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {truckDrafts.map((tr, tIdx) => {
              const summary = truckSummaries[tIdx];
              return (
                <div
                  key={tIdx}
                  className={`rounded-xl border bg-white p-3.5 space-y-3 transition-colors tabular-nums ${
                    summary?.isEmpty
                      ? 'border-rose-300 bg-rose-50/20'
                      : summary?.isOver550
                      ? 'border-amber-300'
                      : 'border-slate-200'
                  }`}
                >
                  {/* Truck Card Header */}
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-6 h-6 rounded-lg bg-[#0F766E] text-white text-xs font-extrabold inline-flex items-center justify-center shrink-0">
                        {tIdx + 1}
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5">
                          <span>คันที่ {tIdx + 1}</span>
                          <span className="font-mono text-[11px] font-bold text-[#0F766E]">
                            #{summary?.orderNumber}
                          </span>
                        </div>
                      </div>
                    </div>

                    <span
                      className={`px-2 py-0.5 rounded-md font-mono text-xs font-extrabold border whitespace-nowrap ${
                        summary?.isEmpty
                          ? 'bg-rose-50 text-rose-700 border-rose-200'
                          : summary?.isOver550
                          ? 'bg-amber-50 text-amber-800 border-amber-300'
                          : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      }`}
                    >
                      {(summary?.totalPacks ?? 0).toLocaleString()} แพค
                      {summary?.isOver550 ? ' (>550)' : ''}
                    </span>
                  </div>

                  {/* Optional Preferred Round for this Split Truck */}
                  <div className="flex items-center gap-2">
                    <Truck className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <select
                      value={tr.targetRound}
                      disabled={isSaving}
                      onChange={(e) =>
                        handleUpdateTargetRound(
                          tIdx,
                          e.target.value as SalesDeliveryRoundName | ''
                        )
                      }
                      aria-label={`รอบจัดส่งสำหรับคันที่ ${tIdx + 1}`}
                      className="h-8 flex-1 px-2 rounded-lg border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-800 focus:outline-none focus:border-[#0F766E] cursor-pointer"
                    >
                      <option value="">ตามรอบเดิม / รอระบุรอบ</option>
                      {SALES_DELIVERY_ROUNDS.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Per-SKU Quantities */}
                  <div className="space-y-1.5">
                    {originalRows.map((row, rowIdx) => {
                      const val = tr.quantities[rowIdx] ?? 0;
                      const ppu = Math.max(1, Number(row.packsPerUnit) || 1);
                      const rowPacks = row.isNonWater ? 0 : val * ppu;
                      const isFreebie = isFreebieOnlineOrderRow(row);

                      return (
                        <div
                          key={rowIdx}
                          className="flex items-center justify-between gap-2 text-xs py-1 px-2 rounded-lg bg-slate-50/80 border border-slate-100"
                        >
                          <div className="min-w-0 flex-1">
                            <div
                              className="font-semibold text-slate-800 truncate"
                              title={row.productName}
                            >
                              {isFreebie && (
                                <span className="text-[10px] font-bold text-amber-700 mr-1">
                                  [แถม]
                                </span>
                              )}
                              {row.productName}
                            </div>
                            <div className="text-[10px] text-slate-400">
                              {row.isNonWater
                                ? 'สินค้าทั่วไป'
                                : `${rowPacks.toLocaleString()} แพค${ppu > 1 ? ` (×${ppu})` : ''}`}
                            </div>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <input
                              type="number"
                              min={0}
                              max={row.quantity}
                              value={val}
                              disabled={isSaving}
                              onChange={(e) => handleUpdateQty(tIdx, rowIdx, e.target.value)}
                              aria-label={`จำนวน ${row.productName} คันที่ ${tIdx + 1}`}
                              className="w-20 h-8 px-2 rounded-lg border border-slate-200 bg-white font-mono text-xs font-extrabold text-right text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-[#0F766E]"
                            />
                            <span className="text-[10px] text-slate-500 w-7">
                              {ppu > 1 ? 'ชุด' : 'แพค'}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {summary?.isEmpty && (
                    <div className="text-[11px] font-bold text-rose-600">
                      กรุณาใส่สินค้าอย่างน้อย 1 รายการในคันนี้ หรือลดจำนวนคันลง
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {over550Count > 0 && (
            <div className="mt-3 rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-900 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                มีรถ {over550Count} คันที่มียอดเกิน {SALES_TRUCK_SPLIT_THRESHOLD_PACKS} แพค — แนะนำเพิ่มเป็น{' '}
                <strong>{recommendedTruckCount} คัน</strong> หรือปรับจำนวนแต่ละคันให้ไม่เกิน{' '}
                {SALES_TRUCK_SPLIT_THRESHOLD_PACKS} แพค
              </span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-5 py-3 bg-white border-t border-slate-200 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <div className="text-xs text-slate-500">
            ออเดอร์เดิม <span className="font-mono font-bold text-slate-800">#{order.orderNumber}</span>{' '}
            จะถูกแยกเป็น{' '}
            <strong className="text-[#0F766E]">{truckCount} ออเดอร์ย่อย</strong> เพื่อจัดลงรถแต่ละคันหรือคนละรอบได้ทันที
          </div>

          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              disabled={isSaving}
              onClick={onClose}
              className="h-9 px-4 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              ยกเลิก
            </button>
            <button
              type="button"
              disabled={!canSubmit}
              onClick={() => void handleConfirm()}
              className="h-9 px-4 rounded-xl bg-[#0F766E] hover:bg-teal-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-xs disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {isSaving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <GitBranch className="w-3.5 h-3.5" />
              )}
              <span>
                {isSaving
                  ? 'กำลังแตกออเดอร์ลงฐานข้อมูล...'
                  : `ยืนยันแตกออเดอร์เป็น ${truckCount} คัน`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
