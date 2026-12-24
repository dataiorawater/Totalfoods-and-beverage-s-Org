import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  AtSign,
  Bell,
  BellOff,
  BellRing,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronRight,
  Copy,
  Database,
  FileText,
  Loader2,
  MapPin,
  MessageSquare,
  Pin,
  Radio,
  Receipt,
  RefreshCw,
  ShoppingBag,
  Smartphone,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  AppNotificationItem,
  NotificationFilterCategory,
  NotificationPreferences,
  NotificationSubscriptions,
  getNotificationCategoryForType,
} from '../utils/realtimeNotifications';
import { PWAInstallButton } from './PWAInstallButton';

const NOTIFICATIONS_SCHEMA_SQL = `-- TOTAL Solution — Realtime Notification Center & Web Push (Supabase Schema)
create extension if not exists pgcrypto;

create table if not exists public.app_notifications (
  id uuid primary key default gen_random_uuid(),
  event_key text not null unique,
  event_type text not null check (
    event_type in (
      'new_order', 'sales_order_completed', 'online_pod_completed',
      'online_pod_issue', 'new_checkin', 'tax_invoice_request',
      'transfer_slip_uploaded', 'chat_message'
    )
  ),
  severity text not null default 'info' check (severity in ('success', 'warning', 'info')),
  category_label text not null,
  title text not null check (char_length(title) <= 220),
  subtitle text not null default '' check (char_length(subtitle) <= 400),
  actor_id text,
  actor_name text not null default 'ระบบ',
  target_tab text not null check (
    target_tab in ('orders', 'online_delivery', 'checkin', 'sales_billing', 'hired_transfer_slips', 'chat_lounge')
  ),
  reference_id text,
  scope_owner_id text,
  scope_owner_name text,
  target_user_ids text[],
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_app_notifications_created_at
  on public.app_notifications (created_at desc);

create table if not exists public.app_notification_user_state (
  user_id text primary key check (char_length(trim(user_id)) > 0),
  read_ids text[] not null default '{}'::text[],
  read_all_before timestamptz,
  cleared_before timestamptz,
  updated_at timestamptz not null default now()
);

create table if not exists public.app_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  endpoint text not null unique check (endpoint ~ '^https://'),
  p256dh text not null check (char_length(trim(p256dh)) > 0),
  auth text not null check (char_length(trim(auth)) > 0),
  user_id text not null check (char_length(trim(user_id)) > 0),
  user_name text not null default '',
  role_id text not null default 'staff',
  watch_orders boolean not null default false,
  watch_deliveries boolean not null default false,
  watch_checkins boolean not null default false,
  watch_tax_invoices boolean not null default false,
  watch_transfer_slips boolean not null default false,
  watch_chat boolean not null default true,
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_app_push_subscriptions_user_id
  on public.app_push_subscriptions (user_id);

alter table public.app_notifications enable row level security;
alter table public.app_notification_user_state enable row level security;
alter table public.app_push_subscriptions enable row level security;

drop policy if exists "app_notifications_select_all" on public.app_notifications;
create policy "app_notifications_select_all" on public.app_notifications for select using (true);

drop policy if exists "app_notifications_insert_valid" on public.app_notifications;
create policy "app_notifications_insert_valid" on public.app_notifications for insert
  with check (char_length(trim(event_key)) > 0 and char_length(trim(title)) > 0);

drop policy if exists "app_notif_user_state_select_all" on public.app_notification_user_state;
create policy "app_notif_user_state_select_all" on public.app_notification_user_state for select using (true);

drop policy if exists "app_notif_user_state_insert_valid" on public.app_notification_user_state;
create policy "app_notif_user_state_insert_valid" on public.app_notification_user_state for insert
  with check (char_length(trim(user_id)) > 0);

drop policy if exists "app_notif_user_state_update_valid" on public.app_notification_user_state;
create policy "app_notif_user_state_update_valid" on public.app_notification_user_state for update
  using (char_length(trim(user_id)) > 0) with check (char_length(trim(user_id)) > 0);

drop policy if exists "app_push_subs_select_all" on public.app_push_subscriptions;
create policy "app_push_subs_select_all" on public.app_push_subscriptions for select using (true);

drop policy if exists "app_push_subs_insert_valid" on public.app_push_subscriptions;
create policy "app_push_subs_insert_valid" on public.app_push_subscriptions for insert
  with check (endpoint ~ '^https://' and char_length(trim(user_id)) > 0);

drop policy if exists "app_push_subs_update_valid" on public.app_push_subscriptions;
create policy "app_push_subs_update_valid" on public.app_push_subscriptions for update
  using (endpoint ~ '^https://') with check (endpoint ~ '^https://' and char_length(trim(user_id)) > 0);

drop policy if exists "app_push_subs_delete_valid" on public.app_push_subscriptions;
create policy "app_push_subs_delete_valid" on public.app_push_subscriptions for delete
  using (endpoint ~ '^https://');

alter table public.app_notifications replica identity full;
alter table public.app_notification_user_state replica identity full;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'app_notifications'
  ) then
    alter publication supabase_realtime add table public.app_notifications;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'app_notification_user_state'
  ) then
    alter publication supabase_realtime add table public.app_notification_user_state;
  end if;
end $$;`;

interface NotificationBellPanelProps {
  subscriptions: NotificationSubscriptions;
  items: AppNotificationItem[];
  unreadCount: number;
  prefs: NotificationPreferences;
  browserPermission: NotificationPermission | 'unsupported';
  isChecking: boolean;
  lastCheckedAt: number | null;
  schemaMissing?: boolean;
  isSupabaseConfigured?: boolean;
  webPushSupported?: boolean;
  webPushConfigured?: boolean;
  webPushSubscribed?: boolean;
  webPushBusy?: boolean;
  webPushNeedsIOSHomeScreen?: boolean;
  onCheckNow: () => void;
  onSelectNotification: (item: AppNotificationItem) => void;
  onMarkAllAsRead: () => void;
  onClearAll: () => void;
  onToggleSound: () => void;
  onToggleAutoSync: () => void;
  onToggleBrowserNotif: () => void;
  onToggleWebPush?: () => void;
}

function formatClockThai(epochMs: number | null): string {
  if (!epochMs) return 'พร้อมรับแจ้งเตือน';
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
  schemaMissing = false,
  isSupabaseConfigured = true,
  webPushSupported = false,
  webPushConfigured = false,
  webPushSubscribed = false,
  webPushBusy = false,
  webPushNeedsIOSHomeScreen = false,
  onCheckNow,
  onSelectNotification,
  onMarkAllAsRead,
  onClearAll,
  onToggleSound,
  onToggleAutoSync,
  onToggleBrowserNotif,
  onToggleWebPush,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [filter, setFilter] = useState<NotificationFilterCategory>('all');
  const [copiedSql, setCopiedSql] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  // Close on outside click & Escape key
  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      const inTrigger = containerRef.current?.contains(target);
      const inPanel = panelRef.current?.contains(target);
      if (!inTrigger && !inPanel) {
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
    const map: Record<NotificationFilterCategory, number> = {
      all: items.length,
      orders: 0,
      delivery: 0,
      checkin: 0,
      docs: 0,
      chat: 0,
    };
    for (const item of items) {
      const cat = getNotificationCategoryForType(item.type);
      map[cat] += 1;
    }
    return map;
  }, [items]);

  const availableTabs = useMemo(() => {
    const tabs: Array<{ id: NotificationFilterCategory; label: string; count: number }> = [
      { id: 'all', label: 'ทั้งหมด', count: counts.all },
    ];
    if (subscriptions.watchOrders) {
      tabs.push({ id: 'orders', label: 'ออเดอร์', count: counts.orders });
    }
    if (subscriptions.watchDeliveries) {
      tabs.push({ id: 'delivery', label: 'จัดส่ง', count: counts.delivery });
    }
    if (subscriptions.watchCheckIns) {
      tabs.push({ id: 'checkin', label: 'เช็คอิน', count: counts.checkin });
    }
    if (subscriptions.watchTaxInvoices || subscriptions.watchTransferSlips) {
      tabs.push({ id: 'docs', label: 'เอกสาร/สลิป', count: counts.docs });
    }
    if (subscriptions.watchChat) {
      tabs.push({ id: 'chat', label: 'แชท', count: counts.chat });
    }
    return tabs;
  }, [subscriptions, counts]);

  const filteredItems = useMemo(() => {
    if (filter === 'all') return items;
    return items.filter((i) => getNotificationCategoryForType(i.type) === filter);
  }, [items, filter]);

  if (!subscriptions.hasAny) {
    return null;
  }

  const scopeParts: string[] = [];
  if (subscriptions.watchOrders) scopeParts.push('ออเดอร์ใหม่');
  if (subscriptions.watchDeliveries) scopeParts.push('จัดส่ง');
  if (subscriptions.watchCheckIns) scopeParts.push('เช็คอิน');
  if (subscriptions.watchTaxInvoices) scopeParts.push('ใบกำกับภาษี');
  if (subscriptions.watchTransferSlips) scopeParts.push('สลิปโอน');
  if (subscriptions.watchChat) scopeParts.push('ห้องแชท');
  const scopeSummary = scopeParts.join(' · ');

  const handleRowClick = (item: AppNotificationItem) => {
    setIsOpen(false);
    onSelectNotification(item);
  };

  const handleCopySql = async () => {
    try {
      await navigator.clipboard.writeText(NOTIFICATIONS_SCHEMA_SQL);
      setCopiedSql(true);
      window.setTimeout(() => setCopiedSql(false), 2200);
    } catch {
      // ignore clipboard errors
    }
  };

  const renderItemVisual = (item: AppNotificationItem) => {
    switch (item.type) {
      case 'new_order':
        return {
          boxClass: 'bg-blue-50 text-blue-600',
          icon: <ShoppingBag className="w-[18px] h-[18px]" />,
        };
      case 'online_pod_issue':
        return {
          boxClass: 'bg-amber-50 text-amber-600',
          icon: <AlertTriangle className="w-[18px] h-[18px]" />,
        };
      case 'new_checkin':
        return {
          boxClass:
            item.severity === 'warning'
              ? 'bg-amber-50 text-amber-600'
              : 'bg-indigo-50 text-indigo-600',
          icon: <MapPin className="w-[18px] h-[18px]" />,
        };
      case 'tax_invoice_request':
        return {
          boxClass: 'bg-rose-50 text-rose-600',
          icon: <FileText className="w-[18px] h-[18px]" />,
        };
      case 'transfer_slip_uploaded':
        return {
          boxClass: 'bg-teal-50 text-teal-600',
          icon: <Receipt className="w-[18px] h-[18px]" />,
        };
      case 'chat_message': {
        const isPinned = Boolean(item.metadata?.isPinned);
        const isMention = Boolean(item.metadata?.isMention);
        return {
          boxClass: isPinned
            ? 'bg-amber-50 text-amber-600'
            : 'bg-violet-50 text-violet-600',
          icon: isPinned ? (
            <Pin className="w-[18px] h-[18px]" />
          ) : isMention ? (
            <AtSign className="w-[18px] h-[18px]" />
          ) : (
            <MessageSquare className="w-[18px] h-[18px]" />
          ),
        };
      }
      case 'sales_order_completed':
      case 'online_pod_completed':
      default:
        return {
          boxClass: 'bg-emerald-50 text-emerald-600',
          icon: <CheckCircle2 className="w-[18px] h-[18px]" />,
        };
    }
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
            ? 'bg-white/[0.14] text-white'
            : 'text-slate-300 hover:text-white hover:bg-white/[0.08]'
        }`}
      >
        <Bell className="w-[19px] h-[19px]" />
        {unreadCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold leading-none flex items-center justify-center tabular-nums ring-2 ring-[#0F172A]">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {/* Portaled Backdrop & Notification Center Sheet (Layer 2: below Sidebar z-[5000]/[5010], above all map sheets & modals) */}
      {isOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <>
            <div
              data-backdrop-only="true"
              className="fixed inset-0 bg-slate-950/35 z-[4000] lg:hidden"
              onClick={() => setIsOpen(false)}
              aria-hidden="true"
            />
            <div
              ref={panelRef}
              id="notification-center-panel"
              role="dialog"
              aria-label="ศูนย์แจ้งเตือน"
              className="fixed inset-x-3 top-16 z-[4010] lg:inset-x-auto lg:right-8 lg:top-[68px] lg:w-[440px] bg-white rounded-2xl border border-slate-200/90 shadow-xl shadow-slate-900/15 overflow-hidden flex flex-col max-h-[78dvh] lg:max-h-[580px]"
            >
          {/* Panel Header */}
          <div className="px-4 py-3 flex items-center justify-between gap-2 border-b border-slate-100 shrink-0">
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
                title="โหลดรายการแจ้งเตือนล่าสุด"
                className="h-8 px-2.5 rounded-lg text-[12px] font-semibold text-slate-700 hover:bg-slate-100 active:bg-slate-200/70 disabled:opacity-50 inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isChecking ? 'animate-spin text-indigo-600' : ''}`} />
                <span>รีเฟรช</span>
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
          <div className="px-3.5 py-2 bg-slate-50/90 border-b border-slate-100 flex items-center justify-between gap-2 flex-wrap shrink-0">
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

              {onToggleWebPush && (webPushSupported || webPushNeedsIOSHomeScreen) ? (
                <button
                  type="button"
                  onClick={onToggleWebPush}
                  disabled={webPushBusy}
                  className={`h-7 px-2 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60 ${
                    webPushSubscribed
                      ? 'bg-indigo-600 text-white shadow-2xs'
                      : webPushNeedsIOSHomeScreen || !webPushConfigured
                      ? 'bg-white text-slate-600 border border-slate-200 hover:border-indigo-300'
                      : 'bg-white text-slate-800 border border-slate-200 hover:border-indigo-400'
                  }`}
                  title={
                    webPushSubscribed
                      ? 'ปิดแจ้งเตือน Web Push ตอนปิดหน้าเว็บ/ล็อกจอ'
                      : webPushNeedsIOSHomeScreen
                      ? 'เพิ่มแอปลงหน้าจอโฮม iPhone ก่อนเพื่อรับแจ้งเตือนตอนล็อกจอ'
                      : 'เปิดรับแจ้งเตือน Web Push แม้ปิดหน้าเว็บหรือล็อกจอมือถือ'
                  }
                >
                  {webPushBusy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : webPushSubscribed ? (
                    <BellRing className="w-3.5 h-3.5" />
                  ) : (
                    <Smartphone className="w-3.5 h-3.5 text-indigo-600" />
                  )}
                  <span>{webPushSubscribed ? 'Push เปิดอยู่' : 'Push ล็อกจอ'}</span>
                </button>
              ) : (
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
              )}

              <button
                type="button"
                onClick={onToggleAutoSync}
                className={`h-7 px-2 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  prefs.autoSyncEnabled
                    ? 'bg-white text-emerald-700 border border-emerald-200/80 shadow-2xs'
                    : 'text-slate-400 hover:text-slate-600 hover:bg-slate-200/50'
                }`}
                title={
                  prefs.autoSyncEnabled
                    ? 'พักการรับแจ้งเตือนแบบเรียลไทม์ชั่วคราว'
                    : 'เปิดรับแจ้งเตือนแบบเรียลไทม์'
                }
              >
                <Radio className="w-3.5 h-3.5" />
                <span>{prefs.autoSyncEnabled ? 'เรียลไทม์' : 'พักแจ้งเตือน'}</span>
              </button>
            </div>

            <span className="text-[11px] text-slate-400 tabular-nums whitespace-nowrap">
              {isChecking ? 'กำลังโหลด...' : formatClockThai(lastCheckedAt)}
            </span>
          </div>

          {/* iPhone Add-to-Home-Screen prompt strip when browsing on iOS Safari */}
          {webPushNeedsIOSHomeScreen && !schemaMissing && (
            <div className="px-3.5 py-2 bg-blue-50/80 border-b border-blue-100 flex items-center justify-between gap-2 shrink-0">
              <p className="text-[11px] text-blue-900 leading-snug">
                iPhone ต้องติดตั้งลงหน้าจอโฮมก่อน เพื่อรับแจ้งเตือนตอนล็อกจอ
              </p>
              <PWAInstallButton variant="inline" />
            </div>
          )}

          {/* Category Filter Tabs */}
          {availableTabs.length > 2 && !schemaMissing && isSupabaseConfigured && (
            <div className="px-3 py-2 flex flex-wrap items-center gap-1.5 border-b border-slate-100 bg-white shrink-0">
              {availableTabs.map((tab) => {
                const active = filter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setFilter(tab.id)}
                    className={`h-7 px-2.5 rounded-lg text-[11.5px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                      active
                        ? 'bg-slate-900 text-white shadow-2xs'
                        : 'bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-slate-900 border border-slate-200/70'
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
          <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-100">
            {!isSupabaseConfigured ? (
              <div className="px-5 py-8 text-center">
                <div className="w-11 h-11 rounded-2xl bg-slate-100 text-slate-500 mx-auto mb-3 flex items-center justify-center">
                  <Database className="w-5 h-5" />
                </div>
                <p className="text-[13px] font-semibold text-slate-800">
                  ยังไม่ได้ตั้งค่าการเชื่อมต่อ Supabase
                </p>
                <p className="text-[12px] text-slate-500 mt-1 leading-relaxed">
                  ตั้งค่า VITE_SUPABASE_URL และ VITE_SUPABASE_ANON_KEY เพื่อเปิดรับแจ้งเตือนแบบเรียลไทม์
                </p>
              </div>
            ) : schemaMissing ? (
              <div className="px-5 py-6 text-center">
                <div className="w-11 h-11 rounded-2xl bg-amber-50 text-amber-600 mx-auto mb-3 flex items-center justify-center">
                  <Database className="w-5 h-5" />
                </div>
                <p className="text-[13px] font-bold text-slate-800">
                  พร้อมใช้งานแล้ว — เหลือรัน SQL สร้างตารางแจ้งเตือน & Web Push
                </p>
                <p className="text-[12px] text-slate-500 mt-1 leading-relaxed">
                  คัดลอกสคริปต์ด้านล่างไปวางใน Supabase SQL Editor (โปรเจกต์เดียวกับห้องแชท) แล้วกด Run จากนั้นกดลองใหม่
                </p>
                <div className="mt-4 flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopySql()}
                    className="h-9 px-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-[12px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    {copiedSql ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        <span>คัดลอก SQL แล้ว</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>คัดลอก SQL สร้างตาราง</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={onCheckNow}
                    className="h-9 px-3 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-[12px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>ลองใหม่</span>
                  </button>
                </div>
              </div>
            ) : filteredItems.length === 0 ? (
              <div className="px-6 py-10 text-center">
                <div className="w-11 h-11 rounded-2xl bg-slate-100 text-slate-400 mx-auto mb-3 flex items-center justify-center">
                  <Bell className="w-5 h-5" />
                </div>
                <p className="text-[13px] font-semibold text-slate-700">
                  ยังไม่มีการแจ้งเตือนใหม่
                </p>
                <p className="text-[12px] text-slate-500 mt-1 leading-relaxed">
                  ระบบจะแจ้งเตือนทันทีเมื่อมีรายการใหม่ ({scopeSummary})
                </p>
              </div>
            ) : (
              filteredItems.map((item) => {
                const visual = renderItemVisual(item);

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
                      className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${visual.boxClass}`}
                    >
                      {visual.icon}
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
          <div className="px-4 py-2.5 bg-slate-50/80 border-t border-slate-100 flex items-center justify-between gap-2 shrink-0">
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
          </>,
          document.body
        )}
    </div>
  );
};
