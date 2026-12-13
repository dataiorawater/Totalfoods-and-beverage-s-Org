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
  ChatRoom,
  ChatRoomCategory,
  ChatRoomPlayerState,
  DEFAULT_MAIN_CHAT_ROOM,
  YouTubeTrackMeta,
  advanceToNextQueuedTrack,
  archivePublicChatRoom,
  clearWaitingMusicQueue,
  createPublicChatRoom,
  enqueueYouTubeTrack,
  extractYouTubeVideoId,
  fetchAccessibleChatRooms,
  fetchActiveMusicQueue,
  fetchInitialChatMessages,
  fetchOlderChatMessages,
  fetchPinnedChatMessages,
  fetchRoomPlayerState,
  fetchYouTubeTrackMetadata,
  getDmPartnerId,
  getOrCreateDmRoom,
  insertChatMessage,
  isDmRoomId,
  isMultiRoomSchemaUpgradeNeededError,
  isSupabaseMissingTableError,
  isUserAllowedInRoom,
  jumpToQueuedTrack,
  removeQueueTrack,
  sanitizeParticipantToken,
  softDeleteChatMessage,
  touchChatRoomLastMessage,
  updateMessagePinState,
  upsertRoomPlayerState,
} from '../services/chatLoungeService';
import { VoiceMeetingEngine, VoiceParticipant } from '../services/voiceMeetingEngine';
import { uploadChatImageToDrive } from '../services/googleDrive';
import { fetchAuthoritativeServerTime } from '../utils/dailySession';
import { publishNotificationToSupabase } from '../services/notificationService';
import { triggerWebPushDelivery } from '../services/webPushService';
import { buildChatNotificationPayload } from '../utils/realtimeNotifications';
import { GripHorizontal, Maximize2, Minimize2, X, Tv, Volume2, VolumeX } from 'lucide-react';

declare global {
  interface Window {
    YT?: any;
    onYouTubeIframeAPIReady?: () => void;
  }
}

const VOLUME_STORAGE_KEY = 'iora_chat_lounge_volume';
const DM_SOUND_STORAGE_KEY = 'iora_dm_sound_enabled';
const FLOATING_DM_HEADS_STORAGE_PREFIX = 'iora_floating_dm_heads_v1_';
const FLOATING_DM_OPEN_STORAGE_PREFIX = 'iora_floating_dm_open_v1_';
const DM_PREVIEW_DURATION_MS = 5000;
const MAX_FLOATING_DM_HEADS = 6;
const MAX_OPEN_FLOATING_DM_DESKTOP = 3;

export interface FloatingDmPreview {
  roomId: string;
  messageId: string;
  senderId: string;
  senderName: string;
  senderAvatar?: string | null;
  text: string;
  createdAt: number;
  expiresAt: number;
}

function playDmBubbleChime(): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const playTone = (freq: number, startOffset: number, duration: number, peakGain: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(peakGain, now + startOffset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.02);
    };

    // Gentle friendly 2-note Messenger-like pop chime (softer & distinct from job alerts)
    playTone(659.25, 0, 0.11, 0.065);
    playTone(880.0, 0.085, 0.14, 0.075);

    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 450);
  } catch {
    // Ignore browser autoplay restrictions before first gesture
  }
}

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
  roomId: string;
  expiresAt: number;
}

export interface ExtendedPresenceMember extends ChatPresenceMember {
  activeRoomId?: string;
  voiceRoomId?: string | null;
}

interface ChatLoungeContextValue {
  isSupabaseConfigured: boolean;
  isJoined: boolean;
  isViewingChatTab: boolean;
  connectionStatus: ChatConnectionStatus;
  schemaMissing: boolean;
  multiRoomSchemaNeeded: boolean;
  errorMessage: string | null;
  // Multi-room & DM state
  rooms: ChatRoom[];
  publicRooms: ChatRoom[];
  dmRooms: ChatRoom[];
  activeRoomId: string;
  activeRoom: ChatRoom;
  unreadByRoom: Record<string, number>;
  staffDirectory: StaffUser[];
  // Active room feed
  messages: ChatLoungeMessage[];
  pinnedMessages: ChatLoungeMessage[];
  hasMoreMessages: boolean;
  isLoadingInitial: boolean;
  isLoadingOlder: boolean;
  // Music & presence
  queue: ChatMusicQueueItem[];
  roomState: ChatRoomPlayerState | null;
  onlineMembers: ExtendedPresenceMember[];
  voiceOccupancyByRoom: Record<string, ExtendedPresenceMember[]>;
  typingUsers: ChatTypingUser[];
  unreadCount: number;
  // Real-time voice meeting state
  voiceRoomId: string | null;
  voiceRoomName: string | null;
  voiceStatus: 'idle' | 'connecting' | 'connected' | 'error';
  voiceError: string | null;
  voiceParticipants: VoiceParticipant[];
  isVoiceMuted: boolean;
  isVoiceDeafened: boolean;
  voiceAudioBlocked: boolean;
  // Permissions
  canViewLounge: boolean;
  canUseVoice: boolean;
  canRequestMusic: boolean;
  canControlMusic: boolean;
  canModerateChat: boolean;
  canCreateRooms: boolean;
  // Personal audio & video state
  volume: number;
  isMuted: boolean;
  showVideoPip: boolean;
  currentTimeSec: number;
  durationSec: number;
  isPlayerReady: boolean;
  playerBlockedAutoplay: boolean;
  // Floating Messenger DM state (bottom-right Chat Heads + 5s preview + floating windows)
  floatingDmHeads: string[];
  openFloatingDmIds: string[];
  dmMessagesByRoom: Record<string, ChatLoungeMessage[]>;
  dmLoadingByRoom: Record<string, boolean>;
  dmPreviews: Record<string, FloatingDmPreview>;
  totalDmUnreadCount: number;
  dmSoundEnabled: boolean;
  // Actions
  joinRoom: () => Promise<void>;
  leaveRoom: () => void;
  refreshRoomData: () => Promise<void>;
  selectRoom: (roomId: string) => Promise<void>;
  createRoom: (params: {
    name: string;
    description?: string;
    category?: Exclude<ChatRoomCategory, 'dm'>;
  }) => Promise<ChatRoom>;
  deleteRoom: (roomId: string) => Promise<void>;
  openDirectMessage: (target: { userId: string; name: string }) => Promise<ChatRoom>;
  openFloatingDm: (roomId: string) => Promise<void>;
  minimizeFloatingDm: (roomId: string) => void;
  closeFloatingDm: (roomId: string) => void;
  dismissDmPreview: (roomId: string) => void;
  startFloatingDmWithUser: (target: { userId: string; name: string }) => Promise<ChatRoom>;
  sendFloatingDmMessage: (
    roomId: string,
    params: { content: string; imageFile?: File | null }
  ) => Promise<void>;
  toggleDmSound: () => void;
  loadOlderMessages: () => Promise<void>;
  sendMessage: (params: {
    content: string;
    imageFile?: File | null;
    replyTo?: ChatLoungeMessage | null;
  }) => Promise<void>;
  togglePinMessage: (message: ChatLoungeMessage) => Promise<void>;
  deleteMessage: (message: ChatLoungeMessage) => Promise<void>;
  notifyTyping: () => void;
  // Voice actions
  joinVoiceRoom: (targetRoomId?: string) => Promise<void>;
  leaveVoiceRoom: () => Promise<void>;
  toggleVoiceMute: () => void;
  toggleVoiceDeafen: () => void;
  unlockVoiceAudio: () => Promise<void>;
  // Music actions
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

function upsertRoomList(prev: ChatRoom[], incoming: ChatRoom): ChatRoom[] {
  if (incoming.is_archived) {
    return prev.filter((r) => r.id !== incoming.id);
  }
  const idx = prev.findIndex((r) => r.id === incoming.id);
  if (idx >= 0) {
    const next = [...prev];
    next[idx] = incoming;
    return next;
  }
  return [incoming, ...prev];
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
  const [multiRoomSchemaNeeded, setMultiRoomSchemaNeeded] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [rooms, setRooms] = useState<ChatRoom[]>([DEFAULT_MAIN_CHAT_ROOM]);
  const [activeRoomId, setActiveRoomId] = useState<string>(CHAT_LOUNGE_ROOM_ID);
  const [unreadByRoom, setUnreadByRoom] = useState<Record<string, number>>({});

  const [messages, setMessages] = useState<ChatLoungeMessage[]>([]);
  const [pinnedMessages, setPinnedMessages] = useState<ChatLoungeMessage[]>([]);
  const [hasMoreMessages, setHasMoreMessages] = useState(false);
  const [isLoadingInitial, setIsLoadingInitial] = useState(false);
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);

  const [queue, setQueue] = useState<ChatMusicQueueItem[]>([]);
  const [roomState, setRoomState] = useState<ChatRoomPlayerState | null>(null);
  const [onlineMembers, setOnlineMembers] = useState<ExtendedPresenceMember[]>([]);
  const [typingUsers, setTypingUsers] = useState<ChatTypingUser[]>([]);

  // Voice meeting state
  const [voiceRoomId, setVoiceRoomId] = useState<string | null>(null);
  const [voiceStatus, setVoiceStatus] = useState<'idle' | 'connecting' | 'connected' | 'error'>('idle');
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [voiceParticipants, setVoiceParticipants] = useState<VoiceParticipant[]>([]);
  const [isVoiceMuted, setIsVoiceMuted] = useState(false);
  const [isVoiceDeafened, setIsVoiceDeafened] = useState(false);
  const [voiceAudioBlocked, setVoiceAudioBlocked] = useState(false);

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
  const [pipPos, setPipPos] = useState<{ x: number; y: number } | null>(null);
  const [pipSize, setPipSize] = useState<'compact' | 'normal'>('normal');
  const [isDraggingPip, setIsDraggingPip] = useState(false);
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [durationSec, setDurationSec] = useState(0);
  const [isPlayerReady, setIsPlayerReady] = useState(false);
  const [playerBlockedAutoplay, setPlayerBlockedAutoplay] = useState(false);

  // Floating Messenger DM state
  const [floatingDmHeads, setFloatingDmHeads] = useState<string[]>([]);
  const [openFloatingDmIds, setOpenFloatingDmIds] = useState<string[]>([]);
  const [dmMessagesByRoom, setDmMessagesByRoom] = useState<Record<string, ChatLoungeMessage[]>>({});
  const [dmLoadingByRoom, setDmLoadingByRoom] = useState<Record<string, boolean>>({});
  const [dmPreviews, setDmPreviews] = useState<Record<string, FloatingDmPreview>>({});
  const [dmSoundEnabled, setDmSoundEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(DM_SOUND_STORAGE_KEY);
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });

  const serverOffsetMsRef = useRef<number>(0);
  const channelRef = useRef<RealtimeChannel | null>(null);
  const bgDmChannelRef = useRef<RealtimeChannel | null>(null);
  const voiceEngineRef = useRef<VoiceMeetingEngine | null>(null);
  const playerContainerRef = useRef<HTMLDivElement | null>(null);
  const pipContainerRef = useRef<HTMLDivElement | null>(null);
  const pipDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);
  const ytPlayerRef = useRef<any>(null);
  const loadedVideoIdRef = useRef<string | null>(null);
  const lastTypingEmitRef = useRef<number>(0);
  const lastRegularChatNotifRef = useRef<number>(0);
  const advancingQueueIdRef = useRef<string | null>(null);
  const roomLoadSeqRef = useRef<number>(0);
  const dmPreviewTimersRef = useRef<Record<string, number>>({});

  const roomStateRef = useRef<ChatRoomPlayerState | null>(null);
  const isViewingChatTabRef = useRef<boolean>(isViewingChatTab);
  const isJoinedRef = useRef<boolean>(isJoined);
  const activeRoomIdRef = useRef<string>(activeRoomId);
  const voiceRoomIdRef = useRef<string | null>(voiceRoomId);
  const roomsRef = useRef<ChatRoom[]>(rooms);
  const openFloatingDmIdsRef = useRef<string[]>(openFloatingDmIds);
  const dmMessagesByRoomRef = useRef<Record<string, ChatLoungeMessage[]>>(dmMessagesByRoom);
  const dmSoundEnabledRef = useRef<boolean>(dmSoundEnabled);

  roomStateRef.current = roomState;
  isViewingChatTabRef.current = isViewingChatTab;
  isJoinedRef.current = isJoined;
  activeRoomIdRef.current = activeRoomId;
  voiceRoomIdRef.current = voiceRoomId;
  roomsRef.current = rooms;
  openFloatingDmIdsRef.current = openFloatingDmIds;
  dmMessagesByRoomRef.current = dmMessagesByRoom;
  dmSoundEnabledRef.current = dmSoundEnabled;

  const canViewLounge = useMemo(
    () => Boolean(currentUser && hasPermission(currentUser, 'chat_lounge:view', roleList)),
    [currentUser, roleList]
  );
  const canUseVoice = useMemo(
    () => Boolean(currentUser && hasPermission(currentUser, 'chat_lounge:voice', roleList)),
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

  const canCreateRooms = useMemo(
    () => Boolean(currentUser && hasPermission(currentUser, 'chat_lounge:manage_rooms', roleList)),
    [currentUser, roleList]
  );

  const publicRooms = useMemo(() => {
    const list = rooms.filter((r) => r.room_type !== 'dm' && !r.is_archived);
    if (!list.some((r) => r.id === CHAT_LOUNGE_ROOM_ID)) {
      list.unshift(DEFAULT_MAIN_CHAT_ROOM);
    }
    return [...list].sort((a, b) => {
      if (a.id === CHAT_LOUNGE_ROOM_ID) return -1;
      if (b.id === CHAT_LOUNGE_ROOM_ID) return 1;
      return new Date(b.last_message_at).getTime() - new Date(a.last_message_at).getTime();
    });
  }, [rooms]);

  const dmRooms = useMemo(() => {
    if (!currentUser) return [];
    return rooms
      .filter((r) => r.room_type === 'dm' && !r.is_archived && isUserAllowedInRoom(r, currentUser.id))
      .sort((a, b) => new Date(b.last_message_at).getTime() - new Date(a.last_message_at).getTime());
  }, [rooms, currentUser]);

  const activeRoom = useMemo(() => {
    const found = rooms.find((r) => r.id === activeRoomId);
    if (found) return found;
    return DEFAULT_MAIN_CHAT_ROOM;
  }, [rooms, activeRoomId]);

  const voiceRoomName = useMemo(() => {
    if (!voiceRoomId) return null;
    const found = rooms.find((r) => r.id === voiceRoomId);
    if (!found) return voiceRoomId === CHAT_LOUNGE_ROOM_ID ? 'ห้องแชทส่วนกลาง' : 'ห้องประชุมเสียง';
    if (found.room_type === 'dm' && currentUser) {
      const partnerId = getDmPartnerId(found, currentUser.id);
      const partnerName =
        (partnerId && found.dm_participant_names?.[partnerId]) ||
        (partnerId && staffList.find((s) => s.id === partnerId)?.name) ||
        found.name;
      return `โทรส่วนตัว · ${partnerName}`;
    }
    return found.name;
  }, [voiceRoomId, rooms, currentUser, staffList]);

  const voiceOccupancyByRoom = useMemo(() => {
    const map: Record<string, ExtendedPresenceMember[]> = {};
    onlineMembers.forEach((member) => {
      if (member.voiceRoomId) {
        if (!map[member.voiceRoomId]) map[member.voiceRoomId] = [];
        map[member.voiceRoomId].push(member);
      }
    });
    return map;
  }, [onlineMembers]);

  const unreadCount = useMemo(
    () => (Object.values(unreadByRoom) as number[]).reduce((sum, n) => sum + (Number(n) || 0), 0),
    [unreadByRoom]
  );

  const visibleTypingUsers = useMemo(
    () => typingUsers.filter((u) => u.roomId === activeRoomId),
    [typingUsers, activeRoomId]
  );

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

  // Lazily create VoiceMeetingEngine instance once
  const getVoiceEngine = useCallback((): VoiceMeetingEngine => {
    if (!voiceEngineRef.current) {
      voiceEngineRef.current = new VoiceMeetingEngine({
        onParticipantsChange: (participants) => {
          setVoiceParticipants(participants);
        },
        onStatusChange: (status, err) => {
          setVoiceStatus(status);
          setVoiceError(err || null);
        },
        onAudioBlockedChange: (blocked) => {
          setVoiceAudioBlocked(blocked);
        },
      });
    }
    return voiceEngineRef.current;
  }, []);

  // Cleanup voice engine on unmount
  useEffect(() => {
    return () => {
      if (voiceEngineRef.current) {
        void voiceEngineRef.current.leave();
      }
    };
  }, []);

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

  // Clear unread count for active room when viewing chat tab
  useEffect(() => {
    if (isViewingChatTab) {
      setUnreadByRoom((prev) => {
        if (!prev[activeRoomId]) return prev;
        const next = { ...prev };
        delete next[activeRoomId];
        return next;
      });
    }
  }, [isViewingChatTab, activeRoomId]);

  // Auto-prune expired typing indicators
  useEffect(() => {
    if (typingUsers.length === 0) return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      setTypingUsers((prev) => prev.filter((t) => t.expiresAt > now));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [typingUsers.length]);

  const trackCurrentPresence = useCallback(
    async (overrides?: { activeRoomId?: string; voiceRoomId?: string | null }) => {
      const ch = channelRef.current;
      if (!ch || !currentUser) return;
      try {
        await ch.track({
          userId: currentUser.id,
          name: currentUser.name,
          roleId: currentUserRoleMeta.roleId,
          roleName: currentUserRoleMeta.roleName,
          roleColor: currentUserRoleMeta.roleColor,
          position: currentUser.position || undefined,
          avatar: currentUser.avatar || undefined,
          activeRoomId: overrides?.activeRoomId ?? activeRoomIdRef.current,
          voiceRoomId:
            overrides && 'voiceRoomId' in overrides ? overrides.voiceRoomId : voiceRoomIdRef.current,
          joinedAt: new Date().toISOString(),
        });
      } catch {
        // ignore transient track failure
      }
    },
    [currentUser, currentUserRoleMeta]
  );

  const loadMessagesForRoom = useCallback(async (targetRoomId: string) => {
    const seq = ++roomLoadSeqRef.current;
    setIsLoadingInitial(true);
    try {
      const [fetchedMessages, fetchedPinned] = await Promise.all([
        fetchInitialChatMessages(targetRoomId, 50),
        fetchPinnedChatMessages(targetRoomId),
      ]);
      if (seq !== roomLoadSeqRef.current) return;
      setMessages(fetchedMessages);
      setHasMoreMessages(fetchedMessages.length >= 50);
      setPinnedMessages(fetchedPinned);
    } catch (err: any) {
      if (seq !== roomLoadSeqRef.current) return;
      if (isSupabaseMissingTableError(err)) {
        setSchemaMissing(true);
      } else if (isMultiRoomSchemaUpgradeNeededError(err)) {
        setMultiRoomSchemaNeeded(true);
      }
      throw err;
    } finally {
      if (seq === roomLoadSeqRef.current) {
        setIsLoadingInitial(false);
      }
    }
  }, []);

  const refreshRoomData = useCallback(async () => {
    if (!isSupabaseConfigured) {
      setConnectionStatus('unconfigured');
      return;
    }

    const targetRoomId = activeRoomIdRef.current || CHAT_LOUNGE_ROOM_ID;
    const seq = ++roomLoadSeqRef.current;
    setIsLoadingInitial(true);
    setErrorMessage(null);
    try {
      const [roomsRes, fetchedMessages, fetchedPinned, fetchedState, fetchedQueue] =
        await Promise.all([
          currentUser
            ? fetchAccessibleChatRooms(currentUser.id)
            : Promise.resolve({ rooms: [DEFAULT_MAIN_CHAT_ROOM], multiRoomSupported: false }),
          fetchInitialChatMessages(targetRoomId, 50),
          fetchPinnedChatMessages(targetRoomId),
          fetchRoomPlayerState(),
          fetchActiveMusicQueue(),
        ]);

      if (seq !== roomLoadSeqRef.current) return;

      setSchemaMissing(false);
      setMultiRoomSchemaNeeded(!roomsRes.multiRoomSupported);
      setRooms(roomsRes.rooms);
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
      if (seq === roomLoadSeqRef.current) {
        setIsLoadingInitial(false);
      }
    }
  }, [currentUser]);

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

  // Create persistent YouTube IFrame Player once user joins the lounge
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

  useEffect(() => {
    if (isJoined && isPlayerReady) {
      syncPlayerToRoomState(roomState, false);
    }
  }, [isJoined, isPlayerReady, roomState, syncPlayerToRoomState]);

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

          if (latest.is_playing && (ytState === -1 || ytState === 5) && tickCount >= 4) {
            setPlayerBlockedAutoplay(true);
          } else if (ytState === 1) {
            setPlayerBlockedAutoplay(false);
          }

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

  // Subscribe to Supabase Realtime (Presence + Multi-room Postgres Changes + Broadcast) while joined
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
        const state = channel.presenceState<ExtendedPresenceMember>();
        const deduped = new Map<string, ExtendedPresenceMember>();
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
          table: 'chat_rooms',
        },
        (payload) => {
          if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
            const room = payload.new as ChatRoom;
            if (!room?.id) return;
            if (!isUserAllowedInRoom(room, currentUser.id)) {
              setRooms((prev) => prev.filter((r) => r.id !== room.id));
              return;
            }
            setMultiRoomSchemaNeeded(false);
            setRooms((prev) => upsertRoomList(prev, room));
          } else if (payload.eventType === 'DELETE') {
            const oldRoom = payload.old as { id?: string };
            if (oldRoom?.id && oldRoom.id !== CHAT_LOUNGE_ROOM_ID) {
              setRooms((prev) => prev.filter((r) => r.id !== oldRoom.id));
              if (activeRoomIdRef.current === oldRoom.id) {
                setActiveRoomId(CHAT_LOUNGE_ROOM_ID);
                void loadMessagesForRoom(CHAT_LOUNGE_ROOM_ID).catch(() => {});
              }
            }
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'chat_messages',
        },
        (payload) => {
          if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
            const record = payload.new as ChatLoungeMessage;
            if (!record?.id || !record.room_id) return;

            // Enforce DM privacy on client stream
            const isDm = isDmRoomId(record.room_id);
            if (isDm) {
              const myToken = sanitizeParticipantToken(currentUser.id);
              const parts = record.room_id.slice(3).split('__');
              if (!parts.includes(myToken)) return;
            }

            if (record.room_id === activeRoomIdRef.current) {
              setMessages((prev) => mergeUniqueMessages(prev, record));
              setPinnedMessages((prev) => {
                const without = prev.filter((m) => m.id !== record.id);
                if (record.is_pinned && !record.is_deleted) {
                  return [record, ...without].slice(0, 5);
                }
                return without;
              });
            }

            // Keep floating DM message cache live when updated or inserted
            if (isDm && dmMessagesByRoomRef.current[record.room_id]) {
              setDmMessagesByRoom((prev) => {
                const existing = prev[record.room_id];
                if (!existing) return prev;
                return {
                  ...prev,
                  [record.room_id]: mergeUniqueMessages(existing, record),
                };
              });
            }

            if (payload.eventType === 'INSERT') {
              const previewText =
                record.content?.trim() || (record.image_url ? '[ส่งรูปภาพ]' : '');
              setRooms((prev) => {
                const exists = prev.some((r) => r.id === record.room_id);
                if (!exists) {
                  // A brand-new DM or room received a message -> pull room list
                  void fetchAccessibleChatRooms(currentUser.id)
                    .then((res) => setRooms(res.rooms))
                    .catch(() => {});
                  return prev;
                }
                return prev.map((r) =>
                  r.id === record.room_id
                    ? {
                        ...r,
                        last_message_at: record.created_at,
                        last_message_preview: previewText.slice(0, 120),
                      }
                    : r
                );
              });

              const isLookingInFullLounge =
                isViewingChatTabRef.current && record.room_id === activeRoomIdRef.current;
              const isLookingInFloatingDm =
                isDm &&
                !isViewingChatTabRef.current &&
                openFloatingDmIdsRef.current.includes(record.room_id);

              if (record.sender_id !== currentUser.id && !isLookingInFullLounge && !isLookingInFloatingDm) {
                setUnreadByRoom((prev) => ({
                  ...prev,
                  [record.room_id]: (prev[record.room_id] || 0) + 1,
                }));

                if (isDm && !isViewingChatTabRef.current) {
                  triggerIncomingDmChatHead(record);
                }
              }
            }
          } else if (payload.eventType === 'DELETE') {
            const oldRec = payload.old as { id?: string; room_id?: string };
            if (oldRec?.id && (!oldRec.room_id || oldRec.room_id === activeRoomIdRef.current)) {
              setMessages((prev) => prev.filter((m) => m.id !== oldRec.id));
              setPinnedMessages((prev) => prev.filter((m) => m.id !== oldRec.id));
            }
            if (oldRec?.id && oldRec.room_id && dmMessagesByRoomRef.current[oldRec.room_id]) {
              setDmMessagesByRoom((prev) => ({
                ...prev,
                [oldRec.room_id!]: (prev[oldRec.room_id!] || []).filter((m) => m.id !== oldRec.id),
              }));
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
        const roomId = String(payload.roomId || CHAT_LOUNGE_ROOM_ID);
        const expiresAt = Date.now() + 3500;
        setTypingUsers((prev) => {
          const rest = prev.filter((u) => !(u.userId === payload.userId && u.roomId === roomId));
          return [
            ...rest,
            { userId: payload.userId, name: String(payload.name || ''), roomId, expiresAt },
          ];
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
            activeRoomId: activeRoomIdRef.current,
            voiceRoomId: voiceRoomIdRef.current,
            joinedAt: new Date().toISOString(),
          });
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
    loadMessagesForRoom,
  ]);

  // Leave lounge & voice automatically if user logs out
  useEffect(() => {
    if (!currentUser && isJoined) {
      if (voiceEngineRef.current) {
        void voiceEngineRef.current.leave();
      }
      setVoiceRoomId(null);
      setIsJoined(false);
    }
  }, [currentUser, isJoined]);

  // Helper: Show incoming DM as a circular Chat Head + 5-second message preview (never auto-pops full window)
  const dismissDmPreview = useCallback((roomId: string) => {
    const existingTimer = dmPreviewTimersRef.current[roomId];
    if (existingTimer) {
      window.clearTimeout(existingTimer);
      delete dmPreviewTimersRef.current[roomId];
    }
    setDmPreviews((prev) => {
      if (!prev[roomId]) return prev;
      const next = { ...prev };
      delete next[roomId];
      return next;
    });
  }, []);

  const triggerIncomingDmChatHead = useCallback(
    (record: ChatLoungeMessage) => {
      const roomId = record.room_id;
      const now = Date.now();
      const previewText =
        record.content?.trim() || (record.image_url ? 'ส่งรูปภาพใหม่' : 'ส่งข้อความใหม่');

      setFloatingDmHeads((prev) => {
        const without = prev.filter((id) => id !== roomId);
        return [roomId, ...without].slice(0, MAX_FLOATING_DM_HEADS);
      });

      const existingTimer = dmPreviewTimersRef.current[roomId];
      if (existingTimer) {
        window.clearTimeout(existingTimer);
      }

      setDmPreviews((prev) => ({
        ...prev,
        [roomId]: {
          roomId,
          messageId: record.id,
          senderId: record.sender_id,
          senderName: record.sender_name || 'เพื่อนร่วมงาน',
          senderAvatar: record.sender_avatar || null,
          text: previewText.slice(0, 140),
          createdAt: now,
          expiresAt: now + DM_PREVIEW_DURATION_MS,
        },
      }));

      dmPreviewTimersRef.current[roomId] = window.setTimeout(() => {
        delete dmPreviewTimersRef.current[roomId];
        setDmPreviews((prev) => {
          if (!prev[roomId]) return prev;
          const next = { ...prev };
          delete next[roomId];
          return next;
        });
      }, DM_PREVIEW_DURATION_MS);

      if (dmSoundEnabledRef.current) {
        playDmBubbleChime();
      }
    },
    []
  );

  // Restore saved Chat Heads / open windows when switching logged-in user, and clean timers on unmount
  useEffect(() => {
    (Object.values(dmPreviewTimersRef.current) as number[]).forEach((t) => window.clearTimeout(t));
    dmPreviewTimersRef.current = {};
    setDmPreviews({});
    setDmMessagesByRoom({});
    setDmLoadingByRoom({});

    if (!currentUser?.id || !canViewLounge) {
      setFloatingDmHeads([]);
      setOpenFloatingDmIds([]);
      return;
    }

    try {
      const savedHeadsRaw = localStorage.getItem(`${FLOATING_DM_HEADS_STORAGE_PREFIX}${currentUser.id}`);
      const parsedHeads = savedHeadsRaw ? JSON.parse(savedHeadsRaw) : [];
      const validHeads = Array.isArray(parsedHeads)
        ? parsedHeads.filter((id): id is string => typeof id === 'string' && isDmRoomId(id)).slice(0, MAX_FLOATING_DM_HEADS)
        : [];
      setFloatingDmHeads(validHeads);

      const savedOpenRaw = localStorage.getItem(`${FLOATING_DM_OPEN_STORAGE_PREFIX}${currentUser.id}`);
      const parsedOpen = savedOpenRaw ? JSON.parse(savedOpenRaw) : [];
      const isMobileViewport = typeof window !== 'undefined' && window.innerWidth < 640;
      const validOpen = isMobileViewport
        ? []
        : Array.isArray(parsedOpen)
          ? parsedOpen
              .filter((id): id is string => typeof id === 'string' && isDmRoomId(id))
              .slice(0, MAX_OPEN_FLOATING_DM_DESKTOP)
          : [];
      setOpenFloatingDmIds(validOpen);
    } catch {
      setFloatingDmHeads([]);
      setOpenFloatingDmIds([]);
    }
  }, [currentUser?.id, canViewLounge]);

  // Persist floating DM heads & open windows per user
  useEffect(() => {
    if (!currentUser?.id || !canViewLounge) return;
    try {
      localStorage.setItem(
        `${FLOATING_DM_HEADS_STORAGE_PREFIX}${currentUser.id}`,
        JSON.stringify(floatingDmHeads)
      );
      localStorage.setItem(
        `${FLOATING_DM_OPEN_STORAGE_PREFIX}${currentUser.id}`,
        JSON.stringify(openFloatingDmIds)
      );
    } catch {
      // ignore quota errors
    }
  }, [currentUser?.id, canViewLounge, floatingDmHeads, openFloatingDmIds]);

  // Cleanup preview timers on unmount
  useEffect(() => {
    return () => {
      (Object.values(dmPreviewTimersRef.current) as number[]).forEach((t) => window.clearTimeout(t));
      dmPreviewTimersRef.current = {};
    };
  }, []);

  // Load DM messages automatically for any restored open floating windows
  useEffect(() => {
    if (!currentUser?.id || !canViewLounge || !isSupabaseConfigured) return;
    openFloatingDmIds.forEach((roomId) => {
      if (dmMessagesByRoomRef.current[roomId]) return;
      setDmLoadingByRoom((prev) => (prev[roomId] ? prev : { ...prev, [roomId]: true }));
      void fetchInitialChatMessages(roomId, 40)
        .then((msgs) => {
          setDmMessagesByRoom((prev) => ({ ...prev, [roomId]: msgs }));
        })
        .catch(() => {})
        .finally(() => {
          setDmLoadingByRoom((prev) => ({ ...prev, [roomId]: false }));
        });
    });
  }, [currentUser?.id, canViewLounge, openFloatingDmIds]);

  // Lightweight Background DM Listener — receives 1-on-1 DMs immediately after login even before entering Chat Lounge
  useEffect(() => {
    if (!currentUser?.id || !canViewLounge || !isSupabaseConfigured || isJoined) {
      if (bgDmChannelRef.current) {
        const supabase = getSupabaseClient();
        if (supabase) {
          void supabase.removeChannel(bgDmChannelRef.current);
        }
        bgDmChannelRef.current = null;
      }
      return;
    }

    const supabase = getSupabaseClient();
    if (!supabase) return;

    let cancelled = false;
    void fetchAccessibleChatRooms(currentUser.id)
      .then((res) => {
        if (!cancelled) {
          setRooms(res.rooms);
        }
      })
      .catch(() => {});

    const bgChannel = supabase.channel(`chat_dm_bg:${currentUser.id}`);
    bgChannel
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'chat_rooms',
        },
        (payload) => {
          if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
            const room = payload.new as ChatRoom;
            if (!room?.id || !isDmRoomId(room.id)) return;
            if (!isUserAllowedInRoom(room, currentUser.id)) return;
            setRooms((prev) => upsertRoomList(prev, room));
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'chat_messages',
        },
        (payload) => {
          if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
            const record = payload.new as ChatLoungeMessage;
            if (!record?.id || !record.room_id || !isDmRoomId(record.room_id)) return;

            const myToken = sanitizeParticipantToken(currentUser.id);
            const parts = record.room_id.slice(3).split('__');
            if (!parts.includes(myToken)) return;

            if (dmMessagesByRoomRef.current[record.room_id]) {
              setDmMessagesByRoom((prev) => {
                const existing = prev[record.room_id];
                if (!existing) return prev;
                return {
                  ...prev,
                  [record.room_id]: mergeUniqueMessages(existing, record),
                };
              });
            }

            if (payload.eventType === 'INSERT') {
              const previewText =
                record.content?.trim() || (record.image_url ? '[ส่งรูปภาพ]' : '');
              setRooms((prev) => {
                const exists = prev.some((r) => r.id === record.room_id);
                if (!exists) {
                  void fetchAccessibleChatRooms(currentUser.id)
                    .then((res) => setRooms(res.rooms))
                    .catch(() => {});
                  return prev;
                }
                return prev.map((r) =>
                  r.id === record.room_id
                    ? {
                        ...r,
                        last_message_at: record.created_at,
                        last_message_preview: previewText.slice(0, 120),
                      }
                    : r
                );
              });

              const isOpenNow = openFloatingDmIdsRef.current.includes(record.room_id);
              if (record.sender_id !== currentUser.id && !isOpenNow) {
                setUnreadByRoom((prev) => ({
                  ...prev,
                  [record.room_id]: (prev[record.room_id] || 0) + 1,
                }));
                triggerIncomingDmChatHead(record);
              }
            }
          } else if (payload.eventType === 'DELETE') {
            const oldRec = payload.old as { id?: string; room_id?: string };
            if (oldRec?.id && oldRec.room_id && dmMessagesByRoomRef.current[oldRec.room_id]) {
              setDmMessagesByRoom((prev) => ({
                ...prev,
                [oldRec.room_id!]: (prev[oldRec.room_id!] || []).filter((m) => m.id !== oldRec.id),
              }));
            }
          }
        }
      )
      .subscribe();

    bgDmChannelRef.current = bgChannel;

    return () => {
      cancelled = true;
      void supabase.removeChannel(bgChannel);
      if (bgDmChannelRef.current === bgChannel) {
        bgDmChannelRef.current = null;
      }
    };
  }, [currentUser?.id, canViewLounge, isJoined, triggerIncomingDmChatHead]);

  // Clamp draggable YouTube Video PiP inside viewport whenever window resizes
  useEffect(() => {
    const handleResize = () => {
      setPipPos((prev) => {
        if (!prev) return prev;
        const rect = pipContainerRef.current?.getBoundingClientRect();
        const w = rect?.width || 320;
        const h = rect?.height || 220;
        const maxX = Math.max(8, window.innerWidth - w - 8);
        const maxY = Math.max(8, window.innerHeight - h - 8);
        return {
          x: Math.min(Math.max(8, prev.x), maxX),
          y: Math.min(Math.max(8, prev.y), maxY),
        };
      });
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const handlePipDragStart = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement)?.closest('button')) return;
    const container = pipContainerRef.current;
    if (!container) return;

    e.preventDefault();
    const rect = container.getBoundingClientRect();
    const startOriginX = rect.left;
    const startOriginY = rect.top;

    pipDragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: startOriginX,
      originY: startOriginY,
    };
    setPipPos({ x: startOriginX, y: startOriginY });
    setIsDraggingPip(true);

    const onPointerMove = (moveEvent: PointerEvent) => {
      const drag = pipDragRef.current;
      if (!drag || moveEvent.pointerId !== drag.pointerId) return;
      const curRect = pipContainerRef.current?.getBoundingClientRect();
      const w = curRect?.width || rect.width || 320;
      const h = curRect?.height || rect.height || 220;
      const nextX = drag.originX + (moveEvent.clientX - drag.startX);
      const nextY = drag.originY + (moveEvent.clientY - drag.startY);
      const maxX = Math.max(8, window.innerWidth - w - 8);
      const maxY = Math.max(8, window.innerHeight - h - 8);
      setPipPos({
        x: Math.min(Math.max(8, nextX), maxX),
        y: Math.min(Math.max(8, nextY), maxY),
      });
    };

    const onPointerEnd = (endEvent: PointerEvent) => {
      if (pipDragRef.current && endEvent.pointerId !== pipDragRef.current.pointerId) return;
      pipDragRef.current = null;
      setIsDraggingPip(false);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerEnd);
      window.removeEventListener('pointercancel', onPointerEnd);
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerEnd);
    window.addEventListener('pointercancel', onPointerEnd);
  }, []);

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
    setUnreadByRoom((prev) => {
      const target = activeRoomIdRef.current;
      if (!prev[target]) return prev;
      const next = { ...prev };
      delete next[target];
      return next;
    });
    await refreshRoomData();
  }, [currentUser, canViewLounge, refreshRoomData]);

  const leaveVoiceRoom = useCallback(async () => {
    if (voiceEngineRef.current) {
      await voiceEngineRef.current.leave();
    }
    setVoiceRoomId(null);
    setVoiceStatus('idle');
    setVoiceError(null);
    setVoiceParticipants([]);
    setIsVoiceMuted(false);
    setIsVoiceDeafened(false);
    setVoiceAudioBlocked(false);
    await trackCurrentPresence({ voiceRoomId: null });
  }, [trackCurrentPresence]);

  const leaveRoom = useCallback(() => {
    if (voiceEngineRef.current) {
      void voiceEngineRef.current.leave();
    }
    setVoiceRoomId(null);
    setVoiceStatus('idle');
    setVoiceError(null);
    setVoiceParticipants([]);
    setIsVoiceMuted(false);
    setIsVoiceDeafened(false);
    setVoiceAudioBlocked(false);
    setIsJoined(false);
    setShowVideoPip(false);
    setUnreadByRoom((prev) => {
      const next: Record<string, number> = {};
      Object.entries(prev).forEach(([k, v]) => {
        const count = Number(v) || 0;
        if (isDmRoomId(k) && count > 0) next[k] = count;
      });
      return next;
    });
  }, []);

  const selectRoom = useCallback(
    async (roomId: string) => {
      if (!currentUser) return;
      const target = roomsRef.current.find((r) => r.id === roomId);
      if (target && !isUserAllowedInRoom(target, currentUser.id)) {
        onShowToast?.('error', 'ไม่มีสิทธิ์เข้าห้องนี้', 'ห้องนี้เป็นแชทส่วนตัวของผู้อื่น');
        return;
      }

      setActiveRoomId(roomId);
      dismissDmPreview(roomId);
      setUnreadByRoom((prev) => {
        if (!prev[roomId]) return prev;
        const next = { ...prev };
        delete next[roomId];
        return next;
      });
      void trackCurrentPresence({ activeRoomId: roomId });

      try {
        await loadMessagesForRoom(roomId);
      } catch (err: any) {
        onShowToast?.('error', 'โหลดข้อความในห้องไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
      }
    },
    [currentUser, dismissDmPreview, loadMessagesForRoom, onShowToast, trackCurrentPresence]
  );

  const openFloatingDm = useCallback(
    async (roomId: string) => {
      if (!currentUser || !canViewLounge || !isDmRoomId(roomId)) return;

      dismissDmPreview(roomId);
      setUnreadByRoom((prev) => {
        if (!prev[roomId]) return prev;
        const next = { ...prev };
        delete next[roomId];
        return next;
      });

      setFloatingDmHeads((prev) => {
        const without = prev.filter((id) => id !== roomId);
        return [roomId, ...without].slice(0, MAX_FLOATING_DM_HEADS);
      });

      const isMobileViewport = typeof window !== 'undefined' && window.innerWidth < 640;
      const maxOpen = isMobileViewport ? 1 : MAX_OPEN_FLOATING_DM_DESKTOP;

      setOpenFloatingDmIds((prev) => {
        const without = prev.filter((id) => id !== roomId);
        return [roomId, ...without].slice(0, maxOpen);
      });

      if (!dmMessagesByRoomRef.current[roomId] && isSupabaseConfigured) {
        setDmLoadingByRoom((prev) => ({ ...prev, [roomId]: true }));
        try {
          const initialMsgs = await fetchInitialChatMessages(roomId, 40);
          setDmMessagesByRoom((prev) => ({ ...prev, [roomId]: initialMsgs }));
        } catch (err: any) {
          onShowToast?.('error', 'โหลดข้อความแชทส่วนตัวไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
        } finally {
          setDmLoadingByRoom((prev) => ({ ...prev, [roomId]: false }));
        }
      }
    },
    [currentUser, canViewLounge, dismissDmPreview, onShowToast]
  );

  const minimizeFloatingDm = useCallback((roomId: string) => {
    setOpenFloatingDmIds((prev) => prev.filter((id) => id !== roomId));
  }, []);

  const closeFloatingDm = useCallback(
    (roomId: string) => {
      dismissDmPreview(roomId);
      setOpenFloatingDmIds((prev) => prev.filter((id) => id !== roomId));
      setFloatingDmHeads((prev) => prev.filter((id) => id !== roomId));
    },
    [dismissDmPreview]
  );

  const startFloatingDmWithUser = useCallback(
    async (target: { userId: string; name: string }): Promise<ChatRoom> => {
      if (!currentUser) throw new Error('กรุณาเข้าสู่ระบบก่อน');
      if (target.userId === currentUser.id) {
        throw new Error('ไม่สามารถทักแชทส่วนตัวหาตนเองได้');
      }

      const dmRoom = await getOrCreateDmRoom({
        myUserId: currentUser.id,
        myUserName: currentUser.name,
        myRoleId: currentUserRoleMeta.roleId,
        partnerUserId: target.userId,
        partnerUserName: target.name,
      });
      setMultiRoomSchemaNeeded(false);
      setRooms((prev) => upsertRoomList(prev, dmRoom));
      await openFloatingDm(dmRoom.id);
      return dmRoom;
    },
    [currentUser, currentUserRoleMeta.roleId, openFloatingDm]
  );

  const sendFloatingDmMessage = useCallback(
    async (roomId: string, params: { content: string; imageFile?: File | null }) => {
      if (!currentUser || !canViewLounge || !isDmRoomId(roomId)) return;
      const cleanText = params.content.trim();
      if (!cleanText && !params.imageFile) return;

      let uploadedImageUrl: string | null = null;
      if (params.imageFile) {
        const uploaded = await uploadChatImageToDrive(params.imageFile, currentUser.name);
        uploadedImageUrl = uploaded.thumbnailUrl || uploaded.webViewLink || null;
      }

      const inserted = await insertChatMessage({
        room_id: roomId,
        sender_id: currentUser.id,
        sender_name: currentUser.name,
        sender_role_id: currentUserRoleMeta.roleId,
        sender_role_name: currentUserRoleMeta.roleName,
        sender_role_color: currentUserRoleMeta.roleColor,
        sender_avatar: currentUser.avatar || null,
        content: cleanText,
        image_url: uploadedImageUrl,
        reply_to_id: null,
        reply_preview: null,
      });

      setDmMessagesByRoom((prev) => ({
        ...prev,
        [roomId]: mergeUniqueMessages(prev[roomId] || [], inserted),
      }));

      if (activeRoomIdRef.current === roomId) {
        setMessages((prev) => mergeUniqueMessages(prev, inserted));
      }

      const previewText = cleanText || (uploadedImageUrl ? '[รูปภาพ]' : '');
      const currentRoomObj = roomsRef.current.find((r) => r.id === roomId);
      setRooms((prev) =>
        prev.map((r) =>
          r.id === roomId
            ? {
                ...r,
                last_message_at: inserted.created_at,
                last_message_preview: previewText.slice(0, 120),
              }
            : r
        )
      );
      void touchChatRoomLastMessage(roomId, previewText);

      // Deliver lock-screen / background Web Push directly to recipient without cluttering the top notification bell
      let partnerId = currentRoomObj ? getDmPartnerId(currentRoomObj, currentUser.id) : null;
      if (!partnerId && isDmRoomId(roomId)) {
        const myToken = sanitizeParticipantToken(currentUser.id);
        const otherToken = roomId
          .slice(3)
          .split('__')
          .find((token) => token && token !== myToken);
        if (otherToken) {
          const matchedStaff = staffList.find(
            (s) => s?.id && s.id !== currentUser.id && sanitizeParticipantToken(s.id) === otherToken
          );
          if (matchedStaff?.id) partnerId = matchedStaff.id;
        }
      }
      if (partnerId) {
        void triggerWebPushDelivery(
          buildChatNotificationPayload({
            messageId: inserted.id,
            senderId: currentUser.id,
            senderName: currentUser.name,
            content: cleanText,
            hasImage: Boolean(uploadedImageUrl),
            isDirectMessage: true,
            dmTargetUserId: partnerId,
            roomId,
            roomName: currentRoomObj?.name,
          })
        );
      }
    },
    [currentUser, canViewLounge, currentUserRoleMeta, staffList]
  );

  const toggleDmSound = useCallback(() => {
    setDmSoundEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(DM_SOUND_STORAGE_KEY, String(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const totalDmUnreadCount = useMemo(
    () =>
      Object.entries(unreadByRoom).reduce(
        (sum, [roomId, count]) => (isDmRoomId(roomId) ? sum + (Number(count) || 0) : sum),
        0
      ),
    [unreadByRoom]
  );

  const createRoom = useCallback(
    async (params: {
      name: string;
      description?: string;
      category?: Exclude<ChatRoomCategory, 'dm'>;
    }): Promise<ChatRoom> => {
      if (!currentUser || !canCreateRooms) {
        throw new Error('คุณไม่มีสิทธิ์สร้างหรือจัดการห้องแชทใหม่ กรุณาติดต่อผู้ดูแลระบบ');
      }

      try {
        const created = await createPublicChatRoom({
          name: params.name,
          description: params.description,
          category: params.category || 'general',
          createdById: currentUser.id,
          createdByName: currentUser.name,
          createdByRoleId: currentUserRoleMeta.roleId,
          hasManageRoomPermission: canCreateRooms,
        });
        setMultiRoomSchemaNeeded(false);
        setRooms((prev) => upsertRoomList(prev, created));
        setActiveRoomId(created.id);
        setMessages([]);
        setPinnedMessages([]);
        setHasMoreMessages(false);
        void trackCurrentPresence({ activeRoomId: created.id });
        onShowToast?.('success', 'สร้างห้องแชทใหม่แล้ว', `ห้อง "${created.name}" พร้อมให้ทุกคนเข้าร่วมแล้ว`);
        return created;
      } catch (err: any) {
        if (isMultiRoomSchemaUpgradeNeededError(err)) {
          setMultiRoomSchemaNeeded(true);
          throw new Error(
            'ยังไม่ได้อัปเดตสคริปต์ SQL สำหรับระบบหลายห้องใน Supabase — กรุณากดคัดลอก SQL ด้านบนแล้วรันใน Supabase SQL Editor 1 ครั้ง'
          );
        }
        throw err;
      }
    },
    [currentUser, canCreateRooms, currentUserRoleMeta.roleId, onShowToast, trackCurrentPresence]
  );

  const deleteRoom = useCallback(
    async (roomId: string) => {
      if (!currentUser || !canCreateRooms) {
        onShowToast?.('error', 'ไม่มีสิทธิ์ลบห้อง', 'คุณไม่มีสิทธิ์ลบห้องแชท กรุณาติดต่อผู้ดูแลระบบ');
        return;
      }
      if (roomId === CHAT_LOUNGE_ROOM_ID) return;

      await archivePublicChatRoom(roomId);
      setRooms((prev) => prev.filter((r) => r.id !== roomId));
      if (voiceRoomIdRef.current === roomId) {
        await leaveVoiceRoom();
      }
      if (activeRoomIdRef.current === roomId) {
        await selectRoom(CHAT_LOUNGE_ROOM_ID);
      }
      onShowToast?.('success', 'ปิดห้องแชทเรียบร้อย', 'ย้ายกลับไปยังห้องแชทส่วนกลางแล้ว');
    },
    [currentUser, canCreateRooms, leaveVoiceRoom, selectRoom, onShowToast]
  );

  const openDirectMessage = useCallback(
    async (target: { userId: string; name: string }): Promise<ChatRoom> => {
      if (!currentUser) throw new Error('กรุณาเข้าสู่ระบบก่อน');
      if (target.userId === currentUser.id) {
        throw new Error('ไม่สามารถทักแชทส่วนตัวหาตนเองได้');
      }

      try {
        const dmRoom = await getOrCreateDmRoom({
          myUserId: currentUser.id,
          myUserName: currentUser.name,
          myRoleId: currentUserRoleMeta.roleId,
          partnerUserId: target.userId,
          partnerUserName: target.name,
        });
        setMultiRoomSchemaNeeded(false);
        setRooms((prev) => upsertRoomList(prev, dmRoom));
        setActiveRoomId(dmRoom.id);
        setUnreadByRoom((prev) => {
          if (!prev[dmRoom.id]) return prev;
          const next = { ...prev };
          delete next[dmRoom.id];
          return next;
        });
        void trackCurrentPresence({ activeRoomId: dmRoom.id });
        await loadMessagesForRoom(dmRoom.id);
        return dmRoom;
      } catch (err: any) {
        if (isMultiRoomSchemaUpgradeNeededError(err)) {
          setMultiRoomSchemaNeeded(true);
          throw new Error(
            'ยังไม่ได้อัปเดตสคริปต์ SQL สำหรับระบบแชทส่วนตัวใน Supabase — กรุณากดคัดลอก SQL แล้วรันใน Supabase SQL Editor 1 ครั้ง'
          );
        }
        throw err;
      }
    },
    [currentUser, currentUserRoleMeta.roleId, loadMessagesForRoom, trackCurrentPresence]
  );

  const joinVoiceRoom = useCallback(
    async (targetRoomId?: string) => {
      if (!currentUser || !canViewLounge) return;
      if (!canUseVoice) {
        onShowToast?.('error', 'ไม่มีสิทธิ์ใช้งานประชุมเสียง', 'บัญชีของคุณยังไม่ได้เปิดสิทธิ์เข้าร่วมห้องประชุมคุยด้วยเสียง');
        return;
      }
      const roomToJoin = targetRoomId || activeRoomIdRef.current || CHAT_LOUNGE_ROOM_ID;
      const engine = getVoiceEngine();

      try {
        await engine.join(roomToJoin, {
          userId: currentUser.id,
          name: currentUser.name,
          roleName: currentUserRoleMeta.roleName,
          roleColor: currentUserRoleMeta.roleColor,
          avatar: currentUser.avatar || undefined,
        });
        setVoiceRoomId(roomToJoin);
        setIsVoiceMuted(false);
        setIsVoiceDeafened(false);
        await trackCurrentPresence({ voiceRoomId: roomToJoin });

        // Auto-mute personal YouTube music while in a voice meeting so voices stay crisp
        if (roomStateRef.current?.is_playing && !isMuted) {
          setIsMuted(true);
          onShowToast?.(
            'info',
            'เข้าร่วมห้องประชุมเสียงแล้ว',
            'ปิดเสียงเพลงพื้นหลังให้ชั่วคราวเพื่อให้ได้ยินเสียงประชุมชัดเจน (เปิดคืนได้ทุกเมื่อ)'
          );
        } else {
          onShowToast?.('success', 'เข้าร่วมคุยด้วยเสียงแล้ว', 'ไมโครโฟนของคุณพร้อมสนทนาแบบเรียลไทม์');
        }
      } catch (err: any) {
        onShowToast?.(
          'error',
          'ไม่สามารถเข้าร่วมห้องเสียงได้',
          err?.message || 'กรุณาตรวจสอบสิทธิ์ไมโครโฟนในเบราว์เซอร์'
        );
      }
    },
    [currentUser, canViewLounge, canUseVoice, currentUserRoleMeta, getVoiceEngine, trackCurrentPresence, isMuted, onShowToast]
  );

  const toggleVoiceMute = useCallback(() => {
    if (!voiceEngineRef.current || !voiceRoomIdRef.current) return;
    const nextMuted = !isVoiceMuted;
    setIsVoiceMuted(nextMuted);
    voiceEngineRef.current.setMuted(nextMuted);
  }, [isVoiceMuted]);

  const toggleVoiceDeafen = useCallback(() => {
    if (!voiceEngineRef.current || !voiceRoomIdRef.current) return;
    const nextDeafened = !isVoiceDeafened;
    setIsVoiceDeafened(nextDeafened);
    if (nextDeafened) {
      setIsVoiceMuted(true);
    }
    voiceEngineRef.current.setDeafened(nextDeafened);
  }, [isVoiceDeafened]);

  const unlockVoiceAudio = useCallback(async () => {
    if (!voiceEngineRef.current) return;
    await voiceEngineRef.current.unlockAudioPlayback();
  }, []);

  const loadOlderMessages = useCallback(async () => {
    if (isLoadingOlder || !hasMoreMessages || messages.length === 0) return;
    setIsLoadingOlder(true);
    try {
      const oldest = messages[0];
      const older = await fetchOlderChatMessages(oldest.created_at, activeRoomIdRef.current, 50);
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

      const targetRoomId = activeRoomIdRef.current || CHAT_LOUNGE_ROOM_ID;
      const currentRoomObj =
        roomsRef.current.find((r) => r.id === targetRoomId) || DEFAULT_MAIN_CHAT_ROOM;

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

      let inserted: ChatLoungeMessage;
      try {
        inserted = await insertChatMessage({
          room_id: targetRoomId,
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
      } catch (err: any) {
        if (targetRoomId !== CHAT_LOUNGE_ROOM_ID && isMultiRoomSchemaUpgradeNeededError(err)) {
          setMultiRoomSchemaNeeded(true);
          throw new Error(
            'กรุณารันสคริปต์ SQL อัปเดตตารางห้องแชทบน Supabase ก่อนส่งข้อความในห้องใหม่หรือแชทส่วนตัว'
          );
        }
        throw err;
      }

      setMessages((prev) => mergeUniqueMessages(prev, inserted));
      const previewText = cleanText || (uploadedImageUrl ? '[รูปภาพ]' : '');
      void touchChatRoomLastMessage(targetRoomId, previewText);

      // Private 1-on-1 DMs are delivered via Floating Messenger Chat Heads in-app (never top bell),
      // while still firing direct Web Push so locked screens / background devices are notified immediately.
      if (currentRoomObj.room_type === 'dm') {
        if (dmMessagesByRoomRef.current[targetRoomId]) {
          setDmMessagesByRoom((prev) => ({
            ...prev,
            [targetRoomId]: mergeUniqueMessages(prev[targetRoomId] || [], inserted),
          }));
        }
        let partnerId = getDmPartnerId(currentRoomObj, currentUser.id);
        if (!partnerId && isDmRoomId(targetRoomId)) {
          const myToken = sanitizeParticipantToken(currentUser.id);
          const otherToken = targetRoomId
            .slice(3)
            .split('__')
            .find((token) => token && token !== myToken);
          if (otherToken) {
            const matchedStaff = staffList.find(
              (s) => s?.id && s.id !== currentUser.id && sanitizeParticipantToken(s.id) === otherToken
            );
            if (matchedStaff?.id) partnerId = matchedStaff.id;
          }
        }
        if (partnerId) {
          void triggerWebPushDelivery(
            buildChatNotificationPayload({
              messageId: inserted.id,
              senderId: currentUser.id,
              senderName: currentUser.name,
              content: cleanText,
              hasImage: Boolean(uploadedImageUrl),
              isDirectMessage: true,
              dmTargetUserId: partnerId,
              roomId: targetRoomId,
              roomName: currentRoomObj.name,
            })
          );
        }
        return;
      }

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
            roomId: targetRoomId,
            roomName: currentRoomObj.name,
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
      const targetRoomId = message.room_id || activeRoomIdRef.current;
      const currentRoomObj =
        roomsRef.current.find((r) => r.id === targetRoomId) || DEFAULT_MAIN_CHAT_ROOM;

      const updated = await updateMessagePinState(message.id, !message.is_pinned, targetRoomId);
      setMessages((prev) => mergeUniqueMessages(prev, updated));
      setPinnedMessages((prev) => {
        const rest = prev.filter((m) => m.id !== updated.id);
        return updated.is_pinned ? [updated, ...rest].slice(0, 5) : rest;
      });
      if (updated.is_pinned && currentUser && currentRoomObj.room_type !== 'dm') {
        void publishNotificationToSupabase(
          buildChatNotificationPayload({
            messageId: updated.id,
            senderId: currentUser.id,
            senderName: currentUser.name,
            content: updated.content || '',
            hasImage: Boolean(updated.image_url),
            isPinned: true,
            roomId: targetRoomId,
            roomName: currentRoomObj.name,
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
      const updated = await softDeleteChatMessage(
        message.id,
        message.room_id || activeRoomIdRef.current
      );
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
      payload: {
        userId: currentUser.id,
        name: currentUser.name,
        roomId: activeRoomIdRef.current,
      },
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
      multiRoomSchemaNeeded,
      errorMessage,
      rooms,
      publicRooms,
      dmRooms,
      activeRoomId,
      activeRoom,
      unreadByRoom,
      staffDirectory: staffList,
      messages,
      pinnedMessages,
      hasMoreMessages,
      isLoadingInitial,
      isLoadingOlder,
      queue,
      roomState,
      onlineMembers,
      voiceOccupancyByRoom,
      typingUsers: visibleTypingUsers,
      unreadCount,
      voiceRoomId,
      voiceRoomName,
      voiceStatus,
      voiceError,
      voiceParticipants,
      isVoiceMuted,
      isVoiceDeafened,
      voiceAudioBlocked,
      canViewLounge,
      canUseVoice,
      canRequestMusic,
      canControlMusic,
      canModerateChat,
      canCreateRooms,
      volume,
      isMuted,
      showVideoPip,
      currentTimeSec,
      durationSec,
      isPlayerReady,
      playerBlockedAutoplay,
      floatingDmHeads,
      openFloatingDmIds,
      dmMessagesByRoom,
      dmLoadingByRoom,
      dmPreviews,
      totalDmUnreadCount,
      dmSoundEnabled,
      joinRoom,
      leaveRoom,
      refreshRoomData,
      selectRoom,
      createRoom,
      deleteRoom,
      openDirectMessage,
      openFloatingDm,
      minimizeFloatingDm,
      closeFloatingDm,
      dismissDmPreview,
      startFloatingDmWithUser,
      sendFloatingDmMessage,
      toggleDmSound,
      loadOlderMessages,
      sendMessage,
      togglePinMessage,
      deleteMessage,
      notifyTyping,
      joinVoiceRoom,
      leaveVoiceRoom,
      toggleVoiceMute,
      toggleVoiceDeafen,
      unlockVoiceAudio,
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
      multiRoomSchemaNeeded,
      errorMessage,
      rooms,
      publicRooms,
      dmRooms,
      activeRoomId,
      activeRoom,
      unreadByRoom,
      staffList,
      messages,
      pinnedMessages,
      hasMoreMessages,
      isLoadingInitial,
      isLoadingOlder,
      queue,
      roomState,
      onlineMembers,
      voiceOccupancyByRoom,
      visibleTypingUsers,
      unreadCount,
      voiceRoomId,
      voiceRoomName,
      voiceStatus,
      voiceError,
      voiceParticipants,
      isVoiceMuted,
      isVoiceDeafened,
      voiceAudioBlocked,
      canViewLounge,
      canUseVoice,
      canRequestMusic,
      canControlMusic,
      canModerateChat,
      canCreateRooms,
      volume,
      isMuted,
      showVideoPip,
      currentTimeSec,
      durationSec,
      isPlayerReady,
      playerBlockedAutoplay,
      floatingDmHeads,
      openFloatingDmIds,
      dmMessagesByRoom,
      dmLoadingByRoom,
      dmPreviews,
      totalDmUnreadCount,
      dmSoundEnabled,
      joinRoom,
      leaveRoom,
      refreshRoomData,
      selectRoom,
      createRoom,
      deleteRoom,
      openDirectMessage,
      openFloatingDm,
      minimizeFloatingDm,
      closeFloatingDm,
      dismissDmPreview,
      startFloatingDmWithUser,
      sendFloatingDmMessage,
      toggleDmSound,
      loadOlderMessages,
      sendMessage,
      togglePinMessage,
      deleteMessage,
      notifyTyping,
      joinVoiceRoom,
      leaveVoiceRoom,
      toggleVoiceMute,
      toggleVoiceDeafen,
      unlockVoiceAudio,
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

  const isPipVisible = Boolean(showVideoPip && roomState?.current_video_id);

  return (
    <ChatLoungeContext.Provider value={contextValue}>
      {children}

      {/* Persistent non-reparented YouTube IFrame container — freely draggable & never reloads when switching tabs */}
      {isJoined && (
        <div
          ref={pipContainerRef}
          style={
            isPipVisible && pipPos
              ? { left: `${pipPos.x}px`, top: `${pipPos.y}px` }
              : undefined
          }
          className={
            isPipVisible
              ? `fixed ${
                  pipPos ? '' : 'bottom-20 right-4 sm:right-6'
                } z-[3600] ${
                  pipSize === 'compact'
                    ? 'w-[250px] sm:w-[276px]'
                    : 'w-[300px] sm:w-[368px]'
                } rounded-xl overflow-hidden bg-[#0F172A] border ${
                  isDraggingPip ? 'border-[#3B82F6] ring-2 ring-[#3B82F6]/40' : 'border-slate-700'
                } shadow-2xl select-none`
              : 'fixed -bottom-10 -right-10 w-1 h-1 opacity-0 pointer-events-none overflow-hidden'
          }
          aria-hidden={!isPipVisible}
        >
          {isPipVisible && roomState?.current_video_id && (
            <div
              onPointerDown={handlePipDragStart}
              onDoubleClick={() => setPipPos(null)}
              title="ลากเพื่อเลื่อนตำแหน่งหน้าต่างวิดีโอ (ดับเบิลคลิกเพื่อรีเซ็ตมุมเดิม)"
              className="flex items-center justify-between gap-2 px-2.5 py-2 bg-[#0F172A] border-b border-slate-800 text-white cursor-grab active:cursor-grabbing touch-none select-none"
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <GripHorizontal className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <Tv className="w-3.5 h-3.5 text-[#3B82F6] shrink-0" />
                <span className="text-xs font-medium truncate">
                  {roomState.current_title || 'กำลังเล่นวิดีโอ'}
                </span>
              </div>
              <div className="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setPipSize((prev) => (prev === 'normal' ? 'compact' : 'normal'))}
                  className="p-1 text-slate-300 hover:text-white hover:bg-slate-800 rounded-md cursor-pointer transition-colors"
                  title={pipSize === 'normal' ? 'ย่อขนาดจอวิดีโอ' : 'ขยายขนาดจอวิดีโอ'}
                >
                  {pipSize === 'normal' ? (
                    <Minimize2 className="w-3.5 h-3.5" />
                  ) : (
                    <Maximize2 className="w-3.5 h-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={toggleMute}
                  className="p-1 text-slate-300 hover:text-white hover:bg-slate-800 rounded-md cursor-pointer transition-colors"
                  title={isMuted ? 'เปิดเสียง' : 'ปิดเสียง'}
                >
                  {isMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => setShowVideoPip(false)}
                  className="p-1 text-slate-300 hover:text-white hover:bg-slate-800 rounded-md cursor-pointer transition-colors"
                  title="ย่อหน้าต่างวิดีโอ (เพลงยังเล่นต่อ)"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
          <div className={isPipVisible ? 'relative w-full aspect-video bg-black' : 'w-1 h-1'}>
            <div ref={playerContainerRef} className="w-full h-full" />
            {/* Pointer shield while dragging so YouTube iframe never captures pointermove */}
            {isPipVisible && isDraggingPip && (
              <div className="absolute inset-0 z-10 cursor-grabbing bg-transparent" />
            )}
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
