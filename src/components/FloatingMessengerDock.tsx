import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ImagePlus,
  Loader2,
  Maximize2,
  MessageCircle,
  Minus,
  PhoneCall,
  PhoneOff,
  Search,
  Send,
  Smile,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { StaffUser } from '../types';
import { useChatLounge, FloatingDmPreview } from '../contexts/ChatLoungeContext';
import {
  ChatLoungeMessage,
  ChatRoom,
  getDmPartnerId,
  sanitizeSafeHttpsUrl,
} from '../services/chatLoungeService';
import { UserAvatar } from './UserAvatar';
import {
  ChatEmojiStickerPopover,
  ChatStickerBubble,
  ChatStickerItem,
  encodeStickerMessage,
  formatChatPreviewText,
  parseStickerMessage,
} from './ChatEmojiStickerPicker';

interface FloatingMessengerDockProps {
  currentUser: StaffUser | null;
  onOpenChatLounge: () => void;
  onShowToast?: (type: 'success' | 'error' | 'info', title: string, message: string) => void;
}

interface PartnerMeta {
  id: string | null;
  name: string;
  avatar?: string;
  position?: string;
  isOnline: boolean;
}

function formatShortTime(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString('th-TH', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  } catch {
    return '';
  }
}

interface FloatingDmWindowProps {
  roomId: string;
  room: ChatRoom | undefined;
  partner: PartnerMeta;
  currentUser: StaffUser;
  messages: ChatLoungeMessage[];
  isLoading: boolean;
  canUseVoice: boolean;
  isVoiceActiveHere: boolean;
  isMobileSheet?: boolean;
  onMinimize: () => void;
  onClose: () => void;
  onExpandFull: () => void;
  onStartVoiceCall: () => void;
  onSend: (params: { content: string; imageFile?: File | null }) => Promise<void>;
  onShowToast?: (type: 'success' | 'error' | 'info', title: string, message: string) => void;
}

const FloatingDmWindow: React.FC<FloatingDmWindowProps> = ({
  roomId,
  partner,
  currentUser,
  messages,
  isLoading,
  canUseVoice,
  isVoiceActiveHere,
  isMobileSheet = false,
  onMinimize,
  onClose,
  onExpandFull,
  onStartVoiceCall,
  onSend,
  onShowToast,
}) => {
  const [draft, setDraft] = useState('');
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [pendingPreviewUrl, setPendingPreviewUrl] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [isEmojiPickerOpen, setIsEmojiPickerOpen] = useState(false);

  const feedRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (!pendingFile) {
      setPendingPreviewUrl(null);
      return;
    }
    const objUrl = URL.createObjectURL(pendingFile);
    setPendingPreviewUrl(objUrl);
    return () => URL.revokeObjectURL(objUrl);
  }, [pendingFile]);

  // Auto-scroll to newest message
  useEffect(() => {
    const el = feedRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages.length, isLoading, roomId]);

  const handleInsertEmoji = (emoji: string) => {
    const el = textareaRef.current;
    if (el) {
      const start = el.selectionStart ?? draft.length;
      const end = el.selectionEnd ?? draft.length;
      const next = `${draft.slice(0, start)}${emoji}${draft.slice(end)}`;
      setDraft(next);
      window.requestAnimationFrame(() => {
        el.focus();
        const caret = start + emoji.length;
        try {
          el.setSelectionRange(caret, caret);
        } catch {
          // ignore
        }
      });
    } else {
      setDraft((prev) => `${prev}${emoji}`);
    }
  };

  const handleSendSticker = async (sticker: ChatStickerItem) => {
    if (isSending) return;
    setIsSending(true);
    setIsEmojiPickerOpen(false);
    try {
      await onSend({ content: encodeStickerMessage(sticker.id) });
    } catch (err: any) {
      onShowToast?.(
        'error',
        'ส่งสติ๊กเกอร์ไม่สำเร็จ',
        err?.message || 'ไม่สามารถส่งสติ๊กเกอร์ได้ กรุณาลองใหม่อีกครั้ง'
      );
    } finally {
      setIsSending(false);
    }
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (isSending) return;
    const clean = draft.trim();
    if (!clean && !pendingFile) return;

    setIsSending(true);
    setIsEmojiPickerOpen(false);
    try {
      await onSend({ content: clean, imageFile: pendingFile });
      setDraft('');
      setPendingFile(null);
      if (textareaRef.current) {
        textareaRef.current.style.height = 'auto';
      }
    } catch (err: any) {
      onShowToast?.(
        'error',
        'ส่งข้อความไม่สำเร็จ',
        err?.message || 'ไม่สามารถส่งข้อความได้ กรุณาลองใหม่อีกครั้ง'
      );
    } finally {
      setIsSending(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      onShowToast?.('error', 'รองรับเฉพาะไฟล์รูปภาพ', 'กรุณาเลือกไฟล์รูปภาพ เช่น JPG, PNG หรือ WebP');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      onShowToast?.('error', 'ไฟล์รูปภาพใหญ่เกินไป', 'กรุณาเลือกรูปขนาดไม่เกิน 10 MB');
      return;
    }
    setPendingFile(file);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSubmit();
    }
  };

  const containerClass = isMobileSheet
    ? 'fixed inset-x-2 bottom-2 top-[58px] z-[3510] bg-white rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden'
    : 'w-[320px] h-[420px] bg-white rounded-t-2xl rounded-b-xl border border-slate-200/95 shadow-2xl flex flex-col overflow-hidden pointer-events-auto';

  return (
    <div className={containerClass} role="region" aria-label={`แชทส่วนตัวกับ ${partner.name}`}>
      {/* Header */}
      <div className="px-3 py-2.5 bg-[#12376A] text-white flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="relative shrink-0">
            <UserAvatar
              name={partner.name}
              avatar={partner.avatar}
              size="sm"
              className="ring-1 ring-white/20"
            />
            {partner.isOnline && (
              <span
                className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 ring-2 ring-[#0F172A]"
                title="ออนไลน์"
              />
            )}
          </div>
          <div className="min-w-0">
            <div className="text-xs font-bold text-white truncate leading-tight">
              {partner.name}
            </div>
            <div className="text-[10px] text-slate-300 truncate leading-tight mt-0.5">
              {partner.isOnline ? 'ออนไลน์อยู่ขณะนี้' : partner.position || 'แชทส่วนตัว'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          {canUseVoice && (
            <button
              type="button"
              onClick={onStartVoiceCall}
              title={isVoiceActiveHere ? 'กำลังคุยเสียงในห้องนี้' : 'โทรคุยเสียง'}
              className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                isVoiceActiveHere
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-300 hover:text-white hover:bg-slate-800'
              }`}
            >
              <PhoneCall className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onExpandFull}
            title="เปิดในหน้าห้องแชทเต็มจอ"
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onMinimize}
            title="ย่อกลับเป็นฟองแชท"
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            title="ปิดหน้าต่างแชท"
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Messages Feed */}
      <div
        ref={feedRef}
        className="flex-1 overflow-y-auto px-3 py-3 space-y-2.5 bg-slate-50/70 touch-scroll"
      >
        {isLoading && messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center gap-2 text-slate-400">
            <Loader2 className="w-5 h-5 animate-spin text-[#2563EB]" />
            <span className="text-xs">กำลังโหลดข้อความ...</span>
          </div>
        ) : messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-4">
            <UserAvatar name={partner.name} avatar={partner.avatar} size="md" className="mb-2" />
            <p className="text-xs font-semibold text-slate-700">{partner.name}</p>
            <p className="text-[11px] text-slate-400 mt-0.5">
              เริ่มต้นสนทนาส่วนตัวแบบเรียลไทม์ได้เลย
            </p>
          </div>
        ) : (
          messages.map((msg) => {
            const isMine = msg.sender_id === currentUser.id;
            const safeImg = sanitizeSafeHttpsUrl(msg.image_url);
            const sticker = !msg.is_deleted ? parseStickerMessage(msg.content) : null;
            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
              >
                {sticker && !safeImg ? (
                  <ChatStickerBubble sticker={sticker} size="sm" />
                ) : (
                  <div
                    className={`max-w-[82%] rounded-2xl px-3 py-2 text-xs leading-relaxed break-words ${
                      msg.is_deleted
                        ? 'bg-slate-100 text-slate-400 italic border border-slate-200/70'
                        : isMine
                          ? 'bg-[#2563EB] text-white rounded-br-sm'
                          : 'bg-white text-[#0F172A] border border-slate-200/80 rounded-bl-sm shadow-xs'
                    }`}
                  >
                    {msg.is_deleted ? (
                      <span>ข้อความนี้ถูกลบแล้ว</span>
                    ) : (
                      <>
                        {safeImg && (
                          <a
                            href={safeImg}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="block mb-1.5 rounded-lg overflow-hidden border border-black/10"
                          >
                            <img
                              src={safeImg}
                              alt="รูปภาพแนบ"
                              loading="lazy"
                              referrerPolicy="no-referrer"
                              className="max-h-44 w-auto object-cover"
                            />
                          </a>
                        )}
                        {sticker ? (
                          <ChatStickerBubble sticker={sticker} size="sm" />
                        ) : (
                          msg.content && <p className="whitespace-pre-wrap">{msg.content}</p>
                        )}
                      </>
                    )}
                  </div>
                )}
                <span className="text-[10px] text-slate-400 mt-0.5 px-1 tabular-nums">
                  {formatShortTime(msg.created_at)}
                </span>
              </div>
            );
          })
        )}
      </div>

      {/* Pending Image Chip */}
      {pendingPreviewUrl && (
        <div className="px-3 py-1.5 bg-slate-100 border-t border-slate-200 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <img
              src={pendingPreviewUrl}
              alt="ตัวอย่างรูปภาพ"
              className="w-9 h-9 rounded-lg object-cover border border-slate-200 shrink-0"
            />
            <span className="text-[11px] text-slate-600 truncate">
              {pendingFile?.name || 'รูปภาพพร้อมส่ง'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setPendingFile(null)}
            className="p-1 text-slate-400 hover:text-rose-600 rounded-md cursor-pointer"
            title="เอารูปออก"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Composer */}
      <div className="relative shrink-0">
        <ChatEmojiStickerPopover
          isOpen={isEmojiPickerOpen}
          onClose={() => setIsEmojiPickerOpen(false)}
          onSelectEmoji={handleInsertEmoji}
          onSelectSticker={(sticker) => void handleSendSticker(sticker)}
          compact
          align="left"
        />
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="px-2 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] bg-white border-t border-slate-200 flex items-end gap-1"
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={handleFileChange}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={isSending}
            title="แนบรูปภาพ"
            className="p-2 rounded-xl text-slate-500 hover:text-[#2563EB] hover:bg-blue-50 transition-colors shrink-0 cursor-pointer disabled:opacity-40"
          >
            <ImagePlus className="w-4 h-4" />
          </button>
          <button
            type="button"
            data-emoji-picker-trigger="true"
            onClick={() => setIsEmojiPickerOpen((prev) => !prev)}
            disabled={isSending}
            title="อีโมจิและสติ๊กเกอร์"
            aria-label="อีโมจิและสติ๊กเกอร์"
            aria-expanded={isEmojiPickerOpen}
            className={`p-2 rounded-xl transition-colors shrink-0 cursor-pointer disabled:opacity-40 ${
              isEmojiPickerOpen
                ? 'bg-[#12376A] text-white'
                : 'text-slate-500 hover:text-[#2563EB] hover:bg-blue-50'
            }`}
          >
            <Smile className="w-4 h-4" />
          </button>

        <textarea
          ref={textareaRef}
          rows={1}
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            e.target.style.height = 'auto';
            e.target.style.height = `${Math.min(e.target.scrollHeight, 96)}px`;
          }}
          onKeyDown={handleKeyDown}
          aria-label={`พิมพ์ข้อความถึง ${partner.name}`}
          className="flex-1 resize-none rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-[#2563EB] focus:outline-none px-3 py-2 text-xs text-[#0F172A] leading-snug max-h-24"
        />

        <button
          type="submit"
          disabled={isSending || (!draft.trim() && !pendingFile)}
          title="ส่งข้อความ"
          className="p-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white transition-colors shrink-0 cursor-pointer disabled:opacity-40"
        >
          {isSending ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Send className="w-4 h-4" />
          )}
        </button>
        </form>
      </div>
    </div>
  );
};

export const FloatingMessengerDock: React.FC<FloatingMessengerDockProps> = ({
  currentUser,
  onOpenChatLounge,
  onShowToast,
}) => {
  const {
    isSupabaseConfigured,
    isJoined,
    isViewingChatTab,
    canViewLounge,
    canUseVoice,
    dmRooms,
    staffDirectory,
    onlineMembers,
    unreadByRoom,
    voiceRoomId,
    incomingDmCall,
    floatingDmHeads,
    openFloatingDmIds,
    dmMessagesByRoom,
    dmLoadingByRoom,
    dmPreviews,
    totalDmUnreadCount,
    dmSoundEnabled,
    joinRoom,
    selectRoom,
    joinVoiceRoom,
    acceptIncomingDmCall,
    declineIncomingDmCall,
    openFloatingDm,
    minimizeFloatingDm,
    closeFloatingDm,
    dismissDmPreview,
    startFloatingDmWithUser,
    sendFloatingDmMessage,
    toggleDmSound,
  } = useChatLounge();

  const [isLauncherOpen, setIsLauncherOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [startingUserId, setStartingUserId] = useState<string | null>(null);
  const [isCallBannerCollapsed, setIsCallBannerCollapsed] = useState(false);
  const [isAcceptingCall, setIsAcceptingCall] = useState(false);
  const launcherRef = useRef<HTMLDivElement | null>(null);

  // Automatically expand incoming call notification bubble whenever a new private call arrives
  useEffect(() => {
    if (incomingDmCall?.callId) {
      setIsCallBannerCollapsed(false);
    }
  }, [incomingDmCall?.callId]);

  // Close launcher popover when clicking outside
  useEffect(() => {
    if (!isLauncherOpen) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      if (launcherRef.current && !launcherRef.current.contains(e.target as Node)) {
        setIsLauncherOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
    };
  }, [isLauncherOpen]);

  const onlineUserIds = useMemo(() => {
    const set = new Set<string>();
    onlineMembers.forEach((m) => set.add(m.userId));
    return set;
  }, [onlineMembers]);

  const staffById = useMemo(() => {
    const map = new Map<string, StaffUser>();
    staffDirectory.forEach((s) => {
      if (s?.id) map.set(s.id, s);
    });
    return map;
  }, [staffDirectory]);

  const dmRoomById = useMemo(() => {
    const map = new Map<string, ChatRoom>();
    dmRooms.forEach((r) => map.set(r.id, r));
    return map;
  }, [dmRooms]);

  const resolvePartner = (roomId: string, preview?: FloatingDmPreview): PartnerMeta => {
    const room = dmRoomById.get(roomId);
    const partnerId = room && currentUser ? getDmPartnerId(room, currentUser.id) : null;
    const staff = partnerId ? staffById.get(partnerId) : undefined;
    const nameFromRoom =
      partnerId && room?.dm_participant_names ? room.dm_participant_names[partnerId] : undefined;
    const onlineEntry = partnerId
      ? onlineMembers.find((m) => m.userId === partnerId)
      : undefined;

    return {
      id: partnerId,
      name: staff?.name || nameFromRoom || preview?.senderName || room?.name || 'เพื่อนร่วมงาน',
      avatar: staff?.avatar || onlineEntry?.avatar || preview?.senderAvatar || undefined,
      position: staff?.position || onlineEntry?.position || onlineEntry?.roleName,
      isOnline: Boolean(partnerId && onlineUserIds.has(partnerId)),
    };
  };

  const filteredStaff = useMemo(() => {
    if (!currentUser) return [];
    const q = searchQuery.trim().toLowerCase();
    return staffDirectory
      .filter((s) => s && s.id && s.id !== currentUser.id)
      .filter((s) => {
        if (!q) return true;
        return (
          String(s.name || '').toLowerCase().includes(q) ||
          String(s.email || '').toLowerCase().includes(q) ||
          String(s.position || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const aOnline = onlineUserIds.has(a.id) ? 1 : 0;
        const bOnline = onlineUserIds.has(b.id) ? 1 : 0;
        if (aOnline !== bOnline) return bOnline - aOnline;
        return String(a.name || '').localeCompare(String(b.name || ''), 'th');
      });
  }, [staffDirectory, currentUser, searchQuery, onlineUserIds]);

  const filteredDmRooms = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return dmRooms;
    return dmRooms.filter((r) => {
      const partner = resolvePartner(r.id);
      return (
        partner.name.toLowerCase().includes(q) ||
        String(r.last_message_preview || '').toLowerCase().includes(q)
      );
    });
  }, [dmRooms, searchQuery, staffById, onlineMembers, currentUser?.id]);

  // Do not render floating Messenger dock if user lacks permission, not logged in, Supabase missing, or already inside full Chat Lounge tab
  if (!currentUser || !canViewLounge || !isSupabaseConfigured || isViewingChatTab) {
    return null;
  }

  // On Desktop: minimized Chat Heads are heads not currently expanded into floating windows
  const minimizedDesktopHeads = floatingDmHeads.filter((id) => !openFloatingDmIds.includes(id));
  // On Mobile: show up to 3 most recent Chat Heads on the right rail when no mobile sheet is open
  const mobileRailHeads = floatingDmHeads.slice(0, 3);
  const activeMobileOpenRoomId = openFloatingDmIds[0] || null;

  const hasMiniBar = isJoined && !isViewingChatTab;
  const bottomOffsetClass = hasMiniBar ? 'bottom-[68px] sm:bottom-[72px]' : 'bottom-4 sm:bottom-5';

  const handleExpandToFullLounge = async (roomId: string) => {
    minimizeFloatingDm(roomId);
    onOpenChatLounge();
    if (!isJoined) {
      await joinRoom();
    }
    await selectRoom(roomId);
  };

  const handleStartVoiceFromWindow = async (roomId: string) => {
    onOpenChatLounge();
    if (!isJoined) {
      await joinRoom();
    }
    await selectRoom(roomId);
    await joinVoiceRoom(roomId);
  };

  const handleAcceptIncomingCallFromDock = async () => {
    if (isAcceptingCall || !incomingDmCall) return;
    setIsAcceptingCall(true);
    try {
      setIsLauncherOpen(false);
      onOpenChatLounge();
      await acceptIncomingDmCall();
    } finally {
      setIsAcceptingCall(false);
    }
  };

  const handlePickStaff = async (member: StaffUser) => {
    if (startingUserId) return;
    setStartingUserId(member.id);
    try {
      await startFloatingDmWithUser({ userId: member.id, name: member.name });
      setIsLauncherOpen(false);
      setSearchQuery('');
    } catch (err: any) {
      onShowToast?.(
        'error',
        'เปิดแชทส่วนตัวไม่สำเร็จ',
        err?.message || 'กรุณาลองใหม่อีกครั้ง'
      );
    } finally {
      setStartingUserId(null);
    }
  };

  return (
    <>
      {/* Mobile Active DM Sheet Overlay (< sm) */}
      {activeMobileOpenRoomId && (
        <div className="sm:hidden">
          <div
            data-backdrop-only="true"
            className="fixed inset-0 z-[3505] bg-slate-900/45 backdrop-blur-[1px]"
            onClick={() => minimizeFloatingDm(activeMobileOpenRoomId)}
          />
          <FloatingDmWindow
            roomId={activeMobileOpenRoomId}
            room={dmRoomById.get(activeMobileOpenRoomId)}
            partner={resolvePartner(activeMobileOpenRoomId, dmPreviews[activeMobileOpenRoomId])}
            currentUser={currentUser}
            messages={dmMessagesByRoom[activeMobileOpenRoomId] || []}
            isLoading={Boolean(dmLoadingByRoom[activeMobileOpenRoomId])}
            canUseVoice={canUseVoice}
            isVoiceActiveHere={voiceRoomId === activeMobileOpenRoomId}
            isMobileSheet
            onMinimize={() => minimizeFloatingDm(activeMobileOpenRoomId)}
            onClose={() => closeFloatingDm(activeMobileOpenRoomId)}
            onExpandFull={() => void handleExpandToFullLounge(activeMobileOpenRoomId)}
            onStartVoiceCall={() => void handleStartVoiceFromWindow(activeMobileOpenRoomId)}
            onSend={(params) => sendFloatingDmMessage(activeMobileOpenRoomId, params)}
            onShowToast={onShowToast}
          />
        </div>
      )}

      {/* Main Bottom-Right Floating Messenger Dock */}
      <div
        className={`fixed ${bottomOffsetClass} right-3 sm:right-5 z-[3500] flex items-end gap-3 pointer-events-none`}
      >
        {/* Desktop Open Floating DM Windows (up to 3 side-by-side, right-to-left) */}
        {openFloatingDmIds.length > 0 && (
          <div className="hidden sm:flex items-end flex-row-reverse gap-3">
            {openFloatingDmIds.map((roomId) => (
              <FloatingDmWindow
                key={roomId}
                roomId={roomId}
                room={dmRoomById.get(roomId)}
                partner={resolvePartner(roomId, dmPreviews[roomId])}
                currentUser={currentUser}
                messages={dmMessagesByRoom[roomId] || []}
                isLoading={Boolean(dmLoadingByRoom[roomId])}
                canUseVoice={canUseVoice}
                isVoiceActiveHere={voiceRoomId === roomId}
                onMinimize={() => minimizeFloatingDm(roomId)}
                onClose={() => closeFloatingDm(roomId)}
                onExpandFull={() => void handleExpandToFullLounge(roomId)}
                onStartVoiceCall={() => void handleStartVoiceFromWindow(roomId)}
                onSend={(params) => sendFloatingDmMessage(roomId, params)}
                onShowToast={onShowToast}
              />
            ))}
          </div>
        )}

        {/* Right-hand Vertical Rail: Chat Heads + 5-second Preview Bubbles + Launcher */}
        <div className="flex flex-col items-end gap-2.5 pointer-events-auto">
          {/* Desktop Minimized Chat Heads */}
          <div className="hidden sm:flex flex-col items-end gap-2.5">
            {minimizedDesktopHeads.map((roomId) => {
              const preview = dmPreviews[roomId];
              const partner = resolvePartner(roomId, preview);
              const unread = unreadByRoom[roomId] || 0;
              return (
                <div key={roomId} className="relative flex items-center justify-end gap-2.5 group">
                  {/* 5-second Message Preview Bubble (collapses automatically after 5s into Chat Head) */}
                  {preview && (
                    <div
                      key={preview.messageId}
                      onClick={() => void openFloatingDm(roomId)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          void openFloatingDm(roomId);
                        }
                      }}
                      className="relative w-[240px] max-w-[60vw] rounded-2xl rounded-br-sm bg-white border border-slate-200/95 shadow-xl overflow-hidden cursor-pointer hover:border-blue-300 transition-colors"
                    >
                      <div className="px-3 py-2.5 pr-7">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-bold text-[#0F172A] truncate">
                            {partner.name}
                          </span>
                          <span className="text-[10px] text-blue-600 font-medium shrink-0">
                            แชทส่วนตัว
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 line-clamp-2 mt-0.5 leading-snug break-words">
                          {preview.text}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          dismissDmPreview(roomId);
                        }}
                        title="ซ่อนตัวอย่างข้อความ"
                        className="absolute top-1.5 right-1.5 p-1 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                      {/* 5-second visual countdown bar */}
                      <div className="h-[2.5px] w-full bg-slate-100 overflow-hidden">
                        <div className="h-full bg-[#2563EB] dm-preview-countdown" />
                      </div>
                    </div>
                  )}

                  {/* Circular Chat Head */}
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => void openFloatingDm(roomId)}
                      title={`${partner.name}${unread > 0 ? ` (${unread} ข้อความใหม่)` : ''}`}
                      className="relative w-12 h-12 rounded-full ring-2 ring-white shadow-lg hover:scale-105 active:scale-95 transition-transform cursor-pointer focus:outline-none focus:ring-[#2563EB]"
                    >
                      <UserAvatar
                        name={partner.name}
                        avatar={partner.avatar}
                        size="lg"
                        className="w-12 h-12"
                      />
                      {partner.isOnline && (
                        <span className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-emerald-500 ring-2 ring-white" />
                      )}
                      {unread > 0 && (
                        <span className="absolute -top-1 -right-1 min-w-[20px] h-5 px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center ring-2 ring-white tabular-nums">
                          {unread > 99 ? '99+' : unread}
                        </span>
                      )}
                    </button>

                    {/* Hover Close Chat Head Button */}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        closeFloatingDm(roomId);
                      }}
                      title="ปิดฟองแชทนี้"
                      className="absolute -top-1 -left-1 w-5 h-5 rounded-full bg-[#0F172A] text-white border border-white/80 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer shadow"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Mobile Circular Chat Heads Rail (< sm, hidden while mobile sheet is open) */}
          {!activeMobileOpenRoomId && mobileRailHeads.length > 0 && (
            <div className="flex sm:hidden flex-col items-end gap-2">
              {mobileRailHeads.map((roomId) => {
                const preview = dmPreviews[roomId];
                const partner = resolvePartner(roomId, preview);
                const unread = unreadByRoom[roomId] || 0;
                return (
                  <div key={roomId} className="relative flex items-center justify-end gap-2">
                    {/* 5-second Preview Bubble on Mobile */}
                    {preview && (
                      <div
                        key={preview.messageId}
                        onClick={() => void openFloatingDm(roomId)}
                        role="button"
                        tabIndex={0}
                        className="relative max-w-[calc(100vw-5.5rem)] w-[230px] rounded-2xl rounded-br-sm bg-white border border-slate-200 shadow-xl overflow-hidden cursor-pointer"
                      >
                        <div className="px-3 py-2 pr-7">
                          <div className="text-xs font-bold text-[#0F172A] truncate">
                            {partner.name}
                          </div>
                          <p className="text-[11px] text-slate-600 line-clamp-2 mt-0.5 leading-snug break-words">
                            {preview.text}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            dismissDmPreview(roomId);
                          }}
                          className="absolute top-1.5 right-1.5 p-1 rounded-full text-slate-400 hover:text-slate-700"
                          aria-label="ซ่อนตัวอย่างข้อความ"
                        >
                          <X className="w-3 h-3" />
                        </button>
                        <div className="h-[2.5px] w-full bg-slate-100 overflow-hidden">
                          <div className="h-full bg-[#2563EB] dm-preview-countdown" />
                        </div>
                      </div>
                    )}

                    {/* Circular Chat Head */}
                    <button
                      type="button"
                      onClick={() => void openFloatingDm(roomId)}
                      aria-label={`เปิดแชทส่วนตัวกับ ${partner.name}`}
                      className="relative w-11 h-11 rounded-full ring-2 ring-white shadow-lg active:scale-95 transition-transform cursor-pointer"
                    >
                      <UserAvatar
                        name={partner.name}
                        avatar={partner.avatar}
                        size="md"
                        className="w-11 h-11"
                      />
                      {partner.isOnline && (
                        <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white" />
                      )}
                      {unread > 0 && (
                        <span className="absolute -top-1 -right-1 min-w-[19px] h-[19px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center ring-2 ring-white tabular-nums">
                          {unread > 99 ? '99+' : unread}
                        </span>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* Messenger Launcher Popover + Circular Launcher Button */}
          <div ref={launcherRef} className="relative">
            {isLauncherOpen && (
              <div className="absolute bottom-14 right-0 w-[calc(100vw-1.5rem)] max-w-[320px] bg-white rounded-2xl border border-slate-200/95 shadow-2xl overflow-hidden flex flex-col max-h-[min(70dvh,460px)]">
                {/* Popover Header */}
                <div className="px-3.5 py-2.5 bg-[#12376A] text-white flex items-center justify-between gap-2 shrink-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <MessageCircle className="w-4 h-4 text-[#E6B86A] shrink-0" />
                    <span className="text-xs font-bold truncate">แชทส่วนตัว</span>
                    {totalDmUnreadCount > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-bold tabular-nums">
                        {totalDmUnreadCount}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={toggleDmSound}
                      title={dmSoundEnabled ? 'ปิดเสียงแจ้งเตือนแชทส่วนตัว' : 'เปิดเสียงแจ้งเตือนแชทส่วนตัว'}
                      className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                    >
                      {dmSoundEnabled ? (
                        <Volume2 className="w-3.5 h-3.5" />
                      ) : (
                        <VolumeX className="w-3.5 h-3.5 text-slate-500" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsLauncherOpen(false);
                        onOpenChatLounge();
                      }}
                      title="ไปหน้าห้องแชทและประชุมเต็มจอ"
                      className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                    >
                      <Maximize2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsLauncherOpen(false)}
                      title="ปิด"
                      className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Active Incoming Private Call Banner inside Launcher Popover */}
                {incomingDmCall && (
                  <div className="p-3 bg-emerald-50 border-b border-emerald-200 space-y-2.5 shrink-0">
                    <div className="flex items-center gap-2.5">
                      <div className="relative shrink-0">
                        <span className="absolute inset-0 rounded-full bg-emerald-400/50 animate-ping" />
                        <UserAvatar
                          name={incomingDmCall.callerName}
                          avatar={incomingDmCall.callerAvatar || undefined}
                          size="sm"
                          className="relative ring-2 ring-emerald-500"
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 text-[10px] font-bold text-emerald-700">
                          <PhoneCall className="w-3 h-3 animate-bounce shrink-0" />
                          <span>สายโทรเข้าส่วนตัว</span>
                        </div>
                        <div className="text-xs font-extrabold text-slate-900 truncate">
                          {incomingDmCall.callerName}
                        </div>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={isAcceptingCall}
                        onClick={declineIncomingDmCall}
                        className="h-9 px-2.5 rounded-xl bg-white hover:bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <PhoneOff className="w-3.5 h-3.5" />
                        <span>ปฏิเสธ</span>
                      </button>
                      <button
                        type="button"
                        disabled={isAcceptingCall}
                        onClick={() => void handleAcceptIncomingCallFromDock()}
                        className="h-9 px-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {isAcceptingCall ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <PhoneCall className="w-3.5 h-3.5" />
                        )}
                        <span>รับสาย</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Search Staff / DM */}
                <div className="p-2.5 border-b border-slate-100 shrink-0">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="ค้นหาชื่อเพื่อนร่วมงาน..."
                      className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-slate-100 focus:bg-white border border-transparent focus:border-[#2563EB] focus:outline-none text-xs text-[#0F172A]"
                    />
                  </div>
                </div>

                {/* Scrollable Recent DMs + Colleagues */}
                <div className="flex-1 overflow-y-auto divide-y divide-slate-100 touch-scroll">
                  {/* Recent DM Conversations */}
                  {filteredDmRooms.length > 0 && (
                    <div className="p-2">
                      <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        แชทล่าสุด ({filteredDmRooms.length})
                      </div>
                      <div className="space-y-0.5">
                        {filteredDmRooms.map((room) => {
                          const partner = resolvePartner(room.id);
                          const unread = unreadByRoom[room.id] || 0;
                          return (
                            <button
                              key={room.id}
                              type="button"
                              onClick={() => {
                                setIsLauncherOpen(false);
                                void openFloatingDm(room.id);
                              }}
                              className={`w-full px-2 py-2 rounded-xl flex items-center gap-2.5 text-left transition-colors cursor-pointer ${
                                unread > 0
                                  ? 'bg-blue-50/70 hover:bg-blue-50'
                                  : 'hover:bg-slate-50'
                              }`}
                            >
                              <div className="relative shrink-0">
                                <UserAvatar
                                  name={partner.name}
                                  avatar={partner.avatar}
                                  size="sm"
                                />
                                {partner.isOnline && (
                                  <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white" />
                                )}
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center justify-between gap-2">
                                  <span
                                    className={`text-xs truncate ${
                                      unread > 0
                                        ? 'font-bold text-[#0F172A]'
                                        : 'font-semibold text-slate-800'
                                    }`}
                                  >
                                    {partner.name}
                                  </span>
                                  {unread > 0 && (
                                    <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center shrink-0 tabular-nums">
                                      {unread > 99 ? '99+' : unread}
                                    </span>
                                  )}
                                </div>
                                <p className="text-[11px] text-slate-500 truncate mt-0.5">
                                  {formatChatPreviewText(
                                    room.last_message_preview,
                                    false,
                                    'คลิกเพื่อเปิดแชทส่วนตัว'
                                  )}
                                </p>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Start New DM with Staff */}
                  <div className="p-2">
                    <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      ทักแชทเพื่อนร่วมงาน ({filteredStaff.length})
                    </div>
                    {filteredStaff.length === 0 ? (
                      <p className="px-2 py-4 text-center text-xs text-slate-400">
                        ไม่พบรายชื่อพนักงานที่ค้นหา
                      </p>
                    ) : (
                      <div className="space-y-0.5">
                        {filteredStaff.slice(0, 25).map((member) => {
                          const isOnline = onlineUserIds.has(member.id);
                          const isStarting = startingUserId === member.id;
                          return (
                            <button
                              key={member.id}
                              type="button"
                              disabled={Boolean(startingUserId)}
                              onClick={() => void handlePickStaff(member)}
                              className="w-full px-2 py-1.5 rounded-xl hover:bg-slate-50 flex items-center gap-2.5 text-left transition-colors cursor-pointer disabled:opacity-50"
                            >
                              <div className="relative shrink-0">
                                <UserAvatar
                                  name={member.name}
                                  avatar={member.avatar}
                                  size="sm"
                                />
                                {isOnline && (
                                  <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white" />
                                )}
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="text-xs font-semibold text-slate-800 truncate">
                                  {member.name}
                                </div>
                                <div className="text-[10px] text-slate-400 truncate">
                                  {isOnline ? 'ออนไลน์' : member.position || member.role}
                                </div>
                              </div>
                              {isStarting && (
                                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2563EB] shrink-0" />
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Incoming Private Call Alert Bubble anchored to bottom-right message icon (when on other menus) */}
            {incomingDmCall && !isLauncherOpen && !isCallBannerCollapsed && (
              <div
                role="alertdialog"
                aria-label={`สายโทรเข้าส่วนตัวจาก ${incomingDmCall.callerName}`}
                className="absolute bottom-14 right-0 w-[calc(100vw-1.5rem)] max-w-[300px] rounded-2xl rounded-br-sm bg-white border-2 border-emerald-400 shadow-2xl overflow-hidden"
              >
                <div className="px-3.5 py-2 bg-emerald-600 text-white flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <PhoneCall className="w-3.5 h-3.5 animate-bounce shrink-0" />
                    <span className="text-[11px] font-extrabold truncate">สายโทรเข้าส่วนตัว</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsCallBannerCollapsed(true)}
                    title="ย่อกลับไปที่ไอคอนข้อความ"
                    aria-label="ย่อแจ้งเตือนสายโทรเข้า"
                    className="p-0.5 rounded-md text-emerald-100 hover:text-white hover:bg-emerald-700/80 transition-colors cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="p-3.5 space-y-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="relative shrink-0">
                      <span className="absolute inset-0 rounded-full bg-emerald-400/50 animate-ping" />
                      <UserAvatar
                        name={incomingDmCall.callerName}
                        avatar={incomingDmCall.callerAvatar || undefined}
                        size="md"
                        className="relative ring-2 ring-emerald-500"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-extrabold text-slate-900 truncate">
                        {incomingDmCall.callerName}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate mt-0.5">
                        {incomingDmCall.callerPosition || 'กำลังโทรคุยเสียงส่วนตัว...'}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={isAcceptingCall}
                      onClick={declineIncomingDmCall}
                      className="h-10 px-3 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-bold inline-flex items-center justify-center gap-1.5 active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50"
                    >
                      <PhoneOff className="w-3.5 h-3.5 shrink-0" />
                      <span>ปฏิเสธ</span>
                    </button>
                    <button
                      type="button"
                      disabled={isAcceptingCall}
                      onClick={() => void handleAcceptIncomingCallFromDock()}
                      className="h-10 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shadow-sm shadow-emerald-600/25 active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50"
                    >
                      {isAcceptingCall ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                      ) : (
                        <PhoneCall className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>รับสาย</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Circular Launcher Button (pulses emerald with ringing phone badge during incoming private calls) */}
            <div className="relative">
              {incomingDmCall && !isLauncherOpen && (
                <span className="absolute -inset-1.5 rounded-full bg-emerald-400/55 animate-ping pointer-events-none" />
              )}
              <button
                id="btn-floating-dm-launcher"
                type="button"
                onClick={() => {
                  if (incomingDmCall && isCallBannerCollapsed && !isLauncherOpen) {
                    setIsCallBannerCollapsed(false);
                    return;
                  }
                  setIsLauncherOpen((prev) => !prev);
                }}
                title={
                  incomingDmCall
                    ? `สายโทรเข้าส่วนตัวจาก ${incomingDmCall.callerName}`
                    : 'แชทส่วนตัว'
                }
                aria-label={
                  incomingDmCall
                    ? `สายโทรเข้าส่วนตัวจาก ${incomingDmCall.callerName}`
                    : 'เปิดรายการแชทส่วนตัว'
                }
                className={`relative w-11 h-11 sm:w-12 sm:h-12 rounded-full flex items-center justify-center shadow-lg ring-2 transition-all cursor-pointer active:scale-95 ${
                  incomingDmCall && !isLauncherOpen
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white ring-emerald-200'
                    : isLauncherOpen
                      ? 'bg-[#1D5297] text-white ring-[#C98A2E]'
                      : 'bg-[#12376A] hover:bg-[#1D5297] text-white ring-white'
                }`}
              >
                {isLauncherOpen ? (
                  <X className="w-5 h-5" />
                ) : incomingDmCall ? (
                  <PhoneCall className="w-5 h-5 animate-bounce" />
                ) : (
                  <MessageCircle className="w-5 h-5" />
                )}
                {!isLauncherOpen && incomingDmCall ? (
                  <span className="absolute -top-1 -right-1 px-1.5 h-5 rounded-full bg-rose-600 text-white text-[9px] font-extrabold flex items-center justify-center ring-2 ring-white whitespace-nowrap">
                    สายเข้า
                  </span>
                ) : !isLauncherOpen && totalDmUnreadCount > 0 ? (
                  <span className="absolute -top-1 -right-1 min-w-[20px] h-5 px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center ring-2 ring-white tabular-nums">
                    {totalDmUnreadCount > 99 ? '99+' : totalDmUnreadCount}
                  </span>
                ) : null}
              </button>
            </div>
          </div>
        </div>
      </div>
    </>
  );
};
