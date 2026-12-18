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
import { formatChatPreviewText } from '../components/ChatEmojiStickerPicker';
import {
  CHAT_LOUNGE_ROOM_ID,
  getSupabaseClient,
  isSupabaseConfigured,
} from '../services/supabaseClient';
import {
  AutoPlayGenreId,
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
  claimPlayingQueueTrack,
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
  getAutoPlayGenrePreset,
  getDmPartnerId,
  getOrCreateDmRoom,
  insertChatMessage,
  isDmRoomId,
  isMultiRoomSchemaUpgradeNeededError,
  isSupabaseMissingTableError,
  isUserAllowedInRoom,
  jumpToQueuedTrack,
  markQueueTrackStatus,
  pickNextAutoPlayTrack,
  removeQueueTrack,
  sanitizeParticipantToken,
  softDeleteChatMessage,
  touchChatRoomLastMessage,
  updateMessagePinState,
  upsertRoomPlayerState,
} from '../services/chatLoungeService';
import {
  ChatAdSpot,
  ChatAdSpotSettings,
  DEFAULT_AD_SPOT_SETTINGS,
  claimAndClearActiveAdSpot,
  deleteChatAdSpot,
  fetchChatAdSpotSettings,
  fetchChatAdSpots,
  isAdSpotSchemaMissingError,
  pickNextEnabledAdSpot,
  updateChatAdSpot,
  uploadAndCreateAdSpot,
  upsertChatAdSpotSettings,
} from '../services/chatAdSpotService';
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
const SHUFFLE_STORAGE_KEY = 'iora_chat_music_shuffle_v1';
const AUTO_PLAY_STORAGE_KEY = 'iora_chat_music_autoplay_v1';
const AUTO_PLAY_GENRE_STORAGE_KEY = 'iora_chat_music_autoplay_genre_v1';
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

export interface IncomingDmCall {
  callId: string;
  roomId: string;
  callerId: string;
  callerName: string;
  callerAvatar?: string | null;
  callerPosition?: string | null;
  receivedAt: number;
}

export interface OutgoingDmCall {
  callId: string;
  roomId: string;
  targetUserId: string;
  targetName: string;
  startedAt: number;
}

function playIncomingCallRingtone(): void {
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
      gain.gain.exponentialRampToValueAtTime(peakGain, now + startOffset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.03);
    };

    // Clear pleasant double-chime ringtone distinct from DM pop chime
    playTone(783.99, 0.0, 0.16, 0.08);
    playTone(1046.5, 0.14, 0.22, 0.09);
    playTone(783.99, 0.45, 0.16, 0.08);
    playTone(1046.5, 0.59, 0.24, 0.09);

    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 1000);
  } catch {
    // Ignore browser autoplay restrictions before first gesture
  }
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
  shuffleEnabled?: boolean;
  shuffleUpdatedAt?: number;
  autoPlayEnabled?: boolean;
  autoPlayGenre?: AutoPlayGenreId;
  autoPlayUpdatedAt?: number;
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
  isShuffleEnabled: boolean;
  isAutoPlayEnabled: boolean;
  autoPlayGenre: AutoPlayGenreId;
  isAutoPlayLoading: boolean;
  // Audio Ad Spots (Supabase Storage + Realtime synced)
  adSpots: ChatAdSpot[];
  adSpotSettings: ChatAdSpotSettings;
  adSpotsSchemaMissing: boolean;
  isUploadingAdSpot: boolean;
  isAdSpotOnAir: boolean;
  activeSpotTimeSec: number;
  activeSpotDurationSec: number;
  previewingSpotId: string | null;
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
  // Private 1-on-1 DM incoming / outgoing call alerts
  incomingDmCall: IncomingDmCall | null;
  outgoingDmCall: OutgoingDmCall | null;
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
  joinVoiceRoom: (targetRoomId?: string, options?: { skipRing?: boolean }) => Promise<void>;
  leaveVoiceRoom: () => Promise<void>;
  toggleVoiceMute: () => void;
  toggleVoiceDeafen: () => void;
  unlockVoiceAudio: () => Promise<void>;
  acceptIncomingDmCall: () => Promise<void>;
  declineIncomingDmCall: () => void;
  // Music actions
  requestYouTubeTrack: (urlOrIdOrMeta: string | YouTubeTrackMeta) => Promise<void>;
  togglePlayPause: () => Promise<void>;
  skipTrack: () => Promise<void>;
  toggleShuffle: () => void;
  toggleAutoPlay: () => Promise<void>;
  setAutoPlayGenre: (genre: AutoPlayGenreId) => void;
  startAutoPlayNow: (genreOverride?: AutoPlayGenreId) => Promise<void>;
  playRandomQueuedTrack: () => Promise<void>;
  // Audio Ad Spot actions
  importAdSpotFile: (file: File, customTitle?: string) => Promise<void>;
  toggleAdSpotItemEnabled: (spot: ChatAdSpot) => Promise<void>;
  renameAdSpot: (spot: ChatAdSpot, nextTitle: string) => Promise<void>;
  reorderAdSpot: (spot: ChatAdSpot, direction: 'up' | 'down') => Promise<void>;
  removeAdSpot: (spot: ChatAdSpot) => Promise<void>;
  updateAdSpotSettings: (
    patch: Partial<Pick<ChatAdSpotSettings, 'is_enabled' | 'every_n_songs' | 'rotation_mode'>>
  ) => Promise<void>;
  playAdSpotNow: (spot: ChatAdSpot) => Promise<void>;
  skipActiveAdSpot: () => Promise<void>;
  togglePreviewAdSpot: (spot: ChatAdSpot) => void;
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
  const [isShuffleEnabled, setIsShuffleEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SHUFFLE_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const isShuffleEnabledRef = useRef<boolean>(isShuffleEnabled);
  const shuffleUpdatedAtRef = useRef<number>(0);
  const [isAutoPlayEnabled, setIsAutoPlayEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem(AUTO_PLAY_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [autoPlayGenre, setAutoPlayGenreState] = useState<AutoPlayGenreId>(() => {
    try {
      const saved = localStorage.getItem(AUTO_PLAY_GENRE_STORAGE_KEY);
      return getAutoPlayGenrePreset(saved).id;
    } catch {
      return 'smart';
    }
  });
  const [isAutoPlayLoading, setIsAutoPlayLoading] = useState<boolean>(false);
  const isAutoPlayEnabledRef = useRef<boolean>(isAutoPlayEnabled);
  const autoPlayGenreRef = useRef<AutoPlayGenreId>(autoPlayGenre);
  const autoPlayUpdatedAtRef = useRef<number>(0);
  const autoPlayInFlightRef = useRef<boolean>(false);
  const runAutoPlayFallbackRef = useRef<
    (opts?: {
      previousVideoId?: string | null;
      previousAuthor?: string | null;
      genreOverride?: AutoPlayGenreId;
      silent?: boolean;
      allowWhenPlaying?: boolean;
    }) => Promise<boolean>
  >(async () => false);

  // Audio Ad Spots state & dedicated HTML5 Audio Engine refs
  const SILENT_WAV_DATA_URI =
    'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

  const buildSpotKey = useCallback(
    (spotId?: string | null, startedAt?: string | null): string | null => {
      if (!spotId || !startedAt) return null;
      const ms = new Date(startedAt).getTime();
      if (Number.isFinite(ms)) {
        return `${spotId}|${Math.floor(ms / 1000)}`;
      }
      return `${spotId}|${startedAt}`;
    },
    []
  );

  const [adSpots, setAdSpots] = useState<ChatAdSpot[]>([]);
  const [adSpotSettings, setAdSpotSettings] = useState<ChatAdSpotSettings>({
    ...DEFAULT_AD_SPOT_SETTINGS,
  });
  const [adSpotsSchemaMissing, setAdSpotsSchemaMissing] = useState(false);
  const [isUploadingAdSpot, setIsUploadingAdSpot] = useState(false);
  const [activeSpotTimeSec, setActiveSpotTimeSec] = useState(0);
  const [activeSpotDurationSec, setActiveSpotDurationSec] = useState(0);
  const [previewingSpotId, setPreviewingSpotId] = useState<string | null>(null);
  const adSpotsRef = useRef<ChatAdSpot[]>([]);
  const adSpotSettingsRef = useRef<ChatAdSpotSettings>({ ...DEFAULT_AD_SPOT_SETTINGS });
  const adSpotsSchemaMissingRef = useRef<boolean>(false);
  const spotAudioRef = useRef<HTMLAudioElement | null>(null);
  const spotAudioUnlockedRef = useRef<boolean>(false);
  const liveSpotAnchorRef = useRef<{ spotKey: string; localStartMs: number } | null>(null);
  const spotRetryCountRef = useRef<Record<string, number>>({});
  const spotBlockedNoticeKeyRef = useRef<string | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const loadedSpotKeyRef = useRef<string | null>(null);
  const finishingSpotKeyRef = useRef<string | null>(null);
  const finishActiveAdSpotRef = useRef<(expectedSpotKey: string, forcedByUser?: boolean) => Promise<void>>(
    async () => {}
  );
  const lastEndedSongMetaRef = useRef<{ videoId: string | null; author: string | null }>({
    videoId: null,
    author: null,
  });

  useEffect(() => {
    adSpotsRef.current = adSpots;
  }, [adSpots]);

  useEffect(() => {
    adSpotSettingsRef.current = adSpotSettings;
  }, [adSpotSettings]);

  useEffect(() => {
    adSpotsSchemaMissingRef.current = adSpotsSchemaMissing;
  }, [adSpotsSchemaMissing]);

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

  // Private DM call ringing state
  const [incomingDmCall, setIncomingDmCall] = useState<IncomingDmCall | null>(null);
  const [outgoingDmCall, setOutgoingDmCall] = useState<OutgoingDmCall | null>(null);

  const serverOffsetMsRef = useRef<number>(0);
  const channelRef = useRef<RealtimeChannel | null>(null);
  const bgDmChannelRef = useRef<RealtimeChannel | null>(null);
  const callSignalChannelRef = useRef<RealtimeChannel | null>(null);
  const voiceEngineRef = useRef<VoiceMeetingEngine | null>(null);
  const incomingDmCallRef = useRef<IncomingDmCall | null>(null);
  const outgoingDmCallRef = useRef<OutgoingDmCall | null>(null);
  const incomingCallTimeoutRef = useRef<number | null>(null);
  const outgoingRingTimerRef = useRef<number | null>(null);
  const outgoingRingStopTimerRef = useRef<number | null>(null);
  const dismissedCallIdsRef = useRef<Set<string>>(new Set());
  const voiceParticipantsRef = useRef<VoiceParticipant[]>(voiceParticipants);
  const onlineMembersRef = useRef<ExtendedPresenceMember[]>(onlineMembers);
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
  const musicLoadSeqRef = useRef<number>(0);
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
  incomingDmCallRef.current = incomingDmCall;
  outgoingDmCallRef.current = outgoingDmCall;
  voiceParticipantsRef.current = voiceParticipants;
  onlineMembersRef.current = onlineMembers;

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
    async (overrides?: {
      activeRoomId?: string;
      voiceRoomId?: string | null;
      shuffleEnabled?: boolean;
      shuffleUpdatedAt?: number;
      autoPlayEnabled?: boolean;
      autoPlayGenre?: AutoPlayGenreId;
      autoPlayUpdatedAt?: number;
    }) => {
      const ch = channelRef.current;
      if (!ch || !currentUser) return;
      const nextShuffleEnabled =
        overrides && 'shuffleEnabled' in overrides
          ? overrides.shuffleEnabled
          : isShuffleEnabledRef.current;
      const nextShuffleUpdatedAt =
        overrides && 'shuffleUpdatedAt' in overrides
          ? overrides.shuffleUpdatedAt
          : shuffleUpdatedAtRef.current;
      const nextAutoPlayEnabled =
        overrides && 'autoPlayEnabled' in overrides
          ? overrides.autoPlayEnabled
          : isAutoPlayEnabledRef.current;
      const nextAutoPlayGenre =
        overrides && 'autoPlayGenre' in overrides
          ? overrides.autoPlayGenre
          : autoPlayGenreRef.current;
      const nextAutoPlayUpdatedAt =
        overrides && 'autoPlayUpdatedAt' in overrides
          ? overrides.autoPlayUpdatedAt
          : autoPlayUpdatedAtRef.current;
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
          shuffleEnabled: nextShuffleEnabled,
          shuffleUpdatedAt: nextShuffleUpdatedAt,
          autoPlayEnabled: nextAutoPlayEnabled,
          autoPlayGenre: nextAutoPlayGenre,
          autoPlayUpdatedAt: nextAutoPlayUpdatedAt,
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

  // Dedicated music state & queue loader (isolated from chat-room switches and message errors)
  const refreshMusicState = useCallback(async () => {
    if (!isSupabaseConfigured) return;
    const seq = ++musicLoadSeqRef.current;
    const [stateRes, queueRes] = await Promise.allSettled([
      fetchRoomPlayerState(),
      fetchActiveMusicQueue(),
    ]);
    if (seq !== musicLoadSeqRef.current) return;

    if (stateRes.status === 'fulfilled') {
      setRoomState(stateRes.value);
    }
    if (queueRes.status === 'fulfilled') {
      setQueue(queueRes.value);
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

    // Always hydrate current track & music queue independently so chat-room errors or room switches never drop the queue
    const musicSyncPromise = refreshMusicState();

    try {
      const [roomsRes, fetchedMessages, fetchedPinned] = await Promise.all([
        currentUser
          ? fetchAccessibleChatRooms(currentUser.id)
          : Promise.resolve({ rooms: [DEFAULT_MAIN_CHAT_ROOM], multiRoomSupported: false }),
        fetchInitialChatMessages(targetRoomId, 50),
        fetchPinnedChatMessages(targetRoomId),
      ]);

      await musicSyncPromise;

      if (seq !== roomLoadSeqRef.current) return;

      setSchemaMissing(false);
      setMultiRoomSchemaNeeded(!roomsRes.multiRoomSupported);
      setRooms(roomsRes.rooms);
      setMessages(fetchedMessages);
      setHasMoreMessages(fetchedMessages.length >= 50);
      setPinnedMessages(fetchedPinned);

      // Load Audio Ad Spots & Settings independently so missing ad-spot tables never block chat/music
      try {
        const [fetchedSpots, fetchedSpotSettings] = await Promise.all([
          fetchChatAdSpots(),
          fetchChatAdSpotSettings(),
        ]);
        if (seq === roomLoadSeqRef.current) {
          setAdSpotsSchemaMissing(false);
          setAdSpots(fetchedSpots);
          setAdSpotSettings(fetchedSpotSettings);
        }
      } catch (spotErr) {
        if (seq === roomLoadSeqRef.current) {
          if (isAdSpotSchemaMissingError(spotErr)) {
            setAdSpotsSchemaMissing(true);
          }
        }
      }
    } catch (err: any) {
      await musicSyncPromise.catch(() => {});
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
  }, [currentUser, refreshMusicState]);

  // Refresh lobby preview before joining, AND always re-sync live music queue when re-entering the Chat Lounge tab
  useEffect(() => {
    if (!currentUser || !canViewLounge || !isSupabaseConfigured) return;
    if (!isViewingChatTab) return;
    if (!isJoined) {
      void refreshRoomData();
    } else {
      void refreshMusicState();
    }
  }, [currentUser, canViewLounge, isViewingChatTab, isJoined, refreshRoomData, refreshMusicState]);

  // Re-sync music queue & current track whenever browser tab regains visibility while in/joined to chat lounge
  useEffect(() => {
    if (!currentUser || !canViewLounge || !isSupabaseConfigured) return;
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && (isViewingChatTabRef.current || isJoinedRef.current)) {
        void refreshMusicState();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [currentUser, canViewLounge, refreshMusicState]);

  // Sync YouTube IFrame Player with roomState (yields whenever an Audio Ad Spot is ON AIR)
  const syncPlayerToRoomState = useCallback(
    (state: ChatRoomPlayerState | null, forceSeek = false) => {
      const player = ytPlayerRef.current;
      if (!player || !isPlayerReady || !isJoinedRef.current) return;

      const activeSpot = adSpotSettingsRef.current;
      if (activeSpot.active_spot_id && activeSpot.active_spot_started_at) {
        try {
          player.pauseVideo?.();
        } catch {
          // ignore
        }
        return;
      }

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
              // Guard against stale YouTube ENDED events emitted by a previous video while switching tracks
              const endedVideoId = String(event.target?.getVideoData?.()?.video_id || '').trim();
              const ytDuration = Number(event.target?.getDuration?.() || 0);
              const ytCurrent = Number(event.target?.getCurrentTime?.() || 0);
              const startedMs = latest?.started_at ? new Date(latest.started_at).getTime() : 0;
              const elapsedSinceStartMs =
                startedMs > 0 ? Math.max(0, getServerNowMs() - startedMs) : 999999;

              const matchesActiveVideo =
                Boolean(latest?.current_video_id) &&
                loadedVideoIdRef.current === latest?.current_video_id &&
                (!endedVideoId || endedVideoId === latest?.current_video_id);
              const isGenuineEnd =
                (ytDuration > 0 && ytCurrent >= Math.max(0, ytDuration - 3.5)) ||
                elapsedSinceStartMs >= 5000;

              if (
                matchesActiveVideo &&
                isGenuineEnd &&
                latest?.current_video_id &&
                latest.is_playing &&
                finishedQueueId &&
                advancingQueueIdRef.current !== finishedQueueId
              ) {
                advancingQueueIdRef.current = finishedQueueId;
                const jitterMs = 250 + Math.floor(Math.random() * 750);
                const prevVideoId = latest.current_video_id;
                const prevAuthor = latest.current_author || null;
                lastEndedSongMetaRef.current = { videoId: prevVideoId, author: prevAuthor };
                window.setTimeout(() => {
                  if (roomStateRef.current?.current_queue_id !== finishedQueueId) return;
                  void (async () => {
                    try {
                      // Check if an automatic between-songs Ad Spot should fire now
                      const spotSettings = adSpotSettingsRef.current;
                      const enabledSpots = adSpotsRef.current.filter(
                        (s) => s.is_enabled && s.audio_url
                      );
                      const shouldConsiderSpots =
                        !adSpotsSchemaMissingRef.current &&
                        spotSettings.is_enabled &&
                        enabledSpots.length > 0 &&
                        !spotSettings.active_spot_id;

                      let pendingSpotIncrement: {
                        liveSpotSettings: ChatAdSpotSettings;
                        nextSongCount: number;
                      } | null = null;

                      if (shouldConsiderSpots) {
                        const liveRoom = await fetchRoomPlayerState().catch(() => null);
                        if (!liveRoom || liveRoom.current_queue_id !== finishedQueueId) {
                          return; // Another peer already claimed end-of-song transition
                        }
                        const liveSpotSettings = await fetchChatAdSpotSettings().catch(
                          () => spotSettings
                        );
                        if (liveSpotSettings.active_spot_id) return;

                        const nextSongCount = (liveSpotSettings.songs_since_last_spot || 0) + 1;
                        const intervalN = Math.max(1, Number(liveSpotSettings.every_n_songs || 3));

                        if (nextSongCount >= intervalN) {
                          const pickedSpot = pickNextEnabledAdSpot(enabledSpots, liveSpotSettings);
                          if (pickedSpot) {
                            // Atomically claim finished track so only ONE peer can fire the between-songs spot
                            const claimed = await claimPlayingQueueTrack(finishedQueueId, 'played');
                            if (!claimed) return;

                            const serverNowIso = new Date(getServerNowMs()).toISOString();
                            const clearedState = await upsertRoomPlayerState({
                              current_queue_id: null,
                              current_video_id: null,
                              current_title: null,
                              current_author: null,
                              current_thumbnail: null,
                              requested_by_name: null,
                              is_playing: false,
                              started_at: null,
                              paused_at_seconds: 0,
                              updated_by: currentUser?.name || 'ระบบสปอตอัตโนมัติ',
                            });
                            setRoomState(clearedState);
                            broadcastPlayerSync(clearedState);

                            const nextSpotSettings = await upsertChatAdSpotSettings({
                              ...liveSpotSettings,
                              songs_since_last_spot: 0,
                              last_spot_index: pickedSpot.nextIndex,
                              active_spot_id: pickedSpot.spot.id,
                              active_spot_title: pickedSpot.spot.title,
                              active_spot_audio_url: pickedSpot.spot.audio_url,
                              active_spot_duration: pickedSpot.spot.duration_seconds || 0,
                              active_spot_mode: 'between',
                              active_spot_started_at: serverNowIso,
                              resume_was_playing: false,
                              updated_by: currentUser?.name || 'ระบบสปอตอัตโนมัติ',
                            });
                            const nextBetweenKey = buildSpotKey(
                              nextSpotSettings.active_spot_id,
                              nextSpotSettings.active_spot_started_at
                            );
                            if (nextBetweenKey) {
                              liveSpotAnchorRef.current = {
                                spotKey: nextBetweenKey,
                                localStartMs: Date.now(),
                              };
                            }
                            setAdSpotSettings(nextSpotSettings);
                            if (channelRef.current) {
                              void channelRef.current.send({
                                type: 'broadcast',
                                event: 'spot:sync',
                                payload: { settings: nextSpotSettings },
                              });
                            }
                            return;
                          }
                        } else {
                          pendingSpotIncrement = { liveSpotSettings, nextSongCount };
                        }
                      }

                      // Atomically advance to the next queued song (only 1 peer wins the PostgreSQL claim)
                      const nextState = await advanceToNextQueuedTrack({
                        previousQueueId: finishedQueueId,
                        markPreviousAs: 'played',
                        updatedBy: currentUser?.name || 'ระบบอัตโนมัติ',
                        serverNowIso: new Date(getServerNowMs()).toISOString(),
                        onlyIfCurrentMatches: true,
                        shuffle: isShuffleEnabledRef.current,
                      });
                      if (!nextState) return;
                      setRoomState(nextState);
                      broadcastPlayerSync(nextState);

                      // Only the single atomic winner increments the between-songs spot counter
                      if (pendingSpotIncrement) {
                        const incremented = await upsertChatAdSpotSettings({
                          ...pendingSpotIncrement.liveSpotSettings,
                          songs_since_last_spot: pendingSpotIncrement.nextSongCount,
                          updated_by: currentUser?.name || 'ระบบอัตโนมัติ',
                        }).catch(() => null);
                        if (incremented) {
                          setAdSpotSettings(incremented);
                          if (channelRef.current) {
                            void channelRef.current.send({
                              type: 'broadcast',
                              event: 'spot:sync',
                              payload: { settings: incremented },
                            });
                          }
                        }
                      }

                      // Hybrid Auto-Play: if user queue is empty and Auto-Play is ON, fill automatically
                      if (!nextState.current_video_id && isAutoPlayEnabledRef.current) {
                        await runAutoPlayFallbackRef.current({
                          previousVideoId: prevVideoId,
                          previousAuthor: prevAuthor,
                          silent: true,
                        });
                      }
                    } catch {
                      // ignore race error
                    } finally {
                      window.setTimeout(() => {
                        if (advancingQueueIdRef.current === finishedQueueId) {
                          advancingQueueIdRef.current = null;
                        }
                      }, 2500);
                    }
                  })();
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
    if (player && isPlayerReady) {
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
    }
    const spotAudio = spotAudioRef.current;
    if (spotAudio) {
      try {
        const shouldSilence = isMuted || Boolean(voiceRoomId);
        spotAudio.muted = shouldSilence;
        spotAudio.volume = shouldSilence ? 0 : Math.max(0, Math.min(1, volume / 100));
      } catch {
        // ignore
      }
    }
  }, [volume, isMuted, isPlayerReady, voiceRoomId]);

  const volumeRef = useRef<number>(volume);
  const isMutedRef = useRef<boolean>(isMuted);

  useEffect(() => {
    volumeRef.current = volume;
  }, [volume]);

  useEffect(() => {
    isMutedRef.current = isMuted;
  }, [isMuted]);

  const unlockSpotAudioElement = useCallback(() => {
    const audio = spotAudioRef.current;
    if (!audio) return;

    const active = adSpotSettingsRef.current;
    const isCurrentlyOnAir = Boolean(
      active.active_spot_id && active.active_spot_audio_url && active.active_spot_started_at
    );

    if (isCurrentlyOnAir) {
      if (audio.paused && active.active_spot_audio_url) {
        const shouldSilence = isMutedRef.current || Boolean(voiceRoomIdRef.current);
        audio.muted = shouldSilence;
        audio.volume = shouldSilence ? 0 : Math.max(0, Math.min(1, volumeRef.current / 100));
        if (audio.src !== active.active_spot_audio_url) {
          audio.src = active.active_spot_audio_url;
        }
        void audio
          .play()
          .then(() => {
            spotAudioUnlockedRef.current = true;
            setPlayerBlockedAutoplay(false);
          })
          .catch(() => {
            // ignore
          });
      }
      return;
    }

    if (spotAudioUnlockedRef.current) return;

    try {
      audio.muted = true;
      audio.volume = 0;
      audio.src = SILENT_WAV_DATA_URI;
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.then === 'function') {
        playPromise
          .then(() => {
            audio.pause();
            try {
              audio.currentTime = 0;
            } catch {
              // ignore
            }
            spotAudioUnlockedRef.current = true;
          })
          .catch(() => {
            // Will retry on next user gesture
          });
      }
    } catch {
      // ignore
    }
  }, [SILENT_WAV_DATA_URI]);

  // Keep spotAudioRef unlocked on any user gesture while joined, and auto-resume if autoplay was blocked
  useEffect(() => {
    if (!isJoined) return;
    const handleUserGesture = () => {
      unlockSpotAudioElement();
    };
    window.addEventListener('pointerdown', handleUserGesture, { passive: true });
    window.addEventListener('keydown', handleUserGesture, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', handleUserGesture);
      window.removeEventListener('keydown', handleUserGesture);
    };
  }, [isJoined, unlockSpotAudioElement]);

  // Dedicated HTML5 Audio Engine for Synchronized Ad Spots
  useEffect(() => {
    const activeSpotId = adSpotSettings.active_spot_id;
    const activeAudioUrl = adSpotSettings.active_spot_audio_url;
    const activeStartedAt = adSpotSettings.active_spot_started_at;

    const spotKey = buildSpotKey(activeSpotId, activeStartedAt);

    if (!isJoined || !spotKey || !activeAudioUrl) {
      if (spotAudioRef.current) {
        try {
          spotAudioRef.current.onloadedmetadata = null;
          spotAudioRef.current.oncanplay = null;
          spotAudioRef.current.ontimeupdate = null;
          spotAudioRef.current.onended = null;
          spotAudioRef.current.onerror = null;
          spotAudioRef.current.pause();
          spotAudioRef.current.currentTime = 0;
        } catch {
          // ignore
        }
      }
      loadedSpotKeyRef.current = null;
      liveSpotAnchorRef.current = null;
      spotBlockedNoticeKeyRef.current = null;
      setActiveSpotTimeSec(0);
      setActiveSpotDurationSec(0);
      if (isJoined && isPlayerReady) {
        syncPlayerToRoomState(roomStateRef.current, false);
      }
      return;
    }

    // Pause YouTube immediately while ad spot is ON AIR
    try {
      ytPlayerRef.current?.pauseVideo?.();
    } catch {
      // ignore
    }

    const computeSpotElapsedSec = (): number => {
      if (liveSpotAnchorRef.current?.spotKey === spotKey) {
        return Math.max(0, (Date.now() - liveSpotAnchorRef.current.localStartMs) / 1000);
      }
      const startedMs = new Date(activeStartedAt!).getTime();
      return Number.isFinite(startedMs) ? Math.max(0, (getServerNowMs() - startedMs) / 1000) : 0;
    };

    const expectedSec = computeSpotElapsedSec();
    const knownDuration = Number(adSpotSettings.active_spot_duration || 0);
    const isLocallyAnchoredLive = liveSpotAnchorRef.current?.spotKey === spotKey;

    // Only clear stale DB spots when NOT freshly received via live Realtime (avoids clock-skew false kills)
    if (!isLocallyAnchoredLive && knownDuration > 0 && expectedSec > knownDuration + 6) {
      void finishActiveAdSpotRef.current(spotKey, false);
      return;
    }

    if (knownDuration > 0) {
      setActiveSpotDurationSec(knownDuration);
    }

    if (loadedSpotKeyRef.current === spotKey && spotAudioRef.current) {
      return;
    }

    loadedSpotKeyRef.current = spotKey;
    const audio = spotAudioRef.current || new Audio();
    spotAudioRef.current = audio;
    audio.preload = 'auto';

    const shouldSilence = isMutedRef.current || Boolean(voiceRoomIdRef.current);
    audio.muted = shouldSilence;
    audio.volume = shouldSilence ? 0 : Math.max(0, Math.min(1, volumeRef.current / 100));

    let didSeekInitial = false;

    const tryStartSpotPlayback = () => {
      if (loadedSpotKeyRef.current !== spotKey) return;
      const silenceNow = isMutedRef.current || Boolean(voiceRoomIdRef.current);
      audio.muted = silenceNow;
      audio.volume = silenceNow ? 0 : Math.max(0, Math.min(1, volumeRef.current / 100));

      void audio
        .play()
        .then(() => {
          if (loadedSpotKeyRef.current !== spotKey) return;
          spotAudioUnlockedRef.current = true;
          setPlayerBlockedAutoplay(false);
        })
        .catch((err: unknown) => {
          if (loadedSpotKeyRef.current !== spotKey) return;
          const errName = (err as { name?: string })?.name || '';
          if (errName === 'AbortError') {
            return; // Ignore transient abort while buffering; oncanplay will resume
          }
          setPlayerBlockedAutoplay(true);
          if (spotBlockedNoticeKeyRef.current !== spotKey) {
            spotBlockedNoticeKeyRef.current = spotKey;
            onShowToast?.(
              'info',
              'แตะหน้าจอเพื่อเปิดเสียงสปอตโฆษณา',
              'เบราว์เซอร์บล็อกการเล่นเสียงอัตโนมัติ กดปุ่ม "เปิดเสียงสปอต" หรือแตะที่หน้าจอเพื่อฟังทันที'
            );
          }
        });
    };

    audio.onloadedmetadata = () => {
      if (loadedSpotKeyRef.current !== spotKey) return;
      const dur = Number(audio.duration || 0);
      if (Number.isFinite(dur) && dur > 0) {
        setActiveSpotDurationSec(dur);
        const currentExpected = computeSpotElapsedSec();
        if (!didSeekInitial && currentExpected > 0.6 && currentExpected < dur - 0.5) {
          didSeekInitial = true;
          try {
            audio.currentTime = currentExpected;
          } catch {
            // ignore seek failure
          }
        }
      }
    };

    audio.oncanplay = () => {
      if (loadedSpotKeyRef.current !== spotKey) return;
      if (audio.paused && spotBlockedNoticeKeyRef.current !== spotKey) {
        tryStartSpotPlayback();
      }
    };

    audio.ontimeupdate = () => {
      if (loadedSpotKeyRef.current !== spotKey) return;
      setActiveSpotTimeSec(Number(audio.currentTime || 0));
    };

    audio.onended = () => {
      if (loadedSpotKeyRef.current !== spotKey) return;
      const jitterMs = 200 + Math.floor(Math.random() * 550);
      window.setTimeout(() => {
        if (loadedSpotKeyRef.current !== spotKey) return;
        void finishActiveAdSpotRef.current(spotKey, false);
      }, jitterMs);
    };

    audio.onerror = () => {
      if (loadedSpotKeyRef.current !== spotKey) return;
      // Never cancel the whole room's active spot on a single listener load error; retry loading once
      const retries = spotRetryCountRef.current[spotKey] || 0;
      if (retries < 2) {
        spotRetryCountRef.current[spotKey] = retries + 1;
        window.setTimeout(() => {
          if (loadedSpotKeyRef.current !== spotKey) return;
          const sep = activeAudioUrl.includes('?') ? '&' : '?';
          audio.src = `${activeAudioUrl}${sep}r=${Date.now()}`;
          tryStartSpotPlayback();
        }, 700);
      }
    };

    audio.src = activeAudioUrl;
    tryStartSpotPlayback();
  }, [
    isJoined,
    isPlayerReady,
    adSpotSettings.active_spot_id,
    adSpotSettings.active_spot_audio_url,
    adSpotSettings.active_spot_started_at,
    adSpotSettings.active_spot_duration,
    buildSpotKey,
    getServerNowMs,
    syncPlayerToRoomState,
    onShowToast,
  ]);

  useEffect(() => {
    if (!isJoined) return;
    let tickCount = 0;

    const interval = window.setInterval(() => {
      tickCount += 1;
      const activeSpot = adSpotSettingsRef.current;
      const activeSpotKey = buildSpotKey(
        activeSpot.active_spot_id,
        activeSpot.active_spot_started_at
      );
      if (activeSpotKey && activeSpot.active_spot_started_at) {
        const audio = spotAudioRef.current;
        if (audio && !audio.paused && Number.isFinite(audio.currentTime)) {
          setActiveSpotTimeSec(audio.currentTime);
        } else {
          let elapsed = 0;
          if (liveSpotAnchorRef.current?.spotKey === activeSpotKey) {
            elapsed = Math.max(0, (Date.now() - liveSpotAnchorRef.current.localStartMs) / 1000);
          } else {
            const startedMs = new Date(activeSpot.active_spot_started_at).getTime();
            if (Number.isFinite(startedMs)) {
              elapsed = Math.max(0, (getServerNowMs() - startedMs) / 1000);
            }
          }
          setActiveSpotTimeSec(elapsed);
          if (
            activeSpot.active_spot_duration > 0 &&
            elapsed > activeSpot.active_spot_duration + 6
          ) {
            void finishActiveAdSpotRef.current(activeSpotKey, false);
          }
        }
        return;
      }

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
  }, [isJoined, isPlayerReady, computeExpectedSeconds, getServerNowMs]);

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

        // Inherit the latest room shuffle mode state from active peers (zero-migration sync)
        let latestPeerShuffle: { enabled: boolean; updatedAt: number } | null = null;
        sorted.forEach((member) => {
          if (
            typeof member.shuffleEnabled === 'boolean' &&
            typeof member.shuffleUpdatedAt === 'number' &&
            member.shuffleUpdatedAt > shuffleUpdatedAtRef.current
          ) {
            if (!latestPeerShuffle || member.shuffleUpdatedAt > latestPeerShuffle.updatedAt) {
              latestPeerShuffle = {
                enabled: member.shuffleEnabled,
                updatedAt: member.shuffleUpdatedAt,
              };
            }
          }
        });
        if (latestPeerShuffle) {
          const picked = latestPeerShuffle as { enabled: boolean; updatedAt: number };
          shuffleUpdatedAtRef.current = picked.updatedAt;
          isShuffleEnabledRef.current = picked.enabled;
          setIsShuffleEnabled(picked.enabled);
          try {
            localStorage.setItem(SHUFFLE_STORAGE_KEY, String(picked.enabled));
          } catch {
            // ignore
          }
        }

        // Inherit the latest room Auto-Play mode & genre from active peers
        let latestPeerAutoPlay: {
          enabled: boolean;
          genre: AutoPlayGenreId;
          updatedAt: number;
        } | null = null;
        sorted.forEach((member) => {
          if (
            typeof member.autoPlayEnabled === 'boolean' &&
            typeof member.autoPlayUpdatedAt === 'number' &&
            member.autoPlayUpdatedAt > autoPlayUpdatedAtRef.current
          ) {
            if (!latestPeerAutoPlay || member.autoPlayUpdatedAt > latestPeerAutoPlay.updatedAt) {
              latestPeerAutoPlay = {
                enabled: member.autoPlayEnabled,
                genre: getAutoPlayGenrePreset(member.autoPlayGenre).id,
                updatedAt: member.autoPlayUpdatedAt,
              };
            }
          }
        });
        if (latestPeerAutoPlay) {
          const pickedAuto = latestPeerAutoPlay as {
            enabled: boolean;
            genre: AutoPlayGenreId;
            updatedAt: number;
          };
          autoPlayUpdatedAtRef.current = pickedAuto.updatedAt;
          isAutoPlayEnabledRef.current = pickedAuto.enabled;
          autoPlayGenreRef.current = pickedAuto.genre;
          setIsAutoPlayEnabled(pickedAuto.enabled);
          setAutoPlayGenreState(pickedAuto.genre);
          try {
            localStorage.setItem(AUTO_PLAY_STORAGE_KEY, String(pickedAuto.enabled));
            localStorage.setItem(AUTO_PLAY_GENRE_STORAGE_KEY, pickedAuto.genre);
          } catch {
            // ignore
          }
        }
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
              const previewText = formatChatPreviewText(
                record.content,
                Boolean(record.image_url)
              );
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
              if (item.status === 'queued') {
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
              // Fallback check: if music paused and we don't have an active spot yet, pull spot settings in case spot:sync was missed
              if (!nextState.is_playing && !adSpotSettingsRef.current.active_spot_id) {
                window.setTimeout(() => {
                  if (adSpotSettingsRef.current.active_spot_id) return;
                  void fetchChatAdSpotSettings()
                    .then((liveSpot) => {
                      const incomingKey = buildSpotKey(
                        liveSpot.active_spot_id,
                        liveSpot.active_spot_started_at
                      );
                      if (incomingKey && liveSpot.active_spot_audio_url) {
                        if (liveSpotAnchorRef.current?.spotKey !== incomingKey) {
                          liveSpotAnchorRef.current = {
                            spotKey: incomingKey,
                            localStartMs: Date.now(),
                          };
                        }
                        setAdSpotsSchemaMissing(false);
                        setAdSpotSettings(liveSpot);
                      }
                    })
                    .catch(() => {});
                }, 400);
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
          table: 'chat_ad_spots',
          filter: `room_id=eq.${CHAT_LOUNGE_ROOM_ID}`,
        },
        (payload) => {
          if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
            const spot = payload.new as ChatAdSpot;
            if (!spot?.id) return;
            setAdSpotsSchemaMissing(false);
            setAdSpots((prev) => {
              const filtered = prev.filter((s) => s.id !== spot.id);
              const next = [...filtered, spot];
              next.sort(
                (a, b) => a.sort_order - b.sort_order || a.created_at.localeCompare(b.created_at)
              );
              return next;
            });
          } else if (payload.eventType === 'DELETE') {
            const oldSpot = payload.old as { id?: string };
            if (oldSpot?.id) {
              setAdSpots((prev) => prev.filter((s) => s.id !== oldSpot.id));
            }
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'chat_ad_spot_settings',
          filter: `room_id=eq.${CHAT_LOUNGE_ROOM_ID}`,
        },
        (payload) => {
          if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
            const nextSettings = payload.new as ChatAdSpotSettings;
            if (nextSettings?.room_id === CHAT_LOUNGE_ROOM_ID) {
              const incomingKey = buildSpotKey(
                nextSettings.active_spot_id,
                nextSettings.active_spot_started_at
              );
              if (incomingKey && liveSpotAnchorRef.current?.spotKey !== incomingKey) {
                liveSpotAnchorRef.current = { spotKey: incomingKey, localStartMs: Date.now() };
              } else if (!incomingKey) {
                liveSpotAnchorRef.current = null;
              }
              setAdSpotsSchemaMissing(false);
              setAdSpotSettings({ ...DEFAULT_AD_SPOT_SETTINGS, ...nextSettings });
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
          const nextState = payload.state as ChatRoomPlayerState;
          const prevQueueId = roomStateRef.current?.current_queue_id;
          setRoomState(nextState);
          if (nextState.current_queue_id) {
            setQueue((prev) => prev.filter((q) => q.id !== nextState.current_queue_id));
          }
          if (nextState.current_queue_id !== prevQueueId) {
            void refreshMusicState();
          }
          syncPlayerToRoomState(nextState, true);
          if (!nextState.is_playing && !adSpotSettingsRef.current.active_spot_id) {
            window.setTimeout(() => {
              if (adSpotSettingsRef.current.active_spot_id) return;
              void fetchChatAdSpotSettings()
                .then((liveSpot) => {
                  const incomingKey = buildSpotKey(
                    liveSpot.active_spot_id,
                    liveSpot.active_spot_started_at
                  );
                  if (incomingKey && liveSpot.active_spot_audio_url) {
                    if (liveSpotAnchorRef.current?.spotKey !== incomingKey) {
                      liveSpotAnchorRef.current = {
                        spotKey: incomingKey,
                        localStartMs: Date.now(),
                      };
                    }
                    setAdSpotsSchemaMissing(false);
                    setAdSpotSettings(liveSpot);
                  }
                })
                .catch(() => {});
            }, 400);
          }
        }
      })
      .on('broadcast', { event: 'queue:sync' }, () => {
        void refreshMusicState();
      })
      .on('broadcast', { event: 'spot:sync' }, ({ payload }) => {
        if (payload?.settings) {
          const merged: ChatAdSpotSettings = {
            ...DEFAULT_AD_SPOT_SETTINGS,
            ...(payload.settings as Partial<ChatAdSpotSettings>),
          };
          const incomingKey = buildSpotKey(merged.active_spot_id, merged.active_spot_started_at);
          if (incomingKey && liveSpotAnchorRef.current?.spotKey !== incomingKey) {
            liveSpotAnchorRef.current = { spotKey: incomingKey, localStartMs: Date.now() };
          } else if (!incomingKey) {
            liveSpotAnchorRef.current = null;
          }
          setAdSpotsSchemaMissing(false);
          setAdSpotSettings(merged);
        }
      })
      .on('broadcast', { event: 'player:shuffle' }, ({ payload }) => {
        if (typeof payload?.enabled === 'boolean') {
          const nextUpdatedAt = Number(payload.updatedAt || Date.now());
          if (nextUpdatedAt >= shuffleUpdatedAtRef.current) {
            shuffleUpdatedAtRef.current = nextUpdatedAt;
            isShuffleEnabledRef.current = payload.enabled;
            setIsShuffleEnabled(payload.enabled);
            try {
              localStorage.setItem(SHUFFLE_STORAGE_KEY, String(payload.enabled));
            } catch {
              // ignore
            }
          }
        }
      })
      .on('broadcast', { event: 'player:autoplay' }, ({ payload }) => {
        const nextUpdatedAt = Number(payload?.updatedAt || Date.now());
        if (nextUpdatedAt < autoPlayUpdatedAtRef.current) return;
        autoPlayUpdatedAtRef.current = nextUpdatedAt;
        if (typeof payload?.enabled === 'boolean') {
          isAutoPlayEnabledRef.current = payload.enabled;
          setIsAutoPlayEnabled(payload.enabled);
          try {
            localStorage.setItem(AUTO_PLAY_STORAGE_KEY, String(payload.enabled));
          } catch {
            // ignore
          }
        }
        if (typeof payload?.genre === 'string') {
          const validGenre = getAutoPlayGenrePreset(payload.genre).id;
          autoPlayGenreRef.current = validGenre;
          setAutoPlayGenreState(validGenre);
          try {
            localStorage.setItem(AUTO_PLAY_GENRE_STORAGE_KEY, validGenre);
          } catch {
            // ignore
          }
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
            shuffleEnabled: isShuffleEnabledRef.current,
            shuffleUpdatedAt: shuffleUpdatedAtRef.current,
            autoPlayEnabled: isAutoPlayEnabledRef.current,
            autoPlayGenre: autoPlayGenreRef.current,
            autoPlayUpdatedAt: autoPlayUpdatedAtRef.current,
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
    refreshMusicState,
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
      const previewText = formatChatPreviewText(
        record.content,
        Boolean(record.image_url),
        'ส่งข้อความใหม่'
      );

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
              const previewText = formatChatPreviewText(
                record.content,
                Boolean(record.image_url)
              );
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

  const stopOutgoingRingLoop = useCallback(() => {
    if (outgoingRingTimerRef.current !== null) {
      window.clearInterval(outgoingRingTimerRef.current);
      outgoingRingTimerRef.current = null;
    }
    if (outgoingRingStopTimerRef.current !== null) {
      window.clearTimeout(outgoingRingStopTimerRef.current);
      outgoingRingStopTimerRef.current = null;
    }
  }, []);

  const clearIncomingDmCallState = useCallback(() => {
    if (incomingCallTimeoutRef.current !== null) {
      window.clearTimeout(incomingCallTimeoutRef.current);
      incomingCallTimeoutRef.current = null;
    }
    setIncomingDmCall(null);
  }, []);

  const sendDmCallSignal = useCallback((event: string, payload: Record<string, any>) => {
    const ch = callSignalChannelRef.current;
    if (!ch) return;
    void ch.send({
      type: 'broadcast',
      event,
      payload,
    });
  }, []);

  // Periodic ringtone while an incoming private DM call is ringing
  useEffect(() => {
    if (!incomingDmCall) return;
    if (dmSoundEnabledRef.current) {
      playIncomingCallRingtone();
    }
    const timer = window.setInterval(() => {
      if (dmSoundEnabledRef.current) {
        playIncomingCallRingtone();
      }
    }, 2800);
    return () => window.clearInterval(timer);
  }, [incomingDmCall?.callId]);

  // Stop outgoing ring loop automatically once the other party connects to our voice call
  useEffect(() => {
    if (outgoingDmCall && voiceRoomId === outgoingDmCall.roomId && voiceParticipants.length > 1) {
      stopOutgoingRingLoop();
      setOutgoingDmCall(null);
    }
  }, [outgoingDmCall, voiceRoomId, voiceParticipants.length, stopOutgoingRingLoop]);

  // Persistent Lightweight Realtime Call Signaling Channel (active across ALL menus once logged in)
  useEffect(() => {
    if (!currentUser?.id || !canViewLounge || !isSupabaseConfigured) {
      stopOutgoingRingLoop();
      clearIncomingDmCallState();
      setOutgoingDmCall(null);
      if (callSignalChannelRef.current) {
        const supabase = getSupabaseClient();
        if (supabase) {
          void supabase.removeChannel(callSignalChannelRef.current);
        }
        callSignalChannelRef.current = null;
      }
      return;
    }

    const supabase = getSupabaseClient();
    if (!supabase) return;

    const signalChannel = supabase.channel('chat_dm_call_signals', {
      config: {
        broadcast: { self: false },
      },
    });

    signalChannel
      .on('broadcast', { event: 'dm_call:ring' }, ({ payload }) => {
        if (!payload || payload.targetUserId !== currentUser.id) return;
        const callId = String(payload.callId || '').trim();
        const roomId = String(payload.roomId || '').trim();
        const callerId = String(payload.callerId || '').trim();
        if (!callId || !roomId || !callerId || callerId === currentUser.id) return;
        if (voiceRoomIdRef.current === roomId) return;
        if (dismissedCallIdsRef.current.has(callId)) return;

        // Refresh silence watchdog (if caller disappears without sending cancel, auto-clear after 14s)
        if (incomingCallTimeoutRef.current !== null) {
          window.clearTimeout(incomingCallTimeoutRef.current);
        }
        incomingCallTimeoutRef.current = window.setTimeout(() => {
          incomingCallTimeoutRef.current = null;
          setIncomingDmCall((prev) => (prev?.callId === callId ? null : prev));
        }, 14_000);

        setIncomingDmCall((prev) => {
          if (prev?.callId === callId) return prev;
          return {
            callId,
            roomId,
            callerId,
            callerName: String(payload.callerName || 'เพื่อนร่วมงาน'),
            callerAvatar: payload.callerAvatar || null,
            callerPosition: payload.callerPosition || null,
            receivedAt: Date.now(),
          };
        });
      })
      .on('broadcast', { event: 'dm_call:cancel' }, ({ payload }) => {
        if (!payload || payload.targetUserId !== currentUser.id) return;
        const active = incomingDmCallRef.current;
        if (!active) return;
        if (
          (payload.callId && active.callId === payload.callId) ||
          (payload.roomId && active.roomId === payload.roomId)
        ) {
          clearIncomingDmCallState();
        }
      })
      .on('broadcast', { event: 'dm_call:accept' }, ({ payload }) => {
        if (!payload || payload.callerId !== currentUser.id) return;
        const outgoing = outgoingDmCallRef.current;
        if (
          outgoing &&
          ((payload.callId && outgoing.callId === payload.callId) ||
            (payload.roomId && outgoing.roomId === payload.roomId))
        ) {
          stopOutgoingRingLoop();
          setOutgoingDmCall(null);
        }
      })
      .on('broadcast', { event: 'dm_call:decline' }, ({ payload }) => {
        if (!payload || payload.callerId !== currentUser.id) return;
        const outgoing = outgoingDmCallRef.current;
        if (
          outgoing &&
          ((payload.callId && outgoing.callId === payload.callId) ||
            (payload.roomId && outgoing.roomId === payload.roomId))
        ) {
          stopOutgoingRingLoop();
          setOutgoingDmCall(null);
          const declinedByName = String(payload.declinedByName || outgoing.targetName || 'ปลายทาง');
          onShowToast?.('info', 'ปลายทางไม่ได้รับสาย', `${declinedByName} ไม่สะดวกรับสายในขณะนี้`);
          if (
            voiceRoomIdRef.current === outgoing.roomId &&
            voiceParticipantsRef.current.length <= 1
          ) {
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
            void trackCurrentPresence({ voiceRoomId: null });
          }
        }
      })
      .subscribe();

    callSignalChannelRef.current = signalChannel;

    return () => {
      stopOutgoingRingLoop();
      clearIncomingDmCallState();
      void supabase.removeChannel(signalChannel);
      if (callSignalChannelRef.current === signalChannel) {
        callSignalChannelRef.current = null;
      }
    };
  }, [
    currentUser?.id,
    canViewLounge,
    stopOutgoingRingLoop,
    clearIncomingDmCallState,
    onShowToast,
    trackCurrentPresence,
  ]);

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

  const broadcastQueueSync = useCallback(() => {
    if (!channelRef.current) return;
    void channelRef.current.send({
      type: 'broadcast',
      event: 'queue:sync',
      payload: { ts: Date.now() },
    });
  }, []);

  const joinRoom = useCallback(async () => {
    if (!currentUser || !canViewLounge) return;
    // Unlock persistent HTML5 <audio> element synchronously inside the user's click gesture
    unlockSpotAudioElement();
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
  }, [currentUser, canViewLounge, unlockSpotAudioElement, refreshRoomData]);

  const leaveVoiceRoom = useCallback(async () => {
    const activeOutgoing = outgoingDmCallRef.current;
    if (activeOutgoing && currentUser) {
      stopOutgoingRingLoop();
      sendDmCallSignal('dm_call:cancel', {
        callId: activeOutgoing.callId,
        roomId: activeOutgoing.roomId,
        callerId: currentUser.id,
        targetUserId: activeOutgoing.targetUserId,
      });
      setOutgoingDmCall(null);
    }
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
  }, [currentUser, stopOutgoingRingLoop, sendDmCallSignal, trackCurrentPresence]);

  const leaveRoom = useCallback(() => {
    const activeOutgoing = outgoingDmCallRef.current;
    if (activeOutgoing && currentUser) {
      stopOutgoingRingLoop();
      sendDmCallSignal('dm_call:cancel', {
        callId: activeOutgoing.callId,
        roomId: activeOutgoing.roomId,
        callerId: currentUser.id,
        targetUserId: activeOutgoing.targetUserId,
      });
      setOutgoingDmCall(null);
    }
    if (voiceEngineRef.current) {
      void voiceEngineRef.current.leave();
    }
    if (spotAudioRef.current) {
      try {
        spotAudioRef.current.onloadedmetadata = null;
        spotAudioRef.current.oncanplay = null;
        spotAudioRef.current.ontimeupdate = null;
        spotAudioRef.current.onended = null;
        spotAudioRef.current.onerror = null;
        spotAudioRef.current.pause();
        spotAudioRef.current.currentTime = 0;
      } catch {
        // ignore
      }
      loadedSpotKeyRef.current = null;
      liveSpotAnchorRef.current = null;
    }
    if (previewAudioRef.current) {
      try {
        previewAudioRef.current.pause();
        previewAudioRef.current.src = '';
      } catch {
        // ignore
      }
      setPreviewingSpotId(null);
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
  }, [currentUser, stopOutgoingRingLoop, sendDmCallSignal]);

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

      const previewText = formatChatPreviewText(cleanText, Boolean(uploadedImageUrl));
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

  const resolveDmPartnerForCall = useCallback(
    (roomId: string): { userId: string; name: string } | null => {
      if (!currentUser || !isDmRoomId(roomId)) return null;
      const roomObj = roomsRef.current.find((r) => r.id === roomId);
      let partnerId = roomObj ? getDmPartnerId(roomObj, currentUser.id) : null;
      if (!partnerId) {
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
      if (!partnerId) return null;
      const staff = staffList.find((s) => s?.id === partnerId);
      const partnerName =
        staff?.name ||
        (roomObj?.dm_participant_names ? roomObj.dm_participant_names[partnerId] : undefined) ||
        roomObj?.name ||
        'เพื่อนร่วมงาน';
      return { userId: partnerId, name: partnerName };
    },
    [currentUser, staffList]
  );

  const joinVoiceRoom = useCallback(
    async (targetRoomId?: string, options?: { skipRing?: boolean }) => {
      if (!currentUser || !canViewLounge) return;
      if (!canUseVoice) {
        onShowToast?.('error', 'ไม่มีสิทธิ์ใช้งานประชุมเสียง', 'บัญชีของคุณยังไม่ได้เปิดสิทธิ์เข้าร่วมห้องประชุมคุยด้วยเสียง');
        return;
      }
      const roomToJoin = targetRoomId || activeRoomIdRef.current || CHAT_LOUNGE_ROOM_ID;
      const engine = getVoiceEngine();

      // Cancel any previous outgoing call if switching rooms
      const prevOutgoing = outgoingDmCallRef.current;
      if (prevOutgoing && prevOutgoing.roomId !== roomToJoin) {
        stopOutgoingRingLoop();
        sendDmCallSignal('dm_call:cancel', {
          callId: prevOutgoing.callId,
          roomId: prevOutgoing.roomId,
          callerId: currentUser.id,
          targetUserId: prevOutgoing.targetUserId,
        });
        setOutgoingDmCall(null);
      }

      // Check if we are answering an active incoming DM call for this room
      const matchingIncoming =
        incomingDmCallRef.current && incomingDmCallRef.current.roomId === roomToJoin
          ? incomingDmCallRef.current
          : null;
      if (matchingIncoming) {
        dismissedCallIdsRef.current.add(matchingIncoming.callId);
        clearIncomingDmCallState();
        sendDmCallSignal('dm_call:accept', {
          callId: matchingIncoming.callId,
          roomId: matchingIncoming.roomId,
          callerId: matchingIncoming.callerId,
          acceptedByUserId: currentUser.id,
          acceptedByName: currentUser.name,
        });
      }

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

        // If initiating a private 1-on-1 DM call (not answering one), ring the partner in realtime
        if (isDmRoomId(roomToJoin) && !matchingIncoming && !options?.skipRing) {
          const partner = resolveDmPartnerForCall(roomToJoin);
          const partnerAlreadyInVoice = Boolean(
            partner &&
              onlineMembersRef.current.some(
                (m) => m.userId === partner.userId && m.voiceRoomId === roomToJoin
              )
          );
          if (partner && !partnerAlreadyInVoice) {
            stopOutgoingRingLoop();
            const callId = `call_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
            const ringPayload = {
              callId,
              roomId: roomToJoin,
              callerId: currentUser.id,
              callerName: currentUser.name,
              callerAvatar: currentUser.avatar || null,
              callerPosition: currentUser.position || currentUserRoleMeta.roleName || null,
              targetUserId: partner.userId,
              createdAt: Date.now(),
            };
            setOutgoingDmCall({
              callId,
              roomId: roomToJoin,
              targetUserId: partner.userId,
              targetName: partner.name,
              startedAt: Date.now(),
            });
            sendDmCallSignal('dm_call:ring', ringPayload);
            outgoingRingTimerRef.current = window.setInterval(() => {
              if (
                voiceRoomIdRef.current !== roomToJoin ||
                voiceParticipantsRef.current.length > 1 ||
                outgoingDmCallRef.current?.callId !== callId
              ) {
                stopOutgoingRingLoop();
                return;
              }
              sendDmCallSignal('dm_call:ring', ringPayload);
            }, 3500);
            outgoingRingStopTimerRef.current = window.setTimeout(() => {
              stopOutgoingRingLoop();
              setOutgoingDmCall((prev) => (prev?.callId === callId ? null : prev));
            }, 36_000);
          }
        }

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
    [
      currentUser,
      canViewLounge,
      canUseVoice,
      currentUserRoleMeta,
      getVoiceEngine,
      trackCurrentPresence,
      isMuted,
      onShowToast,
      resolveDmPartnerForCall,
      stopOutgoingRingLoop,
      sendDmCallSignal,
      clearIncomingDmCallState,
    ]
  );

  const acceptIncomingDmCall = useCallback(async () => {
    const call = incomingDmCallRef.current;
    if (!call || !currentUser) return;
    dismissedCallIdsRef.current.add(call.callId);
    clearIncomingDmCallState();
    sendDmCallSignal('dm_call:accept', {
      callId: call.callId,
      roomId: call.roomId,
      callerId: call.callerId,
      acceptedByUserId: currentUser.id,
      acceptedByName: currentUser.name,
    });
    if (!isJoinedRef.current) {
      await joinRoom();
    }
    await selectRoom(call.roomId);
    await joinVoiceRoom(call.roomId, { skipRing: true });
  }, [currentUser, clearIncomingDmCallState, sendDmCallSignal, joinRoom, selectRoom, joinVoiceRoom]);

  const declineIncomingDmCall = useCallback(() => {
    const call = incomingDmCallRef.current;
    if (!call || !currentUser) return;
    dismissedCallIdsRef.current.add(call.callId);
    clearIncomingDmCallState();
    sendDmCallSignal('dm_call:decline', {
      callId: call.callId,
      roomId: call.roomId,
      callerId: call.callerId,
      declinedByUserId: currentUser.id,
      declinedByName: currentUser.name,
    });
  }, [currentUser, clearIncomingDmCallState, sendDmCallSignal]);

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
        ? `${params.replyTo.sender_name}: ${formatChatPreviewText(
            params.replyTo.content,
            Boolean(params.replyTo.image_url)
          )}`.slice(0, 120)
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
      const previewText = formatChatPreviewText(cleanText, Boolean(uploadedImageUrl));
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

      // Check live room state & active Ad Spot so simultaneous requests or requests during an Ad Spot never overwrite or vanish
      let hasCurrentTrack = Boolean(roomStateRef.current?.current_video_id);
      const isSpotCurrentlyAiring = Boolean(
        adSpotSettingsRef.current.active_spot_id && adSpotSettingsRef.current.active_spot_started_at
      );
      if (!hasCurrentTrack && !isSpotCurrentlyAiring) {
        const liveState = await fetchRoomPlayerState().catch(() => null);
        if (liveState?.current_video_id) {
          hasCurrentTrack = true;
          setRoomState(liveState);
        }
      }
      const shouldStartImmediately = !hasCurrentTrack && !isSpotCurrentlyAiring;
      const serverNowIso = new Date(getServerNowMs()).toISOString();

      const { item, nextRoomState } = await enqueueYouTubeTrack({
        meta,
        requestedById: currentUser.id,
        requestedByName: currentUser.name,
        startImmediately: shouldStartImmediately,
        serverNowIso,
      });

      if (item.status === 'queued') {
        setQueue((prev) => {
          if (prev.some((q) => q.id === item.id)) return prev;
          return [...prev, item];
        });
      }

      if (nextRoomState) {
        setRoomState(nextRoomState);
        broadcastPlayerSync(nextRoomState);
      }
      broadcastQueueSync();

      onShowToast?.(
        'success',
        shouldStartImmediately ? 'เริ่มเปิดเพลงแล้ว' : 'เพิ่มเพลงเข้าคิวแล้ว',
        meta.title
      );
    },
    [
      currentUser,
      canRequestMusic,
      canControlMusic,
      getServerNowMs,
      broadcastPlayerSync,
      broadcastQueueSync,
      onShowToast,
    ]
  );

  const runAutoPlayFallback = useCallback(
    async (opts?: {
      previousVideoId?: string | null;
      previousAuthor?: string | null;
      genreOverride?: AutoPlayGenreId;
      silent?: boolean;
      allowWhenPlaying?: boolean;
    }): Promise<boolean> => {
      if (autoPlayInFlightRef.current) return false;
      autoPlayInFlightRef.current = true;
      setIsAutoPlayLoading(true);
      try {
        // Double-check live DB state first: if someone just added a track or started playing, respect that!
        if (!opts?.allowWhenPlaying) {
          const [liveState, liveQueue] = await Promise.all([
            fetchRoomPlayerState().catch(() => null),
            fetchActiveMusicQueue().catch(() => []),
          ]);
          if (liveState?.current_video_id) {
            setRoomState(liveState);
            return false;
          }
          const waiting = liveQueue.filter((q) => q.status === 'queued');
          if (waiting.length > 0) {
            const nextQueued = await advanceToNextQueuedTrack({
              previousQueueId: null,
              markPreviousAs: 'played',
              updatedBy: currentUser?.name || 'Auto DJ',
              serverNowIso: new Date(getServerNowMs()).toISOString(),
              shuffle: isShuffleEnabledRef.current,
            });
            if (nextQueued) {
              setRoomState(nextQueued);
              broadcastPlayerSync(nextQueued);
              return true;
            }
          }
        }

        const chosenGenre = opts?.genreOverride || autoPlayGenreRef.current;
        const picked = await pickNextAutoPlayTrack({
          genre: chosenGenre,
          currentVideoId: opts?.previousVideoId ?? roomStateRef.current?.current_video_id ?? null,
          currentAuthor: opts?.previousAuthor ?? roomStateRef.current?.current_author ?? null,
        });

        if (!picked) {
          if (!opts?.silent) {
            onShowToast?.(
              'info',
              'ไม่พบเพลงสำหรับเล่นอัตโนมัติในขณะนี้',
              'ลองเปลี่ยนแนวเพลง หรือค้นหาเพลงเพิ่มเข้าคิวด้วยตนเอง'
            );
          }
          return false;
        }

        // Mark ONLY the currently playing track as skipped (never pop/consume waiting user queue!)
        const latestBeforeInsert = roomStateRef.current;
        if (opts?.allowWhenPlaying && latestBeforeInsert?.current_queue_id) {
          await markQueueTrackStatus(latestBeforeInsert.current_queue_id, 'skipped').catch(() => {});
        }

        const serverNowIso = new Date(getServerNowMs()).toISOString();
        const { item, nextRoomState } = await enqueueYouTubeTrack({
          meta: picked.meta,
          requestedById: 'auto_dj',
          requestedByName: picked.sourceLabel,
          startImmediately: true,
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

        if (!opts?.silent) {
          onShowToast?.('success', `เริ่มเล่นอัตโนมัติ (${picked.sourceLabel})`, picked.meta.title);
        }
        return true;
      } catch (err) {
        if (!opts?.silent) {
          onShowToast?.(
            'error',
            'ไม่สามารถเปิดเพลงอัตโนมัติได้',
            err instanceof Error ? err.message : 'กรุณาลองใหม่อีกครั้ง'
          );
        }
        return false;
      } finally {
        autoPlayInFlightRef.current = false;
        setIsAutoPlayLoading(false);
      }
    },
    [currentUser, getServerNowMs, broadcastPlayerSync, onShowToast]
  );

  useEffect(() => {
    runAutoPlayFallbackRef.current = runAutoPlayFallback;
  }, [runAutoPlayFallback]);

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
        shuffle: isShuffleEnabledRef.current,
      });
      if (nextState) {
        setRoomState(nextState);
        broadcastPlayerSync(nextState);
        if (!nextState.current_video_id && isAutoPlayEnabledRef.current) {
          await runAutoPlayFallback({ silent: false });
        }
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
    runAutoPlayFallback,
    onShowToast,
  ]);

  const skipTrack = useCallback(async () => {
    if (!currentUser || !canControlMusic) {
      onShowToast?.('error', 'ไม่มีสิทธิ์ควบคุมเพลง', 'เฉพาะแอดมินและหัวหน้างานเท่านั้นที่ข้ามเพลงได้');
      return;
    }
    const latest = roomStateRef.current;
    const prevVideoId = latest?.current_video_id || null;
    const prevAuthor = latest?.current_author || null;
    const nextState = await advanceToNextQueuedTrack({
      previousQueueId: latest?.current_queue_id || null,
      markPreviousAs: 'skipped',
      updatedBy: currentUser.name,
      serverNowIso: new Date(getServerNowMs()).toISOString(),
      shuffle: isShuffleEnabledRef.current,
    });
    if (nextState) {
      setRoomState(nextState);
      if (nextState.current_queue_id) {
        setQueue((prev) => prev.filter((q) => q.id !== nextState.current_queue_id));
      }
      broadcastPlayerSync(nextState);
      broadcastQueueSync();
      if (!nextState.current_video_id && isAutoPlayEnabledRef.current) {
        await runAutoPlayFallback({
          previousVideoId: prevVideoId,
          previousAuthor: prevAuthor,
          silent: false,
        });
      }
    }
  }, [
    currentUser,
    canControlMusic,
    getServerNowMs,
    broadcastPlayerSync,
    broadcastQueueSync,
    runAutoPlayFallback,
    onShowToast,
  ]);

  const toggleShuffle = useCallback(() => {
    if (!currentUser || !canControlMusic) {
      onShowToast?.('error', 'ไม่มีสิทธิ์ควบคุมเพลง', 'เฉพาะแอดมินและหัวหน้างานเท่านั้นที่ปรับโหมดสุ่มเพลงได้');
      return;
    }
    const next = !isShuffleEnabledRef.current;
    const now = Date.now();
    isShuffleEnabledRef.current = next;
    shuffleUpdatedAtRef.current = now;
    setIsShuffleEnabled(next);
    try {
      localStorage.setItem(SHUFFLE_STORAGE_KEY, String(next));
    } catch {
      // ignore
    }
    if (channelRef.current) {
      void channelRef.current.send({
        type: 'broadcast',
        event: 'player:shuffle',
        payload: {
          enabled: next,
          updatedAt: now,
          updatedBy: currentUser.name,
        },
      });
    }
    void trackCurrentPresence({ shuffleEnabled: next, shuffleUpdatedAt: now });
    onShowToast?.(
      'info',
      next ? 'เปิดโหมดสุ่มเล่นเพลงแล้ว' : 'ปิดโหมดสุ่มเล่นเพลงแล้ว',
      next
        ? 'ระบบจะสุ่มเพลงถัดไปจากคิวอัตโนมัติทั้งห้อง'
        : 'ระบบจะเล่นเพลงเรียงตามลำดับคิวตามปกติ'
    );
  }, [currentUser, canControlMusic, trackCurrentPresence, onShowToast]);

  const setAutoPlayGenre = useCallback(
    (genre: AutoPlayGenreId) => {
      if (!currentUser || !canControlMusic) {
        onShowToast?.('error', 'ไม่มีสิทธิ์ควบคุมเพลง', 'เฉพาะแอดมินและหัวหน้างานเท่านั้นที่เปลี่ยนแนวเพลงอัตโนมัติได้');
        return;
      }
      const preset = getAutoPlayGenrePreset(genre);
      const now = Date.now();
      autoPlayGenreRef.current = preset.id;
      autoPlayUpdatedAtRef.current = now;
      setAutoPlayGenreState(preset.id);
      try {
        localStorage.setItem(AUTO_PLAY_GENRE_STORAGE_KEY, preset.id);
      } catch {
        // ignore
      }
      if (channelRef.current) {
        void channelRef.current.send({
          type: 'broadcast',
          event: 'player:autoplay',
          payload: {
            enabled: isAutoPlayEnabledRef.current,
            genre: preset.id,
            updatedAt: now,
            updatedBy: currentUser.name,
          },
        });
      }
      void trackCurrentPresence({
        autoPlayEnabled: isAutoPlayEnabledRef.current,
        autoPlayGenre: preset.id,
        autoPlayUpdatedAt: now,
      });
      onShowToast?.('info', `เปลี่ยนแนวเล่นอัตโนมัติเป็น "${preset.shortLabel}"`, 'มีผลทันทีเมื่อเพลงถัดไปเริ่มเล่น');
    },
    [currentUser, canControlMusic, trackCurrentPresence, onShowToast]
  );

  const toggleAutoPlay = useCallback(async () => {
    if (!currentUser || !canControlMusic) {
      onShowToast?.('error', 'ไม่มีสิทธิ์ควบคุมเพลง', 'เฉพาะแอดมินและหัวหน้างานเท่านั้นที่เปิด-ปิดโหมดเล่นอัตโนมัติได้');
      return;
    }
    const next = !isAutoPlayEnabledRef.current;
    const now = Date.now();
    isAutoPlayEnabledRef.current = next;
    autoPlayUpdatedAtRef.current = now;
    setIsAutoPlayEnabled(next);
    try {
      localStorage.setItem(AUTO_PLAY_STORAGE_KEY, String(next));
    } catch {
      // ignore
    }
    if (channelRef.current) {
      void channelRef.current.send({
        type: 'broadcast',
        event: 'player:autoplay',
        payload: {
          enabled: next,
          genre: autoPlayGenreRef.current,
          updatedAt: now,
          updatedBy: currentUser.name,
        },
      });
    }
    void trackCurrentPresence({
      autoPlayEnabled: next,
      autoPlayGenre: autoPlayGenreRef.current,
      autoPlayUpdatedAt: now,
    });

    if (next) {
      const preset = getAutoPlayGenrePreset(autoPlayGenreRef.current);
      // If stage is currently idle with no track, start playing automatically right away!
      if (!roomStateRef.current?.current_video_id) {
        onShowToast?.('info', 'เปิดโหมดเล่นอัตโนมัติแล้ว', `กำลังเลือกเพลงแนว ${preset.shortLabel} ให้ห้องแชท...`);
        await runAutoPlayFallback({ silent: false });
      } else {
        onShowToast?.(
          'info',
          'เปิดโหมดเล่นอัตโนมัติแล้ว',
          `ระบบจะเล่นคิวที่ขอก่อน และเติมเพลงแนว "${preset.shortLabel}" ต่อให้อัตโนมัติเมื่อคิวหมด`
        );
      }
    } else {
      onShowToast?.('info', 'ปิดโหมดเล่นอัตโนมัติแล้ว', 'เมื่อคิวเพลงหมด ระบบจะหยุดเล่นตามปกติ');
    }
  }, [currentUser, canControlMusic, trackCurrentPresence, runAutoPlayFallback, onShowToast]);

  const startAutoPlayNow = useCallback(
    async (genreOverride?: AutoPlayGenreId) => {
      if (!currentUser || !canControlMusic) {
        onShowToast?.('error', 'ไม่มีสิทธิ์ควบคุมเพลง', 'เฉพาะแอดมินและหัวหน้างานเท่านั้นที่สั่งเปิดเพลงอัตโนมัติได้');
        return;
      }
      const nextGenre = genreOverride
        ? getAutoPlayGenrePreset(genreOverride).id
        : autoPlayGenreRef.current;
      const now = Date.now();
      isAutoPlayEnabledRef.current = true;
      autoPlayGenreRef.current = nextGenre;
      autoPlayUpdatedAtRef.current = now;
      setIsAutoPlayEnabled(true);
      setAutoPlayGenreState(nextGenre);
      try {
        localStorage.setItem(AUTO_PLAY_STORAGE_KEY, 'true');
        localStorage.setItem(AUTO_PLAY_GENRE_STORAGE_KEY, nextGenre);
      } catch {
        // ignore
      }
      if (channelRef.current) {
        void channelRef.current.send({
          type: 'broadcast',
          event: 'player:autoplay',
          payload: {
            enabled: true,
            genre: nextGenre,
            updatedAt: now,
            updatedBy: currentUser.name,
          },
        });
      }
      void trackCurrentPresence({
        autoPlayEnabled: true,
        autoPlayGenre: nextGenre,
        autoPlayUpdatedAt: now,
      });

      await runAutoPlayFallback({
        genreOverride: nextGenre,
        silent: false,
        allowWhenPlaying: Boolean(roomStateRef.current?.current_video_id),
      });
    },
    [currentUser, canControlMusic, trackCurrentPresence, runAutoPlayFallback, onShowToast]
  );

  const playRandomQueuedTrack = useCallback(async () => {
    if (!currentUser || !canControlMusic) {
      onShowToast?.('error', 'ไม่มีสิทธิ์ควบคุมเพลง', 'เฉพาะแอดมินและหัวหน้างานเท่านั้นที่สุ่มเปลี่ยนเพลงได้');
      return;
    }
    const latest = roomStateRef.current;
    const nextState = await advanceToNextQueuedTrack({
      previousQueueId: latest?.current_queue_id || null,
      markPreviousAs: 'skipped',
      updatedBy: currentUser.name,
      serverNowIso: new Date(getServerNowMs()).toISOString(),
      shuffle: true,
    });
    if (nextState) {
      setRoomState(nextState);
      if (nextState.current_queue_id) {
        setQueue((prev) => prev.filter((q) => q.id !== nextState.current_queue_id));
      }
      broadcastPlayerSync(nextState);
      broadcastQueueSync();
      if (nextState.current_title) {
        onShowToast?.('success', 'สุ่มเล่นเพลงถัดไปแล้ว', nextState.current_title);
      }
    }
  }, [currentUser, canControlMusic, getServerNowMs, broadcastPlayerSync, broadcastQueueSync, onShowToast]);

  const isAdSpotOnAir = Boolean(
    adSpotSettings.active_spot_id &&
      adSpotSettings.active_spot_audio_url &&
      adSpotSettings.active_spot_started_at
  );

  const broadcastSpotSync = useCallback((settings: ChatAdSpotSettings) => {
    if (!channelRef.current) return;
    void channelRef.current.send({
      type: 'broadcast',
      event: 'spot:sync',
      payload: { settings },
    });
  }, []);

  const stopLocalPreviewAudio = useCallback(() => {
    if (previewAudioRef.current) {
      try {
        previewAudioRef.current.pause();
        previewAudioRef.current.src = '';
      } catch {
        // ignore
      }
      previewAudioRef.current = null;
    }
    setPreviewingSpotId(null);
  }, []);

  const finishActiveAdSpot = useCallback(
    async (expectedSpotKey: string, forcedByUser = false) => {
      if (!expectedSpotKey) return;
      if (!forcedByUser && finishingSpotKeyRef.current === expectedSpotKey) return;
      finishingSpotKeyRef.current = expectedSpotKey;

      try {
        const currentSettings = adSpotSettingsRef.current;
        const liveSettings = forcedByUser
          ? currentSettings
          : await fetchChatAdSpotSettings().catch(() => currentSettings);

        const liveKey = buildSpotKey(
          liveSettings.active_spot_id,
          liveSettings.active_spot_started_at
        );

        if (!liveKey) return;
        if (!forcedByUser && liveKey !== expectedSpotKey) return;

        const prevMode = liveSettings.active_spot_mode;
        const shouldResumePausedTrack = Boolean(liveSettings.resume_was_playing);
        const actorName = currentUser?.name || 'ระบบสปอตอัตโนมัติ';

        // Atomically claim & clear active spot so only ONE peer advances the music queue!
        const clearedSpotSettings = liveSettings.active_spot_id
          ? await claimAndClearActiveAdSpot({
              expectedActiveSpotId: liveSettings.active_spot_id,
              updatedBy: actorName,
            })
          : null;

        if (!clearedSpotSettings) {
          // Another peer already finished this ad spot and advanced the queue
          return;
        }

        // Stop local HTML5 spot audio cleanly without losing Safari/Chrome unlock state
        loadedSpotKeyRef.current = null;
        liveSpotAnchorRef.current = null;
        if (spotAudioRef.current) {
          try {
            spotAudioRef.current.onloadedmetadata = null;
            spotAudioRef.current.oncanplay = null;
            spotAudioRef.current.ontimeupdate = null;
            spotAudioRef.current.onended = null;
            spotAudioRef.current.onerror = null;
            spotAudioRef.current.pause();
            spotAudioRef.current.currentTime = 0;
          } catch {
            // ignore
          }
        }
        setActiveSpotTimeSec(0);
        setActiveSpotDurationSec(0);
        setAdSpotSettings(clearedSpotSettings);
        broadcastSpotSync(clearedSpotSettings);

        const serverNowMs = getServerNowMs();
        const serverNowIso = new Date(serverNowMs).toISOString();

        if (prevMode === 'interrupt') {
          if (shouldResumePausedTrack) {
            const liveRoom =
              (await fetchRoomPlayerState().catch(() => null)) || roomStateRef.current;
            if (liveRoom?.current_video_id && !liveRoom.is_playing) {
              const resumeAt = Math.max(0, Math.floor(liveRoom.paused_at_seconds || 0));
              const adjustedStartIso = new Date(serverNowMs - resumeAt * 1000).toISOString();
              const resumedState = await upsertRoomPlayerState({
                ...liveRoom,
                is_playing: true,
                started_at: adjustedStartIso,
                paused_at_seconds: resumeAt,
                updated_by: actorName,
              });
              setRoomState(resumedState);
              broadcastPlayerSync(resumedState);
              syncPlayerToRoomState(resumedState, true);
            }
          }
          return;
        }

        // Between-songs spot finished -> advance to next queued song or Hybrid Auto-Play
        const nextState = await advanceToNextQueuedTrack({
          previousQueueId: null,
          markPreviousAs: 'played',
          updatedBy: actorName,
          serverNowIso,
          shuffle: isShuffleEnabledRef.current,
        });
        if (nextState) {
          setRoomState(nextState);
          broadcastPlayerSync(nextState);
          if (!nextState.current_video_id && isAutoPlayEnabledRef.current) {
            void runAutoPlayFallback({
              previousVideoId: lastEndedSongMetaRef.current.videoId,
              previousAuthor: lastEndedSongMetaRef.current.author,
              silent: true,
            });
          }
        }
      } catch (err) {
        console.warn('[ChatLounge] finishActiveAdSpot failed:', err);
      } finally {
        window.setTimeout(() => {
          if (finishingSpotKeyRef.current === expectedSpotKey) {
            finishingSpotKeyRef.current = null;
          }
        }, 1200);
      }
    },
    [
      currentUser,
      getServerNowMs,
      broadcastSpotSync,
      broadcastPlayerSync,
      syncPlayerToRoomState,
      runAutoPlayFallback,
    ]
  );

  useEffect(() => {
    finishActiveAdSpotRef.current = finishActiveAdSpot;
  }, [finishActiveAdSpot]);

  const importAdSpotFile = useCallback(
    async (file: File, customTitle?: string) => {
      if (!currentUser || !canControlMusic) {
        onShowToast?.(
          'error',
          'ไม่มีสิทธิ์นำเข้าสปอต',
          'เฉพาะผู้ที่มีสิทธิ์ควบคุมเพลงเท่านั้นที่นำเข้าไฟล์เสียงได้'
        );
        return;
      }
      setIsUploadingAdSpot(true);
      try {
        const nextOrder =
          adSpotsRef.current.reduce((max, item) => Math.max(max, item.sort_order ?? 0), -1) + 1;
        const created = await uploadAndCreateAdSpot({
          file,
          title: customTitle,
          uploadedById: currentUser.id,
          uploadedByName: currentUser.name,
          sortOrder: nextOrder,
        });
        setAdSpotsSchemaMissing(false);
        setAdSpots((prev) => {
          if (prev.some((item) => item.id === created.id)) return prev;
          return [...prev, created].sort(
            (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)
          );
        });
        onShowToast?.('success', 'นำเข้าไฟล์สปอตเรียบร้อยแล้ว', created.title);
      } catch (err: any) {
        if (isAdSpotSchemaMissingError(err)) {
          setAdSpotsSchemaMissing(true);
          onShowToast?.(
            'error',
            'ยังไม่ได้ติดตั้งตารางและที่เก็บไฟล์สปอตบน Supabase',
            'กรุณาคัดลอกสคริปต์ SQL ในแท็บ "สปอต" ไปรันใน Supabase SQL Editor ก่อนใช้งาน'
          );
        } else {
          onShowToast?.(
            'error',
            'นำเข้าไฟล์เสียงไม่สำเร็จ',
            err?.message || 'กรุณาตรวจสอบชนิดและขนาดไฟล์เสียงอีกครั้ง'
          );
        }
        throw err;
      } finally {
        setIsUploadingAdSpot(false);
      }
    },
    [currentUser, canControlMusic, onShowToast]
  );

  const toggleAdSpotItemEnabled = useCallback(
    async (spot: ChatAdSpot) => {
      if (!currentUser || !canControlMusic) {
        onShowToast?.('error', 'ไม่มีสิทธิ์แก้ไขสปอต', 'เฉพาะผู้ควบคุมเพลงเท่านั้นที่ปรับสถานะสปอตได้');
        return;
      }
      try {
        const updated = await updateChatAdSpot(spot.id, { is_enabled: !spot.is_enabled });
        setAdSpots((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      } catch (err: any) {
        onShowToast?.('error', 'อัปเดตสปอตไม่สำเร็จ', err?.message || 'ลองใหม่อีกครั้ง');
      }
    },
    [currentUser, canControlMusic, onShowToast]
  );

  const renameAdSpot = useCallback(
    async (spot: ChatAdSpot, nextTitle: string) => {
      if (!currentUser || !canControlMusic) {
        onShowToast?.('error', 'ไม่มีสิทธิ์แก้ไขสปอต', 'เฉพาะผู้ควบคุมเพลงเท่านั้นที่แก้ไขชื่อสปอตได้');
        return;
      }
      const trimmed = nextTitle.trim();
      if (!trimmed) return;
      try {
        const updated = await updateChatAdSpot(spot.id, { title: trimmed });
        setAdSpots((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
        onShowToast?.('success', 'เปลี่ยนชื่อสปอตแล้ว', trimmed);
      } catch (err: any) {
        onShowToast?.('error', 'เปลี่ยนชื่อสปอตไม่สำเร็จ', err?.message || 'ลองใหม่อีกครั้ง');
      }
    },
    [currentUser, canControlMusic, onShowToast]
  );

  const reorderAdSpot = useCallback(
    async (spot: ChatAdSpot, direction: 'up' | 'down') => {
      if (!currentUser || !canControlMusic) return;
      const list = [...adSpotsRef.current].sort((a, b) => {
        if ((a.sort_order ?? 0) !== (b.sort_order ?? 0)) {
          return (a.sort_order ?? 0) - (b.sort_order ?? 0);
        }
        return a.created_at.localeCompare(b.created_at);
      });
      const idx = list.findIndex((item) => item.id === spot.id);
      if (idx === -1) return;
      const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (swapIdx < 0 || swapIdx >= list.length) return;

      const reordered = [...list];
      const [moved] = reordered.splice(idx, 1);
      reordered.splice(swapIdx, 0, moved);

      const normalized = reordered.map((item, index) => ({
        ...item,
        sort_order: index,
      }));
      setAdSpots(normalized);

      try {
        await Promise.all([
          updateChatAdSpot(normalized[idx].id, { sort_order: normalized[idx].sort_order }),
          updateChatAdSpot(normalized[swapIdx].id, { sort_order: normalized[swapIdx].sort_order }),
        ]);
      } catch (err: any) {
        onShowToast?.('error', 'จัดลำดับสปอตไม่สำเร็จ', err?.message || 'ลองใหม่อีกครั้ง');
      }
    },
    [currentUser, canControlMusic, onShowToast]
  );

  const skipActiveAdSpot = useCallback(async () => {
    if (!currentUser || !canControlMusic) {
      onShowToast?.('error', 'ไม่มีสิทธิ์ข้ามสปอต', 'เฉพาะผู้ควบคุมเพลงเท่านั้นที่ข้ามสปอตได้');
      return;
    }
    const latestSpot = adSpotSettingsRef.current;
    const spotKey = buildSpotKey(latestSpot.active_spot_id, latestSpot.active_spot_started_at);
    if (!spotKey) return;
    await finishActiveAdSpot(spotKey, true);
    onShowToast?.('info', 'ข้ามสปอตโฆษณาแล้ว', 'กลับเข้าสู่ระบบเล่นเพลงตามปกติ');
  }, [currentUser, canControlMusic, buildSpotKey, finishActiveAdSpot, onShowToast]);

  const removeAdSpot = useCallback(
    async (spot: ChatAdSpot) => {
      if (!currentUser || !canControlMusic) {
        onShowToast?.('error', 'ไม่มีสิทธิ์ลบสปอต', 'เฉพาะผู้ควบคุมเพลงเท่านั้นที่ลบไฟล์สปอตได้');
        return;
      }
      if (previewingSpotId === spot.id) {
        stopLocalPreviewAudio();
      }
      if (adSpotSettingsRef.current.active_spot_id === spot.id) {
        await skipActiveAdSpot();
      }
      try {
        await deleteChatAdSpot(spot);
        setAdSpots((prev) => prev.filter((item) => item.id !== spot.id));
        onShowToast?.('info', 'ลบสปอตโฆษณาแล้ว', spot.title);
      } catch (err: any) {
        onShowToast?.('error', 'ลบสปอตไม่สำเร็จ', err?.message || 'ลองใหม่อีกครั้ง');
      }
    },
    [currentUser, canControlMusic, previewingSpotId, stopLocalPreviewAudio, skipActiveAdSpot, onShowToast]
  );

  const updateAdSpotSettings = useCallback(
    async (
      patch: Partial<Pick<ChatAdSpotSettings, 'is_enabled' | 'every_n_songs' | 'rotation_mode'>>
    ) => {
      if (!currentUser || !canControlMusic) {
        onShowToast?.('error', 'ไม่มีสิทธิ์ตั้งค่าสปอต', 'เฉพาะผู้ควบคุมเพลงเท่านั้นที่เปลี่ยนการตั้งค่าสปอตได้');
        return;
      }
      try {
        const latest = adSpotSettingsRef.current;
        const nextEvery =
          patch.every_n_songs !== undefined
            ? Math.max(1, Math.min(50, Math.round(patch.every_n_songs)))
            : latest.every_n_songs;
        const updated = await upsertChatAdSpotSettings({
          ...latest,
          ...patch,
          every_n_songs: nextEvery,
          updated_by: currentUser.name,
        });
        setAdSpotSettings(updated);
        broadcastSpotSync(updated);
      } catch (err: any) {
        if (isAdSpotSchemaMissingError(err)) {
          setAdSpotsSchemaMissing(true);
        }
        onShowToast?.('error', 'บันทึกการตั้งค่าสปอตไม่สำเร็จ', err?.message || 'ลองใหม่อีกครั้ง');
      }
    },
    [currentUser, canControlMusic, broadcastSpotSync, onShowToast]
  );

  const playAdSpotNow = useCallback(
    async (spot: ChatAdSpot) => {
      if (!currentUser || !canControlMusic) {
        onShowToast?.(
          'error',
          'ไม่มีสิทธิ์ยิงสปอตโฆษณา',
          'เฉพาะผู้ควบคุมเพลงเท่านั้นที่ยิงสปอตออกอากาศให้ทั้งห้องได้'
        );
        return;
      }
      if (!spot.audio_url) {
        onShowToast?.('error', 'ไม่พบไฟล์เสียงสปอต', 'กรุณานำเข้าไฟล์เสียงใหม่อีกครั้ง');
        return;
      }

      stopLocalPreviewAudio();
      unlockSpotAudioElement();

      try {
        const serverNowMs = getServerNowMs();
        const serverNowIso = new Date(serverNowMs).toISOString();
        const latestRoom = roomStateRef.current;
        const hadPlayingTrack = Boolean(latestRoom?.current_video_id && latestRoom?.is_playing);

        if (latestRoom?.current_video_id && latestRoom.is_playing) {
          let exactSec = Math.max(0, latestRoom.paused_at_seconds || 0);
          try {
            const ytTime = ytPlayerRef.current?.getCurrentTime?.();
            if (typeof ytTime === 'number' && Number.isFinite(ytTime) && ytTime >= 0) {
              exactSec = Math.floor(ytTime);
            } else if (latestRoom.started_at) {
              const startedMs = new Date(latestRoom.started_at).getTime();
              if (Number.isFinite(startedMs)) {
                exactSec = Math.max(0, Math.floor((serverNowMs - startedMs) / 1000));
              }
            }
          } catch {
            // fallback to existing paused_at_seconds
          }

          try {
            ytPlayerRef.current?.pauseVideo?.();
          } catch {
            // ignore
          }

          const pausedRoomState = await upsertRoomPlayerState({
            ...latestRoom,
            is_playing: false,
            started_at: null,
            paused_at_seconds: exactSec,
            updated_by: currentUser.name,
          });
          setRoomState(pausedRoomState);
          broadcastPlayerSync(pausedRoomState);
        }

        const latestSettings = adSpotSettingsRef.current;
        const spotIndex = adSpotsRef.current.findIndex((item) => item.id === spot.id);
        const nextSpotSettings = await upsertChatAdSpotSettings({
          ...latestSettings,
          songs_since_last_spot: 0,
          last_spot_index: spotIndex >= 0 ? spotIndex : latestSettings.last_spot_index,
          active_spot_id: spot.id,
          active_spot_title: spot.title,
          active_spot_audio_url: spot.audio_url,
          active_spot_duration: spot.duration_seconds || 0,
          active_spot_mode: 'interrupt',
          active_spot_started_at: serverNowIso,
          resume_was_playing: hadPlayingTrack,
          updated_by: currentUser.name,
        });

        const nextKey = buildSpotKey(
          nextSpotSettings.active_spot_id,
          nextSpotSettings.active_spot_started_at
        );
        if (nextKey) {
          liveSpotAnchorRef.current = { spotKey: nextKey, localStartMs: Date.now() };
        }

        setAdSpotSettings(nextSpotSettings);
        broadcastSpotSync(nextSpotSettings);
        onShowToast?.(
          'success',
          'กำลังออกอากาศสปอตโฆษณา',
          hadPlayingTrack
            ? `${spot.title} (จะกลับมาเล่นเพลงต่ออัตโนมัติเมื่อจบสปอต)`
            : spot.title
        );
      } catch (err: any) {
        if (isAdSpotSchemaMissingError(err)) {
          setAdSpotsSchemaMissing(true);
        }
        onShowToast?.('error', 'เปิดสปอตไม่สำเร็จ', err?.message || 'ลองใหม่อีกครั้ง');
      }
    },
    [
      currentUser,
      canControlMusic,
      stopLocalPreviewAudio,
      unlockSpotAudioElement,
      buildSpotKey,
      getServerNowMs,
      broadcastPlayerSync,
      broadcastSpotSync,
      onShowToast,
    ]
  );

  const togglePreviewAdSpot = useCallback(
    (spot: ChatAdSpot) => {
      if (previewingSpotId === spot.id) {
        stopLocalPreviewAudio();
        return;
      }
      stopLocalPreviewAudio();
      if (!spot.audio_url) return;

      const audio = new Audio(spot.audio_url);
      audio.volume = isMuted ? 0.5 : Math.max(0.25, Math.min(1, volume / 100));
      previewAudioRef.current = audio;
      setPreviewingSpotId(spot.id);

      audio.onended = () => {
        if (previewAudioRef.current === audio) {
          previewAudioRef.current = null;
          setPreviewingSpotId(null);
        }
      };
      audio.onerror = () => {
        if (previewAudioRef.current === audio) {
          previewAudioRef.current = null;
          setPreviewingSpotId(null);
        }
        onShowToast?.('error', 'ไม่สามารถเล่นไฟล์ตัวอย่างได้', 'ตรวจสอบไฟล์เสียงหรือการเชื่อมต่ออีกครั้ง');
      };

      void audio.play().catch(() => {
        if (previewAudioRef.current === audio) {
          previewAudioRef.current = null;
          setPreviewingSpotId(null);
        }
        onShowToast?.('error', 'เบราว์เซอร์บล็อกการเล่นเสียงตัวอย่าง', 'กรุณากดปุ่มฟังตัวอย่างอีกครั้ง');
      });
    },
    [previewingSpotId, stopLocalPreviewAudio, isMuted, volume, onShowToast]
  );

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
      setQueue((prev) => prev.filter((q) => q.id !== item.id));
      broadcastPlayerSync(nextState);
      broadcastQueueSync();
    },
    [currentUser, canControlMusic, getServerNowMs, broadcastPlayerSync, broadcastQueueSync, onShowToast]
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
      broadcastQueueSync();
    },
    [canControlMusic, currentUser, onShowToast, skipTrack, broadcastQueueSync]
  );

  const clearQueue = useCallback(async () => {
    if (!canControlMusic) {
      onShowToast?.('error', 'ไม่มีสิทธิ์ล้างคิวเพลง', 'เฉพาะแอดมินและหัวหน้างานเท่านั้นที่ล้างคิวเพลงได้');
      return;
    }
    await clearWaitingMusicQueue();
    setQueue([]);
    broadcastQueueSync();
  }, [canControlMusic, onShowToast, broadcastQueueSync]);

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
    if (isAdSpotOnAir && spotAudioRef.current) {
      try {
        const audio = spotAudioRef.current;
        const active = adSpotSettingsRef.current;
        if (active.active_spot_audio_url && audio.src !== active.active_spot_audio_url) {
          audio.src = active.active_spot_audio_url;
        }
        audio.muted = false;
        audio.volume = Math.max(0, Math.min(1, volume / 100));
        void audio
          .play()
          .then(() => {
            spotAudioUnlockedRef.current = true;
            setIsMuted(false);
            setPlayerBlockedAutoplay(false);
          })
          .catch(() => {
            // ignore
          });
      } catch {
        // ignore
      }
      return;
    }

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
  }, [volume, isAdSpotOnAir]);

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
      isShuffleEnabled,
      isAutoPlayEnabled,
      autoPlayGenre,
      isAutoPlayLoading,
      adSpots,
      adSpotSettings,
      adSpotsSchemaMissing,
      isUploadingAdSpot,
      isAdSpotOnAir,
      activeSpotTimeSec,
      activeSpotDurationSec,
      previewingSpotId,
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
      incomingDmCall,
      outgoingDmCall,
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
      acceptIncomingDmCall,
      declineIncomingDmCall,
      requestYouTubeTrack,
      togglePlayPause,
      skipTrack,
      toggleShuffle,
      toggleAutoPlay,
      setAutoPlayGenre,
      startAutoPlayNow,
      playRandomQueuedTrack,
      importAdSpotFile,
      toggleAdSpotItemEnabled,
      renameAdSpot,
      reorderAdSpot,
      removeAdSpot,
      updateAdSpotSettings,
      playAdSpotNow,
      skipActiveAdSpot,
      togglePreviewAdSpot,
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
      isShuffleEnabled,
      isAutoPlayEnabled,
      autoPlayGenre,
      isAutoPlayLoading,
      adSpots,
      adSpotSettings,
      adSpotsSchemaMissing,
      isUploadingAdSpot,
      isAdSpotOnAir,
      activeSpotTimeSec,
      activeSpotDurationSec,
      previewingSpotId,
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
      incomingDmCall,
      outgoingDmCall,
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
      acceptIncomingDmCall,
      declineIncomingDmCall,
      requestYouTubeTrack,
      togglePlayPause,
      skipTrack,
      toggleShuffle,
      toggleAutoPlay,
      setAutoPlayGenre,
      startAutoPlayNow,
      playRandomQueuedTrack,
      importAdSpotFile,
      toggleAdSpotItemEnabled,
      renameAdSpot,
      reorderAdSpot,
      removeAdSpot,
      updateAdSpotSettings,
      playAdSpotNow,
      skipActiveAdSpot,
      togglePreviewAdSpot,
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

      {/* Persistent mounted HTML5 Audio element for Ad Spots — unlocked synchronously on joinRoom / user gesture */}
      <audio ref={spotAudioRef} playsInline preload="auto" className="hidden" aria-hidden="true" />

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
