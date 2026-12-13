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

