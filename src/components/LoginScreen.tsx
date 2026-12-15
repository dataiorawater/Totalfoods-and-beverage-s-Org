import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  Package,
  ShieldCheck,
} from 'lucide-react';
import { TotalEmblem } from './TotalLogo';

interface LoginScreenProps {
  onLoginAttempt: (
    email: string,
    pass: string
  ) => Promise<{ success: boolean; message?: string }>;
  onPerformFullSync?: (options?: {
    isLogin?: boolean;
    onProgress?: (message: string, progressPercent?: number) => void;
  }) => Promise<{ success: boolean; message: string }>;
  sheetsConnected: boolean;
  isLoadingData: boolean;
  sessionNotice?: string | null;
  onDismissSessionNotice?: () => void;
  onLoginComplete: () => void;
  onOpenTracking?: () => void;
}

const LOADING_STAGES = [
  { id: 'auth', label: 'ยืนยันบัญชีและสิทธิ์ผู้ใช้งาน', doneAt: 28, activeAt: 1 },
  { id: 'sync', label: 'ซิงก์ข้อมูลออเดอร์ ลูกค้า และสายงาน', doneAt: 85, activeAt: 28 },
  { id: 'ready', label: 'จัดเตรียมหน้าจอการทำงานให้พร้อมใช้งาน', doneAt: 100, activeAt: 85 },
] as const;

export const LoginScreen: React.FC<LoginScreenProps> = ({
  onLoginAttempt,
  onPerformFullSync,
  sheetsConnected,
  sessionNotice,
  onDismissSessionNotice,
  onLoginComplete,
  onOpenTracking,
}) => {
  const [activeMode, setActiveMode] = useState<'signin' | 'forgot_password'>('signin');
  const [showLoadingModal, setShowLoadingModal] = useState(false);
  const [syncStatusText, setSyncStatusText] = useState('กำลังตรวจสอบข้อมูลผู้ใช้งาน...');
  const [targetProgress, setTargetProgress] = useState(0);
  const [displayProgress, setDisplayProgress] = useState(0);
  const [creepCap, setCreepCap] = useState(22);
  const [isSyncComplete, setIsSyncComplete] = useState(false);

  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const completeTimerRef = useRef<number | null>(null);

  // Clean up any pending redirect timer on unmount
  useEffect(() => {
    return () => {
      if (completeTimerRef.current !== null) {
        window.clearTimeout(completeTimerRef.current);
      }
    };
  }, []);

  // Smoothly interpolate displayed percentage toward targetProgress and gently creep toward creepCap
  // while waiting on network requests so the progress line always feels responsive and strictly monotonic.
  useEffect(() => {
    if (!showLoadingModal) return;

    const timer = window.setInterval(() => {
      setDisplayProgress((prev) => {
        if (isSyncComplete) {
          if (prev >= 100) return 100;
          const jump = Math.max(8, Math.ceil((100 - prev) * 0.55));
          return Math.min(100, prev + jump);
        }

        if (prev < targetProgress) {
          const step = Math.max(2, Math.ceil((targetProgress - prev) * 0.42));
          return Math.min(targetProgress, prev + step);
        }

        if (prev < creepCap) {
          return Math.min(creepCap, prev + 1);
        }

        return prev;
      });
    }, 45);

    return () => window.clearInterval(timer);
  }, [showLoadingModal, targetProgress, creepCap, isSyncComplete]);

  const handleEmailSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;

    setErrorMessage(null);
    setSuccessMessage(null);
    onDismissSessionNotice?.();

    const cleanEmail = emailInput.trim().toLowerCase();
    if (!cleanEmail) {
      setErrorMessage('กรุณากรอกอีเมลผู้ใช้งาน');
      return;
    }

    // Immediately show the loading progress window as soon as the user clicks Login
    setIsSaving(true);
    setIsSyncComplete(false);
    setDisplayProgress(12);
    setTargetProgress(28);
    setCreepCap(40);
    setSyncStatusText('กำลังตรวจสอบอีเมลและรหัสผ่าน...');
    setShowLoadingModal(true);

    let res: { success: boolean; message?: string };
    try {
      res = await onLoginAttempt(cleanEmail, passwordInput);
    } catch (err: any) {
      res = {
        success: false,
        message: err?.message || 'ไม่สามารถเชื่อมต่อระบบเพื่อตรวจสอบบัญชีได้',
      };
    }

    if (!res.success) {
      setIsSaving(false);
      setShowLoadingModal(false);
      setDisplayProgress(0);
      setTargetProgress(0);
      setErrorMessage(res.message || 'รหัสผ่านไม่ถูกต้อง');
      return;
    }

    // Credentials verified -> enter fast post-login workspace bootstrap
    setTargetProgress((prev) => Math.max(prev, 55));
    setCreepCap(72);
    setSyncStatusText('ยืนยันตัวตนสำเร็จ กำลังเตรียมหน้าจอการทำงาน...');

    try {
      if (onPerformFullSync) {
        await onPerformFullSync({
          isLogin: true,
          onProgress: (msg, percent) => {
            if (msg) setSyncStatusText(msg);
            if (percent !== undefined && Number.isFinite(percent)) {
              // Map 0..100 sync progress monotonically into 55..96 so the bar never jumps backward
              const mapped = Math.min(96, Math.max(55, Math.round(50 + percent * 0.46)));
              setTargetProgress((prev) => Math.max(prev, mapped));
              setCreepCap((prev) => Math.max(prev, Math.min(98, mapped + 6)));
            }
          },
        });
      }
    } catch (syncErr) {
      console.warn('Full sync on login completed with notice:', syncErr);
    }

    setTargetProgress(100);
    setCreepCap(100);
    setDisplayProgress(100);
    setIsSyncComplete(true);
    setSyncStatusText('เข้าสู่ระบบพร้อมใช้งานแล้ว');
    setIsSaving(false);

    completeTimerRef.current = window.setTimeout(() => {
      onLoginComplete();
    }, 120);
  };

  const clampedPercent = Math.min(100, Math.max(0, Math.round(displayProgress)));

  return (
    <div className="min-h-screen bg-[#F1F5F9] flex items-center justify-center p-4 sm:p-6 lg:p-10 relative overflow-hidden">
      {/* Subtle Architectural Background Accent */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-[radial-gradient(circle_at_15%_15%,rgba(37,99,235,0.06),transparent_42%),radial-gradient(circle_at_85%_85%,rgba(15,23,42,0.05),transparent_45%)]"
      />

      {/* Main Balanced Two-Column Auth Container */}
      <div className="relative z-10 w-full max-w-[440px] lg:max-w-[980px] bg-white rounded-3xl border border-slate-200/80 shadow-[0_2px_4px_rgba(15,23,42,0.03),0_24px_48px_-20px_rgba(15,23,42,0.12)] overflow-hidden grid grid-cols-1 lg:grid-cols-12">
        {/* Left Obsidian Brand & Operations Panel (Desktop) */}
        <div className="hidden lg:flex lg:col-span-6 bg-[#0F172A] text-white p-10 xl:p-12 flex-col justify-between relative overflow-hidden">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_85%_12%,rgba(37,99,235,0.28),transparent_48%),linear-gradient(to_bottom,rgba(255,255,255,0.03),transparent)]"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 opacity-[0.06] bg-[linear-gradient(to_right,#ffffff_1px,transparent_1px),linear-gradient(to_bottom,#ffffff_1px,transparent_1px)] bg-[size:36px_36px]"
          />

          <div className="relative z-10 space-y-8">
            {/* Brand Lockup */}
            <div className="flex items-center gap-3.5">
              <div className="w-12 h-12 rounded-2xl bg-white p-0.5 flex items-center justify-center shadow-sm shrink-0 overflow-hidden">
                <TotalEmblem className="w-full h-full" />
              </div>
              <div className="min-w-0">
                <div className="text-lg font-bold tracking-tight text-white leading-tight">
                  TOTAL Solution
                </div>
                <div className="text-xs text-slate-400 mt-0.5">
                  Foods &amp; Beverage Operations
                </div>
              </div>
            </div>

            {/* Editorial Headline */}
            <div className="space-y-3 pt-2">
              <h1 className="text-2xl xl:text-[28px] font-bold text-white leading-[1.35] tracking-tight text-balance">
                ระบบบริหารงานขาย โลจิสติกส์ และคลังสินค้าแบบครบวงจร
              </h1>
              <p className="text-sm text-slate-300 leading-relaxed max-w-md">
                จัดการออเดอร์ วางแผนจัดส่ง เช็คอินหน้าร้าน และตรวจสอบสต๊อคแบบเรียลไทม์ในพื้นที่ทำงานเดียว
              </p>
            </div>

            {/* Clean Hairline-Separated Operational Pillars */}
            <div className="divide-y divide-white/10 border-t border-white/10 pt-2">
              <div className="py-3.5">
                <div className="text-xs font-semibold text-white">งานขายและฐานข้อมูลลูกค้า</div>
                <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                  รองรับทีมขาย Pre-Order และ Motocycle พร้อมเช็คอินหน้าร้านและแผนสายเข้าเยี่ยม
                </p>
              </div>
              <div className="py-3.5">
                <div className="text-xs font-semibold text-white">โลจิสติกส์และยืนยันจัดส่ง</div>
                <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                  จัดสายรถ พิมพ์ใบเบิกสินค้า ส่งงานคนขับ (POD) และติดตามสถานะพัสดุได้ทันที
                </p>
              </div>
              <div className="py-3.5">
                <div className="text-xs font-semibold text-white">คลังสินค้าและงานออนไลน์</div>
                <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                  ตรวจนับสต๊อครายวัน ขายหน้าโกดัง และติดตามเคสลูกค้าออนไลน์อย่างเป็นระบบ
                </p>
              </div>
            </div>
          </div>

          <div className="relative z-10 pt-6 border-t border-white/10 flex items-center justify-between text-[11px] text-slate-400">
            <span>TOTAL Solution Workspace</span>
            <span aria-hidden="true">·</span>
            <span>ระบบจัดการงานภายในองค์กร</span>
          </div>
        </div>

        {/* Right Crisp Sign-In Form Panel */}
        <div className="lg:col-span-6 flex flex-col justify-between bg-white">
          {/* Mobile Obsidian Compact Header */}
          <div className="lg:hidden px-6 pt-7 pb-6 text-center bg-[#0F172A] text-white relative overflow-hidden">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_80%_10%,rgba(37,99,235,0.3),transparent_55%)]"
            />
            <div className="relative z-10">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-white flex items-center justify-center overflow-hidden p-0.5 mb-3.5 shadow-sm">
                <TotalEmblem className="w-full h-full" />
              </div>
              <h1 className="text-xl font-bold tracking-tight text-white">TOTAL Solution</h1>
              <p className="text-xs text-slate-400 mt-1">
                ระบบจัดการงานภายในองค์กร · Foods &amp; Beverage
              </p>
            </div>
          </div>

          <div className="p-6 sm:p-8 lg:p-10 xl:p-12 flex-1 flex flex-col justify-center">
            <div className="mb-6">
              <h2 className="text-xl sm:text-2xl font-bold text-[#0F172A] tracking-tight">
                {activeMode === 'forgot_password' ? 'ขอเปลี่ยนรหัสผ่านใหม่' : 'เข้าสู่ระบบผู้ใช้งาน'}
              </h2>
              <p className="text-xs sm:text-sm text-slate-500 mt-1 leading-relaxed">
                {activeMode === 'forgot_password'
                  ? 'ติดต่อผู้ดูแลระบบหรือหัวหน้าทีมเพื่อรีเซ็ตรหัสผ่านของคุณ'
                  : 'กรอกอีเมลพนักงานและรหัสผ่านเพื่อเข้าสู่ระบบทำงาน'}
              </p>
            </div>

            {sessionNotice && !errorMessage && (
              <div
                role="status"
                className="mb-5 p-3.5 bg-amber-50/90 border border-amber-200/90 text-amber-900 rounded-xl text-xs flex items-start gap-2.5"
              >
                <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                <div className="flex-1 leading-relaxed font-medium">{sessionNotice}</div>
              </div>
            )}

            {errorMessage && (
              <div
                role="alert"
                className="mb-5 p-3.5 bg-rose-50 border border-rose-200/80 text-rose-700 rounded-xl text-xs flex items-start gap-2.5"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <div className="flex-1 leading-relaxed font-medium">{errorMessage}</div>
              </div>
            )}

            {successMessage && (
              <div className="mb-5 p-3.5 bg-emerald-50 border border-emerald-200/80 text-emerald-700 rounded-xl text-xs flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
                <div className="flex-1 leading-relaxed font-medium">{successMessage}</div>
              </div>
            )}

            {activeMode === 'forgot_password' ? (
              <div className="space-y-4">
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 text-xs text-slate-700 space-y-2.5 leading-relaxed">
                  <p className="font-semibold text-slate-900">
                    ขั้นตอนการรีเซ็ตหรือขอรหัสผ่านใหม่
                  </p>
                  <p>
                    เพื่อความปลอดภัยของบัญชีพนักงาน การรีเซ็ตรหัสผ่านจะดำเนินการผ่านผู้ดูแลระบบหรือหัวหน้าทีมในเมนู{' '}
                    <span className="font-semibold text-slate-900">สิทธิ์ผู้ใช้งาน</span>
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
                  className="w-full min-h-[46px] py-2.5 px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold text-sm transition-colors cursor-pointer shadow-xs"
                >
                  กลับไปหน้าเข้าสู่ระบบ
                </button>
              </div>
            ) : (
              <form onSubmit={handleEmailSignIn} className="space-y-4">
                <div>
                  <label
                    htmlFor="login-email-input"
                    className="block text-xs font-semibold text-slate-700 mb-1.5"
                  >
                    อีเมลผู้ใช้งาน
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="login-email-input"
                      type="email"
                      autoComplete="username"
                      required
                      disabled={isSaving}
                      value={emailInput}
                      onChange={(e) => setEmailInput(e.target.value)}
                      className="w-full min-h-[46px] pl-10 pr-3.5 py-2.5 rounded-xl bg-[#F8FAFC] focus:bg-white border border-slate-200 text-sm focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB] text-[#0F172A] outline-none transition-all disabled:opacity-60"
                      placeholder="name@company.com"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label
                      htmlFor="login-password-input"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      รหัสผ่าน
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveMode('forgot_password');
                        setErrorMessage(null);
                        setSuccessMessage(null);
                        setPasswordInput('');
                      }}
                      className="text-xs text-slate-500 hover:text-[#2563EB] font-medium transition-colors cursor-pointer"
                    >
                      ลืมรหัสผ่าน?
                    </button>
                  </div>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="login-password-input"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      required
                      disabled={isSaving}
                      value={passwordInput}
                      onChange={(e) => setPasswordInput(e.target.value)}
                      className="w-full min-h-[46px] pl-10 pr-11 py-2.5 rounded-xl bg-[#F8FAFC] focus:bg-white border border-slate-200 text-sm focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB] text-[#0F172A] outline-none transition-all disabled:opacity-60"
                      placeholder="กรอกรหัสผ่านของคุณ"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
                    >
                      {showPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                <button
                  id="btn-login-submit"
                  type="submit"
                  disabled={isSaving}
                  className="w-full min-h-[48px] mt-1 py-3 px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] active:scale-[0.99] disabled:opacity-60 text-white font-semibold text-sm transition-all cursor-pointer shadow-[0_6px_18px_-6px_rgba(37,99,235,0.55)] inline-flex items-center justify-center gap-2"
                >
                  <span>{isSaving ? 'กำลังเข้าสู่ระบบ...' : 'เข้าสู่ระบบ'}</span>
                  {!isSaving && <ArrowRight className="w-4 h-4" />}
                </button>
              </form>
            )}

            {onOpenTracking && (
              <div className="mt-6 pt-5 border-t border-slate-100">
                <button
                  id="btn-login-open-tracking"
                  type="button"
                  onClick={onOpenTracking}
                  className="w-full min-h-[44px] py-2.5 px-4 rounded-xl border border-slate-200 bg-[#F8FAFC] hover:bg-slate-100/90 hover:border-slate-300 text-slate-700 text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <Package className="w-4 h-4 text-[#2563EB] shrink-0" />
                  <span>ตรวจสอบสถานะพัสดุ (สำหรับลูกค้า)</span>
                </button>
              </div>
            )}

            <div className="mt-5 flex items-center justify-center gap-1.5 text-[11px] text-slate-500 text-center">
              <ShieldCheck className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span>รองรับการเข้าสู่ระบบพร้อมกันได้สูงสุด 2 อุปกรณ์ หากมีการล็อกอินเพิ่มเป็นเครื่องที่ 3 เครื่องที่เก่าที่สุดจะออกจากระบบอัตโนมัติ</span>
            </div>

            {!sheetsConnected && (
              <div className="mt-4 text-center">
                <span className="inline-flex items-center gap-1.5 text-xs text-rose-600 font-medium">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>ไม่สามารถเชื่อมต่อฐานข้อมูลได้</span>
                </span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Dedicated Loading Progress Window Modal (Opens Immediately on Login) */}
      {showLoadingModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="login-loading-title"
          aria-busy={!isSyncComplete}
          className="fixed inset-0 z-50 bg-slate-900/55 sm:backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150"
        >
          <div className="w-full max-w-[430px] bg-white rounded-3xl border border-slate-200/90 shadow-[0_24px_60px_-15px_rgba(15,23,42,0.35)] overflow-hidden animate-in zoom-in-95 duration-200">
            {/* Top Brand & Status Section */}
            <div className="px-6 sm:px-8 pt-8 pb-6 text-center">
              {/* Precision Brand Ring */}
              <div className="relative w-20 h-20 mx-auto mb-5 flex items-center justify-center">
                {!isSyncComplete ? (
                  <svg
                    className="absolute inset-0 w-full h-full -rotate-90"
                    viewBox="0 0 80 80"
                    aria-hidden="true"
                  >
                    <circle
                      cx="40"
                      cy="40"
                      r="36"
                      fill="none"
                      stroke="#E2E8F0"
                      strokeWidth="3.5"
                    />
                    <circle
                      cx="40"
                      cy="40"
                      r="36"
                      fill="none"
                      stroke="#2563EB"
                      strokeWidth="3.5"
                      strokeLinecap="round"
                      strokeDasharray={2 * Math.PI * 36}
                      strokeDashoffset={
                        2 * Math.PI * 36 * (1 - clampedPercent / 100)
                      }
                      className="transition-[stroke-dashoffset] duration-200 ease-out"
                    />
                  </svg>
                ) : (
                  <div className="absolute inset-0 rounded-full border-[3.5px] border-emerald-500 transition-colors duration-300" />
                )}

                <div
                  className={`w-14 h-14 rounded-2xl flex items-center justify-center overflow-hidden transition-colors duration-300 ${
                    isSyncComplete ? 'bg-emerald-50' : 'bg-slate-50 p-1'
                  }`}
                >
                  {isSyncComplete ? (
                    <CheckCircle2 className="w-8 h-8 text-emerald-600" />
                  ) : (
                    <TotalEmblem className="w-full h-full" />
                  )}
                </div>
              </div>

              <h2
                id="login-loading-title"
                className="text-xl font-bold text-[#0F172A] tracking-tight"
              >
                {isSyncComplete ? 'เข้าสู่ระบบเรียบร้อยแล้ว' : 'กำลังโหลดข้อมูล'}
              </h2>
              <p className="text-xs sm:text-sm text-slate-500 mt-1">
                {isSyncComplete
                  ? 'กำลังนำคุณเข้าสู่หน้าหลักของระบบ...'
                  : 'กรุณารอสักครู่ ระบบกำลังเตรียมข้อมูลล่าสุดให้พร้อมใช้งาน'}
              </p>

              {/* Percentage Readout & Progress Line */}
              <div className="mt-6 text-left">
                <div className="flex items-end justify-between gap-3 mb-2">
                  <div className="min-w-0 flex items-center gap-2 text-xs text-slate-600">
                    {!isSyncComplete ? (
                      <Loader2 className="w-3.5 h-3.5 text-[#2563EB] animate-spin shrink-0" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    )}
                    <span className="truncate font-medium">{syncStatusText}</span>
                  </div>
                  <div className="shrink-0 flex items-baseline gap-0.5 tabular-nums">
                    <span
                      className={`text-2xl font-bold tracking-tight leading-none ${
                        isSyncComplete ? 'text-emerald-600' : 'text-[#0F172A]'
                      }`}
                    >
                      {clampedPercent}
                    </span>
                    <span className="text-xs font-semibold text-slate-400">%</span>
                  </div>
                </div>

                {/* Progress Bar Track */}
                <div
                  role="progressbar"
                  aria-valuenow={clampedPercent}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label="ความคืบหน้าการโหลดข้อมูล"
                  className="w-full h-3 rounded-full bg-slate-100 border border-slate-200/80 p-0.5 overflow-hidden"
                >
                  <div
                    className={`h-full rounded-full relative overflow-hidden transition-[width] duration-200 ease-out ${
                      isSyncComplete
                        ? 'bg-gradient-to-r from-emerald-500 to-teal-500'
                        : 'bg-gradient-to-r from-[#1D4ED8] via-[#2563EB] to-[#38BDF8]'
                    }`}
                    style={{ width: `${Math.max(clampedPercent, 3)}%` }}
                  >
                    {!isSyncComplete && (
                      <div
                        aria-hidden="true"
                        className="login-progress-shimmer absolute inset-y-0 w-1/2 bg-gradient-to-r from-transparent via-white/40 to-transparent"
                      />
                    )}
                  </div>
                </div>

                {/* Quiet Milestone Scale */}
                <div className="mt-1.5 flex items-center justify-between text-[10px] text-slate-400 tabular-nums select-none">
                  <span>0%</span>
                  <span>25%</span>
                  <span>50%</span>
                  <span>75%</span>
                  <span>100%</span>
                </div>
              </div>
            </div>

            {/* Clean Hairline Stage List */}
            <div className="px-6 sm:px-8 py-4 bg-slate-50/80 border-t border-slate-100 divide-y divide-slate-200/60">
              {LOADING_STAGES.map((stage) => {
                const isDone = isSyncComplete || clampedPercent >= stage.doneAt;
                const isActive = !isDone && clampedPercent >= stage.activeAt;

                return (
                  <div
                    key={stage.id}
                    className="py-2.5 first:pt-0.5 last:pb-0.5 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                          isDone
                            ? 'bg-emerald-100 text-emerald-700'
                            : isActive
                              ? 'bg-blue-100 text-[#2563EB]'
                              : 'bg-slate-200/70 text-slate-400'
                        }`}
                      >
                        {isDone ? (
                          <Check className="w-3 h-3 stroke-[3]" />
                        ) : isActive ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <span className="w-1.5 h-1.5 rounded-full bg-slate-400" />
                        )}
                      </span>
                      <span
                        className={`truncate ${
                          isDone
                            ? 'text-slate-700 font-medium'
                            : isActive
                              ? 'text-[#0F172A] font-semibold'
                              : 'text-slate-400'
                        }`}
                      >
                        {stage.label}
                      </span>
                    </div>

                    <span
                      className={`text-[11px] shrink-0 whitespace-nowrap ${
                        isDone
                          ? 'text-emerald-600 font-semibold'
                          : isActive
                            ? 'text-[#2563EB] font-semibold'
                            : 'text-slate-400'
                      }`}
                    >
                      {isDone ? 'เสร็จสิ้น' : isActive ? 'กำลังดำเนินการ' : 'รอดำเนินการ'}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
