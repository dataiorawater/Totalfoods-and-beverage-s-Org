import React, { useState, useMemo, useEffect, useRef } from 'react';
import { getDataScope, getScopedTeamMembers } from '../services/permissions';
import {
  X,
  UserPlus,
  Phone,
  User,
  MapPin,
  Navigation,
  ExternalLink,
  Save,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import { StaffUser, Route, Customer } from '../types';
import { StorePhotoUploader } from './StorePhotoUploader';
import { getCachedPreUploadedUrl } from '../services/googleDrive';
import { doesRouteBelongToUser } from '../utils/callPlanUtils';
import { findCustomerDuplicates } from '../utils/customerDuplicateUtils';

interface NewCustomerModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser?: StaffUser;
  routes?: Route[];
  customers?: Customer[];
  onSaveCustomer: (customer: {
    name: string;
    phone: string;
    address: string;
    mapsUrl: string;
    routeName?: string;
    photoUrls?: string[];
    customerCode?: string;
    locationArea?: string;
    oneWayDistanceKm?: number;
  }) => Promise<boolean>;
  sheetsConnected: boolean;
}

export const NewCustomerModal: React.FC<NewCustomerModalProps> = ({
  isOpen,
  onClose,
  currentUser,
  routes = [],
  customers = [],
  onSaveCustomer,
  sheetsConnected,
}) => {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [routeName, setRouteName] = useState('');
  const [mapsUrl, setMapsUrl] = useState('');
  const [photoUrls, setPhotoUrls] = useState<string[]>([]);
  const [customerCode, setCustomerCode] = useState('');
  const [locationArea, setLocationArea] = useState('');
  const [oneWayDistanceInput, setOneWayDistanceInput] = useState('');

  const [isLocating, setIsLocating] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [confirmBranchDuplicate, setConfirmBranchDuplicate] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const salesScope = currentUser ? getDataScope(currentUser, 'sales') : 'all';
  const canViewAllRoutes = salesScope === 'all';

  const scopedRoutes = useMemo(() => {
    const filtered =
      salesScope === 'all'
        ? routes
        : salesScope === 'team' && currentUser
          ? (() => {
              const members = getScopedTeamMembers(currentUser, undefined, 'sales');
              return routes.filter((r) => members.some((m) => doesRouteBelongToUser(r, m)));
            })()
          : routes.filter((r) => doesRouteBelongToUser(r, currentUser));
    return [...filtered].sort((a, b) => {
      const idCmp = String(a.id || '').localeCompare(String(b.id || ''), undefined, {
        numeric: true,
        sensitivity: 'base',
      });
      if (idCmp !== 0) return idCmp;
      return String(a.name || '').localeCompare(String(b.name || ''), 'th');
    });
  }, [salesScope, routes, currentUser]);

  useEffect(() => {
    if (!canViewAllRoutes && routeName && !scopedRoutes.some((r) => (r.id || r.name) === routeName)) {
      setRouteName('');
    }
  }, [canViewAllRoutes, routeName, scopedRoutes]);

  // Function to capture GPS location and build Google Maps URL
  const handleCaptureGPS = (silent = false) => {
    if (!navigator.geolocation) {
      if (!silent) setErrorMsg('เบราว์เซอร์ของคุณไม่รองรับการจับพิกัด GPS');
      return;
    }

    setIsLocating(true);
    if (!silent) setErrorMsg(null);

    const onSuccess = (position: GeolocationPosition) => {
      const lat = position.coords.latitude;
      const lng = position.coords.longitude;
      const generatedUrl = `https://maps.google.com/?q=${lat.toFixed(6)},${lng.toFixed(6)}`;
      setMapsUrl((prev) => (silent && prev.trim() ? prev : generatedUrl));
      setIsLocating(false);
    };

    navigator.geolocation.getCurrentPosition(
      onSuccess,
      (err) => {
        if (err.code === err.TIMEOUT || err.code === err.POSITION_UNAVAILABLE) {
          navigator.geolocation.getCurrentPosition(
            onSuccess,
            (fallbackErr) => {
              console.warn('Geolocation fallback error:', fallbackErr);
              setIsLocating(false);
              if (!silent) {
                setErrorMsg('ไม่สามารถจับพิกัด GPS ได้ กรุณาเปิด Location หรือใส่ลิ้งก์ด้วยตนเอง');
              }
            },
            { enableHighAccuracy: false, timeout: 5000, maximumAge: 60000 }
          );
          return;
        }
        console.warn('Geolocation error:', err);
        setIsLocating(false);
        if (!silent) {
          setErrorMsg('ไม่สามารถจับพิกัด GPS ได้ กรุณาเปิด Location หรือใส่ลิ้งก์ด้วยตนเอง');
        }
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 20000 }
    );
  };

  // Auto-select sole route & silently pre-capture GPS on open
  useEffect(() => {
    if (!isOpen) return;
    setRouteName((prev) => {
      if (prev) return prev;
      const defaultRoute = scopedRoutes.length === 1 ? scopedRoutes[0] : undefined;
      return defaultRoute ? String(defaultRoute.id || defaultRoute.name) : '';
    });
    if (!mapsUrl.trim()) {
      handleCaptureGPS(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const duplicateCheck = useMemo(
    () => findCustomerDuplicates(customers, { name, phone }),
    [customers, name, phone]
  );

  useEffect(() => {
    setConfirmBranchDuplicate(false);
  }, [name, phone, isOpen]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current) return;
    setErrorMsg(null);
    setSuccessMsg(null);

    const cleanName = String(name || '').trim();
    const cleanPhone = String(phone || '').trim();
    const cleanRouteName = String(routeName || '').trim();
    const cleanAddress = String(address || '').trim();
    const cleanMapsUrl = String(mapsUrl || '').trim();

    if (!cleanName) {
      setErrorMsg('กรุณากรอกชื่อลูกค้า');
      return;
    }

    if (!cleanPhone) {
      setErrorMsg('กรุณากรอกเบอร์โทรศัพท์ลูกค้า');
      return;
    }

    if (duplicateCheck.hasExactDuplicate) {
      setErrorMsg(
        'พบลูกค้าชื่อและเบอร์โทรนี้ในระบบแล้ว ไม่สามารถเพิ่มซ้ำได้ กรุณาไปแก้ไขที่หน้าข้อมูลลูกค้าแทน'
      );
      return;
    }
    if (duplicateCheck.hasPartialDuplicate && !confirmBranchDuplicate) {
      setErrorMsg(
        'พบข้อมูลลูกค้าที่ชื่อหรือเบอร์โทรซ้ำกับในระบบ กรุณาติ๊กยืนยันว่าเป็นคนละสาขาก่อนบันทึก'
      );
      return;
    }

    if (!cleanRouteName) {
      setErrorMsg('กรุณาระบุสายการเข้าเยี่ยม');
      return;
    }
    if (!cleanAddress) {
      setErrorMsg('กรุณากรอกที่อยู่จัดส่ง');
      return;
    }
    if (!cleanMapsUrl) {
      setErrorMsg('กรุณากรอกลิ้งก์โลเคชั่น (Google Maps Link) หรือกดจับพิกัดปัจจุบัน');
      return;
    }
    if (photoUrls.length < 1) {
      setErrorMsg('กรุณาแนบรูปถ่ายร้านค้าอย่างน้อย 1 รูป (สูงสุด 3 รูป)');
      return;
    }

    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      // Reuse any Drive URLs that already finished pre-uploading; remaining photos upload in parallel in background
      const finalPhotoUrls = photoUrls
        .slice(0, 3)
        .map((url) => getCachedPreUploadedUrl(url) || url);

      const parsedOneWayKm = Number(String(oneWayDistanceInput || '').replace(/,/g, '').trim());
      const validOneWayKm =
        String(oneWayDistanceInput || '').trim() !== '' &&
        Number.isFinite(parsedOneWayKm) &&
        parsedOneWayKm >= 0
          ? Math.round(parsedOneWayKm * 100) / 100
          : undefined;

      const success = await onSaveCustomer({
        name: cleanName,
        phone: cleanPhone,
        address: cleanAddress,
        mapsUrl: cleanMapsUrl,
        routeName: cleanRouteName,
        photoUrls: finalPhotoUrls,
        customerCode: customerCode.trim() || undefined,
        locationArea: locationArea.trim() || undefined,
        oneWayDistanceKm: validOneWayKm,
      });

      if (success) {
        setName('');
        setPhone('');
        setAddress('');
        setRouteName('');
        setMapsUrl('');
        setPhotoUrls([]);
        setCustomerCode('');
        setLocationArea('');
        setOneWayDistanceInput('');
        setConfirmBranchDuplicate(false);
        setSuccessMsg(null);
        onClose();
      } else {
        setErrorMsg('ไม่สามารถบันทึกลง Google Sheets ได้ กรุณาตรวจสอบข้อมูลซ้ำหรือการเชื่อมต่อ');
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'เกิดข้อผิดพลาดในการบันทึกข้อมูลลูกค้า');
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/70 gpu-layer flex items-center justify-center p-3 sm:p-4">
      <div className="bg-white rounded-2xl max-w-lg w-full max-h-[92vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="bg-gradient-to-r from-blue-600 to-indigo-600 px-5 py-4 text-white flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-white/20 flex items-center justify-center">
              <UserPlus className="w-5 h-5 text-white" />
            </div>
            <div>
              <h3 className="font-bold text-base leading-tight">เพิ่มลูกค้าใหม่</h3>
              <p className="text-xs text-blue-100 mt-0.5">
                บันทึกประวัติลูกค้าลง Google Sheets (แท็บข้อมูลลูกค้า)
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-white/80 hover:text-white p-1 rounded-lg hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-5 space-y-4 overflow-y-auto">
          {/* Status Messages */}
          {errorMsg && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-500 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div className="p-3 bg-blue-50 border border-blue-200 rounded-xl text-xs text-blue-800 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-blue-600" />
              <span className="font-medium">{successMsg}</span>
            </div>
          )}

          {/* 1. Customer Name */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              ชื่อลูกค้า / ชื่อร้านค้า <span className="text-rose-500">*</span>
            </label>
            <div className="relative">
              <input
                type="text"
                required
                placeholder="เช่น ร้านกาแฟคอฟฟี่คอร์เนอร์ หรือ คุณสมศักดิ์"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all"
              />
              <User className="w-4 h-4 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
            </div>
          </div>

          {/* 2. Phone Number */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              เบอร์โทรศัพท์ <span className="text-rose-500">*</span>
            </label>
            <div className="relative">
              <input
                type="tel"
                required
                placeholder="เช่น 081-234-5678"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all"
              />
              <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
            </div>
          </div>

          {/* Strict Real-Time Duplicate Detection Banner */}
          {duplicateCheck.hasExactDuplicate && (() => {
            const exact = duplicateCheck.exactMatches[0];
            return (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl flex items-start gap-2 text-rose-800">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="text-xs font-bold">
                    พบข้อมูลลูกค้านี้ในระบบแล้ว (ชื่อร้านและเบอร์โทรซ้ำ)
                  </p>
                  <p className="text-[11px] text-rose-700 mt-0.5 leading-relaxed">
                    ไม่สามารถเพิ่มซ้ำได้: <span className="font-bold">{exact.name}</span>
                    {exact.phone ? ` • ${exact.phone}` : ''}
                    {exact.routeName ? ` • สาย ${exact.routeName}` : ''}
                  </p>
                </div>
              </div>
            );
          })()}

          {!duplicateCheck.hasExactDuplicate && duplicateCheck.hasPartialDuplicate && (() => {
            const partialItems = [
              ...duplicateCheck.nameOnlyMatches.map((c) => ({ customer: c, reason: 'ชื่อร้านซ้ำ' })),
              ...duplicateCheck.phoneOnlyMatches.map((c) => ({ customer: c, reason: 'เบอร์โทรซ้ำ' })),
            ];
            return (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl space-y-2">
                <div className="flex items-start gap-2 text-amber-900">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="text-xs font-bold">
                      พบข้อมูลลูกค้าที่อาจซ้ำกันในระบบ ({partialItems.length} รายการ)
                    </p>
                    <p className="text-[11px] text-amber-800/90 mt-0.5">
                      กรุณาตรวจสอบว่าไม่ใช่ลูกค้าเดิมก่อนบันทึก
                    </p>
                  </div>
                </div>
                <div className="space-y-1 max-h-28 overflow-y-auto">
                  {partialItems.slice(0, 3).map(({ customer: dup, reason }) => (
                    <div
                      key={`${dup.id}-${reason}`}
                      className="bg-white/90 border border-amber-200/80 rounded-lg px-2.5 py-1.5"
                    >
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[11px] font-bold text-slate-900 truncate">{dup.name}</span>
                        <span className="text-[10px] font-semibold text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded">
                          {reason}
                        </span>
                      </div>
                      <p className="text-[10px] text-slate-500 truncate mt-0.5">
                        {dup.phone || '-'}
                        {dup.routeName ? ` · สาย ${dup.routeName}` : ''}
                      </p>
                    </div>
                  ))}
                </div>
                <label className="flex items-start gap-2 pt-1 border-t border-amber-200/80 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={confirmBranchDuplicate}
                    onChange={(e) => setConfirmBranchDuplicate(e.target.checked)}
                    className="mt-0.5 w-3.5 h-3.5 rounded border-amber-400 text-blue-600 focus:ring-blue-500 cursor-pointer"
                  />
                  <span className="text-[11px] font-semibold text-amber-950 leading-snug">
                    ยืนยันว่าเป็นคนละสาขา / ต้องการบันทึกเป็นข้อมูลลูกค้าใหม่
                  </span>
                </label>
              </div>
            );
          })()}

          {/* Route */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              สายการเข้าเยี่ยม
            </label>
            <div className="relative">
              <select
                value={routeName}
                onChange={(e) => setRouteName(e.target.value)}
                className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all"
              >
                <option value="" disabled>
                  {scopedRoutes.length === 0
                    ? '-- ยังไม่มีสายการเข้าเยี่ยมที่กำหนดให้คุณ --'
                    : '-- โปรดระบุสาย --'}
                </option>
                {scopedRoutes.map((r, idx) => (
                  <option key={`${r.id || r.name}-${idx}`} value={r.id || r.name}>
                    {r.id ? `${r.id} - ` : ''}{r.name}{r.salesrepName ? ` • ${r.salesrepName}` : ''}
                  </option>
                ))}
              </select>
              <Navigation className="w-4 h-4 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
            </div>
            {!canViewAllRoutes && scopedRoutes.length === 0 && (
              <p className="text-[11px] text-amber-600 mt-1">
                ยังไม่มีสายการเข้าเยี่ยมที่ผูกกับบัญชีของคุณ กรุณาติดต่อผู้ดูแลระบบหรือผู้จัดการฝ่ายขาย
              </p>
            )}
          </div>

          {/* 3. Address */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              ที่อยู่จัดส่ง <span className="text-rose-500">*</span>
            </label>
            <div className="relative">
              <textarea
                rows={2}
                required
                placeholder="เลขที่ อาคาร ถนน ซอย ตำบล/แขวง อำเภอ/เขต จังหวัด และจุดสังเกต..."
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all"
              />
              <MapPin className="w-4 h-4 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
            </div>
          </div>

          {/* 3.5 Logistics Info for Partner Trip Fees */}
          <div className="p-3 bg-slate-50/80 border border-slate-200 rounded-xl space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-800">
                รหัสลูกค้าและระยะทางขาเดียว (ไม่บังคับ)
              </span>
              {(() => {
                const km = Number(String(oneWayDistanceInput || '').replace(/,/g, '').trim());
                return String(oneWayDistanceInput || '').trim() !== '' && Number.isFinite(km) && km > 0 ? (
                  <span className="text-[11px] font-semibold text-blue-700 tabular-nums">
                    ไป-กลับ {(km * 2).toLocaleString('en-US', { maximumFractionDigits: 2 })} กม.
                  </span>
                ) : null;
              })()}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                type="text"
                placeholder="รหัสลูกค้า (เช่น พส0101)"
                value={customerCode}
                onChange={(e) => setCustomerCode(e.target.value)}
                className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 font-mono"
              />
              <input
                type="text"
                placeholder="สถานที่/เขต (เช่น ประเวศ)"
                value={locationArea}
                onChange={(e) => setLocationArea(e.target.value)}
                className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              />
              <input
                type="number"
                min={0}
                step="0.1"
                placeholder="ระยะทางขาเดียว (กม.)"
                value={oneWayDistanceInput}
                onChange={(e) => setOneWayDistanceInput(e.target.value)}
                className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 text-right font-mono tabular-nums"
              />
            </div>
          </div>

          {/* 4. Maps / Location Link */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-bold text-slate-700">
                ลิ้งก์โลเคชั่น (Google Maps Link) <span className="text-rose-500">*</span>
              </label>
              <button
                type="button"
                onClick={() => handleCaptureGPS(false)}
                disabled={isLocating}
                className="text-[11px] font-semibold text-blue-700 hover:text-blue-900 bg-blue-50 hover:bg-blue-100 border border-blue-200 px-2 py-0.5 rounded-lg flex items-center gap-1 transition-colors cursor-pointer"
              >
                <Navigation className={`w-3 h-3 ${isLocating ? 'animate-spin' : ''}`} />
                <span>{isLocating ? 'กำลังค้นหาพิกัด...' : 'จับพิกัดปัจจุบัน (GPS)'}</span>
              </button>
            </div>
            <div className="relative">
              <input
                type="url"
                required
                placeholder="เช่น https://maps.app.goo.gl/... หรือ https://maps.google.com/?q=..."
                value={mapsUrl}
                onChange={(e) => setMapsUrl(e.target.value)}
                className="w-full pl-9 pr-16 py-2 text-xs bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all"
              />
              <BrandLogo brand="google-maps" className="w-4 h-4 text-[#4285F4] absolute left-3 top-2.5 pointer-events-none" />

              {mapsUrl && (
                <a
                  href={mapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="absolute right-2 top-1.5 px-2 py-1 text-[10px] font-medium text-blue-700 bg-blue-100/80 hover:bg-blue-200 rounded-md flex items-center gap-1"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span>ทดสอบ</span>
                </a>
              )}
            </div>
            <p className="text-[11px] text-slate-500 mt-1">
              สามารถวางลิ้งก์จาก Google Maps หรือกดปุ่ม &quot;จับพิกัดปัจจุบัน&quot; เพื่อสร้างลิ้งก์อัตโนมัติ
            </p>
          </div>

          {/* 5. Store Photos (3 photos, min 1 required, stored in Google Drive) */}
          <StorePhotoUploader
            photos={photoUrls}
            onChange={setPhotoUrls}
            storeName={name}
            maxPhotos={3}
            minPhotos={1}
            disabled={isSubmitting}
            sheetsConnected={sheetsConnected}
          />

          {/* Sheets Integration Notice */}
          <div className="p-3 bg-blue-50/70 border border-blue-200/80 rounded-xl text-xs text-blue-900 flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="font-semibold">บันทึกลงระบบทันที</p>
              <p className="text-[11px] text-blue-800">
                ข้อมูลทั้งหมดและรูปถ่ายร้านค้าจะถูกบันทึกในระบบและแท็บ <strong>ข้อมูลลูกค้า (Customers)</strong>
              </p>
            </div>
          </div>

          {/* Actions */}
          <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-200/80">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-800 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={
                isSubmitting ||
                duplicateCheck.hasExactDuplicate ||
                (duplicateCheck.hasPartialDuplicate && !confirmBranchDuplicate)
              }
              className="inline-flex items-center gap-2 px-5 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed rounded-xl shadow-md shadow-blue-600/20 transition-all cursor-pointer"
            >
              {isSubmitting ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>กำลังบันทึกลง Sheets...</span>
                </>
              ) : (
                <>
                  <BrandLogo brand="google-sheets" className="w-4 h-4 shrink-0" />
                  <span>บันทึกลง Google Sheets</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
