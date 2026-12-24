import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CornerUpLeft,
  GitBranch,
  GripVertical,
  History,
  Inbox,
  Loader2,
  MapPin,
  PanelRightClose,
  Search,
  X,
} from 'lucide-react';
import {
  OnlineGroupedOrder,
  SALES_NORMAL_ROUND_BUCKET,
  SALES_TRUCK_SPLIT_THRESHOLD_PACKS,
  SalesDeliveryRoundName,
  SalesStagingRoundBucket,
  parseMultiDropMeta,
} from '../utils/onlineOrderCsv';

export interface SalesStagingDragPayload {
  source: 'pending_sidebar' | 'round_slot';
  orderGroupKey: string;
  orderNumber: string;
  totalPacks: number;
  sourceBucket: SalesStagingRoundBucket;
  sourceRoundName?: SalesDeliveryRoundName;
}

export interface SalesPendingDragSidebarProps {
  selectedPlanDate: string;
  formatThaiShortDate: (isoDate: string) => string;
  pendingRoundOrders: Array<{ ord: OnlineGroupedOrder; timeSlotLabel: string }>;
  priorDayWaitingCount: number;
  activeDragItem: SalesStagingDragPayload | null;
  isSidebarReturnHover: boolean;
  isBusy: boolean;
  isTransferringOrderKey: string | null;
  onClose: () => void;
  onStartDragPendingOrder: (
    e: React.DragEvent<HTMLDivElement>,
    payload: SalesStagingDragPayload
  ) => void;
  onEndDrag: () => void;
  onSidebarDragOver: (e: React.DragEvent<HTMLDivElement>) => void;
  onSidebarDragLeave: (e: React.DragEvent<HTMLDivElement>) => void;
  onSidebarDropReturn: (e: React.DragEvent<HTMLDivElement>) => void;
  onOpenOrderDetail?: (ord: OnlineGroupedOrder) => void;
  onSplitSalesOrder?: (ord: OnlineGroupedOrder) => void;
  onTransferOrderToPiggyback?: (ord: OnlineGroupedOrder) => void | Promise<void>;
  onPullPriorDayToStaging?: () => void | Promise<void>;
  resolveProductDisplay: (ord: OnlineGroupedOrder) => { inlineLabel: string; tooltip: string };
  renderOrderTaxBadge: (ord: OnlineGroupedOrder) => React.ReactNode;
}

export const SalesPendingDragSidebar: React.FC<SalesPendingDragSidebarProps> = ({
  selectedPlanDate,
  formatThaiShortDate,
  pendingRoundOrders,
  priorDayWaitingCount,
  activeDragItem,
  isSidebarReturnHover,
  isBusy,
  isTransferringOrderKey,
  onClose,
  onStartDragPendingOrder,
  onEndDrag,
  onSidebarDragOver,
  onSidebarDragLeave,
  onSidebarDropReturn,
  onOpenOrderDetail,
  onSplitSalesOrder,
  onTransferOrderToPiggyback,
  onPullPriorDayToStaging,
  resolveProductDisplay,
  renderOrderTaxBadge,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const normalizedQuery = searchQuery.trim().toLowerCase();

  const sortedFilteredEntries = useMemo(() => {
    const filtered = !normalizedQuery
      ? pendingRoundOrders
      : pendingRoundOrders.filter(({ ord }) => {
          const prod = resolveProductDisplay(ord).inlineLabel.toLowerCase();
          return (
            (ord.orderNumber || '').toLowerCase().includes(normalizedQuery) ||
            (ord.recipientName || '').toLowerCase().includes(normalizedQuery) ||
            (ord.billNumber || '').toLowerCase().includes(normalizedQuery) ||
            prod.includes(normalizedQuery)
          );
        });
    return [...filtered].sort((a, b) => b.ord.totalPacks - a.ord.totalPacks);
  }, [pendingRoundOrders, normalizedQuery, resolveProductDisplay]);

  const totalPendingPacks = useMemo(
    () => pendingRoundOrders.reduce((sum, item) => sum + item.ord.totalPacks, 0),
    [pendingRoundOrders]
  );

  const isAcceptingRoundReturn = activeDragItem?.source === 'round_slot';

  return (
    <aside
      onDragOver={onSidebarDragOver}
      onDragLeave={onSidebarDragLeave}
      onDrop={onSidebarDropReturn}
      aria-label="แถบการ์ดงานรอระบุรอบ"
      className={`h-full flex flex-col bg-white rounded-2xl border transition-all overflow-hidden tabular-nums ${
        isSidebarReturnHover && isAcceptingRoundReturn
          ? 'border-[#C98A2E] ring-2 ring-amber-300/70 bg-amber-50/20'
          : isAcceptingRoundReturn
          ? 'border-amber-300 border-dashed bg-amber-50/10'
          : 'border-slate-200'
      }`}
    >
      {/* 1. Compact Header */}
      <div className="px-3 py-2.5 bg-[#F8FAFC] border-b border-slate-200 space-y-2 shrink-0">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <div className="w-5 h-5 rounded-md bg-[#C98A2E] text-white flex items-center justify-center shrink-0">
                <Inbox className="w-3 h-3" />
              </div>
              <h3 className="text-xs font-bold text-slate-900 truncate">
                งานรอระบุรอบทั้งหมด
              </h3>
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5 leading-tight">
              <strong className="font-mono text-slate-800">{pendingRoundOrders.length}</strong>{' '}
              รายการ ·{' '}
              <strong className="font-mono text-[#12376A]">
                {totalPendingPacks.toLocaleString()}
              </strong>{' '}
              แพค · ลากวางจองรอบ 1–4 ได้ทันที
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            title="พับปิดแถบขวา"
            aria-label="พับปิดแถบขวา"
            className="h-7 w-7 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-600 hover:text-slate-900 flex items-center justify-center shrink-0 cursor-pointer transition-colors"
          >
            <PanelRightClose className="w-4 h-4" />
          </button>
        </div>

        {/* Search Input */}
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="ค้นหาเลขออเดอร์, ชื่อร้าน, สินค้า, บิล..."
            className="w-full h-7.5 pl-8 pr-7 text-xs bg-white border border-slate-200 rounded-lg text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-[#1D5297] focus:ring-1 focus:ring-[#1D5297]/20"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="ล้างคำค้นหา"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Prior-Day Waiting Quick Pull (if any) */}
        {priorDayWaitingCount > 0 && onPullPriorDayToStaging && (
          <div className="rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-1.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[11px] text-amber-900 min-w-0">
              <History className="w-3.5 h-3.5 text-[#C98A2E] shrink-0" />
              <span className="truncate">
                มีงานค้างวันก่อน{' '}
                <strong className="font-mono">{priorDayWaitingCount}</strong> งาน
              </span>
            </div>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void onPullPriorDayToStaging()}
              className="h-6 px-2 rounded-md bg-[#C98A2E] hover:bg-amber-700 text-white text-[10px] font-bold shrink-0 cursor-pointer disabled:opacity-50 transition-colors"
            >
              ดึงเข้าวันนี้
            </button>
          </div>
        )}
      </div>

      {/* 2. Drop-to-Return Banner (Visible whenever dragging a booked card from Round 1–4) */}
      {isAcceptingRoundReturn && (
        <div
          className={`mx-2.5 mt-2.5 rounded-xl border-2 border-dashed px-3 py-2.5 text-center transition-colors shrink-0 ${
            isSidebarReturnHover
              ? 'border-[#C98A2E] bg-amber-100/80 text-amber-950'
              : 'border-amber-300 bg-amber-50/70 text-amber-900'
          }`}
        >
          <div className="inline-flex items-center gap-1.5 text-xs font-bold">
            <CornerUpLeft className="w-4 h-4 text-[#C98A2E]" />
            <span>
              ปล่อยที่นี่เพื่อคืน #{activeDragItem?.orderNumber} เป็นงานรอระบุรอบ
            </span>
          </div>
          <p className="text-[11px] text-amber-800/80 mt-0.5">
            ช่องในรอบเดิมจะกลับเป็นช่องว่างทันที
          </p>
        </div>
      )}

      {/* 3. Scrollable Ultra-Compact Pending Cards List (No Customer Address) */}
      <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-1.5">
        {sortedFilteredEntries.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-8 text-center space-y-2">
            <div className="w-9 h-9 rounded-xl bg-white border border-slate-200 text-slate-400 flex items-center justify-center mx-auto">
              <Inbox className="w-4 h-4" />
            </div>
            <div className="text-xs font-bold text-slate-700">
              {pendingRoundOrders.length === 0
                ? `ไม่มีงานรอระบุรอบในวันที่ ${formatThaiShortDate(selectedPlanDate)}`
                : 'ไม่พบรายการที่ตรงกับคำค้นหา'}
            </div>
            <p className="text-[11px] text-slate-500">
              {pendingRoundOrders.length === 0
                ? 'สามารถลากการ์ด "รอจัดรถ" จากรอบ 1–4 ด้านซ้ายมาวางในแถบนี้เพื่อคืนเป็นงานรอระบุรอบได้ตลอดเวลา'
                : 'ลองล้างคำค้นหาเพื่อดูรายการทั้งหมด'}
            </p>
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="h-7 px-3 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                ล้างคำค้นหา
              </button>
            )}
          </div>
        ) : (
          sortedFilteredEntries.map(({ ord, timeSlotLabel }) => {
            const isOver550 = ord.totalPacks > SALES_TRUCK_SPLIT_THRESHOLD_PACKS;
            const recommendedTrucks = Math.ceil(
              ord.totalPacks / SALES_TRUCK_SPLIT_THRESHOLD_PACKS
            );
            const isDraggingThis =
              activeDragItem?.source === 'pending_sidebar' &&
              activeDragItem.orderGroupKey === ord.orderGroupKey;
            const isTransferringThis = isTransferringOrderKey === ord.orderGroupKey;
            const prodInfo = resolveProductDisplay(ord);
            const multiDropMeta = parseMultiDropMeta(ord.sellerNote);

            return (
              <div
                key={ord.orderGroupKey}
                draggable={!isBusy && !isTransferringThis}
                onDragStart={(e) => {
                  onStartDragPendingOrder(e, {
                    source: 'pending_sidebar',
                    orderGroupKey: ord.orderGroupKey,
                    orderNumber: ord.orderNumber,
                    totalPacks: ord.totalPacks,
                    sourceBucket: SALES_NORMAL_ROUND_BUCKET,
                  });
                }}
                onDragEnd={onEndDrag}
                title={`${ord.recipientName || '-'} · ${timeSlotLabel}`}
                className={`group rounded-lg border px-2 py-1.5 transition-all select-none ${
                  isDraggingThis
                    ? 'opacity-45 scale-[0.98] border-[#1D5297] bg-blue-50/40'
                    : isOver550
                    ? 'bg-amber-50/35 border-amber-300/90 hover:border-[#C98A2E] hover:bg-amber-50/60 cursor-grab active:cursor-grabbing'
                    : 'bg-white border-slate-200 hover:border-[#1D5297] hover:bg-slate-50/60 cursor-grab active:cursor-grabbing'
                }`}
              >
                {/* Row 1: Drag Handle + Order # + Multi-drop + Packs */}
                <div className="flex items-center justify-between gap-1.5 leading-tight">
                  <div className="flex items-center gap-1 min-w-0">
                    <GripVertical className="w-3 h-3 text-slate-400 group-hover:text-[#1D5297] shrink-0" />
                    {onOpenOrderDetail ? (
                      <button
                        type="button"
                        draggable={false}
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={() => onOpenOrderDetail(ord)}
                        title="คลิกเพื่อดูรายละเอียดและแก้ไขออเดอร์"
                        className="font-mono text-[11px] font-extrabold text-[#12376A] hover:text-[#1D5297] hover:underline underline-offset-2 truncate text-left cursor-pointer"
                      >
                        #{ord.orderNumber}
                      </button>
                    ) : (
                      <span className="font-mono text-[11px] font-extrabold text-[#12376A] truncate">
                        #{ord.orderNumber}
                      </span>
                    )}
                    {multiDropMeta && (
                      <span
                        title={`ออเดอร์ส่งหลายจุด บิลแม่ ${multiDropMeta.parentOrderNumber}`}
                        className="inline-flex items-center gap-0.5 px-1 py-0 rounded bg-violet-50 border border-violet-200 text-[9px] font-bold text-violet-800 shrink-0"
                      >
                        <MapPin className="w-2.5 h-2.5 shrink-0" />
                        {multiDropMeta.stopNumber}/{multiDropMeta.totalStops}
                      </span>
                    )}
                  </div>
                  <span
                    className={`font-mono text-[11px] font-extrabold whitespace-nowrap shrink-0 inline-flex items-center gap-0.5 ${
                      isOver550 ? 'text-amber-800' : 'text-[#1D5297]'
                    }`}
                  >
                    {isOver550 && (
                      <AlertTriangle
                        className="w-3 h-3 text-[#C98A2E]"
                        aria-label={`เกิน ${SALES_TRUCK_SPLIT_THRESHOLD_PACKS} แพค`}
                      />
                    )}
                    {ord.totalPacks.toLocaleString()} แพค
                  </span>
                </div>

                {/* Row 2 & 3: Customer Name + Product Summary (No Customer Address) */}
                <div className="mt-0.5 pl-4 space-y-0.5 min-w-0 leading-tight">
                  <div className="text-[11px] font-semibold text-slate-900 truncate">
                    {ord.recipientName || '-'}
                  </div>
                  <div
                    className="text-[10px] text-slate-500 truncate"
                    title={prodInfo.tooltip}
                  >
                    {prodInfo.inlineLabel}
                  </div>
                </div>

                {/* Row 4: Bill/Tax Badges + Quick Actions on One Line */}
                <div
                  className="mt-1 pt-1 border-t border-slate-100 flex items-center justify-between gap-1 pl-4"
                  onMouseDown={(e) => e.stopPropagation()}
                >
                  <div className="flex items-center gap-1 min-w-0 overflow-hidden">
                    {ord.billNumber ? (
                      <span
                        title={`หมายเลขบิล: ${ord.billNumber}`}
                        className="px-1 py-0.25 rounded bg-teal-50 border border-teal-200 font-mono text-[9px] font-bold text-teal-800 truncate max-w-[82px]"
                      >
                        บิล: {ord.billNumber}
                      </span>
                    ) : (
                      <span className="px-1 py-0.25 rounded bg-amber-50 border border-amber-200 text-[9px] font-semibold text-amber-800 whitespace-nowrap shrink-0">
                        รอเปิดบิล
                      </span>
                    )}
                    {renderOrderTaxBadge(ord)}
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {isOver550 && onSplitSalesOrder && (
                      <button
                        type="button"
                        draggable={false}
                        disabled={isBusy}
                        onClick={() => onSplitSalesOrder(ord)}
                        title={`แตกรถออเดอร์นี้เป็น ${recommendedTrucks} คัน`}
                        className="h-5 px-1.5 rounded bg-amber-500 hover:bg-amber-600 text-white text-[10px] font-bold inline-flex items-center gap-0.5 cursor-pointer disabled:opacity-50 transition-colors whitespace-nowrap"
                      >
                        <GitBranch className="w-2.5 h-2.5" />
                        <span>แตกรถ ({recommendedTrucks})</span>
                      </button>
                    )}
                    {onTransferOrderToPiggyback && (
                      <button
                        type="button"
                        draggable={false}
                        disabled={isBusy || isTransferringThis}
                        onClick={() => void onTransferOrderToPiggyback(ord)}
                        title="ย้ายออเดอร์นี้ไปรอจัดในเมนู แผนจัดส่งออนไลน์"
                        className="h-5 px-1.5 rounded bg-white hover:bg-blue-50 text-slate-600 hover:text-[#1D5297] border border-slate-200 hover:border-blue-300 text-[10px] font-semibold inline-flex items-center gap-0.5 cursor-pointer disabled:opacity-50 transition-colors whitespace-nowrap"
                      >
                        {isTransferringThis ? (
                          <Loader2 className="w-2.5 h-2.5 animate-spin" />
                        ) : (
                          <ArrowUpRight className="w-2.5 h-2.5" />
                        )}
                        <span>ไปออนไลน์</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* 4. Compact Micro-Hint Footer */}
      <div className="px-3 py-1.5 bg-slate-50 border-t border-slate-200 text-[10px] text-slate-500 text-center shrink-0">
        ลากลงช่องว่างเพื่อจองรอบ · ลากทับการ์ดเพื่อสลับ/แทนที่ · ลากกลับแถบนี้เพื่อคืนคิว
      </div>
    </aside>
  );
};
