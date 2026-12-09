import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertOctagon,
  BellRing,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Loader2,
  PackageX,
  Phone,
  RotateCcw,
  User,
  Volume2,
} from 'lucide-react';
import { OnlineGroupedOrder } from '../utils/onlineOrderCsv';
import { triggerUrgentCancelFeedback } from '../utils/audio';
import {
  fireDriverUrgentCancelBrowserNotification,
  parseUrgentCancelMeta,
} from '../utils/urgentCancelUtils';

interface DriverUrgentCancelAlertModalProps {
  unacknowledgedOrders: OnlineGroupedOrder[];
  isAcknowledging: boolean;
  onAcknowledge: (orders: OnlineGroupedOrder[]) => Promise<void> | void;
  driverName?: string;
}

export const DriverUrgentCancelAlertModal: React.FC<DriverUrgentCancelAlertModalProps> = ({
  unacknowledgedOrders,
  isAcknowledging,
  onAcknowledge,
  driverName,
}) => {
  const alertedKeysRef = useRef<Set<string>>(new Set());

  const totalPacksToReturn = useMemo(
    () => unacknowledgedOrders.reduce((sum, o) => sum + (o.totalPacks || 0), 0),
    [unacknowledgedOrders]
  );

  // Play urgent audio + vibration + browser notification when a new unacknowledged cancel arrives
  useEffect(() => {
    if (unacknowledgedOrders.length === 0) return;

    const newOrders = unacknowledgedOrders.filter(
      (ord) => !alertedKeysRef.current.has(ord.orderGroupKey)
    );
    if (newOrders.length === 0) return;

    for (const ord of newOrders) {
      alertedKeysRef.current.add(ord.orderGroupKey);
    }

    triggerUrgentCancelFeedback();
    const first = newOrders[0];
    const newPacks = newOrders.reduce((sum, o) => sum + (o.totalPacks || 0), 0);
    fireDriverUrgentCancelBrowserNotification(
      newOrders.length,
      first.orderNumber,
      first.recipientName,
      newPacks
    );
  }, [unacknowledgedOrders]);

  if (unacknowledgedOrders.length === 0) return null;

  const modalContent = (
    <div
      className="fixed inset-0 z-[99999] flex items-end sm:items-center justify-center bg-slate-950/75 backdrop-blur-sm p-3 sm:p-4 isolate"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="urgent-cancel-modal-title"
    >
      <div className="w-full max-w-lg rounded-2xl bg-white shadow-2xl border border-rose-200 overflow-hidden flex flex-col max-h-[90vh]">
        {/* High-contrast alert header */}
        <div className="bg-rose-600 text-white px-5 py-4 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-xl bg-white/15 flex items-center justify-center shrink-0 mt-0.5">
              <AlertOctagon className="w-6 h-6 text-white" />
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-rose-100">
                แจ้งเตือนด่วนจากทีมแอดมิน{driverName ? ` · ${driverName}` : ''}
              </p>
              <h2
                id="urgent-cancel-modal-title"
                className="text-lg sm:text-xl font-bold leading-snug mt-0.5"
              >
                ยกเลิกจัดส่งด่วน {unacknowledgedOrders.length} ออเดอร์
              </h2>
              <p className="text-xs sm:text-sm text-rose-100 mt-0.5">
                ห้ามนำส่งจุดด้านล่าง ระบบนำออกจากแผนแล้ว กรุณานำสินค้าคืนคลัง
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => triggerUrgentCancelFeedback()}
            className="p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white transition-colors shrink-0"
            title="เล่นเสียงแจ้งเตือนอีกครั้ง"
            aria-label="เล่นเสียงแจ้งเตือนอีกครั้ง"
          >
            <Volume2 className="w-4 h-4" />
          </button>
        </div>

        {/* Summary strip */}
        <div className="px-5 py-3 bg-rose-50 border-b border-rose-100 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-rose-800 text-xs sm:text-sm font-semibold">
            <PackageX className="w-4 h-4 text-rose-600 shrink-0" />
            <span>ยอดสินค้าที่ต้องนำกลับคืนคลัง</span>
          </div>
          <span className="text-base sm:text-lg font-extrabold text-rose-700 tabular-nums">
            {totalPacksToReturn.toLocaleString()} แพค
          </span>
        </div>

        {/* Itemized cancelled orders */}
        <div className="overflow-y-auto px-5 py-4 space-y-3 bg-slate-50/70">
          {unacknowledgedOrders.map((ord) => {
            const meta = parseUrgentCancelMeta(ord.sellerNote, 'cancelled');
            const waterItems = ord.items.filter((it) => !it.isNonWater);
            return (
              <div
                key={ord.orderGroupKey}
                className="rounded-xl bg-white border border-rose-200 p-3.5 shadow-xs space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-sm font-bold text-slate-900">
                        #{ord.orderNumber}
                      </span>
                      {meta.cancelledTimeLabel && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-rose-700 bg-rose-50 border border-rose-200 px-1.5 py-0.5 rounded-md tabular-nums">
                          <Clock className="w-3 h-3" />
                          ยกเลิก {meta.cancelledTimeLabel} น.
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex items-center gap-2 text-sm font-semibold text-slate-800 flex-wrap">
                      <span className="inline-flex items-center gap-1">
                        <User className="w-3.5 h-3.5 text-slate-400" />
                        {ord.recipientName || '-'}
                      </span>
                      {ord.phone && (
                        <span className="inline-flex items-center gap-1 text-xs font-normal text-slate-500 font-mono">
                          <Phone className="w-3 h-3 text-slate-400" />
                          {ord.phone}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-sm font-extrabold text-rose-700 tabular-nums">
                      {ord.totalPacks} แพค
                    </div>
                    <div className="text-[11px] text-slate-500">คืนคลัง</div>
                  </div>
                </div>

                {ord.address && (
                  <p className="text-xs text-slate-600 leading-relaxed line-clamp-2">
                    {ord.address}
                  </p>
                )}

                {waterItems.length > 0 && (
                  <div className="text-xs text-slate-700 bg-slate-50 border border-slate-200/80 rounded-lg px-2.5 py-1.5 space-y-0.5">
                    {waterItems.map((it, idx) => (
                      <div key={`${ord.orderGroupKey}-it-${idx}`} className="flex items-center justify-between gap-2">
                        <span className="truncate">{it.productName}</span>
                        <span className="font-semibold tabular-nums shrink-0 text-slate-900">
                          {it.totalPacks} แพค
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="pt-1.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs">
                  <span className="text-rose-700 font-medium">
                    เหตุผล: {meta.reason || 'แอดมินแจ้งยกเลิกด่วน'}
                  </span>
                  {meta.cancelledBy && (
                    <span className="text-slate-600 shrink-0">
                      ผู้ส่งเคส:{' '}
                      <strong className="font-semibold text-slate-900">{meta.cancelledBy}</strong>
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Action footer — large touch target for mobile drivers */}
        <div className="p-4 bg-white border-t border-slate-200">
          <button
            type="button"
            disabled={isAcknowledging}
            onClick={() => onAcknowledge(unacknowledgedOrders)}
            className="w-full min-h-[50px] rounded-xl bg-rose-600 hover:bg-rose-700 active:bg-rose-800 disabled:opacity-60 text-white font-bold text-sm sm:text-base px-4 py-3 flex items-center justify-center gap-2 shadow-sm transition-colors cursor-pointer"
          >
            {isAcknowledging ? (
              <>
                <Loader2 className="w-5 h-5 animate-spin" />
                <span>กำลังบันทึกการรับทราบ...</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="w-5 h-5" />
                <span>รับทราบการยกเลิก · นำสินค้าคืนคลัง</span>
              </>
            )}
          </button>
          <p className="text-[11px] text-slate-500 text-center mt-2">
            เมื่อกดรับทราบ ระบบจะแจ้งสถานะกลับไปยังหน้าจอทีมแอดมินทันที
          </p>
        </div>
      </div>
    </div>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(modalContent, document.body);
  }
  return modalContent;
};

interface DriverReturnToWarehouseBannerProps {
  cancelledOrders: OnlineGroupedOrder[];
  onTriggerAcknowledge?: (orders: OnlineGroupedOrder[]) => void;
  compact?: boolean;
}

export const DriverReturnToWarehouseBanner: React.FC<DriverReturnToWarehouseBannerProps> = ({
  cancelledOrders,
  onTriggerAcknowledge,
  compact = false,
}) => {
  const [expanded, setExpanded] = useState(false);

  const summary = useMemo(() => {
    let totalPacks = 0;
    let ackCount = 0;
    const unacked: OnlineGroupedOrder[] = [];
    for (const ord of cancelledOrders) {
      totalPacks += ord.totalPacks || 0;
      const meta = parseUrgentCancelMeta(ord.sellerNote, 'cancelled');
      if (meta.isAcknowledged) {
        ackCount++;
      } else {
        unacked.push(ord);
      }
    }
    return { totalPacks, ackCount, unacked };
  }, [cancelledOrders]);

  if (cancelledOrders.length === 0) return null;

  return (
    <div
      className={`rounded-xl border border-rose-200 bg-rose-50/95 text-rose-950 shadow-xs overflow-hidden ${
        compact ? 'text-xs' : 'text-sm'
      }`}
    >
      <div
        className={`flex items-center justify-between gap-2.5 ${
          compact ? 'px-3 py-2' : 'px-4 py-3'
        }`}
      >
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="flex items-center gap-2.5 min-w-0 text-left flex-1 cursor-pointer"
        >
          <div className="w-8 h-8 rounded-lg bg-rose-600 text-white flex items-center justify-center shrink-0">
            <RotateCcw className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="font-bold text-rose-900 truncate">
              ยกเลิกด่วน {cancelledOrders.length} ออเดอร์ · คืนคลัง{' '}
              <span className="tabular-nums">{summary.totalPacks.toLocaleString()}</span> แพค
            </div>
            <div className="text-[11px] text-rose-700 truncate">
              นำออกจากคิวส่งแล้ว · รับทราบแล้ว {summary.ackCount}/{cancelledOrders.length} รายการ
            </div>
          </div>
        </button>

        <div className="flex items-center gap-1.5 shrink-0">
          {summary.unacked.length > 0 && onTriggerAcknowledge && (
            <button
              type="button"
              onClick={() => onTriggerAcknowledge(summary.unacked)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition-colors cursor-pointer"
            >
              <BellRing className="w-3.5 h-3.5" />
              <span>กดรับทราบ ({summary.unacked.length})</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="p-1.5 rounded-lg text-rose-700 hover:bg-rose-100 transition-colors cursor-pointer"
            aria-label={expanded ? 'ซ่อนรายการคืนคลัง' : 'ดูรายการคืนคลัง'}
          >
            {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="border-t border-rose-200/80 bg-white px-3.5 py-2.5 space-y-2 max-h-56 overflow-y-auto">
          {cancelledOrders.map((ord) => {
            const meta = parseUrgentCancelMeta(ord.sellerNote, 'cancelled');
            return (
              <div
                key={ord.orderGroupKey}
                className="flex items-start justify-between gap-2 pb-2 last:pb-0 border-b last:border-b-0 border-slate-100 text-xs"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-mono font-bold text-slate-900">#{ord.orderNumber}</span>
                    <span className="font-medium text-slate-700 truncate">
                      {ord.recipientName}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                    <span>{meta.reason || 'ยกเลิกด่วน'}</span>
                    {meta.cancelledBy && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-semibold text-slate-700">
                          แอดมิน: {meta.cancelledBy}
                        </span>
                      </>
                    )}
                    {meta.cancelledTimeLabel && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>ยกเลิก {meta.cancelledTimeLabel} น.</span>
                      </>
                    )}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="font-bold text-rose-700 tabular-nums">{ord.totalPacks} แพค</div>
                  <div
                    className={`text-[10px] font-semibold ${
                      meta.isAcknowledged ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    {meta.isAcknowledged
                      ? `รับทราบแล้ว${meta.acknowledgedTimeLabel ? ` ${meta.acknowledgedTimeLabel}` : ''}`
                      : 'รอรับทราบ'}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
