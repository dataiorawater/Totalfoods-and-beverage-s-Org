-- ============================================================================
-- TOTAL Solution — Realtime Notification Center (Supabase Schema)
-- ============================================================================
-- วิธีใช้งาน:
-- 1. เปิด Supabase Dashboard > SQL Editor > New query (โปรเจกต์เดียวกับห้องแชท)
-- 2. คัดลอกสคริปต์นี้ทั้งหมดไปวางแล้วกด Run
-- (สามารถกด Run ซ้ำได้อย่างปลอดภัย — สคริปต์รองรับการรันซ้ำแบบ Idempotent)
-- ============================================================================

create extension if not exists pgcrypto;

-- 1. ตารางเหตุการณ์แจ้งเตือนกลาง (Realtime Push ไปทุกเครื่องทันที)
create table if not exists public.app_notifications (
  id uuid primary key default gen_random_uuid(),
  event_key text not null unique,
  event_type text not null check (
    event_type in (
      'new_order',
      'sales_order_completed',
      'online_pod_completed',
      'online_pod_issue',
      'new_checkin',
      'tax_invoice_request',
      'transfer_slip_uploaded',
      'chat_message'
    )
  ),
  severity text not null default 'info' check (severity in ('success', 'warning', 'info')),
  category_label text not null,
  title text not null check (char_length(title) <= 220),
  subtitle text not null default '' check (char_length(subtitle) <= 400),
  actor_id text,
  actor_name text not null default 'ระบบ',
  target_tab text not null check (
    target_tab in (
      'orders',
      'online_delivery',
      'checkin',
      'sales_billing',
      'hired_transfer_slips',
      'chat_lounge'
    )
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

create index if not exists idx_app_notifications_type_created
  on public.app_notifications (event_type, created_at desc);

-- 2. ตารางสถานะการอ่าน / ล้างประวัติรายบุคคล (ซิงค์ตรงกันทุกเครื่อง มือถือ + คอม)
create table if not exists public.app_notification_user_state (
  user_id text primary key check (char_length(trim(user_id)) > 0),
  read_ids text[] not null default '{}'::text[],
  read_all_before timestamptz,
  cleared_before timestamptz,
  updated_at timestamptz not null default now()
);

-- ============================================================================
-- Row Level Security (RLS)
-- ============================================================================
alter table public.app_notifications enable row level security;
alter table public.app_notification_user_state enable row level security;

-- app_notifications policies
drop policy if exists "app_notifications_select_all" on public.app_notifications;
create policy "app_notifications_select_all"
  on public.app_notifications for select
  using (true);

drop policy if exists "app_notifications_insert_valid" on public.app_notifications;
create policy "app_notifications_insert_valid"
  on public.app_notifications for insert
  with check (
    char_length(trim(event_key)) > 0
    and char_length(trim(title)) > 0
  );

-- app_notification_user_state policies
drop policy if exists "app_notif_user_state_select_all" on public.app_notification_user_state;
create policy "app_notif_user_state_select_all"
  on public.app_notification_user_state for select
  using (true);

drop policy if exists "app_notif_user_state_insert_valid" on public.app_notification_user_state;
create policy "app_notif_user_state_insert_valid"
  on public.app_notification_user_state for insert
  with check (char_length(trim(user_id)) > 0);

drop policy if exists "app_notif_user_state_update_valid" on public.app_notification_user_state;
create policy "app_notif_user_state_update_valid"
  on public.app_notification_user_state for update
  using (char_length(trim(user_id)) > 0)
  with check (char_length(trim(user_id)) > 0);

-- ============================================================================
-- เปิดใช้งาน Supabase Realtime สำหรับทั้ง 2 ตาราง
-- ============================================================================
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
end $$;
