import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BellOff,
  BellRing,
  CheckCheck,
  CheckCircle2,
  ChevronRight,
  Clock,
  MapPin,
  RefreshCw,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  AppNotificationItem,
  NotificationPreferences,
  NotificationSubscriptions,
} from '../utils/realtimeNotifications';

type FilterCategory = 'all' | 'delivery' | 'checkin';

interface NotificationBellPanelProps {
  subscriptions: NotificationSubscriptions;
  items: AppNotificationItem[];
  unreadCount: number;
  prefs: NotificationPreferences;
  browserPermission: NotificationPermission | 'unsupported';
  isChecking: boolean;
  lastCheckedAt: number | null;
  onCheckNow: () => void;
  onSelectNotification: (item: AppNotificationItem) => void;
  onMarkAllAsRead: () => void;
  onClearAll: () => void;
  onToggleSound: () => void;
  onToggleAutoSync: () => void;
  onToggleBrowserNotif: () => void;
}

function formatClockThai(epochMs: number | null): string {
  if (!epochMs) return 'รอเช็กครั้งแรก';
  return new Date(epochMs).toLocaleTimeString('th-TH', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export const NotificationBellPanel: React.FC<NotificationBellPanelProps> = ({
  subscriptions,
  items,
  unreadCount,
  prefs,
  browserPermission,
  isChecking,
  lastCheckedAt,
  onCheckNow,
  onSelectNotification,
  onMarkAllAsRead,
  onClearAll,
  onToggleSound,
  onToggleAutoSync,
  onToggleBrowserNotif,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [filter, setFilter] = useState<FilterCategory>('all');
  const containerRef = useRef<HTMLDivElement>(null);

  // Close on outside click & Escape key
  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  const counts = useMemo(() => {
    let delivery = 0;
    let checkin = 0;
    for (const item of items) {
      if (item.type === 'new_checkin') checkin += 1;
      else delivery += 1;
    }
    return { all: items.length, delivery, checkin };
  }, [items]);

  const filteredItems = useMemo(() => {
    if (filter === 'all') return items;
    if (filter === 'checkin') return items.filter((i) => i.type === 'new_checkin');
    return items.filter((i) => i.type !== 'new_checkin');
  }, [items, filter]);

  if (!subscriptions.hasAny) {
    return null;
  }

  const showCategoryTabs = subscriptions.watchDeliveries && subscriptions.watchCheckIns;

  const scopeSummary =
    subscriptions.watchDeliveries && subscriptions.watchCheckIns
      ? 'ออเดอร์จัดส่งสำเร็จ · เลื่อนส่ง · เช็คอินใหม่'
      : subscriptions.watchDeliveries
      ? 'ออเดอร์จัดส่งสำเร็จ · เลื่อนส่ง/ยกเลิก'
      : 'รายการเช็คอินร้านค้าใหม่';

  const handleRowClick = (item: AppNotificationItem) => {
    setIsOpen(false);
    onSelectNotification(item);
  };

  return (
    <div ref={containerRef} className="relative shrink-0">
      {/* Header Notification Bell Button */}
      <button
        id="header-notification-bell-btn"
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-label={
          unreadCount > 0
            ? `ศูนย์แจ้งเตือน ยังไม่อ่าน ${unreadCount} รายการ`
            : 'ศูนย์แจ้งเตือน'
        }
        aria-expanded={isOpen}
        title="ศูนย์แจ้งเตือนแบบเรียลไทม์"
        className={`relative w-9 h-9 rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
          isOpen
            ? 'bg-white/[0.14] text-white lg:bg-indigo-50 lg:text-indigo-700'
            : 'text-slate-300 hover:text-white hover:bg-white/[0.08] lg:text-slate-600 lg:hover:text-slate-900 lg:hover:bg-slate-100'
        }`}
      >
        <Bell className="w-[19px] h-[19px]" />
        {unreadCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold leading-none flex items-center justify-center tabular-nums ring-2 ring-[#0F172A] lg:ring-white">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {/* Mobile Backdrop */}
      {isOpen && (
        <div
          className="fixed inset-0 bg-slate-950/35 z-40 lg:hidden"
          onClick={() => setIsOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Notification Center Popover / Mobile Sheet */}
      {isOpen && (
        <div
          id="notification-center-panel"
          role="dialog"
          aria-label="ศูนย์แจ้งเตือน"
          className="fixed inset-x-3 top-16 z-50 lg:absolute lg:inset-x-auto lg:right-0 lg:top-full lg:mt-2 lg:w-[404px] bg-white rounded-2xl border border-slate-200/90 shadow-xl shadow-slate-900/15 overflow-hidden flex flex-col max-h-[78dvh] lg:max-h-[560px]"
        >
          {/* Panel Header */}
          <div className="px-4 py-3 flex items-center justify-between gap-2 border-b border-slate-100">
            <div className="min-w-0 flex items-baseline gap-2">
              <h2 className="text-[14px] font-bold text-slate-900 tracking-tight whitespace-nowrap">
                ศูนย์แจ้งเตือน
              </h2>
              {unreadCount > 0 && (
                <span className="text-[12px] font-semibold text-rose-600 tabular-nums whitespace-nowrap">
                  ยังไม่อ่าน {unreadCount}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={onCheckNow}
                disabled={isChecking}
                title="ดึงข้อมูลแจ้งเตือนล่าสุดทันที"
                className="h-8 px-2.5 rounded-lg text-[12px] font-semibold text-slate-700 hover:bg-slate-100 active:bg-slate-200/70 disabled:opacity-50 inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isChecking ? 'animate-spin text-indigo-600' : ''}`} />
                <span>เช็กตอนนี้</span>
              </button>

              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={onMarkAllAsRead}
                  title="ทำเครื่องหมายว่าอ่านแล้วทั้งหมด"
                  className="h-8 px-2 rounded-lg text-[12px] font-semibold text-indigo-600 hover:bg-indigo-50 inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <CheckCheck className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">อ่านหมด</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setIsOpen(false)}
                aria-label="ปิดหน้าต่างแจ้งเตือน"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer shrink-0 lg:hidden"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Quick Preferences Row */}
          <div className="px-3.5 py-2 bg-slate-50/90 border-b border-slate-100 flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={onToggleSound}
                className={`h-7 px-2 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  prefs.soundEnabled
                    ? 'bg-white text-slate-800 border border-slate-200 shadow-2xs'
                    : 'text-slate-400 hover:text-slate-600 hover:bg-slate-200/50'
                }`}
                title={prefs.soundEnabled ? 'ปิดเสียงแจ้งเตือน' : 'เปิดเสียงแจ้งเตือน'}
              >
                {prefs.soundEnabled ? (
                  <Volume2 className="w-3.5 h-3.5 text-indigo-600" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5" />
                )}
                <span>เสียง</span>
              </button>

              <button
                type="button"
                onClick={onToggleBrowserNotif}
                className={`h-7 px-2 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  prefs.browserNotifEnabled && browserPermission === 'granted'
                    ? 'bg-indigo-600 text-white shadow-2xs'
                    : browserPermission === 'denied' || browserPermission === 'unsupported'
                    ? 'text-slate-400 hover:text-slate-600 hover:bg-slate-200/50'
                    : 'bg-white text-slate-700 border border-slate-200 hover:border-indigo-300'
                }`}
                title={
                  browserPermission === 'denied'
                    ? 'เบราว์เซอร์บล็อกการแจ้งเตือนไว้'
                    : browserPermission === 'unsupported'
                    ? 'เบราว์เซอร์ไม่รองรับแจ้งเตือนมุมจอ'
                    : prefs.browserNotifEnabled
                    ? 'ปิดแจ้งเตือนมุมจอเบราว์เซอร์'
                    : 'เปิดแจ้งเตือนมุมจอแม้สลับแท็บ'
                }
              >
                {prefs.browserNotifEnabled && browserPermission === 'granted' ? (
                  <BellRing className="w-3.5 h-3.5" />
                ) : (
                  <BellOff className="w-3.5 h-3.5" />
                )}
                <span>มุมจอ</span>
              </button>

              <button
                type="button"
                onClick={onToggleAutoSync}
                className={`h-7 px-2 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  prefs.autoSyncEnabled
                    ? 'bg-white text-emerald-700 border border-emerald-200/80 shadow-2xs'
                    : 'text-slate-400 hover:text-slate-600 hover:bg-slate-200/50'
                }`}
                title={prefs.autoSyncEnabled ? 'พักการดึงข้อมูลอัตโนมัติ' : 'เปิดดึงข้อมูลอัตโนมัติทุก 25 วินาที'}
              >
                <Clock className="w-3.5 h-3.5" />
                <span>{prefs.autoSyncEnabled ? 'อัตโนมัติ 25วิ' : 'ปิดอัตโนมัติ'}</span>
              </button>
            </div>

            <span className="text-[11px] text-slate-400 tabular-nums whitespace-nowrap">
              {isChecking ? 'กำลังเช็ก...' : formatClockThai(lastCheckedAt)}
            </span>
          </div>

          {/* Category Filter Tabs (only when user watches both deliveries and check-ins) */}
          {showCategoryTabs && (
            <div className="px-3.5 pt-2.5 pb-1.5 flex items-center gap-1 border-b border-slate-100">
              {(
                [
                  { id: 'all', label: 'ทั้งหมด', count: counts.all },
                  { id: 'delivery', label: 'จัดส่ง', count: counts.delivery },
                  { id: 'checkin', label: 'เช็คอิน', count: counts.checkin },
                ] as const
              ).map((tab) => {
                const active = filter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setFilter(tab.id)}
                    className={`h-8 px-3 rounded-lg text-[12px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                      active
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    {tab.label}
                    {tab.count > 0 ? ` (${tab.count})` : ''}
                  </button>
                );
              })}
            </div>
          )}

          {/* Notification Feed List */}
          <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
            {filteredItems.length === 0 ? (
              <div className="px-6 py-10 text-center">
                <div className="w-11 h-11 rounded-2xl bg-slate-100 text-slate-400 mx-auto mb-3 flex items-center justify-center">
                  <Bell className="w-5 h-5" />
                </div>
                <p className="text-[13px] font-semibold text-slate-700">
                  ยังไม่มีการแจ้งเตือนใหม่
                </p>
                <p className="text-[12px] text-slate-500 mt-1 leading-relaxed">
                  ระบบจะแจ้งเตือนอัตโนมัติเมื่อมีรายการใหม่ ({scopeSummary})
                </p>
              </div>
            ) : (
              filteredItems.map((item) => {
                const isIssue = item.type === 'online_pod_issue';
                const isCheckIn = item.type === 'new_checkin';

                const iconBoxClass = isIssue
                  ? 'bg-amber-50 text-amber-600'
                  : isCheckIn
                  ? item.severity === 'warning'
                    ? 'bg-amber-50 text-amber-600'
                    : 'bg-indigo-50 text-indigo-600'
                  : 'bg-emerald-50 text-emerald-600';

                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleRowClick(item)}
                    className={`w-full text-left px-4 py-3 flex items-start gap-3 transition-colors cursor-pointer group ${
                      item.read
                        ? 'bg-white hover:bg-slate-50'
                        : 'bg-indigo-50/40 hover:bg-indigo-50/70'
                    }`}
                  >
                    <div
                      className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${iconBoxClass}`}
                    >
                      {isIssue ? (
                        <AlertTriangle className="w-[18px] h-[18px]" />
                      ) : isCheckIn ? (
                        <MapPin className="w-[18px] h-[18px]" />
                      ) : (
                        <CheckCircle2 className="w-[18px] h-[18px]" />
                      )}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-2">
                        <p
                          className={`text-[13px] leading-snug line-clamp-1 ${
                            item.read
                              ? 'font-medium text-slate-700'
                              : 'font-semibold text-slate-900'
                          }`}
                        >
                          {item.title}
                        </p>
                        <div className="flex items-center gap-1.5 shrink-0 pt-0.5">
                          {!item.read && (
                            <span
                              className="w-2 h-2 rounded-full bg-indigo-600 shrink-0"
                              aria-label="ยังไม่อ่าน"
                            />
                          )}
                          <span className="text-[11px] text-slate-400 tabular-nums whitespace-nowrap">
                            {item.timeDisplay || ''}
                          </span>
                        </div>
                      </div>

                      <p className="text-[12px] text-slate-600 mt-0.5 line-clamp-2 leading-snug">
                        {item.subtitle}
                      </p>

                      <div className="mt-1 flex items-center justify-between gap-2">
                        <p className="text-[11px] text-slate-400 truncate">
                          {item.categoryLabel} · {item.actorName}
                        </p>
                        <ChevronRight className="w-3.5 h-3.5 text-slate-300 group-hover:text-slate-500 transition-colors shrink-0" />
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Footer Bar */}
          <div className="px-4 py-2.5 bg-slate-50/80 border-t border-slate-100 flex items-center justify-between gap-2">
            <p className="text-[11px] text-slate-500 truncate">
              สิทธิ์รับแจ้งเตือน: {scopeSummary}
            </p>
            {items.length > 0 && (
              <button
                type="button"
                onClick={onClearAll}
                className="text-[11px] font-semibold text-slate-500 hover:text-rose-600 inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>ล้างประวัติ</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
