import { CHAT_LOUNGE_ROOM_ID, getSupabaseClient } from './supabaseClient';
import { isSupabaseMissingTableError } from './chatLoungeService';

export const CHAT_AD_SPOTS_BUCKET = 'chat-ad-spots';
export const MAX_AD_SPOT_FILE_BYTES = 15 * 1024 * 1024; // 15 MB

export type AdSpotRotationMode = 'sequential' | 'random';
export type ActiveAdSpotMode = 'between' | 'interrupt';

export interface ChatAdSpot {
  id: string;
  room_id: string;
  title: string;
  file_name: string;
  audio_url: string;
  storage_path: string;
  duration_seconds: number;
  file_size_bytes: number;
  is_enabled: boolean;
  sort_order: number;
  uploaded_by_id: string;
  uploaded_by_name: string;
  created_at: string;
}

export interface ChatAdSpotSettings {
  room_id: string;
  is_enabled: boolean;
  every_n_songs: number;
  rotation_mode: AdSpotRotationMode;
  songs_since_last_spot: number;
  last_spot_index: number;
  active_spot_id: string | null;
  active_spot_title: string | null;
  active_spot_audio_url: string | null;
  active_spot_duration: number;
  active_spot_mode: ActiveAdSpotMode | null;
  active_spot_started_at: string | null;
  resume_was_playing: boolean;
  updated_by: string | null;
  updated_at: string | null;
}

export const DEFAULT_AD_SPOT_SETTINGS: ChatAdSpotSettings = {
  room_id: CHAT_LOUNGE_ROOM_ID,
  is_enabled: false,
  every_n_songs: 3,
  rotation_mode: 'sequential',
  songs_since_last_spot: 0,
  last_spot_index: -1,
  active_spot_id: null,
  active_spot_title: null,
  active_spot_audio_url: null,
  active_spot_duration: 0,
  active_spot_mode: null,
  active_spot_started_at: null,
  resume_was_playing: false,
  updated_by: null,
  updated_at: null,
};

export function isAdSpotSchemaMissingError(err: unknown): boolean {
  if (isSupabaseMissingTableError(err)) return true;
  if (!err || typeof err !== 'object') return false;
  const msg = String((err as { message?: unknown }).message || '').toLowerCase();
  return (
    msg.includes('chat_ad_spots') ||
    msg.includes('chat_ad_spot_settings') ||
    msg.includes('bucket not found') ||
    msg.includes('bucket') && msg.includes('not found')
  );
}

const ALLOWED_AUDIO_EXTENSIONS = ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'webm'];

export function validateAudioSpotFile(file: File): string | null {
  if (!file) return 'ไม่พบไฟล์เสียงที่เลือก';
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  const isAudioMime = file.type.startsWith('audio/');
  const isAllowedExt = ALLOWED_AUDIO_EXTENSIONS.includes(ext);
  if (!isAudioMime && !isAllowedExt) {
    return 'รองรับเฉพาะไฟล์เสียง MP3, WAV, M4A, AAC, OGG หรือ WebM เท่านั้น';
  }
  if (file.size <= 0) {
    return 'ไฟล์เสียงนี้มีขนาด 0 ไบต์ ไม่สามารถนำเข้าได้';
  }
  if (file.size > MAX_AD_SPOT_FILE_BYTES) {
    return 'ไฟล์เสียงมีขนาดใหญ่เกิน 15 MB กรุณาบีบอัดหรือเลือกไฟล์ที่เล็กลง';
  }
  return null;
}

export function readAudioFileDuration(file: File): Promise<number> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || typeof Audio === 'undefined') {
      resolve(0);
      return;
    }
    const objectUrl = URL.createObjectURL(file);
    const audio = new Audio();
    audio.preload = 'metadata';

    let settled = false;
    const finish = (seconds: number) => {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(objectUrl);
      resolve(Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 10) / 10 : 0);
    };

    const timer = window.setTimeout(() => finish(0), 6000);

    audio.onloadedmetadata = () => {
      window.clearTimeout(timer);
      finish(audio.duration);
    };
    audio.onerror = () => {
      window.clearTimeout(timer);
      finish(0);
    };
    audio.src = objectUrl;
  });
}

function resolveAudioContentType(file: File): string {
  if (file.type && file.type.startsWith('audio/')) return file.type;
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  switch (ext) {
    case 'mp3':
      return 'audio/mpeg';
    case 'wav':
      return 'audio/wav';
    case 'm4a':
      return 'audio/mp4';
    case 'aac':
      return 'audio/aac';
    case 'ogg':
      return 'audio/ogg';
    case 'webm':
      return 'audio/webm';
    default:
      return 'audio/mpeg';
  }
}

export async function fetchChatAdSpots(): Promise<ChatAdSpot[]> {
  const supabase = getSupabaseClient();
  if (!supabase) return [];

  const { data, error } = await supabase
    .from('chat_ad_spots')
    .select('*')
    .eq('room_id', CHAT_LOUNGE_ROOM_ID)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true })
    .limit(100);

  if (error) throw error;
  return (data || []) as ChatAdSpot[];
}

export async function fetchChatAdSpotSettings(): Promise<ChatAdSpotSettings> {
  const supabase = getSupabaseClient();
  if (!supabase) return { ...DEFAULT_AD_SPOT_SETTINGS };

  const { data, error } = await supabase
    .from('chat_ad_spot_settings')
    .select('*')
    .eq('room_id', CHAT_LOUNGE_ROOM_ID)
    .maybeSingle();

  if (error) throw error;
  if (!data) return { ...DEFAULT_AD_SPOT_SETTINGS };
  return {
    ...DEFAULT_AD_SPOT_SETTINGS,
    ...(data as Partial<ChatAdSpotSettings>),
  };
}

export async function upsertChatAdSpotSettings(
  patch: Partial<ChatAdSpotSettings>
): Promise<ChatAdSpotSettings> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('ยังไม่ได้เชื่อมต่อ Supabase');

  const { data, error } = await supabase
    .from('chat_ad_spot_settings')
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
  return {
    ...DEFAULT_AD_SPOT_SETTINGS,
    ...(data as Partial<ChatAdSpotSettings>),
  };
}

export async function claimAndClearActiveAdSpot(params: {
  expectedActiveSpotId: string;
  updatedBy: string;
}): Promise<ChatAdSpotSettings | null> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('ยังไม่ได้เชื่อมต่อ Supabase');

  const { data, error } = await supabase
    .from('chat_ad_spot_settings')
    .update({
      active_spot_id: null,
      active_spot_title: null,
      active_spot_audio_url: null,
      active_spot_duration: 0,
      active_spot_mode: null,
      active_spot_started_at: null,
      resume_was_playing: false,
      updated_by: params.updatedBy,
      updated_at: new Date().toISOString(),
    })
    .eq('room_id', CHAT_LOUNGE_ROOM_ID)
    .eq('active_spot_id', params.expectedActiveSpotId)
    .select('*');

  if (error) throw error;
  if (!data || data.length === 0) return null;
  return {
    ...DEFAULT_AD_SPOT_SETTINGS,
    ...(data[0] as Partial<ChatAdSpotSettings>),
  };
}

export async function uploadAndCreateAdSpot(params: {
  file: File;
  title?: string;
  uploadedById: string;
  uploadedByName: string;
  sortOrder: number;
}): Promise<ChatAdSpot> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('ยังไม่ได้เชื่อมต่อ Supabase');

  const validationError = validateAudioSpotFile(params.file);
  if (validationError) throw new Error(validationError);

  const safeFileName = String(params.file.name || 'spot.mp3');
  const cleanTitle =
    String(params.title || '').trim() ||
    safeFileName.replace(/\.[^/.]+$/, '').trim() ||
    'สปอตโฆษณา';

  const durationSeconds = await readAudioFileDuration(params.file);
  const ext = (safeFileName.split('.').pop() || 'mp3')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '') || 'mp3';
  const rand = Math.random().toString(36).slice(2, 8);
  const storagePath = `main/${Date.now()}_${rand}.${ext}`;
  const contentType = resolveAudioContentType(params.file);

  const { error: uploadErr } = await supabase.storage
    .from(CHAT_AD_SPOTS_BUCKET)
    .upload(storagePath, params.file, {
      contentType,
      cacheControl: '3600',
      upsert: false,
    });

  if (uploadErr) throw uploadErr;

  const { data: pubData } = supabase.storage
    .from(CHAT_AD_SPOTS_BUCKET)
    .getPublicUrl(storagePath);

  const audioUrl = String(pubData?.publicUrl || '').trim();
  if (!audioUrl.startsWith('https://')) {
    await supabase.storage.from(CHAT_AD_SPOTS_BUCKET).remove([storagePath]).catch(() => {});
    throw new Error('ไม่สามารถสร้างลิงก์เสียงสาธารณะจาก Supabase Storage ได้');
  }

  const { data, error: insertErr } = await supabase
    .from('chat_ad_spots')
    .insert({
      room_id: CHAT_LOUNGE_ROOM_ID,
      title: cleanTitle.slice(0, 180),
      file_name: safeFileName.slice(0, 200),
      audio_url: audioUrl,
      storage_path: storagePath,
      duration_seconds: durationSeconds,
      file_size_bytes: params.file.size,
      is_enabled: true,
      sort_order: params.sortOrder,
      uploaded_by_id: params.uploadedById,
      uploaded_by_name: params.uploadedByName,
    })
    .select('*')
    .single();

  if (insertErr) {
    await supabase.storage.from(CHAT_AD_SPOTS_BUCKET).remove([storagePath]).catch(() => {});
    throw insertErr;
  }

  return data as ChatAdSpot;
}

export async function updateChatAdSpot(
  spotId: string,
  patch: Partial<Pick<ChatAdSpot, 'title' | 'is_enabled' | 'sort_order'>>
): Promise<ChatAdSpot> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('ยังไม่ได้เชื่อมต่อ Supabase');

  const { data, error } = await supabase
    .from('chat_ad_spots')
    .update(patch)
    .eq('id', spotId)
    .eq('room_id', CHAT_LOUNGE_ROOM_ID)
    .select('*')
    .single();

  if (error) throw error;
  return data as ChatAdSpot;
}

export async function deleteChatAdSpot(spot: ChatAdSpot): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('ยังไม่ได้เชื่อมต่อ Supabase');

  const { error } = await supabase
    .from('chat_ad_spots')
    .delete()
    .eq('id', spot.id)
    .eq('room_id', CHAT_LOUNGE_ROOM_ID);

  if (error) throw error;

  if (spot.storage_path) {
    await supabase.storage
      .from(CHAT_AD_SPOTS_BUCKET)
      .remove([spot.storage_path])
      .catch(() => {});
  }
}

export function pickNextEnabledAdSpot(
  spots: ChatAdSpot[],
  settings: ChatAdSpotSettings
): { spot: ChatAdSpot; nextIndex: number } | null {
  const enabled = spots
    .filter((s) => s.is_enabled && s.audio_url)
    .sort((a, b) => a.sort_order - b.sort_order || a.created_at.localeCompare(b.created_at));

  if (enabled.length === 0) return null;

  if (settings.rotation_mode === 'random') {
    if (enabled.length === 1) return { spot: enabled[0], nextIndex: 0 };
    const candidates = enabled.filter((_, idx) => idx !== settings.last_spot_index);
    const pool = candidates.length > 0 ? candidates : enabled;
    const picked = pool[Math.floor(Math.random() * pool.length)];
    const pickedIdx = enabled.findIndex((s) => s.id === picked.id);
    return { spot: picked, nextIndex: pickedIdx >= 0 ? pickedIdx : 0 };
  }

  const nextIndex =
    settings.last_spot_index >= 0 && settings.last_spot_index + 1 < enabled.length
      ? settings.last_spot_index + 1
      : 0;
  return { spot: enabled[nextIndex], nextIndex };
}

export function formatAudioFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
