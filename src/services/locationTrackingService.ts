import { RealtimeChannel } from '@supabase/supabase-js';
import { getSupabaseClient, isSupabaseConfigured } from './supabaseClient';
import { RoleDefinition, StaffUser } from '../types';
import { getRoleDisplayName } from './permissions';
import { getTodayThailandDateIso } from '../utils/dateUtils';

export type TrackedRoleCategory =
  | 'sales_preorder'
  | 'sales_motorcycle'
  | 'driver_company'
  | 'helper_company'
  | 'driver_partner'
  | 'driver_cash';

export interface TrackedRoleCategoryMeta {
  id: TrackedRoleCategory;
  label: string;
  shortLabel: string;
  color: string;
  bgTintClass: string;
  textClass: string;
  borderClass: string;
}

export const TRACKED_ROLE_CATEGORIES: TrackedRoleCategoryMeta[] = [
  {
    id: 'sales_preorder',
    label: 'พนักงานขาย (Pre-Order)',
    shortLabel: 'ขาย Pre-Order',
    color: '#2563EB',
    bgTintClass: 'bg-blue-50',
    textClass: 'text-blue-700',
    borderClass: 'border-blue-200',
  },
  {
    id: 'sales_motorcycle',
    label: 'พนักงานขาย (Motocycle)',
    shortLabel: 'ขาย Motocycle',
    color: '#0891B2',
    bgTintClass: 'bg-cyan-50',
    textClass: 'text-cyan-700',
    borderClass: 'border-cyan-200',
  },
  {
    id: 'driver_company',
    label: 'พนักงานขับรถ (รถบริษัท)',
    shortLabel: 'ขับรถบริษัท',
    color: '#059669',
    bgTintClass: 'bg-emerald-50',
    textClass: 'text-emerald-700',
    borderClass: 'border-emerald-200',
  },
  {
    id: 'helper_company',
    label: 'เด็กติดรถ (รถบริษัท)',
    shortLabel: 'เด็กติดรถบริษัท',
    color: '#7C3AED',
    bgTintClass: 'bg-violet-50',
    textClass: 'text-violet-700',
    borderClass: 'border-violet-200',
  },
  {
    id: 'driver_partner',
    label: 'พนักงานขับรถ (รถร่วม)',
    shortLabel: 'ขับรถร่วม',
    color: '#EA580C',
    bgTintClass: 'bg-orange-50',
    textClass: 'text-orange-700',
    borderClass: 'border-orange-200',
  },
  {
    id: 'driver_cash',
    label: 'พนักงานขับรถ (รถเงินสด)',
    shortLabel: 'ขับรถเงินสด',
    color: '#CA8A04',
    bgTintClass: 'bg-amber-50',
    textClass: 'text-amber-700',
    borderClass: 'border-amber-200',
  },
];

export const TRACKED_ROLE_META_MAP: Record<TrackedRoleCategory, TrackedRoleCategoryMeta> =
  TRACKED_ROLE_CATEGORIES.reduce(
    (acc, item) => {
      acc[item.id] = item;
      return acc;
    },
    {} as Record<TrackedRoleCategory, TrackedRoleCategoryMeta>
  );

export interface StaffLiveLocation {
  staffId: string;
  staffName: string;
  staffEmail: string;
  roleId: string;
  roleLabel: string;
  roleCategory: TrackedRoleCategory;
  lat: number;
  lng: number;
  accuracy?: number | null;
  speed?: number | null; // meters/sec
  heading?: number | null; // degrees
  batteryLevel?: number | null;
  source: 'gps' | 'checkin' | 'pod' | 'manual';
  isTracking: boolean;
  updatedAt: string; // ISO string
}

export interface StaffLocationHistoryPoint {
  id: string;
  staffId: string;
  staffName: string;
  roleCategory: TrackedRoleCategory;
  trackDate: string; // YYYY-MM-DD
  lat: number;
  lng: number;
  accuracy?: number | null;
  speed?: number | null;
  heading?: number | null;
  source: 'gps' | 'checkin' | 'pod' | 'manual';
  recordedAt: string; // ISO string
}

const LIVE_CHANNEL_TOPIC = 'staff_live_locations_v1';
const ONLINE_FRESHNESS_MS = 2 * 60 * 1000; // 2 minutes

function normalizeText(value?: string): string {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function matchSingleRoleTokenToCategory(
  roleId: string,
  roleDisplayName: string,
  positionText: string
): TrackedRoleCategory | null {
  const id = normalizeText(roleId);
  const name = normalizeText(roleDisplayName);
  const pos = normalizeText(positionText);
  const combined = `${id} ${name} ${pos}`;

  // Exclude supervisors/managers/admins unless explicitly matched by a tracked secondary role
  if (
    id === 'admin' ||
    id === 'manager' ||
    id === 'supervisor' ||
    id === 'supervisor_preorder' ||
    id === 'supervisor_motorcycle' ||
    id === 'accounting' ||
    id === 'store' ||
    id === 'online_admin' ||
    id === 'viewer'
  ) {
    return null;
  }

  // 1. เด็กติดรถ (รถบริษัท)
  if (
    combined.includes('เด็กติดรถ') ||
    combined.includes('helper') ||
    combined.includes('assistant_driver')
  ) {
    return 'helper_company';
  }

  // 2. พนักงานขับรถ (รถเงินสด)
  if (
    combined.includes('รถเงินสด') ||
    id === 'driver_cash' ||
    id === 'cash_driver' ||
    id === 'hired_driver'
  ) {
    return 'driver_cash';
  }

  // 3. พนักงานขับรถ (รถร่วม)
  if (
    combined.includes('รถร่วม') ||
    id === 'driver_partner' ||
    id === 'partner_driver'
  ) {
    return 'driver_partner';
  }

  // 4. พนักงานขับรถ (รถบริษัท)
  if (
    combined.includes('รถบริษัท') ||
    id === 'driver_company' ||
    id === 'company_driver'
  ) {
    return 'driver_company';
  }

  // 5. พนักงานขาย (Motocycle)
  if (
    id === 'sales_motorcycle' ||
    ((combined.includes('พนักงานขาย') || combined.includes('เซลล์') || id.includes('sales')) &&
      (combined.includes('motocycle') ||
        combined.includes('motorcycle') ||
        combined.includes('มอเตอร์ไซค์')))
  ) {
    return 'sales_motorcycle';
  }

  // 6. พนักงานขาย (Pre-Order)
  if (
    id === 'sales_preorder' ||
    id === 'sales' ||
    ((combined.includes('พนักงานขาย') || combined.includes('เซลล์') || id.includes('sales')) &&
      (combined.includes('pre-order') || combined.includes('preorder') || combined.includes('พรีออเดอร์')))
  ) {
    return 'sales_preorder';
  }

  // Fallback for generic built-in driver role
  if (id === 'driver' || combined.includes('พนักงานขับรถ') || combined.includes('คนขับ')) {
    return 'driver_company';
  }

  return null;
}

/**
 * Classifies a staff member into one of the 6 tracked location role categories.
 * Returns null if the user does not hold any of the 6 tracked positions.
 */
export function classifyStaffTrackedRole(
  user: StaffUser | null | undefined,
  roles?: RoleDefinition[]
): TrackedRoleCategory | null {
  if (!user) return null;

  const candidateRoleIds: string[] = [
    String(user.role || '').trim(),
    ...(Array.isArray(user.secondaryRoles) ? user.secondaryRoles : []),
  ].filter(Boolean);

  for (const rId of candidateRoleIds) {
    const displayName = getRoleDisplayName(rId, roles);
    const matched = matchSingleRoleTokenToCategory(rId, displayName, user.position || '');
    if (matched) return matched;
  }

  // Final check on explicit position field if primary role was custom with generic id
  if (user.position) {
    return matchSingleRoleTokenToCategory('', '', user.position);
  }

  return null;
}

export function isLocationFreshOnline(
  updatedAt?: string,
  presenceOnline?: boolean,
  nowMs: number = Date.now()
): boolean {
  if (presenceOnline) return true;
  if (!updatedAt) return false;
  const ts = new Date(updatedAt).getTime();
  if (!Number.isFinite(ts)) return false;
  return nowMs - ts <= ONLINE_FRESHNESS_MS;
}

/**
 * Computes distance in meters between two WGS84 coordinates (Haversine formula).
 */
export function haversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function computeRouteDistanceKm(
  points: Array<{ lat: number; lng: number }>
): number {
  if (!points || points.length < 2) return 0;
  let totalMeters = 0;
  for (let i = 1; i < points.length; i += 1) {
    const dist = haversineDistanceMeters(
      points[i - 1].lat,
      points[i - 1].lng,
      points[i].lat,
      points[i].lng
    );
    // Ignore extreme GPS teleportation glitches > 50 km in one single jump
    if (Number.isFinite(dist) && dist < 50_000) {
      totalMeters += dist;
    }
  }
  return totalMeters / 1000;
}

function isMissingTableError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const code = String(error.code || '');
  const msg = String(error.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('could not find the table') ||
    msg.includes('does not exist')
  );
}

function mapLiveRow(row: Record<string, unknown>): StaffLiveLocation | null {
  const lat = Number(row.lat);
  const lng = Number(row.lng);
  const staffId = String(row.staff_id || '').trim();
  if (!staffId || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  const rawCategory = String(row.role_category || 'driver_company') as TrackedRoleCategory;
  const validCategory: TrackedRoleCategory = TRACKED_ROLE_META_MAP[rawCategory]
    ? rawCategory
    : 'driver_company';

  return {
    staffId,
    staffName: String(row.staff_name || ''),
    staffEmail: String(row.staff_email || ''),
    roleId: String(row.role_id || ''),
    roleLabel: String(row.role_label || TRACKED_ROLE_META_MAP[validCategory].label),
    roleCategory: validCategory,
    lat,
    lng,
    accuracy: row.accuracy != null ? Number(row.accuracy) : null,
    speed: row.speed != null ? Number(row.speed) : null,
    heading: row.heading != null ? Number(row.heading) : null,
    batteryLevel: row.battery_level != null ? Number(row.battery_level) : null,
    source: (String(row.source || 'gps') as StaffLiveLocation['source']),
    isTracking: row.is_tracking !== false,
    updatedAt: String(row.updated_at || new Date().toISOString()),
  };
}

function mapHistoryRow(row: Record<string, unknown>): StaffLocationHistoryPoint | null {
  const lat = Number(row.lat);
  const lng = Number(row.lng);
  const staffId = String(row.staff_id || '').trim();
  if (!staffId || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  const rawCategory = String(row.role_category || 'driver_company') as TrackedRoleCategory;
  const validCategory: TrackedRoleCategory = TRACKED_ROLE_META_MAP[rawCategory]
    ? rawCategory
    : 'driver_company';

  return {
    id: String(row.id || `${staffId}-${row.recorded_at}`),
    staffId,
    staffName: String(row.staff_name || ''),
    roleCategory: validCategory,
    trackDate: String(row.track_date || getTodayThailandDateIso()),
    lat,
    lng,
    accuracy: row.accuracy != null ? Number(row.accuracy) : null,
    speed: row.speed != null ? Number(row.speed) : null,
    heading: row.heading != null ? Number(row.heading) : null,
    source: (String(row.source || 'gps') as StaffLocationHistoryPoint['source']),
    recordedAt: String(row.recorded_at || new Date().toISOString()),
  };
}

// ============================================================================
// Database Read / Write Operations
// ============================================================================

export async function fetchAllStaffLiveLocations(): Promise<{
  locations: StaffLiveLocation[];
  schemaMissing: boolean;
  error?: string;
}> {
  const supabase = getSupabaseClient();
  if (!supabase || !isSupabaseConfigured) {
    return { locations: [], schemaMissing: false, error: 'ยังไม่ได้เชื่อมต่อ Supabase' };
  }

  const { data, error } = await supabase
    .from('staff_live_locations')
    .select('*')
    .order('updated_at', { ascending: false });

  if (error) {
    if (isMissingTableError(error)) {
      return { locations: [], schemaMissing: true };
    }
    return { locations: [], schemaMissing: false, error: error.message };
  }

  const mapped = (data || [])
    .map((row) => mapLiveRow(row as Record<string, unknown>))
    .filter((item): item is StaffLiveLocation => item !== null);

  return { locations: mapped, schemaMissing: false };
}

export async function upsertStaffLiveLocation(
  location: StaffLiveLocation
): Promise<{ ok: boolean; schemaMissing?: boolean }> {
  const supabase = getSupabaseClient();
  if (!supabase || !isSupabaseConfigured) return { ok: false };

  const { error } = await supabase.from('staff_live_locations').upsert(
    {
      staff_id: location.staffId,
      staff_name: location.staffName,
      staff_email: location.staffEmail,
      role_id: location.roleId,
      role_label: location.roleLabel,
      role_category: location.roleCategory,
      lat: location.lat,
      lng: location.lng,
      accuracy: location.accuracy ?? null,
      speed: location.speed ?? null,
      heading: location.heading ?? null,
      battery_level: location.batteryLevel ?? null,
      source: location.source,
      is_tracking: location.isTracking,
      updated_at: location.updatedAt,
    },
    { onConflict: 'staff_id' }
  );

  if (error) {
    if (isMissingTableError(error)) {
      return { ok: false, schemaMissing: true };
    }
    return { ok: false };
  }
  return { ok: true };
}

export async function insertStaffLocationHistoryPoint(
  location: StaffLiveLocation,
  trackDate: string = getTodayThailandDateIso()
): Promise<{ ok: boolean; schemaMissing?: boolean }> {
  const supabase = getSupabaseClient();
  if (!supabase || !isSupabaseConfigured) return { ok: false };

  const { error } = await supabase.from('staff_location_history').insert({
    staff_id: location.staffId,
    staff_name: location.staffName,
    role_category: location.roleCategory,
    track_date: trackDate,
    lat: location.lat,
    lng: location.lng,
    accuracy: location.accuracy ?? null,
    speed: location.speed ?? null,
    heading: location.heading ?? null,
    source: location.source,
    recorded_at: location.updatedAt,
  });

  if (error) {
    if (isMissingTableError(error)) {
      return { ok: false, schemaMissing: true };
    }
    return { ok: false };
  }
  return { ok: true };
}

export async function fetchStaffDailyRouteHistory(params: {
  staffId: string;
  trackDate: string; // YYYY-MM-DD
}): Promise<{
  points: StaffLocationHistoryPoint[];
  schemaMissing: boolean;
  error?: string;
}> {
  const supabase = getSupabaseClient();
  if (!supabase || !isSupabaseConfigured) {
    return { points: [], schemaMissing: false, error: 'ยังไม่ได้เชื่อมต่อ Supabase' };
  }

  const { data, error } = await supabase
    .from('staff_location_history')
    .select('*')
    .eq('staff_id', params.staffId)
    .eq('track_date', params.trackDate)
    .order('recorded_at', { ascending: true })
    .limit(1500);

  if (error) {
    if (isMissingTableError(error)) {
      return { points: [], schemaMissing: true };
    }
    return { points: [], schemaMissing: false, error: error.message };
  }

  const mapped = (data || [])
    .map((row) => mapHistoryRow(row as Record<string, unknown>))
    .filter((item): item is StaffLocationHistoryPoint => item !== null);

  return { points: mapped, schemaMissing: false };
}

export async function fetchDailyHistoryStaffSummary(trackDate: string): Promise<{
  countsByStaffId: Record<string, number>;
  schemaMissing: boolean;
}> {
  const supabase = getSupabaseClient();
  if (!supabase || !isSupabaseConfigured) {
    return { countsByStaffId: {}, schemaMissing: false };
  }

  const { data, error } = await supabase
    .from('staff_location_history')
    .select('staff_id')
    .eq('track_date', trackDate)
    .limit(5000);

  if (error) {
    if (isMissingTableError(error)) {
      return { countsByStaffId: {}, schemaMissing: true };
    }
    return { countsByStaffId: {}, schemaMissing: false };
  }

  const counts: Record<string, number> = {};
  for (const row of data || []) {
    const id = String((row as { staff_id?: string }).staff_id || '').trim();
    if (id) counts[id] = (counts[id] || 0) + 1;
  }
  return { countsByStaffId: counts, schemaMissing: false };
}

// ============================================================================
// Realtime Broadcast & Presence Hub (Serialized, Safe Lifecycle)
// ============================================================================

let sharedSenderChannel: RealtimeChannel | null = null;
let sharedSenderSubscribed = false;
let senderLifecycleLock: Promise<void> = Promise.resolve();

function runSerializedSender(task: () => Promise<void>): Promise<void> {
  const next = senderLifecycleLock.catch(() => {}).then(task);
  senderLifecycleLock = next;
  return next;
}

export function startLocationSenderChannel(staffId: string): () => void {
  const supabase = getSupabaseClient();
  if (!supabase || !isSupabaseConfigured || !staffId) return () => {};

  let disposed = false;
  let ownChannel: RealtimeChannel | null = null;

  void runSerializedSender(async () => {
    if (disposed) return;

    // Remove stale sender channel if any
    if (sharedSenderChannel) {
      try {
        await supabase.removeChannel(sharedSenderChannel);
      } catch {
        // ignore
      }
      sharedSenderChannel = null;
      sharedSenderSubscribed = false;
    }
    if (disposed) return;

    const channel = supabase.channel(LIVE_CHANNEL_TOPIC, {
      config: {
        broadcast: { self: true },
        presence: { key: staffId },
      },
    });
    ownChannel = channel;
    sharedSenderChannel = channel;
    sharedSenderSubscribed = false;

    channel.subscribe((status) => {
      if (disposed) return;
      if (status === 'SUBSCRIBED') {
        sharedSenderSubscribed = true;
      } else if (status === 'CLOSED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        if (sharedSenderChannel === channel) {
          sharedSenderSubscribed = false;
        }
      }
    });
  });

  return () => {
    disposed = true;
    const ch = ownChannel;
    ownChannel = null;
    if (!ch) return;
    void runSerializedSender(async () => {
      if (sharedSenderChannel === ch) {
        sharedSenderChannel = null;
        sharedSenderSubscribed = false;
      }
      try {
        await supabase.removeChannel(ch);
      } catch {
        // ignore
      }
    });
  };
}

export async function publishRealtimeLocationPing(location: StaffLiveLocation): Promise<void> {
  if (!sharedSenderChannel || !sharedSenderSubscribed) return;
  try {
    await sharedSenderChannel.send({
      type: 'broadcast',
      event: 'location_ping',
      payload: location,
    });
    await sharedSenderChannel.track({
      staffId: location.staffId,
      staffName: location.staffName,
      roleCategory: location.roleCategory,
      lat: location.lat,
      lng: location.lng,
      updatedAt: location.updatedAt,
    });
  } catch {
    // ignore transient network glitches
  }
}

let viewerLifecycleLock: Promise<void> = Promise.resolve();

function runSerializedViewer(task: () => Promise<void>): Promise<void> {
  const next = viewerLifecycleLock.catch(() => {}).then(task);
  viewerLifecycleLock = next;
  return next;
}

/**
 * Subscribes the Location Tracking Map view to real-time broadcasts, presence, and DB changes.
 */
export function subscribeLiveLocationsMap(callbacks: {
  onLocationUpdate: (loc: StaffLiveLocation) => void;
  onPresenceSync: (onlineStaffIds: Set<string>, presenceLocations: StaffLiveLocation[]) => void;
  onStatusChange?: (connected: boolean) => void;
}): () => void {
  const supabase = getSupabaseClient();
  if (!supabase || !isSupabaseConfigured) {
    callbacks.onStatusChange?.(false);
    return () => {};
  }

  let disposed = false;
  let activeChannel: RealtimeChannel | null = null;
  let dbChannel: RealtimeChannel | null = null;
  const viewerKey = `viewer_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  void runSerializedViewer(async () => {
    if (disposed) return;

    // 1. Broadcast + Presence channel (note: if the current user is ALSO a sender on LIVE_CHANNEL_TOPIC,
    // use a dedicated DB channel for postgres_changes and safely share/attach only on a fresh channel)
    const fullLiveTopic = `realtime:${LIVE_CHANNEL_TOPIC}`;
    const existing = supabase.getChannels().find((c) => c.topic === fullLiveTopic);

    // If no existing subscribed channel on LIVE_CHANNEL_TOPIC, create it cleanly;
    // otherwise remove stale non-sender channels or subscribe to DB changes + separate broadcast listener.
    if (existing && existing !== sharedSenderChannel) {
      try {
        await supabase.removeChannel(existing);
      } catch {
        // ignore
      }
    }
    if (disposed) return;

    // Always create a dedicated viewer channel if sender doesn't hold the topic,
    // OR listen via postgres_changes + clean broadcast topic
    const canAttachLiveTopic = !supabase.getChannels().some((c) => c.topic === fullLiveTopic);

    if (canAttachLiveTopic) {
      const ch = supabase.channel(LIVE_CHANNEL_TOPIC, {
        config: {
          broadcast: { self: true },
          presence: { key: viewerKey },
        },
      });
      activeChannel = ch;

      const handlePresence = () => {
        if (disposed) return;
        const state = ch.presenceState<Record<string, unknown>>();
        const onlineSet = new Set<string>();
        const presenceLocs: StaffLiveLocation[] = [];

        for (const [key, entries] of Object.entries(state)) {
          if (key.startsWith('viewer_')) continue;
          onlineSet.add(key);
          if (Array.isArray(entries) && entries.length > 0) {
            const latest = entries[entries.length - 1] as Record<string, unknown>;
            const lat = Number(latest?.lat);
            const lng = Number(latest?.lng);
            if (Number.isFinite(lat) && Number.isFinite(lng)) {
              const rawCat = String(latest.roleCategory || 'driver_company') as TrackedRoleCategory;
              const cat: TrackedRoleCategory = TRACKED_ROLE_META_MAP[rawCat] ? rawCat : 'driver_company';
              presenceLocs.push({
                staffId: String(latest.staffId || key),
                staffName: String(latest.staffName || ''),
                staffEmail: '',
                roleId: '',
                roleLabel: TRACKED_ROLE_META_MAP[cat].label,
                roleCategory: cat,
                lat,
                lng,
                source: 'gps',
                isTracking: true,
                updatedAt: String(latest.updatedAt || new Date().toISOString()),
              });
            }
          }
        }
        callbacks.onPresenceSync(onlineSet, presenceLocs);
      };

      ch.on('broadcast', { event: 'location_ping' }, (msg) => {
        if (disposed) return;
        const payload = msg?.payload as StaffLiveLocation | undefined;
        if (payload && payload.staffId && Number.isFinite(payload.lat) && Number.isFinite(payload.lng)) {
          callbacks.onLocationUpdate(payload);
        }
      })
        .on('presence', { event: 'sync' }, handlePresence)
        .on('presence', { event: 'join' }, handlePresence)
        .on('presence', { event: 'leave' }, handlePresence)
        .subscribe((status) => {
          if (disposed) return;
          callbacks.onStatusChange?.(status === 'SUBSCRIBED');
        });
    }

    // 2. Postgres Changes channel on staff_live_locations (unique name so never collides with sender)
    const dbSub = supabase
      .channel(`staff_live_db_${viewerKey}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'staff_live_locations' },
        (payload) => {
          if (disposed) return;
          const row = payload.new as Record<string, unknown> | undefined;
          if (!row) return;
          const mapped = mapLiveRow(row);
          if (mapped) callbacks.onLocationUpdate(mapped);
        }
      )
      .subscribe((status) => {
        if (disposed) return;
        if (!canAttachLiveTopic) {
          callbacks.onStatusChange?.(status === 'SUBSCRIBED');
        }
      });
    dbChannel = dbSub;
  });

  return () => {
    disposed = true;
    const ch1 = activeChannel;
    const ch2 = dbChannel;
    activeChannel = null;
    dbChannel = null;
    void runSerializedViewer(async () => {
      if (ch1) {
        try {
          await supabase.removeChannel(ch1);
        } catch {
          // ignore
        }
      }
      if (ch2) {
        try {
          await supabase.removeChannel(ch2);
        } catch {
          // ignore
        }
      }
    });
  };
}

export const STAFF_LOCATIONS_SETUP_SQL = `create extension if not exists pgcrypto;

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

alter table public.staff_live_locations enable row level security;
alter table public.staff_location_history enable row level security;

drop policy if exists "staff_live_locations_select_all" on public.staff_live_locations;
create policy "staff_live_locations_select_all" on public.staff_live_locations for select using (true);
drop policy if exists "staff_live_locations_insert_valid" on public.staff_live_locations;
create policy "staff_live_locations_insert_valid" on public.staff_live_locations for insert with check (char_length(trim(staff_id)) > 0);
drop policy if exists "staff_live_locations_update_valid" on public.staff_live_locations;
create policy "staff_live_locations_update_valid" on public.staff_live_locations for update using (true) with check (char_length(trim(staff_id)) > 0);

drop policy if exists "staff_location_history_select_all" on public.staff_location_history;
create policy "staff_location_history_select_all" on public.staff_location_history for select using (true);
drop policy if exists "staff_location_history_insert_valid" on public.staff_location_history;
create policy "staff_location_history_insert_valid" on public.staff_location_history for insert with check (char_length(trim(staff_id)) > 0);

do $$
begin
  alter publication supabase_realtime add table public.staff_live_locations;
exception
  when duplicate_object then null;
  when undefined_object then null;
end $$;`;
