import React, { useEffect, useState } from 'react';
import { ArrowRightCircle, Calendar, History, Loader2, X } from 'lucide-react';
import { OnlineGroupedOrder } from '../utils/onlineOrderCsv';
import { CARRYOVER_REASON_PRESETS } from '../utils/carryoverUtils';

interface OnlineRolloverModalProps {
  isOpen: boolean;
  title: string;
  subtitle?: string;
  orders: OnlineGroupedOrder[];
  defaultTargetDate: string;
  selectedPlanDate: string;
  isSubmitting: boolean;
  formatThaiShortDate: (iso: string) => string;
  getThaiWeekdayLabel: (iso: string) => string;
  onClose: () => void;
  onRolloverToDate: (targetDate: string, reason?: string) => Promise<void>;
  onDeferOnly: (reason?: string) => Promise<void>;
}

export const OnlineRolloverModal: React.FC<OnlineRolloverModalProps> = ({
  isOpen,
  title,
  subtitle,
  orders,
  defaultTargetDate,
  selectedPlanDate,
  isSubmitting,
  formatThaiShortDate,
  getThaiWeekdayLabel,
  onClose,
  onRolloverToDate,
  onDeferOnly,
}) => {
  const [targetDate, setTargetDate] = useState(defaultTargetDate);
  const [reasonPreset, setReasonPreset] = useState<string>(CARRYOVER_REASON_PRESETS[0]);
  const [customReason, setCustomReason] = useState('');

  useEffect(() => {
    if (isOpen) {
      setTargetDate(defaultTargetDate);
      setReasonPreset(CARRYOVER_REASON_PRESETS[0]);
      setCustomReason('');
    }
  }, [isOpen, defaultTargetDate]);

  if (!isOpen || orders.length === 0) return null;

  const totalPacks = orders.reduce((s, o) => s + o.totalPacks, 0);
  const repeatedWillBeCount = orders.filter((o) => o.carryoverMeta.round >= 1).length;
  const effectiveReason = customReason.trim() || reasonPreset.trim() || undefined;
  const isSameDate = !targetDate || targetDate === selectedPlanDate;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/45 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={() => !isSubmitting && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-lg bg-white rounded-t-2xl sm:rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[88dvh]"
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-bold text-slate-900">{title}</h3>
            {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={() => !isSubmitting && onClose()}
            aria-label="ปิดหน้าต่าง"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 space-y-4 overflow-y-auto">
          {/* Summary */}
          <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3.5 space-y-1 tabular-nums">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-xs font-semibold text-slate-600">งานที่ยังไม่สำเร็จที่จะยกยอด</span>
              <span className="text-sm font-bold text-slate-900">
                {orders.length} จุด · {totalPacks.toLocaleString()} แพค
              </span>
            </div>
            <p className="text-[11px] text-slate-500 leading-relaxed">
              ออเดอร์ที่จัดส่งสำเร็จแล้วหรือยกเลิกแล้วจะไม่ถูกแตะต้อง · ระบบจะล้างสายรถเดิมเพื่อจัดลงรถใหม่อัตโนมัติโดยให้สิทธิ์ขึ้นรถก่อนงานใหม่ (2A) พร้อมนับรอบยกยอด (3A)
            </p>
            {repeatedWillBeCount > 0 && (
              <p className="text-[11px] font-bold text-rose-600 pt-0.5">
                คำเตือน: มี {repeatedWillBeCount} จุดที่จะกลายเป็นการยกยอดครั้งที่ 2 ขึ้นไป (ระบบจะไฮไลต์เร่งด่วนให้)
              </p>
            )}
          </div>

          {/* Target Date Picker */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-700 block">
              เลือกวันที่ต้องการนำไปจัดแผนใหม่ (ข้ามวันอาทิตย์ให้อัตโนมัติ)
            </label>
            <div className="flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 bg-white">
              <Calendar className="w-4 h-4 text-[#1D4ED8] shrink-0" />
              <input
                type="date"
                value={targetDate}
                onChange={(e) => setTargetDate(e.target.value)}
                className="flex-1 bg-transparent text-sm font-bold text-slate-900 focus:outline-none cursor-pointer tabular-nums"
              />
              {targetDate && (
                <span className="text-xs font-semibold text-slate-500 whitespace-nowrap">
                  วัน{getThaiWeekdayLabel(targetDate)} ({formatThaiShortDate(targetDate)})
                </span>
              )}
            </div>
            {isSameDate && (
              <p className="text-[11px] text-rose-600 font-medium">
                กรุณาเลือกวันถัดไปที่ไม่ซ้ำกับรอบวันที่ {formatThaiShortDate(selectedPlanDate)}
              </p>
            )}
          </div>

          {/* Reason Presets */}
          <div className="space-y-2">
            <label className="text-xs font-bold text-slate-700 block">
              สาเหตุที่ส่งไม่หมด (บันทึกลงประวัติยกยอด)
            </label>
            <div className="flex flex-wrap gap-1.5">
              {CARRYOVER_REASON_PRESETS.map((preset) => {
                const active = reasonPreset === preset && !customReason.trim();
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      setReasonPreset(preset);
                      setCustomReason('');
                    }}
                    className={`h-8 px-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-50 text-slate-700 border border-slate-200 hover:bg-slate-100'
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
              placeholder="หรือระบุสาเหตุเพิ่มเติมเอง..."
              className="w-full h-9 px-3 rounded-xl border border-slate-200 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
            />
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-4 sm:px-5 py-3 bg-slate-50 border-t border-slate-100 flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => void onDeferOnly(effectiveReason)}
            disabled={isSubmitting}
            className="h-9 px-3 rounded-xl bg-white hover:bg-amber-50 text-amber-800 border border-amber-200 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-50"
          >
            <History className="w-3.5 h-3.5" />
            <span>พักไว้ในถาดงานค้างวันนี้ก่อน</span>
          </button>

          <button
            type="button"
            onClick={() => void onRolloverToDate(targetDate, effectiveReason)}
            disabled={isSubmitting || isSameDate}
            className="h-9 px-4 rounded-xl bg-[#1D4ED8] hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-50"
          >
            {isSubmitting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <ArrowRightCircle className="w-3.5 h-3.5" />
            )}
            <span>
              ยกยอดไป {formatThaiShortDate(targetDate)} ({orders.length} จุด)
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
