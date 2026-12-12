import { getSupabaseClient, isSupabaseConfigured } from './supabaseClient';
import { isSupabaseMissingTableError } from './chatLoungeService';
import { triggerWebPushDelivery } from './webPushService';
import {
  RealtimeNotificationEventType,
  RealtimeNotificationTargetTab,
} from '../utils/realtimeNotifications';

export interface SupabaseNotificationRow {
  id: string;
  event_key: string;
  event_type: RealtimeNotificationEventType;
  severity: 'success' | 'warning' | 'info';
  category_label: string;
  title: string;
  subtitle: string;
  actor_id?: string | null;
  actor_name: string;
  target_tab: RealtimeNotificationTargetTab;
  reference_id?: string | null;
  scope_owner_id?: string | null;
  scope_owner_name?: string | null;
  target_user_ids?: string[] | null;
  metadata?: Record<string, unknown> | null;
  created_at: string;
}

export interface SupabaseNotificationUserState {
  user_id: string;
  read_ids: string[];
  read_all_before?: string | null;
  cleared_before?: string | null;
  updated_at?: string | null;
}

export interface PublishNotificationInput {
  eventKey: string;
  type: RealtimeNotificationEventType;
  severity: 'success' | 'warning' | 'info';
  categoryLabel: string;
  title: string;
  subtitle: string;
  actorId?: string | null;
  actorName: string;
  targetTab: RealtimeNotificationTargetTab;
  referenceId?: string | null;
  scopeOwnerId?: string | null;
  scopeOwnerName?: string | null;
  targetUserIds?: string[] | null;
  metadata?: Record<string, unknown>;
}

const MAX_STORED_READ_IDS = 120;

export { isSupabaseMissingTableError };

/**
 * Publish a single notification event into Supabase `app_notifications`.
 * Idempotent on `event_key` (duplicate publishes are silently ignored).
 * Also fires background Web Push for qualifying events (non-blocking).
 * Never throws so callers' main business flow (order/POD/check-in/chat) is never disrupted.
 */
export async function publishNotificationToSupabase(
  input: PublishNotificationInput
): Promise<boolean> {
  if (!isSupabaseConfigured) return false;
  const supabase = getSupabaseClient();
  if (!supabase) return false;

  const cleanEventKey = String(input.eventKey || '').trim().slice(0, 180);
  const cleanTitle = String(input.title || '').trim().slice(0, 220);
  if (!cleanEventKey || !cleanTitle) return false;

  const cleanTargetIds =
    Array.isArray(input.targetUserIds) && input.targetUserIds.length > 0
      ? Array.from(new Set(input.targetUserIds.map((id) => String(id).trim()).filter(Boolean)))
      : null;

  try {
    const { error } = await supabase.from('app_notifications').upsert(
      {
        event_key: cleanEventKey,
        event_type: input.type,
        severity: input.severity,
        category_label: String(input.categoryLabel || 'แจ้งเตือน').trim().slice(0, 80),
        title: cleanTitle,
        subtitle: String(input.subtitle || '').trim().slice(0, 400),
        actor_id: input.actorId ? String(input.actorId).trim() : null,
        actor_name: String(input.actorName || 'ระบบ').trim().slice(0, 120),
        target_tab: input.targetTab,
        reference_id: input.referenceId ? String(input.referenceId).trim().slice(0, 140) : null,
        scope_owner_id: input.scopeOwnerId ? String(input.scopeOwnerId).trim() : null,
        scope_owner_name: input.scopeOwnerName ? String(input.scopeOwnerName).trim() : null,
        target_user_ids: cleanTargetIds,
        metadata: input.metadata || {},
      },
      { onConflict: 'event_key', ignoreDuplicates: true }
    );

    if (error) {
      if (!isSupabaseMissingTableError(error)) {
        console.warn('[Notifications] publish failed:', error.message);
      }
      return false;
    }

    // Fire-and-forget background Web Push delivery (skips regular non-mention chat messages)
    void triggerWebPushDelivery(input);
    return true;
  } catch (err) {
    console.warn('[Notifications] unexpected publish error:', err);
    return false;
  }
}

export async function fetchRecentNotifications(limit = 100): Promise<SupabaseNotificationRow[]> {
  const supabase = getSupabaseClient();
  if (!supabase) return [];

  const { data, error } = await supabase
    .from('app_notifications')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit);

  if (error) throw error;
  return (data || []) as SupabaseNotificationRow[];
}

export async function fetchNotificationUserState(
  userId: string
): Promise<SupabaseNotificationUserState | null> {
  const supabase = getSupabaseClient();
  if (!supabase || !userId) return null;

  const { data, error } = await supabase
    .from('app_notification_user_state')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle();

  if (error) throw error;
  if (!data) return null;
  return {
    user_id: String(data.user_id),
    read_ids: Array.isArray(data.read_ids) ? data.read_ids.map(String) : [],
    read_all_before: data.read_all_before || null,
    cleared_before: data.cleared_before || null,
    updated_at: data.updated_at || null,
  };
}

export async function upsertNotificationUserState(
  state: SupabaseNotificationUserState
): Promise<SupabaseNotificationUserState | null> {
  const supabase = getSupabaseClient();
  if (!supabase || !state.user_id) return null;

  const trimmedReadIds = Array.from(new Set((state.read_ids || []).map(String))).slice(
    -MAX_STORED_READ_IDS
  );

  const { data, error } = await supabase
    .from('app_notification_user_state')
    .upsert(
      {
        user_id: state.user_id,
        read_ids: trimmedReadIds,
        read_all_before: state.read_all_before || null,
        cleared_before: state.cleared_before || null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id' }
    )
    .select('*')
    .single();

  if (error) {
    if (!isSupabaseMissingTableError(error)) {
      console.warn('[Notifications] upsert user state failed:', error.message);
    }
    return null;
  }

  return data as SupabaseNotificationUserState;
}
