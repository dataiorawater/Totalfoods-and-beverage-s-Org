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
  Order,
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
  resolveOnlineDeliveryPhotoUrl,
  resolvePaymentProofPhotoUrl,
} from '../services/googleDrive';
import {
  DriverPaymentCollectionDraft,
  extractSalesOrderPaymentHint,
  recordDriverPodPaymentOutcome,
} from '../services/salesReceivablesService';
import { DriverPaymentCollectionSection } from './DriverPaymentCollectionSection';
import { publishNotificationToSupabase } from '../services/notificationService';
import { buildOnlinePodNotificationPayload } from '../utils/realtimeNotifications';
import {
  OnlineDeliveryStatus,
  OnlineGroupedOrder,
  OnlineOrderRawRow,
  getNextWorkingDayMonSat,
} from '../utils/onlineOrderCsv';
import {
  compressImageFile,
  reverseGeocodeThaiCoords,
  stampDeliveryPhotoWatermark,
} from '../utils/geoUtils';
import { stampCarryoverSellerNote } from '../utils/carryoverUtils';
import {
  DriverProductSkuLookupIndex,
  buildDriverProductSkuLookup,
  resolveDriverProductDisplayInfo,
} from '../utils/driverProductMatch';
import { normalizeMatchToken } from '../utils/commonHelpers';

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
  orders?: Order[];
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
  orders = [],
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
  const [photoUploadState, setPhotoUploadState] = useState<
    Record<PhotoSlotKey, 'idle' | 'uploading' | 'done'>
  >({
    product: existingPod?.photoProductUrl ? 'done' : 'idle',
    receipt: existingPod?.photoReceiptUrl ? 'done' : 'idle',
    location: existingPod?.photoLocationUrl ? 'done' : 'idle',
  });
  const [gpsCoords, setGpsCoords] = useState<{ lat: number; lng: number; accuracy?: number } | null>(
    existingPod?.latitude !== undefined && existingPod?.longitude !== undefined
      ? { lat: existingPod.latitude, lng: existingPod.longitude }
      : null
  );
  const [gpsLocationName, setGpsLocationName] = useState<string>('');
  const gpsCoordsRef = useRef<{ lat: number; lng: number; accuracy?: number } | null>(
    existingPod?.latitude !== undefined && existingPod?.longitude !== undefined
      ? { lat: existingPod.latitude, lng: existingPod.longitude }
      : null
  );
  const gpsLocationNameRef = useRef<string>('');
  const rawPhotoDraftsRef = useRef<PhotoDraftState>({ product: '', receipt: '', location: '' });
  const [isCapturingGps, setIsCapturingGps] = useState<boolean>(false);
  const [gpsError, setGpsError] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [submitStepLabel, setSubmitStepLabel] = useState<string>('');
  const paymentHint = React.useMemo(
    () => extractSalesOrderPaymentHint(order, orders),
    [order, orders]
  );
  const [paymentDraft, setPaymentDraft] = useState<DriverPaymentCollectionDraft>(() => ({
    choice:
      existingPod?.paymentCollectionStatus === 'collected' ||
      existingPod?.paymentCollectionStatus === 'unpaid'
        ? existingPod.paymentCollectionStatus
        : '',
    method: existingPod?.paymentCollectedMethod || paymentHint.defaultMethod,
    collectedAmountInput:
      existingPod?.paymentCollectedAmount !== undefined && existingPod.paymentCollectedAmount > 0
        ? String(existingPod.paymentCollectedAmount)
        : paymentHint.expectedAmount > 0
        ? String(paymentHint.expectedAmount)
        : '',
    proofPhotoUrl: existingPod?.paymentProofPhotoUrl || '',
    unpaidReason: existingPod?.paymentUnpaidReason || '',
    note: '',
  }));
  const [paymentProofUploadState, setPaymentProofUploadState] = useState<
    'idle' | 'uploading' | 'done' | 'error'
  >(existingPod?.paymentProofPhotoUrl ? 'done' : 'idle');
  const rawPaymentProofPhotoRef = useRef<string>('');

  const POD_SLOT_LABELS: Record<PhotoSlotKey, string> = {
    receipt: 'รูปใบส่งของ',
    product: 'รูปสินค้า',
    location: 'รูปสถานที่',
  };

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

  const restampCapturedPreviews = useCallback(
    async (coords: { lat: number; lng: number } | null, locName: string) => {
      const nowMeta = getBangkokDateTimeDisplays(new Date());
      const slots: PhotoSlotKey[] = ['receipt', 'product', 'location'];
      const updates: Partial<PhotoDraftState> = {};
      await Promise.all(
        slots.map(async (slot) => {
          const raw = rawPhotoDraftsRef.current[slot];
          if (!raw || !raw.startsWith('data:image')) return;
          updates[slot] = await stampDeliveryPhotoWatermark(raw, {
            dateDisplay: nowMeta.dateDisplay,
            timeDisplay: nowMeta.timeDisplay,
            latitude: coords?.lat,
            longitude: coords?.lng,
            locationName: locName,
            orderNumber: order.orderNumber,
            slotLabel: POD_SLOT_LABELS[slot],
            quality: 0.72,
          });
        })
      );
      if (Object.keys(updates).length > 0) {
        setPhotoDrafts((prev) => ({ ...prev, ...updates }));
      }
    },
    [order.orderNumber]
  );

  const captureCurrentGps = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsError('อุปกรณ์นี้ไม่รองรับการดึงพิกัด GPS');
      return;
    }
    setIsCapturingGps(true);
    setGpsError('');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const nextCoords = {
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
          accuracy: Math.round(pos.coords.accuracy || 0),
        };
        gpsCoordsRef.current = nextCoords;
        setGpsCoords(nextCoords);
        setIsCapturingGps(false);
        void restampCapturedPreviews(nextCoords, gpsLocationNameRef.current);
        void reverseGeocodeThaiCoords(nextCoords.lat, nextCoords.lng, 2500).then((label) => {
          if (!label) return;
          gpsLocationNameRef.current = label;
          setGpsLocationName(label);
          void restampCapturedPreviews(nextCoords, label);
        });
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
  }, [restampCapturedPreviews]);

  useEffect(() => {
    if (existingPod?.latitude === undefined || existingPod?.longitude === undefined) {
      captureCurrentGps();
    } else {
      void reverseGeocodeThaiCoords(existingPod.latitude, existingPod.longitude, 2500).then((label) => {
        if (label) {
          gpsLocationNameRef.current = label;
          setGpsLocationName(label);
        }
      });
    }
  }, [existingPod?.latitude, existingPod?.longitude, captureCurrentGps]);

  const handleSelectPhoto = async (slot: PhotoSlotKey, file?: File | null) => {
    if (!file) return;
    try {
      const compressedRaw = await compressImageFile(file, 960, 960, 0.76);
      rawPhotoDraftsRef.current[slot] = compressedRaw;
      const nowMeta = getBangkokDateTimeDisplays(new Date());
      const currentCoords = gpsCoordsRef.current;
      const stampedPreview = await stampDeliveryPhotoWatermark(compressedRaw, {
        dateDisplay: nowMeta.dateDisplay,
        timeDisplay: nowMeta.timeDisplay,
        latitude: currentCoords?.lat,
        longitude: currentCoords?.lng,
        locationName: gpsLocationNameRef.current,
        orderNumber: order.orderNumber,
        slotLabel: POD_SLOT_LABELS[slot],
        quality: 0.72,
      });
      setPhotoDrafts((prev) => ({ ...prev, [slot]: stampedPreview }));
      setPhotoUploadState((prev) => ({ ...prev, [slot]: 'idle' }));
    } catch {
      onShowToast?.('error', 'อ่านไฟล์รูปไม่สำเร็จ', 'กรุณาลองถ่ายรูปหรือเลือกรูปใหม่อีกครั้ง');
    }
  };

  const handleSelectPaymentProofPhoto = async (file?: File | null) => {
    if (!file) return;
    try {
      const compressedRaw = await compressImageFile(file, 960, 960, 0.78);
      rawPaymentProofPhotoRef.current = compressedRaw;
      const nowMeta = getBangkokDateTimeDisplays(new Date());
      const currentCoords = gpsCoordsRef.current;
      const stampedPreview = await stampDeliveryPhotoWatermark(compressedRaw, {
        dateDisplay: nowMeta.dateDisplay,
        timeDisplay: nowMeta.timeDisplay,
        latitude: currentCoords?.lat,
        longitude: currentCoords?.lng,
        locationName: gpsLocationNameRef.current,
        orderNumber: order.orderNumber,
        slotLabel: paymentDraft.method === 'transfer' ? 'หลักฐานโอนเงิน' : 'หลักฐานรับเงินสด',
        quality: 0.74,
      });
      setPaymentDraft((prev) => ({ ...prev, proofPhotoUrl: stampedPreview }));
      setPaymentProofUploadState('idle');
    } catch {
      onShowToast?.('error', 'อ่านไฟล์รูปหลักฐานไม่สำเร็จ', 'กรุณาลองถ่ายรูปหรือเลือกรูปใหม่อีกครั้ง');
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

    const hasAnyPhoto = Boolean(photoDrafts.receipt || photoDrafts.product || photoDrafts.location);
    if (podStatus === 'completed' && !hasAnyPhoto) {
      onShowToast?.(
        'error',
        'กรุณาถ่ายรูปยืนยันอย่างน้อย 1 รูป',
        'ถ่ายรูปใบส่งของ รูปสินค้า หรือรูปสถานที่ก่อนกดยืนยันจัดส่งสำเร็จ'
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

    const requiresSalesPayment =
      podStatus === 'completed' && paymentHint.isSalesOrder && !paymentHint.isMultiDropNonCollector;
    let parsedCollectedAmount = 0;
    if (requiresSalesPayment) {
      if (paymentDraft.choice !== 'collected' && paymentDraft.choice !== 'unpaid') {
        onShowToast?.(
          'error',
          'กรุณาระบุสถานะการเก็บเงิน',
          'เลือกว่า "เก็บเงินแล้ว" หรือ "ยังไม่เก็บ (ค้างชำระ)" สำหรับออเดอร์งานเซลล์ก่อนกดส่งงาน'
        );
        return;
      }
      if (paymentDraft.choice === 'collected') {
        const rawNum = Number(String(paymentDraft.collectedAmountInput || '').replace(/,/g, ''));
        if (!Number.isFinite(rawNum) || rawNum <= 0) {
          onShowToast?.(
            'error',
            'กรุณาระบุยอดเงินที่รับจริง',
            'ใส่จำนวนเงินที่เก็บได้จริงจากลูกค้า (ต้องมากกว่า 0 บาท)'
          );
          return;
        }
        parsedCollectedAmount = Math.round(rawNum * 100) / 100;
        if (!paymentDraft.proofPhotoUrl) {
          onShowToast?.(
            'error',
            'กรุณาแนบรูปหลักฐานการเก็บเงิน 1 รูป',
            paymentDraft.method === 'transfer'
              ? 'บังคับแนบรูปสลิปโอนเงิน 1 รูปก่อนบันทึกส่งงาน'
              : 'บังคับแนบรูปหลักฐานรับเงินสด / บิลรับเงิน 1 รูปก่อนบันทึกส่งงาน'
          );
          return;
        }
      }
    }

    setIsSubmitting(true);
    const { vehiclePlate, driverName, driverPhone } = resolveOrderDriverMeta();

    try {
      setSubmitStepLabel('กำลังประทับวันที่ เวลา และโลเคชั่นลงบนรูป...');

      let finalCoords = gpsCoordsRef.current;
      if (!finalCoords && typeof navigator !== 'undefined' && navigator.geolocation) {
        finalCoords = await new Promise<{ lat: number; lng: number; accuracy?: number } | null>(
          (resolve) => {
            navigator.geolocation.getCurrentPosition(
              (pos) =>
                resolve({
                  lat: Number(pos.coords.latitude.toFixed(6)),
                  lng: Number(pos.coords.longitude.toFixed(6)),
                  accuracy: Math.round(pos.coords.accuracy || 0),
                }),
              () => resolve(null),
              { enableHighAccuracy: true, timeout: 2500, maximumAge: 30000 }
            );
          }
        );
        if (finalCoords) {
          gpsCoordsRef.current = finalCoords;
          setGpsCoords(finalCoords);
        }
      }

      let finalLocationName = gpsLocationNameRef.current;
      if (finalCoords && !finalLocationName) {
        finalLocationName = await reverseGeocodeThaiCoords(finalCoords.lat, finalCoords.lng, 1500);
        if (finalLocationName) {
          gpsLocationNameRef.current = finalLocationName;
          setGpsLocationName(finalLocationName);
        }
      }

      const nowMeta = getBangkokDateTimeDisplays(new Date());
      const slotKeys: PhotoSlotKey[] = ['receipt', 'product', 'location'];
      const stampedPhotoValues = await Promise.all(
        slotKeys.map(async (slot) => {
          const rawLocal = rawPhotoDraftsRef.current[slot];
          if (rawLocal && rawLocal.startsWith('data:image')) {
            return await stampDeliveryPhotoWatermark(rawLocal, {
              dateDisplay: nowMeta.dateDisplay,
              timeDisplay: nowMeta.timeDisplay,
              latitude: finalCoords?.lat,
              longitude: finalCoords?.lng,
              locationName: finalLocationName,
              orderNumber: order.orderNumber,
              slotLabel: POD_SLOT_LABELS[slot],
              quality: 0.72,
            });
          }
          return photoDrafts[slot] || '';
        })
      );

      let stampedPaymentProof = paymentDraft.proofPhotoUrl || '';
      if (
        requiresSalesPayment &&
        paymentDraft.choice === 'collected' &&
        rawPaymentProofPhotoRef.current &&
        rawPaymentProofPhotoRef.current.startsWith('data:image')
      ) {
        stampedPaymentProof = await stampDeliveryPhotoWatermark(rawPaymentProofPhotoRef.current, {
          dateDisplay: nowMeta.dateDisplay,
          timeDisplay: nowMeta.timeDisplay,
          latitude: finalCoords?.lat,
          longitude: finalCoords?.lng,
          locationName: finalLocationName,
          orderNumber: order.orderNumber,
          slotLabel: `${paymentDraft.method === 'transfer' ? 'โอนเงิน' : 'เงินสด'} ฿${parsedCollectedAmount.toLocaleString('th-TH')}`,
          quality: 0.74,
        });
      }

      // 1. Upload all newly stamped photos + payment proof photo IN PARALLEL
      const hasPendingUploads =
        stampedPhotoValues.some((v) => v.startsWith('data:')) ||
        (requiresSalesPayment &&
          paymentDraft.choice === 'collected' &&
          stampedPaymentProof.startsWith('data:'));
      if (hasPendingUploads) {
        setSubmitStepLabel('กำลังอัปโหลดรูปภาพขึ้น Google Drive...');
      }

      const [resolvedPhotos, resolvedPaymentProofUrl] = await Promise.all([
        Promise.all(
          slotKeys.map(async (slot, idx) => {
            const val = stampedPhotoValues[idx];
            if (!val || !val.startsWith('data:')) return val || '';
            return await resolveOnlineDeliveryPhotoUrl(val, {
              orderNumber: order.orderNumber,
              planDate,
              slot,
              driverName,
              customFolderId: sheetsConfig?.onlinePhotoFolderId || DEFAULT_ONLINE_PHOTO_FOLDER_ID,
            });
          })
        ),
        requiresSalesPayment &&
        paymentDraft.choice === 'collected' &&
        stampedPaymentProof.startsWith('data:')
          ? resolvePaymentProofPhotoUrl(stampedPaymentProof, {
              orderNumber: order.orderNumber,
              dateIso: planDate,
              paymentMethod: paymentDraft.method,
              stage: 'driver_pod',
              collectorName: driverName,
              customFolderId: sheetsConfig?.paymentProofPhotoFolderId || undefined,
            })
          : Promise.resolve(stampedPaymentProof),
      ]);

      const uploadedUrls: PhotoDraftState = {
        receipt: resolvedPhotos[0],
        product: resolvedPhotos[1],
        location: resolvedPhotos[2],
      };

      const productLookup = buildDriverProductSkuLookup(products);
      const waterBreakdown = computeWaterSizeBreakdown(order, productLookup);
      const needsTax = Boolean(needsTaxInvoice || order.noteFlags?.needsTaxInvoice);

      const statusLabel =
        podStatus === 'completed'
          ? 'จัดส่งสำเร็จ'
          : podStatus === 'cancelled'
          ? 'ยกเลิก'
          : 'เลื่อนส่ง';

      const locationText = finalCoords
        ? `${finalCoords.lat}, ${finalCoords.lng}`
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
        latitude: finalCoords?.lat ?? existingPod?.latitude,
        longitude: finalCoords?.lng ?? existingPod?.longitude,
        locationText,
        deliveredAt: nowMeta.iso,
        deliveredDateDisplay: nowMeta.dateDisplay,
        deliveredTimeDisplay: nowMeta.timeDisplay,
        syncedCompletedJobs: podStatus === 'completed',
        updatedAt: nowMeta.iso,
        sheetsRowIndex: existingPod?.sheetsRowIndex,
        ...(requiresSalesPayment
          ? {
              paymentCollectionStatus: paymentDraft.choice as 'collected' | 'unpaid',
              paymentCollectedMethod:
                paymentDraft.choice === 'collected' ? paymentDraft.method : undefined,
              paymentCollectedAmount:
                paymentDraft.choice === 'collected' ? parsedCollectedAmount : 0,
              paymentExpectedAmount: paymentHint.expectedAmount,
              paymentProofPhotoUrl:
                paymentDraft.choice === 'collected' ? resolvedPaymentProofUrl : '',
              paymentUnpaidReason:
                paymentDraft.choice === 'unpaid' ? paymentDraft.unpaidReason.trim() : '',
            }
          : {}),
      };

      const targetKey = order.orderNumber.trim().toUpperCase();
      const nextWorkingDate = getNextWorkingDayMonSat(planDate);
      const nowDisplayStr = new Date().toLocaleString('th-TH');
      const matchingPlanRows = allPlanRows
        .filter(
          (r) =>
            r.planDate === planDate &&
            String(r.orderNumber || '').trim().toUpperCase() === targetKey
        )
        .map((r) => {
          if (podStatus === 'deferred') {
            return {
              ...r,
              planDate: nextWorkingDate,
              deliveryStatus: 'unassigned' as OnlineDeliveryStatus,
              assignedRoute: '',
              assignedDriver: '',
              sellerNote: stampCarryoverSellerNote(r.sellerNote, {
                fromDateIso: r.planDate || planDate,
                fromRoute: r.assignedRoute,
                fromDriver: r.assignedDriver,
                reason: driverNote.trim() || 'เลื่อนส่ง',
                deliveryStatus: 'deferred',
              }),
              updatedAt: nowDisplayStr,
            };
          }
          return {
            ...r,
            deliveryStatus: podStatus as OnlineDeliveryStatus,
            updatedAt: nowDisplayStr,
          };
        });

      // 2. Execute OnlineDeliveryPOD + Completed_Jobs + OnlineDeliveryPlan + Sales Receivables Ledger ALL IN PARALLEL!
      setSubmitStepLabel('กำลังบันทึกข้อมูลลงระบบพร้อมกัน...');
      const onlineOpsSpreadsheetId = resolveDomainSpreadsheetId(sheetsConfig, 'onlineOps');
      const [savedPod, cjRes] = await Promise.all([
        onlineOpsSpreadsheetId
          ? upsertOnlineDeliveryPodToSheet(onlineOpsSpreadsheetId, newPod, { fastPath: true })
          : Promise.resolve(newPod),
        podStatus === 'completed'
          ? syncDriverPodToCompletedJobsSheet(newPod, {
              spreadsheetId: sheetsConfig?.onlineSpreadsheetId || DEFAULT_ONLINE_SPREADSHEET_ID,
              gasUrl: sheetsConfig?.gasUrl,
            })
          : Promise.resolve<{ success: boolean; error?: string }>({ success: true }),
        onlineOpsSpreadsheetId && matchingPlanRows.length > 0
          ? updateOnlinePlanRowsInSheet(onlineOpsSpreadsheetId, matchingPlanRows)
          : Promise.resolve(0),
        requiresSalesPayment && paymentHint.salesChannel
          ? recordDriverPodPaymentOutcome({
              orderKey: paymentHint.orderKey,
              parentOrderNumber: paymentHint.parentOrderNumber,
              salesChannel: paymentHint.salesChannel,
              customerName: paymentHint.customerName || order.recipientName,
              customerPhone: paymentHint.customerPhone || order.phone,
              salespersonId: paymentHint.salespersonId,
              salespersonName: paymentHint.salespersonName,
              deliveryDate: planDate,
              deliveredAt: nowMeta.iso,
              driverId: currentUser.id,
              driverName,
              driverRole: currentUser.role,
              vehiclePlate,
              podId: newPod.id,
              expectedAmount: paymentHint.expectedAmount,
              collectionStatus: paymentDraft.choice as 'collected' | 'unpaid',
              collectedAmount:
                paymentDraft.choice === 'collected' ? parsedCollectedAmount : 0,
              paymentMethod:
                paymentDraft.choice === 'collected' ? paymentDraft.method : undefined,
              proofPhotoUrl:
                paymentDraft.choice === 'collected' ? resolvedPaymentProofUrl : '',
              unpaidReason:
                paymentDraft.choice === 'unpaid' ? paymentDraft.unpaidReason.trim() : '',
              note: paymentDraft.note.trim() || driverNote.trim(),
            })
          : Promise.resolve({ success: true }),
      ]);

      const completedJobsSyncWarning =
        podStatus === 'completed' && cjRes && !cjRes.success
          ? cjRes.error || 'ซิงก์ Completed_Jobs ไม่สำเร็จ'
          : '';

      newPod = {
        ...savedPod,
        syncedCompletedJobs: podStatus === 'completed' ? Boolean(cjRes?.success) : false,
      };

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

      void publishNotificationToSupabase(
        buildOnlinePodNotificationPayload(newPod, currentUser)
      );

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
                รูปถ่ายยืนยันการจัดส่ง (ประทับวันที่ เวลา และโลเคชั่นอัตโนมัติขณะบันทึก)
              </label>
              <span className="text-[11px] text-slate-500">
                {podStatus === 'completed' ? 'อย่างน้อย 1 รูป' : 'แนบเพิ่มได้'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {(
                [
                  {
                    key: 'receipt' as PhotoSlotKey,
                    title: '1. รูปใบส่งของ',
                    hint: 'ใบปะหน้า / ใบกำกับภาษี',
                  },
                  {
                    key: 'product' as PhotoSlotKey,
                    title: '2. รูปสินค้า',
                    hint: 'น้ำดื่มที่จัดส่ง',
                  },
                  {
                    key: 'location' as PhotoSlotKey,
                    title: '3. รูปสถานที่',
                    hint: 'หน้าบ้าน / จุดวางสินค้า',
                  },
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
                          onClick={() => {
                            rawPhotoDraftsRef.current[slot.key] = '';
                            setPhotoDrafts((prev) => ({ ...prev, [slot.key]: '' }));
                            setPhotoUploadState((prev) => ({ ...prev, [slot.key]: 'idle' }));
                          }}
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
                        <span
                          className={`absolute bottom-1 right-1 px-2 py-0.5 rounded-md text-white text-[10px] font-semibold inline-flex items-center gap-1 ${
                            photoUploadState[slot.key] === 'uploading'
                              ? 'bg-blue-600/90'
                              : !currentVal.startsWith('data:') || photoUploadState[slot.key] === 'done'
                              ? 'bg-emerald-600/90'
                              : 'bg-slate-900/75'
                          }`}
                        >
                          {photoUploadState[slot.key] === 'uploading' ? (
                            <>
                              <Loader2 className="w-2.5 h-2.5 animate-spin" />
                              กำลังอัปโหลด
                            </>
                          ) : !currentVal.startsWith('data:') || photoUploadState[slot.key] === 'done' ? (
                            'อัปโหลดแล้ว'
                          ) : (
                            'พร้อมส่ง'
                          )}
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
                <div className="mt-0.5 space-y-0.5">
                  <p className="text-xs font-mono text-emerald-700">
                    {gpsCoords.lat}, {gpsCoords.lng}
                    {gpsCoords.accuracy ? ` (±${gpsCoords.accuracy} ม.)` : ''}
                  </p>
                  {gpsLocationName && (
                    <p className="text-[11px] text-slate-600 line-clamp-1">{gpsLocationName}</p>
                  )}
                </div>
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

          {/* 3B. Sales Payment Collection Section (Pre-Order & Motocycle) */}
          {podStatus === 'completed' && paymentHint.isSalesOrder && (
            <DriverPaymentCollectionSection
              hint={paymentHint}
              draft={paymentDraft}
              onChangeDraft={setPaymentDraft}
              onSelectPhotoFile={handleSelectPaymentProofPhoto}
              onRemovePhoto={() => {
                rawPaymentProofPhotoRef.current = '';
                setPaymentDraft((prev) => ({ ...prev, proofPhotoUrl: '' }));
                setPaymentProofUploadState('idle');
              }}
              onPreviewPhoto={onPreviewPhoto}
              photoUploadState={paymentProofUploadState}
              disabled={isSubmitting}
            />
          )}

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
