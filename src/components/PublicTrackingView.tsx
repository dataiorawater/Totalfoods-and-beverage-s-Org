import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Calendar,
  CheckCircle2,
  Clock,
  Image as ImageIcon,
  Lock,
  MapPin,
  Package,
  Phone,
  Search,
  ShieldCheck,
  Truck,
  User,
  X,
  XCircle,
  ZoomIn,
} from 'lucide-react';
import { TotalEmblem } from './TotalLogo';
import type {
  PublicTrackingPhoto,
  PublicTrackingResult,
  PublicTrackingStatus,
} from '../utils/publicTrackingCore';

interface PublicTrackingViewProps {
  initialOrderNumber?: string;
  initialToken?: string;
  onBackToLogin?: () => void;
}

const STATUS_VISUALS: Record<
  PublicTrackingStatus,
  {
    accentText: string;
    accentBg: string;
    icon: React.ComponentType<{ className?: string }>;
  }
> = {
  pending: {
    accentText: 'text-amber-700',
    accentBg: 'bg-amber-50',
    icon: Clock,
  },
  confirmed: {
    accentText: 'text-blue-700',
    accentBg: 'bg-blue-50',
    icon: Package,
  },
  delivering: {
    accentText: 'text-indigo-700',
    accentBg: 'bg-indigo-50',
    icon: Truck,
  },
  completed: {
    accentText: 'text-emerald-700',
    accentBg: 'bg-emerald-50',
    icon: CheckCircle2,
  },
  deferred: {
    accentText: 'text-amber-700',
    accentBg: 'bg-amber-50',
    icon: AlertCircle,
  },
  cancelled: {
    accentText: 'text-rose-700',
    accentBg: 'bg-rose-50',
    icon: XCircle,
  },
};

const PodPhotoCard: React.FC<{
  photo: PublicTrackingPhoto;
  onZoom: (photo: PublicTrackingPhoto) => void;
}> = ({ photo, onZoom }) => {
  const [src, setSrc] = useState(photo.url);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setSrc(photo.url);
    setFailed(false);
  }, [photo.url]);

  const handleImgError = () => {
    if (photo.fallbackUrl && src !== photo.fallbackUrl) {
      setSrc(photo.fallbackUrl);
    } else {
      setFailed(true);
    }
  };

  return (
    <button
      type="button"
      onClick={() => !failed && onZoom({ ...photo, url: src })}
      disabled={failed}
      className="group relative aspect-[4/3] w-full rounded-xl overflow-hidden bg-slate-100 border border-slate-200/80 text-left cursor-pointer disabled:cursor-default focus:outline-none focus:ring-2 focus:ring-blue-500"
    >
      {failed ? (
        <div className="w-full h-full flex flex-col items-center justify-center text-slate-400 p-3 text-center">
          <ImageIcon className="w-6 h-6 mb-1.5" />
          <span className="text-[11px] font-medium">ไม่สามารถแสดงภาพได้</span>
        </div>
      ) : (
        <>
          <img
            src={src}
            alt={photo.label}
            referrerPolicy="no-referrer"
            onError={handleImgError}
            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-slate-900/70 via-transparent to-transparent flex items-end justify-between p-2.5">
            <span className="text-[11px] font-medium text-white truncate pr-2">{photo.label}</span>
            <ZoomIn className="w-3.5 h-3.5 text-white/90 shrink-0" />
          </div>
        </>
      )}
    </button>
  );
};

const VALID_STATUS_SET = new Set<PublicTrackingStatus>([
  'pending',
  'confirmed',
  'delivering',
  'completed',
  'deferred',
  'cancelled',
]);

function safeString(val: unknown, fallback = ''): string {
  if (val === null || val === undefined) return fallback;
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (typeof val === 'object') {
    const maybeMsg = (val as { message?: unknown }).message;
    if (typeof maybeMsg === 'string' && maybeMsg.trim()) return maybeMsg.trim();
  }
  return fallback;
}

function extractSafeErrorMessage(payload: any, status: number): string {
  if (payload && typeof payload === 'object') {
    if (typeof payload.error === 'string' && payload.error.trim()) {
      return payload.error.trim();
    }
    if (payload.error && typeof payload.error === 'object') {
      const errCode = safeString(payload.error.code);
      const errMsg = safeString(payload.error.message);
      const upperCode = errCode.toUpperCase();
      if (status === 404 || errCode === '404' || (upperCode === 'NOT_FOUND' && payload.success !== false)) {
        return 'ไม่พบบริการ API ติดตามพัสดุบนเซิร์ฟเวอร์นี้ (404) กรุณาอัปเดตหรือลองใหม่อีกครั้ง';
      }
      if (
        status >= 500 ||
        upperCode.includes('TIMEOUT') ||
        upperCode.includes('INVOCATION') ||
        errCode === '500' ||
        errCode === '502' ||
        errCode === '503' ||
        errCode === '504'
      ) {
        const codeSuffix = status ? ` (รหัส ${status})` : '';
        return `ระบบหลังบ้านกำลังโหลดข้อมูลนานเกินกำหนดหรือขัดข้องชั่วคราว${codeSuffix} กรุณากดค้นหาใหม่อีกครั้ง`;
      }
      if (errMsg) {
        return `ไม่สามารถตรวจสอบข้อมูลได้ชั่วคราว (${errMsg})`;
      }
    }
    if (typeof payload.message === 'string' && payload.message.trim()) {
      return payload.message.trim();
    }
  }
  if (status >= 500) {
    return 'ระบบหลังบ้านขัดข้องชั่วคราว กรุณาลองใหม่อีกครั้ง';
  }
  return 'ไม่พบข้อมูลคำสั่งซื้อ หรือรหัสยืนยัน (เบอร์โทร 4 ตัวท้าย / รหัสไปรษณีย์) ไม่ถูกต้อง';
}

function normalizeTrackingResult(raw: any): PublicTrackingResult | null {
  if (!raw || typeof raw !== 'object') return null;
  const rawStatus = safeString(raw.status, 'pending') as PublicTrackingStatus;
  const status: PublicTrackingStatus = VALID_STATUS_SET.has(rawStatus) ? rawStatus : 'pending';
  const items = Array.isArray(raw.items)
    ? raw.items
        .filter((it: any) => it && typeof it === 'object')
        .map((it: any) => ({
          name: safeString(it.name, 'สินค้า'),
          sku: it.sku ? safeString(it.sku) || undefined : undefined,
          quantity: Number.isFinite(Number(it.quantity)) ? Number(it.quantity) : 1,
          unit: safeString(it.unit, 'แพ็ค'),
          isFreebie: Boolean(it.isFreebie),
        }))
    : [];
  const computedTotal = items.reduce((sum: number, it: { quantity: number }) => sum + (it.quantity || 0), 0);
  const totalQuantity = Number.isFinite(Number(raw.totalQuantity))
    ? Number(raw.totalQuantity)
    : computedTotal;

  return {
    orderNumber: safeString(raw.orderNumber),
    channelLabel: safeString(raw.channelLabel, 'สั่งซื้อออนไลน์'),
    sourceType: raw.sourceType === 'preorder' ? 'preorder' : 'online',
    status,
    statusLabel: safeString(raw.statusLabel, 'รอดำเนินการ'),
    customerDisplayName: safeString(raw.customerDisplayName, 'คุณลูกค้า'),
    destinationSummary: safeString(raw.destinationSummary, 'ปลายทางตามที่อยู่ที่ลงทะเบียน'),
    orderedAtDisplay: safeString(raw.orderedAtDisplay),
    plannedDeliveryDisplay: safeString(raw.plannedDeliveryDisplay),
    deliveredAtDisplay: safeString(raw.deliveredAtDisplay),
    updatedAtDisplay: safeString(raw.updatedAtDisplay),
    routeDisplay: safeString(raw.routeDisplay),
    driverDisplay: safeString(raw.driverDisplay),
    items,
    totalQuantity,
    timeline: Array.isArray(raw.timeline)
      ? raw.timeline.filter((s: any) => s && typeof s === 'object').map((s: any, idx: number) => ({
          key: safeString(s.key, `step-${idx}`),
          label: safeString(s.label),
          description: safeString(s.description),
          timestamp: s.timestamp ? safeString(s.timestamp) || undefined : undefined,
          completed: Boolean(s.completed),
          active: Boolean(s.active),
        }))
      : [],
    photos: Array.isArray(raw.photos)
      ? raw.photos
          .filter((p: any) => p && typeof p === 'object' && typeof p.url === 'string' && p.url)
          .map((p: any) => ({
            key: p.key === 'receipt' || p.key === 'location' ? p.key : 'product',
            label: safeString(p.label, 'หลักฐานการจัดส่ง'),
            url: safeString(p.url),
            fallbackUrl: p.fallbackUrl ? safeString(p.fallbackUrl) || undefined : undefined,
          }))
      : [],
    hasPendingPhotos: Boolean(raw.hasPendingPhotos),
  };
}

class TrackingErrorBoundary extends React.Component<
  { children: React.ReactNode; onBackToLogin?: () => void },
  { hasError: boolean; message: string }
> {
  declare props: { children: React.ReactNode; onBackToLogin?: () => void };
  state: { hasError: boolean; message: string };
  declare setState: (s: { hasError: boolean; message: string }) => void;

  constructor(props: { children: React.ReactNode; onBackToLogin?: () => void }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: unknown) {
    return {
      hasError: true,
      message: safeString(error, 'เกิดข้อผิดพลาดในการแสดงผล'),
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#F1F5F9] text-[#0F172A] flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-white rounded-2xl border border-slate-200 p-6 text-center space-y-4 shadow-sm">
            <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
              <AlertCircle className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">เกิดข้อผิดพลาดในการแสดงผล</h2>
              <p className="text-xs text-slate-500 mt-1">{this.state.message}</p>
            </div>
            <div className="flex gap-2 justify-center">
              <button
                type="button"
                onClick={() => this.setState({ hasError: false, message: '' })}
                className="px-4 py-2.5 rounded-xl bg-[#2563EB] text-white text-xs font-semibold cursor-pointer"
              >
                ลองใหม่อีกครั้ง
              </button>
              {this.props.onBackToLogin && (
                <button
                  type="button"
                  onClick={this.props.onBackToLogin}
                  className="px-4 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-semibold cursor-pointer"
                >
                  กลับหน้าเข้าสู่ระบบ
                </button>
              )}
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const PublicTrackingViewInner: React.FC<PublicTrackingViewProps> = ({
  initialOrderNumber = '',
  initialToken = '',
  onBackToLogin,
}) => {
  const [orderNumber, setOrderNumber] = useState(initialOrderNumber);
  const [phoneLast4, setPhoneLast4] = useState('');
  const [activeToken, setActiveToken] = useState(initialToken);
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingPhotos, setIsLoadingPhotos] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<PublicTrackingResult | null>(null);
  const [activeAuth, setActiveAuth] = useState<{
    orderNumber: string;
    phoneLast4: string;
    token: string;
  } | null>(null);
  const [zoomedPhoto, setZoomedPhoto] = useState<PublicTrackingPhoto | null>(null);
  const phoneInputRef = useRef<HTMLInputElement | null>(null);
  const autoFetchedKeyRef = useRef<string>('');

  const runTrackingSearch = async (opts: {
    order: string;
    verifyCode: string;
    token?: string;
  }) => {
    setErrorMsg(null);
    const cleanOrder = opts.order.trim();
    const cleanVerify = opts.verifyCode.replace(/\D/g, '').slice(0, 5);
    const cleanToken = (opts.token || '').trim();

    if (!cleanOrder) {
      setErrorMsg('กรุณากรอกเลขที่คำสั่งซื้อ');
      return;
    }
    if (!cleanToken && !/^\d{4,5}$/.test(cleanVerify)) {
      setErrorMsg('กรุณากรอกเบอร์โทร 4 ตัวท้าย (หรือรหัสไปรษณีย์ 5 หลัก กรณีออเดอร์ซ่อนเบอร์โทร)');
      phoneInputRef.current?.focus();
      return;
    }

    setIsLoading(true);
    setIsLoadingPhotos(false);
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 35000);
    try {
      const params = new URLSearchParams({ orderNumber: cleanOrder });
      if (cleanToken) {
        params.set('k', cleanToken);
      } else {
        params.set('phoneLast4', cleanVerify);
      }
      const res = await fetch(`/api/public/track?${params.toString()}`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        setResult(null);
        setActiveAuth(null);
        setErrorMsg('ไม่สามารถติดต่อบริการติดตามพัสดุได้ชั่วคราว กรุณาลองใหม่อีกครั้ง');
        return;
      }
      const payload = await res.json().catch(() => null);
      const normalized = payload?.success ? normalizeTrackingResult(payload.data) : null;
      if (!res.ok || !normalized) {
        setResult(null);
        setActiveAuth(null);
        setErrorMsg(extractSafeErrorMessage(payload, res.status));
      } else {
        setResult(normalized);
        setActiveAuth({
          orderNumber: cleanOrder,
          phoneLast4: cleanVerify,
          token: cleanToken,
        });
      }
    } catch (err: any) {
      setResult(null);
      setActiveAuth(null);
      if (err?.name === 'AbortError') {
        setErrorMsg('การค้นหาใช้เวลานานเกินกำหนด กรุณาลองค้นหาใหม่อีกครั้ง');
      } else {
        setErrorMsg('ไม่สามารถเชื่อมต่อระบบได้ชั่วคราว กรุณาลองใหม่อีกครั้ง');
      }
    } finally {
      window.clearTimeout(timeoutId);
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (initialOrderNumber) {
      setOrderNumber(initialOrderNumber);
      setActiveToken(initialToken || '');
      if (initialToken) {
        const key = `${initialOrderNumber}::${initialToken}`;
        if (autoFetchedKeyRef.current !== key) {
          autoFetchedKeyRef.current = key;
          void runTrackingSearch({
            order: initialOrderNumber,
            verifyCode: '',
            token: initialToken,
          });
        }
      } else {
        phoneInputRef.current?.focus();
      }
    }
  }, [initialOrderNumber, initialToken]);

  // Decoupled background POD photo fetch when server signals pending Drive-path photos
  useEffect(() => {
    if (!result?.hasPendingPhotos || !activeAuth) return;
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 25000);
    setIsLoadingPhotos(true);

    (async () => {
      try {
        const res = await fetch('/api/public/track?action=photos', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            action: 'photos',
            orderNumber: activeAuth.orderNumber,
            phoneLast4: activeAuth.phoneLast4 || undefined,
            k: activeAuth.token || undefined,
          }),
          signal: controller.signal,
        });
        if (!res.ok) return;
        const payload = await res.json().catch(() => null);
        if (payload?.success && Array.isArray(payload.photos)) {
          const cleanPhotos: PublicTrackingPhoto[] = payload.photos
            .filter((p: any) => p && typeof p === 'object' && typeof p.url === 'string' && p.url)
            .map((p: any) => ({
              key: p.key === 'receipt' || p.key === 'location' ? p.key : 'product',
              label: safeString(p.label, 'หลักฐานการจัดส่ง'),
              url: safeString(p.url),
              fallbackUrl: p.fallbackUrl ? safeString(p.fallbackUrl) || undefined : undefined,
            }));
          setResult((prev) => {
            if (!prev || prev.orderNumber !== result.orderNumber) return prev;
            const merged = [...prev.photos];
            for (const photo of cleanPhotos) {
              if (!merged.some((existing) => existing.key === photo.key)) {
                merged.push(photo);
              }
            }
            return { ...prev, photos: merged, hasPendingPhotos: false };
          });
        } else {
          setResult((prev) => (prev ? { ...prev, hasPendingPhotos: false } : prev));
        }
      } catch {
        setResult((prev) => (prev ? { ...prev, hasPendingPhotos: false } : prev));
      } finally {
        window.clearTimeout(timeoutId);
        setIsLoadingPhotos(false);
      }
    })();

    return () => {
      window.clearTimeout(timeoutId);
      controller.abort();
    };
  }, [result?.orderNumber, result?.hasPendingPhotos, activeAuth]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const useToken =
      activeToken &&
      orderNumber.trim().toLowerCase() === initialOrderNumber.trim().toLowerCase() &&
      !phoneLast4.trim()
        ? activeToken
        : '';
    await runTrackingSearch({
      order: orderNumber,
      verifyCode: phoneLast4,
      token: useToken,
    });
  };

  const handleReset = () => {
    setOrderNumber('');
    setPhoneLast4('');
    setActiveToken('');
    setResult(null);
    setActiveAuth(null);
    setIsLoadingPhotos(false);
    setErrorMsg(null);
  };

  const activeVisual = result ? STATUS_VISUALS[result.status] || STATUS_VISUALS.pending : null;
  const ActiveStatusIcon = activeVisual?.icon || Package;

  return (
    <div className="min-h-screen bg-[#F1F5F9] text-[#0F172A] flex flex-col">
      {/* Top Executive Brand Bar */}
      <header className="bg-[#0F172A] text-white border-b border-slate-800">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-white flex items-center justify-center overflow-hidden p-0.5 shrink-0">
              <TotalEmblem className="w-full h-full" />
            </div>
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-semibold tracking-tight text-white truncate">
                ตรวจสอบสถานะพัสดุ
              </h1>
              <p className="text-[11px] text-slate-400 truncate">
                TOTAL Foods &amp; Beverage · รองรับทุกช่องทางการสั่งซื้อ
              </p>
            </div>
          </div>

          {onBackToLogin && (
            <button
              type="button"
              onClick={onBackToLogin}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer shrink-0 min-h-[40px]"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">เข้าสู่ระบบพนักงาน</span>
              <span className="sm:hidden">พนักงาน</span>
            </button>
          )}
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        {/* Search & Verification Card */}
        <section className="bg-white rounded-2xl border border-slate-200/80 shadow-[0_2px_4px_rgba(15,23,42,0.03),0_12px_28px_-16px_rgba(15,23,42,0.08)] p-5 sm:p-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-4 border-b border-slate-100">
            <div>
              <h2 className="text-base sm:text-lg font-semibold text-[#0F172A]">
                ค้นหาและยืนยันคำสั่งซื้อของคุณ
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                รองรับทั้ง Shopee, Lazada, TikTok, Facebook, LINE, Motocycle และ Pre-Order
              </p>
            </div>
            <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-700 shrink-0">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>ยืนยันด้วยเบอร์โทร 4 ตัวท้ายเพื่อความปลอดภัย</span>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="mt-4 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
            <div className="sm:col-span-6">
              <label
                htmlFor="track-order-number"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                เลขที่คำสั่งซื้อ (Order ID / Job ID)
              </label>
              <div className="relative">
                <Package className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="track-order-number"
                  type="text"
                  autoComplete="off"
                  value={orderNumber}
                  onChange={(e) => {
                    setOrderNumber(e.target.value);
                    if (activeToken) setActiveToken('');
                  }}
                  placeholder="เช่น 261207... หรือ ORD-... หรือ SM..."
                  className="w-full min-h-[46px] pl-10 pr-3.5 py-2.5 rounded-xl bg-[#F8FAFC] focus:bg-white border border-slate-200 text-sm text-[#0F172A] tabular-nums focus:ring-2 focus:ring-[#2563EB]/15 focus:border-[#2563EB] outline-none transition-all"
                />
              </div>
            </div>

            <div className="sm:col-span-3">
              <label
                htmlFor="track-phone-last4"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                เบอร์โทร 4 ตัวท้าย / รหัสไปรษณีย์
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={phoneInputRef}
                  id="track-phone-last4"
                  type="tel"
                  inputMode="numeric"
                  maxLength={5}
                  autoComplete="off"
                  value={phoneLast4}
                  onChange={(e) => {
                    setPhoneLast4(e.target.value.replace(/\D/g, '').slice(0, 5));
                    if (activeToken) setActiveToken('');
                  }}
                  placeholder={activeToken ? 'ยืนยันจากลิงก์แล้ว' : '4 หลัก (หรือปณ. 5 หลัก)'}
                  className="w-full min-h-[46px] pl-10 pr-3.5 py-2.5 rounded-xl bg-[#F8FAFC] focus:bg-white border border-slate-200 text-sm font-semibold tracking-wider text-[#0F172A] tabular-nums focus:ring-2 focus:ring-[#2563EB]/15 focus:border-[#2563EB] outline-none transition-all"
                />
              </div>
            </div>

            <div className="sm:col-span-3 flex gap-2">
              <button
                id="btn-track-submit"
                type="submit"
                disabled={isLoading}
                className="flex-1 min-h-[46px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer shadow-xs"
              >
                {isLoading ? (
                  <>
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin shrink-0" />
                    <span>กำลังค้นหา...</span>
                  </>
                ) : (
                  <>
                    <Search className="w-4 h-4 shrink-0" />
                    <span>ตรวจสอบสถานะ</span>
                  </>
                )}
              </button>
              {(result || orderNumber || phoneLast4) && (
                <button
                  type="button"
                  onClick={handleReset}
                  title="ล้างการค้นหา"
                  aria-label="ล้างการค้นหา"
                  className="min-h-[46px] min-w-[46px] inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-500 transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </form>

          {errorMsg && (
            <div
              role="alert"
              className="mt-4 p-3.5 rounded-xl bg-rose-50 border border-rose-200/80 text-rose-700 text-xs sm:text-sm flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="leading-relaxed">{safeString(errorMsg, 'ไม่สามารถตรวจสอบข้อมูลได้')}</div>
            </div>
          )}
        </section>

        {/* Empty Initial Helper State */}
        {!result && !errorMsg && !isLoading && (
          <section className="bg-white rounded-2xl border border-slate-200/70 p-6 sm:p-8 text-center">
            <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-600 flex items-center justify-center mx-auto mb-3">
              <Truck className="w-6 h-6" />
            </div>
            <h3 className="text-sm sm:text-base font-semibold text-[#0F172A]">
              กรอกเลขที่คำสั่งซื้อและเบอร์โทร 4 ตัวท้ายเพื่อติดตามสถานะ
            </h3>
            <p className="text-xs sm:text-sm text-slate-500 mt-1.5 max-w-lg mx-auto leading-relaxed">
              ระบบจะแสดงความคืบหน้าการจัดเตรียมสินค้า สายรถจัดส่ง และภาพถ่ายหลักฐานเมื่อส่งมอบสำเร็จ
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-xs text-slate-500">
              <span>Shopee · Lazada · TikTok</span>
              <span aria-hidden="true">·</span>
              <span>Facebook · LINE</span>
              <span aria-hidden="true">·</span>
              <span>เซลล์สายส่ง · Pre-Order</span>
            </div>
          </section>
        )}

        {/* Tracking Result Grid */}
        {result && activeVisual && (
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start animate-in fade-in duration-200">
            {/* Left Column: Status Summary + Timeline */}
            <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5 sm:p-6 space-y-6">
              {/* Current Status Header */}
              <div className="flex items-start justify-between gap-4 pb-5 border-b border-slate-100">
                <div className="flex items-start gap-3.5 min-w-0">
                  <div
                    className={`w-12 h-12 rounded-2xl ${activeVisual.accentBg} ${activeVisual.accentText} flex items-center justify-center shrink-0`}
                  >
                    <ActiveStatusIcon className="w-6 h-6" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
                      <span>{result.channelLabel}</span>
                      {result.updatedAtDisplay && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">อัปเดต {result.updatedAtDisplay}</span>
                        </>
                      )}
                    </div>
                    <h3 className={`text-lg sm:text-xl font-bold mt-0.5 ${activeVisual.accentText}`}>
                      {result.statusLabel}
                    </h3>
                    <p className="text-xs text-slate-600 mt-1 font-mono tabular-nums">
                      เลขที่คำสั่งซื้อ: <strong className="text-[#0F172A]">{result.orderNumber}</strong>
                    </p>
                  </div>
                </div>
              </div>

              {/* Delivery Timeline */}
              <div>
                <h4 className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-4">
                  ไทม์ไลน์สถานะการจัดส่ง
                </h4>
                <ol className="space-y-4">
                  {result.timeline.map((step, idx) => {
                    const isLast = idx === result.timeline.length - 1;
                    return (
                      <li key={step.key} className="relative flex gap-3.5">
                        {!isLast && (
                          <span
                            aria-hidden="true"
                            className={`absolute left-[11px] top-6 bottom-[-16px] w-[2px] ${
                              step.completed ? 'bg-emerald-500' : 'bg-slate-200'
                            }`}
                          />
                        )}
                        <div
                          className={`relative z-10 w-6 h-6 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${
                            step.completed
                              ? 'bg-emerald-600 text-white'
                              : step.active
                                ? result.status === 'cancelled'
                                  ? 'bg-rose-600 text-white'
                                  : result.status === 'deferred'
                                    ? 'bg-amber-500 text-white'
                                    : 'bg-[#2563EB] text-white ring-4 ring-blue-100'
                                : 'bg-slate-100 border border-slate-300 text-slate-400'
                          }`}
                        >
                          {step.completed ? (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          ) : step.active ? (
                            <div className="w-2 h-2 rounded-full bg-white" />
                          ) : (
                            <div className="w-1.5 h-1.5 rounded-full bg-slate-300" />
                          )}
                        </div>
                        <div className="flex-1 min-w-0 pb-1">
                          <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <p
                              className={`text-sm font-semibold ${
                                step.completed || step.active ? 'text-[#0F172A]' : 'text-slate-400'
                              }`}
                            >
                              {step.label}
                            </p>
                            {step.timestamp && (
                              <span className="text-xs text-slate-500 tabular-nums">
                                {step.timestamp}
                              </span>
                            )}
                          </div>
                          <p
                            className={`text-xs mt-0.5 leading-relaxed ${
                              step.completed || step.active ? 'text-slate-600' : 'text-slate-400'
                            }`}
                          >
                            {step.description}
                          </p>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </div>
            </div>

            {/* Right Column: Receiver Summary, Items, Driver & POD Photos */}
            <div className="lg:col-span-5 space-y-5">
              {/* Order & Delivery Metadata */}
              <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5 space-y-4">
                <h4 className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
                  ข้อมูลการจัดส่งและรายการสินค้า
                </h4>

                <dl className="space-y-3 text-xs sm:text-sm">
                  <div className="flex items-start gap-2.5">
                    <User className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <dt className="text-[11px] text-slate-400">ผู้รับสินค้า</dt>
                      <dd className="font-medium text-[#0F172A] break-words">
                        {result.customerDisplayName}
                      </dd>
                    </div>
                  </div>

                  <div className="flex items-start gap-2.5">
                    <MapPin className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <dt className="text-[11px] text-slate-400">พื้นที่ปลายทาง</dt>
                      <dd className="font-medium text-[#0F172A] break-words">
                        {result.destinationSummary}
                      </dd>
                    </div>
                  </div>

                  {(result.orderedAtDisplay || result.plannedDeliveryDisplay || result.deliveredAtDisplay) && (
                    <div className="flex items-start gap-2.5">
                      <Calendar className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                      <div className="min-w-0 space-y-1">
                        {result.orderedAtDisplay && (
                          <div>
                            <dt className="text-[11px] text-slate-400 inline">วันที่สั่งซื้อ: </dt>
                            <dd className="inline font-medium text-[#0F172A] tabular-nums">
                              {result.orderedAtDisplay}
                            </dd>
                          </div>
                        )}
                        {result.plannedDeliveryDisplay && (
                          <div>
                            <dt className="text-[11px] text-slate-400 inline">กำหนด/แผนจัดส่ง: </dt>
                            <dd className="inline font-medium text-[#0F172A] tabular-nums">
                              {result.plannedDeliveryDisplay}
                            </dd>
                          </div>
                        )}
                        {result.deliveredAtDisplay && result.status === 'completed' && (
                          <div>
                            <dt className="text-[11px] text-slate-400 inline">ส่งมอบเมื่อ: </dt>
                            <dd className="inline font-semibold text-emerald-700 tabular-nums">
                              {result.deliveredAtDisplay}
                            </dd>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {(result.routeDisplay || result.driverDisplay) && (
                    <div className="flex items-start gap-2.5">
                      <Truck className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <dt className="text-[11px] text-slate-400">ข้อมูลรถจัดส่ง</dt>
                        <dd className="font-medium text-[#0F172A] break-words">
                          {[result.routeDisplay, result.driverDisplay].filter(Boolean).join(' · ')}
                        </dd>
                      </div>
                    </div>
                  )}
                </dl>

                {/* Product List */}
                <div className="pt-3 border-t border-slate-100">
                  <div className="flex items-center justify-between text-xs text-slate-500 mb-2">
                    <span>รายการสินค้า</span>
                    <span className="font-semibold text-[#0F172A] tabular-nums">
                      รวม {result.totalQuantity.toLocaleString()} รายการ
                    </span>
                  </div>
                  <ul className="divide-y divide-slate-100">
                    {result.items.map((item, idx) => (
                      <li key={`${item.name}-${idx}`} className="py-2 flex items-start justify-between gap-3 text-xs sm:text-sm">
                        <div className="min-w-0">
                          <p className="font-medium text-[#0F172A] break-words">
                            {item.isFreebie ? `[ของแถม] ${item.name}` : item.name}
                          </p>
                          {item.sku && (
                            <p className="text-[11px] text-slate-400 font-mono mt-0.5">
                              SKU: {item.sku}
                            </p>
                          )}
                        </div>
                        <span className="font-semibold text-[#0F172A] tabular-nums shrink-0">
                          {item.quantity.toLocaleString()} {item.unit}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              {/* Delivery Proof Photos (Completed orders only; supports background lazy load) */}
              {(result.photos.length > 0 || isLoadingPhotos || result.hasPendingPhotos) && (
                <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
                      หลักฐานการจัดส่ง (POD)
                    </h4>
                    <span className="text-[11px] text-slate-400">
                      {isLoadingPhotos || result.hasPendingPhotos
                        ? 'กำลังโหลดภาพถ่าย...'
                        : 'กดที่รูปเพื่อขยาย'}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {result.photos.map((photo) => (
                      <PodPhotoCard key={photo.key} photo={photo} onZoom={setZoomedPhoto} />
                    ))}
                    {(isLoadingPhotos || result.hasPendingPhotos) && result.photos.length === 0 && (
                      <>
                        <div className="aspect-[4/3] w-full rounded-xl bg-slate-100 border border-slate-200/70 animate-pulse flex items-center justify-center">
                          <ImageIcon className="w-5 h-5 text-slate-300" />
                        </div>
                        <div className="aspect-[4/3] w-full rounded-xl bg-slate-100 border border-slate-200/70 animate-pulse flex items-center justify-center">
                          <ImageIcon className="w-5 h-5 text-slate-300" />
                        </div>
                      </>
                    )}
                  </div>
                </div>
              )}

              {/* Help Note */}
              <div className="flex items-center gap-2 px-1 text-xs text-slate-500">
                <Phone className="w-3.5 h-3.5 shrink-0" />
                <span>หากพบปัญหาการจัดส่ง กรุณาติดต่อแอดมินผ่านช่องทางที่ท่านสั่งซื้อพร้อมแจ้งเลขที่คำสั่งซื้อ</span>
              </div>
            </div>
          </section>
        )}
      </main>

      {/* Lightbox Modal for POD Photos */}
      {zoomedPhoto && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/85 flex items-center justify-center p-4"
          onClick={() => setZoomedPhoto(null)}
        >
          <div
            className="relative max-w-3xl w-full bg-slate-900 rounded-2xl overflow-hidden border border-slate-700/60"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800 text-white">
              <span className="text-sm font-medium">{zoomedPhoto.label}</span>
              <button
                type="button"
                onClick={() => setZoomedPhoto(null)}
                aria-label="ปิดภาพขยาย"
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="bg-black flex items-center justify-center max-h-[80vh]">
              <img
                src={zoomedPhoto.url}
                alt={zoomedPhoto.label}
                referrerPolicy="no-referrer"
                className="max-h-[78vh] w-auto object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export const PublicTrackingView: React.FC<PublicTrackingViewProps> = (props) => (
  <TrackingErrorBoundary onBackToLogin={props.onBackToLogin}>
    <PublicTrackingViewInner {...props} />
  </TrackingErrorBoundary>
);
