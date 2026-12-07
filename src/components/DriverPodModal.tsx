import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Clock,
  Image as ImageIcon,
  Loader2,
  MapPin,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import {
  FleetVehicle,
  OnlineDeliveryPodRecord,
  OnlineDeliveryPodStatus,
  Product,
  SheetsConfig,
  StaffUser,
} from '../types';
import {
  resolveDomainSpreadsheetId,
  updateOnlinePlanRowsInSheet,
  upsertOnlineDeliveryPodToSheet,
} from '../services/googleSheets';
import {
  DEFAULT_ONLINE_SPREADSHEET_ID,
  syncDriverPodToCompletedJobsSheet,
} from '../services/onlineDeliverySheet';
import {
  DEFAULT_ONLINE_PHOTO_FOLDER_ID,
  getDriveImageDisplayUrl,
  uploadOnlineDeliveryPhotoToDrive,
} from '../services/googleDrive';
import {
  OnlineDeliveryStatus,
  OnlineGroupedOrder,
  OnlineOrderRawRow,
} from '../utils/onlineOrderCsv';
import { compressImageFile } from '../utils/geoUtils';
import { stampDeferredReasonSellerNote } from '../utils/carryoverUtils';
import {
  DriverProductSkuLookupIndex,
  buildDriverProductSkuLookup,
  resolveDriverProductDisplayInfo,
} from '../utils/driverProductMatch';

type PhotoSlotKey = 'product' | 'receipt' | 'location';

interface PhotoDraftState {
  product: string;
  receipt: string;
  location: string;
}

const DEFERRED_QUICK_REASONS = [
  'ติดต่อลูกค้าไม่ได้',
  'ไม่มีผู้รับหน้างาน',
  'ลูกค้าขอเลื่อนวันส่ง',
  'นอกเวลาทำการ / ปิดทำการ',
  'ที่อยู่ไม่ชัดเจน / หาไม่พบ',
];

const CANCELLED_QUICK_REASONS = [
  'ลูกค้าปฏิเสธรับสินค้า',
  'ลูกค้าขอยกเลิกออเดอร์',
  'สินค้าชำรุดระหว่างขนส่ง',
];

function normalizeMatchToken(raw?: string | null): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function getBangkokDateTimeDisplays(date = new Date()): {
  iso: string;
  dateDisplay: string;
  timeDisplay: string;
} {
  const utc = date.getTime() + date.getTimezoneOffset() * 60000;
  const bkk = new Date(utc + 7 * 3600000);
  const dd = String(bkk.getDate()).padStart(2, '0');
  const mm = String(bkk.getMonth() + 1).padStart(2, '0');
  const yyyy = bkk.getFullYear();
  const hh = String(bkk.getHours()).padStart(2, '0');
  const min = String(bkk.getMinutes()).padStart(2, '0');
  const sec = String(bkk.getSeconds()).padStart(2, '0');
  return {
    iso: date.toISOString(),
    dateDisplay: `${dd}/${mm}/${yyyy}`,
    timeDisplay: `${hh}:${min}:${sec}`,
  };
}

function computeWaterSizeBreakdown(
  order: OnlineGroupedOrder,
  productLookup?: DriverProductSkuLookupIndex
): {
  qty350ml: number;
  qty600ml: number;
  qty1500ml: number;
  totalPacks: number;
  skuSummary: string;
  itemsSummary: string;
} {
  let qty350ml = 0;
  let qty600ml = 0;
  let qty1500ml = 0;
  const skuSet: string[] = [];
  const itemParts: string[] = [];

  for (const it of order.items) {
    const skuUpper = String(it.sku || '').trim().toUpperCase();
    const resolvedDisplayName = productLookup
      ? resolveDriverProductDisplayInfo(it.sku, it.productName, productLookup).displayName
      : String(it.productName || '').trim();
    const nameLower = resolvedDisplayName.toLowerCase();
    if (skuUpper && !skuSet.includes(skuUpper)) skuSet.push(skuUpper);
    itemParts.push(
      `${resolvedDisplayName || skuUpper} ×${it.quantity}${!it.isNonWater && it.totalPacks > 0 ? ` (${it.totalPacks} แพค)` : ''}`
    );

    if (it.isNonWater || it.totalPacks <= 0) continue;

    if (
      skuUpper.startsWith('IORA013') ||
      nameLower.includes('คละ 3') ||
      nameLower.includes('3 ไซส์') ||
      nameLower.includes('คละขนาด')
    ) {
      const third = Math.floor(it.totalPacks / 3);
      const rem = it.totalPacks - third * 3;
      qty350ml += third;
      qty600ml += third + rem;
      qty1500ml += third;
    } else if (skuUpper.startsWith('IORA001') || nameLower.includes('350')) {
      qty350ml += it.totalPacks;
    } else if (skuUpper.startsWith('IORA009') || nameLower.includes('1500') || nameLower.includes('1.5')) {
      qty1500ml += it.totalPacks;
    } else if (skuUpper.startsWith('IORA005') || nameLower.includes('600')) {
      qty600ml += it.totalPacks;
    } else {
      qty600ml += it.totalPacks;
    }
  }

  return {
    qty350ml,
    qty600ml,
    qty1500ml,
    totalPacks: qty350ml + qty600ml + qty1500ml || order.totalPacks,
    skuSummary: skuSet.join(', '),
    itemsSummary: itemParts.join(' | '),
  };
}

function resolvePreviewImageSrc(rawUrl: string): string {
  if (!rawUrl) return '';
  if (rawUrl.startsWith('data:')) return rawUrl;
  return getDriveImageDisplayUrl(rawUrl, 800) || rawUrl;
}

export interface DriverPodModalProps {
  order: OnlineGroupedOrder;
  planDate: string;
  existingPod?: OnlineDeliveryPodRecord;
  needsTaxInvoice?: boolean;
  allPlanRows: OnlineOrderRawRow[];
  currentUser: StaffUser;
  fleetVehicles: FleetVehicle[];
  products?: Product[];
  sheetsConfig: SheetsConfig;
  canSubmit: boolean;
  onClose: () => void;
  onSubmitted: (savedPod: OnlineDeliveryPodRecord, newStatus: OnlineDeliveryPodStatus) => void;
  onShowToast?: (type: 'success' | 'error' | 'info', title: string, message?: string) => void;
  onPreviewPhoto?: (src: string) => void;
}

export const DriverPodModal: React.FC<DriverPodModalProps> = ({
  order,
  planDate,
  existingPod,
  needsTaxInvoice,
  allPlanRows,
  currentUser,
  fleetVehicles,
  products = [],
  sheetsConfig,
  canSubmit,
  onClose,
  onSubmitted,
  onShowToast,
  onPreviewPhoto,
}) => {
  const [podStatus, setPodStatus] = useState<OnlineDeliveryPodStatus>(
    existingPod?.status || 'completed'
  );
  const [driverNote, setDriverNote] = useState<string>(existingPod?.driverNote || '');
  const [photoDrafts, setPhotoDrafts] = useState<PhotoDraftState>({
    product: existingPod?.photoProductUrl || '',
    receipt: existingPod?.photoReceiptUrl || '',
    location: existingPod?.photoLocationUrl || '',
  });
  const [gpsCoords, setGpsCoords] = useState<{ lat: number; lng: number; accuracy?: number } | null>(
    existingPod?.latitude !== undefined && existingPod?.longitude !== undefined
      ? { lat: existingPod.latitude, lng: existingPod.longitude }
      : null
  );
  const [isCapturingGps, setIsCapturingGps] = useState<boolean>(false);
  const [gpsError, setGpsError] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [submitStepLabel, setSubmitStepLabel] = useState<string>('');

  const cameraInputRefs = useRef<Record<PhotoSlotKey, HTMLInputElement | null>>({
    product: null,
    receipt: null,
    location: null,
  });
  const galleryInputRefs = useRef<Record<PhotoSlotKey, HTMLInputElement | null>>({
    product: null,
    receipt: null,
    location: null,
  });

  const captureCurrentGps = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsError('อุปกรณ์นี้ไม่รองรับการดึงพิกัด GPS');
      return;
    }
    setIsCapturingGps(true);
    setGpsError('');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsCoords({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
          accuracy: Math.round(pos.coords.accuracy || 0),
        });
        setIsCapturingGps(false);
      },
      (err) => {
        setIsCapturingGps(false);
        if (err.code === 1) {
          setGpsError('ไม่ได้อนุญาตสิทธิ์ตำแหน่ง GPS (ยังสามารถบันทึกส่งงานได้ปกติ)');
        } else {
          setGpsError('ดึงพิกัด GPS ไม่สำเร็จ กดลองใหม่อีกครั้งหรือบันทึกต่อได้');
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 }
    );
  }, []);

  useEffect(() => {
    if (existingPod?.latitude === undefined || existingPod?.longitude === undefined) {
      captureCurrentGps();
    }
  }, [existingPod?.latitude, existingPod?.longitude, captureCurrentGps]);

  const handleSelectPhoto = async (slot: PhotoSlotKey, file?: File | null) => {
    if (!file) return;
    try {
      const compressed = await compressImageFile(file, 1080, 1080, 0.72);
      setPhotoDrafts((prev) => ({ ...prev, [slot]: compressed }));
    } catch {
      onShowToast?.('error', 'อ่านไฟล์รูปไม่สำเร็จ', 'กรุณาลองถ่ายรูปหรือเลือกรูปใหม่อีกครั้ง');
    }
  };

  const resolveOrderDriverMeta = () => {
    const assigned = String(order.assignedDriver || '').trim();
    const target = normalizeMatchToken(assigned);
    const nameTok = normalizeMatchToken(currentUser.name);

    const matchedVehicle = fleetVehicles.find((v) => {
      const plate = normalizeMatchToken(v.plateNumber);
      const drv = normalizeMatchToken(v.driverName);
      return (
        (target && plate && (target === plate || target.includes(plate))) ||
        (target && drv && (target === drv || target.includes(drv))) ||
        (nameTok && drv && (drv === nameTok || drv.includes(nameTok)))
      );
    });

    const vehiclePlate = matchedVehicle?.plateNumber || assigned;
    const driverName = matchedVehicle?.driverName || assigned || currentUser.name;
    const driverPhone = matchedVehicle?.driverPhone || '';
    return { vehiclePlate, driverName, driverPhone };
  };

  const handleSubmitPod = async () => {
    if (!canSubmit) {
      onShowToast?.('error', 'ไม่มีสิทธิ์บันทึกผลจัดส่ง', 'บัญชีนี้ได้รับสิทธิ์ดูข้อมูลอย่างเดียว');
      return;
    }

    const hasAnyPhoto = Boolean(photoDrafts.product || photoDrafts.receipt || photoDrafts.location);
    if (podStatus === 'completed' && !hasAnyPhoto) {
      onShowToast?.(
        'error',
        'กรุณาถ่ายรูปยืนยันอย่างน้อย 1 รูป',
        'ถ่ายรูปสินค้า รูปใบส่งของ หรือรูปหน้างานก่อนกดยืนยันจัดส่งสำเร็จ'
      );
      return;
    }
    if ((podStatus === 'deferred' || podStatus === 'cancelled') && !driverNote.trim()) {
      onShowToast?.(
        'error',
        'กรุณาระบุสาเหตุ / หมายเหตุ',
        'เลือกสาเหตุด่วนหรือพิมพ์หมายเหตุเพื่อให้แอดมินและแผนจัดส่งติดตามต่อได้'
      );
      return;
    }

    setIsSubmitting(true);
    const { vehiclePlate, driverName, driverPhone } = resolveOrderDriverMeta();

    try {
      const uploadedUrls: PhotoDraftState = { ...photoDrafts };
      const slots: Array<{ key: PhotoSlotKey; label: string }> = [
        { key: 'product', label: 'รูปสินค้า' },
        { key: 'receipt', label: 'รูปใบส่งของ' },
        { key: 'location', label: 'รูปหน้างาน' },
      ];

      for (const s of slots) {
        const val = photoDrafts[s.key];
        if (val && val.startsWith('data:')) {
          setSubmitStepLabel(`กำลังอัปโหลด${s.label}ขึ้น Google Drive...`);
          const uploadRes = await uploadOnlineDeliveryPhotoToDrive(val, {
            orderNumber: order.orderNumber,
            planDate,
            slot: s.key,
            driverName,
            customFolderId: sheetsConfig?.onlinePhotoFolderId || DEFAULT_ONLINE_PHOTO_FOLDER_ID,
          });
          uploadedUrls[s.key] = uploadRes.webViewLink || uploadRes.thumbnailUrl;
        }
      }

      const nowMeta = getBangkokDateTimeDisplays(new Date());
      const productLookup = buildDriverProductSkuLookup(products);
      const waterBreakdown = computeWaterSizeBreakdown(order, productLookup);
      const needsTax = Boolean(needsTaxInvoice || order.noteFlags?.needsTaxInvoice);

      const statusLabel =
        podStatus === 'completed'
          ? 'จัดส่งสำเร็จ'
          : podStatus === 'cancelled'
          ? 'ยกเลิก'
          : 'เลื่อนส่ง';

      const locationText = gpsCoords
        ? `${gpsCoords.lat}, ${gpsCoords.lng}`
        : existingPod?.locationText || '';

      const customerNoteParts = [
        order.buyerNote,
        order.sellerNote ? `[ร้าน] ${order.sellerNote}` : '',
        needsTax ? '[ขอใบกำกับภาษี]' : '',
      ].filter(Boolean);

      let newPod: OnlineDeliveryPodRecord = {
        id: existingPod?.id || `POD-${planDate.replace(/-/g, '')}-${order.orderNumber}`,
        planDate,
        orderNumber: order.orderNumber,
        orderGroupKey: order.orderGroupKey,
        platform: order.platform || 'ออนไลน์',
        recipientName: order.recipientName,
        phone: order.phone,
        address: order.address,
        district: order.city || order.postalCode,
        postalCode: order.postalCode,
        skuSummary: waterBreakdown.skuSummary,
        qty350ml: waterBreakdown.qty350ml,
        qty600ml: waterBreakdown.qty600ml,
        qty1500ml: waterBreakdown.qty1500ml,
        totalPacks: waterBreakdown.totalPacks,
        itemsSummary: waterBreakdown.itemsSummary,
        customerNote: customerNoteParts.join(' | '),
        needsTaxInvoice: needsTax,
        driverId: currentUser.id,
        driverUsername: currentUser.username || '',
        driverName,
        driverPhone,
        vehiclePlate,
        assignedRoute: order.assignedRoute || '',
        status: podStatus,
        statusLabel,
        driverNote: driverNote.trim(),
        photoProductUrl: uploadedUrls.product,
        photoReceiptUrl: uploadedUrls.receipt,
        photoLocationUrl: uploadedUrls.location,
        latitude: gpsCoords?.lat ?? existingPod?.latitude,
        longitude: gpsCoords?.lng ?? existingPod?.longitude,
        locationText,
        deliveredAt: nowMeta.iso,
        deliveredDateDisplay: nowMeta.dateDisplay,
        deliveredTimeDisplay: nowMeta.timeDisplay,
        syncedCompletedJobs: false,
        updatedAt: nowMeta.iso,
        sheetsRowIndex: existingPod?.sheetsRowIndex,
      };

      let completedJobsSyncWarning = '';
      if (podStatus === 'completed') {
        setSubmitStepLabel('กำลังส่งข้อมูลเข้าเมนู ข้อมูลการจัดส่ง (Completed_Jobs)...');
        const cjRes = await syncDriverPodToCompletedJobsSheet(newPod, {
          spreadsheetId: sheetsConfig?.onlineSpreadsheetId || DEFAULT_ONLINE_SPREADSHEET_ID,
          gasUrl: sheetsConfig?.gasUrl,
        });
        if (cjRes.success) {
          newPod = { ...newPod, syncedCompletedJobs: true };
        } else {
          completedJobsSyncWarning = cjRes.error || 'ซิงก์ Completed_Jobs ไม่สำเร็จ';
        }
      }

      const onlineOpsSpreadsheetId = resolveDomainSpreadsheetId(sheetsConfig, 'onlineOps');
      if (onlineOpsSpreadsheetId) {
        setSubmitStepLabel('กำลังบันทึกหลักฐานลงฐานข้อมูล OnlineDeliveryPOD...');
        newPod = await upsertOnlineDeliveryPodToSheet(onlineOpsSpreadsheetId, newPod);
      }

      const targetKey = order.orderNumber.trim().toUpperCase();
      const matchingPlanRows = allPlanRows
        .filter(
          (r) =>
            r.planDate === planDate &&
            String(r.orderNumber || '').trim().toUpperCase() === targetKey
        )
        .map((r) => ({
          ...r,
          deliveryStatus: podStatus as OnlineDeliveryStatus,
          sellerNote:
            podStatus === 'deferred' && driverNote.trim()
              ? stampDeferredReasonSellerNote(r.sellerNote, driverNote.trim())
              : r.sellerNote,
        }));

      if (onlineOpsSpreadsheetId && matchingPlanRows.length > 0) {
        setSubmitStepLabel('กำลังอัปเดตสถานะในแผนงานจัดส่งออนไลน์...');
        await updateOnlinePlanRowsInSheet(onlineOpsSpreadsheetId, matchingPlanRows);
      }

      if (completedJobsSyncWarning) {
        onShowToast?.(
          'info',
          `บันทึก ${statusLabel} ลงระบบแล้ว (รอซิงก์ Completed_Jobs)`,
          `บันทึกหลักฐานลง OnlineDeliveryPOD สำเร็จแล้ว แต่ซิงก์ Completed_Jobs ไม่สำเร็จ: ${completedJobsSyncWarning}`
        );
      } else if (podStatus === 'completed') {
        onShowToast?.(
          'success',
          'บันทึกจัดส่งสำเร็จเรียบร้อย',
          'อัปเดตแผนจัดส่ง บันทึกรูปหลักฐาน และส่งเข้าหน้า "ข้อมูลการจัดส่ง" เรียบร้อยแล้ว'
        );
      } else {
        onShowToast?.(
          'success',
          `บันทึกสถานะ "${statusLabel}" เรียบร้อย`,
          'บันทึกหลักฐานและหมายเหตุลงระบบเพื่อให้แอดมินติดตามต่อแล้ว'
        );
      }

      onSubmitted(newPod, podStatus);
    } catch (err: any) {
      onShowToast?.(
        'error',
        'บันทึกผลการจัดส่งไม่สำเร็จ',
        err?.message || 'กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่อีกครั้ง'
      );
    } finally {
      setIsSubmitting(false);
      setSubmitStepLabel('');
    }
  };

  return (
    <div
      className="fixed inset-0 z-[1200] bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="บันทึกผลการจัดส่ง"
    >
      <div className="bg-white w-full sm:max-w-xl max-h-[92vh] rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden">
        <div className="sm:hidden pt-2.5 pb-1 flex justify-center">
          <div className="w-10 h-1.5 rounded-full bg-slate-300" />
        </div>

        <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-base font-extrabold text-slate-900 truncate">
              บันทึกผลการจัดส่ง (POD)
            </h2>
            <p className="text-xs text-slate-500 truncate mt-0.5">
              <span className="font-mono font-semibold text-blue-700">{order.orderNumber}</span> ·{' '}
              {order.recipientName} ({order.totalPacks} แพค)
            </p>
          </div>
          <button
            type="button"
            onClick={() => !isSubmitting && onClose()}
            disabled={isSubmitting}
            aria-label="ปิดหน้าต่าง"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {/* 1. Status Selector */}
          <div className="space-y-2">
            <label className="text-xs font-bold text-slate-700">สถานะการจัดส่ง</label>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  {
                    value: 'completed' as OnlineDeliveryPodStatus,
                    label: 'จัดส่งสำเร็จ',
                    icon: CheckCircle2,
                    activeClass: 'bg-emerald-600 text-white border-emerald-600 shadow-sm',
                    idleClass: 'bg-white text-slate-700 border-slate-200 hover:bg-emerald-50',
                  },
                  {
                    value: 'deferred' as OnlineDeliveryPodStatus,
                    label: 'เลื่อนส่ง',
                    icon: Clock,
                    activeClass: 'bg-amber-600 text-white border-amber-600 shadow-sm',
                    idleClass: 'bg-white text-slate-700 border-slate-200 hover:bg-amber-50',
                  },
                  {
                    value: 'cancelled' as OnlineDeliveryPodStatus,
                    label: 'ยกเลิก/ตีกลับ',
                    icon: XCircle,
                    activeClass: 'bg-rose-600 text-white border-rose-600 shadow-sm',
                    idleClass: 'bg-white text-slate-700 border-slate-200 hover:bg-rose-50',
                  },
                ]
              ).map((opt) => {
                const Icon = opt.icon;
                const active = podStatus === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setPodStatus(opt.value)}
                    className={`min-h-[48px] px-2 py-2.5 rounded-xl border text-xs sm:text-sm font-bold flex flex-col sm:flex-row items-center justify-center gap-1.5 transition-all cursor-pointer ${
                      active ? opt.activeClass : opt.idleClass
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
            {podStatus === 'completed' && (
              <p className="text-[11px] text-emerald-700">
                เมื่อบันทึก "จัดส่งสำเร็จ" ระบบจะส่งข้อมูลและรูปถ่ายเข้าเมนู ข้อมูลการจัดส่ง (Completed_Jobs) อัตโนมัติ
              </p>
            )}
          </div>

          {/* 2. 3 Photo Upload Slots */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-bold text-slate-700">
                รูปถ่ายยืนยันการจัดส่ง (อัปโหลดเข้า Google Drive อัตโนมัติ)
              </label>
              <span className="text-[11px] text-slate-500">
                {podStatus === 'completed' ? 'อย่างน้อย 1 รูป' : 'แนบเพิ่มได้'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {(
                [
                  { key: 'product' as PhotoSlotKey, title: 'รูปสินค้า', hint: 'น้ำดื่มที่จัดส่ง' },
                  {
                    key: 'receipt' as PhotoSlotKey,
                    title: 'รูปใบส่งของ',
                    hint: 'ใบปะหน้า / ใบกำกับภาษี',
                  },
                  { key: 'location' as PhotoSlotKey, title: 'รูปหน้างาน', hint: 'หน้าบ้าน / จุดวาง' },
                ]
              ).map((slot) => {
                const currentVal = photoDrafts[slot.key];
                const previewSrc = resolvePreviewImageSrc(currentVal);
                return (
                  <div
                    key={slot.key}
                    className="rounded-2xl border border-slate-200 bg-slate-50/70 p-2.5 flex flex-col gap-2"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <div>
                        <p className="text-xs font-bold text-slate-800">{slot.title}</p>
                        <p className="text-[10px] text-slate-500">{slot.hint}</p>
                      </div>
                      {currentVal && (
                        <button
                          type="button"
                          onClick={() => setPhotoDrafts((prev) => ({ ...prev, [slot.key]: '' }))}
                          aria-label={`ลบ${slot.title}`}
                          className="w-8 h-8 rounded-lg flex items-center justify-center text-rose-500 hover:bg-rose-50 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    {previewSrc ? (
                      <button
                        type="button"
                        onClick={() => onPreviewPhoto?.(previewSrc)}
                        className="relative aspect-[4/3] w-full rounded-xl overflow-hidden border border-slate-200 bg-white cursor-pointer"
                      >
                        <img src={previewSrc} alt={slot.title} className="w-full h-full object-cover" />
                        <span className="absolute bottom-1 right-1 px-2 py-0.5 rounded-md bg-slate-900/75 text-white text-[10px] font-semibold">
                          {currentVal.startsWith('data:') ? 'พร้อมอัปโหลด' : 'บันทึกแล้ว'}
                        </span>
                      </button>
                    ) : (
                      <div className="aspect-[4/3] w-full rounded-xl border border-dashed border-slate-300 bg-white flex flex-col items-center justify-center gap-1 text-slate-400">
                        <ImageIcon className="w-6 h-6" />
                        <span className="text-[11px]">ยังไม่มีรูป</span>
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => cameraInputRefs.current[slot.key]?.click()}
                        className="min-h-[40px] inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold cursor-pointer"
                      >
                        <Camera className="w-3.5 h-3.5" />
                        <span>ถ่ายรูป</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => galleryInputRefs.current[slot.key]?.click()}
                        className="min-h-[40px] inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-bold cursor-pointer"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>คลังรูป</span>
                      </button>
                    </div>

                    <input
                      ref={(el) => {
                        cameraInputRefs.current[slot.key] = el;
                      }}
                      type="file"
                      accept="image/*"
                      capture="environment"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        handleSelectPhoto(slot.key, f);
                        e.target.value = '';
                      }}
                    />
                    <input
                      ref={(el) => {
                        galleryInputRefs.current[slot.key] = el;
                      }}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        handleSelectPhoto(slot.key, f);
                        e.target.value = '';
                      }}
                    />
                  </div>
                );
              })}
            </div>
          </div>

          {/* 3. Auto GPS Coordinates */}
          <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <MapPin className="w-4 h-4 text-blue-600 shrink-0" />
                พิกัด GPS จุดจัดส่ง
              </p>
              {isCapturingGps ? (
                <p className="text-xs text-blue-600 mt-0.5 flex items-center gap-1.5">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  กำลังจับพิกัดตำแหน่งปัจจุบัน...
                </p>
              ) : gpsCoords ? (
                <p className="text-xs font-mono text-emerald-700 mt-0.5">
                  {gpsCoords.lat}, {gpsCoords.lng}
                  {gpsCoords.accuracy ? ` (±${gpsCoords.accuracy} ม.)` : ''}
                </p>
              ) : (
                <p className="text-xs text-slate-500 mt-0.5">
                  {gpsError || 'ยังไม่มีพิกัด GPS'}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={captureCurrentGps}
              disabled={isCapturingGps}
              className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 shrink-0 cursor-pointer"
            >
              จับพิกัดใหม่
            </button>
          </div>

          {/* 4. Driver Note */}
          <div className="space-y-2">
            <label htmlFor="shared-driver-pod-note" className="text-xs font-bold text-slate-700">
              หมายเหตุคนขับ{' '}
              {podStatus !== 'completed' && (
                <span className="text-rose-600 font-semibold">(จำเป็นเมื่อเลื่อนส่ง/ยกเลิก)</span>
              )}
            </label>

            {podStatus !== 'completed' && (
              <div className="flex flex-wrap gap-1.5">
                {(podStatus === 'deferred' ? DEFERRED_QUICK_REASONS : CANCELLED_QUICK_REASONS).map(
                  (reason) => (
                    <button
                      key={reason}
                      type="button"
                      onClick={() => setDriverNote(reason)}
                      className={`min-h-[36px] px-3 py-1 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                        driverNote === reason
                          ? 'bg-amber-600 text-white border-amber-600'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {reason}
                    </button>
                  )
                )}
              </div>
            )}

            <textarea
              id="shared-driver-pod-note"
              rows={3}
              value={driverNote}
              onChange={(e) => setDriverNote(e.target.value)}
              placeholder={
                podStatus === 'completed'
                  ? 'เช่น ฝาก รปภ. / วางหน้าบ้านตามลูกค้าแจ้ง (ไม่บังคับ)'
                  : 'ระบุรายละเอียดเพิ่มเติม เช่น โทร 3 ครั้งไม่รับสาย / นัดส่งวันพรุ่งนี้...'
              }
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
            />
          </div>
        </div>

        {/* Sticky Bottom CTA */}
        <div className="px-5 py-3.5 border-t border-slate-100 bg-white shrink-0 space-y-2">
          {isSubmitting && submitStepLabel && (
            <p className="text-xs font-semibold text-blue-700 text-center flex items-center justify-center gap-1.5">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>{submitStepLabel}</span>
            </p>
          )}
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => !isSubmitting && onClose()}
              disabled={isSubmitting}
              className="min-h-[48px] px-4 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-sm font-bold cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="button"
              onClick={handleSubmitPod}
              disabled={isSubmitting}
              className={`flex-1 min-h-[48px] px-4 py-2.5 rounded-xl text-white text-sm font-extrabold flex items-center justify-center gap-2 shadow-md transition-all cursor-pointer disabled:opacity-60 ${
                podStatus === 'completed'
                  ? 'bg-emerald-600 hover:bg-emerald-700 shadow-emerald-600/20'
                  : podStatus === 'deferred'
                  ? 'bg-amber-600 hover:bg-amber-700 shadow-amber-600/20'
                  : 'bg-rose-600 hover:bg-rose-700 shadow-rose-600/20'
              }`}
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>กำลังบันทึก...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  <span>
                    {podStatus === 'completed'
                      ? 'ยืนยันจัดส่งสำเร็จ'
                      : podStatus === 'deferred'
                      ? 'บันทึกเลื่อนส่ง'
                      : 'บันทึกยกเลิก / ตีกลับ'}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
