import React from 'react';
import {
  Headphones,
  Loader2,
  LogOut,
  Megaphone,
  MessageSquare,
  Mic,
  MicOff,
  Music2,
  Pause,
  PhoneOff,
  Play,
  Radio,
  Shuffle,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useChatLounge } from '../contexts/ChatLoungeContext';

interface ChatMiniPlayerBarProps {
  onOpenChatLounge: () => void;
  hasMobileBottomNav?: boolean;
}

function formatMiniTime(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const ChatMiniPlayerBar: React.FC<ChatMiniPlayerBarProps> = ({
  onOpenChatLounge,
  hasMobileBottomNav = false,
}) => {
  const {
    isJoined,
    isViewingChatTab,
    roomState,
    isShuffleEnabled,
    isAutoPlayEnabled,
    isAutoPlayLoading,
    adSpotSettings,
    isAdSpotOnAir,
    activeSpotTimeSec,
    activeSpotDurationSec,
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
    skipActiveAdSpot,
    toggleShuffle,
    toggleAutoPlay,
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
      className="sticky bottom-0 z-30 w-full bg-[#12376A] text-white border-t border-[#0C2952] px-3 sm:px-6 min-h-13 py-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))] flex items-center justify-between gap-2.5 sm:gap-3 shrink-0"
    >
      {/* Left: Active Voice Meeting OR Live Ad Spot OR Track Artwork & Title */}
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
        ) : isAdSpotOnAir ? (
          <div className="w-9 h-7 rounded-md bg-[#C98A2E]/25 border border-[#C98A2E]/70 shrink-0 flex items-center justify-center">
            <Megaphone className="w-4 h-4 text-[#F3C87B]" />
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
          <div className="text-xs font-semibold text-white group-hover:text-blue-300 truncate transition-colors flex items-center gap-1.5">
            {!voiceRoomId && isAdSpotOnAir && (
              <span className="px-1.5 py-0.5 rounded bg-[#C98A2E] text-[9px] font-bold text-white shrink-0">
                ON AIR
              </span>
            )}
            <span className="truncate">
              {voiceRoomId
                ? `กำลังคุยเสียง · ${voiceRoomName || 'ห้องประชุม'}`
                : isAdSpotOnAir
                  ? adSpotSettings.active_spot_title || 'กำลังออกอากาศสปอตโฆษณา'
                  : roomState?.current_title || 'อยู่ในห้องแชทกลาง'}
            </span>
          </div>
          <div className="text-[11px] text-slate-300 truncate tabular-nums">
            {voiceRoomId
              ? `${voiceParticipants.length} คนในสาย · ${isVoiceMuted ? 'ไมค์ปิดอยู่' : 'ไมค์เปิดอยู่'}`
              : isAdSpotOnAir
                ? `สปอตโฆษณา · ${formatMiniTime(activeSpotTimeSec)} / ${activeSpotDurationSec > 0 ? formatMiniTime(activeSpotDurationSec) : '--:--'} · ออนไลน์ ${onlineMembers.length} คน`
                : roomState?.current_video_id
                  ? roomState.is_playing
                    ? `กำลังเล่น${isAutoPlayEnabled ? ' · อัตโนมัติ' : ''}${isShuffleEnabled ? ' · สุ่ม' : ''} · ออนไลน์ ${onlineMembers.length} คน`
                    : `พักชั่วคราว${isAutoPlayEnabled ? ' · อัตโนมัติ' : ''}${isShuffleEnabled ? ' · สุ่ม' : ''} · ออนไลน์ ${onlineMembers.length} คน`
                  : isAutoPlayLoading
                    ? 'กำลังสุ่มเปิดเพลงอัตโนมัติ...'
                    : `ยังไม่มีเพลง${isAutoPlayEnabled ? ' · อัตโนมัติเปิดอยู่' : ''} · ออนไลน์ ${onlineMembers.length} คน`}
          </div>
        </div>
      </button>

      {/* Right: Voice Controls + Music/Spot Controls + Return to Chat */}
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

        {playerBlockedAutoplay && (roomState?.is_playing || isAdSpotOnAir) && !voiceRoomId && (
          <button
            type="button"
            onClick={resumeBlockedAudio}
            className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
          >
            เปิดเสียง
          </button>
        )}

        {canControlMusic && !voiceRoomId && (
          <>
            {isAdSpotOnAir ? (
              <button
                type="button"
                onClick={() => void skipActiveAdSpot()}
                title="ข้ามสปอตโฆษณา"
                className="px-2.5 h-8 rounded-lg bg-[#C98A2E] hover:bg-[#b57a24] text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer"
              >
                <SkipForward className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">ข้ามสปอต</span>
              </button>
            ) : (
              roomState?.current_video_id && (
                <>
                  <button
                    type="button"
                    onClick={() => void togglePlayPause()}
                    title={roomState.is_playing ? 'พักเพลง' : 'เล่นเพลง'}
                    className="w-8 h-8 rounded-lg bg-[#1D5297] hover:bg-[#1B75BC] text-white flex items-center justify-center transition-colors cursor-pointer"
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
                    title={isShuffleEnabled ? 'สุ่มข้ามเพลง' : 'ข้ามเพลง'}
                    className="w-8 h-8 rounded-lg hover:bg-white/[0.1] text-slate-200 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <SkipForward className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={toggleShuffle}
                    aria-pressed={isShuffleEnabled}
                    title={isShuffleEnabled ? 'โหมดสุ่มเพลง: เปิดอยู่ (คลิกเพื่อปิด)' : 'เปิดโหมดสุ่มเล่นเพลง'}
                    className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                      isShuffleEnabled
                        ? 'bg-[#C98A2E] text-white hover:bg-[#b57a24]'
                        : 'hover:bg-white/[0.1] text-slate-300 hover:text-white'
                    }`}
                  >
                    <Shuffle className="w-3.5 h-3.5" />
                  </button>
                </>
              )
            )}
            <button
              type="button"
              disabled={isAutoPlayLoading}
              onClick={() => void toggleAutoPlay()}
              aria-pressed={isAutoPlayEnabled}
              title={
                isAutoPlayEnabled
                  ? 'โหมดเล่นเพลงอัตโนมัติ: เปิดอยู่ (คลิกเพื่อปิด)'
                  : 'เปิดโหมดเล่นเพลงอัตโนมัติ (Auto DJ)'
              }
              className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50 ${
                isAutoPlayEnabled
                  ? 'bg-emerald-600 text-white hover:bg-emerald-500'
                  : 'hover:bg-white/[0.1] text-slate-300 hover:text-white'
              }`}
            >
              {isAutoPlayLoading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Radio className="w-3.5 h-3.5" />
              )}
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
