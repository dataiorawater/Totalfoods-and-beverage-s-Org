import { RealtimeChannel } from '@supabase/supabase-js';
import { getSupabaseClient, isSupabaseConfigured } from './supabaseClient';
import {
  ActiveLoginSession,
  ParsedActiveSessionToken,
  isRemoteSessionNewer,
  sanitizeDeviceLabel,
} from '../utils/dailySession';

export interface ConcurrentSessionDisplacement {
  sessionId: string;
  loggedInAt: number;
  deviceLabel: string;
  source: 'realtime_broadcast' | 'realtime_presence' | 'sheet_sync' | 'local_storage';
}

interface SessionBroadcastPayload {
  sessionId: string;
  loggedInAt: number;
  deviceLabel: string;
  isFreshLogin?: boolean;
}

const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{8,96}$/;
const LOCAL_BROADCAST_CHANNEL_NAME = 'iora_single_session_guard_v1';

/**
 * Deterministically hashes the normalized account email into a non-PII channel topic
 * so two devices using the same account join the exact same Realtime channel
 * without exposing raw email addresses in WebSocket topic names.
 */
async function deriveAccountTopic(email: string): Promise<string> {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized) return 'auth_session_unknown';

  try {
    if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
      const data = new TextEncoder().encode(`iora_single_session:${normalized}`);
      const digest = await crypto.subtle.digest('SHA-256', data);
      const hex = Array.from(new Uint8Array(digest))
        .slice(0, 16)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      return `auth_session_${hex}`;
    }
  } catch {
    // Fallback to deterministic FNV-1a hash below
  }

  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `auth_session_${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0)
    .toString(16)
    .padStart(8, '0')}`;
}

function parseBroadcastPayload(raw: unknown): SessionBroadcastPayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const sessionId = typeof obj.sessionId === 'string' ? obj.sessionId.trim() : '';
  const loggedInAt = Number(obj.loggedInAt);
  if (!SESSION_ID_PATTERN.test(sessionId) || !Number.isFinite(loggedInAt) || loggedInAt <= 0) {
    return null;
  }
  return {
    sessionId,
    loggedInAt: Math.floor(loggedInAt),
    deviceLabel: sanitizeDeviceLabel(obj.deviceLabel),
    isFreshLogin: obj.isFreshLogin === true,
  };
}

const activeGuardChannels = new Map<string, { channel: RealtimeChannel; subscribed: boolean }>();
const pendingFreshClaims = new Map<string, { payload: SessionBroadcastPayload; expiresAt: number }>();

async function sendClaimPulses(
  channel: RealtimeChannel,
  payload: SessionBroadcastPayload,
  shouldStillSend: () => boolean
): Promise<void> {
  try {
    await channel.send({
      type: 'broadcast',
      event: 'session_claimed',
      payload,
    });
    window.setTimeout(() => {
      if (!shouldStillSend()) return;
      void channel
        .send({
          type: 'broadcast',
          event: 'session_claimed',
          payload,
        })
        .catch(() => {});
    }, 450);
  } catch {
    // ignore transient broadcast errors
  }
}

/**
 * Immediately notifies any already-online devices signed into the same account
 * that a brand-new login has claimed the account, forcing them to log out right away.
 * Works across devices via Supabase Realtime Broadcast (no SQL table required)
 * and across tabs via BroadcastChannel.
 */
export async function broadcastFreshLoginClaim(session: ActiveLoginSession): Promise<void> {
  const cleanEmail = session.email.trim().toLowerCase();
  if (!cleanEmail || !session.sessionId) return;

  const payload: SessionBroadcastPayload = {
    sessionId: session.sessionId,
    loggedInAt: session.loggedInAt,
    deviceLabel: sanitizeDeviceLabel(session.deviceLabel),
    isFreshLogin: true,
  };

  // Same-origin cross-tab broadcast
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const bc = new BroadcastChannel(LOCAL_BROADCAST_CHANNEL_NAME);
      bc.postMessage({ email: cleanEmail, ...payload });
      window.setTimeout(() => {
        try {
          bc.close();
        } catch {
          // ignore
        }
      }, 300);
    }
  } catch {
    // ignore unsupported BroadcastChannel
  }

  // Cross-device instant broadcast via Supabase Realtime
  const supabase = getSupabaseClient();
  if (!supabase || !isSupabaseConfigured) return;

  try {
    const topic = await deriveAccountTopic(cleanEmail);

    // If an active guard channel for this account is already subscribed, reuse it directly
    const activeEntry = activeGuardChannels.get(topic);
    if (activeEntry?.subscribed) {
      await sendClaimPulses(
        activeEntry.channel,
        payload,
        () => activeGuardChannels.get(topic)?.channel === activeEntry.channel
      );
      return;
    }

    // Queue the fresh login claim so subscribeConcurrentLoginGuard (which mounts immediately after login)
    // can broadcast on the single shared channel without creating duplicate/colliding channels.
    pendingFreshClaims.set(topic, { payload, expiresAt: Date.now() + 10_000 });

    // Wait briefly for subscribeConcurrentLoginGuard to mount and claim the topic
    await new Promise<void>((resolve) => window.setTimeout(resolve, 350));

    // If the guard channel already took over or consumed the claim, we are done
    if (activeGuardChannels.has(topic) || !pendingFreshClaims.has(topic)) {
      return;
    }

    // Fallback one-shot channel (only if no active guard mounted for this topic)
    pendingFreshClaims.delete(topic);
    const claimChannel = supabase.channel(topic, {
      config: {
        broadcast: { self: false },
        presence: { key: session.sessionId },
      },
    });

    await new Promise<void>((resolve) => {
      let settled = false;
      let isCleaningUp = false;

      const done = () => {
        if (settled) return;
        settled = true;
        resolve();
      };

      const cleanupChannelOnce = () => {
        if (isCleaningUp) return;
        isCleaningUp = true;
        window.clearTimeout(timeoutId);
        // Defer removeChannel out of the synchronous subscribe callback to prevent re-entrant CLOSED recursion
        window.setTimeout(() => {
          try {
            void supabase.removeChannel(claimChannel).catch(() => {});
          } catch {
            // ignore
          }
          done();
        }, 0);
      };

      const timeoutId = window.setTimeout(() => {
        cleanupChannelOnce();
      }, 2500);

      claimChannel.subscribe((status) => {
        if (isCleaningUp) return;
        if (status === 'SUBSCRIBED') {
          void sendClaimPulses(claimChannel, payload, () => !isCleaningUp).finally(() => {
            window.clearTimeout(timeoutId);
            window.setTimeout(() => {
              cleanupChannelOnce();
            }, 700);
          });
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          cleanupChannelOnce();
        } else if (status === 'CLOSED') {
          // Channel is already closed/unsubscribing; NEVER call removeChannel here
          isCleaningUp = true;
          window.clearTimeout(timeoutId);
          done();
        }
      });
    });
  } catch {
    // Fallback durable enforcement still runs via Google Sheets activeSessionToken
  }
}

/**
 * Subscribes an active logged-in device to detect any newer login on the same account
 * in real time (via Supabase Realtime Broadcast + Presence and same-origin BroadcastChannel).
 */
export function subscribeConcurrentLoginGuard(params: {
  session: ActiveLoginSession;
  onDisplaced: (displacement: ConcurrentSessionDisplacement) => void;
}): () => void {
  const { session, onDisplaced } = params;
  const cleanEmail = session.email.trim().toLowerCase();
  if (!cleanEmail || !session.sessionId) {
    return () => {};
  }

  let isDisposed = false;
  let alreadyTriggered = false;
  let realtimeChannel: RealtimeChannel | null = null;
  let registeredTopic: string | null = null;
  let localBc: BroadcastChannel | null = null;

  const fireDisplacement = (displacement: ConcurrentSessionDisplacement) => {
    if (isDisposed || alreadyTriggered) return;
    alreadyTriggered = true;
    onDisplaced(displacement);
  };

  // 1. Same-origin BroadcastChannel listener
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      localBc = new BroadcastChannel(LOCAL_BROADCAST_CHANNEL_NAME);
      localBc.onmessage = (event) => {
        const data = event?.data;
        if (!data || typeof data !== 'object') return;
        const targetEmail = typeof data.email === 'string' ? data.email.trim().toLowerCase() : '';
        if (targetEmail !== cleanEmail) return;
        const parsed = parseBroadcastPayload(data);
        if (!parsed || parsed.sessionId === session.sessionId) return;
        if (parsed.isFreshLogin || isRemoteSessionNewer(parsed, session)) {
          fireDisplacement({
            sessionId: parsed.sessionId,
            loggedInAt: parsed.loggedInAt,
            deviceLabel: parsed.deviceLabel,
            source: 'realtime_broadcast',
          });
        }
      };
    }
  } catch {
    // ignore unsupported BroadcastChannel
  }

  // 2. Cross-device Supabase Realtime channel (Broadcast + Presence)
  const supabase = getSupabaseClient();
  if (supabase && isSupabaseConfigured) {
    void (async () => {
      const topic = await deriveAccountTopic(cleanEmail);
      if (isDisposed) return;

      const channel = supabase.channel(topic, {
        config: {
          broadcast: { self: false },
          presence: { key: session.sessionId },
        },
      });
      realtimeChannel = channel;
      registeredTopic = topic;
      activeGuardChannels.set(topic, { channel, subscribed: false });

      const inspectPresenceState = () => {
        if (isDisposed || alreadyTriggered) return;
        const state = channel.presenceState<Record<string, unknown>>();
        for (const entries of Object.values(state)) {
          if (!Array.isArray(entries)) continue;
          for (const entry of entries) {
            const parsed = parseBroadcastPayload(entry);
            if (!parsed) continue;
            if (isRemoteSessionNewer(parsed, session)) {
              fireDisplacement({
                sessionId: parsed.sessionId,
                loggedInAt: parsed.loggedInAt,
                deviceLabel: parsed.deviceLabel,
                source: 'realtime_presence',
              });
              return;
            }
          }
        }
      };

      channel
        .on('broadcast', { event: 'session_claimed' }, (msg) => {
          const parsed = parseBroadcastPayload(msg?.payload);
          if (!parsed || parsed.sessionId === session.sessionId) return;
          if (parsed.isFreshLogin || isRemoteSessionNewer(parsed, session)) {
            fireDisplacement({
              sessionId: parsed.sessionId,
              loggedInAt: parsed.loggedInAt,
              deviceLabel: parsed.deviceLabel,
              source: 'realtime_broadcast',
            });
          }
        })
        .on('presence', { event: 'sync' }, inspectPresenceState)
        .on('presence', { event: 'join' }, inspectPresenceState)
        .subscribe((status) => {
          if (status === 'SUBSCRIBED' && !isDisposed) {
            const currentEntry = activeGuardChannels.get(topic);
            if (currentEntry?.channel === channel) {
              currentEntry.subscribed = true;
            }

            // Flush any queued fresh login claim immediately on this single shared channel
            const pending = pendingFreshClaims.get(topic);
            if (pending && pending.expiresAt > Date.now() && pending.payload.sessionId === session.sessionId) {
              pendingFreshClaims.delete(topic);
              void sendClaimPulses(channel, pending.payload, () => !isDisposed);
            }

            void channel
              .track({
                sessionId: session.sessionId,
                loggedInAt: session.loggedInAt,
                deviceLabel: sanitizeDeviceLabel(session.deviceLabel),
              })
              .catch(() => {});
          } else if (status === 'CLOSED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            const currentEntry = activeGuardChannels.get(topic);
            if (currentEntry?.channel === channel) {
              currentEntry.subscribed = false;
            }
          }
        });
    })();
  }

  return () => {
    isDisposed = true;
    if (localBc) {
      try {
        localBc.close();
      } catch {
        // ignore
      }
      localBc = null;
    }
    if (registeredTopic && realtimeChannel) {
      const currentEntry = activeGuardChannels.get(registeredTopic);
      if (currentEntry?.channel === realtimeChannel) {
        activeGuardChannels.delete(registeredTopic);
      }
    }
    if (realtimeChannel && supabase) {
      const ch = realtimeChannel;
      realtimeChannel = null;
      try {
        void supabase.removeChannel(ch).catch(() => {});
      } catch {
        // ignore
      }
    }
  };
}

/**
 * Helper to check a remote activeSessionToken (from Google Sheets Users row)
 * against the locally active session.
 */
export function evaluateRemoteSessionToken(
  remoteToken: ParsedActiveSessionToken | null,
  localSession: ActiveLoginSession | null
): ConcurrentSessionDisplacement | null {
  if (!remoteToken || !localSession) return null;
  if (!isRemoteSessionNewer(remoteToken, localSession)) return null;
  return {
    sessionId: remoteToken.sessionId,
    loggedInAt: remoteToken.loggedInAt,
    deviceLabel: remoteToken.deviceLabel,
    source: 'sheet_sync',
  };
}
