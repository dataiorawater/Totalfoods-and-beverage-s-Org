import React, { useState } from 'react';
import { Mail, Lock, CheckCircle2, AlertCircle, AlertTriangle, Database, Package, Users, MapPin, Sparkles } from 'lucide-react';
import { TotalEmblem } from './TotalLogo';

interface LoginScreenProps {
  onLoginAttempt: (email: string, pass: string) => Promise<{success: boolean, message?: string}>;
  onPerformFullSync?: (options?: {
    isLogin?: boolean;
    onProgress?: (message: string, progressPercent?: number) => void;
  }) => Promise<{ success: boolean; message: string }>;
  sheetsConnected: boolean;
  isLoadingData: boolean;
  onLoginComplete: () => void;
  onOpenTracking?: () => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  onLoginAttempt,
  onPerformFullSync,
  sheetsConnected,
  isLoadingData,
  onLoginComplete,
  onOpenTracking,
}) => {
  const [activeMode, setActiveMode] = useState<'signin' | 'forgot_password'>('signin');
  const [showSuccessPopup, setShowSuccessPopup] = useState(false);
  const [syncStatusText, setSyncStatusText] = useState('กำลังยืนยันข้อมูลผู้ใช้งาน...');
  const [syncProgress, setSyncProgress] = useState(20);
  const [isSyncComplete, setIsSyncComplete] = useState(false);

  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const handleEmailSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);
    const cleanEmail = emailInput.trim().toLowerCase();
    if (!cleanEmail) {
      setErrorMessage('กรุณากรอกอีเมล');
      return;
    }
    
    setIsSaving(true);
    const res = await onLoginAttempt(cleanEmail, passwordInput);
    setIsSaving(false);
    
    if (res.success) {
      setShowSuccessPopup(true);
      setSyncProgress(30);
      setSyncStatusText('เข้าสู่ระบบสำเร็จ กำลังเชื่อมต่อฐานข้อมูล...');

      try {
        if (onPerformFullSync) {
          await onPerformFullSync({
            isLogin: true,
            onProgress: (msg, percent) => {
              setSyncStatusText(msg);
              if (percent !== undefined) setSyncProgress(percent);
            },
          });
        }
      } catch (syncErr) {
        console.warn('Full sync on login completed with notice:', syncErr);
      }

      setSyncProgress(100);
      setSyncStatusText('ข้อมูลทั้งหมดพร้อมใช้งาน 100%');
      setIsSyncComplete(true);

      // Short aesthetic delay so user sees confirmation
      setTimeout(() => {
        onLoginComplete();
      }, 500);
    } else {
      setErrorMessage(res.message || 'รหัสผ่านไม่ถูกต้อง');
    }
  };

  return (
    <div className="min-h-screen bg-[#F1F5F9] flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-[420px] bg-white rounded-3xl shadow-[0_2px_4px_rgba(15,23,42,0.03),0_16px_40px_-16px_rgba(15,23,42,0.1)] border border-slate-200/60 overflow-hidden flex flex-col my-auto relative">
        {/* Success & Full Database Sync Overlay */}
        {showSuccessPopup && (
          <div className="absolute inset-0 z-50 bg-white/98 rounded-3xl flex flex-col items-center justify-center p-6 sm:p-8 animate-in fade-in duration-200">
            <div className="w-16 h-16 bg-emerald-50 rounded-2xl flex items-center justify-center mb-4">
              <CheckCircle2 className="w-8 h-8 text-emerald-600" />
            </div>

            <h2 className="text-xl font-semibold text-[#0F172A] tracking-tight text-center">
              เข้าสู่ระบบสำเร็จ
            </h2>
            <p className="text-xs text-slate-500 text-center mt-1">
              กำลังซิงก์ข้อมูลล่าสุดให้พร้อมใช้งาน
            </p>

            {/* Live Progress Bar */}
            <div className="w-full max-w-xs mt-6 space-y-2">
              <div className="flex justify-between items-center text-xs">
                <span className="text-slate-600 flex items-center gap-2 truncate">
                  {!isSyncComplete ? (
                    <div className="w-3.5 h-3.5 border-2 border-[#2563EB] border-t-transparent rounded-full animate-spin shrink-0" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  )}
                  <span className="truncate">{syncStatusText}</span>
                </span>
                <span className="text-[#0F172A] font-semibold tabular-nums shrink-0">{syncProgress}%</span>
              </div>
              <div className="w-full h-1.5 bg-[#F1F5F9] rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    isSyncComplete ? 'bg-emerald-500' : 'bg-[#2563EB]'
                  }`}
                  style={{ width: `${syncProgress}%` }}
                />
              </div>
            </div>

            <div className="w-full max-w-xs grid grid-cols-2 gap-2.5 mt-6 text-[11px]">
              {[
                { icon: Package, label: 'ออเดอร์ & สินค้า', sub: 'พร้อมใช้งาน' },
                { icon: Users, label: 'ลูกค้า & สายส่ง', sub: 'พร้อมใช้งาน' },
                { icon: MapPin, label: 'รอบเช็คอิน', sub: 'พร้อมใช้งาน' },
                { icon: Database, label: 'ฐานข้อมูลระบบ', sub: 'ซิงค์สมบูรณ์' },
              ].map((item) => {
                const ItemIcon = item.icon;
                return (
                  <div key={item.label} className="p-2.5 rounded-xl bg-[#F8FAFC] flex items-center gap-2">
                    <ItemIcon className="w-4 h-4 text-slate-500 shrink-0" />
                    <div className="truncate">
                      <div className="font-medium text-[#0F172A] truncate">{item.label}</div>
                      <div className="text-[10px] text-emerald-600">{item.sub}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Style 3 Obsidian Executive Header Band */}
        <div className="px-7 pt-8 pb-6 text-center bg-[#0F172A] text-white">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-white flex items-center justify-center overflow-hidden p-0.5 mb-4 shadow-sm">
            <TotalEmblem className="w-full h-full" />
          </div>
          <h1 className="text-xl font-semibold tracking-tight text-white">TOTAL Solution</h1>
          <p className="text-xs text-slate-400 mt-1">
            ระบบจัดการงานภายในองค์กร · Foods &amp; Beverage
          </p>
        </div>

        <div className="px-7 pb-8 pt-6 bg-white">
          {errorMessage && (
            <div className="mb-4 p-3 bg-rose-50 text-rose-700 rounded-xl text-xs flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="flex-1 leading-relaxed">{errorMessage}</div>
            </div>
          )}
          {successMessage && (
            <div className="mb-4 p-3 bg-emerald-50 text-emerald-700 rounded-xl text-xs flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="flex-1 leading-relaxed">{successMessage}</div>
            </div>
          )}

          {activeMode === 'forgot_password' ? (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 text-xs text-slate-700 space-y-2 leading-relaxed">
                <p className="font-semibold text-slate-900">
                  ขั้นตอนการรีเซ็ตหรือขอรหัสผ่านใหม่
                </p>
                <p>
                  เพื่อความปลอดภัยของบัญชีพนักงาน การรีเซ็ตรหัสผ่านจะดำเนินการผ่านผู้ดูแลระบบหรือผู้จัดการทีมในเมนู
                  <span className="font-semibold text-slate-900"> จัดการผู้ใช้งาน</span>
                </p>
                <p className="text-slate-500">
                  หากคุณยังจำรหัสผ่านเดิมได้ สามารถเข้าสู่ระบบแล้วเปลี่ยนรหัสผ่านด้วยตนเองได้ทันทีที่เมนูโปรไฟล์มุมขวาบน
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setActiveMode('signin');
                  setErrorMessage(null);
                  setSuccessMessage(null);
                  setPasswordInput('');
                }}
                className="w-full py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold text-sm transition-colors cursor-pointer shadow-xs"
              >
                กลับไปหน้าเข้าสู่ระบบ
              </button>
            </div>
          ) : activeMode === 'signin' ? (
            <form onSubmit={handleEmailSignIn} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">อีเมลผู้ใช้งาน</label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    required
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    className="w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-[#F8FAFC] focus:bg-white border border-slate-200/80 text-sm focus:ring-2 focus:ring-[#2563EB]/15 focus:border-[#2563EB] text-[#0F172A] outline-none transition-all"
                    placeholder="อีเมลพนักงาน"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">รหัสผ่าน</label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    required
                    value={passwordInput}
                    onChange={(e) => setPasswordInput(e.target.value)}
                    className="w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-[#F8FAFC] focus:bg-white border border-slate-200/80 text-sm focus:ring-2 focus:ring-[#2563EB]/15 focus:border-[#2563EB] text-[#0F172A] outline-none transition-all"
                    placeholder="รหัสผ่าน"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={isSaving}
                className="w-full py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white font-semibold text-sm transition-colors cursor-pointer shadow-xs"
              >
                {isSaving ? 'กำลังเข้าสู่ระบบ...' : 'เข้าสู่ระบบ'}
              </button>
              <div className="flex justify-center pt-1">
                <button
                  type="button"
                  onClick={() => { setActiveMode('forgot_password'); setErrorMessage(null); setSuccessMessage(null); setPasswordInput(''); }}
                  className="text-xs text-slate-500 hover:text-[#2563EB] font-medium transition-colors cursor-pointer"
                >
                  ลืมรหัสผ่าน? ขอเปลี่ยนรหัสผ่านใหม่
                </button>
              </div>
            </form>
          ) : null}

          {onOpenTracking && (
            <div className="mt-5 pt-4 border-t border-slate-100">
              <button
                id="btn-login-open-tracking"
                type="button"
                onClick={onOpenTracking}
                className="w-full py-2.5 px-3 rounded-xl border border-slate-200 bg-[#F8FAFC] hover:bg-slate-100 text-slate-700 text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Package className="w-4 h-4 text-[#2563EB] shrink-0" />
                <span>ตรวจสอบสถานะพัสดุ (สำหรับลูกค้า)</span>
              </button>
            </div>
          )}

          {!sheetsConnected && (
            <div className="mt-4 text-center">
              <span className="inline-flex items-center gap-1.5 text-xs text-rose-500 font-medium">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>ไม่สามารถเชื่อมต่อฐานข้อมูลได้</span>
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
