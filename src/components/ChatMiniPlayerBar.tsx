import React from 'react';
import {
  LogOut,
  MessageSquare,
  Music2,
  Pause,
  Play,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useChatLounge } from '../contexts/ChatLoungeContext';

interface ChatMiniPlayerBarProps {
  onOpenChatLounge: () => void;
  hasMobileBottomNav?: boolean;
}

export const ChatMiniPlayerBar: React.FC<ChatMiniPlayerBarProps> = ({
  onOpenChatLounge,
  hasMobileBottomNav = false,
}) => {
  const {
    isJoined,
    isViewingChatTab,
    roomState,
    onlineMembers,
    unreadCount,
    canControlMusic,
    volume,
    isMuted,
    playerBlockedAutoplay,
    togglePlayPause,
    skipTrack,
    setVolume,
    toggleMute,
    leaveRoom,
    resumeBlockedAudio,
  } = useChatLounge();

  if (!isJoined || isViewingChatTab) {
    return null;
  }

  return (
    <div
      aria-label="แถบเล่นเพลงห้องแชทต่อเนื่อง"
      className={`sticky z-30 w-full bg-[#0F172A] text-white border-t border-slate-800 px-3 sm:px-6 h-13 flex items-center justify-between gap-3 shrink-0 ${
        hasMobileBottomNav ? 'bottom-[60px] lg:bottom-0' : 'bottom-0'
      }`}
    >
      {/* Left: Track Artwork & Title */}
      <button
        type="button"
        onClick={onOpenChatLounge}
        className="flex items-center gap-2.5 min-w-0 flex-1 text-left group cursor-pointer"
        title="กลับเข้าสู่ห้องแชทและฟังเพลง"
      >
        <div className="w-9 h-7 rounded-md overflow-hidden bg-slate-800 border border-slate-700 shrink-0 flex items-center justify-center">
          {roomState?.current_thumbnail ? (
            <img
              src={roomState.current_thumbnail}
              alt={roomState.current_title || 'ปกเพลง'}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          ) : (
            <Music2 className="w-3.5 h-3.5 text-[#3B82F6]" />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-xs font-semibold text-white group-hover:text-blue-300 truncate transition-colors">
            {roomState?.current_title || 'อยู่ในห้องแชทกลาง'}
          </div>
          <div className="text-[11px] text-slate-400 truncate tabular-nums">
            {roomState?.current_video_id
              ? roomState.is_playing
                ? `กำลังเล่น · ออนไลน์ ${onlineMembers.length} คน`
                : `พักชั่วคราว · ออนไลน์ ${onlineMembers.length} คน`
              : `ยังไม่มีเพลง · ออนไลน์ ${onlineMembers.length} คน`}
          </div>
        </div>
      </button>

      {/* Right: Controls */}
      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        {playerBlockedAutoplay && roomState?.is_playing && (
          <button
            type="button"
            onClick={resumeBlockedAudio}
            className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
          >
            เปิดเสียง
          </button>
        )}

        {canControlMusic && roomState?.current_video_id && (
          <>
            <button
              type="button"
              onClick={() => void togglePlayPause()}
              title={roomState.is_playing ? 'พักเพลง' : 'เล่นเพลง'}
              className="w-8 h-8 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              {roomState.is_playing ? (
                <Pause className="w-3.5 h-3.5 fill-current" />
              ) : (
                <Play className="w-3.5 h-3.5 fill-current" />
              )}
            </button>
            <button
              type="button"
              onClick={() => void skipTrack()}
              title="ข้ามเพลง"
              className="w-8 h-8 rounded-lg hover:bg-white/[0.1] text-slate-300 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              <SkipForward className="w-3.5 h-3.5" />
            </button>
          </>
        )}

        <div className="hidden sm:flex items-center gap-1.5 bg-white/[0.06] px-2 py-1 rounded-lg">
          <button
            type="button"
            onClick={toggleMute}
            title={isMuted ? 'เปิดเสียง' : 'ปิดเสียง'}
            className="text-slate-300 hover:text-white cursor-pointer"
          >
            {isMuted || volume === 0 ? (
              <VolumeX className="w-3.5 h-3.5 text-rose-400" />
            ) : (
              <Volume2 className="w-3.5 h-3.5" />
            )}
          </button>
          <input
            type="range"
            min={0}
            max={100}
            value={isMuted ? 0 : volume}
            onChange={(e) => setVolume(Number(e.target.value))}
            aria-label="ระดับเสียงเพลง"
            className="w-16 accent-[#3B82F6] cursor-pointer"
          />
        </div>

        <button
          type="button"
          onClick={toggleMute}
          title={isMuted ? 'เปิดเสียง' : 'ปิดเสียง'}
          className="sm:hidden w-8 h-8 rounded-lg bg-white/[0.08] text-slate-200 flex items-center justify-center cursor-pointer"
        >
          {isMuted || volume === 0 ? (
            <VolumeX className="w-3.5 h-3.5 text-rose-400" />
          ) : (
            <Volume2 className="w-3.5 h-3.5" />
          )}
        </button>

        <button
          type="button"
          onClick={onOpenChatLounge}
          className="px-2.5 sm:px-3 py-1.5 rounded-lg bg-white/[0.1] hover:bg-white/[0.16] text-white text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
        >
          <MessageSquare className="w-3.5 h-3.5 text-[#60A5FA]" />
          <span className="hidden sm:inline">กลับห้องแชท</span>
          {unreadCount > 0 && (
            <span className="text-[11px] font-semibold tabular-nums text-amber-300">
              +{unreadCount > 99 ? '99' : unreadCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={leaveRoom}
          title="ออกจากห้องและปิดเพลง"
          className="w-8 h-8 rounded-lg hover:bg-rose-600/80 text-slate-400 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
