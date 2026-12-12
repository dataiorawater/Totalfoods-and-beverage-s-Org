import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Loader2,
  Printer,
  Truck,
  X,
} from 'lucide-react';
import type { FleetVehicle, Product } from '../types';
import {
  SALES_DELIVERY_ROUNDS,
  type SalesDeliveryRoundName,
  type SalesRoundSlotGroup,
} from '../utils/onlineOrderCsv';
import {
  buildSalesPickListDataset,
  printSalesDeliveryPickList,
} from '../services/salesPickListPrint';

interface SalesPickListPrintModalProps {
  isOpen: boolean;
  planDateLabel: string;
  roundSlotGroups: SalesRoundSlotGroup[];
  fleetVehicles: FleetVehicle[];
  products: Product[];
  preparerName?: string;
  onClose: () => void;
  onShowToast?: (type: 'success' | 'error' | 'info', title: string, message: string) => void;
}

export const SalesPickListPrintModal: React.FC<SalesPickListPrintModalProps> = ({
  isOpen,
  planDateLabel,
  roundSlotGroups,
  fleetVehicles,
  products,
  preparerName,
  onClose,
  onShowToast,
}) => {
  const [selectedRounds, setSelectedRounds] = useState<SalesDeliveryRoundName[]>([]);
  const [isPrinting, setIsPrinting] = useState(false);

  // Full 4-round dataset for per-round preview counts
  const allRoundsDataset = useMemo(
    () =>
      buildSalesPickListDataset({
        planDateLabel,
        selectedRounds: [...SALES_DELIVERY_ROUNDS],
        roundSlotGroups,
        fleetVehicles,
        products,
      }),
    [planDateLabel, roundSlotGroups, fleetVehicles, products]
  );

  // Auto-select all rounds that have assigned trucks when modal opens
  useEffect(() => {
    if (!isOpen) return;
    const activeRounds = allRoundsDataset.sections
      .filter((s) => s.truckCount > 0)
      .map((s) => s.roundName);
    setSelectedRounds(activeRounds.length > 0 ? activeRounds : [SALES_DELIVERY_ROUNDS[0]]);
  }, [isOpen, allRoundsDataset.sections]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isPrinting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isPrinting, onClose]);

  const orderedSelectedRounds = useMemo(
    () => SALES_DELIVERY_ROUNDS.filter((r) => selectedRounds.includes(r)),
    [selectedRounds]
  );

  const selectedDataset = useMemo(
    () =>
      buildSalesPickListDataset({
        planDateLabel,
        selectedRounds: orderedSelectedRounds,
        roundSlotGroups,
        fleetVehicles,
        products,
      }),
    [planDateLabel, orderedSelectedRounds, roundSlotGroups, fleetVehicles, products]
  );

  const toggleRound = (roundName: SalesDeliveryRoundName) => {
    setSelectedRounds((prev) =>
      prev.includes(roundName)
        ? prev.filter((r) => r !== roundName)
        : [...prev, roundName]
    );
  };

  const handleSelectActiveRounds = () => {
    const active = allRoundsDataset.sections
      .filter((s) => s.truckCount > 0)
      .map((s) => s.roundName);
    setSelectedRounds(active.length > 0 ? active : [...SALES_DELIVERY_ROUNDS]);
  };

  const handleSelectAllRounds = () => {
    setSelectedRounds([...SALES_DELIVERY_ROUNDS]);
  };

  const handlePrintNow = async () => {
    if (orderedSelectedRounds.length === 0 || isPrinting) return;
    setIsPrinting(true);
    try {
      await printSalesDeliveryPickList({
        planDateLabel,
        selectedRounds: orderedSelectedRounds,
        roundSlotGroups,
        fleetVehicles,
        products,
        preparerName,
      });
      onShowToast?.(
        'success',
        'เปิดหน้าต่างพิมพ์ใบ Pick List แล้ว',
        `รวม ${orderedSelectedRounds.length} รอบ · ${selectedDataset.grandTotal.truckCount} คัน · ${selectedDataset.grandTotal.totalPacks.toLocaleString()} แพค`
      );
    } catch (err: any) {
      onShowToast?.(
        'error',
        'ไม่สามารถสั่งพิมพ์ใบ Pick List ได้',
        err?.message || 'กรุณาลองกดพิมพ์ใหม่อีกครั้ง'
      );
    } finally {
      setIsPrinting(false);
    }
  };

  if (!isOpen) return null;

  const formatCell = (val: number) => (val > 0 ? val.toLocaleString() : '-');

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={() => {
        if (!isPrinting) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="พิมพ์แผนจัดส่งงานเซลล์ (ใบ Pick List)"
    >
      <div
        className="bg-white rounded-t-2xl sm:rounded-2xl border border-slate-200 shadow-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 bg-slate-50/90 flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
              <Printer className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-extrabold text-slate-900 leading-tight truncate">
                พิมพ์แผนจัดส่งงานเซลล์ (ใบ Pick List)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                วันที่จัดส่ง <strong className="text-slate-800">{planDateLabel}</strong> · เลือกพิมพ์ได้พร้อมกันมากกว่า 1 รอบ พร้อมไฮไลท์แถวน้ำฮาวายสีเทาอ่อน
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isPrinting}
            onClick={onClose}
            aria-label="ปิดหน้าต่างพิมพ์ใบ Pick List"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition-colors cursor-pointer disabled:opacity-50"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* 1. Multi-Round Selection Checkboxes */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-slate-800">
                เลือกรอบจัดส่งที่ต้องการรวมพิมพ์ในใบ Pick List (เลือกได้หลายรอบ)
              </div>
              <div className="flex items-center gap-1.5 text-[11px]">
                <button
                  type="button"
                  onClick={handleSelectActiveRounds}
                  className="px-2.5 py-1 rounded-lg bg-teal-50 hover:bg-teal-100 text-[#0F766E] border border-teal-200 font-semibold cursor-pointer"
                >
                  เลือกรอบที่มีงาน
                </button>
                <button
                  type="button"
                  onClick={handleSelectAllRounds}
                  className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 font-semibold cursor-pointer"
                >
                  เลือกทั้ง 4 รอบ
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedRounds([])}
                  className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 text-slate-500 border border-slate-200 font-semibold cursor-pointer"
                >
                  ล้างการเลือก
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 tabular-nums">
              {allRoundsDataset.sections.map((sec) => {
                const isChecked = selectedRounds.includes(sec.roundName);
                const hasWork = sec.truckCount > 0;
                return (
                  <button
                    key={sec.roundName}
                    type="button"
                    onClick={() => toggleRound(sec.roundName)}
                    className={`text-left rounded-xl border p-3 transition-colors cursor-pointer flex items-start gap-2.5 ${
                      isChecked
                        ? 'border-[#0F766E] bg-teal-50/60 ring-1 ring-teal-500/20'
                        : hasWork
                        ? 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/70'
                        : 'border-slate-200/80 bg-slate-50/60 text-slate-500 hover:border-slate-300'
                    }`}
                  >
                    <span
                      className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${
                        isChecked
                          ? 'bg-[#0F766E] border-[#0F766E] text-white'
                          : 'bg-white border-slate-300'
                      }`}
                    >
                      {isChecked && <Check className="w-3 h-3 stroke-[3]" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-extrabold text-slate-900 truncate">
                        {sec.roundName}
                      </div>
                      <div className="text-[11px] text-slate-600 mt-0.5 font-mono">
                        {hasWork
                          ? `${sec.truckCount} คัน · ${sec.subtotal.totalPacks.toLocaleString()} แพค`
                          : 'ยังไม่มีงานลงรถ'}
                      </div>
                      {sec.hawaiiRowCount > 0 && (
                        <div className="text-[10px] font-bold text-slate-700 mt-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-200/90 border border-slate-300">
                          <span>น้ำฮาวาย {sec.hawaiiRowCount} แถว</span>
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. Legend + Grand Metrics Preview */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
            <div className="flex items-center gap-2 text-slate-700">
              <span className="inline-block w-5 h-3.5 rounded-xs bg-[#E5E7EB] border border-slate-400 shrink-0" />
              <span>
                แถวสีเทาอ่อนบางๆ + ป้าย <strong className="text-slate-900">[ฮาวาย]</strong> คือออเดอร์น้ำฮาวาย (คมชัดเมื่อพิมพ์ขาว-ดำ)
              </span>
            </div>
            <div className="font-mono font-bold text-slate-900">
              รวมที่เลือก: {selectedDataset.grandTotal.roundCount} รอบ ·{' '}
              {selectedDataset.grandTotal.truckCount} คัน ·{' '}
              {selectedDataset.grandTotal.totalPacks.toLocaleString()} แพค
            </div>
          </div>

          {/* 3. Live Compact Pick List Preview */}
          {orderedSelectedRounds.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-xs text-slate-500">
              กรุณาติ๊กเลือกอย่างน้อย 1 รอบจัดส่งด้านบนเพื่อดูตัวอย่างและสั่งพิมพ์ใบ Pick List
            </div>
          ) : (
            <div className="space-y-3">
              {selectedDataset.sections.map((sec) => (
                <div
                  key={sec.roundName}
                  className="rounded-xl border border-slate-200 overflow-hidden"
                >
                  <div className="px-3.5 py-2 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
                    <span className="font-extrabold">{sec.roundName}</span>
                    <span className="text-slate-200 font-mono text-[11px]">
                      {sec.truckCount} คัน · {sec.orderCount} ออเดอร์ ·{' '}
                      {sec.subtotal.totalPacks.toLocaleString()} แพค
                    </span>
                  </div>

                  {sec.rows.length === 0 ? (
                    <div className="px-4 py-5 text-center text-xs text-slate-500 bg-white">
                      ยังไม่มีออเดอร์จัดลงรถใน {sec.roundName}
                    </div>
                  ) : (
                    <div className="overflow-x-auto bg-white">
                      <table className="w-full border-collapse text-xs tabular-nums">
                        <thead>
                          <tr className="bg-slate-100 border-b border-slate-200 text-[11px] font-bold text-slate-700">
                            <th className="py-2 px-2.5 text-center w-10">#</th>
                            <th className="py-2 px-2.5 text-left">ชื่อรถขนส่ง / คนขับ</th>
                            <th className="py-2 px-2.5 text-center w-28">ทะเบียน</th>
                            <th className="py-2 px-2.5 text-left w-44">ยี่ห้อน้ำ</th>
                            <th className="py-2 px-2 text-right w-16">350ml</th>
                            <th className="py-2 px-2 text-right w-16">600ml</th>
                            <th className="py-2 px-2 text-right w-16">1500ml</th>
                            <th className="py-2 px-2 text-right w-16">อื่นๆ</th>
                            <th className="py-2 px-2.5 text-right w-20">รวมแพค</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                          {sec.rows.map((row) => (
                            <tr
                              key={row.rowKey}
                              className={row.isHawaii ? 'bg-[#E5E7EB]' : 'bg-white'}
                            >
                              <td className="py-2 px-2.5 text-center font-mono font-bold text-slate-700">
                                {row.isContinuationOfSameTruck ? '↳' : row.slotIndex}
                              </td>
                              <td className="py-2 px-2.5">
                                <div className="font-bold text-slate-900 leading-snug">
                                  {row.vehicleName}
                                </div>
                                {row.customerRefs.length > 0 && (
                                  <div className="text-[10px] text-slate-600 truncate max-w-[260px]">
                                    {row.orderRefs.map((n) => `#${n}`).join(', ')} ·{' '}
                                    {row.customerRefs.join(', ')}
                                  </div>
                                )}
                              </td>
                              <td className="py-2 px-2.5 text-center font-mono font-bold text-slate-900 whitespace-nowrap">
                                {row.vehiclePlate}
                              </td>
                              <td className="py-2 px-2.5">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  {row.isHawaii && (
                                    <span className="px-1 py-0.2 rounded-xs border border-slate-900 bg-white text-[10px] font-extrabold text-slate-900 leading-tight">
                                      ฮาวาย
                                    </span>
                                  )}
                                  <span
                                    className={
                                      row.isHawaii
                                        ? 'font-extrabold text-slate-950'
                                        : 'font-semibold text-slate-800'
                                    }
                                  >
                                    {row.brandLabel}
                                  </span>
                                </div>
                                {row.otherItemNotes.length > 0 && (
                                  <div className="text-[10px] text-slate-600 mt-0.5">
                                    {row.otherItemNotes.join(', ')}
                                  </div>
                                )}
                              </td>
                              <td className="py-2 px-2 text-right font-mono text-slate-800">
                                {formatCell(row.qty350)}
                              </td>
                              <td className="py-2 px-2 text-right font-mono text-slate-800">
                                {formatCell(row.qty600)}
                              </td>
                              <td className="py-2 px-2 text-right font-mono text-slate-800">
                                {formatCell(row.qty1500)}
                              </td>
                              <td className="py-2 px-2 text-right font-mono text-slate-800">
                                {formatCell(row.qtyOther)}
                              </td>
                              <td className="py-2 px-2.5 text-right font-mono font-extrabold text-slate-950">
                                {row.totalPacks.toLocaleString()}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot>
                          <tr className="bg-slate-50 border-t border-slate-300 font-extrabold text-slate-900">
                            <td colSpan={4} className="py-2 px-2.5 text-right text-[11px]">
                              รวม {sec.roundName} ({sec.truckCount} คัน)
                            </td>
                            <td className="py-2 px-2 text-right font-mono">
                              {formatCell(sec.subtotal.qty350)}
                            </td>
                            <td className="py-2 px-2 text-right font-mono">
                              {formatCell(sec.subtotal.qty600)}
                            </td>
                            <td className="py-2 px-2 text-right font-mono">
                              {formatCell(sec.subtotal.qty1500)}
                            </td>
                            <td className="py-2 px-2 text-right font-mono">
                              {formatCell(sec.subtotal.qtyOther)}
                            </td>
                            <td className="py-2 px-2.5 text-right font-mono">
                              {sec.subtotal.totalPacks.toLocaleString()}
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  )}
                </div>
              ))}

              {/* Grand Summary Preview */}
              {selectedDataset.brandGrandTotals.length > 0 && (
                <div className="rounded-xl border border-slate-300 overflow-hidden bg-white">
                  <div className="px-3.5 py-2 bg-slate-100 border-b border-slate-300 text-xs font-extrabold text-slate-900 flex items-center justify-between gap-2 tabular-nums">
                    <span className="inline-flex items-center gap-1.5">
                      <Truck className="w-3.5 h-3.5 text-slate-700" />
                      <span>สรุปยอดเบิกน้ำรวมท้ายใบ (แยกตามยี่ห้อ)</span>
                    </span>
                    <span className="font-mono">
                      {selectedDataset.grandTotal.totalPacks.toLocaleString()} แพค
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-xs tabular-nums">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-600">
                          <th className="py-1.5 px-3 text-left">ยี่ห้อน้ำ</th>
                          <th className="py-1.5 px-2 text-right w-20">จำนวนรถ</th>
                          <th className="py-1.5 px-2 text-right w-16">350ml</th>
                          <th className="py-1.5 px-2 text-right w-16">600ml</th>
                          <th className="py-1.5 px-2 text-right w-16">1500ml</th>
                          <th className="py-1.5 px-2 text-right w-16">อื่นๆ</th>
                          <th className="py-1.5 px-3 text-right w-24">รวมแพค</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {selectedDataset.brandGrandTotals.map((b) => (
                          <tr
                            key={b.brandKey}
                            className={b.isHawaii ? 'bg-[#E5E7EB]' : 'bg-white'}
                          >
                            <td className="py-2 px-3 font-bold text-slate-900">
                              <span className="inline-flex items-center gap-1.5">
                                {b.isHawaii && (
                                  <span className="px-1 py-0.2 rounded-xs border border-slate-900 bg-white text-[10px] font-extrabold">
                                    ฮาวาย
                                  </span>
                                )}
                                <span>{b.brandLabel}</span>
                              </span>
                            </td>
                            <td className="py-2 px-2 text-right font-mono text-slate-700">
                              {b.truckCount} คัน
                            </td>
                            <td className="py-2 px-2 text-right font-mono">
                              {formatCell(b.qty350)}
                            </td>
                            <td className="py-2 px-2 text-right font-mono">
                              {formatCell(b.qty600)}
                            </td>
                            <td className="py-2 px-2 text-right font-mono">
                              {formatCell(b.qty1500)}
                            </td>
                            <td className="py-2 px-2 text-right font-mono">
                              {formatCell(b.qtyOther)}
                            </td>
                            <td className="py-2 px-3 text-right font-mono font-extrabold text-slate-950">
                              {b.totalPacks.toLocaleString()}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr className="bg-slate-100 border-t-2 border-slate-400 font-extrabold text-slate-950">
                          <td className="py-2 px-3">รวมสุทธิทั้งชุด</td>
                          <td className="py-2 px-2 text-right font-mono">
                            {selectedDataset.grandTotal.truckCount} คัน
                          </td>
                          <td className="py-2 px-2 text-right font-mono">
                            {formatCell(selectedDataset.grandTotal.qty350)}
                          </td>
                          <td className="py-2 px-2 text-right font-mono">
                            {formatCell(selectedDataset.grandTotal.qty600)}
                          </td>
                          <td className="py-2 px-2 text-right font-mono">
                            {formatCell(selectedDataset.grandTotal.qty1500)}
                          </td>
                          <td className="py-2 px-2 text-right font-mono">
                            {formatCell(selectedDataset.grandTotal.qtyOther)}
                          </td>
                          <td className="py-2 px-3 text-right font-mono">
                            {selectedDataset.grandTotal.totalPacks.toLocaleString()}
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-5 py-3 border-t border-slate-200 bg-slate-50/90 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <div className="text-xs text-slate-600 tabular-nums">
            {orderedSelectedRounds.length > 0 ? (
              <span>
                พร้อมพิมพ์ <strong className="text-slate-900">{orderedSelectedRounds.length} รอบ</strong>{' '}
                (A4 แนวนอน · ต่อเนื่องในชุดเดียวพร้อมสรุปท้ายใบ)
              </span>
            ) : (
              <span className="text-amber-700 font-semibold">
                กรุณาเลือกอย่างน้อย 1 รอบจัดส่ง
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              disabled={isPrinting}
              onClick={onClose}
              className="h-9 px-3.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              ยกเลิก
            </button>
            <button
              id="btn-confirm-print-sales-picklist"
              type="button"
              disabled={orderedSelectedRounds.length === 0 || isPrinting}
              onClick={() => void handlePrintNow()}
              className="h-9 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap tabular-nums"
            >
              {isPrinting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Printer className="w-4 h-4" />
              )}
              <span>
                {isPrinting
                  ? 'กำลังเตรียมหน้าพิมพ์...'
                  : `พิมพ์ใบ Pick List (${orderedSelectedRounds.length} รอบ)`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
