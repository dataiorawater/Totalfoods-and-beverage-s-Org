import { createClient, SupabaseClient } from '@supabase/supabase-js';

const RAW_SUPABASE_URL = String(import.meta.env.VITE_SUPABASE_URL || '').trim();
const RAW_SUPABASE_ANON_KEY = String(import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();

function isValidSupabaseUrl(raw: string): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' && parsed.hostname.includes('.');
  } catch {
    return false;
  }
}

export const SUPABASE_URL = isValidSupabaseUrl(RAW_SUPABASE_URL) ? RAW_SUPABASE_URL : '';
export const SUPABASE_ANON_KEY = RAW_SUPABASE_ANON_KEY;
export const isSupabaseConfigured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

let cachedClient: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient | null {
  if (!isSupabaseConfigured) return null;
  if (!cachedClient) {
    cachedClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
      realtime: {
        params: {
          eventsPerSecond: 10,
        },
      },
    });
  }
  return cachedClient;
}

export const CHAT_LOUNGE_ROOM_ID = 'main';

export const CHAT_LOUNGE_SCHEMA_SQL = `-- TOTAL Solution — Team Chat Lounge, Multi-Rooms, Direct Messages & Music (Supabase Schema)
create extension if not exists pgcrypto;

create table if not exists public.chat_rooms (
  id text primary key check (
    id ~ '^(main|room_[a-z0-9_-]{3,60}|dm:[A-Za-z0-9._:@-]+__[A-Za-z0-9._:@-]+)$'
  ),
  name text not null check (char_length(trim(name)) between 1 and 80),
  description text not null default '' check (char_length(description) <= 240),
  room_type text not null default 'public' check (room_type in ('public', 'dm')),
  category text not null default 'general' check (category in ('general', 'meeting', 'urgent', 'dm')),
  dm_participants text[] not null default '{}'::text[],
  dm_participant_names jsonb not null default '{}'::jsonb,
  created_by_id text not null,
  created_by_name text not null,
  created_by_role_id text not null default 'staff',
  is_archived boolean not null default false,
  last_message_at timestamptz not null default now(),
  last_message_preview text not null default '' check (char_length(last_message_preview) <= 160),
  created_at timestamptz not null default now()
);

create index if not exists idx_chat_rooms_type_archived
  on public.chat_rooms (room_type, is_archived, last_message_at desc);

create index if not exists idx_chat_rooms_dm_participants
  on public.chat_rooms using gin (dm_participants);

insert into public.chat_rooms (
  id, name, description, room_type, category, created_by_id, created_by_name, created_by_role_id
)
values (
  'main',
  'ห้องแชทส่วนกลาง',
  'พูดคุยประสานงาน ส่งรูปภาพ ประชุมเสียง และเปิดเพลง YouTube ฟังร่วมกันทั้งองค์กร',
  'public',
  'general',
  'system',
  'ระบบ',
  'admin'
)
on conflict (id) do nothing;

create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  room_id text not null default 'main',
  sender_id text not null,
  sender_name text not null,
  sender_role_id text not null default 'staff',
  sender_role_name text not null default 'พนักงาน',
  sender_role_color text not null default 'slate',
  sender_avatar text,
  content text not null default '' check (char_length(content) <= 2000),
  image_url text check (image_url is null or image_url ~ '^https://'),
  reply_to_id uuid references public.chat_messages(id) on delete set null,
  reply_preview text,
  is_pinned boolean not null default false,
  is_deleted boolean not null default false,
  created_at timestamptz not null default now()
);

do $$
declare
  c_name text;
begin
  for c_name in
    select conname
    from pg_constraint
    where conrelid = 'public.chat_messages'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%room_id%'
  loop
    execute format('alter table public.chat_messages drop constraint if exists %I', c_name);
  end loop;
end $$;

alter table public.chat_messages
  add constraint chat_messages_room_id_multi_check
  check (room_id ~ '^(main|room_[a-z0-9_-]{3,60}|dm:[A-Za-z0-9._:@-]+__[A-Za-z0-9._:@-]+)$');

create index if not exists idx_chat_messages_room_created
  on public.chat_messages (room_id, created_at desc);

create index if not exists idx_chat_messages_room_pinned
  on public.chat_messages (room_id, is_pinned)
  where is_pinned = true and is_deleted = false;

create table if not exists public.chat_music_queue (
  id uuid primary key default gen_random_uuid(),
  room_id text not null default 'main' check (room_id = 'main'),
  video_id text not null check (video_id ~ '^[A-Za-z0-9_-]{11}$'),
  title text not null check (char_length(title) <= 250),
  author_name text,
  thumbnail_url text check (thumbnail_url is null or thumbnail_url ~ '^https://'),
  requested_by_id text not null,
  requested_by_name text not null,
  status text not null default 'queued' check (status in ('queued', 'playing', 'played', 'skipped')),
  created_at timestamptz not null default now()
);

create index if not exists idx_chat_music_queue_room_status_created
  on public.chat_music_queue (room_id, status, created_at asc);

create table if not exists public.chat_room_state (
  room_id text primary key check (room_id = 'main'),
  current_queue_id uuid references public.chat_music_queue(id) on delete set null,
  current_video_id text check (current_video_id is null or current_video_id ~ '^[A-Za-z0-9_-]{11}$'),
  current_title text,
  current_author text,
  current_thumbnail text check (current_thumbnail is null or current_thumbnail ~ '^https://'),
  requested_by_name text,
  is_playing boolean not null default false,
  started_at timestamptz,
  paused_at_seconds double precision not null default 0 check (paused_at_seconds >= 0),
  updated_by text,
  updated_at timestamptz not null default now()
);

insert into public.chat_room_state (room_id, is_playing, paused_at_seconds)
values ('main', false, 0)
on conflict (room_id) do nothing;

alter table public.chat_rooms enable row level security;
alter table public.chat_messages enable row level security;
alter table public.chat_music_queue enable row level security;
alter table public.chat_room_state enable row level security;

drop policy if exists "chat_rooms_select_valid" on public.chat_rooms;
create policy "chat_rooms_select_valid" on public.chat_rooms for select using (true);
drop policy if exists "chat_rooms_insert_valid" on public.chat_rooms;
create policy "chat_rooms_insert_valid" on public.chat_rooms for insert with check (
  char_length(trim(name)) between 1 and 80
  and char_length(trim(created_by_id)) > 0
  and (
    (room_type = 'dm' and array_length(dm_participants, 1) = 2)
    or (room_type = 'public' and created_by_role_id in ('admin', 'manager', 'supervisor', 'supervisor_preorder', 'supervisor_motorcycle'))
  )
);
drop policy if exists "chat_rooms_update_valid" on public.chat_rooms;
create policy "chat_rooms_update_valid" on public.chat_rooms for update using (true) with check (char_length(trim(name)) between 1 and 80);
drop policy if exists "chat_rooms_delete_custom" on public.chat_rooms;
create policy "chat_rooms_delete_custom" on public.chat_rooms for delete using (id <> 'main');

drop policy if exists "chat_messages_select_main" on public.chat_messages;
drop policy if exists "chat_messages_select_multi" on public.chat_messages;
create policy "chat_messages_select_multi" on public.chat_messages for select using (room_id ~ '^(main|room_[a-z0-9_-]{3,60}|dm:[A-Za-z0-9._:@-]+__[A-Za-z0-9._:@-]+)$');
drop policy if exists "chat_messages_insert_main" on public.chat_messages;
drop policy if exists "chat_messages_insert_multi" on public.chat_messages;
create policy "chat_messages_insert_multi" on public.chat_messages for insert with check (room_id ~ '^(main|room_[a-z0-9_-]{3,60}|dm:[A-Za-z0-9._:@-]+__[A-Za-z0-9._:@-]+)$' and char_length(trim(sender_id)) > 0 and char_length(trim(sender_name)) > 0);
drop policy if exists "chat_messages_update_main" on public.chat_messages;
drop policy if exists "chat_messages_update_multi" on public.chat_messages;
create policy "chat_messages_update_multi" on public.chat_messages for update using (room_id ~ '^(main|room_[a-z0-9_-]{3,60}|dm:[A-Za-z0-9._:@-]+__[A-Za-z0-9._:@-]+)$') with check (room_id ~ '^(main|room_[a-z0-9_-]{3,60}|dm:[A-Za-z0-9._:@-]+__[A-Za-z0-9._:@-]+)$');

drop policy if exists "chat_music_queue_select_main" on public.chat_music_queue;
create policy "chat_music_queue_select_main" on public.chat_music_queue for select using (room_id = 'main');
drop policy if exists "chat_music_queue_insert_main" on public.chat_music_queue;
create policy "chat_music_queue_insert_main" on public.chat_music_queue for insert with check (room_id = 'main' and video_id ~ '^[A-Za-z0-9_-]{11}$');
drop policy if exists "chat_music_queue_update_main" on public.chat_music_queue;
create policy "chat_music_queue_update_main" on public.chat_music_queue for update using (room_id = 'main') with check (room_id = 'main');
drop policy if exists "chat_music_queue_delete_main" on public.chat_music_queue;
create policy "chat_music_queue_delete_main" on public.chat_music_queue for delete using (room_id = 'main');

drop policy if exists "chat_room_state_select_main" on public.chat_room_state;
create policy "chat_room_state_select_main" on public.chat_room_state for select using (room_id = 'main');
drop policy if exists "chat_room_state_insert_main" on public.chat_room_state;
create policy "chat_room_state_insert_main" on public.chat_room_state for insert with check (room_id = 'main');
drop policy if exists "chat_room_state_update_main" on public.chat_room_state;
create policy "chat_room_state_update_main" on public.chat_room_state for update using (room_id = 'main') with check (room_id = 'main');

alter table public.chat_rooms replica identity full;
alter table public.chat_messages replica identity full;
alter table public.chat_music_queue replica identity full;
alter table public.chat_room_state replica identity full;

do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'chat_rooms') then
    alter publication supabase_realtime add table public.chat_rooms;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'chat_messages') then
    alter publication supabase_realtime add table public.chat_messages;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'chat_music_queue') then
    alter publication supabase_realtime add table public.chat_music_queue;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'chat_room_state') then
    alter publication supabase_realtime add table public.chat_room_state;
  end if;
end $$;`;

export const CHAT_AD_SPOTS_SCHEMA_SQL = `-- TOTAL Solution — Chat Lounge Audio Ad Spots & Storage Bucket (Supabase Schema)
create extension if not exists pgcrypto;

create table if not exists public.chat_ad_spots (
  id uuid primary key default gen_random_uuid(),
  room_id text not null default 'main' check (room_id = 'main'),
  title text not null check (char_length(trim(title)) between 1 and 180),
  file_name text not null default '',
  audio_url text not null check (audio_url ~ '^https://'),
  storage_path text not null,
  duration_seconds double precision not null default 0 check (duration_seconds >= 0),
  file_size_bytes bigint not null default 0 check (file_size_bytes >= 0),
  is_enabled boolean not null default true,
  sort_order integer not null default 0,
  uploaded_by_id text not null,
  uploaded_by_name text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_chat_ad_spots_room_order
  on public.chat_ad_spots (room_id, sort_order asc, created_at asc);

create table if not exists public.chat_ad_spot_settings (
  room_id text primary key check (room_id = 'main'),
  is_enabled boolean not null default false,
  every_n_songs integer not null default 3 check (every_n_songs between 1 and 50),
  rotation_mode text not null default 'sequential' check (rotation_mode in ('sequential', 'random')),
  songs_since_last_spot integer not null default 0 check (songs_since_last_spot >= 0),
  last_spot_index integer not null default -1,
  active_spot_id uuid references public.chat_ad_spots(id) on delete set null,
  active_spot_title text,
  active_spot_audio_url text check (active_spot_audio_url is null or active_spot_audio_url ~ '^https://'),
  active_spot_duration double precision not null default 0 check (active_spot_duration >= 0),
  active_spot_mode text check (active_spot_mode is null or active_spot_mode in ('between', 'interrupt')),
  active_spot_started_at timestamptz,
  resume_was_playing boolean not null default false,
  updated_by text,
  updated_at timestamptz not null default now()
);

insert into public.chat_ad_spot_settings (room_id, is_enabled, every_n_songs, rotation_mode)
values ('main', false, 3, 'sequential')
on conflict (room_id) do nothing;

alter table public.chat_ad_spots enable row level security;
alter table public.chat_ad_spot_settings enable row level security;

drop policy if exists "chat_ad_spots_select_main" on public.chat_ad_spots;
create policy "chat_ad_spots_select_main" on public.chat_ad_spots for select using (room_id = 'main');
drop policy if exists "chat_ad_spots_insert_main" on public.chat_ad_spots;
create policy "chat_ad_spots_insert_main" on public.chat_ad_spots for insert with check (room_id = 'main' and char_length(trim(title)) between 1 and 180 and audio_url ~ '^https://');
drop policy if exists "chat_ad_spots_update_main" on public.chat_ad_spots;
create policy "chat_ad_spots_update_main" on public.chat_ad_spots for update using (room_id = 'main') with check (room_id = 'main');
drop policy if exists "chat_ad_spots_delete_main" on public.chat_ad_spots;
create policy "chat_ad_spots_delete_main" on public.chat_ad_spots for delete using (room_id = 'main');

drop policy if exists "chat_ad_spot_settings_select_main" on public.chat_ad_spot_settings;
create policy "chat_ad_spot_settings_select_main" on public.chat_ad_spot_settings for select using (room_id = 'main');
drop policy if exists "chat_ad_spot_settings_insert_main" on public.chat_ad_spot_settings;
create policy "chat_ad_spot_settings_insert_main" on public.chat_ad_spot_settings for insert with check (room_id = 'main');
drop policy if exists "chat_ad_spot_settings_update_main" on public.chat_ad_spot_settings;
create policy "chat_ad_spot_settings_update_main" on public.chat_ad_spot_settings for update using (room_id = 'main') with check (room_id = 'main');

alter table public.chat_ad_spots replica identity full;
alter table public.chat_ad_spot_settings replica identity full;

do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'chat_ad_spots') then
    alter publication supabase_realtime add table public.chat_ad_spots;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'chat_ad_spot_settings') then
    alter publication supabase_realtime add table public.chat_ad_spot_settings;
  end if;
end $$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'chat-ad-spots',
  'chat-ad-spots',
  true,
  15728640,
  array['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav', 'audio/mp4', 'audio/x-m4a', 'audio/aac', 'audio/ogg', 'audio/webm']
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "chat_ad_spots_storage_select" on storage.objects;
create policy "chat_ad_spots_storage_select"
  on storage.objects for select
  using (bucket_id = 'chat-ad-spots');

drop policy if exists "chat_ad_spots_storage_insert" on storage.objects;
create policy "chat_ad_spots_storage_insert"
  on storage.objects for insert
  with check (bucket_id = 'chat-ad-spots');

drop policy if exists "chat_ad_spots_storage_delete" on storage.objects;
create policy "chat_ad_spots_storage_delete"
  on storage.objects for delete
  using (bucket_id = 'chat-ad-spots');`;

export const AUDIT_LOGS_SCHEMA_SQL = `-- TOTAL Solution — System Audit Log Database (Supabase Schema)
create table if not exists public.audit_logs (
  log_id text primary key check (char_length(trim(log_id)) between 4 and 80),
  created_at timestamptz not null default now(),
  month_key text not null check (month_key ~ '^\\d{4}_\\d{2}$'),
  actor_id text not null default '',
  actor_name text not null default 'ระบบ',
  actor_role text not null default '',
  module text not null check (module in ('auth', 'sales', 'logistics', 'online', 'driver', 'store', 'system')),
  action text not null check (action in ('LOGIN', 'LOGOUT', 'CREATE', 'UPDATE', 'DELETE', 'STATUS_CHANGE', 'TRANSFER', 'PRINT', 'EXPORT', 'SETTING')),
  entity_type text not null default '',
  entity_id text not null default '',
  entity_label text not null default '',
  summary text not null check (char_length(trim(summary)) between 1 and 2000),
  changes jsonb,
  status text not null default 'success' check (status in ('success', 'failed')),
  source text not null default '',
  device text not null default 'Desktop' check (device in ('Mobile', 'Desktop'))
);

create index if not exists idx_audit_logs_created_at_desc
  on public.audit_logs (created_at desc);

create index if not exists idx_audit_logs_month_created
  on public.audit_logs (month_key, created_at desc);

create index if not exists idx_audit_logs_module_action_created
  on public.audit_logs (module, action, created_at desc);

create index if not exists idx_audit_logs_actor_created
  on public.audit_logs (actor_name, created_at desc);

alter table public.audit_logs enable row level security;

drop policy if exists "audit_logs_select_all" on public.audit_logs;
create policy "audit_logs_select_all"
  on public.audit_logs for select
  using (true);

drop policy if exists "audit_logs_insert_valid" on public.audit_logs;
create policy "audit_logs_insert_valid"
  on public.audit_logs for insert
  with check (
    char_length(trim(log_id)) between 4 and 80
    and char_length(trim(summary)) between 1 and 2000
  );

-- Append-only: no UPDATE policy so audit history cannot be altered.
-- DELETE is strictly restricted to retention cleanup (> 6 months old).
drop policy if exists "audit_logs_delete_older_than_6m" on public.audit_logs;
create policy "audit_logs_delete_older_than_6m"
  on public.audit_logs for delete
  using (created_at < now() - interval '6 months');

alter table public.audit_logs replica identity full;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'audit_logs'
  ) then
    alter publication supabase_realtime add table public.audit_logs;
  end if;
end $$;`;

export const CORE_DB_SCHEMA_SQL = `-- TOTAL Solution — Core Master Database (Total_DB_Main -> Supabase PostgreSQL)
-- Covers all 8 Core tabs: Users (with bcrypt), Roles, Products, Routes, SystemConfig,
-- DailyStockCounts, WarehouseSales, and WaterPaperPurchases.
create extension if not exists pgcrypto;

-- 1. Staff Roles (ระดับสิทธิ์)
create table if not exists public.staff_roles (
  id text primary key check (char_length(trim(id)) between 1 and 80),
  name text not null check (char_length(trim(name)) between 1 and 160),
  description text not null default '',
  color text not null default 'slate',
  is_system boolean not null default false,
  base_team text not null default 'general',
  permissions jsonb not null default '[]'::jsonb,
  scopes jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- 2. Staff Users (บัญชีพนักงาน — เข้ารหัสรหัสผ่านด้วย bcrypt ฝั่งฐานข้อมูล)
create table if not exists public.staff_users (
  id text primary key check (char_length(trim(id)) between 1 and 120),
  name text not null default '',
  email text not null check (char_length(trim(email)) between 3 and 200),
  role text not null default 'viewer',
  phone text not null default '',
  password_hash text not null default '',
  has_password boolean generated always as (char_length(trim(password_hash)) > 0) stored,
  status text not null default 'active' check (status in ('active', 'inactive')),
  created_at timestamptz not null default now(),
  last_login timestamptz,
  avatar text not null default '',
  position text not null default '',
  permission_overrides jsonb,
  team_group text,
  secondary_roles jsonb not null default '[]'::jsonb,
  active_session_token text not null default '',
  updated_at timestamptz not null default now()
);

create unique index if not exists idx_staff_users_email_lower
  on public.staff_users (lower(trim(email)));

-- 3. Products (แคตตาล็อกสินค้า)
create table if not exists public.products (
  id text primary key check (char_length(trim(id)) between 1 and 120),
  name text not null default '',
  sku text not null default '',
  category text not null default '',
  price numeric(12,2) not null default 0,
  unit text not null default '',
  stock integer not null default 0,
  image_url text not null default '',
  updated_at timestamptz not null default now()
);

create index if not exists idx_products_category_name
  on public.products (category, name);

-- 4. Sales Routes (สายการเข้าเยี่ยม / สายส่ง)
create table if not exists public.sales_routes (
  id text primary key check (char_length(trim(id)) between 1 and 120),
  name text not null default '',
  salesrep_name text not null default '',
  salesperson_id text not null default '',
  notes text not null default '',
  color text not null default '',
  updated_at timestamptz not null default now()
);

-- 5. System Config (ตั้งค่าระบบกลาง Key-Value)
create table if not exists public.system_config (
  config_key text primary key check (char_length(trim(config_key)) between 1 and 120),
  config_value text not null default '',
  updated_at timestamptz not null default now()
);

-- 6. Daily Stock Counts (นับสต๊อกประจำวัน — เมนูสโตร์)
create table if not exists public.daily_stock_counts (
  id text primary key check (char_length(trim(id)) between 1 and 200),
  count_date date not null,
  product_id text not null default '',
  sku text not null default '',
  product_name text not null default '',
  category text not null default '',
  unit text not null default '',
  system_stock numeric(12,2) not null default 0,
  counted_qty numeric(12,2) not null default 0,
  diff_qty numeric(12,2) not null default 0,
  breakdown_text text not null default '',
  note text not null default '',
  counted_by text not null default '',
  counted_at timestamptz not null default now()
);

create index if not exists idx_daily_stock_counts_date
  on public.daily_stock_counts (count_date desc);

-- 7. Warehouse Sales (ขายสินค้าหน้าโกดัง — เมนูสโตร์)
create table if not exists public.warehouse_sales (
  id text primary key check (char_length(trim(id)) between 1 and 160),
  bill_number text not null default '',
  sale_date date not null,
  sold_at timestamptz not null default now(),
  customer_name text not null default '',
  customer_phone text not null default '',
  items jsonb not null default '[]'::jsonb,
  total_qty numeric(12,2) not null default 0,
  subtotal numeric(12,2) not null default 0,
  discount numeric(12,2) not null default 0,
  net_amount numeric(12,2) not null default 0,
  payment_method text not null default '',
  slip_photo_url text not null default '',
  note text not null default '',
  recorded_by text not null default '',
  recorded_by_id text not null default '',
  updated_at timestamptz not null default now()
);

create index if not exists idx_warehouse_sales_date
  on public.warehouse_sales (sale_date desc, sold_at desc);

create index if not exists idx_warehouse_sales_bill
  on public.warehouse_sales (bill_number);

-- 8. Water Paper Purchases (รับซื้อกระดาษห่อน้ำ — เมนูสโตร์)
create table if not exists public.water_paper_purchases (
  id text primary key check (char_length(trim(id)) between 1 and 160),
  purchase_date date not null,
  vehicle_id text not null default '',
  plate_number text not null default '',
  seller_name text not null default '',
  bank_name text not null default '',
  bank_account_number text not null default '',
  sheet_count numeric(12,2) not null default 0,
  price_per_sheet numeric(12,2) not null default 3,
  total_amount numeric(12,2) not null default 0,
  note text not null default '',
  recorded_by text not null default '',
  recorded_by_id text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_water_paper_purchases_date
  on public.water_paper_purchases (purchase_date desc, created_at desc);

-- Column-level safeguard: prevent direct SELECT of password_hash from browser API clients
revoke select on public.staff_users from anon, authenticated;
grant select (
  id, name, email, role, phone, has_password, status, created_at,
  last_login, avatar, position, permission_overrides, team_group,
  secondary_roles, active_session_token, updated_at
) on public.staff_users to anon, authenticated;

-- Enable Row Level Security across all 8 Core tables
alter table public.staff_roles enable row level security;
alter table public.staff_users enable row level security;
alter table public.products enable row level security;
alter table public.sales_routes enable row level security;
alter table public.system_config enable row level security;
alter table public.daily_stock_counts enable row level security;
alter table public.warehouse_sales enable row level security;
alter table public.water_paper_purchases enable row level security;

-- Policies: staff_roles
drop policy if exists "staff_roles_select_all" on public.staff_roles;
create policy "staff_roles_select_all" on public.staff_roles for select using (true);
drop policy if exists "staff_roles_insert_valid" on public.staff_roles;
create policy "staff_roles_insert_valid" on public.staff_roles for insert with check (char_length(trim(id)) >= 1 and char_length(trim(name)) >= 1);
drop policy if exists "staff_roles_update_valid" on public.staff_roles;
create policy "staff_roles_update_valid" on public.staff_roles for update using (true) with check (char_length(trim(name)) >= 1);
drop policy if exists "staff_roles_delete_non_admin" on public.staff_roles;
create policy "staff_roles_delete_non_admin" on public.staff_roles for delete using (id <> 'admin');

-- Policies: staff_users (password_hash mutations go through SECURITY DEFINER RPCs below)
drop policy if exists "staff_users_select_all" on public.staff_users;
create policy "staff_users_select_all" on public.staff_users for select using (true);
drop policy if exists "staff_users_insert_valid" on public.staff_users;
create policy "staff_users_insert_valid" on public.staff_users for insert with check (char_length(trim(id)) >= 1 and char_length(trim(email)) >= 3);
drop policy if exists "staff_users_update_valid" on public.staff_users;
create policy "staff_users_update_valid" on public.staff_users for update using (true) with check (char_length(trim(email)) >= 3);

-- Policies: products
drop policy if exists "products_select_all" on public.products;
create policy "products_select_all" on public.products for select using (true);
drop policy if exists "products_insert_valid" on public.products;
create policy "products_insert_valid" on public.products for insert with check (char_length(trim(id)) >= 1);
drop policy if exists "products_update_valid" on public.products;
create policy "products_update_valid" on public.products for update using (true) with check (char_length(trim(id)) >= 1);
drop policy if exists "products_delete_valid" on public.products;
create policy "products_delete_valid" on public.products for delete using (true);

-- Policies: sales_routes
drop policy if exists "sales_routes_select_all" on public.sales_routes;
create policy "sales_routes_select_all" on public.sales_routes for select using (true);
drop policy if exists "sales_routes_insert_valid" on public.sales_routes;
create policy "sales_routes_insert_valid" on public.sales_routes for insert with check (char_length(trim(id)) >= 1);
drop policy if exists "sales_routes_update_valid" on public.sales_routes;
create policy "sales_routes_update_valid" on public.sales_routes for update using (true) with check (char_length(trim(id)) >= 1);
drop policy if exists "sales_routes_delete_valid" on public.sales_routes;
create policy "sales_routes_delete_valid" on public.sales_routes for delete using (true);

-- Policies: system_config
drop policy if exists "system_config_select_all" on public.system_config;
create policy "system_config_select_all" on public.system_config for select using (true);
drop policy if exists "system_config_insert_valid" on public.system_config;
create policy "system_config_insert_valid" on public.system_config for insert with check (char_length(trim(config_key)) >= 1);
drop policy if exists "system_config_update_valid" on public.system_config;
create policy "system_config_update_valid" on public.system_config for update using (true) with check (char_length(trim(config_key)) >= 1);

-- Policies: daily_stock_counts
drop policy if exists "daily_stock_counts_select_all" on public.daily_stock_counts;
create policy "daily_stock_counts_select_all" on public.daily_stock_counts for select using (true);
drop policy if exists "daily_stock_counts_insert_valid" on public.daily_stock_counts;
create policy "daily_stock_counts_insert_valid" on public.daily_stock_counts for insert with check (char_length(trim(id)) >= 1);
drop policy if exists "daily_stock_counts_update_valid" on public.daily_stock_counts;
create policy "daily_stock_counts_update_valid" on public.daily_stock_counts for update using (true) with check (char_length(trim(id)) >= 1);
drop policy if exists "daily_stock_counts_delete_valid" on public.daily_stock_counts;
create policy "daily_stock_counts_delete_valid" on public.daily_stock_counts for delete using (true);

-- Policies: warehouse_sales
drop policy if exists "warehouse_sales_select_all" on public.warehouse_sales;
create policy "warehouse_sales_select_all" on public.warehouse_sales for select using (true);
drop policy if exists "warehouse_sales_insert_valid" on public.warehouse_sales;
create policy "warehouse_sales_insert_valid" on public.warehouse_sales for insert with check (char_length(trim(id)) >= 1);
drop policy if exists "warehouse_sales_update_valid" on public.warehouse_sales;
create policy "warehouse_sales_update_valid" on public.warehouse_sales for update using (true) with check (char_length(trim(id)) >= 1);
drop policy if exists "warehouse_sales_delete_valid" on public.warehouse_sales;
create policy "warehouse_sales_delete_valid" on public.warehouse_sales for delete using (true);

-- Policies: water_paper_purchases
drop policy if exists "water_paper_purchases_select_all" on public.water_paper_purchases;
create policy "water_paper_purchases_select_all" on public.water_paper_purchases for select using (true);
drop policy if exists "water_paper_purchases_insert_valid" on public.water_paper_purchases;
create policy "water_paper_purchases_insert_valid" on public.water_paper_purchases for insert with check (char_length(trim(id)) >= 1);
drop policy if exists "water_paper_purchases_update_valid" on public.water_paper_purchases;
create policy "water_paper_purchases_update_valid" on public.water_paper_purchases for update using (true) with check (char_length(trim(id)) >= 1);
drop policy if exists "water_paper_purchases_delete_valid" on public.water_paper_purchases;
create policy "water_paper_purchases_delete_valid" on public.water_paper_purchases for delete using (true);

-- ============================================================================
-- Server-Side Password Security RPCs (pgcrypto bcrypt — never expose password_hash)
-- ============================================================================

create or replace function public.upsert_staff_user_with_password(
  p_id text,
  p_name text,
  p_email text,
  p_role text default 'viewer',
  p_phone text default '',
  p_plain_password text default null,
  p_status text default 'active',
  p_created_at timestamptz default now(),
  p_last_login timestamptz default null,
  p_avatar text default '',
  p_position text default '',
  p_permission_overrides jsonb default null,
  p_team_group text default null,
  p_secondary_roles jsonb default '[]'::jsonb,
  p_active_session_token text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_clean_email text := lower(trim(coalesce(p_email, '')));
  v_clean_pass text := trim(coalesce(p_plain_password, ''));
  v_hashed text := '';
  v_existing_id text;
  v_target_id text;
  v_result public.staff_users%rowtype;
begin
  if char_length(v_clean_email) < 3 then
    raise exception 'Invalid email';
  end if;

  if char_length(v_clean_pass) > 0 then
    if v_clean_pass ~ '^\\$2[aby]\\$\\d\\d\\$' then
      v_hashed := v_clean_pass;
    else
      v_hashed := crypt(v_clean_pass, gen_salt('bf', 10));
    end if;
  end if;

  select id into v_existing_id
  from public.staff_users
  where id = trim(coalesce(p_id, ''))
     or lower(trim(email)) = v_clean_email
  limit 1;

  v_target_id := coalesce(v_existing_id, nullif(trim(coalesce(p_id, '')), ''), 'user-' || extract(epoch from now())::bigint::text);

  insert into public.staff_users (
    id, name, email, role, phone, password_hash, status,
    created_at, last_login, avatar, position,
    permission_overrides, team_group, secondary_roles,
    active_session_token, updated_at
  )
  values (
    v_target_id,
    coalesce(p_name, ''),
    v_clean_email,
    coalesce(nullif(trim(p_role), ''), 'viewer'),
    coalesce(p_phone, ''),
    v_hashed,
    case when p_status = 'inactive' then 'inactive' else 'active' end,
    coalesce(p_created_at, now()),
    p_last_login,
    coalesce(p_avatar, ''),
    coalesce(p_position, ''),
    p_permission_overrides,
    p_team_group,
    coalesce(p_secondary_roles, '[]'::jsonb),
    coalesce(p_active_session_token, ''),
    now()
  )
  on conflict (id) do update set
    name = excluded.name,
    email = excluded.email,
    role = excluded.role,
    phone = excluded.phone,
    password_hash = case
      when char_length(v_hashed) > 0 then v_hashed
      else public.staff_users.password_hash
    end,
    status = excluded.status,
    last_login = coalesce(excluded.last_login, public.staff_users.last_login),
    avatar = excluded.avatar,
    position = excluded.position,
    permission_overrides = excluded.permission_overrides,
    team_group = excluded.team_group,
    secondary_roles = excluded.secondary_roles,
    active_session_token = case
      when p_active_session_token is not null then p_active_session_token
      else public.staff_users.active_session_token
    end,
    updated_at = now()
  returning * into v_result;

  return jsonb_build_object(
    'id', v_result.id,
    'name', v_result.name,
    'email', v_result.email,
    'role', v_result.role,
    'phone', v_result.phone,
    'has_password', v_result.has_password,
    'status', v_result.status,
    'created_at', v_result.created_at,
    'last_login', v_result.last_login,
    'avatar', v_result.avatar,
    'position', v_result.position,
    'permission_overrides', v_result.permission_overrides,
    'team_group', v_result.team_group,
    'secondary_roles', v_result.secondary_roles,
    'active_session_token', v_result.active_session_token
  );
end;
$$;

create or replace function public.verify_staff_login(
  p_email text,
  p_password text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_clean_email text := lower(trim(coalesce(p_email, '')));
  v_clean_pass text := trim(coalesce(p_password, ''));
  v_user public.staff_users%rowtype;
  v_matched boolean := false;
begin
  select * into v_user
  from public.staff_users
  where lower(trim(email)) = v_clean_email
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;

  if char_length(trim(coalesce(v_user.password_hash, ''))) = 0 then
    return jsonb_build_object('ok', false, 'reason', 'no_password');
  end if;

  if v_user.password_hash ~ '^\\$2[aby]\\$\\d\\d\\$' then
    v_matched := (v_user.password_hash = crypt(v_clean_pass, v_user.password_hash));
  else
    -- Graceful auto-upgrade if a legacy unhashed value is encountered
    v_matched := (trim(v_user.password_hash) = v_clean_pass);
    if v_matched then
      update public.staff_users
      set password_hash = crypt(v_clean_pass, gen_salt('bf', 10)),
          updated_at = now()
      where id = v_user.id;
    end if;
  end if;

  if not v_matched then
    return jsonb_build_object(
      'ok', false,
      'reason', 'invalid_password',
      'user', jsonb_build_object('id', v_user.id, 'name', v_user.name, 'email', v_user.email, 'role', v_user.role)
    );
  end if;

  if v_user.status = 'inactive' then
    return jsonb_build_object(
      'ok', false,
      'reason', 'inactive',
      'user', jsonb_build_object('id', v_user.id, 'name', v_user.name, 'email', v_user.email, 'role', v_user.role)
    );
  end if;

  return jsonb_build_object(
    'ok', true,
    'reason', 'ok',
    'user', jsonb_build_object(
      'id', v_user.id,
      'name', v_user.name,
      'email', v_user.email,
      'role', v_user.role,
      'phone', v_user.phone,
      'has_password', true,
      'status', v_user.status,
      'created_at', v_user.created_at,
      'last_login', v_user.last_login,
      'avatar', v_user.avatar,
      'position', v_user.position,
      'permission_overrides', v_user.permission_overrides,
      'team_group', v_user.team_group,
      'secondary_roles', v_user.secondary_roles,
      'active_session_token', v_user.active_session_token
    )
  );
end;
$$;

create or replace function public.set_staff_password(
  p_email text,
  p_new_password text
)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_clean_email text := lower(trim(coalesce(p_email, '')));
  v_clean_pass text := trim(coalesce(p_new_password, ''));
  v_updated integer := 0;
begin
  if char_length(v_clean_email) < 3 or char_length(v_clean_pass) < 4 then
    return false;
  end if;

  update public.staff_users
  set password_hash = crypt(v_clean_pass, gen_salt('bf', 10)),
      updated_at = now()
  where lower(trim(email)) = v_clean_email;

  get diagnostics v_updated = row_count;
  return v_updated > 0;
end;
$$;

create or replace function public.change_staff_password(
  p_email text,
  p_current_password text,
  p_new_password text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_clean_email text := lower(trim(coalesce(p_email, '')));
  v_cur text := trim(coalesce(p_current_password, ''));
  v_new text := trim(coalesce(p_new_password, ''));
  v_user public.staff_users%rowtype;
  v_matched boolean := false;
begin
  if char_length(v_new) < 6 then
    return jsonb_build_object('ok', false, 'reason', 'password_too_short');
  end if;

  select * into v_user
  from public.staff_users
  where lower(trim(email)) = v_clean_email
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;

  if char_length(trim(coalesce(v_user.password_hash, ''))) = 0 then
    v_matched := true;
  elsif v_user.password_hash ~ '^\\$2[aby]\\$\\d\\d\\$' then
    v_matched := (v_user.password_hash = crypt(v_cur, v_user.password_hash));
  else
    v_matched := (trim(v_user.password_hash) = v_cur);
  end if;

  if not v_matched then
    return jsonb_build_object('ok', false, 'reason', 'invalid_current_password');
  end if;

  update public.staff_users
  set password_hash = crypt(v_new, gen_salt('bf', 10)),
      updated_at = now()
  where id = v_user.id;

  return jsonb_build_object('ok', true, 'reason', 'ok');
end;
$$;

create or replace function public.record_staff_login_session(
  p_email text,
  p_session_id text,
  p_logged_in_at bigint,
  p_device_label text default 'อุปกรณ์อื่น'
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_clean_email text := lower(trim(coalesce(p_email, '')));
  v_user public.staff_users%rowtype;
  v_prev_first text := '';
  v_prev_time bigint := 0;
  v_final_time bigint := coalesce(p_logged_in_at, (extract(epoch from now()) * 1000)::bigint);
  v_safe_label text;
  v_new_token text := '';
  v_saved_token text := '';
begin
  select * into v_user
  from public.staff_users
  where lower(trim(email)) = v_clean_email
  limit 1;

  if not found then
    return jsonb_build_object('ok', false);
  end if;

  if char_length(trim(coalesce(p_session_id, ''))) > 0 then
    v_prev_first := trim(split_part(coalesce(v_user.active_session_token, ''), ';;', 1));
    begin
      v_prev_time := nullif(split_part(v_prev_first, '|', 2), '')::bigint;
    exception when others then
      v_prev_time := 0;
    end;

    if coalesce(v_prev_time, 0) >= v_final_time then
      v_final_time := v_prev_time + 1;
    end if;

    v_safe_label := left(regexp_replace(coalesce(p_device_label, 'อุปกรณ์อื่น'), '[\\r\\n\\t|;]+', ' ', 'g'), 60);
    if char_length(trim(v_safe_label)) = 0 then
      v_safe_label := 'อุปกรณ์อื่น';
    end if;

    v_new_token := trim(p_session_id) || '|' || v_final_time::text || '|' || trim(v_safe_label);
    if char_length(v_prev_first) > 0 and split_part(v_prev_first, '|', 1) <> trim(p_session_id) then
      v_saved_token := v_new_token || ';;' || v_prev_first;
    else
      v_saved_token := v_new_token;
    end if;
  else
    v_saved_token := coalesce(v_user.active_session_token, '');
  end if;

  update public.staff_users
  set last_login = to_timestamp(v_final_time / 1000.0),
      active_session_token = v_saved_token,
      updated_at = now()
  where id = v_user.id;

  return jsonb_build_object(
    'ok', true,
    'saved_token', v_saved_token,
    'logged_in_at', v_final_time
  );
end;
$$;

grant execute on function public.upsert_staff_user_with_password(text, text, text, text, text, text, text, timestamptz, timestamptz, text, text, jsonb, text, jsonb, text) to anon, authenticated;
grant execute on function public.verify_staff_login(text, text) to anon, authenticated;
grant execute on function public.set_staff_password(text, text) to anon, authenticated;
grant execute on function public.change_staff_password(text, text, text) to anon, authenticated;
grant execute on function public.record_staff_login_session(text, text, bigint, text) to anon, authenticated;`;

export const SALES_DB_SCHEMA_SQL = `-- TOTAL Solution — Sales Database (Total_DB_Sales -> Supabase PostgreSQL)
-- Covers all 5 Sales tabs: Orders (with Multi-Drop), Customers, CheckIn, Expenses, and Deposits
-- Includes indexes, RLS policies, and Supabase Realtime publication for live cross-device updates.

-- 1. Sales Orders (Orders)
create table if not exists public.sales_orders (
  order_number text primary key check (char_length(trim(order_number)) between 1 and 120),
  id text not null default '',
  created_at timestamptz not null default now(),
  salesperson_id text not null default '',
  salesperson_email text not null default '',
  salesperson_name text not null default '',
  customer_name text not null default '',
  customer_phone text not null default '',
  items jsonb not null default '[]'::jsonb,
  freebies jsonb not null default '[]'::jsonb,
  total_amount numeric(14, 2) not null default 0,
  discount numeric(14, 2) not null default 0,
  net_amount numeric(14, 2) not null default 0,
  note text not null default '',
  requested_delivery_date text not null default '',
  payment_method text not null default 'cash' check (payment_method in ('cash', 'transfer', 'credit')),
  location jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'delivering', 'completed', 'cancelled')),
  require_tax_invoice boolean not null default false,
  tax_invoice_details jsonb,
  delivery_driver_id text not null default '',
  delivery_driver_name text not null default '',
  delivery_vehicle text not null default '',
  delivery_sequence integer,
  delivery_proof_photo text not null default '',
  delivery_proof_note text not null default '',
  delivered_at timestamptz,
  sales_channel text not null default '',
  bill_number text not null default '',
  delivery_plan_date text not null default '',
  is_assigned_to_truck boolean not null default false,
  delivery_mode text not null default 'single' check (delivery_mode in ('single', 'multi_drop')),
  payment_collection_mode text not null default '',
  lump_sum_stop_number integer,
  delivery_stops jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

create index if not exists idx_sales_orders_created_desc on public.sales_orders (created_at desc);
create index if not exists idx_sales_orders_salesperson_created on public.sales_orders (salesperson_id, created_at desc);
create index if not exists idx_sales_orders_status_created on public.sales_orders (status, created_at desc);
create index if not exists idx_sales_orders_req_date on public.sales_orders (requested_delivery_date);
create index if not exists idx_sales_orders_customer_name on public.sales_orders (customer_name);

-- 2. Sales Customers (Customers)
create table if not exists public.sales_customers (
  id text primary key check (char_length(trim(id)) between 1 and 120),
  name text not null check (char_length(trim(name)) between 1 and 240),
  phone text not null default '',
  address text not null default '',
  route_name text not null default '',
  route_id text not null default '',
  salesperson_name text not null default '',
  maps_url text not null default '',
  latitude double precision,
  longitude double precision,
  notes text not null default '',
  photo_urls jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

create index if not exists idx_sales_customers_name on public.sales_customers (name);
create index if not exists idx_sales_customers_phone on public.sales_customers (phone);
create index if not exists idx_sales_customers_route on public.sales_customers (route_name);
create index if not exists idx_sales_customers_salesperson on public.sales_customers (salesperson_name);
create index if not exists idx_sales_customers_updated_desc on public.sales_customers (updated_at desc);

-- 3. Store Check-Ins (CheckIn)
create table if not exists public.sales_checkins (
  id text primary key check (char_length(trim(id)) between 1 and 120),
  created_at timestamptz not null default now(),
  timestamp_str text not null default '',
  customer_id text not null default '',
  customer_name text not null default '',
  store_name text not null default '',
  customer_phone text not null default '',
  address text not null default '',
  salesperson_id text not null default '',
  salesperson_name text not null default '',
  latitude double precision not null default 0,
  longitude double precision not null default 0,
  accuracy double precision,
  maps_url text not null default '',
  photo_url text not null default '',
  notes text not null default '',
  distance_meters double precision,
  is_off_route boolean not null default false,
  route_status text not null default '',
  route_name text not null default '',
  scheduled_route_name text not null default ''
);

create index if not exists idx_sales_checkins_created_desc on public.sales_checkins (created_at desc);
create index if not exists idx_sales_checkins_salesperson_created on public.sales_checkins (salesperson_id, created_at desc);
create index if not exists idx_sales_checkins_customer_created on public.sales_checkins (customer_id, created_at desc);
create index if not exists idx_sales_checkins_route on public.sales_checkins (route_name);

-- 4. Sales Expenses (Expenses)
create table if not exists public.sales_expenses (
  id text primary key check (char_length(trim(id)) between 1 and 120),
  created_at timestamptz not null default now(),
  expense_date date not null,
  salesperson_id text not null default '',
  salesperson_name text not null default '',
  expense_type text not null default '',
  amount numeric(14, 2) not null default 0,
  receipt_url text not null default '',
  note text not null default '',
  status text not null default 'รออนุมัติ',
  start_mileage double precision,
  end_mileage double precision,
  distance double precision,
  start_mileage_photo text not null default '',
  end_mileage_photo text not null default '',
  updated_at timestamptz not null default now()
);

create index if not exists idx_sales_expenses_date_desc on public.sales_expenses (expense_date desc, created_at desc);
create index if not exists idx_sales_expenses_salesperson_date on public.sales_expenses (salesperson_id, expense_date desc);
create index if not exists idx_sales_expenses_status on public.sales_expenses (status);

-- 5. Container / Equipment Deposits (Deposits)
create table if not exists public.sales_deposits (
  id text primary key check (char_length(trim(id)) between 1 and 120),
  deposit_number text not null default '',
  created_at timestamptz not null default now(),
  customer_id text not null default '',
  customer_name text not null default '',
  customer_phone text not null default '',
  customer_address text not null default '',
  route_name text not null default '',
  item_type text not null default '',
  quantity numeric(14, 2) not null default 0,
  unit_price numeric(14, 2) not null default 0,
  total_amount numeric(14, 2) not null default 0,
  refunded_amount numeric(14, 2) not null default 0,
  deducted_amount numeric(14, 2) not null default 0,
  status text not null default 'active' check (status in ('active', 'refunded', 'forfeited', 'partial_refunded')),
  payment_method text not null default 'cash' check (payment_method in ('cash', 'transfer', 'credit')),
  slip_photo_url text not null default '',
  received_by text not null default '',
  received_by_id text not null default '',
  refunded_at timestamptz,
  refunded_by text not null default '',
  refund_reason text not null default '',
  notes text not null default '',
  updated_at timestamptz not null default now()
);

create index if not exists idx_sales_deposits_created_desc on public.sales_deposits (created_at desc);
create index if not exists idx_sales_deposits_number on public.sales_deposits (deposit_number);
create index if not exists idx_sales_deposits_customer on public.sales_deposits (customer_name);
create index if not exists idx_sales_deposits_status on public.sales_deposits (status);

-- Row Level Security & Realtime Replica Identity for all 5 Sales tables
do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'sales_orders',
    'sales_customers',
    'sales_checkins',
    'sales_expenses',
    'sales_deposits'
  ] loop
    execute format('alter table public.%I enable row level security;', tbl);
    execute format('drop policy if exists %I on public.%I;', tbl || '_select_all', tbl);
    execute format('create policy %I on public.%I for select using (true);', tbl || '_select_all', tbl);
    execute format('drop policy if exists %I on public.%I;', tbl || '_insert_all', tbl);
    execute format('create policy %I on public.%I for insert with check (true);', tbl || '_insert_all', tbl);
    execute format('drop policy if exists %I on public.%I;', tbl || '_update_all', tbl);
    execute format('create policy %I on public.%I for update using (true) with check (true);', tbl || '_update_all', tbl);
    execute format('drop policy if exists %I on public.%I;', tbl || '_delete_all', tbl);
    execute format('create policy %I on public.%I for delete using (true);', tbl || '_delete_all', tbl);
    execute format('alter table public.%I replica identity full;', tbl);

    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = tbl
    ) then
      execute format('alter publication supabase_realtime add table public.%I;', tbl);
    end if;
  end loop;
end $$;`;

export const LOGISTICS_DB_SCHEMA_SQL = `-- TOTAL Solution — Logistics Database (Total_DB_Logistics -> Supabase PostgreSQL)
-- Covers all 10 Logistics tabs: FleetVehicles, VehicleMaintenance, HiredVehicles,
-- HiredRateConfig, HiredTransferSlips, PartnerDepositVehicles/Deductions/Withdrawals,
-- DailyRouteSchedules, and RouteScheduleHistory.
-- Includes indexes, RLS policies, and Supabase Realtime publication for live updates.

-- 1. Fleet Vehicles (FleetVehicles)
create table if not exists public.fleet_vehicles (
  id text primary key check (char_length(trim(id)) between 1 and 120),
  plate_number text not null default '',
  province text not null default '',
  ownership_type text not null default 'company' check (ownership_type in ('company', 'hired', 'cash')),
  vehicle_type text not null default '',
  brand text not null default '',
  model text not null default '',
  model_year text not null default '',
  color text not null default '',
  fuel_type text not null default '',
  status text not null default 'active' check (status in ('active', 'maintenance', 'inactive')),
  driver_name text not null default '',
  driver_phone text not null default '',
  bank_name text not null default '',
  bank_account_number text not null default '',
  current_mileage double precision,
  tax_expiry_date text not null default '',
  tax_cost numeric(14, 2),
  prb_company text not null default '',
  prb_policy_number text not null default '',
  prb_expiry_date text not null default '',
  prb_cost numeric(14, 2),
  insurance_company text not null default '',
  insurance_type text not null default '',
  insurance_policy_number text not null default '',
  insurance_expiry_date text not null default '',
  insurance_cost numeric(14, 2),
  photo_urls jsonb not null default '[]'::jsonb,
  notes text not null default '',
  deposit_enabled boolean not null default false,
  deposit_code text not null default '',
  deposit_start_date text not null default '',
  deposit_monthly_deduction numeric(14, 2),
  deposit_target_amount numeric(14, 2),
  deposit_status text not null default '',
  deposit_notes text not null default '',
  max_stops_per_day integer,
  max_packs_per_day integer,
  assigned_routes jsonb not null default '[]'::jsonb,
  assigned_postal_codes jsonb not null default '[]'::jsonb,
  route_role text not null default 'primary' check (route_role in ('primary', 'backup')),
  updated_at timestamptz not null default now()
);

create index if not exists idx_fleet_vehicles_plate on public.fleet_vehicles (plate_number);
create index if not exists idx_fleet_vehicles_ownership on public.fleet_vehicles (ownership_type, status);
create index if not exists idx_fleet_vehicles_deposit_code on public.fleet_vehicles (deposit_code);

-- 2. Vehicle Maintenance (VehicleMaintenance)
create table if not exists public.vehicle_maintenance (
  id text primary key check (char_length(trim(id)) between 1 and 120),
  service_date date not null,
  vehicle_plate text not null default '',
  vehicle_type text not null default '',
  driver_name text not null default '',
  current_mileage double precision not null default 0,
  service_category text not null default 'other',
  title text not null default '',
  description text not null default '',
  service_center text not null default '',
  invoice_number text not null default '',
  cost_parts numeric(14, 2) not null default 0,
  cost_labor numeric(14, 2) not null default 0,
  cost_other numeric(14, 2) not null default 0,
  total_cost numeric(14, 2) not null default 0,
  status text not null default 'completed' check (status in ('completed', 'in_progress', 'scheduled')),
  next_service_mileage double precision,
  next_service_date text not null default '',
  parts_list jsonb not null default '[]'::jsonb,
  receipt_photo_url text not null default '',
  recorded_by text not null default '',
  recorded_by_id text not null default '',
  notes text not null default '',
  updated_at timestamptz not null default now()
);

create index if not exists idx_vehicle_maintenance_date_desc on public.vehicle_maintenance (service_date desc);
create index if not exists idx_vehicle_maintenance_plate on public.vehicle_maintenance (vehicle_plate, service_date desc);
create index if not exists idx_vehicle_maintenance_status on public.vehicle_maintenance (status);

-- 3. Hired Vehicle Trips (HiredVehicles)
create table if not exists public.hired_vehicle_trips (
  id text primary key check (char_length(trim(id)) between 1 and 120),
  trip_date date not null,
  vehicle_plate text not null default '',
  vehicle_type text not null default '',
  driver_name text not null default '',
  driver_phone text not null default '',
  route_name text not null default '',
  trip_number integer not null default 1,
  order_ids jsonb not null default '[]'::jsonb,
  order_numbers jsonb not null default '[]'::jsonb,
  customer_names jsonb not null default '[]'::jsonb,
  drop_count integer not null default 0,
  total_units_delivered numeric(14, 2) not null default 0,
  base_trip_rate numeric(14, 2) not null default 0,
  drop_rate numeric(14, 2) not null default 0,
  total_drop_fee numeric(14, 2) not null default 0,
  unit_rate numeric(14, 2) not null default 0,
  total_unit_fee numeric(14, 2) not null default 0,
  fuel_allowance numeric(14, 2) not null default 0,
  overtime_or_special_fee numeric(14, 2) not null default 0,
  deductions numeric(14, 2) not null default 0,
  deduction_reason text not null default '',
  gross_amount numeric(14, 2) not null default 0,
  tax_withholding_percent numeric(6, 2) not null default 0,
  tax_withholding_amount numeric(14, 2) not null default 0,
  net_payout numeric(14, 2) not null default 0,
  payout_status text not null default 'pending' check (payout_status in ('pending', 'paid')),
  paid_at text not null default '',
  paid_by text not null default '',
  payment_method text not null default 'transfer' check (payment_method in ('transfer', 'cash')),
  payment_ref text not null default '',
  notes text not null default '',
  is_custom_manual boolean not null default false,
  updated_at timestamptz not null default now()
);

create index if not exists idx_hired_trips_date_desc on public.hired_vehicle_trips (trip_date desc);
create index if not exists idx_hired_trips_plate on public.hired_vehicle_trips (vehicle_plate, trip_date desc);
create index if not exists idx_hired_trips_driver on public.hired_vehicle_trips (driver_name);
create index if not exists idx_hired_trips_status on public.hired_vehicle_trips (payout_status);

-- 4. Hired Rate Config (HiredRateConfig)
create table if not exists public.hired_rate_config (
  config_key text primary key check (char_length(trim(config_key)) between 1 and 80),
  config_payload jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- 5. Hired Transfer Slips (HiredTransferSlips)
create table if not exists public.hired_transfer_slips (
  id text primary key check (char_length(trim(id)) between 1 and 120),
  work_date date not null,
  category text not null default 'cash_online' check (category in ('cash_online', 'cash_sales', 'paper_fee', 'other')),
  driver_name text not null default '',
  note text not null default '',
  file_id text not null default '',
  image_url text not null default '',
  web_view_link text not null default '',
  uploaded_at timestamptz not null default now(),
  uploaded_by text not null default ''
);

create index if not exists idx_hired_slips_work_date_desc on public.hired_transfer_slips (work_date desc, uploaded_at desc);
create index if not exists idx_hired_slips_category on public.hired_transfer_slips (category);
create index if not exists idx_hired_slips_driver on public.hired_transfer_slips (driver_name);

-- 6. Partner Deposit Vehicles (PartnerDepositVehicles)
create table if not exists public.partner_deposit_vehicles (
  vehicle_id text primary key check (char_length(trim(vehicle_id)) between 1 and 120),
  license_plate text not null default '',
  driver_name text not null default '',
  phone text not null default '',
  start_date text not null default '',
  monthly_deduction numeric(14, 2) not null default 2500,
  target_amount numeric(14, 2) not null default 30000,
  status text not null default 'กำลังหักเงิน',
  notes text not null default '',
  fleet_vehicle_id text not null default '',
  updated_at timestamptz not null default now()
);

create index if not exists idx_partner_dep_vehicles_plate on public.partner_deposit_vehicles (license_plate);
create index if not exists idx_partner_dep_vehicles_fleet on public.partner_deposit_vehicles (fleet_vehicle_id);

-- 7. Partner Deposit Deductions (PartnerDepositDeductions)
create table if not exists public.partner_deposit_deductions (
  deduction_id text primary key check (char_length(trim(deduction_id)) between 1 and 120),
  vehicle_id text not null default '',
  month_year text not null default '',
  deduction_date date not null,
  amount numeric(14, 2) not null default 0,
  notes text not null default '',
  updated_at timestamptz not null default now()
);

create index if not exists idx_partner_dep_deductions_vehicle on public.partner_deposit_deductions (vehicle_id, deduction_date desc);
create index if not exists idx_partner_dep_deductions_month on public.partner_deposit_deductions (month_year);

-- 8. Partner Deposit Withdrawals (PartnerDepositWithdrawals)
create table if not exists public.partner_deposit_withdrawals (
  withdrawal_id text primary key check (char_length(trim(withdrawal_id)) between 1 and 120),
  vehicle_id text not null default '',
  withdrawal_date date not null,
  amount numeric(14, 2) not null default 0,
  reason text not null default '',
  notes text not null default '',
  updated_at timestamptz not null default now()
);

create index if not exists idx_partner_dep_withdrawals_vehicle on public.partner_deposit_withdrawals (vehicle_id, withdrawal_date desc);

-- 8b. Partner Company Loans (PartnerCompanyLoans)
create table if not exists public.partner_company_loans (
  loan_id text primary key check (char_length(trim(loan_id)) between 1 and 120),
  vehicle_id text not null default '',
  loan_date date not null,
  principal_amount numeric(14, 2) not null default 0,
  interest_amount numeric(14, 2) not null default 0,
  total_repayable numeric(14, 2) not null default 0,
  monthly_installment numeric(14, 2),
  reason text not null default '',
  status text not null default 'กำลังผ่อนชำระ',
  notes text not null default '',
  created_by text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_partner_company_loans_vehicle on public.partner_company_loans (vehicle_id, loan_date asc);
create index if not exists idx_partner_company_loans_status on public.partner_company_loans (status);

-- 8c. Partner Loan Repayments (PartnerLoanRepayments)
create table if not exists public.partner_loan_repayments (
  repayment_id text primary key check (char_length(trim(repayment_id)) between 1 and 120),
  loan_id text not null default '',
  vehicle_id text not null default '',
  month_year text not null default '',
  repayment_date date not null,
  amount numeric(14, 2) not null default 0,
  linked_deduction_id text not null default '',
  notes text not null default '',
  updated_at timestamptz not null default now()
);

create index if not exists idx_partner_loan_repayments_loan on public.partner_loan_repayments (loan_id, repayment_date desc);
create index if not exists idx_partner_loan_repayments_vehicle on public.partner_loan_repayments (vehicle_id, repayment_date desc);

-- 9. Daily Route Schedules (DailyRouteSchedules)
create table if not exists public.daily_route_schedules (
  schedule_date text primary key check (schedule_date ~ '^\\d{4}-\\d{2}-\\d{2}$'),
  route_ids jsonb not null default '[]'::jsonb,
  notes text not null default '',
  assigned_sales text not null default '',
  additional_customer_ids jsonb not null default '[]'::jsonb,
  self_switched_route_ids jsonb not null default '[]'::jsonb,
  planned_route_ids_before_switch jsonb not null default '[]'::jsonb,
  updated_by text not null default '',
  updated_at timestamptz not null default now()
);

-- 10. Route Schedule History (RouteScheduleHistory)
create table if not exists public.route_schedule_history (
  id text primary key check (char_length(trim(id)) between 1 and 120),
  changed_at timestamptz not null default now(),
  target_date text not null default '',
  action_type text not null default 'update_daily',
  changed_by text not null default '',
  changed_by_role text not null default '',
  previous_route_ids jsonb not null default '[]'::jsonb,
  previous_route_names text not null default '',
  new_route_ids jsonb not null default '[]'::jsonb,
  new_route_names text not null default '',
  notes text not null default ''
);

create index if not exists idx_route_schedule_history_changed_desc on public.route_schedule_history (changed_at desc);
create index if not exists idx_route_schedule_history_target_date on public.route_schedule_history (target_date);

-- Row Level Security & Realtime Replica Identity for all 12 Logistics tables
do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'fleet_vehicles',
    'vehicle_maintenance',
    'hired_vehicle_trips',
    'hired_rate_config',
    'hired_transfer_slips',
    'partner_deposit_vehicles',
    'partner_deposit_deductions',
    'partner_deposit_withdrawals',
    'partner_company_loans',
    'partner_loan_repayments',
    'daily_route_schedules',
    'route_schedule_history'
  ] loop
    execute format('alter table public.%I enable row level security;', tbl);
    execute format('drop policy if exists %I on public.%I;', tbl || '_select_all', tbl);
    execute format('create policy %I on public.%I for select using (true);', tbl || '_select_all', tbl);
    execute format('drop policy if exists %I on public.%I;', tbl || '_insert_all', tbl);
    execute format('create policy %I on public.%I for insert with check (true);', tbl || '_insert_all', tbl);
    execute format('drop policy if exists %I on public.%I;', tbl || '_update_all', tbl);
    execute format('create policy %I on public.%I for update using (true) with check (true);', tbl || '_update_all', tbl);
    execute format('drop policy if exists %I on public.%I;', tbl || '_delete_all', tbl);
    execute format('create policy %I on public.%I for delete using (true);', tbl || '_delete_all', tbl);
    execute format('alter table public.%I replica identity full;', tbl);

    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = tbl
    ) then
      execute format('alter publication supabase_realtime add table public.%I;', tbl);
    end if;
  end loop;
end $$;`;

export const PARTNER_LOANS_SQL_MIGRATION = `-- สร้างตารางเงินกู้ยืมบริษัทสำหรับรถร่วม (ปลอดภัย สามารถรันซ้ำได้)
create table if not exists public.partner_company_loans (
  loan_id text primary key check (char_length(trim(loan_id)) between 1 and 120),
  vehicle_id text not null default '',
  loan_date date not null,
  principal_amount numeric(14, 2) not null default 0,
  interest_amount numeric(14, 2) not null default 0,
  total_repayable numeric(14, 2) not null default 0,
  monthly_installment numeric(14, 2),
  reason text not null default '',
  status text not null default 'กำลังผ่อนชำระ',
  notes text not null default '',
  created_by text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_partner_company_loans_vehicle on public.partner_company_loans (vehicle_id, loan_date asc);
create index if not exists idx_partner_company_loans_status on public.partner_company_loans (status);

create table if not exists public.partner_loan_repayments (
  repayment_id text primary key check (char_length(trim(repayment_id)) between 1 and 120),
  loan_id text not null default '',
  vehicle_id text not null default '',
  month_year text not null default '',
  repayment_date date not null,
  amount numeric(14, 2) not null default 0,
  linked_deduction_id text not null default '',
  notes text not null default '',
  updated_at timestamptz not null default now()
);

create index if not exists idx_partner_loan_repayments_loan on public.partner_loan_repayments (loan_id, repayment_date desc);
create index if not exists idx_partner_loan_repayments_vehicle on public.partner_loan_repayments (vehicle_id, repayment_date desc);

do $$
declare
  tbl text;
begin
  foreach tbl in array array['partner_company_loans', 'partner_loan_repayments'] loop
    execute format('alter table public.%I enable row level security;', tbl);
    execute format('drop policy if exists %I on public.%I;', tbl || '_select_all', tbl);
    execute format('create policy %I on public.%I for select using (true);', tbl || '_select_all', tbl);
    execute format('drop policy if exists %I on public.%I;', tbl || '_insert_all', tbl);
    execute format('create policy %I on public.%I for insert with check (true);', tbl || '_insert_all', tbl);
    execute format('drop policy if exists %I on public.%I;', tbl || '_update_all', tbl);
    execute format('create policy %I on public.%I for update using (true) with check (true);', tbl || '_update_all', tbl);
    execute format('drop policy if exists %I on public.%I;', tbl || '_delete_all', tbl);
    execute format('create policy %I on public.%I for delete using (true);', tbl || '_delete_all', tbl);
    execute format('alter table public.%I replica identity full;', tbl);

    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = tbl
    ) then
      execute format('alter publication supabase_realtime add table public.%I;', tbl);
    end if;
  end loop;
end $$;`;

/**
 * One-time SQL setup script for migrating Total_DB_Online (8 tabs) from Google Sheets to Supabase
 * with Supabase Realtime enabled across all 8 tables.
 * Safe to run multiple times (idempotent).
 */
export const ONLINE_OPS_DB_SCHEMA_SQL = `-- ============================================================================
-- Total_DB_Online -> Supabase PostgreSQL Schema (8 Tables + Indexes + Realtime)
-- Run once in Supabase Dashboard -> SQL Editor
-- Safe to re-run (idempotent)
-- ============================================================================

-- 1. OnlineDeliveryPlan (แผนส่งออนไลน์)
create table if not exists public.online_delivery_plan (
  id bigint generated by default as identity (start with 2) primary key,
  row_key text not null unique,
  plan_date text not null default '',
  order_number text not null default '',
  platform text not null default 'ออนไลน์',
  recipient_name text not null default '',
  phone text not null default '',
  raw_phone text not null default '',
  address text not null default '',
  city text not null default '',
  postal_code text not null default '',
  raw_postal_code text not null default '',
  is_masked boolean not null default false,
  product_name text not null default '',
  sku text not null default '',
  quantity integer not null default 1,
  buyer_note text not null default '',
  seller_note text not null default '',
  order_time text not null default '',
  assigned_route text not null default '',
  assigned_driver text not null default '',
  delivery_status text not null default 'pending',
  bill_number text not null default '',
  updated_at text not null default '',
  synced_at timestamptz not null default now()
);
create index if not exists idx_online_delivery_plan_date on public.online_delivery_plan (plan_date desc);
create index if not exists idx_online_delivery_plan_order on public.online_delivery_plan (order_number);
create index if not exists idx_online_delivery_plan_driver on public.online_delivery_plan (assigned_driver);
create index if not exists idx_online_delivery_plan_status on public.online_delivery_plan (delivery_status);

-- 2. SalesDeliveryPlan (แผนส่งฝ่ายขาย)
create table if not exists public.sales_delivery_plan (
  id bigint generated by default as identity (start with 2) primary key,
  row_key text not null unique,
  plan_date text not null default '',
  order_number text not null default '',
  platform text not null default 'Sales Preorder',
  recipient_name text not null default '',
  phone text not null default '',
  raw_phone text not null default '',
  address text not null default '',
  city text not null default '',
  postal_code text not null default '',
  raw_postal_code text not null default '',
  is_masked boolean not null default false,
  product_name text not null default '',
  sku text not null default '',
  quantity integer not null default 1,
  buyer_note text not null default '',
  seller_note text not null default '',
  order_time text not null default '',
  assigned_route text not null default '',
  assigned_driver text not null default '',
  delivery_status text not null default 'pending',
  bill_number text not null default '',
  updated_at text not null default '',
  synced_at timestamptz not null default now()
);
create index if not exists idx_sales_delivery_plan_date on public.sales_delivery_plan (plan_date desc);
create index if not exists idx_sales_delivery_plan_order on public.sales_delivery_plan (order_number);
create index if not exists idx_sales_delivery_plan_driver on public.sales_delivery_plan (assigned_driver);
create index if not exists idx_sales_delivery_plan_status on public.sales_delivery_plan (delivery_status);

-- 3. OnlinePostalRoutes (สายไปรษณีย์)
create table if not exists public.online_postal_routes (
  postal_code text primary key,
  route_name text not null default '',
  driver_name text not null default '',
  notes text not null default '',
  updated_at text not null default '',
  synced_at timestamptz not null default now()
);

-- 4. OnlineDeliveryPOD (หลักฐานจัดส่ง POD)
create table if not exists public.online_delivery_pods (
  id text primary key,
  plan_date text not null default '',
  order_number text not null default '',
  order_group_key text not null default '',
  platform text not null default 'ออนไลน์',
  recipient_name text not null default '',
  phone text not null default '',
  address text not null default '',
  district text not null default '',
  postal_code text not null default '',
  sku_summary text not null default '',
  qty_350ml integer not null default 0,
  qty_600ml integer not null default 0,
  qty_1500ml integer not null default 0,
  total_packs integer not null default 0,
  items_summary text not null default '',
  customer_note text not null default '',
  needs_tax_invoice boolean not null default false,
  driver_id text not null default '',
  driver_username text not null default '',
  driver_name text not null default '',
  driver_phone text not null default '',
  vehicle_plate text not null default '',
  assigned_route text not null default '',
  status text not null default 'completed',
  status_label text not null default 'จัดส่งสำเร็จ',
  driver_note text not null default '',
  photo_product_url text not null default '',
  photo_receipt_url text not null default '',
  photo_location_url text not null default '',
  latitude double precision,
  longitude double precision,
  location_text text not null default '',
  delivered_at text not null default '',
  delivered_date_display text not null default '',
  delivered_time_display text not null default '',
  synced_completed_jobs boolean not null default false,
  updated_at text not null default '',
  synced_at timestamptz not null default now()
);
create index if not exists idx_online_delivery_pods_date on public.online_delivery_pods (plan_date desc);
create index if not exists idx_online_delivery_pods_order on public.online_delivery_pods (order_number);
create index if not exists idx_online_delivery_pods_driver on public.online_delivery_pods (driver_username);

-- 5. OnlineAddressPins (หมุดพิกัดที่อยู่)
create table if not exists public.online_address_pins (
  address_key text primary key,
  lat double precision not null,
  lng double precision not null,
  formatted_address text not null default '',
  approximate boolean not null default false,
  manual_pin boolean not null default false,
  updated_at text not null default '',
  synced_at timestamptz not null default now()
);

-- 6. OnlineTaxInvoices (ใบกำกับภาษีออนไลน์)
create table if not exists public.online_tax_invoices (
  order_number text primary key,
  tax_type text not null default 'Personal',
  invoice_name text not null default '',
  tax_id text not null default '',
  branch_type text not null default '',
  branch_name text not null default '',
  branch_code text not null default '',
  full_tax_address text not null default '',
  address_detail text not null default '',
  sub_district text not null default '',
  district text not null default '',
  province text not null default '',
  postal_code text not null default '',
  tax_phone text not null default '',
  recipient_phone text not null default '',
  recipient_name text not null default '',
  email text not null default '',
  seller_note text not null default '',
  buyer_note text not null default '',
  order_status text not null default '',
  buyer_username text not null default '',
  order_date text not null default '',
  paid_time text not null default '',
  payment_method text not null default '',
  buyer_paid_product_amount numeric(14,2) not null default 0,
  buyer_paid_shipping numeric(14,2) not null default 0,
  grand_total_amount numeric(14,2) not null default 0,
  shopee_discount numeric(14,2) not null default 0,
  seller_voucher numeric(14,2) not null default 0,
  shopee_voucher numeric(14,2) not null default 0,
  coins_discount numeric(14,2) not null default 0,
  items jsonb not null default '[]'::jsonb,
  source_file_name text not null default '',
  uploaded_at text not null default '',
  updated_at timestamptz not null default now()
);
create index if not exists idx_online_tax_invoices_date on public.online_tax_invoices (order_date desc);

-- 7. OnlineCustomerCases (เคสลูกค้าออนไลน์)
create table if not exists public.online_customer_cases (
  id text primary key,
  case_number text not null default '',
  tab_type text not null default 'daily',
  case_date text not null default '',
  platform text not null default 'Shopee',
  order_number text not null default '',
  note text not null default '',
  status text not null default '',
  image_urls jsonb not null default '[]'::jsonb,
  created_at text not null default '',
  created_by text not null default '',
  updated_at text not null default '',
  updated_by text not null default '',
  synced_at timestamptz not null default now()
);
alter table public.online_customer_cases add column if not exists image_urls jsonb not null default '[]'::jsonb;
create index if not exists idx_online_customer_cases_tab_date on public.online_customer_cases (tab_type, case_date desc);
create index if not exists idx_online_customer_cases_order on public.online_customer_cases (order_number);

-- 8. DriverDailyExpenseLog (ค่าใช้จ่ายรายวันคนขับ)
create table if not exists public.driver_daily_expense_logs (
  log_id text primary key,
  log_date text not null default '',
  vehicle_plate text not null default '',
  driver_name text not null default '',
  driver_username text not null default '',
  helper_name text not null default '',
  assigned_routes_summary text not null default '',
  start_mileage text not null default '',
  end_mileage text not null default '',
  total_distance_km numeric(12,2) not null default 0,
  total_350ml integer not null default 0,
  total_600ml integer not null default 0,
  total_1500ml integer not null default 0,
  cash_advance numeric(14,2) not null default 0,
  fuel_cost numeric(14,2) not null default 0,
  fuel_mileage text not null default '',
  toll_fee numeric(14,2) not null default 0,
  parking_fee numeric(14,2) not null default 0,
  allowance_fee numeric(14,2) not null default 0,
  extra_advance numeric(14,2) not null default 0,
  other_expense numeric(14,2) not null default 0,
  total_expense_amount numeric(14,2) not null default 0,
  delivery_rows jsonb not null default '[]'::jsonb,
  updated_at text not null default '',
  updated_by text not null default '',
  synced_at timestamptz not null default now()
);
create index if not exists idx_driver_daily_expense_logs_date on public.driver_daily_expense_logs (log_date desc);
create index if not exists idx_driver_daily_expense_logs_driver on public.driver_daily_expense_logs (driver_username);

-- Enable Row Level Security & Access Policies (aligned with Core/Sales/Logistics tables)
do $$
declare
  tbl text;
  pol text;
begin
  foreach tbl in array array[
    'online_delivery_plan',
    'sales_delivery_plan',
    'online_postal_routes',
    'online_delivery_pods',
    'online_address_pins',
    'online_tax_invoices',
    'online_customer_cases',
    'driver_daily_expense_logs'
  ] loop
    execute format('alter table public.%I enable row level security;', tbl);
    pol := 'Allow app access on ' || tbl;
    if not exists (
      select 1 from pg_policies
      where schemaname = 'public' and tablename = tbl and policyname = pol
    ) then
      execute format(
        'create policy %I on public.%I for all to anon, authenticated using (true) with check (true);',
        pol, tbl
      );
    end if;
    execute format('alter table public.%I replica identity full;', tbl);
  end loop;
end $$;

-- Enable Supabase Realtime across all 8 Total_DB_Online tables (idempotent)
do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'online_delivery_plan',
    'sales_delivery_plan',
    'online_postal_routes',
    'online_delivery_pods',
    'online_address_pins',
    'online_tax_invoices',
    'online_customer_cases',
    'driver_daily_expense_logs'
  ] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = tbl
    ) then
      execute format('alter publication supabase_realtime add table public.%I;', tbl);
    end if;
  end loop;
end $$;`;






