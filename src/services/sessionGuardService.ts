import { RealtimeChannel } from '@supabase/supabase-js';
import { getSupabaseClient, isSupabaseConfigured } from './supabaseClient';
import {
  ActiveLoginSession,
  MAX_CONCURRENT_SESSIONS,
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
  activeSessionIds?: string[];
}

const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{8,96}$/;
const LOCAL_BROADCAST_CHANNEL_NAME = 'iora_single_session_guard_v1';

/**
 * Deterministically hashes the normalized account email into a non-PII channel topic
 * so devices using the same account join the exact same Realtime channel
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

function sanitizeActiveSessionIds(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const cleaned: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const id = item.trim();
    if (!SESSION_ID_PATTERN.test(id) || seen.has(id)) continue;
    seen.add(id);
    cleaned.push(id);
    if (cleaned.length >= MAX_CONCURRENT_SESSIONS) break;
  }
  return cleaned.length > 0 ? cleaned : undefined;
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
    activeSessionIds: sanitizeActiveSessionIds(obj.activeSessionIds),
  };
}

const activeGuardChannels = new Map<string, { channel: RealtimeChannel; subscribed: boolean }>();
const pendingFreshClaims = new Map<string, { payload: SessionBroadcastPayload; expiresAt: number }>();
const topicLifecycleLocks = new Map<string, Promise<void>>();

/**
 * Serializes channel setup and teardown per topic so rapid React remounts or overlapping
 * session transitions never call `.on('presence', ...)` on an already-subscribed channel.
 */
function runSerializedForTopic(topic: string, task: () => Promise<void>): Promise<void> {
  const previous = topicLifecycleLocks.get(topic) ?? Promise.resolve();
  const next = previous
    .catch(() => {})
    .then(task)
    .finally(() => {
      if (topicLifecycleLocks.get(topic) === next) {
        topicLifecycleLocks.delete(topic);
      }
    });
  topicLifecycleLocks.set(topic, next);
  return next;
}

/**
 * Ensures any existing Supabase Realtime channel registered for `topic` is fully removed
 * before a fresh channel instance is created and callbacks are attached.
 */
async function removeExistingChannelsForTopic(
  supabase: NonNullable<ReturnType<typeof getSupabaseClient>>,
  topic: string
): Promise<void> {
  const fullTopic = `realtime:${topic}`;
  const existingChannels = supabase
    .getChannels()
    .filter((ch) => ch.topic === fullTopic || ch.topic === topic);

  for (const existing of existingChannels) {
    try {
      await supabase.removeChannel(existing);
    } catch {
      // ignore errors on channels that are already closed
    }
  }
}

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
 * Notifies other online devices signed into the same account that a brand-new login
 * has taken one of the MAX_CONCURRENT_SESSIONS (2) allowed active slots.
 * Only devices outside the newest 2 active sessions will be logged out.
 */
export async function broadcastFreshLoginClaim(
  session: ActiveLoginSession,
  activeSessionIds?: string[]
): Promise<void> {
  const cleanEmail = session.email.trim().toLowerCase();
  if (!cleanEmail || !session.sessionId) return;

  const normalizedActiveIds = sanitizeActiveSessionIds(activeSessionIds);
  const payload: SessionBroadcastPayload = {
    sessionId: session.sessionId,
    loggedInAt: session.loggedInAt,
    deviceLabel: sanitizeDeviceLabel(session.deviceLabel),
    isFreshLogin: true,
    ...(normalizedActiveIds ? { activeSessionIds: normalizedActiveIds } : {}),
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

    // If a guard channel is already registered and currently subscribing, let it flush pendingFreshClaims on SUBSCRIBED
    if (activeEntry) {
      return;
    }

    // Wait briefly for subscribeConcurrentLoginGuard to mount and claim the topic
    await new Promise<void>((resolve) => window.setTimeout(resolve, 350));

    // If the guard channel already took over or consumed the claim, we are done
    if (activeGuardChannels.has(topic) || !pendingFreshClaims.has(topic)) {
      return;
    }

    // Fallback one-shot channel (only if no active guard mounted for this topic)
    pendingFreshClaims.delete(topic);
    let claimChannel: RealtimeChannel | null = null;
    await runSerializedForTopic(topic, async () => {
      if (activeGuardChannels.has(topic)) return;
      await removeExistingChannelsForTopic(supabase, topic);
      claimChannel = supabase.channel(topic, {
        config: {
          broadcast: { self: false },
          presence: { key: session.sessionId },
        },
      });
    });

    if (!claimChannel || activeGuardChannels.has(topic)) {
      return;
    }

    const activeClaimChannel: RealtimeChannel = claimChannel;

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
          void runSerializedForTopic(topic, async () => {
            try {
              await supabase.removeChannel(activeClaimChannel);
            } catch {
              // ignore
            }
          }).finally(done);
        }, 0);
      };

      const timeoutId = window.setTimeout(() => {
        cleanupChannelOnce();
      }, 2500);

      activeClaimChannel.subscribe((status) => {
        if (isCleaningUp) return;
        if (status === 'SUBSCRIBED') {
          void sendClaimPulses(activeClaimChannel, payload, () => !isCleaningUp).finally(() => {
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
    // Fallback durable enforcement still runs via Supabase/Sheets activeSessionToken
  }
}

/**
 * Subscribes an active logged-in device to enforce a maximum of MAX_CONCURRENT_SESSIONS (2)
 * simultaneous devices per account in real time (via Supabase Realtime Broadcast + Presence
 * and same-origin BroadcastChannel). Displaces this device ONLY when 2 or more newer distinct
 * sessions claim the account (i.e. a 3rd device signs in).
 */
export function subscribeConcurrentLoginGuard(params: {
  session: ActiveLoginSession;
  onDisplaced: (displacement: ConcurrentSessionDisplacement) => void;
  maxSessions?: number;
}): () => void {
  const { session, onDisplaced, maxSessions = MAX_CONCURRENT_SESSIONS } = params;
  const sessionLimit = Math.max(1, Math.floor(maxSessions));
  const cleanEmail = session.email.trim().toLowerCase();
  if (!cleanEmail || !session.sessionId) {
    return () => {};
  }

  let isDisposed = false;
  let alreadyTriggered = false;
  let realtimeChannel: RealtimeChannel | null = null;
  let registeredTopic: string | null = null;
  let localBc: BroadcastChannel | null = null;
  const knownNewerSessions = new Map<string, SessionBroadcastPayload>();

  const fireDisplacement = (displacement: ConcurrentSessionDisplacement) => {
    if (isDisposed || alreadyTriggered) return;
    alreadyTriggered = true;
    onDisplaced(displacement);
  };

  const evaluateIncomingClaim = (
    parsed: SessionBroadcastPayload,
    source: 'realtime_broadcast' | 'realtime_presence'
  ) => {
    if (isDisposed || alreadyTriggered) return;
    if (!parsed || parsed.sessionId === session.sessionId) return;

    // Authoritative active-slot list from the newest login:
    // If all slots are full and this device is NOT in the allowed active slots, displace immediately.
    if (
      parsed.activeSessionIds &&
      parsed.activeSessionIds.length >= sessionLimit &&
      !parsed.activeSessionIds.includes(session.sessionId) &&
      (parsed.isFreshLogin || isRemoteSessionNewer(parsed, session))
    ) {
      fireDisplacement({
        sessionId: parsed.sessionId,
        loggedInAt: parsed.loggedInAt,
        deviceLabel: parsed.deviceLabel,
        source,
      });
      return;
    }

    // Track distinct newer sessions observed in real time
    if (parsed.isFreshLogin || isRemoteSessionNewer(parsed, session)) {
      const prev = knownNewerSessions.get(parsed.sessionId);
      if (!prev || parsed.loggedInAt > prev.loggedInAt) {
        knownNewerSessions.set(parsed.sessionId, parsed);
      }
      if (knownNewerSessions.size >= sessionLimit) {
        fireDisplacement({
          sessionId: parsed.sessionId,
          loggedInAt: parsed.loggedInAt,
          deviceLabel: parsed.deviceLabel,
          source,
        });
      }
    }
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
        evaluateIncomingClaim(parsed, 'realtime_broadcast');
      };
    }
  } catch {
    // ignore unsupported BroadcastChannel
  }

  // 2. Cross-device Supabase Realtime channel (Broadcast + Presence)
  const supabase = getSupabaseClient();
  if (supabase && isSupabaseConfigured) {
    void (async () => {
      try {
        const topic = await deriveAccountTopic(cleanEmail);
        if (isDisposed) return;

        await runSerializedForTopic(topic, async () => {
          if (isDisposed) return;

          // Clear any existing/lingering channel on the same topic before registering callbacks
          await removeExistingChannelsForTopic(supabase, topic);
          if (isDisposed) return;

          const createFreshChannel = () =>
            supabase.channel(topic, {
              config: {
                broadcast: { self: false },
                presence: { key: session.sessionId },
              },
            });

          let channel = createFreshChannel();
          // Extra guard: if Supabase returned a non-closed channel instance, remove and recreate it
          const channelState = (channel as unknown as { state?: string }).state;
          if (channelState && channelState !== 'closed') {
            try {
              await supabase.removeChannel(channel);
            } catch {
              // ignore
            }
            if (isDisposed) return;
            channel = createFreshChannel();
          }

          realtimeChannel = channel;
          registeredTopic = topic;
          activeGuardChannels.set(topic, { channel, subscribed: false });

          const inspectPresenceState = () => {
            if (isDisposed || alreadyTriggered) return;
            const state = channel.presenceState<Record<string, unknown>>();
            const distinctSessions = new Map<string, SessionBroadcastPayload>();

            // Include local session so ranking is exact
            distinctSessions.set(session.sessionId, {
              sessionId: session.sessionId,
              loggedInAt: session.loggedInAt,
              deviceLabel: session.deviceLabel,
            });

            for (const entries of Object.values(state)) {
              if (!Array.isArray(entries)) continue;
              for (const entry of entries) {
                const parsed = parseBroadcastPayload(entry);
                if (!parsed) continue;
                const prev = distinctSessions.get(parsed.sessionId);
                if (!prev || parsed.loggedInAt > prev.loggedInAt) {
                  distinctSessions.set(parsed.sessionId, parsed);
                }
              }
            }

            const sorted = Array.from(distinctSessions.values()).sort((a, b) => {
              if (b.loggedInAt !== a.loggedInAt) return b.loggedInAt - a.loggedInAt;
              return b.sessionId.localeCompare(a.sessionId);
            });

            // Keep top `sessionLimit` (2) newest distinct sessions; displace only if local device falls outside
            const localRank = sorted.findIndex((s) => s.sessionId === session.sessionId);
            if (localRank >= sessionLimit) {
              const newest = sorted[0];
              if (newest && newest.sessionId !== session.sessionId) {
                fireDisplacement({
                  sessionId: newest.sessionId,
                  loggedInAt: newest.loggedInAt,
                  deviceLabel: newest.deviceLabel,
                  source: 'realtime_presence',
                });
              }
            }
          };

          channel
            .on('broadcast', { event: 'session_claimed' }, (msg) => {
              const parsed = parseBroadcastPayload(msg?.payload);
              if (!parsed || parsed.sessionId === session.sessionId) return;
              evaluateIncomingClaim(parsed, 'realtime_broadcast');
              // Also inspect current presence state so 2nd + 3rd devices are counted together accurately
              inspectPresenceState();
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
        });
      } catch {
        // Fallback durable session enforcement continues via Supabase/Sheets activeSessionToken
      }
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
    const topicToClean = registeredTopic;
    const ch = realtimeChannel;
    realtimeChannel = null;
    if (topicToClean && ch) {
      const currentEntry = activeGuardChannels.get(topicToClean);
      if (currentEntry?.channel === ch) {
        activeGuardChannels.delete(topicToClean);
      }
    }
    if (ch && supabase) {
      if (topicToClean) {
        void runSerializedForTopic(topicToClean, async () => {
          try {
            await supabase.removeChannel(ch);
          } catch {
            // ignore
          }
        });
      } else {
        try {
          void supabase.removeChannel(ch).catch(() => {});
        } catch {
          // ignore
        }
      }
    }
  };
}

/**
 * Checks the durable list of active session tokens (from Supabase/Sheets)
 * against the locally active session.
 * Allows up to `maxSessions` (default 2) simultaneous devices; returns a displacement
 * only when the local device is no longer in the active slots AND at least `maxSessions`
 * newer distinct devices hold all slots.
 */
export function evaluateRemoteSessionToken(
  remoteTokensInput: ParsedActiveSessionToken[] | ParsedActiveSessionToken | null,
  localSession: ActiveLoginSession | null,
  maxSessions: number = MAX_CONCURRENT_SESSIONS
): ConcurrentSessionDisplacement | null {
  if (!remoteTokensInput || !localSession) return null;
  const sessionLimit = Math.max(1, Math.floor(maxSessions));
  const remoteTokens = Array.isArray(remoteTokensInput)
    ? remoteTokensInput
    : [remoteTokensInput];
  if (remoteTokens.length === 0) return null;

  // Local device still holds one of the allowed active slots
  if (remoteTokens.some((t) => t.sessionId === localSession.sessionId)) {
    return null;
  }

  // Only displace if all `sessionLimit` (2) active slots have been claimed by newer logins
  const newerTokens = remoteTokens.filter((t) => isRemoteSessionNewer(t, localSession));
  if (newerTokens.length < sessionLimit) {
    return null;
  }

  const newest = newerTokens[0];
  return {
    sessionId: newest.sessionId,
    loggedInAt: newest.loggedInAt,
    deviceLabel: newest.deviceLabel,
    source: 'sheet_sync',
  };
}
