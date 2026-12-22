import React, { useEffect } from 'react';
import { AlertTriangle, X } from 'lucide-react';

interface ConfirmModalProps {
  isOpen: boolean;
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  isDestructive?: boolean;
  onConfirm: () => void;
  onCancel?: () => void;
  onClose?: () => void;
}

export const ConfirmModal: React.FC<ConfirmModalProps> = ({
  isOpen,
  title,
  message,
  confirmText = 'ยืนยัน',
  cancelText = 'ยกเลิก',
  isDestructive = false,
  onConfirm,
  onCancel,
  onClose,
}) => {
  const handleClose = onCancel || onClose || (() => {});

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, handleClose]);

  if (!isOpen) return null;

  return (
    <div
      id="confirm-modal-overlay"
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[1400] flex items-center justify-center p-4 bg-slate-900/65 backdrop-blur-[2px] gpu-layer animate-in fade-in duration-150"
      onClick={handleClose}
    >
      <div
        id="confirm-modal-card"
        className="w-fit min-w-[min(100%,300px)] max-w-[min(100%,460px)] max-h-[calc(100dvh-2rem)] bg-white rounded-2xl shadow-2xl border border-slate-200/90 overflow-y-auto animate-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-5 sm:p-6">
          <div className="flex items-start gap-3.5">
            <div
              className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${
                isDestructive
                  ? 'bg-rose-50 text-rose-600 border border-rose-100'
                  : 'bg-amber-50 text-amber-600 border border-amber-100'
              }`}
            >
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div className="flex-1 min-w-0">
              <h3 className="text-base sm:text-lg font-bold text-slate-900 leading-snug break-words">
                {title}
              </h3>
              <p className="mt-1.5 text-sm text-slate-600 leading-relaxed break-words">
                {message}
              </p>
            </div>
            <button
              id="close-confirm-modal-btn"
              type="button"
              onClick={handleClose}
              aria-label="ปิดหน้าต่าง"
              className="text-slate-400 hover:text-slate-600 hover:bg-slate-100 p-1.5 rounded-lg transition-colors shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-end gap-2.5 pt-4 border-t border-slate-100">
            <button
              id="cancel-action-btn"
              type="button"
              onClick={handleClose}
              className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 font-medium text-sm transition-colors cursor-pointer whitespace-nowrap"
            >
              {cancelText}
            </button>
            <button
              id="confirm-action-btn"
              type="button"
              onClick={onConfirm}
              className={`px-5 py-2.5 rounded-xl text-white font-semibold text-sm transition-colors shadow-xs cursor-pointer whitespace-nowrap ${
                isDestructive
                  ? 'bg-rose-600 hover:bg-rose-700'
                  : 'bg-emerald-600 hover:bg-emerald-700'
              }`}
            >
              {confirmText}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

