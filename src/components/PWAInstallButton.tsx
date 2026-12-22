import React, { useEffect, useState } from 'react';
import { BellRing, Download, PlusSquare, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { CLOSE_GLOBAL_POPUPS_EVENT_NAME } from './SaveSuccessModal';

interface PWAInstallButtonProps {
  variant?: 'header' | 'inline';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ variant = 'header' }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  useEffect(() => {
    const handleCloseAll = () => setShowIOSGuide(false);
    window.addEventListener(CLOSE_GLOBAL_POPUPS_EVENT_NAME, handleCloseAll);
    return () => window.removeEventListener(CLOSE_GLOBAL_POPUPS_EVENT_NAME, handleCloseAll);
  }, []);

  // Already running as installed standalone PWA
  if (isInstalled) {
    return null;
  }

  // Chromium / Android / Desktop native install prompt
  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        title="ติดตั้งแอปลงหน้าจอเครื่อง เพื่อรับแจ้งเตือนแม้ปิดหน้าเว็บ"
        className={
          variant === 'header'
            ? 'h-9 px-2.5 sm:px-3 rounded-xl text-[12px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 bg-blue-600 hover:bg-blue-500 text-white shadow-xs'
            : 'h-8 px-3 rounded-lg text-[11.5px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer bg-blue-600 hover:bg-blue-700 text-white'
        }
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span className={variant === 'header' ? 'hidden sm:inline' : ''}>ติดตั้งแอป</span>
      </button>
    );
  }

  // iOS Safari Add-to-Home-Screen guide (required by Apple for Lock Screen Web Push)
  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          title="ติดตั้งลงหน้าจอโฮม iPhone เพื่อเปิดรับแจ้งเตือนตอนล็อกจอ"
          className={
            variant === 'header'
              ? 'h-9 px-2.5 rounded-xl text-[12px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 bg-white/[0.12] hover:bg-white/[0.2] text-white'
              : 'h-8 px-2.5 rounded-lg text-[11.5px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer bg-slate-900 hover:bg-slate-800 text-white'
          }
        >
          <Smartphone className="w-3.5 h-3.5 shrink-0" />
          <span className={variant === 'header' ? 'hidden sm:inline' : ''}>ติดตั้งบน iPhone</span>
        </button>

        {showIOSGuide && (
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4"
            onClick={() => setShowIOSGuide(false)}
          >
            <div
              className="w-fit min-w-[min(100%,300px)] max-w-[min(100%,420px)] max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl bg-white border border-slate-200 shadow-2xl text-left"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-5 py-4 bg-[#0F172A] text-white flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-xl bg-blue-500/20 text-blue-300 flex items-center justify-center shrink-0">
                    <Smartphone className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-[14px] font-bold leading-tight">ติดตั้งแอปบน iPhone / iPad</h3>
                    <p className="text-[11px] text-slate-300">เพื่อรับแจ้งเตือน Web Push ตอนล็อกจอ</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="ปิดหน้าต่าง"
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-3.5">
                <div className="flex items-start gap-3">
                  <span className="w-6 h-6 rounded-full bg-blue-50 text-blue-700 text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                    1
                  </span>
                  <div className="text-[13px] text-slate-700 leading-relaxed">
                    เปิดเว็บนี้ด้วยเบราว์เซอร์ <strong>Safari</strong> แล้วแตะปุ่ม{' '}
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-800 font-semibold text-xs">
                      <Share className="w-3.5 h-3.5 text-blue-600" />
                      แชร์ (Share)
                    </span>{' '}
                    ที่แถบด้านล่าง
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <span className="w-6 h-6 rounded-full bg-blue-50 text-blue-700 text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                    2
                  </span>
                  <div className="text-[13px] text-slate-700 leading-relaxed">
                    เลื่อนลงแล้วแตะ{' '}
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-800 font-semibold text-xs">
                      <PlusSquare className="w-3.5 h-3.5 text-slate-700" />
                      เพิ่มไปยังหน้าจอโฮม
                    </span>{' '}
                    (Add to Home Screen) แล้วกด <strong>เพิ่ม</strong>
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <span className="w-6 h-6 rounded-full bg-blue-50 text-blue-700 text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                    3
                  </span>
                  <div className="text-[13px] text-slate-700 leading-relaxed">
                    เปิดแอป <strong>TOTAL App</strong> จากไอคอนบนหน้าจอโฮม แล้วแตะกระดิ่ง → กดเปิด{' '}
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-indigo-50 text-indigo-700 font-semibold text-xs">
                      <BellRing className="w-3.5 h-3.5" />
                      Push ล็อกจอ
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="w-full h-10 mt-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-[13px] font-semibold transition-colors cursor-pointer"
                >
                  เข้าใจแล้ว
                </button>
              </div>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
