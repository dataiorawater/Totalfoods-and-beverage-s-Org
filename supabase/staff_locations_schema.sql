-- ============================================================================
-- TOTAL Solution — Realtime Staff Location Tracking & Daily Route History
-- ============================================================================
-- วิธีใช้งาน:
-- 1. เปิด Supabase Dashboard > SQL Editor > New query
-- 2. คัดลอกสคริปต์นี้ทั้งหมดไปวางแล้วกด Run
-- (รองรับการรันซ้ำได้อย่างปลอดภัย — Idempotent)
-- ============================================================================

create extension if not exists pgcrypto;

-- 1. ตารางพิกัดล่าสุดแบบเรียลไทม์ (1 แถวต่อพนักงาน 1 คน)
create table if not exists public.staff_live_locations (
  staff_id text primary key check (char_length(trim(staff_id)) > 0),
  staff_name text not null default '',
  staff_email text not null default '',
  role_id text not null default '',
  role_label text not null default '',
  role_category text not null check (
    role_category in (
      'sales_preorder',
      'sales_motorcycle',
      'driver_company',
      'helper_company',
      'driver_partner',
      'driver_cash'
    )
  ),
  lat double precision not null,
  lng double precision not null,
  accuracy double precision,
  speed double precision,
  heading double precision,
  battery_level smallint,
  source text not null default 'gps' check (source in ('gps', 'checkin', 'pod', 'manual')),
  is_tracking boolean not null default true,
  updated_at timestamptz not null default now()
);

create index if not exists idx_staff_live_locations_role_category
  on public.staff_live_locations (role_category);

create index if not exists idx_staff_live_locations_updated_at
  on public.staff_live_locations (updated_at desc);

-- 2. ตารางประวัติเส้นทางย้อนหลังรายวัน (จุดพิกัดตามช่วงเวลา)
create table if not exists public.staff_location_history (
  id uuid primary key default gen_random_uuid(),
  staff_id text not null check (char_length(trim(staff_id)) > 0),
  staff_name text not null default '',
  role_category text not null check (
    role_category in (
      'sales_preorder',
      'sales_motorcycle',
      'driver_company',
      'helper_company',
      'driver_partner',
      'driver_cash'
    )
  ),
  track_date date not null,
  lat double precision not null,
  lng double precision not null,
  accuracy double precision,
  speed double precision,
  heading double precision,
  source text not null default 'gps' check (source in ('gps', 'checkin', 'pod', 'manual')),
  recorded_at timestamptz not null default now()
);

create index if not exists idx_staff_location_history_staff_date
  on public.staff_location_history (staff_id, track_date, recorded_at asc);

create index if not exists idx_staff_location_history_date
  on public.staff_location_history (track_date desc, recorded_at desc);

-- ============================================================================
-- Row Level Security (RLS)
-- ============================================================================
alter table public.staff_live_locations enable row level security;
alter table public.staff_location_history enable row level security;

drop policy if exists "staff_live_locations_select_all" on public.staff_live_locations;
create policy "staff_live_locations_select_all"
  on public.staff_live_locations for select
  using (true);

drop policy if exists "staff_live_locations_insert_valid" on public.staff_live_locations;
create policy "staff_live_locations_insert_valid"
  on public.staff_live_locations for insert
  with check (char_length(trim(staff_id)) > 0);

drop policy if exists "staff_live_locations_update_valid" on public.staff_live_locations;
create policy "staff_live_locations_update_valid"
  on public.staff_live_locations for update
  using (true)
  with check (char_length(trim(staff_id)) > 0);

drop policy if exists "staff_location_history_select_all" on public.staff_location_history;
create policy "staff_location_history_select_all"
  on public.staff_location_history for select
  using (true);

drop policy if exists "staff_location_history_insert_valid" on public.staff_location_history;
create policy "staff_location_history_insert_valid"
  on public.staff_location_history for insert
  with check (char_length(trim(staff_id)) > 0);

-- เปิดใช้งาน Realtime บนตารางพิกัดล่าสุด (รองรับการรันซ้ำ)
do $$
begin
  alter publication supabase_realtime add table public.staff_live_locations;
exception
  when duplicate_object then null;
  when undefined_object then null;
end $$;
