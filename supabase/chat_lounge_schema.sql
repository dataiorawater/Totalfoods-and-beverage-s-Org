-- ============================================================================
-- TOTAL Solution — Team Chat Lounge & Synced YouTube Music (Supabase Schema)
-- ============================================================================
-- วิธีใช้งาน:
-- 1. เปิด Supabase Dashboard > SQL Editor > New query
-- 2. คัดลอกสคริปต์นี้ทั้งหมดไปวางแล้วกด Run
-- 3. ตั้งค่า VITE_SUPABASE_URL และ VITE_SUPABASE_ANON_KEY ใน Environment Variables
-- (สามารถกด Run ซ้ำได้อย่างปลอดภัย — สคริปต์รองรับการรันซ้ำแบบ Idempotent)
-- ============================================================================

create extension if not exists pgcrypto;

-- 1. ตารางข้อความแชทในห้องกลาง
create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  room_id text not null default 'main' check (room_id = 'main'),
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

create index if not exists idx_chat_messages_room_created
  on public.chat_messages (room_id, created_at desc);

create index if not exists idx_chat_messages_room_pinned
  on public.chat_messages (room_id, is_pinned)
  where is_pinned = true and is_deleted = false;

-- 2. ตารางคิวเพลง YouTube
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

-- 3. ตารางสถานะตัวเล่นเพลงกลางของห้อง (1 แถวต่อห้อง)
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

-- สร้างแถวเริ่มต้นของห้องหลัก
insert into public.chat_room_state (room_id, is_playing, paused_at_seconds)
values ('main', false, 0)
on conflict (room_id) do nothing;

-- ============================================================================
-- Row Level Security (RLS) — เปิดใช้งานและจำกัดขอบเขตให้อยู่ในห้อง 'main'
-- ============================================================================
alter table public.chat_messages enable row level security;
alter table public.chat_music_queue enable row level security;
alter table public.chat_room_state enable row level security;

-- chat_messages policies
drop policy if exists "chat_messages_select_main" on public.chat_messages;
create policy "chat_messages_select_main"
  on public.chat_messages for select
  using (room_id = 'main');

drop policy if exists "chat_messages_insert_main" on public.chat_messages;
create policy "chat_messages_insert_main"
  on public.chat_messages for insert
  with check (room_id = 'main' and char_length(trim(sender_id)) > 0 and char_length(trim(sender_name)) > 0);

drop policy if exists "chat_messages_update_main" on public.chat_messages;
create policy "chat_messages_update_main"
  on public.chat_messages for update
  using (room_id = 'main')
  with check (room_id = 'main');

-- chat_music_queue policies
drop policy if exists "chat_music_queue_select_main" on public.chat_music_queue;
create policy "chat_music_queue_select_main"
  on public.chat_music_queue for select
  using (room_id = 'main');

drop policy if exists "chat_music_queue_insert_main" on public.chat_music_queue;
create policy "chat_music_queue_insert_main"
  on public.chat_music_queue for insert
  with check (room_id = 'main' and video_id ~ '^[A-Za-z0-9_-]{11}$');

drop policy if exists "chat_music_queue_update_main" on public.chat_music_queue;
create policy "chat_music_queue_update_main"
  on public.chat_music_queue for update
  using (room_id = 'main')
  with check (room_id = 'main');

drop policy if exists "chat_music_queue_delete_main" on public.chat_music_queue;
create policy "chat_music_queue_delete_main"
  on public.chat_music_queue for delete
  using (room_id = 'main');

-- chat_room_state policies
drop policy if exists "chat_room_state_select_main" on public.chat_room_state;
create policy "chat_room_state_select_main"
  on public.chat_room_state for select
  using (room_id = 'main');

drop policy if exists "chat_room_state_insert_main" on public.chat_room_state;
create policy "chat_room_state_insert_main"
  on public.chat_room_state for insert
  with check (room_id = 'main');

drop policy if exists "chat_room_state_update_main" on public.chat_room_state;
create policy "chat_room_state_update_main"
  on public.chat_room_state for update
  using (room_id = 'main')
  with check (room_id = 'main');

-- ============================================================================
-- เปิดใช้งาน Supabase Realtime สำหรับทั้ง 3 ตาราง
-- ============================================================================
alter table public.chat_messages replica identity full;
alter table public.chat_music_queue replica identity full;
alter table public.chat_room_state replica identity full;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'chat_messages'
  ) then
    alter publication supabase_realtime add table public.chat_messages;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'chat_music_queue'
  ) then
    alter publication supabase_realtime add table public.chat_music_queue;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'chat_room_state'
  ) then
    alter publication supabase_realtime add table public.chat_room_state;
  end if;
end $$;
