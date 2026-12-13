import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Database,
  ExternalLink,
  Hash,
  HeadphoneOff,
  Headphones,
  Image as ImageIcon,
  ListMusic,
  Loader2,
  Lock,
  LogOut,
  MessageCircle,
  MessageSquare,
  Mic,
  MicOff,
  Music2,
  Pause,
  PhoneCall,
  PhoneOff,
  Pin,
  PinOff,
  Play,
  Plus,
  RefreshCw,
  Reply,
  Search,
  Send,
  SkipForward,
  Trash2,
  Tv,
  UserPlus,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { StaffUser } from '../types';
import { ExtendedPresenceMember, useChatLounge } from '../contexts/ChatLoungeContext';
import { CHAT_LOUNGE_ROOM_ID, CHAT_LOUNGE_SCHEMA_SQL } from '../services/supabaseClient';
import {
  ChatLoungeMessage,
  ChatRoom,
  ChatRoomCategory,
  YouTubeSearchResultItem,
  extractYouTubeVideoId,
  getDmPartnerId,
  sanitizeSafeHttpsUrl,
  searchYouTubeTracks,
} from '../services/chatLoungeService';
import { getRoleColorStyle } from '../services/permissions';
import { UserAvatar } from './UserAvatar';

interface ChatLoungeViewProps {
  currentUser: StaffUser;
  onShowToast?: (type: 'success' | 'error' | 'info', title: string, message: string) => void;
}

function formatTrackTime(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatMessageTime(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const now = new Date();
    const isSameDay =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();

    const timePart = d.toLocaleTimeString('th-TH', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    if (isSameDay) return timePart;
    const datePart = d.toLocaleDateString('th-TH', {
      day: '2-digit',
      month: 'short',
    });
    return `${datePart} ${timePart}`;
  } catch {
    return '';
  }
}

function renderRoomCategoryIcon(category: ChatRoomCategory, className = 'w-4 h-4') {
  if (category === 'meeting') return <Headphones className={className} />;
  if (category === 'urgent') return <AlertCircle className={className} />;
  if (category === 'dm') return <Lock className={className} />;
  return <Hash className={className} />;
}

export const ChatLoungeView: React.FC<ChatLoungeViewProps> = ({ currentUser, onShowToast }) => {
  const {
    isSupabaseConfigured,
    isJoined,
    connectionStatus,
    schemaMissing,
    multiRoomSchemaNeeded,
    errorMessage,
    publicRooms,
    dmRooms,
    activeRoomId,
    activeRoom,
    unreadByRoom,
    staffDirectory,
    messages,
    pinnedMessages,
    hasMoreMessages,
    isLoadingInitial,
    isLoadingOlder,
    queue,
    roomState,
    onlineMembers,
    voiceOccupancyByRoom,
    typingUsers,
    voiceRoomId,
    voiceRoomName,
    voiceStatus,
    voiceError,
    voiceParticipants,
    isVoiceMuted,
    isVoiceDeafened,
    voiceAudioBlocked,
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
    playerBlockedAutoplay,
    joinRoom,
    leaveRoom,
    refreshRoomData,
    selectRoom,
    createRoom,
    deleteRoom,
    openDirectMessage,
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
  } = useChatLounge();

  // Composer state
  const [draftText, setDraftText] = useState('');
  const [attachedFile, setAttachedFile] = useState<File | null>(null);
  const [attachedPreviewUrl, setAttachedPreviewUrl] = useState<string | null>(null);
  const [replyTarget, setReplyTarget] = useState<ChatLoungeMessage | null>(null);
  const [isSending, setIsSending] = useState(false);

  // YouTube search/request state
  const [youtubeInput, setYoutubeInput] = useState('');
  const [isRequestingTrack, setIsRequestingTrack] = useState(false);
  const [isSearchingTracks, setIsSearchingTracks] = useState(false);
  const [searchResults, setSearchResults] = useState<YouTubeSearchResultItem[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [isSearchDropdownOpen, setIsSearchDropdownOpen] = useState(false);
  const [addingVideoId, setAddingVideoId] = useState<string | null>(null);
  const [isControllingTrack, setIsControllingTrack] = useState(false);

  // Navigation & panels
  const [rightPanelTab, setRightPanelTab] = useState<'members' | 'queue'>('queue');
  const [mobileSection, setMobileSection] = useState<'rooms' | 'chat' | 'queue' | 'members'>('chat');
  const [isMobileMusicExpanded, setIsMobileMusicExpanded] = useState(false);
  const [lightboxImageUrl, setLightboxImageUrl] = useState<string | null>(null);
  const [copiedSql, setCopiedSql] = useState(false);
  const [thumbFailedId, setThumbFailedId] = useState<string | null>(null);
  const [isNearBottom, setIsNearBottom] = useState(true);
  const [dismissedUpgradeBanner, setDismissedUpgradeBanner] = useState(false);

  // Modals: Create Room / DM Picker / Confirm Delete Room
  const [isCreateRoomOpen, setIsCreateRoomOpen] = useState(false);
  const [newRoomName, setNewRoomName] = useState('');
  const [newRoomDesc, setNewRoomDesc] = useState('');
  const [newRoomCategory, setNewRoomCategory] = useState<Exclude<ChatRoomCategory, 'dm'>>('general');
  const [isCreatingRoom, setIsCreatingRoom] = useState(false);

  const [isDmPickerOpen, setIsDmPickerOpen] = useState(false);
  const [dmSearchQuery, setDmSearchQuery] = useState('');
  const [openingDmUserId, setOpeningDmUserId] = useState<string | null>(null);

  const [roomPendingDelete, setRoomPendingDelete] = useState<ChatRoom | null>(null);
  const [isDeletingRoom, setIsDeletingRoom] = useState(false);

  const [isTogglingVoice, setIsTogglingVoice] = useState(false);

  const messageListRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);
  const composerTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const lastMessageIdRef = useRef<string | null>(null);

  // Auto-grow chat composer textarea smoothly as user types
  useEffect(() => {
    const el = composerTextareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextHeight = Math.min(Math.max(el.scrollHeight, 44), 120);
    el.style.height = `${nextHeight}px`;
  }, [draftText, activeRoomId]);

  // Reset scroll tracking & reply when switching rooms
  useEffect(() => {
    lastMessageIdRef.current = null;
    setReplyTarget(null);
    setIsNearBottom(true);
  }, [activeRoomId]);

  // Clean up object URL for attached image preview
  useEffect(() => {
    if (!attachedFile) {
      setAttachedPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(attachedFile);
    setAttachedPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [attachedFile]);

  // Reset broken thumbnail flag when video changes
  useEffect(() => {
    setThumbFailedId(null);
  }, [roomState?.current_video_id]);

  // Auto-scroll to bottom when new messages arrive if user is near bottom
  useEffect(() => {
    const el = messageListRef.current;
    if (!el || messages.length === 0) return;
    const newest = messages[messages.length - 1];
    if (newest.id !== lastMessageIdRef.current) {
      const wasInitial = lastMessageIdRef.current === null;
      lastMessageIdRef.current = newest.id;
      if (wasInitial || isNearBottom || newest.sender_id === currentUser.id) {
        requestAnimationFrame(() => {
          el.scrollTop = el.scrollHeight;
        });
      }
    }
  }, [messages, isNearBottom, currentUser.id]);

  // Close modals on Escape key
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (lightboxImageUrl) setLightboxImageUrl(null);
      else if (roomPendingDelete) setRoomPendingDelete(null);
      else if (isCreateRoomOpen) setIsCreateRoomOpen(false);
      else if (isDmPickerOpen) setIsDmPickerOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [lightboxImageUrl, roomPendingDelete, isCreateRoomOpen, isDmPickerOpen]);

  // Helper lookups for online status & staff info
  const onlineMemberById = useMemo(() => {
    const map = new Map<string, ExtendedPresenceMember>();
    onlineMembers.forEach((m) => map.set(m.userId, m));
    return map;
  }, [onlineMembers]);

  const staffById = useMemo(() => {
    const map = new Map<string, StaffUser>();
    staffDirectory.forEach((s) => map.set(s.id, s));
    return map;
  }, [staffDirectory]);

  const resolveDmPartnerInfo = (room: ChatRoom) => {
    const partnerId = getDmPartnerId(room, currentUser.id);
    const staff = partnerId ? staffById.get(partnerId) : undefined;
    const online = partnerId ? onlineMemberById.get(partnerId) : undefined;
    const nameFromMap =
      partnerId && room.dm_participant_names ? room.dm_participant_names[partnerId] : undefined;
    return {
      partnerId: partnerId || '',
      name: staff?.name || online?.name || nameFromMap || room.name || 'แชทส่วนตัว',
      avatar: staff?.avatar || online?.avatar,
      roleName: online?.roleName || staff?.position || staff?.role || '',
      isOnline: Boolean(online),
    };
  };

  const activeDmPartner = useMemo(() => {
    if (activeRoom.room_type !== 'dm') return null;
    return resolveDmPartnerInfo(activeRoom);
  }, [activeRoom, staffById, onlineMemberById, currentUser.id]);

  const activeRoomDisplayTitle =
    activeRoom.room_type === 'dm' && activeDmPartner ? activeDmPartner.name : activeRoom.name;

  const activeRoomVoiceMembers = voiceOccupancyByRoom[activeRoomId] || [];
  const isVoiceInActiveRoom = voiceRoomId === activeRoomId;
  const isVoiceInOtherRoom = Boolean(voiceRoomId && voiceRoomId !== activeRoomId);

  const totalUnreadOtherRooms = useMemo(() => {
    return Object.entries(unreadByRoom).reduce((sum, [rid, count]) => {
      return rid === activeRoomId ? sum : sum + count;
    }, 0);
  }, [unreadByRoom, activeRoomId]);

  // Filterable staff list for DM Picker modal (excluding self, online first)
  const dmCandidateStaff = useMemo(() => {
    const mergedMap = new Map<
      string,
      { userId: string; name: string; avatar?: string; roleLabel: string; isOnline: boolean }
    >();

    staffDirectory.forEach((s) => {
      if (!s.id || s.id === currentUser.id) return;
      mergedMap.set(s.id, {
        userId: s.id,
        name: s.name,
        avatar: s.avatar,
        roleLabel: s.position || s.role || 'พนักงาน',
        isOnline: onlineMemberById.has(s.id),
      });
    });

    onlineMembers.forEach((m) => {
      if (!m.userId || m.userId === currentUser.id) return;
      const existing = mergedMap.get(m.userId);
      mergedMap.set(m.userId, {
        userId: m.userId,
        name: existing?.name || m.name,
        avatar: existing?.avatar || m.avatar,
        roleLabel: m.roleName || existing?.roleLabel || 'พนักงาน',
        isOnline: true,
      });
    });

    const query = dmSearchQuery.trim().toLowerCase();
    return Array.from(mergedMap.values())
      .filter((item) => {
        if (!query) return true;
        return (
          item.name.toLowerCase().includes(query) ||
          item.roleLabel.toLowerCase().includes(query)
        );
      })
      .sort((a, b) => {
        if (a.isOnline !== b.isOnline) return a.isOnline ? -1 : 1;
        return a.name.localeCompare(b.name, 'th');
      });
  }, [staffDirectory, onlineMembers, onlineMemberById, currentUser.id, dmSearchQuery]);

  const handleMessageScroll = () => {
    const el = messageListRef.current;
    if (!el) return;
    const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setIsNearBottom(distanceToBottom < 120);
  };

  const scrollToBottom = () => {
    const el = messageListRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    setIsNearBottom(true);
  };

  const handleCopySql = async () => {
    try {
      await navigator.clipboard.writeText(CHAT_LOUNGE_SCHEMA_SQL);
      setCopiedSql(true);
      onShowToast?.('success', 'คัดลอกสคริปต์ SQL แล้ว', 'นำไปวางและกด Run ในหน้า SQL Editor ของ Supabase ได้เลย');
      window.setTimeout(() => setCopiedSql(false), 2500);
    } catch {
      onShowToast?.('error', 'คัดลอกไม่สำเร็จ', 'กรุณาคลุมข้อความ SQL แล้วคัดลอกด้วยตนเอง');
    }
  };

  const handleSelectImageFile = (file?: File | null) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      onShowToast?.('error', 'รองรับเฉพาะไฟล์รูปภาพ', 'กรุณาเลือกไฟล์ .jpg, .png, .webp หรือ .gif');
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      onShowToast?.('error', 'ไฟล์รูปภาพใหญ่เกินไป', 'กรุณาเลือกรูปภาพขนาดไม่เกิน 12 MB');
      return;
    }
    setAttachedFile(file);
  };

  const handleComposerPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item.type.startsWith('image/')) {
        const pasted = item.getAsFile();
        if (pasted) {
          e.preventDefault();
          handleSelectImageFile(pasted);
          break;
        }
      }
    }
  };

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (isSending) return;
    if (!draftText.trim() && !attachedFile) return;

    setIsSending(true);
    try {
      await sendMessage({
        content: draftText,
        imageFile: attachedFile,
        replyTo: replyTarget,
      });
      setDraftText('');
      setAttachedFile(null);
      setReplyTarget(null);
      scrollToBottom();
    } catch (err: any) {
      onShowToast?.('error', 'ส่งข้อความไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      setIsSending(false);
    }
  };

  const handleSelectRoom = async (roomId: string) => {
    setMobileSection('chat');
    await selectRoom(roomId);
  };

  const handleCreateRoomSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRoomName.trim() || isCreatingRoom) return;
    setIsCreatingRoom(true);
    try {
      const created = await createRoom({
        name: newRoomName.trim(),
        description: newRoomDesc.trim(),
        category: newRoomCategory,
      });
      setIsCreateRoomOpen(false);
      setNewRoomName('');
      setNewRoomDesc('');
      setNewRoomCategory('general');
      setMobileSection('chat');
      onShowToast?.('success', 'สร้างห้องแชทใหม่แล้ว', `ทุกคนสามารถเข้าร่วมห้อง "${created.name}" ได้ทันที`);
    } catch (err: any) {
      onShowToast?.('error', 'สร้างห้องแชทไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      setIsCreatingRoom(false);
    }
  };

  const handleConfirmDeleteRoom = async () => {
    if (!roomPendingDelete || isDeletingRoom) return;
    setIsDeletingRoom(true);
    try {
      const targetName = roomPendingDelete.name;
      await deleteRoom(roomPendingDelete.id);
      setRoomPendingDelete(null);
      onShowToast?.('info', 'ลบห้องแชทแล้ว', `ปิดห้อง "${targetName}" เรียบร้อยแล้ว`);
    } catch (err: any) {
      onShowToast?.('error', 'ลบห้องแชทไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      setIsDeletingRoom(false);
    }
  };

  const handleStartDirectMessage = async (target: { userId: string; name: string }) => {
    if (!target.userId || target.userId === currentUser.id || openingDmUserId) return;
    setOpeningDmUserId(target.userId);
    try {
      await openDirectMessage(target);
      setIsDmPickerOpen(false);
      setDmSearchQuery('');
      setMobileSection('chat');
    } catch (err: any) {
      onShowToast?.('error', 'เปิดแชทส่วนตัวไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      setOpeningDmUserId(null);
    }
  };

  const handleVoiceAction = async () => {
    if (isTogglingVoice) return;
    setIsTogglingVoice(true);
    try {
      if (isVoiceInActiveRoom) {
        await leaveVoiceRoom();
      } else {
        await joinVoiceRoom(activeRoomId);
      }
    } catch (err: any) {
      onShowToast?.(
        'error',
        'ไม่สามารถเชื่อมต่อห้องเสียงได้',
        err?.message || 'กรุณาอนุญาตการใช้ไมโครโฟนในเบราว์เซอร์แล้วลองใหม่'
      );
    } finally {
      setIsTogglingVoice(false);
    }
  };

  // Close YouTube search results dropdown on outside click or Escape key
  useEffect(() => {
    if (!isSearchDropdownOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setIsSearchDropdownOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsSearchDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isSearchDropdownOpen]);

  const isDirectYouTubeInput = useMemo(
    () => Boolean(extractYouTubeVideoId(youtubeInput)),
    [youtubeInput]
  );

  const handleRequestTrack = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = youtubeInput.trim();
    if (!trimmed || isRequestingTrack || isSearchingTracks) return;

    if (extractYouTubeVideoId(trimmed)) {
      setIsRequestingTrack(true);
      setIsSearchDropdownOpen(false);
      try {
        await requestYouTubeTrack(trimmed);
        setYoutubeInput('');
        setSearchResults([]);
      } catch (err: any) {
        onShowToast?.('error', 'เพิ่มเพลงไม่สำเร็จ', err?.message || 'กรุณาตรวจสอบลิงก์ YouTube อีกครั้ง');
      } finally {
        setIsRequestingTrack(false);
      }
      return;
    }

    setIsSearchingTracks(true);
    setSearchError(null);
    setIsSearchDropdownOpen(true);
    try {
      const items = await searchYouTubeTracks(trimmed, 8);
      setSearchResults(items);
      if (items.length === 0) {
        setSearchError('ไม่พบเพลงที่ตรงกับคำค้นหานี้ ลองเปลี่ยนคำค้นหาใหม่ครับ');
      }
    } catch (err: any) {
      setSearchResults([]);
      setSearchError(err?.message || 'ไม่สามารถค้นหาเพลงได้ในขณะนี้');
    } finally {
      setIsSearchingTracks(false);
    }
  };

  const handlePickSearchResult = async (item: YouTubeSearchResultItem) => {
    if (addingVideoId) return;
    setAddingVideoId(item.videoId);
    try {
      await requestYouTubeTrack({
        videoId: item.videoId,
        title: item.title,
        authorName: item.channelName,
        thumbnailUrl: item.thumbnailUrl,
      });
      setIsSearchDropdownOpen(false);
      setYoutubeInput('');
    } catch (err: any) {
      onShowToast?.('error', 'เพิ่มเพลงไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      setAddingVideoId(null);
    }
  };

  const handleTransportAction = async (fn: () => Promise<void>) => {
    if (isControllingTrack) return;
    setIsControllingTrack(true);
    try {
      await fn();
    } catch (err: any) {
      onShowToast?.('error', 'ควบคุมเพลงไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      setIsControllingTrack(false);
    }
  };

  const groupedMembers = useMemo(() => {
    const groups = new Map<
      string,
      { roleName: string; roleColor: string; members: ExtendedPresenceMember[] }
    >();
    onlineMembers.forEach((m) => {
      const key = m.roleName || 'พนักงาน';
      const existing = groups.get(key);
      if (existing) {
        existing.members.push(m);
      } else {
        groups.set(key, {
          roleName: key,
          roleColor: String(m.roleColor || 'slate'),
          members: [m],
        });
      }
    });
    return Array.from(groups.values());
  }, [onlineMembers]);

  const waitingQueue = useMemo(
    () => queue.filter((q) => q.id !== roomState?.current_queue_id && q.status === 'queued'),
    [queue, roomState?.current_queue_id]
  );

  const progressPercent = useMemo(() => {
    if (!durationSec || durationSec <= 0) return 0;
    return Math.min(100, Math.max(0, (currentTimeSec / durationSec) * 100));
  }, [currentTimeSec, durationSec]);

  // =========================================================================
  // 1. Setup Required Screen (Env vars not yet configured OR SQL tables missing)
  // =========================================================================
  if (!isSupabaseConfigured || schemaMissing) {
    return (
      <div className="h-full overflow-y-auto touch-scroll py-2 sm:py-4">
        <div className="max-w-4xl mx-auto space-y-6 pb-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-8 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-5">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
                <span>ห้องแชทกลาง ประชุมเสียง และเปิดเพลง</span>
                <span aria-hidden="true">·</span>
                <span>การตั้งค่า Supabase</span>
              </div>
              <h2 className="text-xl font-bold text-[#0F172A] tracking-tight">
                {!isSupabaseConfigured
                  ? 'พร้อมเชื่อมต่อโปรเจกต์ Supabase ของคุณ'
                  : 'เชื่อมต่อ Supabase แล้ว — เหลือขั้นตอนสร้างตารางฐานข้อมูล'}
              </h2>
              <p className="text-sm text-slate-600">
                {!isSupabaseConfigured
                  ? 'ระบบห้องแชทหลายห้อง แชทส่วนตัว ประชุมเสียง และคิวเพลง YouTube ถูกเตรียมพร้อมแล้ว ทำตาม 2 ขั้นตอนด้านล่างเพื่อเปิดใช้งานจริง'
                  : 'ตรวจพบว่ายังไม่มีตาราง chat_rooms, chat_messages, chat_music_queue และ chat_room_state ในฐานข้อมูล'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void refreshRoomData()}
              className="px-4 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${isLoadingInitial ? 'animate-spin' : ''}`} />
              <span>ตรวจสอบการเชื่อมต่อ</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-[#0F172A]">
                <span>ขั้นตอนที่ 1: รันสคริปต์สร้างตาราง SQL</span>
                <span className={schemaMissing ? 'text-amber-600' : 'text-slate-500'}>
                  {schemaMissing ? 'รอดำเนินการ' : 'Supabase SQL Editor'}
                </span>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                เปิดหน้า Supabase Dashboard ไปที่ <strong>SQL Editor &gt; New query</strong> แล้ววางสคริปต์ด้านล่างจากนั้นกด <strong>Run</strong> (สร้างตารางห้องแชท/DM/ข้อความ/คิวเพลง + เปิด RLS + เปิด Realtime อัตโนมัติ)
              </p>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-[#0F172A]">
                <span>ขั้นตอนที่ 2: เพิ่มตัวแปรสภาพแวดล้อม</span>
                <span className={isSupabaseConfigured ? 'text-emerald-600' : 'text-amber-600'}>
                  {isSupabaseConfigured ? 'เชื่อมต่อแล้ว' : 'ยังไม่ตั้งค่า'}
                </span>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                คัดลอก <strong>Project URL</strong> และ <strong>anon public key</strong> จากหน้า <strong>Project Settings &gt; API</strong> ไปตั้งค่าใน Environment Variables:
              </p>
              <div className="font-mono text-[11px] bg-[#0F172A] text-slate-200 rounded-lg px-3 py-2 space-y-1">
                <div>VITE_SUPABASE_URL=https://xxxxx.supabase.co</div>
                <div>VITE_SUPABASE_ANON_KEY=eyJhbGciOi...</div>
              </div>
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#0F172A]">
                <Database className="w-4 h-4 text-[#2563EB]" />
                <span>สคริปต์ SQL สำหรับ Supabase (supabase/chat_lounge_schema.sql)</span>
              </div>
              <button
                type="button"
                onClick={() => void handleCopySql()}
                className="px-3.5 py-2 rounded-lg bg-[#0F172A] hover:bg-slate-800 text-white text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              >
                {copiedSql ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedSql ? 'คัดลอกแล้ว' : 'คัดลอก SQL ทั้งหมด'}</span>
              </button>
            </div>

            <pre className="w-full max-h-[300px] overflow-auto rounded-xl bg-[#0F172A] text-slate-200 p-4 text-[11px] leading-relaxed font-mono border border-slate-800 select-all">
              {CHAT_LOUNGE_SCHEMA_SQL}
            </pre>
          </div>
        </div>
      </div>
      </div>
    );
  }

  // =========================================================================
  // 2. Lobby Gate (Before clicking Join — unlocks browser audio autoplay)
  // =========================================================================
  if (!isJoined) {
    const roleCapabilityList: string[] = ['แชทหลายห้องและส่งรูปภาพ', 'ทักแชทส่วนตัว 1-ต่อ-1'];
    if (canUseVoice) roleCapabilityList.push('ประชุมคุยด้วยเสียง');
    if (canCreateRooms) roleCapabilityList.push('สร้างและจัดการห้องแชทใหม่');
    if (canRequestMusic || canControlMusic) roleCapabilityList.push('ขอเพลง YouTube เข้าคิว');
    if (canControlMusic) roleCapabilityList.push('ควบคุมการเล่นและคิวเพลง');
    if (canModerateChat) roleCapabilityList.push('ปักหมุดและลบข้อความ');

    return (
      <div className="h-full overflow-y-auto touch-scroll">
        <div className="max-w-3xl mx-auto py-3 sm:py-8 pb-6">
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="bg-[#12376A] text-white p-5 sm:p-8">
            <div className="flex items-center gap-2 text-xs text-[#C7D9EE] mb-3">
              <span>ศูนย์สื่อสารทีมองค์กร</span>
              <span aria-hidden="true">·</span>
              <span>แชทหลายห้อง · ประชุมเสียง · แชทส่วนตัว</span>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-6">
              <div className="space-y-2 max-w-xl">
                <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
                  ห้องแชท ประชุมเสียง และฟังเพลง
                </h2>
                <p className="text-sm text-[#D7E4F3] leading-relaxed">
                  พูดคุยประสานงานแยกตามห้อง ส่งรูปภาพ ทักข้อความส่วนตัวหาเพื่อนร่วมงาน เปิดประชุมคุยด้วยเสียงแบบเรียลไทม์ และฟังเพลง YouTube ร่วมกันต่อเนื่องได้แม้สลับไปทำงานหน้าอื่น
                </p>
              </div>

              <button
                id="btn-join-chat-lounge"
                type="button"
                onClick={() => void joinRoom()}
                className="px-6 py-3 rounded-xl bg-[#1D5297] hover:bg-[#1B75BC] active:scale-[0.98] text-white text-sm font-semibold flex items-center justify-center gap-2.5 whitespace-nowrap shrink-0 transition-all cursor-pointer shadow-sm border border-white/15"
              >
                <Play className="w-4 h-4 fill-current" />
                <span>เข้าร่วมห้องและเปิดเสียง</span>
              </button>
            </div>
          </div>

          <div className="p-6 sm:p-8 space-y-6">
            {errorMessage && (
              <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center justify-between gap-3">
                <span>{errorMessage}</span>
                <button
                  type="button"
                  onClick={() => void refreshRoomData()}
                  className="font-semibold underline whitespace-nowrap shrink-0 cursor-pointer"
                >
                  ลองใหม่
                </button>
              </div>
            )}

            {/* Live Track Preview */}
            <div className="flex items-center gap-4 p-4 rounded-xl bg-slate-50 border border-slate-200">
              <div className="w-16 h-12 rounded-lg overflow-hidden bg-[#0F172A] shrink-0 flex items-center justify-center">
                {roomState?.current_thumbnail && thumbFailedId !== roomState.current_video_id ? (
                  <img
                    src={roomState.current_thumbnail}
                    alt={roomState.current_title || 'ปกเพลงปัจจุบัน'}
                    referrerPolicy="no-referrer"
                    onError={() => setThumbFailedId(roomState.current_video_id || null)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <Music2 className="w-5 h-5 text-slate-400" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-xs text-slate-500">
                  {roomState?.current_video_id
                    ? roomState.is_playing
                      ? 'กำลังเปิดเพลงอยู่ในห้อง'
                      : 'เพลงกำลังพักชั่วคราว'
                    : 'ยังไม่มีเพลงที่เปิดอยู่'}
                </div>
                <div className="text-sm font-semibold text-[#0F172A] truncate mt-0.5">
                  {roomState?.current_title || 'กดเข้าร่วมห้องเพื่อเริ่มพูดคุย ประชุมเสียง หรือเปิดเพลง'}
                </div>
                {roomState?.requested_by_name && (
                  <div className="text-xs text-slate-500 mt-0.5">
                    ขอโดย {roomState.requested_by_name}
                    {waitingQueue.length > 0 && ` · คิวรอเล่นอีก ${waitingQueue.length} เพลง`}
                  </div>
                )}
              </div>
            </div>

            {/* User Permission Summary */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-100 text-xs text-slate-600">
              <div className="flex items-center gap-2.5 min-w-0">
                <UserAvatar name={currentUser.name} avatar={currentUser.avatar} size="sm" />
                <div className="min-w-0">
                  <div className="font-semibold text-[#0F172A] truncate">{currentUser.name}</div>
                  <div className="text-slate-500 truncate">
                    สิทธิ์ของคุณ: {roleCapabilityList.join(' · ')}
                  </div>
                </div>
              </div>
              <div className="text-slate-500 tabular-nums shrink-0">
                ห้องแชทสาธารณะ {publicRooms.length} ห้อง
              </div>
            </div>
          </div>
        </div>
      </div>
      </div>
    );
  }

  // =========================================================================
  // 3. Active Main Lounge (3-Column: Rooms/DMs | Active Room & Voice | Queue/Members)
  // =========================================================================
  return (
    <div className="flex flex-col flex-1 min-h-0 h-full w-full lg:max-h-[960px] bg-white border border-slate-200 rounded-xl sm:rounded-2xl overflow-hidden">
      {/* TOP: Music Stage Header (Heritage Navy #12376A — Ultra-compact collapsible on mobile) */}
      <div className="bg-[#12376A] text-white border-b border-[#1D5297]/60 shrink-0">
        {/* Compact Single-Row Mobile Bar (Visible < lg when collapsed) */}
        {!isMobileMusicExpanded && (
          <div className="lg:hidden">
            <div className="px-2.5 py-1.5 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setIsMobileMusicExpanded(true)}
                className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                title="ขยายแถบควบคุมเพลงและค้นหาเพลง"
              >
                <div className="w-8 h-8 rounded-lg overflow-hidden bg-slate-800 border border-slate-700 shrink-0 flex items-center justify-center">
                  {roomState?.current_thumbnail && thumbFailedId !== roomState.current_video_id ? (
                    <img
                      src={roomState.current_thumbnail}
                      alt={roomState.current_title || 'ปกเพลงที่กำลังเล่น'}
                      referrerPolicy="no-referrer"
                      onError={() => setThumbFailedId(roomState.current_video_id || null)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <Music2 className="w-4 h-4 text-slate-400" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-white truncate leading-tight">
                    {roomState?.current_title || 'ยังไม่มีเพลงในเวที'}
                  </div>
                  <div className="text-[10px] text-slate-400 truncate mt-0.5 tabular-nums">
                    ออนไลน์ {onlineMembers.length} คน
                    {roomState?.current_video_id && durationSec > 0
                      ? ` · ${formatTrackTime(currentTimeSec)} / ${formatTrackTime(durationSec)}`
                      : ''}
                  </div>
                </div>
              </button>

              <div className="flex items-center gap-1 shrink-0">
                {playerBlockedAutoplay && roomState?.is_playing && (
                  <button
                    type="button"
                    onClick={resumeBlockedAudio}
                    className="px-2 py-1 rounded-lg bg-amber-500 text-slate-950 text-[11px] font-semibold whitespace-nowrap cursor-pointer"
                  >
                    เปิดเสียง
                  </button>
                )}
                {canControlMusic && (
                  <button
                    type="button"
                    disabled={isControllingTrack || (!roomState?.current_video_id && waitingQueue.length === 0)}
                    onClick={() => void handleTransportAction(togglePlayPause)}
                    aria-label={roomState?.is_playing ? 'พักเพลง' : 'เล่นเพลง'}
                    className="w-7 h-7 rounded-lg bg-[#2563EB] disabled:opacity-40 text-white flex items-center justify-center cursor-pointer"
                  >
                    {roomState?.is_playing ? (
                      <Pause className="w-3.5 h-3.5 fill-current" />
                    ) : (
                      <Play className="w-3.5 h-3.5 fill-current" />
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={toggleMute}
                  aria-label={isMuted ? 'เปิดเสียงเพลง' : 'ปิดเสียงเพลง'}
                  className="w-7 h-7 rounded-lg bg-white/[0.08] text-slate-200 flex items-center justify-center cursor-pointer"
                >
                  {isMuted || volume === 0 ? (
                    <VolumeX className="w-3.5 h-3.5 text-rose-400" />
                  ) : (
                    <Volume2 className="w-3.5 h-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setIsMobileMusicExpanded(true)}
                  aria-label="เปิดแถบเพลงและค้นหาเพลง"
                  title="เปิดแถบเพลงและค้นหาเพลง"
                  className="h-7 px-2 rounded-lg bg-white/[0.08] text-slate-200 text-[11px] font-medium flex items-center gap-1 cursor-pointer"
                >
                  <Search className="w-3 h-3" />
                  <ChevronDown className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={leaveRoom}
                  aria-label="ออกจากห้อง"
                  title="ออกจากห้องและปิดเสียงทั้งหมด"
                  className="w-7 h-7 rounded-lg bg-white/[0.08] hover:bg-rose-600 text-slate-300 flex items-center justify-center cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
            {/* Slim progress hairline */}
            <div className="h-[2px] w-full bg-[#0A254A]">
              <div
                className="h-full bg-[#E6B86A] transition-[width] duration-300"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </div>
        )}

        {/* Full Music Stage Header (Always visible on lg+, or on mobile when expanded) */}
        <div
          className={`${
            isMobileMusicExpanded ? 'block' : 'hidden lg:block'
          } px-3 sm:px-5 py-2 sm:py-3 space-y-2`}
        >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
          {/* Left: Track Info & Live Status */}
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
            <div className="w-11 h-8 sm:w-14 sm:h-10 rounded-lg overflow-hidden bg-slate-800 border border-slate-700 shrink-0 flex items-center justify-center relative">
              {roomState?.current_thumbnail && thumbFailedId !== roomState.current_video_id ? (
                <img
                  src={roomState.current_thumbnail}
                  alt={roomState.current_title || 'ปกเพลงที่กำลังเล่น'}
                  referrerPolicy="no-referrer"
                  onError={() => setThumbFailedId(roomState.current_video_id || null)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <Music2 className="w-4.5 h-4.5 text-slate-400" />
              )}
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 min-w-0">
                <h2 className="text-xs sm:text-sm font-semibold text-white truncate">
                  {roomState?.current_title || 'ยังไม่มีเพลงในเวที'}
                </h2>
                {roomState?.current_video_id && (
                  <a
                    href={`https://www.youtube.com/watch?v=${roomState.current_video_id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="เปิดดูบน YouTube"
                    className="text-slate-400 hover:text-white shrink-0 transition-colors"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>

              <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 text-[11px] text-slate-400 mt-0.5">
                <span>
                  {roomState?.requested_by_name
                    ? `ขอโดย ${roomState.requested_by_name}`
                    : 'พิมพ์ชื่อเพลงหรือวางลิงก์ YouTube เพื่อเปิดเพลง'}
                </span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums text-slate-300">
                  ออนไลน์ {onlineMembers.length} คน
                </span>
                <span aria-hidden="true">·</span>
                <span
                  className={
                    connectionStatus === 'connected'
                      ? 'text-emerald-400'
                      : connectionStatus === 'reconnecting'
                        ? 'text-amber-400'
                        : 'text-slate-400'
                  }
                >
                  {connectionStatus === 'connected'
                    ? 'เชื่อมต่อเรียลไทม์'
                    : connectionStatus === 'reconnecting'
                      ? 'กำลังเชื่อมต่อใหม่...'
                      : 'กำลังซิงค์...'}
                </span>
              </div>
            </div>

            {/* Mobile Collapse Button */}
            <button
              type="button"
              onClick={() => setIsMobileMusicExpanded(false)}
              aria-label="ย่อแถบเพลง"
              title="ย่อแถบเพลงเพื่อเพิ่มพื้นที่แชท"
              className="lg:hidden h-7 px-2 rounded-lg bg-white/[0.08] text-slate-200 text-[11px] font-medium flex items-center gap-1 shrink-0 cursor-pointer"
            >
              <span>ย่อ</span>
              <ChevronUp className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Right: Playback + Volume + Video + Leave */}
          <div className="flex items-center flex-wrap gap-2 shrink-0">
            {playerBlockedAutoplay && roomState?.is_playing && (
              <button
                type="button"
                onClick={resumeBlockedAudio}
                className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Volume2 className="w-3.5 h-3.5" />
                <span>กดเปิดเสียงเพลง</span>
              </button>
            )}

            {canControlMusic && (
              <div className="flex items-center gap-1 bg-white/[0.06] p-1 rounded-lg">
                <button
                  id="btn-lounge-play-pause"
                  type="button"
                  disabled={isControllingTrack || (!roomState?.current_video_id && waitingQueue.length === 0)}
                  onClick={() => void handleTransportAction(togglePlayPause)}
                  title={roomState?.is_playing ? 'พักเพลงทั้งห้อง' : 'เล่นเพลงทั้งห้อง'}
                  className="w-8 h-8 rounded-md bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-40 text-white flex items-center justify-center transition-colors cursor-pointer"
                >
                  {roomState?.is_playing ? (
                    <Pause className="w-4 h-4 fill-current" />
                  ) : (
                    <Play className="w-4 h-4 fill-current" />
                  )}
                </button>
                <button
                  id="btn-lounge-skip-track"
                  type="button"
                  disabled={isControllingTrack || !roomState?.current_video_id}
                  onClick={() => void handleTransportAction(skipTrack)}
                  title="ข้ามไปเพลงถัดไป"
                  className="w-8 h-8 rounded-md hover:bg-white/[0.1] disabled:opacity-40 text-slate-200 flex items-center justify-center transition-colors cursor-pointer"
                >
                  <SkipForward className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Personal Volume Control */}
            <div className="flex items-center gap-1.5 bg-white/[0.06] px-2.5 py-1.5 rounded-lg">
              <button
                type="button"
                onClick={toggleMute}
                title={isMuted ? 'เปิดเสียงเพลง (เฉพาะเครื่องนี้)' : 'ปิดเสียงเพลง (เฉพาะเครื่องนี้)'}
                className="text-slate-300 hover:text-white transition-colors cursor-pointer"
              >
                {isMuted || volume === 0 ? (
                  <VolumeX className="w-4 h-4 text-rose-400" />
                ) : (
                  <Volume2 className="w-4 h-4" />
                )}
              </button>
              <input
                type="range"
                min={0}
                max={100}
                value={isMuted ? 0 : volume}
                onChange={(e) => setVolume(Number(e.target.value))}
                aria-label="ระดับเสียงส่วนตัว"
                className="w-16 sm:w-20 accent-[#3B82F6] cursor-pointer"
              />
              <span className="text-[11px] tabular-nums text-slate-400 w-7 text-right hidden sm:inline">
                {isMuted ? 0 : volume}%
              </span>
            </div>

            {roomState?.current_video_id && (
              <button
                type="button"
                onClick={() => setShowVideoPip(!showVideoPip)}
                title={showVideoPip ? 'ซ่อนหน้าต่างวิดีโอ' : 'แสดงวิดีโอ YouTube'}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  showVideoPip
                    ? 'bg-[#2563EB] text-white'
                    : 'bg-white/[0.06] text-slate-300 hover:text-white hover:bg-white/[0.12]'
                }`}
              >
                <Tv className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{showVideoPip ? 'ซ่อนวิดีโอ' : 'ดูวิดีโอ'}</span>
              </button>
            )}

            <button
              id="btn-leave-chat-lounge"
              type="button"
              onClick={leaveRoom}
              title="ออกจากห้องและปิดเสียงทั้งหมด"
              className="px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-rose-600/90 text-slate-300 hover:text-white text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">ออกห้อง</span>
            </button>
          </div>
        </div>

        {/* Second Row: Progress Bar + YouTube Search/Request */}
        <div className="flex flex-col md:flex-row md:items-center gap-2">
          <div className="flex items-center gap-2.5 flex-1 min-w-0">
            <span className="text-[11px] tabular-nums text-slate-400 w-10 text-right shrink-0">
              {formatTrackTime(currentTimeSec)}
            </span>
            <div
              onClick={(e) => {
                if (!canControlMusic || !durationSec || durationSec <= 0) return;
                const rect = e.currentTarget.getBoundingClientRect();
                const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
                void seekToSeconds(ratio * durationSec);
              }}
              className={`flex-1 h-1.5 bg-slate-800 rounded-full overflow-hidden ${
                canControlMusic && durationSec > 0 ? 'cursor-pointer' : ''
              }`}
              title={canControlMusic && durationSec > 0 ? 'คลิกเพื่อเลื่อนเวลาเพลงทั้งห้อง' : undefined}
            >
              <div
                className="h-full bg-[#3B82F6] transition-[width] duration-300"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
            <span className="text-[11px] tabular-nums text-slate-400 w-10 shrink-0">
              {durationSec > 0 ? formatTrackTime(durationSec) : '--:--'}
            </span>
          </div>

          {(canRequestMusic || canControlMusic) && (
            <div ref={searchBoxRef} className="relative md:w-[380px] shrink-0">
              <form onSubmit={handleRequestTrack} className="flex items-center gap-2">
                <div className="relative flex-1 min-w-0">
                  <input
                    id="input-lounge-youtube-url"
                    type="text"
                    value={youtubeInput}
                    onFocus={() => {
                      if (searchResults.length > 0 && !isDirectYouTubeInput) {
                        setIsSearchDropdownOpen(true);
                      }
                    }}
                    onChange={(e) => {
                      setYoutubeInput(e.target.value);
                      if (!e.target.value.trim()) {
                        setIsSearchDropdownOpen(false);
                        setSearchError(null);
                      }
                    }}
                    placeholder="พิมพ์ชื่อเพลง ศิลปิน หรือวางลิงก์ YouTube..."
                    className="w-full bg-slate-800/90 border border-slate-700 focus:border-[#3B82F6] focus:outline-none rounded-lg pl-3 pr-7 py-1.5 text-xs text-white placeholder:text-slate-400"
                  />
                  {youtubeInput && (
                    <button
                      type="button"
                      onClick={() => {
                        setYoutubeInput('');
                        setSearchResults([]);
                        setSearchError(null);
                        setIsSearchDropdownOpen(false);
                      }}
                      aria-label="ล้างคำค้นหา"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <button
                  id="btn-lounge-add-track"
                  type="submit"
                  disabled={isRequestingTrack || isSearchingTracks || !youtubeInput.trim()}
                  className="px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-40 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                >
                  {isRequestingTrack || isSearchingTracks ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : isDirectYouTubeInput ? (
                    <Plus className="w-3.5 h-3.5" />
                  ) : (
                    <Search className="w-3.5 h-3.5" />
                  )}
                  <span>{isDirectYouTubeInput ? 'เพิ่มเพลง' : 'ค้นหาเพลง'}</span>
                </button>
              </form>

              {isSearchDropdownOpen && (
                <div
                  role="listbox"
                  aria-label="ผลการค้นหาเพลง YouTube"
                  className="absolute left-0 right-0 top-full mt-2 z-50 bg-white text-[#0F172A] rounded-xl border border-slate-200 shadow-2xl overflow-hidden"
                >
                  <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-slate-600 truncate">
                      {isSearchingTracks
                        ? `กำลังค้นหา "${youtubeInput.trim()}"...`
                        : `ผลการค้นหาเพลง (${searchResults.length} รายการ)`}
                    </span>
                    <button
                      type="button"
                      onClick={() => setIsSearchDropdownOpen(false)}
                      className="text-slate-400 hover:text-slate-700 p-0.5 rounded cursor-pointer"
                      aria-label="ปิดผลการค้นหา"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="max-h-[320px] overflow-y-auto divide-y divide-slate-100 touch-scroll">
                    {isSearchingTracks ? (
                      <div className="p-4 space-y-3">
                        {[1, 2, 3].map((n) => (
                          <div key={n} className="flex items-center gap-3 animate-pulse">
                            <div className="w-16 h-10 rounded-lg bg-slate-200 shrink-0" />
                            <div className="flex-1 space-y-1.5">
                              <div className="h-3.5 bg-slate-200 rounded w-5/6" />
                              <div className="h-3 bg-slate-100 rounded w-1/2" />
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : searchError ? (
                      <div className="p-5 text-center space-y-2">
                        <p className="text-xs text-slate-600">{searchError}</p>
                        <button
                          type="button"
                          onClick={(e) => void handleRequestTrack(e as unknown as React.FormEvent)}
                          className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-medium text-slate-700 cursor-pointer"
                        >
                          ค้นหาอีกครั้ง
                        </button>
                      </div>
                    ) : (
                      searchResults.map((item) => {
                        const isAddingThis = addingVideoId === item.videoId;
                        return (
                          <div
                            key={item.videoId}
                            className="flex items-center gap-3 p-2.5 hover:bg-slate-50 transition-colors"
                          >
                            <div className="w-16 h-10 rounded-lg overflow-hidden bg-slate-900 shrink-0 flex items-center justify-center">
                              <img
                                src={item.thumbnailUrl}
                                alt={item.title}
                                referrerPolicy="no-referrer"
                                loading="lazy"
                                className="w-full h-full object-cover"
                              />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-semibold text-[#0F172A] line-clamp-2 leading-snug">
                                {item.title}
                              </div>
                              <div className="text-[11px] text-slate-500 truncate mt-0.5 tabular-nums">
                                {item.channelName || 'YouTube'}
                                {item.durationText ? ` · ${item.durationText}` : ''}
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={Boolean(addingVideoId)}
                              onClick={() => void handlePickSearchResult(item)}
                              className="px-2.5 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                            >
                              {isAddingThis ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Plus className="w-3.5 h-3.5" />
                              )}
                              <span>เพิ่ม</span>
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
        </div>
      </div>

      {/* Multi-Room SQL Upgrade Banner (only if old Supabase schema is detected) */}
      {multiRoomSchemaNeeded && !dismissedUpgradeBanner && (
        <div className="px-4 py-2.5 bg-amber-50 border-b border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 shrink-0 text-xs text-amber-900">
          <div className="flex items-start sm:items-center gap-2 min-w-0">
            <Database className="w-4 h-4 text-amber-600 shrink-0 mt-0.5 sm:mt-0" />
            <span className="leading-snug">
              <strong>อัปเดตฐานข้อมูล Supabase:</strong> กรุณารันสคริปต์ SQL เวอร์ชันใหม่ใน Supabase SQL Editor 1 ครั้ง เพื่อเปิดใช้การสร้างห้องแชทใหม่และข้อความส่วนตัว (รันทับของเดิมได้ปลอดภัย)
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void handleCopySql()}
              className="px-2.5 py-1.5 rounded-lg bg-[#0F172A] hover:bg-slate-800 text-white text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap cursor-pointer"
            >
              {copiedSql ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
              <span>{copiedSql ? 'คัดลอก SQL แล้ว' : 'คัดลอก SQL'}</span>
            </button>
            <button
              type="button"
              onClick={() => void refreshRoomData()}
              className="px-2.5 py-1.5 rounded-lg bg-white border border-amber-300 hover:bg-amber-100 text-amber-900 text-[11px] font-semibold whitespace-nowrap cursor-pointer"
            >
              ตรวจสอบอีกครั้ง
            </button>
            <button
              type="button"
              onClick={() => setDismissedUpgradeBanner(true)}
              aria-label="ซ่อนการแจ้งเตือนนี้"
              className="p-1 text-amber-700 hover:text-amber-950 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Mobile Section Switcher (Visible below lg — compact) */}
      <div className="lg:hidden flex items-center gap-1 p-1 bg-slate-100 border-b border-slate-200 shrink-0">
        <button
          type="button"
          onClick={() => {
            setMobileSection('rooms');
            setIsMobileMusicExpanded(false);
          }}
          className={`flex-1 py-1 px-1.5 rounded-lg text-[11px] font-medium flex items-center justify-center gap-1 whitespace-nowrap transition-colors cursor-pointer ${
            mobileSection === 'rooms' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-slate-600'
          }`}
        >
          <Hash className="w-3 h-3" />
          <span className="tabular-nums">
            ห้อง{totalUnreadOtherRooms > 0 ? ` (${totalUnreadOtherRooms})` : ''}
          </span>
        </button>
        <button
          type="button"
          onClick={() => {
            setMobileSection('chat');
            setIsMobileMusicExpanded(false);
          }}
          className={`flex-1 py-1 px-1.5 rounded-lg text-[11px] font-medium flex items-center justify-center gap-1 whitespace-nowrap transition-colors cursor-pointer ${
            mobileSection === 'chat' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-slate-600'
          }`}
        >
          <MessageSquare className="w-3 h-3" />
          <span>แชท</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setMobileSection('queue');
            setIsMobileMusicExpanded(true);
          }}
          className={`flex-1 py-1 px-1.5 rounded-lg text-[11px] font-medium flex items-center justify-center gap-1 whitespace-nowrap transition-colors cursor-pointer ${
            mobileSection === 'queue' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-slate-600'
          }`}
        >
          <ListMusic className="w-3 h-3" />
          <span className="tabular-nums">เพลง ({waitingQueue.length})</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setMobileSection('members');
            setIsMobileMusicExpanded(false);
          }}
          className={`flex-1 py-1 px-1.5 rounded-lg text-[11px] font-medium flex items-center justify-center gap-1 whitespace-nowrap transition-colors cursor-pointer ${
            mobileSection === 'members' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-slate-600'
          }`}
        >
          <Users className="w-3 h-3" />
          <span className="tabular-nums">ทีม ({onlineMembers.length})</span>
        </button>
      </div>

      {/* MAIN BODY: 3-Column Workspace */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* LEFT RAIL: Public Rooms & Direct Messages */}
        <aside
          className={`w-full lg:w-[236px] xl:w-[252px] border-r border-slate-200 bg-slate-50/70 flex-col shrink-0 ${
            mobileSection === 'rooms' ? 'flex' : 'hidden lg:flex'
          }`}
        >
          <div className="flex-1 overflow-y-auto p-3 space-y-5 touch-scroll">
            {/* Public Rooms Section */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between px-1.5">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  ห้องแชทสาธารณะ ({publicRooms.length})
                </span>
                {canCreateRooms && (
                  <button
                    id="btn-open-create-room"
                    type="button"
                    onClick={() => setIsCreateRoomOpen(true)}
                    title="สร้างห้องแชทใหม่ (ระดับหัวหน้างานขึ้นไป)"
                    className="px-2 py-1 rounded-md bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>สร้างห้อง</span>
                  </button>
                )}
              </div>

              <div className="space-y-0.5">
                {publicRooms.map((room) => {
                  const isActive = room.id === activeRoomId;
                  const unread = unreadByRoom[room.id] || 0;
                  const voiceUsers = voiceOccupancyByRoom[room.id] || [];
                  const isMyVoiceHere = voiceRoomId === room.id;
                  const canDeleteThisRoom = canCreateRooms && room.id !== CHAT_LOUNGE_ROOM_ID;

                  return (
                    <div
                      key={room.id}
                      className={`group flex items-center gap-1 rounded-xl transition-colors ${
                        isActive
                          ? 'bg-white text-[#0F172A] border border-slate-200 shadow-2xs'
                          : 'text-slate-700 hover:bg-slate-200/60 border border-transparent'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => void handleSelectRoom(room.id)}
                        className={`flex-1 min-w-0 flex items-center gap-2 px-2.5 py-2 text-left cursor-pointer ${
                          isActive ? 'font-semibold' : ''
                        }`}
                      >
                        <span
                          className={`shrink-0 ${
                            room.category === 'urgent'
                              ? 'text-rose-500'
                              : room.category === 'meeting'
                                ? 'text-[#2563EB]'
                                : isActive
                                  ? 'text-[#2563EB]'
                                  : 'text-slate-400'
                          }`}
                        >
                          {renderRoomCategoryIcon(room.category, 'w-4 h-4')}
                        </span>

                        <div className="min-w-0 flex-1">
                          <div className="text-xs truncate">{room.name}</div>
                          {(voiceUsers.length > 0 || isMyVoiceHere) && (
                            <div className="flex items-center gap-1 text-[10px] font-medium text-emerald-600 tabular-nums mt-0.5">
                              <Headphones className="w-3 h-3 shrink-0" />
                              <span>
                                กำลังคุยเสียง {Math.max(voiceUsers.length, isMyVoiceHere ? voiceParticipants.length : 0)} คน
                              </span>
                            </div>
                          )}
                        </div>

                        {unread > 0 && !isActive && (
                          <span className="text-[11px] font-bold text-[#2563EB] tabular-nums shrink-0">
                            {unread > 99 ? '99+' : unread}
                          </span>
                        )}
                      </button>

                      {canDeleteThisRoom && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setRoomPendingDelete(room);
                          }}
                          title={`ลบห้อง ${room.name}`}
                          aria-label={`ลบห้อง ${room.name}`}
                          className="p-2 mr-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer shrink-0 lg:opacity-0 lg:group-hover:opacity-100 focus:opacity-100"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Direct Messages Section */}
            <div className="space-y-1.5 pt-2 border-t border-slate-200/80">
              <div className="flex items-center justify-between px-1.5">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  ข้อความส่วนตัว ({dmRooms.length})
                </span>
                <button
                  id="btn-open-dm-picker"
                  type="button"
                  onClick={() => setIsDmPickerOpen(true)}
                  title="เลือกเพื่อนร่วมงานเพื่อส่งข้อความส่วนตัว"
                  className="px-2 py-1 rounded-md bg-white hover:bg-slate-100 border border-slate-200 text-[#0F172A] text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                >
                  <UserPlus className="w-3 h-3 text-[#2563EB]" />
                  <span>ทักแชท</span>
                </button>
              </div>

              {dmRooms.length === 0 ? (
                <div className="px-2.5 py-3 rounded-xl bg-white/80 border border-slate-200/80 text-[11px] text-slate-500 leading-relaxed">
                  ยังไม่มีแชทส่วนตัว กดปุ่ม <strong>ทักแชท</strong> หรือคลิกชื่อเพื่อนร่วมทีมเพื่อส่งข้อความส่วนตัวได้ทันที
                </div>
              ) : (
                <div className="space-y-0.5">
                  {dmRooms.map((room) => {
                    const isActive = room.id === activeRoomId;
                    const unread = unreadByRoom[room.id] || 0;
                    const partner = resolveDmPartnerInfo(room);
                    const voiceUsers = voiceOccupancyByRoom[room.id] || [];
                    const isMyVoiceHere = voiceRoomId === room.id;

                    return (
                      <button
                        key={room.id}
                        type="button"
                        onClick={() => void handleSelectRoom(room.id)}
                        className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left transition-colors cursor-pointer ${
                          isActive
                            ? 'bg-white text-[#0F172A] font-semibold border border-slate-200 shadow-2xs'
                            : 'text-slate-700 hover:bg-slate-200/60 border border-transparent'
                        }`}
                      >
                        <UserAvatar
                          name={partner.name}
                          avatar={partner.avatar}
                          size="xs"
                          className="shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-xs truncate">{partner.name}</div>
                          <div className="text-[10px] truncate text-slate-500">
                            {voiceUsers.length > 0 || isMyVoiceHere ? (
                              <span className="text-emerald-600 font-medium">กำลังโทรเสียง</span>
                            ) : partner.isOnline ? (
                              <span className="text-emerald-600">ออนไลน์</span>
                            ) : (
                              <span>ออฟไลน์</span>
                            )}
                          </div>
                        </div>
                        {unread > 0 && !isActive && (
                          <span className="text-[11px] font-bold text-[#2563EB] tabular-nums shrink-0">
                            {unread > 99 ? '99+' : unread}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Bottom Voice Status Quick Card in Sidebar (if connected) */}
          {voiceRoomId && (
            <div className="p-2.5 border-t border-slate-200 bg-[#0F172A] text-white shrink-0 space-y-2">
              <div className="flex items-center justify-between gap-2 min-w-0">
                <button
                  type="button"
                  onClick={() => void handleSelectRoom(voiceRoomId)}
                  className="min-w-0 text-left cursor-pointer group"
                >
                  <div className="text-[11px] font-semibold text-emerald-400 flex items-center gap-1.5">
                    <Headphones className="w-3.5 h-3.5 shrink-0" />
                    <span>เชื่อมต่อเสียงแล้ว</span>
                  </div>
                  <div className="text-xs text-slate-200 group-hover:text-white truncate">
                    {voiceRoomName || 'ห้องเสียง'} · {voiceParticipants.length} คน
                  </div>
                </button>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={toggleVoiceMute}
                    title={isVoiceMuted ? 'เปิดไมโครโฟน' : 'ปิดไมโครโฟน'}
                    className={`w-7 h-7 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                      isVoiceMuted
                        ? 'bg-rose-600 text-white'
                        : 'bg-white/10 hover:bg-white/20 text-slate-200'
                    }`}
                  >
                    {isVoiceMuted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => void leaveVoiceRoom()}
                    title="วางสาย / ออกจากห้องเสียง"
                    className="w-7 h-7 rounded-lg bg-rose-600 hover:bg-rose-500 text-white flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <PhoneOff className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          )}
        </aside>

        {/* CENTER: Active Room Header + Voice Stage + Messages + Composer */}
        <section
          className={`flex-1 min-w-0 flex flex-col bg-white ${
            mobileSection !== 'chat' ? 'hidden lg:flex' : 'flex'
          }`}
        >
          {/* Active Room / DM Header */}
          <div className="px-3 sm:px-5 py-1.5 sm:py-3 border-b border-slate-200 bg-white flex items-center justify-between gap-2 sm:gap-3 shrink-0">
            <div className="flex items-center gap-2 sm:gap-3 min-w-0">
              {activeRoom.room_type === 'dm' && activeDmPartner ? (
                <UserAvatar
                  name={activeDmPartner.name}
                  avatar={activeDmPartner.avatar}
                  size="sm"
                  className="shrink-0"
                />
              ) : (
                <div
                  className={`w-7 h-7 sm:w-9 sm:h-9 rounded-lg sm:rounded-xl flex items-center justify-center shrink-0 ${
                    activeRoom.category === 'urgent'
                      ? 'bg-rose-50 text-rose-600'
                      : activeRoom.category === 'meeting'
                        ? 'bg-blue-50 text-[#2563EB]'
                        : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {renderRoomCategoryIcon(activeRoom.category, 'w-3.5 h-3.5 sm:w-4.5 sm:h-4.5')}
                </div>
              )}

              <div className="min-w-0">
                <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                  <h3 className="text-[13px] sm:text-sm font-bold text-[#0F172A] truncate">
                    {activeRoomDisplayTitle}
                  </h3>
                  {activeRoom.room_type === 'dm' && (
                    <span className="text-[11px] font-medium text-slate-500 whitespace-nowrap shrink-0">
                      · แชทส่วนตัว
                    </span>
                  )}
                </div>
                <p className="hidden sm:block text-xs text-slate-500 truncate mt-0.5">
                  {activeRoom.room_type === 'dm' && activeDmPartner
                    ? `${activeDmPartner.isOnline ? 'ออนไลน์อยู่ขณะนี้' : 'ออฟไลน์'} ${
                        activeDmPartner.roleName ? `· ${activeDmPartner.roleName}` : ''
                      }`
                    : activeRoom.description ||
                      (activeRoom.created_by_name
                        ? `สร้างโดย ${activeRoom.created_by_name} · ทุกคนเข้าร่วมพูดคุยได้`
                        : 'ห้องพูดคุยสำหรับสมาชิกในทีม')}
                </p>
              </div>
            </div>

            {/* Room Actions: Join/Leave Voice + Delete Custom Room */}
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              {(canUseVoice || isVoiceInActiveRoom) && (
                <button
                  id="btn-toggle-room-voice"
                  type="button"
                  disabled={isTogglingVoice || voiceStatus === 'connecting'}
                  onClick={() => void handleVoiceAction()}
                  className={`px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-lg sm:rounded-xl text-[11px] sm:text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-50 ${
                    isVoiceInActiveRoom
                      ? 'bg-rose-600 hover:bg-rose-700 text-white'
                      : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                  }`}
                >
                  {isTogglingVoice || voiceStatus === 'connecting' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : isVoiceInActiveRoom ? (
                    <PhoneOff className="w-3.5 h-3.5" />
                  ) : (
                    <PhoneCall className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {isVoiceInActiveRoom
                      ? 'ออกจากเสียง'
                      : activeRoom.room_type === 'dm'
                        ? 'โทรคุยเสียง'
                        : activeRoomVoiceMembers.length > 0
                          ? `เข้าร่วมเสียง (${activeRoomVoiceMembers.length})`
                          : 'เปิดประชุมเสียง'}
                  </span>
                </button>
              )}

              {canCreateRooms &&
                activeRoom.room_type === 'public' &&
                activeRoom.id !== CHAT_LOUNGE_ROOM_ID && (
                  <button
                    type="button"
                    onClick={() => setRoomPendingDelete(activeRoom)}
                    title="ลบห้องแชทนี้"
                    className="p-2 rounded-xl border border-slate-200 hover:border-rose-200 hover:bg-rose-50 text-slate-500 hover:text-rose-600 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
            </div>
          </div>

          {/* Cross-Room Active Voice Indicator (if user is in voice in ANOTHER room) */}
          {isVoiceInOtherRoom && voiceRoomId && (
            <div className="px-4 sm:px-5 py-2 bg-[#0F172A] text-white flex items-center justify-between gap-3 text-xs shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <Headphones className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span className="truncate">
                  คุณกำลังคุยเสียงอยู่ใน <strong>{voiceRoomName}</strong> ({voiceParticipants.length} คน)
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleSelectRoom(voiceRoomId)}
                  className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white text-[11px] font-medium whitespace-nowrap cursor-pointer"
                >
                  กลับห้องเสียง
                </button>
                <button
                  type="button"
                  onClick={toggleVoiceMute}
                  className={`p-1.5 rounded-lg cursor-pointer ${
                    isVoiceMuted ? 'bg-rose-600 text-white' : 'bg-white/10 hover:bg-white/20 text-white'
                  }`}
                  title={isVoiceMuted ? 'เปิดไมค์' : 'ปิดไมค์'}
                >
                  {isVoiceMuted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => void leaveVoiceRoom()}
                  className="p-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white cursor-pointer"
                  title="วางสาย"
                >
                  <PhoneOff className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Live Voice Meeting Stage (when user is in voice in THIS room) */}
          {isVoiceInActiveRoom && (
            <div className="px-4 sm:px-5 py-3 bg-slate-950 text-white border-b border-slate-800 shrink-0 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs">
                  <Headphones className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span className="font-semibold text-white">
                    {activeRoom.room_type === 'dm' ? 'สายสนทนาเสียงส่วนตัว' : 'ห้องประชุมเสียงสด'}
                  </span>
                  <span aria-hidden="true" className="text-slate-600">·</span>
                  <span className="text-emerald-400 tabular-nums">
                    {voiceStatus === 'connecting'
                      ? 'กำลังเชื่อมต่อไมโครโฟน...'
                      : `ผู้เข้าร่วม ${voiceParticipants.length} คน`}
                  </span>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={toggleVoiceMute}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
                      isVoiceMuted
                        ? 'bg-rose-600 hover:bg-rose-500 text-white'
                        : 'bg-white/10 hover:bg-white/15 text-white'
                    }`}
                  >
                    {isVoiceMuted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                    <span>{isVoiceMuted ? 'ปิดไมค์อยู่' : 'ไมค์เปิดอยู่'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={toggleVoiceDeafen}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
                      isVoiceDeafened
                        ? 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                        : 'bg-white/10 hover:bg-white/15 text-white'
                    }`}
                  >
                    {isVoiceDeafened ? (
                      <HeadphoneOff className="w-3.5 h-3.5" />
                    ) : (
                      <Headphones className="w-3.5 h-3.5" />
                    )}
                    <span className="hidden sm:inline">
                      {isVoiceDeafened ? 'ปิดเสียงลำโพง' : 'ได้ยินเสียง'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void leaveVoiceRoom()}
                    className="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer"
                  >
                    <PhoneOff className="w-3.5 h-3.5" />
                    <span>วางสาย</span>
                  </button>
                </div>
              </div>

              {voiceAudioBlocked && (
                <button
                  type="button"
                  onClick={() => void unlockVoiceAudio()}
                  className="w-full px-3 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 active:scale-[0.99] text-slate-950 text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer"
                >
                  <Volume2 className="w-4 h-4 shrink-0" />
                  <span>เบราว์เซอร์ปิดเสียงอัตโนมัติ — แตะที่นี่เพื่อเปิดเสียงสนทนา</span>
                </button>
              )}

              {voiceError && (
                <div className="px-3 py-1.5 rounded-lg bg-rose-950/80 border border-rose-700 text-[11px] text-rose-200">
                  {voiceError}
                </div>
              )}

              {/* Voice Participants Row */}
              <div className="flex items-center gap-2.5 overflow-x-auto pb-0.5 touch-scroll">
                {voiceParticipants.map((p) => (
                  <div
                    key={p.userId}
                    className={`flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-slate-900 border shrink-0 transition-all ${
                      p.isSpeaking && !p.isMuted
                        ? 'border-emerald-400 ring-2 ring-emerald-500/40'
                        : 'border-slate-800'
                    }`}
                  >
                    <UserAvatar
                      name={p.name}
                      avatar={p.avatar}
                      size="xs"
                      className="shrink-0"
                    />
                    <div className="min-w-0 max-w-[130px]">
                      <div className="text-xs font-medium text-white truncate">
                        {p.name}
                        {p.userId === currentUser.id ? ' (คุณ)' : ''}
                      </div>
                      <div className="text-[10px] text-slate-400 truncate">
                        {p.isMuted
                          ? 'ปิดไมค์'
                          : p.isSpeaking
                            ? 'กำลังพูด'
                            : p.connectionState === 'connecting'
                              ? 'กำลังเชื่อมต่อ...'
                              : p.connectionState === 'reconnecting'
                                ? 'กำลังเชื่อมต่อใหม่...'
                                : p.roleName || 'พร้อมพูด'}
                      </div>
                    </div>
                    {p.isMuted ? (
                      <MicOff className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                    ) : p.isDeafened ? (
                      <HeadphoneOff className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    ) : (
                      <Mic
                        className={`w-3.5 h-3.5 shrink-0 ${
                          p.isSpeaking ? 'text-emerald-400' : 'text-slate-500'
                        }`}
                      />
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Voice Invitation Strip (when others are in voice in THIS room, and I haven't joined yet) */}
          {!isVoiceInActiveRoom && activeRoomVoiceMembers.length > 0 && (
            <div className="px-4 sm:px-5 py-2.5 bg-emerald-50 border-b border-emerald-200 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <Headphones className="w-4 h-4 text-emerald-700 shrink-0" />
                <div className="text-xs text-emerald-950 truncate">
                  <strong>กำลังคุยด้วยเสียงอยู่ {activeRoomVoiceMembers.length} คน:</strong>{' '}
                  {activeRoomVoiceMembers
                    .map((m) => m.name)
                    .slice(0, 4)
                    .join(', ')}
                  {activeRoomVoiceMembers.length > 4 && ` และอีก ${activeRoomVoiceMembers.length - 4} คน`}
                </div>
              </div>
              <button
                type="button"
                disabled={isTogglingVoice}
                onClick={() => void handleVoiceAction()}
                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              >
                เข้าร่วมฟัง/พูด
              </button>
            </div>
          )}

          {/* Pinned Announcement Strip */}
          {pinnedMessages.length > 0 && (
            <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 flex items-start justify-between gap-3 shrink-0">
              <div className="flex items-start gap-2.5 min-w-0">
                <Pin className="w-3.5 h-3.5 text-[#2563EB] mt-0.5 shrink-0" />
                <div className="min-w-0 text-xs">
                  <div className="font-semibold text-[#0F172A]">
                    ข้อความปักหมุด · {pinnedMessages[0].sender_name}
                  </div>
                  <p className="text-slate-600 truncate mt-0.5">
                    {pinnedMessages[0].content || (pinnedMessages[0].image_url ? '[รูปภาพ]' : '')}
                  </p>
                </div>
              </div>
              {canModerateChat && (
                <button
                  type="button"
                  onClick={() => void togglePinMessage(pinnedMessages[0])}
                  title="ปลดหมุดข้อความนี้"
                  className="text-slate-400 hover:text-slate-700 p-1 rounded-md shrink-0 cursor-pointer"
                >
                  <PinOff className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}

          {/* Message Feed */}
          <div
            ref={messageListRef}
            onScroll={handleMessageScroll}
            className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 space-y-3 relative touch-scroll"
          >
            {hasMoreMessages && (
              <div className="flex justify-center pb-2">
                <button
                  type="button"
                  disabled={isLoadingOlder}
                  onClick={() => void loadOlderMessages()}
                  className="px-3.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                >
                  {isLoadingOlder && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>โหลดข้อความเก่ากว่า</span>
                </button>
              </div>
            )}

            {isLoadingInitial && messages.length === 0 ? (
              <div className="space-y-4 py-4">
                {[1, 2, 3, 4].map((idx) => (
                  <div key={idx} className="flex items-start gap-3 animate-pulse">
                    <div className="w-9 h-9 rounded-full bg-slate-200 shrink-0" />
                    <div className="flex-1 space-y-2">
                      <div className="h-3.5 w-40 bg-slate-200 rounded" />
                      <div className="h-4 w-3/4 bg-slate-100 rounded" />
                    </div>
                  </div>
                ))}
              </div>
            ) : messages.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center py-12 px-4">
                <div className="w-12 h-12 rounded-2xl bg-slate-100 flex items-center justify-center mb-3">
                  {activeRoom.room_type === 'dm' ? (
                    <Lock className="w-5 h-5 text-slate-400" />
                  ) : (
                    <MessageSquare className="w-5 h-5 text-slate-400" />
                  )}
                </div>
                <p className="text-sm font-semibold text-[#0F172A]">
                  {activeRoom.room_type === 'dm'
                    ? `เริ่มบทสนทนาส่วนตัวกับ ${activeRoomDisplayTitle}`
                    : `ยังไม่มีข้อความในห้อง "${activeRoomDisplayTitle}"`}
                </p>
                <p className="text-xs text-slate-500 mt-1 max-w-xs">
                  พิมพ์ข้อความ แนบรูปภาพ (Ctrl+V) หรือกดปุ่มเปิดเสียงด้านบนเพื่อคุยแบบเรียลไทม์ได้เลย
                </p>
              </div>
            ) : (
              messages.map((msg) => {
                const isSelf = msg.sender_id === currentUser.id;
                const roleStyle = getRoleColorStyle(msg.sender_role_color);
                const safeImg = sanitizeSafeHttpsUrl(msg.image_url);
                const canDeleteThis = !msg.is_deleted && (canModerateChat || isSelf);

                return (
                  <div
                    key={msg.id}
                    className={`group flex items-start gap-3 rounded-xl px-2.5 py-2 transition-colors hover:bg-slate-50/90 ${
                      msg.is_pinned && !msg.is_deleted ? 'bg-blue-50/40' : ''
                    }`}
                  >
                    <button
                      type="button"
                      disabled={isSelf}
                      onClick={() =>
                        !isSelf &&
                        void handleStartDirectMessage({
                          userId: msg.sender_id,
                          name: msg.sender_name,
                        })
                      }
                      title={!isSelf ? `ส่งข้อความส่วนตัวหา ${msg.sender_name}` : undefined}
                      className={`mt-0.5 shrink-0 ${!isSelf ? 'cursor-pointer' : 'cursor-default'}`}
                    >
                      <UserAvatar
                        name={msg.sender_name}
                        avatar={msg.sender_avatar || undefined}
                        size="sm"
                      />
                    </button>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center flex-wrap gap-x-1.5 gap-y-0.5 text-xs">
                        {isSelf ? (
                          <span className="font-semibold text-[#0F172A]">{msg.sender_name}</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              void handleStartDirectMessage({
                                userId: msg.sender_id,
                                name: msg.sender_name,
                              })
                            }
                            title={`คลิกเพื่อส่งข้อความส่วนตัวหา ${msg.sender_name}`}
                            className="font-semibold text-[#0F172A] hover:text-[#2563EB] hover:underline cursor-pointer"
                          >
                            {msg.sender_name}
                          </button>
                        )}
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span className={`font-medium ${roleStyle.textClass}`}>
                          {msg.sender_role_name}
                        </span>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span className="text-[11px] text-slate-400 tabular-nums">
                          {formatMessageTime(msg.created_at)}
                        </span>
                        {msg.is_pinned && !msg.is_deleted && (
                          <>
                            <span aria-hidden="true" className="text-slate-300">·</span>
                            <span className="text-[11px] font-medium text-[#2563EB]">ปักหมุด</span>
                          </>
                        )}
                      </div>

                      {msg.reply_preview && !msg.is_deleted && (
                        <div className="mt-1 mb-1.5 px-2.5 py-1 rounded-lg bg-slate-100 text-[11px] text-slate-600 truncate max-w-lg">
                          ตอบกลับ {msg.reply_preview}
                        </div>
                      )}

                      {msg.is_deleted ? (
                        <p className="text-xs italic text-slate-400 mt-1">ข้อความนี้ถูกลบแล้ว</p>
                      ) : (
                        <>
                          {msg.content && (
                            <p
                              className="text-[14px] text-slate-800 leading-relaxed whitespace-pre-wrap break-words mt-0.5"
                              style={{ fontFamily: "'Sarabun', 'Prompt', sans-serif" }}
                            >
                              {msg.content}
                            </p>
                          )}

                          {safeImg && (
                            <button
                              type="button"
                              onClick={() => setLightboxImageUrl(safeImg)}
                              className="mt-2 block rounded-xl overflow-hidden border border-slate-200 max-w-[280px] sm:max-w-[340px] cursor-pointer hover:opacity-95 transition-opacity bg-slate-50"
                            >
                              <img
                                src={safeImg}
                                alt={`รูปภาพจาก ${msg.sender_name}`}
                                referrerPolicy="no-referrer"
                                loading="lazy"
                                className="max-h-[240px] w-auto object-contain"
                              />
                            </button>
                          )}
                        </>
                      )}
                    </div>

                    {/* Hover Action Toolbar */}
                    {!msg.is_deleted && (
                      <div className="opacity-100 sm:opacity-0 sm:group-hover:opacity-100 flex items-center gap-0.5 shrink-0 transition-opacity">
                        {!isSelf && activeRoom.room_type !== 'dm' && (
                          <button
                            type="button"
                            onClick={() =>
                              void handleStartDirectMessage({
                                userId: msg.sender_id,
                                name: msg.sender_name,
                              })
                            }
                            title={`ทักแชทส่วนตัวหา ${msg.sender_name}`}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-[#2563EB] hover:bg-blue-50 transition-colors cursor-pointer"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setReplyTarget(msg)}
                          title="ตอบกลับข้อความนี้"
                          className="p-1.5 rounded-lg text-slate-400 hover:text-[#0F172A] hover:bg-slate-200/70 transition-colors cursor-pointer"
                        >
                          <Reply className="w-3.5 h-3.5" />
                        </button>
                        {canModerateChat && activeRoom.room_type !== 'dm' && (
                          <button
                            type="button"
                            onClick={() => void togglePinMessage(msg)}
                            title={msg.is_pinned ? 'ปลดหมุด' : 'ปักหมุดข้อความ'}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-[#2563EB] hover:bg-blue-50 transition-colors cursor-pointer"
                          >
                            {msg.is_pinned ? (
                              <PinOff className="w-3.5 h-3.5" />
                            ) : (
                              <Pin className="w-3.5 h-3.5" />
                            )}
                          </button>
                        )}
                        {canDeleteThis && (
                          <button
                            type="button"
                            onClick={() => void deleteMessage(msg)}
                            title="ลบข้อความ"
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}

            {!isNearBottom && (
              <div className="sticky bottom-2 flex justify-center pointer-events-none">
                <button
                  type="button"
                  onClick={scrollToBottom}
                  className="pointer-events-auto px-3.5 py-1.5 rounded-lg bg-[#0F172A] text-white text-xs font-medium shadow-md cursor-pointer"
                >
                  เลื่อนลงล่างสุด
                </button>
              </div>
            )}
          </div>

          {/* Typing Indicator (only takes vertical space while someone is actively typing) */}
          {typingUsers.length > 0 && (
            <div className="px-3 sm:px-5 py-1 flex items-center text-[11px] text-slate-500 shrink-0">
              <span className="truncate">
                {typingUsers.map((u) => u.name).slice(0, 3).join(', ')} กำลังพิมพ์...
              </span>
            </div>
          )}

          {/* Message Composer */}
          <div className="px-2.5 sm:px-5 py-2 sm:pb-3.5 sm:pt-2 border-t border-slate-100 bg-white shrink-0 space-y-2">
            {replyTarget && (
              <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-slate-100 text-xs text-slate-700">
                <span className="truncate">
                  กำลังตอบกลับ <strong>{replyTarget.sender_name}</strong>:{' '}
                  {replyTarget.content || (replyTarget.image_url ? '[รูปภาพ]' : '')}
                </span>
                <button
                  type="button"
                  onClick={() => setReplyTarget(null)}
                  className="text-slate-400 hover:text-slate-700 shrink-0 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {attachedPreviewUrl && (
              <div className="flex items-center gap-3 p-2 rounded-xl bg-slate-50 border border-slate-200 w-fit">
                <img
                  src={attachedPreviewUrl}
                  alt="ตัวอย่างรูปภาพที่แนบ"
                  className="w-12 h-12 rounded-lg object-cover border border-slate-200"
                />
                <div className="text-xs text-slate-600 pr-1">
                  <div className="font-medium text-[#0F172A] max-w-[160px] truncate">
                    {attachedFile?.name || 'รูปภาพแนบ'}
                  </div>
                  <div className="text-[11px] text-slate-400">อัปโหลดเก็บที่ Google Drive</div>
                </div>
                <button
                  type="button"
                  onClick={() => setAttachedFile(null)}
                  className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                  title="ลบรูปภาพที่แนบ"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            <form onSubmit={handleSend} className="flex items-end gap-1.5 sm:gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  handleSelectImageFile(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={isSending}
                title="แนบรูปภาพ"
                aria-label="แนบรูปภาพ"
                className="w-10 h-11 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 hover:text-[#0F172A] flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-40"
              >
                <ImageIcon className="w-4.5 h-4.5" />
              </button>

              <textarea
                ref={composerTextareaRef}
                id="textarea-lounge-message"
                rows={1}
                aria-label={
                  activeRoom.room_type === 'dm'
                    ? `ส่งข้อความส่วนตัวถึง ${activeRoomDisplayTitle}`
                    : `พิมพ์ข้อความใน ${activeRoomDisplayTitle}`
                }
                value={draftText}
                onChange={(e) => {
                  setDraftText(e.target.value);
                  notifyTyping();
                }}
                onPaste={handleComposerPaste}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleSend();
                  }
                }}
                className="flex-1 min-w-0 min-h-[44px] max-h-[120px] resize-none rounded-xl border border-slate-200 focus:border-[#2563EB] focus:outline-none px-3 py-2.5 text-[15px] sm:text-sm leading-snug text-[#0F172A] bg-slate-50/70 focus:bg-white transition-colors"
              />

              <button
                id="btn-lounge-send"
                type="submit"
                disabled={isSending || (!draftText.trim() && !attachedFile)}
                aria-label="ส่งข้อความ"
                className="w-10 sm:w-auto h-11 sm:px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-40 text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              >
                {isSending ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
                <span className="hidden sm:inline">ส่ง</span>
              </button>
            </form>
          </div>
        </section>

        {/* RIGHT SIDE PANEL: Queue & Online Members */}
        <aside
          className={`w-full lg:w-[272px] xl:w-[296px] border-l border-slate-200 bg-slate-50/60 flex-col shrink-0 ${
            mobileSection === 'queue' || mobileSection === 'members' ? 'flex' : 'hidden lg:flex'
          }`}
        >
          {/* Desktop Segmented Switcher */}
          <div className="hidden lg:block p-3 border-b border-slate-200 bg-white shrink-0">
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl">
              <button
                type="button"
                onClick={() => setRightPanelTab('queue')}
                className={`py-1.5 px-2 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
                  rightPanelTab === 'queue'
                    ? 'bg-white text-[#0F172A] shadow-xs'
                    : 'text-slate-600 hover:text-[#0F172A]'
                }`}
              >
                <ListMusic className="w-3.5 h-3.5" />
                <span className="tabular-nums">คิวเพลง ({waitingQueue.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setRightPanelTab('members')}
                className={`py-1.5 px-2 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
                  rightPanelTab === 'members'
                    ? 'bg-white text-[#0F172A] shadow-xs'
                    : 'text-slate-600 hover:text-[#0F172A]'
                }`}
              >
                <Users className="w-3.5 h-3.5" />
                <span className="tabular-nums">สมาชิก ({onlineMembers.length})</span>
              </button>
            </div>
          </div>

          {/* Panel Content */}
          <div className="flex-1 overflow-y-auto p-3.5 space-y-4 touch-scroll">
            {(mobileSection === 'queue' ||
              ((mobileSection === 'chat' || mobileSection === 'rooms') && rightPanelTab === 'queue')) && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700">รายการคิวเพลงถัดไป</span>
                  {canControlMusic && waitingQueue.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void handleTransportAction(clearQueue)}
                      className="text-[11px] font-medium text-rose-600 hover:text-rose-700 cursor-pointer"
                    >
                      ล้างคิวที่รอ
                    </button>
                  )}
                </div>

                {waitingQueue.length === 0 ? (
                  <div className="py-10 px-4 text-center rounded-xl bg-white border border-slate-200">
                    <Music2 className="w-5 h-5 text-slate-400 mx-auto mb-2" />
                    <p className="text-xs font-medium text-slate-700">ยังไม่มีเพลงรอในคิว</p>
                    <p className="text-[11px] text-slate-500 mt-1">
                      พิมพ์ชื่อเพลงหรือวางลิงก์ YouTube ที่แถบด้านบนเพื่อเพิ่มเพลงต่อคิวได้ทันที
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {waitingQueue.map((item, idx) => {
                      const canRemove = canControlMusic || item.requested_by_id === currentUser.id;
                      return (
                        <div
                          key={item.id}
                          className="flex items-center gap-2.5 p-2.5 rounded-xl bg-white border border-slate-200"
                        >
                          <span className="text-[11px] font-semibold tabular-nums text-slate-400 w-4 text-center shrink-0">
                            {idx + 1}
                          </span>
                          <div className="w-11 h-8 rounded-md overflow-hidden bg-slate-900 shrink-0 flex items-center justify-center">
                            {item.thumbnail_url ? (
                              <img
                                src={item.thumbnail_url}
                                alt={item.title}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <Music2 className="w-3.5 h-3.5 text-slate-400" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-medium text-[#0F172A] truncate">
                              {item.title}
                            </div>
                            <div className="text-[11px] text-slate-500 truncate">
                              ขอโดย {item.requested_by_name}
                            </div>
                          </div>
                          <div className="flex items-center gap-0.5 shrink-0">
                            {canControlMusic && (
                              <button
                                type="button"
                                onClick={() => void handleTransportAction(() => playQueueItemNow(item))}
                                title="เล่นเพลงนี้ทันที"
                                className="p-1.5 rounded-lg text-slate-400 hover:text-[#2563EB] hover:bg-blue-50 transition-colors cursor-pointer"
                              >
                                <Play className="w-3.5 h-3.5 fill-current" />
                              </button>
                            )}
                            {canRemove && (
                              <button
                                type="button"
                                onClick={() => void handleTransportAction(() => removeQueueItem(item))}
                                title="ลบออกจากคิว"
                                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {(mobileSection === 'members' ||
              ((mobileSection === 'chat' || mobileSection === 'rooms') && rightPanelTab === 'members')) && (
              <div className="space-y-4">
                <button
                  type="button"
                  onClick={() => setIsDmPickerOpen(true)}
                  className="w-full px-3 py-2 rounded-xl bg-white hover:bg-blue-50/70 border border-slate-200 hover:border-blue-200 text-xs font-semibold text-[#0F172A] flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <UserPlus className="w-3.5 h-3.5 text-[#2563EB]" />
                  <span>ค้นหาพนักงานทั้งหมดเพื่อทักส่วนตัว</span>
                </button>

                {groupedMembers.length === 0 ? (
                  <div className="py-10 px-4 text-center rounded-xl bg-white border border-slate-200 text-xs text-slate-500">
                    กำลังโหลดรายชื่อสมาชิกในห้อง...
                  </div>
                ) : (
                  groupedMembers.map((group) => {
                    const style = getRoleColorStyle(group.roleColor);
                    return (
                      <div key={group.roleName} className="space-y-1.5">
                        <div className="flex items-center justify-between px-1 text-[11px] font-semibold text-slate-500">
                          <span className={style.textClass}>{group.roleName}</span>
                          <span className="tabular-nums">{group.members.length}</span>
                        </div>
                        <div className="space-y-1">
                          {group.members.map((member) => {
                            const isSelf = member.userId === currentUser.id;
                            const isOpening = openingDmUserId === member.userId;
                            return (
                              <div
                                key={member.userId}
                                className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl bg-white border border-slate-200/80"
                              >
                                <UserAvatar
                                  name={member.name}
                                  avatar={member.avatar}
                                  size="sm"
                                  className="shrink-0"
                                />
                                <div className="min-w-0 flex-1">
                                  <div className="text-xs font-medium text-[#0F172A] truncate">
                                    {member.name}
                                    {isSelf && (
                                      <span className="text-slate-400 font-normal"> · คุณ</span>
                                    )}
                                  </div>
                                  <div className="text-[11px] text-slate-500 truncate">
                                    {member.voiceRoomId ? (
                                      <span className="text-emerald-600 font-medium">
                                        กำลังคุยด้วยเสียง
                                      </span>
                                    ) : member.position && member.position !== member.roleName ? (
                                      member.position
                                    ) : (
                                      'ออนไลน์'
                                    )}
                                  </div>
                                </div>
                                {!isSelf && (
                                  <button
                                    type="button"
                                    disabled={Boolean(openingDmUserId)}
                                    onClick={() =>
                                      void handleStartDirectMessage({
                                        userId: member.userId,
                                        name: member.name,
                                      })
                                    }
                                    title={`ส่งข้อความส่วนตัวหา ${member.name}`}
                                    className="p-1.5 rounded-lg text-slate-400 hover:text-[#2563EB] hover:bg-blue-50 transition-colors shrink-0 cursor-pointer disabled:opacity-40"
                                  >
                                    {isOpening ? (
                                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    ) : (
                                      <MessageCircle className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* =================================================================== */}
      {/* MODAL 1: Create Public Chat Room (Supervisor+ only)                 */}
      {/* =================================================================== */}
      {isCreateRoomOpen && canCreateRooms && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="สร้างห้องแชทใหม่"
          onClick={() => !isCreatingRoom && setIsCreateRoomOpen(false)}
          className="fixed inset-0 z-[70] bg-slate-950/60 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-[#0F172A]">สร้างห้องแชทใหม่</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  เมื่อสร้างแล้ว พนักงานทุกคนในองค์กรสามารถเห็นและเข้าร่วมพูดคุยได้ทันที
                </p>
              </div>
              <button
                type="button"
                disabled={isCreatingRoom}
                onClick={() => setIsCreateRoomOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateRoomSubmit} className="p-5 space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="input-new-room-name" className="block text-xs font-semibold text-[#0F172A]">
                  ชื่อห้องแชท <span className="text-rose-500">*</span>
                </label>
                <input
                  id="input-new-room-name"
                  type="text"
                  required
                  maxLength={80}
                  autoFocus
                  value={newRoomName}
                  onChange={(e) => setNewRoomName(e.target.value)}
                  placeholder="เช่น ประชุมวางแผนจัดส่ง, ทีมขายหน้าร้าน, ประสานงานด่วน..."
                  className="w-full rounded-xl border border-slate-200 focus:border-[#2563EB] focus:outline-none px-3.5 py-2.5 text-sm text-[#0F172A] placeholder:text-slate-400"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-[#0F172A]">ประเภทห้อง</label>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'general', label: 'พูดคุยทั่วไป', icon: Hash },
                      { id: 'meeting', label: 'ห้องประชุมทีม', icon: Headphones },
                      { id: 'urgent', label: 'ประสานงานด่วน', icon: AlertCircle },
                    ] as const
                  ).map((opt) => {
                    const Icon = opt.icon;
                    const selected = newRoomCategory === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setNewRoomCategory(opt.id)}
                        className={`px-2.5 py-2.5 rounded-xl border text-xs font-medium flex flex-col items-center gap-1.5 transition-colors cursor-pointer ${
                          selected
                            ? 'border-[#2563EB] bg-blue-50/70 text-[#2563EB]'
                            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                        <span className="whitespace-nowrap">{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="input-new-room-desc" className="block text-xs font-semibold text-[#0F172A]">
                  คำอธิบายหัวข้อ (ไม่บังคับ)
                </label>
                <textarea
                  id="input-new-room-desc"
                  rows={2}
                  maxLength={240}
                  value={newRoomDesc}
                  onChange={(e) => setNewRoomDesc(e.target.value)}
                  placeholder="ระบุวัตถุประสงค์หรือหัวข้อที่คุยในห้องนี้..."
                  className="w-full rounded-xl border border-slate-200 focus:border-[#2563EB] focus:outline-none px-3.5 py-2 text-sm text-[#0F172A] placeholder:text-slate-400 resize-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={isCreatingRoom}
                  onClick={() => setIsCreateRoomOpen(false)}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={isCreatingRoom || !newRoomName.trim()}
                  className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-40 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  {isCreatingRoom ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Plus className="w-3.5 h-3.5" />
                  )}
                  <span>สร้างห้องแชท</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL 2: Start Direct Message (Staff Directory Picker)              */}
      {/* =================================================================== */}
      {isDmPickerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="ส่งข้อความส่วนตัวถึงเพื่อนร่วมงาน"
          onClick={() => !openingDmUserId && setIsDmPickerOpen(false)}
          className="fixed inset-0 z-[70] bg-slate-950/60 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[80vh]"
          >
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3 shrink-0">
              <div>
                <h3 className="text-base font-bold text-[#0F172A]">ส่งข้อความส่วนตัว (1-ต่อ-1)</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  เลือกเพื่อนร่วมงานที่ต้องการทักหา ข้อความจะเห็นได้เฉพาะคุณและคู่สนทนาเท่านั้น
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsDmPickerOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 border-b border-slate-100 shrink-0">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  autoFocus
                  value={dmSearchQuery}
                  onChange={(e) => setDmSearchQuery(e.target.value)}
                  placeholder="ค้นหาชื่อพนักงาน หรือตำแหน่ง..."
                  className="w-full rounded-xl border border-slate-200 focus:border-[#2563EB] focus:outline-none pl-9 pr-3 py-2 text-sm text-[#0F172A] placeholder:text-slate-400"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100 touch-scroll">
              {dmCandidateStaff.length === 0 ? (
                <div className="py-10 px-4 text-center text-xs text-slate-500">
                  ไม่พบรายชื่อพนักงานที่ตรงกับคำค้นหา
                </div>
              ) : (
                dmCandidateStaff.map((person) => {
                  const isOpening = openingDmUserId === person.userId;
                  return (
                    <button
                      key={person.userId}
                      type="button"
                      disabled={Boolean(openingDmUserId)}
                      onClick={() =>
                        void handleStartDirectMessage({
                          userId: person.userId,
                          name: person.name,
                        })
                      }
                      className="w-full px-5 py-3 hover:bg-slate-50 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <UserAvatar
                          name={person.name}
                          avatar={person.avatar}
                          size="sm"
                          className="shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-[#0F172A] truncate">
                            {person.name}
                          </div>
                          <div className="text-xs text-slate-500 truncate">
                            {person.isOnline ? (
                              <span className="text-emerald-600 font-medium">ออนไลน์</span>
                            ) : (
                              <span>ออฟไลน์</span>
                            )}
                            {person.roleLabel ? ` · ${person.roleLabel}` : ''}
                          </div>
                        </div>
                      </div>
                      <span className="px-2.5 py-1.5 rounded-lg bg-blue-50 text-[#2563EB] text-xs font-semibold flex items-center gap-1 whitespace-nowrap shrink-0">
                        {isOpening ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <MessageCircle className="w-3.5 h-3.5" />
                        )}
                        <span>ทักแชท</span>
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL 3: Confirm Delete Public Room                                 */}
      {/* =================================================================== */}
      {roomPendingDelete && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="ยืนยันการลบห้องแชท"
          onClick={() => !isDeletingRoom && setRoomPendingDelete(null)}
          className="fixed inset-0 z-[70] bg-slate-950/60 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-white rounded-2xl border border-slate-200 shadow-2xl p-5 space-y-4"
          >
            <div className="space-y-1.5">
              <h3 className="text-base font-bold text-[#0F172A]">ยืนยันปิดห้องแชทนี้?</h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                ห้อง <strong>"{roomPendingDelete.name}"</strong> จะถูกซ่อนออกจากรายการห้องแชทของทุกคนทันที
              </p>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={isDeletingRoom}
                onClick={() => setRoomPendingDelete(null)}
                className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={isDeletingRoom}
                onClick={() => void handleConfirmDeleteRoom()}
                className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                {isDeletingRoom && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>ปิดห้องแชท</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL 4: Image Lightbox                                             */}
      {/* =================================================================== */}
      {lightboxImageUrl && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setLightboxImageUrl(null)}
          className="fixed inset-0 z-[70] bg-slate-950/85 flex items-center justify-center p-4"
        >
          <button
            type="button"
            onClick={() => setLightboxImageUrl(null)}
            aria-label="ปิดรูปภาพ"
            className="absolute top-4 right-4 p-2 rounded-full bg-white/10 hover:bg-white/20 text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={lightboxImageUrl}
            alt="รูปภาพขนาดเต็ม"
            referrerPolicy="no-referrer"
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-[88vh] rounded-xl object-contain shadow-2xl"
          />
        </div>
      )}
    </div>
  );
};
