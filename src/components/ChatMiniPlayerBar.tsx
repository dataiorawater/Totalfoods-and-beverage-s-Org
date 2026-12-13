import React from 'react';
import {
  Headphones,
  LogOut,
  MessageSquare,
  Mic,
  MicOff,
  Music2,
  Pause,
  PhoneOff,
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
    voiceRoomId,
    voiceRoomName,
    voiceParticipants,
    isVoiceMuted,
    canControlMusic,
    volume,
    isMuted,
    playerBlockedAutoplay,
    togglePlayPause,
    skipTrack,
    setVolume,
    toggleMute,
    toggleVoiceMute,
    leaveVoiceRoom,
    leaveRoom,
    resumeBlockedAudio,
  } = useChatLounge();

  if (!isJoined || isViewingChatTab) {
    return null;
  }

  return (
    <div
      aria-label="แถบห้องแชท ประชุมเสียง และเพลงต่อเนื่อง"
      className={`sticky z-30 w-full bg-[#0F172A] text-white border-t border-slate-800 px-3 sm:px-6 h-13 flex items-center justify-between gap-3 shrink-0 ${
        hasMobileBottomNav ? 'bottom-[60px] lg:bottom-0' : 'bottom-0'
      }`}
    >
      {/* Left: Active Voice Meeting OR Track Artwork & Title */}
      <button
        type="button"
        onClick={onOpenChatLounge}
        className="flex items-center gap-2.5 min-w-0 flex-1 text-left group cursor-pointer"
        title="กลับเข้าสู่ห้องแชท ประชุมเสียง และฟังเพลง"
      >
        {voiceRoomId ? (
          <div className="w-9 h-7 rounded-md bg-emerald-600/20 border border-emerald-500/40 shrink-0 flex items-center justify-center">
            <Headphones className="w-4 h-4 text-emerald-400" />
          </div>
        ) : (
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
        )}

        <div className="min-w-0 flex-1">
          <div className="text-xs font-semibold text-white group-hover:text-blue-300 truncate transition-colors">
            {voiceRoomId
              ? `กำลังคุยเสียง · ${voiceRoomName || 'ห้องประชุม'}`
              : roomState?.current_title || 'อยู่ในห้องแชทกลาง'}
          </div>
          <div className="text-[11px] text-slate-400 truncate tabular-nums">
            {voiceRoomId
              ? `${voiceParticipants.length} คนในสาย · ${isVoiceMuted ? 'ไมค์ปิดอยู่' : 'ไมค์เปิดอยู่'}`
              : roomState?.current_video_id
                ? roomState.is_playing
                  ? `กำลังเล่น · ออนไลน์ ${onlineMembers.length} คน`
                  : `พักชั่วคราว · ออนไลน์ ${onlineMembers.length} คน`
                : `ยังไม่มีเพลง · ออนไลน์ ${onlineMembers.length} คน`}
          </div>
        </div>
      </button>

      {/* Right: Voice Controls + Music Controls + Return to Chat */}
      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        {voiceRoomId && (
          <div className="flex items-center gap-1 bg-emerald-950/70 border border-emerald-700/50 p-1 rounded-lg">
            <button
              type="button"
              onClick={toggleVoiceMute}
              title={isVoiceMuted ? 'เปิดไมโครโฟน' : 'ปิดไมโครโฟน'}
              className={`w-7 h-7 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
                isVoiceMuted
                  ? 'bg-rose-600 text-white'
                  : 'bg-white/10 hover:bg-white/20 text-emerald-300'
              }`}
            >
              {isVoiceMuted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => void leaveVoiceRoom()}
              title="วางสาย / ออกจากห้องเสียง"
              className="w-7 h-7 rounded-md bg-rose-600 hover:bg-rose-500 text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              <PhoneOff className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {playerBlockedAutoplay && roomState?.is_playing && !voiceRoomId && (
          <button
            type="button"
            onClick={resumeBlockedAudio}
            className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
          >
            เปิดเสียง
          </button>
        )}

        {canControlMusic && roomState?.current_video_id && !voiceRoomId && (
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

        {!voiceRoomId && (
          <>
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
          </>
        )}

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
          title="ออกจากห้องและปิดเสียงทั้งหมด"
          className="w-8 h-8 rounded-lg hover:bg-rose-600/80 text-slate-400 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
