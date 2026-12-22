import React, { useEffect } from 'react';
import { CheckCircle2, Clock, X } from 'lucide-react';

export interface SaveSuccessPopupPayload {
  title: string;
  message?: string;
  savedAt?: string;
}

export const SAVE_SUCCESS_EVENT_NAME = 'iora_save_success_popup';
export const CLOSE_GLOBAL_POPUPS_EVENT_NAME = 'iora_close_global_popups';

export function dispatchSaveSuccessPopup(title: string, message?: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<SaveSuccessPopupPayload>(SAVE_SUCCESS_EVENT_NAME, {
      detail: {
        title: title.trim() || 'บันทึกข้อมูลสำเร็จ',
        message: message?.trim() || '',
        savedAt: formatThaiSaveTimestamp(),
      },
    })
  );
}

export function dispatchCloseGlobalPopups(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(CLOSE_GLOBAL_POPUPS_EVENT_NAME));
}

export function formatThaiSaveTimestamp(date: Date = new Date()): string {
  try {
    const datePart = date.toLocaleDateString('th-TH', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
    const timePart = date.toLocaleTimeString('th-TH', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
    return `${datePart} · ${timePart} น.`;
  } catch {
    return date.toLocaleTimeString();
  }
}

const EXCLUDED_NON_SAVE_KEYWORDS = [
  'คัดลอก',
  'copy',
  'รีเฟรช',
  'ซิงค์สำเร็จ',
  'ซิงค์กับ',
  'total_db_online',
  'ดึงข้อมูล',
  'ดึงรายการ',
  'อัปเดตแคตตาล็อก',
  'อัปเดตข้อมูลลูกค้าล่าสุด',
  'อัปเดตแผนวิ่งสายและประวัติแล้ว',
  'ล้างแคช',
  'ส่งออก',
  'ดาวน์โหลด',
  'บันทึกรูปหน้าจอ',
  'พิมพ์',
  'เข้าสู่ระบบ',
  'ออกจากระบบ',
  'พร้อมใช้งานแล้ว',
  'โหลดข้อมูล',
  'ลบ',
  'ยกเลิก',
];

const SAVE_SUCCESS_KEYWORDS = [
  'บันทึก',
  'อัปเดต',
  'สร้างออเดอร์',
  'เปิดออเดอร์',
  'แก้ไขออเดอร์',
  'เปลี่ยนรหัสผ่าน',
  'เช็คอิน',
  'ส่งมอบ',
  'รับชำระ',
  'ปิดงาน',
  'ส่งต่อ',
  'ย้าย',
  'เพิ่ม',
  'ลงทะเบียน',
  'ตั้งค่า',
  'อนุมัติ',
  'ลงเวลา',
  'ยืนยัน',
  'จับคู่',
  'เรียบร้อย',
];

export function shouldTriggerSaveSuccessPopup(title: string, message: string): boolean {
  const combined = `${title || ''} ${message || ''}`.toLowerCase();
  if (!combined.trim()) return false;

  for (const excluded of EXCLUDED_NON_SAVE_KEYWORDS) {
    if (combined.includes(excluded)) {
      return false;
    }
  }

  for (const keyword of SAVE_SUCCESS_KEYWORDS) {
    if (combined.includes(keyword)) {
      return true;
    }
  }

  return false;
}

interface SaveSuccessModalProps {
  isOpen: boolean;
  title: string;
  message?: string;
  savedAt?: string;
  onClose: () => void;
}

export const SaveSuccessModal: React.FC<SaveSuccessModalProps> = ({
  isOpen,
  title,
  message,
  savedAt,
  onClose,
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const openedAt = Date.now();
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'Enter' && !e.repeat && Date.now() - openedAt > 250) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      id="save-success-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="save-success-modal-title"
      className="fixed inset-0 z-[1500] flex items-center justify-center p-4 bg-slate-900/55 backdrop-blur-[2px] animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        id="save-success-modal-card"
        onClick={(e) => e.stopPropagation()}
        className="relative w-fit min-w-[min(100%,300px)] max-w-[min(100%,440px)] max-h-[calc(100dvh-2rem)] overflow-y-auto bg-white rounded-2xl shadow-2xl border border-slate-200/90 animate-in zoom-in-95 fade-in duration-150"
      >
        {/* Top Accent Strip */}
        <div className="h-1.5 w-full bg-emerald-500" />

        <button
          type="button"
          onClick={onClose}
          aria-label="ปิดหน้าต่าง"
          className="absolute top-3.5 right-3.5 p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="px-6 pt-6 pb-5 text-center">
          <div className="w-14 h-14 mx-auto mb-3.5 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center ring-8 ring-emerald-50/70">
            <CheckCircle2 className="w-8 h-8" />
          </div>

          <p className="text-[11px] font-bold tracking-wide text-emerald-700 uppercase">
            ยืนยันสถานะการทำรายการ
          </p>

          <h3
            id="save-success-modal-title"
            className="mt-1 text-base sm:text-lg font-extrabold text-slate-900 leading-snug break-words"
          >
            {title || 'บันทึกข้อมูลสำเร็จ'}
          </h3>

          {message && (
            <p className="mt-2 text-sm text-slate-600 leading-relaxed break-words">
              {message}
            </p>
          )}

          {savedAt && (
            <div className="mt-3.5 inline-flex items-center justify-center gap-1.5 px-3 py-1 rounded-lg bg-slate-50 border border-slate-200/80 text-[11px] text-slate-500 font-mono tabular-nums">
              <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span>บันทึกเมื่อ {savedAt}</span>
            </div>
          )}

          <div className="mt-5 pt-4 border-t border-slate-100 flex items-center justify-center">
            <button
              id="btn-confirm-save-success-ok"
              type="button"
              onClick={onClose}
              className="min-w-[140px] px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] text-white text-sm font-bold shadow-xs transition-all cursor-pointer whitespace-nowrap"
            >
              ตกลง
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
