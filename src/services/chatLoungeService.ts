import { RoleColorTone } from '../types';
import { CHAT_LOUNGE_ROOM_ID, getSupabaseClient } from './supabaseClient';

export interface ChatLoungeMessage {
  id: string;
  room_id: string;
  sender_id: string;
  sender_name: string;
  sender_role_id: string;
  sender_role_name: string;
  sender_role_color: RoleColorTone | string;
  sender_avatar?: string | null;
  content: string;
  image_url?: string | null;
  reply_to_id?: string | null;
  reply_preview?: string | null;
  is_pinned: boolean;
  is_deleted: boolean;
  created_at: string;
}

export interface ChatMusicQueueItem {
  id: string;
  room_id: string;
  video_id: string;
  title: string;
  author_name?: string | null;
  thumbnail_url?: string | null;
  requested_by_id: string;
  requested_by_name: string;
  status: 'queued' | 'playing' | 'played' | 'skipped';
  created_at: string;
}

export interface ChatRoomPlayerState {
  room_id: string;
  current_queue_id?: string | null;
  current_video_id?: string | null;
  current_title?: string | null;
  current_author?: string | null;
  current_thumbnail?: string | null;
  requested_by_name?: string | null;
  is_playing: boolean;
  started_at?: string | null;
  paused_at_seconds: number;
  updated_by?: string | null;
  updated_at?: string | null;
}

export interface ChatPresenceMember {
  userId: string;
  name: string;
  roleId: string;
  roleName: string;
  roleColor: RoleColorTone | string;
  position?: string;
  avatar?: string;
  joinedAt: string;
}

export interface YouTubeTrackMeta {
  videoId: string;
  title: string;
  authorName: string;
  thumbnailUrl: string;
}

const YOUTUBE_ID_REGEX = /^[A-Za-z0-9_-]{11}$/;

export function sanitizeSafeHttpsUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function extractYouTubeVideoId(input: string): string | null {
  const raw = String(input || '').trim();
  if (!raw) return null;

  if (YOUTUBE_ID_REGEX.test(raw)) {
    return raw;
  }

  let candidateUrl = raw;
  if (!/^https?:\/\//i.test(candidateUrl) && /(?:youtube\.com|youtu\.be)/i.test(candidateUrl)) {
    candidateUrl = `https://${candidateUrl}`;
  }

  try {
    const parsed = new URL(candidateUrl);
    const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();

    if (host === 'youtu.be') {
      const seg = parsed.pathname.split('/').filter(Boolean)[0] || '';
      return YOUTUBE_ID_REGEX.test(seg) ? seg : null;
    }

    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com') {
      const vParam = parsed.searchParams.get('v') || '';
      if (YOUTUBE_ID_REGEX.test(vParam)) return vParam;

      const segments = parsed.pathname.split('/').filter(Boolean);
      if (
        segments.length >= 2 &&
        (segments[0] === 'shorts' || segments[0] === 'embed' || segments[0] === 'live')
      ) {
        return YOUTUBE_ID_REGEX.test(segments[1]) ? segments[1] : null;
      }
    }
  } catch {
    // Fall through to null
  }

  return null;
}

export async function fetchYouTubeTrackMetadata(videoId: string): Promise<YouTubeTrackMeta> {
  const fallback: YouTubeTrackMeta = {
    videoId,
    title: `YouTube (${videoId})`,
    authorName: '',
    thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
  };

  if (!YOUTUBE_ID_REGEX.test(videoId)) {
    throw new Error('ลิงก์หรือรหัสวิดีโอ YouTube ไม่ถูกต้อง');
  }

  try {
    const res = await fetch(`/api/chat?action=youtube-meta&videoId=${encodeURIComponent(videoId)}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return fallback;
    const json = await res.json();
    if (!json?.success) return fallback;
    return {
      videoId,
      title: String(json.title || fallback.title).trim().slice(0, 220),
      authorName: String(json.authorName || '').trim().slice(0, 120),
      thumbnailUrl: sanitizeSafeHttpsUrl(json.thumbnailUrl) || fallback.thumbnailUrl,
    };
  } catch {
    return fallback;
  }
}

export interface YouTubeSearchResultItem {
  videoId: string;
  title: string;
  channelName: string;
  durationText: string;
  thumbnailUrl: string;
}

export async function searchYouTubeTracks(
  query: string,
  limit = 8
): Promise<YouTubeSearchResultItem[]> {
  const clean = String(query || '').trim();
  if (!clean) return [];

  const res = await fetch(
    `/api/chat?action=youtube-search&q=${encodeURIComponent(clean)}&limit=${encodeURIComponent(String(limit))}`,
    {
      method: 'GET',
      headers: { Accept: 'application/json' },
    }
  );

  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.success) {
    const rawErr = json?.error;
    const errMessage =
      typeof rawErr === 'string' && rawErr.trim()
        ? rawErr.trim()
        : rawErr && typeof rawErr === 'object' && typeof rawErr.message === 'string' && rawErr.message.trim()
          ? rawErr.message.trim()
          : typeof json?.message === 'string' && json.message.trim()
            ? json.message.trim()
            : `ไม่สามารถค้นหาเพลงจาก YouTube ได้ (รหัส ${res.status}) กรุณาลองใหม่อีกครั้ง`;
    throw new Error(errMessage);
  }

  return Array.isArray(json.items) ? (json.items as YouTubeSearchResultItem[]) : [];
}

export type AutoPlayGenreId =
  | 'smart'
  | 'thai_pop'
  | 'thai_chill'
  | 'lukthung'
  | 'inter_chill'
  | 'lofi'
  | 'room_history';

export interface AutoPlayGenrePreset {
  id: AutoPlayGenreId;
  label: string;
  shortLabel: string;
  queries: string[];
}

export const AUTO_PLAY_GENRES: AutoPlayGenrePreset[] = [
  {
    id: 'smart',
    label: 'ผสมอัตโนมัติ (แนะนำ)',
    shortLabel: 'ผสมอัตโนมัติ',
    queries: [
      'เพลงไทยฮิต 2025 official mv',
      'เพลงไทยฟังสบาย คาเฟ่ official mv',
      'เพลงสตริงฮิต ยุค 2000 official mv',
      'เพลงป๊อปไทย ฟังเพลิน official audio',
      'T-Pop hit songs official mv',
      'เพลงอินดี้ไทย ฟังชิลล์ official mv',
    ],
  },
  {
    id: 'thai_pop',
    label: 'เพลงไทยฮิต',
    shortLabel: 'ไทยฮิต',
    queries: [
      'เพลงไทยฮิต 2025 official mv',
      'เพลงไทยมาแรง 2025 official mv',
      'T-Pop hit 2024 2025 official mv',
      'เพลงสตริงใหม่ล่าสุด official mv',
      'เพลงไทยยอดนิยม official mv',
    ],
  },
  {
    id: 'thai_chill',
    label: 'สตริงชิลล์ / ยุค 90-2000',
    shortLabel: 'สตริง 90-2000',
    queries: [
      'เพลงยุค 90 ไทย official mv',
      'เพลงยุค 2000 ไทย ฮิต official mv',
      'เพลงอะคูสติกไทย ฟังสบาย official',
      'เพลงสตริงฟังชิลล์ ทำงาน official mv',
      'เพลงรักยุค 2000 official mv',
    ],
  },
  {
    id: 'lukthung',
    label: 'ลูกทุ่ง / อินดี้',
    shortLabel: 'ลูกทุ่ง/อินดี้',
    queries: [
      'เพลงลูกทุ่งฮิต 2025 official mv',
      'เพลงลูกทุ่งอินดี้ มาแรง official mv',
      'เพลงอีสานอินดี้ ยอดนิยม official mv',
      'เพลงเพื่อชีวิต ฮิต official mv',
    ],
  },
  {
    id: 'inter_chill',
    label: 'สากลฟังสบาย',
    shortLabel: 'สากลชิลล์',
    queries: [
      'chill pop songs official audio',
      'acoustic pop hits official video',
      'feel good english pop songs official mv',
      'easy listening english songs official',
    ],
  },
  {
    id: 'lofi',
    label: 'Lo-Fi / ดนตรีทำงาน',
    shortLabel: 'Lo-Fi ทำงาน',
    queries: [
      'lofi hip hop chill beats study music',
      'chill jazz cafe instrumental work music',
      'bossa nova coffee shop jazz music',
      'relaxing piano cafe instrumental music',
    ],
  },
  {
    id: 'room_history',
    label: 'สุ่มเพลงเก่าในห้อง',
    shortLabel: 'เพลงเก่าในห้อง',
    queries: [],
  },
];

export function getAutoPlayGenrePreset(genreId?: string | null): AutoPlayGenrePreset {
  return AUTO_PLAY_GENRES.find((g) => g.id === genreId) || AUTO_PLAY_GENRES[0];
}

function parseDurationTextToSeconds(durationText?: string | null): number {
  const raw = String(durationText || '').trim();
  if (!raw || !raw.includes(':')) return 0;
  const parts = raw
    .split(':')
    .map((p) => Number(p.trim()))
    .filter((n) => Number.isFinite(n) && n >= 0);
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

export async function fetchRecentPlayedMusicHistory(limit = 40): Promise<ChatMusicQueueItem[]> {
  const supabase = getSupabaseClient();
  if (!supabase) return [];

  const { data, error } = await supabase
    .from('chat_music_queue')
    .select('*')
    .eq('room_id', CHAT_LOUNGE_ROOM_ID)
    .in('status', ['played', 'playing', 'skipped'])
    .order('created_at', { ascending: false })
    .limit(limit);

  if (error) return [];
  return (data || []) as ChatMusicQueueItem[];
}

export async function pickNextAutoPlayTrack(params: {
  genre: AutoPlayGenreId;
  currentVideoId?: string | null;
  currentAuthor?: string | null;
  excludeVideoIds?: string[];
}): Promise<{ meta: YouTubeTrackMeta; sourceLabel: string } | null> {
  const preset = getAutoPlayGenrePreset(params.genre);
  const history = await fetchRecentPlayedMusicHistory(45);

  const recentExclude = new Set<string>();
  if (params.currentVideoId) recentExclude.add(params.currentVideoId);
  (params.excludeVideoIds || []).forEach((id) => {
    if (id) recentExclude.add(id);
  });
  // Avoid repeating the 12 most recent songs in the room
  history.slice(0, 12).forEach((item) => {
    if (item.video_id) recentExclude.add(item.video_id);
  });

  // Deduplicated unique room favorites (played tracks only, not skipped)
  const uniquePlayedMap = new Map<string, ChatMusicQueueItem>();
  history.forEach((item) => {
    if (item.status === 'played' && item.video_id && !uniquePlayedMap.has(item.video_id)) {
      uniquePlayedMap.set(item.video_id, item);
    }
  });
  const uniquePlayed = Array.from(uniquePlayedMap.values());

  const pickFromRoomHistory = (relaxRecent: boolean): { meta: YouTubeTrackMeta; sourceLabel: string } | null => {
    const strictPool = uniquePlayed.filter((item) => !recentExclude.has(item.video_id));
    const relaxedPool = uniquePlayed.filter((item) => item.video_id !== params.currentVideoId);
    const pool = strictPool.length > 0 ? strictPool : relaxRecent ? relaxedPool : [];
    if (pool.length === 0) return null;
    const chosen = pool[Math.floor(Math.random() * pool.length)];
    return {
      meta: {
        videoId: chosen.video_id,
        title: chosen.title,
        authorName: chosen.author_name || '',
        thumbnailUrl:
          sanitizeSafeHttpsUrl(chosen.thumbnail_url) ||
          `https://i.ytimg.com/vi/${chosen.video_id}/hqdefault.jpg`,
      },
      sourceLabel: 'Auto DJ · เพลงเก่าในห้อง',
    };
  };

  // 1. Room-history-only mode
  if (preset.id === 'room_history') {
    const fromHistory = pickFromRoomHistory(true);
    if (fromHistory) return fromHistory;
  }

  // 2. Smart hybrid mode: 30% chance to replay a room favorite if there are enough older played tracks
  if (preset.id === 'smart' && uniquePlayed.length >= 5 && Math.random() < 0.3) {
    const fromHistory = pickFromRoomHistory(false);
    if (fromHistory) return fromHistory;
  }

  // 3. Build search query (optionally inspired by current artist in smart mode)
  const fallbackPreset =
    preset.queries.length > 0 ? preset : getAutoPlayGenrePreset('thai_pop');
  let query =
    fallbackPreset.queries[Math.floor(Math.random() * fallbackPreset.queries.length)] ||
    'เพลงไทยฮิต official mv';

  const cleanAuthor = String(params.currentAuthor || '')
    .replace(/\b(official|topic|vevo|channel|music|records|entertainment)\b/gi, '')
    .replace(/[-|•]/g, ' ')
    .trim();

  if (
    preset.id === 'smart' &&
    cleanAuthor.length >= 2 &&
    cleanAuthor.length <= 36 &&
    Math.random() < 0.35
  ) {
    query = `${cleanAuthor} เพลง official mv`;
  }

  const pickFromSearchResults = (
    items: YouTubeSearchResultItem[]
  ): YouTubeSearchResultItem | null => {
    const fresh = items.filter((item) => item.videoId && !recentExclude.has(item.videoId));
    const pool = fresh.length > 0 ? fresh : items.filter((i) => i.videoId !== params.currentVideoId);
    if (pool.length === 0) return null;

    // Prefer standard song length (1.5 - 11 mins) except in Lo-Fi mode where longer mixes are fine
    const maxSec = preset.id === 'lofi' ? 4200 : 660;
    const minSec = 75;
    const ideal = pool.filter((item) => {
      const sec = parseDurationTextToSeconds(item.durationText);
      return sec === 0 || (sec >= minSec && sec <= maxSec);
    });
    const finalPool = (ideal.length > 0 ? ideal : pool).slice(0, 8);
    return finalPool[Math.floor(Math.random() * finalPool.length)] || null;
  };

  try {
    const results = await searchYouTubeTracks(query, 12);
    const chosen = pickFromSearchResults(results);
    if (chosen) {
      return {
        meta: {
          videoId: chosen.videoId,
          title: chosen.title,
          authorName: chosen.channelName || '',
          thumbnailUrl:
            sanitizeSafeHttpsUrl(chosen.thumbnailUrl) ||
            `https://i.ytimg.com/vi/${chosen.videoId}/hqdefault.jpg`,
        },
        sourceLabel: `Auto DJ · ${preset.shortLabel}`,
      };
    }
  } catch {
    // Fallback below
  }

  // Fallback to room history if YouTube search fails temporarily
  return pickFromRoomHistory(true);
}

export function isSupabaseMissingTableError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = String((err as { code?: unknown }).code || '');
  const message = String((err as { message?: unknown }).message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    message.includes('does not exist') ||
    message.includes('could not find the table')
  );
}

export type ChatRoomType = 'public' | 'dm';
export type ChatRoomCategory = 'general' | 'meeting' | 'urgent' | 'dm';

export interface ChatRoom {
  id: string;
  name: string;
  description: string;
  room_type: ChatRoomType;
  category: ChatRoomCategory;
  dm_participants: string[];
  dm_participant_names?: Record<string, string> | null;
  created_by_id: string;
  created_by_name: string;
  created_by_role_id: string;
  is_archived: boolean;
  last_message_at: string;
  last_message_preview?: string;
  created_at: string;
}

export const DEFAULT_MAIN_CHAT_ROOM: ChatRoom = {
  id: CHAT_LOUNGE_ROOM_ID,
  name: 'ห้องแชทส่วนกลาง',
  description: 'พูดคุยประสานงาน ส่งรูปภาพ ประชุมเสียง และเปิดเพลง YouTube ฟังร่วมกันทั้งองค์กร',
  room_type: 'public',
  category: 'general',
  dm_participants: [],
  dm_participant_names: {},
  created_by_id: 'system',
  created_by_name: 'ระบบ',
  created_by_role_id: 'admin',
  is_archived: false,
  last_message_at: new Date(0).toISOString(),
  last_message_preview: '',
  created_at: new Date(0).toISOString(),
};

const SUPERVISOR_PLUS_ROLE_IDS = new Set([
  'admin',
  'manager',
  'supervisor',
  'supervisor_preorder',
  'supervisor_motorcycle',
]);

export function isSupervisorOrAboveRole(roleId?: string | null): boolean {
  if (!roleId) return false;
  return SUPERVISOR_PLUS_ROLE_IDS.has(String(roleId).trim().toLowerCase());
}

export function sanitizeParticipantToken(raw: string): string {
  const clean = String(raw || '')
    .trim()
    .replace(/[^A-Za-z0-9._:@-]/g, '_');
  return clean || 'user';
}

export function buildDmRoomId(userIdA: string, userIdB: string): string {
  const a = sanitizeParticipantToken(userIdA);
  const b = sanitizeParticipantToken(userIdB);
  const sorted = [a, b].sort((x, y) => x.localeCompare(y));
  return `dm:${sorted[0]}__${sorted[1]}`;
}

export function isDmRoomId(roomId: string): boolean {
  return typeof roomId === 'string' && roomId.startsWith('dm:') && roomId.includes('__');
}

export function getDmPartnerId(room: Pick<ChatRoom, 'id' | 'dm_participants'>, myUserId: string): string | null {
  if (Array.isArray(room.dm_participants) && room.dm_participants.length >= 2) {
    const other = room.dm_participants.find((id) => id !== myUserId);
    if (other) return other;
  }
  if (isDmRoomId(room.id)) {
    const parts = room.id.slice(3).split('__');
    const myToken = sanitizeParticipantToken(myUserId);
    const other = parts.find((p) => p !== myToken);
    if (other) return other;
  }
  return null;
}

export function isUserAllowedInRoom(room: ChatRoom, myUserId: string): boolean {
  if (room.room_type !== 'dm') return !room.is_archived;
  if (Array.isArray(room.dm_participants) && room.dm_participants.includes(myUserId)) {
    return !room.is_archived;
  }
  if (isDmRoomId(room.id)) {
    const parts = room.id.slice(3).split('__');
    return parts.includes(sanitizeParticipantToken(myUserId));
  }
  return false;
}

export function generatePublicRoomId(): string {
  const timePart = Date.now().toString(36);
  const randPart = Math.random().toString(36).slice(2, 6);
  return `room_${timePart}_${randPart}`;
}

export function isMultiRoomSchemaUpgradeNeededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = String((err as { code?: unknown }).code || '');
  const message = String((err as { message?: unknown }).message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    code === '23514' ||
    code === '42501' ||
    message.includes('chat_rooms') ||
    message.includes('room_id_check') ||
    message.includes('row-level security')
  );
}

export async function fetchAccessibleChatRooms(
  myUserId: string
): Promise<{ rooms: ChatRoom[]; multiRoomSupported: boolean }> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    return { rooms: [DEFAULT_MAIN_CHAT_ROOM], multiRoomSupported: false };
  }

  const { data, error } = await supabase
    .from('chat_rooms')
    .select('*')
    .eq('is_archived', false)
    .order('last_message_at', { ascending: false })
    .limit(120);

  if (error) {
    if (isSupabaseMissingTableError(error)) {
      return { rooms: [DEFAULT_MAIN_CHAT_ROOM], multiRoomSupported: false };
    }
    throw error;
  }

  const rawRooms = (data || []) as ChatRoom[];
  const accessible = rawRooms.filter((r) => isUserAllowedInRoom(r, myUserId));
  if (!accessible.some((r) => r.id === CHAT_LOUNGE_ROOM_ID)) {
    accessible.unshift(DEFAULT_MAIN_CHAT_ROOM);
  }
  return { rooms: accessible, multiRoomSupported: true };
}

export async function createPublicChatRoom(params: {
  name: string;
  description?: string;
  category?: Exclude<ChatRoomCategory, 'dm'>;
  createdById: string;
  createdByName: string;
  createdByRoleId: string;
  hasManageRoomPermission?: boolean;
}): Promise<ChatRoom> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('ยังไม่ได้เชื่อมต่อ Supabase');
  if (!params.hasManageRoomPermission && !isSupervisorOrAboveRole(params.createdByRoleId)) {
    throw new Error('คุณไม่มีสิทธิ์สร้างหรือจัดการห้องแชทใหม่ กรุณาติดต่อผู้ดูแลระบบ');
  }

  const cleanName = String(params.name || '').trim().slice(0, 80);
  if (!cleanName) {
    throw new Error('กรุณาระบุชื่อห้องแชท');
  }

  const cleanDesc = String(params.description || '').trim().slice(0, 240);
  const roomId = generatePublicRoomId();
  const nowIso = new Date().toISOString();

  const { data, error } = await supabase
    .from('chat_rooms')
    .insert({
      id: roomId,
      name: cleanName,
      description: cleanDesc,
      room_type: 'public',
      category: params.category || 'general',
      dm_participants: [],
      dm_participant_names: {},
      created_by_id: params.createdById,
      created_by_name: params.createdByName,
      created_by_role_id: params.createdByRoleId,
      is_archived: false,
      last_message_at: nowIso,
      last_message_preview: `สร้างห้องโดย ${params.createdByName}`,
    })
    .select('*')
    .single();

  if (error) throw error;
  return data as ChatRoom;
}

export async function archivePublicChatRoom(roomId: string): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('ยังไม่ได้เชื่อมต่อ Supabase');
  if (roomId === CHAT_LOUNGE_ROOM_ID) {
    throw new Error('ไม่สามารถลบห้องแชทส่วนกลางได้');
  }

  // Delete directly using the chat_rooms_delete_custom policy (id <> 'main').
  // Note: Updating is_archived=true previously failed RLS because chat_rooms_select_valid checked is_archived=false.
  const { error: deleteErr } = await supabase
    .from('chat_rooms')
    .delete()
    .eq('id', roomId)
    .neq('id', CHAT_LOUNGE_ROOM_ID);

  if (!deleteErr) {
    return;
  }

  // Fallback to archiving if a custom deployment only permits update
  const { error: archiveErr } = await supabase
    .from('chat_rooms')
    .update({ is_archived: true })
    .eq('id', roomId)
    .neq('id', CHAT_LOUNGE_ROOM_ID);

  if (archiveErr) {
    throw deleteErr;
  }
}

export async function getOrCreateDmRoom(params: {
  myUserId: string;
  myUserName: string;
  myRoleId: string;
  partnerUserId: string;
  partnerUserName: string;
}): Promise<ChatRoom> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('ยังไม่ได้เชื่อมต่อ Supabase');
  if (!params.partnerUserId || params.partnerUserId === params.myUserId) {
    throw new Error('ไม่สามารถส่งข้อความส่วนตัวถึงตนเองได้');
  }

  const dmRoomId = buildDmRoomId(params.myUserId, params.partnerUserId);

  const { data: existing, error: fetchErr } = await supabase
    .from('chat_rooms')
    .select('*')
    .eq('id', dmRoomId)
    .maybeSingle();

  if (fetchErr && !isSupabaseMissingTableError(fetchErr)) {
    throw fetchErr;
  }
  if (fetchErr && isSupabaseMissingTableError(fetchErr)) {
    throw fetchErr;
  }
  if (existing) {
    return existing as ChatRoom;
  }

  const participants = [params.myUserId, params.partnerUserId].sort((a, b) => a.localeCompare(b));
  const participantNames: Record<string, string> = {
    [params.myUserId]: params.myUserName,
    [params.partnerUserId]: params.partnerUserName,
  };
  const nowIso = new Date().toISOString();

  const { data, error } = await supabase
    .from('chat_rooms')
    .upsert(
      {
        id: dmRoomId,
        name: `${params.myUserName} · ${params.partnerUserName}`.slice(0, 80),
        description: 'ข้อความส่วนตัว 1 ต่อ 1',
        room_type: 'dm',
        category: 'dm',
        dm_participants: participants,
        dm_participant_names: participantNames,
        created_by_id: params.myUserId,
        created_by_name: params.myUserName,
        created_by_role_id: params.myRoleId,
        is_archived: false,
        last_message_at: nowIso,
        last_message_preview: '',
      },
      { onConflict: 'id' }
    )
    .select('*')
    .single();

  if (error) throw error;
  return data as ChatRoom;
}

export async function touchChatRoomLastMessage(
  roomId: string,
  preview: string
): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) return;
  try {
    await supabase
      .from('chat_rooms')
      .update({
        last_message_at: new Date().toISOString(),
        last_message_preview: String(preview || '').trim().slice(0, 150),
      })
      .eq('id', roomId);
  } catch {
    // non-fatal if chat_rooms table not migrated yet
  }
}

export async function fetchInitialChatMessages(
  roomId: string = CHAT_LOUNGE_ROOM_ID,
  limit = 50
): Promise<ChatLoungeMessage[]> {
  const supabase = getSupabaseClient();
  if (!supabase) return [];

  const { data, error } = await supabase
    .from('chat_messages')
    .select('*')
    .eq('room_id', roomId)
    .order('created_at', { ascending: false })
    .limit(limit);

  if (error) throw error;
  return ((data || []) as ChatLoungeMessage[]).reverse();
}

export async function fetchOlderChatMessages(
  beforeCreatedAt: string,
  roomId: string = CHAT_LOUNGE_ROOM_ID,
  limit = 50
): Promise<ChatLoungeMessage[]> {
  const supabase = getSupabaseClient();
  if (!supabase) return [];

  const { data, error } = await supabase
    .from('chat_messages')
    .select('*')
    .eq('room_id', roomId)
    .lt('created_at', beforeCreatedAt)
    .order('created_at', { ascending: false })
    .limit(limit);

  if (error) throw error;
  return ((data || []) as ChatLoungeMessage[]).reverse();
}

export async function fetchPinnedChatMessages(
  roomId: string = CHAT_LOUNGE_ROOM_ID
): Promise<ChatLoungeMessage[]> {
  const supabase = getSupabaseClient();
  if (!supabase) return [];

  const { data, error } = await supabase
    .from('chat_messages')
    .select('*')
    .eq('room_id', roomId)
    .eq('is_pinned', true)
    .eq('is_deleted', false)
    .order('created_at', { ascending: false })
    .limit(5);

  if (error) throw error;
  return (data || []) as ChatLoungeMessage[];
}

export async function insertChatMessage(payload: {
  room_id?: string;
  sender_id: string;
  sender_name: string;
  sender_role_id: string;
  sender_role_name: string;
  sender_role_color: string;
  sender_avatar?: string | null;
  content: string;
  image_url?: string | null;
  reply_to_id?: string | null;
  reply_preview?: string | null;
}): Promise<ChatLoungeMessage> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('ยังไม่ได้เชื่อมต่อ Supabase');

  const targetRoomId = payload.room_id || CHAT_LOUNGE_ROOM_ID;
  const safeImageUrl = sanitizeSafeHttpsUrl(payload.image_url);
  const safeAvatar = sanitizeSafeHttpsUrl(payload.sender_avatar);

  const { data, error } = await supabase
    .from('chat_messages')
    .insert({
      room_id: targetRoomId,
      sender_id: payload.sender_id,
      sender_name: payload.sender_name,
      sender_role_id: payload.sender_role_id,
      sender_role_name: payload.sender_role_name,
      sender_role_color: payload.sender_role_color,
      sender_avatar: safeAvatar,
      content: payload.content.trim().slice(0, 2000),
      image_url: safeImageUrl,
      reply_to_id: payload.reply_to_id || null,
      reply_preview: payload.reply_preview ? payload.reply_preview.slice(0, 140) : null,
    })
    .select('*')
    .single();

  if (error) throw error;
  return data as ChatLoungeMessage;
}

export async function updateMessagePinState(
  messageId: string,
  isPinned: boolean,
  roomId: string = CHAT_LOUNGE_ROOM_ID
): Promise<ChatLoungeMessage> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('ยังไม่ได้เชื่อมต่อ Supabase');

  const { data, error } = await supabase
    .from('chat_messages')
    .update({ is_pinned: isPinned })
    .eq('id', messageId)
    .eq('room_id', roomId)
    .select('*')
    .single();

  if (error) throw error;
  return data as ChatLoungeMessage;
}

export async function softDeleteChatMessage(
  messageId: string,
  roomId: string = CHAT_LOUNGE_ROOM_ID
): Promise<ChatLoungeMessage> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('ยังไม่ได้เชื่อมต่อ Supabase');

  const { data, error } = await supabase
    .from('chat_messages')
    .update({
      is_deleted: true,
      is_pinned: false,
      content: '',
      image_url: null,
    })
    .eq('id', messageId)
    .eq('room_id', roomId)
    .select('*')
    .single();

  if (error) throw error;
  return data as ChatLoungeMessage;
}

export async function fetchRoomPlayerState(): Promise<ChatRoomPlayerState | null> {
  const supabase = getSupabaseClient();
  if (!supabase) return null;

  const { data, error } = await supabase
    .from('chat_room_state')
    .select('*')
    .eq('room_id', CHAT_LOUNGE_ROOM_ID)
    .maybeSingle();

  if (error) throw error;
  return (data as ChatRoomPlayerState | null) || null;
}

export async function fetchActiveMusicQueue(): Promise<ChatMusicQueueItem[]> {
  const supabase = getSupabaseClient();
  if (!supabase) return [];

  const { data, error } = await supabase
    .from('chat_music_queue')
    .select('*')
    .eq('room_id', CHAT_LOUNGE_ROOM_ID)
    .eq('status', 'queued')
    .order('created_at', { ascending: true })
    .limit(200);

  if (error) throw error;
  return (data || []) as ChatMusicQueueItem[];
}

async function cleanupOrphanedPlayingRows(keepQueueId?: string | null): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) return;

  try {
    let query = supabase
      .from('chat_music_queue')
      .update({ status: 'played' })
      .eq('room_id', CHAT_LOUNGE_ROOM_ID)
      .eq('status', 'playing');

    if (keepQueueId) {
      query = query.neq('id', keepQueueId);
    }

    await query;
  } catch {
    // non-fatal background hygiene
  }
}

export async function upsertRoomPlayerState(
  patch: Partial<ChatRoomPlayerState>
): Promise<ChatRoomPlayerState> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('ยังไม่ได้เชื่อมต่อ Supabase');

  const { data, error } = await supabase
    .from('chat_room_state')
    .upsert(
      {
        room_id: CHAT_LOUNGE_ROOM_ID,
        ...patch,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'room_id' }
    )
    .select('*')
    .single();

  if (error) throw error;
  return data as ChatRoomPlayerState;
}

export async function enqueueYouTubeTrack(params: {
  meta: YouTubeTrackMeta;
  requestedById: string;
  requestedByName: string;
  startImmediately: boolean;
  serverNowIso: string;
}): Promise<{ item: ChatMusicQueueItem; nextRoomState?: ChatRoomPlayerState }> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('ยังไม่ได้เชื่อมต่อ Supabase');

  const status: ChatMusicQueueItem['status'] = params.startImmediately ? 'playing' : 'queued';

  const { data, error } = await supabase
    .from('chat_music_queue')
    .insert({
      room_id: CHAT_LOUNGE_ROOM_ID,
      video_id: params.meta.videoId,
      title: params.meta.title.slice(0, 250),
      author_name: params.meta.authorName || null,
      thumbnail_url: sanitizeSafeHttpsUrl(params.meta.thumbnailUrl),
      requested_by_id: params.requestedById,
      requested_by_name: params.requestedByName,
      status,
    })
    .select('*')
    .single();

  if (error) throw error;
  const item = data as ChatMusicQueueItem;

  if (params.startImmediately) {
    void cleanupOrphanedPlayingRows(item.id);
    const nextRoomState = await upsertRoomPlayerState({
      current_queue_id: item.id,
      current_video_id: item.video_id,
      current_title: item.title,
      current_author: item.author_name || null,
      current_thumbnail: item.thumbnail_url || null,
      requested_by_name: item.requested_by_name,
      is_playing: true,
      started_at: params.serverNowIso,
      paused_at_seconds: 0,
      updated_by: params.requestedByName,
    });
    return { item, nextRoomState };
  }

  return { item };
}

export async function removeQueueTrack(queueId: string): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('ยังไม่ได้เชื่อมต่อ Supabase');

  const { error } = await supabase
    .from('chat_music_queue')
    .delete()
    .eq('id', queueId)
    .eq('room_id', CHAT_LOUNGE_ROOM_ID);

  if (error) throw error;
}

export async function clearWaitingMusicQueue(): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('ยังไม่ได้เชื่อมต่อ Supabase');

  const { error } = await supabase
    .from('chat_music_queue')
    .delete()
    .eq('room_id', CHAT_LOUNGE_ROOM_ID)
    .eq('status', 'queued');

  if (error) throw error;
}

export async function markQueueTrackStatus(
  queueId: string,
  status: 'played' | 'skipped'
): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase || !queueId) return;

  await supabase
    .from('chat_music_queue')
    .update({ status })
    .eq('id', queueId)
    .eq('room_id', CHAT_LOUNGE_ROOM_ID);
}

export async function claimPlayingQueueTrack(
  queueId: string,
  markAs: 'played' | 'skipped'
): Promise<boolean> {
  const supabase = getSupabaseClient();
  if (!supabase || !queueId) return false;

  const { data, error } = await supabase
    .from('chat_music_queue')
    .update({ status: markAs })
    .eq('id', queueId)
    .eq('room_id', CHAT_LOUNGE_ROOM_ID)
    .eq('status', 'playing')
    .select('id');

  if (error) throw error;
  return Boolean(data && data.length > 0);
}

export async function advanceToNextQueuedTrack(params: {
  previousQueueId?: string | null;
  markPreviousAs: 'played' | 'skipped';
  updatedBy: string;
  serverNowIso: string;
  onlyIfCurrentMatches?: boolean;
  shuffle?: boolean;
}): Promise<ChatRoomPlayerState | null> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('ยังไม่ได้เชื่อมต่อ Supabase');

  if (params.onlyIfCurrentMatches && params.previousQueueId) {
    // Atomic row-level claim in PostgreSQL: only ONE concurrent peer can transition
    // status 'playing' -> 'played'/'skipped'. All other peers immediately return null!
    const claimed = await claimPlayingQueueTrack(params.previousQueueId, params.markPreviousAs);
    if (!claimed) {
      return null;
    }
  } else if (params.previousQueueId) {
    await markQueueTrackStatus(params.previousQueueId, params.markPreviousAs);
  }

  // Try up to 3 times to atomically claim a waiting 'queued' track (in case of simultaneous claims)
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const { data: nextRows, error: nextErr } = await supabase
      .from('chat_music_queue')
      .select('*')
      .eq('room_id', CHAT_LOUNGE_ROOM_ID)
      .eq('status', 'queued')
      .order('created_at', { ascending: true })
      .limit(params.shuffle ? 50 : 5);

    if (nextErr) throw nextErr;
    const candidates = ((nextRows || []) as ChatMusicQueueItem[]).filter(
      (item) => item.id !== params.previousQueueId
    );
    if (candidates.length === 0) {
      break;
    }

    const pickedTrack = params.shuffle
      ? candidates[Math.floor(Math.random() * candidates.length)]
      : candidates[0];

    // Atomically promote 'queued' -> 'playing' so no two peers can claim the same or consecutive tracks
    const { data: promotedRows, error: promoteErr } = await supabase
      .from('chat_music_queue')
      .update({ status: 'playing' })
      .eq('id', pickedTrack.id)
      .eq('room_id', CHAT_LOUNGE_ROOM_ID)
      .eq('status', 'queued')
      .select('*');

    if (promoteErr) throw promoteErr;
    const promoted = (promotedRows && promotedRows[0]) as ChatMusicQueueItem | undefined;
    if (!promoted) {
      // Another peer just claimed this row — check if room already moved on
      if (params.onlyIfCurrentMatches) {
        return null;
      }
      continue;
    }

    void cleanupOrphanedPlayingRows(promoted.id);

    return upsertRoomPlayerState({
      current_queue_id: promoted.id,
      current_video_id: promoted.video_id,
      current_title: promoted.title,
      current_author: promoted.author_name || null,
      current_thumbnail: promoted.thumbnail_url || null,
      requested_by_name: promoted.requested_by_name,
      is_playing: true,
      started_at: params.serverNowIso,
      paused_at_seconds: 0,
      updated_by: params.updatedBy,
    });
  }

  void cleanupOrphanedPlayingRows(null);

  return upsertRoomPlayerState({
    current_queue_id: null,
    current_video_id: null,
    current_title: null,
    current_author: null,
    current_thumbnail: null,
    requested_by_name: null,
    is_playing: false,
    started_at: null,
    paused_at_seconds: 0,
    updated_by: params.updatedBy,
  });
}

export async function jumpToQueuedTrack(params: {
  targetTrack: ChatMusicQueueItem;
  previousQueueId?: string | null;
  updatedBy: string;
  serverNowIso: string;
}): Promise<ChatRoomPlayerState> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('ยังไม่ได้เชื่อมต่อ Supabase');

  if (params.previousQueueId && params.previousQueueId !== params.targetTrack.id) {
    await supabase
      .from('chat_music_queue')
      .update({ status: 'skipped' })
      .eq('id', params.previousQueueId)
      .eq('room_id', CHAT_LOUNGE_ROOM_ID);
  }

  await supabase
    .from('chat_music_queue')
    .update({ status: 'playing' })
    .eq('id', params.targetTrack.id)
    .eq('room_id', CHAT_LOUNGE_ROOM_ID);

  void cleanupOrphanedPlayingRows(params.targetTrack.id);

  return upsertRoomPlayerState({
    current_queue_id: params.targetTrack.id,
    current_video_id: params.targetTrack.video_id,
    current_title: params.targetTrack.title,
    current_author: params.targetTrack.author_name || null,
    current_thumbnail: params.targetTrack.thumbnail_url || null,
    requested_by_name: params.targetTrack.requested_by_name,
    is_playing: true,
    started_at: params.serverNowIso,
    paused_at_seconds: 0,
    updated_by: params.updatedBy,
  });
}
