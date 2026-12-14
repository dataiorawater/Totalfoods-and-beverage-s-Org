import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Clock, Search, Smile, Sparkles, Sticker, X } from 'lucide-react';

export type StickerPackId = 'work' | 'team' | 'mood';

export interface ChatStickerItem {
  id: string;
  pack: StickerPackId;
  label: string;
  sublabel?: string;
  keywords: string[];
  bgFrom: string;
  bgTo: string;
  borderColor: string;
  captionBg: string;
  captionText: string;
}

export interface ChatEmojiCategory {
  id: string;
  label: string;
  icon: string;
  emojis: string[];
}

const RECENT_EMOJIS_STORAGE_KEY = 'chat_lounge_recent_emojis_v1';
const RECENT_STICKERS_STORAGE_KEY = 'chat_lounge_recent_stickers_v1';

export const CHAT_EMOJI_CATEGORIES: ChatEmojiCategory[] = [
  {
    id: 'popular',
    label: 'ยอดนิยม',
    icon: '🔥',
    emojis: [
      '😀', '😂', '🤣', '😊', '😍', '🥰', '😎', '🤩',
      '👍', '👏', '🙌', '🙏', '💪', '👌', '✌️', '🤝',
      '❤️', '🧡', '💛', '💚', '💙', '🔥', '✨', '🎉',
      '🚚', '📦', '💧', '✅', '⚡', '🎵', '☕', '💯',
    ],
  },
  {
    id: 'faces',
    label: 'สีหน้า',
    icon: '😊',
    emojis: [
      '😄', '😁', '😆', '😅', '😉', '😇', '🙂', '🙃',
      '😋', '😜', '🤪', '🤓', '🧐', '🥳', '😌', '😴',
      '🤔', '🤨', '😮', '😲', '😳', '🥺', '🥹', '😢',
      '😭', '😤', '😡', '🤯', '😱', '🫣', '🫡', '🫠',
    ],
  },
  {
    id: 'work',
    label: 'งาน/จัดส่ง',
    icon: '🚚',
    emojis: [
      '🚚', '🚛', '🚐', '🛻', '📦', '🧾', '📋', '📌',
      '📍', '🗺️', '🧭', '⏱️', '⏰', '📅', '✅', '☑️',
      '⚠️', '🚨', '🔔', '📢', '📞', '💬', '💼', '🏢',
      '🏭', '🛠️', '🔧', '⛽', '🛣️', '🏁', '💰', '💳',
    ],
  },
  {
    id: 'gestures',
    label: 'ท่าทาง',
    icon: '👍',
    emojis: [
      '👍', '👎', '👌', '🤌', '✌️', '🤞', '🫰', '🤟',
      '🤘', '🤙', '👋', '🤚', '🖐️', '✋', '👏', '🙌',
      '🫶', '👐', '🤲', '🙏', '🤝', '💪', '✍️', '🫡',
      '👆', '👇', '👈', '👉', '☝️', '👀', '🧠', '💬',
    ],
  },
  {
    id: 'party',
    label: 'ฉลอง/ดนตรี',
    icon: '🎵',
    emojis: [
      '🎉', '🎊', '🎈', '🎁', '🏆', '🥇', '🏅', '🌟',
      '⭐', '💫', '✨', '🔥', '💥', '🎵', '🎶', '🎧',
      '🎤', '🎸', '🥁', '🎹', '📻', '🔊', '💃', '🕺',
      '🚀', '🌈', '☀️', '🌤️', '🌙', '💐', '🍀', '🎯',
    ],
  },
  {
    id: 'drink',
    label: 'น้ำ/อาหาร',
    icon: '💧',
    emojis: [
      '💧', '🧊', '🥤', '🧋', '☕', '🍵', '🧃', '🥛',
      '🍜', '🍛', '🍚', '🍱', '🍗', '🍖', '🍕', '🍔',
      '🍟', '🌭', '🥪', '🌮', '🍣', '🍤', '🍰', '🧁',
      '🍩', '🍪', '🍉', '🥭', '🍌', '🍎', '🍓', '🍍',
    ],
  },
];

export const CHAT_STICKER_PACKS: { id: StickerPackId; label: string; badge: string }[] = [
  { id: 'work', label: 'งาน & จัดส่ง', badge: '🚚' },
  { id: 'team', label: 'ทักทาย & ทีม', badge: '🤝' },
  { id: 'mood', label: 'อารมณ์ & เพลง', badge: '🎵' },
];

export const CHAT_STICKERS: ChatStickerItem[] = [
  // Pack 1: Work & Logistics
  {
    id: 'ack_boss',
    pack: 'work',
    label: 'รับทราบครับ!',
    keywords: ['รับทราบ', 'ทราบ', 'ok', 'ได้ครับ', 'รับงาน'],
    bgFrom: '#EFF6FF',
    bgTo: '#DBEAFE',
    borderColor: '#93C5FD',
    captionBg: '#12376A',
    captionText: '#FFFFFF',
  },
  {
    id: 'delivered',
    pack: 'work',
    label: 'ส่งเรียบร้อย!',
    keywords: ['ส่งแล้ว', 'เรียบร้อย', 'จัดส่ง', 'สำเร็จ', 'รถ'],
    bgFrom: '#ECFDF5',
    bgTo: '#D1FAE5',
    borderColor: '#6EE7B7',
    captionBg: '#047857',
    captionText: '#FFFFFF',
  },
  {
    id: 'on_the_way',
    pack: 'work',
    label: 'กำลังไปครับ!',
    keywords: ['กำลังไป', 'ออกรถ', 'เดินทาง', 'ไว'],
    bgFrom: '#F0F9FF',
    bgTo: '#BAE6FD',
    borderColor: '#7DD3FC',
    captionBg: '#0369A1',
    captionText: '#FFFFFF',
  },
  {
    id: 'urgent_go',
    pack: 'work',
    label: 'ด่วนจี๋!',
    keywords: ['ด่วน', 'เร่ง', 'รีบ', 'urgent'],
    bgFrom: '#FFF7ED',
    bgTo: '#FFEDD5',
    borderColor: '#FDBA74',
    captionBg: '#C2410C',
    captionText: '#FFFFFF',
  },
  {
    id: 'job_done',
    pack: 'work',
    label: 'ปิดจ็อบ!',
    keywords: ['ปิดจ็อบ', 'เสร็จแล้ว', 'จบงาน', 'done'],
    bgFrom: '#FEFCE8',
    bgTo: '#FEF08A',
    borderColor: '#FDE047',
    captionBg: '#A16207',
    captionText: '#FFFFFF',
  },
  {
    id: 'wait_sec',
    pack: 'work',
    label: 'รอแป๊บนะ',
    keywords: ['รอแป๊บ', 'รอสักครู่', 'เดี๋ยว', 'wait'],
    bgFrom: '#F5F3FF',
    bgTo: '#EDE9FE',
    borderColor: '#C4B5FD',
    captionBg: '#5B21B6',
    captionText: '#FFFFFF',
  },
  {
    id: 'check_ok',
    pack: 'work',
    label: 'เช็คแล้ว OK',
    keywords: ['เช็คแล้ว', 'ถูกต้อง', 'ครบถ้วน', 'ok'],
    bgFrom: '#F0FDFA',
    bgTo: '#CCFBF1',
    borderColor: '#5EEAD4',
    captionBg: '#0F766E',
    captionText: '#FFFFFF',
  },
  {
    id: 'go_team',
    pack: 'work',
    label: 'สู้ๆ นะทีม!',
    keywords: ['สู้ๆ', 'ทีม', 'กำลังใจ', 'ลุย'],
    bgFrom: '#FEF2F2',
    bgTo: '#FEE2E2',
    borderColor: '#FCA5A5',
    captionBg: '#B91C1C',
    captionText: '#FFFFFF',
  },

  // Pack 2: Team & Greetings
  {
    id: 'thank_you',
    pack: 'team',
    label: 'ขอบคุณมาก!',
    keywords: ['ขอบคุณ', 'ขอบใจ', 'thanks'],
    bgFrom: '#FFF1F2',
    bgTo: '#FFE4E6',
    borderColor: '#FDA4AF',
    captionBg: '#BE123C',
    captionText: '#FFFFFF',
  },
  {
    id: 'awesome',
    pack: 'team',
    label: 'เยี่ยมเลย!',
    keywords: ['เยี่ยม', 'สุดยอด', 'เก่งมาก', 'ดีมาก'],
    bgFrom: '#FFFBEB',
    bgTo: '#FDE68A',
    borderColor: '#FCD34D',
    captionBg: '#B45309',
    captionText: '#FFFFFF',
  },
  {
    id: 'ok_ready',
    pack: 'team',
    label: 'โอเค จัดไป!',
    keywords: ['โอเค', 'จัดไป', 'ได้', 'ok'],
    bgFrom: '#EEF2FF',
    bgTo: '#E0E7FF',
    borderColor: '#A5B4FC',
    captionBg: '#3730A3',
    captionText: '#FFFFFF',
  },
  {
    id: 'good_morning',
    pack: 'team',
    label: 'อรุณสวัสดิ์',
    keywords: ['เช้า', 'สวัสดี', 'อรุณสวัสดิ์', 'morning'],
    bgFrom: '#FFFBEB',
    bgTo: '#FED7AA',
    borderColor: '#FDBA74',
    captionBg: '#C2410C',
    captionText: '#FFFFFF',
  },
  {
    id: 'drink_water',
    pack: 'team',
    label: 'พักดื่มน้ำนะ',
    keywords: ['ดื่มน้ำ', 'น้ำ', 'พัก', 'สดชื่น'],
    bgFrom: '#ECFEFF',
    bgTo: '#CFFAFE',
    borderColor: '#67E8F9',
    captionBg: '#0E7490',
    captionText: '#FFFFFF',
  },
  {
    id: 'safe_home',
    pack: 'team',
    label: 'กลับบ้านดีๆ',
    keywords: ['กลับบ้าน', 'เลิกงาน', 'ปลอดภัย', 'บาย'],
    bgFrom: '#EFF6FF',
    bgTo: '#E0E7FF',
    borderColor: '#93C5FD',
    captionBg: '#1E3A8A',
    captionText: '#FFFFFF',
  },
  {
    id: 'congrats',
    pack: 'team',
    label: 'ยินดีด้วย!',
    keywords: ['ยินดี', 'ฉลอง', 'ปังมาก', 'congrats'],
    bgFrom: '#FDF4FF',
    bgTo: '#FAE8FF',
    borderColor: '#F0ABFC',
    captionBg: '#86198F',
    captionText: '#FFFFFF',
  },
  {
    id: 'sorry_na',
    pack: 'team',
    label: 'ขอโทษนะค้าบ',
    keywords: ['ขอโทษ', 'โทษที', 'พลาด', 'sorry'],
    bgFrom: '#F8FAFC',
    bgTo: '#E2E8F0',
    borderColor: '#CBD5E1',
    captionBg: '#334155',
    captionText: '#FFFFFF',
  },

  // Pack 3: Mood & Music Lounge
  {
    id: 'laugh_hard',
    pack: 'mood',
    label: 'ขำกลิ้ง 555',
    keywords: ['555', 'ฮา', 'ขำ', 'หัวเราะ'],
    bgFrom: '#FEFCE8',
    bgTo: '#FDE047',
    borderColor: '#FACC15',
    captionBg: '#854D0E',
    captionText: '#FFFFFF',
  },
  {
    id: 'love_heart',
    pack: 'mood',
    label: 'รักเลย!',
    keywords: ['รัก', 'หัวใจ', 'เลิฟ', 'love'],
    bgFrom: '#FFF1F2',
    bgTo: '#FECDD3',
    borderColor: '#FB7185',
    captionBg: '#E11D48',
    captionText: '#FFFFFF',
  },
  {
    id: 'mind_blown',
    pack: 'mood',
    label: 'ว้าว สุดปัง!',
    keywords: ['ว้าว', 'ปัง', 'ตกใจ', 'wow'],
    bgFrom: '#FAF5FF',
    bgTo: '#E9D5FF',
    borderColor: '#D8B4FE',
    captionBg: '#7E22CE',
    captionText: '#FFFFFF',
  },
  {
    id: 'sleepy',
    pack: 'mood',
    label: 'ง่วงแล้ว~',
    keywords: ['ง่วง', 'นอน', 'พัก', 'zzz'],
    bgFrom: '#EEF2FF',
    bgTo: '#C7D2FE',
    borderColor: '#818CF8',
    captionBg: '#312E81',
    captionText: '#FFFFFF',
  },
  {
    id: 'request_song',
    pack: 'mood',
    label: 'ขอเพลงหน่อย!',
    keywords: ['เพลง', 'ขอเพลง', 'ดีเจ', 'dj', 'ฟังเพลง'],
    bgFrom: '#EFF6FF',
    bgTo: '#BFDBFE',
    borderColor: '#60A5FA',
    captionBg: '#1D4ED8',
    captionText: '#FFFFFF',
  },
  {
    id: 'jam_music',
    pack: 'mood',
    label: 'เพลงนี้มันส์!',
    keywords: ['มันส์', 'เพลง', 'โยก', 'เพราะ'],
    bgFrom: '#FDF2F8',
    bgTo: '#FBCFE8',
    borderColor: '#F472B6',
    captionBg: '#BE185D',
    captionText: '#FFFFFF',
  },
  {
    id: 'coffee_time',
    pack: 'mood',
    label: 'เติมกาแฟ!',
    keywords: ['กาแฟ', 'คาเฟอีน', 'พักเบรก', 'coffee'],
    bgFrom: '#FFF7ED',
    bgTo: '#FED7AA',
    borderColor: '#FB923C',
    captionBg: '#9A3412',
    captionText: '#FFFFFF',
  },
  {
    id: 'cheer_fire',
    pack: 'mood',
    label: 'ไฟลุก!!',
    keywords: ['ไฟลุก', 'แรง', 'เดือด', 'fire'],
    bgFrom: '#FEF2F2',
    bgTo: '#FED7AA',
    borderColor: '#F97316',
    captionBg: '#DC2626',
    captionText: '#FFFFFF',
  },
];

const STICKER_MAP = new Map<string, ChatStickerItem>(
  CHAT_STICKERS.map((sticker) => [sticker.id, sticker])
);

const STICKER_TOKEN_REGEX = /^\[sticker:([a-z0-9_-]+)\]$/i;

export function encodeStickerMessage(stickerId: string): string {
  return `[sticker:${stickerId}]`;
}

export function parseStickerMessage(content?: string | null): ChatStickerItem | null {
  const trimmed = String(content || '').trim();
  if (!trimmed) return null;
  const match = trimmed.match(STICKER_TOKEN_REGEX);
  if (!match) return null;
  return STICKER_MAP.get(match[1].toLowerCase()) || null;
}

export function formatChatPreviewText(
  content?: string | null,
  hasImage?: boolean,
  fallbackText = ''
): string {
  const sticker = parseStickerMessage(content);
  if (sticker) {
    return `[สติ๊กเกอร์] ${sticker.label}`;
  }
  const clean = String(content || '').trim();
  if (clean) return clean;
  if (hasImage) return '[รูปภาพ]';
  return fallbackText;
}

function readRecentList(storageKey: string): string[] {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function saveRecentList(storageKey: string, next: string[]): void {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
}

const StickerIllustrationSvg: React.FC<{ id: string }> = ({ id }) => {
  switch (id) {
    case 'ack_boss':
      return (
        <svg viewBox="0 0 80 68" className="w-full h-full" aria-hidden="true">
          <circle cx="38" cy="34" r="22" fill="#FDE68A" stroke="#12376A" strokeWidth="2.8" />
          <path d="M22 24 C25 14 51 14 54 24" fill="#1D5297" stroke="#12376A" strokeWidth="2.5" />
          <rect x="20" y="21" width="36" height="5" rx="2.5" fill="#C98A2E" stroke="#12376A" strokeWidth="2" />
          <circle cx="31" cy="34" r="2.6" fill="#0F172A" />
          <circle cx="45" cy="34" r="2.6" fill="#0F172A" />
          <path d="M31 42 Q38 48 45 42" fill="none" stroke="#0F172A" strokeWidth="2.8" strokeLinecap="round" />
          <circle cx="25" cy="39" r="3" fill="#FDA4AF" opacity="0.7" />
          <circle cx="51" cy="39" r="3" fill="#FDA4AF" opacity="0.7" />
          <g transform="translate(53,24)">
            <path d="M4 18 L4 9 C4 6 8 3 10 3 C12 3 12 7 11 9 L16 9 C19 9 20 11 19 13 L18 19 C17 21 15 22 12 22 L4 22 Z" fill="#FDE68A" stroke="#12376A" strokeWidth="2.3" strokeLinejoin="round" />
            <rect x="0" y="10" width="5" height="12" rx="2" fill="#2563EB" stroke="#12376A" strokeWidth="2" />
          </g>
        </svg>
      );
    case 'delivered':
      return (
        <svg viewBox="0 0 80 68" className="w-full h-full" aria-hidden="true">
          <rect x="10" y="20" width="38" height="26" rx="5" fill="#1D5297" stroke="#0F172A" strokeWidth="2.5" />
          <path d="M48 27 L62 27 L69 36 L69 46 L48 46 Z" fill="#38BDF8" stroke="#0F172A" strokeWidth="2.5" strokeLinejoin="round" />
          <path d="M52 30 L60 30 L64 36 L52 36 Z" fill="#E0F2FE" stroke="#0F172A" strokeWidth="1.8" />
          <circle cx="23" cy="48" r="6.5" fill="#334155" stroke="#0F172A" strokeWidth="2.5" />
          <circle cx="23" cy="48" r="2.4" fill="#CBD5E1" />
          <circle cx="58" cy="48" r="6.5" fill="#334155" stroke="#0F172A" strokeWidth="2.5" />
          <circle cx="58" cy="48" r="2.4" fill="#CBD5E1" />
          <circle cx="29" cy="33" r="10" fill="#10B981" stroke="#FFFFFF" strokeWidth="2.2" />
          <path d="M24.5 33 L27.8 36.4 L34 29.8" fill="none" stroke="#FFFFFF" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M62 12 L64 17 L69 19 L64 21 L62 26 L60 21 L55 19 L60 17 Z" fill="#F59E0B" />
        </svg>
      );
    case 'on_the_way':
      return (
        <svg viewBox="0 0 80 68" className="w-full h-full" aria-hidden="true">
          <line x1="6" y1="26" x2="17" y2="26" stroke="#0284C7" strokeWidth="3" strokeLinecap="round" />
          <line x1="3" y1="35" x2="14" y2="35" stroke="#38BDF8" strokeWidth="3" strokeLinecap="round" />
          <line x1="8" y1="43" x2="17" y2="43" stroke="#0284C7" strokeWidth="2.5" strokeLinecap="round" />
          <rect x="20" y="21" width="32" height="24" rx="5" fill="#F59E0B" stroke="#0F172A" strokeWidth="2.5" />
          <path d="M52 26 L64 26 L71 36 L71 45 L52 45 Z" fill="#2563EB" stroke="#0F172A" strokeWidth="2.5" strokeLinejoin="round" />
          <path d="M55 29 L62 29 L66 35 L55 35 Z" fill="#DBEAFE" stroke="#0F172A" strokeWidth="1.8" />
          <circle cx="31" cy="47" r="6" fill="#1E293B" stroke="#0F172A" strokeWidth="2.2" />
          <circle cx="31" cy="47" r="2" fill="#F8FAFC" />
          <circle cx="60" cy="47" r="6" fill="#1E293B" stroke="#0F172A" strokeWidth="2.2" />
          <circle cx="60" cy="47" r="2" fill="#F8FAFC" />
          <path d="M31 28 L42 28 M36 28 L36 39" stroke="#FFFBEB" strokeWidth="2.6" strokeLinecap="round" />
          <circle cx="36" cy="33" r="6.5" fill="none" stroke="#FFFBEB" strokeWidth="2" strokeDasharray="3 2" />
        </svg>
      );
    case 'urgent_go':
      return (
        <svg viewBox="0 0 80 68" className="w-full h-full" aria-hidden="true">
          <path d="M44 8 L22 38 L37 38 L32 60 L58 29 L43 29 Z" fill="#F97316" stroke="#7C2D12" strokeWidth="2.8" strokeLinejoin="round" />
          <path d="M42 15 L29 34 L39 34 L36 50 L50 32 L41 32 Z" fill="#FDE047" />
          <path d="M16 18 L21 23 M64 16 L59 22 M62 46 L68 50 M14 48 L20 44" stroke="#EA580C" strokeWidth="3" strokeLinecap="round" />
        </svg>
      );
    case 'job_done':
      return (
        <svg viewBox="0 0 80 68" className="w-full h-full" aria-hidden="true">
          <path d="M25 14 L55 14 L52 34 C51 42 45 46 40 46 C35 46 29 42 28 34 Z" fill="#FACC15" stroke="#854D0E" strokeWidth="2.6" strokeLinejoin="round" />
          <path d="M26 19 C16 19 16 32 27 32" fill="none" stroke="#CA8A04" strokeWidth="3" strokeLinecap="round" />
          <path d="M54 19 C64 19 64 32 53 32" fill="none" stroke="#CA8A04" strokeWidth="3" strokeLinecap="round" />
          <rect x="36" y="46" width="8" height="8" fill="#EAB308" stroke="#854D0E" strokeWidth="2.2" />
          <rect x="27" y="54" width="26" height="7" rx="3" fill="#12376A" stroke="#0F172A" strokeWidth="2.2" />
          <path d="M40 21 L42.4 26 L48 26.8 L44 30.6 L45 36 L40 33.4 L35 36 L36 30.6 L32 26.8 L37.6 26 Z" fill="#FFFFFF" />
          <circle cx="17" cy="14" r="2.6" fill="#F59E0B" />
          <circle cx="64" cy="14" r="3" fill="#EF4444" />
        </svg>
      );
    case 'wait_sec':
      return (
        <svg viewBox="0 0 80 68" className="w-full h-full" aria-hidden="true">
          <circle cx="40" cy="35" r="22" fill="#FFFFFF" stroke="#5B21B6" strokeWidth="3" />
          <circle cx="40" cy="35" r="17" fill="#F5F3FF" />
          <rect x="33" y="8" width="14" height="5" rx="2.5" fill="#7C3AED" stroke="#4C1D95" strokeWidth="2" />
          <line x1="40" y1="35" x2="40" y2="23" stroke="#5B21B6" strokeWidth="3" strokeLinecap="round" />
          <line x1="40" y1="35" x2="50" y2="39" stroke="#F59E0B" strokeWidth="3" strokeLinecap="round" />
          <circle cx="40" cy="35" r="3" fill="#5B21B6" />
          <circle cx="62" cy="19" r="3" fill="#C084FC" />
          <circle cx="67" cy="26" r="2" fill="#A855F7" />
        </svg>
      );
    case 'check_ok':
      return (
        <svg viewBox="0 0 80 68" className="w-full h-full" aria-hidden="true">
          <rect x="20" y="13" width="40" height="48" rx="6" fill="#FFFFFF" stroke="#0F766E" strokeWidth="2.8" />
          <rect x="30" y="9" width="20" height="8" rx="3.5" fill="#14B8A6" stroke="#0F766E" strokeWidth="2.2" />
          <circle cx="40" cy="37" r="13" fill="#10B981" />
          <path d="M33.5 37 L38 41.5 L47 32.5" fill="none" stroke="#FFFFFF" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
          <line x1="28" y1="54" x2="52" y2="54" stroke="#99F6E4" strokeWidth="3" strokeLinecap="round" />
        </svg>
      );
    case 'go_team':
      return (
        <svg viewBox="0 0 80 68" className="w-full h-full" aria-hidden="true">
          <path d="M22 46 C18 35 23 22 36 22 C44 22 48 27 49 32 L54 29 C58 27 62 31 60 36 C57 44 51 54 37 54 C28 54 24 51 22 46 Z" fill="#FDE68A" stroke="#991B1B" strokeWidth="2.8" strokeLinejoin="round" />
          <path d="M30 22 L30 34 M38 22 L38 35 M46 25 L46 35" stroke="#991B1B" strokeWidth="2.4" strokeLinecap="round" />
          <rect x="25" y="48" width="25" height="9" rx="4" fill="#DC2626" stroke="#7F1D1D" strokeWidth="2.2" />
          <path d="M14 14 L18 20 M66 13 L61 20 M40 7 L40 14" stroke="#EF4444" strokeWidth="3" strokeLinecap="round" />
        </svg>
      );
    case 'thank_you':
      return (
        <svg viewBox="0 0 80 68" className="w-full h-full" aria-hidden="true">
          <path d="M40 56 C40 56 15 41 15 24 C15 15 22 10 29 10 C34.5 10 38.5 13.2 40 17 C41.5 13.2 45.5 10 51 10 C58 10 65 15 65 24 C65 41 40 56 40 56 Z" fill="#FB7185" stroke="#9F1239" strokeWidth="2.8" strokeLinejoin="round" />
          <circle cx="33" cy="27" r="2.5" fill="#4C0519" />
          <circle cx="47" cy="27" r="2.5" fill="#4C0519" />
          <path d="M34 34 Q40 40 46 34" fill="none" stroke="#4C0519" strokeWidth="2.6" strokeLinecap="round" />
          <circle cx="27" cy="31" r="3" fill="#FDA4AF" />
          <circle cx="53" cy="31" r="3" fill="#FDA4AF" />
          <path d="M66 10 L68 14 L72 16 L68 18 L66 22 L64 18 L60 16 L64 14 Z" fill="#F59E0B" />
        </svg>
      );
    case 'awesome':
      return (
        <svg viewBox="0 0 80 68" className="w-full h-full" aria-hidden="true">
          <path d="M40 9 L47 24 L64 26.5 L51.5 38 L54.5 55 L40 47 L25.5 55 L28.5 38 L16 26.5 L33 24 Z" fill="#FACC15" stroke="#B45309" strokeWidth="2.8" strokeLinejoin="round" />
          <circle cx="34.5" cy="32" r="2.5" fill="#78350F" />
          <circle cx="45.5" cy="32" r="2.5" fill="#78350F" />
          <path d="M35 38.5 Q40 43 45 38.5" fill="none" stroke="#78350F" strokeWidth="2.6" strokeLinecap="round" />
          <circle cx="15" cy="14" r="2.8" fill="#F97316" />
          <circle cx="66" cy="15" r="2.5" fill="#3B82F6" />
        </svg>
      );
    case 'ok_ready':
      return (
        <svg viewBox="0 0 80 68" className="w-full h-full" aria-hidden="true">
          <circle cx="40" cy="34" r="22" fill="#FDE68A" stroke="#312E81" strokeWidth="2.8" />
          <rect x="21" y="25" width="17" height="10" rx="3.5" fill="#1E1B4B" />
          <rect x="42" y="25" width="17" height="10" rx="3.5" fill="#1E1B4B" />
          <line x1="38" y1="29" x2="42" y2="29" stroke="#1E1B4B" strokeWidth="3" />
          <line x1="25" y1="28" x2="31" y2="28" stroke="#FFFFFF" strokeWidth="1.8" strokeLinecap="round" opacity="0.65" />
          <line x1="46" y1="28" x2="52" y2="28" stroke="#FFFFFF" strokeWidth="1.8" strokeLinecap="round" opacity="0.65" />
          <path d="M32 42 Q40 48 49 41" fill="none" stroke="#312E81" strokeWidth="2.8" strokeLinecap="round" />
        </svg>
      );
    case 'good_morning':
      return (
        <svg viewBox="0 0 80 68" className="w-full h-full" aria-hidden="true">
          <circle cx="40" cy="36" r="15" fill="#FBBF24" stroke="#B45309" strokeWidth="2.6" />
          <path d="M40 10 L40 16 M40 56 L40 62 M14 36 L20 36 M60 36 L66 36 M22 18 L26 22 M58 18 L54 22 M22 54 L26 50 M58 54 L54 50" stroke="#F59E0B" strokeWidth="3.2" strokeLinecap="round" />
          <circle cx="35" cy="34" r="2.2" fill="#78350F" />
          <circle cx="45" cy="34" r="2.2" fill="#78350F" />
          <path d="M35 40 Q40 45 45 40" fill="none" stroke="#78350F" strokeWidth="2.4" strokeLinecap="round" />
        </svg>
      );
    case 'drink_water':
      return (
        <svg viewBox="0 0 80 68" className="w-full h-full" aria-hidden="true">
          <path d="M40 10 C40 10 20 32 20 43 C20 54 29 60 40 60 C51 60 60 54 60 43 C60 32 40 10 40 10 Z" fill="#38BDF8" stroke="#0369A1" strokeWidth="2.8" strokeLinejoin="round" />
          <path d="M29 41 C29 36 33 30 35 27" fill="none" stroke="#E0F2FE" strokeWidth="3" strokeLinecap="round" />
          <circle cx="34" cy="43" r="2.3" fill="#0C4A6E" />
          <circle cx="46" cy="43" r="2.3" fill="#0C4A6E" />
          <path d="M35 49 Q40 53 45 49" fill="none" stroke="#0C4A6E" strokeWidth="2.5" strokeLinecap="round" />
          <circle cx="62" cy="22" r="3" fill="#7DD3FC" />
          <circle cx="18" cy="24" r="2.4" fill="#0EA5E9" />
        </svg>
      );
    case 'safe_home':
      return (
        <svg viewBox="0 0 80 68" className="w-full h-full" aria-hidden="true">
          <path d="M16 34 L40 14 L64 34" fill="none" stroke="#1E3A8A" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M22 31 L22 56 L58 56 L58 31" fill="#DBEAFE" stroke="#1E3A8A" strokeWidth="2.6" strokeLinejoin="round" />
          <rect x="34" y="40" width="12" height="16" rx="2.5" fill="#F59E0B" stroke="#1E3A8A" strokeWidth="2.2" />
          <circle cx="61" cy="17" r="6" fill="#FDE047" stroke="#CA8A04" strokeWidth="2" />
          <circle cx="17" cy="18" r="2.5" fill="#60A5FA" />
        </svg>
      );
    case 'congrats':
      return (
        <svg viewBox="0 0 80 68" className="w-full h-full" aria-hidden="true">
          <path d="M18 56 L30 24 L52 46 Z" fill="#EC4899" stroke="#831843" strokeWidth="2.6" strokeLinejoin="round" />
          <line x1="25" y1="38" x2="39" y2="51" stroke="#FDE047" strokeWidth="3.2" />
          <path d="M40 22 C43 13 51 12 56 17" fill="none" stroke="#8B5CF6" strokeWidth="3" strokeLinecap="round" />
          <path d="M51 34 C59 31 64 25 66 19" fill="none" stroke="#F59E0B" strokeWidth="3" strokeLinecap="round" />
          <circle cx="48" cy="24" r="3.2" fill="#3B82F6" />
          <circle cx="63" cy="35" r="3" fill="#10B981" />
          <circle cx="38" cy="12" r="2.8" fill="#EF4444" />
        </svg>
      );
    case 'sorry_na':
      return (
        <svg viewBox="0 0 80 68" className="w-full h-full" aria-hidden="true">
          <circle cx="40" cy="36" r="21" fill="#FDE68A" stroke="#334155" strokeWidth="2.6" />
          <path d="M29 31 L36 34 M51 31 L44 34" stroke="#334155" strokeWidth="2.6" strokeLinecap="round" />
          <path d="M30 37 Q33 34 36 37" fill="none" stroke="#334155" strokeWidth="2.4" strokeLinecap="round" />
          <path d="M44 37 Q47 34 50 37" fill="none" stroke="#334155" strokeWidth="2.4" strokeLinecap="round" />
          <ellipse cx="40" cy="45" rx="4.5" ry="3.2" fill="#FCA5A5" stroke="#334155" strokeWidth="2" />
          <path d="M58 15 C58 15 53 23 53 26 C53 29 55.2 31 58 31 C60.8 31 63 29 63 26 C63 23 58 15 58 15 Z" fill="#38BDF8" stroke="#0369A1" strokeWidth="2" />
        </svg>
      );
    case 'laugh_hard':
      return (
        <svg viewBox="0 0 80 68" className="w-full h-full" aria-hidden="true">
          <circle cx="40" cy="35" r="22" fill="#FDE047" stroke="#854D0E" strokeWidth="2.8" />
          <path d="M27 28 L35 32 L27 35" fill="none" stroke="#713F12" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M53 28 L45 32 L53 35" fill="none" stroke="#713F12" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M28 40 C30 50 50 50 52 40 Z" fill="#EF4444" stroke="#713F12" strokeWidth="2.4" strokeLinejoin="round" />
          <path d="M18 35 C12 37 12 45 18 44 C21 43 22 39 18 35 Z" fill="#38BDF8" stroke="#0284C7" strokeWidth="1.8" />
          <path d="M62 35 C68 37 68 45 62 44 C59 43 58 39 62 35 Z" fill="#38BDF8" stroke="#0284C7" strokeWidth="1.8" />
        </svg>
      );
    case 'love_heart':
      return (
        <svg viewBox="0 0 80 68" className="w-full h-full" aria-hidden="true">
          <path d="M35 55 C35 55 13 42 13 27 C13 19 19 14 25 14 C30 14 33.5 17 35 20.5 C36.5 17 40 14 45 14 C51 14 57 19 57 27 C57 42 35 55 35 55 Z" fill="#F43F5E" stroke="#881337" strokeWidth="2.6" />
          <path d="M58 38 C58 38 47 31 47 23.5 C47 19.5 50 17 53 17 C55.5 17 57.2 18.5 58 20.2 C58.8 18.5 60.5 17 63 17 C66 17 69 19.5 69 23.5 C69 31 58 38 58 38 Z" fill="#FB7185" stroke="#9F1239" strokeWidth="2.2" />
          <circle cx="24" cy="24" r="3" fill="#FFE4E6" opacity="0.8" />
        </svg>
      );
    case 'mind_blown':
      return (
        <svg viewBox="0 0 80 68" className="w-full h-full" aria-hidden="true">
          <circle cx="40" cy="36" r="21" fill="#FDE68A" stroke="#6B21A8" strokeWidth="2.8" />
          <path d="M30 25 L32 30 L37 31 L33 34 L34 39 L30 36.5 L26 39 L27 34 L23 31 L28 30 Z" fill="#9333EA" />
          <path d="M50 25 L52 30 L57 31 L53 34 L54 39 L50 36.5 L46 39 L47 34 L43 31 L48 30 Z" fill="#9333EA" />
          <ellipse cx="40" cy="46" rx="6" ry="5" fill="#EC4899" stroke="#6B21A8" strokeWidth="2.2" />
          <path d="M16 14 L21 18 M64 14 L59 18 M40 8 L40 13" stroke="#A855F7" strokeWidth="3" strokeLinecap="round" />
        </svg>
      );
    case 'sleepy':
      return (
        <svg viewBox="0 0 80 68" className="w-full h-full" aria-hidden="true">
          <circle cx="36" cy="38" r="20" fill="#C7D2FE" stroke="#312E81" strokeWidth="2.6" />
          <path d="M26 36 Q30 40 34 36" fill="none" stroke="#312E81" strokeWidth="2.6" strokeLinecap="round" />
          <path d="M39 36 Q43 40 47 36" fill="none" stroke="#312E81" strokeWidth="2.6" strokeLinecap="round" />
          <circle cx="36.5" cy="45" r="3" fill="#4338CA" />
          <text x="53" y="25" fontSize="14" fontWeight="800" fill="#4F46E5">Z</text>
          <text x="61" y="16" fontSize="11" fontWeight="800" fill="#6366F1">z</text>
          <text x="48" y="34" fontSize="9" fontWeight="800" fill="#818CF8">z</text>
        </svg>
      );
    case 'request_song':
      return (
        <svg viewBox="0 0 80 68" className="w-full h-full" aria-hidden="true">
          <path d="M18 39 C18 22 27 14 40 14 C53 14 62 22 62 39" fill="none" stroke="#1D4ED8" strokeWidth="5" strokeLinecap="round" />
          <rect x="13" y="34" width="11" height="20" rx="5" fill="#2563EB" stroke="#1E3A8A" strokeWidth="2.4" />
          <rect x="56" y="34" width="11" height="20" rx="5" fill="#2563EB" stroke="#1E3A8A" strokeWidth="2.4" />
          <path d="M36 47 L36 29 L49 26 L49 43" fill="none" stroke="#F59E0B" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="33" cy="48" r="4.5" fill="#F59E0B" />
          <circle cx="46" cy="44" r="4.5" fill="#F59E0B" />
        </svg>
      );
    case 'jam_music':
      return (
        <svg viewBox="0 0 80 68" className="w-full h-full" aria-hidden="true">
          <rect x="14" y="34" width="9" height="22" rx="4.5" fill="#EC4899" />
          <rect x="27" y="20" width="9" height="36" rx="4.5" fill="#8B5CF6" />
          <rect x="40" y="14" width="9" height="42" rx="4.5" fill="#F59E0B" />
          <rect x="53" y="25" width="9" height="31" rx="4.5" fill="#06B6D4" />
          <circle cx="65" cy="14" r="4" fill="#EC4899" />
          <path d="M69 14 L69 6 L75 8" fill="none" stroke="#EC4899" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'coffee_time':
      return (
        <svg viewBox="0 0 80 68" className="w-full h-full" aria-hidden="true">
          <path d="M30 14 Q28 19 31 23 M40 11 Q38 17 41 21 M50 14 Q48 19 51 23" fill="none" stroke="#D97706" strokeWidth="2.6" strokeLinecap="round" />
          <path d="M20 27 L54 27 L51 50 C50 55 46 58 37 58 C28 58 24 55 23 50 Z" fill="#FFFFFF" stroke="#9A3412" strokeWidth="2.8" strokeLinejoin="round" />
          <path d="M53 32 C63 32 63 46 52 46" fill="none" stroke="#9A3412" strokeWidth="3.2" strokeLinecap="round" />
          <ellipse cx="37" cy="30" rx="14" ry="3.2" fill="#B45309" />
          <path d="M33 43 Q37 47 41 43" fill="none" stroke="#9A3412" strokeWidth="2.4" strokeLinecap="round" />
          <circle cx="32" cy="39" r="2" fill="#9A3412" />
          <circle cx="42" cy="39" r="2" fill="#9A3412" />
        </svg>
      );
    case 'cheer_fire':
    default:
      return (
        <svg viewBox="0 0 80 68" className="w-full h-full" aria-hidden="true">
          <path d="M41 8 C47 18 57 25 57 39 C57 51 49 59 39 59 C29 59 22 51 22 40 C22 32 27 25 31 21 C31 27 34 29 36 29 C34 21 37 14 41 8 Z" fill="#F97316" stroke="#991B1B" strokeWidth="2.6" strokeLinejoin="round" />
          <path d="M40 28 C44 34 48 39 48 45 C48 51 44 55 39.5 55 C34.5 55 31 51 31 45 C31 40 35 35 40 28 Z" fill="#FDE047" />
          <circle cx="35.5" cy="43" r="2.2" fill="#7F1D1D" />
          <circle cx="43.5" cy="43" r="2.2" fill="#7F1D1D" />
          <path d="M36 49 Q39.5 52 43 49" fill="none" stroke="#7F1D1D" strokeWidth="2.3" strokeLinecap="round" />
        </svg>
      );
  }
};

export const ChatStickerBubble: React.FC<{
  sticker: ChatStickerItem;
  size?: 'sm' | 'md';
}> = ({ sticker, size = 'md' }) => {
  const isSm = size === 'sm';
  return (
    <div
      className={`inline-flex flex-col items-center select-none rounded-2xl border shadow-xs transition-transform duration-150 hover:scale-[1.03] ${
        isSm ? 'w-[100px] p-1.5 gap-1' : 'w-[126px] p-2 gap-1.5 mt-1'
      }`}
      style={{
        background: `linear-gradient(145deg, ${sticker.bgFrom} 0%, ${sticker.bgTo} 100%)`,
        borderColor: sticker.borderColor,
      }}
      title={`สติ๊กเกอร์: ${sticker.label}`}
    >
      <div className={isSm ? 'w-[68px] h-[56px]' : 'w-[88px] h-[72px]'}>
        <StickerIllustrationSvg id={sticker.id} />
      </div>
      <span
        className={`w-full text-center font-bold tracking-tight rounded-xl truncate ${
          isSm ? 'text-[10px] px-1.5 py-0.5' : 'text-[11.5px] px-2 py-0.5'
        }`}
        style={{
          backgroundColor: sticker.captionBg,
          color: sticker.captionText,
        }}
      >
        {sticker.label}
      </span>
    </div>
  );
};

interface ChatEmojiStickerPopoverProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectEmoji: (emoji: string) => void;
  onSelectSticker: (sticker: ChatStickerItem) => void;
  compact?: boolean;
  align?: 'left' | 'right';
}

export const ChatEmojiStickerPopover: React.FC<ChatEmojiStickerPopoverProps> = ({
  isOpen,
  onClose,
  onSelectEmoji,
  onSelectSticker,
  compact = false,
  align = 'left',
}) => {
  const [activeTab, setActiveTab] = useState<'emoji' | 'sticker'>('emoji');
  const [activeEmojiCat, setActiveEmojiCat] = useState<string>(CHAT_EMOJI_CATEGORIES[0].id);
  const [activeStickerPack, setActiveStickerPack] = useState<StickerPackId>('work');
  const [stickerQuery, setStickerQuery] = useState('');
  const [recentEmojis, setRecentEmojis] = useState<string[]>(() =>
    readRecentList(RECENT_EMOJIS_STORAGE_KEY)
  );
  const [recentStickerIds, setRecentStickerIds] = useState<string[]>(() =>
    readRecentList(RECENT_STICKERS_STORAGE_KEY)
  );

  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (target.closest('[data-emoji-picker-trigger="true"]')) return;
      if (containerRef.current && !containerRef.current.contains(target)) {
        onClose();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  const currentEmojiCategory = useMemo(
    () => CHAT_EMOJI_CATEGORIES.find((c) => c.id === activeEmojiCat) || CHAT_EMOJI_CATEGORIES[0],
    [activeEmojiCat]
  );

  const visibleStickers = useMemo(() => {
    const q = stickerQuery.trim().toLowerCase();
    if (q) {
      return CHAT_STICKERS.filter(
        (s) =>
          s.label.toLowerCase().includes(q) ||
          s.keywords.some((kw) => kw.toLowerCase().includes(q))
      );
    }
    return CHAT_STICKERS.filter((s) => s.pack === activeStickerPack);
  }, [activeStickerPack, stickerQuery]);

  const recentStickers = useMemo(
    () =>
      recentStickerIds
        .map((id) => STICKER_MAP.get(id))
        .filter((item): item is ChatStickerItem => Boolean(item))
        .slice(0, 4),
    [recentStickerIds]
  );

  if (!isOpen) return null;

  const handlePickEmoji = (emoji: string) => {
    onSelectEmoji(emoji);
    setRecentEmojis((prev) => {
      const next = [emoji, ...prev.filter((e) => e !== emoji)].slice(0, 12);
      saveRecentList(RECENT_EMOJIS_STORAGE_KEY, next);
      return next;
    });
  };

  const handlePickSticker = (sticker: ChatStickerItem) => {
    onSelectSticker(sticker);
    setRecentStickerIds((prev) => {
      const next = [sticker.id, ...prev.filter((id) => id !== sticker.id)].slice(0, 8);
      saveRecentList(RECENT_STICKERS_STORAGE_KEY, next);
      return next;
    });
    onClose();
  };

  const widthClass = compact
    ? 'w-[288px] sm:w-[300px]'
    : 'w-[calc(100vw-1.5rem)] max-w-[364px]';
  const alignClass = align === 'right' ? 'right-0' : 'left-0';

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-label="เลือกอีโมจิและสติ๊กเกอร์"
      className={`absolute bottom-full mb-2 ${alignClass} ${widthClass} z-[60] rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden flex flex-col`}
    >
      {/* Top Mode Switcher */}
      <div className="px-2.5 pt-2.5 pb-2 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-900">
        <div className="flex items-center gap-1 p-0.5 rounded-xl bg-slate-200/70 dark:bg-slate-800 flex-1">
          <button
            type="button"
            onClick={() => setActiveTab('emoji')}
            className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
              activeTab === 'emoji'
                ? 'bg-white dark:bg-slate-700 text-[#12376A] dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Smile className="w-3.5 h-3.5" />
            <span>อีโมจิ</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('sticker')}
            className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
              activeTab === 'sticker'
                ? 'bg-white dark:bg-slate-700 text-[#12376A] dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Sticker className="w-3.5 h-3.5" />
            <span>สติ๊กเกอร์</span>
          </button>
        </div>

        <button
          type="button"
          onClick={onClose}
          title="ปิดหน้าต่าง"
          aria-label="ปิดหน้าต่างอีโมจิและสติ๊กเกอร์"
          className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {activeTab === 'emoji' ? (
        <div className="flex flex-col">
          {/* Emoji Category Bar */}
          <div className="px-2 py-1.5 border-b border-slate-100 dark:border-slate-800 flex items-center gap-1 overflow-x-auto no-scrollbar">
            {CHAT_EMOJI_CATEGORIES.map((cat) => {
              const isActive = cat.id === currentEmojiCategory.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setActiveEmojiCat(cat.id)}
                  title={cat.label}
                  className={`px-2 py-1 rounded-lg text-[11px] font-medium flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-[#12376A] text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <span className="text-sm leading-none">{cat.icon}</span>
                  {!compact && <span>{cat.label}</span>}
                </button>
              );
            })}
          </div>

          {/* Emoji Grid */}
          <div className={`${compact ? 'h-[216px]' : 'h-[250px]'} overflow-y-auto p-2.5 space-y-2.5 touch-scroll`}>
            {recentEmojis.length > 0 && (
              <div>
                <div className="flex items-center gap-1 text-[10px] font-semibold text-slate-400 dark:text-slate-500 uppercase tracking-wide mb-1 px-0.5">
                  <Clock className="w-3 h-3" />
                  <span>ใช้ล่าสุด</span>
                </div>
                <div className={`grid ${compact ? 'grid-cols-7' : 'grid-cols-8'} gap-0.5`}>
                  {recentEmojis.map((emoji) => (
                    <button
                      key={`recent-${emoji}`}
                      type="button"
                      onClick={() => handlePickEmoji(emoji)}
                      className="h-9 rounded-lg flex items-center justify-center text-xl hover:bg-slate-100 dark:hover:bg-slate-800 active:scale-90 transition-transform cursor-pointer"
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div>
              <div className="text-[10px] font-semibold text-slate-400 dark:text-slate-500 mb-1 px-0.5">
                {currentEmojiCategory.label}
              </div>
              <div className={`grid ${compact ? 'grid-cols-7' : 'grid-cols-8'} gap-0.5`}>
                {currentEmojiCategory.emojis.map((emoji) => (
                  <button
                    key={`${currentEmojiCategory.id}-${emoji}`}
                    type="button"
                    onClick={() => handlePickEmoji(emoji)}
                    className="h-9 rounded-lg flex items-center justify-center text-xl hover:bg-slate-100 dark:hover:bg-slate-800 active:scale-90 transition-transform cursor-pointer"
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex flex-col">
          {/* Sticker Pack Tabs & Quick Search */}
          <div className="px-2.5 py-2 border-b border-slate-100 dark:border-slate-800 space-y-1.5">
            <div className="flex items-center gap-1">
              {CHAT_STICKER_PACKS.map((pack) => {
                const isActive = !stickerQuery.trim() && activeStickerPack === pack.id;
                return (
                  <button
                    key={pack.id}
                    type="button"
                    onClick={() => {
                      setStickerQuery('');
                      setActiveStickerPack(pack.id);
                    }}
                    className={`flex-1 py-1 px-1.5 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1 whitespace-nowrap transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-[#12376A] text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-700'
                    }`}
                  >
                    <span>{pack.badge}</span>
                    <span className="truncate">{pack.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={stickerQuery}
                onChange={(e) => setStickerQuery(e.target.value)}
                placeholder="ค้นหาสติ๊กเกอร์ เช่น รับทราบ, ส่งแล้ว, ขอบคุณ..."
                className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-transparent focus:border-[#2563EB] focus:bg-white dark:focus:bg-slate-900 text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
              />
              {stickerQuery && (
                <button
                  type="button"
                  onClick={() => setStickerQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          {/* Sticker Grid */}
          <div className={`${compact ? 'h-[216px]' : 'h-[260px]'} overflow-y-auto p-2.5 space-y-3 touch-scroll`}>
            {!stickerQuery.trim() && recentStickers.length > 0 && (
              <div>
                <div className="flex items-center gap-1 text-[10px] font-semibold text-slate-400 dark:text-slate-500 mb-1.5 px-0.5">
                  <Sparkles className="w-3 h-3" />
                  <span>ส่งล่าสุด (คลิกเพื่อส่งทันที)</span>
                </div>
                <div className={`grid ${compact ? 'grid-cols-3' : 'grid-cols-4'} gap-1.5`}>
                  {recentStickers.map((sticker) => (
                    <button
                      key={`recent-stk-${sticker.id}`}
                      type="button"
                      onClick={() => handlePickSticker(sticker)}
                      className="flex flex-col items-center p-1.5 rounded-xl border transition-all hover:scale-[1.04] active:scale-95 cursor-pointer"
                      style={{
                        background: `linear-gradient(145deg, ${sticker.bgFrom} 0%, ${sticker.bgTo} 100%)`,
                        borderColor: sticker.borderColor,
                      }}
                    >
                      <div className="w-11 h-9">
                        <StickerIllustrationSvg id={sticker.id} />
                      </div>
                      <span
                        className="mt-1 w-full text-center text-[9.5px] font-bold rounded-md px-1 py-0.5 truncate"
                        style={{ backgroundColor: sticker.captionBg, color: sticker.captionText }}
                      >
                        {sticker.label}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {visibleStickers.length === 0 ? (
              <div className="h-full min-h-[140px] flex flex-col items-center justify-center text-center text-xs text-slate-400">
                <span>ไม่พบสติ๊กเกอร์ที่ตรงกับ "{stickerQuery}"</span>
              </div>
            ) : (
              <div>
                <div className="text-[10px] font-semibold text-slate-400 dark:text-slate-500 mb-1.5 px-0.5">
                  {stickerQuery.trim()
                    ? `ผลการค้นหา (${visibleStickers.length})`
                    : 'คลิกสติ๊กเกอร์เพื่อส่งเข้าห้องแชททันที'}
                </div>
                <div className={`grid ${compact ? 'grid-cols-3' : 'grid-cols-4'} gap-2`}>
                  {visibleStickers.map((sticker) => (
                    <button
                      key={sticker.id}
                      type="button"
                      onClick={() => handlePickSticker(sticker)}
                      className="flex flex-col items-center p-1.5 rounded-xl border transition-all hover:scale-[1.04] hover:shadow-sm active:scale-95 cursor-pointer"
                      style={{
                        background: `linear-gradient(145deg, ${sticker.bgFrom} 0%, ${sticker.bgTo} 100%)`,
                        borderColor: sticker.borderColor,
                      }}
                    >
                      <div className="w-12 h-10">
                        <StickerIllustrationSvg id={sticker.id} />
                      </div>
                      <span
                        className="mt-1 w-full text-center text-[10px] font-bold rounded-md px-1 py-0.5 truncate"
                        style={{ backgroundColor: sticker.captionBg, color: sticker.captionText }}
                      >
                        {sticker.label}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
