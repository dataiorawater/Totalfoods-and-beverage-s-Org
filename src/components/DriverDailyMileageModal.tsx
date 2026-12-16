import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Gauge,
  Image as ImageIcon,
  Loader2,
  RotateCcw,
  Sparkles,
  Truck,
  X,
} from 'lucide-react';
import type { FleetVehicle } from '../types';
import { compressImageFile, stampDeliveryPhotoWatermark } from '../utils/geoUtils';
import { readOdometerFromImage } from '../services/geminiOcr';
import { parseMileageNumber } from '../utils/driverMileageUtils';

export interface DriverMileageSubmitPayload {
  mileage: string;
  mileageNum: number;
  photoDataUrl: string;
  vehiclePlate: string;
}

interface DriverDailyMileageModalProps {
  isOpen: boolean;
  mode: 'start' | 'end';
  /** When true, user cannot dismiss modal without completing required photo + mileage */
  mandatory: boolean;
  shiftDate: string;
  shiftDateThaiLabel: string;
  driverName: string;
  fleetVehicles: FleetVehicle[];
  defaultVehiclePlate: string;
  /** Recorded start mileage when mode === 'end' */
  startMileage?: string;
  /** Shift delivery summary counts when mode === 'end' */
  shiftStats?: {
    completed: number;
    deferred: number;
    cancelled: number;
    pending: number;
    totalStops: number;
  };
  isSubmitting: boolean;
  onSubmit: (payload: DriverMileageSubmitPayload) => Promise<void>;
  onClose?: () => void;
}

export const DriverDailyMileageModal: React.FC<DriverDailyMileageModalProps> = ({
  isOpen,
  mode,
  mandatory,
  shiftDate,
  shiftDateThaiLabel,
  driverName,
  fleetVehicles,
  defaultVehiclePlate,
  startMileage = '',
  shiftStats,
  isSubmitting,
  onSubmit,
  onClose,
}) => {
  const [selectedPlate, setSelectedPlate] = useState<string>(defaultVehiclePlate);
  const [customPlate, setCustomPlate] = useState<string>('');
  const [mileageInput, setMileageInput] = useState<string>('');
  const [photoDataUrl, setPhotoDataUrl] = useState<string>('');
  const [isProcessingPhoto, setIsProcessingPhoto] = useState<boolean>(false);
  const [isScanningOcr, setIsScanningOcr] = useState<boolean>(false);
  const [ocrStatusText, setOcrStatusText] = useState<string>('');
  const [validationError, setValidationError] = useState<string>('');
  const [softWarningMessage, setSoftWarningMessage] = useState<string>('');
  const [confirmedSoftWarning, setConfirmedSoftWarning] = useState<boolean>(false);

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  const activeVehicles = useMemo(() => {
    const active = fleetVehicles.filter((v) => v.status !== 'inactive');
    return active.length > 0 ? active : fleetVehicles;
  }, [fleetVehicles]);

  const effectivePlate = useMemo(() => {
    if (selectedPlate === '__custom__') return customPlate.trim();
    return selectedPlate.trim();
  }, [selectedPlate, customPlate]);

  const matchedVehicle = useMemo(() => {
    const clean = effectivePlate.toLowerCase();
    if (!clean) return null;
    return (
      fleetVehicles.find((v) => String(v.plateNumber || '').trim().toLowerCase() === clean) || null
    );
  }, [fleetVehicles, effectivePlate]);

  // Reset form fields whenever modal opens or switches mode
  useEffect(() => {
    if (!isOpen) return;
    const hasMatchInList = activeVehicles.some(
      (v) => v.plateNumber.trim().toLowerCase() === defaultVehiclePlate.trim().toLowerCase()
    );
    if (defaultVehiclePlate && hasMatchInList) {
      const exact = activeVehicles.find(
        (v) => v.plateNumber.trim().toLowerCase() === defaultVehiclePlate.trim().toLowerCase()
      );
      setSelectedPlate(exact?.plateNumber || defaultVehiclePlate);
      setCustomPlate('');
    } else if (defaultVehiclePlate) {
      setSelectedPlate('__custom__');
      setCustomPlate(defaultVehiclePlate);
    } else if (activeVehicles.length > 0) {
      setSelectedPlate(activeVehicles[0].plateNumber);
      setCustomPlate('');
    } else {
      setSelectedPlate('__custom__');
      setCustomPlate('');
    }
    setMileageInput('');
    setPhotoDataUrl('');
    setOcrStatusText('');
    setValidationError('');
    setSoftWarningMessage('');
    setConfirmedSoftWarning(false);
    setIsProcessingPhoto(false);
    setIsScanningOcr(false);
  }, [isOpen, mode, shiftDate, defaultVehiclePlate, activeVehicles]);

  // Lock background scroll while open
  useEffect(() => {
    if (!isOpen || typeof document === 'undefined') return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const startMileageNum = parseMileageNumber(startMileage);
  const enteredMileageNum = parseMileageNumber(mileageInput);
  const computedDistanceKm =
    mode === 'end' && startMileageNum > 0 && enteredMileageNum >= startMileageNum
      ? enteredMileageNum - startMileageNum
      : null;

  const lastFleetMileage = matchedVehicle?.currentMileage || 0;

  const handlePhotoSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setValidationError('');
    setSoftWarningMessage('');
    setConfirmedSoftWarning(false);
    setIsProcessingPhoto(true);
    setOcrStatusText('');

    try {
      const compressed = await compressImageFile(file, 1080, 1080, 0.78);
      const now = new Date();
      const dateDisplay = now.toLocaleDateString('th-TH', {
        timeZone: 'Asia/Bangkok',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      });
      const timeDisplay = now.toLocaleTimeString('th-TH', {
        timeZone: 'Asia/Bangkok',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      });
      const stamped = await stampDeliveryPhotoWatermark(compressed, {
        dateDisplay,
        timeDisplay,
        slotLabel: mode === 'start' ? 'ไมล์ไป' : 'ไมล์กลับ',
        orderNumber: effectivePlate || shiftDate,
        locationName: [driverName, effectivePlate].filter(Boolean).join(' · '),
        quality: 0.78,
      }).catch(() => compressed);

      setPhotoDataUrl(stamped);
      setIsProcessingPhoto(false);

      // Run AI odometer OCR asynchronously (never blocks manual input)
      setIsScanningOcr(true);
      setOcrStatusText('กำลังอ่านตัวเลขไมล์จากรูปหน้าปัด...');
      try {
        const ocr = await readOdometerFromImage(compressed, mode);
        if (ocr.success && ocr.mileage && ocr.mileage > 0) {
          setMileageInput((prev) => (prev.trim() ? prev : String(Math.round(ocr.mileage!))));
          setOcrStatusText(
            `AI อ่านได้ ${Math.round(ocr.mileage).toLocaleString()} กม. (กรุณาตรวจสอบก่อนยืนยัน)`
          );
        } else {
          setOcrStatusText('กรุณากรอกตัวเลขไมล์ให้ตรงกับรูปหน้าปัด');
        }
      } catch {
        setOcrStatusText('กรุณากรอกตัวเลขไมล์ให้ตรงกับรูปหน้าปัด');
      } finally {
        setIsScanningOcr(false);
      }
    } catch (err: any) {
      setIsProcessingPhoto(false);
      setValidationError(err?.message || 'ไม่สามารถอ่านไฟล์รูปภาพได้ กรุณาถ่ายใหม่อีกครั้ง');
    }
  };

  const handleMileageInputChange = (raw: string) => {
    const digitsOnly = raw.replace(/[^0-9]/g, '').slice(0, 7);
    setMileageInput(digitsOnly);
    setValidationError('');
    setSoftWarningMessage('');
    setConfirmedSoftWarning(false);
  };

  const handleConfirmSubmit = async () => {
    if (isSubmitting || isProcessingPhoto) return;

    if (!photoDataUrl) {
      setValidationError(
        mode === 'start'
          ? 'กรุณาถ่ายรูปหน้าปัดเลขไมล์ไปก่อนยืนยัน'
          : 'กรุณาถ่ายรูปหน้าปัดเลขไมล์กลับก่อนปิดงาน'
      );
      return;
    }

    if (!enteredMileageNum || enteredMileageNum <= 0) {
      setValidationError('กรุณากรอกตัวเลขไมล์ให้ถูกต้อง (มากกว่า 0)');
      return;
    }

    if (mode === 'end' && startMileageNum > 0 && enteredMileageNum < startMileageNum) {
      setValidationError(
        `เลขไมล์กลับ (${enteredMileageNum.toLocaleString()} กม.) ต้องไม่น้อยกว่าเลขไมล์ไป (${startMileageNum.toLocaleString()} กม.)`
      );
      return;
    }

    // Soft sanity checks (confirm once to catch typos without blocking genuine edge cases)
    if (!confirmedSoftWarning) {
      if (mode === 'start' && lastFleetMileage > 0 && enteredMileageNum < lastFleetMileage) {
        setSoftWarningMessage(
          `เลขไมล์ที่กรอก (${enteredMileageNum.toLocaleString()} กม.) ต่ำกว่าเลขไมล์ล่าสุดของรถ (${lastFleetMileage.toLocaleString()} กม.) กรุณาตรวจสอบตัวเลขอีกครั้ง หรือกดยืนยันซ้ำหากถูกต้อง`
        );
        setConfirmedSoftWarning(true);
        return;
      }
      if (mode === 'end' && computedDistanceKm !== null && computedDistanceKm > 800) {
        setSoftWarningMessage(
          `ระยะทางวันนี้คำนวณได้ ${computedDistanceKm.toLocaleString()} กม. (เกิน 800 กม.) กรุณาตรวจสอบว่ากรอกหลักครบถ้วนหรือไม่ หรือกดยืนยันซ้ำหากถูกต้อง`
        );
        setConfirmedSoftWarning(true);
        return;
      }
    }

    setValidationError('');
    await onSubmit({
      mileage: String(enteredMileageNum),
      mileageNum: enteredMileageNum,
      photoDataUrl,
      vehiclePlate: effectivePlate,
    });
  };

  const isStart = mode === 'start';
  const canSubmitNow = Boolean(photoDataUrl) && enteredMileageNum > 0 && !isProcessingPhoto && !isSubmitting;

  return (
    <div
      className="fixed inset-0 z-[105] bg-slate-900/70 backdrop-blur-xs flex items-end sm:items-center justify-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="driver-daily-mileage-modal-title"
      onClick={(e) => {
        if (!mandatory && onClose && e.target === e.currentTarget && !isSubmitting) {
          onClose();
        }
      }}
    >
      <div className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl border border-slate-200 max-h-[92vh] flex flex-col overflow-hidden animate-in fade-in slide-in-from-bottom-4 duration-200">
        {/* Mobile Sheet Grab Handle */}
        <div className="sm:hidden pt-2.5 pb-1 flex justify-center shrink-0">
          <div className="w-10 h-1.5 rounded-full bg-slate-300" />
        </div>

        {/* Header */}
        <div className="px-5 pt-3 sm:pt-5 pb-4 border-b border-slate-100 flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-start gap-3 min-w-0">
            <div
              className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${
                isStart
                  ? 'bg-blue-600 text-white'
                  : 'bg-emerald-600 text-white'
              }`}
            >
              <Gauge className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="driver-daily-mileage-modal-title"
                className="text-base sm:text-lg font-bold text-slate-900 leading-snug"
              >
                {isStart ? 'บันทึกเลขไมล์ไป (เริ่มงานวันนี้)' : 'บันทึกเลขไมล์กลับ (ปิดงานประจำวัน)'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                รอบวันที่ {shiftDateThaiLabel} · รีเซ็ตทุก 05:00 น. · {driverName}
              </p>
            </div>
          </div>

          {!mandatory && onClose && (
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              aria-label="ปิดหน้าต่าง"
              className="min-w-[44px] min-h-[44px] -mr-2 -mt-1 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {/* End-Mode Shift Summary & Pending Warning */}
          {!isStart && shiftStats && (
            <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3.5 py-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 tabular-nums">
                <span className="font-semibold text-slate-800">สรุปงานรอบวันนี้</span>
                <span>
                  สำเร็จ <strong className="text-emerald-700">{shiftStats.completed}</strong> · เลื่อน{' '}
                  <strong className="text-amber-700">{shiftStats.deferred}</strong> · ยกเลิก{' '}
                  <strong className="text-rose-700">{shiftStats.cancelled}</strong>
                </span>
              </div>
              {shiftStats.pending > 0 && (
                <div className="flex items-start gap-2 pt-2 border-t border-slate-200/80 text-xs text-amber-800">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <span>
                    ยังมีจุดรอส่งคงเหลือ <strong>{shiftStats.pending} จุด</strong> — หากต้องการปิดงานก่อน
                    สามารถบันทึกเลขไมล์กลับได้เลย
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Vehicle Selector (editable on Start, displayed clearly on End) */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-700 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5">
                <Truck className="w-3.5 h-3.5 text-slate-500" />
                ทะเบียนรถที่ใช้งานวันนี้
              </span>
              {lastFleetMileage > 0 && (
                <span className="text-[11px] font-medium text-slate-500 tabular-nums">
                  ไมล์ล่าสุดในระบบ: {lastFleetMileage.toLocaleString()} กม.
                </span>
              )}
            </label>

            {isStart ? (
              <div className="space-y-2">
                <select
                  value={selectedPlate}
                  onChange={(e) => setSelectedPlate(e.target.value)}
                  disabled={isSubmitting}
                  aria-label="เลือกทะเบียนรถ"
                  className="w-full h-11 px-3 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                >
                  {activeVehicles.map((v) => (
                    <option key={v.id} value={v.plateNumber}>
                      {v.plateNumber}
                      {v.driverName ? ` · ${v.driverName}` : ''}
                      {v.currentMileage ? ` (${v.currentMileage.toLocaleString()} กม.)` : ''}
                    </option>
                  ))}
                  <option value="__custom__">ระบุทะเบียนรถอื่นเอง...</option>
                </select>
                {selectedPlate === '__custom__' && (
                  <input
                    type="text"
                    value={customPlate}
                    onChange={(e) => setCustomPlate(e.target.value)}
                    placeholder="เช่น ฒห 1234 กทม."
                    disabled={isSubmitting}
                    className="w-full h-11 px-3 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                )}
              </div>
            ) : (
              <div className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200/80 text-sm">
                <span className="font-bold text-slate-900">{effectivePlate || 'ไม่ระบุทะเบียน'}</span>
                {startMileageNum > 0 && (
                  <span className="text-xs font-semibold text-slate-600 tabular-nums">
                    ไมล์ไป: <strong className="text-slate-900">{startMileageNum.toLocaleString()} กม.</strong>
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Mandatory Odometer Photo Section */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-700">
                1. ถ่ายรูปหน้าปัดเลขไมล์ <span className="text-rose-600">*บังคับ</span>
              </span>
              {photoDataUrl && (
                <button
                  type="button"
                  onClick={() => cameraInputRef.current?.click()}
                  disabled={isSubmitting || isProcessingPhoto}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:text-blue-800 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>ถ่ายใหม่</span>
                </button>
              )}
            </div>

            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handlePhotoSelected}
              className="hidden"
            />
            <input
              ref={galleryInputRef}
              type="file"
              accept="image/*"
              onChange={handlePhotoSelected}
              className="hidden"
            />

            {!photoDataUrl ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => cameraInputRef.current?.click()}
                  disabled={isSubmitting || isProcessingPhoto}
                  className={`min-h-[56px] px-4 py-3.5 rounded-2xl border-2 border-dashed flex items-center justify-center gap-2.5 text-sm font-bold transition-all active:scale-[0.99] cursor-pointer ${
                    isStart
                      ? 'border-blue-300 bg-blue-50/70 hover:bg-blue-50 text-blue-800'
                      : 'border-emerald-300 bg-emerald-50/70 hover:bg-emerald-50 text-emerald-800'
                  }`}
                >
                  {isProcessingPhoto ? (
                    <Loader2 className="w-5 h-5 animate-spin shrink-0" />
                  ) : (
                    <Camera className="w-5 h-5 shrink-0" />
                  )}
                  <span>{isProcessingPhoto ? 'กำลังเตรียมรูปภาพ...' : 'เปิดกล้องถ่ายหน้าปัดไมล์'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => galleryInputRef.current?.click()}
                  disabled={isSubmitting || isProcessingPhoto}
                  className="min-h-[48px] px-4 py-3 rounded-2xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold flex items-center justify-center gap-2 transition-all active:scale-[0.99] cursor-pointer"
                >
                  <ImageIcon className="w-4 h-4 text-slate-500 shrink-0" />
                  <span>เลือกรูปจากเครื่อง</span>
                </button>
              </div>
            ) : (
              <div className="relative rounded-2xl overflow-hidden border border-slate-200 bg-slate-950">
                <img
                  src={photoDataUrl}
                  alt={isStart ? 'รูปถ่ายหน้าปัดเลขไมล์ไป' : 'รูปถ่ายหน้าปัดเลขไมล์กลับ'}
                  referrerPolicy="no-referrer"
                  className="w-full max-h-52 object-contain mx-auto"
                />
                <div className="px-3 py-2 bg-slate-900/90 text-white flex items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 text-emerald-300 font-semibold">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    แนบรูปหน้าปัดเรียบร้อยแล้ว
                  </span>
                  <button
                    type="button"
                    onClick={() => galleryInputRef.current?.click()}
                    disabled={isSubmitting}
                    className="text-slate-300 hover:text-white underline cursor-pointer"
                  >
                    เปลี่ยนรูป
                  </button>
                </div>
              </div>
            )}

            {(isScanningOcr || ocrStatusText) && (
              <div className="flex items-center gap-2 text-xs text-slate-600 px-1">
                {isScanningOcr ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600 shrink-0" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                )}
                <span className="tabular-nums">{ocrStatusText}</span>
              </div>
            )}
          </div>

          {/* Numeric Odometer Input */}
          <div className="space-y-1.5">
            <label
              htmlFor="driver-daily-mileage-input"
              className="text-xs font-bold text-slate-700 block"
            >
              2. กรอกตัวเลขไมล์{isStart ? 'ไป' : 'กลับ'} <span className="text-rose-600">*บังคับ</span>
            </label>
            <div className="relative flex items-center">
              <input
                id="driver-daily-mileage-input"
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                value={mileageInput}
                onChange={(e) => handleMileageInputChange(e.target.value)}
                placeholder={
                  isStart
                    ? lastFleetMileage > 0
                      ? `เช่น ${lastFleetMileage}`
                      : 'กรอกเลขไมล์หน้าปัด เช่น 125480'
                    : startMileageNum > 0
                    ? `มากกว่าหรือเท่ากับ ${startMileageNum}`
                    : 'กรอกเลขไมล์กลับ เช่น 125620'
                }
                disabled={isSubmitting}
                className="w-full h-14 pl-4 pr-14 rounded-2xl border border-slate-300 bg-white text-2xl font-bold text-slate-900 tabular-nums tracking-wide focus:outline-none focus:ring-2 focus:ring-blue-500/25 focus:border-blue-600"
              />
              <span className="absolute right-4 text-sm font-bold text-slate-400 pointer-events-none">
                กม.
              </span>
            </div>

            {/* Live Trip Distance Calculation (End Mode) */}
            {!isStart && startMileageNum > 0 && enteredMileageNum > 0 && (
              <div
                className={`flex items-center justify-between px-3.5 py-2.5 rounded-xl text-xs font-bold tabular-nums ${
                  enteredMileageNum >= startMileageNum
                    ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                    : 'bg-rose-50 border border-rose-200 text-rose-800'
                }`}
              >
                <span>ระยะทางวิ่งรวมวันนี้</span>
                <span className="text-sm">
                  {enteredMileageNum >= startMileageNum
                    ? `${(enteredMileageNum - startMileageNum).toLocaleString()} กม.`
                    : `ต่ำกว่าไมล์ไป ${(startMileageNum - enteredMileageNum).toLocaleString()} กม.`}
                </span>
              </div>
            )}
          </div>

          {/* Validation Error */}
          {validationError && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 flex items-start gap-2 text-xs font-semibold text-rose-800">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{validationError}</span>
            </div>
          )}

          {/* Soft Warning (Double-Check Confirmation) */}
          {softWarningMessage && (
            <div className="rounded-xl bg-amber-50 border border-amber-300 px-3.5 py-2.5 flex items-start gap-2 text-xs font-semibold text-amber-900">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>{softWarningMessage}</span>
            </div>
          )}
        </div>

        {/* Sticky Bottom CTA in Thumb Zone */}
        <div className="px-5 py-3.5 border-t border-slate-100 bg-white flex flex-col sm:flex-row gap-2 shrink-0">
          {!mandatory && onClose && (
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="sm:w-28 min-h-[48px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-sm font-bold cursor-pointer transition-colors whitespace-nowrap"
            >
              ยกเลิก
            </button>
          )}
          <button
            type="button"
            onClick={handleConfirmSubmit}
            disabled={!canSubmitNow}
            className={`flex-1 min-h-[48px] px-5 rounded-xl text-white text-sm font-bold flex items-center justify-center gap-2 transition-all active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap shadow-sm ${
              isStart
                ? 'bg-blue-600 hover:bg-blue-700 shadow-blue-600/20'
                : 'bg-emerald-600 hover:bg-emerald-700 shadow-emerald-600/20'
            }`}
          >
            {isSubmitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                <span>กำลังอัปโหลดรูปและบันทึก...</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>
                  {confirmedSoftWarning
                    ? isStart
                      ? 'ยืนยันตัวเลขถูกต้อง และเริ่มงาน'
                      : 'ยืนยันตัวเลขถูกต้อง และปิดงาน'
                    : isStart
                    ? 'ยืนยันเลขไมล์ไป และเริ่มจัดส่ง'
                    : 'ยืนยันเลขไมล์กลับ และปิดงาน'}
                </span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
