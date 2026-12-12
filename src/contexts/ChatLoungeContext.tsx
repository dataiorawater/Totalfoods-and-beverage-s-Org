import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { RealtimeChannel } from '@supabase/supabase-js';
import { RoleDefinition, StaffUser } from '../types';
import {
  getRoleShortDisplayName,
  hasPermission,
  resolveRoleDefinition,
} from '../services/permissions';
import {
  CHAT_LOUNGE_ROOM_ID,
  getSupabaseClient,
  isSupabaseConfigured,
} from '../services/supabaseClient';
import {
  ChatLoungeMessage,
  ChatMusicQueueItem,
  ChatPresenceMember,
  ChatRoomPlayerState,
  YouTubeTrackMeta,
  advanceToNextQueuedTrack,
  clearWaitingMusicQueue,
  enqueueYouTubeTrack,
  extractYouTubeVideoId,
  fetchActiveMusicQueue,
  fetchInitialChatMessages,
  fetchOlderChatMessages,
  fetchPinnedChatMessages,
  fetchRoomPlayerState,
  fetchYouTubeTrackMetadata,
  insertChatMessage,
  isSupabaseMissingTableError,
  jumpToQueuedTrack,
  removeQueueTrack,
  softDeleteChatMessage,
  updateMessagePinState,
  upsertRoomPlayerState,
} from '../services/chatLoungeService';
import { uploadChatImageToDrive } from '../services/googleDrive';
import { fetchAuthoritativeServerTime } from '../utils/dailySession';
import { publishNotificationToSupabase } from '../services/notificationService';
import { buildChatNotificationPayload } from '../utils/realtimeNotifications';
import { X, Tv, Volume2, VolumeX } from 'lucide-react';

declare global {
  interface Window {
    YT?: any;
    onYouTubeIframeAPIReady?: () => void;
  }
}

const VOLUME_STORAGE_KEY = 'iora_chat_lounge_volume';

export type ChatConnectionStatus =
  | 'unconfigured'
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'error';

export interface ChatTypingUser {
  userId: string;
  name: string;
  expiresAt: number;
}

interface ChatLoungeContextValue {
  isSupabaseConfigured: boolean;
  isJoined: boolean;
  isViewingChatTab: boolean;
  connectionStatus: ChatConnectionStatus;
  schemaMissing: boolean;
  errorMessage: string | null;
  messages: ChatLoungeMessage[];
  pinnedMessages: ChatLoungeMessage[];
  hasMoreMessages: boolean;
  isLoadingInitial: boolean;
  isLoadingOlder: boolean;
  queue: ChatMusicQueueItem[];
  roomState: ChatRoomPlayerState | null;
  onlineMembers: ChatPresenceMember[];
  typingUsers: ChatTypingUser[];
  unreadCount: number;
  // Permissions
  canViewLounge: boolean;
  canRequestMusic: boolean;
  canControlMusic: boolean;
  canModerateChat: boolean;
  // Personal audio & video state
  volume: number;
  isMuted: boolean;
  showVideoPip: boolean;
  currentTimeSec: number;
  durationSec: number;
  isPlayerReady: boolean;
  playerBlockedAutoplay: boolean;
  // Actions
  joinRoom: () => Promise<void>;
  leaveRoom: () => void;
  refreshRoomData: () => Promise<void>;
  loadOlderMessages: () => Promise<void>;
  sendMessage: (params: {
    content: string;
    imageFile?: File | null;
    replyTo?: ChatLoungeMessage | null;
  }) => Promise<void>;
  togglePinMessage: (message: ChatLoungeMessage) => Promise<void>;
  deleteMessage: (message: ChatLoungeMessage) => Promise<void>;
  notifyTyping: () => void;
  requestYouTubeTrack: (urlOrIdOrMeta: string | YouTubeTrackMeta) => Promise<void>;
  togglePlayPause: () => Promise<void>;
  skipTrack: () => Promise<void>;
  playQueueItemNow: (item: ChatMusicQueueItem) => Promise<void>;
  removeQueueItem: (item: ChatMusicQueueItem) => Promise<void>;
  clearQueue: () => Promise<void>;
  seekToSeconds: (seconds: number) => Promise<void>;
  setVolume: (vol: number) => void;
  toggleMute: () => void;
  setShowVideoPip: (show: boolean) => void;
  resumeBlockedAudio: () => void;
}

const ChatLoungeContext = createContext<ChatLoungeContextValue | null>(null);

let ytApiPromise: Promise<void> | null = null;
function loadYouTubeIframeApi(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (window.YT && window.YT.Player) return Promise.resolve();
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise<void>((resolve) => {
    const prevCallback = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof prevCallback === 'function') prevCallback();
      resolve();
    };

    const existingScript = document.querySelector(
      'script[src="https://www.youtube.com/iframe_api"]'
    );
    if (!existingScript) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      document.head.appendChild(script);
    } else {
      const poll = window.setInterval(() => {
        if (window.YT && window.YT.Player) {
          window.clearInterval(poll);
          resolve();
        }
      }, 150);
      window.setTimeout(() => window.clearInterval(poll), 12000);
    }
  });

  return ytApiPromise;
}

function mergeUniqueMessages(
  prev: ChatLoungeMessage[],
  incoming: ChatLoungeMessage
): ChatLoungeMessage[] {
  const idx = prev.findIndex((m) => m.id === incoming.id);
  if (idx >= 0) {
    const next = [...prev];
    next[idx] = incoming;
    return next;
  }
  const merged = [...prev, incoming];
  merged.sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
  return merged;
}

interface ChatLoungeProviderProps {
  currentUser: StaffUser | null;
  roleList: RoleDefinition[];
  staffList?: StaffUser[];
  isViewingChatTab: boolean;
  onShowToast?: (type: 'success' | 'error' | 'info', title: string, message: string) => void;
  children: React.ReactNode;
}

export const ChatLoungeProvider: React.FC<ChatLoungeProviderProps> = ({
  currentUser,
  roleList,
  staffList = [],
  isViewingChatTab,
  onShowToast,
  children,
}) => {
  const [isJoined, setIsJoined] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState<ChatConnectionStatus>(
    isSupabaseConfigured ? 'idle' : 'unconfigured'
  );
  const [schemaMissing, setSchemaMissing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [messages, setMessages] = useState<ChatLoungeMessage[]>([]);
  const [pinnedMessages, setPinnedMessages] = useState<ChatLoungeMessage[]>([]);
  const [hasMoreMessages, setHasMoreMessages] = useState(false);
  const [isLoadingInitial, setIsLoadingInitial] = useState(false);
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);

  const [queue, setQueue] = useState<ChatMusicQueueItem[]>([]);
  const [roomState, setRoomState] = useState<ChatRoomPlayerState | null>(null);
  const [onlineMembers, setOnlineMembers] = useState<ChatPresenceMember[]>([]);
  const [typingUsers, setTypingUsers] = useState<ChatTypingUser[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);

  const [volume, setVolumeState] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(VOLUME_STORAGE_KEY));
      return Number.isFinite(saved) && saved >= 0 && saved <= 100 ? saved : 65;
    } catch {
      return 65;
    }
  });
  const [isMuted, setIsMuted] = useState(false);
  const [showVideoPip, setShowVideoPip] = useState(false);
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [durationSec, setDurationSec] = useState(0);
  const [isPlayerReady, setIsPlayerReady] = useState(false);
  const [playerBlockedAutoplay, setPlayerBlockedAutoplay] = useState(false);

  const serverOffsetMsRef = useRef<number>(0);
  const channelRef = useRef<RealtimeChannel | null>(null);
  const playerContainerRef = useRef<HTMLDivElement | null>(null);
  const ytPlayerRef = useRef<any>(null);
  const loadedVideoIdRef = useRef<string | null>(null);
  const lastTypingEmitRef = useRef<number>(0);
  const lastRegularChatNotifRef = useRef<number>(0);
  const advancingQueueIdRef = useRef<string | null>(null);
  const roomStateRef = useRef<ChatRoomPlayerState | null>(null);
  const isViewingChatTabRef = useRef<boolean>(isViewingChatTab);
  const isJoinedRef = useRef<boolean>(isJoined);

  roomStateRef.current = roomState;
  isViewingChatTabRef.current = isViewingChatTab;
  isJoinedRef.current = isJoined;

  const canViewLounge = useMemo(
    () => Boolean(currentUser && hasPermission(currentUser, 'chat_lounge:view', roleList)),
    [currentUser, roleList]
  );
  const canRequestMusic = useMemo(
    () => Boolean(currentUser && hasPermission(currentUser, 'chat_lounge:request_music', roleList)),
    [currentUser, roleList]
  );
  const canControlMusic = useMemo(
    () => Boolean(currentUser && hasPermission(currentUser, 'chat_lounge:control_music', roleList)),
    [currentUser, roleList]
  );
  const canModerateChat = useMemo(
    () => Boolean(currentUser && hasPermission(currentUser, 'chat_lounge:moderate', roleList)),
    [currentUser, roleList]
  );

  const currentUserRoleMeta = useMemo(() => {
    if (!currentUser) {
      return { roleId: 'staff', roleName: 'พนักงาน', roleColor: 'slate' };
    }
    const def = resolveRoleDefinition(currentUser.role, roleList);
    return {
      roleId: def.id,
      roleName: currentUser.position?.trim() || getRoleShortDisplayName(currentUser.role, roleList),
      roleColor: def.color || 'slate',
    };
  }, [currentUser, roleList]);

  const getServerNowMs = useCallback(() => Date.now() + serverOffsetMsRef.current, []);

  const computeExpectedSeconds = useCallback(
    (state: ChatRoomPlayerState | null): number => {
      if (!state || !state.current_video_id) return 0;
      if (state.is_playing && state.started_at) {
        const startedMs = new Date(state.started_at).getTime();
        if (Number.isFinite(startedMs)) {
          return Math.max(0, (getServerNowMs() - startedMs) / 1000);
        }
      }
      return Math.max(0, Number(state.paused_at_seconds || 0));
    },
    [getServerNowMs]
  );

  // Sync authoritative server clock offset once on mount
  useEffect(() => {
    let active = true;
    fetchAuthoritativeServerTime()
      .then((res) => {
        if (active && res && Number.isFinite(res.serverTimeMs)) {
          serverOffsetMsRef.current = res.serverTimeMs - Date.now();
        }
      })
      .catch(() => {
        // Fallback to local clock
      });
    return () => {
      active = false;
    };
  }, []);

  // Reset unread count when user views the chat lounge tab
  useEffect(() => {
    if (isViewingChatTab) {
      setUnreadCount(0);
    }
  }, [isViewingChatTab]);

  // Auto-prune expired typing indicators
  useEffect(() => {
    if (typingUsers.length === 0) return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      setTypingUsers((prev) => prev.filter((t) => t.expiresAt > now));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [typingUsers.length]);

  const refreshRoomData = useCallback(async () => {
    if (!isSupabaseConfigured) {
      setConnectionStatus('unconfigured');
      return;
    }

    setIsLoadingInitial(true);
    setErrorMessage(null);
    try {
      const [fetchedMessages, fetchedPinned, fetchedState, fetchedQueue] = await Promise.all([
        fetchInitialChatMessages(50),
        fetchPinnedChatMessages(),
        fetchRoomPlayerState(),
        fetchActiveMusicQueue(),
      ]);

      setSchemaMissing(false);
      setMessages(fetchedMessages);
      setHasMoreMessages(fetchedMessages.length >= 50);
      setPinnedMessages(fetchedPinned);
      setRoomState(fetchedState);
      setQueue(fetchedQueue);
    } catch (err: any) {
      if (isSupabaseMissingTableError(err)) {
        setSchemaMissing(true);
        setErrorMessage('ยังไม่ได้สร้างตารางห้องแชทบน Supabase (กรุณารันสคริปต์ SQL ด้านล่าง)');
      } else {
        setErrorMessage(err?.message || 'ไม่สามารถเชื่อมต่อข้อมูลห้องแชทจาก Supabase ได้');
      }
    } finally {
      setIsLoadingInitial(false);
    }
  }, []);

  // Lightweight lobby preview when user opens the Chat Lounge tab before clicking Join
  useEffect(() => {
    if (!currentUser || !canViewLounge || !isSupabaseConfigured) return;
    if (isViewingChatTab && !isJoined) {
      void refreshRoomData();
    }
  }, [currentUser, canViewLounge, isViewingChatTab, isJoined, refreshRoomData]);

  // Sync YouTube IFrame Player with roomState
  const syncPlayerToRoomState = useCallback(
    (state: ChatRoomPlayerState | null, forceSeek = false) => {
      const player = ytPlayerRef.current;
      if (!player || !isPlayerReady || !isJoinedRef.current) return;

      const videoId = state?.current_video_id || null;
      if (!videoId) {
        if (loadedVideoIdRef.current) {
          try {
            player.stopVideo?.();
          } catch {
            // ignore
          }
          loadedVideoIdRef.current = null;
          setCurrentTimeSec(0);
          setDurationSec(0);
        }
        return;
      }

      const expected = computeExpectedSeconds(state);

      try {
        if (loadedVideoIdRef.current !== videoId) {
          loadedVideoIdRef.current = videoId;
          if (state?.is_playing) {
            player.loadVideoById({ videoId, startSeconds: Math.floor(expected) });
          } else {
            player.cueVideoById({ videoId, startSeconds: Math.floor(expected) });
          }
          setCurrentTimeSec(expected);
        } else {
          const ytState = typeof player.getPlayerState === 'function' ? player.getPlayerState() : -1;
          const currentSec =
            typeof player.getCurrentTime === 'function' ? Number(player.getCurrentTime() || 0) : 0;

          if (state?.is_playing) {
            if (forceSeek || Math.abs(currentSec - expected) > 3.2) {
              player.seekTo(expected, true);
            }
            if (ytState !== 1 && ytState !== 3) {
              player.playVideo?.();
            }
          } else {
            if (forceSeek || Math.abs(currentSec - expected) > 1.5) {
              player.seekTo(expected, true);
            }
            if (ytState === 1 || ytState === 3) {
              player.pauseVideo?.();
            }
          }
        }

        if (isMuted) {
          player.mute?.();
        } else {
          player.unMute?.();
          player.setVolume?.(volume);
        }
      } catch {
        // Ignore transient YT API readiness timing errors
      }
    },
    [computeExpectedSeconds, isMuted, isPlayerReady, volume]
  );

  // Create persistent YouTube IFrame Player once user joins the room
  useEffect(() => {
    if (!isJoined) {
      if (ytPlayerRef.current) {
        try {
          ytPlayerRef.current.destroy?.();
        } catch {
          // ignore
        }
        ytPlayerRef.current = null;
      }
      loadedVideoIdRef.current = null;
      setIsPlayerReady(false);
      setPlayerBlockedAutoplay(false);
      setShowVideoPip(false);
      setCurrentTimeSec(0);
      setDurationSec(0);
      return;
    }

    let cancelled = false;

    loadYouTubeIframeApi().then(() => {
      if (cancelled || !playerContainerRef.current || ytPlayerRef.current) return;
      if (!window.YT || !window.YT.Player) return;

      const host = document.createElement('div');
      host.id = 'iora-lounge-yt-iframe-target';
      playerContainerRef.current.innerHTML = '';
      playerContainerRef.current.appendChild(host);

      ytPlayerRef.current = new window.YT.Player(host, {
        width: '100%',
        height: '100%',
        playerVars: {
          autoplay: 1,
          controls: 1,
          rel: 0,
          modestbranding: 1,
          playsinline: 1,
          origin: window.location.origin,
        },
        events: {
          onReady: (event: any) => {
            if (cancelled) return;
            setIsPlayerReady(true);
            try {
              if (isMuted) {
                event.target.mute();
              } else {
                event.target.unMute();
                event.target.setVolume(volume);
              }
            } catch {
              // ignore
            }
          },
          onStateChange: (event: any) => {
            if (cancelled) return;
            const YTState = window.YT?.PlayerState;
            if (!YTState) return;

            if (event.data === YTState.PLAYING) {
              setPlayerBlockedAutoplay(false);
              const d = Number(event.target?.getDuration?.() || 0);
              if (d > 0) setDurationSec(d);
            }

            // Track ended -> automatically advance to next track safely (optimistic lock)
            if (event.data === YTState.ENDED) {
              const latest = roomStateRef.current;
              const finishedQueueId = latest?.current_queue_id || null;
              if (
                latest?.current_video_id &&
                latest.is_playing &&
                finishedQueueId &&
                advancingQueueIdRef.current !== finishedQueueId
              ) {
                advancingQueueIdRef.current = finishedQueueId;
                const jitterMs = 250 + Math.floor(Math.random() * 750);
                window.setTimeout(() => {
                  if (roomStateRef.current?.current_queue_id !== finishedQueueId) return;
                  void advanceToNextQueuedTrack({
                    previousQueueId: finishedQueueId,
                    markPreviousAs: 'played',
                    updatedBy: currentUser?.name || 'ระบบอัตโนมัติ',
                    serverNowIso: new Date(getServerNowMs()).toISOString(),
                    onlyIfCurrentMatches: true,
                  })
                    .then((nextState) => {
                      if (nextState) setRoomState(nextState);
                    })
                    .catch(() => {
                      // ignore race error
                    })
                    .finally(() => {
                      window.setTimeout(() => {
                        if (advancingQueueIdRef.current === finishedQueueId) {
                          advancingQueueIdRef.current = null;
                        }
                      }, 2500);
                    });
                }, jitterMs);
              }
            }
          },
          onError: () => {
            // Video unplayable/restricted — notify softly without breaking room
            onShowToast?.(
              'info',
              'ไม่สามารถเล่นวิดีโอนี้ได้',
              'คลิป YouTube นี้อาจถูกปิดการฝังวิดีโอ ผู้มีสิทธิ์คุมเพลงสามารถกดข้ามเพลงถัดไปได้'
            );
          },
        },
      });
    });

    return () => {
      cancelled = true;
    };
  }, [isJoined]);

  // Apply roomState changes to player whenever roomState or readiness updates
  useEffect(() => {
    if (isJoined && isPlayerReady) {
      syncPlayerToRoomState(roomState, false);
    }
  }, [isJoined, isPlayerReady, roomState, syncPlayerToRoomState]);

  // Apply personal volume & mute changes immediately
  useEffect(() => {
    const player = ytPlayerRef.current;
    if (!player || !isPlayerReady) return;
    try {
      if (isMuted) {
        player.mute?.();
      } else {
        player.unMute?.();
        player.setVolume?.(volume);
      }
    } catch {
      // ignore
    }
  }, [volume, isMuted, isPlayerReady]);

  // Smooth progress ticker + periodic gentle drift correction
  useEffect(() => {
    if (!isJoined) return;
    let tickCount = 0;

    const interval = window.setInterval(() => {
      tickCount += 1;
      const latest = roomStateRef.current;
      const player = ytPlayerRef.current;

      if (!latest?.current_video_id) {
        setCurrentTimeSec(0);
        setDurationSec(0);
        return;
      }

      if (player && isPlayerReady) {
        try {
          const t = Number(player.getCurrentTime?.() || 0);
          const d = Number(player.getDuration?.() || 0);
          const ytState = player.getPlayerState?.();

          if (d > 0) setDurationSec(d);
          if (ytState === 1 || ytState === 2) {
            setCurrentTimeSec(t);
          } else {
            setCurrentTimeSec(computeExpectedSeconds(latest));
          }

          // Detect if browser blocked autoplay while room is playing
          if (latest.is_playing && (ytState === -1 || ytState === 5) && tickCount >= 4) {
            setPlayerBlockedAutoplay(true);
          } else if (ytState === 1) {
            setPlayerBlockedAutoplay(false);
          }

          // Gentle drift check every ~8 seconds
          if (tickCount % 16 === 0 && latest.is_playing && ytState === 1) {
            const expected = computeExpectedSeconds(latest);
            if (Math.abs(t - expected) > 3.5) {
              player.seekTo(expected, true);
            }
          }
        } catch {
          setCurrentTimeSec(computeExpectedSeconds(latest));
        }
      } else {
        setCurrentTimeSec(computeExpectedSeconds(latest));
      }
    }, 500);

    return () => window.clearInterval(interval);
  }, [isJoined, isPlayerReady, computeExpectedSeconds]);

  // Subscribe to Supabase Realtime (Presence + Postgres Changes + Broadcast) while joined
  useEffect(() => {
    if (!isJoined || !currentUser || !isSupabaseConfigured) {
      if (channelRef.current) {
        const supabase = getSupabaseClient();
        if (supabase) {
          void supabase.removeChannel(channelRef.current);
        }
        channelRef.current = null;
      }
      setOnlineMembers([]);
      setTypingUsers([]);
      if (isSupabaseConfigured) setConnectionStatus('idle');
      return;
    }

    const supabase = getSupabaseClient();
    if (!supabase) return;

    setConnectionStatus('connecting');

    const channel = supabase.channel(`chat_lounge:${CHAT_LOUNGE_ROOM_ID}`, {
      config: {
        presence: { key: currentUser.id },
        broadcast: { self: false },
      },
    });

    channel
      .on('presence', { event: 'sync' }, () => {
        const state = channel.presenceState<ChatPresenceMember>();
        const deduped = new Map<string, ChatPresenceMember>();
        Object.values(state).forEach((entries) => {
          entries.forEach((entry) => {
            if (entry?.userId) {
              deduped.set(entry.userId, entry);
            }
          });
        });
        const sorted = Array.from(deduped.values()).sort((a, b) =>
          a.name.localeCompare(b.name, 'th')
        );
        setOnlineMembers(sorted);
      })
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'chat_messages',
          filter: `room_id=eq.${CHAT_LOUNGE_ROOM_ID}`,
        },
        (payload) => {
          if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
            const record = payload.new as ChatLoungeMessage;
            if (!record?.id) return;

            setMessages((prev) => mergeUniqueMessages(prev, record));
            setPinnedMessages((prev) => {
              const without = prev.filter((m) => m.id !== record.id);
              if (record.is_pinned && !record.is_deleted) {
                return [record, ...without].slice(0, 5);
              }
              return without;
            });

            if (
              payload.eventType === 'INSERT' &&
              record.sender_id !== currentUser.id &&
              !isViewingChatTabRef.current
            ) {
              setUnreadCount((c) => c + 1);
            }
          } else if (payload.eventType === 'DELETE') {
            const oldRec = payload.old as { id?: string };
            if (oldRec?.id) {
              setMessages((prev) => prev.filter((m) => m.id !== oldRec.id));
              setPinnedMessages((prev) => prev.filter((m) => m.id !== oldRec.id));
            }
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'chat_music_queue',
          filter: `room_id=eq.${CHAT_LOUNGE_ROOM_ID}`,
        },
        (payload) => {
          if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
            const item = payload.new as ChatMusicQueueItem;
            if (!item?.id) return;
            setQueue((prev) => {
              const filtered = prev.filter((q) => q.id !== item.id);
              if (item.status === 'queued' || item.status === 'playing') {
                const next = [...filtered, item];
                next.sort(
                  (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
                );
                return next;
              }
              return filtered;
            });
          } else if (payload.eventType === 'DELETE') {
            const oldItem = payload.old as { id?: string };
            if (oldItem?.id) {
              setQueue((prev) => prev.filter((q) => q.id !== oldItem.id));
            }
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'chat_room_state',
          filter: `room_id=eq.${CHAT_LOUNGE_ROOM_ID}`,
        },
        (payload) => {
          if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
            const nextState = payload.new as ChatRoomPlayerState;
            if (nextState?.room_id === CHAT_LOUNGE_ROOM_ID) {
              setRoomState(nextState);
            }
          }
        }
      )
      .on('broadcast', { event: 'typing' }, ({ payload }) => {
        if (!payload?.userId || payload.userId === currentUser.id) return;
        const expiresAt = Date.now() + 3500;
        setTypingUsers((prev) => {
          const rest = prev.filter((u) => u.userId !== payload.userId);
          return [...rest, { userId: payload.userId, name: String(payload.name || ''), expiresAt }];
        });
      })
      .on('broadcast', { event: 'player:sync' }, ({ payload }) => {
        if (payload?.state) {
          setRoomState(payload.state as ChatRoomPlayerState);
          syncPlayerToRoomState(payload.state as ChatRoomPlayerState, true);
        }
      })
      .subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          setConnectionStatus('connected');
          await channel.track({
            userId: currentUser.id,
            name: currentUser.name,
            roleId: currentUserRoleMeta.roleId,
            roleName: currentUserRoleMeta.roleName,
            roleColor: currentUserRoleMeta.roleColor,
            position: currentUser.position || undefined,
            avatar: currentUser.avatar || undefined,
            joinedAt: new Date().toISOString(),
          });
          // Re-sync full state cleanly after reconnect
          void refreshRoomData();
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          setConnectionStatus('reconnecting');
        } else if (status === 'CLOSED') {
          setConnectionStatus('idle');
        }
      });

    channelRef.current = channel;

    return () => {
      void supabase.removeChannel(channel);
      if (channelRef.current === channel) {
        channelRef.current = null;
      }
    };
  }, [
    isJoined,
    currentUser?.id,
    currentUser?.name,
    currentUser?.position,
    currentUser?.avatar,
    currentUserRoleMeta.roleId,
    currentUserRoleMeta.roleName,
    currentUserRoleMeta.roleColor,
    refreshRoomData,
    syncPlayerToRoomState,
  ]);

  // Leave room automatically if user logs out
  useEffect(() => {
    if (!currentUser && isJoined) {
      setIsJoined(false);
    }
  }, [currentUser, isJoined]);

  const broadcastPlayerSync = useCallback((state: ChatRoomPlayerState | null) => {
    if (!channelRef.current || !state) return;
    void channelRef.current.send({
      type: 'broadcast',
      event: 'player:sync',
      payload: { state },
    });
  }, []);

  const joinRoom = useCallback(async () => {
    if (!currentUser || !canViewLounge) return;
    if (!isSupabaseConfigured) {
      setConnectionStatus('unconfigured');
      return;
    }
    setIsJoined(true);
    setUnreadCount(0);
    await refreshRoomData();
  }, [currentUser, canViewLounge, refreshRoomData]);

  const leaveRoom = useCallback(() => {
    setIsJoined(false);
    setShowVideoPip(false);
    setUnreadCount(0);
  }, []);

  const loadOlderMessages = useCallback(async () => {
    if (isLoadingOlder || !hasMoreMessages || messages.length === 0) return;
    setIsLoadingOlder(true);
    try {
      const oldest = messages[0];
      const older = await fetchOlderChatMessages(oldest.created_at, 50);
      setHasMoreMessages(older.length >= 50);
      if (older.length > 0) {
        setMessages((prev) => {
          const existingIds = new Set(prev.map((m) => m.id));
          const uniqueOlder = older.filter((m) => !existingIds.has(m.id));
          return [...uniqueOlder, ...prev];
        });
      }
    } catch (err: any) {
      onShowToast?.('error', 'โหลดข้อความเก่าไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      setIsLoadingOlder(false);
    }
  }, [hasMoreMessages, isLoadingOlder, messages, onShowToast]);

  const sendMessage = useCallback(
    async (params: {
      content: string;
      imageFile?: File | null;
      replyTo?: ChatLoungeMessage | null;
    }) => {
      if (!currentUser || !canViewLounge) return;
      const cleanText = params.content.trim();
      if (!cleanText && !params.imageFile) return;

      let uploadedImageUrl: string | null = null;
      if (params.imageFile) {
        const uploaded = await uploadChatImageToDrive(params.imageFile, currentUser.name);
        uploadedImageUrl = uploaded.thumbnailUrl || uploaded.webViewLink || null;
      }

      const replyPreview = params.replyTo
        ? `${params.replyTo.sender_name}: ${
            params.replyTo.content || (params.replyTo.image_url ? '[รูปภาพ]' : '')
          }`.slice(0, 120)
        : null;

      const inserted = await insertChatMessage({
        sender_id: currentUser.id,
        sender_name: currentUser.name,
        sender_role_id: currentUserRoleMeta.roleId,
        sender_role_name: currentUserRoleMeta.roleName,
        sender_role_color: currentUserRoleMeta.roleColor,
        sender_avatar: currentUser.avatar || null,
        content: cleanText,
        image_url: uploadedImageUrl,
        reply_to_id: params.replyTo?.id || null,
        reply_preview: replyPreview,
      });

      setMessages((prev) => mergeUniqueMessages(prev, inserted));

      // Publish realtime notification for @mentions immediately, or regular chat messages with 15s anti-spam throttle
      const isMentionAll = /@(all|everyone|ทุกคน)\b|@(ทุกคน)/i.test(cleanText);
      const mentionTargetUserIds: string[] = [];
      if (!isMentionAll && cleanText.includes('@') && staffList.length > 0) {
        const lowerText = cleanText.toLowerCase();
        for (const member of staffList) {
          if (!member?.id || member.id === currentUser.id) continue;
          const nameClean = String(member.name || '').trim().toLowerCase();
          const firstToken = nameClean.split(/\s+/)[0] || '';
          const usernameClean = String(member.username || '').trim().toLowerCase();
          if (
            (nameClean && lowerText.includes(`@${nameClean}`)) ||
            (firstToken.length >= 2 && lowerText.includes(`@${firstToken}`)) ||
            (usernameClean && lowerText.includes(`@${usernameClean}`))
          ) {
            mentionTargetUserIds.push(member.id);
          }
        }
      }

      const nowMs = Date.now();
      const shouldEmitChatNotif =
        isMentionAll ||
        mentionTargetUserIds.length > 0 ||
        nowMs - lastRegularChatNotifRef.current >= 15_000;

      if (shouldEmitChatNotif) {
        if (!isMentionAll && mentionTargetUserIds.length === 0) {
          lastRegularChatNotifRef.current = nowMs;
        }
        void publishNotificationToSupabase(
          buildChatNotificationPayload({
            messageId: inserted.id,
            senderId: currentUser.id,
            senderName: currentUser.name,
            content: cleanText,
            hasImage: Boolean(uploadedImageUrl),
            isMentionAll,
            mentionTargetUserIds,
          })
        );
      }
    },
    [currentUser, canViewLounge, currentUserRoleMeta, staffList]
  );

  const togglePinMessage = useCallback(
    async (message: ChatLoungeMessage) => {
      if (!canModerateChat) {
        onShowToast?.('error', 'ไม่มีสิทธิ์ดำเนินการ', 'เฉพาะแอดมินและหัวหน้างานเท่านั้นที่ปักหมุดข้อความได้');
        return;
      }
      const updated = await updateMessagePinState(message.id, !message.is_pinned);
      setMessages((prev) => mergeUniqueMessages(prev, updated));
      setPinnedMessages((prev) => {
        const rest = prev.filter((m) => m.id !== updated.id);
        return updated.is_pinned ? [updated, ...rest].slice(0, 5) : rest;
      });
      if (updated.is_pinned && currentUser) {
        void publishNotificationToSupabase(
          buildChatNotificationPayload({
            messageId: updated.id,
            senderId: currentUser.id,
            senderName: currentUser.name,
            content: updated.content || '',
            hasImage: Boolean(updated.image_url),
            isPinned: true,
          })
        );
      }
    },
    [canModerateChat, currentUser, onShowToast]
  );

  const deleteMessage = useCallback(
    async (message: ChatLoungeMessage) => {
      const isSelf = currentUser && message.sender_id === currentUser.id;
      if (!canModerateChat && !isSelf) {
        onShowToast?.('error', 'ไม่มีสิทธิ์ลบข้อความ', 'คุณสามารถลบได้เฉพาะข้อความของตนเองเท่านั้น');
        return;
      }
      const updated = await softDeleteChatMessage(message.id);
      setMessages((prev) => mergeUniqueMessages(prev, updated));
      setPinnedMessages((prev) => prev.filter((m) => m.id !== updated.id));
    },
    [canModerateChat, currentUser, onShowToast]
  );

  const notifyTyping = useCallback(() => {
    if (!currentUser || !channelRef.current) return;
    const now = Date.now();
    if (now - lastTypingEmitRef.current < 2000) return;
    lastTypingEmitRef.current = now;
    void channelRef.current.send({
      type: 'broadcast',
      event: 'typing',
      payload: { userId: currentUser.id, name: currentUser.name },
    });
  }, [currentUser]);

  const requestYouTubeTrack = useCallback(
    async (urlOrIdOrMeta: string | YouTubeTrackMeta) => {
      if (!currentUser) return;
      if (!canRequestMusic && !canControlMusic) {
        throw new Error('ตำแหน่งของคุณยังไม่มีสิทธิ์ขอเพลงเข้าคิว');
      }

      let meta: YouTubeTrackMeta;
      if (typeof urlOrIdOrMeta === 'string') {
        const videoId = extractYouTubeVideoId(urlOrIdOrMeta);
        if (!videoId) {
          throw new Error('กรุณาวางลิงก์ YouTube ที่ถูกต้อง เช่น https://www.youtube.com/watch?v=... หรือพิมพ์ชื่อเพลงเพื่อค้นหา');
        }
        meta = await fetchYouTubeTrackMetadata(videoId);
      } else {
        const validId = extractYouTubeVideoId(urlOrIdOrMeta.videoId);
        if (!validId) {
          throw new Error('รหัสวิดีโอ YouTube ไม่ถูกต้อง');
        }
        meta = {
          videoId: validId,
          title: String(urlOrIdOrMeta.title || `YouTube (${validId})`).trim().slice(0, 220),
          authorName: String(urlOrIdOrMeta.authorName || '').trim().slice(0, 120),
          thumbnailUrl:
            urlOrIdOrMeta.thumbnailUrl || `https://i.ytimg.com/vi/${validId}/hqdefault.jpg`,
        };
      }

      const hasCurrentTrack = Boolean(roomStateRef.current?.current_video_id);
      const serverNowIso = new Date(getServerNowMs()).toISOString();

      const { item, nextRoomState } = await enqueueYouTubeTrack({
        meta,
        requestedById: currentUser.id,
        requestedByName: currentUser.name,
        startImmediately: !hasCurrentTrack,
        serverNowIso,
      });

      setQueue((prev) => {
        if (prev.some((q) => q.id === item.id)) return prev;
        return [...prev, item];
      });

      if (nextRoomState) {
        setRoomState(nextRoomState);
        broadcastPlayerSync(nextRoomState);
      }

      onShowToast?.(
        'success',
        hasCurrentTrack ? 'เพิ่มเพลงเข้าคิวแล้ว' : 'เริ่มเปิดเพลงแล้ว',
        meta.title
      );
    },
    [
      currentUser,
      canRequestMusic,
      canControlMusic,
      getServerNowMs,
      broadcastPlayerSync,
      onShowToast,
    ]
  );

  const togglePlayPause = useCallback(async () => {
    if (!currentUser || !canControlMusic) {
      onShowToast?.('error', 'ไม่มีสิทธิ์ควบคุมเพลง', 'เฉพาะแอดมินและหัวหน้างานเท่านั้นที่สั่งเล่น/พักเพลงทั้งห้องได้');
      return;
    }

    const latest = roomStateRef.current;
    if (!latest?.current_video_id) {
      // If idle but queue has songs, start the first queued track
      const nextState = await advanceToNextQueuedTrack({
        previousQueueId: null,
        markPreviousAs: 'played',
        updatedBy: currentUser.name,
        serverNowIso: new Date(getServerNowMs()).toISOString(),
      });
      if (nextState) {
        setRoomState(nextState);
        broadcastPlayerSync(nextState);
      }
      return;
    }

    if (latest.is_playing) {
      const elapsed = computeExpectedSeconds(latest);
      const updated = await upsertRoomPlayerState({
        ...latest,
        is_playing: false,
        started_at: null,
        paused_at_seconds: elapsed,
        updated_by: currentUser.name,
      });
      setRoomState(updated);
      broadcastPlayerSync(updated);
    } else {
      const resumedFrom = Math.max(0, Number(latest.paused_at_seconds || 0));
      const adjustedStartIso = new Date(getServerNowMs() - resumedFrom * 1000).toISOString();
      const updated = await upsertRoomPlayerState({
        ...latest,
        is_playing: true,
        started_at: adjustedStartIso,
        paused_at_seconds: resumedFrom,
        updated_by: currentUser.name,
      });
      setRoomState(updated);
      broadcastPlayerSync(updated);
    }
  }, [
    currentUser,
    canControlMusic,
    computeExpectedSeconds,
    getServerNowMs,
    broadcastPlayerSync,
    onShowToast,
  ]);

  const skipTrack = useCallback(async () => {
    if (!currentUser || !canControlMusic) {
      onShowToast?.('error', 'ไม่มีสิทธิ์ควบคุมเพลง', 'เฉพาะแอดมินและหัวหน้างานเท่านั้นที่ข้ามเพลงได้');
      return;
    }
    const latest = roomStateRef.current;
    const nextState = await advanceToNextQueuedTrack({
      previousQueueId: latest?.current_queue_id || null,
      markPreviousAs: 'skipped',
      updatedBy: currentUser.name,
      serverNowIso: new Date(getServerNowMs()).toISOString(),
    });
    if (nextState) {
      setRoomState(nextState);
      broadcastPlayerSync(nextState);
    }
  }, [currentUser, canControlMusic, getServerNowMs, broadcastPlayerSync, onShowToast]);

  const playQueueItemNow = useCallback(
    async (item: ChatMusicQueueItem) => {
      if (!currentUser || !canControlMusic) {
        onShowToast?.('error', 'ไม่มีสิทธิ์ควบคุมเพลง', 'เฉพาะแอดมินและหัวหน้างานเท่านั้นที่สลับเพลงได้');
        return;
      }
      const nextState = await jumpToQueuedTrack({
        targetTrack: item,
        previousQueueId: roomStateRef.current?.current_queue_id || null,
        updatedBy: currentUser.name,
        serverNowIso: new Date(getServerNowMs()).toISOString(),
      });
      setRoomState(nextState);
      broadcastPlayerSync(nextState);
    },
    [currentUser, canControlMusic, getServerNowMs, broadcastPlayerSync, onShowToast]
  );

  const removeQueueItem = useCallback(
    async (item: ChatMusicQueueItem) => {
      const isSelf = currentUser && item.requested_by_id === currentUser.id;
      if (!canControlMusic && !isSelf) {
        onShowToast?.('error', 'ไม่มีสิทธิ์ลบคิวเพลง', 'คุณสามารถลบได้เฉพาะเพลงที่ตนเองขอเท่านั้น');
        return;
      }
      if (item.id === roomStateRef.current?.current_queue_id) {
        if (!canControlMusic) return;
        await skipTrack();
        return;
      }
      await removeQueueTrack(item.id);
      setQueue((prev) => prev.filter((q) => q.id !== item.id));
    },
    [canControlMusic, currentUser, onShowToast, skipTrack]
  );

  const clearQueue = useCallback(async () => {
    if (!canControlMusic) {
      onShowToast?.('error', 'ไม่มีสิทธิ์ล้างคิวเพลง', 'เฉพาะแอดมินและหัวหน้างานเท่านั้นที่ล้างคิวเพลงได้');
      return;
    }
    await clearWaitingMusicQueue();
    setQueue((prev) => prev.filter((q) => q.status === 'playing'));
  }, [canControlMusic, onShowToast]);

  const seekToSeconds = useCallback(
    async (seconds: number) => {
      if (!currentUser || !canControlMusic) return;
      const latest = roomStateRef.current;
      if (!latest?.current_video_id) return;
      const clamped = Math.max(0, Math.floor(seconds));
      const adjustedStartIso = latest.is_playing
        ? new Date(getServerNowMs() - clamped * 1000).toISOString()
        : null;

      const updated = await upsertRoomPlayerState({
        ...latest,
        started_at: adjustedStartIso,
        paused_at_seconds: clamped,
        updated_by: currentUser.name,
      });
      setRoomState(updated);
      broadcastPlayerSync(updated);
      syncPlayerToRoomState(updated, true);
    },
    [currentUser, canControlMusic, getServerNowMs, broadcastPlayerSync, syncPlayerToRoomState]
  );

  const setVolume = useCallback((vol: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(vol)));
    setVolumeState(clamped);
    if (clamped > 0) setIsMuted(false);
    try {
      localStorage.setItem(VOLUME_STORAGE_KEY, String(clamped));
    } catch {
      // ignore
    }
  }, []);

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => !prev);
  }, []);

  const resumeBlockedAudio = useCallback(() => {
    const player = ytPlayerRef.current;
    if (!player) return;
    try {
      player.unMute?.();
      player.setVolume?.(volume);
      player.playVideo?.();
      setIsMuted(false);
      setPlayerBlockedAutoplay(false);
    } catch {
      // ignore
    }
  }, [volume]);

  const contextValue = useMemo<ChatLoungeContextValue>(
    () => ({
      isSupabaseConfigured,
      isJoined,
      isViewingChatTab,
      connectionStatus,
      schemaMissing,
      errorMessage,
      messages,
      pinnedMessages,
      hasMoreMessages,
      isLoadingInitial,
      isLoadingOlder,
      queue,
      roomState,
      onlineMembers,
      typingUsers,
      unreadCount,
      canViewLounge,
      canRequestMusic,
      canControlMusic,
      canModerateChat,
      volume,
      isMuted,
      showVideoPip,
      currentTimeSec,
      durationSec,
      isPlayerReady,
      playerBlockedAutoplay,
      joinRoom,
      leaveRoom,
      refreshRoomData,
      loadOlderMessages,
      sendMessage,
      togglePinMessage,
      deleteMessage,
      notifyTyping,
      requestYouTubeTrack,
      togglePlayPause,
      skipTrack,
      playQueueItemNow,
      removeQueueItem,
      clearQueue,
      seekToSeconds,
      setVolume,
      toggleMute,
      setShowVideoPip,
      resumeBlockedAudio,
    }),
    [
      isJoined,
      isViewingChatTab,
      connectionStatus,
      schemaMissing,
      errorMessage,
      messages,
      pinnedMessages,
      hasMoreMessages,
      isLoadingInitial,
      isLoadingOlder,
      queue,
      roomState,
      onlineMembers,
      typingUsers,
      unreadCount,
      canViewLounge,
      canRequestMusic,
      canControlMusic,
      canModerateChat,
      volume,
      isMuted,
      showVideoPip,
      currentTimeSec,
      durationSec,
      isPlayerReady,
      playerBlockedAutoplay,
      joinRoom,
      leaveRoom,
      refreshRoomData,
      loadOlderMessages,
      sendMessage,
      togglePinMessage,
      deleteMessage,
      notifyTyping,
      requestYouTubeTrack,
      togglePlayPause,
      skipTrack,
      playQueueItemNow,
      removeQueueItem,
      clearQueue,
      seekToSeconds,
      setVolume,
      toggleMute,
      resumeBlockedAudio,
    ]
  );

  return (
    <ChatLoungeContext.Provider value={contextValue}>
      {children}

      {/* Persistent non-reparented YouTube IFrame container — never reloads when switching tabs */}
      {isJoined && (
        <div
          className={
            showVideoPip && roomState?.current_video_id
              ? 'fixed bottom-20 right-4 sm:right-6 z-40 w-[300px] sm:w-[340px] rounded-xl overflow-hidden bg-[#0F172A] border border-slate-700 shadow-2xl transition-opacity duration-200'
              : 'fixed -bottom-10 -right-10 w-1 h-1 opacity-0 pointer-events-none overflow-hidden'
          }
          aria-hidden={!showVideoPip}
        >
          {showVideoPip && roomState?.current_video_id && (
            <div className="flex items-center justify-between gap-2 px-3 py-2 bg-[#0F172A] border-b border-slate-800 text-white">
              <div className="flex items-center gap-2 min-w-0">
                <Tv className="w-3.5 h-3.5 text-[#3B82F6] shrink-0" />
                <span className="text-xs font-medium truncate">
                  {roomState.current_title || 'กำลังเล่นวิดีโอ'}
                </span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={toggleMute}
                  className="p-1 text-slate-300 hover:text-white rounded-md cursor-pointer"
                  title={isMuted ? 'เปิดเสียง' : 'ปิดเสียง'}
                >
                  {isMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => setShowVideoPip(false)}
                  className="p-1 text-slate-300 hover:text-white rounded-md cursor-pointer"
                  title="ย่อหน้าต่างวิดีโอ (เพลงยังเล่นต่อ)"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
          <div className={showVideoPip && roomState?.current_video_id ? 'w-full aspect-video bg-black' : 'w-1 h-1'}>
            <div ref={playerContainerRef} className="w-full h-full" />
          </div>
        </div>
      )}
    </ChatLoungeContext.Provider>
  );
};

export function useChatLounge(): ChatLoungeContextValue {
  const ctx = useContext(ChatLoungeContext);
  if (!ctx) {
    throw new Error('useChatLounge must be used inside ChatLoungeProvider');
  }
  return ctx;
}
