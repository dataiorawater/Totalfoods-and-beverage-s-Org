import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Database,
  ExternalLink,
  Image as ImageIcon,
  ListMusic,
  Loader2,
  LogOut,
  MessageSquare,
  Music2,
  Pause,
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
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { StaffUser } from '../types';
import { useChatLounge } from '../contexts/ChatLoungeContext';
import { CHAT_LOUNGE_SCHEMA_SQL } from '../services/supabaseClient';
import {
  ChatLoungeMessage,
  ChatPresenceMember,
  YouTubeSearchResultItem,
  extractYouTubeVideoId,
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

export const ChatLoungeView: React.FC<ChatLoungeViewProps> = ({ currentUser, onShowToast }) => {
  const {
    isSupabaseConfigured,
    isJoined,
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
    canRequestMusic,
    canControlMusic,
    canModerateChat,
    volume,
    isMuted,
    showVideoPip,
    currentTimeSec,
    durationSec,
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
  } = useChatLounge();

  const [draftText, setDraftText] = useState('');
  const [attachedFile, setAttachedFile] = useState<File | null>(null);
  const [attachedPreviewUrl, setAttachedPreviewUrl] = useState<string | null>(null);
  const [replyTarget, setReplyTarget] = useState<ChatLoungeMessage | null>(null);
  const [isSending, setIsSending] = useState(false);

  const [youtubeInput, setYoutubeInput] = useState('');
  const [isRequestingTrack, setIsRequestingTrack] = useState(false);
  const [isSearchingTracks, setIsSearchingTracks] = useState(false);
  const [searchResults, setSearchResults] = useState<YouTubeSearchResultItem[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [isSearchDropdownOpen, setIsSearchDropdownOpen] = useState(false);
  const [addingVideoId, setAddingVideoId] = useState<string | null>(null);
  const [isControllingTrack, setIsControllingTrack] = useState(false);

  const [rightPanelTab, setRightPanelTab] = useState<'members' | 'queue'>('queue');
  const [mobileSection, setMobileSection] = useState<'chat' | 'queue' | 'members'>('chat');
  const [lightboxImageUrl, setLightboxImageUrl] = useState<string | null>(null);
  const [copiedSql, setCopiedSql] = useState(false);
  const [thumbFailedId, setThumbFailedId] = useState<string | null>(null);
  const [isNearBottom, setIsNearBottom] = useState(true);

  const messageListRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);
  const lastMessageIdRef = useRef<string | null>(null);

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

    // 1. Direct YouTube URL / 11-char video ID -> enqueue immediately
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

    // 2. Song title / artist name -> search YouTube and show selectable list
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
    const groups = new Map<string, { roleName: string; roleColor: string; members: ChatPresenceMember[] }>();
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
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-5">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
                <span>ห้องแชทกลางและเปิดเพลง</span>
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
                  ? 'ระบบห้องแชทเรียลไทม์และคิวเพลง YouTube ถูกเตรียมพร้อมแล้ว ทำตาม 2 ขั้นตอนด้านล่างเพื่อเปิดใช้งานจริง'
                  : 'ตรวจพบว่ายังไม่มีตาราง chat_messages, chat_music_queue และ chat_room_state ในฐานข้อมูล'}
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
                เปิดหน้า Supabase Dashboard ไปที่ <strong>SQL Editor &gt; New query</strong> แล้ววางสคริปต์ด้านล่างจากนั้นกด <strong>Run</strong> (สร้าง 3 ตาราง + เปิด RLS + เปิด Realtime อัตโนมัติ)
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
                คัดลอก <strong>Project URL</strong> และ <strong>anon public key</strong> จากหน้า <strong>Project Settings &gt; API</strong> ไปตั้งค่าใน Secrets / Environment Variables:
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
    );
  }

  // =========================================================================
  // 2. Lobby Gate (Before clicking Join — unlocks browser audio autoplay)
  // =========================================================================
  if (!isJoined) {
    const roleCapabilityList: string[] = ['แชทและส่งรูปภาพ'];
    if (canRequestMusic || canControlMusic) roleCapabilityList.push('ขอเพลง YouTube เข้าคิว');
    if (canControlMusic) roleCapabilityList.push('ควบคุมการเล่นและคิวเพลง');
    if (canModerateChat) roleCapabilityList.push('ปักหมุดและลบข้อความ');

    return (
      <div className="max-w-3xl mx-auto py-4 sm:py-8">
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="bg-[#0F172A] text-white p-6 sm:p-8">
            <div className="flex items-center gap-2 text-xs text-slate-400 mb-3">
              <span>ห้องส่วนกลางองค์กร</span>
              <span aria-hidden="true">·</span>
              <span>Supabase Realtime</span>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-6">
              <div className="space-y-2 max-w-xl">
                <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
                  ห้องแชทและฟังเพลงร่วมกัน
                </h2>
                <p className="text-sm text-slate-300 leading-relaxed">
                  พูดคุยประสานงาน ส่งรูปภาพ และเปิดเพลง YouTube ฟังพร้อมกันทั้งทีม เมื่อเข้าร่วมแล้วเพลงจะเล่นต่อเนื่องได้แม้สลับไปทำงานหน้าอื่น
                </p>
              </div>

              <button
                id="btn-join-chat-lounge"
                type="button"
                onClick={() => void joinRoom()}
                className="px-6 py-3 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] active:scale-[0.98] text-white text-sm font-semibold flex items-center justify-center gap-2.5 whitespace-nowrap shrink-0 transition-all cursor-pointer shadow-sm"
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
                  {roomState?.current_title || 'กดเข้าร่วมห้องแล้ววางลิงก์ YouTube เพื่อเริ่มเปิดเพลงแรก'}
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
                ข้อความล่าสุดในห้อง {messages.length} รายการ
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // 3. Active Main Lounge (Full-Page Chat Board + Music Stage + Members/Queue)
  // =========================================================================
  return (
    <div className="flex flex-col h-[calc(100vh-8.25rem)] lg:h-[calc(100vh-6.25rem)] min-h-[540px] max-h-[960px] bg-white border border-slate-200 rounded-2xl overflow-hidden">
      {/* TOP: Music Stage Header (Midnight Navy #0F172A) */}
      <div className="bg-[#0F172A] text-white px-4 sm:px-5 py-3.5 border-b border-slate-800 shrink-0 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Left: Track Info & Playback Controls */}
          <div className="flex items-center gap-3.5 min-w-0 flex-1">
            <div className="w-14 h-10 sm:w-16 sm:h-11 rounded-lg overflow-hidden bg-slate-800 border border-slate-700 shrink-0 flex items-center justify-center relative">
              {roomState?.current_thumbnail && thumbFailedId !== roomState.current_video_id ? (
                <img
                  src={roomState.current_thumbnail}
                  alt={roomState.current_title || 'ปกเพลงที่กำลังเล่น'}
                  referrerPolicy="no-referrer"
                  onError={() => setThumbFailedId(roomState.current_video_id || null)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <Music2 className="w-5 h-5 text-slate-400" />
              )}
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 min-w-0">
                <h2 className="text-sm font-semibold text-white truncate">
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
                    : 'วางลิงก์ YouTube ด้านขวาเพื่อเปิดเพลงแรก'}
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
          </div>

          {/* Right: Controls (Transport + Personal Audio + Video Toggle + Leave) */}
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
                title={isMuted ? 'เปิดเสียง (เฉพาะเครื่องนี้)' : 'ปิดเสียง (เฉพาะเครื่องนี้)'}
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
              title="ออกจากห้องและปิดเสียงเพลง"
              className="px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-rose-600/90 text-slate-300 hover:text-white text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">ออกห้อง</span>
            </button>
          </div>
        </div>

        {/* Second Row: Progress Bar + Request YouTube Input */}
        <div className="flex flex-col md:flex-row md:items-center gap-3">
          {/* Playback Progress */}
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

          {/* YouTube Search & URL Request Bar */}
          {(canRequestMusic || canControlMusic) && (
            <div ref={searchBoxRef} className="relative md:w-[400px] shrink-0">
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

              {/* Floating YouTube Search Results Picker */}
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

      {/* Mobile Section Switcher (Visible below lg) */}
      <div className="lg:hidden flex items-center gap-1 p-1.5 bg-slate-100 border-b border-slate-200 shrink-0">
        <button
          type="button"
          onClick={() => setMobileSection('chat')}
          className={`flex-1 py-1.5 px-2 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
            mobileSection === 'chat' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-slate-600'
          }`}
        >
          <MessageSquare className="w-3.5 h-3.5" />
          <span>แชท</span>
        </button>
        <button
          type="button"
          onClick={() => setMobileSection('queue')}
          className={`flex-1 py-1.5 px-2 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
            mobileSection === 'queue' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-slate-600'
          }`}
        >
          <ListMusic className="w-3.5 h-3.5" />
          <span className="tabular-nums">คิวเพลง ({waitingQueue.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setMobileSection('members')}
          className={`flex-1 py-1.5 px-2 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
            mobileSection === 'members' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-slate-600'
          }`}
        >
          <Users className="w-3.5 h-3.5" />
          <span className="tabular-nums">สมาชิก ({onlineMembers.length})</span>
        </button>
      </div>

      {/* MAIN BODY: 2-Column Split */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* LEFT/CENTER: Chat Board */}
        <section
          className={`flex-1 min-w-0 flex flex-col bg-white ${
            mobileSection !== 'chat' ? 'hidden lg:flex' : 'flex'
          }`}
        >
          {/* Pinned Announcement Strip */}
          {pinnedMessages.length > 0 && (
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-start justify-between gap-3 shrink-0">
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
                  <MessageSquare className="w-5 h-5 text-slate-400" />
                </div>
                <p className="text-sm font-semibold text-[#0F172A]">ยังไม่มีข้อความในห้องแชท</p>
                <p className="text-xs text-slate-500 mt-1 max-w-xs">
                  พิมพ์ข้อความทักทายเพื่อนร่วมทีมหรือวางรูปภาพ (Ctrl+V) เพื่อเริ่มพูดคุยได้เลย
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
                    <UserAvatar
                      name={msg.sender_name}
                      avatar={msg.sender_avatar || undefined}
                      size="sm"
                      className="mt-0.5 shrink-0"
                    />

                    <div className="min-w-0 flex-1">
                      {/* Clean unboxed metadata header with · separators */}
                      <div className="flex items-center flex-wrap gap-x-1.5 gap-y-0.5 text-xs">
                        <span className="font-semibold text-[#0F172A]">{msg.sender_name}</span>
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
                        <button
                          type="button"
                          onClick={() => setReplyTarget(msg)}
                          title="ตอบกลับข้อความนี้"
                          className="p-1.5 rounded-lg text-slate-400 hover:text-[#0F172A] hover:bg-slate-200/70 transition-colors cursor-pointer"
                        >
                          <Reply className="w-3.5 h-3.5" />
                        </button>
                        {canModerateChat && (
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

          {/* Typing Indicator */}
          <div className="px-4 sm:px-5 h-5 flex items-center text-[11px] text-slate-500 shrink-0">
            {typingUsers.length > 0 && (
              <span className="truncate">
                {typingUsers.map((u) => u.name).slice(0, 3).join(', ')} กำลังพิมพ์...
              </span>
            )}
          </div>

          {/* Message Composer */}
          <div className="px-4 sm:px-5 pb-3.5 pt-1 border-t border-slate-100 bg-white shrink-0 space-y-2">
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

            <form onSubmit={handleSend} className="flex items-end gap-2">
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
                title="แนบรูปภาพ (หรือกด Ctrl+V วางรูปได้)"
                className="w-10 h-10 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 hover:text-[#0F172A] flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-40"
              >
                <ImageIcon className="w-4.5 h-4.5" />
              </button>

              <textarea
                id="textarea-lounge-message"
                rows={1}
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
                placeholder="พิมพ์ข้อความในห้องกลาง... (Enter เพื่อส่ง, Shift+Enter ขึ้นบรรทัดใหม่)"
                className="flex-1 min-w-0 max-h-28 resize-none rounded-xl border border-slate-200 focus:border-[#2563EB] focus:outline-none px-3.5 py-2.5 text-sm text-[#0F172A] placeholder:text-slate-400 bg-slate-50/70 focus:bg-white transition-colors"
              />

              <button
                id="btn-lounge-send"
                type="submit"
                disabled={isSending || (!draftText.trim() && !attachedFile)}
                className="h-10 px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-40 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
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
          className={`w-full lg:w-[320px] xl:w-[340px] border-l border-slate-200 bg-slate-50/60 flex-col shrink-0 ${
            mobileSection === 'chat' ? 'hidden lg:flex' : 'flex'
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
            {(mobileSection === 'queue' || (mobileSection === 'chat' && rightPanelTab === 'queue')) && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700">
                    รายการคิวเพลงถัดไป
                  </span>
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
                      วางลิงก์ YouTube ที่แถบด้านบนเพื่อเพิ่มเพลงต่อคิวได้ทันที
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

            {(mobileSection === 'members' || (mobileSection === 'chat' && rightPanelTab === 'members')) && (
              <div className="space-y-4">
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
                          {group.members.map((member) => (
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
                                  {member.userId === currentUser.id && (
                                    <span className="text-slate-400 font-normal"> · คุณ</span>
                                  )}
                                </div>
                                {member.position && member.position !== member.roleName && (
                                  <div className="text-[11px] text-slate-500 truncate">
                                    {member.position}
                                  </div>
                                )}
                              </div>
                            </div>
                          ))}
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

      {/* Image Lightbox Modal */}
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
