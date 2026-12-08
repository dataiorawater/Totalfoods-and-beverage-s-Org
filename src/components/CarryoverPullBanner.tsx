import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  Check,
  CheckSquare,
  ListChecks,
  Loader2,
  Square,
  X,
} from 'lucide-react';
import { OnlineGroupedOrder } from '../utils/onlineOrderCsv';
import { CARRYOVER_REASON_PRESETS } from '../utils/carryoverUtils';

export interface PriorDayCarryoverGroup {
  planDate: string;
  orders: OnlineGroupedOrder[];
  totalPacks: number;
  deferredCount: number;
  unfinishedActiveCount: number;
}

interface CarryoverPullBannerProps {
  selectedPlanDate: string;
  priorDateGroups: PriorDayCarryoverGroup[];
  isPulling: boolean;
  formatThaiShortDate: (iso: string) => string;
  onPullOrders: (
    items: Array<{ planDate: string; order: OnlineGroupedOrder }>,
    reason?: string
  ) => Promise<void>;
}

export const CarryoverPullBanner: React.FC<CarryoverPullBannerProps> = ({
  selectedPlanDate,
  priorDateGroups,
  isPulling,
  formatThaiShortDate,
  onPullOrders,
}) => {
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [reasonPreset, setReasonPreset] = useState<string>('');
  const [customReason, setCustomReason] = useState<string>('');

  const allItems = useMemo(() => {
    const list: Array<{
      compositeKey: string;
      planDate: string;
      order: OnlineGroupedOrder;
    }> = [];
    for (const grp of priorDateGroups) {
      for (const ord of grp.orders) {
        list.push({
          compositeKey: `${grp.planDate}::${ord.orderGroupKey}`,
          planDate: grp.planDate,
          order: ord,
        });
      }
    }
    return list;
  }, [priorDateGroups]);

  const totals = useMemo(() => {
    let stops = 0;
    let packs = 0;
    let repeatedCount = 0;
    for (const grp of priorDateGroups) {
      stops += grp.orders.length;
      packs += grp.totalPacks;
      for (const ord of grp.orders) {
        if (ord.carryoverMeta.round >= 1) repeatedCount += 1;
      }
    }
    return { stops, packs, repeatedCount };
  }, [priorDateGroups]);

  const selectedSummary = useMemo(() => {
    let count = 0;
    let packs = 0;
    for (const item of allItems) {
      if (selectedKeys.has(item.compositeKey)) {
        count += 1;
        packs += item.order.totalPacks;
      }
    }
    return { count, packs };
  }, [allItems, selectedKeys]);

  if (priorDateGroups.length === 0 || totals.stops === 0) {
    return null;
  }

  const openPickerModal = () => {
    setSelectedKeys(new Set(allItems.map((i) => i.compositeKey)));
    setReasonPreset('');
    setCustomReason('');
    setIsModalOpen(true);
  };

  const toggleOne = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleDateGroup = (planDate: string, orders: OnlineGroupedOrder[]) => {
    const keys = orders.map((o) => `${planDate}::${o.orderGroupKey}`);
    const allChecked = keys.every((k) => selectedKeys.has(k));
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      for (const k of keys) {
        if (allChecked) next.delete(k);
        else next.add(k);
      }
      return next;
    });
  };

  const handleConfirmSelected = async () => {
    const picked = allItems.filter((i) => selectedKeys.has(i.compositeKey));
    if (picked.length === 0) return;
    const effectiveReason = customReason.trim() || reasonPreset.trim() || undefined;
    await onPullOrders(
      picked.map((p) => ({ planDate: p.planDate, order: p.order })),
      effectiveReason
    );
    setIsModalOpen(false);
  };

  const handlePullAllQuick = async () => {
    await onPullOrders(
      allItems.map((p) => ({ planDate: p.planDate, order: p.order })),
      undefined
    );
  };

  return (
    <>
      {/* 1A: High-visibility Prior-Day Unfinished Carryover Banner */}
      <div className="bg-amber-50/90 border border-amber-200/90 rounded-2xl px-4 py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0 mt-0.5">
            <AlertTriangle className="w-4 h-4" />
          </div>
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 tabular-nums">
              <h3 className="text-[13px] sm:text-sm font-bold text-amber-950">
                พบงานส่งไม่หมด / ค้างจากวันก่อนหน้า {totals.stops} จุด ({totals.packs.toLocaleString()} แพค)
              </h3>
              {totals.repeatedCount > 0 && (
                <span className="text-xs font-bold text-rose-700">
                  · มีออเดอร์เคยยกยอดแล้ว {totals.repeatedCount} จุด
                </span>
              )}
            </div>

            <p className="text-xs text-amber-900/80 leading-relaxed tabular-nums">
              {priorDateGroups
                .map((g) => {
                  const detail: string[] = [];
                  if (g.deferredCount > 0) detail.push(`เลื่อนส่ง ${g.deferredCount}`);
                  if (g.unfinishedActiveCount > 0)
                    detail.push(`ยังไม่ปิดงาน ${g.unfinishedActiveCount}`);
                  return `${formatThaiShortDate(g.planDate)}: ${g.orders.length} จุด${
                    detail.length > 0 ? ` (${detail.join(' · ')})` : ''
                  }`;
                })
                .join('  ·  ')}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={openPickerModal}
            disabled={isPulling}
            className="h-9 px-3 rounded-xl bg-white hover:bg-amber-100/70 text-amber-950 border border-amber-300 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <ListChecks className="w-3.5 h-3.5" />
            <span>เลือกดูรายการ</span>
          </button>

          <button
            type="button"
            onClick={() => void handlePullAllQuick()}
            disabled={isPulling}
            className="h-9 px-3.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            {isPulling ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <ArrowDownToLine className="w-3.5 h-3.5" />
            )}
            <span>
              ดึงทั้งหมดเข้า &ldquo;รอจัดแผน&rdquo; {formatThaiShortDate(selectedPlanDate)} ({totals.stops})
            </span>
          </button>
        </div>
      </div>

      {/* Checklist Picker Modal for Selective Pull */}
      {isModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/45 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => !isPulling && setIsModalOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="เลือกดึงงานค้างจากวันก่อนหน้า"
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-2xl bg-white rounded-t-2xl sm:rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[88dvh]"
          >
            {/* Modal Header */}
            <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-bold text-slate-900">
                  ดึงงานค้างจากวันก่อนเข้า &ldquo;รอจัดแผน&rdquo; วันที่ {formatThaiShortDate(selectedPlanDate)}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  ระบบจะล้างสายรถเดิมและส่งเข้าแถบ &ldquo;รอจัดแผน&rdquo; พร้อมนับรอบเลื่อนส่งและบันทึกเหตุผล เพื่อให้แอดมินจับคู่ลงรถรอบใหม่ได้ชัดเจน
                </p>
              </div>
              <button
                type="button"
                onClick={() => !isPulling && setIsModalOpen(false)}
                aria-label="ปิดหน้าต่าง"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Reason Selector */}
            <div className="px-4 sm:px-5 py-3 bg-slate-50 border-b border-slate-100 space-y-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-semibold text-slate-600 mr-1">
                  ระบุเหตุผล (ถ้ามี):
                </span>
                {CARRYOVER_REASON_PRESETS.map((preset) => {
                  const active = reasonPreset === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setReasonPreset(active ? '' : preset)}
                      className={`h-7 px-2.5 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-slate-900 text-white'
                          : 'bg-white text-slate-600 border border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      {preset}
                    </button>
                  );
                })}
              </div>
              <input
                type="text"
                value={customReason}
                onChange={(e) => setCustomReason(e.target.value)}
                placeholder="หรือพิมพ์หมายเหตุเพิ่มเติม (ถ้าเว้นว่างจะคงเหตุผลเดิมจากคนขับไว้)"
                className="w-full h-8 px-3 rounded-lg bg-white border border-slate-200 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
              />
            </div>

            {/* Grouped Order Checklist */}
            <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
              {priorDateGroups.map((group) => {
                const groupKeys = group.orders.map((o) => `${group.planDate}::${o.orderGroupKey}`);
                const groupAllChecked = groupKeys.every((k) => selectedKeys.has(k));
                return (
                  <div key={group.planDate} className="p-3.5 sm:px-5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => toggleDateGroup(group.planDate, group.orders)}
                        className="inline-flex items-center gap-2 text-xs font-bold text-slate-900 hover:text-blue-700 cursor-pointer tabular-nums"
                      >
                        {groupAllChecked ? (
                          <CheckSquare className="w-4 h-4 text-blue-600 shrink-0" />
                        ) : (
                          <Square className="w-4 h-4 text-slate-400 shrink-0" />
                        )}
                        <span>
                          รอบวันที่ {formatThaiShortDate(group.planDate)} · {group.orders.length} จุด ·{' '}
                          {group.totalPacks.toLocaleString()} แพค
                        </span>
                      </button>
                    </div>

                    <div className="divide-y divide-slate-100 border border-slate-200/80 rounded-xl overflow-hidden">
                      {group.orders.map((ord) => {
                        const key = `${group.planDate}::${ord.orderGroupKey}`;
                        const checked = selectedKeys.has(key);
                        const nextRound = ord.carryoverMeta.round + 1;
                        return (
                          <button
                            key={key}
                            type="button"
                            onClick={() => toggleOne(key)}
                            className={`w-full text-left px-3 py-2.5 flex items-start gap-2.5 transition-colors cursor-pointer ${
                              checked ? 'bg-blue-50/40 hover:bg-blue-50/70' : 'bg-white hover:bg-slate-50'
                            }`}
                          >
                            <span
                              className={`mt-0.5 w-4 h-4 rounded flex items-center justify-center shrink-0 border ${
                                checked
                                  ? 'bg-blue-600 border-blue-600 text-white'
                                  : 'bg-white border-slate-300'
                              }`}
                            >
                              {checked && <Check className="w-3 h-3" />}
                            </span>
                            <div className="flex-1 min-w-0">
                              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
                                <span className="text-xs font-bold text-slate-900 truncate">
                                  {ord.recipientName || ord.orderNumber}
                                </span>
                                <span className="text-[11px] font-mono font-bold text-slate-700 tabular-nums shrink-0">
                                  {ord.totalPacks} แพค · ปณ. {ord.postalCode}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                                <span className="font-mono">{ord.orderNumber}</span>
                                <span>·</span>
                                <span
                                  className={
                                    ord.deliveryStatus === 'deferred'
                                      ? 'text-amber-700 font-semibold'
                                      : 'text-slate-600 font-medium'
                                  }
                                >
                                  {ord.deliveryStatus === 'deferred' ? 'เลื่อนส่ง' : 'ยังไม่ปิดงาน'}
                                </span>
                                {ord.assignedRoute && (
                                  <>
                                    <span>·</span>
                                    <span>{ord.assignedRoute}</span>
                                  </>
                                )}
                                {nextRound >= 2 && (
                                  <>
                                    <span>·</span>
                                    <span className="text-rose-600 font-bold">
                                      จะถูกยกยอดครั้งที่ {nextRound}
                                    </span>
                                  </>
                                )}
                              </div>
                              {(ord.carryoverMeta.deferredReason || ord.carryoverMeta.detailLabel) && (
                                <p className="text-[11px] text-amber-800 mt-0.5 truncate">
                                  {ord.carryoverMeta.detailLabel ||
                                    `หมายเหตุ: ${ord.carryoverMeta.deferredReason}`}
                                </p>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Footer */}
            <div className="px-4 sm:px-5 py-3 bg-slate-50 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-600 tabular-nums">
                เลือกแล้ว {selectedSummary.count} จุด · {selectedSummary.packs.toLocaleString()} แพค
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  disabled={isPulling}
                  className="h-9 px-3.5 rounded-xl bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
                >
                  ยกเลิก
                </button>
                <button
                  type="button"
                  onClick={() => void handleConfirmSelected()}
                  disabled={isPulling || selectedSummary.count === 0}
                  className="h-9 px-4 rounded-xl bg-[#1D4ED8] hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-50"
                >
                  {isPulling ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ArrowDownToLine className="w-3.5 h-3.5" />
                  )}
                  <span>
                    ดึงเข้า &ldquo;รอจัดแผน&rdquo; ({selectedSummary.count})
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
